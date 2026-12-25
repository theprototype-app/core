// THE UPGRADE-ON-LOAD REGISTRY: what an old save becomes, in one ordered list.
//
// "Read old, write new": every scene payload that enters the app goes through `openPayload`
// (format/open.js), which ends here. Each step takes the payload one shape forward; everything
// after the door sees the newest shape only, and a save always writes the newest shape.
//
// A STEP is `{ id, minor, since, what, upgrade(payload) }`:
//   - `upgrade` is a pure function over JSON: no stores, no three.js objects. It may add or
//     rewrite, and never drops data it does not understand. It returns the SAME object when it
//     has nothing to do, a new top-level object when it changed something (the input is never
//     mutated).
//   - `minor` says when it runs. A number N = "brings a file to formatMinor N": it runs when
//     N > (payload.formatMinor ?? 0), so a file already saved at N or above skips it.
//     `SHAPE` = a step from before `formatMinor` carried this meaning: it decides from the
//     payload's shape and is tried on every file (its own test makes a second run a no-op).
//   - `since` is the app version that first shipped the step, `what` one plain line.
//   - `when: 'apply'` (optional) = the step runs only when the payload becomes THE scene
//     (sessions.applySession), not when a payload is merely read (import objects out of it, compare
//     a checkpoint, list or download a stored session). For a step that adds something a reader of
//     the bare file must not see. Without it a step runs at the door and at the apply alike.
//
// RULES (each one a unit assert in tests/unit/formatUpgrades.test.js):
//   - the list is ordered and append-only; a shipped step is never edited, a fix is a new step;
//   - numbered steps rise by one and never pass SESSION_FORMAT_MINOR;
//   - upgrading twice equals upgrading once, byte for byte;
//   - a file at the newest shape passes through as the same object.
//
// A LEAF: imports only other leaves.

import { ensureMainGraph } from '../mainGraph.js';
import { upgradePayloadNodes } from '../nodes/nodeVersions.js';
import { snapshotSceneFields } from './sceneFields.js';
import { spotTargetToRotation, animationsToClips, walkerExplicit, colliderHintFromName, blockColliderHint } from './sceneSteps.js';

/** V4: the .tpscene/.session format this build writes and knows how to read. It stays 1:
 * a change of shape is a step below, never a new format. */
export const SESSION_FORMAT = 1;
/** 47 T1/T2: the ADDITIVE revision inside a format — what an older reader can still load
 * (it just shows less). 1 = terrains may carry `userData.terrainSplat` / `terrainLayers` /
 * `terrainScatter`; a reader without them loads the bare terrain. Never gates a load —
 * only `format` does — so bumping it never prompts an older app. Absent = 0.
 * 48 S2: 2 = the payload may carry `sequences` (the Timeline); an older reader ignores
 * the field and loads the scene without its cutscenes. */
// 2.0-n3c: 3 = custom node definitions are saved (`nodeDefs`), a graph node may carry `v` (its
// definition's version; absent = 1) and a Script node `data.convertedFrom` (Convert to code). An older
// reader ignores all three: the scene opens, its custom nodes without definitions (as before).
// 102b-papercuts: 4 = a Box geometry may carry `radius` / `radiusSegments` (a rounded box; an older reader
// draws the plain box of the same size) and a file may carry `sharedGeometries` (repeated meshes saved once,
// see sharedGeometry.js; an older reader draws each repeat as a plain box of its size).
// 111 deform: 5 = an object may carry `userData.lattice` (a lattice deformation: control points, named forms) and
// a clip track a `lat.*` channel. An older reader draws the plain mesh and saves the block back untouched.
// 2.0 (format door): the registry below READS the number. A step that changes what a save writes
// takes the next number, and files already at that number skip it.
// 2.0 (scene steps): 6 = `physics.play.walker` is always a boolean (a file below 6 that does not say meant
// "off": step U05 writes that out). An older reader takes `true` as on and anything else as off, as before.
// 7 = a building block's collider is never told from its name (step U06 stamps `userData.colliderHint` on the
// blocks of a file below 7). An older reader keeps reading the hint first, so it sees the same colliders.
// 67 S2: 8 = a file may carry `scenePanels` (the scene's own tool windows). An older reader ignores the field and
// opens the scene without them.
// 9 = a file may carry `sharedPictures` (repeated pictures saved once, see sharedPictures.js). An older reader shows
// the plain colour where a repeated picture was.
export const SESSION_FORMAT_MINOR = 9;

