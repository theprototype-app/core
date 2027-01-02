// 68 — a registry of extra PARKS for flowRuntime.parkAnimatedAtBase (golden rule 10).
//
// Imports nothing, so any runtime can register without reaching into flowRuntime's
// import family (history ← flowRuntime cycles). A hook temporarily puts its objects back
// at their authored base and returns the function that re-applies what it lifted; every
// serializer that already parks therefore saves base poses for the new runtime too. The
// first user is the sequencer's property tracks (propPlayback.js).

/** @type {Set<() => (() => void) | null | void>} */
const hooks = new Set();

/** @param {() => (() => void) | null | void} fn @returns {() => void} unregister */
export function registerParkHook(fn) {
	hooks.add(fn);
	return () => hooks.delete(fn);
}

/** @typedef {(() => void) & {nodes?: Iterable<any>}} PoseUndo a restore that names the nodes its park moved */

/** @type {(() => PoseUndo | null | void)[]} */
let poseHooks = [];
/** pose parks whose tick waits for the restore @type {WeakSet<Function>} */
const still = new WeakSet();
/** what the pose park holds right now @type {any[]} */
let heldNodes = [];

/**
 * A park that only moves nodes (and their look) back to where they were authored. Its restore carries `nodes`, so a
 * save that copied those can let go at once (autosave: `restore.poses()`) and the motion is not held for the write.
 * `still`: its own tick stands still while it is parked, so a nested reader need not park it again.
 * `top`: it poses over what the others wrote (a constraint), so it is lifted first and put back last.
 * @param {() => PoseUndo | null | void} fn @param {{top?: boolean, still?: boolean}} [opts] @returns {() => void} unregister
 */
export function registerPosePark(fn, { top = false, still: stands = false } = {}) {
	if (stands) still.add(fn);
	poseHooks = top ? [fn, ...poseHooks] : [...poseHooks, fn];
	return () => {
		poseHooks = poseHooks.filter((f) => f !== fn);
	};
}

/** The nodes the pose parks hold at their authored pose right now. @returns {any[]} */
export const heldPoseNodes = () => heldNodes;

/**
 * fix-autosave-stamp-2: NESTED PARKS. Wrap a park so only the OUTERMOST holder parks and only the
 * LAST one out restores. Autosave and the file exports hold a park across an async GLTF export; a
 * synchronous serialiser (a session save, an undo snapshot) that parked and restored inside that
 * window re-applied the live state while the export was still reading — a layer-hidden object went
 * back to hidden and the export dropped it. A second ASYNC holder is covered the same way: the first
 * export finishing no longer restores under the second one. A nested holder sees the parked state the
 * outer one made (what was parked when it began); what changes meanwhile is parked by the next save.
 * @param {() => (() => void) | null | void} park @returns {() => () => void} the shared park
 */
export function outermostPark(park) {
	let depth = 0;
	/** @type {(() => void) | null | void} */
	let undo = null;
	return () => {
		if (depth === 0) undo = park(); // a throw leaves nothing held
		depth++;
		let done = false;
		return () => {
			if (done) return;
			done = true;
			depth--;
			if (depth > 0) return;
			const u = undo;
			undo = null;
			if (typeof u === 'function') u();
		};
	};
}

/** what a park hook took OFF an object for the length of a park (the drawing it swapped for the saved stand-in) */
const parkedDrawings = new WeakMap();
/**
 * A hook that swaps what an object DRAWS for the stand-in a save keeps (solid 3D text: a save rebuilds the letters
 * from the record) notes the drawing here while it is parked, and drops it (null) when it restores.
 * @param {any} object @param {{geometry: any, material: any} | null} drawing
 */
export function noteParkedDrawing(object, drawing) {
	if (drawing) parkedDrawings.set(object, drawing);
	else parkedDrawings.delete(object);
}
/**
 * A FILE export (.glb / .gltf) writes what an object draws: this exporter plugin hands the writer a view of each
 * parked object with its noted drawing. The shared park is untouched, so a save or a peer send taken meanwhile
 * still gets the stand-in. Returns the exporter.
 * @template T @param {T} exporter @returns {T}
 */
export function withParkedDrawings(exporter) {
	/** @type {any} */ (exporter).register((/** @type {any} */ writer) => {
		const process = writer.processMeshAsync.bind(writer);
		writer.processMeshAsync = (/** @type {any} */ mesh) => {
			const drawing = mesh ? parkedDrawings.get(mesh) : null;
			if (!drawing) return process(mesh);
			const view = Object.create(mesh);
			view.geometry = drawing.geometry;
			view.material = drawing.material;
			return process(view);
		};
		return {};
	});
	return exporter;
}

/** @param {Iterable<() => PoseUndo | null | void>} set */
function parkAll(set) {
	/** @type {PoseUndo[]} */
	const undo = [];
	for (const fn of set) {
		try {
			const u = fn();
			if (typeof u === 'function') undo.push(u);
		} catch (error) {
			console.warn('park hook:', error);
		}
	}
	return undo;
}

let poseHolders = 0;
/**
 * Park the pose hooks only; the returned function restores them (idempotent). Clips, the Timeline and springs tick on
 * while a save holds this, so a NESTED reader parks those again; it leaves them there (the outermost puts them back,
 * and what plays moves on by itself).
 */
export function runPoseParks() {
	if (poseHolders) {
		const again = parkAll(poseHooks.filter((f) => !still.has(f)));
		heldNodes = [...new Set([...heldNodes, ...again.flatMap((u) => [...(u.nodes ?? [])])])];
	}
	const restore = outerPoseParks();
	poseHolders++;
	let done = false;
	return () => {
		if (done) return;
		done = true;
		poseHolders--;
		restore();
	};
}

const outerPoseParks = outermostPark(() => {
	const undo = parkAll(poseHooks);
	heldNodes = undo.flatMap((u) => [...(u.nodes ?? [])]);
	return () => {
		heldNodes = [];
		for (const u of undo.reverse()) u();
	};
});

let looksHeld = false;
/** Park the other hooks only (what an object shows, not where it is). */
export const runLookParks = outermostPark(() => {
	const undo = parkAll(hooks);
	looksHeld = true;
	return () => {
		looksHeld = false;
		for (const u of undo.reverse()) u();
	};
});
/**
 * A save holds what objects show (baked light, own looks) for as long as it writes, over many tasks. A reader of the live
 * looks waits here first, and reads in the same task it comes back in. @param {number} [ms] the longest wait
 */
export async function looksBack(ms = 10000) {
	const end = Date.now() + ms;
	do await new Promise((r) => setTimeout(r, 0));
	while (looksHeld && Date.now() < end);
}

/** Park every registered runtime; the returned function restores them (idempotent). */
export function runParkHooks() {
	const poses = runPoseParks();
	const looks = runLookParks();
	return () => {
		looks();
		poses();
	};
}

/** @type {(() => PoseUndo | null | void) | null} */
let runStartPark = null;
/** physics.js: how to put things where they stood when the run began @param {() => PoseUndo | null | void} fn */
export function registerRunStartPark(fn) {
	runStartPark = fn;
}
/**
 * For a SAVE only (a person who joins must see where things are now), and only while nothing else runs: physics goes on
 * writing places, so call the result in the same task. @returns {(() => void) & {nodes: any[]}}
 */
export function parkForSave() {
	const undo = runStartPark?.();
	return Object.assign(() => undo?.(), { nodes: [...(undo?.nodes ?? [])] });
}
