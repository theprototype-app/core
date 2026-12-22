// Breakable by path (`breakable.*`), Inspector, Breakable. One write is one setBreakable: the Inspector's own path.
import { registerArea } from '../core.js';
import { breakableOf, BREAK_PRESETS, HOLDS } from '$lib/breaking/breakCore.js';
import { setBreakable } from '$lib/breaking/breakSet.js';
import { whyNot } from '$lib/breaking/breakPieces.js';
import { objectsGroup } from '../../../../stores/sceneStore';
import { get } from 'svelte/store';

const top = (/** @type {any} */ o) => !!o && o.parent === get(objectsGroup) && !o.isLight;

registerArea({
	id: 'breakable',
	label: 'Breakable',
	target: 'object',
	applies: (o) => top(o) && !o.userData.cloth && !o.userData.rope && !whyNot(o),
	notHere: (o) => (top(o) ? 'only a solid mesh or a group of them breaks (no skinned figure, cloth or rope, up to 20000 triangles)' : 'only a thing that stands on its own breaks, not a part of a group'),
	fields() {
		const c = (/** @type {any} */ o) => /** @type {any} */ (breakableOf(o?.userData?.breakable ?? {}));
		const n = (/** @type {string} */ key, /** @type {string} */ label, /** @type {number} */ min, /** @type {number} */ max, note = '', step = 0.01) => ({ key, label, type: /** @type {const} */ ('number'), min, max, step, note, get: (/** @type {any} */ o) => c(o)[key] });
		return [
			{ key: 'on', label: 'Breaks when hit hard enough', type: 'bool', note: 'while the game runs; piece by piece when its physics is static, all at once when it can move (a new Box can: set physics.mode static for a wall); whole again when it stops. Writing any other breakable field turns it on too', get: (o) => !!o?.userData?.breakable },
			{ key: 'like', label: 'Breaks like', type: 'enum', options: Object.keys(BREAK_PRESETS), note: 'brings its own pieces, strength, hold, inside, debris and dust', get: (o) => c(o).pattern },
			n('strength', 'Strength', 0, 1, '0.1 an eggshell, 0.5 a 1 kg thing at 5 m/s, 1 at 30 m/s'),
			{ key: 'pieces', label: 'Pieces', type: 'int', min: 4, max: 200, get: (o) => c(o).pieces },
			{ key: 'hold', label: 'Held by', type: 'enum', options: HOLDS, note: 'what no longer reaches it falls', get: (o) => c(o).hold },
			{ key: 'inside', label: 'Inside', type: 'string', maxLength: 7, note: '"auto" raw material, "same" as outside, or "#rrggbb"', get: (o) => c(o).inside },
			{ key: 'grain', label: 'Grain (wood)', type: 'enum', options: ['auto', 'x', 'y', 'z'], get: (o) => c(o).grain },
			n('debris', 'Pieces stay', 1, 120, 'seconds', 1),
			n('dust', 'Dust', 0, 1),
			n('sound', 'Sound', 0, 1),
			{ key: 'chain', label: 'Falling pieces break other things', type: 'bool', get: (o) => c(o).chain },
			{ key: 'seed', label: 'Variation', type: 'int', min: 0, max: 9999, get: (o) => c(o).seed }
		];
	},
	write(o, patch) {
		const { on, like, ...rest } = patch;
		if (on === false) {
			setBreakable(o.uuid, null);
			return Object.keys(patch).length > 1 ? { errors: ['breakable: on false turns it off; the other fields were not set'] } : {};
		}
		if (rest.inside !== undefined && !/^(auto|same|#[0-9a-f]{6})$/i.test(rest.inside)) return { errors: ['breakable.inside: "auto", "same" or "#rrggbb"'] };
		return setBreakable(o.uuid, { ...(like ? BREAK_PRESETS[like] : {}), ...rest }) ? {} : { errors: ['breakable: this object cannot break'] };
	}
});
