// IS THIS PAGE A PLAYER'S PAGE: a play link, an embed or an exported game. A LEAF (svelte/store and three
// other leaves), so the helper layer and the game shell can ask without reaching playMode's imports.
// playMode explains the flag and re-exports the store.
import { writable } from 'svelte/store';
import { exportMode } from './export/exportBoot.js';
import { onPlayOrigin } from './playOrigin.js';
import { playEntry } from './play/playEntry.js';

function readEmbedBoot() {
	try {
		if (typeof location === 'undefined') return { on: false, scene: '', src: '', build: '' };
		const q = new URLSearchParams(location.search);
		// 36-community (C4): the frame says where the visit came from (`src` = play | embed) and which
		// published version it shows (`b` = v<n>) — the badge inside counts both
		const src = q.get('src') || '';
		const build = q.get('b') || '';
		return {
			on: q.get('embed') === '1',
			scene: q.get('s') || '',
			src: /^[a-z]{1,16}$/.test(src) ? src : '',
			build: /^[A-Za-z0-9_-]{1,64}$/.test(build) ? build : ''
		};
	} catch {
		return { on: false, scene: '', src: '', build: '' };
	}
}
/** what the address said, read once */
export const embedBoot = readEmbedBoot();
/** true for the whole life of the page (see playMode) */
export const embedMode = writable(embedBoot.on || exportMode || onPlayOrigin || playEntry);
