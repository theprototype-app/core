// 107b-props (I1): area `object` — the Inspector's Identity + Object rows: name, visible, shadows, render order,
// culling, click-through. Writes: renameObject, setObjectFlag (a `flags` undo entry + objectparams each),
// applyShadowFlags (a group or model: every mesh inside, the update_objects rule), setPickThrough.
import { registerArea } from '../core.js';
import { setObjectFlag } from '$lib/multiEdit';
import { renameObject, setPickThrough } from '$lib/objectActions';
import { setObjectWet } from '$lib/weather/wetActions.js';
import { wetOf } from '$lib/weather/rainCore.js';
import { setObjectFur } from '$lib/fur/furActions.js';
import { furOf, furPresetOf, FUR_COMB, FUR_PRESETS } from '$lib/fur/furCore.js';
import { hairColours, setObjectHair } from '$lib/hair/hairActions.js';
import { hairOf, hairPresetOf, hairStyleOf, hairStyleWords, HAIR_PRESETS, HAIR_STYLES, HAIR_ALONG, HAIR_COMB, HAIR_COLLIDE } from '$lib/hair/hairCore.js';
import { applyShadowFlags } from '../../shadowFlags.js';
import { isModelPart, PART_WORDS } from '../../../partKeys.js';
import { get } from 'svelte/store';
import { objectsGroup } from '../../../../stores/sceneStore.js';

/** the meshes a shadow flag lands on (a mesh itself, else every mesh inside) @param {any} o */
function meshesOf(o) {
	/** @type {any[]} */
	const out = [];
	if (o?.isMesh) out.push(o);
	else o?.traverse?.((/** @type {any} */ n) => n.isMesh && out.push(n));
	return out;
}

/** the hair look's own numbers: agent key -> record key */
const HAIR_KEYS = /** @type {const} */ ({ hairShine: 'shine', hairSpread: 'spread', hairStrands: 'strands', hairVariation: 'variation', hairSoft: 'soft', hairClump: 'clump', hairAlong: 'along', hairTint: 'tint', hairLength: 'length', hairDensity: 'density', hairCurl: 'curl', hairHold: 'hold', hairVolume: 'volume', hairCover: 'cover', hairComb: 'comb', hairCollides: 'collide', hairSway: 'sway', hairOver: 'over', hairSoaked: 'soaked', hairSpring: 'spring', hairColor: 'color' });

/** the fur's own numbers: agent key -> record key */
const FUR_KEYS = /** @type {const} */ ({ furLength: 'length', furDensity: 'density', furLie: 'lie', furClump: 'clump', furMessy: 'messy', furVariation: 'variation', furShine: 'shine', furSway: 'sway', furComb: 'comb', furColor: 'color', furTip: 'tip', furRule: 'rule' });
/** how long each part of an animal's coat is: agent key -> area */
const FUR_AREAS = /** @type {const} */ ({ furFace: 'face', furEars: 'ears', furNeck: 'neck', furBack: 'back', furBelly: 'belly', furLegs: 'legs', furTail: 'tail', furMane: 'mane' });

/** true only when EVERY mesh has the flag @param {any} o @param {'castShadow'|'receiveShadow'} k */
const allMeshes = (o, k) => meshesOf(o).every((m) => !!m[k]);

