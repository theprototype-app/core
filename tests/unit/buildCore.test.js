// build-one-call rows 1-5: the pure core of "a whole build in one call" (create_objects groups / rig / clip / onError)
// with fake handlers: a scene of named things, a history that is a list, a mark that is its length.
import { describe, it, expect } from 'vitest';
import { summarizeToolCall, touchedUuids } from '../../src/lib/agentLogSummary.js';
import { checkBuild, runBuild, isBuildCall, buildLabel, fitAnswer, idsOf, BUILD_LIMITS } from '../../src/lib/agent/buildCore.js';

const LAMP = () => ({
	objects: [
		{ kind: 'primitive', primitive: 'Cylinder', name: 'base', params: [0.2, 0.2, 0.05], position: [0, 0.025, 0] },
		{ kind: 'primitive', primitive: 'Box', name: 'arm', params: [0.05, 0.6, 0.05], position: [0, 0.35, 0] },
		{ kind: 'primitive', primitive: 'Cone', name: 'shade', params: [0.15, 0.2], position: [0, 0.7, 0] }
	],
	groups: [
		{ name: 'head', members: ['shade'], pivot: [0, 0.65, 0] },
		{ name: 'lamp', members: ['base', 'arm', 'head'] }
	],
	rig: [{ object: 'head', kind: 'limit', x: [-40, 40] }],
	clip: { object: 'lamp', clip: 'Nod', tracks: [{ part: 'head', keys: [{ t: 0, rot: [0, 0, 0] }, { t: 1, rot: [30, 0, 0] }] }], loop: true }
});

/** a fake app: `scene` = name -> uuid of what exists before the call; `fail` = which step fails at run time */
function fakeApp(/** @type {any} */ opts = {}) {
	const scene = new Map(Object.entries(opts.scene ?? {}));
	/** @type {string[]} */
	const history = [];
	/** @type {string[]} */
	const calls = [];
	let n = 0;
	const fail = opts.fail ?? {};
	const sceneRef = (/** @type {string} */ ref) => ([...scene.values()].includes(ref) ? ref : (scene.get(ref) ?? null));
	/** tagged: what this call itself recorded, in order (the mark counts these; a rollback takes these and no others) */
	const own = /** @type {any[]} */ ([]);
	const record = history.push.bind(history);
	if (opts.tagged)
		history.push = (/** @type {string[]} */ ...items) => {
			// the build's hands record through here; the test's own "person" pushes go through `record` below
			own.push(...items);
			return record(...items);
		};
	/** @type {any} */
	const h = {
		sceneRef,
		locked: (/** @type {string} */ u) => (opts.locked?.includes(u) ? 'it is being edited by Sam (they hold it)' : null),
		createObject: (/** @type {any} */ s) => {
			calls.push('object ' + s.name);
			if (fail.object === s.name) return { error: 'primitive creation failed' };
			const uuid = 'u' + ++n;
			history.push('create ' + uuid);
			return { uuid, name: s.name };
		},
		makeGroup: async (/** @type {any} */ g) => {
			calls.push('group ' + g.name + (g.pivot ? ' pivot' : '') + ' [' + g.members.join(',') + ']');
			if (opts.duringGroup) record(opts.duringGroup);
			if (fail.group === g.name) {
				history.push('half group');
				return { error: 'group creation failed' };
			}
			const uuid = 'g' + ++n;
			history.push('group ' + uuid);
			return { groupUuid: uuid };
		},
		setRig: async (/** @type {any[]} */ list) => {
			calls.push('rig ' + list.length);
			const bad = list.findIndex((c) => c.target === 'nowhere' || c.kind === fail.rigKind);
			if (bad >= 0) return { error: 'nothing was changed: #' + (bad + 1) + ' no object "nowhere"' };
			history.push('rig ' + list.length);
			return { ok: true, set: list.map((c, i) => ({ id: 'c' + ++n + '-' + i, object: c.object })) };
		},
		beforeClip: () => calls.push('wire closed'),
		writeClip: async (/** @type {any} */ c) => {
			calls.push('clip ' + c.object);
			if (fail.clip) return { error: 'none of the parts were found' };
			history.push('clip');
			return { ok: true, clip: c.clip, parts: c.tracks.map((/** @type {any} */ t) => t.part), missing: [] };
		},
		mark: () => (opts.tagged ? own.length : history.length),
		rollback: (/** @type {number} */ m) => {
			if (opts.historyMoved) return false;
			if (opts.tagged) for (const e of own.splice(m)) history.splice(history.lastIndexOf(e), 1);
			else history.splice(m);
			return true;
		}
	};
	return { h, history, calls, sceneRef, record };
}

