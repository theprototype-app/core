// 1.89.1 (owner report, 1 Dec 2026) — THE ROUTER MAY STAND ON A HISTORY ENTRY IT HAS NO NOTE OF.
//
// The report, from a phone: "TypeError: Cannot set properties of undefined (setting 'scroll')", first from a
// promise and then again at every switch to another app. It is thrown by SvelteKit 3's client router:
//
//     function capture_scroll(index) { history_info[index].scroll = scroll_state(); }
//
// `history_info` is the router's own per-entry note (scroll position, reset index), keyed by the index it writes
// into each entry's history.state. An entry's note is made when the router CREATES the entry (startup, a
// navigation, a shallow push). Its popstate handler then moves `current_history_index` to whatever index the
// entry it arrived on carries, and never makes a note for it. So an entry the BROWSER still holds and the notes
// do not is a place the router can arrive on and cannot leave: the next popstate throws in capture_scroll (the
// promise), the handler stops before it moves its index, and from then on every tab hide (persist_state calls
// capture_scroll too) throws again. The notes live in sessionStorage between documents, so the two disagree
// whenever a document starts on an old entry without them: a tab the browser restored after it was discarded or
// after a browser restart without its session storage, storage that is blocked or full (the router's writes are
// try/catch, silently), site data cleared with the tab open. This app makes that state easy to reach: every open
// window, menu and Play itself pushes one shallow marker entry (backStack.js, playMode.js), so a tab that comes
// back with a window open starts ON a marker, and closing the window is a Back onto the entry below it.
//
// Every other reader of the note is already optional (`history_info[index]?.scroll`,
// `source_info?.resetIndex ?? current_reset_index`); capture_scroll is the one write that assumes it. The fix is
// that one line: the note is made when it is missing, which is also the right behaviour (the scroll position of
// that entry IS recorded from then on). No upstream issue was found on 1 Dec 2026 (searched for the message and
// capture_scroll); the text to file is in the 1.89.1 PR body. Remove this splice when the installed kit no longer
// has the anchor AND tests/unit/kitHistoryEntry.test.js says the new shape cannot throw.
//
// Dev and build (the router is served from node_modules in both). An anchor that stops matching (a kit upgrade)
// warns loudly; the unit test pins it against the installed kit.

const TARGET = /[\\/]@sveltejs[\\/]kit[\\/]src[\\/]runtime[\\/]client[\\/]client\.js$/;
const ANCHOR = 'history_info[index].scroll = scroll_state();';
const REPLACEMENT = '(history_info[index] ??= {}).scroll = scroll_state();';

/**
 * The router with the missing note made on demand, or null when the id is not SvelteKit's client router.
 * @param {string} code @param {string} id
 * @returns {{code: string, matched: boolean} | null}
 */
function healHistoryEntry(code, id) {
	if (!TARGET.test(String(id).split('?')[0])) return null;
	if (!code.includes(ANCHOR)) return { code, matched: false };
	return { code: code.replace(ANCHOR, REPLACEMENT), matched: true };
}

module.exports = { healHistoryEntry, TARGET, ANCHOR, REPLACEMENT };
