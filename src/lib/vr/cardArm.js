// THE VR CARD'S WAIT: the card shows ONE ask at a time (a join request, a performance-recording ask). A yes
// counts only for a press that began after the ask had been on the card for the wait. Loaded with the VR
// controls, never at boot: the scene's select handlers reach it through the VR controls module.
import { ASK_ARM_MS } from '../askArm.js';

/** a panel that shows ONE ask at a time (the VR card): which ask it shows and from when a yes counts */
let shown = { key: /** @type {string | null} */ (null), at: Infinity };
/** the panel now shows this ask (null: nothing, or the panel is hidden); the same ask keeps its wait @param {string | null} key */
export function noteShown(key) {
	if (key === shown.key) return;
	shown = { key, at: key === null ? Infinity : performance.now() + ASK_ARM_MS };
}
/** the panel took a new place (it moved in front of the person): the ask on it waits again, the ray may have
 * been pointing there already */
export function rearmShown() {
	if (shown.key !== null) shown.at = performance.now() + ASK_ARM_MS;
}
/** when each controller's press began (its slot): set at selectstart, cleared at selectend @type {Map<number, number>} */
const pressBegan = new Map();
/** the controller whose `select` is being handled right now, or null (a stick press, a key, a direct call) */
let answering = /** @type {number | null} */ (null);
/** when a press last began or ended (any controller) */
let lastPress = -Infinity;
/** a controller's trigger or pinch went down @param {number} slot */
export function notePressStart(slot) {
	pressBegan.set(slot, (lastPress = performance.now()));
}
/** ...and was let go @param {number} slot */
export function notePressEnd(slot) {
	pressBegan.delete(slot);
	lastPress = performance.now();
}
/** the session ended: no press is held any more (a trigger let go outside VR sends no end) */
export function clearPresses() {
	pressBegan.clear();
}
/** read only: how many controllers hold a press now, and when one last began or ended */
export const pressState = () => ({ held: pressBegan.size, last: lastPress });
/** the `select` of this controller is being handled (null: done). A headset sends it when the press is let go. @param {number | null} slot */
export function answeringPress(slot) {
	answering = slot;
}
/** when the press that answers now began. No controller answering (a stick press, a key, a direct call): now.
 * A controller whose press start is not known (it went down before the VR controls had loaded) never counts. */
function pressBeganAt() {
	if (answering === null) return performance.now();
	return pressBegan.get(answering) ?? -Infinity;
}
/** is this the ask the panel shows, and did the answering press begin after its wait? @param {string} key */
export function shownArmed(key) {
	return shown.key === key && pressBeganAt() >= shown.at;
}
/** armPassed for an answer by a controller press: the press must have begun after the entry's wait @param {any} entry */
export function pressArmed(entry) {
	return !entry || typeof entry.armAt !== 'number' || pressBeganAt() >= entry.armAt;
}
/** what the suites read: the ask on show and how long until a yes counts (ms, 0 or less = it counts) */
export function shownDebug() {
	return { key: shown.key, waitLeft: shown.at - performance.now() };
}