/** @param {any} args @param {any} app */
const plan = (args, app) => /** @type {any} */ (checkBuild(args, app.sceneRef)).plan;

describe('build-one-call: the check (row 1)', () => {
	const app = fakeApp({ scene: { table: 'T1' } });
	/** @param {any} args */
	const refuse = (args) => /** @type {any} */ (checkBuild(args, app.sceneRef));
	it('refuses a duplicate name, across objects and groups', () => {
		const a = LAMP();
		a.groups[0].name = 'arm';
		expect(refuse(a)).toMatchObject({ at: 'groups[0].name' });
		const b = LAMP();
		b.objects[1].name = 'base';
		expect(refuse(b)).toMatchObject({ at: 'objects[1].name' });
	});
	it('refuses an unknown reference (member, rig object / target, clip object); a scene uuid and name are known', () => {
		const a = LAMP();
		a.groups[1].members.push('ghost');
		expect(refuse(a)).toMatchObject({ at: 'groups[1].members[3]' });
		const b = /** @type {any} */ (LAMP());
		b.rig[0] = { object: 'head', kind: 'look_at', target: 'nowhere' };
		expect(refuse(b)).toMatchObject({ at: 'rig[0].target' });
		const c = LAMP();
		c.clip.object = 'lampp';
		expect(refuse(c)).toMatchObject({ at: 'clip.object' });
		const d = LAMP();
		d.groups[1].members.push('table', 'T1'.toString());
		expect(refuse(d)).toMatchObject({ at: 'groups[1].members[4]' }); // the same scene object twice
		d.groups[1].members.pop();
		expect(refuse(d).plan).toBeTruthy();
	});
	it('refuses a group cycle and an empty group', () => {
		const a = LAMP();
		a.groups[0].members = ['shade', 'lamp'];
		expect(refuse(a).error).toMatch(/cycle/);
		const b = LAMP();
		b.groups[0].members = [];
		expect(refuse(b)).toMatchObject({ at: 'groups[0].members' });
	});
	it('refuses each limit: 201 objects, 51 groups, depth 9, 33 constraints, 65 tracks, 513 keys a track, 2,001 keys, 64 KB, onError word', () => {
		const many = (/** @type {number} */ k) => Array.from({ length: k }, (_, i) => ({ kind: 'primitive', primitive: 'Box', name: 'o' + i }));
		expect(refuse({ objects: many(201), groups: [{ name: 'g', members: ['o0'] }] })).toMatchObject({ at: 'objects' });
		expect(refuse({ objects: many(200), groups: [{ name: 'g', members: ['o0'] }] }).plan).toBeTruthy();
		expect(refuse({ objects: many(51), groups: many(51).map((o, i) => ({ name: 'g' + i, members: [o.name] })) })).toMatchObject({ at: 'groups' });
		const chain = Array.from({ length: 9 }, (_, i) => ({ name: 'g' + i, members: [i ? 'g' + (i - 1) : 'o0'] }));
		expect(refuse({ objects: many(1), groups: chain })).toMatchObject({ at: 'groups[8]' });
		expect(refuse({ objects: many(1), groups: chain.slice(0, 8) }).plan).toBeTruthy();
		expect(refuse({ objects: many(1), rig: Array.from({ length: 33 }, () => ({ object: 'o0', kind: 'limit' })) })).toMatchObject({ at: 'rig' });
		const tr = (/** @type {number} */ k, /** @type {number} */ keys) => Array.from({ length: k }, () => ({ part: 'o0', keys: Array.from({ length: keys }, (_, t) => ({ t })) }));
		expect(refuse({ objects: many(1), clip: { object: 'o0', tracks: tr(65, 1) } })).toMatchObject({ at: 'clip.tracks' });
		expect(refuse({ objects: many(1), clip: { object: 'o0', tracks: tr(1, 513) } })).toMatchObject({ at: 'clip.tracks[0].keys' });
		expect(refuse({ objects: many(1), clip: { object: 'o0', tracks: tr(4, 501) } })).toMatchObject({ at: 'clip.tracks' });
		expect(refuse({ objects: many(1), clip: { object: 'o0', tracks: tr(4, 500) } }).plan).toBeTruthy();
		expect(refuse({ objects: [{ kind: 'primitive', name: 'x'.repeat(70000) }], onError: 'stop' })).toMatchObject({ at: 'arguments' });
		expect(refuse({ objects: many(1), onError: 'undo' })).toMatchObject({ at: 'onError' });
	});
	it('a refused check changes nothing, whatever onError says', async () => {
		for (const onError of ['skip', 'stop', 'rollback']) {
			const a = { ...LAMP(), onError };
			a.groups[1].members.push('ghost');
			const r = /** @type {any} */ (checkBuild(a, app.sceneRef));
			expect(r.plan).toBeUndefined();
			expect(r.error).toMatch(/^nothing was changed/);
		}
	});
});

