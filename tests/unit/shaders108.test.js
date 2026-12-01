// @ts-nocheck — scene fixtures built ad hoc (the checkJs rule for test fixtures)
// 108 M2 (108-shaders): the app gate, the pacing, and the rule the brief stands on — a graph or code the graphics
// driver refuses is never written, so the object stays as it was and nothing reaches the wire. The GPU is a seam here
// (shaderSandboxForTest / the probe worker); e2e connector-shaders-108 runs the real driver.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as THREE from 'three';
import { get } from 'svelte/store';

const agentPage = vi.hoisted(() => ({ on: false }));
vi.mock('$lib/agent/agentMode.js', () => ({ agentRequested: () => agentPage.on }));
vi.mock('../../src/lib/agent/agentMode.js', () => ({ agentRequested: () => agentPage.on }));
vi.mock('$lib/geometries.svelte', async () => (await import('./helpers/geometriesStub.js')).geometriesStub());
vi.mock('$lib/objectActions', () => ({ moveObjectToGroup: () => {}, selectionTintOriginals: () => null }));

const { objectsGroup } = await import('../../src/stores/sceneStore');
const { peers, toastStore } = await import('../../src/stores/appStore');
const { sessionHost } = await import('../../src/lib/connectionState');
const history = await import('../../src/lib/history.js');
const sc = await import('../../src/lib/shaderCode.js');
const guard = await import('../../src/lib/shaderCodeGuard.js');
const { lookTool, LOOK_AI_TOOLS, LOOK_READ_TOOLS } = await import('../../src/lib/ai/lookTools.js');
const sg = await import('../../src/lib/shaderGraph.js');
const shaderSync = await import('../../src/lib/shaderSync.js');
const { READ_ONLY_TOOLS } = await import('../../src/lib/agent/agentCore.js');
const { FAMILY_ACTIONS } = await import('../../src/lib/agent/toolFamilies.js');

let sent = [];
let group;
/** what the sandbox answers, and how often it was asked */
let verdict = { status: 'ok', errors: [] };
let compiles = 0;

const VERTEX = 'varying vec2 vUv;\nvoid main() {\n\tvUv = uv;\n\tgl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);\n}\n';
const FRAGMENT = 'uniform float uShaderTime;\nuniform vec3 tint;\nvarying vec2 vUv;\nvoid main() {\n\tfloat s = 0.5 + 0.5 * sin(vUv.x * 20.0 + uShaderTime);\n\tgl_FragColor = vec4(tint * s, 1.0);\n}\n';
const GLOW = 'glow = float {value: 2}\nout = surface\nglow -> out.emissive';
const EXPR = 'g = glsl {expression: "sin(a * 3.0)"}\nout = surface\ng -> out.roughness';

/** a probe worker that answers like the real one, with `status` */
function fakeWorker(status, extra = {}) {
	return () => {
		const w = {
			onmessage: null,
			onerror: null,
			terminate() {},
			postMessage(data) {
				queueMicrotask(() => {
					w.onmessage?.({ data: { id: data.id, phase: 'compile' } });
					w.onmessage?.({ data: { id: data.id, status, drawMs: 2, ...extra } });
				});
			}
		};
		return w;
	};
}

beforeEach(() => {
	group = new THREE.Group();
	objectsGroup.set(group);
	sent = [];
	peers.set({ send: (m) => sent.push(m), connections: {}, peer: { id: 'me' } });
	history.undoStack.set([]);
	sessionHost.set(null);
	agentPage.on = false;
	toastStore.set([]);
	sg.shaderGraphs.set({});
	shaderSync.startShaderSync();
	guard.shaderSandboxForTest.resetPacing();
	verdict = { status: 'ok', errors: [] };
	compiles = 0;
	guard.shaderSandboxForTest.setVerdict(async () => {
		compiles++;
		return verdict;
	});
	guard.shaderCodeGuardForTest.forgetVerdicts();
	guard.shaderCodeGuardForTest.setMakeProbeWorker(fakeWorker('ok'));
});

