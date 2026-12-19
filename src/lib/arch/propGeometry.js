// gaps-kits (19 Dec template gaps): PROP KITS, the pure half (imports three ONLY, so vitest covers it
// with no browser). A stylised Mannequin (NPC body, head, hat variants, idle sway), Lab glass (beaker,
// flask, test tube, measuring cylinder, test tube rack, burner, with a liquid fill), a Cyclorama
// (studio sweep), a Neon tube and a Room (four walls with door and window cut-outs) as
// GEOMETRY_PARAMS `build` specs: archGeometry's precedent, so the existing {type:'geometry'}
// message, the 'geometry' history kind and userData.geometryParams carry them; nothing new travels.
//
// ONE MESH, ONE MATERIAL: a part's own colour (a hat, the liquid, the rack's wood, glass) is a
// VERTEX COLOUR with alpha (`color`, itemSize 4); createGeometry stamps a white vertex-colour
// material on these types (propLook), so a glass wall is see-through and the liquid in it is not,
// on any renderer (no transmission pass). Parts are merged in draw order: opaque first, then the
// liquid, then glass, so the liquid shows through the glass in the one draw call.
//
// FRAMES: every prop stands on its origin (the floor, y 0), centred on X and Z, its front toward +Z.
// A Room's origin is its floor centre; its front wall (the door) faces +Z.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { cleanParams, ARCH_SPECS } from './archGeometry.js';

/** the prop primitives this file builds */
export const PROP_TYPES = ['Mannequin', 'LabGlass', 'Cyclorama', 'NeonTube', 'Room'];
export const HATS = ['none', 'cap', 'top', 'wizard', 'wide', 'helmet'];
export const LAB_SHAPES = ['beaker', 'flask', 'tube', 'cylinder', 'rack', 'burner'];
export const LIQUIDS = ['blue', 'green', 'red', 'amber', 'purple', 'clear'];
export const NEON_SHAPES = ['straight', 'arc', 'ring', 'u', 'zigzag'];
export const NEON_COLOURS = ['pink', 'cyan', 'purple', 'yellow', 'green', 'red', 'white', 'orange'];

/** @type {Record<string, string>} neon tube colours (the emissive and its light) */
export const NEON_HEX = {
	pink: '#ff3fa4',
	cyan: '#22e5ff',
	purple: '#a64dff',
	yellow: '#ffe14d',
	green: '#39ff7a',
	red: '#ff3b3b',
	white: '#f4f7ff',
	orange: '#ff8a2a'
};
/** @type {Record<string, number[]>} liquid rgba */
const LIQUID_RGBA = {
	blue: [0.2, 0.55, 1, 0.85],
	green: [0.3, 0.9, 0.35, 0.85],
	red: [0.95, 0.2, 0.25, 0.85],
	amber: [1, 0.65, 0.15, 0.85],
	purple: [0.65, 0.3, 0.95, 0.85],
	clear: [0.75, 0.9, 1, 0.35]
};
const GLASS = [0.85, 0.95, 1, 0.22];
const SKIN = [0.86, 0.8, 0.72, 1];
const JOINT = [0.7, 0.64, 0.57, 1];
const HAT = [0.2, 0.22, 0.3, 1];
const WOOD = [0.55, 0.37, 0.22, 1];
const METAL = [0.55, 0.57, 0.6, 1];
const FLAME = [0.35, 0.55, 1, 0.55];
const WHITE = [1, 1, 1, 1];

/** @typedef {import('../geometryParams').ParamSpec} ParamSpec */

