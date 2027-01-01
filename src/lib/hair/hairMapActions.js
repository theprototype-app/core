// Colouring hair by hand, for the toolbox, the Inspector and an AI (lazy with them): one undo step and one message a change, a
// stroke is seen by the others while it is drawn. It all goes through the hair record (hairActions.js), so nothing else is sent.
import { arraysChanged } from '../arrayTick.js';
import { pokeScene } from '../../stores/sceneStore';
import { objectOf } from '../water/waterActions.js';
import { hairOf } from './hairCore.js';
import { setObjectHair } from './hairActions.js';
import { REGIONS, WIDTHS, colourRegion, emptyMap, packAhead, readMap, startStroke, writeMap } from './hairMap.js';
import { endLive, showLive } from './hairMapLook.js';

/** others get a stroke so often while it is drawn: a peer takes 600 messages in two minutes, and brushing is not the only thing it is sent */
export const TELL_MS = 350;

/** the map on an object, or a new one: the middle of the head as the hair on it has it now @param {string} uuid */
export function mapOn(uuid) {
	const hair = hairOf(objectOf(uuid)?.userData?.hair);
	return hair ? (readMap(hair.map) ?? emptyMap(Math.min(0.5, hair.cover))) : null;
}

/** @typedef {import('./hairMap.js').Paint & { region: string, also?: string, way?: number[] }} Part also = only where it is this part too; way = one strand, there */
/** one strand: how near a place is to the press, from full there to nothing; each screen takes the locks that are near enough for how wide its own are (hairMapShader.js) */
export const STRAND = Object.freeze({ layer: 'strand', where: /** @type {const} */ ('whole'), size: 0.22, soft: 1 });

/** Colour parts of the head by name; null = take all colours off. @param {string} uuid @param {Part[] | null} parts
 * @param {{ fresh?: boolean, width?: string }} [o] fresh = instead of what is there, not over it; width = of its highlights, of WIDTHS
 * @returns {boolean} false: no hair there, or a part it does not know */
export function colourHair(uuid, parts, { fresh = false, width = '' } = {}) {
	const on = mapOn(uuid), map = on && fresh ? emptyMap(on.at) : on;
	if (!map) return false;
	if (WIDTHS.includes(width)) map.wide = WIDTHS.indexOf(width);
	for (const { region, also, way, ...paint } of parts ?? [])
		if (way) startStroke(map, { ...paint, ...STRAND }).dab(way, 0.5);
		else if (!colourRegion(map, region, paint, also)) return false;
	return setObjectHair(uuid, { map: parts ? writeMap(map) : null });
}

/** How wide the tresses of this head's highlights are: of WIDTHS @param {string} uuid @param {string} width @returns {boolean} */
export function highlightWidth(uuid, width) {
	const map = mapOn(uuid), to = WIDTHS.indexOf(width);
	if (!map || to < 0) return false;
	map.wide = to;
	return setObjectHair(uuid, { map: writeMap(map) });
}

/** @typedef {NonNullable<ReturnType<typeof strokeHair>>} HairStroke */
/** A stroke by hand. @param {string} uuid @param {Parameters<typeof startStroke>[1]} brush */
export function strokeHair(uuid, brush) {
	const object = objectOf(uuid), map = mapOn(uuid);
	if (!object || !map) return null;
	const was = hairOf(object.userData.hair)?.map ?? null;
	const stroke = startStroke(map, brush);
	let told = performance.now(), touches = 0, sent = false, over = false;
	const show = () => {
		if (showLive(object, map, stroke.on)) arraysChanged();
		pokeScene();
	};
	const end = () => {
		over = true;
		endLive(object);
		arraysChanged();
	};
	return {
		at: map.at,
		/** one touch of the brush: @param {[way: number[], t: number, hidden?: boolean][]} places ways out from the middle of the head, where along the hair, root 0 .. tip 1, and is it under the rest */
		dabs(places) {
			if (over || !places.length) return;
			for (const [way, t, hidden] of places) stroke.dab(way, t, hidden);
			show();
			const now = performance.now();
			if (now - told < TELL_MS) return void (touches++ && packAhead(map, stroke.on)); // (the first touch has enough to do)
			told = now;
			sent = true;
			setObjectHair(uuid, { map: writeMap(map) }, { open: true });
		},
		/** @param {number[]} way @param {number} t */
		dab(way, t) {
			this.dabs([[way, t]]);
		},
		/** one undo step for all of it */
		done() {
			if (over) return;
			end();
			setObjectHair(uuid, { map: writeMap(map) });
		},
		cancel() {
			if (over) return;
			stroke.cancel();
			end();
			if (sent) setObjectHair(uuid, { map: was });
		}
	};
}

