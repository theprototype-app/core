// 116: a kit this device installed runs in its own slot (runtime, budget, storage) and reaches only its own
// placed group; code with no install record shares one slot whose reach is the scene it came with.
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';
import {
	loadSandbox, foreignSettled, foreignSlot, foreignSlots, foreignPlay, resumeForeign, setSceneLookup, inKitScope, kitOfSlot,
	FOREIGN_RUNTIMES, ELSEWHERE
} from '../../src/lib/sandbox/engine.js';
import { runScriptValue, runScript } from '../../src/lib/scriptRuntime.js';
import { scriptErrors } from '../../src/stores/flowStore';
import { madeHereDebug, markMadeHere, isMadeHere, noteKitCode, kitOfCode, foreignKeyOf, deriveOrigin, codeTextsIn } from '../../src/lib/sandbox/madeHere.js';
import { compileBehaviourInGuest } from '../../src/lib/sandbox/behaviours.js';
import { behaviourContexts } from '../../src/lib/behaviours/define.js';
import { newForeignGuest } from '../../src/lib/sandbox/engine.js';
import { readStored, writeStored } from '../../src/lib/gameStorage.js';
import { safeStorage } from '../../src/lib/safeStorage';
import { readFileSync } from 'node:fs';
import { CAPS } from '../../src/lib/sandbox/capabilities.js';

const scene = new THREE.Scene();
const kitGroup = new THREE.Group();
kitGroup.userData.from = { item: 'doorkit', version: '1.0.0', digest: 'd', handle: 'alice', name: 'Door system' };
const inside = new THREE.Object3D();
inside.name = 'Door_in';
kitGroup.add(inside);
const outside = new THREE.Object3D();
outside.name = 'Door_out';
scene.add(kitGroup, outside);

beforeAll(async () => {
	await loadSandbox();
	for (const key of [ELSEWHERE, 'kit:doorkit', 'kit:alpha', 'kit:beta']) foreignSlot(key, key === 'kit:doorkit' ? 'Door system' : undefined);
	await foreignSettled();
	setSceneLookup((uuid) => scene.getObjectByProperty('uuid', uuid) ?? null);
});
beforeEach(() => {
	madeHereDebug.reset();
	foreignPlay(false);
	for (const s of foreignSlots()) resumeForeign(s.key);
});

const badge = (/** @type {string} */ id) => /** @type {any} */ (get(scriptErrors))[id];
const view = (/** @type {any} */ o) => (o ? { uuid: o.uuid, name: o.name, position: [0, 0, 0] } : null);
const byName = (/** @type {string} */ n) => scene.getObjectByName(n);
function hostApi() {
	const calls = { spawn: 0 };
	return {
		calls,
		api: {
			object: (/** @type {string} */ ref) => view(byName(ref) ?? scene.getObjectByProperty('uuid', ref)),
			raycast: () => ({ uuid: outside.uuid, name: outside.name, point: [1, 2, 3], distance: 4 }),
			ground: () => ({ uuid: outside.uuid, name: outside.name, height: 0, point: [0, 0, 0], normal: [0, 1, 0] }),
			motion: (/** @type {string} */ uuid) => ({ speed: 1, uuid }),
			spawn: () => (calls.spawn++, true),
			keys: () => [],
			self: () => '',
			stamp: () => 0,
			version: 3
		}
	};
}

