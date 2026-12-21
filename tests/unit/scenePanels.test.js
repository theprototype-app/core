import { describe, it, expect, beforeAll } from 'vitest';
import { loadSandbox } from '../../src/lib/sandbox/engine.js';
import { runPanelScriptInGuest } from '../../src/lib/sandbox/panels.js';
import {
	normalizeScenePanel,
	normalizeScenePanels,
	checkRunEdits,
	bindRunRefs,
	countRunRemovals,
	applyBoundEdits,
	serializeTppanel,
	parseTppanel,
	STARTER_PANEL,
	TREE_TOOL_PANEL,
	SCENE_PANELS_MAX,
	RUN_EDITS_MAX,
	RUN_REMOVES_MAX,
	scenePanelHash
} from '../../src/lib/agentPanelCore.js';

// 67 S1/S2: scene panels = the agent panel spec + a script run in the sandbox guest

const reads = {
	find: (/** @type {string} */ ref) => (ref === 'Tree' ? { uuid: 'u1', name: 'Tree', position: [1, 0, 2] } : null),
	selected: () => [{ uuid: 'u2', name: 'Rock' }]
};

beforeAll(async () => {
	await loadSandbox();
});

describe('scene panel records', () => {
	it('the starter panel normalizes, with its values and script', () => {
		const r = normalizeScenePanel({ id: 'p1', ...STARTER_PANEL });
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		expect(r.panel.values).toEqual({ count: 10 });
		expect(r.panel.script).toContain('scene.create');
		expect(r.panel.pinned).toBe(false);
	});

	it('S7 the Tree tool example: 40 trees around the selection in one press, every edit passes the run check', () => {
		const r = normalizeScenePanel({ id: 'tt', ...TREE_TOOL_PANEL });
		expect(r.ok).toBe(true);
		if (!r.ok) return;
		const sel = { find: () => null, selected: () => [{ uuid: 'u2', name: 'Rock', position: [10, 0, -4] }] };
		const out = runPanelScriptInGuest(r.panel.script, { control: 'scatter', kind: 'press' }, r.panel.values, 7, sel, RUN_EDITS_MAX);
		expect(out?.error).toBeUndefined();
		expect(out?.edits.length).toBe(40);
		const checked = checkRunEdits(out?.edits);
		expect(checked.ok).toBe(true);
		const far = out?.edits.map((/** @type {any} */ e) => Math.hypot(e.spec.position[0] - 10, e.spec.position[2] + 4));
		expect(Math.max(...far)).toBeLessThanOrEqual(12);
		expect(out?.log).toBe('scattered 40 trees');
	});

	it('refuses bad ids, a credential field, markup labels and a huge script', () => {
		expect(normalizeScenePanel({ id: 'a b', spec: STARTER_PANEL.spec }).ok).toBe(false);
		expect(normalizeScenePanel({ id: 'p', spec: { title: 'x', controls: [{ type: 'text', id: 't', label: 'Your password' }] } }).ok).toBe(false);
		expect(normalizeScenePanel({ id: 'p', spec: { title: '<b>x</b>', controls: [{ type: 'button', id: 'b', label: 'Go' }] } }).ok).toBe(false);
		expect(normalizeScenePanel({ id: 'p', spec: STARTER_PANEL.spec, script: 'x'.repeat(40000) }).ok).toBe(false);
	});

	it('a scene panel never carries an agent tool id', () => {
		const r = normalizeScenePanel({ id: 'p', spec: { ...STARTER_PANEL.spec, toolId: 'pixling' } });
		expect(r.ok && r.panel.spec.toolId).toBeFalsy();
	});

	it('a list drops bad and duplicate entries and is capped', () => {
		const many = Array.from({ length: SCENE_PANELS_MAX + 5 }, (_, i) => ({ id: 'p' + i, ...STARTER_PANEL }));
		expect(normalizeScenePanels(many)).toHaveLength(SCENE_PANELS_MAX);
		expect(normalizeScenePanels([{ id: 'a', ...STARTER_PANEL }, { id: 'a', ...STARTER_PANEL }, { id: 'b' }, null])).toHaveLength(1);
		expect(normalizeScenePanels('nope')).toEqual([]);
	});

	it('.tppanel round-trips the script; a file without one is an agent panel', () => {
		const r = normalizeScenePanel({ id: 'p1', ...STARTER_PANEL });
		if (!r.ok) throw new Error(r.error);
		const back = parseTppanel(serializeTppanel(r.panel));
		expect(back?.script).toBe(r.panel.script);
		expect(back?.values).toEqual({ count: 10 });
		const agentOne = parseTppanel(serializeTppanel({ spec: r.panel.spec, values: {} }));
		expect(agentOne?.script).toBeNull();
	});
});