registerArea({
	id: 'object',
	label: 'Object',
	target: 'object',
	applies: () => true,
	fields(o) {
		/** @type {import('../core.js').FieldDef[]} */
		const f = [
			{ key: 'name', label: 'Name', type: 'string', maxLength: 120, get: (x) => x.name ?? '' },
			{ key: 'type', label: 'Kind', type: 'string', readOnly: true, get: (x) => x.type },
			{ key: 'parent', label: 'Inside (group uuid)', type: 'string', readOnly: true, note: 'move it with update_objects parentUuid', get: (x) => (!x.parent || x.parent === get(objectsGroup) ? null : x.parent.uuid) },
			{ key: 'visible', label: 'Visible', type: 'bool', get: (x) => !!x.visible }
		];
		if (!o.isLight && meshesOf(o).length) {
			f.push(
				{ key: 'castShadow', label: 'Cast shadow', type: 'bool', note: o.isMesh ? undefined : 'every mesh inside', get: (x) => allMeshes(x, 'castShadow') },
				{ key: 'receiveShadow', label: 'Receive shadow', type: 'bool', note: o.isMesh ? undefined : 'every mesh inside', get: (x) => allMeshes(x, 'receiveShadow') }
			);
		}
		if (!o.isLight && meshesOf(o).length)
			f.push(
				{ key: 'wetness', label: 'Wetness', type: 'number', min: 0, max: 1, note: '0 dry, 1 soaked: darker, smoother, a film of water', get: (x) => wetOf(x.userData?.wet)?.amount ?? 0 },
				{ key: 'rainReaches', label: 'Rain reaches it', type: 'bool', note: 'false = the scene rain leaves it dry', get: (x) => wetOf(x.userData?.wet)?.rain ?? true },
				{ key: 'hair', label: 'Hair look', type: 'enum', options: ['none', ...HAIR_PRESETS.map((p) => p.value)], note: 'shades the mesh as hair: two highlights, strands, locks when wet. Once set, hairShine, hairSpread, hairStrands and the other hair fields tune it', get: (x) => hairPresetOf(x.userData?.hair) || 'custom' },
				{ key: 'hairStyle', label: 'Long hair', type: 'enum', options: HAIR_STYLES.map((s) => s.value), note: 'grows real strands from the mesh that swing, blow in the wind and get wet; the face is +z', get: (x) => hairStyleWords(x.userData?.hair) },
				{ key: 'fur', label: 'Fur and grass', type: 'enum', options: ['none', ...FUR_PRESETS.map((p) => p.value)], note: 'a coat on an animal, a toy or a rug, or grass on a ground (lawn, meadow). It takes the colours of the object and leaves small parts (eyes, claws) bare. Once set, furLength, furColor, furTip and the other fur fields tune it', get: (x) => furPresetOf(x.userData?.fur) || 'custom' }
			);
		if (furOf(o.userData?.fur)) {
			const grass = furOf(o.userData?.fur)?.kind === 'grass';
			f.push(
				{ key: 'furLength', label: 'Fur length', type: 'number', min: 0.002, max: grass ? 2 : 0.5, note: grass ? 'metres' : 'share of the longest side of the object', get: (x) => furOf(x.userData?.fur)?.length },
				{ key: 'furDensity', label: 'Fur thickness', type: 'number', min: 0, max: 1, get: (x) => furOf(x.userData?.fur)?.density },
				{ key: 'furLie', label: 'Lies flat', type: 'number', min: 0, max: 1, note: '0 stands up', get: (x) => furOf(x.userData?.fur)?.lie },
				{ key: 'furClump', label: 'Tufts', type: 'number', min: 0, max: 1, get: (x) => furOf(x.userData?.fur)?.clump },
				{ key: 'furMessy', label: 'Messy', type: 'number', min: 0, max: 1, get: (x) => furOf(x.userData?.fur)?.messy },
				{ key: 'furVariation', label: 'Hair variation', type: 'number', min: 0, max: 1, get: (x) => furOf(x.userData?.fur)?.variation },
				{ key: 'furShine', label: 'Fur shine', type: 'number', min: 0, max: 1, get: (x) => furOf(x.userData?.fur)?.shine },
				{ key: 'furSway', label: 'Moves in the wind', type: 'number', min: 0, max: 1, get: (x) => furOf(x.userData?.fur)?.sway },
				{ key: 'furComb', label: 'Fur combed', type: 'enum', options: [...FUR_COMB], note: 'the way it lies; the face is +z, out = forward', get: (x) => furOf(x.userData?.fur)?.comb },
				{ key: 'furColor', label: 'Fur colour', type: 'color', note: 'without one fur has the colour of the object', get: (x) => furOf(x.userData?.fur)?.color },
				{ key: 'furTip', label: 'Tip colour', type: 'color', get: (x) => furOf(x.userData?.fur)?.tip }
			);
			if (!grass) f.push({ key: 'furRule', label: 'Fur by body part', type: 'enum', options: ['none', 'animal'], note: 'animal = length and direction worked out from the bones: short on the face and the legs, long on the neck and the tail. For a four-legged animal with bones', get: (x) => furOf(x.userData?.fur)?.rule ?? 'none' });
			if (furOf(o.userData?.fur)?.rule) for (const [key, area] of Object.entries(FUR_AREAS)) f.push({ key, label: 'Fur length, ' + area, type: 'number', min: 0, max: 2, note: area === 'mane' ? '0 = none, 1 = a horse: long hair on the crest of the neck, the forehead and the tail' : '1 = as the rule says', get: (x) => furOf(x.userData?.fur)?.areas?.[area] ?? (area === 'mane' ? 0 : 1) });
		}
		if (hairOf(o.userData?.hair))
			f.push(
				{ key: 'hairShine', label: 'Hair shine', type: 'number', min: 0, max: 1, get: (x) => hairOf(x.userData?.hair)?.shine },
				{ key: 'hairSpread', label: 'Highlight width', type: 'number', min: 0, max: 1, get: (x) => hairOf(x.userData?.hair)?.spread },
				{ key: 'hairStrands', label: 'Strands across', type: 'int', min: 8, max: 2000, get: (x) => hairOf(x.userData?.hair)?.strands },
				{ key: 'hairVariation', label: 'Strand variation', type: 'number', min: 0, max: 1, get: (x) => hairOf(x.userData?.hair)?.variation },
				{ key: 'hairSoft', label: 'Light through hair', type: 'number', min: 0, max: 1, get: (x) => hairOf(x.userData?.hair)?.soft },
				{ key: 'hairClump', label: 'Clumps when wet', type: 'number', min: 0, max: 1, get: (x) => hairOf(x.userData?.hair)?.clump },
				{ key: 'hairAlong', label: 'Hair grows', type: 'enum', options: [...HAIR_ALONG], note: 'down = down the object; u, v = along the texture (hair cards: v)', get: (x) => hairOf(x.userData?.hair)?.along },
				{ key: 'hairTint', label: 'Second highlight colour', type: 'color', get: (x) => hairOf(x.userData?.hair)?.tint ?? '#ffffff' },
				{ key: 'hairLength', label: 'Hair length', type: 'number', min: 0, max: 4, note: 'in heights of the object; 0 = no strands', get: (x) => hairOf(x.userData?.hair)?.length },
				{ key: 'hairColor', label: 'Hair colour', type: 'color', note: 'long hair starts brown; without one hair has the material colour', get: (x) => hairOf(x.userData?.hair)?.color },
				{ key: 'hairColours', label: 'Colours by hand', type: 'string', maxLength: 900, note: 'colour parts, over what is there: "tips #e6397c; inside #2f6fe0 60%; all #3a2417 #c49a55" = a part (all, roots, regrowth, tips, inside, left, right, front), 1 to 3 colours root to tip, strength; "look mermaid" = a ready look instead (a wrong name lists them); "none" takes all off. Reads coloured or none', get: (x) => (hairOf(x.userData?.hair)?.map ? 'coloured' : 'none') },
				{ key: 'hairGlitter', label: 'Glitter on the hair', type: 'string', maxLength: 900, note: 'words as hairColours: "tips #dfe4ee; roots #ffc94a 40%", the strength is how thick; "none" takes it off. Shows on strands only. Reads on or none', get: (x) => (hairOf(x.userData?.hair)?.glitter ? 'on' : 'none') },
				{ key: 'hairDensity', label: 'Hair thickness', type: 'number', min: 0, max: 1, get: (x) => hairOf(x.userData?.hair)?.density },
				{ key: 'hairCurl', label: 'Curl', type: 'number', min: 0, max: 1, get: (x) => hairOf(x.userData?.hair)?.curl },
				{ key: 'hairHold', label: 'Hold', type: 'number', min: 0, max: 1, note: '0 limp, 1 stands up', get: (x) => hairOf(x.userData?.hair)?.hold },
				{ key: 'hairVolume', label: 'Volume', type: 'number', min: 0, max: 1, get: (x) => hairOf(x.userData?.hair)?.volume },
				{ key: 'hairCover', label: 'Grows down to', type: 'number', min: 0.05, max: 1, note: 'share of the height, from the top', get: (x) => hairOf(x.userData?.hair)?.cover },
				{ key: 'hairComb', label: 'Combed', type: 'enum', options: [...HAIR_COMB], get: (x) => hairOf(x.userData?.hair)?.comb },
				{ key: 'hairCollides', label: 'Hair collides with', type: 'enum', options: [...HAIR_COLLIDE], note: 'chosen = the body and what the person picked in the Inspector', get: (x) => hairOf(x.userData?.hair)?.collide },
				{ key: 'hairSway', label: 'Moves in the wind', type: 'number', min: 0, max: 1, note: '0 calm, 0.5 as it comes, 1 swings out with every gust', get: (x) => hairOf(x.userData?.hair)?.sway },
				{ key: 'hairOver', label: 'Hair over the face and head', type: 'number', min: 0, max: 1, note: 'in wind: 0 a clear face, 1 locks wrap over', get: (x) => hairOf(x.userData?.hair)?.over },
				{ key: 'hairSoaked', label: 'Wet hair, tidy to soaked', type: 'number', min: 0, max: 1, note: 'only shows on wet hair', get: (x) => hairOf(x.userData?.hair)?.soaked },
				{ key: 'hairSpring', label: 'Spring of curls', type: 'number', min: 0, max: 1, note: 'only curls: how much they bounce when the head stops', get: (x) => hairOf(x.userData?.hair)?.spring }
			);
		if (!o.isLight)
			f.push(
				{ key: 'renderOrder', label: 'Render order', type: 'int', min: -1000, max: 1000, note: 'higher draws later, over other objects', get: (x) => x.renderOrder ?? 0 },
				{ key: 'frustumCulled', label: 'Frustum culled', type: 'bool', get: (x) => !!x.frustumCulled },
				{ key: 'clickThrough', label: 'Click-through in the viewport', type: 'bool', note: 'an editor click picks what is behind it', get: (x) => x.userData?.pick === 'through' }
			);
		return f;
	},
	async write(o, patch) {
		/** @type {string[]} */
		const errors = [];
		/** @type {string[]} */
		const notes = [];
		if (isModelPart(o) && (patch.name !== undefined || patch.visible !== undefined)) {
			errors.push('object.name, object.visible: ' + PART_WORDS);
			patch = { ...patch, name: undefined, visible: undefined };
		}
		if (patch.name !== undefined) {
			const name = String(patch.name).trim();
			if (!name) errors.push('object.name: cannot be empty');
			else renameObject(o.uuid, name);
		}
		if (patch.visible !== undefined) setObjectFlag(o, 'visible', patch.visible); // writeFlag keeps a flow-driven object's base
		const shadows = /** @type {any} */ ({});
		for (const k of ['castShadow', 'receiveShadow']) if (patch[k] !== undefined) shadows[k] = patch[k];
		if (Object.keys(shadows).length) errors.push(...applyShadowFlags(o, shadows).map((e) => 'object.' + e));
		if (patch.renderOrder !== undefined) setObjectFlag(o, 'renderOrder', patch.renderOrder);
		if (patch.frustumCulled !== undefined) setObjectFlag(o, 'frustumCulled', patch.frustumCulled);
		if (patch.wetness !== undefined || patch.rainReaches !== undefined)
			setObjectWet(o.uuid, { ...(patch.wetness !== undefined ? { amount: patch.wetness } : {}), ...(patch.rainReaches !== undefined ? { rain: patch.rainReaches } : {}) });
		if (patch.hair === 'none') setObjectHair(o.uuid, null);
		else {
			/** @type {any} */
			const hair = { ...(patch.hair !== undefined ? { preset: patch.hair } : {}), ...(patch.hairStyle !== undefined ? { style: patch.hairStyle } : {}) };
			for (const [k, to] of Object.entries(HAIR_KEYS)) if (patch[k] !== undefined) hair[to] = patch[k];
			if (Object.keys(hair).length) {
				setObjectHair(o.uuid, hair);
				// how many heads grow strands is this screen's own limit, and it is no error to be over it
				const line = (hairOf(o.userData?.hair)?.length ?? 0) > 0 ? (await import('$lib/hair/hairRuntime.js')).strandsNote(get(objectsGroup), o.uuid) : '';
				if (line) notes.push(line);
			}
		}
		if (patch.hairColours !== undefined && patch.hairColours !== 'coloured') {
			const text = String(patch.hairColours), look = /^\s*look\b[\s:]*(.*)$/i.exec(text);
			let wrong;
			if (look) wrong = await (await import('$lib/hair/hairLooks.js')).wearNamed(o.uuid, look[1]);
			else {
				const m = await hairColours(), { parts, error } = m.partsOf(text);
				wrong = error ?? (m.colourHair(o.uuid, parts) ? '' : 'it has no hair; set hair or hairStyle first');
			}
			if (wrong) errors.push('object.hairColours: ' + wrong);
		}
		if (patch.hairGlitter !== undefined && patch.hairGlitter !== 'on') {
			const m = await hairColours(), { parts, error } = m.partsOf(String(patch.hairGlitter));
			const wrong = error ?? (m.colourHair(o.uuid, parts, { field: 'glitter' }) ? '' : 'it has no hair; set hair or hairStyle first');
			if (wrong) errors.push('object.hairGlitter: ' + wrong);
		}
		if (patch.fur === 'none') setObjectFur(o.uuid, null);
		else {
			/** @type {any} */
			const fur = patch.fur !== undefined ? { preset: patch.fur } : {};
			for (const [k, to] of Object.entries(FUR_KEYS)) if (patch[k] !== undefined) fur[to] = patch[k];
			for (const [k, area] of Object.entries(FUR_AREAS)) if (patch[k] !== undefined) (fur.areas ??= {})[area] = patch[k];
			if (Object.keys(fur).length) setObjectFur(o.uuid, fur);
		}
		if (patch.clickThrough !== undefined) setPickThrough(o.uuid, patch.clickThrough);
		return { errors, notes };
	}
});
