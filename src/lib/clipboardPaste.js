// plan 81: paste a picture or file from the clipboard over the 3D view or the Explorer. It lands exactly
// where the same file DROPPED there would: the viewport's drop router (picture reference menu, model
// import, splats, svg, scene json) or the Explorer's import. Never while a text field has focus (a paste
// there is text), and a viewer cannot add (the drop rule). Leaf module: nothing here is on the boot path.
import { get } from 'svelte/store';
import { showToast } from '../stores/appStore.js';
import { isViewer } from './objectPermissions.js';

/** the files a paste carries (a copied file, or a screenshot / image as a clipboard item)
 * @param {{files?: ArrayLike<File>, items?: ArrayLike<any>} | null | undefined} data @returns {File[]} */
export function clipboardFiles(data) {
	if (!data) return [];
	const direct = Array.from(data.files ?? []);
	if (direct.length) return direct;
	const out = [];
	for (const item of Array.from(data.items ?? [])) {
		if (item?.kind !== 'file') continue;
		const f = item.getAsFile?.();
		if (f) out.push(f);
	}
	return out;
}

/** a pasted picture has a generic name ("image.png"): keep it, but never empty
 * @param {File} file @param {number} i */
function named(file, i) {
	if (file.name) return file;
	const ext = (file.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
	return new File([file], 'pasted-' + (i + 1) + '.' + ext, { type: file.type });
}

/** is the pointer over the Explorer (window or list)? */
export function overExplorer() {
	if (typeof document === 'undefined') return false;
	return !!document.querySelector('#explorer-window:hover, #explorer-list:hover');
}

/**
 * Route pasted files. `toViewport(files, x, y)` is App's drop router; the Explorer gets its import.
 * @param {File[]} files @param {(files: File[], x: number, y: number) => void} toViewport
 * @returns {Promise<'viewer' | 'explorer' | 'viewport' | 'none'>}
 */
export async function routePastedFiles(files, toViewport) {
	if (!files.length) return 'none';
	if (isViewer()) {
		showToast('View only: files can be added by editors');
		return 'viewer';
	}
	const list = files.map(named);
	if (overExplorer()) {
		const { importFiles, activeFolder } = await import('./explorer.js');
		const f = get(activeFolder);
		// a library folder takes it; a view (packs, scene, bin, mounts) falls back to the library root
		const folder = typeof f === 'string' && !f.includes(':') && !['packs', 'prefabs', 'deleted'].includes(f) ? f : null;
		await importFiles(list, folder, { duplicates: 'ask' });
		return 'explorer';
	}
	const x = Math.round(window.innerWidth / 2);
	const y = Math.round(window.innerHeight / 2);
	// a picture lands as an Explorer item placed at the view's centre: a picture plane, and a 2:1 PNG / WebP
	// offers "Use as sky" (the Explorer card drop path); everything else takes the file-drop router
	const pictures = list.filter((f) => /\.(png|jpe?g|webp|gif|bmp)$/i.test(f.name));
	if (pictures.length) {
		const { importFiles } = await import('./explorer.js');
		const { dropExplorerItem } = await import('./explorerDrop.js');
		for (const item of await importFiles(pictures, null, { duplicates: 'reuse' })) {
			if (item) await dropExplorerItem({ id: item.id, kind: item.kind, name: item.name }, x, y);
		}
	}
	const rest = list.filter((f) => !pictures.includes(f));
	if (rest.length) toViewport(rest, x, y);
	return 'viewport';
}

/** the Add menu's Paste row (phones / Quest have no Ctrl+V): only where reading the clipboard is allowed */
export async function canReadClipboard() {
	try {
		if (typeof navigator === 'undefined' || typeof navigator.clipboard?.read !== 'function') return false;
		const q = await navigator.permissions?.query?.({ name: /** @type {any} */ ('clipboard-read') });
		return !q || q.state !== 'denied';
	} catch {
		// a browser without the permission name (Safari) still reads on a tap
		return true;
	}
}

/** read the clipboard's pictures / files on a tap @returns {Promise<File[]>} */
export async function readClipboardFiles() {
	const out = [];
	try {
		for (const item of await navigator.clipboard.read()) {
			for (const type of item.types) {
				if (type.startsWith('text/')) continue;
				const blob = await item.getType(type);
				out.push(new File([blob], '', { type: blob.type || type }));
			}
		}
	} catch {
		showToast('Could not read the clipboard');
	}
	return out;
}
