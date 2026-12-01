// 107b-timeline (roadmap 107 part 2 T1): the pure half of the timeline tools.
import { describe, it, expect } from 'vitest';
import {
	buildSequence,
	editSequenceDoc,
	describeSequence,
	sequenceRef,
	attempt,
	toolPath,
	eulerDegToQuat,
	quatToEulerDeg,
	buildAuthoredClip,
	describeAuthoredClip,
	colorToLinear,
	easedKeys,
	describeClipFile,
	EASE_BEZIER,
	relativeKeys,
	startOfClip
} from '../../src/lib/ai/timelineCore.js';
import { sampleCurve } from '../../src/lib/curveCore.js';

const OBJECTS = {
	cam1: { uuid: 'cam1', name: 'Camera one', camera: true },
	cam2: { uuid: 'cam2', name: 'Camera two', camera: true },
	door: { uuid: 'door', name: 'Door' },
	lamp: { uuid: 'lamp', name: 'Lamp' }
};
/** @type {any} */
const ctx = {
	object: (/** @type {string} */ ref) => Object.values(OBJECTS).find((o) => o.uuid === ref || o.name === ref) ?? null,
	sound: (/** @type {string} */ ref) => (ref === 'music.mp3' || ref === 'abcdef0123456789' ? { hash: 'abcdef0123456789', name: 'music.mp3' } : null),
	value: (/** @type {string} */ uuid, /** @type {string} */ path) => (path.startsWith('camera.') && !OBJECTS[/** @type {'cam1'} */ (uuid)]?.camera ? null : path === 'position' ? [0, 0, 0] : 0),
	clipNames: (/** @type {string} */ uuid) => (uuid === 'door' ? ['Open', 'Close'] : []),
	nameOf: (/** @type {string} */ uuid) => OBJECTS[/** @type {'cam1'} */ (uuid)]?.name ?? ''
};

const cutscene = {
	name: 'Intro',
	tracks: [
		{ kind: 'camera', items: [{ t: 0, dur: 3, camera: 'Camera one' }, { t: 3, dur: 4, camera: 'cam1', to: 'Camera two', ease: 'linear' }] },
		{ kind: 'clip', items: [{ t: 4, dur: 2, object: 'Door', clip: 'Open' }] },
		{ kind: 'audio', items: [{ t: 0, dur: 10, sound: 'music.mp3', gain: 0.5, caption: 'Long ago...' }] },
		{ kind: 'event', items: [{ t: 5, name: 'lights' }] },
		{ kind: 'property', object: 'Lamp', path: 'position.y', keys: [{ t: 0, v: 1 }, { t: 2, v: 3, ease: 'ease-out' }] }
	]
};

