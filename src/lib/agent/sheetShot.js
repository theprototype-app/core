// screenshot {look} and {strip}: several of takeScreenshot's own pictures put on one canvas. Every cell goes through
// takeScreenshot, so its promises hold for each of them: no person's view moves, helpers and people stay out, null in VR.
// Loaded with tpAgent.js (which already holds the frame renderer): no chunk of its own.
import * as THREE from 'three';
import { get } from 'svelte/store';
import { objectsGroup } from '../../stores/sceneStore';
import { refProblem } from '../ai/objectRefScene.js';
import { takeScreenshot, shotAnswer, shotSheet, subjectBox } from './screenshot.js';
import { boundsOf, mm } from './screenshotCore.js';
import { planSheet, sheetGrid, stripColumns, fitBox, headingOf, dirOf, shuffled, changedShare, stripNotes, flatWarning, SHEET_FOV, SHEET_MAX_CHARS, SHEET_PATIENCE_MS } from './sheetCore.js';

/** one at a time in a tab: each is many renders on a screen somebody is looking at */
let drawing = false;
/** blind looks not yet revealed, newest last: code -> which candidate is which @type {Map<string, {label: string, uuid: string, name: string}[]>} */
const blinds = new Map();
const BLINDS = 20;

const random = () => crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
const wait = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));

/** @param {number} w @param {number} h @returns {[HTMLCanvasElement, CanvasRenderingContext2D]} */
function canvasOf(w, h) {
	const c = document.createElement('canvas');
	c.width = w;
	c.height = h;
	return [c, /** @type {CanvasRenderingContext2D} */ (c.getContext('2d', { willReadFrequently: true }))];
}

/** @param {CanvasRenderingContext2D} ctx @param {number} x @param {number} y @param {number} h the cell's height @param {string} text */
function label(ctx, x, y, h, text) {
	const size = Math.max(11, Math.round(h / 20));
	ctx.font = '600 ' + size + 'px sans-serif';
	ctx.fillStyle = 'rgba(12, 14, 18, 0.82)';
	ctx.fillRect(x + 4, y + 4, ctx.measureText(text).width + 10, size + 8);
	ctx.fillStyle = '#ffffff';
	ctx.textBaseline = 'top';
	ctx.fillText(text, x + 9, y + 8);
}

/** JPEGs that together stay under the cap: less quality first, then smaller @param {HTMLCanvasElement[]} pictures @returns {string[]} */
function encode(pictures) {
	for (let scale = 1; scale > 0.2; scale *= 0.7) {
		const sized = pictures.map((p) => {
			if (scale === 1) return p;
			const [c, ctx] = canvasOf(Math.round(p.width * scale), Math.round(p.height * scale));
			ctx.drawImage(p, 0, 0, c.width, c.height);
			return c;
		});
		for (const q of [0.9, 0.75, 0.6]) {
			const urls = sized.map((c) => c.toDataURL('image/jpeg', q));
			if (urls.reduce((n, u) => n + u.length, 0) <= SHEET_MAX_CHARS) return urls;
		}
	}
	return [];
}

/**
 * @param {any} opts the screenshot arguments, with look or strip
 * @param {() => string | null} [stop] asked before every picture: why no more may be drawn (the tab went to the background, the call was cancelled)
 * @returns {Promise<string | null>} a `data:image/jpeg` URL (of a list: the first one, all of them in lastShot().images)
 */
export async function takeSheet(opts, stop = () => null) {
	const plan = planSheet(opts);
	const say = (/** @type {any} */ a) => (shotAnswer(a), null);
	if (plan.problem !== null) return say({ error: plan.problem });
	if ('reveal' in plan) {
		const who = blinds.get(plan.reveal);
		return say(who ? { look: { reveal: plan.reveal, candidates: who } } : { error: 'look.reveal: no blind look with that code in this tab (the last ' + BLINDS + ' are kept until it reloads)' });
	}
	const group = /** @type {any} */ (get(objectsGroup));
	if (!group) return say({ error: 'the scene is not ready' });
	const gone = plan.uuids.find((uuid) => !group.getObjectByProperty('uuid', uuid));
	if (gone) return say({ error: refProblem(gone) });
	if (drawing) return say({ error: 'another look or strip is being drawn in this tab: try again when it has answered' });
	drawing = true;
	/** @type {{env?: any, stop: () => string | null}} */
	const shared = { stop };
	try {
		return await (plan.kind === 'look' ? look(opts, plan, group, shared) : strip(opts, plan, group, shared));
	} catch (e) {
		return say({ error: String(/** @type {any} */ (e)?.message ?? e) });
	} finally {
		shared.env?.dispose();
		drawing = false;
	}
}