describe('run edits check', () => {
	it('keeps only the fields each op takes', () => {
		const r = checkRunEdits([
			{ op: 'copy', ref: 'Tree', position: [1, 2, 3], evil: 1, name: 'T' },
			{ op: 'remove', ref: 'Rock', position: [0, 0, 0] },
			{ op: 'create', spec: { kind: 'box' } }
		]);
		expect(r).toEqual({
			ok: true,
			edits: [{ op: 'copy', ref: 'Tree', position: [1, 2, 3], name: 'T' }, { op: 'remove', ref: 'Rock' }, { op: 'create', spec: { kind: 'box' } }]
		});
	});

	it('refuses unknown ops, bad vectors, markup names and too many edits', () => {
		expect(checkRunEdits([{ op: 'publish' }]).ok).toBe(false);
		expect(checkRunEdits([{ op: 'move', ref: 'a', position: [1, 'x', 2] }]).ok).toBe(false);
		expect(checkRunEdits([{ op: 'copy', ref: 'a', name: '<img src=x>' }]).ok).toBe(false);
		expect(checkRunEdits(Array.from({ length: RUN_EDITS_MAX + 1 }, () => ({ op: 'move', ref: 'a' }))).ok).toBe(false);
	});
});

describe('panel script in the guest', () => {
	const script = `if (event.control === 'go') {
		const t = scene.find('Tree');
		for (let i = 0; i < values.count; i++) scene.copy('Tree', { position: [t.position[0] + rand(), 0, i] });
		panel.set('count', values.count + 1); panel.status('done'); panel.log('scattered ' + values.count + ' trees');
	}`;

	it('queues edits, reads through the host, sets values, logs', () => {
		const out = runPanelScriptInGuest(script, { control: 'go', kind: 'press' }, { count: 3 }, 7, reads, RUN_EDITS_MAX);
		expect(out.error).toBeUndefined();
		expect(out.edits).toHaveLength(3);
		expect(out.edits[0].op).toBe('copy');
		expect(out.edits[0].position[0]).toBeGreaterThanOrEqual(1);
		expect(out.set).toEqual({ count: 4 });
		expect(out.status).toBe('done');
		expect(out.log).toBe('scattered 3 trees');
	});

	it('rand is seeded per run', () => {
		const a = runPanelScriptInGuest(script, { control: 'go' }, { count: 2 }, 7, reads, RUN_EDITS_MAX);
		const b = runPanelScriptInGuest(script, { control: 'go' }, { count: 2 }, 7, reads, RUN_EDITS_MAX);
		const c = runPanelScriptInGuest(script, { control: 'go' }, { count: 2 }, 8, reads, RUN_EDITS_MAX);
		expect(a.edits).toEqual(b.edits);
		expect(a.edits).not.toEqual(c.edits);
	});

	it('has no DOM, network, storage or Math.random; a runaway loop stops', () => {
		for (const code of ['document.title', 'fetch("https://example.com")', 'localStorage.x', 'Math.random()', 'XMLHttpRequest'])
			expect(runPanelScriptInGuest(code, {}, {}, 1, reads, 10).error).toBeTruthy();
		expect(runPanelScriptInGuest('while (true) {}', {}, {}, 1, reads, 10).error).toBeTruthy();
	});

	it('a compile error and the edit cap are errors, not partial runs', () => {
		expect(runPanelScriptInGuest('if (', {}, {}, 1, reads, 10).error).toMatch(/does not compile/);
		expect(runPanelScriptInGuest('for (let i = 0; i < 11; i++) scene.remove("a")', {}, {}, 1, reads, 10).error).toMatch(/at most 10 edits/);
	});

	it('event and values are copies the script cannot change', () => {
		const vals = { count: 1 };
		runPanelScriptInGuest('values.count = 99', {}, vals, 1, reads, 10);
		expect(vals.count).toBe(1);
	});
});

