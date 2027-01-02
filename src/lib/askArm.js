// A question a connected app can time (its call makes the toast appear) must not be answerable by a click the
// person had already started somewhere else. The asking side marks its buttons here; the toast row
// (Toasts.svelte) keeps a marked button disabled until its wait is over and takes only a real press. The
// history bell's copies and the functions themselves are unchanged. A leaf: no imports.

/** how long an armed question's toast buttons wait on screen before they answer */
export const ASK_ARM_MS = 700;

/** which armActions call an entry came from: a button handed from one question to the next tells them apart by it */
let armCalls = 0;

/**
 * Mark an ask's buttons as armed-after-a-wait.
 * @template {{label: string, action: () => void}} T @param {T[]} actions @returns {(T & {armAt: number, armId: number})[]}
 */
export function armActions(actions) {
	const armAt = performance.now() + ASK_ARM_MS;
	const armId = ++armCalls;
	return actions.map((a) => ({ ...a, armAt, armId }));
}

/**
 * Mark one card another party can time (a join request): its approve buttons wait like an ask's buttons.
 * @template {object} T @param {T} card @returns {T & {armAt: number}}
 */
export function armCard(card) {
	return Object.assign(card, { armAt: performance.now() + ASK_ARM_MS });
}

/** Has a marked entry's wait passed? For answers that come without a press on a drawn button (pad, keys, VR ray). @param {any} entry */
export function armPassed(entry) {
	return !entry || typeof entry.armAt !== 'number' || performance.now() >= entry.armAt;
}

/** a panel that shows ONE ask at a time (the VR card): which ask it shows and from when a yes counts */
let shown = { key: /** @type {string | null} */ (null), at: Infinity };
/** the panel now shows this ask (null: nothing, or the panel is hidden); the same ask keeps its wait @param {string | null} key */
export function noteShown(key) {
	if (key === shown.key) return;
	shown = { key, at: key === null ? Infinity : performance.now() + ASK_ARM_MS };
}
/** when each controller's press began (its slot): set at selectstart, cleared at selectend @type {Map<number, number>} */
const pressBegan = new Map();
/** the controller whose `select` is being handled right now, or null (a stick press, a key, a direct call) */
let answering = /** @type {number | null} */ (null);
/** a controller's trigger or pinch went down @param {number} slot */
export function notePressStart(slot) {
	pressBegan.set(slot, performance.now());
}
/** ...and was let go @param {number} slot */
export function notePressEnd(slot) {
	pressBegan.delete(slot);
}
/** the `select` of this controller is being handled (null: done). A headset sends it when the press is let go. @param {number | null} slot */
export function answeringPress(slot) {
	answering = slot;
}
/** when the press that answers now began; an answer with no open press began now */
function pressBeganAt() {
	const began = answering === null ? undefined : pressBegan.get(answering);
	return began ?? performance.now();
}
/** is this the ask the panel shows, and did the answering press begin after its wait? @param {string} key */
export function shownArmed(key) {
	return shown.key === key && pressBeganAt() >= shown.at;
}
/** armPassed for an answer by a controller press: the press must have begun after the entry's wait @param {any} entry */
export function pressArmed(entry) {
	return !entry || typeof entry.armAt !== 'number' || pressBeganAt() >= entry.armAt;
}
/** what the suites read: the ask on show and how long until a yes counts (ms, 0 or less = it counts) */
export function shownDebug() {
	return { key: shown.key, waitLeft: shown.at - performance.now() };
}

/** each armed button on screen: the time from which a press counts (never earlier than its entry's armAt) @type {WeakMap<object, number>} */
const armedNodes = new WeakMap();
/** where each armed button was when its wait began, and how to start the wait again @type {WeakMap<object, {x: number, y: number, restart: () => void, apply: () => void}>} */
const armedPlace = new WeakMap();
/** a button that moved further than this since its wait ended is a new target: it waits again */
const MOVED_PX = 6;
/** the wait after the person's own layout change inside a card */
const ARM_SETTLE_MS = 300;
/** how often a ready button's place is read where there are no frames */
const ARM_WATCH_MS = 150;
const placeOf = (/** @type {any} */ node) => {
	try {
		const r = node?.getBoundingClientRect?.();
		return r && Number.isFinite(r.left) && Number.isFinite(r.top) ? { x: r.left, y: r.top } : null;
	} catch {
		return null;
	}
};

/**
 * Svelte action for a button that draws an ask's entry, wherever it is drawn (toast row, history bell, drawer).
 * An armed entry's button is disabled until the entry's wait is over AND the button itself has been in view for
 * ASK_ARM_MS: the wait starts again when the button comes into view (a hidden stack, a hidden tab). An entry
 * without armAt is left alone.
 * @param {any} node @param {any} entry
 */
