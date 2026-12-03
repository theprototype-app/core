// 102 M7 — THE BOOT-PATH FACE OF CONSTRAINTS. Scene, flowRuntime, the appliers and the GLTF export
// call this tiny module (svelte/store + the objects group, no three) instead of the runtime, so a
// page that never meets a constraint never fetches the solver (boot-size budget). Until the runtime
// is loaded, the hub looks for `userData.constraints` once a second (and at once after a dirty mark:
// an applier, an undo, the Inspector); the first sighting imports constraintRuntime + the viewport
// helpers, and from then on every call forwards. Nothing here changes a pose: before the runtime
// exists no constraint has run, so there is no base to park and nothing to hold.

import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore';

const SCAN_MS = 1000;

/** @type {typeof import('./constraintLazy.js') | null} */
let runtime = null;
/** @type {Promise<void> | null} */
let loading = null;
let dirty = false;
let lastScan = -Infinity;

/** load the runtime + helpers (once); resolves when both are in */
export function loadConstraintRuntime() {
	if (!loading)
		loading = import('./constraintLazy.js').then((r) => {
			runtime = r;
			r.markConstraintsDirty();
		});
	return loading;
}

/** @param {any} group */
function anyConstrained(group) {
	let found = false;
	group?.traverse?.((/** @type {any} */ n) => {
		if (!found && Array.isArray(n.userData?.constraints) && n.userData.constraints.length) found = true;
	});
	return found;
}

/** something wrote a constraint list (applier, undo, Inspector) */
export function markConstraintsDirty() {
	if (runtime) runtime.markConstraintsDirty();
	else dirty = true;
}

/**
 * Once a frame (Scene's useTask, after the sequencer). Returns how many constraints ran.
 * @param {{now?: number, physicsRunning?: boolean}} [opts]
 */
export function tickConstraints(opts = {}) {
	try {
		return tickPass(opts);
	} finally {
		if (posedReaders.size) donePosing();
	}
}

/**
 * 96 union: THE FRAME'S POSE IS FINAL HERE. Scene's task runs mixer -> script (the pose stage) -> gait ->
 * constraints and this call is its last step, so what a reader sees now is the frame as it is drawn. Between
 * frames it is not: the flow tick (its own animation-frame callback, after the render on today's build) has
 * already moved bodies for the next frame while their bones still hold this one's pose. A reader that measures
 * poses over frames (ai/motionInspect) asks for the next final pose here; `fn` runs once, with performance.now().
 * @param {(now: number) => void} fn @returns {() => void} forget it
 */
export function oncePosed(fn) {
	posedReaders.add(fn);
	return () => void posedReaders.delete(fn);
}
/** @type {Set<(now: number) => void>} */
const posedReaders = new Set();
function donePosing() {
	const readers = [...posedReaders];
	posedReaders.clear();
	const now = performance.now();
	for (const fn of readers) {
		try {
			fn(now);
		} catch (error) {
			console.warn('oncePosed:', error);
		}
	}
}

/** @param {{now?: number, physicsRunning?: boolean}} opts */
function tickPass(opts) {
	if (runtime) return runtime.tickConstraints(opts);
	if (loading) return 0;
	const now = opts.now ?? performance.now();
	if (!dirty && now - lastScan < SCAN_MS) return 0;
	dirty = false;
	lastScan = now;
	if (anyConstrained(get(objectsGroup))) void loadConstraintRuntime();
	return 0;
}

/** @param {any} scene @param {any} group @param {any[]} selected */
export function updateConstraintHelpers(scene, group, selected) {
	runtime?.updateConstraintHelpers(scene, group, selected);
}

/** @param {string} uuid */
export function holdConstraints(uuid) {
	runtime?.holdConstraints(uuid);
}

/** @param {string} uuid */
export function releaseConstraints(uuid) {
	runtime?.releaseConstraints(uuid);
}

/**
 * A flow node's override (re-sent every frame while it runs, so a call before the load is simply
 * the first frame that does nothing). @param {string} uuid @param {string} id
 * @param {{weight?: number, target?: {uuid: string, bone?: string} | null, walk?: {pace?: number, mode?: string} | null}} patch 65: `walk` = the
 *   Walk on Legs node's pace and stepping, for a walk entry
 */
export function setConstraintOverride(uuid, id, patch) {
	if (runtime) runtime.setConstraintOverride(uuid, id, patch);
	else void loadConstraintRuntime();
}

/**
 * 65-servo: a flow command for one servo (Set Joint Target), re-asserted every frame while the node
 * runs, so a call before the load is the first frame that does nothing.
 * @param {string} uuid @param {string} id @param {{value: number, at: number, speed?: number}} cmd
 */
export function setServoCommand(uuid, id, cmd) {
	if (runtime) runtime.setServoCommand(uuid, id, cmd);
	else void loadConstraintRuntime();
}

/** 65-servo: where a servo stands (null before the runtime loads) @param {string} uuid @param {string} id @param {number} [at] */
export function servoStatus(uuid, id, at) {
	return runtime ? runtime.servoStatus(uuid, id, at) : null;
}

/** 65-servo: every servo in the scene (empty before the runtime loads) */
export function servoOwners() {
	return runtime ? runtime.servoOwners() : [];
}

/** GLTF "Bake constraints": parks inside `fn` keep constrained poses. @template T @param {() => T} fn @returns {T} */
export function withConstraintsPosed(fn) {
	return runtime ? runtime.withConstraintsPosed(fn) : fn();
}

/** tests: forget the loaded runtime */
export function resetConstraintHubForTest() {
	runtime = null;
	loading = null;
	dirty = false;
	lastScan = -Infinity;
}
