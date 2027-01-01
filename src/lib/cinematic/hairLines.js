// LONG HAIR AS LINES (the Cinematic view on WebGPU, lazy with it). A ribbon is at least a pixel wide and solid; a hair covers a
// part of a pixel, and that part is what makes hair soft. So here each hair is a few lines as thin as they are:
//   1. the strands' own nodes (hairCover.js strandNodes, the SAME formulas as the ribbons) draw every point of every hair as one
//      texel of an atlas: its colour, lit by three with the scene's lights and shadows, and its place and true width;
//   2. a compute pass draws the lines between those points into a buffer: the three nearest at each pixel and how much all of
//      them cover together (Indiana Jones and the Great Circle, SIGGRAPH 2025 course; plain 32-bit atomics);
//   3. one draw lays them over the anti-aliased picture. Nothing here is averaged over frames, so nothing trails.
// The ribbons stay for the shadow, for heads past MOST_HEADS, and wherever this cannot run.

import { compileAsync } from '../render/compile.js';
import { handJob, partsAsked, withParts } from './hairCover.js';
import { sentAt } from '../hair/strandsCore.js';
/** the points of the hairs are on a layer no camera of the app draws */
export const LINES_LAYER = 25;
/** heads drawn like this at once: the nearest; an atlas is 24 bytes a point */
const MOST_HEADS = 2;
/** most lines for one ribbon: a third could not be told from two (blind, 4 of 4), and is 1.1 ms at 4 m */
const KIDS = 2;
/** one in so many hairs is drawn first, to find the pixels that are full already */
const EARLY = 5;
const ATLAS = 2048;
/** a hair thinner than this share of a pixel (as a ribbon) leaves, and the rest cover for it: hairCover.js reads it too */
export const THIN = 0.35;
/** a line's number has 22 bits in the buffer, the nearness 10 */
const MOST_LINES = 2 ** 22 - 1;
const WORDS = 44;
/** The lines come late, their program is a big one: over so many pictures they come in over the ribbons that stood in for them, a second */
const COMES = 60;
/** ribbons seen for fewer pictures than this were no look of their own (a head that comes back into the picture has them for one): no fade */
const STOOD = 3;

/** how many times its pigment the hair in a hollow has at most, and what shows in a narrow gap (LAY) */
const HOLLOW = 2;
const UNDER = 2;

const COMMON = /* wgsl */ `
struct U {
	viewProj: mat4x4f,
	rect: vec4u, // the head's part of the picture: from, size
	screen: vec2f, near: f32, far: f32,
	centre: vec3f, px: f32, // pixels a unit at 1 m
	points: u32, kids: u32, hairs: u32, strands: u32, // points along a hair, lines a hair, hairs without the fine ones, all
	width: f32, wet: f32, firm: f32, crowd: f32, // crowd: how a hair's corners stand closer to its root (hsCut.z)
	reach: f32, za: f32, zb: f32, come: f32, // how far a gap or a hollow looks round itself; depth = za + zb / w; how far the lines have come in, 1 = there
	tint: vec3f, first: f32, // the hair's own colour; so many hairs are drawn before the full pixels are looked for
};
@group(0) @binding(0) var<uniform> u: U;
@group(0) @binding(1) var place: texture_2d<f32>;
struct End { at: vec2f, z: f32, w: f32, wide: f32 };
// while they come in their own ribbons are in the depth too, at the same place: that near behind one is not hidden. Less and less, as the ribbons go: skin is no ribbon, and hair behind the far edge of a forehead came through it as black dots
fn slack() -> f32 { return u.reach * 3.0 * (1.0 - smoothstep(0.3, 1.0, u.come)); }
fn point(i: u32) -> vec4f { return textureLoad(place, vec2u(i % ${ATLAS}u, i / ${ATLAS}u), 0); }
fn hash(x: f32) -> f32 { return fract(sin(x) * 43758.5453); }
fn kidsOf(strand: u32) -> u32 { return select(u.kids, 1u, strand >= u.hairs); }
// a point of a hair with what its lines need: two ways across it, and how far they part here
struct Joint { at: vec3f, wide: f32, s1: vec3f, apart: f32, s2: vec3f };
fn joint(k: u32, p: vec4f, before: vec3f, after: vec3f, root: vec3f) -> Joint {
	let t = pow(f32(k) / f32(u.points - 1u), u.crowd);
	let along = normalize(after - before + vec3f(1e-9));
	let up = normalize(root - u.centre + vec3f(1e-9));
	let s1 = normalize(cross(along, up + vec3f(1e-4, 2e-4, 0.0)));
	return Joint(p.xyz, p.w, s1, u.width * (0.3 + 1.5 * t * t * (1.0 - 0.7 * u.wet) * (1.0 - 0.85 * u.firm)), cross(along, s1));
}
// where a line stands round its hair: across it (x, y) and how far out
fn stand(strand: u32, kid: u32) -> vec2f {
	let seed = f32(strand % 8191u) * 12.9898 + f32(kid) * 78.233;
	let turn = 6.2832 * hash(seed);
	return vec2f(cos(turn), sin(turn)) * (0.4 + 0.6 * hash(seed + 5.1));
}
// one end of one line: a hair's lines stand round it, a little apart, and part toward the tip
fn end(j: Joint, strand: u32, off: vec2f) -> End {
	var at = j.at;
	var wide = j.wide;
	if (strand < u.hairs) {
		at += (j.s1 * off.x + j.s2 * off.y) * j.apart;
		wide = wide / f32(u.kids);
	}
	let c = u.viewProj * vec4f(at, 1.0);
	let w = max(c.w, 1e-6);
	return End(vec2f(c.x / w * 0.5 + 0.5, 0.5 - c.y / w * 0.5) * u.screen, c.z / w, c.w, wide * u.px / w);
}
// both joints of a link, from the five points they need
struct Link { a: Joint, b: Joint };
fn linkOf(strand: u32, k: u32) -> Link {
	let first = strand * u.points;
	let root = point(first).xyz;
	let p = point(first + k);
	let q = point(first + k + 1u);
	let before = point(first + select(0u, k - 1u, k > 0u)).xyz;
	let after = point(first + min(k + 2u, u.points - 1u)).xyz;
	return Link(joint(k, p, before, q.xyz, root), joint(k + 1u, q, p.xyz, after, root));
}
// how much of a pixel's width a line of this width takes, its middle this far off
fn covers(d: f32, wide: f32) -> f32 { return max(0.0, min(d + 0.5, wide * 0.5) - max(d - 0.5, wide * -0.5)); }
`;