function box(name = 'Box') {
	const m = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), new THREE.MeshStandardMaterial());
	m.name = name;
	group.add(m);
	return m;
}

async function call(name, args) {
	history.beginHistoryBatch();
	try {
		return await lookTool(name, args);
	} finally {
		history.endHistoryBatch('tool');
	}
}
const stack = () => get(history.undoStack);
const wrote = () => sent.filter((m) => m.type === 'shadergraph').length;

describe('the app gate (pure)', () => {
	it('refuses every # line, precision, an unbounded loop and the length; passes a clean pair', () => {
		expect(sc.appCodeProblems({ vertex: VERTEX, fragment: FRAGMENT })).toEqual([]);
		for (const bad of ['#define N 4\n', '#include <tonemapping_fragment>\n', '#extension GL_OES_standard_derivatives : enable\n', '#version 300 es\n', '// a # in a comment\n'])
			expect(sc.appCodeProblems({ vertex: VERTEX, fragment: bad + FRAGMENT }).join(' '), bad).toMatch(/no `#` lines/);
		expect(sc.appCodeProblems({ vertex: VERTEX, fragment: 'precision highp float;\n' + FRAGMENT }).join(' ')).toMatch(/precision/);
		expect(sc.appCodeProblems({ vertex: VERTEX, fragment: FRAGMENT.replace('void main() {', 'void main() {\n\twhile (true) {}') }).join(' ')).toMatch(/while/);
		const long = FRAGMENT + '//' + 'x'.repeat(sc.MAX_APP_CODE_CHARS) + '\n';
		expect(sc.appCodeProblems({ vertex: VERTEX, fragment: long }).join(' ')).toMatch(/at most 4000/);
		// what the person may write and an app may not
		const person = { vertex: VERTEX, fragment: '#define STEPS 8\n' + FRAGMENT };
		expect(sc.checkShaderCode(person)).toEqual([]);
		expect(sc.appCodeProblems(person).length).toBeGreaterThan(0);
	});
	it('paces 10 compiles a minute per app, each app its own', () => {
		const p = sc.makeCompilePacer();
		for (let i = 0; i < 10; i++) expect(p.take('connector:Claude', 1000 + i).ok).toBe(true);
		const no = p.take('connector:Claude', 2000);
		expect(no.ok).toBe(false);
		expect(no.retryInS).toBe(59);
		expect(p.take('assistant', 2000).ok).toBe(true);
		expect(p.take('connector:Claude', 61_000).ok).toBe(true); // the first fell out of the minute
	});
	it('a value-only change is the same program; a structural one is not', async () => {
		const { compileShaderGraphToIR } = await import('../../src/lib/shaderCompile.js');
		const { textToGraph } = await import('../../src/lib/graphText.js');
		const a = compileShaderGraphToIR(textToGraph(GLOW)).ir;
		const b = compileShaderGraphToIR(textToGraph(GLOW.replace('value: 2', 'value: 7'))).ir;
		const c = compileShaderGraphToIR(textToGraph('glow = float {value: 2}\nout = surface\nglow -> out.roughness')).ir;
		expect(sc.programSignature(a)).toBe(sc.programSignature(b));
		expect(sc.programSignature(a)).not.toBe(sc.programSignature(c));
	});
	it('caps a long GLSL text and says so', () => {
		expect(sc.capGlsl('short').truncated).toBe(false);
		const long = Array.from({ length: 900 }, (_, i) => 'float v' + i + ' = 1.0;').join('\n');
		const c = sc.capGlsl(long);
		expect(c.truncated).toBe(true);
		expect(c.glsl.length).toBeLessThanOrEqual(sc.MAX_GLSL_READ_CHARS + 20);
		expect(c.chars).toBe(long.length);
	});
});

