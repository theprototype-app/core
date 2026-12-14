// play-replay session: Sky Run, stage 1 (Cloud Steps). The player is put on the course's platforms in
// order through the module hook (the walk game-sky-run.test.cjs does) and ends on the finish pad.
module.exports = {
	slug: 'sky-run',
	seed: 2005,
	hook: '__skyrun',
	probe: '() => ({ run: window.__skyrun.run(), phase: window.__skyrun.phase(), stage: window.__skyrun.stage() })',
	/** @param {any} api */
	async script(api) {
		await api.play();
		await api.wait(1500);
		await api.hud('1 · Cloud Steps');
		await api.wait(1500);
		for (const [name, ms] of [['Sky S1 step 1', 1500], ['Sky S1 rest', 1500], ['Sky S1 slider', 3000], ['Sky S1 finish', 3000]]) {
			await api.call('teleportTo', name);
			await api.wait(ms);
		}
	}
};
