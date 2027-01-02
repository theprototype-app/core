// mesh-msg-chunks (card multi-slot-mesh-message-too-big) — A MULTI-SLOT MESH OF ANY SIZE REACHES A PEER WHOLE.
//
// A mesh with a material array travels as ObjectLoader JSON, whose attributes and index are PLAIN NUMBER ARRAYS.
// The link's encoder walked an array one call per element, so an array of tens of thousands of numbers overflowed
// the call stack and the message never left (the send's catch counted nothing a person could see). The old guard
// counted position floats only (45,000), while an indexed mesh's INDEX is about twice that long.
// The host holds four 4-slot meshes with UVs: ~3k, ~7.5k and ~14.6k vertices (all under the 15k-vertex toJSON cap)
// and ~20k (over it: the glTF path, for contrast). Then:
//   1. B joins late: each arrives as ONE mesh, same vertex / index / uv counts, the host's groups, 4 slot colours,
//      and a fixed-camera render of it matches the host's render (pixels);
//   2. the host deletes the 14.6k mesh and undoes: B loses it and gets it back whole;
//   3. the host sent no message that failed to encode (wireErrors).
// Counterfactual (origin/lane/195-int 92b0b19f0): rows for the 7.5k and 14.6k meshes are red (B never holds them).
// Run: APP_URL=https://theprototype.app:<port>/ e2e-slot --dev . <port> -- node tests/e2e/mesh-multislot-size.test.cjs
const h = require('./helpers.cjs');

/** @param {any} peer @param {string} name @param {any} args */
const tool = (peer, name, args) =>
	peer.page.evaluate(([n, a]) => window.__tp.test.v1.aiTools.executeAiTool(n, a), [name, args]);
const SIZES = [
	['s3k', 60, 48],
	['s7k', 100, 74],
	['s14k', 140, 103],
	['s20k', 160, 124]
];
const COLORS = [0xff2020, 0x20ff20, 0x2020ff, 0xffd020];

/** what one peer holds for a uuid, with a 24x24 fixed-camera render of it @param {any} peer @param {string} uuid */
const read = (peer, uuid) =>
	peer.page.evaluate(async (u) => {
		const s = /** @type {any} */ (window).__tp.test.v1;
		const THREE = await s.THREE;
		let g;
		/** @type {any} */ (window).__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		const o = g.getObjectByProperty('uuid', u);
		if (!o) return { found: false };
		const geometry = o.geometry;
		const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
		/** @type {number[] | null} */
		let pixels = null;
		let renderError = '';
		try {
			let renderer;
			s.globalRenderer.subscribe((/** @type {any} */ r) => (renderer = r))();
			const N = 24;
			const target = new THREE.WebGLRenderTarget(N, N);
			const scene = new THREE.Scene();
			scene.add(new THREE.AmbientLight(0xffffff, 3));
			// the same geometry and slot order, flat colours: the picture depends on positions, index, groups and slot colours only
			const copy = new THREE.Mesh(
				geometry,
				mats.map((/** @type {any} */ m) => new THREE.MeshBasicMaterial({ color: m.color.getHex() }))
			);
			scene.add(copy);
			const camera = new THREE.OrthographicCamera(-1.1, 1.1, 1.1, -1.1, 0.1, 10);
			camera.position.set(2, 1.5, 2.5);
			camera.lookAt(0, 0, 0);
			const before = renderer.getRenderTarget();
			renderer.setRenderTarget(target);
			renderer.clear();
			renderer.render(scene, camera);
			const buffer = new Uint8Array(N * N * 4);
			renderer.readRenderTargetPixels(target, 0, 0, N, N, buffer);
			renderer.setRenderTarget(before);
			target.dispose();
			pixels = Array.from(buffer);
		} catch (e) {
			renderError = String(e);
		}
		return {
			found: true,
			type: o.type,
			children: o.children.filter((/** @type {any} */ c) => c.isMesh).length,
			vertices: geometry?.attributes?.position?.count ?? 0,
			index: geometry?.index?.count ?? 0,
			uvs: geometry?.attributes?.uv?.count ?? 0,
			slots: mats.length,
			groups: (geometry?.groups ?? []).map((/** @type {any} */ x) => ({
				start: x.start,
				count: x.count,
				materialIndex: x.materialIndex || 0
			})),
			colors: mats.map((/** @type {any} */ m) => m.color?.getHex?.()),
			pixels,
			renderError
		};
	}, uuid);
/** @param {any} peer @param {string} uuid */
const has = (peer, uuid) =>
	peer.page.evaluate((u) => {
		let g;
		/** @type {any} */ (window).__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
		return { found: !!g.getObjectByProperty('uuid', u) };
	}, uuid);
const sendErrors = (/** @type {any} */ peer) =>
	peer.page.evaluate(() =>
		JSON.stringify(
			/** @type {any} */ (window.__tp.test.v1.wireErrors.wireErrors() ?? []).filter(
				(/** @type {any} */ e) => /send|encode|pack|frame/i.test(e.type)
			)
		)
	);
/** how far two renders are apart: the share of pixels whose colour differs by more than 24 in a channel */
const pixelGap = (/** @type {number[]} */ a, /** @type {number[]} */ b) => {
	let off = 0;
	for (let i = 0; i < a.length; i += 4)
		if (
			Math.abs(a[i] - b[i]) > 24 ||
			Math.abs(a[i + 1] - b[i + 1]) > 24 ||
			Math.abs(a[i + 2] - b[i + 2]) > 24
		)
			off++;
	return off / (a.length / 4);
};
const painted = (/** @type {number[]} */ p) => {
	const seen = new Set();
	for (let i = 0; i < p.length; i += 4)
		if (p[i] + p[i + 1] + p[i + 2] > 60)
			seen.add((p[i] > 128 ? 4 : 0) + (p[i + 1] > 128 ? 2 : 0) + (p[i + 2] > 128 ? 1 : 0));
	return seen.size;
};