describe('build-one-call: order (row 2)', () => {
	it('paces before every object, group and rig chunk, asking for that step\'s edits (rate limit, row 13)', async () => {
		const app = fakeApp();
		/** @type {any[]} */ const paced = [];
		await runBuild(plan(LAMP(), app), { ...app.h, pace: (/** @type {number} */ n) => { paced.push(n); app.calls.push('pace ' + n); } });
		expect(paced).toEqual([4, 4, 4, 5, 7, 6]);
		expect(app.calls.indexOf('pace 4')).toBe(0);
		expect(app.calls.indexOf('pace 6')).toBe(app.calls.indexOf('rig 1') - 1);
	});
	it('groups written out of order are built children first; the clip is last, after the wire batch closes', async () => {
		const app = fakeApp();
		const a = LAMP();
		a.groups.reverse();
		const r = await runBuild(plan(a, app), app.h);
		expect(app.calls).toEqual(['object base', 'object arm', 'object shade', 'group head pivot [u3]', 'group lamp [u1,u2,g4]', 'rig 1', 'wire closed', 'clip g5']);
		expect(r).toMatchObject({ created: { base: 'u1', arm: 'u2', shade: 'u3' }, groups: { head: 'g4', lamp: 'g5' }, clip: { clip: 'Nod', parts: ['head'], missing: [] } });
		expect(r.rig).toHaveLength(1);
		expect(JSON.stringify(r).length).toBeLessThan(BUILD_LIMITS.answer);
	});
	it('the undo label names the first group no other group holds, else the count', () => {
		const app = fakeApp();
		expect(buildLabel(plan(LAMP(), app))).toBe('AI: build lamp');
		expect(buildLabel(plan({ objects: [{ kind: 'light' }, { kind: 'light' }], onError: 'stop' }, app))).toBe('AI: build 2 objects');
	});
});