/** `minor` of a step that decides from the payload's shape (see the header) */
export const SHAPE = 'shape';

/** the scene graph's key in a payload's `graphs` map (flowStore.SCENE_GRAPH; a unit test holds them equal) */
const SCENE_KEY = 'scene';

/** CONV-01: the graph node types that have a standard-library form (std.js STD_TYPES; a unit test holds them equal) */
export const LIBRARY_TYPES = Object.freeze(['math', 'compare', 'gate', 'select', 'maprange', 'random']);

/** does some graph node of this payload have a library form? (an apply loads the library chunk first when so) @param {any} payload */
export function hasLibraryTypes(payload) {
	const lists = [payload?.nodes, ...Object.values(payload?.graphs && typeof payload.graphs === 'object' ? payload.graphs : {}).map((g) => /** @type {any} */ (g)?.nodes)];
	return lists.some((list) => Array.isArray(list) && list.some((n) => LIBRARY_TYPES.includes(n?.type)));
}

/** @type {((payload: any) => any) | null} the converter (nodes/library/convertStep.js). It rides the library
 * chunk with the module texts it embeds, so this file stays a leaf and the texts stay off the boot. */
let libraryConvert = null;
/** @type {((payload: any) => any) | null} NODE-06: the custom node converter, from the same chunk */
let customConvert = null;
/** @param {((payload: any) => any) | null} fn @param {((payload: any) => any) | null} [custom] */
export function setLibraryConvert(fn, custom = null) {
	libraryConvert = fn;
	customConvert = custom;
}

/** NODE-06: does the payload hold a custom node that has its definition, or definitions at all? (an apply loads the chunk first when so) @param {any} payload */
export function hasCustomNodes(payload) {
	return Array.isArray(payload?.nodeDefs) && payload.nodeDefs.length > 0;
}

/**
 * @typedef {{ id: string, minor: number | 'shape', since: string, what: string, when?: 'apply', upgrade: (payload: any) => any }} UpgradeStep
 */

/** @type {readonly UpgradeStep[]} */
export const UPGRADE_STEPS = Object.freeze([
	Object.freeze({
		id: 'U02-main-graph',
		minor: SHAPE,
		since: '1.23.0',
		// as it always was: the links appear when a scene is opened, never in a file that is only read
		// (a saved selection has object graphs and no scene graph, and must stay that way)
		when: 'apply',
		what: 'The Main graph gains a link to each module and each object graph the scene uses, when it has none (mainGraph.js).',
		/** @param {any} payload */
		upgrade(payload) {
			// a file from before the `graphs` map keeps its scene graph in top-level `nodes` / `edges`
			const loaded =
				payload.graphs && typeof payload.graphs === 'object'
					? payload.graphs
					: payload.nodes?.length || payload.edges?.length
						? { [SCENE_KEY]: { nodes: payload.nodes ?? [], edges: payload.edges ?? [] } }
						: null;
			const { graphs, added } = ensureMainGraph(loaded, { modules: payload.modules, sceneKey: SCENE_KEY });
			return added.length ? { ...payload, graphs } : payload;
		}
	}),
	Object.freeze({
		id: 'U07-node-versions',
		// by shape: each node says its own version (`v`, absent = 1), so the step looks at every file
		// and a file whose nodes are current passes through. It takes no `formatMinor` of its own.
		minor: SHAPE,
		since: '2.0.0',
		what: 'Each graph node is brought to the current version of its type: the steps on its definition run in order (nodes/nodeVersions.js).',
		upgrade: upgradePayloadNodes
	}),
	Object.freeze({
		id: 'U03-spot-rotation',
		minor: SHAPE,
		since: '2.0.0',
		what: 'A spot light that kept an aim point (userData.spotTarget) aims by its rotation: one look-at from the same numbers, the key removed.',
		upgrade: spotTargetToRotation
	}),
	Object.freeze({
		id: 'U04-anim-clips',
		minor: SHAPE,
		since: '2.0.0',
		what: 'A v1 animation (one from-to segment and one bezier per track, no clips) becomes a clip set with two keys per track.',
		upgrade: animationsToClips
	}),
	Object.freeze({
		id: 'U08-library-instances',
		// by shape: the step looks at every file and a file without such a node passes through
		minor: SHAPE,
		since: '2.0.0',
		// when the scene is opened: the instance needs its module text in the scene, and the texts load
		// with the library chunk (the apply waits for it; a file that is only read is left as it is)
		when: 'apply',
		what: 'A Math, Compare, Gate, Select, Map Range or Random node becomes an instance of its standard-library node: same id, same wires, the module text embedded once in nodeLibrary (nodes/library/convertStep.js).',
		/** @param {any} payload */
		upgrade(payload) {
			return libraryConvert && hasLibraryTypes(payload) ? libraryConvert(payload) : payload;
		}
	}),
	Object.freeze({
		id: 'U09-custom-nodes',
		// by shape: a file with no saved definitions passes through
		minor: SHAPE,
		since: '2.0.0',
		// when the scene is opened, as U08: the module text is written with the parser half
		when: 'apply',
		what: 'A custom node becomes its own code node: same id, same wires, its definition written as the node({...}) text it runs, each control a socket or a param; the saved definitions (nodeDefs) go (nodes/library/convertStep.js).',
		/** @param {any} payload */
		upgrade(payload) {
			return customConvert && hasCustomNodes(payload) ? customConvert(payload) : payload;
		}
	}),
	Object.freeze({
		id: 'U05-walker-explicit',
		minor: 6,
		since: '2.0.0',
		what: 'A file that does not say whether the default walker is on gets its old meaning written out: physics.play.walker false.',
		upgrade: walkerExplicit
	}),
	Object.freeze({
		id: 'U06-collider-hint',
		minor: 7,
		since: '2.0.0',
		what: 'A Wedge, Stairs, Arch or Corner whose collider was told from its name gets the collider hint stamped on the object.',
		upgrade: colliderHintFromName
	})
]);

