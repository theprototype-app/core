// 206 A1: THE ANIMATIONS WINDOW'S ENGINE. Reads the figures of the scene and what each can do (movesCore.js), makes a
// movement for one figure WITHOUT writing or sending anything (a picture of it), and puts one on it.
//
// `useMove` writes nothing itself: a movement goes on through the editor's own paths (applyClipTo, the four-legged maker,
// the transport), so it is one message, one undo step, and a person who joins later gets it with the model.
// Its parts are plain imports on purpose: an import() of a loaded module still waits its turn on a busy page (over half a
// second each on a slow one), and opening the window made four of them in a row.
// Lazy: the window and animate_parts {action: "list"} load it.
import { get } from 'svelte/store';
import { PropertyBinding } from 'three';
import { objectsGroup, lockedObjects } from '../../stores/sceneStore';
import { hasAnimatedImport, restRowsOf, clipInfo, clipRefsOf, threeClipOf, setAnimationState } from '../animatedImports';
import { busyRefusal } from '../busyMarkers.js';
import { beginHistoryBatch, endHistoryBatch, historyBatchOpen } from '../history';
import { explorerItems } from '../explorer';
import * as hr from '../humanoid/humanoidRig.js';
import { creatureCharacter, makeCreature } from './characterTools.js';
import { loadClip } from './clipAssets.js';
import { decodeTpanim, tpToThreeClip } from './format.js';
import { motionBytes, motionClips } from './motionKit.js';
import { FIGURE_LABEL, figureKind, fitOf, listMoves, searchMoves } from './movesCore.js';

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

	return {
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
		}
	};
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
	let applied = [];
	if (move.from === 'own') {
		for (const { uuid } of free)
			if (threeClipOf(uuid, move.name)) applied.push(uuid), setAnimationState(uuid, { clip: move.name, playing: true });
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
	} else if (free.length) {
		const res = await hr.applyClipTo(free.map((f) => f.uuid), move.src);
		applied = res.applied;
		refused.push(...res.refused);
	}
	return { applied, refused, states: applied.filter((u) => rootOf(u)?.userData?.animGraph) };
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
