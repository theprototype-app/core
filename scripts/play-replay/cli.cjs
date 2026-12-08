#!/usr/bin/env node
// play-replay CLI (needs a running app at APP_URL, like every e2e suite):
//   node scripts/play-replay/cli.cjs record  <slug> --out rec.json [--scene file.tpscene] [--seed n]
//   node scripts/play-replay/cli.cjs replay  rec.json --out replay.json [--scene file.tpscene]
//   node scripts/play-replay/cli.cjs compare rec.json replay.json [--loose] [--pos m] [--rot x] [--num x] [--time ms]
// compare needs no browser. Exit 0 = equal (or written), 1 = different, 2 = usage / missing scene.
const fs = require('fs');
const { compareTraces, formatDiffs } = require('./compare.cjs');

const [cmd, ...rest] = process.argv.slice(2);
const flag = (/** @type {string} */ name) => {
	const i = rest.indexOf('--' + name);
	return i >= 0 ? rest[i + 1] : undefined;
};
const positional = rest.filter((a, i) => !a.startsWith('--') && !(rest[i - 1] ?? '').startsWith('--'));
const usage = () => {
	console.error(fs.readFileSync(__filename, 'utf8').split('\n').slice(1, 6).map((l) => l.replace(/^\/\/ ?/, '')).join('\n'));
	process.exit(2);
};
const LOOSE = { pos: 1e-3, rot: 1e-4, num: 1e-3, time: 50 };

(async () => {
	if (cmd === 'compare') {
		if (positional.length !== 2) usage();
		const tol = /** @type {any} */ (rest.includes('--loose') ? { ...LOOSE } : {});
		for (const k of ['pos', 'rot', 'num', 'time']) if (flag(k) !== undefined) tol[k] = Number(flag(k));
		const [a, b] = positional.map((f) => JSON.parse(fs.readFileSync(f, 'utf8')));
		const r = compareTraces(a, b, tol);
		console.log(`${r.equal ? 'EQUAL' : 'DIFFERENT'}: ${r.counts.samples} samples, ${r.counts.objects} object rows, ${r.counts.events} events; largest gap ${r.max.pos.toExponential(2)} m; ${r.total} differences`);
		if (!r.equal) console.log(formatDiffs(r));
		process.exit(r.equal ? 0 : 1);
	}
	if (cmd !== 'record' && cmd !== 'replay') usage();
	const out = flag('out');
	if (positional.length !== 1 || !out) usage();
	const h = require('../../tests/e2e/helpers.cjs');
	const { record, replay, sceneFile } = require('./driver.cjs');
	const recording = cmd === 'replay' ? JSON.parse(fs.readFileSync(positional[0], 'utf8')) : null;
	const slug = recording ? recording.meta.slug : positional[0];
	const scene = flag('scene') ?? sceneFile(slug);
	if (!scene) {
		console.error(`play-replay: no scene file for "${slug}" (pass --scene or set PLAY_REPLAY_SCENES)`);
		process.exit(2);
	}
	let session = null;
	try {
		session = require(`./sessions/${slug}.cjs`);
	} catch {
		if (cmd === 'record') {
			console.error(`play-replay: no session script scripts/play-replay/sessions/${slug}.cjs`);
			process.exit(2);
		}
	}
	const browser = await h.launch({ args: h.GPU_ARGS });
	const trace = recording ? await replay(browser, recording, { scene, prepare: session?.prepare }) : await record(browser, session, { scene, seed: flag('seed') !== undefined ? Number(flag('seed')) : undefined });
	fs.writeFileSync(out, JSON.stringify(trace));
	console.log(`${cmd}: ${slug} -> ${out} (${trace.inputs.length} inputs, ${trace.samples.length} samples, ${trace.events.length} events, ${trace.meta.durationMs} ms of game time${trace.meta.notes.length ? '; NOTES: ' + trace.meta.notes.join('; ') : ''})`);
	await browser.close();
	process.exit(0);
})().catch((e) => {
	console.error('play-replay failed:', e.message);
	process.exit(1);
});
