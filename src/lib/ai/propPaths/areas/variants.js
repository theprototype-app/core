// 102b-embed row 16: area `variants` — Inspector > Variants, FREE tier (scene editing): the active
// variant (write = switch, ONE undo step), the names (read-only), save what the object wears now under a name,
// remove one. materialVariants.js: one `variants` undo entry, objectParameters 'variants'; a switch rides the
// existing `materials` message. A look's materials are never sent BY the AI: it saves what the object wears.
import { registerArea } from '../core.js';
import { variantsOf, switchVariant, saveVariant, removeVariant } from '$lib/materialVariants.js';
import { findLook, VARIANT_NAME_MAX, MAX_VARIANTS } from '$lib/materialVariantsCore.js';

registerArea({
	id: 'variants',
	label: 'Material variants',
	target: 'object',
	applies: () => true,
	fields: () => [
		{ key: '', label: 'Active variant', type: 'string', maxLength: VARIANT_NAME_MAX, note: 'write a saved name to switch the object (or every mesh of the group) to that look', get: (x) => variantsOf(x)?.active ?? '' },
		{ key: 'names', label: 'Variants', type: 'list', maxItems: MAX_VARIANTS, maxLength: VARIANT_NAME_MAX, readOnly: true, get: (x) => (variantsOf(x)?.looks ?? []).map((l) => l.name) },
		{ key: 'save', label: 'Save the current look as', type: 'string', maxLength: VARIANT_NAME_MAX, writeOnly: true, note: 'an existing name is overwritten' },
		{ key: 'remove', label: 'Remove a variant', type: 'string', maxLength: VARIANT_NAME_MAX, writeOnly: true }
	],
	write(o, patch) {
		/** @type {string[]} */
		const errors = [];
		if (patch.save !== undefined && !saveVariant(o.uuid, patch.save)) errors.push('variants.save: nothing saved (no material, a full list, or an empty name)');
		if (patch[''] !== undefined) {
			const v = variantsOf(o);
			if (!findLook(v, patch[''])) errors.push('variants: no variant "' + patch[''] + '" (saved: ' + ((v?.looks ?? []).map((l) => l.name).join(', ') || 'none') + ')');
			else switchVariant(o.uuid, patch['']);
		}
		if (patch.remove !== undefined && !removeVariant(o.uuid, patch.remove)) errors.push('variants.remove: no variant "' + patch.remove + '"');
		return { errors };
	}
});
