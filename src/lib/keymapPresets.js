// 103 H5 — KEYMAP PRESETS, the lazy half. A preset is a set of default bindings; the user's own
// rebinds (`overrides` in shortcuts.js) win over any of them. 'theprototype' is today's keys and the
// default, so a person who never opens Settings never loads this file: shortcuts.js keeps only the
// active table (empty for the default) and imports this when a stored preset is not the default, or
// when Settings ▸ Shortcuts shows the Keymap card. 1 / 2 / 3 stay the tool keys in every preset
// (owner, 22 Nov); Mesh edit and the UV editor keep their own keys unless a preset adds missing ones.
import { get } from 'svelte/store';
import { flyWithWasd } from './flyPrefs';
import { usePresetTable, registerShortcut, unregisterShortcut } from './shortcuts';
import { selectedObject, objectsGroup } from '../stores/sceneStore';
import { editingObject } from './meshEdit';
import { subdivOf, isSubdivisible, setSubdivision } from './subdivProp';
import { faceEditObject, faceEditSubmode, edgeCreaseAmount } from './faceEditState';
import { faceEditNow } from './faceEditLazy';

export const KEYMAP_PRESETS = [
	{ id: 'theprototype', label: 'ThePrototype (default)', hint: "Today's keys: 1 / 2 / 3 pick the tool, W A S D fly, G picks Move." },
	{
		id: 'blender',
		label: 'Blender style',
		hint: 'G / R start moving / rotating at once, Alt+S resizes (bare S when the fly keys wait for the right mouse button), X / Y / Z lock an axis.'
	},
	{
		id: 'unity',
		label: 'Unity / Maya style',
		hint: 'W / E / R pick Move / Rotate / Scale — with "Fly with WASD" set to the right mouse button, where those letters are free.'
	}
];

/**
 * Q12 (owner, mesh-ai-subdiv): Ctrl+0-3 (the selected object's Subdivision level, 0 = off) and Shift+E (crease the
 * selected edges by the toolbox amount) are Blender's keys, and they LIVE IN THE BLENDER PRESET ONLY: the rows are
 * registered while that preset is in force and dropped when another is picked, so the default keymap, its shortcut
 * sheet and Settings' search stay as they were (and the boot path carries none of this). Each row does what its
 * button does: the Inspector's Subdivision chips, Edit Mesh > Edges > Marks > crease.
 * AI: no new reach needed, the same two actions are edit_mesh ops `subdivision {levels}` and `crease {amount}`.
 * @type {any[]}
 */
/** the object Ctrl+0-3 sets: the mesh open in Edit Mesh, else the selected object; null when it cannot be subdivided */
function subdivTarget() {
	const editing = get(faceEditObject) ?? get(editingObject);
	/** @type {any} */
	const object = editing ? get(objectsGroup)?.getObjectByProperty('uuid', editing) : get(selectedObject);
	return object && !object.userData?.isFaceProxy && isSubdivisible(object) ? object : null;
}

const BLENDER_ONLY_ROWS = [
	...[0, 1, 2, 3].map((lv) => ({
		id: 'subdiv.level-' + lv,
		keys: '',
		group: 'Objects',
		scope: 'viewport',
		label: lv ? 'Subdivision level ' + lv + ' (the selected object)' : 'Subdivision off (the selected object)',
		when: () => !!subdivTarget(),
		action: () => {
			const object = subdivTarget();
			if (object) setSubdivision(object.uuid, lv ? { levels: lv, uv: subdivOf(object)?.uv ?? 'linear' } : null);
		}
	})),
	{
		id: 'mesh.crease',
		keys: '',
		group: 'Mesh edit',
		scope: 'viewport',
		label: 'Crease the selected edges by the toolbox amount (edges)',
		when: () => !!get(faceEditObject) && get(faceEditSubmode) === 'edges' && !!faceEditNow(),
		action: () => void faceEditNow()?.markSelectedEdges({ crease: get(edgeCreaseAmount) })
	}
];

/**
 * The preset's bindings, `{ id: combo }` ('' = unbound). Every key a preset TAKES from another row
 * says where that row went (listed in the shortcut sheet and the changelog too).
 * @param {string} preset @returns {Record<string, string>}
 */
export function presetKeys(preset) {
	const freeS = get(flyWithWasd) === 'rmb';
	if (preset === 'blender')
		return {
			'transform.now-move': 'G',
			'transform.grab': '', // G starts the move now; 1 still picks the Move tool
			'transform.now-rotate': 'R',
			'transform.now-scale': freeS ? 'S' : 'Alt+S',
			// Alt+S was the Shader editor's; it moves to Alt+Shift+S (only while Alt+S resizes)
			...(freeS ? {} : { 'panels.shader-editor': 'Alt+Shift+S' }),
			// X / Y / Z lock an axis in every preset (the registry's own default)
			// the UV editor (WASD never flies there, so bare S is free): G takes uv.grab's G, which
			// stays on 1 (arm Move); the tool keys follow Blender's W (select), B (box), C (circle)
			'uv.now-move': 'G',
			'uv.grab': '',
			'uv.now-rotate': 'R',
			'uv.now-scale': 'S',
			// U / V lock on X / Y in every preset (the registry's own default)
			'uv.tool-select': 'W',
			'uv.tool-box': 'B',
			'uv.tool-lasso': 'C',
			'uv.tool-paint': 'P',
			// Edit Mesh: G starts the move (mesh.move's "arm Move" goes unbound; the toolbox button
			// stays), R / S rotate / resize, Subdivide leaves S for Shift+S, and Smooth subdivide
			// (Shift+S by default) goes unbound: Subdivide's "smooth" tick stays, Settings can bind it
			'mesh.now-move': 'G',
			'mesh.move': '',
			'mesh.now-rotate': 'R',
			'mesh.now-scale': 'S',
			'mesh.subdivide': 'Shift+S',
			'mesh.subdivide-smooth': '',
			// Q12: the Blender-only rows (BLENDER_ONLY_ROWS)
			'subdiv.level-0': 'Ctrl+0',
			'subdiv.level-1': 'Ctrl+1',
			'subdiv.level-2': 'Ctrl+2',
			'subdiv.level-3': 'Ctrl+3',
			'mesh.crease': 'Shift+E'
		};
	// W / E fly while the fly keys are always on, so the tool letters only arrive with 'rmb'
	if (preset === 'unity') return freeS ? { 'transform.move': 'W', 'transform.rotate': 'E', 'transform.scale': 'R' } : {};
	return {};
}

/** Put a preset in force. `switching` = the user picked it (drops overrides that now equal it).
 * @param {string} id @param {boolean} switching */
export function applyPreset(id, switching) {
	if (!KEYMAP_PRESETS.some((p) => p.id === id)) return;
	// Q12: the Blender-only rows come and go with the preset
	for (const row of BLENDER_ONLY_ROWS) {
		if (id === 'blender') registerShortcut({ ...row });
		else unregisterShortcut(row.id);
	}
	usePresetTable(id, presetKeys(id), switching);
}
