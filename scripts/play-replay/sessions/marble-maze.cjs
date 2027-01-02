// play-replay session: Marble Maze, maze 1. CLOSED LOOP while recording: a PD controller reads the
// marble and tilts the board along the def's solution path (the same one game-marble-maze.test.cjs
// rolls); every setTilt is logged with its session time, so the replay is open loop: it re-issues
// the tilts and never reads. A build that rolls differently then ends somewhere else.
const PATHS = require('../../templates/marble-maze.cjs').solutionPaths;

module.exports = {
	slug: 'marble-maze',
	seed: 2003,
	hook: '__marble',
	settle: { call: 5 }, // a tilt 20 times a second: nothing chunked follows it
	// The three coins of the shown maze spin by a fixed 0.05 rad per RENDERED frame (src/modules/marble/module.js,
	// `coin.rotation.y += 0.05`), not per second, so their angle counts frames, and the frame count before the
	// clock is paused differs from run to run (measured: 1 replay in 2 ends 0.1 rad = 2 frames off, all else
	// bit-equal). The spin is decoration; which coins are taken is in the vars (mmCoins) and stays compared.
	ignore: [/\/Coin \d/],
	prepare: '() => window.__marble.resetProgress()',
	probe: '() => ({ marble: window.__marble.marbleLocal(), status: window.__marble.vars().mmStatus })',
	/** @param {any} api */
	async script(api) {
		const path = PATHS[0];
		const MAX = 0.26;
		const clamp = (/** @type {number} */ v) => Math.max(-MAX, Math.min(MAX, +v.toFixed(4)));
		await api.play();
		await api.wait(1500);
		await api.hud('Start');
		await api.wait(1500);
		let i = 1;
		let last = await api.read('() => window.__marble.marbleLocal()');
		for (let tick = 0; tick < 300; tick++) {
			await api.wait(50);
			const st = await api.read('() => ({ p: window.__marble.marbleLocal(), status: window.__marble.vars().mmStatus })');
			if (st.status === 2) break;
			if (!st.p || !last) {
				last = st.p;
				continue;
			}
			const vx = (st.p[0] - last[0]) / 0.05;
			const vz = (st.p[2] - last[2]) / 0.05;
			last = st.p;
			const [tx, tz] = path[Math.min(i, path.length - 1)];
			const dx = tx - st.p[0];
			const dz = tz - st.p[2];
			if (Math.hypot(dx, dz) < 0.035 && i < path.length - 1) i++;
			await api.call('setTilt', clamp(2.2 * dz - 0.9 * vz), clamp(-(2.2 * dx - 0.9 * vx)));
		}
		await api.call('setTilt', 0, 0);
		await api.wait(1500);
	}
};
