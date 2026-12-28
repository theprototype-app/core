// 107b-props (I1): area `light` — the Inspector's Light section on a light object. The Inspector's own path:
// snapshot (lightStateOf) → change → the whole light resent (sendLight, the `object` + override message every
// peer already applies) → ONE `light` undo entry (recordLightChange). Angle in DEGREES (the Inspector shows
// degrees; three stores radians), the cone a voice asks for.
import { registerArea } from '../core.js';
import { lightStateOf, recordLightChange, sendLight } from '$lib/multiEdit';
import { LIGHT_PARAMS, SHADOW_TYPES, SHADOW_SIZES, setShadowMapSize, authoredRadius, setAuthoredRadius } from '$lib/lightParams';
import { switchShadow } from '$lib/render/lightSet.js';
import { pokeScene } from '../../../../stores/sceneStore.js';

const DEG = 180 / Math.PI;
/** @param {any} c a THREE.Color */
const hexOf = (c) => '#' + c.getHexString();

/** the Inspector's ranges, by key (LIGHT_PARAMS; angle shown in degrees) @param {string} type */
function typeRows(type) {
	return (LIGHT_PARAMS[type] ?? []).map((p) =>
		p.kind === 'angle'
			? { key: p.key, label: p.label + ' (cone)', type: /** @type {const} */ ('number'), min: 1.2, max: 90, step: 0.5, unit: 'deg', get: (/** @type {any} */ x) => x[p.key] * DEG }
			: { key: p.key, label: p.label, type: /** @type {const} */ ('number'), min: p.min, max: p.key === 'distance' ? 1000 : p.key === 'width' || p.key === 'height' ? 100 : p.max, step: p.step, unit: p.key === 'decay' ? undefined : 'm', note: p.key === 'distance' ? '0 = no limit' : undefined, get: (/** @type {any} */ x) => x[p.key] }
	);
}

registerArea({
	id: 'light',
	label: 'Light',
	target: 'object',
	applies: (o) => !!o?.isLight,
	notHere: (o) => 'a ' + (o?.type ?? 'object') + ' is not a light',
	fields(o) {
		/** @type {import('../core.js').FieldDef[]} */
		const f = [{ key: 'color', label: 'Colour', type: 'color', get: (x) => hexOf(x.color) }];
		if (o.groundColor) f.push({ key: 'groundColor', label: 'Ground colour', type: 'color', get: (x) => hexOf(x.groundColor) });
		f.push({ key: 'intensity', label: 'Intensity', type: 'number', min: 0, max: 1000, step: 0.02, get: (x) => x.intensity });
		f.push(...typeRows(o.type));
		if (SHADOW_TYPES.includes(o.type) && o.shadow) {
			f.push(
				{ key: 'castShadow', label: 'Cast shadow', type: 'bool', get: (x) => !!x.castShadow },
				{ key: 'shadow.mapSize', label: 'Shadow map size', type: 'enum', options: [...SHADOW_SIZES], unit: 'px', note: 'each device may cap it (its shadow quality)', get: (x) => x.userData?.shadowMapSize ?? x.shadow.mapSize.x },
				{ key: 'shadow.bias', label: 'Shadow bias', type: 'number', min: -0.01, max: 0.01, step: 0.0005, get: (x) => x.shadow.bias },
				{ key: 'shadow.softness', label: 'Shadow softness', type: 'number', min: 0, max: 10, step: 0.1, get: (x) => authoredRadius(x.shadow) }
			);
		}
		return f;
	},
	write(o, patch) {
		const before = lightStateOf(o);
		for (const [k, v] of Object.entries(patch)) {
			if (k === 'color' || k === 'groundColor') o[k].set(v);
			else if (k === 'angle') o.angle = v / DEG;
			else if (k === 'castShadow') switchShadow(o, v);
			else if (k === 'shadow.mapSize') setShadowMapSize(o, Number(v));
			else if (k === 'shadow.bias') o.shadow.bias = v;
			else if (k === 'shadow.softness') setAuthoredRadius(o.shadow, v);
			else if (typeof o[k] === 'number') o[k] = v;
		}
		sendLight(o);
		recordLightChange(o, before);
		pokeScene();
		return {};
	}
});
