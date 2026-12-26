// Roadmap 85 (85-scene) — undo for the two scene singletons that had none: the ENVIRONMENT (sky, fog, exposure,
// rig + environment lights) and the play block's spawn + the H6 opening view. Each kind restores the WHOLE
// recorded value through the singleton's own write path, so an undo replicates like the edit did.
// This file's BODY calls registerHistoryKind, so nothing in history's import subtree may reach it: only the
// scene-setup tools load it, dynamically (the simOnLoadHistory / hudSync rule).
import { get } from 'svelte/store';
import { recordEntry, registerPendingSeal, historyApplying, historyBatchOpen, onHistoryRecord, sameJson } from '../history';
import { registerHistoryKind, registerHistoryMerge } from '../historyKinds';
import { environment, commitEnvironment, watchEnvironmentWrites } from '../environment';
import { setScenePhysics, normalizeScenePhysics, scenePhysicsState_, watchScenePhysicsWrites } from '../scenePhysics';
import { sessionNow } from '../sessionClock';
import { peers } from '../../stores/appStore';

/**
 * 107b H1 (here since 107b-int-1, its only caller: out of the play boot): set whole top-level keys (no nested merge) — an undo of a hand edit puts back exactly the blocks it changed
 * and leaves every other key as it is now. Replicates like setScenePhysics. @param {Record<string, any>} keys
 */
export function setScenePhysicsKeys(keys) {
	const current = get(scenePhysicsState_);
	/** @type {any} */
	const merged = { ...current };
	for (const [k, v] of Object.entries(keys ?? {})) {
		if (k === 'changedAt') continue;
		if (v === undefined) delete merged[k];
		else merged[k] = v;
	}
	const state = normalizeScenePhysics({ ...merged, changedAt: Math.max(sessionNow(), (current.changedAt ?? 0) + 1) });
	scenePhysicsState_.set(state);
	/** @type {any} */
	const peer = get(peers);
	if (peer) peer.send({ type: 'scenephysics', ...state });
	return state;
}

/** a copy of the environment's authored state (no stamp) */
export function environmentNow() {
	const s = get(environment);
	return JSON.parse(
		JSON.stringify({ preset: s.preset ?? 'studio', exposure: s.exposure ?? 1, customPreset: s.customPreset ?? null, lights: s.lights ?? [], ...(s.lodBias ? { lodBias: s.lodBias } : {}), ...(s.shadowLevel ? { shadowLevel: s.shadowLevel } : {}), looks: s.looks ?? {}, wind: s.wind ?? null, rain: s.rain ?? null, storm: s.storm ?? null })
	);
}

/** the play fields an agent sets: spawn + opening view */
export function scenePlayNow() {
	const s = get(scenePhysicsState_);
	// roadmap 112: the start rule rides the same step (an entry from before it has no `starts` and leaves it alone)
	return JSON.parse(JSON.stringify({ spawn: s.play?.spawn ?? null, startView: s.startView ?? null, starts: /** @type {any} */ (s.play)?.starts ?? null }));
}

registerHistoryKind('environment', (/** @type {any} */ entry, /** @type {any} */ state) => {
	commitEnvironment(state === entry.before ? entry.before : entry.after);
	return true;
});

registerHistoryKind('sceneplay', (/** @type {any} */ entry, /** @type {any} */ state) => {
	const v = state === entry.before ? entry.before : entry.after;
	setScenePhysics({ play: { spawn: v?.spawn ?? null, ...(v && 'starts' in v ? { starts: v.starts } : {}) }, startView: v?.startView ?? null });
	return true;
});

/** @param {any} before environmentNow() before the change */
export function recordEnvironment(before) {
	const after = environmentNow();
	if (JSON.stringify(before) !== JSON.stringify(after)) recordEntry({ kind: 'environment', before, after });
}

/** @param {any} before scenePlayNow() before the change */
export function recordScenePlay(before) {
	const after = scenePlayNow();
	if (JSON.stringify(before) !== JSON.stringify(after)) recordEntry({ kind: 'sceneplay', before, after });
}

// ---------------------------------------------------------------- 107b H1: hand edits get an undo step
// The Configure Scene rows (sky, light, fog, exposure, HDRI, shadows) and the physics / Play rows wrote their singleton
// with no undo step. Both singletons tell this module BEFORE each local write (watch*Writes); the first write of a burst
// takes the state from before it, and the burst seals 400 ms after its last write, or at once when Undo / Redo is pressed
// (registerPendingSeal), so a slider drag or a colour pick is ONE step. Not a hand edit: a replay (undo / redo), a tool
// call (an agent's or the assistant's batch is open — the tool records its own step), and a caller that records its own
// step right after the write (the kinds in SELF_RECORDING: their step cancels the seal).

