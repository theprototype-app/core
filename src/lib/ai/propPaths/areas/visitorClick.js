// "Visitors can click this" by path (`visitorClick.*`). One write is one setVisitorClick. The game's own switch is
// `play.visitors.*` of the target "scene" (scene.js); a mark does nothing without it.
import { registerArea } from '../core.js';
import { cleanVisitorClick, unreadableVisitorClick } from '$lib/playVisitors.js';
import { setVisitorClick } from '$lib/playVisitorsSet.js';
import { VISITOR_CLICK_FIELDS, readPatch, fieldDefs } from './sceneFieldsCore.js';

/** @param {string} path @param {any} o */
function valueOf(path, o) {
	const mark = cleanVisitorClick(o?.userData?.visitorClick);
	const key = path.slice('visitorClick.'.length);
	if (key === 'on') return !!mark;
	if (key === 'count') return mark?.count ?? 'each';
	if (key === 'once') return mark?.once === true;
	return /** @type {Record<string, any> | null} */ (mark)?.[key] ?? null;
}

registerArea({
	id: 'visitorClick',
	label: 'Visitors can click this',
	target: 'object',
	applies: (o) => !!o && !o.isLight && !o.isCamera,
	notHere: () => 'a light or a camera cannot be clicked by visitors',
	fields: () => fieldDefs(VISITOR_CLICK_FIELDS, 'visitorClick', valueOf),
	write(o, patch) {
		const { values, errors } = readPatch('visitorClick', VISITOR_CLICK_FIELDS, patch);
		const on = values.get('visitorClick.on');
		values.delete('visitorClick.on');
		if (on === false) {
			if (values.size) errors.push('visitorClick: on false takes the mark off; the other fields were not set');
			if (!setVisitorClick(o.uuid, null)) errors.push('visitorClick: this object cannot be changed here (view-only)');
			return { errors };
		}
		if (unreadableVisitorClick(o.userData?.visitorClick)) {
			if (on || values.size) errors.push('visitorClick: this object has a rule for visitors that this version cannot read, so it stays closed; set visitorClick.on false first to replace it');
			return { errors };
		}
		// a number alone never opens a thing to visitors
		if (on !== true && !cleanVisitorClick(o.userData?.visitorClick)) {
			if (values.size) errors.push('visitorClick: this object is not marked; set visitorClick.on true with it');
			return { errors };
		}
		const next = Object.fromEntries([...values].map(([path, value]) => [path.slice('visitorClick.'.length), value]));
		if ((on || values.size) && !setVisitorClick(o.uuid, next)) errors.push('visitorClick: this object cannot be changed here (view-only)');
		return { errors };
	}
});
