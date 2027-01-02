// A guest draws a texture turned about its middle the same as the host (card join-drops-texture-center).
//
// glTF's KHR_texture_transform has no centre, so the join snapshot (GLTFExporter) dropped texture.center: a
// rotation made before set_uv's pivot moved to the corner (centre 0.5, 0.5, as a 1.84 scene carries it) reached
// a guest turned about the corner. The export now folds the centre into the offset (uvCenterExport.js).
//
// Rows (the network rewrite must keep them green):
//  1. premise: the host's map is turned about its middle, and its UV matrix differs from the same transform
//     turned about the corner (so a dropped centre is visible in the matrix).
//  2. a late joiner B: the same UV matrix as the host.
//  3. B: the map drawn alone on a unit plane matches the host's pixels.
//  4. a new corner-pivot rotation (no centre) still matches (nothing else moved).
const h = require('./helpers.cjs');

const ROT = 0.6;

/** make a box with a checker map and give its map the transform, on THIS page only (a late joiner gets it
 * from the join snapshot). @returns {Promise<string>} the box uuid */
const texturedBox = (page, center) =>
	page.evaluate(
		({ ROT, center }) => {
			const T = window.__tp.test.v1;
			const THREE = T.THREE;
			T.commandsHandler.sceneCommand('/create box');
			return new Promise((resolve) =>
				T.objectsGroup.subscribe((g) => {
					const box = g.children[g.children.length - 1];
					const c = document.createElement('canvas');
					c.width = c.height = 32;
					const x = c.getContext('2d');
					for (let i = 0; i < 4; i++)
						for (let j = 0; j < 4; j++) {
							x.fillStyle = (i + j) % 2 ? '#e03020' : '#20a0e0';
							x.fillRect(i * 8, j * 8, 8, 8);
						}
					x.fillStyle = '#f0f020';
					x.fillRect(0, 0, 8, 16); // not symmetric: a turn about another pivot shows
					const map = new THREE.CanvasTexture(c);
					map.colorSpace = THREE.SRGBColorSpace; // a base colour map, as glTF brings it back
					map.wrapS = map.wrapT = THREE.RepeatWrapping;
					map.repeat.set(2, 2);
					map.rotation = ROT;
					map.center.set(center, center);
					box.material.map = map;
					box.material.needsUpdate = true;
					resolve(box.uuid);
				})()
			);
		},
		{ ROT, center }
	);

/** the box's map: its UV matrix and the map drawn alone on a unit plane (own renderer, 32 x 32) */
const lookOf = (page, uuid) =>
	page.evaluate((u) => {
		const T = window.__tp.test.v1;
		const THREE = T.THREE;
		let o;
		T.objectsGroup.subscribe((g) => (o = g?.getObjectByProperty('uuid', u)))();
		const map = o?.material?.map;
		if (!map?.image) return { missing: !o, noMap: !!o };
		if (map.matrixAutoUpdate) map.updateMatrix();
		const r = new THREE.WebGLRenderer({ preserveDrawingBuffer: true });
		r.setSize(32, 32, false);
		const scene = new THREE.Scene();
		scene.add(new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map })));
		const cam = new THREE.OrthographicCamera(-0.5, 0.5, 0.5, -0.5, 0.1, 10);
		cam.position.z = 1;
		r.render(scene, cam);
		const gl = r.getContext();
		const px = new Uint8Array(32 * 32 * 4);
		gl.readPixels(0, 0, 32, 32, gl.RGBA, gl.UNSIGNED_BYTE, px);
		r.dispose();
		return { matrix: map.matrix.elements.slice(), center: [map.center.x, map.center.y], px: Array.from(px) };
	}, uuid);

const matDiff = (a, b) => Math.max(...a.matrix.map((v, i) => Math.abs(v - b.matrix[i])));
const pxDiff = (a, b) => a.px.reduce((s, v, i) => s + Math.abs(v - b.px[i]), 0) / a.px.length;

/** wait for B's copy of the box to carry its map */
const guestLook = async (page, uuid) => {
	let look = null;
	await h.eventually(
		async () => (look = await lookOf(page, uuid)),
		(l) => !!l?.matrix,
		'the guest has the box with its map',
		30000
	);
	return look;
};

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A');
	const B = await h.setupPage(browser, 'B');

	const middle = await texturedBox(A.page, 0.5);
	const corner = await texturedBox(A.page, 0);
	const hostMiddle = await lookOf(A.page, middle);
	const hostCorner = await lookOf(A.page, corner);
	h.check(
		hostMiddle.center.join() === '0.5,0.5' && matDiff(hostMiddle, hostCorner) > 0.1,
		`1. premise: the host turns the map about its middle, a matrix the corner pivot does not give (diff ${matDiff(hostMiddle, hostCorner).toFixed(3)})`
	);

	await h.connect(B, A);
	const guestMiddle = await guestLook(B.page, middle);
	const guestCorner = await guestLook(B.page, corner);
	console.log('  host  ' + JSON.stringify(hostMiddle.matrix.map((v) => +v.toFixed(4))));
	console.log('  guest ' + JSON.stringify(guestMiddle.matrix.map((v) => +v.toFixed(4))));
	h.check(matDiff(guestMiddle, hostMiddle) <= 1e-4, `2. guest: the same UV matrix as the host for a middle turn (max diff ${matDiff(guestMiddle, hostMiddle).toFixed(5)})`);
	h.check(pxDiff(guestMiddle, hostMiddle) <= 2, `3. guest: the map draws the same (mean |diff| ${pxDiff(guestMiddle, hostMiddle).toFixed(2)} / 255)`);
	h.check(matDiff(guestCorner, hostCorner) <= 1e-4 && pxDiff(guestCorner, hostCorner) <= 2, `4. guest: a corner turn still matches (matrix ${matDiff(guestCorner, hostCorner).toFixed(5)}, pixels ${pxDiff(guestCorner, hostCorner).toFixed(2)})`);

	await h.finish(browser);
});
