// Library sharing hardening. A LEAF: imports nothing.
//
// A file that an app (or any code that is not the person's own hand on the Explorer) brings into the
// library follows the same rule as a file a person adds: "When you add files during a session"
// (ask / always / never), the folder it lands in, and any decision the person already made about it.
// Bringing a file never changes what ELSE the library shares, and never lifts a "not shared" mark.

/**
 * What happens to one brought file.
 *  · `kept`   the person marked it "not shared": it stays so
 *  · `shared` it already is (ours, or a peer's file)
 *  · `share`  share it now: it sits in a folder the person shares, or the setting is `always`
 *  · `ask`    the person is asked in their own tab; nothing is shared until they press
 *  · `local`  it stays on this device
 * @param {{share?: string | null, folderShared?: boolean, setting?: string, inSession?: boolean}} f
 *   `share` = the record's own flag; `folderShared` = its folder is one the person shares;
 *   `setting` = shareNewFiles; `inSession` = a session is open
 * @returns {'kept' | 'shared' | 'share' | 'ask' | 'local'}
 */
export function broughtVerdict(f) {
	if (f.share === 'no') return 'kept';
	if (f.share === 'mine' || f.share === 'peer') return 'shared';
	if (f.share) return 'local'; // a flag this build does not know: decide nothing
	if (f.folderShared) return 'share';
	if (f.setting === 'always') return 'share';
	// anything but an explicit `never` asks: an unreadable setting must not read as permission
	if (f.setting !== 'never' && f.inSession) return 'ask';
	return 'local';
}

// The tool answers' sentences (SENTENCE, broughtSentence, broughtIsShared) live in ai/broughtSentence.js:
// they load with the AI tool answers, not at boot (boot-diet-190).