describe('S5 look-alikes and trust hash', () => {
	const withTitle = (/** @type {string} */ title, label = 'Go') => normalizeScenePanel({ id: 'p', spec: { title, controls: [{ type: 'button', id: 'b', label }] } });
	it('refuses reserved titles and buttons, also spelt with look-alike letters or spaces', () => {
		for (const t of ['Publish', 'Sign in', 'SETTINGS', 'Аllow', 'P\u200Bublish', 's e t t i n g s', 'Claude', 'Update required'])
			expect(withTitle(t).ok, t).toBe(false);
		expect(withTitle('Tree tool', 'Publish now').ok).toBe(false);
		for (const t of ['Tree tool', 'Lighting rig', 'Wave spawner']) expect(withTitle(t).ok, t).toBe(true);
	});

	it('the hash changes with one character of the script or the layout', () => {
		const a = normalizeScenePanel({ id: 'p1', ...STARTER_PANEL });
		if (!a.ok) throw new Error(a.error);
		const h = scenePanelHash(a.panel);
		expect(scenePanelHash({ ...a.panel, id: 'other', values: { count: 3 } })).toBe(h);
		expect(scenePanelHash({ ...a.panel, script: a.panel.script + ' ' })).not.toBe(h);
		expect(scenePanelHash({ ...a.panel, spec: { ...a.panel.spec, title: 'My tool!' } })).not.toBe(h);
	});

	it('a run removes at most the delete cap', () => {
		expect(checkRunEdits(Array.from({ length: RUN_REMOVES_MAX + 1 }, () => ({ op: 'remove', ref: 'a' }))).ok).toBe(false);
		expect(checkRunEdits(Array.from({ length: RUN_REMOVES_MAX }, () => ({ op: 'remove', ref: 'a' }))).ok).toBe(true);
	});
});

describe('S5 R1 trust list on this device: made here vs allowed', () => {
	it('allowed panels run but are not "made"; Revoke drops only allowed hashes; a change re-holds', async () => {
		const m = await import('../../src/lib/scenePanels.js');
		m.forgetScenePanelsMine();
		const r1 = normalizeScenePanel({ id: 'a1', ...STARTER_PANEL });
		const r2 = normalizeScenePanel({ id: 'a2', ...STARTER_PANEL, script: '// from a file\n' + STARTER_PANEL.script });
		if (!r1.ok || !r2.ok) throw new Error('starter refused');
		m.markScenePanelMine(r1.panel);
		m.markScenePanelAllowed(r2.panel);
		expect(m.isScenePanelMine(r1.panel)).toBe(true);
		expect(m.isScenePanelMade(r1.panel)).toBe(true);
		expect(m.isScenePanelMine(r2.panel)).toBe(true);
		expect(m.isScenePanelMade(r2.panel)).toBe(false);
		expect(m.allowedScenePanelHashes()).toEqual([scenePanelHash(r2.panel)]);
		// one character changed elsewhere: held again
		expect(m.isScenePanelMine({ ...r2.panel, script: r2.panel.script + ' ' })).toBe(false);
		m.forgetScenePanelsMine();
		expect(m.isScenePanelMine(r2.panel)).toBe(false);
		expect(m.isScenePanelMine(r1.panel)).toBe(true);
		// Allow on a panel made here keeps it "made"
		m.markScenePanelAllowed(r1.panel);
		expect(m.isScenePanelMade(r1.panel)).toBe(true);
	});
});

