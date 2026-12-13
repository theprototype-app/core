// play-replay session: Untangle, level 1. Start, move two dots, then drop every dot on the solution.
module.exports = {
	slug: 'untangle',
	seed: 2008,
	hook: '__untangle',
	modules: ['untangle'],
	probe: '() => { const s = window.__untangle.state(); return { level: s.level, crossings: s.crossings, solved: s.solved, positions: s.positions }; }',
	/** @param {any} api */
	async script(api) {
		await api.play({ sim: false }); // a board of dots: no physics to start
		await api.wait(1500);
		await api.hud('Start');
		await api.wait(2000);
		await api.call('move', 0, [-0.3, 0.2]);
		await api.wait(1000);
		await api.call('move', 1, [0.25, -0.15]);
		await api.wait(1500);
		await api.call('solve');
		await api.wait(3000);
	}
};
