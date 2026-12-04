// Roadmap 110 (110-live-edits): AN EDIT THAT PLAYS OVER TIME in the person's tab.
//
// edit_mesh {play} runs its ops as always (the real mesh holds the END shape at once: saved, synced to every peer and
// one undo step), and this module then SHOWS the mesh moving from its start shape through each op's shape, at the speed
// the person says, with pause / slower / faster / step / skip on a small bar (and the same words for the AI through
// edit_mesh {play: "<word>"}). Nothing here touches the scene's state: the tween geometry is swapped in only while the
// renderer draws (the scene's onBeforeRender / onAfterRender, chained like lod.js), so a save, a raycast, a peer or an
// undo in the middle of a play all see the real (final) mesh. A swap of the real geometry (undo, a peer's edit, another
// op) ends the play on the spot.
//
// The timeline is pure (playTimeline / advancePlay / controlPlayState / frameOf) and unit-tested; the browser half
// (startEditPlay, controlEditPlay, editPlayOf) is driven by edit_mesh.

import * as THREE from 'three';
import { get } from 'svelte/store';
import { globalScene } from '../../stores/sceneStore.js';
import { renderPaused } from '../overloadGuard.js';
import { qualityState } from '../qualityGovernor.js';
import { captureHeld } from '../captureHold.js';

/** the words that steer a play (edit_mesh {play: word}) */
export const PLAY_WORDS = ['pause', 'resume', 'slower', 'faster', 'step', 'skip', 'replay', 'stop'];
/** seconds for the whole play when none is said, and the limits */
export const PLAY_DEFAULT_SECONDS = 2;
export const PLAY_MIN_SECONDS = 0.2;
export const PLAY_MAX_SECONDS = 60;
const SPEED_MIN = 0.125;
const SPEED_MAX = 8;
// 110-live-edits-fix L1/L2 (claude:9): the limits on the work a play may do
/** at most this many plays at once; a new one ends the oldest */
export const PLAY_MAX_AT_ONCE = 4;
/** a mesh with more vertices than this does not play: it shows the end shape at once */
export const PLAY_MAX_VERTICES = 200000;
/** at most this many kept frames per play (the start shape included); later ops fold into the last frame */
export const PLAY_MAX_FRAMES = 32;
/** a play left paused or waiting for a step ends by itself after this long */
export const PLAY_IDLE_END_MS = 5 * 60 * 1000;
/** how long the bar shows a play that ended by itself (a limit or the idle end), so the person can read why */
const ENDED_LINGER_MS = 4000;

/** the vertex count a play would tween (an indexed primitive is a soup after its first edit) @param {any} g */
export function playVertexCount(g) {
	return g?.index ? g.index.count : (g?.attributes?.position?.count ?? 0);
}

/** the words when `g` is too big to play, else null @param {any} g @returns {string | null} */
export function playTooBig(g) {
	const n = playVertexCount(g);
	return n > PLAY_MAX_VERTICES ? 'play: this mesh has ' + n.toLocaleString('en-US') + ' vertices, over the ' + PLAY_MAX_VERTICES.toLocaleString('en-US') + ' a play can draw, so it shows the end shape at once (the edit itself is done)' : null;
}

/**
 * Keep one frame (and its op's label) for a play, at most PLAY_MAX_FRAMES: past that the newest frame REPLACES the last
 * one and the last label says how many ops it holds, so a 100-op call keeps 32 frames and still ends on its end shape.
 * @param {any[]} frames @param {string[]} labels @param {any} frame @param {string} label
 */
export function keepFrame(frames, labels, frame, label) {
	if (!frame) return;
	const f = /** @type {any} */ (frames);
	if (frames.length < PLAY_MAX_FRAMES) {
		frames.push(frame);
		labels.push(label);
		return;
	}
	frames[frames.length - 1] = frame;
	if (!f.folded) (f.folded = 1, (f.foldFirst = labels[frames.length - 2]));
	f.folded++;
	labels[frames.length - 2] = f.foldFirst + ' and ' + (f.folded - 1) + ' more op(s)';
}