/** @type {ParamSpec[]} */
const MANNEQUIN_PARAMS = [
	{ key: 'height', label: 'Height', kind: 'slider', min: 0.4, max: 3, step: 0.05, def: 1.75 },
	{ key: 'build', label: 'Build', kind: 'slider', min: 0.6, max: 1.6, step: 0.05, def: 1 },
	{ key: 'hat', label: 'Hat', kind: 'choice', options: HATS, def: 'none' },
	{ key: 'sway', label: 'Idle sway', kind: 'bool', def: true, title: 'a gentle breathing sway, in the editor and in Play' }
];
/** @type {ParamSpec[]} */
const LAB_PARAMS = [
	{ key: 'shape', label: 'Shape', kind: 'choice', options: LAB_SHAPES, def: 'beaker' },
	{ key: 'size', label: 'Height', kind: 'slider', min: 0.05, max: 1, step: 0.01, def: 0.15 },
	{ key: 'fill', label: 'Fill', kind: 'slider', min: 0, max: 1, step: 0.05, def: 0.5, show: (p) => p.shape !== 'burner' },
	{ key: 'liquid', label: 'Liquid', kind: 'choice', options: LIQUIDS, def: 'blue', show: (p) => p.shape !== 'burner' },
	{ key: 'slots', label: 'Tubes', kind: 'int', min: 1, max: 12, def: 6, show: (p) => p.shape === 'rack' }
];
/** @type {ParamSpec[]} */
const CYC_PARAMS = [
	{ key: 'width', label: 'Width', kind: 'slider', min: 1, max: 40, step: 0.5, def: 8 },
	{ key: 'depth', label: 'Floor depth', kind: 'slider', min: 0.5, max: 40, step: 0.5, def: 6 },
	{ key: 'height', label: 'Height', kind: 'slider', min: 0.5, max: 20, step: 0.5, def: 4 },
	{ key: 'radius', label: 'Curve', kind: 'slider', min: 0.1, max: 10, step: 0.1, def: 1.5 },
	{ key: 'wings', label: 'Side curves', kind: 'bool', def: false, title: 'curve the sides up too (a three-sided cove)' }
];
/** @type {ParamSpec[]} */
const NEON_PARAMS = [
	{ key: 'shape', label: 'Shape', kind: 'choice', options: NEON_SHAPES, def: 'straight' },
	{ key: 'length', label: 'Length', kind: 'slider', min: 0.1, max: 20, step: 0.05, def: 1.5 },
	{ key: 'thickness', label: 'Thickness', kind: 'slider', min: 0.005, max: 0.2, step: 0.005, def: 0.025 },
	{ key: 'colour', label: 'Colour', kind: 'choice', options: NEON_COLOURS, def: 'pink' }
];
/** @type {ParamSpec[]} */
const ROOM_PARAMS = [
	{ key: 'width', label: 'Width', kind: 'slider', min: 1, max: 30, step: 0.5, def: 5 },
	{ key: 'depth', label: 'Depth', kind: 'slider', min: 1, max: 30, step: 0.5, def: 4 },
	{ key: 'height', label: 'Height', kind: 'slider', min: 1, max: 10, step: 0.1, def: 2.8 },
	{ key: 'thickness', label: 'Thickness', kind: 'slider', min: 0.05, max: 1, step: 0.05, def: 0.2 },
	{ key: 'doors', label: 'Doors (front)', kind: 'int', min: 0, max: 3, def: 1 },
	{ key: 'windows', label: 'Windows (each side)', kind: 'int', min: 0, max: 4, def: 1 },
	{ key: 'backWindows', label: 'Windows (back)', kind: 'int', min: 0, max: 6, def: 2 },
	{ key: 'floor', label: 'Floor', kind: 'bool', def: true }
];

/* ------------------------------------------------------------------ helpers ---- */

/**
 * A part ready to merge: non-indexed, with position, normal, uv and an rgba `color`.
 * @param {THREE.BufferGeometry} g @param {number[]} rgba
 */
function paint(g, rgba) {
	const out = g.index ? g.toNonIndexed() : g;
	if (out !== g) g.dispose();
	if (!out.getAttribute('normal')) out.computeVertexNormals();
	const n = out.getAttribute('position').count;
	if (!out.getAttribute('uv')) out.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(n * 2), 2));
	const c = new Float32Array(n * 4);
	for (let i = 0; i < n; i++) c.set(rgba, i * 4);
	out.setAttribute('color', new THREE.Float32BufferAttribute(c, 4));
	for (const k of Object.keys(out.attributes)) if (!['position', 'normal', 'uv', 'color'].includes(k)) out.deleteAttribute(k);
	out.clearGroups();
	return out;
}

/** merge painted parts into one plain BufferGeometry (no groups) @param {THREE.BufferGeometry[]} parts */
function merge(parts) {
	const merged = mergeGeometries(parts, false);
	for (const p of parts) p.dispose();
	const g = new THREE.BufferGeometry();
	for (const k of ['position', 'normal', 'uv', 'color']) g.setAttribute(k, merged.getAttribute(k));
	g.computeBoundingBox();
	g.computeBoundingSphere();
	return g;
}

