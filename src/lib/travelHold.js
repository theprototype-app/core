// A hold on game-driven scene travel (a Travel node, the Levels kit) on this device. A Play the person did not start
// themselves (the AI's Play, a Play check) never replaces the open scene: what the game asked for is noted instead.
// A leaf: no imports, so levels.js and the AI's play tool share it without an edge between them.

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
