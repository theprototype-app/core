// What a thing sounds like by path (`surface.type`, `surface.volume` …), Inspector, Surface. One write is one setSurface: the
// Inspector's own path. The Try buttons have no path: they change nothing and play on the person's speakers.
import { registerArea } from '../core.js';
import { SURFACE_TYPES, TUNES, VERSIONS, cleanTag, surfaceOf, tuningOf, versionOf } from '$lib/worldSound/surfaces.js';
import { setSurface } from '$lib/worldSound/surfaceSet.js';
import { scenePhysicsState_ } from '$lib/scenePhysics';
import { objectsGroup } from '../../../../stores/sceneStore';
import { itemByHash } from '$lib/explorer';
import { get } from 'svelte/store';

/** @param {any} o @returns {any} */
const tag = (o) => cleanTag(o?.userData?.surface) ?? {};
const FILE = 'the content hash of a sound file in the library (up to 1 MB and 10 s, the first 1.5 s are played); empty = the sound of its surface';
/** @param {'volume' | 'pitch' | 'soft'} key @param {string} label @param {number} step @param {string} note @returns {import('../core.js').FieldDef} */
const number = (key, label, step, note) => ({ key, label, type: 'number', min: TUNES[key][0], max: TUNES[key][1], step, note, get: (/** @type {any} */ o) => tag(o)[key] ?? TUNES[key][2] });

registerArea({
	id: 'surface',
	label: 'Surface (step and hit sounds)',
	target: 'object',
	applies: (o) => !!o && !o.isLight && !o.isCamera,
	notHere: () => 'a light or a camera has no surface',
	fields: () => [
		{ key: 'type', label: 'Sounds like', type: 'enum', options: ['auto', ...SURFACE_TYPES], note: 'steps on it and hits with it; auto = by its material and name; a group speaks for its parts; heard when the scene has play.worldSounds on', get: (o) => tag(o).type ?? 'auto' },
		{ key: 'version', label: 'Version of the sound', type: 'enum', options: ['scene', ...VERSIONS], note: 'scene = what play.soundSet.versions says for its surface; sand, snow, dirt, glass, fabric and rubber have no generated one', get: (o) => tag(o).version ?? 'scene' },
		{ key: 'steps', label: 'Own sound for steps on it', type: 'string', note: FILE, get: (o) => tag(o).steps?.hash ?? '' },
		{ key: 'hits', label: 'Own sound for hits with it', type: 'string', note: FILE, get: (o) => tag(o).hits?.hash ?? '' },
		number('volume', 'Loudness', 0.05, '1 = as it is, 0 = not heard'),
		number('pitch', 'Pitch in half tones', 0.5, '12 = an octave higher'),
		number('soft', 'Softness', 0.05, '1 = dull and round'),
		{ key: 'walks', label: 'Its own steps are heard', type: 'bool', note: 'for a character or an animal that walks', get: (o) => tag(o).walks !== false },
		{ key: 'heard', label: 'What it sounds like now', type: 'string', readOnly: true, get: (o) => {
			const root = get(objectsGroup);
			const surface = surfaceOf(o, root);
			if (surface === 'silent') return surface;
			return (surface || 'stone as a floor, wood as a loose thing') + ', ' + versionOf(surface || 'stone', tuningOf(o, root).version, get(scenePhysicsState_).play.soundSet);
		} }
	],
	write: (o, patch) => {
		/** @type {any} */
		const next = { ...patch };
		for (const key of ['steps', 'hits']) {
			if (!patch[key]) continue;
			const item = itemByHash(patch[key]);
			if (item?.kind !== 'audio') return { errors: ['surface.' + key + ': no sound file with this hash in the library'] };
			next[key] = { hash: item.hash, name: item.name };
		}
		if (patch.walks === true) next.walks = null;
		return setSurface(o.uuid, next) ? {} : { errors: ['surface: this object cannot be changed'] };
	}
});
