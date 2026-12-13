// play-replay session: Dungeon Realms. Start, collect three gems on the first floor through the
// module's own hook, then travel to the second floor.
const COLLECT = '(count) => { const g = window.__dungeonRealms.game; const floor = g.state.floorIndex; let done = 0; for (let i = 0; i < g.gemTotals().total && done < count; i++) { if (g.state.collected[floor]?.has(i)) continue; g.collectGem(floor, i); done++; } return done; }';
module.exports = {
	slug: 'dungeon-realms',
	seed: 2011,
	modules: ['dungeon', 'dungeon-realms'],
	probe: '() => { const g = window.__dungeonRealms.game; return { floor: g.state.floorIndex, gems: g.gemTotals() }; }',
	/** @param {any} api */
	async script(api) {
		await api.play();
		await api.wait(1500);
		await api.eval('() => { window.__dungeonRealms.game.start(); return true; }');
		await api.wait(3000);
		await api.eval(COLLECT, 3);
		await api.wait(2000);
		await api.eval('(next) => { window.__dungeonRealms.game.travel(next); return true; }', 1);
		await api.wait(4000);
	}
};
