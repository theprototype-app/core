// api.holdFace: a face a module shows. Its own screen only, or kept for everyone (then the rules of api.setShapes, and one undo step a
// gesture: a second of quiet ends it). Kept weights go out at most ten times a second, the last one always.
import { dropLocalFaces, heldFace, localFace, recordFace, setVrmExpression, vrmExpressionNames } from './animatedImports';
import { faceBlocker } from './faceRules.js';

/** @param {string} uuid @param {any} raw @returns {Record<string, number> | null} null = not a face of this model */
export function faceWeights(uuid, raw) {
	if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
	const rows = Object.entries(raw);
	const names = vrmExpressionNames(uuid);
	if (!rows.length || rows.length > 16 || rows.some(([n, w]) => !names.includes(n) || typeof w !== 'number' || !Number.isFinite(w))) return null;
	return Object.fromEntries(rows.map(([n, w]) => [n, Math.max(0, Math.min(1, w))]));
}

/** @param {string} moduleId */
export function faceHolder(moduleId) {
	/** what is kept and not sent yet @type {{uuid: string, before: Record<string, number>, due: Record<string, number>} | null} */
	let gesture = null;
	/** @type {any} */ let quiet = 0;
	/** @type {any} */ let next = 0;
	const send = () => {
		next = 0;
		if (!gesture) return;
		const { uuid, due } = gesture;
		gesture.due = {};
		const rows = Object.entries(due);
		// the rules again: this may be a tenth of a second later
		if (!rows.length || faceBlocker(moduleId, uuid)) return;
		for (const [name, w] of rows) setVrmExpression(uuid, name, w);
		next = setTimeout(send, 100);
	};
	const end = () => {
		clearTimeout(quiet);
		if (next) clearTimeout(next), send(), clearTimeout(next);
		next = 0;
		if (gesture) recordFace(gesture.uuid, gesture.before);
		gesture = null;
	};
	return {
		/** @param {string} uuid @param {any} raw @param {boolean} keep @returns {boolean} */
		hold(uuid, raw, keep) {
			if (raw === null && !keep) return localFace(uuid, moduleId, null);
			const weights = faceWeights(uuid, raw);
			if (!weights) return false;
			if (!keep) return localFace(uuid, moduleId, weights);
			if (faceBlocker(moduleId, uuid)) return false;
			if (gesture && gesture.uuid !== uuid) end();
			gesture ??= { uuid, before: heldFace(uuid), due: {} };
			Object.assign(gesture.due, weights);
			if (!next) send();
			clearTimeout(quiet);
			quiet = setTimeout(end, 1000);
			return true;
		},
		stop() {
			end();
			dropLocalFaces(moduleId);
		}
	};
}