export const RASTER = /* wgsl */ `${COMMON}
@group(0) @binding(2) var depth: texture_depth_2d;
@group(0) @binding(3) var<storage, read_write> cells: array<atomic<u32>>;
// from which nearness on a pixel takes no more hair: it is full, and what comes is behind its three nearest. Written between the two
// parts of the hairs, so that most of the second part need not queue at the crowded pixels. It leaves out only what would change nothing
@group(0) @binding(4) var<storage, read_write> shut: array<u32>;
@group(0) @binding(4) var<storage, read> shutAt: array<u32>;
override PART = 0u;
fn early() -> u32 { return u32(u.first); }
@compute @workgroup_size(256) fn sift(@builtin(global_invocation_id) g: vec3u) {
	if (g.x >= u.rect.z * u.rect.w || atomicLoad(&cells[g.x * 4u + 3u]) < FULL) { return; }
	shut[g.x] = atomicLoad(&cells[g.x * 4u + 2u]);
}
@compute @workgroup_size(256) fn clear(@builtin(global_invocation_id) g: vec3u) {
	if (g.x >= u.rect.z * u.rect.w) { return; }
	for (var i = 0u; i < 3u; i++) { atomicStore(&cells[g.x * 4u + i], 0xffffffffu); }
	atomicStore(&cells[g.x * 4u + 3u], 0u);
	if (early() < u.strands) { shut[g.x] = 0xffffffffu; }
}
const FULL = 2048u; // LAY looks no further than a sum of 2
fn put(x: i32, y: i32, z: f32, w: f32, line: u32, cover: f32) {
	let q = vec2i(x, y) - vec2i(u.rect.xy);
	if (q.x < 0 || q.y < 0 || q.x >= i32(u.rect.z) || q.y >= i32(u.rect.w) || cover < 0.002) { return; }
	let cell = (u32(q.y) * u.rect.z + u32(q.x)) * 4u;
	var v = (u32(clamp((w - u.near) / (u.far - u.near), 0.0, 1.0) * 1022.0) << 22u) | line;
	if (PART > 0u && v >= shutAt[cell / 4u]) { return; }
	if (select(z, u.za + u.zb / max(w - slack(), u.near * 0.5), u.come < 1.0) > textureLoad(depth, vec2i(x, y), 0)) { return; }
	// the three nearest: what one pushes out goes on to the next
	// (a slot only ever gets nearer, so what is behind the third now stays behind it: no write, no queue at a crowded pixel)
	if (v < atomicLoad(&cells[cell + 2u])) {
		for (var i = 0u; i < 3u; i++) {
			v = max(v, atomicMin(&cells[cell + i], v));
			if (v == 0xffffffffu) { break; }
		}
	}
	if (atomicLoad(&cells[cell + 3u]) < FULL) { atomicAdd(&cells[cell + 3u], u32(cover * 1024.0)); }
}
fn hid(at: vec3f, near: f32) -> bool {
	let c = u.viewProj * vec4f(at, 1.0);
	let w = c.w - near - slack();
	if (w < u.near * 0.5) { return false; }
	let q = vec2f(c.x / c.w * 0.5 + 0.5, 0.5 - c.y / c.w * 0.5) * u.screen;
	if (any(q < vec2f(0.0)) || any(q >= u.screen)) { return false; }
	return u.za + u.zb / w > textureLoad(depth, vec2i(q), 0);
}
@compute @workgroup_size(64) fn draw(@builtin(global_invocation_id) g: vec3u) {
	let links = u.points - 1u;
	let number = g.x + PART * early() * links;
	let strand = number / links;
	let k = number % links;
	if (strand >= select(u.strands, early(), PART == 0u)) { return; }
	if (point(strand * u.points + k).w <= 0.0 && point(strand * u.points + k + 1u).w <= 0.0) { return; }
	let link = linkOf(strand, k); // the same for all its lines
	// a piece behind the head: its ends and its middle are, each as far to the eye as its lines reach. The head is round and a piece is short
	let near = max(link.a.apart, link.b.apart) + max(link.a.wide, link.b.wide) + u.width;
	if (hid(link.a.at, near) && hid(link.b.at, near) && hid((link.a.at + link.b.at) * 0.5, near)) { return; }
	let lo = vec2f(u.rect.xy);
	let hi = lo + vec2f(u.rect.zw);
	for (var kid = 0u; kid < kidsOf(strand); kid++) {
		let off = stand(strand, kid);
		let a = end(link.a, strand, off);
		let b = end(link.b, strand, off);
		if (a.w < 1e-3 || b.w < 1e-3) { continue; }
		let d = b.at - a.at;
		let steep = abs(d.y) > abs(d.x);
		let run = select(d.x, d.y, steep);
		if (abs(run) < 1e-5) { continue; }
		let origin = select(a.at.x, a.at.y, steep);
		let side = select(a.at.y, a.at.x, steep);
		let slope = select(d.y, d.x, steep) / run;
		let lean = 1.0 / sqrt(1.0 + slope * slope); // across the line, for one pixel to the side
		let lower = select(lo.x, lo.y, steep);
		let upper = select(hi.x, hi.y, steep);
		// every column (or row) whose middle lies between the ends, once: a hair has no gap and no double where its links meet
		let first = i32(ceil(max(min(origin, origin + run), lower) - 0.5));
		let last = i32(ceil(min(max(origin, origin + run), upper) - 0.5));
		let line = number * u.kids + kid;
		for (var i = first; i < last; i++) {
			let f = (f32(i) + 0.5 - origin) / run;
			let wide = max(mix(a.wide, b.wide, f), 0.0);
			let mid = side + slope * run * f;
			let half = min((wide * 0.5 + 0.5) / lean, 12.0);
			for (var j = i32(ceil(mid - half - 0.5)); j <= i32(floor(mid + half - 0.5)); j++) { // whose middle the line reaches, no more
				let c = covers((f32(j) + 0.5 - mid) * lean, wide);
				put(select(i, j, steep), select(j, i, steep), mix(a.z, b.z, f), mix(a.w, b.w, f), line, c);
			}
		}
	}
}
`;

