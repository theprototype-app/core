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

/** the first quiet time after a question for one scene (the card itself stays 15 s); each further question for the
 * same scene doubles it, up to the longest; a scene nobody asked for in TRAVEL_ASK_FORGET_MS starts over */
export const TRAVEL_ASK_QUIET_MS = 20_000;
export const TRAVEL_ASK_QUIET_MAX_MS = 5 * 60_000;
export const TRAVEL_ASK_FORGET_MS = 10 * 60_000;
/** questions (any scene) in one TRAVEL_ASK_QUIET_MS, and scenes remembered at once */
export const TRAVEL_ASK_MAX = 3;
const TRAVEL_ASK_KEYS = 50;
/** @type {Map<string, {at: number, times: number}>} scene key -> its last question and how many in a row */
const asked = new Map();

/** The scene name as the question shows it: one plain line (no control, format or blank-filler characters, no
 * double quotes: the question puts its own around the name), at most 60 characters. @param {string} label */
export function travelLabel(label) {
	const text = String(label ?? '')
		.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u115f\u1160\u3164\uffa0\ufe00-\ufe0f]|[\u{e0100}-\u{e01ef}]/gu, ' ')
		.replace(/["\u201c-\u201f\u00ab\u00bb\u2033\u2036\u301d-\u301f\uff02]/g, "'")
		.replace(/\s+/g, ' ')
		.trim();
	return ([...text].slice(0, 60).join('').trim() || 'another scene');
}

/**
 * Outside Play: may the question for this scene go up now? A graph that fires again and again asks once, then
 * waits TRAVEL_ASK_QUIET_MS, then twice that, up to TRAVEL_ASK_QUIET_MAX_MS (a Stay is not asked away); no more than
 * TRAVEL_ASK_MAX questions go up in one TRAVEL_ASK_QUIET_MS whatever the scenes. The rest is dropped: the open scene
 * stays either way.
 * @param {string} key the scene (its version id) @param {number} [now]
 */
export function nodeTravelAsk(key, now = Date.now()) {
	for (const [k, row] of asked) if (now - row.at >= TRAVEL_ASK_FORGET_MS || row.at > now) asked.delete(k);
	const id = String(key ?? '').slice(0, 200);
	const row = asked.get(id);
	if (row && now - row.at < Math.min(TRAVEL_ASK_QUIET_MS * 2 ** (row.times - 1), TRAVEL_ASK_QUIET_MAX_MS)) return false;
	if (!row && asked.size >= TRAVEL_ASK_KEYS) return false;
	let recent = 0;
	for (const other of asked.values()) if (now - other.at < TRAVEL_ASK_QUIET_MS) recent++;
	if (recent >= TRAVEL_ASK_MAX) return false;
	asked.set(id, { at: now, times: (row?.times ?? 0) + 1 });
	return true;
}
