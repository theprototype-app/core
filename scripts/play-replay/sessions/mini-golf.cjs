// play-replay session: Mini Golf, hole 1. Tee off, two putts toward the cup through the module hook.
module.exports = {
	slug: 'mini-golf',
	seed: 2002,
	hook: '__minigolf',
	probe: '() => window.__minigolf.ball()',
	/** @param {any} api */
	async script(api) {
		await api.play();
		await api.wait(1500);
		await api.hud('Tee off');
		await api.wait(2500);
		await api.call('puttAt', [-12.5, 0.1, -4.5], 1.4);
		await api.wait(5000);
		await api.call('puttAt', [-12.5, 0.1, -4.5], 0.8);
		await api.wait(4000);
	}
};
