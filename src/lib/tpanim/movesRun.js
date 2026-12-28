// 206 A1: THE ANIMATIONS WINDOW'S ENGINE. Reads the figures of the scene and what each can do (movesCore.js), makes a
// movement for one figure WITHOUT writing or sending anything (a picture of it), and puts one on it.
//
// `useMove` writes nothing itself: a movement goes on through the editor's own paths (applyClipTo, the four-legged maker,
// the transport), so a person who joins later gets it with the model. One use is one undo step (asOneStep), and undo gives
// back what played before.
// Its parts are plain imports on purpose: an import() of a loaded module still waits its turn on a busy page (over half a
// second each on a slow one), and opening the window made four of them in a row.
// Lazy: the window and animate_parts {action: "list"} load it.
import { get } from 'svelte/store';
import { PropertyBinding } from 'three';
import { objectsGroup, lockedObjects } from '../../stores/sceneStore';
import { animatedObjects, hasAnimatedImport, restRowsOf, clipInfo, clipRefsOf, threeClipOf, setAnimationState } from '../animatedImports';
import { busyRefusal } from '../busyMarkers.js';
import { beginHistoryBatch, endHistoryBatch, historyBatchOpen, onHistoryRecord, recordEntry, retractEntry } from '../history';
import { registerHistoryKind } from '../historyKinds';
import { explorerItems } from '../explorer';
import * as hr from '../humanoid/humanoidRig.js';
import { creatureCharacter, makeCreature } from './characterTools.js';
import { loadClip } from './clipAssets.js';
import { decodeTpanim, tpToThreeClip } from './format.js';
import { motionBytes, motionClips, motionPreviews } from './motionKit.js';
import { previewClip } from './clipPreviews.js';
import { FIGURE_LABEL, figureKind, fitOf, listMoves, madeByUse, searchMoves } from './movesCore.js';

/** @typedef {import('./movesCore.js').Figure} Figure */
/** @typedef {import('./movesCore.js').Move} Move */

const clean = (/** @type {string} */ n) => PropertyBinding.sanitizeNodeName(String(n ?? ''));
/** @returns {any[]} */
const roots = () => /** @type {any} */ (get(objectsGroup))?.children ?? [];
/** @param {string} uuid */
const rootOf = (uuid) => roots().find((c) => c.uuid === uuid) ?? null;

/** every model with a skeleton, in the scene's order @returns {Figure[]} */
export function figuresInScene() {
	return roots()
		.filter((c) => hasAnimatedImport(c.uuid) && restRowsOf(c.uuid).length)
		.map((c) => {
			const bones = restRowsOf(c.uuid).map((r) => r.name);
			return { uuid: c.uuid, name: c.name || 'Figure', kind: figureKind({ humanoid: !!hr.humanoidOf(c.uuid)?.ok, bones }), nodes: bones.map(clean) };
		});
}

/**
 * What a figure can do, and what could not be listed.
 * @param {Figure} figure @param {(moves: Move[]) => void} [first] gets what is here already, before the lists from the network
 * @returns {Promise<{moves: Move[], offline: boolean}>}
 */
export async function movesFor(figure, first) {
	const people = figure.kind === 'people';
	first?.(rowsFor(figure, [], []));
	let offline = false;
	const [motion, avatars] = await Promise.all([
		people
			? motionClips().catch(() => ((offline = true), []))
			: [],
		people ? hr.avatarClipNames() : []
	]);
	return { offline, moves: rowsFor(figure, motion, avatars) };
}

/** @param {Figure} figure @param {any[]} motion @param {string[]} avatars */
function rowsFor(figure, motion, avatars) {
	const files = /** @type {any[]} */ (get(explorerItems)).filter((i) => i?.kind === 'anim' && i.hash && !i.hidden);
	const own = clipInfo(figure.uuid).map((c) => c.name);
	const held = new Set(clipRefsOf(rootOf(figure.uuid)).map((r) => r.hash)); // a file it already plays is listed once
	const others = figure.kind === 'people' ? roots().filter((c) => c.uuid !== figure.uuid && hr.humanoidOf(c.uuid)?.ok).map((c) => ({ uuid: c.uuid, name: c.name || 'Model', clips: clipInfo(c.uuid).map((k) => k.name) })) : [];
	return listMoves(figure, { own, motion, avatars, others, files: files.filter((f) => !held.has(f.hash)).map((f) => ({ hash: f.hash, name: String(f.name ?? 'Clip') })) });
}

/**
 * Makes movements for one figure, kept while the window shows it.
 * @param {Figure} figure @param {string} [animal] four legs: which animal it moves like, without it its body decides
 */
