#!/usr/bin/env node
// @ts-nocheck
// 94 SP3 — FIRST FRAME ON A THROTTLED PHONE, AND WHAT IT REALLY DOWNLOADED. The other half of the boot
// gate (scripts/boot-size.cjs holds the bytes the page NAMES; this holds the time, and the bytes boot code
// fetches by itself): open each page of perf/boot-budget.json from the BUILT app
// on a throttled profile and measure the moment its 3D view first draws. The profile is
// `throttle` in the budget file (default: Lighthouse's mobile line — 1.6 Mbps down, 150 ms RTT,
// 4x CPU slowdown), the server compresses like the host does (serve-build --gzip), every run is a
// fresh context (no cache), and the reading is the MEDIAN of `--runs` (default 3).
//
// "First frame" = the first WebGL clear/draw on a canvas that is in the page (a hook on
// getContext, installed before any page script runs) — the same for both pages, needing no app
// hook, and blind to the WebGL2 support probe (its canvas is never attached).
//
// "Downloaded" = every file of this server the page asked for before that frame (the browser's own request
// list, not the build's import graph), each at its gzip -9 size in the build. The JS among them that
// boot-size.cjs does not count is "lazy at start": an import() the boot runs by itself. `maxStartLazyGzBytes`
// holds it, with little room, since 12 KB of hair and fur code once reached every player that way: it had landed in
// a shared chunk the start fetches. A red lists those files; compare them with the ones of main.
//
//   npm run build && node scripts/boot-frame.cjs [--check] [--json] [--runs 3] [--page play]
//   node scripts/boot-frame.cjs --url https://localhost:5961/   (an already running server)
//   node scripts/boot-frame.cjs --dir <build> --manifest <manifest.json>   (another build than ./build)
//   node scripts/boot-frame.cjs --port 5964                      (pin the spawned server's port)
//
// --check exits 1 when a page's median is over its `maxFirstFrameMs` (0 = not gated). Timing on a
// shared CI runner is noisy, so the lines are deliberately LOOSE: this catches a boot that got
// seconds slower, not one that got 50 ms slower — the byte budget is the precise gate.
// Exit 2 = could not measure (no build, the server did not start, the page never drew).
const fs = require('fs');
const path = require('path');
const net = require('net');
const { spawn } = require('child_process');
const size = require('./boot-size.cjs');

const ROOT = path.resolve(__dirname, '..');
const argv = process.argv.slice(2);
const flag = (n) => argv.includes(n);
const opt = (n, d) => {
	const i = argv.indexOf(n);
	return i >= 0 && argv[i + 1] ? argv[i + 1] : d;
};
const budget = JSON.parse(fs.readFileSync(path.join(ROOT, 'perf/boot-budget.json'), 'utf8'));
const T = { cpu: 4, downKbps: 1600, upKbps: 750, rttMs: 150, ...(budget.throttle || {}) };
const RUNS = Math.max(1, Number(opt('--runs', '3')));
const ONLY = opt('--page', '');
const PAGE_PATH = { play: 'play', editor: '' };

const freePort = () =>
	new Promise((res, rej) => {
		const s = net.createServer();
		s.once('error', rej);
		s.listen(0, '127.0.0.1', () => {
			const p = s.address().port;
			s.close(() => res(p));
		});
	});

async function startServer() {
	if (!fs.existsSync(path.join(size.BUILD, 'index.html'))) {
		console.error('boot-frame: no build (npm run build first)');
		process.exit(2);
	}
	const port = Number(opt('--port', 0)) || (await freePort());
	const child = spawn(process.execPath, [path.join(ROOT, 'scripts/serve-build.cjs'), '--http', '--gzip', '--dir', size.BUILD, '--port', String(port)], { stdio: ['ignore', 'pipe', 'inherit'] });
	await new Promise((res, rej) => {
		const t = setTimeout(() => rej(new Error('serve-build did not start')), 20000);
		child.stdout.on('data', (b) => {
			if (String(b).includes('serve-build:')) {
				clearTimeout(t);
				res();
			}
		});
		child.once('exit', (c) => rej(new Error('serve-build exited ' + c)));
	});
	return { base: `http://localhost:${port}/`, stop: () => child.kill() };
}

