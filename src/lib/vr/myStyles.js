// A PERSON'S OWN MENU STYLES, the watcher: lists the .json files of their Explorer that are theirs alone, checks each
// (menuStyleCheck.js), and keeps the chosen one drawn. Every save of the chosen file is checked again; a faulty save
// keeps the last good picture. A changed style is never drawn under a finger (myStylesCore.js: mayRedraw).
// Only the PERSON chooses: the choice is the settings row's `set` (their press); nothing here switches a style on.
import { get } from 'svelte/store';
import { explorerItems, loadExplorer, itemBlob } from '../explorer.js';
import { readMenuStyle } from './menuStyleCheck.js';
import { allMenuIds } from './menuRegistry.js';
import { registerVRTriggerHooks } from './hooks.js';
import { vrMyStyle, vrMenuStyle } from './prefs.js';
import { myStyleFiles, myStyleActive } from './myStyleState.js';
import { isOwnStyleFile, afterRead, mayRedraw, QUIET_MS } from './myStylesCore.js';

/** @type {Map<string, {hash: string, ok: boolean, style: any, notes: string[]}>} one read per file and content */
const reads = new Map();
let pressing = false;
let lastPressAt = -Infinity;
/** @type {import('./myStylesCore.js').Active | null | undefined} waiting for a quiet moment (undefined: nothing waits) */
let waiting;
/** @type {any} */ let timer = null;
let run = 0;

/** @param {{id: string, hash: string}} item */
async function readOf(item) {
	const hit = reads.get(item.id);
	if (hit && hit.hash === item.hash) return hit;
	const blob = await itemBlob(item.id);
	// the size before the text: a large file is never read into a string
	const text = blob && blob.size <= 4 * 16384 ? await blob.text() : null;
	const read = { hash: item.hash, ...(text === null ? { ok: false, style: null, notes: ['the style is too large or cannot be read'] } : readMenuStyle(text, allMenuIds())) };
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
		if (!mayRedraw(now, pressing, lastPressAt)) {
			timer = setTimeout(tryNow, pressing ? QUIET_MS : Math.max(20, QUIET_MS - (now - lastPressAt)));
			return;
		}
		const value = waiting;
		waiting = undefined;
		myStyleActive.set(value);
	};
	tryNow();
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
	if (!chosen) return show(null);
	const item = items.find((i) => i.id === chosen);
	const was = waiting !== undefined ? waiting : get(myStyleActive);
	const next = afterRead(was ?? null, chosen, item ? (reads.get(item.id) ?? null) : null);
	if (!next) {
		// the file is gone, or no longer the person's own: back to Round by itself
		vrMyStyle.set('');
		vrMenuStyle.set('round');
		return show(null);
	}
	if (was && was.id === next.id && was.hash === next.hash && was.problem === next.problem) return;
	show(next);
}

/** start watching (once): the Explorer's rows, the choice, and presses */
export async function startMyStyles() {
	await loadExplorer();
	registerVRTriggerHooks({
		start: () => {
			pressing = true;
			lastPressAt = performance.now();
		},
		end: () => {
			pressing = false;
			lastPressAt = performance.now();
		}
	});
	explorerItems.subscribe(() => void refresh());
	vrMyStyle.subscribe(() => void refresh());
}
