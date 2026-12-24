// The held face by path (`face.<shape>`), Properties ▸ Face: a shape key of any model, or a character's expression, 0 to 1.
// A write is the slider's own setter (setVrmExpression: the `expression` message) and ONE undo step for the whole patch.
import { registerArea } from '../core.js';
import { heldFace, recordFace, setVrmExpression, vrmExpressionNames } from '$lib/animatedImports';

registerArea({
	id: 'face',
	label: 'Face',
	target: 'object',
	applies: (o) => vrmExpressionNames(o.uuid).length > 0,
	notHere: () => 'this object has no face shapes (a model file with shape keys, such as blink, brings them)',
	fields: (o) => vrmExpressionNames(o.uuid).map((key) => ({ key, label: key, type: 'number', min: 0, max: 1, note: 'held until it is set back to 0; a playing clip blends over it', get: (/** @type {any} */ x) => heldFace(x.uuid)[key] ?? 0 })),
	write(o, patch) {
		/** @type {string[]} */
		const errors = [];
		const names = new Set(vrmExpressionNames(o.uuid));
		const before = heldFace(o.uuid);
		for (const [key, value] of Object.entries(patch)) {
			if (!names.has(key)) errors.push('face.' + key + ': this model has ' + [...names].slice(0, 24).join(', '));
			else if (typeof value !== 'number' || !Number.isFinite(value)) errors.push('face.' + key + ': a number from 0 to 1');
			else setVrmExpression(o.uuid, key, value);
		}
		recordFace(o.uuid, before);
		return { errors };
	}
});
