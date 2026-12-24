// What a thing sounds like by path (`surface.type`), Inspector, Surface. One write is one setSurface: the Inspector's own path.
import { registerArea } from '../core.js';
import { SURFACE_TYPES, surfaceOf, tagOf } from '$lib/worldSound/surfaces.js';
import { setSurface } from '$lib/worldSound/surfaceSet.js';
import { objectsGroup } from '../../../../stores/sceneStore';
import { get } from 'svelte/store';

registerArea({
	id: 'surface',
	label: 'Surface (step and hit sounds)',
	target: 'object',
	applies: (o) => !!o && !o.isLight && !o.isCamera,
	notHere: () => 'a light or a camera has no surface',
	fields: () => [
		{ key: 'type', label: 'Sounds like', type: 'enum', options: ['auto', ...SURFACE_TYPES], note: 'steps on it and hits with it; auto = by its material and name; a group speaks for its parts; heard when the scene has play.worldSounds on', get: (o) => tagOf(o?.userData?.surface) || 'auto' },
		{ key: 'heard', label: 'What it sounds like now', type: 'string', readOnly: true, get: (o) => surfaceOf(o, get(objectsGroup)) || 'stone as a floor, wood as a loose thing' }
	],
	write: (o, patch) => (patch.type === undefined || setSurface(o.uuid, patch.type) ? {} : { errors: ['surface: this object cannot be changed'] })
});
