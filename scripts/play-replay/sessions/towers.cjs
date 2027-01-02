// play-replay session: Towers, level 1 (Stack). The level deals its six cubes from the vault onto the
// racks; the player walks forward; the judge's own path ends the level.
module.exports = {
	slug: 'towers',
	seed: 2004,
	hook: '__towers',
	prepare: '() => window.__towers.resetProgress()',
	probe: '() => ({ pieces: window.__towers.pieces().length, vars: window.__towers.vars() })',
	/** @param {any} api */
	async script(api) {
		await api.play();
		await api.wait(1500);
		await api.hud('1 · Stack');
		await api.wait(4000);
		await api.key('down', 'KeyW');
		await api.wait(1000);
		await api.key('up', 'KeyW');
		await api.wait(1500);
		await api.call('finishNow', 'fail');
		await api.wait(2000);
	}
};
