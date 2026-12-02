// 107b-props (I1): area `decal` — the Inspector's Decal section on a placed decal (create_objects kind decal
// sets these once; nothing edited a placed one before). Record fields through setDecalFor (one `props` entry,
// objectParameters 'decal'); width / height / depth are the projector's scale through setDecalSize (one
// transform entry, the `move` message), the Inspector's two paths. A new image is a library image by name or
// hash and its bytes are pushed the way the Inspector's picker pushes them.
import { get } from 'svelte/store';
import { registerArea } from '../core.js';
import { isDecalObject, DECAL_DEFAULTS } from '$lib/decalCore.js';
import { explorerItems, itemByHash } from '$lib/explorer';

const HASH = /^[0-9a-f]{16,128}$/i;

/** a library image by hash or (file) name @param {string} raw @returns {{hash: string, name: string} | null} */
function imageOf(raw) {
	const want = raw.trim();
	if (HASH.test(want)) {
		const item = /** @type {any} */ (itemByHash(want.toLowerCase()));
		return item ? { hash: item.hash, name: item.name ?? '' } : null;
	}
	const items = /** @type {any[]} */ (get(explorerItems) ?? []).filter((it) => it?.kind === 'image');
	const low = want.toLowerCase();
	const hit = items.find((it) => String(it.name ?? '').toLowerCase() === low) ?? items.find((it) => String(it.name ?? '').toLowerCase().replace(/\.[a-z0-9]+$/, '') === low);
	return hit?.hash ? { hash: hit.hash, name: hit.name ?? '' } : null;
}

/** @param {any} o */
const rec = (o) => ({ ...DECAL_DEFAULTS, ...(o?.userData?.decal ?? {}) });

registerArea({
	id: 'decal',
	label: 'Decal',
	target: 'object',
	applies: (o) => isDecalObject(o),
	notHere: () => 'only a placed decal has these',
	fields() {
		/** @type {import('../core.js').FieldDef[]} */
		const f = [
			{ key: 'image', label: 'Image', type: 'string', maxLength: 160, note: 'a library image by file name or hash', get: (x) => rec(x).imageName || rec(x).image || '' },
			{ key: 'width', label: 'Width', type: 'number', min: 0.01, max: 50, step: 0.005, unit: 'm', get: (x) => x.scale.x },
			{ key: 'height', label: 'Height', type: 'number', min: 0.01, max: 50, step: 0.005, unit: 'm', get: (x) => x.scale.y },
			{ key: 'depth', label: 'Depth', type: 'number', min: 0.01, max: 50, step: 0.005, unit: 'm', note: 'how far it reaches into the surface', get: (x) => x.scale.z },
			{ key: 'opacity', label: 'Opacity', type: 'number', min: 0, max: 1, step: 0.01, get: (x) => rec(x).opacity },
			{ key: 'roughness', label: 'Roughness', type: 'number', min: 0, max: 1, step: 0.01, get: (x) => rec(x).roughness },
			{ key: 'angle', label: 'Wrap angle', type: 'number', min: 5, max: 89, step: 1, unit: 'deg', note: 'a face turned further than this from the projector is not covered', get: (x) => rec(x).angle },
			{ key: 'tint', label: 'Tint', type: 'color', note: '#ffffff = none', get: (x) => rec(x).tint }
		];
		return f;
	},
	async write(o, patch) {
		const edit = await import('$lib/decalEdit.js');
		/** @type {string[]} */
		const errors = [];
		/** @type {Record<string, any>} */
		const rp = {};
		for (const k of ['opacity', 'roughness', 'angle', 'tint']) if (patch[k] !== undefined) rp[k] = patch[k];
		if (patch.image !== undefined) {
			const img = patch.image === '' ? { hash: '', name: '' } : imageOf(patch.image);
			if (!img) errors.push('decal.image: no library image named "' + String(patch.image).slice(0, 60) + '" (files {action: "list"} lists them)');
			else {
				rp.image = img.hash;
				rp.imageName = img.name;
			}
		}
		if (Object.keys(rp).length) edit.setDecalFor(o.uuid, rp);
		if (rp.image) void import('$lib/shaderTextures.js').then((m) => m.shareShaderTexture(rp.image)).catch(() => {});
		if (patch.width !== undefined || patch.height !== undefined || patch.depth !== undefined)
			edit.setDecalSize(o.uuid, [patch.width ?? o.scale.x, patch.height ?? o.scale.y, patch.depth ?? o.scale.z]);
		return { errors };
	}
});
