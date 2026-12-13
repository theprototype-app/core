// play-replay session: Jam Room. Start jam, the three-second count-in, then the transport runs at
// 240 BPM: eight bars are eight seconds, and the session completes. This is the one kept game whose
// graph holds nodes the convert step changes (15: Math, Compare, Gate, Select around the bar count).
module.exports = {
	slug: 'jam-room',
	seed: 2007,
	modules: ['music-lab', 'music-fx'],
	// a best tempo from an earlier run on this profile would change the start and the end screen
	prepare: '() => { for (let i = localStorage.length - 1; i >= 0; i--) { const k = localStorage.key(i) ?? ""; if (/:jam-(best|last)-bpm$/.test(k)) localStorage.removeItem(k); } }',
	probe: '() => ({ transport: window.__tp.test.v1.musicClock.transportState(), hud: (document.querySelector("#hud-layer")?.textContent ?? "").replace(/\\s+/g, " ").trim().slice(0, 240) })',
	/** @param {any} api */
	async script(api) {
		await api.play();
		await api.wait(1500);
		await api.hud('Start jam');
		await api.wait(5000);
		await api.eval('() => { const m = window.__tp.test.v1.musicClock; m.setBpm(240); m.playTransport(); return true; }');
		await api.wait(10000);
		await api.eval('() => { window.__tp.test.v1.musicClock.stopTransport?.(); return true; }');
		await api.wait(1500);
	}
};
