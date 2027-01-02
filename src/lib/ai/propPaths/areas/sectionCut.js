// section-cut — a SECTION CUT object's settings by path (`sectionCut.*`), Properties ▸ Section cut. A cut is a
// replicated marker mesh whose settings live on `userData.sectionCut` (sectionCuts.js), so a write is one
// `setSectionCutFor(uuid, patch)`: the Inspector's own setter = one `props` undo entry + the `objectparams`
// message. Where the cut is and which way it faces is the object's own position / rotation (lookAt).
import { registerArea } from '../core.js';
import { isSectionCut, sectionCutSpec, setSectionCutFor } from '$lib/sectionCuts';
import { SECTION_CUT_FIELDS, readPatch, fieldDefs } from './sceneFieldsCore.js';

registerArea({
	id: 'sectionCut',
	label: 'Section cut',
	target: 'object',
	applies: (o) => isSectionCut(o),
	notHere: () => 'this object is not a section cut (create_objects {kind: "section_cut"} makes one)',
	fields: () => fieldDefs(SECTION_CUT_FIELDS, 'sectionCut', (path, o) => /** @type {Record<string, any>} */ (sectionCutSpec(o))[path.slice('sectionCut.'.length)]),
	write(o, patch) {
		const { values, errors } = readPatch('sectionCut', SECTION_CUT_FIELDS, patch);
		/** @type {Record<string, any>} */
		const next = {};
		for (const [path, value] of values) next[path.slice('sectionCut.'.length)] = value;
		if (Object.keys(next).length && !setSectionCutFor(o.uuid, next)) errors.push('sectionCut: this cut cannot be changed here (view-only)');
		return { errors };
	}
});