/** a cylinder between two heights @param {number} rTop @param {number} rBot @param {number} y0 @param {number} y1 @param {number} [seg] */
function cyl(rTop, rBot, y0, y1, seg = 12) {
	const g = new THREE.CylinderGeometry(rTop, rBot, Math.max(1e-4, y1 - y0), seg, 1);
	g.translate(0, (y0 + y1) / 2, 0);
	return g;
}

/** a sphere @param {number} r @param {number} x @param {number} y @param {number} z @param {number} [w] @param {number} [h] */
function ball(r, x, y, z, w = 12, h = 8) {
	const g = new THREE.SphereGeometry(r, w, h);
	g.translate(x, y, z);
	return g;
}

/** a limb: a capsule-ish cylinder from a to b @param {number[]} a @param {number[]} b @param {number} r */
function limb(a, b, r) {
	const va = new THREE.Vector3(...a);
	const vb = new THREE.Vector3(...b);
	const len = va.distanceTo(vb);
	const g = new THREE.CylinderGeometry(r, r * 0.85, len, 8, 1);
	g.translate(0, len / 2, 0);
	const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
	g.applyQuaternion(q);
	g.translate(va.x, va.y, va.z);
	return g;
}

/**
 * A closed glass wall from a profile [[r, y], ...] (bottom to top, the outside): outside up, rim,
 * inside down, a glass base. @param {number[][]} profile @param {number} wall
 */
function glassLathe(profile, wall) {
	/** @type {THREE.Vector2[]} */
	const pts = [new THREE.Vector2(0, 0)];
	for (const [r, y] of profile) pts.push(new THREE.Vector2(r, y));
	const inner = profile
		.slice()
		.reverse()
		.map(([r, y], i) => new THREE.Vector2(Math.max(0.001, r - wall), i === profile.length - 1 ? Math.max(wall, y) : y));
	for (const p of inner) pts.push(p);
	pts.push(new THREE.Vector2(0, wall));
	return new THREE.LatheGeometry(pts, 20);
}

/**
 * The liquid inside a glass profile up to `fill` of its height: a solid of revolution.
 * @param {number[][]} profile @param {number} wall @param {number} fill 0-1
 */
function liquidLathe(profile, wall, fill) {
	const top = profile[profile.length - 1][1];
	const level = wall + (top - wall) * fill * 0.92;
	/** @type {THREE.Vector2[]} */
	const pts = [new THREE.Vector2(0, wall)];
	let last = profile[0];
	for (const p of profile) {
		if (p[1] >= level) {
			const t = (level - last[1]) / Math.max(1e-6, p[1] - last[1]);
			const r = last[0] + (p[0] - last[0]) * Math.min(1, Math.max(0, t));
			pts.push(new THREE.Vector2(Math.max(0.001, r - wall * 1.2), level));
			break;
		}
		pts.push(new THREE.Vector2(Math.max(0.001, p[0] - wall * 1.2), Math.max(wall, p[1])));
		last = p;
	}
	pts.push(new THREE.Vector2(0, level));
	return new THREE.LatheGeometry(pts, 20);
}

/* ------------------------------------------------------------------ mannequin ---- */

