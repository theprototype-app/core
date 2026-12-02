// 107b-props (I1): area `layer` — which Configure Scene layer the object is on, by NAME (update_objects'
// `layer` rule: a new name makes the layer), and whether that layer is locked or hidden here (read-only:
// the table itself is a scene setting). tidyActions.setObjectsLayer: a `props` entry, objectParameters 'layer'.
import { get } from 'svelte/store';
import { registerArea } from '../core.js';
import { scenePhysicsState_ } from '$lib/scenePhysics';
import { normalizeLayers } from '$lib/layersCore.js';

/** the scene's layer table (never null) */
const layers = () => normalizeLayers(/** @type {any} */ (get(scenePhysicsState_))?.layers) ?? [];
/** @param {any} o */
const layerOf = (o) => layers().find((l) => l.id === o?.userData?.layer) ?? null;

registerArea({
	id: 'layer',
	label: 'Layer',
	target: 'object',
	applies: () => true,
	fields: () => [
		{ key: '', label: 'Layer', type: 'string', maxLength: 60, nullable: true, options: layers().map((l) => l.name), note: 'a layer name (a new name makes the layer); null = no layer', get: (x) => layerOf(x)?.name ?? null },
		{ key: 'locked', label: 'Its layer is locked (clicks pass through)', type: 'bool', readOnly: true, get: (x) => !!layerOf(x)?.locked }
	],
	async write(o, patch) {
		const tidy = await import('$lib/tidyActions.js');
		const name = patch[''];
		if (name === null || String(name).trim() === '') {
			tidy.setObjectsLayer([o.uuid], null);
			return {};
		}
		const want = String(name).trim();
		const found = tidy.sceneLayers().find((l) => l.name.toLowerCase() === want.toLowerCase());
		const id = found?.id ?? tidy.addLayer(want);
		if (!id) return { errors: ['layer: the scene is full of layers'] };
		tidy.setObjectsLayer([o.uuid], id);
		return {};
	}
});
