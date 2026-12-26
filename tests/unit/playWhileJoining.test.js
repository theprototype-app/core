// @ts-nocheck
// A guest who presses Play before the host's scene has arrived: the press is kept, and Play starts with the scene in.
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { get } from 'svelte/store';

globalThis.$state = Object.assign((v) => v, { raw: (v) => v });
globalThis.$derived = Object.assign((v) => v, { by: (f) => f() });
globalThis.$effect = Object.assign(() => {}, { root: (f) => f() });
vi.mock('$app/navigation', () => ({ goto: () => {}, pushState() {}, replaceState() {}, afterNavigate() {}, beforeNavigate() {} }));
const { requestPlay } = await import('../../src/lib/playMode.js');
const { isLocked } = await import('../../src/stores/sceneStore');
const { loading } = await import('../../src/stores/appStore');
const { sessionHost, noteSnapshotAsked, noteSnapshotAnswered } = await import('../../src/lib/connectionState.js');

beforeEach(() => {
	vi.useFakeTimers();
	isLocked.set(null);
	loading.set([]);
	sessionHost.set('host');
});
afterEach(() => {
	noteSnapshotAnswered('host');
	noteSnapshotAnswered('guest');
	vi.runOnlyPendingTimers();
	vi.useRealTimers();
});

it('plays at once when nothing is on its way', () => {
	requestPlay();
	expect(get(isLocked)).toBe(true);
});
it('waits from the ask to the last object', () => {
	noteSnapshotAsked('host');
	requestPlay();
	requestPlay(); // a second press is the same press
	expect(get(isLocked)).toBe(null);
	vi.advanceTimersByTime(400);
	noteSnapshotAnswered('host');
	loading.set(['a', 'b']);
	vi.advanceTimersByTime(30000);
	expect(get(isLocked)).toBe(null);
	loading.set([]);
	vi.advanceTimersByTime(200);
	expect(get(isLocked)).toBe(true);
});
it('a host that never answers does not hold the press for ever', () => {
	noteSnapshotAsked('host');
	requestPlay();
	vi.advanceTimersByTime(8200);
	expect(get(isLocked)).toBe(true);
});
it('a scene that never finishes: a second press starts with what is here', () => {
	loading.set(['a', 'b']);
	requestPlay();
	vi.advanceTimersByTime(20000);
	expect(get(isLocked)).toBe(null);
	requestPlay();
	expect(get(isLocked)).toBe(true);
	isLocked.set(null);
	loading.set([]);
	vi.advanceTimersByTime(1000);
	expect(get(isLocked)).toBe(null); // the first press is spent
});
it('leaving the session drops the waiting press', () => {
	loading.set(['a']);
	requestPlay();
	sessionHost.set(null);
	loading.set([]);
	vi.advanceTimersByTime(1000);
	expect(get(isLocked)).toBe(null);
	requestPlay();
	expect(get(isLocked)).toBe(true);
});
it('the host itself does not wait for a guest it asked', () => {
	sessionHost.set('me');
	noteSnapshotAsked('guest');
	requestPlay();
	expect(get(isLocked)).toBe(true);
});