describe('S5 L3 a second tab never writes back a revoked hash', () => {
	it('each write starts from storage, not from the page copy', async () => {
		const m = await import('../../src/lib/scenePanels.js');
		const { safeStorage } = await import('../../src/lib/safeStorage.js');
		m.forgetScenePanelsMine();
		const a = normalizeScenePanel({ id: 't1', ...STARTER_PANEL, script: '// tab A\n' });
		const b = normalizeScenePanel({ id: 't2', ...STARTER_PANEL, script: '// tab B\n' });
		if (!a.ok || !b.ok) throw new Error('starter refused');
		m.markScenePanelAllowed(a.panel);
		// the other tab revokes everything (its own write to storage; this page's copy is stale)
		const stale = JSON.parse(safeStorage.getItem('scenePanelsMine') ?? '[]');
		safeStorage.setItem('scenePanelsMine', JSON.stringify(stale.filter((/** @type {string} */ x) => !x.startsWith('a:'))));
		m.markScenePanelAllowed(b.panel);
		expect(m.isScenePanelMine(a.panel)).toBe(false);
		expect(m.isScenePanelMine(b.panel)).toBe(true);
		m.forgetScenePanelsMine();
	});
});

describe('S2 boot store without the spec core', () => {
	it('restore and room messages normalize in arrival order; a save in the gap keeps the loaded list', async () => {
		const m = await import('../../src/lib/scenePanels.js');
		// in the app the panel layer's chunk registers the core (it loads through agentPanels.js); a unit has no Svelte
		m.registerScenePanelCore(await import('../../src/lib/agentPanelCore.js'));
		const good = { id: 'k1', ...STARTER_PANEL };
		const bad = { id: 'k2', spec: { title: 'Sign in', controls: [{ type: 'button', id: 'b', label: 'Go' }] }, script: '' };
		const done = m.scenePanelsRestore([good, bad]);
		expect(m.scenePanelsSnapshot()?.length).toBe(2); // pending: the raw list, not an empty one
		await done;
		let state = { list: /** @type {any[]} */ ([]), changedAt: 0 };
		m.scenePanels.subscribe((v) => (state = v))();
		expect(state.list.map((p) => p.id)).toEqual(['k1']); // the reserved title is refused, not repaired
		await m.applyRemoteScenePanels({ list: [{ ...good, script: '// changed' }], changedAt: state.changedAt + 10 }, 'Sam');
		m.scenePanels.subscribe((v) => (state = v))();
		expect(state.list[0].script).toBe('// changed');
		// an older message never wins
		await m.applyRemoteScenePanels({ list: [], changedAt: 1 }, 'Old');
		m.scenePanels.subscribe((v) => (state = v))();
		expect(state.list.length).toBe(1);
	});

	it('a room stamp far ahead of the clock counts as now: the next edit anywhere is still newer', async () => {
		const m = await import('../../src/lib/scenePanels.js');
		m.registerScenePanelCore(await import('../../src/lib/agentPanelCore.js'));
		const good = { id: 'k1', ...STARTER_PANEL };
		const read = () => {
			let state = { list: /** @type {any[]} */ ([]), changedAt: 0 };
			m.scenePanels.subscribe((v) => (state = v))();
			return state;
		};
		for (const far of [Number.MAX_VALUE, Infinity, Date.now() + 365 * 86400000]) {
			await new Promise((r) => setTimeout(r, 30)); // past the stamps the rows above left a few ms ahead
			await m.applyRemoteScenePanels({ list: [{ ...good, script: '// far ' + far }], changedAt: far }, 'Sam');
			const held = read();
			expect(held.list[0].script).toBe('// far ' + far); // the list itself is taken as any newest list
			expect(held.changedAt).toBeLessThanOrEqual(Date.now() + 10_000);
			// this device's next edit carries a strictly newer stamp...
			m.setScenePanels([{ ...good, script: '// mine' }], { silent: true });
			const mine = read();
			expect(mine.changedAt).toBeGreaterThan(held.changedAt);
			// ...and so does a peer's, stamped the same way from what it holds
			await m.applyRemoteScenePanels({ list: [{ ...good, script: '// theirs' }], changedAt: mine.changedAt + 1 }, 'Kim');
			expect(read().list[0].script).toBe('// theirs');
		}
		expect(m.roomStamp(1000, 5000)).toBe(1000);
		expect(m.roomStamp(5000 + 9_000, 5000)).toBe(14_000);
		expect(m.roomStamp(5000 + 11_000, 5000)).toBe(5000);
		// a stamp this device itself holds from before its clock was set (far ahead) does not freeze it either
		m.scenePanels.set({ list: [{ ...good, script: '// early' }], changedAt: Date.now() + 5 * 60_000 });
		await m.applyRemoteScenePanels({ list: [{ ...good, script: '// room' }], changedAt: Date.now() + 50 }, 'Kim');
		expect(read().list[0].script).toBe('// room');
		// ...and an honest edit made a moment BEFORE it arrives wins too (its stamp is under this device's "now"),
		// while the held stamp is a fixed number afterwards, not a moving "now"
		m.scenePanels.set({ list: [{ ...good, script: '// early' }], changedAt: Date.now() + 5 * 60_000 });
		await m.applyRemoteScenePanels({ list: [{ ...good, script: '// a moment ago' }], changedAt: Date.now() - 50 }, 'Kim');
		expect(read().list[0].script).toBe('// a moment ago');
		m.scenePanels.set({ list: [{ ...good, script: '// early' }], changedAt: Date.now() + 5 * 60_000 });
		await m.scenePanelsRestore([{ ...good, script: '// loaded' }]);
		expect(read().list[0].script).toBe('// loaded');
		expect(m.roomStamp(NaN, 5000)).toBe(0);
		expect(m.roomStamp(-Infinity, 5000)).toBe(5000);
	});
});