/**
 * Why a play must jump to its end now, or null: the tab is hidden (nobody sees it, and the browser stops the frames), the
 * overload guard paused drawing, or the quality governor shed a level since the play began.
 * @param {{hidden?: boolean, renderPaused?: any, level?: number, startLevel?: number}} f @returns {string | null}
 */
export function shedReason(f) {
	if (f.hidden) return 'the tab was hidden';
	if (f.renderPaused) return 'drawing was paused to keep the app answering';
	if ((f.level ?? 0) > (f.startLevel ?? 0)) return 'the device was struggling and lowered its quality';
	return null;
}

/** a play resting (paused, or waiting for a step) since `since` has rested too long at `now` @param {PlayState} s @param {number} since @param {number} now */
export function idleEnds(s, since, now) {
	return !s.done && s.paused && since > 0 && now - since >= PLAY_IDLE_END_MS;
}

/**
 * @typedef {{steps: number, t: number, speed: number, secondsPerStep: number, paused: boolean, stepping: boolean,
 *   target: number, done: boolean, ended?: string}} PlayState
 */

/**
 * Check edit_mesh's `play` start form: true, or {seconds, speed, step}. @param {any} p
 * @returns {{seconds: number, speed: number, step: boolean} | {error: string}}
 */
export function parsePlay(p) {
	const o = p === true ? {} : p && typeof p === 'object' && !Array.isArray(p) ? p : null;
	if (!o) return { error: 'play: true, {seconds, speed, step} to play the ops in the person\'s view, or a word: ' + PLAY_WORDS.join(', ') };
	const seconds = o.seconds === undefined ? PLAY_DEFAULT_SECONDS : Number(o.seconds);
	if (!Number.isFinite(seconds) || seconds < PLAY_MIN_SECONDS || seconds > PLAY_MAX_SECONDS) return { error: 'play.seconds: the whole play, ' + PLAY_MIN_SECONDS + ' to ' + PLAY_MAX_SECONDS + ' s' };
	const speed = o.speed === undefined ? 1 : Number(o.speed);
	if (!Number.isFinite(speed) || speed < SPEED_MIN || speed > SPEED_MAX) return { error: 'play.speed: ' + SPEED_MIN + ' to ' + SPEED_MAX + ' (1 = as said by seconds, 0.5 = half as fast)' };
	return { seconds, speed, step: o.step === true };
}

/** a fresh timeline: `steps` segments (one per op that moved the mesh) over `seconds` @param {number} steps @param {{seconds: number, speed: number, step: boolean}} o @returns {PlayState} */
export function playTimeline(steps, o) {
	const n = Math.max(1, steps);
	return { steps: n, t: 0, speed: o.speed, secondsPerStep: o.seconds / n, paused: o.step, stepping: o.step, target: o.step ? 0 : n, done: false };
}

/** move the clock on by `ms` of real time @param {PlayState} s @param {number} ms @returns {PlayState} */
export function advancePlay(s, ms) {
	if (s.done || s.paused || !(ms > 0)) return s;
	const end = Math.min(s.target, s.steps);
	const t = Math.min(end, s.t + (ms / 1000 / s.secondsPerStep) * s.speed);
	if (t >= s.steps) return { ...s, t: s.steps, done: true };
	if (t >= end) return { ...s, t: end, paused: true };
	return { ...s, t };
}

/** a word from the person's bar or the AI @param {PlayState} s @param {string} word @returns {PlayState} */
export function controlPlayState(s, word) {
	switch (word) {
		case 'pause':
			return { ...s, paused: true, stepping: false };
		case 'resume':
			return s.done ? s : { ...s, paused: false, stepping: false, target: s.steps };
		case 'slower':
			return { ...s, speed: Math.max(SPEED_MIN, s.speed / 2) };
		case 'faster':
			return { ...s, speed: Math.min(SPEED_MAX, s.speed * 2) };
		case 'step': {
			// to the end of the step it is in (or the next one when it rests on a boundary), then it waits again
			if (s.done) return s;
			const target = Math.min(s.steps, Math.floor(s.t + 1e-9) + 1);
			return { ...s, paused: false, stepping: true, target };
		}
		case 'skip':
			return { ...s, t: s.steps, done: true, paused: false };
		case 'replay':
			return { ...s, t: 0, done: false, paused: false, stepping: false, target: s.steps, ended: undefined };
		default:
			return s;
	}
}

