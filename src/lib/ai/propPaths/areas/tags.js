// 107b-props (I1): area `tags` — the Inspector's Tags chips: the whole list (read and replace), and one word
// added or taken off (tags.add / tags.remove), which update_objects' replace-only `tags` could not do blind.
// setObjectTags: one `tags` undo entry, objectParameters 'tags'.
import { registerArea } from '../core.js';
import { setObjectTags } from '$lib/objectTags.js';
import { tagsOf, normalizeTag, MAX_TAGS, MAX_TAG_LEN } from '$lib/selectorCore.js';

registerArea({
	id: 'tags',
	label: 'Tags',
	target: 'object',
	applies: () => true,
	fields: () => [
		{ key: '', label: 'Tags', type: 'list', maxItems: MAX_TAGS, maxLength: MAX_TAG_LEN, note: 'an Object Selector {pick: "tag"} finds them; [] clears', get: (x) => tagsOf(x) },
		{ key: 'add', label: 'Add a tag', type: 'string', maxLength: MAX_TAG_LEN, writeOnly: true },
		{ key: 'remove', label: 'Remove a tag', type: 'string', maxLength: MAX_TAG_LEN, writeOnly: true }
	],
	write(o, patch) {
		/** @type {string[]} */
		const errors = [];
		let list = patch[''] !== undefined ? [...patch['']] : tagsOf(o);
		if (patch.add !== undefined) {
			const tag = normalizeTag(patch.add);
			if (!tag) errors.push('tags.add: an empty tag');
			else if (!list.some((t) => t.toLowerCase() === tag.toLowerCase())) {
				if (list.length >= MAX_TAGS) errors.push('tags.add: an object holds at most ' + MAX_TAGS + ' tags');
				else list.push(tag);
			}
		}
		if (patch.remove !== undefined) {
			const want = normalizeTag(patch.remove).toLowerCase();
			list = list.filter((t) => t.toLowerCase() !== want);
		}
		setObjectTags(o.uuid, list);
		return { errors };
	}
});
