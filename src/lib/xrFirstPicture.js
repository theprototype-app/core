// NO SESSION WITHOUT A PICTURE. Every headset session this page gets, whichever way it came, has to show a picture soon; one that does
// not is ended and the page says so, so nobody sits in a black headset that only a reload helps.
import { showToast } from '../stores/appStore';
import { noteAsked } from './xrEntry.js';

/** how long a visible session may stay without a picture */
export const PICTURE_MS = 8000;
const TICK = 500;

/** sessions waiting for their first picture @type {Map<any, any>} */
const waiting = new Map();

/** @param {any} session */
export function pictureSeen(session) {
	clearInterval(waiting.get(session));
	waiting.delete(session);
}

/**
 * Counted in ticks, not by the clock: a long program build blocks the page and is one tick. A session the headset hides (a question over
 * it, the headset not on yet) counts a quarter.
 * @param {any} session
 */
export function expectPicture(session) {
	if (!session?.end || waiting.has(session)) return;
	let waited = 0;
	waiting.set(
		session,
		setInterval(() => {
			waited += session.visibilityState === 'hidden' ? TICK / 4 : TICK;
			if (waited < PICTURE_MS) return;
			pictureSeen(session);
			Promise.resolve(session.end()).catch(() => {});
			showToast('VR did not start. Press Enter VR to try again.');
		}, TICK)
	);
	session.addEventListener?.('end', () => pictureSeen(session));
}

/**
 * The app holds the session now: a frame of the headset's own loop with something drawn since the one before is the picture.
 * @param {any} session @param {() => number} drawnFrames the renderer's frame count
 */
export function awaitPicture(session, drawnFrames) {
	let before = -1;
	const look = () => {
		if (!waiting.has(session)) return;
		if (before >= 0 && drawnFrames() > before) return pictureSeen(session);
		before = drawnFrames();
		session.requestAnimationFrame(look);
	};
	session.requestAnimationFrame?.(look);
}

/** Watch every session asked for on this page. @returns {() => void} */
export function watchSessions() {
	const xr = /** @type {any} */ (typeof navigator !== 'undefined' ? navigator : null)?.xr;
	if (typeof xr?.requestSession !== 'function') return () => {};
	const original = xr.requestSession;
	xr.requestSession = function (/** @type {any[]} */ ...args) {
		const promise = original.apply(xr, args);
		Promise.resolve(promise).then(
			(session) => {
				noteAsked(session, args[1]);
				expectPicture(session);
			},
			() => {}
		);
		return promise;
	};
	return () => {
		xr.requestSession = original;
	};
}