/** @param {any} payload @returns {number} the file's formatMinor (absent or unreadable = 0) */
export function payloadMinor(payload) {
	const minor = Number(payload?.formatMinor);
	return Number.isFinite(minor) && minor > 0 ? Math.floor(minor) : 0;
}

/** does this step apply to a file saved at `minor`? @param {UpgradeStep} step @param {number} minor */
export function stepApplies(step, minor) {
	return step.minor === SHAPE || /** @type {number} */ (step.minor) > minor;
}

/**
 * Bring a scene payload to the newest shape. Pure: the input is not mutated; the same object
 * comes back when no step had anything to do. Anything that is not a payload comes back as is.
 * The file's own `formatMinor` / `appVersion` stay what the file said (they tell where it came
 * from); the next save stamps the newest.
 * @param {any} payload
 * @param {{ apply?: boolean, steps?: readonly UpgradeStep[], ran?: string[] }} [opts] `apply` = the payload is about to
 *   become the scene (runs the `when: 'apply'` steps too); `ran` collects the ids of the steps that changed something
 * @returns {any}
 */
export function upgradePayload(payload, opts = {}) {
	if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
	const minor = payloadMinor(payload);
	let out = payload;
	for (const step of opts.steps ?? UPGRADE_STEPS) {
		if (!stepApplies(step, minor) || (step.when === 'apply' && !opts.apply)) continue;
		const next = step.upgrade(out);
		if (next && next !== out) {
			out = next;
			opts.ran?.push(step.id);
		}
	}
	return out;
}

/**
 * AN AUTOSAVE SNAPSHOT is not a scene payload (its objects are one glTF), but its side fields are the
 * payload's own (the rows of format/sceneFields.js a snapshot carries) and its stamp means the same
 * (absent = 0). They come back as a payload with no objects, every step run over them, so a snapshot
 * left by an older build restores as its file would open: read the side fields from the result, never
 * from the snapshot.
 * @param {any} snapshot
 * @returns {Record<string, any>}
 */
export function upgradeSnapshotFields(snapshot) {
	return upgradePayload(snapshotSceneFields(snapshot));
}

/**
 * The object half of the same: the collider hint step U06 would stamp on this object of a snapshot
 * saved at `minor` (the snapshot's objects are live by the time anything can read their names), or null.
 * @param {any} object a live object or a saved node (`name`, `userData`) @param {number} minor
 * @returns {string | null}
 */
export function snapshotColliderHint(object, minor) {
	const step = UPGRADE_STEPS.find((s) => s.id === 'U06-collider-hint');
	return step && stepApplies(step, minor) ? blockColliderHint(object) : null;
}
