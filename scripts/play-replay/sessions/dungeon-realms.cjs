// play-replay session: Dungeon Realms. Join as Player 1, Start adventure, collect three gems on the first floor through the
// module's own hook, then travel to the second floor.
const COLLECT = '(count) => { const g = window.__dungeonRealms.game; const floor = g.state.floorIndex; let done = 0; for (let i = 0; i < g.gemTotals().total && done < count; i++) { if (g.state.collected[floor]?.has(i)) continue; g.collectGem(floor, i); done++; } return done; }';
module.exports = {
	slug: 'dungeon-realms',
	seed: 2011,
	modules: ['dungeon', 'dungeon-realms'],
	// the kit generates the dungeon after the file loaded; the adventure cannot start before it has a seed
	ready: '() => window.__dungeonRealms?.game?.state?.seed != null',
	probe: '() => { const g = window.__dungeonRealms.game; return { floor: g.state.floorIndex, gems: g.gemTotals(), started: !!g.state.started }; }',
	// the last frame of two equal runs differed in 1.1 % of pixels (measured, 14 Dec): the dungeon's sparks and
	// torch light move with rendered frames, not with the clock. The trace (objects, state, events) is equal.
	frame: 0.03,
	/** @param {any} api */
	async script(api) {
		await api.play({ sim: false }); // the kit moves the player itself: Play starts no physics
		await api.wait(1500);
		await api.hud('Join as Player 1');
		await api.wait(1000);
		await api.hud('Start adventure');
		await api.wait(3000);
		await api.eval(COLLECT, 3);
		await api.wait(2000);
		await api.eval('(next) => { window.__dungeonRealms.game.travel(next); return true; }', 1);
		await api.wait(4000);
	}
};