describe('create', () => {
	it('builds a whole cutscene as one document', () => {
		const { id, doc } = buildSequence(cutscene, {}, ctx);
		expect(id).toMatch(/^seq-/);
		expect(doc.name).toBe('Intro');
		expect(doc.duration).toBe(10);
		expect(doc.tracks.map((/** @type {any} */ t) => t.kind)).toEqual(['camera', 'anim', 'audio', 'event', 'prop']);
		const [shot1, shot2] = doc.tracks[0].items;
		expect(shot1).toMatchObject({ t: 0, dur: 3, camera: 'cam1', to: '', ease: 'smooth' });
		expect(shot2).toMatchObject({ camera: 'cam1', to: 'cam2', ease: 'linear' });
		expect(doc.tracks[1].items[0]).toMatchObject({ target: 'door', clip: 'Open', speed: 1 });
		expect(doc.tracks[2].items[0]).toMatchObject({ sound: 'abcdef0123456789', name: 'music.mp3', gain: 0.5, caption: 'Long ago...' });
		expect(doc.tracks[3].items[0]).toMatchObject({ t: 5, dur: 0, name: 'lights' });
		const prop = doc.tracks[4];
		expect(prop).toMatchObject({ target: 'lamp', path: 'position.y', type: 'number' });
		expect(prop.keys).toHaveLength(2);
		expect(prop.keys.every((/** @type {any} */ k) => k.src === 'user')).toBe(true);
		expect(sampleCurve('number', prop.keys, 2)).toBeCloseTo(3, 5);
	});
	it('grows past 10 s when the items do, and keeps an asked duration', () => {
		const long = buildSequence({ tracks: [{ kind: 'event', items: [{ t: 14.2, name: 'end' }] }] }, {}, ctx);
		expect(long.doc.duration).toBe(14.2);
		expect(buildSequence({ duration: 4 }, {}, ctx).doc.duration).toBe(4);
	});
	it('names a sequence uniquely and refuses a taken name', () => {
		const all = { a: { id: 'a', name: 'Sequence' } };
		expect(buildSequence({}, all, ctx).doc.name).toBe('Sequence 2');
		expect(attempt(() => buildSequence({ name: 'sequence' }, all, ctx))).toEqual({ error: expect.stringContaining('exists') });
	});
	it('refuses what cannot play, and says why', () => {
		const e = (/** @type {any} */ spec) => /** @type {any} */ (attempt(() => buildSequence({ tracks: [spec] }, {}, ctx))).error;
		expect(e({ kind: 'camera', items: [{ t: 0, camera: 'Door' }] })).toMatch(/not a camera/);
		expect(e({ kind: 'camera', items: [{ t: 0, camera: 'nobody' }] })).toMatch(/no object "nobody"/);
		expect(e({ kind: 'clip', items: [{ object: 'Door', clip: 'Wave' }] })).toMatch(/has: Open, Close/);
		expect(e({ kind: 'clip', items: [{ object: 'Lamp', clip: 'Glow' }] })).toMatch(/no clips yet/);
		expect(e({ kind: 'audio', items: [{ sound: 'none.wav' }] })).toMatch(/no sound/);
		expect(e({ kind: 'event', items: [{ t: 1 }] })).toMatch(/needs a name/);
		expect(e({ kind: 'property', object: 'Door', path: 'camera.fov', keys: [{ t: 0, v: 40 }] })).toMatch(/not a camera/);
		expect(e({ kind: 'property', object: 'Door', path: 'material.color', keys: [{ t: 0, v: 1 }] })).toMatch(/cannot be keyed/);
		expect(e({ kind: 'laser' })).toMatch(/track kind/);
		expect(e({ kind: 'event', items: [{ t: -1, name: 'x' }] })).toMatch(/0 or more/);
	});
	it('takes rotation in degrees', () => {
		const { doc } = buildSequence({ tracks: [{ kind: 'property', object: 'Door', path: 'rotation.y', keys: [{ t: 0, v: 0 }, { t: 1, v: 90 }] }] }, {}, ctx);
		expect(doc.tracks[0].keys[1].v).toBeCloseTo(Math.PI / 2, 6);
		const quat = buildSequence({ tracks: [{ kind: 'property', object: 'Door', path: 'rotation', keys: [{ t: 0, v: [0, 90, 0] }] }] }, {}, ctx).doc.tracks[0];
		expect(quat.path).toBe('quaternion');
		expect(quat.keys[0].v[1]).toBeCloseTo(Math.SQRT1_2, 6);
	});
});

describe('edit', () => {
	const base = () => buildSequence(cutscene, {}, ctx);
	it('sets, removes, changes and adds in one document', () => {
		const { id, doc } = base();
		const shotId = doc.tracks[0].items[0].id;
		const eventTrack = doc.tracks[3].id;
		const audioItem = doc.tracks[2].items[0].id;
		const r = editSequenceDoc(doc, {
			set: { autoplay: true, loop: true, name: 'Opening' },
			remove: [eventTrack],
			change: [{ id: shotId, dur: 2.5 }, { id: audioItem, caption: '' }],
			add: [{ track: doc.tracks[1].id, items: [{ t: 8, object: 'Door', clip: 'Close' }] }, { kind: 'event', name: 'Cues', items: [{ t: 9, name: 'boom' }] }]
		}, { [id]: doc }, ctx);
		expect(r.doc.id).toBe(id);
		expect(r.doc).toMatchObject({ name: 'Opening', autoplay: true, loop: true });
		expect(r.doc.tracks.find((/** @type {any} */ t) => t.id === eventTrack)).toBeUndefined();
		expect(r.doc.tracks[0].items[0]).toMatchObject({ id: shotId, dur: 2.5, camera: 'cam1' });
		expect(r.doc.tracks[2].items[0].caption).toBeUndefined();
		expect(r.doc.tracks[1].items.map((/** @type {any} */ i) => i.clip)).toEqual(['Open', 'Close']);
		expect(r.doc.tracks.at(-1)).toMatchObject({ kind: 'event', name: 'Cues' });
		expect(r.removed).toEqual([eventTrack]);
		expect(r.changed).toEqual([shotId, audioItem]);
		expect(r.added).toHaveLength(2);
		expect(doc.name).toBe('Intro'); // the input is left alone
	});
	it('adds keys to a property track and fits the length', () => {
		const { id, doc } = base();
		const prop = doc.tracks[4];
		const r = editSequenceDoc(doc, { add: [{ track: prop.id, keys: [{ t: 12, v: 0, ease: 'bounce' }] }], fit: true }, { [id]: doc }, ctx);
		expect(r.doc.tracks[4].keys.length).toBeGreaterThanOrEqual(3);
		expect(r.doc.duration).toBe(12);
	});
	it('refuses an unknown id with the way to find them', () => {
		const { id, doc } = base();
		expect(attempt(() => editSequenceDoc(doc, { remove: ['it-nope'] }, { [id]: doc }, ctx))).toEqual({ error: expect.stringContaining('list {sequence}') });
		expect(attempt(() => editSequenceDoc(doc, { add: [{ track: 'Nope', items: [{ t: 0, name: 'x' }] }] }, { [id]: doc }, ctx))).toEqual({ error: expect.stringContaining('no track "Nope"') });
	});
	it('finds a track by name', () => {
		const { id, doc } = base();
		const r = editSequenceDoc(doc, { add: [{ track: 'event', items: [{ t: 7, name: 'later' }] }] }, { [id]: doc }, ctx);
		expect(r.doc.tracks[3].items.map((/** @type {any} */ i) => i.name)).toEqual(['lights', 'later']);
	});
});

