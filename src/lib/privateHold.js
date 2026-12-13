// What stays on this machine after a scene was opened privately. One kind of thing is mesh-wide
// rather than room-scoped, yet describes the scene being edited: an AI activity line.
// `HELD_WHILE_PRIVATE` (peerScenes) stops them while the scene is open privately; this
// module remembers WHICH ones they were, so they are still left out of every later snapshot (the
// late joiner's log) once the person is back in the session, and so Share can send exactly the
// ones of the scene being shared. No imports: agentLog is a leaf module and stays so; peerScenes
// supplies the probe.

/** id -> the private scene it belongs to @type {Map<string, string>} */
const lines = new Map();

/** @type {() => string | null} the private scene's name while one is open, else null */
let probe = () => null;
/** @param {() => string | null} fn */
export function setPrivateSceneProbe(fn) {
	probe = fn;
}
/** A private open in flight: from the moment its load starts until its record says private (or the
 * load stops), so a request that arrives in between is treated as it will be a moment later.
 * @type {Set<{scene: string}>} */
const opening = new Set();
/** @param {any} scene the name it will have @returns {() => void} call when the open is over, either way */
export function beginPrivateOpen(scene) {
	const mark = { scene: String(scene ?? '') };
	opening.add(mark);
	return () => void opening.delete(mark);
}
/** @returns {boolean} */
export function privateOpenInFlight() {
	return opening.size > 0;
}
/** @returns {string | null} */
export function privateSceneNow() {
	try {
		for (const mark of opening) return mark.scene;
		return probe();
	} catch {
		return null;
	}
}

/** @param {Map<string, string>} map @param {string} scene @returns {string[]} */
function take(map, scene) {
	const out = [];
	for (const [id, s] of map) if (s === scene) out.push(id);
	for (const id of out) map.delete(id);
	return out;
}

/** @param {any} id @param {string} scene */
export function holdAgentLine(id, scene) {
	if (typeof id === 'string' && id) lines.set(id, String(scene ?? ''));
}
/** @param {any} id @returns {boolean} */
export function isAgentLineHeld(id) {
	return lines.has(id);
}
/** @param {string} scene @returns {string[]} */
export function takeHeldAgentLines(scene) {
	return take(lines, scene);
}
