// play-replay session: Race, one driver. Claim car 1, Start, wait out the lights, then a scripted
// throttle and a little steering through the module's driver stream (the path the keys take).
module.exports = {
	slug: 'race',
	seed: 2006,
	hook: '__race',
	probe: '() => ({ phase: window.__race.phase(), lap: window.__race.mine().lap, board: window.__race.board() })',
	/** @param {any} api */
	async script(api) {
		await api.play();
		await api.wait(1500);
		await api.call('claim', 'Race car 1');
		await api.wait(1000);
		await api.hud('Start');
		await api.wait(5000);
		await api.call('drive', 1, 0);
		await api.wait(3000);
		await api.call('drive', 1, 0.3);
		await api.wait(1500);
		await api.call('drive', 0.6, -0.2);
		await api.wait(1500);
		await api.call('drive', 0, 0);
		await api.wait(1500);
	}
};
