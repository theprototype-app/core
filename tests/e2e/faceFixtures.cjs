// A head with a face, for the face suites (face-shapes, face-module-api): the model file, placing it, reading it back.
/** a closed snout along +x, 2 m long, with blink (the upper back rises 5 cm) and snarl (the upper front rises 8 cm); clip = a Face clip, shapes = false: a plain one */
function snout(clip, shapes = true) {
	const P = [], N = [], I = [], rings = 41, around = 24, r = 0.2;
	for (let i = 0; i < rings; i++) for (let a = 0; a < around; a++) { const t = (a / around) * Math.PI * 2; P.push((i / (rings - 1)) * 2, Math.cos(t) * r, Math.sin(t) * r); N.push(0, Math.cos(t), Math.sin(t)); }
	for (let i = 0; i + 1 < rings; i++) for (let a = 0; a < around; a++) { const b = (a + 1) % around, q = i * around; I.push(q + a, q + b, q + around + a, q + b, q + around + b, q + around + a); }
	const c0 = P.length / 3, e = (rings - 1) * around;
	P.push(0, 0, 0, 2, 0, 0); N.push(-1, 0, 0, 1, 0, 0);
	for (let a = 0; a < around; a++) { const b = (a + 1) % around; I.push(c0, b, a, c0 + 1, e + a, e + b); }
	const n = P.length / 3;
	const lift = (from, to, by) => Array.from({ length: n }, (_, v) => [0, P[v * 3] >= from && P[v * 3] <= to && P[v * 3 + 1] > 0.1 ? by : 0, 0]).flat();
	const bin = [], accessors = [], bufferViews = [];
	let size = 0;
	const add = (array, type, more = {}) => {
		const b = Buffer.from(array.buffer, array.byteOffset, array.byteLength);
		bufferViews.push({ buffer: 0, byteOffset: size, byteLength: b.length });
		accessors.push({ bufferView: bufferViews.length - 1, componentType: array instanceof Uint32Array ? 5125 : 5126, count: array.length / { SCALAR: 1, VEC3: 3 }[type], type, ...more });
		bin.push(b); size += b.length;
		return accessors.length - 1;
	};
	const span = (a) => ({ min: [0, 1, 2].map((k) => Math.min(...a.filter((_, i) => i % 3 === k))), max: [0, 1, 2].map((k) => Math.max(...a.filter((_, i) => i % 3 === k))) });
	const vec = (a) => add(Float32Array.from(a), 'VEC3', span([...Float32Array.from(a)]));
	const prim = { attributes: { POSITION: vec(P), NORMAL: vec(N) }, indices: add(Uint32Array.from(I), 'SCALAR'), targets: [{ POSITION: vec(lift(0.4, 0.8, 0.05)) }, { POSITION: vec(lift(1.5, 1.9, 0.08)) }], material: 0 };
	const animations = clip ? [{ name: 'Face', samplers: [{ input: add(Float32Array.from([0, 0.5, 1, 1.5]), 'SCALAR', { min: [0], max: [1.5] }), output: add(Float32Array.from([0, 0, 1, 0, 0, 1, 0, 0]), 'SCALAR'), interpolation: 'LINEAR' }], channels: [{ sampler: 0, target: { node: 0, path: 'weights' } }] }] : undefined;
	if (!shapes) delete prim.targets;
	const json = { asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: 'Snout', mesh: 0 }], meshes: [{ primitives: [prim], ...(shapes ? { weights: [0, 0], extras: { targetNames: ['blink', 'snarl'] } } : {}) }], materials: [{ pbrMetallicRoughness: { baseColorFactor: [0.6, 0.4, 0.2, 1], metallicFactor: 0 } }], ...(animations ? { animations } : {}), accessors, bufferViews, buffers: [{ byteLength: size }] };
	let text = JSON.stringify(json); text += ' '.repeat((4 - (text.length % 4)) % 4);
	const head = Buffer.alloc(20), chunk = Buffer.alloc(8), total = 28 + text.length + size;
	head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(total, 8); head.writeUInt32LE(text.length, 12); head.writeUInt32LE(0x4e4f534a, 16);
	chunk.writeUInt32LE(size, 0); chunk.writeUInt32LE(0x004e4942, 4);
	return Buffer.concat([head, Buffer.from(text), chunk, ...bin]).toString('base64');
}
const place = (page, b64, name) =>
	page.evaluate(async ({ b64, name }) => {
		const s = window.__tp.test.v1;
		const group = await new Promise((r) => s.objectsGroup.subscribe((g) => r(g))());
		const had = new Set(group.children.map((c) => c.uuid));
		await s.fileHandler.importFile(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name + '.glb'), name, undefined, [0, 0, 0]);
		for (let i = 0; i < 300; i++) { const o = group.children.find((c) => !had.has(c.uuid)); if (o) return o.uuid; await new Promise((r) => setTimeout(r, 100)); }
		return null;
	}, { b64, name });

/** bones, clips, held face, and for each shape: weight, its largest difference, how far that point is DRAWN from where it rests */
const facts = (page, uuid) =>
	page.evaluate((u) => {
		const s = window.__tp.test.v1;
		let root = null;
		s.objectsGroup.subscribe((g) => (root = g?.getObjectByProperty('uuid', u) ?? null))();
		if (!root) return null;
		const out = { bones: 0, clips: s.animatedImports.clipInfo(u).map((c) => c.name), held: root.userData.vrmExpressions ?? {}, shapes: {} };
		root.traverse((o) => {
			if (o.isBone) out.bones++;
			if (!o.isMesh || !o.morphTargetDictionary) return;
			for (const [name, i] of Object.entries(o.morphTargetDictionary)) {
				const a = o.geometry.morphAttributes.position?.[i];
				if (!a) continue;
				let max = 0, at = 0;
				for (let k = 0; k < a.count; k++) { const d = Math.hypot(a.getX(k), a.getY(k), a.getZ(k)); if (d > max) (max = d), (at = k); }
				const w = [...o.morphTargetInfluences], x = o.getVertexPosition(at, new s.THREE.Vector3()).clone();
				o.morphTargetInfluences.fill(0);
				const y = o.getVertexPosition(at, new s.THREE.Vector3()).clone();
				w.forEach((v, j) => (o.morphTargetInfluences[j] = v));
				out.shapes[name] = { w: +w[i].toFixed(3), max: +max.toFixed(4), drawn: +x.distanceTo(y).toFixed(4) };
			}
		});
		return out;
	}, uuid);
module.exports = { snout, place, facts };
