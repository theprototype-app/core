// 206 A1: THE LIST BEHIND THE ANIMATIONS WINDOW, and behind animate_parts {action: "list"}: which movements a figure can
// take, what kind each is, and why one does not fit. Pure (the unit suite runs it in Node); movesRun.js reads the scene.
import { missingCreatureBones } from './creatureFit.js';

/** @typedef {'people' | 'four-legs' | 'other'} FigureKind */
/** @typedef {{uuid: string, name: string, kind: FigureKind, nodes: string[]}} Figure */
/** @typedef {'own' | 'made' | 'motion' | 'avatars' | 'other' | 'file'} MoveFrom */
/**
 * @typedef {{id: string, name: string, label: string, kind: string, from: MoveFrom, source: string, src: any}} Move
 *   name = the clip's own name; label = what the list says; src = what `applyClipTo` takes (null for own and made)
 */

/** what the window calls each kind of figure @type {Record<FigureKind, string>} */
export const FIGURE_LABEL = { people: 'Person', 'four-legs': 'Four legs', other: 'Other figure' };

/** the kinds of movement, in the order they are listed @type {[string, string][]} */
export const MOVE_KINDS = [['move', 'Moving'], ['rest', 'Resting'], ['act', 'Actions'], ['fight', 'Fighting']];

/** where a movement comes from, in the order it is listed @type {[MoveFrom, string][]} */
export const MOVE_FROM = [['own', 'On this figure'], ['made', 'Made for its body'], ['motion', 'Motion pack'], ['avatars', 'Avatar motions'], ['other', 'Other figures'], ['file', 'Clip files']];

/** what the four-legged maker's clips (creatureClips.js) are to a person: its Run is a trot, its Sprint a gallop, its Howl a call (a cat does not howl) @type {Record<string, string>} */
const MADE_LABEL = { Idle: 'Idle', Walk: 'Walk', Run: 'Trot', Sprint: 'Gallop', SitDown: 'Sit down', Sit: 'Sit', StandUp: 'Stand up', Howl: 'Call', SitHowl: 'Call sitting' };
/** short steps the walk and the trot mix in when slow: no movements of their own */
const HELPERS = ['WalkShort', 'RunShort'];
/** the movements it makes, in the order it makes them */
export const MADE_MOVES = Object.freeze(Object.keys(MADE_LABEL));

/** @param {{humanoid: boolean, bones: string[]}} rig @returns {FigureKind} */
export function figureKind({ humanoid, bones }) {
	if (!missingCreatureBones(bones).length) return 'four-legs';
	return humanoid ? 'people' : 'other';
}

/** a clip name as words: "Jog_Fwd_Loop", "swordAttack2" @param {string} name */
const words = (name) => String(name).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[^A-Za-z0-9]+/g, ' ').trim();

const FIGHT = /\b(sword|pistol|punch|melee|shield|spell|hit|death|die|kick|attack|shoot|block|bow|2h|1h)\b/i;
const MOVE = /\b(walk|walking|jog|sprint|run|running|trot|gallop|crouch|jump|fall|roll|slide|swim|climb|fly|dodge|crawl|turn|strafe)\b/i;
const REST = /\b(idle|sit|sitting|lie|lying|sleep|stand|rest)\b/i;

/** @param {string} name @returns {string} one of MOVE_KINDS */
export function moveKind(name) {
	const w = words(name);
	return FIGHT.test(w) ? 'fight' : REST.test(w) ? 'rest' : MOVE.test(w) ? 'move' : 'act';
}

/** the short words of clip packs, written out. RM = root motion: the clip itself carries the figure along @type {Record<string, string>} */
const LONG = { fwd: 'forward', bwd: 'backward', rec: 'recover', rm: 'and travel' };

/** a readable name: no underscores, no "Loop" at the end, short words written out @param {string} name */
export function moveLabel(name) {
	const w = words(name).replace(/ loop$/i, '').replace(/ (fwd|bwd|rec|rm)\b/gi, (_, k) => ' ' + LONG[k.toLowerCase()]) || String(name);
	const low = w.split(' ').map((p, i) => (i && !/^[A-Z0-9]{1,2}$/.test(p) ? p.toLowerCase() : p)).join(' ');
	return low[0].toUpperCase() + low.slice(1);
}

