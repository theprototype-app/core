// 108 M3: a loft record -> ONE BufferGeometry (three + the pure builder), and the Inspector's Geometry rows.
// Part of the vector CORE chunk (vectorCore.js re-exports it): nothing here is on the boot path, and a loft adds
// no chunk of its own. The geometry is non-indexed with normals, uvs and the face partition (`__topo`), the shape
// Edit Mesh commits, so opening a loft in Edit Mesh starts from its quads.
import * as THREE from 'three';
import { buildLoftArrays } from './loftCore.js';

/** sweep-only / loft-only rows @param {string} mode */
const forMode = (mode) => (/** @type {any} */ p) => p?.mode === mode;

/** the Inspector rows (GEOMETRY_PARAMS' ParamSpec); the outlines and the path are not rows, they come from shapes */
export const LOFT_PARAMS = [
	{ key: 'twist', label: 'Twist', kind: 'slider', min: -720, max: 720, step: 5, def: 0, show: forMode('sweep'), title: 'Degrees the profile turns over the whole path (a closed path turns in whole turns)' },
	{ key: 'scaleStart', label: 'Start scale', kind: 'slider', min: 0.05, max: 4, step: 0.05, def: 1, show: forMode('sweep'), title: 'Size of the profile at the start of the path' },
	{ key: 'scaleEnd', label: 'End scale', kind: 'slider', min: 0.05, max: 4, step: 0.05, def: 1, show: (/** @type {any} */ p) => p?.mode === 'sweep' && !p.pathClosed, title: 'Size of the profile at the end of the path' },
	{ key: 'segments', label: 'Segments', kind: 'int', min: 2, max: 512, def: 64, show: forMode('sweep'), title: 'Rings along the path (more = a smoother bend)' },
	{ key: 'segments', label: 'Rows', kind: 'int', min: 1, max: 32, def: 8, show: forMode('loft'), title: 'Rows between two sections (more = a smoother surface)' },
	{ key: 'samples', label: 'Points', kind: 'int', min: 3, max: 128, def: 32, show: forMode('loft'), title: 'Points around each section when the sections have different point counts' },
	{ key: 'smooth', label: 'Smooth', kind: 'bool', def: true, title: 'A curve through the path points or the sections (off = straight between them)' },
	{ key: 'closed', label: 'Closed', kind: 'bool', def: false, show: (/** @type {any} */ p) => p?.mode === 'loft' && (p.sections?.length ?? 0) >= 3, title: 'Join the last section back to the first (a ring)' },
	{ key: 'caps', label: 'Caps', kind: 'bool', def: true, show: (/** @type {any} */ p) => !!p?.profileClosed && !(p.mode === 'sweep' ? p.pathClosed : p.closed), title: 'Close the two ends' }
];

/** the record's keys in Inspector order */
export const LOFT_ORDER = [...new Set(LOFT_PARAMS.map((p) => p.key))];

/** TEST/DEBUG: the last build (time, rings, triangles) — never on userData @type {any} */
export let lastLoft = null;

/**
 * @param {Record<string, any>} params any record (cleaned inside)
 * @returns {THREE.BufferGeometry} an EMPTY geometry when the record has nothing to build (never null: the build hook's contract)
 */
export function buildLoftGeometry(params) {
	const built = buildLoftArrays(params);
	const geometry = new THREE.BufferGeometry();
	if (!built) return geometry;
	geometry.setAttribute('position', new THREE.BufferAttribute(built.positions, 3));
	if (built.normals) geometry.setAttribute('normal', new THREE.BufferAttribute(built.normals, 3));
	else geometry.computeVertexNormals();
	if (built.uvs) geometry.setAttribute('uv', new THREE.BufferAttribute(built.uvs, 2));
	if (built.faces.some((f) => f.length > 1)) geometry.userData.__topo = { counts: built.faces.map((f) => f.length), tris: built.faces.flat() };
	geometry.computeBoundingBox();
	geometry.computeBoundingSphere();
	lastLoft = built.info;
	return geometry;
}