describe('the device record of kit code', () => {
	it('Add records the texts under the kit; a reload keeps them; other text has no kit', () => {
		expect(noteKitCode(['return 1;', ''], 'doorkit', 'Door\u202e system')).toBe(1);
		expect(kitOfCode('return 1;')).toEqual({ item: 'doorkit', name: 'Door system' });
		madeHereDebug.reload();
		expect(foreignKeyOf('return 1;')).toEqual({ key: 'kit:doorkit', name: 'Door system', item: 'doorkit' });
		expect(foreignKeyOf('return 2;')).toEqual({ key: ELSEWHERE, name: '', item: null });
	});
	it('a body cut from a kit text is that kit\'s code; an odd id gets its own key, never the shared slot', () => {
		noteKitCode(['module text'], 'doorkit', 'Door system');
		deriveOrigin('body text', 'module text');
		expect(kitOfCode('body text')?.item).toBe('doorkit');
		noteKitCode(['odd'], 'a/b c', 'Odd');
		const k = foreignKeyOf('odd');
		expect(k.key).toMatch(/^kit:x[0-9a-f]{24}$/);
	});
	it('a kit text cannot be made the person\'s by saving or copying it unchanged; an edit can', () => {
		noteKitCode(['kit text;'], 'doorkit', 'Door system');
		expect(markMadeHere('kit text;')).toBe(false);
		expect(isMadeHere('kit text;')).toBe(false);
		expect(markMadeHere('kit text; // mine')).toBe(true);
	});
	it('the first kit keeps a text; a later kit shipping it gets no hold of it', () => {
		noteKitCode(['shared text;'], 'kita', 'A');
		noteKitCode(['shared text;', 'own b;'], 'kitb', 'B');
		expect(kitOfCode('shared text;')?.item).toBe('kita');
		expect(kitOfCode('own b;')?.item).toBe('kitb');
	});
	it('the record drops whole kits, oldest first, never single texts of a kit', () => {
		for (let i = 0; i < 12; i++) noteKitCode(Array.from({ length: 400 }, (_, j) => 'k' + i + ' t' + j + ';'), 'kit' + i, 'K' + i);
		madeHereDebug.reload();
		const kept = (/** @type {number} */ i) => Array.from({ length: 400 }, (_, j) => kitOfCode('k' + i + ' t' + j + ';')).filter(Boolean).length;
		expect(kept(0)).toBe(0);
		expect(kept(11)).toBe(400);
		for (let i = 0; i < 12; i++) expect([0, 400]).toContain(kept(i));
	});
	it('code texts inside a part are found at any depth', () => {
		expect(codeTextsIn({ objects: [{ userData: { behaviour: { code: 'a' } } }, { code: 'b' }] })).toEqual(['a', 'b']);
	});
});

