// @ts-nocheck
// a post effects document received from the room: every change that can be seen keeps to the flash limit, the newest lands
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { get } from 'svelte/store';
import { applyRemoteScenePost, postStackFor, scenePostRestore, scenePostStates, setScenePostEnabled, registerPostEffect, POST_SCENE_KEY } from '../../src/lib/scenePost';
import { flashGuard, FLASHES_PER_SECOND } from '../../src/lib/storm/flashGuard.js';
import { flashPref } from '../../src/lib/motion';

registerPostEffect('testgrade', { label: 'Test grade' });
let stamp = 0;
const doc = (level, more = {}) => ({ type: 'scenepost', enabled: true, effects: [{ id: 'g', kind: 'testgrade', enabled: true, params: { level } }], changedAt: (stamp += 10), ...more });
const level = (key = POST_SCENE_KEY) => postStackFor(key).effects[0]?.params.level;

describe('a post effects document from the room', () => {
	beforeEach(() => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance', 'Date'] });
		flashPref.set('standard');
		scenePostRestore({});
		vi.advanceTimersByTime(5000);
		flashGuard.reset();
		stamp = Math.max(Date.now(), postStackFor(POST_SCENE_KEY).changedAt) + 1000; // a restore stamps past what was here
	});
	afterEach(() => {
		vi.advanceTimersByTime(5000); // nothing waits on into the next row (its timer would be lost with the fake clock)
		vi.useRealTimers();
	});

	it('the normalizer keeps the test effect', () => {
		applyRemoteScenePost(doc(0.25));
		expect(level()).toBe(0.25);
	});
	it('alternating two looks shows at most two changes in any second, and ends on the last one sent', () => {
		const changes = [];
		let last = level();
		const note = () => {
			if (level() !== last) changes.push(performance.now());
			last = level();
		};
		for (let i = 0; i < 300; i++) {
			applyRemoteScenePost(doc(i % 2 ? 1 : 0));
			note();
			vi.advanceTimersByTime(10);
			note();
		}
		for (let i = 0; i < 400; i++) {
			vi.advanceTimersByTime(10);
			note();
		}
		expect(level()).toBe(1);
		expect(changes.length).toBeGreaterThan(2);
		for (const t of changes) expect(changes.filter((u) => u >= t && u - t < 1000).length).toBeLessThanOrEqual(FLASHES_PER_SECOND);
	});
	it('small steps and other documents share the one limit', () => {
		// a camera document that is new here is taken at once (a joiner gets them all); after that it is in the line
		for (let k = 0; k < 40; k++) applyRemoteScenePost(doc(0.5, { key: 'cam-new-' + k }));
		expect(level('cam-new-39')).toBe(0.5);
		applyRemoteScenePost(doc(0.5, { key: 'cam-a' }));
		applyRemoteScenePost(doc(0.5, { key: 'cam-b' }));
		let shown = 0;
		for (let i = 0; i < 100; i++) {
			const key = i % 2 ? 'cam-a' : 'cam-b';
			const before = level(key);
			applyRemoteScenePost(doc(0.5 + (i % 4) * 0.001, { key }));
			if (level(key) !== before) shown++;
			vi.advanceTimersByTime(5);
		}
		expect(shown).toBeLessThanOrEqual(FLASHES_PER_SECOND + 1);
		vi.advanceTimersByTime(6000);
		expect(level('cam-a')).toBe(0.503);
		expect(level('cam-b')).toBe(0.502);
	});
	it('with reduced flashing, one change in two seconds', () => {
		flashPref.set('reduce');
		const changes = [];
		let last = level();
		const note = () => {
			if (level() !== last) changes.push(performance.now());
			last = level();
		};
		for (let i = 0; i < 500; i++) {
			if (i < 300) applyRemoteScenePost(doc(i % 2 ? 1 : 0));
			note(); // at the time of the change, also when it was made by the call and not by the clock
			vi.advanceTimersByTime(10);
			note();
		}
		expect(changes.length).toBeGreaterThan(1);
		for (let i = 1; i < changes.length; i++) expect(changes[i] - changes[i - 1]).toBeGreaterThanOrEqual(2000);
	});
	it('a document with no effects before and after is not held back; switching one off and on is a change like any other', () => {
		for (let i = 0; i < 20; i++) {
			const before = postStackFor(POST_SCENE_KEY).changedAt;
			applyRemoteScenePost({ type: 'scenepost', enabled: i % 2 === 0, effects: [], changedAt: (stamp += 10) });
			expect(postStackFor(POST_SCENE_KEY).changedAt).not.toBe(before);
		}
		// a device's look override can draw a document that is switched off
		let shown = 0;
		for (let i = 0; i < 100; i++) {
			const before = level();
			applyRemoteScenePost(doc(i % 2, { enabled: false }));
			if (level() !== before) shown++;
			vi.advanceTimersByTime(5);
		}
		expect(shown).toBeLessThanOrEqual(FLASHES_PER_SECOND + 1);
	});
	it('the scene document goes first, and a document sent again keeps its place in the line', () => {
		for (const key of ['cam-a', 'cam-b', 'cam-c']) applyRemoteScenePost(doc(0.5, { key }));
		applyRemoteScenePost(doc(0.1));
		applyRemoteScenePost(doc(0.2)); // the two changes of this second are used
		for (const key of ['cam-a', 'cam-b', 'cam-c']) applyRemoteScenePost(doc(0.6, { key }));
		applyRemoteScenePost(doc(0.9));
		for (let i = 0; i < 300; i++) {
			applyRemoteScenePost(doc(0.6 + (i % 2) / 10, { key: 'cam-a' })); // sent again and again
			vi.advanceTimersByTime(10);
			if (i === 110) expect(level()).toBe(0.9); // first in the next second
		}
		expect(level('cam-b')).toBe(0.6);
		expect(level('cam-c')).toBe(0.6);
	});
	it('a restore is stamped past a stamp that lies ahead of the clock', () => {
		applyRemoteScenePost({ ...doc(0.4), changedAt: Date.now() + 3_600_000 });
		const ahead = postStackFor(POST_SCENE_KEY).changedAt;
		scenePostRestore({ enabled: true, effects: [] });
		vi.advanceTimersByTime(3000); // a restore that changes what is drawn takes its turn in the line
		expect(postStackFor(POST_SCENE_KEY).changedAt).toBeGreaterThan(ahead);
	});
	it('a change made here answers the one that waits, and a joiner hears the newest', () => {
		applyRemoteScenePost(doc(0));
		applyRemoteScenePost(doc(1));
		applyRemoteScenePost(doc(0.3));
		applyRemoteScenePost(doc(0.6)); // waits, with the newest stamp
		expect(level()).toBe(1);
		expect(scenePostStates().find((s) => !s.key).effects[0].params.level).toBe(0.6);
		applyRemoteScenePost({ ...doc(0.7), changedAt: stamp - 15 }); // older than the one that waits
		expect(scenePostStates().find((s) => !s.key).effects[0].params.level).toBe(0.6);
		setScenePostEnabled(false);
		expect(postStackFor(POST_SCENE_KEY).changedAt).toBeGreaterThan(stamp - 10);
		vi.advanceTimersByTime(3000);
		expect(postStackFor(POST_SCENE_KEY).enabled).toBe(false);
		expect(level()).toBe(1);
	});
	it('a value that cannot be compared is never the same as before', () => {
		const odd = (v) => applyRemoteScenePost({ ...doc(0.5), effects: [{ id: 'g', kind: 'testgrade', params: { level: 0.5, odd: v } }] });
		let shown = 0;
		for (let i = 0; i < 60; i++) {
			const before = postStackFor(POST_SCENE_KEY).changedAt;
			odd([NaN, Infinity, -0, new ArrayBuffer(4), new Uint8Array([i]), new Date(i)][i % 6]);
			if (postStackFor(POST_SCENE_KEY).changedAt !== before) shown++;
			vi.advanceTimersByTime(5);
		}
		expect(shown).toBeLessThanOrEqual(FLASHES_PER_SECOND);
	});
	it('a stamp far ahead of the session clock is not taken', () => {
		const day = 24 * 60 * 60_000;
		for (const bad of [2 ** 53, Infinity, 2 ** 52 - 1, Date.now() + day + 60_000]) applyRemoteScenePost({ ...doc(0.9), changedAt: bad });
		vi.advanceTimersByTime(3000);
		expect(level()).toBeUndefined();
	});
});
