// THE GIZMO ORIENTATION'S ACTIONS, LOADED AT FIRST NEED (boot-diet-190). orientationActions.js reaches
// scenePick and the toasts; the editor boot does not need it until a gizmo shows. The editor asks for it
// when the first object is selected (warmOrientation), so by the time a person presses the chip, an
// Inspector row or Escape it is in; a call before that queues on the one import and runs in order.
// A LEAF apart from that one import(): /play never calls it, so /play never fetches the actions.

/** @type {any} */
let mod = null;
/** @type {Promise<any> | null} */
let loading = null;

/** Load the actions once (Scene's Escape / selection wiring starts with them). @returns {Promise<any>} */
export function warmOrientation() {
	if (mod) return Promise.resolve(mod);
	loading ??= import('./orientationActions.js').then((m) => {
		mod = m;
		m.startGizmoOrientation();
		return m;
	});
	loading.catch(() => (loading = null)); // a lost fetch: the next call asks again
	return loading;
}

/** the loaded module, or null before the first warmOrientation resolves */
export const orientationNow = () => mod;

/**
 * Run one action: at once when loaded, else right after the load (in call order: every caller waits on
 * the same promise).
 * @param {string} name an export of orientationActions.js @param {...any} args
 */
export function orientationAction(name, ...args) {
	if (mod) return mod[name](...args);
	warmOrientation().then((m) => m[name](...args));
	return undefined;
}
