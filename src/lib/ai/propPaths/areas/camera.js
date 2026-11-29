// Roadmap 107 part 2, I1 (107b-scene) — a CAMERA OBJECT's lens and framing by path (`camera.*`), Properties ▸ Camera.
// A camera is a replicated marker mesh whose settings live on `userData.camera` (cameraObjects.js), so a write is
// one `setCameraFor(uuid, patch)`: the Inspector's own setter = one `props` undo entry + the `objectParameters`
// message a 1.84 peer applies. `setCameraFor` stores what it is given, so the core checks the Inspector's ranges
// first (sceneFieldsCore.js). `camera.fromView: true` is the Inspector's "Set from view" — the marker moves to the
// person's view (THIS tab's camera) and takes its FOV — recorded as a transform undo entry, which the button never was.
import { registerArea } from '../core.js';
import { recordTransformSet } from '$lib/history';
import { isCameraObject, cameraSpec, setCameraFor, setCameraFromView } from '$lib/cameraObjects';
import { CAMERA_FIELDS, readPatch, fieldDefs } from './sceneFieldsCore.js';

/** @param {any} object */
const pose = (object) => ({ pos: object.position.toArray(), rot: [object.rotation.x, object.rotation.y, object.rotation.z], scale: object.scale.toArray() });

registerArea({
	id: 'camera',
	label: 'Camera',
	target: 'object',
	applies: (o) => isCameraObject(o),
	notHere: () => 'this object is not a camera (create_objects {kind: "camera"} makes one)',
	fields: () => fieldDefs(CAMERA_FIELDS, 'camera', (path, o) => /** @type {Record<string, any>} */ (cameraSpec(o))[path.slice('camera.'.length)]),
	write(o, patch) {
		const { values, errors } = readPatch('camera', CAMERA_FIELDS, patch);
		const fromView = values.get('camera.fromView') === true;
		values.delete('camera.fromView');
		/** @type {Record<string, any>} */
		const next = {};
		for (const [path, value] of values) next[path.slice('camera.'.length)] = value;
		// near must stay in front of far, checked against what the camera holds after this call
		const spec = /** @type {Record<string, any>} */ (cameraSpec(o));
		const near = next.near ?? spec.near;
		const far = next.far ?? spec.far;
		if ((next.near !== undefined || next.far !== undefined) && !(near < far)) {
			for (const k of ['near', 'far']) if (next[k] !== undefined) errors.push('camera.' + k + ': near (' + near + ') must be less than far (' + far + ')');
			delete next.near;
			delete next.far;
		}
		if (fromView) {
			const was = pose(o);
			setCameraFromView(o.uuid);
			recordTransformSet([{ uuid: o.uuid, before: was, after: pose(o) }]);
		}
		if (Object.keys(next).length) setCameraFor(o.uuid, next);
		return { errors };
	}
});
