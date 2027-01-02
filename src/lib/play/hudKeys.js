// Who has the walking keys while a HUD screen with a control is up in Play: the HUD's focus ring or the player.
// HudLayer.svelte keeps the state; fireHudButton tells it about a press. A screen that comes up takes the keys, so a keyboard menu works; a press of
// one of its buttons, or W A S D, gives them back, although the button may stay on screen. A new screen takes them again, and so
// does Tab (or the d-pad) on the old one. A screen marked input 'menu' stops the player anyway and keeps its ring.

/** @type {Set<(id: string) => void>} */
const pressed = new Set();
/** hear every HUD press made on this device: a click, the ring, a pad, the AI's play tool
 * @param {(id: string) => void} fn @returns {() => void} */
export function onHudPress(fn) {
	pressed.add(fn);
	return () => void pressed.delete(fn);
}
/** @param {string} id */
export function noteHudPress(id) {
	pressed.forEach((fn) => fn(id));
}

/** what is on screen, as one string: a change means another screen came up
 * @param {{key: string, screen: any}[]} screens @returns {string} */
export function hudScreensKey(screens) {
	return screens.map((s) => s.key + ':' + (s.screen?.id ?? '')).join('|');
}

/** does this press give the keys back to the player?
 * @param {{playing: boolean, screens: {screen: any}[]}} o */
export function pressReturnsKeys({ playing, screens }) {
	return playing && !screens.some((s) => s.screen?.input === 'menu');
}

const WALK = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD']);
/** is this key press "I want to walk"? It gives the player the keys at once, no button pressed first (the ring itself
 * uses the arrows, Tab, Enter and Space). `code` = the game's code, after the player's remap; null = remapped away
 * @param {string | null} code @param {{ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean}} [held] */
export function walkKeyTakes(code, held = {}) {
	return code !== null && WALK.has(code) && !held.ctrlKey && !held.metaKey && !held.altKey;
}

/** does the HUD hold the keys now? `returned` = the screens key a press gave them back on, or null
 * @param {{visible: boolean, controls: number, inert: boolean, playing: boolean, returned: string | null, screensKey: string}} o */
export function hudHoldsKeys({ visible, controls, inert, playing, returned, screensKey }) {
	if (!visible || controls === 0 || inert) return false;
	return !(playing && returned !== null && returned === screensKey);
}