/** one cell @param {any} opts @param {any} shared @param {boolean} first an agent's marker follows the first one only
 * @param {(seen: string) => void} [onFlat] told when it is one colour with something in the frame @returns {Promise<HTMLCanvasElement | null>} */
async function cell(opts, shared, first, onFlat) {
	const why = shared.stop();
	if (why) throw new Error(why);
	/** @type {{fov: number, shared: any, canvas?: HTMLCanvasElement, flat?: string | null}} */
	const into = { fov: SHEET_FOV, shared };
	await takeScreenshot({ ...opts, look: undefined, strip: undefined, quiet: !first }, { cell: into });
	if (into.flat) onFlat?.(into.flat);
	return into.canvas ?? null;
}

/** the box to frame; nothing there = a small place at the origin @param {any} group @param {string[]} uuids */
function boxFor(group, uuids) {
	const box = subjectBox(group, uuids);
	const ball = boundsOf(box);
	return box && !ball.empty ? { min: mm(box.min), max: mm(box.max) } : { min: ball.center.map((n) => n - 2), max: ball.center.map((n) => n + 2) };
}

/** the camera an angle asks for @param {{min: number[], max: number[]}} box @param {{yaw: number, pitch: number}} a @param {number} heading @param {number} aspect @param {any} opts */
function cameraAt(box, a, heading, aspect, opts) {
	const margin = Math.max(0.5, Math.min(4, Number(opts.margin) || 1.12));
	const pose = fitBox(box, dirOf(a, heading), aspect, margin);
	return { position: mm(pose.position), target: mm(pose.target) };
}

/** the way a subject's face looks, in degrees from +z @param {any} group @param {string | undefined} uuid @param {number[]} front */
function headingFor(group, uuid, front) {
	const o = uuid ? group.getObjectByProperty('uuid', uuid) : null;
	const v = new THREE.Vector3().fromArray(front);
	if (o) {
		o.updateWorldMatrix(true, false);
		v.transformDirection(o.matrixWorld);
	}
	return headingOf(v.toArray());
}

/** @param {any} opts @param {any} plan @param {any} group @param {any} shared */
async function look(opts, plan, group, shared) {
	/** @type {string[][]} what each block of rows shows */
	const blocks = plan.blind ? shuffled(plan.uuids, random).map((uuid) => [uuid]) : [plan.uuids];
	const grid = sheetGrid(blocks.length * plan.shadings.length * plan.views.length, plan.views.length, plan.aspect, plan.size);
	const [sheet, ctx] = canvasOf(grid.width, grid.height);
	const until = performance.now() + SHEET_PATIENCE_MS;
	/** @type {any} */
	let hold = null;
	let i = 0;
	/** @type {{label: string, seen: string}[]} */
	const flat = [];
	for (const [b, uuids] of blocks.entries()) {
		const box = plan.hold ?? boxFor(group, uuids);
		hold ??= box;
		const heading = headingFor(group, uuids[0], plan.front);
		for (const shading of plan.shadings)
			for (const view of plan.views) {
				if (performance.now() > until) throw new Error('this page draws too slowly for a look of ' + grid.at.length + ' pictures: fewer views, or grey: false');
				const only = uuids.length ? (plan.blind || opts.only === undefined || opts.only === true ? uuids : opts.only) : undefined;
				const words = (plan.blind ? String.fromCharCode(65 + b) + ' ' : '') + view.name + (shading === 'grey' ? ', grey' : '');
				const picture = await cell({ ...opts, uuid: undefined, uuids, only, shading, size: Math.max(grid.w, grid.h), aspect: grid.w / grid.h, zoom: undefined, camera: cameraAt(box, view, heading, plan.aspect, opts) }, shared, i === 0 && !plan.blind, (seen) => flat.push({ label: words, seen }));
				if (!picture) return null;
				const [x, y] = grid.at[i++];
				ctx.drawImage(picture, x, y, grid.w, grid.h);
				label(ctx, x, y, grid.h, words);
				await wait(0); // the person's own frame goes between two of these
			}
	}
	const [url] = encode([sheet]);
	if (!url) throw new Error('the sheet is too heavy to send: ask for a smaller size');
	const warning = flatWarning(flat, grid.at.length, plan.blind);
	const warned = warning ? { warning } : {};
	const facts = { views: plan.views.map((/** @type {any} */ v) => v.name), rows: plan.shadings, width: grid.width, height: grid.height };
	if (!plan.blind) {
		shotSheet({ look: { ...facts, of: plan.uuids.length ? plan.uuids.map((/** @type {string} */ u) => String(group.getObjectByProperty('uuid', u)?.name ?? '')) : 'the scene', hold, ...warned } });
		return url;
	}
	const code = Array.from({ length: 6 }, () => 'abcdefghjkmnpqrstuvwxyz23456789'[Math.floor(random() * 31)]).join('');
	blinds.set(
		code,
		blocks.map(([uuid], n) => ({ label: String.fromCharCode(65 + n), uuid, name: String(group.getObjectByProperty('uuid', uuid)?.name ?? '') }))
	);
	for (const old of blinds.keys()) if (blinds.size > BLINDS) blinds.delete(old);
	shotSheet({ look: { ...facts, blind: blocks.map((_, n) => String.fromCharCode(65 + n)), code, next: 'judge first, then screenshot {look: {reveal: "' + code + '"}} says which is which', ...warned } });
	return url;
}