export const LAY = /* wgsl */ `${COMMON}
@group(0) @binding(2) var colour: texture_2d<f32>;
@group(0) @binding(3) var<storage, read> cells: array<u32>;
@group(0) @binding(4) var depth: texture_depth_2d;
fn deep(v: u32) -> f32 { return u.near + f32(v >> 22u) / 1022.0 * (u.far - u.near); }
// how closed the hair is there, how far off, its nearest line
struct Beside { full: f32, w: f32, v: u32 };
fn beside(q: vec2i) -> Beside {
	if (q.x < 0 || q.y < 0 || q.x >= i32(u.rect.z) || q.y >= i32(u.rect.w)) { return Beside(0.0, 1e9, 0xffffffffu); }
	let cell = (u32(q.y) * u.rect.z + u32(q.x)) * 4u;
	return Beside(smoothstep(0.5, 1.4, f32(cells[cell + 3u]) / 1024.0), deep(cells[cell]), cells[cell]);
}
// lit hair with that many times its pigment (hairShader.js hsPigment). By the hair's own colour, not by the lit one: what is in the
// shade already would turn black, in blond hair too
fn pigment(colour: vec3f, much: f32) -> vec3f {
	let c = clamp(u.tint, vec3f(0.004), vec3f(0.99));
	let more = sqrt(clamp(much, 0.2, 9.0)) - 1.0;
	// less grey than there: light that went round between blond hairs comes out warm
	return colour * mix(pow(c, vec3f(more)), vec3f(pow(dot(c, vec3f(0.3, 0.59, 0.11)), more)), 0.35);
}
// what the three nearest lines of a pixel look like together: colour times cover, cover, and which way the nearest one goes
struct Seen { rgb: vec3f, got: f32, run: vec2f };
fn seen(at: vec2f, cell: u32) -> Seen {
	let links = u.points - 1u;
	var rgb = vec3f(0.0);
	var got = 0.0;
	var run = vec2f(0.0);
	for (var i = 0u; i < 3u; i++) {
		let v = cells[cell + i];
		if (v == 0xffffffffu) { break; }
		let line = v & 0x3fffffu;
		let seg = line / u.kids;
		let strand = seg / links;
		let k = seg % links;
		let link = linkOf(strand, k);
		let off = stand(strand, line % u.kids);
		let a = end(link.a, strand, off);
		let b = end(link.b, strand, off);
		let d = b.at - a.at;
		let size = max(dot(d, d), 1e-9);
		if (i == 0u) { run = d / sqrt(size); }
		let r = at - a.at;
		let f = clamp(dot(r, d) / size, 0.0, 1.0);
		let c = min(1.0, covers(abs(r.x * d.y - r.y * d.x) / sqrt(size), mix(a.wide, b.wide, f)) + 1e-3);
		let n = strand * u.points + k;
		let lit = mix(textureLoad(colour, vec2u(n % ${ATLAS}u, n / ${ATLAS}u), 0).rgb, textureLoad(colour, vec2u((n + 1u) % ${ATLAS}u, (n + 1u) / ${ATLAS}u), 0).rgb, f);
		rgb += (1.0 - got) * c * max(lit, vec3f(0.0));
		got += (1.0 - got) * c;
	}
	return Seen(rgb, got, run);
}
@vertex fn corner(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f { return vec4f(f32((i << 1u) & 2u) * 2.0 - 1.0, f32(i & 2u) * 2.0 - 1.0, 0.0, 1.0); }
@fragment fn lay(@builtin(position) pos: vec4f) -> @location(0) vec4f {
	let q = vec2u(pos.xy) - u.rect.xy;
	let cell = (q.y * u.rect.z + q.x) * 4u;
	let sum = f32(cells[cell + 3u]) / 1024.0;
	// hair on both sides, a little way off: a narrow gap in it is no way through to the skin, and what lies deeper than both is in their shade
	let own = cells[cell];
	let w = select(deep(own), 1e9, own == 0xffffffffu);
	var closed = 0.0;
	var most = 0.0;
	var hollow = 0.0;
	var over = 0xffffffffu;
	let across = array<vec2f, 4>(vec2f(1.0, 0.0), vec2f(0.0, 1.0), vec2f(0.71, 0.71), vec2f(0.71, -0.71));
	// one pixel that looks deep between shallow ones is a chink between two hairs, not a hollow: a black dot
	var level = w;
	for (var i = 0u; i < 4u; i++) {
		let s = select(-1, 1, (i & 1u) == 1u);
		level = min(level, beside(vec2i(q) + select(vec2i(s, 0), vec2i(0, s), i > 1u)).w);
	}
	for (var i = 0u; i < 8u; i++) {
		let middle = select(w, (u.near + u.far) * 0.5, w > 1e8);
		let way = across[i & 3u] * clamp(u.reach * u.px / middle, 1.5, 40.0) * select(0.45, 1.0, i > 3u);
		let a = beside(vec2i(q) + vec2i(round(way)));
		let b = beside(vec2i(q) - vec2i(round(way)));
		let full = min(a.full, b.full);
		if (full > most) { most = full; over = select(b.v, a.v, a.w < b.w); }
		closed += full / 8.0;
		// one hair over another is no lock over a lock
		hollow += full * clamp((level - max(a.w, b.w)) / u.reach - 0.4, 0.0, 1.0) / 8.0;
	}
	// from most ways round, or the outline would fill with dark specks
	closed = smoothstep(0.3, 0.6, closed);
	// not over something that stands in front of the hair
	if (over == 0xffffffffu) { closed = 0.0; }
	if (closed > 0.0 && u.za + u.zb / (deep(over) - slack()) > textureLoad(depth, vec2i(pos.xy), 0)) { closed = 0.0; }
	if (sum <= 0.0 && closed <= 0.0) { discard; }
	let links = u.points - 1u;
	let mine = seen(pos.xy, cell);
	var rgb = mine.rgb;
	var got = mine.got;
	// each pixel has its own three, and the next one others: a hair in thick hair would be a row of dashes. So a pixel takes some from
	// the two before and behind it along its hair, never from beside it. Only where they are hair of the same depth
	if (got > 0.0) {
		for (var i = 0; i < 4; i++) {
			let step = select(1.0, 2.0, i > 1) * select(1.0, -1.0, (i & 1) == 1);
			let to = vec2i(floor(pos.xy + mine.run * step)) - vec2i(u.rect.xy);
			if (to.x < 0 || to.y < 0 || to.x >= i32(u.rect.z) || to.y >= i32(u.rect.w)) { continue; }
			let there = (u32(to.y) * u.rect.z + u32(to.x)) * 4u;
			if (cells[there] == 0xffffffffu || abs(deep(cells[there]) - w) > u.reach) { continue; }
			let next = seen(vec2f(to) + vec2f(u.rect.xy) + 0.5, there);
			let much = select(0.7, 0.35, i > 1) * max(0.0, abs(dot(next.run, mine.run)) * 2.0 - 1.0);
			rgb += next.rgb * much;
			got += next.got * much;
		}
	}
	// how much of the pixel all of them hide: hairs lie over each other, so less than their sum
	let x = min(sum, 2.0);
	let all = x - 0.25 * x * x;
	let hair = pigment(rgb / max(got, 1e-4), 1.0 + ${HOLLOW.toFixed(1)} * hollow);
	let come = smoothstep(0.0, 0.5, u.come);
	if (closed <= all || over == 0xffffffffu) { return vec4f(hair * all, all) * come; }
	let n = ((over & 0x3fffffu) / u.kids / links) * u.points + ((over & 0x3fffffu) / u.kids) % links;
	let under = pigment(max(textureLoad(colour, vec2u(n % ${ATLAS}u, n / ${ATLAS}u), 0).rgb, vec3f(0.0)), ${UNDER.toFixed(1)});
	return vec4f(hair * all + under * (closed - all), closed) * come;
}
`;

