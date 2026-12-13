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
/** @returns {string | null} */
export function privateSceneNow() {
	try {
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
