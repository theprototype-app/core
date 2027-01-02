// In-page section "rounded-box" of the author build. It runs INSIDE the app page: index.cjs sends its
// source text there, so it may use only its own locals and the shared bag `c` (no require, no outer names).
module.exports = async function sectionRoundedBox(c) {
	const { T } = c;
	// 30 author-kit: a ROUNDED box. Core's Box params carry no bevel, so this is a port of
	// three/examples' RoundedBoxGeometry (MIT) — same vertex placement, normals and UVs —
	// BAKED into a plain BufferGeometry: toJSON writes a subclass's `type` and ObjectLoader
	// cannot rebuild 'RoundedBoxGeometry', while a plain BufferGeometry round-trips its
	// buffers. @param {number} width @param {number} height @param {number} depth
	// @param {number} segments @param {number} radius
	const roundedBox = (width, height, depth, segments, radius) => {
		const total = segments * 2 + 1;
		radius = Math.min(width / 2, height / 2, depth / 2, radius);
		const src = new T.BoxGeometry(1, 1, 1, total, total, total).toNonIndexed();
		const positions = src.attributes.position.array;
		const normals = src.attributes.normal.array;
		const uvs = src.attributes.uv.array;
		const position = new T.Vector3();
		const normal = new T.Vector3();
		const temp = new T.Vector3();
		const faceDir = new T.Vector3();
		const box = new T.Vector3(width, height, depth).divideScalar(2).subScalar(radius);
		const faceTris = positions.length / 6;
		const half = 0.5 / total;
		/** @param {string} uvAxis @param {string} projAxis @param {number} side */
		const getUv = (uvAxis, projAxis, side) => {
			const arc = (2 * Math.PI * radius) / 4;
			const centre = Math.max(side - 2 * radius, 0);
			temp.copy(normal);
			/** @type {any} */ (temp)[projAxis] = 0;
			temp.normalize();
			const arcUv = (0.5 * arc) / (arc + centre);
			const arcAngle = 1.0 - temp.angleTo(faceDir) / (Math.PI / 4);
			if (Math.sign(/** @type {any} */ (temp)[uvAxis]) === 1) return arcAngle * arcUv;
			return centre / (arc + centre) + arcUv + arcUv * (1.0 - arcAngle);
		};
		for (let i = 0, j = 0; i < positions.length; i += 3, j += 2) {
			position.fromArray(positions, i);
			normal.copy(position);
			normal.x -= Math.sign(normal.x) * half;
			normal.y -= Math.sign(normal.y) * half;
			normal.z -= Math.sign(normal.z) * half;
			normal.normalize();
			positions[i] = box.x * Math.sign(position.x) + normal.x * radius;
			positions[i + 1] = box.y * Math.sign(position.y) + normal.y * radius;
			positions[i + 2] = box.z * Math.sign(position.z) + normal.z * radius;
			normals[i] = normal.x;
			normals[i + 1] = normal.y;
			normals[i + 2] = normal.z;
			const face = Math.floor(i / faceTris);
			if (face === 0) {
				faceDir.set(1, 0, 0);
				uvs[j] = getUv('z', 'y', depth);
				uvs[j + 1] = 1.0 - getUv('y', 'z', height);
			} else if (face === 1) {
				faceDir.set(-1, 0, 0);
				uvs[j] = 1.0 - getUv('z', 'y', depth);
				uvs[j + 1] = 1.0 - getUv('y', 'z', height);
			} else if (face === 2) {
				faceDir.set(0, 1, 0);
				uvs[j] = 1.0 - getUv('x', 'z', width);
				uvs[j + 1] = getUv('z', 'x', depth);
			} else if (face === 3) {
				faceDir.set(0, -1, 0);
				uvs[j] = 1.0 - getUv('x', 'z', width);
				uvs[j + 1] = 1.0 - getUv('z', 'x', depth);
			} else if (face === 4) {
				faceDir.set(0, 0, 1);
				uvs[j] = 1.0 - getUv('x', 'y', width);
				uvs[j + 1] = 1.0 - getUv('y', 'x', height);
			} else {
				faceDir.set(0, 0, -1);
				uvs[j] = getUv('x', 'y', width);
				uvs[j + 1] = 1.0 - getUv('y', 'x', height);
			}
		}
		const geo = new T.BufferGeometry();
		geo.setAttribute('position', new T.BufferAttribute(positions, 3));
		geo.setAttribute('normal', new T.BufferAttribute(normals, 3));
		geo.setAttribute('uv', new T.BufferAttribute(uvs, 2));
		return geo;
	};
	Object.assign(c, { roundedBox });
};