/** @param {any} raw */
export function mannequinGeometry(raw) {
	const p = cleanParams(MANNEQUIN_PARAMS, raw);
	const H = p.height;
	const w = p.build;
	/** @type {THREE.BufferGeometry[]} */
	const parts = [];
	const legR = 0.055 * H * w;
	const hip = 0.47 * H;
	const shoulder = 0.8 * H;
	const hipX = 0.06 * H * w;
	// legs and feet
	for (const s of [-1, 1]) {
		parts.push(paint(limb([s * hipX, 0.04 * H, 0.01 * H], [s * hipX, hip, 0], legR), SKIN));
		parts.push(paint(ball(legR * 1.15, s * hipX, 0.045 * H, 0.035 * H, 8, 6), JOINT));
	}
	// hips, torso (tapered), chest
	parts.push(paint(ball(0.115 * H * w, 0, hip + 0.01 * H, 0, 12, 8), JOINT));
	parts.push(paint(cyl(0.12 * H * w, 0.1 * H * w, hip + 0.02 * H, shoulder, 12), SKIN));
	parts.push(paint(ball(0.12 * H * w, 0, shoulder, 0, 12, 6), SKIN));
	// arms hang a little out from the body
	const shX = 0.15 * H * w;
	for (const s of [-1, 1]) {
		parts.push(paint(ball(0.045 * H * w, s * shX, shoulder - 0.01 * H, 0, 8, 6), JOINT));
		parts.push(paint(limb([s * shX, shoulder - 0.02 * H, 0], [s * (shX + 0.04 * H), 0.5 * H, 0.02 * H], 0.038 * H * w), SKIN));
		parts.push(paint(ball(0.04 * H * w, s * (shX + 0.042 * H), 0.48 * H, 0.02 * H, 8, 6), JOINT));
	}
	// neck, head, a small nose so the front reads
	parts.push(paint(cyl(0.035 * H, 0.04 * H, shoulder, 0.87 * H, 8), SKIN));
	const headR = 0.075 * H;
	const headY = 0.87 * H + headR * 0.9;
	parts.push(paint(ball(headR, 0, headY, 0, 14, 10), SKIN));
	const nose = new THREE.ConeGeometry(headR * 0.14, headR * 0.3, 6);
	nose.rotateX(Math.PI / 2);
	nose.translate(0, headY - headR * 0.05, headR * 1.02);
	parts.push(paint(nose, JOINT));
	const crown = headY + headR * 0.85;
	if (p.hat === 'cap') {
		parts.push(paint(cyl(headR * 1.02, headR * 1.05, crown - headR * 0.25, crown + headR * 0.15, 14), HAT));
		const brim = new THREE.CylinderGeometry(headR * 0.9, headR * 0.9, headR * 0.06, 14, 1, false, -Math.PI / 2, Math.PI);
		brim.translate(0, crown - headR * 0.22, headR * 0.45);
		parts.push(paint(brim, HAT));
	} else if (p.hat === 'top') {
		parts.push(paint(cyl(headR * 1.5, headR * 1.5, crown - headR * 0.2, crown - headR * 0.14, 16), HAT));
		parts.push(paint(cyl(headR * 0.9, headR * 0.95, crown - headR * 0.2, crown + headR * 1.2, 14), HAT));
	} else if (p.hat === 'wizard') {
		parts.push(paint(cyl(headR * 1.6, headR * 1.6, crown - headR * 0.25, crown - headR * 0.19, 16), HAT));
		const cone = new THREE.ConeGeometry(headR * 1.0, headR * 2.6, 14);
		cone.translate(0, crown - headR * 0.2 + headR * 1.3, 0);
		parts.push(paint(cone, HAT));
	} else if (p.hat === 'wide') {
		parts.push(paint(cyl(headR * 2.2, headR * 2.2, crown - headR * 0.2, crown - headR * 0.15, 20), HAT));
		parts.push(paint(cyl(headR * 0.85, headR * 1.0, crown - headR * 0.2, crown + headR * 0.55, 14), HAT));
	} else if (p.hat === 'helmet') {
		const dome = new THREE.SphereGeometry(headR * 1.12, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2);
		dome.translate(0, headY + headR * 0.05, 0);
		parts.push(paint(dome, HAT));
	}
	return merge(parts);
}

/* ------------------------------------------------------------------ lab glass ---- */

/** the outside profile [[r, y]] of a vessel, scaled to height h @param {string} shape @param {number} h */
export function vesselProfile(shape, h) {
	if (shape === 'flask')
		return [
			[0.05, 0],
			[0.34, 0.06],
			[0.48, 0.2],
			[0.5, 0.33],
			[0.42, 0.48],
			[0.16, 0.62],
			[0.13, 0.7],
			[0.13, 1]
		].map(([r, y]) => [r * h * 0.62, y * h]);
	if (shape === 'tube') return [[0.06, 0], [0.09, 0.03], [0.1, 0.08], [0.1, 1]].map(([r, y]) => [r * h * 1.0 * 0.95, y * h]);
	if (shape === 'cylinder') return [[0.14, 0], [0.14, 1]].map(([r, y]) => [r * h, y * h]);
	// beaker
	return [[0.36, 0], [0.38, 0.03], [0.38, 1]].map(([r, y]) => [r * h, y * h]);
}