export function moveMaker(figure, animal) {
	/** @type {Map<string, Promise<{clip: import('three').AnimationClip} | {error: string}>>} */
	const done = new Map();
	/** @type {Promise<any> | null} */
	let creature = null;
	/** the Motion pack's small pictures; without them (offline, an older pack) every picture is made from its whole clip @type {Promise<any> | null} */
	let pack = null;

	/** @param {Move} move @returns {Promise<{clip: import('three').AnimationClip} | {error: string}>} */
	async function make(move) {
		const root = rootOf(figure.uuid);
		if (!root) return { error: figure.name + ' is no longer in the scene.' };
		if (move.from === 'own') {
			const clip = threeClipOf(figure.uuid, move.name);
			return clip ? { clip } : { error: 'This clip is still on its way.' };
		}
		if (move.from === 'made') {
			creature ??= makeCreature(root, animal);
			const made = await creature;
			if (made.error) return { error: 'It cannot be made for ' + figure.name + ': ' + made.error + '.' };
			return { clip: made.clips.find((/** @type {any} */ c) => c.name === move.name).clip };
		}
		if (move.from === 'avatars' || move.from === 'other') {
			const clip = await hr.fittedClip(move.src, figure.uuid);
			return clip ? { clip } : { error: 'This clip is not available yet.' };
		}
		const tp = move.from === 'motion' ? decodeTpanim(await motionBytes(move.name)) : await loadClip(move.src.asset);
		if (!tp) return { error: 'This clip file is not on this device yet.' };
		const fit = fitOf({ humanoid: !!tp.humanoid, nodes: [...new Set(tp.tracks.map((t) => clean(tp.nodes[t.node].name)))] }, figure);
		if (!fit.fits) return { error: String(fit.why) };
		const clip = tp.humanoid ? hr.retargetTpClip(tp, figure.uuid, move.name) : tpToThreeClip(tp, root);
		return clip ? { clip } : { error: 'It does not fit ' + figure.name + '.' };
	}

	const maker = {
		/** which animal the made movements move like @returns {Promise<string>} */
		animal: async () => (creature ? ((await creature).animal ?? '') : ''),
		/** @param {Move} move */
		get(move) {
			let job = done.get(move.id);
			if (!job) {
				job = make(move).catch((error) => {
					console.log('movement not made', move.id, error);
					done.delete(move.id); // it may be the network: the next look tries again
					return { error: 'This movement could not be loaded.' };
				});
				done.set(move.id, job);
			}
			return job;
		},
		/**
		 * The movement for a small picture: a clip of the Motion pack comes from its one small file.
		 * @param {Move} move @returns {Promise<{clip: import('three').AnimationClip, small?: boolean} | {error: string}>} small = not the whole clip
		 */
		async small(move) {
			if (move.from === 'motion' && !done.has(move.id)) {
				const tp = previewClip(await (pack ??= motionPreviews().catch(() => null)), move.name);
				const clip = tp && hr.retargetTpClip(tp, figure.uuid, move.name);
				if (clip) return { clip, small: true };
			}
			return maker.get(move);
		}
	};
	return maker;
}

// ---- one use = one undo step ------------------------------------------------------------------------
// The transport (which clip plays) has no undo of its own, so a use remembers it: undo gives back what played before.
/** what plays on a figure @param {string} uuid @returns {{clip: string, playing: boolean} | null} */
const playsOn = (uuid) => {
	const st = get(animatedObjects)[uuid];
	return st ? { clip: st.clip, playing: !!st.playing } : null;
};
/** the newest wish for a figure: an older one still waiting for its clip gives up @type {Map<string, object>} */
const wishes = new Map();
/** play it now, or when its clip is back (a redo binds the clip a moment later) @param {string} uuid @param {{clip: string, playing: boolean}} want */
function playWhenThere(uuid, want) {
	const wish = {};
	wishes.set(uuid, wish);
	const there = () => !want.clip || !!get(animatedObjects)[uuid]?.clips.includes(want.clip);
	if (there()) return setAnimationState(uuid, { ...want });
	const end = Date.now() + 10000;
	const timer = setInterval(() => {
		const mine = wishes.get(uuid) === wish && rootOf(uuid) && Date.now() < end;
		if (mine && !there()) return;
		clearInterval(timer);
		if (mine) setAnimationState(uuid, { ...want });
	}, 50);
}
registerHistoryKind('clipplay', (entry, state) => {
	if (!rootOf(entry.uuid)) return false;
	playWhenThere(entry.uuid, state);
	return true;
});

/** @template T @param {string[]} uuids @param {() => Promise<T>} job @returns {Promise<T>} */
async function asOneStep(uuids, job) {
	const before = new Map(uuids.map((u) => [u, playsOn(u)]));
	for (const u of uuids) wishes.delete(u);
	/** @type {any[]} */
	const seen = [];
	const off = onHistoryRecord((e) => seen.push(e));
	try {
		return await job();
	} finally {
		off();
		/** @type {any[]} */
		const plays = [];
		for (const u of uuids) {
			const was = before.get(u), now = playsOn(u);
			if (was && now && (was.clip !== now.clip || was.playing !== now.playing)) plays.push({ kind: 'clipplay', uuid: u, before: was, after: now });
		}
		if (plays.length) {
			// inside somebody's open batch the steps are held there already
			if (historyBatchOpen()) plays.forEach(recordEntry);
			else {
				const steps = seen.filter((e) => madeByUse(e, uuids));
				steps.forEach(retractEntry);
				recordEntry({ kind: 'aibatch', label: 'Animations', entries: [...plays, ...steps.flatMap((e) => (e.kind === 'aibatch' ? e.entries : [e]))], before: 'before', after: 'after' });
			}
		}
	}
}

