// group_objects' arguments, checked before anything is made (no imports: unit tested).

const EXAMPLE = 'group_objects {"name": "Lantern", "memberUuids": ["<uuid>", "<uuid>"]} (uuids from list_scene)';

/** what is wrong with a group_objects call, in words, or null @param {any} args @returns {string | null} */
export function groupArgsError(args) {
	const m = args?.memberUuids;
	if (m === undefined) {
		const sent = Object.keys(args ?? {}).filter((k) => k !== 'name');
		return 'memberUuids is missing' + (sent.length ? ' (you sent ' + sent.slice(0, 4).map((k) => '"' + k.slice(0, 40) + '"').join(', ') + ')' : '') + ': nothing was made. Example: ' + EXAMPLE;
	}
	if (!Array.isArray(m) || !m.every((u) => typeof u === 'string' && u)) return 'memberUuids must be a list of object uuids: nothing was made. Example: ' + EXAMPLE;
	if (!m.length) return 'memberUuids is empty: nothing was made. An empty group is create_objects {"objects": [{"kind": "group", "name": "..."}]}. Example: ' + EXAMPLE;
	return null;
}

/** the middle of some objects' own points: lights and other things with no box @param {any[]} objects @returns {any} a Vector3 */
export function middleOf(objects) {
	const sum = objects[0].getWorldPosition(objects[0].position.clone());
	for (const o of objects.slice(1)) sum.add(o.getWorldPosition(o.position.clone()));
	return sum.divideScalar(objects.length);
}