/** @param {any} opts @param {any} plan @param {any} group @param {any} shared */
async function strip(opts, plan, group, shared) {
	const grid = sheetGrid(plan.frames, plan.list ? 1 : stripColumns(plan.frames), plan.aspect, plan.size);
	const w = plan.list ? Math.round(plan.aspect >= 1 ? plan.size : plan.size * plan.aspect) : grid.w;
	const h = plan.list ? Math.round(w / plan.aspect) : grid.h;
	const view = String(opts.view ?? '').toLowerCase();
	/** the camera stays where the first picture found the subject, or movement would not show; current and a scene camera move by themselves @type {any} */
	let camera = opts.camera;
	if (!camera && view !== 'current' && view !== 'camera') {
		const named = opts.from ?? (['top', 'front'].includes(view) ? view : { yaw: 35, pitch: 12 });
		const asked = planSheet({ look: { views: [named] } });
		if (asked.problem !== null) throw new Error('from is front, back, left, right, top, below, iso, or {yaw, pitch} in degrees');
		camera = cameraAt(boxFor(group, plan.uuids), /** @type {any} */ (asked).views[0], headingFor(group, plan.uuids[0], plan.front), plan.aspect, { margin: opts.margin ?? 1.4 });
	}
	const only = opts.only === true ? plan.uuids : opts.only;
	const ask = { ...opts, ...(camera ? { camera, view: undefined, from: undefined } : {}), only, size: Math.max(w, h), aspect: w / h };
	const [, small] = canvasOf(96, 72);
	/** @type {HTMLCanvasElement[]} */
	const pictures = [];
	/** @type {number[]} */
	const times = [];
	/** @type {number[]} */
	const changed = [];
	/** @type {{label: string, seen: string}[]} */
	const flat = [];
	/** @type {Uint8ClampedArray | null} */
	let before = null;
	const say = (/** @type {number} */ i) => times[i].toFixed(2) + ' s';
	// one picture first, thrown away: what it compiles would make the first step longer than the others
	if (!(await cell({ ...ask }, shared, true))) return null;
	const start = performance.now();
	const until = start + plan.seconds * 1000 + SHEET_PATIENCE_MS;
	for (let i = 0; i < plan.frames; i++) {
		await wait(Math.max(0, start + (i * plan.seconds * 1000) / (plan.frames - 1) - performance.now()));
		if (performance.now() > until) break;
		times.push(Math.round(performance.now() - start) / 1000);
		const picture = await cell({ ...ask }, shared, false, (seen) => flat.push({ label: say(i), seen }));
		if (!picture) return null;
		small.drawImage(picture, 0, 0, 96, 72);
		const now = small.getImageData(0, 0, 96, 72).data;
		if (before) changed.push(changedShare(before, now));
		before = now;
		pictures.push(picture);
	}
	/** @type {string[]} */
	let urls;
	if (plan.list) {
		pictures.forEach((p, i) => label(/** @type {CanvasRenderingContext2D} */ (p.getContext('2d')), 0, 0, h, say(i)));
		urls = encode(pictures);
	} else {
		const [sheet, ctx] = canvasOf(grid.width, grid.height);
		pictures.forEach((p, i) => {
			const [x, y] = grid.at[i];
			ctx.drawImage(p, x, y, grid.w, grid.h);
			label(ctx, x, y, grid.h, say(i));
		});
		urls = encode([sheet]);
	}
	if (!urls.length) throw new Error('the strip is too heavy to send: fewer frames, or a smaller size');
	const notes = stripNotes(changed, times, plan);
	const warning = flatWarning(flat, pictures.length);
	shotSheet({ strip: { times, changed, ...(camera ? { camera, fov: SHEET_FOV } : {}), ...(notes.length ? { note: notes.join('; ') } : {}), ...(warning ? { warning } : {}) } }, plan.list ? urls : null);
	return urls[0];
}