h.run(async () => {
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const made = await A.page.evaluate(
		async ([sizes, colors]) => {
			const s = /** @type {any} */ (window).__tp.test.v1;
			const THREE = await s.THREE;
			let g;
			/** @type {any} */ (window).__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
			/** @type {Record<string, string>} */
			const out = {};
			sizes.forEach((/** @type {any} */ [key, w, hh], /** @type {number} */ i) => {
				const geometry = new THREE.BufferGeometry().copy(new THREE.SphereGeometry(1, w, hh));
				const n = geometry.index.count;
				const cuts = [0, 3 * Math.floor(n / 12), 3 * Math.floor(n / 6), 3 * Math.floor(n / 4.5), n];
				geometry.clearGroups();
				[2, 0, 3, 1].forEach((slot, k) => geometry.addGroup(cuts[k], cuts[k + 1] - cuts[k], slot));
				const mesh = new THREE.Mesh(
					geometry,
					colors.map((/** @type {number} */ c) => new THREE.MeshStandardMaterial({ color: c }))
				);
				mesh.name = 'Four slots ' + key;
				mesh.position.set(i * 2.5 - 4, 1, 0);
				g.add(mesh);
				out[key] = mesh.uuid;
			});
			s.commandsHandler.pokeScene?.();
			return out;
		},
		[SIZES, COLORS]
	);
	/** @type {Record<string, any>} */
	const want = {};
	for (const [key] of SIZES) want[key] = await read(A, made[key]);
	console.log(
		'host: ' + SIZES.map(([k]) => `${k} ${want[k].vertices}v ${want[k].index}i`).join(', ')
	);
	h.check(
		want.s14k.vertices < 15000 && want.s14k.index > 45000,
		`premise: the 14k mesh is under the 15k-vertex toJSON cap with an index of ${want.s14k.index} numbers`
	);
	h.check(
		want.s20k.vertices > 15000,
		`premise: the 20k mesh is over the cap (${want.s20k.vertices} vertices: the glTF path)`
	);
	h.check(
		!!want.s3k.pixels && painted(want.s3k.pixels) >= 3,
		`premise: the host's render shows the slots (${want.s3k.pixels ? painted(want.s3k.pixels) : 0} colours) ${want.s3k.renderError}`
	);

	console.log('\n=== 1. a late joiner gets every size whole ===');
	const B = await h.setupPageQuiet(browser, 'B', [A]);
	await h.connect(B, A);
	const whole = async (/** @type {string} */ key, /** @type {string} */ tag) => {
		const w = want[key];
		await h.eventually(
			() => has(B, made[key]),
			(r) => r.found,
			`${tag} ${key}: B holds the host's object`,
			key === 's3k' || tag !== '1.' ? 60000 : 15000
		);
		await B.page.waitForTimeout(800);
		const r = await read(B, made[key]);
		if (!r.found) return;
		h.check(
			r.type === 'Mesh' && r.children === 0,
			`${tag} ${key}: ONE mesh on B (${r.type}, ${r.children} mesh children)`
		);
		h.check(
			r.vertices === w.vertices && r.index === w.index && r.uvs === w.uvs,
			`${tag} ${key}: vertex / index / uv counts ${r.vertices}/${r.index}/${r.uvs} (host ${w.vertices}/${w.index}/${w.uvs})`
		);
		h.check(
			r.slots === 4 && JSON.stringify(r.colors) === JSON.stringify(w.colors),
			`${tag} ${key}: 4 slots, the host's colour on each (${r.slots}: ${(r.colors ?? []).map((/** @type {any} */ c) => c?.toString(16)).join(', ')})`
		);
		h.check(
			JSON.stringify(r.groups) === JSON.stringify(w.groups),
			`${tag} ${key}: the host's groups exactly`
		);
		const gap = r.pixels && w.pixels ? pixelGap(r.pixels, w.pixels) : 1;
		h.check(
			gap <= 0.02 && !!r.pixels && painted(r.pixels) >= 3,
			`${tag} ${key}: B's render matches the host's (${(gap * 100).toFixed(1)}% of pixels differ) ${r.renderError}`
		);
	};
	for (const [key] of SIZES) await whole(key, '1.');

	console.log('\n=== 2. delete + undo on the host: the peer gets it back whole ===');
	const gone = await tool(A, 'delete_objects', { uuids: [made.s14k] });
	h.check(
		gone?.deleted === 1,
		'2. the host deletes the 14.6k mesh: ' + JSON.stringify(gone).slice(0, 160)
	);
	await h.eventually(
		() => has(B, made.s14k),
		(r) => !r.found,
		'2. B drops the deleted mesh',
		30000
	);
	await A.page.evaluate(() => /** @type {any} */ (window).__tp.test.v1.history.undo());
	await h.eventually(
		() => has(A, made.s14k),
		(r) => r.found,
		'2. the host has it back after undo',
		30000
	);
	await whole('s14k', '2.');

	console.log('\n=== 3. nothing failed to leave the host ===');
	const errors = await sendErrors(A);
	h.check(errors === '[]', '3. the host counted no send failure: ' + errors.slice(0, 300));
	await h.finish(browser);
});