describe('reach of a kit\'s code', () => {
	it('inKitScope: inside the tagged group yes, outside no, unknown no', () => {
		expect(inKitScope('doorkit', inside.uuid)).toBe(true);
		expect(inKitScope('doorkit', { uuid: kitGroup.uuid })).toBe(true);
		expect(inKitScope('doorkit', outside.uuid)).toBe(false);
		expect(inKitScope('otherkit', inside.uuid)).toBe(false);
		expect(inKitScope('doorkit', 'nope')).toBe(false);
	});
	it('kit scripts: own slot, objects outside the group are not found, a ray past them hits a plain surface, no spawn', () => {
		const code = `return { a: api.object("Door_in") ? 1 : 0, b: api.object("Door_out") ? 1 : 0, c: api.raycast([0,0,0],[0,0,1]).uuid ? 1 : 0, d: api.raycast([0,0,0],[0,0,1]).distance, e: api.ground([0,0,0]).uuid ? 1 : 0, f: api.motion("${outside.uuid}") ? 1 : 0 };`; // scene code has no raw bridge (sealed context): api is the one way
		const outs = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) => ({ name, type: 'number' }));
		noteKitCode([code], 'doorkit', 'Door system');
		const { api } = hostApi();
		const out = runScriptValue('kit-reach', code, {}, 0, outs, api);
		expect(/** @type {any} */ (out).__handles).toEqual({ a: 1, b: 0, c: 0, d: 4, e: 0, f: 0 });
		expect(foreignSlots().some((s) => s.key === 'kit:doorkit' && s.name === 'Door system')).toBe(true);
		// the same text with no record: the shared slot, the scene it came with
		const out2 = runScriptValue('elsewhere-reach', '// not the kit\n' + code, {}, 0, outs, api);
		expect(/** @type {any} */ (out2).__handles).toMatchObject({ a: 1, b: 1, c: 1, e: 1, f: 1 });
	});
	it('a kit script\'s spawn is refused before the host runs it', () => {
		const code = 'api.spawn("/create cube"); object.position.x = 1;';
		noteKitCode([code], 'doorkit', 'Door system');
		const { api, calls } = hostApi();
		foreignPlay(true);
		runScript('kit-spawn', code, new THREE.Object3D(), {}, {}, 0, {}, api);
		expect(calls.spawn).toBe(0);
		expect(String(badge('kit-spawn'))).toMatch(/not available/);
	});
	it('kit behaviours: find/findAll stay inside the group; scene-wide kit pieces are refused and not named', async () => {
		const src = `export default behaviour({ name: 'K', on: { load() {
			this.state.n = this.findAll('Door_*').length;
			this.state.f = this.find('Door_*') ? this.find('Door_*').name : '';
			this.state.named = typeof kit.pickups + typeof kit.round;
			try { kit.pickups.register([]); this.state.p = 'ran'; } catch (e) { this.state.p = String(e.message); }
		} } });`;
		noteKitCode([src], 'doorkit', 'Door system');
		const { def, scope } = await compileBehaviourInGuest(src);
		let ran = 0;
		const all = [outside, inside].map((o) => ({ uuid: o.uuid, name: o.name }));
		const ctx = {
			id: 'b1', params: {}, state: /** @type {any} */ ({}), object: null,
			findAll: () => all,
			find: () => all[0],
			kit: { pickups: { register: () => (ran++, true) }, round: { phase: () => 'play' } }
		};
		behaviourContexts.add(ctx); // a context the app made (core.js does this for every instance)
		scope.bind(ctx.kit);
		def.on.load.call(ctx);
		expect(ran).toBe(0);
		expect(ctx.state).toMatchObject({ n: 1, f: 'Door_in', named: 'undefinedundefined' });
		expect(foreignSlots().some((s) => s.key === 'kit:doorkit')).toBe(true);
		scope.dispose();
	});
	it('two kits keep their own storage: one cannot read or fill the other\'s', () => {
		const ops = (/** @type {string} */ k) => ({ put: (/** @type {any} */ v) => writeStored('tp:kit:' + k, v) !== null, get: () => readStored('tp:kit:' + k, null) });
		const a = /** @type {any} */ (newForeignGuest('kit:alpha', ops('best'), []));
		const b = /** @type {any} */ (newForeignGuest('kit:beta', ops('best'), []));
		a.evalScript("__bridge.call('put', 7);", 'a.js');
		b.evalScript("globalThis.__got = __bridge.call('get');", 'b.js');
		expect(b.evalScript('globalThis.__got', 'b2.js') ?? null).toBe(null);
		expect(safeStorage.getItem('tpf:kit_alpha:tp:kit:best')).toBe('7');
		expect(safeStorage.getItem('tpf:kit_beta:tp:kit:best')).toBe(null);
		a.dispose();
		b.dispose();
	});
	it('every cap a row may name has code that enforces it', () => {
		const read = (/** @type {string} */ p) => readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
		const enforcers = {
			[CAPS.play]: [['src/lib/sandbox/scripts.js', 'CAPS.play'], ['src/lib/sandbox/hud.js', 'foreignPlay()']],
			[CAPS.group]: [['src/lib/sandbox/scripts.js', 'inKitScope(item, out)'], ['src/lib/sandbox/behaviours.js', 'capOf(key) === CAPS.group'], ['src/lib/sandbox/behaviours.js', 'inKitScope(item, o)']],
			[CAPS.storage]: [['src/lib/gameStorage.js', 'STORAGE_BYTES'], ['src/lib/gameStorage.js', 'runningForeign()']],
			[CAPS.messages]: [['src/lib/sandbox/behaviours.js', 'CAPS.messages']],
			[CAPS.session]: [['src/lib/behaviours/core.js', 'playersNow()']],
			[CAPS.panelAllow]: [['src/lib/sandbox/panels.js', '']]
		};
		for (const cap of Object.values(CAPS)) {
			const rows = /** @type {any} */ (enforcers)[cap];
			expect(rows, cap).toBeTruthy();
			for (const [file, needle] of rows) expect(read(file).includes(needle), cap + ' in ' + file).toBe(true);
		}
	});
	it('a kit past the runtime cap does not start; other code past it shares the slot that is already there', () => {
		expect(foreignSlot(ELSEWHERE)?.key).toBe(ELSEWHERE);
		for (let i = 0; foreignSlots().length < FOREIGN_RUNTIMES; i++) foreignSlot('kit:fill' + i);
		expect(foreignSlots().length).toBe(FOREIGN_RUNTIMES);
		expect(foreignSlot('kit:late')).toBe(null);
		expect(foreignSlot('peer-x')?.key).toBe(ELSEWHERE);
		expect(kitOfSlot('kit:late')).toBe('late');
		expect(kitOfSlot(ELSEWHERE)).toBe(null);
	});
});