describe('answers', () => {
	it('lists briefly, and in full with names', () => {
		const { doc } = buildSequence(cutscene, {}, ctx);
		const brief = describeSequence(doc, ctx.nameOf);
		expect(brief.tracks.map((/** @type {any} */ t) => t.kind)).toEqual(['camera', 'clip', 'audio', 'event', 'property']);
		expect(brief.tracks[0].items).toBe(2);
		const full = describeSequence(doc, ctx.nameOf, { full: true });
		expect(full.tracks[0].items[1]).toMatchObject({ cameraName: 'Camera one', toName: 'Camera two' });
		expect(full.tracks[1].items[0]).toMatchObject({ objectName: 'Door', clip: 'Open' });
		expect(full.tracks[4].keys).toEqual([{ t: 0, v: 1 }, { t: 2, v: 3 }]);
	});
	it('finds a sequence by id or name and lists the rest when it cannot', () => {
		const all = { s1: { id: 's1', name: 'Intro' } };
		expect(sequenceRef(all, 'intro').id).toBe('s1');
		expect(attempt(() => sequenceRef(all, 'Outro'))).toEqual({ error: 'no sequence "Outro" (there are: "Intro")' });
		expect(attempt(() => sequenceRef({}, 'x'))).toEqual({ error: expect.stringContaining('has none') });
	});
});

describe('paths and rotation', () => {
	it('round-trips Euler degrees through a quaternion', () => {
		for (const e of [[0, 0, 0], [30, 45, 60], [-90, 10, 170]]) {
			const back = quatToEulerDeg(eulerDegToQuat(e));
			back.forEach((v, i) => expect(v).toBeCloseTo(e[i], 2));
		}
	});
	it('maps tool paths', () => {
		expect(toolPath('fov').path).toBe('camera.fov');
		expect(toolPath('visible').toCurve(true)).toBe(1);
		expect(toolPath('scale').toCurve(2)).toEqual([2, 2, 2]);
	});
});

