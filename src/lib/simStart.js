// WHERE THINGS STOOD WHEN A PHYSICS RUN BEGAN, for a save made while it goes on (in Play or not): the places the maker
// gave them, never the ones they fell to. Stop keeps the present places, as one step to undo; from then on a save has
// those. What somebody moves by hand meanwhile counts as placed: this person's edits are read from the undo history
// (physics records nothing until Stop), another person's come with their moves (`noteStartMove`).
// Leaf: the history arrives as two lists, physics.js registers the park.

/** @typedef {{pos: number[], rot: number[], scale?: number[]}} Pose */

/** @type {Map<string, {pose: Pose, parent: any}>} */
let starts = new Map();
/** the undo steps that were there when the run began @type {WeakSet<object>} */
let known = new WeakSet();

/** @param {any} object @returns {Pose} */
const poseOf = (object) => ({ pos: object.position.toArray(), rot: [object.rotation.x, object.rotation.y, object.rotation.z] });

/** A run begins. @param {{object: any, pose?: Pose}[]} rows @param {any[]} steps every undo and redo step there is */
export function noteRunStart(rows, steps) {
	starts = new Map(rows.map(({ object, pose }) => [object.uuid, { pose: pose ?? poseOf(object), parent: object.parent }]));
	known = new WeakSet(steps);
}

/** The same run goes on in another tab: it keeps its start; only what is new to it is added.
 * @param {{object: any, pose?: Pose}[]} rows @param {any[]} steps */
export function noteRunMoved(rows, steps) {
	if (!starts.size) return noteRunStart(rows, steps);
	for (const { object, pose } of rows) if (!starts.has(object.uuid)) starts.set(object.uuid, { pose: pose ?? poseOf(object), parent: object.parent });
}

/** @param {string} uuid @returns {Pose | undefined} */
export const runStartOf = (uuid) => starts.get(uuid)?.pose;

/** Another person put this object somewhere (not in Play: there it is a throw). @param {any} object */
export function noteStartMove(object) {
	if (object && starts.has(object.uuid)) starts.set(object.uuid, { pose: poseOf(object), parent: object.parent });
}

/** the moves inside a step, a composite one's too @param {any} step @returns {any[]} */
const movesOf = (step) => [...(step?.after?.pos ? [step] : []), ...(step?.items ?? []).filter((/** @type {any} */ i) => i?.after?.pos), ...(step?.entries ?? []).flatMap(movesOf)];

/**
 * Put everything where it stood when the run began, for as long as a save reads it.
 * @param {(uuid: string) => any} find @param {any[]} undo @param {any[]} redo
 * @returns {(() => void) & {nodes: any[]}} puts the present places back; `nodes` = what was moved
 */
export function parkAtRunStart(find, undo, redo) {
	/** @type {Map<string, Pose>} */
	const edited = new Map();
	// a step from before the run that was taken back during it, then what was done since
	for (const step of redo) if (known.has(step)) for (const m of movesOf(step)) edited.set(m.uuid, m.before);
	for (const step of undo) if (!known.has(step)) for (const m of movesOf(step)) edited.set(m.uuid, m.after);
	/** @type {{object: any, pose: Pose}[]} */
	const held = [];
	const put = (/** @type {any} */ object, /** @type {Pose} */ pose) => {
		object.position.fromArray(pose.pos);
		object.rotation.set(pose.rot[0], pose.rot[1], pose.rot[2]);
		object.updateMatrix();
		object.updateMatrixWorld(true);
	};
	for (const [uuid, { pose, parent }] of starts) {
		const object = find(uuid);
		// taken into or out of a group since: its old numbers mean another place
		if (!object || object.parent !== parent) continue;
		held.push({ object, pose: poseOf(object) });
		put(object, edited.get(uuid) ?? pose);
	}
	return Object.assign(() => held.forEach(({ object, pose }) => put(object, pose)), { nodes: held.map((h) => h.object) });
}
