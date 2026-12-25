// THE SHORT HAIRS OF A CLIPPED NAPE AS A PICTURE ON THE SCALP (lazy, with hairRuntime.js). Under about 250 pixels of head they are thinner than a pixel:
// drawn as lines they are crumbs, left out they are a bald neck, and a shade instead is paint. They stand still on the head, so they are laid once into a
// small picture wrapped round its back: how much of each place they cover. Its smaller copies do the averaging, at every distance.
// @ts-ignore - no bundled three type declarations (project-wide)
import * as THREE from 'three';

/** its size, how much of the way round the head it goes, and how far down it starts, in head heights (hairShader.js hrNapeAt) */
export const NAPE = { wide: 512, high: 256, round: 0.62, from: 0.35 };
/** One drawn hair is laid as so many finer ones beside it, longer by so much at the top and at the edge, never shorter than `least` (head heights), and covering so much more: laid as they are, short hairs seen from afar were dots, not strokes.
 * The lowest ones are laid as twice as many, further apart: few of them on a heap are a clot */
const SOFT = { many: [3, 6], long: [2.6, 1.7], apart: [0.011, 0.02], more: [1.35, 2.2, 3], least: 0.034 };

/** A phone sees it from near too, on a soaked crop: twice the cells, and for each of its few wide hairs six as thin as a strong PC draws them, as long as soaked hair lies */
const FINE = { wide: 1536, high: 768, many: 6, long: [1.7, 1.5], apart: 0.032, thin: 0.0008, more: 0.62, fades: 0.85, combed: 0.62 };

/** nothing on it yet: every mesh with hair has one, most never need more */
export function napePicture() {
	const t = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RedFormat);
	t.minFilter = t.magFilter = THREE.LinearFilter; // as the full one's
	t.needsUpdate = true;
	return t;
}

/** Lays the hairs down. Each place keeps what the hairs over it leave free, so many thin ones never cover more than all of it.
 * @param {{ count: number, at: ArrayLike<number>, way: ArrayLike<number>, wide: number, finely?: boolean }} hairs roots and ways to the tips, in the scalp's own frame: across, up, front; from the middle of the head
 * @param {number} top how far the top of the head is over its middle @param {number} tall how tall the head is @returns {Uint8Array} */
export function layNape(hairs, top, tall) {
	const finely = hairs.finely, { wide: W, high: H } = finely ? FINE : NAPE;
	const free = new Float32Array(W * H).fill(1);
	const { at, way } = hairs;
	const [around, along] = [W / (2 * Math.PI * NAPE.round), H / ((1 - NAPE.from) * tall)];
	let apart = 0;
	const start = top - NAPE.from * tall;
	let q = 1; // the same picture every time
	const near = () => ((q = (q * 16807) % 2147483647) / 1073741823.5 - 1) * apart;
	for (let i = 0; i < hairs.count * 3; i += 3) {
		const down = Math.min(1, Math.max(0, ((start - at[i + 1]) * along) / H));
		const low = Math.min(1, 2 * down);
		const last = Math.min(1, Math.max(0, down - 0.35) * 3); // the lowest part of a nape
		const many = finely ? FINE.many : Math.round(SOFT.many[0] + (SOFT.many[1] - SOFT.many[0]) * last);
		apart = (finely ? FINE.apart : SOFT.apart[0] + (SOFT.apart[1] - SOFT.apart[0]) * last) * tall;
		const own = Math.sqrt(way[i] ** 2 + way[i + 1] ** 2 + way[i + 2] ** 2);
		const grow = finely ? FINE.long[0] + (FINE.long[1] - FINE.long[0]) * low : Math.max(SOFT.long[0] + (SOFT.long[1] - SOFT.long[0]) * low, Math.min(8, (SOFT.least * tall) / Math.max(own, 1e-6)));
		const cover = finely ? FINE.more * FINE.thin * tall * 6 * (1 - FINE.fades * down) : (hairs.wide * 6 * (SOFT.more[0] + (SOFT.more[1] - SOFT.more[0]) * low + (SOFT.more[2] - SOFT.more[1]) * last)) / (many * grow);
		const lie = finely ? 1 - FINE.combed : 1; // soaked, they lie the way they are combed: down
		const [a, b, c] = [way[i] * grow * lie, way[i + 1] * grow * lie - own * grow * (1 - lie), way[i + 2] * grow * lie];
		for (let k = 0; k < many; k++) {
			const x = at[i] + near();
			const y = at[i + 1] + near();
			const z = at[i + 2] + near();
			const u0 = Math.atan2(x, -z) * around + W / 2 - 0.5;
			const v0 = (start - y) * along - 0.5;
			const du = Math.atan2(x + a, -z - c) * around + W / 2 - 0.5 - u0;
			const dv = -b * along;
			const long = Math.sqrt(du * du + dv * dv);
			if (!(long < W / 4)) continue; // round the front, or no number
			// how wide it is in cells: they are not square, so by the way it goes
			const cell = Math.max(Math.sqrt(x * x + z * z), 1e-6) / around;
			const across = long > 1e-6 ? Math.sqrt(((dv / long) * cell) ** 2 + (du / long / along) ** 2) : cell;
			const steps = Math.max(1, Math.ceil(long / 1.4));
			const most = (cover / across) * (Math.max(long, 1) / steps);
			for (let s = 0; s < steps; s++) {
				const t = (s + 0.5) / steps;
				const u = u0 + du * t;
				const v = v0 + dv * t;
				const i0 = Math.floor(u);
				const j0 = Math.floor(v);
				if (!(i0 >= 0 && i0 < W - 1 && j0 >= 0 && j0 < H - 1)) continue;
				const much = Math.min(1, most * t * (1 - t)); // thinner toward both ends: it melts into the ones beside it
				const fu = u - i0;
				const fv = v - j0;
				const o = j0 * W + i0;
				free[o] *= 1 - much * (1 - fu) * (1 - fv);
				free[o + 1] *= 1 - much * fu * (1 - fv);
				free[o + W] *= 1 - much * (1 - fu) * fv;
				free[o + W + 1] *= 1 - much * fu * fv;
			}
		}
	}
	if (finely) level(free, W, H, 16, 32);
	const out = new Uint8Array(W * H);
	for (let o = 0; o < out.length; o++) out[o] = Math.round(255 * (1 - free[o]));
	return out;
}

