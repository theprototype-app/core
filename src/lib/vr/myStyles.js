// A PERSON'S OWN MENU STYLES, the watcher: lists the .json files of their Explorer that are theirs alone, checks each
// (menuStyleCheck.js), and keeps the chosen one drawn. Every save of the chosen file is checked again; a faulty save
// keeps the last good picture. A changed style is never drawn under a finger (myStylesCore.js: mayRedraw).
// Only the PERSON chooses: the choice is the settings row's `set` (their press); nothing here switches a style on.
// Nothing here ERASES the choice either, but one case: the file's bytes are really gone (deleted): then Round is back. A list that is only
// away for a moment (a failed index read, an Open project in progress) draws Round and keeps the choice.
import { get } from 'svelte/store';
import { explorerItems, hiddenItems, loadExplorer, itemBlob } from '../explorer.js';
import { readMenuStyle } from './menuStyleCheck.js';
import { pressState } from './cardArm.js';
import { vrMyStyle, vrMenuStyle } from './prefs.js';
import { myStyleFiles, myStyleActive, myStyleAway } from './myStyleState.js';
import { isOwnStyleFile, afterRead, mayRedraw, QUIET_MS } from './myStylesCore.js';

/** one read per file and content. The ids a style names are NOT tested against the menu here (its list fills late):
 * the drawer asks the style per button, so an id that is not drawn has no effect
 * @type {Map<string, {hash: string, ok: boolean, style: any, notes: string[]}>} */
const reads = new Map();
/** @type {import('./myStylesCore.js').Active | null | undefined} waiting for a quiet moment (undefined: nothing waits) */
let waiting;
/** @type {any} */ let timer = null;
let run = 0;

/** one try per file: a file that cannot be read is that file's fault, never the list's @param {{id: string, hash: string}} item */
async function readOf(item) {
	const hit = reads.get(item.id);
	if (hit && hit.hash === item.hash) return hit;
	/** @type {{hash: string, ok: boolean, style: any, notes: string[]}} */ let read;
	try {
		const blob = await itemBlob(item.id);
		// the size before the text: a large file is never read into a string
		const text = blob && blob.size <= 4 * 16384 ? await blob.text() : null;
		read = { hash: item.hash, ...(text === null ? { ok: false, style: null, notes: ['the file is too large or cannot be read'] } : readMenuStyle(text, null)) };
	} catch {
		read = { hash: item.hash, ok: false, style: null, notes: ['the file cannot be read'] };
	}
	reads.set(item.id, read);
	return read;
}

/** draw `next` now, or when the hands have been quiet long enough */
function show(/** @type {import('./myStylesCore.js').Active | null} */ next) {
	waiting = next;
	clearTimeout(timer);
	const tryNow = () => {
		if (waiting === undefined) return;
		const now = performance.now();
		const press = pressState();
		if (!mayRedraw(now, press.held, press.last)) {
			timer = setTimeout(tryNow, press.held > 0 ? QUIET_MS / 2 : Math.max(20, QUIET_MS - (now - press.last)));
			return;
		}
		const value = waiting;
		waiting = undefined;
		myStyleActive.set(value);
	};
	tryNow();
}

/** are the chosen file's bytes really gone (deleted), not just off the list for a moment? */
async function reallyGone(/** @type {string} */ id) {
	if (get(hiddenItems).some((i) => i.id === id)) return false; // binned: it can come back
	try {
		return (await itemBlob(id)) === null;
	} catch {
		return false; // a read that fails proves nothing
	}
}

async function refresh() {
	const mine = ++run;
	const items = get(explorerItems).filter(isOwnStyleFile);
	for (const id of reads.keys()) if (!items.some((i) => i.id === id)) reads.delete(id);
	const files = [];
	for (const item of items) {
		const read = await readOf(item);
		if (mine !== run) return; // a newer change is being read
		files.push({ id: item.id, name: item.name, ok: read.ok, title: read.ok ? read.style.name : undefined, problem: read.ok ? undefined : read.notes[0] });
	}
	myStyleFiles.set(files);
	const chosen = get(vrMyStyle);
	if (!chosen) {
		myStyleAway.set(false);
		return show(null);
	}
	const item = items.find((i) => i.id === chosen);
	if (!item) {
		const gone = await reallyGone(chosen);
		if (mine !== run || get(vrMyStyle) !== chosen) return;
		// not on the list: Round is drawn. Only a real delete ends the choice
		myStyleAway.set(true);
		show(null);
		if (gone) {
			// deleted for real: the choice ends and Round is the style again
			vrMyStyle.set('');
			vrMenuStyle.set('round');
		}
		return;
	}
	myStyleAway.set(false);
	const was = waiting !== undefined ? waiting : get(myStyleActive);
	const next = afterRead(was ?? null, chosen, reads.get(item.id) ?? null);
	if (was && next && was.id === next.id && was.hash === next.hash && was.problem === next.problem) return;
	show(next);
}

/** start watching (once): the Explorer's rows and the choice */
export async function startMyStyles() {
	await loadExplorer();
	explorerItems.subscribe(() => void refresh());
	vrMyStyle.subscribe(() => void refresh());
}