describe('build-one-call: the onError matrix (row 3)', () => {
	const where = { objects: { object: 'arm' }, groups: { group: 'head' }, rig: { rigKind: 'limit' }, clip: { clip: true } };
	const at = { objects: 'objects[1]', groups: 'groups[0]', rig: 'rig[0]', clip: 'clip' };
	for (const step of /** @type {const} */ (['objects', 'groups', 'rig', 'clip'])) {
		it('a failure at ' + step + ': rollback takes it all back', async () => {
			const app = fakeApp({ fail: where[step] });
			const r = await runBuild(plan({ ...LAMP(), onError: 'rollback' }, app), app.h);
			expect(r).toMatchObject({ failedAt: at[step], rolledBack: true });
			expect(app.history).toEqual([]);
		});
		it('a failure at ' + step + ': stop keeps what ran and lists what did not', async () => {
			const app = fakeApp({ fail: where[step] });
			const r = await runBuild(plan({ ...LAMP(), onError: 'stop' }, app), app.h);
			expect(r.stoppedAt).toBe(at[step]);
			expect(r.notRun[0]).toBe(at[step]);
			expect(r.notRun.at(-1)).toBe('clip');
			expect(app.history).not.toContain('half group');
			expect(app.history.length).toBe({ objects: 1, groups: 3, rig: 5, clip: 6 }[step]);
		});
		it('a failure at ' + step + ': skip leaves it and what names it out, the rest goes on', async () => {
			const app = fakeApp({ fail: where[step] });
			const r = await runBuild(plan({ ...LAMP(), onError: 'skip' }, app), app.h);
			expect(r.skipped[0].at).toBe(at[step]);
			expect(app.history).not.toContain('half group');
			if (step === 'objects') expect(r.groups).toHaveProperty('lamp'); // the lamp is built from the rest
			if (step === 'groups') expect(r.skipped.map((/** @type {any} */ s) => s.at)).toEqual(['groups[0]', 'groups[1].members[2]', 'rig[0]']);
			if (step !== 'clip') expect(r.clip).toBeTruthy();
		});
	}
	it('an entry recorded while the build waited is not of this call: the rollback takes the build back whole and leaves that entry', async () => {
		// the hands take back by tag: only what the call itself recorded (build-history-tags)
		const app = fakeApp({ fail: { group: 'lamp' }, tagged: true });
		let waits = 0;
		let stamps = 0;
		const h = {
			...app.h,
			// an older runner's history count: no longer asked for (a count cannot tell whose entry arrived)
			stamp: () => ++stamps,
			// the person makes a box of their own while the build waits before its second object
			pace: async () => {
				if (++waits === 2) app.record('person create p1');
			}
		};
		const r = await runBuild(plan(LAMP(), app), h);
		expect(r).toMatchObject({ rolledBack: true, failedAt: 'groups[1]' });
		expect(r.kept).toBeUndefined();
		expect([...app.history]).toEqual(['person create p1']);
		expect(stamps).toBe(0);
	});
	it('skip and stop take back the failed item alone, past an entry somebody else recorded inside it', async () => {
		for (const onError of ['skip', 'stop']) {
			const app = fakeApp({ fail: { group: 'lamp' }, tagged: true, duringGroup: 'person create p2' });
			const r = await runBuild(plan({ ...LAMP(), onError }, app), app.h);
			expect(r.rolledBack, onError).toBeUndefined();
			expect(app.history, onError).toContain('person create p2');
			expect(app.history, onError).not.toContain('half group');
			expect(app.history.filter((e) => e.startsWith('create ')).length, onError).toBe(3);
		}
	});
	it('a rollback the history refused says so and lists what was kept', async () => {
		const app = fakeApp({ fail: { clip: true }, historyMoved: true });
		const r = await runBuild(plan(LAMP(), app), app.h);
		expect(r).toMatchObject({ rolledBack: false, failedAt: 'clip', kept: { groups: { lamp: expect.any(String) } } });
		expect(r.warning).toMatch(/could not be taken back/);
	});
	it('a member another person holds fails with the lock words', async () => {
		const app = fakeApp({ scene: { table: 'T1' }, locked: ['T1'] });
		const a = LAMP();
		a.groups[1].members.push('table');
		const r = await runBuild(plan(a, app), app.h);
		expect(r).toMatchObject({ failedAt: 'groups[1].members[3]', rolledBack: true });
		expect(r.error).toMatch(/being edited by Sam/);
		const s = await runBuild(plan({ ...a, onError: 'skip' }, fakeApp({ scene: { table: 'T1' }, locked: ['T1'] })), fakeApp({ scene: { table: 'T1' }, locked: ['T1'] }).h);
		expect(s.groups).toHaveProperty('lamp');
		expect(s.skipped[0].at).toBe('groups[1].members[3]');
	});
	it('a refused rig chunk is tried item by item: stop keeps the ones before the failure', async () => {
		const app = fakeApp();
		const a = /** @type {any} */ (LAMP());
		a.rig = [{ object: 'base', kind: 'limit' }, { object: 'arm', kind: 'limit' }, { object: 'head', kind: 'look_at', target: 'base' }];
		a.rig[2].target = 'arm';
		app.h.setRig = async (/** @type {any[]} */ list) => (list.some((c) => c.kind === 'look_at') ? { error: 'nothing was changed: #3 refused' } : (app.history.push('rig'), { ok: true, set: list.map((c) => ({ id: c.object })) }));
		const r = await runBuild(plan({ ...a, onError: 'stop' }, app), app.h);
		expect(r).toMatchObject({ stoppedAt: 'rig[2]', notRun: ['rig[2]', 'clip'], rig: ['u1', 'u2'] });
	});
});