describe('whole-object keys', () => {
	const obj = { name: 'Crate', applies: (/** @type {string} */ ch) => ch !== 'light.intensity' && ch !== 'camera.fov', value: (/** @type {string} */ ch) => (ch === 'opacity' ? 1 : 0) };
	it('splits the key fields into the panel\'s channels with eases', () => {
		const { clip, fields } = buildAuthoredClip(null, { keys: [{ t: 0, position: [0, 0, 0] }, { t: 2, position: [4, 0, 0], rotation: [0, 90, 0], ease: 'ease-in' }] }, obj);
		expect(fields.sort()).toEqual(['position', 'rotation']);
		const px = clip.tracks.find((/** @type {any} */ t) => t.channel === 'pos.x');
		expect(px.keys.map((/** @type {any} */ k) => k.v)).toEqual([0, 4]);
		expect(px.keys[0].ease).toEqual(EASE_BEZIER['ease-in-out']);
		const ry = clip.tracks.find((/** @type {any} */ t) => t.channel === 'rot.y');
		// the rotation's first key is at 2 s, so it starts from the object's value now
		expect(ry.keys.map((/** @type {any} */ k) => [k.t, k.v])).toEqual([[0, 0], [2, Math.PI / 2]]);
		expect(clip.duration).toBe(2);
		expect(clip.loop).toBe('loop');
	});
	it('a fade that starts later holds until then', () => {
		const { clip } = buildAuthoredClip(null, { keys: [{ t: 1, opacity: 1 }, { t: 3, opacity: 0 }], loop: 'once' }, obj);
		const op = clip.tracks[0];
		expect(op.keys.map((/** @type {any} */ k) => [k.t, k.v])).toEqual([[0, 1], [1, 1], [3, 0]]);
		expect(clip.loop).toBe('once');
	});
	it('replaces only the channels it names', () => {
		const first = buildAuthoredClip(null, { keys: [{ t: 0, opacity: 1 }, { t: 1, position: [0, 1, 0] }] }, obj).clip;
		const next = buildAuthoredClip(first, { keys: [{ t: 0, opacity: 0.2 }, { t: 4, opacity: 1 }] }, obj).clip;
		expect(next.tracks.map((/** @type {any} */ t) => t.channel).sort()).toEqual(['opacity', 'pos.x', 'pos.y', 'pos.z']);
		expect(next.duration).toBe(4);
		expect(buildAuthoredClip(first, { keys: [{ t: 0, opacity: 0 }], clear: true }, obj).clip.tracks).toHaveLength(1);
	});
	it('stepped holds, bounce inserts touch-downs', () => {
		const stepped = easedKeys([{ t: 0, v: 0, ease: 'stepped' }, { t: 1, v: 1, ease: 'linear' }]);
		expect(stepped.map((k) => [k.t, k.v])).toEqual([[0, 0], [0.999, 0], [1, 1]]);
		const bounce = easedKeys([{ t: 0, v: 0, ease: 'bounce' }, { t: 2.75, v: 1, ease: 'linear' }]);
		expect(bounce.length).toBe(8);
		expect(bounce[1].t).toBeCloseTo(1, 6);
		expect(bounce[1].v).toBe(1);
	});
	it('refuses a channel the object cannot take', () => {
		expect(attempt(() => buildAuthoredClip(null, { keys: [{ t: 0, light: 2 }] }, obj))).toEqual({ error: expect.stringContaining('not a light') });
		expect(attempt(() => buildAuthoredClip(null, { keys: [{ t: 0 }] }, obj))).toEqual({ error: expect.stringContaining('no value') });
		expect(attempt(() => buildAuthoredClip(null, { keys: [{ t: 0, opacity: 1, ease: 'wobble' }] }, obj))).toEqual({ error: expect.stringContaining('ease') });
	});
	it('converts sRGB colour to linear and reads clips back in the tool\'s words', () => {
		expect(colorToLinear('#ffffff')).toEqual([1, 1, 1]);
		expect(colorToLinear('#000000')).toEqual([0, 0, 0]);
		expect(colorToLinear([0.5, 0.5, 0.5])[0]).toBeCloseTo(0.214, 3);
		const { clip } = buildAuthoredClip(null, { keys: [{ t: 0, rotation: [0, 0, 0] }, { t: 1, rotation: [0, 45, 0] }] }, obj);
		const read = describeAuthoredClip('c1', clip, true);
		expect(read.default).toBe(true);
		expect(read.channels.rotation.find((/** @type {any} */ c) => c.channel === 'rot.y').keys).toEqual([[0, 0, 'ease-in-out'], [1, 45, 'ease-in-out']]); // 110: the ease comes back
	});
});

describe('a clip file in words', () => {
	const tp = {
		name: 'Wave',
		duration: 1,
		fps: 30,
		frames: 30,
		loop: true,
		rootMotion: 'inplace',
		humanoid: { rightUpperArm: 1 },
		nodes: [{ name: 'hips' }, { name: 'arm' }],
		tracks: [{ node: 1, path: 'rotation', times: new Float32Array([0, 1]), values: new Float32Array([0, 0, 0, 1, 0, 0.7071068, 0, 0.7071068]), interp: 'LINEAR' }],
		provenance: { tool: 'extract', source: 'Robot' }
	};
	it('names humanoid bones and reads one track in degrees', () => {
		const d = describeClipFile(tp, { track: 0 });
		expect(d).toMatchObject({ clip: 'Wave', humanoid: true, bones: 1, madeBy: 'extract' });
		expect(d.tracks[0]).toEqual({ track: 0, node: 'rightUpperArm', property: 'rotation', keys: 2, from: 0, to: 1 });
		expect(d.keys.keys[1][1][1]).toBeCloseTo(90, 1);
		expect(attempt(() => describeClipFile(tp, { track: 3 }))).toEqual({ error: expect.stringContaining('tracks 0 to 0') });
	});
});