/** one glass vessel with its liquid at (x, y0, z) @param {string} shape @param {number} h @param {any} p @param {number[]} at */
function vesselParts(shape, h, p, at) {
	const profile = vesselProfile(shape, h);
	const wall = Math.max(0.0015, h * (shape === 'tube' ? 0.006 : 0.012));
	/** @type {{liquid: THREE.BufferGeometry[], glass: THREE.BufferGeometry[]}} */
	const out = { liquid: [], glass: [] };
	if (p.fill > 0.001) {
		const l = liquidLathe(profile, wall, p.fill);
		l.translate(at[0], at[1], at[2]);
		out.liquid.push(paint(l, LIQUID_RGBA[p.liquid] ?? LIQUID_RGBA.blue));
	}
	const g = glassLathe(profile, wall);
	g.translate(at[0], at[1], at[2]);
	out.glass.push(paint(g, GLASS));
	if (shape === 'beaker') {
		// the pouring lip
		const lip = new THREE.TorusGeometry(profile[profile.length - 1][0], wall * 0.8, 4, 20);
		lip.rotateX(Math.PI / 2);
		lip.translate(at[0], at[1] + h, at[2]);
		out.glass.push(paint(lip, GLASS));
	}
	if (shape === 'cylinder') {
		const foot = cyl(h * 0.24, h * 0.26, 0, h * 0.02, 6);
		foot.translate(at[0], at[1], at[2]);
		out.glass.push(paint(foot, GLASS));
	}
	return out;
}

/** @param {any} raw */
export function labGlassGeometry(raw) {
	const p = cleanParams(LAB_PARAMS, raw);
	const h = p.size;
	/** @type {THREE.BufferGeometry[]} */
	const solid = [];
	/** @type {THREE.BufferGeometry[]} */
	const liquid = [];
	/** @type {THREE.BufferGeometry[]} */
	const glass = [];
	if (p.shape === 'burner') {
		// a Bunsen burner: base, barrel, collar, a soft blue flame
		solid.push(paint(cyl(h * 0.3, h * 0.34, 0, h * 0.06, 16), METAL));
		solid.push(paint(cyl(h * 0.07, h * 0.08, h * 0.06, h * 0.72, 12), METAL));
		solid.push(paint(cyl(h * 0.1, h * 0.1, h * 0.18, h * 0.28, 12), METAL));
		const tap = limb([0, h * 0.1, 0], [h * 0.32, h * 0.1, 0], h * 0.03);
		solid.push(paint(tap, METAL));
		const flame = new THREE.ConeGeometry(h * 0.08, h * 0.4, 10);
		flame.translate(0, h * 0.72 + h * 0.2, 0);
		glass.push(paint(flame, FLAME));
	} else if (p.shape === 'rack') {
		// a wooden rack (two shelves, end posts) holding `slots` test tubes
		const n = p.slots;
		const tubeH = h;
		const pitch = tubeH * 0.28;
		const len = n * pitch + pitch * 0.4;
		const deep = tubeH * 0.32;
		const boxAt = (/** @type {number} */ w, /** @type {number} */ hh, /** @type {number} */ d, /** @type {number[]} */ c) => {
			const b = new THREE.BoxGeometry(w, hh, d);
			b.translate(c[0], c[1], c[2]);
			return b;
		};
		solid.push(paint(boxAt(len, tubeH * 0.04, deep, [0, tubeH * 0.02, 0]), WOOD));
		solid.push(paint(boxAt(len, tubeH * 0.04, deep, [0, tubeH * 0.55, 0]), WOOD));
		for (const s of [-1, 1]) solid.push(paint(boxAt(tubeH * 0.05, tubeH * 0.6, deep, [s * (len / 2 - tubeH * 0.025), tubeH * 0.3, 0]), WOOD));
		for (let i = 0; i < n; i++) {
			const x = -len / 2 + pitch * 0.7 + i * pitch;
			const v = vesselParts('tube', tubeH, { ...p, fill: p.fill * (0.6 + 0.4 * (((i * 7) % 5) / 4)) }, [x, tubeH * 0.04, 0]);
			liquid.push(...v.liquid);
			glass.push(...v.glass);
		}
	} else {
		const v = vesselParts(p.shape, h, p, [0, 0, 0]);
		liquid.push(...v.liquid);
		glass.push(...v.glass);
	}
	return merge([...solid, ...liquid, ...glass]);
}

/* ------------------------------------------------------------------ cyclorama ---- */

/**
 * The studio sweep: a floor running back from the front edge (z = +depth/2), curving up into a
 * back wall at z = -depth/2. With `wings` the two sides curve up as well. One surface; the
 * material is double-sided. @param {any} raw
 */