/** parts that are a layer of their own: what goes on it, on which part, and how much if no strength is said */
const LAYER_PARTS = /** @type {Record<string, { layer: string, region: string, strength: number }>} */ ({
	highlights: { layer: 'lights', region: 'all', strength: 0.18 },
	balayage: { layer: 'lights', region: 'lengths', strength: 0.75 },
	under: { layer: 'inner', region: 'all', strength: 1 }
});
/** where one strand may be, in words: added up. High on the head, what starts lower lies under it; the front one beside the parting, in it grows none */
const SPOTS = /** @type {Record<string, number[]>} */ ({ top: [0, 1, 0], front: [0.22, 0.45, 0.6], back: [0, 0.7, -0.6], left: [0.7, 0.5, 0], right: [-0.7, 0.5, 0] });
/** (made when asked for: a file that shares its download with others only declares, scripts/lazy-bits.cjs) */
const partNames = () => [...REGIONS.filter((x) => x !== 'lengths'), ...Object.keys(LAYER_PARTS), 'strand'];

/** Colours in words, as an AI writes them: "tips #e6397c; inside #2f6fe0 60%; all #3a2417 #c49a55 change 65%; highlights front #f0dcae 40%; strand left #19b5b0", or none.
 * @param {string} text @returns {{ parts: Parameters<typeof colourHair>[1], error?: string }} */
export function partsOf(text) {
	if (/^\s*(none)?\s*$/i.test(text)) return { parts: null };
	/** @type {Part[]} */
	const parts = [];
	for (const one of text.split(/[;\n]/).map((x) => x.trim().toLowerCase()).filter(Boolean)) {
		let [region, ...rest] = one.split(/[\s,:]+/);
		if (!partNames().includes(region)) return { parts, error: `no part "${region.slice(0, 20)}": one of ${partNames().join(', ')}` };
		const own = Object.hasOwn(LAYER_PARTS, region) ? LAYER_PARTS[region] : null;
		/** @type {Partial<Part>} */
		const more = {};
		if (region === 'strand') {
			/** @type {number[][]} */
			const spots = [];
			while (Object.hasOwn(SPOTS, rest[0] ?? '')) spots.push(SPOTS[/** @type {string} */ (rest.shift())]);
			if (!spots.length || spots.length > 3) return { parts, error: `"${one.slice(0, 40)}": strand, where it is (${Object.keys(SPOTS).join(', ')}, or two of them), then its colour` };
			more.way = [0, 1, 2].map((k) => spots.reduce((sum, w) => sum + w[k], 0));
		} else if (own && REGIONS.includes(rest[0])) more.also = rest.shift();
		const turn = rest.indexOf('change');
		if (turn >= 0) {
			const at = /^(\d{1,2})%$/.exec(rest[turn + 1] ?? '');
			if (!at) return { parts, error: `"${one.slice(0, 40)}": change, then how far down the colours change, like change 60%` };
			more.turn = +at[1] / 100;
			rest.splice(turn, 2);
		}
		const colours = rest.filter((x) => /^#[0-9a-f]{6}$/.test(x)), share = rest.find((x) => /^\d{1,3}%$/.test(x));
		if (!colours.length || colours.length > 3 || colours.length + (share ? 1 : 0) !== rest.length) return { parts, error: `"${one.slice(0, 40)}": a part, then 1 to 3 colours like #e6397c from root to tip, then a strength like 60% if not full` };
		parts.push({ region: own?.region ?? region, ...(own ? { layer: own.layer } : {}), ...more, colours, strength: share ? Math.min(100, parseInt(share, 10)) / 100 : (own?.strength ?? 1) });
	}
	return parts.length > 24 ? { parts, error: '24 parts at most' } : { parts };
}
