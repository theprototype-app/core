// What the hair's shaders read of the colours by hand (hairMap.js): one small picture an object. Lazy: hairRuntime.js asks for it
// when a record has a map, hairMapActions.js when somebody colours one.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';
import { anyIn, cells, emptyMap, placeAt, readMap, LAYERS, PLACES, STEPS } from './hairMap.js';

/** the object with the record -> its picture @type {WeakMap<any, { text: string | null, at: number, texture: any, laid: any, live: boolean, more: number, of?: any }>} more = 0: one layer, else 1 + how wide its tresses are; laid = lay(), once there are more; of = the map it was drawn from, null = draw it all */
const looks = new WeakMap();

/** @param {any} holder */
function lookOf(holder) {
	let e = looks.get(holder);
	if (!e) {
		const texture = new THREE.DataTexture(new Uint8Array(PLACES * PLACES * STEPS * LAYERS.length * 4), PLACES, PLACES * STEPS * LAYERS.length);
		texture.magFilter = texture.minFilter = THREE.LinearFilter;
		texture.needsUpdate = true;
		looks.set(holder, (e = { text: null, at: 0.5, texture, laid: null, live: false, more: 0 }));
	}
	return e;
}

const clamp = (/** @type {number} */ x) => (x > 0 ? (x < 1 ? x : 1) : 0);
const smooth = (/** @type {number} */ a, /** @type {number} */ b, /** @type {number} */ x) => ((x = clamp((x - a) / (b - a))), x * x * (3 - 2 * x));
const AREA = PLACES * PLACES;

/** the four places a way out falls between and how much of each, for a way moved toward the face by so much of its length (hmAll moves it among fine highlights)
 * @type {Map<number, { at: Uint16Array, much: Float32Array }>} */
const between = new Map();
/** @param {number} moved */
function betweenOf(moved) {
	let t = between.get(moved);
	if (t) return t;
	between.set(moved, (t = { at: new Uint16Array(cells.length * 4), much: new Float32Array(cells.length * 4) }));
	for (const [n, { way }] of cells.entries()) {
		const [x, y] = placeAt(way[0], way[1], way[2] + moved).map((p) => Math.min(PLACES - 1, Math.max(0, p * PLACES - 0.5)));
		const i = Math.min(PLACES - 2, Math.floor(x)), j = Math.min(PLACES - 2, Math.floor(y)), [a, b] = [x - i, y - j];
		t.at.set([j * PLACES + i, j * PLACES + i + 1, (j + 1) * PLACES + i, (j + 1) * PLACES + i + 1], n * 4);
		t.much.set([(1 - a) * (1 - b), a * (1 - b), (1 - a) * b, a * b], n * 4);
	}
	return t;
}

/** a byte's worth of a colour, 0..1, as light and back (hmLit): looked up, it is asked for thousands of times a dab @type {Float32Array[]} */
let light = [];
const FINE = 4095;
const lights = () => (light.length ? light : (light = [
	Float32Array.from({ length: FINE + 1 }, (_, i) => ((i /= FINE) <= 0.04045 ? i / 12.92 : ((i + 0.055) / 1.055) ** 2.4)),
	Float32Array.from({ length: FINE + 1 }, (_, i) => ((i = (i / FINE) ** 2) <= 0.0031308 ? i * 12.92 : 1.055 * i ** (1 / 2.4) - 0.055)) // (by the root: dark ones are close together)
]));

/** @param {Uint8Array} changed @param {ReturnType<typeof betweenOf> | null} moved @param {number} n */
const touched = (changed, moved, n) => !!moved && !!(changed[moved.at[n * 4]] | changed[moved.at[n * 4 + 1]] | changed[moved.at[n * 4 + 2]] | changed[moved.at[n * 4 + 3]]);
/** ALL LAYERS AS THE SKIN UNDER STRANDS SHOWS THEM: hmAll in hairMapShader.js with the numbers the scalp gives it, for each place once instead of at every pixel
 * (change both together; e2e hair-map part 8 compares them). Two squares: at the roots, and a third of the way along, which is the hair that hangs over this skin.
 * It is written as the map's picture is, a colour times how much of it. @param {Uint8Array} from that picture @param {Uint8Array} to @param {number} wide of WIDTHS @param {boolean[]} on which layers have anything
 * @param {Uint8Array | null} [changed] only what hangs on these places: all of it is some ms on a phone, too much for each dab of a brush */