export function cycloramaGeometry(raw) {
	const p = cleanParams(CYC_PARAMS, raw);
	const r = Math.min(p.radius, p.height, p.depth);
	const back = -p.depth / 2;
	// the profile in (z, y), front to top
	/** @type {number[][]} */
	const prof = [[p.depth / 2, 0]];
	const segs = 12;
	for (let i = 0; i <= segs; i++) {
		const a = (i / segs) * (Math.PI / 2);
		prof.push([back + r - Math.sin(a) * r, r - Math.cos(a) * r]);
	}
	prof.push([back, p.height]);
	const cols = p.wings ? 24 : 2;
	const xs = [];
	for (let i = 0; i <= cols; i++) xs.push(-p.width / 2 + (i / cols) * p.width);
	/** @type {number[]} */
	const pos = [];
	/** @type {number[]} */
	const uv = [];
	// with wings, each column's floor lifts toward the side walls the same way the back does
	const lift = (/** @type {number} */ x) => {
		if (!p.wings) return { dx: 0, dy: 0 };
		const edge = p.width / 2 - Math.abs(x);
		if (edge >= r) return { dx: 0, dy: 0 };
		const a = Math.acos(Math.min(1, Math.max(-1, edge / r)));
		return { dx: 0, dy: r - Math.sin(Math.PI / 2 - a) * r };
	};
	const rows = prof.length;
	for (let j = 0; j < rows; j++) {
		for (let i = 0; i <= cols; i++) {
			const x = xs[i];
			const [z, y] = prof[j];
			const l = lift(x);
			pos.push(x, Math.max(y, j < rows - 1 ? l.dy : y), z);
			uv.push(i / cols, j / (rows - 1));
		}
	}
	/** @type {number[]} */
	const idx = [];
	for (let j = 0; j < rows - 1; j++)
		for (let i = 0; i < cols; i++) {
			const a = j * (cols + 1) + i;
			const b = a + cols + 1;
			idx.push(a, a + 1, b, a + 1, b + 1, b);
		}
	const g = new THREE.BufferGeometry();
	g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
	g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
	g.setIndex(idx);
	g.computeVertexNormals();
	return merge([paint(g, WHITE)]);
}

/* ------------------------------------------------------------------ neon tube ---- */

/** the neon tube's centre line, standing in the XY plane (a sign faces +Z) @param {any} p @returns {THREE.Vector3[]} */
export function neonPath(p) {
	const L = p.length;
	/** @type {THREE.Vector3[]} */
	const pts = [];
	const N = 48;
	if (p.shape === 'ring') {
		const r = L / (2 * Math.PI);
		for (let i = 0; i <= N; i++) {
			const a = (i / N) * Math.PI * 2;
			pts.push(new THREE.Vector3(Math.cos(a) * r, r + Math.sin(a) * r, 0));
		}
	} else if (p.shape === 'arc') {
		const r = L / Math.PI;
		for (let i = 0; i <= N; i++) {
			const a = (i / N) * Math.PI;
			pts.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0));
		}
	} else if (p.shape === 'u') {
		const r = L * 0.18;
		const leg = (L - Math.PI * r) / 2;
		for (let i = 0; i <= 8; i++) pts.push(new THREE.Vector3(-r, r + leg - (i / 8) * leg, 0));
		for (let i = 1; i <= 24; i++) {
			const a = Math.PI + (i / 24) * Math.PI;
			pts.push(new THREE.Vector3(Math.cos(a) * r, r + Math.sin(a) * r, 0));
		}
		for (let i = 1; i <= 8; i++) pts.push(new THREE.Vector3(r, r + (i / 8) * leg, 0));
	} else if (p.shape === 'zigzag') {
		const teeth = 4;
		const step = L / (teeth * 2);
		for (let i = 0; i <= teeth * 2; i++) pts.push(new THREE.Vector3(-L / 2 + i * step, i % 2 ? step : 0, 0));
	} else {
		pts.push(new THREE.Vector3(-L / 2, 0, 0), new THREE.Vector3(L / 2, 0, 0));
	}
	return pts;
}