describe('build-one-call: defaults (row 4) and names (row 5)', () => {
	it('objects-only with no onError is not a build (today\'s path); any of the four fields is', () => {
		expect(isBuildCall({ objects: [{ kind: 'light' }] })).toBe(false);
		expect(isBuildCall({ objects: [{ kind: 'light' }], from: 'x', count: 2 })).toBe(false);
		for (const k of ['groups', 'rig', 'clip', 'onError']) expect(isBuildCall({ objects: [], [k]: k === 'onError' ? 'skip' : [] })).toBe(true);
	});
	it('rollback is the default when groups, rig or clip is present; an objects-only call keeps the onError it names', () => {
		const app = fakeApp();
		expect(plan(LAMP(), app).onError).toBe('rollback');
		expect(plan({ objects: [{ kind: 'light' }], rig: [] }, app).onError).toBe('rollback');
		expect(plan({ objects: [{ kind: 'light' }], onError: 'stop' }, app).onError).toBe('stop');
	});
	it('a call name beats a scene name and is reported shadowed', async () => {
		const app = fakeApp({ scene: { lamp: 'OLD', base: 'OLD2' } });
		const r = await runBuild(plan(LAMP(), app), app.h);
		expect(r.shadowed).toEqual(['base', 'lamp']);
		expect(app.calls).toContain('clip g5'); // the clip went on the NEW lamp
		expect(app.calls.join(' ')).not.toMatch(/OLD/);
	});
	it('the answer stays near 4 KB: the maps are cut, the rest is said', () => {
		const created = Object.fromEntries(Array.from({ length: 200 }, (_, i) => ['object number ' + i, 'uuid-' + i + '-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx']));
		const a = fitAnswer({ created, rig: ['a'] });
		expect(JSON.stringify(a).length).toBeLessThan(BUILD_LIMITS.answer + 200);
		expect(a.moreNames.length).toBeGreaterThan(0);
		expect(Object.keys(a.ids).length + a.moreNames.length + (a.createdMore ?? 0)).toBe(200);
		expect(a.created).toBeUndefined();
		expect(a.note).toMatch(/list_scene/);
	});
});

