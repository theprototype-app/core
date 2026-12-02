import { describe, it, expect } from 'vitest';
import { buildSequence, editSequenceDoc } from '../../src/lib/ai/timelineCore.js';
import { readStyle } from '../../src/lib/ai/animStyleCore.js';
import { restyleDoc, readShots, planShots, nearestEase, shotPose, lookAtDeg, findWords, bestByWords } from '../../src/lib/ai/storyCore.js';

const OBJECTS = /** @type {Record<string, any>} */ ({
	mouse: { uuid: 'mouse', name: 'Mouse' },
	spider: { uuid: 'spider', name: 'Spider 1' },
	cam: { uuid: 'cam', name: 'Story camera', camera: true }
});
const ctx = {
	object: (/** @type {any} */ ref) => OBJECTS[ref] ?? Object.values(OBJECTS).find((o) => o.name === ref) ?? null,
	sound: (/** @type {any} */ ref) => (ref === 'sting' ? { hash: 'h-sting', name: 'sting.ogg' } : null),
	value: (/** @type {string} */ uuid, /** @type {string} */ path) => (path.startsWith('camera.') && !OBJECTS[uuid]?.camera ? null : path === 'position' || path === 'scale' ? (path === 'scale' ? [1, 1, 1] : [0, 0, 0]) : 0),
	nameOf: (/** @type {string} */ uuid) => OBJECTS[uuid]?.name ?? ''
};
const sctx = { nameOf: ctx.nameOf, value: ctx.value };
const hop = { kind: 'property', object: 'mouse', path: 'position', keys: [{ t: 0, v: [0, 0, 0] }, { t: 1, v: [2, 0, 0], ease: 'ease-in-out' }] };

describe('110 sequence style', () => {
	it('a sheet adds phases and squash, marked; off brings the plain keys back', () => {
		const { doc } = buildSequence({ tracks: [hop] }, {}, { ...ctx, keepPlain: true });
		const plainCount = doc.tracks[0].keys.length;
		const worn = /** @type {any} */ (readStyle({ phases: { anticipation: { amount: 0.2 }, overshoot: { amount: 0.1 } }, squash: { amount: 0.2 } }));
		const rep = restyleDoc(doc, worn, sctx);
		expect(rep.moves).toBe(1);
		expect(rep.keysAdded).toBeGreaterThan(0);
		expect(doc.tracks[0].keys.length).toBeGreaterThan(plainCount);
		expect(doc.tracks.some((/** @type {any} */ t) => t.style?.made && t.path === 'scale')).toBe(true);
		expect(doc.style.sheet).toEqual(worn.sheet);
		restyleDoc(doc, null, sctx);
		expect(doc.tracks.length).toBe(1);
		expect(doc.tracks[0].keys.length).toBe(plainCount);
		expect(doc.style).toBeUndefined();
	});
	it('stagger delays each next object; holdFrames steps; four numbers become a named ease', () => {
		const two = [hop, { ...hop, object: 'spider' }];
		const { doc } = buildSequence({ tracks: two }, {}, { ...ctx, keepPlain: true });
		restyleDoc(doc, /** @type {any} */ (readStyle({ timing: { stagger: 0.5 } })), sctx);
		expect(doc.tracks[1].keys[0].t).toBeCloseTo(0.5);
		const { doc: d2 } = buildSequence({ tracks: [hop] }, {}, { ...ctx, keepPlain: true });
		const r2 = restyleDoc(d2, /** @type {any} */ (readStyle({ timing: { holdFrames: 2, fps: 12 }, phases: { action: { ease: [0.3, 0, 0.1, 1] } } })), sctx);
		expect(d2.tracks[0].keys.length).toBe(7); // 0..1 s every 1/6 s
		expect(r2.notes.join(' ')).toMatch(/nearest named ease/);
		expect(nearestEase([0.42, 0, 0.58, 1])).toBe('ease-in-out');
	});
	it('edit keeps the worn sheet: keys added later are styled and kept as written', () => {
		const { doc } = buildSequence({ tracks: [hop] }, {}, { ...ctx, keepPlain: true });
		restyleDoc(doc, /** @type {any} */ (readStyle({ phases: { overshoot: { amount: 0.1 } } })), sctx);
		const id = doc.tracks[0].id;
		const r = editSequenceDoc(doc, { add: [{ track: id, keys: [{ t: 2, v: [4, 0, 0] }] }] }, { [doc.id]: doc }, { ...ctx, keepPlain: true });
		expect(r.doc.tracks[0].style.plain.length).toBe(3);
		const rep = restyleDoc(r.doc, { sheet: r.doc.style.sheet }, sctx);
		expect(rep.moves).toBe(2);
	});
});