/** how long a burst of writes stays one step */
export const HAND_SEAL_MS = 400;

/** the physics state as an author wrote it (no stamp) */
export function scenePhysicsNow() {
	const { changedAt: _stamp, ...rest } = /** @type {any} */ (get(scenePhysicsState_));
	return JSON.parse(JSON.stringify(rest));
}

/**
 * @param {{now: () => any, record: (before: any, after: any) => void, selfKinds: string[]}} spec
 */
function handSeal(spec) {
	/** @type {any} the state before the burst's first write */
	let before = null;
	/** @type {any} the state before the burst's LAST write (what the hand edits made, when that last write records itself) */
	let prev = null;
	/** @type {any} */
	let timer = null;
	/** @type {(() => void) | null} */
	let unseal = null;
	const clear = () => {
		if (timer) clearTimeout(timer);
		timer = null;
		unseal?.();
		unseal = null;
	};
	const seal = () => {
		clear();
		const b = before;
		before = prev = null;
		if (b !== null) spec.record(b, spec.now());
	};
	const cancel = () => {
		clear();
		before = prev = null;
	};
	// a caller that records its own step: the burst's last write is that step's, so the person's own step (if any)
	// ends just before it, and lands under it
	onHistoryRecord((entry) => {
		if (before === null || !spec.selfKinds.includes(entry?.kind)) return;
		const b = before;
		const a = prev;
		cancel();
		if (a !== null && !sameJson(b, a)) spec.record(b, a);
	});
	return {
		willWrite() {
			if (historyApplying()) return;
			if (historyBatchOpen()) {
				// a tool call writes now; a hand burst still open would take its write into the person's step
				if (before !== null) cancel();
				return;
			}
			prev = spec.now();
			if (before === null) {
				before = prev;
				unseal = registerPendingSeal(seal);
			}
			if (timer) clearTimeout(timer);
			timer = setTimeout(seal, HAND_SEAL_MS);
		},
		seal,
		pending: () => before !== null
	};
}

const envSeal = handSeal({
	now: environmentNow,
	record: (before, after) => {
		if (!sameJson(before, after)) recordEntry({ kind: 'environment', before, after });
	},
	selfKinds: ['environment', 'look']
});

registerHistoryKind('scenephysics', (/** @type {any} */ entry, /** @type {any} */ state) => {
	setScenePhysicsKeys(state === entry.before ? entry.before : entry.after);
	return true;
});

/** the top-level keys that differ between two physics states @param {any} a @param {any} b */
function changedKeys(a, b) {
	return [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])].filter((k) => !sameJson(a?.[k], b?.[k]));
}
/** @param {any} state @param {string[]} keys */
const pick = (state, keys) => Object.fromEntries(keys.map((k) => [k, state?.[k] === undefined ? undefined : JSON.parse(JSON.stringify(state[k]))]));

const physicsSeal = handSeal({
	now: scenePhysicsNow,
	record: (before, after) => {
		const keys = changedKeys(before, after);
		if (keys.length) recordEntry({ kind: 'scenephysics', before: pick(before, keys), after: pick(after, keys) });
	},
	selfKinds: ['scenephysics', 'scenepaths', 'sceneplay', 'simonload', 'levels', 'layertable']
});

// a scrub that outlives one seal folds into the step it started (one gesture = one step)
registerHistoryMerge('environment', {
	merge(top, next) {
		top.after = next.after;
		return true;
	},
	noop: (e) => sameJson(e.before, e.after)
});
registerHistoryMerge('scenephysics', {
	merge(top, next) {
		for (const k of Object.keys(next.after ?? {})) {
			if (!(k in (top.before ?? {}))) top.before = { ...top.before, [k]: next.before?.[k] };
			top.after = { ...top.after, [k]: next.after[k] };
		}
		return true;
	},
	noop: (e) => sameJson(e.before, e.after)
});

watchEnvironmentWrites(() => envSeal.willWrite());
watchScenePhysicsWrites(() => physicsSeal.willWrite());

/** test seam: seal both bursts now @returns {{environment: boolean, physics: boolean}} what was pending */
export function sealHandEditsForTest() {
	const out = { environment: envSeal.pending(), physics: physicsSeal.pending() };
	envSeal.seal();
	physicsSeal.seal();
	return out;
}