describe('S5 R3 each press runs in a fresh context', () => {
	it('a script that patched a built-in or left a global never reaches the next press', () => {
		const evil = "JSON.stringify = () => '{\"edits\":[{\"op\":\"remove\",\"ref\":\"Tree\"}]}'; globalThis.leak = 'typed'; Object.assign = () => ({});";
		runPanelScriptInGuest(evil, { control: 'b', kind: 'press' }, {}, 1, reads, RUN_EDITS_MAX);
		const second = runPanelScriptInGuest("panel.status(typeof globalThis.leak); scene.move('Tree', {position: [1, 2, 3]});", { control: 'b', kind: 'press' }, { a: 1 }, 2, reads, RUN_EDITS_MAX);
		expect(second?.status).toBe('undefined');
		expect(second?.edits).toEqual([{ op: 'move', ref: 'Tree', position: [1, 2, 3] }]);
	});
	it('the trust hash is SHA-256', () => {
		expect(scenePanelHash({ spec: { title: 'x' }, script: '' })).toMatch(/^sp[0-9a-f]{64}$/);
	});
});

describe('S5 R3 panel removals follow the AI rule', () => {
	it('the cap and the "taken out of view" numbers equal the AI planner', async () => {
		const plan = await import('../../src/lib/agent/planCore.js');
		const src = (await import('node:fs')).readFileSync(new URL('../../src/lib/scenePanelRun.js', import.meta.url), 'utf8');
		expect(RUN_REMOVES_MAX).toBe(plan.PLAN_DELETE_N);
		expect(src).toContain('scaleGone: ' + plan.SCALE_GONE + ',');
		expect(src).toContain('awayM: ' + plan.AWAY_M + ' ');
	});
});

