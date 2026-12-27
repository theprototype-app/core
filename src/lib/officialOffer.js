// Plan 99 K7: a tool that works better with an OFFICIAL module (the boolean with Mesh booleans) offers to load it.
// The person is asked once per page ("Not now" holds until a reload), or never when they chose Always in Modules.
// Official means: listed in this build's table and checked by `installOfficial` (userModules.js); nothing here
// decides trust. The row's choice is this device's own: it is never in a settings file (NEVER_EXPORT).
import { writable, get } from 'svelte/store';
import { safeStorage, onOtherTab } from './safeStorage';

export const OFFICIAL_AUTO_KEY = 'tp:officialModulesAuto';

function readAuto() {
	try {
		return safeStorage.getItem(OFFICIAL_AUTO_KEY) === 'always';
	} catch {
		return false;
	}
}

/** true = "Load official modules when a tool needs them: Always" @type {import('svelte/store').Writable<boolean>} */
export const officialModulesAuto = writable(typeof localStorage === 'undefined' ? false : readAuto());
/** write the row's choice; Ask removes only an Always (a stored 'never', officialOffersOff, stays) @param {boolean} on */
export function storeOfficialAuto(on) {
	try {
		if (on) readAuto() || safeStorage.setItem(OFFICIAL_AUTO_KEY, 'always');
		else if (safeStorage.getItem(OFFICIAL_AUTO_KEY) === 'always') safeStorage.removeItem(OFFICIAL_AUTO_KEY);
	} catch {
		// storage refused: the choice holds for this page
	}
}
officialModulesAuto.subscribe((on) => {
	if (typeof localStorage !== 'undefined') storeOfficialAuto(on);
});
// taken back in another tab: this one asks again too
onOtherTab([OFFICIAL_AUTO_KEY], () => officialModulesAuto.set(readAuto()));

/**
 * Offers switched off on this device: the stored value 'never'. No row writes it (the Modules row is Ask or Always);
 * the e2e helpers set it for every test page, so a suite about something else is never asked, by the person's path
 * or an AI's, and the tool goes on with what is loaded. Choosing Always in Modules replaces it.
 */
export function officialOffersOff() {
	try {
		return safeStorage.getItem(OFFICIAL_AUTO_KEY) === 'never';
	} catch {
		return false;
	}
}

/** ids the person answered "Not now" for on this page */
const declined = new Set();
/** one question at a time per id: a second tool call waits for the first answer @type {Map<string, Promise<OfferResult>>} */
const pending = new Map();

/** test hook: forget the page's "Not now" answers */
export function resetOfficialOffers() {
	declined.clear();
	pending.clear();
}

/**
 * What to do about module `id` right now.
 * - 'ready': it is loaded, use it
 * - 'none': nothing to offer (not listed in this build, switched off by the person, said "Not now", or installed
 *   but not started: a refused copy already told the person why)
 * - 'load': load without a question (the Always row)
 * - 'ask': ask the person
 * @param {{listed: boolean, loaded: boolean, installed: boolean, off: boolean, declined: boolean, auto: boolean}} s
 * @returns {'ready' | 'none' | 'load' | 'ask'}
 */
export function offerStep(s) {
	if (s.loaded) return 'ready';
	if (!s.listed || s.off || s.installed || s.declined) return 'none';
	return s.auto ? 'load' : 'ask';
}

/**
 * The same for a connected AI's tool (showTool.gateOfficialModule asks the person on a toast of its own).
 * - 'ready': loaded, use it
 * - 'none': nothing to do (not listed in this build, a load already failed on this page, or installed and not
 *   started: the person was told why)
 * - 'unofficial': a copy with this id that is NOT the official one is installed (or runs: `checked` false, its
 *   content did not pass the official check): never loaded or switched on for an AI, and never asked about
 * - 'on': the person switched it off on this device: asked every time
 * - 'ask': the first-use question (Allow once / Always for official modules / No)
 * @param {{listed: boolean, loaded: boolean, installed: boolean, official: boolean, off: boolean, failed: boolean, checked?: boolean}} s
 * @returns {'ready' | 'none' | 'unofficial' | 'on' | 'ask'}
 */
export function aiOfferStep(s) {
	if (s.loaded) return s.checked === false && s.listed ? 'unofficial' : 'ready';
	if (!s.listed || s.failed) return 'none';
	if (s.installed && !s.official) return 'unofficial';
	if (s.off) return 'on';
	return s.installed ? 'none' : 'ask';
}

/** the words of an AI's module questions and refusals (owner words B, D, E) */
export const AI_MODULE_WORDS = {
	/** @param {string} app @param {string} name */
	ask: (app, name) => 'Let ' + app + ' load the ' + name + ' module?',
	askSub: 'An official ThePrototype module. It becomes part of the app on this device.',
	once: 'Allow once',
	always: 'Always for official modules',
	no: 'No',
	/** @param {string} app @param {string} name */
	on: (app, name) => 'Let ' + app + ' turn ' + name + ' back on?',
	onSub: 'You switched this module off on this device.',
	turnOn: 'Turn on',
	/** @param {string} name */
	unofficial: (name) => name + ' is not an official module. Only the person can install it, in Modules.',
	saidNo: 'The person said no.'
};