/** which segment shows and how far into it (eased in and out, so each step starts and lands softly) @param {PlayState} s */
export function frameOf(s) {
	if (s.t >= s.steps) return { seg: s.steps - 1, u: 1 };
	const seg = Math.floor(s.t);
	const x = s.t - seg;
	return { seg, u: x * x * (3 - 2 * x) };
}

/** the state as edit_mesh answers it @param {PlayState} s */
export function playAnswer(s) {
	const state = s.done ? 'done' : s.paused ? (s.stepping ? 'waiting for step' : 'paused') : 'playing';
	return { state, step: Math.min(s.steps, Math.floor(s.t + 1e-9) + (s.done ? 0 : 1)), steps: s.steps, speed: s.speed, seconds: Math.round(s.secondsPerStep * s.steps * 100) / 100, ...(s.ended ? { ended: s.ended } : {}) };
}

// ---- the browser half ----------------------------------------------------------------------------------------------

/**
 * @typedef {{uuid: string, object: any, real: any, show: any, frames: {pos: Float32Array, nor: Float32Array | null}[],
 *   s: PlayState, name: string, labels: string[], doneAt: number, level0: number, restSince: number}} Play
 */
/** @type {Map<string, Play>} */
const plays = new Map();
let raf = 0;
let last = 0;
/** @type {any} */
let hookedScene = null;
/** @type {any} */
let prevBefore = null;
/** @type {any} */
let prevAfter = null;
/** @type {{object: any, real: any}[]} */
let swapped = [];
/** frames the renderer drew with a tween in (the e2e reads it) */
let drawn = 0;

/** a copy of a geometry's positions and normals @param {any} g @returns {{pos: Float32Array, nor: Float32Array | null} | null} */
export function geometryFrame(g) {
	// an indexed mesh (a primitive nobody edited yet) is a soup after its first edit: read it the way the edit does
	if (g?.index) {
		const soup = g.toNonIndexed();
		/** @type {{pos: Float32Array, nor: Float32Array | null} | null} */
		const f = geometryFrame(soup);
		soup.dispose();
		return f;
	}
	const p = g?.attributes?.position;
	if (!p) return null;
	const n = g.attributes.normal;
	return { pos: Float32Array.from(p.array), nor: n && n.count === p.count ? Float32Array.from(n.array) : null };
}

function beforeRender(/** @type {any[]} */ ...args) {
	prevBefore?.(...args);
	// 1.92 int (#820 L3): a capture (thumbnail, AI screenshot) draws the real mesh = the end shape
	if (captureHeld()) return;
	for (const p of plays.values()) {
		if (p.object.geometry !== p.real) continue;
		p.object.geometry = p.show;
		swapped.push({ object: p.object, real: p.real });
	}
	if (swapped.length) drawn++;
}

function afterRender(/** @type {any[]} */ ...args) {
	for (const w of swapped) w.object.geometry = w.real;
	swapped = [];
	prevAfter?.(...args);
}

function installHooks() {
	const scene = get(globalScene);
	if (!scene || hookedScene === scene) return;
	const proto = THREE.Object3D.prototype;
	prevBefore = scene.onBeforeRender && scene.onBeforeRender !== proto.onBeforeRender ? scene.onBeforeRender : null;
	prevAfter = scene.onAfterRender && scene.onAfterRender !== proto.onAfterRender ? scene.onAfterRender : null;
	scene.onBeforeRender = beforeRender;
	scene.onAfterRender = afterRender;
	hookedScene = scene;
}

