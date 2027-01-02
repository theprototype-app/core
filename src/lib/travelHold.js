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

/** the first quiet time after a question for one scene name (the card itself stays 15 s); each further question for
 * the same name doubles it, up to the longest; a name nobody asked for in TRAVEL_ASK_FORGET_MS starts over */
export const TRAVEL_ASK_QUIET_MS = 20_000;
export const TRAVEL_ASK_QUIET_MAX_MS = 5 * 60_000;
export const TRAVEL_ASK_FORGET_MS = 10 * 60_000;
/** questions, whatever the scenes: this many in one TRAVEL_ASK_QUIET_MS, and this many in one TRAVEL_ASK_FORGET_MS */
export const TRAVEL_ASK_MAX = 3;
export const TRAVEL_ASK_LONG_MAX = 8;
/** @type {Map<string, {at: number, times: number}>} the name as shown -> its last question and how many in a row */
const asked = new Map();
/** @type {number[]} when the last questions went up (at most TRAVEL_ASK_LONG_MAX) */
let askTimes = [];

/** The scene name as the question shows it: one plain line (no control, format or blank-filler characters, no
 * double quotes: the question puts its own around the name; no stacked marks), at most 60 characters. @param {string} label */
export function travelLabel(label) {
	const text = String(label ?? '')
		.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u115f\u1160\u2800\u3164\uffa0\ufe00-\ufe0f]|[\u{e0100}-\u{e01ef}]/gu, ' ')
		.replace(/["\u02ba\u02ee\u05f4\u201c-\u201f\u00ab\u00bb\u2033\u2036\u275d\u275e\u2e42\u301d-\u301f\uff02]/g, "'")
		.replace(/(\p{M})\p{M}+/gu, '$1')
		.replace(/\s+/g, ' ')
		.trim();
	return [...text].slice(0, 60).join('').trim() || 'another scene';
}

/**
 * Outside Play: may the question for this scene go up now? Paced by the NAME THE CARD SHOWS (a new version or another
 * id under the same name is the same question): once, then TRAVEL_ASK_QUIET_MS, then twice that, up to
 * TRAVEL_ASK_QUIET_MAX_MS, so a Stay is not asked away. Whatever the names, no more than TRAVEL_ASK_MAX questions go
 * up in one TRAVEL_ASK_QUIET_MS and TRAVEL_ASK_LONG_MAX in one TRAVEL_ASK_FORGET_MS. The rest is dropped: the open
 * scene stays either way.
 * @param {string} label the name as shown (travelLabel) @param {number} [now]
 */
export function nodeTravelAsk(label, now = Date.now()) {
	for (const [k, row] of asked) if (now - row.at >= TRAVEL_ASK_FORGET_MS || row.at > now) asked.delete(k);
	askTimes = askTimes.filter((at) => at <= now && now - at < TRAVEL_ASK_FORGET_MS);
	const id = travelLabel(label);
	const row = asked.get(id);
	if (row && now - row.at < Math.min(TRAVEL_ASK_QUIET_MS * 2 ** (row.times - 1), TRAVEL_ASK_QUIET_MAX_MS)) return false;
	if (askTimes.length >= TRAVEL_ASK_LONG_MAX) return false;
	if (askTimes.filter((at) => now - at < TRAVEL_ASK_QUIET_MS).length >= TRAVEL_ASK_MAX) return false;
	asked.set(id, { at: now, times: (row?.times ?? 0) + 1 });
	askTimes.push(now);
	return true;
}
