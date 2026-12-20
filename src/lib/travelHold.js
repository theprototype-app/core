// A hold on game-driven scene travel (a Travel node, the Levels kit) on this device. A Play the person did not start
// themselves (the AI's Play, a Play check) never replaces the open scene: what the game asked for is noted instead.
// Outside Play nobody pressed Play at all: game travel is then a question to the person (Go / Stay, their own press),
// and this file keeps the pace of that question. A leaf: no imports, so levels.js and the AI's play tool share it
// without an edge between them.

/** @type {Set<{asked: string[], onHeld?: (scene: string) => void}>} */
const holds = new Set();

/**
 * Hold game travel until `release()`. `asked` lists the scenes the game asked for meanwhile (at most 20);
 * `onHeld` hears each of them once (the holder tells the person).
 * @param {(scene: string) => void} [onHeld]
 * @returns {{asked: string[], release: () => void}}
 */
export function holdNodeTravel(onHeld) {
	const hold = { asked: /** @type {string[]} */ ([]), onHeld };
	holds.add(hold);
	return { asked: hold.asked, release: () => void holds.delete(hold) };
}

/**
 * Is game travel held now? When it is, `label` (the scene asked for) is noted on every hold.
 * @param {string} label
 */
export function nodeTravelHeld(label) {
	if (!holds.size) return false;
	const name = String(label || 'another scene').slice(0, 80);
	for (const hold of holds) {
		if (hold.asked.length >= 20 || hold.asked.includes(name)) continue;
		hold.asked.push(name);
		try {
			hold.onHeld?.(name);
		} catch {}
	}
	return true;
}

/** one question per scene in this long (the card itself stays 15 s), and at most this many scenes asked in it */
export const TRAVEL_ASK_QUIET_MS = 20_000;
export const TRAVEL_ASK_MAX = 3;
/** @type {Map<string, number>} scene label -> when it was asked */
const asked = new Map();

/** The scene name as the question shows it: one line, no control characters, at most 60 characters. @param {string} label */
export function travelLabel(label) {
	const text = String(label ?? '')
		.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202f\u2066-\u2069]+/g, ' ')
		.replace(/\s+/g, ' ')
		.trim();
	return (text || 'another scene').slice(0, 60);
}

/**
 * Outside Play: may the question for this scene go up now? A graph that fires again and again asks once per scene
 * per TRAVEL_ASK_QUIET_MS, and no more than TRAVEL_ASK_MAX scenes are asked in that time; the rest is dropped (the
 * open scene stays either way).
 * @param {string} label @param {number} [now]
 */
export function nodeTravelAsk(label, now = Date.now()) {
	for (const [name, at] of asked) if (now - at >= TRAVEL_ASK_QUIET_MS || at > now) asked.delete(name);
	const name = travelLabel(label);
	if (asked.has(name) || asked.size >= TRAVEL_ASK_MAX) return false;
	asked.set(name, now);
	return true;
}
