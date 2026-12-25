// THE FINISH CARD IN AN EXPORTED GAME (src/lib/roundBest.js): the exported page shows a won round's time with "New best!",
// and keeps the best on this device over a reload.
// Against a BUILT app (the exporter reads build/export-manifest.json):
//   npm run build && LANE_DEV_CMD='node scripts/serve-build.cjs --port $PORT' E2E_PC= e2e-slot --dev <dir> <port> -- npm run e2e -- round-best-export
const h = require('./helpers.cjs');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { unzipSync } = require('fflate');

const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-best-export-'));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.png': 'image/png' };

function serve(dir) {
	const server = http.createServer((req, res) => {
		let file = path.join(dir, decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '') || 'index.html');
		if (!file.startsWith(dir) || !fs.existsSync(file)) return void res.writeHead(404).end('not found');
		if (fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
		res.writeHead(200, { 'Content-Type': /** @type {any} */ (MIME)[path.extname(file)] || 'application/octet-stream' });
		fs.createReadStream(file).pipe(res);
	});
	return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}
const booted = () => ['playing', 'failed'].includes(window.__tp?.test.v1?.exportRuntime?.exportRuntimeState?.phase);
/** a round won after `ms`; the text of the finish card */
async function round(p, ms) {
	await p.evaluate(() => {
		const s = window.__tp.test.v1;
		s.isLocked.set(true);
		s.gameState.setGameState('menu');
		s.gameState.setGameState('playing');
	});
	await p.waitForTimeout(2000);
	await p.evaluate((ms) => {
		const G = window.__tp.test.v1.gameState;
		G.commitGameState({ startedAt: Date.now() - ms });
		G.setGameState('over', { outcome: 'won' });
	}, ms);
	await p.locator('#round-result').waitFor({ state: 'visible', timeout: 10000 }).catch(() => {});
	return (await p.locator('#round-result').textContent({ timeout: 1000 }).catch(() => '')).replace(/\s+/g, ' ').trim();
}

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	if (!(await A.page.evaluate(() => fetch('export-manifest.json', { cache: 'no-cache' }).then((r) => r.ok, () => false)))) {
		h.fixtureMissing('build/export-manifest.json: run against `npm run build` served by scripts/serve-build.cjs');
		return;
	}
	const b64 = await A.page.evaluate(async () => {
		const s = window.__tp.test.v1;
		await s.commandsHandler.sceneCommand('/create box');
		s.hudDocs.setHudDocFor('scene', {
			active: '',
			screens: [{ id: 'over', name: 'Finish', showWhile: 'over', elements: [{ id: 'won', kind: 'text', label: 'You made it', anchor: 'center', x: 0, y: 0, w: 280, h: 60 }] }]
		});
		const res = await s.exportBuilder.buildExport({ preset: 'static', title: 'Best Maze', thumbnail: false, startFullscreen: false, showFps: false, quality: 'auto', vrButton: false, useCdnForPacks: false });
		const buf = new Uint8Array(await res.blob.arrayBuffer());
		let out = '';
		for (let i = 0; i < buf.length; i += 0x8000) out += String.fromCharCode(...buf.subarray(i, i + 0x8000));
		return btoa(out);
	});
	await h.closePeer(A);
	const dir = path.join(WORK, 'game');
	for (const [rel, data] of Object.entries(unzipSync(new Uint8Array(Buffer.from(b64, 'base64'))))) {
		if (rel.endsWith('/')) continue;
		fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
		fs.writeFileSync(path.join(dir, rel), data);
	}
	const server = /** @type {any} */ (await serve(dir));
	const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
	await ctx.addInitScript(() => {
		try {
			localStorage.setItem('debugStores', 'true');
		} catch {}
	});
	const p = await ctx.newPage();
	await p.goto(`http://127.0.0.1:${server.address().port}/index.html`, { waitUntil: 'domcontentloaded' });
	await p.waitForFunction(booted, null, { timeout: 90000 });
	const first = await round(p, 42000);
	h.check(/^Time 0:4[2-3]\.\d\d New best!$/.test(first), '1 the exported game shows the time and New best! (' + first + ')');
	await p.reload({ waitUntil: 'domcontentloaded' });
	await p.waitForFunction(booted, null, { timeout: 90000 });
	const second = await round(p, 60000);
	h.check(/^Time 1:0[0-1]\.\d\d Best 0:4[2-3]\.\d\d$/.test(second), '2 after a reload the best is still there (' + second + ')');
	server.close();
	await h.finish(browser);
});