/** a clip with fewer of its moving nodes in the figure than this would fold it instead of moving it */
const ENOUGH = 0.6;

/**
 * Does this clip move this figure?
 * @param {{humanoid: boolean, nodes: string[]}} clip nodes = the names it moves
 * @param {Figure} figure @returns {{fits: boolean, why?: string}}
 */
export function fitOf(clip, figure) {
	if (clip.humanoid) return figure.kind === 'people' ? { fits: true } : { fits: false, why: 'It is made for people. ' + figure.name + ' has another skeleton.' };
	const have = new Set(figure.nodes);
	const hits = clip.nodes.filter((n) => have.has(n)).length;
	if (hits && hits >= clip.nodes.length * ENOUGH) return { fits: true };
	return { fits: false, why: hits ? 'Only ' + hits + ' of the ' + clip.nodes.length + ' parts it moves are in ' + figure.name + '.' : 'It is made for another skeleton. ' + figure.name + ' has none of its bones.' };
}

/**
 * Every movement to offer a figure. A clip file is listed for all: whether it fits is known once it is read (fitOf).
 * @param {Figure} figure
 * @param {{own: string[], files: {hash: string, name: string}[], motion: {name: string}[], avatars: string[], others: {uuid: string, name: string, clips: string[]}[]}} s
 * @returns {Move[]}
 */
export function listMoves(figure, s) {
	/** @type {Move[]} */
	const out = [];
	const add = (/** @type {MoveFrom} */ from, /** @type {string} */ key, /** @type {string} */ name, /** @type {any} */ src, source = MOVE_FROM.find(([id]) => id === from)?.[1] ?? '') =>
		out.push({ id: from + ':' + key, name, label: said(name), kind: moveKind(said(name)), from, source, src });
	const said = (/** @type {string} */ name) => (figure.kind === 'four-legs' && Object.hasOwn(MADE_LABEL, name) ? MADE_LABEL[name] : moveLabel(name));
	for (const n of s.own) if (figure.kind !== 'four-legs' || !HELPERS.includes(n)) add('own', n, n, null);
	if (figure.kind === 'four-legs') {
		const has = new Set(s.own.map((n) => n.toLowerCase()));
		for (const n of MADE_MOVES) if (!has.has(n.toLowerCase())) add('made', n, n, null);
	}
	if (figure.kind === 'people') {
		for (const c of s.motion) add('motion', c.name, c.name, { motion: c.name });
		for (const n of s.avatars) add('avatars', n, n, { lib: 'avatars', clip: n });
		for (const o of s.others) if (o.uuid !== figure.uuid) for (const n of o.clips) add('other', o.uuid + '/' + n, n, { uuid: o.uuid, clip: n }, o.name);
	}
	for (const f of s.files) add('file', f.hash, f.name.replace(/\.tpanim$/i, ''), { asset: f.hash });
	return out;
}

/**
 * Is this undo step part of a use on these figures? A person's own edit made in the same moment is not.
 * @param {any} step @param {string[]} uuids @returns {boolean}
 */
export function madeByUse(step, uuids) {
	if (step?.kind === 'aibatch') return !!step.entries?.length && step.entries.every((/** @type {any} */ e) => madeByUse(e, uuids));
	return (step?.kind === 'clipRefs' || step?.kind === 'humanoidcfg') && uuids.includes(step.uuid);
}

/** every word must be found, in any order @template {Move} T @param {T[]} rows @param {string} text @returns {T[]} */
export function searchMoves(rows, text) {
	const want = text.toLowerCase().split(/\s+/).filter(Boolean);
	if (!want.length) return rows;
	return rows.filter((r) => {
		const hay = [r.label, r.name, r.source, MOVE_KINDS.find(([id]) => id === r.kind)?.[1]].join(' ').toLowerCase();
		return want.every((w) => hay.includes(w));
	});
}

/** @param {Move[]} rows @param {'kind' | 'source'} by @returns {{id: string, label: string, rows: Move[]}[]} */
export function groupMoves(rows, by) {
	return (by === 'source' ? MOVE_FROM : MOVE_KINDS)
		.map(([id, label]) => ({ id, label, rows: rows.filter((r) => (by === 'source' ? r.from : r.kind) === id) }))
		.filter((g) => g.rows.length);
}
