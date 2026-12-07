// play-replay session: Target Toss, stage 1. Two scripted throws through the module hook, then one
// real-mouse throw (hold to charge, release). About 13 s of game time.
module.exports = {
	slug: 'target-toss',
	seed: 2001,
	hook: '__targetToss',
	probe: '() => ({ cans: window.__targetToss.cans().length, balls: window.__targetToss.balls().length })',
	/** @param {any} api */
	async script(api) {
		await api.play();
		await api.wait(1500);
		await api.hud('1 · Tin cans');
		await api.wait(4000); // the deal and the intro countdown
		await api.call('throwAt', [-0.6, 1.5, 1.4], [-1.2, 1.3, -2.8], 13);
		await api.wait(2000);
		await api.call('throwAt', [-0.6, 1.5, 1.4], [-1.6, 1.15, -2.8], 13);
		await api.wait(2500);
		await api.mouse('move', 0.5, 0.35);
		await api.mouse('down');
		await api.wait(500);
		await api.mouse('up');
		await api.wait(2500);
	}
};