export function lay(from, to, wide, on, changed = null) {
	const [toLight, toByte] = lights(), one = new Float32Array(4), c = new Float32Array(4);
	/** a layer's colour there as light, and how much of it @param {number} l @param {number} n @param {number} i @param {number} t @param {ReturnType<typeof betweenOf> | null} moved */
	const read = (l, n, i, t, moved) => {
		one.fill(0);
		if (!on[l]) return;
		const s = t * (STEPS - 1), step = Math.min(STEPS - 2, Math.floor(s)), far = s - step;
		for (let side = 0; side < (far ? 2 : 1); side++) {
			const base = (l * STEPS + step + side) * AREA, part = (side ? far : 1 - far) / 255;
			for (let q = 0; q < (moved ? 4 : 1); q++) {
				const p = (base + (moved ? moved.at[n * 4 + q] : i)) * 4, much = part * (moved ? moved.much[n * 4 + q] : 1);
				for (let k = 0; k < 4; k++) one[k] += from[p + k] * much;
			}
		}
		if (one[3] < 0.004) return void one.fill(0);
		for (let k = 0; k < 3; k++) one[k] = toLight[Math.round(clamp(one[k] / one[3]) * FINE)];
	};
	/** hmOver @param {number} r @param {number} g @param {number} b @param {number} much */
	const over = (r, g, b, much) => {
		c[0] += (r - c[0]) * much;
		c[1] += (g - c[1]) * much;
		c[2] += (b - c[2]) * much;
		c[3] = 1 - (1 - c[3]) * (1 - much);
	};
	const fine = !wide, [hands, tresses] = [fine ? betweenOf(-0.015) : null, fine ? betweenOf(0.051) : null];
	for (let n = 0; n < cells.length; n++) {
		const { i, way } = cells[n];
		if (changed && !changed[i] && !touched(changed, hands, n) && !touched(changed, tresses, n)) continue;
		for (let veil = 0; veil < 2; veil++) {
			const t = veil ? 0.3 : 0, p = (veil * AREA + i) * 4;
			read(0, n, i, veil && fine ? 0.426 : t, hands);
			for (let k = 0; k < 3; k++) c[k] = one[k] * one[3];
			c[3] = one[3];
			read(2, n, i, t, null);
			if (one[3]) over(0.32 * one[0], 0.32 * one[1], 0.32 * one[2], one[3] * (veil ? 1 : 1 - smooth(-0.4, -0.05, way[1])));
			read(1, n, i, t, tresses);
			if (one[3]) {
				const a = one[3], taken = clamp((a * (wide > 1 ? 1.16 - 0.45 * smooth(0.5, 0.95, way[1]) : 1.16) - 0.5) / 0.16), up = veil ? 1 : 0.5;
				if (fine) over(0.46 * one[0], 0.36 * one[1], 0.27 * one[2], 0.8 * smooth(0.3, 0.55, a));
				over(up * one[0], up * one[1], up * one[2], taken * (wide > 1 && !veil ? smooth(0.7, 1, a) : 1));
			}
			if (veil) {
				read(3, n, i, t, null);
				if (one[3]) over(one[0], one[1], one[2], smooth(0.6844, 0.7644, one[3])); // (0.7244: `pick` for half a lock of 0.08)
			}
			const a = c[3];
			for (let k = 0; k < 3; k++) to[p + k] = a > 0.002 ? Math.round(toByte[Math.round(Math.sqrt(clamp(c[k] / a)) * FINE)] * a * 255) : 0;
			to[p + 3] = Math.round(a * 255);
		}
	}
}

/** @param {{ at: number, texture: any, laid: any, more: number, of?: any }} e @param {import('./hairMap.js').HairMap} map @param {number[]} [layers] only these are others than when it was drawn last */
function draw(e, map, layers) {
	const to = e.texture.image.data, from = map.rgba, size = to.length / LAYERS.length, same = e.of === map;
	// the places where anything is another now: `laid` is worked out anew for those alone, or for all of them if this is another map
	const changed = new Uint8Array(AREA);
	// times how much of it there is: between a coloured place and a bare one it fades, it does not go dark
	for (const l of (same && layers) || LAYERS.keys())
		for (let i = l * size, end = i + size; i < end; i += 4) {
			const a = from[i + 3], r = Math.round((from[i] * a) / 255), g = Math.round((from[i + 1] * a) / 255), b = Math.round((from[i + 2] * a) / 255);
			if (to[i] === r && to[i + 1] === g && to[i + 2] === b && to[i + 3] === a) continue;
			[to[i], to[i + 1], to[i + 2], to[i + 3]] = [r, g, b, a];
			changed[(i >> 2) % AREA] = 1;
		}
	const was = e.more;
	e.of = map;
	e.at = map.at;
	const on = LAYERS.map((_, l) => anyIn(map, l));
	e.more = on.some((x, l) => x && l) ? 1 + map.wide : 0;
	if (e.more) {
		if (!e.laid) {
			e.laid = new THREE.DataTexture(new Uint8Array(AREA * 2 * 4), PLACES, PLACES * 2);
			e.laid.magFilter = e.laid.minFilter = THREE.LinearFilter;
		}
		lay(to, e.laid.image.data, map.wide, on, same && was === e.more ? changed : null);
		e.laid.needsUpdate = true;
	}
	e.texture.needsUpdate = true;
}

/** The picture of a record's map, read only when it is another one; null = no colours, or no map @param {any} holder @param {string | null} text */
export function mapLook(holder, text) {
	const e = looks.get(holder);
	if (e?.live) return e;
	if (!text) return null;
	const own = lookOf(holder);
	if (own.text !== text) {
		own.text = text;
		draw(own, readMap(text) ?? emptyMap());
	}
	return own;
}

/** A stroke that is being drawn on this screen: its map is shown as it is, whatever the record says meanwhile @param {any} holder @param {import('./hairMap.js').HairMap} map @param {number[]} [layers] the ones the stroke is on */
export function showLive(holder, map, layers) {
	const e = lookOf(holder);
	const first = !e.live;
	e.live = true;
	draw(e, map, first ? undefined : layers);
	return first;
}
/** @param {any} holder */
export function endLive(holder) {
	const e = looks.get(holder);
	if (e) [e.live, e.text, e.of] = [false, null, null];
}
