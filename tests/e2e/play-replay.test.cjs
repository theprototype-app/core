// 2.0 W0 PLAY-REPLAY — the proof of scripts/play-replay (the verifier of the convert step, CONV-01):
// per game a short scripted Play session is RECORDED on a virtual clock (timed inputs + seed + state
// trace), its inputs are REPLAYED twice on a fresh page and the traces must be equal (object
// transforms, game state, vars, the trigger log's events), and a replay with one deliberate change
// (the physics time scale 2 % off) must be reported as different even at the convert step's looser
// tolerance. Skip-never-fail when the scenes checkout is missing.
//   PLAY_REPLAY_SCENES=<scenes checkout>   PLAY_REPLAY_ONLY=slug,slug   PLAY_REPLAY_OUT=<dir> keeps the traces
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');
const { record, replay, sceneFile } = require('../../scripts/play-replay/driver.cjs');
const { compareTraces, formatDiffs } = require('../../scripts/play-replay/compare.cjs');

const ONLY = (process.env.PLAY_REPLAY_ONLY || '').split(',').filter(Boolean);
const SLUGS = ['target-toss', 'mini-golf', 'marble-maze'].filter((s) => !ONLY.length || ONLY.includes(s));
const OUT = process.env.PLAY_REPLAY_OUT || '';
// what the convert step may use: a millimetre, one clock quantum for an event
const LOOSE = { pos: 1e-3, rot: 1e-4, num: 1e-3, time: 50 };
const SLOWER = { fn: '(k) => window.__tp.test.v1.scenePhysics.setScenePhysics({ timeScale: k })', arg: 0.98 };

/** how far the most-moved top-level object travelled over the trace @param {any} trace */
function travel(trace) {
	let best = 0;
	const first = trace.samples[0]?.objects ?? {};
	for (const s of trace.samples) for (const k in s.objects) if (first[k]) best = Math.max(best, Math.hypot(s.objects[k][0] - first[k][0], s.objects[k][1] - first[k][1], s.objects[k][2] - first[k][2]));
	return best;
}

h.run(async () => {
	const scenes = SLUGS.map((slug) => ({ slug, scene: sceneFile(slug) }));
	if (scenes.some((s) => !s.scene)) h.fixtureMissing(`the scenes checkout (PLAY_REPLAY_SCENES) with games/${scenes.filter((s) => !s.scene).map((s) => s.slug).join(', ')}`);
	const browser = await h.launch({ args: h.GPU_ARGS });
	if (OUT) fs.mkdirSync(OUT, { recursive: true });
	const keep = (/** @type {string} */ name, /** @type {any} */ trace) => OUT && fs.writeFileSync(path.join(OUT, name), JSON.stringify(trace));

	for (const { slug, scene } of scenes) {
		const session = require(`../../scripts/play-replay/sessions/${slug}.cjs`);
		const rec = await record(browser, session, { scene: /** @type {string} */ (scene) });
		keep(`${slug}.recording.json`, rec);
		const states = rec.events.filter((/** @type {any} */ e) => e.ch === 'game').map((/** @type {any} */ e) => e.v);
		const moved = travel(rec);
		h.check(rec.inputs.length >= 3 && rec.samples.length >= 20 && rec.meta.notes.length === 0, `${slug}: recorded ${rec.inputs.length} inputs, ${rec.samples.length} samples over ${rec.meta.durationMs} ms of game time (${rec.meta.notes.join('; ') || 'no notes'})`);
		h.check(states.includes('playing') && moved > 0.2 && rec.end.substeps > 100, `${slug}: premise, the session really plays: reaches "playing", something travels ${moved.toFixed(2)} m, ${rec.end.substeps} physics steps, ${rec.events.length} events`);

		for (const n of [1, 2]) {
			const again = await replay(browser, rec, { scene: /** @type {string} */ (scene), prepare: session.prepare });
			keep(`${slug}.replay${n}.json`, again);
			const c = compareTraces(rec, again, { ignore: session.ignore ?? [] });
			h.check(c.equal, `${slug}: replay ${n} equals the recording (${c.counts.samples} samples, ${c.counts.objects} object rows, ${c.counts.events} events; largest gap ${c.max.pos.toExponential(1)} m)${c.equal ? '' : '\n' + formatDiffs(c)}`);
		}

		const changed = await replay(browser, rec, { scene: /** @type {string} */ (scene), prepare: session.prepare, mutate: SLOWER });
		keep(`${slug}.changed.json`, changed);
		const c = compareTraces(rec, changed, { ...LOOSE, ignore: session.ignore ?? [] });
		h.check(!c.equal && c.total >= 3, `${slug}: a deliberate change (time scale 0.98) is caught at the loose tolerance: ${c.total} differences, largest gap ${c.max.pos.toFixed(3)} m, first: ${c.diffs[0] ? `${c.diffs[0].where} t=${c.diffs[0].t} ${c.diffs[0].key}` : 'none'}`);
	}
	await h.finish(browser);
});
