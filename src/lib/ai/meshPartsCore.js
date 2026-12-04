// 110-named-parts: the pure half of edit_mesh's named parts: the summary (name, faces, triangles, area, bounds) and
// the app's own guess at a mesh's parts ({parts: "suggest"}: by shells, then by creases, with left / right named by
// the mirror). Numbers in, plain rows out: no scene, no THREE.

const r3 = (/** @type {number} */ n) => Math.round(n * 1000) / 1000;

/** @param {any} a @param {any} b @param {any} c */
function triArea(a, b, c) {
	const ux = b.x - a.x,
		uy = b.y - a.y,
		uz = b.z - a.z;
	const vx = c.x - a.x,
		vy = c.y - a.y,
		vz = c.z - a.z;
	const x = uy * vz - uz * vy,
		y = uz * vx - ux * vz,
		z = ux * vy - uy * vx;
	return Math.sqrt(x * x + y * y + z * z) / 2;
}

/**
 * Area and local bounds of some triangles. @param {any[]} tris readTriangles rows @param {Iterable<number>} list
 * @returns {{ area: number, bounds: { min: number[], max: number[] } | null }}
 */
export function measureTris(tris, list) {
	let area = 0;
	const min = [Infinity, Infinity, Infinity];
	const max = [-Infinity, -Infinity, -Infinity];
	for (const t of list) {
		const tri = tris[t];
		if (!tri) continue;
		area += triArea(tri[0], tri[1], tri[2]);
		for (const v of tri) {
			const p = [v.x, v.y, v.z];
			for (let k = 0; k < 3; k++) {
				if (p[k] < min[k]) min[k] = p[k];
				if (p[k] > max[k]) max[k] = p[k];
			}
		}
	}
	return {
		area: r3(area),
		bounds: Number.isFinite(min[0]) ? { min: min.map(r3), max: max.map(r3) } : null
	};
}

/**
 * The parts list a mesh summary carries: each part's face count (faces of the partition that have a triangle in it),
 * triangles, area (m2, local) and local bounds. @param {{ names: string[], bits: ArrayLike<number> } | null} parts
 * @param {any[]} tris @param {number[][]} partition @returns {{ name: string, faces: number, triangles: number, area: number, bounds: any }[]}
 */
export function partsSummary(parts, tris, partition) {
	if (!parts) return [];
	const faceOfTri = new Int32Array(tris.length).fill(-1);
	partition.forEach((face, f) => face.forEach((t) => (faceOfTri[t] = f)));
	return parts.names.map((name, i) => {
		const bit = 1 << i;
		/** @type {number[]} */
		const list = [];
		const faces = new Set();
		for (let t = 0; t < parts.bits.length; t++)
			if (parts.bits[t] & bit) {
				list.push(t);
				faces.add(faceOfTri[t]);
			}
		return { name, faces: faces.size, triangles: list.length, ...measureTris(tris, list) };
	});
}

const SIDE_WORDS = [
	['right', 'left'],
	['top', 'bottom'],
	['front', 'back']
];

/** a direction word for a normal @param {number[]} n */
function facingWord(n) {
	const a = n.map(Math.abs);
	const k = a.indexOf(Math.max(...a));
	return SIDE_WORDS[k][n[k] >= 0 ? 0 : 1];
}

/**
 * The app's own guess at a mesh's parts: its SHELLS when it has more than one, else the regions its CREASES bound
 * (faces joined across an edge where they meet flatter than `angle`), each named by where it faces; two regions that
 * mirror each other across x = 0 are named left and right. Nothing is saved.
 * @param {{ faces: { index: number, tris: number[], normal: number[], centroid: number[] }[], edges: { faces: number[] }[] }} topo
 * @param {any[]} tris @param {{ angle?: number, max?: number }} [options]
 * @returns {{ by: 'shells' | 'creases' | 'whole', parts: { name: string, faces: number[], triangles: number, area: number, bounds: any }[] }}
 */
