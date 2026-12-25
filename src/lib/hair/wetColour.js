// Which colour soaked hair starts from. Every program darkens wet hair by one rule (hairShader.js hrSoak): that is right for brown
// and black, but it brings all colours to nearly the same deep tone, and blond or red hair could not be told from brown any more.
// So light and strong colours are handed over lighter than they are, by as much as the rule then takes too much. No program knows of it.

/** how much of its dry light a soaked light colour keeps */
export const KEEPS = 0.55;
/** a lock's middle is darkened more than the rule alone says, its edge just as much: about this much on the whole. Short hair has no such middle */
const LOCK = 1.35;

/** water makes a colour a little deeper too: without it golden hair came out olive */
const DEEPER = 0.25;
/** short hair has no lock whose sides take more of the light: as much less is left to it here */
const SHORT = 0.4;

/** @param {number} a @param {number} b @param {number} x */
const smooth = (a, b, x) => {
	const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
	return t * t * (3 - 2 * t);
};
/** @param {ArrayLike<number>} c */
const light = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
const within = (/** @type {number} */ v) => Math.min(0.99, Math.max(0.004, v));
/** the power that is left of a colour of that light, `wet` 0 to 1 @param {number} l @param {number} wet @param {number} lock */
const power = (l, wet, lock) => {
	const all = lock * (1 + Math.min(4.5, Math.max(0.1, -2.75 / Math.log(Math.min(0.9, Math.max(0.004, l))) - 0.61)));
	return Math.sqrt(1 + wet * (all * all - 1)) - 1;
};

/** what the programs make of a colour in water (hairShader.js hsPigment) @param {ArrayLike<number>} colour linear @param {number} [wet] @param {number} [lock] @returns {number[]} */
export function soakedBy(colour, wet = 1, lock = LOCK) {
	const c = [0, 1, 2].map((i) => within(colour[i]));
	const l = light(c);
	const more = power(l, wet, lock);
	return c.map((v) => v * (0.35 * v ** more + 0.65 * l ** more));
}

/** how light and strong a colour is: 0 = brown and black, which stay as they are, 1 = blond. Without a step between two colours @param {ArrayLike<number>} c */
const shows = (c) => {
	const [most, least] = [Math.max(c[0], c[1], c[2]), Math.min(c[0], c[1], c[2])];
	return smooth(0.1, 0.26, light(c) / 2 + (most - least) * (1 - least / Math.max(most, 1e-6)) ** 6);
};

/**
 * The colour that comes out of the water as this one should.
 * @param {number[]} colour linear @param {number} wet 0 to 1 @param {boolean} short @param {number} [keeps] @returns {number[]}
 */
export function startOf(colour, wet, short, keeps = KEEPS) {
	const much = shows(colour);
	if (much === 0 || wet <= 0) return colour;
	const lock = short ? 1 : LOCK;
	const plain = soakedBy(colour, wet, lock);
	const l0 = light(colour);
	// it gets darker from the first drop on, never lighter first
	const far = 1 - (1 - wet) ** 2;
	const left = 1 - far * (1 - keeps * (short ? SHORT : 1));
	if (light(plain) >= left * l0) return colour; // nearly white
	const wanted = plain.map((v, i) => v + much * Math.max(0, left * colour[i] * (colour[i] / l0) ** (DEEPER * far) - v));
	/** the colour whose soaked one is the wanted one, were its light `l` @param {number} l */
	const at = (l) => {
		const more = power(l, wet, lock);
		const grey = 0.65 * l ** more;
		return wanted.map((w) => {
			let [a, b] = [0, 1];
			for (let i = 0; i < 20; i++) {
				const m = (a + b) / 2;
				if (m * (0.35 * m ** more + grey) < w) a = m;
				else b = m;
			}
			return (a + b) / 2;
		});
	};
	let [a, b] = [0, 1];
	for (let i = 0; i < 20; i++) {
		const m = (a + b) / 2;
		if (light(at(m)) > m) a = m;
		else b = m;
	}
	return at((a + b) / 2);
}

/** the last answer for each colour: most heads are dry or soaked for long @type {Map<string, { wet: number, start: number[] }>} */
const known = new Map();
/**
 * Hand a hair's colour to its programs: as it is when dry, wet the one it starts from.
 * @param {{ r: number, g: number, b: number }} colour @param {number} wet 0 to 1 @param {boolean} short @param {{ r: number, g: number, b: number }} [to]
 */
export function inWater(colour, wet, short, to = { r: 0, g: 0, b: 0 }) {
	let c = [colour.r, colour.g, colour.b];
	if (wet > 0) {
		const key = c.join() + short;
		let last = known.get(key);
		if (last?.wet !== wet) {
			if (known.size > 64) known.clear();
			known.set(key, (last = { wet, start: startOf(c, Math.min(1, wet), short) }));
		}
		c = last.start;
	}
	[to.r, to.g, to.b] = c;
	return to;
}