/** @param {any} raw */
export function neonTubeGeometry(raw) {
	const p = cleanParams(NEON_PARAMS, raw);
	const pts = neonPath(p);
	const curve = p.shape === 'straight' || p.shape === 'zigzag' ? new THREE.CurvePath() : new THREE.CatmullRomCurve3(pts, p.shape === 'ring');
	if (curve instanceof THREE.CurvePath) for (let i = 1; i < pts.length; i++) curve.add(new THREE.LineCurve3(pts[i - 1], pts[i]));
	const tubular = p.shape === 'straight' ? 2 : p.shape === 'zigzag' ? 64 : 64;
	const g = new THREE.TubeGeometry(/** @type {any} */ (curve), tubular, p.thickness, 8, p.shape === 'ring');
	/** @type {THREE.BufferGeometry[]} */
	const parts = [paint(g, WHITE)];
	if (p.shape !== 'ring') for (const end of [pts[0], pts[pts.length - 1]]) parts.push(paint(ball(p.thickness, end.x, end.y, end.z, 8, 6), WHITE));
	return merge(parts);
}

/* ------------------------------------------------------------------ room ---- */

/** @param {any} raw */
export function roomGeometry(raw) {
	const p = cleanParams(ROOM_PARAMS, raw);
	const wall = ARCH_SPECS.Wall.build;
	const t = p.thickness;
	const W = p.width;
	const D = p.depth;
	/** a wall from (x0, z0) running `len` along its +X turned by `yaw` @param {number} len @param {number} doors @param {number} windows @param {number[]} at @param {number} yaw */
	const side = (len, doors, windows, at, yaw) => {
		const g = wall({ length: len, height: p.height, thickness: t, doors, windows });
		g.rotateY(yaw);
		g.translate(at[0], 0, at[1]);
		return paint(g, WHITE);
	};
	// walls run on the outline's centre line; the side walls fit between front and back
	const parts = [
		side(W + t, p.doors, 0, [-(W + t) / 2, D / 2], 0),
		side(W + t, 0, p.backWindows, [(W + t) / 2, -D / 2], Math.PI),
		side(D - t, 0, p.windows, [-W / 2, -(D - t) / 2], -Math.PI / 2),
		side(D - t, 0, p.windows, [W / 2, (D - t) / 2], Math.PI / 2)
	];
	if (p.floor) {
		const f = new THREE.BoxGeometry(W + t, 0.05, D + t);
		f.translate(0, -0.025, 0);
		parts.push(paint(f, WHITE));
	}
	return merge(parts);
}

/* ------------------------------------------------------------------ the specs ---- */

/** @param {any} v @param {number} fallback */
const arg = (v, fallback) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
/** @param {ParamSpec[]} specs */
const keysOf = (specs) => specs.map((s) => s.key);
/** @param {string[]} list @param {any} v @param {string} fallback */
const pick = (list, v, fallback) => list[Math.round(arg(v, -1))] ?? fallback;

/**
 * GEOMETRY_PARAMS entries; `fromArgs` turns the replicated `/create X a b c d` numbers into params:
 *   Mannequin height hat                    (hat = index in HATS)
 *   LabGlass  shape size fill liquid        (shape, liquid = index in LAB_SHAPES, LIQUIDS)
 *   Cyclorama width depth height radius
 *   NeonTube  shape length colour thickness (shape, colour = index in NEON_SHAPES, NEON_COLOURS)
 *   Room      width depth height doors
 * @type {Record<string, {order: string[], params: ParamSpec[], build: (p: any) => THREE.BufferGeometry, clean: (p: any) => Record<string, any>, fromArgs: (a: any[]) => Record<string, any>, colliderHint?: string}>}
 */