/** write the shape at the play's clock into its show geometry @param {Play} p */
function paint(p) {
	const { seg, u } = frameOf(p.s);
	const a = p.frames[seg];
	const b = p.frames[seg + 1] ?? a;
	const pos = p.show.attributes.position;
	const out = pos.array;
	for (let i = 0; i < out.length; i++) out[i] = a.pos[i] + (b.pos[i] - a.pos[i]) * u;
	pos.needsUpdate = true;
	const nor = p.show.attributes.normal;
	if (nor && a.nor && b.nor) {
		const o = nor.array;
		for (let i = 0; i < o.length; i += 3) {
			const x = a.nor[i] + (b.nor[i] - a.nor[i]) * u;
			const y = a.nor[i + 1] + (b.nor[i + 1] - a.nor[i + 1]) * u;
			const z = a.nor[i + 2] + (b.nor[i + 2] - a.nor[i + 2]) * u;
			const l = Math.hypot(x, y, z) || 1;
			o[i] = x / l;
			o[i + 1] = y / l;
			o[i + 2] = z / l;
		}
		nor.needsUpdate = true;
	} else if (nor) p.show.computeVertexNormals();
	p.show.computeBoundingSphere();
	p.show.computeBoundingBox();
}

/** the governor's level now (0 when it never ran) */
const levelNow = () => get(qualityState)?.level ?? 0;
const tabHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** a play ends by itself (a limit, the device, the idle end): the end shape shows and the bar says why @param {Play} p @param {string} why @param {number} now */
function endBy(p, why, now) {
	if (p.s.done) return;
	p.s = { ...controlPlayState(p.s, 'skip'), ended: why };
	p.doneAt = now;
	paint(p);
}

let watchingVisibility = false;
function watchVisibility() {
	if (watchingVisibility || typeof document === 'undefined') return;
	watchingVisibility = true;
	// a hidden tab gets no animation frames, so the jump cannot wait for the next tick
	document.addEventListener('visibilitychange', () => {
		if (!tabHidden() || !plays.size) return;
		for (const p of plays.values()) endBy(p, 'the tab was hidden', clock());
		renderBar();
	});
}

function tick(/** @type {number} */ now) {
	raf = 0;
	const ms = last ? Math.min(100, now - last) : 0;
	last = now;
	const hidden = tabHidden();
	const paused = get(renderPaused);
	const level = levelNow();
	for (const p of [...plays.values()]) {
		// the real geometry was swapped (undo, a peer, another edit): the play is over, the mesh shows what it is
		if (p.object.geometry !== p.real || !p.object.parent) {
			endPlay(p);
			continue;
		}
		const shed = shedReason({ hidden, renderPaused: paused, level, startLevel: p.level0 });
		if (shed) endBy(p, shed, now);
		else if (p.s.paused && !p.s.done) {
			if (!p.restSince) p.restSince = now;
			else if (idleEnds(p.s, p.restSince, now)) endBy(p, 'it was left paused for 5 minutes', now);
		} else p.restSince = 0;
		const was = p.s;
		p.s = advancePlay(p.s, ms);
		if (p.s !== was) paint(p);
		if (p.s.done) {
			if (!p.doneAt) p.doneAt = now;
			// the bar says Done for a moment, then the play leaves (the real mesh already is the end shape)
			if (now - p.doneAt > (p.s.ended ? ENDED_LINGER_MS : 1500)) endPlay(p);
		}
	}
	renderBar();
	if (plays.size) raf = requestAnimationFrame(tick);
	else last = 0;
}

function run() {
	if (!raf && typeof requestAnimationFrame !== 'undefined') raf = requestAnimationFrame(tick);
}

/** @param {Play} p */
function endPlay(p) {
	plays.delete(p.uuid);
	p.show?.dispose?.();
	// the last play gone: drop the pending frame too, so the next play schedules its own
	if (!plays.size && raf) {
		if (typeof cancelAnimationFrame !== 'undefined') cancelAnimationFrame(raf);
		raf = 0;
		last = 0;
	}
	renderBar();
}