/** So few hairs, thrown at random, stand in heaps, and a heap of strokes is a dirty patch: each place is brought to about what its row has, the strokes in it stay.
 * @param {Float32Array} free what is left free, changed here @param {number} W @param {number} H @param {number} A @param {number} D how many cells a block has */
function level(free, W, H, A, D) {
	const [w, h] = [Math.ceil(W / A), Math.ceil(H / D)];
	const thick = new Float32Array(w * h);
	const lies = new Float32Array(W * H);
	for (let y = 0, o = 0; y < H; y++) {
		const row = ((y / D) | 0) * w;
		for (let x = 0; x < W; x++, o++) if (free[o] < 1) thick[row + ((x / A) | 0)] += lies[o] = -Math.log(Math.max(free[o], 0.004));
	}
	const more = new Float32Array(w * h).fill(1);
	for (let y = 0; y < h; y++) {
		// the middle of a row stands for it: at the sides the hair ends
		const row = [...thick.subarray(y * w + Math.floor(w * 0.25), y * w + Math.ceil(w * 0.75))].sort((a, b) => a - b);
		const usual = row[row.length >> 1];
		for (let x = 0; x < w; x++) if (thick[y * w + x] > 0.35 * usual) more[y * w + x] = Math.min(2, Math.max(0.4, usual / Math.max(thick[y * w + x], 1e-6)));
	}
	for (let y = 0, o = 0; y < H; y++) {
		const v = Math.max(0, (y + 0.5) / D - 0.5), j = Math.min(h - 1, v | 0), k = Math.min(h - 1, j + 1), f = v - j;
		for (let x = 0; x < W; x++, o++) {
			if (!lies[o]) continue;
			const u = Math.max(0, (x + 0.5) / A - 0.5), a = u | 0, b = Math.min(w - 1, a + 1), g = u - a;
			free[o] = Math.exp(-lies[o] * ((more[j * w + a] * (1 - g) + more[j * w + b] * g) * (1 - f) + (more[k * w + a] * (1 - g) + more[k * w + b] * g) * f));
		}
	}
}

/** The picture of a head's nape, or nothing again. The same texture object stays: materials hold on to it.
 * @param {any} t @param {Parameters<typeof layNape>[0] | null} hairs in the mesh's own space @param {any} u the scalp's uniforms (hairRuntime.js measure) */
export function drawNape(t, hairs, u) {
	if (!hairs?.count && t.image.width === 1) return;
	t.dispose(); // another size
	if (hairs?.count) {
		const [side, down, mid] = [u.hrSide.value, u.hrDown.value, u.hrMid.value];
		const front = new THREE.Vector3().crossVectors(down, side);
		const v = new THREE.Vector3();
		const [at, way] = [new Float32Array(hairs.count * 3), new Float32Array(hairs.count * 3)];
		for (let i = 0; i < hairs.count * 3; i += 3) {
			v.fromArray(hairs.at, i).sub(mid);
			at.set([v.dot(side), -v.dot(down), v.dot(front)], i);
			v.fromArray(hairs.way, i);
			way.set([v.dot(side), -v.dot(down), v.dot(front)], i);
		}
		t.image = { data: layNape({ ...hairs, at, way }, u.hrSpan.value.x, u.hrSpan.value.y), width: hairs.finely ? FINE.wide : NAPE.wide, height: hairs.finely ? FINE.high : NAPE.high };
	} else t.image = { data: new Uint8Array(4), width: 1, height: 1 };
	t.generateMipmaps = t.image.width > 1;
	t.minFilter = t.generateMipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
	t.magFilter = THREE.LinearFilter; // the empty one too: read in another way, it is another program in the Cinematic view, for each kind of head
	t.anisotropy = 4;
	t.needsUpdate = true;
}
