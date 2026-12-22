// play-replay session: Waves. Play, let the first wave walk at the crystal, hit the first living
// enemy twice through the module's engine (the path a click takes), and let the run go on.
const HIT = '() => { const s = window.__waves.snapshot()[0]; const e = (s?.enemies ?? []).find((x) => x.alive !== false && !x.dead); if (e) window.__waves.engine.hit(e.uuid, 12); return !!e; }';
module.exports = {
	slug: 'waves',
	seed: 2009,
	modules: ['health', 'waves'],
	// the figures' models are decoded in real time, and a walk cycle starts when its model is there: all of them first
	ready: '() => { const s = Object.values(window.__waves?.assets?.status?.() ?? {}); return s.length > 0 && s.every((x) => x === "ready" || x === "failed"); }',
	probe: '() => { const s = window.__waves.snapshot()[0]; return s ? { running: s.running, started: s.started, alive: s.alive, wave: s.wave } : null; }',
	/** @param {any} api */
	async script(api) {
		await api.play();
		await api.wait(1500);
		await api.hud('Play');
		await api.wait(5000);
		await api.eval(HIT);
		await api.wait(1500);
		await api.eval(HIT);
		await api.wait(6000);
	}
};
