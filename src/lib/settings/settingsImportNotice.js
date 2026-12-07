// settings-export-import (1.96) — the page side of an import: apply + reload, the "Settings imported · Undo import"
// notice after the reload, and Undo import itself. Every store reads its key on boot, so an import (and its undo)
// is written through safeStorage and then the page reloads. Loaded lazily (App.svelte asks only when a flag is set).
import { safeStorage } from '../safeStorage';
import { showToast } from '../../stores/appStore.js';
import { applyImport, undoImport } from './settingsFile.js';

const IMPORTED = 'tp:settingsImported';
const UNDONE = 'tp:settingsUndone';

/** @param {string} k @param {string|null} v */
function session(k, v) {
	try {
		if (v === null) sessionStorage.removeItem(k);
		else sessionStorage.setItem(k, v);
	} catch {
		/* a sandboxed frame: no notice after the reload, the Undo row in Settings ▸ Account still works */
	}
}

/** @param {string} k */
function sessionGet(k) {
	try {
		return sessionStorage.getItem(k);
	} catch {
		return null;
	}
}

/**
 * Writes a validated file (keys already decrypted, or null) and reloads.
 * @param {any} file @param {{sections: string[], mode: 'merge'|'replace', secrets: Record<string,string>|null, name: string}} opts
 */
export function importAndReload(file, opts) {
	applyImport(file, safeStorage, opts);
	session(IMPORTED, opts.name || 'a file');
	location.reload();
}

/** Undo import: the settings from before the last import, then a reload. */
export function undoLastImport() {
	if (!undoImport(safeStorage)) {
		showToast('There is no import to undo.');
		return;
	}
	session(UNDONE, '1');
	location.reload();
}

/** After the reload: say what happened, with Undo import on the notice (and in the notification history). */
export function noticeAfterReload() {
	const name = sessionGet(IMPORTED);
	const undone = sessionGet(UNDONE);
	session(IMPORTED, null);
	session(UNDONE, null);
	if (name) showToast(`Settings imported from ${name}.`, [{ label: 'Undo import', action: undoLastImport }], { keep: true });
	else if (undone) showToast('Import undone: your settings are back as they were.');
}