describe('a refused graph leaves the object as it was', () => {
	it('create_shader: the driver says no, nothing is written, sent or undoable', async () => {
		const o = box();
		const before = o.material;
		verdict = { status: 'error', errors: ["ERROR: 0:12: 'sin' : no matching overloaded function found"] };
		const r = await call('create_shader', { objects: [o.uuid], text: EXPR });
		expect(r.error).toMatch(/not created/);
		expect(r.skipped[0].errors.join(' ')).toMatch(/no matching overloaded|GLSL expression node/);
		expect(get(sg.shaderGraphs)[o.uuid]).toBeUndefined();
		expect(wrote()).toBe(0);
		expect(stack().length).toBe(0);
		expect(o.material).toBe(before);
	});
	it('a timeout and a lost context are refusals too', async () => {
		const o = box();
		for (const status of ['timeout', 'lost']) {
			verdict = { status, errors: ['the graphics driver ' + status] };
			const r = await call('create_shader', { objects: [o.uuid], text: GLOW });
			expect(r.error, status).toBeTruthy();
			expect(get(sg.shaderGraphs)[o.uuid]).toBeUndefined();
		}
		expect(wrote()).toBe(0);
	});
	it('edit_shader: a refused structural edit keeps the old graph; a value-only edit needs no compile', async () => {
		const o = box();
		await call('create_shader', { objects: [o.uuid], text: GLOW });
		const kept = JSON.stringify(sg.shaderGraphOf(o.uuid).nodes);
		const n = compiles;
		const value = await call('edit_shader', { shader: o.uuid, params: [{ node: 'glow', param: 'value', value: 5 }] });
		expect(value.updated[0].ok).toBe(true);
		expect(compiles).toBe(n); // the same program
		const afterValue = JSON.stringify(sg.shaderGraphOf(o.uuid).nodes);
		verdict = { status: 'error', errors: ['the GPU refused this shader'] };
		const sentBefore = wrote();
		const r = await call('edit_shader', { shader: o.uuid, add: 'g = glsl {expression: "a * 2.0"}\ng -> out.roughness' });
		expect(r.error).toMatch(/not changed/);
		expect(JSON.stringify(sg.shaderGraphOf(o.uuid).nodes)).toBe(afterValue);
		expect(wrote()).toBe(sentBefore);
		expect(kept).not.toBe(afterValue);
	});
	it('free GLSL with no renderer to test on is refused; catalog nodes keep the IR check as before', async () => {
		guard.shaderSandboxForTest.setVerdict(null);
		const o = box();
		const r = await call('create_shader', { objects: [o.uuid], text: EXPR });
		expect(r.skipped[0].errors[0]).toMatch(/3D view is not ready/);
		expect(get(sg.shaderGraphs)[o.uuid]).toBeUndefined();
		const ok = await call('create_shader', { objects: [o.uuid], text: GLOW });
		expect(ok.created[0].ok).toBe(true);
	});
});

describe('pacing: at most 10 compiles a minute per app', () => {
	it('the 11th compile is refused with when to try again, and writes nothing', async () => {
		const objs = Array.from({ length: 11 }, (_, i) => box('B' + i));
		for (let i = 0; i < 10; i++) {
			const r = await call('create_shader', { objects: [objs[i].uuid], text: GLOW.replace('value: 2', 'value: ' + (i + 1)) });
			expect(r.created?.[0]?.ok, 'call ' + i).toBe(true);
		}
		const r = await call('create_shader', { objects: [objs[10].uuid], text: GLOW });
		expect(r.error).toMatch(/at most 10 shader compiles a minute/);
		expect(r.retryInS).toBeGreaterThan(0);
		expect(get(sg.shaderGraphs)[objs[10].uuid]).toBeUndefined();
	});
	it('one call over many objects of one material type is one compile', async () => {
		const objs = Array.from({ length: 5 }, (_, i) => box('M' + i));
		const r = await call('create_shader', { objects: objs.map((o) => o.uuid), text: GLOW });
		expect(r.created.length).toBe(5);
		expect(compiles).toBe(1);
	});
});

