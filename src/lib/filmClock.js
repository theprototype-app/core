// THE FILM'S CLOCK. A frame-exact export (recording/offlineRender.js) draws each picture at least twice and waits for
// the encoder, so whatever moves by the device's clock gets a random piece of time per picture and jerks in the file.
// What is simulated or drawn by time reads it here instead: while a film is made the clock stands still between its
// pictures and goes on by exactly one picture's length with the next; at any other time it is the clock it was given.
// It goes on from the moment the export began, so nothing jumps there. When the film ends the live clock is back, which
// can be a step in either direction: a reader takes a step back for no time at all.
// Never for a stamp: only for what this screen shows. A LEAF (sessionClock only), so anything may import it.
import { sessionNow } from './sessionClock';

/** @type {null | { seconds: () => number, ms: number, wall: number }} */
let film = null;
let films = 0;

/** @param {(() => number) | null | undefined} seconds the second of the film it draws now; under 0 while the scene settles before the first picture */
export function runFilmClock(seconds) {
	film = null;
	if (!seconds) return;
	films++;
	const at = seconds() * 1000;
	film = { seconds, ms: performance.now() - at, wall: sessionNow() - at };
}
/** which film of this page is being made, 0 for none */
export const filming = () => (film ? films : 0);
/** this device's own clock (ms) @param {number} [live] */
export const filmMs = (live = performance.now()) => (film ? film.ms + film.seconds() * 1000 : live);
/** the session's clock (ms) */
export const filmWall = () => (film ? film.wall + film.seconds() * 1000 : sessionNow());
/** the clock effects run on: seconds of the session's day, or of this page while they are not synced @param {number} live @param {boolean} [synced] */
export const filmSeconds = (live, synced = true) => (!film ? live : synced ? (filmWall() % 86400000) / 1000 : filmMs() / 1000);