/**
 * Put a movement on figures and play it, for everyone in the session. One undo step.
 * @param {Figure[]} figures @param {Move} move @param {{animal?: string}} [opts]
 * @returns {Promise<{applied: string[], refused: {uuid: string, why: string}[], states: string[]}>}
 *   states = the ones whose Animation states choose what plays, so the new movement waits there
 */
export async function useMove(figures, move, opts = {}) {
	/** @type {{uuid: string, why: string}[]} */
	const refused = [];
	const free = figures.filter(({ uuid }) => {
		const why = !rootOf(uuid) ? 'it is no longer in the scene' : get(lockedObjects).some((/** @type {any} */ l) => l[1] === uuid) || busyRefusal(uuid) ? 'somebody else is editing it' : '';
		if (why) refused.push({ uuid, why });
		return !why;
	});
	/** @type {string[]} */
	const applied = [];
	await asOneStep(free.map((f) => f.uuid), () => put(free, move, opts, applied, refused));
	return { applied, refused, states: applied.filter((u) => rootOf(u)?.userData?.animGraph) };
}

/** @param {Figure[]} free @param {Move} move @param {{animal?: string}} opts @param {string[]} applied @param {{uuid: string, why: string}[]} refused */
async function put(free, move, opts, applied, refused) {
	const play = (/** @type {string} */ uuid, /** @type {string} */ clip) => (applied.push(uuid), setAnimationState(uuid, { clip, playing: true }));
	if (move.from === 'own') {
		for (const { uuid } of free)
			if (threeClipOf(uuid, move.name)) play(uuid, move.name);
			else refused.push({ uuid, why: 'it does not have this clip' });
	} else if (move.from === 'made') {
		const many = free.length > 1 && !historyBatchOpen();
		if (many) beginHistoryBatch();
		try {
			for (const { uuid } of free) {
				const res = /** @type {any} */ (await creatureCharacter({ object: uuid, clip: move.name, animal: opts.animal, reset: true }));
				if (res.error) refused.push({ uuid, why: res.error });
				else applied.push(uuid);
			}
		} finally {
			if (many) endHistoryBatch('Animations');
		}
	} else {
		// used before: it is on the figure already, a second copy would only fill its list
		const src = JSON.stringify(move.src);
		/** @type {string[]} */
		const fresh = [];
		for (const { uuid } of free) {
			const held = hr.configOf(uuid).clips?.find((c) => JSON.stringify(c.src) === src)?.name;
			if (held && threeClipOf(uuid, held)) play(uuid, held);
			else fresh.push(uuid);
		}
		if (!fresh.length) return;
		const res = await hr.applyClipTo(fresh, move.src);
		applied.push(...res.applied);
		refused.push(...res.refused);
	}
}

/** how many movements one list answer holds */
const LIST_MAX = 60;

/**
 * animate_parts {action: "list"}: what a figure can do, each row with the call that puts it on.
 * @param {any} root @param {string} [find] words to look for
 */
export async function listForTool(root, find = '') {
	const figure = figuresInScene().find((f) => f.uuid === root.uuid);
	if (!figure) return { error: '"' + root.name + '" has no skeleton, so no movement fits it. Its named parts can be keyed: animate_parts {object, clip, tracks}.' };
	const { moves, offline } = await movesFor(figure);
	const maker = moveMaker(figure);
	const found = searchMoves(moves, String(find));
	/** @type {any[]} */
	const rows = [];
	/** @type {any[]} */
	const unfit = [];
	for (const m of found.slice(0, LIST_MAX)) {
		if (m.from === 'file') {
			const got = await maker.get(m);
			if ('error' in got) {
				unfit.push({ clip: m.name, why: got.error });
				continue;
			}
		}
		const use = m.from === 'own' ? null : m.from === 'made' ? { action: 'creature', clip: m.name } : { action: 'apply', clip: m.name, ...(m.from === 'other' ? { from: m.src.uuid } : {}) };
		rows.push({ clip: m.name, label: m.label, kind: m.kind, source: m.source, ...(use ? { use } : { onIt: true }) });
	}
	return {
		object: root.name,
		uuid: root.uuid,
		figure: FIGURE_LABEL[figure.kind],
		moves: rows,
		...(unfit.length ? { doesNotFit: unfit } : {}),
		...(found.length > LIST_MAX ? { more: found.length - LIST_MAX, hint: 'clip: words to look for' } : {}),
		...(offline ? { warning: 'the Motion pack list is unreachable' } : {})
	};
}