export function armWait(node, entry) {
	/** @type {any} */
	let t = 0;
	/** which watch of the button's place is the live one */
	let watch = 0;
	let e = entry;
	let inView = true;
	const isArmed = () => typeof e?.armAt === 'number';
	const apply = () => {
		clearTimeout(t);
		const mine = ++watch;
		if (!isArmed()) {
			armedNodes.delete(node);
			armedPlace.delete(node);
			if (node.dataset) delete node.dataset.armed;
			return;
		}
		const at = armedNodes.get(node) ?? Infinity;
		const left = at - performance.now();
		// data-arm-hold: the button is off for a reason of its own (a full session), the end of the wait must not turn it on.
		// data-arm-soft: never drawn off (keys and the pad must find it to focus); its press is refused all the same
		if (!node.hasAttribute?.('data-arm-soft')) node.disabled = left > 0 || node.hasAttribute?.('data-arm-hold') === true;
		if (node.dataset) node.dataset.armed = left > 0 ? 'wait' : 'ready'; // for tests: which buttons wait, and when one is ready
		// the place is recorded when a wait begins and stays until the next one: neither a redraw nor the end of the
		// wait may take the button's new place as its own
		const old = armedPlace.get(node);
		const p = old ? { x: old.x, y: old.y } : placeOf(node);
		if (p) {
			armedPlace.set(node, { ...p, restart, apply });
			// a button that slides (a row above it came or went), waiting or ready, waits again where it now is, so
			// the wait is over by the time the person has aimed at it; pressAllowed still checks the place at the
			// press. Read each frame: a press can follow a slide within a few frames
			const look = () => {
				if (mine !== watch) return;
				const is = placeOf(node);
				if (is && (Math.abs(is.x - p.x) > MOVED_PX || Math.abs(is.y - p.y) > MOVED_PX)) return restart();
				if (typeof requestAnimationFrame === 'function') requestAnimationFrame(look);
				else setTimeout(look, ARM_WATCH_MS);
			};
			look();
		}
		if (left > 0 && left !== Infinity) t = setTimeout(apply, left + 20);
	};
	/** the wait starts now (first draw, back in view) */
	const restart = () => {
		if (isArmed()) armedNodes.set(node, inView ? Math.max(e.armAt, performance.now() + ASK_ARM_MS) : Infinity);
		armedPlace.delete(node);
		apply();
	};
	restart();
	/** @type {any} */
	let io = null;
	if (typeof IntersectionObserver === 'function') {
		io = new IntersectionObserver((rows) => {
			const now = rows[rows.length - 1]?.isIntersecting !== false;
			if (now === inView) return;
			inView = now;
			restart();
		});
		io.observe(node);
	}
	const onVisible = () => {
		if (typeof document !== 'undefined' && document.visibilityState === 'visible') restart();
	};
	if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVisible);
	return {
		/** @param {any} next */
		update(next) {
			const was = e;
			e = next;
			if (!isArmed()) {
				if (typeof was?.armAt === 'number') node.disabled = node.hasAttribute?.('data-arm-hold') === true;
				return apply();
			}
			// the same question redrawn keeps its wait; any other one waits again (a list without keys hands this
			// button to the next card when the one above it is answered)
			if (typeof was?.armAt !== 'number' || e.armAt !== was.armAt || e.armId !== was.armId || e.peerId !== was.peerId) restart();
			else apply();
		},
		destroy() {
			clearTimeout(t);
			watch++;
			io?.disconnect();
			if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVisible);
			armedNodes.delete(node);
			armedPlace.delete(node);
		}
	};
}

/**
 * The person changed the layout inside a card themselves (opened the text a question is about): its buttons whose
 * wait is over take their new place after a short wait, not the whole one. @param {any} root the card
 */
export function armSettled(root) {
	for (const b of root?.querySelectorAll?.('button') ?? []) {
		const was = armedPlace.get(b);
		if (!was || performance.now() < (armedNodes.get(b) ?? Infinity)) continue; // a running wait is never cut short
		// a short wait, not none: something else may have moved the card in the same frame
		armedNodes.set(b, performance.now() + ARM_SETTLE_MS);
		armedPlace.delete(b);
		was.apply();
	}
}

/**
 * May this press run the entry? An armed entry needs a real event, its wait over, and (when its button is drawn
 * through armWait) that button's own wait over with the button still where it was when the wait ended.
 * @param {any} entry @param {any} event
 */
export function pressAllowed(entry, event) {
	if (!entry || typeof entry.armAt !== 'number') return true;
	if (!event || event.isTrusted !== true) return false;
	const now = performance.now();
	const node = event.currentTarget;
	const own = node && typeof node === 'object' ? armedNodes.get(node) : undefined;
	if (now < entry.armAt || (own !== undefined && now < own)) return false;
	// the button slid to another place after its wait (a row above it came or went): this press was aimed at
	// whatever was there before, so it does not count and the wait runs again where the button is now
	const was = node && typeof node === 'object' ? armedPlace.get(node) : undefined;
	const is = was ? placeOf(node) : null;
	if (was && is && (Math.abs(is.x - was.x) > MOVED_PX || Math.abs(is.y - was.y) > MOVED_PX)) {
		was.restart();
		return false;
	}
	return true;
}