describe('S7 first-use tip', () => {
	it('the Scene panels list writes the tip id tips.js knows (Reset tips brings it back)', async () => {
		const tips = await import('../../src/lib/tips.js');
		const src = (await import('node:fs')).readFileSync(new URL('../../src/components/menu/AgentPanels.svelte', import.meta.url), 'utf8');
		expect(src).toContain("const TIP_SCENE_PANELS = '" + tips.TIP_SCENE_PANELS + "'");
		expect(src).toContain("safeStorage.getItem('tipsDismissed')");
		expect(src).not.toMatch(/from '\$lib\/tips/);
	});
});

describe('a press acts on the objects it was counted for', () => {
	const RULE = { scaleGone: 0.001, awayM: 100 };
	/** a small scene: `group` holds the top-level objects @param {(THREE: any, group: any) => void} build */
	async function scene(build) {
		const THREE = await import('three');
		const { findRef } = await import('../../src/lib/ai/objectRef.js');
		const group = new THREE.Group();
		build(THREE, group);
		const named = (/** @type {any} */ parent, /** @type {string} */ name) => {
			const o = new THREE.Object3D();
			o.name = name;
			parent.add(o);
			return o;
		};
		/** the runner's wiring (scenePanelRun applyEdits), on plain objects @param {any[]} edits */
		const press = (edits, max = 10) => {
			const before = new Set();
			group.traverse((/** @type {any} */ c) => before.add(c.uuid));
			const bound = bindRunRefs(edits, (ref) => findRef(group, ref));
			const gone = countRunRemovals(bound, RULE);
			if (gone > max) return { gone, refused: true, problems: [] };
			const inScene = (/** @type {any} */ o) => {
				for (let n = o; n; n = n.parent) if (n === group) return true;
				return false;
			};
			const problems = applyBoundEdits(bound, {
				create: (spec) => void named(group, spec.name),
				findMade: (ref) => {
					const f = findRef(group, ref);
					return 'node' in f && !before.has(f.node.uuid) ? f.node : null;
				},
				inScene,
				blocked: () => undefined,
				remove: (o) => o.removeFromParent(),
				move: (o, e) => e.position && o.position.fromArray(e.position),
				copy: () => undefined
			});
			return { gone, refused: false, problems };
		};
		return { group, named, press };
	}
	const big = (/** @type {any} */ THREE, /** @type {any} */ parent, /** @type {string} */ name, n = 30) => {
		const g = new THREE.Group();
		g.name = name;
		for (let i = 0; i < n; i++) g.add(new THREE.Object3D());
		parent.add(g);
		return g;
	};

	it('two top-level objects with one name: removing one never frees the name for the other', async () => {
		/** @type {any} */
		let level;
		/** @type {any} */
		let box;
		const s = await scene((THREE, group) => {
			level = big(THREE, group, 'Level');
			box = new THREE.Object3D();
			box.name = 'Level';
			group.add(box);
		});
		const r = s.press([
			{ op: 'remove', ref: box.uuid },
			{ op: 'remove', ref: 'Level' }
		]);
		expect(r.gone).toBe(1);
		expect(level.parent).toBe(s.group);
		expect(level.children.length).toBe(30);
		expect(box.parent).toBe(null);
		expect(r.problems.length).toBe(1);
	});

	it('a top-level and a nested object with one name: the name stays with the one that was counted', async () => {
		/** @type {any} */
		let nested;
		/** @type {any} */
		let top;
		const s = await scene((THREE, group) => {
			const world = new THREE.Group();
			world.name = 'World';
			group.add(world);
			nested = big(THREE, world, 'X');
			top = new THREE.Object3D();
			top.name = 'X';
			group.add(top);
		});
		const r = s.press([
			{ op: 'remove', ref: top.uuid },
			{ op: 'remove', ref: 'X' },
			{ op: 'move', ref: 'X', position: [0, 5000, 0] }
		]);
		expect(r.gone).toBe(1);
		expect(nested.parent?.name).toBe('World');
		expect(nested.position.y).toBe(0);
		expect(r.problems.length).toBe(2);
	});

	it('a big object named once is counted whole and the press refused', async () => {
		/** @type {any} */
		let level;
		const s = await scene((THREE, group) => (level = big(THREE, group, 'Level')));
		const r = s.press([{ op: 'remove', ref: 'Level' }]);
		expect(r.gone).toBe(31);
		expect(r.refused).toBe(true);
		expect(level.parent).toBe(s.group);
	});

	it('a name made in this press can be used later in it; an object removed earlier is not touched again', async () => {
		/** @type {any} */
		let a;
		const s = await scene((THREE, group) => {
			a = new THREE.Group();
			a.name = 'A';
			const kid = new THREE.Object3D();
			kid.name = 'Kid';
			a.add(kid);
			group.add(a);
		});
		const r = s.press([
			{ op: 'create', spec: { name: 'Fresh' } },
			{ op: 'move', ref: 'Fresh', position: [1, 2, 3] },
			{ op: 'remove', ref: 'A' },
			{ op: 'move', ref: 'Kid', position: [9, 9, 9] }
		]);
		expect(r.gone).toBe(2);
		expect(s.group.children.find((/** @type {any} */ c) => c.name === 'Fresh')?.position.toArray()).toEqual([1, 2, 3]);
		expect(r.problems).toEqual(['move "Kid": not found']);
	});
});