export const PROP_SPECS = {
	Mannequin: {
		order: keysOf(MANNEQUIN_PARAMS),
		params: MANNEQUIN_PARAMS,
		clean: (p) => cleanParams(MANNEQUIN_PARAMS, p),
		build: mannequinGeometry,
		colliderHint: 'hull',
		fromArgs: (a) => cleanParams(MANNEQUIN_PARAMS, { height: arg(a[0], 1.75), hat: pick(HATS, a[1], 'none') })
	},
	LabGlass: {
		order: keysOf(LAB_PARAMS),
		params: LAB_PARAMS,
		clean: (p) => cleanParams(LAB_PARAMS, p),
		build: labGlassGeometry,
		colliderHint: 'hull',
		fromArgs: (a) =>
			cleanParams(LAB_PARAMS, { shape: pick(LAB_SHAPES, a[0], 'beaker'), size: arg(a[1], 0.15), fill: arg(a[2], 0.5), liquid: pick(LIQUIDS, a[3], 'blue') })
	},
	Cyclorama: {
		order: keysOf(CYC_PARAMS),
		params: CYC_PARAMS,
		clean: (p) => cleanParams(CYC_PARAMS, p),
		build: cycloramaGeometry,
		colliderHint: 'trimesh',
		fromArgs: (a) => cleanParams(CYC_PARAMS, { width: arg(a[0], 8), depth: arg(a[1], 6), height: arg(a[2], 4), radius: arg(a[3], 1.5) })
	},
	NeonTube: {
		order: keysOf(NEON_PARAMS),
		params: NEON_PARAMS,
		clean: (p) => cleanParams(NEON_PARAMS, p),
		build: neonTubeGeometry,
		colliderHint: 'hull',
		fromArgs: (a) =>
			cleanParams(NEON_PARAMS, {
				shape: pick(NEON_SHAPES, a[0], 'straight'),
				length: arg(a[1], 1.5),
				colour: pick(NEON_COLOURS, a[2], 'pink'),
				thickness: arg(a[3], 0.025)
			})
	},
	Room: {
		order: keysOf(ROOM_PARAMS),
		params: ROOM_PARAMS,
		clean: (p) => cleanParams(ROOM_PARAMS, p),
		build: roomGeometry,
		colliderHint: 'trimesh',
		fromArgs: (a) => cleanParams(ROOM_PARAMS, { width: arg(a[0], 5), depth: arg(a[1], 4), height: arg(a[2], 2.8), doors: arg(a[3], 1) })
	}
};

/**
 * The look a prop is created with (createGeometry stamps it; every peer runs the same /create):
 * white vertex-colour material, see-through where its parts are (glass), a neon tube glowing in
 * its colour. `light` = the colour of the point light a neon tube is given beside it.
 * @param {string} gtype @param {any} params
 * @returns {{color: string, roughness: number, metalness: number, transparent: boolean, doubleSide: boolean, emissive?: string, emissiveIntensity?: number, light?: string, shadow: boolean} | null}
 */
export function propLook(gtype, params) {
	if (!PROP_TYPES.includes(gtype)) return null;
	const base = { color: '#ffffff', roughness: 0.85, metalness: 0, transparent: false, doubleSide: false, shadow: true };
	if (gtype === 'LabGlass') return { ...base, roughness: 0.08, transparent: true };
	if (gtype === 'Mannequin') return { ...base, roughness: 0.55 };
	if (gtype === 'Cyclorama') return { ...base, roughness: 0.95, doubleSide: true };
	if (gtype === 'NeonTube') {
		const hex = NEON_HEX[params?.colour] ?? NEON_HEX.pink;
		return { ...base, color: hex, roughness: 0.4, emissive: hex, emissiveIntensity: 3, light: hex, shadow: false };
	}
	return base;
}

/**
 * A neon tube's colour change (an Inspector or tool edit of `colour`) re-tints its glow and the
 * light made beside it (a child light marked userData.neonLight). Run after every rebuild, on
 * every peer, so the look follows the params. Anything else: no-op.
 * @param {any} object @param {string} gtype @param {any} params
 */
export function restampPropLook(object, gtype, params) {
	if (gtype !== 'NeonTube' || !object?.material?.emissive) return;
	const hex = NEON_HEX[params?.colour] ?? NEON_HEX.pink;
	object.material.color?.set(hex);
	object.material.emissive.set(hex);
	const box = object.geometry?.boundingBox ?? (object.geometry?.computeBoundingBox?.(), object.geometry?.boundingBox);
	for (const child of object.children ?? [])
		if (child.isLight && child.userData?.neonLight) {
			child.color.set(hex);
			if (box) {
				child.position.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, Math.max(0.05, box.max.z + 0.05));
				child.distance = Math.max(1.5, Math.min(30, (box.max.x - box.min.x + box.max.y - box.min.y) * 1.5 + 1));
			}
		}
}

/** the last 12 hex digits of a neon tube's glow light uuid, from the tube's own uuid (a fixed scramble, so
 * the light's uuid differs from the tube's and is the same on every peer) @param {string} uuid */
export function neonLightTail(uuid) {
	const tail = uuid.slice(-12);
	let out = '';
	for (let i = 0; i < tail.length; i++) {
		const v = parseInt(tail[i], 16);
		out += Number.isNaN(v) ? '0' : ((v + 7) % 16).toString(16);
	}
	return out;
}
