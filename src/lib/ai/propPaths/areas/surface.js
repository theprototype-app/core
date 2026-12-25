// What a thing sounds like by path (`surface.type`), Inspector, Surface. One write is one setSurface: the Inspector's own path.
import { registerArea } from '../core.js';
import { SURFACE_TYPES, ownSoundOf, surfaceOf, tagOf } from '$lib/worldSound/surfaces.js';
import { setOwnSound, setSurface } from '$lib/worldSound/surfaceSet.js';
import { objectsGroup } from '../../../../stores/sceneStore';
import { itemByHash } from '$lib/explorer';
import { get } from 'svelte/store';

registerArea({
	id: 'surface',
	label: 'Surface (step and hit sounds)',
	target: 'object',
	applies: (o) => !!o && !o.isLight && !o.isCamera,
	notHere: () => 'a light or a camera has no surface',
	fields: () => [
		{ key: 'type', label: 'Sounds like', type: 'enum', options: ['auto', ...SURFACE_TYPES], note: 'steps on it and hits with it; auto = by its material and name; a group speaks for its parts; heard when the scene has play.worldSounds on', get: (o) => tagOf(o?.userData?.surface) || 'auto' },
		{ key: 'sound', label: 'A sound of its own', type: 'string', note: 'the content hash of a sound file in the library, played for steps on it and hits with it in place of the kit (up to 1 MB and 10 s, the first 1.5 s); empty = the kit', get: (o) => ownSoundOf(o?.userData?.surface) },
		{ key: 'heard', label: 'What it sounds like now', type: 'string', readOnly: true, get: (o) => surfaceOf(o, get(objectsGroup)) || 'stone as a floor, wood as a loose thing' }
	],
	write: (o, patch) => {
		const item = patch.sound ? itemByHash(patch.sound) : null;
		if (patch.sound && item?.kind !== 'audio') return { errors: ['surface.sound: no sound file with this hash in the library'] };
		const ok = (patch.type === undefined || setSurface(o.uuid, patch.type)) && (patch.sound === undefined || setOwnSound(o.uuid, item && { hash: item.hash, name: item.name }));
		return ok ? {} : { errors: ['surface: this object cannot be changed'] };
	}
});