/** From so many lines to a pixel of the head's height it pays to look for the full pixels first. Close up there are few of them:
 * there it cost 0.8 ms and saved nothing (4090, 2 m) */
export const CROWDED = 60;
/** How many hairs are drawn before that: a part of them, or all in one go. @param {number} strands @param {number} kids @param {number} tall the head in pixels */
export const firstOf = (strands, kids, tall) => ((strands * kids) / Math.max(1, tall) < CROWDED ? strands : Math.floor(strands / EARLY));
/** What is left of the ribbons under lines that have come in this far: this share of them, each this share as wide (hairCover.js leaving).
 * They lie many deep (a tenth of them still hides the head): only the last few are seen to go, so those get the most time. Narrow as well, or
 * the last strokes on a forehead went at once, and with them the corner shadow they throw on the face. @param {number} come 0 to 1 */
export const ribbonsUnder = (come) => Math.min(1, Math.max(0, (1 - come) / 0.75)) ** 2;
/** how many lines stand for one ribbon that is this many pixels wide @param {number} px @param {number} links of all hairs together */
export const kidsFor = (px, links) => Math.max(1, Math.min(KIDS, Math.round(px * 1.5), Math.floor(MOST_LINES / links)));

/** The part of the picture a ball can be in, in whole pixels, or null @param {{ x: number, y: number, z: number }} at in the view (z < 0 = ahead)
 * @param {number} radius @param {ArrayLike<number>} p projection @param {number} w @param {number} h @returns {[number, number, number, number] | null} */
export function rectOf(at, radius, p, w, h) {
	const near = -at.z - radius;
	if (-at.z + radius <= 0) return null;
	if (near < 0.05) return [0, 0, w, h];
	/** @type {number[]} */
	const out = [];
	for (const [v, scale, shift, size, flip] of [[at.x, p[0], p[8], w, 1], [at.y, p[5], p[9], h, -1]]) {
		const ends = [v - radius, v + radius].flatMap((q) => [near, -at.z + radius].map((d) => ((flip * ((q * scale) / d - shift)) * 0.5 + 0.5) * size));
		out.push(Math.max(0, Math.floor(Math.min(...ends)) - 2), Math.min(size, Math.ceil(Math.max(...ends)) + 2));
	}
	const [x0, x1, y0, y1] = out;
	return x1 > x0 && y1 > y0 ? [x0, y0, x1 - x0, y1 - y0] : null;
}

/** what its program has to have by now @param {any} coat */
const partsNow = (coat) => partsAsked(coat.strandUniforms.hsMapAt, coat.strandUniforms.hsFalls);

