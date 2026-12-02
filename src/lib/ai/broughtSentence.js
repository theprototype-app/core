// The sentences a tool answer gives about the files one call brought (Library sharing hardening, 1.89.2).
// Moved out of broughtFilesCore.js unchanged (boot-diet-190): only the lazy AI tool answers read them, so
// they load with those and not at boot. A LEAF: imports nothing.

/** One sentence per verdict, for a tool's answer. */
const SENTENCE = {
	kept: 'Not shared: the person marked this file "not shared", and it stays so. Peers do not see it.',
	shared: 'Shared with the session.',
	share: 'Shared with the session.',
	ask: 'Waiting for the person: they are asked in their own tab whether to share it. Until they answer, peers do not see it in the library.',
	local: 'It stays on this device: peers do not see it in the library. The person can share it from the Explorer.'
};

/**
 * The `sharing` sentence of a tool answer for the files one call brought. Several files with one
 * verdict read as one sentence; a mix names the least shared outcome first.
 * @param {string[]} verdicts
 * @returns {string}
 */
export function broughtSentence(verdicts) {
	const seen = new Set(verdicts);
	for (const v of /** @type {const} */ (['kept', 'local', 'ask', 'share', 'shared'])) {
		if (!seen.has(v)) continue;
		const rest = verdicts.filter((x) => x !== v && !(v === 'share' && x === 'shared'));
		return SENTENCE[v] + (rest.length ? ' (' + rest.length + ' other file' + (rest.length > 1 ? 's' : '') + ' of this call: ' + [...new Set(rest)].map((x) => (x === 'share' ? 'shared' : x === 'ask' ? 'waiting' : x)).join(', ') + '.)' : '');
	}
	return SENTENCE.local;
}

/** Whether a verdict means the file is (now) shared, so its bytes may be pushed. @param {string} v */
export const broughtIsShared = (v) => v === 'share' || v === 'shared';