/**
 * Play the frames of one edit_mesh call on `object` (whose geometry is already the end shape). Frames whose vertex
 * count is not the end shape's (an op that added or removed faces) cannot tween: the play starts at the first frame
 * that has it, so an extrude shows at once and the moves after it play.
 * @param {any} object @param {{pos: Float32Array, nor: Float32Array | null}[]} frames start, then one per op
 * @param {{seconds: number, speed: number, step: boolean}} o @param {string[]} [labels] one per op that moved
 * @returns {{state: string, step: number, steps: number, speed: number, seconds: number, note?: string} | {error: string}}
 */
export function startEditPlay(object, frames, o, labels = []) {
	const real = object?.geometry;
	const big = playTooBig(real);
	if (big) return { error: big };
	const count = real?.attributes?.position?.array?.length ?? 0;
	let from = 0;
	for (let i = frames.length - 1; i >= 0; i--)
		if (frames[i].pos.length !== count) {
			from = i + 1;
			break;
		}
	const kept = frames.slice(from);
	// a run of equal frames (an op that moved nothing) is no step
	const steps = kept.filter((f, i) => i > 0 && !sameFloats(f.pos, kept[i - 1].pos));
	let playable = [kept[0], ...steps].filter(Boolean);
	// a caller that did not fold with keepFrame: keep the first frames and the end shape
	if (playable.length > PLAY_MAX_FRAMES) playable = [...playable.slice(0, PLAY_MAX_FRAMES - 1), playable[playable.length - 1]];
	if (playable.length < 2) return { error: 'play: the ops left no move to play (an op that adds or removes faces shows at once; transform, move and smooth play)' };
	const old = plays.get(object.uuid);
	if (old) endPlay(old);
	/** @type {string[]} */
	const ended = [];
	while (plays.size >= PLAY_MAX_AT_ONCE) {
		const oldest = /** @type {Play} */ (plays.values().next().value);
		ended.push(oldest.name);
		endPlay(oldest);
	}
	installHooks();
	watchVisibility();
	const show = real.clone();
	/** @type {Play} */
	const p = { uuid: object.uuid, object, real, show, frames: playable, s: playTimeline(playable.length - 1, o), name: String(object.name || 'the mesh'), labels, doneAt: 0, level0: levelNow(), restSince: 0 };
	plays.set(object.uuid, p);
	paint(p);
	const shed = shedReason({ hidden: tabHidden(), renderPaused: get(renderPaused) });
	if (shed) endBy(p, shed, clock());
	run();
	renderBar();
	/** @type {string[]} */
	const notes = [];
	if (from > 0) notes.push('the first ' + from + ' op(s) changed the faces and show at once; the rest play');
	if (ended.length) notes.push('at most ' + PLAY_MAX_AT_ONCE + ' edits play at once: the play on ' + ended.join(', ') + ' ended and shows its end shape');
	return { ...playAnswer(p.s), ...(notes.length ? { note: notes.join('; ') } : {}) };
}

/** @param {Float32Array} a @param {Float32Array} b */
function sameFloats(a, b) {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
	return true;
}

/** steer the play on `uuid` @param {string} uuid @param {string} word */
export function controlEditPlay(uuid, word) {
	const p = plays.get(uuid);
	if (!p) return null;
	if (word === 'stop') {
		endPlay(p);
		return { state: 'stopped', steps: p.s.steps };
	}
	p.s = controlPlayState(p.s, word);
	p.restSince = 0;
	if (word === 'skip' || word === 'replay') (p.doneAt = 0, paint(p));
	run();
	renderBar();
	return playAnswer(p.s);
}

/** the play on `uuid` as edit_mesh answers it, or null @param {string} uuid */
export function editPlayOf(uuid) {
	const p = plays.get(uuid);
	return p ? playAnswer(p.s) : null;
}

/** for the e2e: what is playing and how many frames drew a tween */
export function editPlayDebug() {
	return { drawn, plays: [...plays.values()].map((p) => ({ uuid: p.uuid, ...playAnswer(p.s), t: p.s.t })) };
}

// ---- the person's bar ----------------------------------------------------------------------------------------------