/** @param {{ W: any, T: any, renderer: any, scene: any, strandNodes: (o: any, u: any, lines?: any) => any }} o */
export function createHairLines({ W, T, renderer, scene, strandNodes }) {
	const device = renderer.backend?.isWebGPUBackend ? renderer.backend.device : null;
	/** coat -> what draws its points @type {Map<any, any>} */
	const heads = new Map();
	/** @type {Set<any>} */
	const lights = new Set();
	/** @type {any} */
	let programs = null;
	let failed = !device;
	let gone = false;
	/** @type {any} */
	let cells = null;
	/** @type {any} from how near on each pixel is full */
	let shut = null;
	const out = new W.RenderTarget(1, 1, { type: W.HalfFloatType, depthBuffer: false });
	let drawn = 0;
	let dirty = true;
	let looks = 0;
	const v = new W.Vector3();
	const m = new W.Matrix4();
	const buffer = new W.Vector2();
	const numbers = new ArrayBuffer(WORDS * 4);
	const [f32, u32] = [new Float32Array(numbers), new Uint32Array(numbers)];

	async function compile() {
		device.pushErrorScope('validation');
		const [raster, lay] = [RASTER, LAY].map((code) => device.createShaderModule({ code }));
		const wrong = await device.popErrorScope();
		if (wrong) throw new Error(wrong.message);
		const [clear, first, sift, draw, over] = await Promise.all([
			device.createComputePipelineAsync({ layout: 'auto', compute: { module: raster, entryPoint: 'clear' } }),
			device.createComputePipelineAsync({ layout: 'auto', compute: { module: raster, entryPoint: 'draw' } }),
			device.createComputePipelineAsync({ layout: 'auto', compute: { module: raster, entryPoint: 'sift' } }),
			device.createComputePipelineAsync({ layout: 'auto', compute: { module: raster, entryPoint: 'draw', constants: { PART: 1 } } }),
			device.createRenderPipelineAsync({
				layout: 'auto',
				vertex: { module: lay, entryPoint: 'corner' },
				fragment: { module: lay, entryPoint: 'lay', targets: [{ format: 'rgba16float', blend: { color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' }, alpha: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha' } } }] }
			})
		]);
		if (!gone) programs = { clear, first, sift, draw, over };
	}
	let asked = false;
	/** with the first hair: a scene without any pays nothing */
	function start() {
		if (asked) return;
		asked = true;
		compile().catch((e) => ((failed = true), console.log('hair lines: not on this graphics card', e?.message ?? e)));
	}

	/** @param {any} coat */
	function add(coat) {
		const from = coat.geometry;
		const points = Math.round(coat.strandUniforms.hsView.value.y) + 1;
		const strands = from.attributes.aRoot.count;
		if (points * strands > ATLAS * ATLAS || (points - 1) * strands > MOST_LINES) return;
		start();
		const g = new W.InstancedBufferGeometry();
		g.setAttribute('position', new W.Float32BufferAttribute(Array.from({ length: points }, (_, k) => [0, k, 0]).flat(), 3));
		for (const [name, a] of Object.entries(from.attributes)) if (name !== 'position') g.setAttribute(name, a);
		g.boundingSphere = from.boundingSphere;
		const mat = new W.MeshStandardNodeMaterial({ depthTest: false, depthWrite: false });
		const { wide, ...nodes } = strandNodes({ W, T }, coat.strandUniforms, true);
		Object.assign(mat, nodes);
		const tall = Math.ceil((points * strands) / ATLAS);
		const cell = T.int(T.instanceIndex).mul(points).add(T.int(T.positionGeometry.y.add(0.5)));
		mat.vertexNode = T.vec4(T.float(cell.mod(ATLAS)).add(0.5).div(ATLAS / 2).sub(1), T.float(1).sub(T.float(cell.div(ATLAS)).add(0.5).div(tall / 2)), 0, 1);
		mat.mrtNode = T.mrt({ output: T.output, place: T.vec4(T.positionWorld, wide) });
		// each head reads its own guides. Named once: three makes the outputs (mrtNode) anew at each build, and their name with them: what was made for them beside the drawing was not found
		const name = mat.customProgramCacheKey() + '|lines' + nodes.positionNode.id;
		const named = (mat.customProgramCacheKey = () => name);
		const over = (/** @type {any} */ m, /** @type {number} */ parts) => void withParts(m, named, parts, true);
		const has = partsNow(coat);
		over(mat, has);
		const dots = new W.Points(g, mat);
		dots.name = 'hair-points';
		dots.userData.local = dots.userData.localOnly = true;
		dots.frustumCulled = dots.matrixAutoUpdate = false;
		dots.receiveShadow = true;
		dots.raycast = () => {};
		dots.layers.set(LINES_LAYER);
		dots.visible = false;
		const atlas = new W.RenderTarget(ATLAS, tall, { count: 2, depthBuffer: false, minFilter: W.NearestFilter, magFilter: W.NearestFilter });
		[atlas.textures[0].name, atlas.textures[1].name] = ['output', 'place'];
		[atlas.textures[0].type, atlas.textures[1].type] = [W.HalfFloatType, W.FloatType];
		scene.add(dots);
		coat.linesComing = true; // (hairStrands.js: hair that takes another's place waits for them)
		heads.set(coat, { has, over, ready: false, come: 1, stood: 0, dots, mat, atlas, points, strands, numbers: device.createBuffer({ size: WORDS * 4, usage: 0x40 | 0x8 }) }); // UNIFORM | COPY_DST
		return true;
	}

	/** a preparation's start, for what a head's points are drawn into @param {any} head @param {any} camera @param {() => any} start */
	function forLines(head, camera, start) {
		const back = forAtlas(camera);
		try {
			head.dots.visible = true;
			renderer.setRenderTarget(head.atlas);
			return start();
		} finally {
			head.dots.visible = false;
			back();
		}
	}

	/** The programs that shade each head's points, beside the drawing; until they are there the ribbons draw it all. @param {any} camera */
	function prepare(camera) {
		/** @type {Promise<any>[]} */
		const all = [];
		for (const [coat, head] of heads) {
			if (head.asked || coat.parent !== scene || !(coat.visible || coat.takesOver)) continue; // its ribbons first, if they are to be seen
			head.asked = true;
			if (!renderer.compileAsync || renderer.preparesNothing) {
				head.ready = true;
				continue;
			}
			const done = () => {
				clearTimeout(limit);
				head.ready = true;
				head.leave?.();
			};
			let limit = setTimeout(done, 8000 * (all.length + 1)); // they wait for each other (render/compile.js)
			const start = (/** @type {() => any} */ f) => {
				if (failed || gone || !heads.has(coat)) return null;
				clearTimeout(limit);
				limit = setTimeout(done, 8000);
				return forLines(head, camera, f);
			};
			all.push(compileAsync(renderer, head.dots, camera, scene, start).then(done, done));
		}
		return Promise.all(all);
	}

	/** @param {any} coat */
	function drop(coat) {
		const h = heads.get(coat);
		heads.delete(coat);
		coat.drawnAsLines = coat.linesComing = false;
		h.dots.removeFromParent();
		const leave = () => {
			const g = h.dots.geometry;
			if (!coat.giveBack) g.attributes = { position: g.attributes.position }; // the others are the coat's own: it still draws with them
			g.dispose();
			h.mat.dispose();
			h.atlas.dispose();
			h.numbers.destroy();
			coat.giveBack?.(); // it is gone: what the preparation put on the card for it since
		};
		h.leave = leave; // (again when the preparation ends, should it take longer than the limit)
		// (its programs are being made for its atlas: taken away under them they came out wrong, and the whole view started again)
		if ((!h.asked || h.ready || gone) && !h.again) leave();
	}

	/** every light shines on the lines too */
	function takeLights() {
		scene.traverse((/** @type {any} */ o) => {
			if (o.isLight && !lights.has(o)) {
				o.layers.enable(LINES_LAYER);
				lights.add(o);
			}
		});
	}

	/** light-add-freeze: each ready head's program once more, for the lights of `lit` (the scene seen with one more light: render/lightArrival.js), beside the
	 * drawing. A new light is on the lines' layer at once, not 30 looks later: it is let into the pictures when this is done.
	 * They wait for the scene's and for each other (render/compile.js). `around` = the caller's "the light counts in here" for each start.
	 * @param {any} camera @param {any} lit @param {<T>(f: () => T) => T} [around]
	 * @returns {Promise<any> | null} null = nothing to make */
	function prepareLights(camera, lit, around = (f) => f()) {
		if (failed || gone || !programs || !renderer.compileAsync || renderer.preparesNothing) return null;
		takeLights();
		/** @type {Promise<any>[]} */
		const all = [];
		for (const [coat, head] of heads) {
			if (!head.ready || coat.parent !== scene) continue;
			const done = () => {
				if (!--head.again && !heads.has(coat)) head.leave?.(); // dropped meanwhile: it waited for this
			};
			head.again = (head.again ?? 0) + 1;
			const start = (/** @type {() => any} */ f) => (failed || gone || !heads.has(coat) ? null : around(() => forLines(head, camera, f)));
			all.push(compileAsync(renderer, head.dots, camera, lit, start).finally(done));
		}
		return all.length ? Promise.all(all) : null;
	}

	const wantsParts = (/** @type {any} */ coat, /** @type {any} */ h) => coat.parent === scene && (h.has | partsNow(coat)) !== h.has;
	/** the heads whose first colour by hand came, or whose hair got long (hairCover.js handJob) @param {any} camera @param {any} lit the scene */
	function handJobs(camera, lit) {
		if (failed || gone || !programs) return [];
		return [...heads].filter(([coat, h]) => h.ready && wantsParts(coat, h)).map(([coat, head]) => {
			const parts = head.has | partsNow(coat);
			return handJob(head.dots, head.mat, (m) => head.over(m, parts), {
				here: () => heads.get(coat) === head && head.has !== parts,
				put: () => void (head.has = parts),
				make(o) {
					const back = forAtlas(camera);
					head.again = (head.again ?? 0) + 1; // (its atlas stays for that long)
					const done = () => {
						if (!--head.again && !heads.has(coat)) head.leave?.();
					};
					/** @type {Promise<any>} */
					let made;
					try {
						renderer.setRenderTarget(head.atlas);
						made = compileAsync(renderer, o, camera, lit);
					} catch (e) {
						made = Promise.reject(e);
					} finally {
						back();
					}
					return made.finally(done);
				}
			});
		});
	}

	/** which heads and lights there are, before each picture */
	function scan() {
		if (failed) return;
		for (const coat of [...heads.keys()]) if (coat.parent !== scene) drop(coat);
		let more = false;
		for (const coat of [...scene.children]) if (coat.name === 'hair-strands' && coat.strandUniforms && coat.castShadow && !heads.has(coat) && add(coat)) more = true;
		if (heads.size && looks++ % 30 === 0) takeLights();
		return more;
	}

	/** @param {any} camera @param {any} depth the scene pass's */
	function render(camera, depth) {
		drawn = 0;
		// between two pictures, never in one: what is prepared takes the renderer's target and moves its frame on
		if (!failed && camera.isPerspectiveCamera && [...heads].some(([coat, h]) => !h.asked && (coat.visible || coat.takesOver))) setTimeout(() => failed || prepare(camera));
		if (!programs || failed || !camera.isPerspectiveCamera) return rest();
		renderer.getDrawingBufferSize(buffer);
		const [w, h] = [buffer.x, buffer.y];
		/** @type {any[]} */
		const list = [];
		for (const [coat, head] of heads) {
			head.dots.visible = false;
			const ball = coat.geometry.boundingSphere;
			const rect = coat.visible && coat.strandsShown ? rectOf(v.copy(ball.center).applyMatrix4(camera.matrixWorldInverse), ball.radius, camera.projectionMatrix.elements, w, h) : null;
			head.stood = rect && !coat.drawnAsLines && coat.geometry.instanceCount > 0 ? head.stood + 1 : 0;
			if (head.ready && rect && rect[2] * rect[3] * 16 <= device.limits.maxStorageBufferBindingSize) list.push({ coat, head, rect, far: v.length() }); // from the eye, not along the view: heads in a row are all as deep
		}
		list.sort((a, b) => a.far - b.far);
		// from the next picture on the ribbons leave these alone (hairStrands.js); a head that is only now ready waits for that
		const near = new Set(list.slice(0, MOST_HEADS).map((x) => x.coat));
		const ready = list.slice(0, MOST_HEADS).filter((x) => x.coat.drawnAsLines);
		const replaced = new Set(ready.map((x) => x.coat.takesOver));
		const now = ready.filter((x) => !replaced.has(x.coat)).reverse(); // never two haircuts in one picture
		for (const [coat, head] of heads) {
			if (near.has(coat) && !coat.drawnAsLines) coat.ribbonsLeft = ribbonsUnder((head.come = head.stood < STOOD ? 1 : 0));
			coat.drawnAsLines = near.has(coat);
			coat.linesComing = near.has(coat) || !head.ready || !coat.visible;
		}
		if (!now.length) return clean();
		const gpuDepth = renderer.backend.get(depth)?.texture;
		if (!gpuDepth) return clean();
		if (out.width !== w || out.height !== h) out.setSize(w, h);
		renderer.initRenderTarget(out);
		shade(camera, now);
		const gpuOut = renderer.backend.get(out.texture).texture.createView();
		// for the biggest of them, before any is drawn: a buffer that is replaced between two heads is gone when the first is sent off
		const need = Math.max(256, ...now.map(({ rect }) => rect[2] * rect[3] * 16));
		if (!cells || cells.size < need) {
			cells?.destroy();
			cells = device.createBuffer({ size: Math.min(device.limits.maxStorageBufferBindingSize, Math.ceil((need * 1.2) / 256) * 256), usage: 0x80 }); // STORAGE
			shut?.destroy();
			shut = device.createBuffer({ size: cells.size / 4, usage: 0x80 });
		}
		const enc = device.createCommandEncoder({ label: 'hair lines' });
		let fresh = true;
		for (const { coat, head, rect } of now) {
			head.come = Math.min(1, head.come + 1 / COMES);
			write(coat, head, rect, camera, w, h);
			const [colour, place] = head.atlas.textures.map((/** @type {any} */ t) => renderer.backend.get(t).texture.createView());
			const own = { binding: 0, resource: { buffer: head.numbers } };
			const all = { binding: 3, resource: { buffer: cells } };
			const full = { binding: 4, resource: { buffer: shut } };
			const pass = enc.beginComputePass();
			const run = (/** @type {any} */ program, /** @type {any[]} */ entries, /** @type {number} */ groups) => {
				if (groups < 1) return;
				pass.setPipeline(program);
				pass.setBindGroup(0, device.createBindGroup({ layout: program.getBindGroupLayout(0), entries }));
				pass.dispatchWorkgroups(groups);
			};
			const pixels = Math.ceil((rect[2] * rect[3]) / 256);
			const drawing = [own, { binding: 1, resource: place }, { binding: 2, resource: gpuDepth.createView({ aspect: 'depth-only' }) }, all, full];
			const [links, hairs] = [head.points - 1, u32[31]];
			const early = f32[43];
			run(programs.clear, [own, all, full], pixels);
			run(programs.first, drawing, Math.ceil((links * early) / 64));
			if (early < hairs) {
				run(programs.sift, [own, all, full], pixels);
				run(programs.draw, drawing, Math.ceil((links * (hairs - early)) / 64));
			}
			pass.end();
			const draw = enc.beginRenderPass({ colorAttachments: [{ view: gpuOut, loadOp: fresh ? 'clear' : 'load', storeOp: 'store', clearValue: [0, 0, 0, 0] }] });
			fresh = false;
			draw.setPipeline(programs.over);
			draw.setBindGroup(0, device.createBindGroup({ layout: programs.over.getBindGroupLayout(0), entries: [own, { binding: 1, resource: place }, { binding: 2, resource: colour }, all, { binding: 4, resource: gpuDepth.createView({ aspect: 'depth-only' }) }] }));
			draw.setScissorRect(...rect);
			draw.draw(3);
			draw.end();
		}
		device.queue.submit([enc.finish()]);
		drawn = now.length;
		for (const { coat, head } of now) coat.ribbonsLeft = ribbonsUnder(head.come + 1 / COMES); // in the next picture
		dirty = true;
	}
	/** the numbers of one head for the shaders @param {any} coat @param {any} head @param {number[]} rect @param {any} camera @param {number} w @param {number} h */
	function write(coat, head, rect, camera, w, h) {
		const { hsForm, hsView, hsWet, hsHairs, hsCut, hsTall } = coat.strandUniforms;
		const ball = coat.geometry.boundingSphere;
		const away = -v.copy(ball.center).applyMatrix4(camera.matrixWorldInverse).z;
		const scale = (camera.projectionMatrix.elements[5] * h) / 2;
		f32.set(m.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse).elements, 0);
		u32.set(rect, 16);
		const near = Math.max(0.01, away - ball.radius);
		f32.set([w, h, near, Math.max(near + 0.01, away + ball.radius), ...head.middle, scale], 20);
		const px = (hsForm.value.x * scale) / Math.max(away - hsTall.value * 0.5, 0.05);
		const kids = kidsFor(px, (head.points - 1) * head.strands);
		const strands = head.dots.geometry.instanceCount;
		u32.set([head.points, kids, hsHairs.value, strands], 28);
		const firm = Math.min(1, Math.max(0, (hsView.value.w - 0.85) / 0.1));
		f32.set([hsForm.value.x, hsWet.value, firm * firm * (3 - 2 * firm), hsCut.value.z, ball.radius * 0.012, -camera.projectionMatrix.elements[10], camera.projectionMatrix.elements[14], head.come, ...coat.material.color.toArray(), firstOf(strands, kids, (hsTall.value * scale) / Math.max(away, 0.05))], 32);
		device.queue.writeBuffer(head.numbers, 0, numbers);
	}

	/** the renderer as the atlases are drawn with, and the way back @param {any} camera */
	function forAtlas(camera) {
		const was = { target: renderer.getRenderTarget(), mrt: renderer.getMRT(), clear: renderer.autoClear, bg: scene.background, layers: camera.layers.mask, depth: renderer.depth };
		camera.layers.set(LINES_LAYER);
		scene.background = null;
		renderer.setMRT(null);
		renderer.autoClear = true;
		renderer.depth = false; // an atlas has none: three asks its target when it draws, but this when it prepares, and every program was made a second time, in a picture
		return () => {
			renderer.depth = was.depth;
			camera.layers.mask = was.layers;
			scene.background = was.bg;
			renderer.setRenderTarget(was.target);
			renderer.setMRT(was.mrt);
			renderer.autoClear = was.clear;
		};
	}

	/** every point of these heads' hairs into their atlases @param {any} camera @param {any[]} list */
	function shade(camera, list) {
		const height = renderer.getDrawingBufferSize(buffer).y;
		const back = forAtlas(camera);
		try {
			for (const { coat, head, far } of list) {
				const from = coat.material;
				const u = coat.strandUniforms;
				// of a head at the edge only the shadow may have been drawn, and its camera's scale is still there: hairs a hundred times too wide
				u.hsView.value.x = (camera.projectionMatrix.elements[5] * height) / 2;
				if (!head.mat.color.equals(from.color)) head.mat.color.copy(from.color);
				head.mat.envMapIntensity = from.envMapIntensity;
				if (head.mat.map !== from.map) [head.mat.map, head.mat.needsUpdate] = [from.map, true];
				// a head's middle from the roots' own guides: what stands out from the head stands out from here
				const { data, width, height: rows } = u.hsTex.value.image;
				head.middle = [0, 1, 2].map((c) => {
					let sum = 0;
					for (let i = 0; i < rows; i++) sum += data[i * width * 4 + c];
					return sum / rows;
				});
				const px = (u.hsForm.value.x * camera.projectionMatrix.elements[5] * height) / 2 / Math.max(0.05, far - u.hsTall.value * 0.5);
				head.dots.geometry.instanceCount = sentAt(Math.min(1, Math.max(0.06, px / THIN)), head.strands, u.hsNape.value);
				head.dots.visible = true;
				renderer.setRenderTarget(head.atlas);
				renderer.render(scene, camera);
				head.dots.visible = false;
			}
		} finally {
			for (const { head } of list) head.dots.visible = false;
			back();
		}
	}

	/** the ribbons draw everything again */
	function rest() {
		for (const coat of heads.keys()) coat.drawnAsLines = coat.linesComing = false;
		clean();
	}

	/** nothing to show: wipe what the last picture left, once */
	function clean() {
		if (!dirty) return;
		dirty = false;
		renderer.initRenderTarget(out);
		const view = renderer.backend.get(out.texture)?.texture?.createView();
		if (!view) return;
		const enc = device.createCommandEncoder();
		enc.beginRenderPass({ colorAttachments: [{ view, loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }] }).end();
		device.queue.submit([enc.finish()]);
	}

	return {
		texture: out.texture,
		scan,
		prepare,
		prepareLights,
		handJobs,
		/** such a head is not drawn with its colours yet */
		handsWait: () => !failed && !gone && !!programs && [...heads].some(([coat, h]) => h.asked && wantsParts(coat, h)),
		preparing: () => [...heads.values()].some((h) => (h.asked && !h.ready) || h.again),
		/** a picture without lines comes next (the Basic step) */
		rest: () => void (device && !gone && rest()),
		/** the ribbons draw all hair for one picture beside the view (viewShot); the answer puts the lines back, so the view's next picture has them @returns {() => void} */
		aside() {
			const was = [...heads.keys()].map((coat) => [coat, coat.drawnAsLines, coat.linesComing]);
			for (const [coat] of was) coat.drawnAsLines = coat.linesComing = false;
			return () => {
				for (const [coat, drawn, coming] of was) if (heads.has(coat)) (coat.drawnAsLines = drawn), (coat.linesComing = coming);
			};
		},
		/** One picture's lines. What goes wrong here gives the ribbons back, not a bald head. @param {any} camera @param {any} depth */
		render(camera, depth) {
			if (!device || gone) return;
			try {
				render(camera, depth);
			} catch (e) {
				failed = true;
				for (const coat of [...heads.keys()]) drop(coat);
				dirty = true;
				clean();
				console.log('hair lines stopped', /** @type {any} */ (e)?.message ?? e);
			}
		},
		/** heads drawn as lines, ready or not, failed; coming: some head is not yet as it will stay (tests, films wait for it) */
		get state() {
			return { drawn, heads: heads.size, ready: !!programs, failed, coming: !failed && [...heads.values()].some((h) => !programs || !h.ready || h.come < 1 || h.again) };
		},
		dispose() {
			gone = true;
			for (const coat of [...heads.keys()]) drop(coat);
			for (const l of lights) l.layers.disable(LINES_LAYER);
			lights.clear();
			cells?.destroy();
			shut?.destroy();
			out.dispose();
		}
	};
}