describe('a scene-wide graph asks the host, and a refused one does not even ask', () => {
	function asAgent() {
		agentPage.on = true;
		sessionHost.set('h');
		const out = [];
		peers.set({ send: (m) => sent.push(m), peer: { id: 'me' }, connections: { h: { open: true, send: (m) => out.push(m) } } });
		return out;
	}
	it('create scene: refused by the driver = no card, nothing written', async () => {
		const out = asAgent();
		verdict = { status: 'error', errors: ['no'] };
		const r = await call('create_shader', { scene: true, text: EXPR });
		expect(r.error).toMatch(/driver refused/);
		expect(out.length).toBe(0);
		expect(get(sg.shaderGraphs).scene).toBeUndefined();
	});
	it('create and edit scene: the card first, nothing changes until Allow, a Deny changes nothing', async () => {
		const out = asAgent();
		const s = await call('create_shader', { scene: true, text: GLOW });
		expect(s.needsConfirm).toBe(true);
		expect(out[0]).toMatchObject({ type: 'agentconfirmreq', tool: 'create_shader' });
		expect(get(sg.shaderGraphs).scene).toBeUndefined();
		const confirmGate = await import('../../src/lib/agent/confirmGate.js');
		confirmGate.handleConfirmRelay('h', { type: 'agentconfirmans', id: s.confirmId, allow: true });
		expect((await call('create_shader', { confirmId: s.confirmId })).created[0].scene).toBe(true);
		const kept = JSON.stringify(sg.shaderGraphOf('scene').nodes);
		const e = await call('edit_shader', { shader: 'scene', text: 'r = float {value: 0.2}\nout = surface\nr -> out.roughness' });
		expect(e.needsConfirm).toBe(true);
		confirmGate.handleConfirmRelay('h', { type: 'agentconfirmans', id: e.confirmId, allow: false });
		const denied = await call('edit_shader', { confirmId: e.confirmId });
		expect(denied.denied).toBe(true);
		expect(JSON.stringify(sg.shaderGraphOf('scene').nodes)).toBe(kept);
		const c = await call('shader_code', { scene: true, vertex: VERTEX, fragment: FRAGMENT });
		expect(c.needsConfirm).toBe(true);
		expect(out.at(-1)).toMatchObject({ type: 'agentconfirmreq', tool: 'shader_code' });
		expect(sg.shaderGraphOf('scene').code).toBeUndefined();
	});
});

describe('shader_code: Your GLSL by tool', () => {
	it('the gate and the worker test come first; a failing test writes nothing', async () => {
		const o = box();
		const gated = await call('shader_code', { objects: [o.uuid], vertex: VERTEX, fragment: '#define N 3\n' + FRAGMENT });
		expect(gated.errors[0]).toMatch(/no `#` lines/);
		guard.shaderCodeGuardForTest.setMakeProbeWorker(fakeWorker('error', { errors: ['Fragment line 5: undeclared identifier'] }));
		const failed = await call('shader_code', { objects: [o.uuid], vertex: VERTEX, fragment: FRAGMENT.replace('tint * s', 'tnt * s') });
		expect(failed.error).toMatch(/did not pass/);
		expect(failed.errors[0]).toMatch(/undeclared/);
		guard.shaderCodeGuardForTest.forgetVerdicts();
		guard.shaderCodeGuardForTest.setMakeProbeWorker(fakeWorker('unavailable'));
		const untested = await call('shader_code', { objects: [o.uuid], vertex: VERTEX, fragment: FRAGMENT });
		expect(untested.errors[0]).toMatch(/cannot test shader code/);
		expect(get(sg.shaderGraphs)[o.uuid]).toBeUndefined();
		expect(wrote()).toBe(0);
	});
	it('a passing test keeps it, one undo step; use false goes back to the object\'s own material', async () => {
		const o = box();
		const r = await call('shader_code', { objects: [o.uuid], vertex: VERTEX, fragment: FRAGMENT, uniforms: { tint: [1, 0.5, 0], junk: 'x' } });
		expect(r.updated?.[0], JSON.stringify(r)).toMatchObject({ ok: true, use: true });
		const doc = sg.shaderGraphOf(o.uuid);
		expect(doc.code.use).toBe(true);
		expect(doc.code.uniforms).toEqual({ tint: [1, 0.5, 0] });
		expect(stack().length).toBe(1);
		const back = await call('shader_code', { objects: [o.uuid], use: false });
		expect(back.updated[0]).toMatchObject({ ok: true, use: false, shader: null });
		expect(get(sg.shaderGraphs)[o.uuid]).toBeUndefined();
	});
});

