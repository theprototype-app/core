// @ts-nocheck: test fixtures read as plain data
// Play, headless: the flow runtime, the physics and the play state of the app on a clock the test turns by hand.
import { memoryStore } from './store.js';
import { vi } from 'vitest';
import * as THREE from 'three';

const noop = () => {};
const store = new Map();
globalThis.localStorage ??= { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, String(v)), removeItem: (k) => void store.delete(k), clear: () => store.clear(), key: (i) => [...store.keys()][i] ?? null, get length() { return store.size; } };
globalThis.requestAnimationFrame ??= (f) => setTimeout(() => f(performance.now()), 16); // the fake clock takes both over
globalThis.cancelAnimationFrame ??= clearTimeout;
/** the browser's window, as far as Play asks for it */
const realFetch = globalThis.fetch;
const SILENCE = new Uint8Array(Buffer.concat([Buffer.from('RIFF'), Buffer.from([44, 0, 0, 0]), Buffer.from('WAVEfmt '), Buffer.from([16, 0, 0, 0, 1, 0, 1, 0, 64, 31, 0, 0, 64, 31, 0, 0, 1, 0, 8, 0]), Buffer.from('data'), Buffer.from([8, 0, 0, 0, 128, 128, 128, 128, 128, 128, 128, 128])]));
vi.mock('../../../src/components/menu/AgentPanels.svelte', () => ({ default: {} }));
// a canvas that holds a size and gives empty pixels: enough for code that makes a picture and never looks at it
const DOT = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const pixels = (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
const canvas = () => {
	const c = { width: 300, height: 150, style: {}, nodeName: 'CANVAS', toDataURL: () => DOT, toBlob: (f) => queueMicrotask(() => f(new Blob([Buffer.from(DOT.split(',')[1], 'base64')], { type: 'image/png' }))), addEventListener: noop, removeEventListener: noop };
	const known = { canvas: c, getImageData: (_x, _y, w, h) => pixels(w, h), createImageData: pixels, measureText: (t) => ({ width: String(t).length * 8 }), createLinearGradient: () => ({ addColorStop: noop }), createRadialGradient: () => ({ addColorStop: noop }) };
	c.getContext = (kind) => (kind === '2d' ? new Proxy(known, { get: (o, k) => (k in o ? o[k] : noop), set: (o, k, v) => ((o[k] = v), true) }) : null);
	return c;
};
globalThis.indexedDB ??= memoryStore();
globalThis.ProgressEvent ??= class { constructor(type, o) { Object.assign(this, { type }, o); } };
// no test here reaches the network: an address answers with a short silent sound, a file of the repo with its bytes
globalThis.fetch = async (at) => {
	const url = String(at?.url ?? at);
	if (/^(data|blob):/.test(url)) return realFetch(at);
	return /\.(mp3|wav|ogg)$/.test(url) ? new Response(SILENCE.slice(), { status: 200, headers: { 'content-type': 'audio/wav' } }) : new Response('not here', { status: 404 });
};
// a picture loads the moment it gets an address
const picture = () => { const on = {}; return { width: 1, height: 1, naturalWidth: 1, naturalHeight: 1, complete: true, nodeName: 'IMG', style: {}, addEventListener: (t, f) => (on[t] = f), removeEventListener: noop, decode: async () => {}, set src(v) { this.at = v; queueMicrotask(() => { this.onload?.({ target: this }); on.load?.call(this, { target: this }); }); }, get src() { return this.at ?? ''; } }; };
// a page element nobody looks at: it keeps what is set on it, and any call on it does nothing
const element = (own = {}) => {
	const o = { nodeType: 1, style: null, classList: null, dataset: {}, childNodes: [], children: [], ...own };
	const soft = (k) => new Proxy(k, { get: (t, n) => (n in t ? t[n] : noop) });
	o.style ??= soft({});
	o.classList ??= soft({ contains: () => false });
	return new Proxy(o, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' && /^(add|remove|append|insert|replace|set|click|focus|blur|toggle|dispatch|scroll|contains|matches)/.test(k) ? noop : k === 'querySelectorAll' || k === 'getElementsByTagName' ? () => [] : /^(querySelector|closest|getElementById|getAttribute)$/.test(String(k)) ? () => null : k === 'getBoundingClientRect' ? () => ({ x: 0, y: 0, left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }) : undefined) });
};
const pngBlob = () => new Blob([Buffer.from(DOT.split(',')[1], 'base64')], { type: 'image/png' });
export const usePage = () => {
	const make = (n) => (n === 'canvas' ? canvas() : n === 'img' ? picture() : element({ nodeName: String(n).toUpperCase() }));
	globalThis.document ??= element({ createElement: make, createElementNS: (_n, n) => make(n), createTextNode: () => element(), createDocumentFragment: () => element(), visibilityState: 'visible', hidden: false, body: element(), head: element(), documentElement: element(), activeElement: null });
	globalThis.ImageData ??= class { constructor(a, b, c) { return typeof a === 'number' ? pixels(a, b) : { data: a, width: b, height: c ?? a.length / 4 / b }; } };
	globalThis.Image ??= function () { return picture(); };
	globalThis.OffscreenCanvas ??= class { constructor(w, h) { return Object.assign(canvas(), { width: w, height: h, convertToBlob: async () => pngBlob() }); } };
	globalThis.createImageBitmap ??= async () => ({ width: 1, height: 1, close: noop });
	globalThis.getComputedStyle ??= () => ({ getPropertyValue: () => '' });
};
for (const [k, v] of Object.entries({ addEventListener: noop, removeEventListener: noop, dispatchEvent: () => true, matchMedia: () => ({ matches: false, addEventListener: noop, removeEventListener: noop, addListener: noop, removeListener: noop }), innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1, location: new URL('http://localhost/'), history: { state: null, back: noop, pushState: noop, replaceState: noop } })) globalThis[k] ??= v;

import { openWorld, reset, rng, seedIds, read, placeRig, enter, full, forget } from './world.js';

const turn = async (n = 3) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

/** what asked for the next frame; `frames` draws it, so a frame takes as long as the test says */
const waiting = new Map();
let tick = 0;

/** a world whose clock stands still until `frames` turns it @param {string} id */
export async function openPlay(id) {
	// the undo stack's own part of the app is read before there is a window: with one, some of its parts fetch others while
	// it is still being read (a page has the network in between, a test has not)
	delete globalThis.window;
	const W = await openWorld(id, async (L) => {
		await L('lib/history.js');
		globalThis.window = globalThis;
	});	W.apart = true; // what goes to one person is read from W.answers

	const L = (p) => import(/* @vite-ignore */ '../../../src/' + p);
	const keys = ['flow', 'mode', 'game', 'hud', 'spawner', 'sp', 'store', 'nodes', 'catalog', 'sockets', 'interact', 'env', 'post', 'seqPlay', 'gameSync', 'hudSync', 'shell', 'values', 'capture', 'kit', 'lights', 'annot'];
	const mods = await Promise.all(['lib/flowRuntime.js', 'lib/playMode.js', 'lib/gameState.js', 'lib/hudDocs.js', 'lib/spawner.js', 'lib/scenePhysics.js', 'stores/flowStore.js', 'lib/nodesHandler.js', 'lib/nodeCatalog.js', 'lib/flowSockets.js', 'lib/playInteract.js', 'lib/environment.js', 'lib/scenePost.js', 'lib/sequencePlayer.js', 'lib/gameSync.js', 'lib/hudSync.js', 'lib/gameShell.js', 'lib/gameSettings.js', 'lib/sceneCapture.js', 'lib/kit/runtime.js', 'lib/lightParams.js', 'lib/annotationsHandler.js'].map(L));
	keys.forEach((k, i) => (W[k] = mods[i]));
	vi.useFakeTimers({ now: 1_800_000_000_000, toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'] });
	globalThis.requestAnimationFrame = (f) => (waiting.set(++tick, f), tick);
	globalThis.cancelAnimationFrame = (n) => void waiting.delete(n);
	(await L('lib/editorMotion.js')).animateInEditor.set(false);
	usePage();
	(await L('lib/agentLogRecorder.js')).startAgentRecorder();
	(await L('lib/behaviours/app.js')).startBehaviours();
	W.flow.startFlowRuntime();
	W.lights.startLightParams?.();
	W.seqPlay.startSequencePlayer?.();
	W.gameSync.startGameSync?.();
	W.hudSync.startHudSync?.();
	(await L('lib/shaderSync.js')).startShaderSync();
	(await L('lib/nodesHandler.js')).startNodeSync?.();
	await turn(40);
	await W.physics.warmup();
	await turn(10);
	return W;
}

/** `n` frames of `ms` each @param {any} W */
export async function frames(W, n, ms = 16) {
	enter(W);
	for (let i = 0; i < n; i++) {
		await vi.advanceTimersByTimeAsync(ms);
		const now = [...waiting.values()];
		waiting.clear();
		for (const f of now) f(performance.now());
		W.anims.tickAnimatedMixers();
		W.root().updateMatrixWorld(true);
	}
	await turn(2);
}
export async function play(W) {
	enter(W);
	W.mode.requestPlay({ flat: true, asIs: true });
	// the run starts behind lazy parts: the clock waits for it, so a first case is no different from a later one
	const runs = read(W.sp.scenePlay)?.simOnPlay === true;
	for (let i = 0; i < 3000 && runs && !read(W.physics.simulating); i++) await turn(1);
	await turn(12);
	await frames(W, 1);
}
export async function leave(W, how = 'undo') {
	enter(W);
	W.mode.exitPlay();
	await frames(W, 2);
	if (read(W.physics.simulating)) {
		// a run goes on after Play by design: ending it keeps the new places as ONE step to undo, or puts all back
		if (how === 'undo') {
			const n = read(W.history.undoStack).length;
			W.physics.stopSimulation();
			if (read(W.history.undoStack).length > n) W.history.undo();
		} else W.physics.resetSimulation();
	}
	await frames(W, 3);
}

/** what a save would write now, without what names the save itself */
export function saved(W) {
	enter(W);
	const p = JSON.parse(JSON.stringify(W.fmt.buildSessionPayload('case', { thumbnail: false })));
	for (const k of ['id', 'name', 'createdAt', 'appVersion', 'camera', 'thumbnail', 'workspace', 'seed']) delete p[k];
	p.objects = Object.fromEntries(p.objects.map((o) => [o.object.uuid, o]));
	return p;
}
/** what a person who edits would call the scene: everything a flow moves stands at its own place */
export function shown(W) {
	enter(W);
	const unpark = W.flow.parkAnimatedAtBase();
	try {
		const { graphs, ...rest } = full(W, { order: true });
		void graphs; // compared as the file has them
		return rest;
	} finally {
		unpark();
	}
}

export const wire = (W, graph, from, to, sourceHandle, targetHandle) =>
	W.nodes.createFlowEdge({ id: crypto.randomUUID(), source: from, target: to, ...(sourceHandle ? { sourceHandle } : {}), ...(targetHandle ? { targetHandle } : {}) }, graph);
export function node(W, type, data = {}, graph = 'scene') {
	const spec = W.catalog.findNodeSpec(type);
	const id = crypto.randomUUID();
	W.nodes.createFlowNode({ id, type, position: { x: 0, y: 0 }, data: { ...structuredClone(W.catalog.freshData(spec)), label: spec?.label ?? type, type, ...data } }, graph);
	return id;
}
/** an Object Selector for one object */
export const pickOf = (W, uuid, graph = 'scene') => node(W, 'objectselector', { selected: uuid }, graph);

const DAY = 86_400_000, START = 1_800_000_000_000;
let day = 0;
/** every case starts at the same moment of a day, with the frame clock on a whole second: the same steps then see the same times */
export async function dawn(W) {
	const off = performance.now() % 1000;
	if (off > 1e-6) await vi.advanceTimersByTimeAsync(1000 - off);
	vi.setSystemTime(START + ++day * DAY);
	await frames(W, 1);
}

/** idle until `s` seconds after this case's dawn @param {any} W */
export async function until(W, s) {
	enter(W);
	const left = START + day * DAY + s * 1000 - Date.now();
	if (left < 0) throw new Error('the case took longer than ' + s + ' s: ' + left);
	const n = Math.floor(left / 40);
	await frames(W, n, 40);
	await vi.advanceTimersByTimeAsync(left - n * 40);
}
/** one second counted from this case's dawn */
export const seconds = () => (Date.now() - START - day * DAY) / 1000;
/** all a player sees and all the game remembers, at this frame @param {any} W */
export function state(W) {
	enter(W);
	const { changedAt, varsAt, startedAt, pausedAt, ...game } = read(W.game.gameState);
	const all = W.store.allNodes();
	return JSON.parse(JSON.stringify({
		scene: full(W), game, hud: read(W.hud.hudValues), page: read(W.hud.hudRuntime),
		nodes: Object.fromEntries(all.filter((n) => /^(latch|once|counter|toggle|toggleanim|delay|sequence|timer|getvariable|hudtimer|random)$/.test(n.type)).map((n) => [n.type + ' ' + n.id, W.flow.nodeValueOf(n.id) ?? null]))
	}));
}

/** the stage: a crate, a wall, a lamp, a pair in a group, a rigged model, a camera, a HUD; ids are fixed per seed */
export async function stage(W, seed, { rig = true } = {}) {
	enter(W);
	if (read(W.scene.isLocked) !== null) await leave(W, 'reset');
	await reset(W);
	seedIds(seed);
	await dawn(W);
	W.game.clearGameState();
	W.hud.clearHudDocs();
	W.hud.clearHudValues();
	W.hud.clearHudRuntimeRows();
	W.store.clearGraphs();
	(await import('../../../src/lib/shaderGraph.js')).clearShaderGraphs();
	W.store.flowTriggers.set({});
	W.sp.scenePhysicsRestore(null);
	await frames(W, 2);
	const put = (kind, at, light) => {
		const id = light ? W.geo.createLight('/light ' + kind) : W.geo.createGeometry('/create ' + kind);
		const o = W.root().getObjectByProperty('uuid', id);
		o.position.set(...at);
		o.updateMatrix();
		return id;
	};
	const S = { crate: put('box', [0, 2, 0]), wall: put('box', [3, 0.5, 0]), ball: put('sphere', [-2, 0.5, 1]), lamp: put('point', [0, 4, 0], true), a: put('box', [4, 0.5, 4]), b: put('cylinder', [5, 0.5, 4]) };
	W.physics.setPhysicsFor(S.crate, { mode: 'dynamic' });
	W.physics.setPhysicsFor(S.wall, { mode: 'static' });
	W.act.applySelectionSet([S.a, S.b]);
	S.group = W.act.groupSelection()?.uuid ?? W.root().children.at(-1).uuid;
	if (rig) await placeRig(W, (S.rig = crypto.randomUUID()), 'Rig', [1, 0, 3], false);
	W.hud.setHudDocFor('scene', { screens: [{ id: 'main', name: 'Main', elements: [{ id: 'txt', kind: 'text', text: 'Hi' }, { id: 'bar', kind: 'bar' }, { id: 'btn', kind: 'button', text: 'Go' }] }] }, { silent: true });
	W.act.deselectObject();
	await turn(10);
	await frames(W, 3);
	forget(W);
	W.out.length = 0;
	return S;
}
void THREE;
void rng;