export function suggestParts(topo, tris, options = {}) {
	const cos = Math.cos(((options.angle ?? 30) * Math.PI) / 180);
	const max = options.max ?? 24;
	const n = topo.faces.length;
	const groupsBy = (/** @type {(a: number, b: number) => boolean} */ join) => {
		const parent = Array.from({ length: n }, (_, i) => i);
		const find = (/** @type {number} */ i) => {
			while (parent[i] !== i) i = parent[i] = parent[parent[i]];
			return i;
		};
		for (const e of topo.edges)
			for (let i = 1; i < e.faces.length; i++)
				if (join(e.faces[0], e.faces[i])) parent[find(e.faces[0])] = find(e.faces[i]);
		/** @type {Map<number, number[]>} */
		const by = new Map();
		for (let f = 0; f < n; f++) {
			const r = find(f);
			if (!by.has(r)) by.set(r, []);
			/** @type {number[]} */ (by.get(r)).push(f);
		}
		return [...by.values()];
	};
	const dot = (/** @type {number[]} */ a, /** @type {number[]} */ b) =>
		a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
	let by = /** @type {'shells' | 'creases' | 'whole'} */ ('shells');
	let groups = groupsBy(() => true);
	if (groups.length < 2) {
		by = 'creases';
		groups = groupsBy((a, b) => dot(topo.faces[a].normal, topo.faces[b].normal) >= cos - 1e-9);
		if (groups.length < 2 || groups.length > max) {
			by = 'whole';
			groups = [topo.faces.map((f) => f.index)];
		}
	}
	const rows = groups.map((faces) => {
		const list = faces.flatMap((f) => topo.faces[f].tris);
		const m = measureTris(tris, list);
		const normal = [0, 0, 0];
		const centre = [0, 0, 0];
		for (const f of faces)
			for (let k = 0; k < 3; k++) {
				normal[k] += topo.faces[f].normal[k];
				centre[k] += topo.faces[f].centroid[k] / faces.length;
			}
		return { faces, triangles: list.length, ...m, normal, centre };
	});
	rows.sort((a, b) => b.area - a.area || a.faces[0] - b.faces[0]);
	const size =
		rows.reduce(
			(s, r) =>
				Math.max(
					s,
					...(r.bounds ? r.bounds.max.map((v, k) => v - /** @type {any} */ (r.bounds).min[k]) : [0])
				),
			0
		) || 1;
	const eps = size * 0.02;
	/** @type {string[]} */
	const names = rows.map((r) =>
		by === 'whole' ? 'whole' : by === 'shells' ? 'shell' : facingWord(r.normal)
	);
	// the mirror: a pair of regions whose centres mirror across x = 0 and whose areas match are left and right
	rows.forEach((r, i) => {
		if (Math.abs(r.centre[0]) < eps || names[i].startsWith('left') || names[i].startsWith('right'))
			return;
		const j = rows.findIndex(
			(o, k) =>
				k !== i &&
				Math.abs(o.centre[0] + r.centre[0]) < eps &&
				Math.abs(o.centre[1] - r.centre[1]) < eps &&
				Math.abs(o.centre[2] - r.centre[2]) < eps &&
				Math.abs(o.area - r.area) <= Math.max(r.area, o.area) * 0.05
		);
		if (j < 0 || names[j].startsWith('left') || names[j].startsWith('right')) return;
		const base = names[i] === names[j] ? names[i] : names[i];
		names[i] = (r.centre[0] > 0 ? 'right ' : 'left ') + base;
		names[j] = (r.centre[0] > 0 ? 'left ' : 'right ') + base;
	});
	/** @type {Map<string, number>} */
	const seen = new Map();
	return {
		by,
		parts: rows.slice(0, max).map((r, i) => {
			const c = (seen.get(names[i]) ?? 0) + 1;
			seen.set(names[i], c);
			const name =
				c === 1 && names.filter((x) => x === names[i]).length === 1 ? names[i] : names[i] + ' ' + c;
			return { name, faces: r.faces, triangles: r.triangles, area: r.area, bounds: r.bounds };
		})
	};
}
