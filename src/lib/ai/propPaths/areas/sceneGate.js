// Roadmap 107 part 2, I1 (107b-scene) — "scene" writes ASK FIRST, like set_sky and set_light: the scene's physics
// and Play block change the world for everyone in the session, so the host (or the person, in their own tab) gets
// Allow / Deny before anything moves (confirmGate.gateScenewide, the same question and the same confirmId protocol).
// The ask sits on the UPDATE that targets "scene", so an object update in the same call is not held back:
//   first call        {uuid: "scene", set: {...}}                  → the row answers needsConfirm + confirmId
//   repeat            {uuid: "scene", confirmId, wait: 30}          → pending / denied / the applied row
// A set whose every path is wrong is answered with the errors and asks nobody.
import { areasOf, flattenSet, planWrites } from '../core.js';
import './index.js'; // the area table: areasOf('scene') is empty until its files have registered

/** a value in the question's words @param {any} v */
const say = (v) => (typeof v === 'string' ? '"' + v.slice(0, 40) + '"' : JSON.stringify(v));

/**
 * @param {any} update one update_objects entry with uuid "scene"
 * @param {(update: {uuid: string, set: any}) => Promise<any>} apply runs the update (updateOne's reserved-target path)
 * @param {{by?: string, owner?: string}} [opts] the call's own options: the question is asked as THIS call
 * @returns {Promise<any>} the update's row
 */
export async function gateSceneUpdate(update, apply, opts) {
	const caller = (await import('$lib/agent/confirmCore.js')).callerOf(opts);
	const { confirmId, wait, ...rest } = update ?? {};
	const extra = Object.keys(rest).filter((k) => k !== 'uuid' && k !== 'set');
	if (confirmId === undefined) {
		if (rest.set === undefined) return apply(rest); // updateOne says what "scene" takes
		const flat = flattenSet(rest.set);
		const { plan, errors } = flat.error ? { plan: [], errors: [flat.error] } : planWrites(areasOf('scene'), null, flat.pairs);
		if (!plan.length || extra.length) return { uuid: 'scene', ok: false, errors: [...errors, ...(extra.length ? [extra.join(', ') + ': "scene" takes set only'] : [])] };
		const words = plan.flatMap((s) => s.paths.map((p) => p + ' ' + say(flat.pairs.find(([q]) => q === p)?.[1])));
		const summary = 'the scene settings: ' + words.slice(0, 8).join(', ') + (words.length > 8 ? ' and ' + (words.length - 8) + ' more' : '');
		const { gateScenewide } = await import('$lib/agent/confirmGate');
		const res = await gateScenewide('update_objects', {}, { summary, apply: () => apply({ uuid: 'scene', set: rest.set }) }, caller);
		return asked(res);
	}
	const { gateScenewide } = await import('$lib/agent/confirmGate');
	return asked(await gateScenewide('update_objects', { confirmId, wait }, { summary: '', apply: () => ({ uuid: 'scene', ok: false, errors: ['nothing to apply'] }) }, caller));
}

/** the gate's answer as an update_objects row @param {any} res */
function asked(res) {
	if (res?.needsConfirm)
		return {
			uuid: 'scene',
			...res,
			note:
				'Nothing has changed yet: the scene\'s settings are everyone\'s, so the host was asked (Allow / Deny). Call update_objects again with {"updates": [{"uuid": "scene", "confirmId": "' +
				res.confirmId +
				'", "wait": 30}]} to get the answer: it applies the moment they press Allow.'
		};
	if (res && typeof res === 'object' && !('uuid' in res)) return { uuid: 'scene', ok: !res.error, ...res };
	return res;
}