// 77 (video desk): the AI reaches the cut and the captions through the same timeline tool
describe('the cut and captions in words (77)', () => {
	const mctx = {
		...ctx,
		media: (/** @type {string} */ ref) => (ref === 'beach.mp4' || ref === 'feedbeef00112233' ? { hash: 'feedbeef00112233', name: 'beach.mp4', kind: 'video' } : ref === 'card.png' || ref === 'cafe0011' ? { hash: 'cafe0011', name: 'card.png', kind: 'image' } : null)
	};
	const film = {
		name: 'Cut',
		tracks: [
			{ kind: 'video', items: [{ t: 0, dur: 4, clip: 'beach.mp4' }, { t: 4, dur: 2, clip: 'card.png', trans: { kind: 'crossfade', dur: 0.5 }, fadeOut: 0.5 }] },
			{ kind: 'title', items: [{ t: 0.5, dur: 2, text: 'Summer', sub: 'a short film', preset: 'lower' }] },
			{ kind: 'captions', items: [{ t: 1, dur: 2, text: 'Hello there', speaker: 'Ana' }] }
		]
	};
	it('creates video, title and caption tracks the document understands', () => {
		const { doc } = buildSequence(film, {}, mctx);
		expect(doc.tracks.map((/** @type {any} */ t) => t.kind)).toEqual(['video', 'title', 'caption']);
		expect(doc.tracks[0].items[0]).toMatchObject({ src: 'feedbeef00112233', name: 'beach.mp4', media: 'video' });
		expect(doc.tracks[0].items[1]).toMatchObject({ media: 'image', trans: { kind: 'crossfade', dur: 0.5 }, fadeOut: 0.5 });
		expect(doc.tracks[1].items[0]).toMatchObject({ text: 'Summer', sub: 'a short film', preset: 'lower' });
		expect(doc.tracks[2].items[0]).toMatchObject({ text: 'Hello there', speaker: 'Ana' });
	});
	it('edits a cue and takes a transition off, and reads them back in its own words', () => {
		const { id, doc } = buildSequence(film, {}, mctx);
		const cue = doc.tracks[2].items[0].id;
		const still = doc.tracks[0].items[1].id;
		const r = editSequenceDoc(doc, { change: [{ id: cue, text: 'Hi' }, { id: still, trans: null }] }, { [id]: doc }, mctx);
		expect(r.doc.tracks[2].items[0]).toMatchObject({ text: 'Hi', speaker: 'Ana' });
		expect(r.doc.tracks[0].items[1].trans).toBeUndefined();
		const read = describeSequence(r.doc, () => '', { full: true });
		expect(JSON.stringify(read)).toContain('Hi');
	});
	it('refuses what it cannot place', () => {
		expect((/** @type {any} */ (attempt(() => buildSequence({ tracks: [{ kind: 'video', items: [{ t: 0, clip: 'nope.mp4' }] }] }, {}, mctx)))).error).toMatch(/no video or image/);
		expect((/** @type {any} */ (attempt(() => buildSequence({ tracks: [{ kind: 'title', items: [{ t: 0, preset: 'huge' }] }] }, {}, mctx)))).error).toMatch(/preset/);
		expect((/** @type {any} */ (attempt(() => buildSequence({ tracks: [{ kind: 'caption', items: [{ t: 0 }] }] }, {}, mctx)))).error).toMatch(/needs text/);
		expect((/** @type {any} */ (attempt(() => buildSequence({ tracks: [{ kind: 'title', items: [{ t: 0, trans: 'spin' }] }] }, {}, mctx)))).error).toMatch(/crossfade/);
	});
});