describe('110 shot list', () => {
	it('all optional, clamped and told; refuses only a non-object or > 32 KB', () => {
		expect('error' in readShots('[]')).toBe(true);
		expect('error' in readShots('x'.repeat(40000))).toBe(true);
		const r = /** @type {any} */ (readShots({ beats: [{}, { duration: 999, camera: { shot: 'dutch', move: 'slow push in' } }], glow: 1 }));
		expect(r.list.beats[0].duration).toBe(3);
		expect(r.list.beats[0].shot).toBe('wide');
		expect(r.list.beats[1].t).toBe(3);
		expect(r.list.beats[1].duration).toBe(60);
		expect(r.list.beats[1].move).toBe('push in');
		expect(r.notes.join(' ')).toMatch(/glow: not a field/);
		expect(r.notes.join(' ')).toMatch(/dutch/);
	});
	it('the scout story plans camera shots, moves, a drop and a caption with no sound', () => {
		const r = /** @type {any} */ (
			readShots({
				format: 'tp-shot-list', version: 1, title: 'The brave mouse',
				cast: [{ id: 'mouse', from: 'find: mouse' }, { id: 'spiders', from: 'prefab: Spider', count: 1 }],
				places: [{ id: 'gate', at: [0, 0, -4] }, { id: 'yard', at: [0, 0, 4] }],
				beats: [
					{ id: 'b1', duration: 4, place: 'yard', what: 'The mouse creeps toward the gate.', camera: { shot: 'wide', on: 'mouse', move: 'slow push in' }, action: [{ who: 'mouse', do: 'move', to: 'gate', pace: 'slow' }], caption: 'Nobody had crossed the gate in years.' },
					{ id: 'b2', duration: 3, place: 'gate', camera: { shot: 'low', on: 'spiders' }, action: [{ who: 'spiders', do: 'drop', from: 'top of gate' }], sound: 'find: sting' }
				]
			})
		);
		const scene = { camera: 'cam', cast: { mouse: [{ uuid: 'mouse', center: [0, 0.5, 4], radius: 0.5, base: [0, 0, 4] }], spiders: [{ uuid: 'spider', center: [0, 0.5, -4], radius: 0.5, base: [0, 0, -4] }] }, places: { gate: [0, 0, -4], yard: [0, 0, 4] }, sounds: { 'find: sting': 'sting' } };
		const plan = planShots(r.list, scene);
		expect(plan.duration).toBe(7);
		const kinds = plan.tracks.map((t) => t.kind + ':' + (t.path ?? ''));
		expect(kinds).toEqual(['camera:', 'property:position', 'property:rotation', 'property:position', 'property:position', 'audio:']);
		expect(plan.tracks[0].items.map((/** @type {any} */ i) => i.beat)).toEqual(['b1', 'b2']);
		// the tracks build into a real sequence (caption with no sound is accepted now)
		const { doc } = buildSequence({ tracks: plan.tracks, duration: plan.duration }, {}, ctx);
		expect(doc.tracks.length).toBe(6);
		const audio = doc.tracks.find((/** @type {any} */ t) => t.kind === 'audio');
		expect(audio.items[0]).toMatchObject({ sound: '', caption: 'Nobody had crossed the gate in years.' });
		expect(audio.items[1].sound).toBe('h-sting');
		expect(doc.tracks.every((/** @type {any} */ t) => t.story)).toBe(true);
		const mouse = plan.tracks.find((t) => t.object === 'mouse');
		expect(mouse.keys[mouse.keys.length - 1].v).toEqual([0, 0, -4]);
		const spider = plan.tracks.find((t) => t.object === 'spider');
		expect(spider.keys.some((/** @type {any} */ k) => k.v[1] === 3)).toBe(true);
		expect(plan.beats[0].made.camera).toBe('wide, push in on mouse');
	});
	it('poses look at the subject; find words pick the best name', () => {
		const p = shotPose('medium', { center: [0, 1, 0], radius: 0.5 });
		expect(p.position[2]).toBeGreaterThan(0);
		expect(Math.abs(p.rotation[1])).toBeLessThan(1); // facing -z, toward the subject
		expect(lookAtDeg([0, 0, 5], [5, 0, 5])[1]).toBeCloseTo(-90, 0);
		expect(findWords('find: small grey mouse')).toEqual(['small', 'grey', 'mouse']);
		expect(bestByWords([{ name: 'Grey mouse' }, { name: 'Wall' }], ['grey', 'mouse']).map((o) => o.name)).toEqual(['Grey mouse']);
	});
});