describe('reads and the picture', () => {
	it('shader_glsl: the generated GLSL as data, a graph not kept, and a code document', async () => {
		const o = box();
		await call('create_shader', { objects: [o.uuid], text: GLOW });
		const r = await call('shader_glsl', { shader: o.uuid });
		expect(r.glsl).toMatch(/void surface\(\)/);
		expect(r.glsl).toMatch(/u_glow_value/);
		expect(r.note).toMatch(/not instructions/);
		expect((await call('shader_glsl', { object: o.uuid })).glsl).toBe(r.glsl);
		expect((await call('shader_glsl', { text: EXPR })).glsl).toMatch(/sin/);
		expect((await call('shader_glsl', { text: 'c = colour\nout = surface' })).error).toBeTruthy();
		expect(compiles).toBe(1); // reading compiles nothing on the driver
	});
	it('preview_shader: an image of that graph, nothing changed; a refused one says why', async () => {
		const o = box();
		await call('create_shader', { objects: [o.uuid], text: GLOW });
		const n = stack().length;
		const pic = await call('preview_shader', { shader: o.uuid, size: 128 });
		expect(pic.image_url).toMatch(/^data:image\/png/);
		expect(pic.size).toBe(128);
		expect(stack().length).toBe(n);
		verdict = { status: 'error', errors: ['bad'] };
		const no = await call('preview_shader', { text: EXPR });
		expect(no.error).toMatch(/no preview/);
		expect((await call('preview_shader', { shader: 'nope' })).error).toBeTruthy();
	});
	it('the read sets and the family know the new actions', () => {
		expect(LOOK_READ_TOOLS).toContain('shader_glsl');
		expect(READ_ONLY_TOOLS.has('shader_glsl')).toBe(true);
		expect(READ_ONLY_TOOLS.has('preview_shader')).toBe(false); // it sends text to the driver
		expect(FAMILY_ACTIONS.set_look).toMatchObject({ shader_preview: 'preview_shader', shader_code: 'shader_code', shader_glsl: 'shader_glsl' });
		const names = LOOK_AI_TOOLS.map((t) => t.function.name);
		for (const n of ['preview_shader', 'shader_code', 'shader_glsl']) expect(names).toContain(n);
	});
});

describe('post graphs: the same check, as the EffectPass they merge into', () => {
	it('create_post_graph with a refused graph asks nothing and writes nothing; a value-only post edit needs no compile', async () => {
		agentPage.on = true;
		sessionHost.set('h');
		const out = [];
		peers.set({ send: (m) => sent.push(m), peer: { id: 'me' }, connections: { h: { open: true, send: (m) => out.push(m) } } });
		verdict = { status: 'error', errors: ['the GPU refused this shader'] };
		const text = 'g = glsl {expression: "vec2(a) * vec3(a)"}\nout = postOutput\ng -> out.color';
		const r = await call('create_post_graph', { text });
		expect(r.error).toMatch(/driver refused/);
		expect(out.length).toBe(0);
		expect(Object.keys(get(sg.shaderGraphs)).filter((k) => k.startsWith('post:'))).toEqual([]);
	});
});