/** @typedef {'ready' | 'loaded' | 'declined' | 'failed' | 'none'} OfferResult */

/**
 * @typedef {object} OfferDeps
 * @property {(id: string) => any} entry the build's table row, or null
 * @property {(id: string) => boolean} loaded
 * @property {(id: string) => boolean} installed
 * @property {(id: string) => boolean} off
 * @property {(id: string) => boolean} official the installed copy came through the official path
 * @property {(id: string) => boolean} checked the RUNNING copy's content passed the official check (userModules.officialModuleIds)
 * @property {() => boolean} auto
 * @property {() => boolean} [never] offers are switched off on this device (officialOffersOff)
 * @property {(opts: {title: string, message: string, confirmLabel: string, cancelLabel: string}) => Promise<boolean>} confirm
 * @property {(id: string, onStatus: (kind: string, text: string, detail?: string) => void) => Promise<boolean>} install
 * @property {(text: string) => void} toast
 */

/** @param {number} bytes */
export function sizeWords(bytes) {
	const mb = bytes / (1024 * 1024);
	return mb >= 0.1 ? mb.toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

/** the question's words (words A) @param {{name: string, bytes?: number, license?: string}} entry @param {string} need e.g. 'Booleans need it.' */
export function offerWords(entry, need) {
	const size = Number(entry.bytes) > 0 ? ' (' + sizeWords(Number(entry.bytes)) + ')' : '';
	const licence = entry.license ? ' Licence: ' + entry.license + '.' : '';
	return {
		title: 'Load the ' + entry.name + ' module?',
		message: need + ' It is an official ThePrototype module, downloaded once' + size + '.' + licence,
		confirmLabel: 'Load',
		cancelLabel: 'Not now'
	};
}

/**
 * Offer the official module `id` to the person for a tool that needs it; resolves when the module is usable or the
 * tool should go on without it. Never throws.
 * @param {string} id @param {{need: string, license?: string, bytes?: number}} about @param {OfferDeps} deps
 * @returns {Promise<OfferResult>}
 */
export function offerOfficialModule(id, about, deps) {
	const running = pending.get(id);
	if (running) return running;
	const run = offer(id, about, deps).catch((error) => {
		console.log('official module offer failed', error);
		return /** @type {OfferResult} */ ('failed');
	});
	pending.set(id, run);
	const clear = () => {
		if (pending.get(id) === run) pending.delete(id);
	};
	run.then(clear, clear);
	return run;
}

/** @param {string} id @param {{need: string, license?: string, bytes?: number}} about @param {OfferDeps} deps @returns {Promise<OfferResult>} */
async function offer(id, about, deps) {
	const entry = deps.entry(id);
	const step = offerStep({
		listed: !!entry,
		loaded: deps.loaded(id),
		installed: deps.installed(id),
		off: deps.off(id),
		declined: declined.has(id) || (!deps.auto() && !!deps.never?.()),
		auto: deps.auto()
	});
	if (step === 'ready') return 'ready';
	if (step === 'none') return 'none';
	const name = String(entry.name || id);
	if (step === 'ask') {
		const yes = await deps.confirm(offerWords({ name, bytes: entry.bytes ?? about.bytes, license: entry.license ?? about.license }, about.need));
		if (!yes) {
			declined.add(id);
			return 'declined';
		}
		// the person may have loaded or switched it off in Modules while the question was open
		if (deps.loaded(id)) return 'ready';
	}
	let why = '';
	const ok = await deps.install(id, (kind, text, detail) => {
		if (kind === 'error') why = detail || text;
	});
	if (ok && deps.loaded(id)) return 'loaded';
	// a failed load is not asked again on this page: the tool goes on with what the app has
	declined.add(id);
	deps.toast(why || name + ' could not be loaded');
	return 'failed';
}

/** the app's own wiring (kept out of the import graph until a tool asks) @returns {Promise<OfferDeps>} */
export async function appOfferDeps() {
	const [integrity, user, sdk, dialog, app] = await Promise.all([
		import('./moduleIntegrity'),
		import('./userModules'),
		import('./moduleSDK'),
		import('./confirmDialog'),
		import('../stores/appStore')
	]);
	// the stored modules are read at boot: wait for that (bounded) before saying what is installed
	try {
		await Promise.race([user.userModulesRestored(), new Promise((r) => setTimeout(r, 8000))]);
	} catch {
		// no storage: nothing was restored
	}
	return {
		entry: (id) => integrity.officialEntry(id),
		loaded: (id) => sdk.isModuleLoaded(id),
		installed: (id) => get(user.userModules).some((m) => m.id === id),
		official: (id) => get(user.userModules).some((m) => m.id === id && m.official === true),
		checked: (id) => get(user.officialModuleIds).includes(id),
		off: (id) => get(sdk.disabledModules).includes(id),
		auto: () => get(officialModulesAuto),
		never: officialOffersOff,
		confirm: (opts) => dialog.showConfirm(opts),
		install: (id, onStatus) => user.installOfficial(id, { onStatus: /** @type {any} */ (onStatus) }),
		toast: (text) => app.showToast(text)
	};
}