describe('77 K4: the timeline tool mixes sound (vol curve, fades, dialogue, ducking)', () => {
	const mixed = {
		name: 'Mix',
		duration: 10,
		tracks: [
			{ kind: 'audio', name: 'Music', duck: 0.2, items: [{ t: 0, dur: 10, sound: 'music.mp3', trans: 'fade', fadeOut: 2, vol: [{ t: 0, v: 1 }, { t: 8, v: 0.5 }] }] },
			{ kind: 'audio', name: 'Voice', voice: true, items: [{ t: 3, dur: 2, sound: 'music.mp3' }] }
		]
	};
	it('builds: duck / voice on the tracks, the curve and fades on the sound, and describes them back', () => {
		const { doc } = buildSequence(mixed, {}, ctx);
		const [music, voice] = doc.tracks;
		expect(music.duck).toBe(0.2);
		expect(voice.voice).toBe(true);
		expect(music.items[0].vol.map((/** @type {any} */ k) => [k.t, k.v])).toEqual([[0, 1], [8, 0.5]]);
		expect(music.items[0].fadeOut).toBe(2);
		expect(music.items[0].trans.kind).toBe('fade');
		const d = /** @type {any} */ (describeSequence(doc, ctx.nameOf, { full: true }));
		const md = d.tracks.find((/** @type {any} */ t) => t.name === 'Music');
		expect(md.duck).toBe(0.2);
		expect(md.items[0].vol).toEqual([{ t: 0, v: 1 }, { t: 8, v: 0.5 }]);
		expect(d.tracks.find((/** @type {any} */ t) => t.name === 'Voice').voice).toBe(true);
	});
	it('edits: duck off, vol null takes the curve off, a bad vol is refused', () => {
		const { id, doc } = buildSequence(mixed, {}, ctx);
		const music = doc.tracks[0];
		const r = /** @type {any} */ (editSequenceDoc(doc, { change: [{ id: music.id, duck: false }, { id: music.items[0].id, vol: null }] }, { [id]: doc }, ctx));
		const next = r.doc.tracks[0];
		expect(next.duck).toBe(false);
		expect('vol' in next.items[0]).toBe(false);
		expect(attempt(() => editSequenceDoc(doc, { change: [{ id: music.items[0].id, vol: 3 }] }, { [id]: doc }, ctx))).toEqual({ error: expect.stringContaining('vol') });
		expect(attempt(() => editSequenceDoc(doc, { change: [{ id: doc.tracks[0].id, voice: true }] }, { [id]: doc }, ctx))).not.toHaveProperty('error');
	});
});

// 111 deform-motion: key_object {space}. The spike's bounce keyed heights 0 -> 2 -> 0 on a box standing at y = 3;
// the replay (stands + key - first key) is right only when the object stands at the first key.
describe('key_object space', () => {
	const box = { name: 'Box', applies: () => true, value: (/** @type {string} */ ch) => (ch === 'pos.y' ? 3 : 0) };
	const bounce = [{ t: 0, position: [0, 0, 0] }, { t: 0.5, position: [0, 2, 0] }, { t: 1, position: [0, 0, 0] }];
	const stands = [0, 3, 0];
	it('absolute: the object moves to the first key, so the lowest point is the floor, not 3 m under it', () => {
		const built = buildAuthoredClip(null, { keys: bounce }, box);
		const to = startOfClip(built, stands);
		expect(to).toEqual([0, 0, 0]);
		// replay at the bottom of the bounce = base (now the first key) + (key - first key)
		const y = built.clip.tracks.find((/** @type {any} */ t) => t.channel === 'pos.y');
		const low = Math.min(...y.keys.map((/** @type {any} */ k) => (to?.[1] ?? NaN) + (k.v - y.keys[0].v)));
		expect(low).toBe(0);
	});
	it('absolute: no move when it already stands at the first key, or the first key is after 0 s', () => {
		expect(startOfClip(buildAuthoredClip(null, { keys: [{ t: 0, position: [0, 3, 0] }, { t: 1, position: [0, 5, 0] }] }, box), stands)).toBeNull();
		expect(startOfClip(buildAuthoredClip(null, { keys: [{ t: 1, position: [0, 5, 0] }] }, box), stands)).toBeNull();
		expect(startOfClip(buildAuthoredClip(null, { keys: [{ t: 0, opacity: 1 }, { t: 1, opacity: 0 }] }, box), stands)).toBeNull();
	});
	it('relative: offsets from where it stands, no move', () => {
		const keys = relativeKeys(bounce, stands);
		expect(keys.map((/** @type {any} */ k) => k.position[1])).toEqual([3, 5, 3]);
		expect(startOfClip(buildAuthoredClip(null, { keys }, box), stands)).toBeNull();
		// a bad position is left for the builder to refuse in its own words
		expect(relativeKeys([{ t: 0, position: [0, 'up', 0] }], stands)[0].position[1]).toBe('up');
		expect(() => buildAuthoredClip(null, { keys: relativeKeys([{ t: 0, position: [0, 'up', 0] }], stands) }, box)).toThrow(/position/);
	});
});