describe('build-one-call: the AI\'s one line', () => {
	it('names the build and touches every object and group it made', () => {
		const r = { created: { base: 'u1', arm: 'u2' }, groups: { head: 'g1', lamp: 'g2' }, rig: ['c1'], clip: { clip: 'Nod', parts: ['head'], missing: [] } };
		expect(summarizeToolCall('create_objects', {}, r)).toBe('built lamp (2 objects, 2 groups, 1 constraint, clip Nod)');
		expect(touchedUuids('create_objects', {}, r)).toEqual(['u1', 'u2', 'g1', 'g2']);
		expect(summarizeToolCall('create_objects', {}, { error: 'x', failedAt: 'rig[0]', rolledBack: true })).toMatch(/^tried create objects/);
		expect(summarizeToolCall('create_objects', {}, { created: [{ uuid: 'a', name: 'pin' }] })).toBe('created 1 object (pin)');
	});
});

describe('create_objects answers one name -> uuid map', () => {
	it('rows become ids; a name said twice gets a number; failed rows are left out', () => {
		expect(idsOf([{ uuid: 'a', name: 'Box' }, { error: 'no' }, { uuid: 'b', name: 'Box' }])).toEqual({ Box: 'a', 'Box #2': 'b' });
	});
	it('a 117-object answer keeps every name under 4 KB', () => {
		const ids = Object.fromEntries(Array.from({ length: 117 }, (_, i) => ['prop_' + i, '0d9f3c2e-1a4b-4c6d-8e9f-1234567890' + (10 + i)]));
		const a = fitAnswer({ ids, created: ids });
		expect(JSON.stringify(a).length).toBeLessThanOrEqual(BUILD_LIMITS.answer);
		expect(Object.keys(a.ids).length + a.moreNames.length).toBe(117);
		expect(a.createdMore).toBeUndefined();
	});
});

describe('gaps-tools-2: groups[].snap "floor" stands a build as one', () => {
	const BANNER = (/** @type {any} */ snap) => ({
		objects: [
			{ kind: 'primitive', primitive: 'Box', name: 'pillarA', position: [-1, 1, 0], snap: 'floor' },
			{ kind: 'primitive', primitive: 'Box', name: 'pillarB', position: [1, 1, 0], snap: 'floor' },
			{ kind: 'primitive', primitive: 'Box', name: 'banner', position: [0, 2.2, 0], snap: 'floor' },
			{ kind: 'primitive', primitive: 'Cone', name: 'cactus', position: [6, 0, 0], snap: 'floor' }
		],
		groups: [{ name: 'gate', members: ['pillarA', 'pillarB', 'banner'], ...(snap ? { snap } : {}) }]
	});
	const withSnap = () => {
		const app = fakeApp();
		/** @type {any[]} */
		const specs = [];
		const create = app.h.createObject;
		app.h.createObject = (/** @type {any} */ s) => (specs.push(s), create(s));
		app.h.snapGroup = (/** @type {string} */ u) => (app.calls.push('snap ' + u), { warnings: [] });
		return { app, specs };
	};
	it('the group snaps once after it is made; its members do not snap alone; a row outside it still does', async () => {
		const { app, specs } = withSnap();
		const r = await runBuild(plan(BANNER('floor'), app), app.h);
		expect(r.error).toBeUndefined();
		expect(specs.filter((s) => s.snap).map((s) => s.name)).toEqual(['cactus']);
		const at = app.calls.indexOf('group gate [u1,u2,u3]');
		expect(app.calls[at + 1]).toBe('snap ' + r.groups.gate);
		expect(app.calls.filter((c) => c.startsWith('snap')).length).toBe(1);
	});
	it('COUNTERFACTUAL: with no group snap every part snaps alone (the banner fell) and the group is not snapped', async () => {
		const { app, specs } = withSnap();
		await runBuild(plan(BANNER(undefined), app), app.h);
		expect(specs.filter((s) => s.snap).length).toBe(4);
		expect(app.calls.some((c) => c.startsWith('snap'))).toBe(false);
	});
	it('a group snap other than "floor" is refused by the check', () => {
		const app = fakeApp();
		expect(/** @type {any} */ (checkBuild(BANNER('ground'), app.sceneRef))).toMatchObject({ at: 'groups[0].snap' });
	});
});
