// play-replay session: Football, one player. Join RED, start the match through the module, the kick-off is served and
// the ball rolls; the player walks at it.
module.exports = {
	slug: 'football',
	seed: 2010,
	modules: ['football'],
	probe: '() => { const s = window.__football.snapshot(); return { started: s.started, serves: s.serves, score: s.score, ball: s.ball }; }',
	/** @param {any} api */
	async script(api) {
		await api.play();
		await api.wait(1500);
		await api.hud('Join RED');
		await api.wait(1000);
		// one player: the module's own start (it fills the teams), the path the toolbox's Start takes
		await api.eval('() => window.__football.game.act("start")');
		await api.wait(6000);
		await api.key('down', 'KeyW');
		await api.wait(2500);
		await api.key('up', 'KeyW');
		await api.wait(4000);
	}
};
