'use strict';
// Shared by the build-with-code suites: a program heavy enough to matter (its geometry is past what a peer can take as
// plain numbers), and what a page holds of the model.
const PROGRAM = `// a stone ball on a plinth
const stone = material({ tile: 0.5, texture: texture(256, (u, v) => { const g = tileNoise(u, v, 6, 4) * 0.5 + 0.5; return { color: mix("#6d6a63", "#b9b4a7", g), rough: 0.6 + 0.3 * g, height: g }; }, { bump: 0.01 }) });
add(box(1, 0.3, 1, { bevel: 0.02 }).move(0, 0.15, 0).material(stone).name("plinth"));
add(sphere(0.5, { segments: 220 }).displace((p) => 0.02 * fbm(p[0] * 6, p[1] * 6, p[2] * 6)).move(0, 0.78, 0).material("#8a5a33").name("ball"));
log("done");`;

/** the model as `page` holds it @param {any} page @param {string} uuid */
const modelOn = (page, uuid) =>
	page.evaluate((/** @type {string} */ u) => {
		/** @type {any} */ let g;
		/** @type {any} */ (window).__tp.test.v1.objectsGroup.subscribe((/** @type {any} */ x) => (g = x))();
		const o = g?.getObjectByProperty('uuid', u);
		if (!o) return null;
		let tris = 0, meshes = 0, maps = 0;
		o.traverse((/** @type {any} */ m) => {
			if (!m.isMesh) return;
			meshes++;
			tris += (m.geometry.index?.count ?? m.geometry.attributes.position.count) / 3;
			for (const k of ['map', 'normalMap', 'roughnessMap']) if (m.material[k]?.image?.width) maps++;
		});
		return { name: o.name, meshes, tris, maps, pos: o.position.toArray().map((/** @type {number} */ n) => Math.round(n * 100) / 100) };
	}, uuid);
const same = (/** @type {any} */ a, /** @type {any} */ b) => !!a && !!b && JSON.stringify(a) === JSON.stringify(b);

/** the open question's card @param {any} page */
const card = (page) => page.locator('.tp-toast', { hasText: 'wants to run a program' }).last();

/** ask, press Allow on the host's card, wait for the answer @param {any} page @param {any} T @param {any} args */
async function build(page, T, args) {
	const q = await T('build_with_code', args);
	if (!q.confirmId) return q;
	await card(page).getByRole('button', { name: 'Allow', exact: true }).click({ timeout: 20000 });
	return T('build_with_code', { confirmId: q.confirmId, wait: 60 });
}

module.exports = { PROGRAM, modelOn, same, card, build };