/** installed before any page script: stamp the first clear/draw on an attached WebGL canvas */
function firstDrawHook() {
	const orig = HTMLCanvasElement.prototype.getContext;
	HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
		const ctx = orig.call(this, type, ...rest);
		if (ctx && /webgl/i.test(String(type)) && !ctx.__tpHooked) {
			ctx.__tpHooked = true;
			for (const m of ['clear', 'drawElements', 'drawArrays']) {
				const f = ctx[m];
				ctx[m] = function (...a) {
					if (!window.__tpFirstDraw && this.canvas && this.canvas.isConnected) window.__tpFirstDraw = performance.now();
					return f.apply(this, a);
				};
			}
		}
		return ctx;
	};
}

/** The build's own files among the requests made before `at` (ms since 1970). @param {[string, number][]} asked @param {number} at @param {string} url the page */
function filesOf(asked, at, url) {
	const origin = new URL(url).origin;
	const files = new Set();
	for (const [u, s] of asked) {
		if (!/^https?:/.test(u) || new URL(u).origin !== origin || s * 1000 > at) continue;
		const f = decodeURIComponent(new URL(u).pathname).slice(1) || 'index.html';
		const found = [f, f + '.html'].find((n) => fs.statSync(path.join(size.BUILD, n), { throwIfNoEntry: false })?.isFile());
		if (found) files.add(found);
	}
	return [...files];
}

/** One run's downloads: all of it, its JS, and the JS that `known` (what boot-size.cjs counts) lacks. @param {string[]} files @param {Record<string, number>} known */
function weigh(files, known) {
	const sum = (/** @type {string[]} */ l) => l.reduce((n, f) => n + size.gz(f).gz, 0);
	const js = files.filter((f) => /\.m?js$/.test(f));
	const lazy = js.filter((f) => f.startsWith('_app/') && !(f in known));
	return { all: sum(files), js: sum(js), lazyGz: sum(lazy), lazy, files };
}

async function measure(browser, url) {
	const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
	await ctx.addInitScript(firstDrawHook);
	const page = await ctx.newPage();
	const cdp = await ctx.newCDPSession(page);
	/** every request with the time it was made (seconds since 1970, the browser's clock) @type {[string, number][]} */
	const asked = [];
	cdp.on('Network.requestWillBeSent', (e) => asked.push([e.request.url, e.wallTime]));
	await cdp.send('Network.enable');
	await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
	await cdp.send('Network.emulateNetworkConditions', {
		offline: false,
		latency: T.rttMs,
		downloadThroughput: (T.downKbps * 1000) / 8,
		uploadThroughput: (T.upKbps * 1000) / 8
	});
	await cdp.send('Emulation.setCPUThrottlingRate', { rate: T.cpu });
	try {
		await page.goto(url, { waitUntil: 'commit', timeout: 120000 });
		await page.waitForFunction(() => window.__tpFirstDraw, null, { timeout: 180000, polling: 100 });
		const [ms, at] = await page.evaluate(() => [window.__tpFirstDraw, performance.timeOrigin + window.__tpFirstDraw]);
		return { ms: Math.round(ms), files: filesOf(asked, at, url) };
	} catch (e) {
		console.error(`boot-frame: ${url}: ${String(e?.message || e).split('\n')[0]}`);
		return null;
	} finally {
		await ctx.close();
	}
}

