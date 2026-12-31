// @ts-nocheck: plain fixtures; the code under test is typed
// prepare-at-once: "Preparing light" while a change of the lights waits longer than a second.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { lightsChange, ARRIVAL_MS } from '../../src/lib/render/lightArrival.js';
import { NOTE_AFTER_MS } from '../../src/lib/render/lightNote.js';
import { isLocked, isVRMode } from '../../src/stores/sceneStore';
import { recordingState, IDLE_RECORDING } from '../../src/lib/recording/recordingStores.js';

let body, below, pillShown;
const box = () => {
	const kids = [];
	return { kids, append: (x) => (kids.push(x), (x.remove = () => void kids.splice(kids.indexOf(x), 1))) };
};
const lines = () => [...body.kids, ...below.kids];
/** a preparation that ends when the test says so */
let ends;
const scene = {};
const over = {
	scene: () => scene,
	mode: () => 'on',
	noHold: () => false,
	cinematic: async () => ({ prepareLights: () => ({ lights: [], drop() {}, done: new Promise((r) => ends.push(r)) }) })
};
const change = (more = {}) => ({ open() {}, here: () => true, taken: () => true, end() {}, ...more });
const ask = (c = change()) => lightsChange(c, over);
const pass = (ms) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
	vi.useFakeTimers();
	[body, below, pillShown, ends] = [box(), box(), true, []];
	vi.stubGlobal('document', {
		body,
		querySelector: () => ({ getClientRects: () => (pillShown ? [1] : []), querySelector: () => below }),
		createElement: () => ({ style: {}, attrs: {}, setAttribute(k, v) { this.attrs[k] = v; } })
	});
});
afterEach(async () => {
	ends.forEach((f) => f());
	await pass(ARRIVAL_MS * 3);
	isLocked.set(false);
	isVRMode.set(false);
	recordingState.set({ ...IDLE_RECORDING });
	vi.unstubAllGlobals();
	vi.useRealTimers();
});

describe('Preparing light', () => {
	it('comes after a second, under the Preview pill, and goes with the change', async () => {
		void ask();
		await pass(NOTE_AFTER_MS - 50);
		expect(lines()).toEqual([]);
		await pass(100);
		expect(below.kids.map((l) => [l.textContent, l.attrs.role])).toEqual([['Preparing light', 'status']]);
		ends.shift()();
		await pass(1);
		expect(lines()).toEqual([]);
	});
	it('a quick change shows nothing', async () => {
		void ask();
		await pass(500);
		ends.shift()();
		await pass(3000);
		expect(lines()).toEqual([]);
	});
	it('two changes, one after the other: one line, until both are in', async () => {
		void ask();
		await pass(600);
		void ask();
		await pass(600);
		expect(lines().length).toBe(1);
		ends.shift()();
		await pass(1);
		expect(lines().length).toBe(1);
		ends.shift()();
		await pass(1);
		expect(lines()).toEqual([]);
	});
	it('goes at the limit, and when something throws', async () => {
		void ask();
		await pass(ARRIVAL_MS - 100);
		expect(lines().length).toBe(1);
		await pass(200);
		expect(lines()).toEqual([]);
		over.scene = () => {
			throw new Error('x');
		};
		void ask(); // (never rejects)
		await pass(1500);
		over.scene = () => scene;
		expect(lines()).toEqual([]);
	});
	it('no pill to stand under (a phone, or hidden): the same corner of the page', async () => {
		pillShown = false;
		void ask();
		await pass(1100);
		expect([body.kids.length, below.kids.length]).toEqual([1, 0]);
		expect(body.kids[0].style.cssText).toContain('position:fixed');
	});
	it('not in Play, in VR or in a recording; back when that ends', async () => {
		isLocked.set(true);
		void ask();
		await pass(1100);
		expect(lines()).toEqual([]);
		isLocked.set(false);
		expect(lines().length).toBe(1);
		isVRMode.set(true);
		expect(lines()).toEqual([]);
		isVRMode.set(false);
		recordingState.set({ ...IDLE_RECORDING, status: 'recording' });
		expect(lines()).toEqual([]);
	});
});