const CSS = `
#edit-play-bar { position: fixed; left: 50%; bottom: 96px; transform: translateX(-50%); z-index: calc(var(--z-side-panel) + 2);
	display: flex; align-items: center; gap: 6px; padding: 4px 4px 4px 12px; border-radius: var(--radius-pill); background: var(--surface-1);
	border: 1px solid var(--border-strong); color: var(--text); font: 500 var(--fs-desc, 0.8125rem) / 1.2 var(--font-ui);
	max-width: calc(100vw - 24px); pointer-events: auto; }
#edit-play-bar .ep-words { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
#edit-play-bar .ep-speed { color: var(--text-muted); font-variant-numeric: tabular-nums; }
#edit-play-bar button { min-height: 28px; padding: 0 10px; border-radius: var(--radius-pill); background: var(--surface-inset); color: var(--text);
	border: 1px solid var(--border-input); font: inherit; cursor: pointer; }
#edit-play-bar button:hover { background: var(--accent-muted); }
#edit-play-bar button:disabled { opacity: 0.5; cursor: default; }
@media (max-width: 640px) { #edit-play-bar { bottom: 128px; } #edit-play-bar button { min-height: 36px; padding: 0 8px; } }
@media (pointer: coarse) { #edit-play-bar { padding: 4px 4px 4px 10px; gap: 4px; } #edit-play-bar button { min-height: 44px; min-width: 44px; padding: 0 8px; } }
`;

/** @type {{bar: HTMLElement, words: HTMLElement, speed: HTMLElement, buttons: Record<string, HTMLButtonElement>} | null} */
let dom = null;

function ensureBar() {
	if (dom || typeof document === 'undefined') return dom;
	const bar = document.createElement('div');
	bar.id = 'edit-play-bar';
	bar.setAttribute('role', 'toolbar');
	bar.setAttribute('aria-label', 'The edit that is playing');
	const style = document.createElement('style');
	style.textContent = CSS;
	const words = document.createElement('span');
	words.className = 'ep-words';
	words.setAttribute('role', 'status');
	const speed = document.createElement('span');
	speed.className = 'ep-speed';
	/** @type {Record<string, HTMLButtonElement>} */
	const buttons = {};
	for (const [word, text, label] of [
		['toggle', 'Pause', 'Pause or resume the edit'],
		['slower', 'Slower', 'Play the edit slower'],
		['faster', 'Faster', 'Play the edit faster'],
		['step', 'Step', 'Play the next step, then wait'],
		['skip', 'Skip', 'Show the end shape now']
	]) {
		const b = document.createElement('button');
		b.type = 'button';
		b.id = 'edit-play-' + word;
		b.textContent = text;
		b.setAttribute('aria-label', label);
		b.addEventListener('click', () => {
			const p = [...plays.values()].at(-1);
			if (!p) return;
			const w = word === 'toggle' ? (p.s.paused && !p.s.done ? 'resume' : 'pause') : word;
			controlEditPlay(p.uuid, w);
		});
		buttons[word] = b;
	}
	bar.append(style, words, speed, ...Object.values(buttons));
	document.body.appendChild(bar);
	dom = { bar, words, speed, buttons };
	return dom;
}

function renderBar() {
	const p = [...plays.values()].at(-1);
	if (!p) {
		dom?.bar.remove();
		dom = null;
		return;
	}
	const d = ensureBar();
	if (!d) return;
	const a = playAnswer(p.s);
	const label = p.labels[a.step - 1];
	const text = a.state === 'done' ? p.name + (p.s.ended ? ': ended, ' + p.s.ended : ': done') : p.name + ': step ' + a.step + ' of ' + a.steps + (label ? ', ' + label : '') + (a.state === 'playing' ? '' : ' (' + a.state + ')');
	if (d.words.textContent !== text) d.words.textContent = text;
	const sp = 'x' + (Math.round(p.s.speed * 1000) / 1000);
	if (d.speed.textContent !== sp) d.speed.textContent = sp;
	d.buttons.toggle.textContent = p.s.paused && !p.s.done ? 'Play' : 'Pause';
	for (const b of Object.values(d.buttons)) b.disabled = p.s.done;
}