(async () => {
	const { chromium } = require('playwright');
	const ext = opt('--url', '');
	const srv = ext ? { base: ext.endsWith('/') ? ext : ext + '/', stop: () => {} } : await startServer();
	const browser = await chromium.launch({ headless: true, args: ['--ignore-certificate-errors', '--disable-background-timer-throttling', '--disable-renderer-backgrounding'] });
	const out = { throttle: T, runs: RUNS, pages: {} };
	// an outside server may run another build: then only the time is measured
	const man = !ext && fs.existsSync(size.MANIFEST) ? size.loadManifest() : null;
	if (!ext && !man) throw new Error('no Vite manifest: run npm run build first');
	let over = false;
	let failed = false;
	try {
		for (const [name, page] of Object.entries(budget.pages)) {
			if (ONLY && name !== ONLY) continue;
			const url = srv.base + (PAGE_PATH[name] ?? String(page.html).replace(/(index)?\.html$/, ''));
			const all = [];
			for (let i = 0; i < RUNS; i++) all.push(await measure(browser, url));
			const ok = all.filter((v) => v != null).sort((a, b) => a.ms - b.ms);
			const median = ok.length ? ok[Math.floor(ok.length / 2)].ms : null;
			const max = Number(page.maxFirstFrameMs) || 0;
			if (median == null) failed = true;
			else if (max && median > max) over = true;
			out.pages[name] = { url, firstFrameMs: all.map((v) => v?.ms ?? null), medianMs: median, maxFirstFrameMs: max };
			if (!man || !ok.length) continue;
			const known = size.measurePage(page.html, man).chunks;
			const runs = ok.map((v) => weigh(v.files, known)).sort((a, b) => a.lazyGz - b.lazyGz);
			const mid = runs[Math.floor(runs.length / 2)];
			const line = Number(page.maxStartLazyGzBytes) || 0;
			const heavy = !!line && mid.lazyGz > line;
			over ||= heavy;
			out.pages[name].start = {
				allGz: mid.all,
				jsGz: mid.js,
				lazyGz: mid.lazyGz,
				maxStartLazyGzBytes: line,
				over: heavy,
				runs: runs.map((r) => r.lazyGz),
				files: mid.files,
				lazy: mid.lazy.map((f) => [size.stableName(f, man.byFile), size.gz(f).gz]).sort((a, b) => b[1] - a[1])
			};
		}
	} finally {
		await browser.close();
		srv.stop();
	}
	if (flag('--json')) console.log(JSON.stringify(out, null, 2));
	else {
		console.log(`throttle: ${T.downKbps} kbps down / ${T.upKbps} up, ${T.rttMs} ms RTT, CPU x${T.cpu}; median of ${RUNS}`);
		console.log('| page | first frame (median) | runs | budget | verdict |');
		console.log('|---|---:|---|---:|---|');
		for (const [name, r] of Object.entries(out.pages)) {
			const v = r.medianMs == null ? '**NO FRAME**' : r.maxFirstFrameMs && r.medianMs > r.maxFirstFrameMs ? `**OVER by ${r.medianMs - r.maxFirstFrameMs} ms**` : 'ok';
			console.log(`| ${name} | ${r.medianMs ?? '-'} ms | ${r.firstFrameMs.join(', ')} | ${r.maxFirstFrameMs || '-'} ms | ${v} |`);
		}
		const kb = (n) => (n / 1024).toFixed(1) + ' KB';
		const L = ['', '| page | downloaded before the first frame | JS | of it lazy at start | runs | budget | verdict |', '|---|---:|---:|---:|---|---:|---|'];
		const lists = [];
		for (const [name, { start: s }] of Object.entries(out.pages)) {
			if (!s) continue;
			const v = s.over ? `**OVER by ${kb(s.lazyGz - s.maxStartLazyGzBytes)}**` : 'ok';
			L.push(`| ${name} | ${kb(s.allGz)} | ${kb(s.jsGz)} | ${kb(s.lazyGz)} | ${s.runs.map(kb).join(', ')} | ${s.maxStartLazyGzBytes ? kb(s.maxStartLazyGzBytes) : '-'} | ${v} |`);
			lists.push(`\n${name}: ${s.lazy.length} files its boot fetches by import() before the first frame:\n` + s.lazy.slice(0, s.over ? 60 : 15).map(([n, b]) => `  ${kb(b).padStart(9)}  ${n}`).join('\n'));
		}
		console.log([...L, ...lists].join('\n'));
		if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '## What a start downloads\n' + [...L, ...lists].join('\n').replace(/\n {2}/g, '\n    ') + '\n');
		if (Object.values(out.pages).some((p) => p.start?.over))
			console.error('\nboot-frame: a page fetches too much by itself before its first frame (maxStartLazyGzBytes in perf/boot-budget.json). Load the new code at its first use, or keep it out of a chunk the start needs; raise the line only in the same PR with a reason.');
	}
	if (failed) process.exit(2);
	if (flag('--check') && over) process.exit(1);
})().catch((e) => {
	console.error('boot-frame:', e?.message || e);
	process.exit(2);
});
