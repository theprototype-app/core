// @ts-nocheck
// LONG HAIR AS LINES (src/lib/cinematic/hairLines.js): who draws a head, the ribbons or the lines, and the limits of the line buffer.
// The WGSL itself needs a device: it was run on Dawn, and the Cinematic e2e runs it on a real one.
import { describe, it, expect, vi } from 'vitest';
import * as W from 'three/src/Three.WebGPU.js';
import * as T from 'three/src/Three.TSL.js';
import { createHairLines, firstOf, kidsFor, rectOf, ribbonsUnder, LINES_LAYER } from '../../src/lib/cinematic/hairLines.js';
import { strandNodes } from '../../src/lib/cinematic/hairCover.js';
import { growHair } from '../../src/lib/hair/hairStrands.js';
import { hairOf } from '../../src/lib/hair/hairCore.js';

const tick = () => new Promise((r) => setTimeout(r, 0));
/** a device that takes everything and draws nothing */
function setup({ refuse = '' } = {}) {
	const pass = new Proxy({}, { get: () => () => {} });
	const device = {
		limits: { maxStorageBufferBindingSize: 2 ** 27 },
		pushErrorScope() {},
		popErrorScope: async () => (refuse ? { message: refuse } : null),
		createShaderModule: () => ({}),
		createComputePipelineAsync: async () => ({ getBindGroupLayout: () => ({}) }),
		createRenderPipelineAsync: async () => ({ getBindGroupLayout: () => ({}) }),
		createBindGroup: () => ({}),
		createBuffer: ({ size }) => ({ size, destroy() {} }),
		createCommandEncoder: () => ({ beginComputePass: () => pass, beginRenderPass: () => pass, finish: () => ({}) }),
		queue: { writeBuffer: vi.fn(), submit: vi.fn() }
	};
	const renderer = {
		isWebGPURenderer: true,
		backend: { isWebGPUBackend: true, device, get: () => ({ texture: { createView: () => ({}) } }) },
		getDrawingBufferSize: (v) => v.set(1920, 1080),
		getRenderTarget: () => null,
		setRenderTarget() {},
		getMRT: () => null,
		setMRT() {},
		initRenderTarget() {},
		render: vi.fn()
	};
	const scene = new W.Scene();
	const light = new W.DirectionalLight();
	const head = new W.Mesh(new W.SphereGeometry(1, 12, 8), new W.MeshStandardMaterial());
	scene.add(head, light);
	const hair = growHair(head, head, hairOf({ length: 1, density: 0.05 }), 'pc', 1);
	scene.add(hair.mesh);
	const camera = new W.PerspectiveCamera(40, 16 / 9, 0.1, 100);
	camera.position.set(0, 0, 5);
	camera.updateMatrixWorld(true);
	const lines = createHairLines({ W, T, renderer, scene, strandNodes });
	/** one picture: the scene pass, then the lines @returns {[number, number]} ribbons drawn, heads drawn as lines */
	const picture = (cam = camera) => {
		hair.mesh.onBeforeRender(renderer, scene, cam);
		const ribbons = hair.mesh.geometry.instanceCount;
		lines.render(cam, {});
		return [ribbons, lines.state.drawn];
	};
	return { device, renderer, scene, light, hair, camera, lines, picture };
}

describe('long hair as lines', () => {
	it('a head is never without hair and never drawn twice, from the first picture on', async () => {
		const s = setup();
		s.lines.scan();
		let [ribbons, lines] = s.picture(); // still compiling
		expect(ribbons > 0 && lines === 0).toBe(true);
		await tick();
		await tick();
		expect(s.lines.state.ready).toBe(true);
		for (let i = 0; i < 4; i++) {
			[ribbons, lines] = s.picture();
			expect(ribbons > 0).toBe(lines === 0);
		}
		expect(lines).toBe(1);
		// the Basic step, and a view without perspective: the ribbons are back in the next picture
		s.lines.rest();
		s.hair.mesh.onBeforeRender(s.renderer, s.scene, s.camera);
		expect(s.hair.mesh.geometry.instanceCount).toBeGreaterThan(0);
		s.picture();
		s.picture();
		const flat = new W.OrthographicCamera(-2, 2, 2, -2, 0.1, 50);
		flat.position.z = 5;
		flat.updateMatrixWorld(true);
		s.picture(flat);
		[ribbons, lines] = s.picture(flat);
		expect(ribbons > 0 && lines === 0).toBe(true);
		s.hair.dispose();
	});
	it('its programs are prepared as they are drawn: an atlas has no depth', async () => {
		const s = setup();
		s.renderer.depth = true;
		const deep = [];
		s.renderer.compileAsync = async () => void deep.push(s.renderer.depth);
		s.lines.scan();
		s.picture();
		await tick();
		await tick();
		expect(deep).toEqual([false]);
		expect(s.renderer.depth).toBe(true); // the view itself has one
		s.lines.dispose();
		s.hair.dispose();
	});
	/** ribbons for `n` pictures while the program is made, then its lines */
	async function late(n) {
		const s = setup();
		s.lines.scan();
		await tick();
		await tick();
		s.renderer.compileAsync = () => new Promise((r) => (s.made = r));
		s.picture();
		await tick();
		for (let i = 1; i < n; i++) expect(s.picture()[1]).toBe(0);
		s.made();
		await tick();
		s.all = s.picture()[0]; // ready: from the next picture on
		s.come = () => new Float32Array(s.device.queue.writeBuffer.mock.lastCall[2])[39];
		return s;
	}
	it('lines that come late come in over the ribbons, which leave only under them', async () => {
		const s = await late(10);
		expect(s.lines.state.coming).toBe(true);
		const width = () => s.hair.mesh.strandUniforms.hsLeaving.value;
		expect(width()).toBe(1);
		const seen = Array.from({ length: 64 }, () => [...s.picture(), s.come(), width()]);
		expect(seen.every((x) => x[1] === 1)).toBe(true);
		const [ribbons, come] = [seen.map((x) => x[0]), seen.map((x) => x[2])];
		for (let i = 1; i < 64; i++) {
			expect(seen[i][3]).toBeLessThanOrEqual(seen[i - 1][3]);
			expect(seen[i - 1][3] - seen[i][3]).toBeLessThan(0.06); // narrower bit by bit
			expect(ribbons[i]).toBeLessThanOrEqual(ribbons[i - 1]);
			expect(come[i] - come[i - 1]).toBeLessThan(0.02); // no step
		}
		expect(seen.filter((x) => x[2] < 0.2).every((x) => x[0] === s.all)).toBe(true); // all of them at first
		expect(ribbons[30]).toBeGreaterThan(0);
		expect(ribbons.filter((n) => n > 0).pop()).toBeLessThan(s.all * 0.02); // the last to go are few
		expect(seen.slice(61).every((x) => x[0] === 0 && x[2] === 1)).toBe(true);
		s.lines.rest(); // the Basic step: ribbons again, as wide as ever
		s.hair.mesh.onBeforeRender(s.renderer, s.scene, s.camera);
		expect([s.hair.mesh.geometry.instanceCount, width()]).toEqual([s.all, 1]);
		expect(ribbonsUnder(0)).toBe(1);
		expect(ribbonsUnder(1)).toBe(0);
		expect(s.lines.state.coming).toBe(false);
		s.hair.dispose();
	});
	it('a head that comes back into the picture has its lines at once, and no ribbons under them', async () => {
		const s = await late(10);
		for (let i = 0; i < 64; i++) s.picture();
		const away = s.camera.clone();
		away.position.x = 60;
		away.updateMatrixWorld(true);
		for (let i = 0; i < 10; i++) expect(s.picture(away)).toEqual([0, 0]);
		await new Promise((r) => setTimeout(r, 5)); // (pictures under 2 ms apart are one to the hair)
		expect(s.picture()[0]).toBeGreaterThan(0); // its ribbons for one picture, as ever
		expect([...s.picture(), s.come()]).toEqual([0, 1, 1]);
		s.hair.dispose();
	});
	it('the standard view keeps its ribbons whatever the lines say, and so does the shadow', async () => {
		const s = setup();
		s.lines.scan();
		await tick();
		await tick();
		s.picture();
		await tick(); // its points' programs are made between two pictures
		s.picture();
		s.picture();
		expect(s.hair.mesh.drawnAsLines).toBe(true);
		s.hair.mesh.onAfterRender();
		s.hair.mesh.onBeforeShadow(s.renderer, s.hair.mesh, s.camera, new W.OrthographicCamera());
		expect(s.hair.mesh.geometry.instanceCount).toBeGreaterThan(0); // what the shadow draws
		s.hair.mesh.onAfterShadow();
		expect(s.hair.mesh.geometry.instanceCount).toBe(0);
		s.hair.mesh.onBeforeRender({ ...s.renderer, isWebGPURenderer: false }, s.scene, s.camera);
		expect(s.hair.mesh.geometry.instanceCount).toBeGreaterThan(0);
		s.hair.dispose();
	});
	it('a card that refuses the shaders, or an error while drawing, gives the ribbons back', async () => {
		const log = vi.spyOn(console, 'log').mockImplementation(() => {});
		const no = setup({ refuse: 'no' });
		no.lines.scan();
		await tick();
		await tick();
		expect(no.lines.state.failed).toBe(true);
		expect(no.picture()[0]).toBeGreaterThan(0);
		expect(no.picture()[0]).toBeGreaterThan(0);
		const s = setup();
		s.lines.scan();
		await tick();
		await tick();
		s.picture();
		await tick();
		s.picture();
		s.renderer.render.mockImplementation(() => {
			throw new Error('lost');
		});
		s.picture();
		expect(s.lines.state).toMatchObject({ failed: true, heads: 0 });
		expect(s.camera.layers.mask).toBe(1); // the camera is as it was
		expect(s.picture()[0]).toBeGreaterThan(0);
		log.mockRestore();
	});
	/** a head with hair that is drawn as lines gets another haircut */
	async function another() {
		const s = setup();
		s.renderer.getMRT = () => ({}); // (the Cinematic view's scene pass)
		s.lines.scan();
		for (let i = 0; i < 3; i++) await tick(), s.picture();
		const [head] = s.scene.children;
		const next = growHair(head, head, hairOf({ length: 0.5, density: 0.05 }), 'pc', 1);
		s.scene.add(next.mesh);
		const gone = vi.fn();
		next.later(gone, s.hair.mesh);
		s.lines.scan();
		/** @returns {[number, number]} ribbons of the new hair, heads drawn as lines */
		const both = () => {
			next.mesh.onBeforeRender(s.renderer, s.scene, s.camera);
			const ribbons = next.mesh.geometry.instanceCount;
			const [, drawn] = s.picture();
			next.mesh.onAfterRender();
			return [ribbons, drawn];
		};
		return { ...s, head, next, gone, both };
	}
	it('another haircut takes over as lines: no ribbons first, never both, and the old hair stays till then', async () => {
		const s = await another();
		s.renderer.compileAsync = () => new Promise((r) => (s.made = r));
		expect(s.lines.state.drawn).toBe(1);
		s.picture(); // the old hair, while the new one waits for its programs: its lines are asked for already
		await tick();
		expect(s.made).toBeTruthy();
		delete s.renderer.compileAsync;
		s.head.onBeforeRender(s.renderer, s.scene, s.camera);
		expect(s.next.mesh.visible).toBe(true);
		for (let i = 0; i < 3; i++) {
			expect(s.both()).toEqual([0, 1]);
			await tick();
		}
		expect(s.gone).not.toHaveBeenCalled();
		s.made();
		await tick();
		for (let i = 0; i < 3 && !s.next.mesh.drawnAsLines; i++) expect(s.both()).toEqual([0, 1]);
		expect(s.gone).not.toHaveBeenCalled();
		expect(s.both()).toEqual([0, 1]); // the new one's
		await tick();
		expect(s.gone).toHaveBeenCalledTimes(1);
		s.next.dispose();
		s.hair.dispose();
	});
	it('lines that do not come: after a second its ribbons take over', async () => {
		const s = await another();
		s.head.onBeforeRender(s.renderer, s.scene, s.camera);
		s.renderer.compileAsync = () => new Promise(() => {});
		expect(s.both()).toEqual([0, 1]);
		await vi.waitFor(() => expect(s.gone).toHaveBeenCalledTimes(1), 1500);
		expect(s.both()[0]).toBeGreaterThan(0);
		s.next.dispose();
		s.hair.dispose();
	});
	it('leaves nothing behind: its points, the lights, the coat', async () => {
		const s = setup();
		const [children, mask] = [s.scene.children.length, s.light.layers.mask];
		s.lines.scan();
		expect(s.scene.children.length).toBe(children + 1);
		expect(s.light.layers.mask).toBe(mask | (1 << LINES_LAYER));
		s.lines.dispose();
		expect(s.scene.children.length).toBe(children);
		expect(s.light.layers.mask).toBe(mask);
		expect(s.hair.mesh.drawnAsLines).toBe(false);
		expect(s.hair.mesh.geometry.attributes.aRoot).toBeTruthy(); // the coat keeps its own
		// a head that went away
		const t = setup();
		t.lines.scan();
		t.hair.dispose();
		t.lines.scan();
		expect(t.lines.state.heads).toBe(0);
	});
	/** What three puts on the card while it prepares, and when it takes it off again (Textures, Geometries, RenderObject): what is asked for after it was given back is made
	 * again. `gate` holds a preparation where three waits: before each thing, a haircut's ribbons excepted (cinematicView.js hairInOnePiece) */
	function card(s) {
		const on = new Map();
		const put = (key, by, off) => {
			if (on.has(key)) return;
			const gone = () => {
				by.removeEventListener('dispose', gone);
				for (const k of off?.() ?? [key]) on.delete(k);
				on.delete(key);
			};
			on.set(key, gone);
			by.addEventListener('dispose', gone);
		};
		const c = { asked: 0, held: () => on.size, gate: Promise.resolve() };
		const textures = (u, names) => names.forEach((k) => u[k]?.value && put(u[k].value, u[k].value));
		c.bind = (o) => {
			const coat = o.name === 'hair-points' ? c.coats.find((h) => h.geometry.attributes.aRoot === o.geometry.attributes.aRoot) : (o.strandUniforms && o) || o.parent;
			textures(coat.strandUniforms, ['hsTex', 'hsCount', 'hsCountB', 'hsLit', ...(o.name === 'hair-points' ? [] : ['hsWas'])]);
			const g = o.geometry;
			put(g, g, () => Object.values(g.attributes));
			for (const a of Object.values(g.attributes)) on.set(a, true);
			put(o.material, o.material);
		};
		s.renderer.compileAsync = async (o) => {
			c.asked++;
			const all = [];
			o.traverse((x) => x.isMesh || x.isPoints ? all.push(x) : 0);
			for (const x of all) {
				if (!x.strandUniforms) await c.gate;
				c.bind(x);
			}
		};
		return c;
	}
	/** one head whose lines are on the card, and a new haircut for it that is not prepared yet */
	async function cutting() {
		const s = setup();
		s.renderer.getMRT = () => ({});
		const c = card(s);
		c.coats = [s.hair.mesh];
		c.bind(s.hair.mesh);
		s.lines.scan();
		for (let i = 0; i < 3; i++) await tick(), s.picture();
		const before = c.held();
		const [head] = s.scene.children;
		const next = growHair(head, head, hairOf({ length: 0.5, density: 0.05 }), 'pc', 1);
		s.scene.add(next.mesh);
		c.coats.push(next.mesh);
		let go;
		c.gate = new Promise((r) => (go = r));
		return { ...s, c, head, next, before, go: async () => (go(), await tick(), await tick()) };
	}
	it('a haircut that is replaced while its lines are being prepared leaves nothing on the card', async () => {
		const s = await cutting();
		s.lines.scan();
		s.picture();
		await tick(); // they are being prepared
		expect(s.c.asked).toBe(2);
		s.next.dispose();
		s.lines.scan();
		await s.go();
		expect(s.c.held()).toBe(s.before);
		s.picture();
		expect(s.lines.state).toMatchObject({ drawn: 1, failed: false }); // the head beside it keeps its own
		s.hair.dispose();
		s.lines.scan();
		expect(s.c.held()).toBe(0);
	});
	it('nor does one that goes before they are asked for, or with the view, or one that takes longer than anybody waits', async () => {
		const early = await cutting();
		early.lines.scan();
		early.picture();
		early.next.dispose(); // and the next look at the scene comes with the next picture
		await tick();
		early.lines.scan();
		await early.go();
		expect(early.c.held()).toBe(early.before);
		expect(early.c.asked).toBe(1);
		early.hair.dispose();

		const off = await cutting();
		off.lines.scan();
		off.picture();
		await tick();
		off.next.dispose();
		off.lines.scan();
		off.hair.dispose();
		off.lines.dispose();
		await off.go();
		expect(off.c.held()).toBe(0);

		for (const first of ['the limit', 'the cut']) {
			const slow = await cutting();
			slow.lines.scan();
			slow.picture();
			vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
			slow.lines.render(slow.camera, {});
			vi.advanceTimersByTime(1);
			expect(slow.c.asked).toBe(2);
			if (first === 'the limit') vi.advanceTimersByTime(8100);
			slow.next.dispose();
			slow.lines.scan();
			vi.advanceTimersByTime(8100);
			vi.useRealTimers();
			await slow.go();
			expect(slow.c.held(), first).toBe(slow.before);
			slow.hair.dispose();
		}
	});
	it('nor one that is replaced while its ribbons and their soft edge are being prepared', async () => {
		const s = await cutting();
		expect(s.next.mesh.children.length).toBeGreaterThan(0);
		s.next.later(() => {}, s.hair.mesh);
		s.head.onBeforeRender(s.renderer, s.scene, s.camera);
		await tick();
		expect(s.c.asked).toBe(2);
		s.next.dispose();
		await s.go();
		expect(s.c.held()).toBe(s.before);
		s.hair.dispose();
	});
	it('a line has a number that fits beside its nearness', () => {
		for (const links of [100, 250000, 924000, 1400000, 2000000, 4190000]) for (const px of [0.05, 0.5, 1, 3, 20]) {
			const kids = kidsFor(px, links);
			expect(kids).toBeGreaterThanOrEqual(1);
			expect(kids).toBeLessThanOrEqual(2);
			expect(kids * links).toBeLessThan(2 ** 22);
		}
		expect(kidsFor(4, 924000)).toBe(2);
		expect(kidsFor(0.3, 924000)).toBe(1);
	});
	it('a picture with a small head and a big one is sent off with no buffer that is gone', async () => {
		const s = setup();
		const [gone, used, bad] = [new Set(), new Set(), []];
		s.device.createBuffer = ({ size }) => {
			const b = { size, destroy: () => gone.add(b) };
			return b;
		};
		s.device.createBindGroup = ({ entries }) => (entries.forEach((e) => e.resource?.buffer && used.add(e.resource.buffer)), {});
		s.device.queue.submit = () => {
			for (const b of used) if (gone.has(b)) bad.push(b.size);
			used.clear();
		};
		const far = new W.Mesh(new W.SphereGeometry(0.4, 12, 8), new W.MeshStandardMaterial());
		far.position.set(1, 0, -14);
		s.scene.add(far);
		far.updateMatrixWorld(true);
		const other = growHair(far, far, hairOf({ length: 1, density: 0.05 }), 'pc', 1);
		s.scene.add(other.mesh);
		s.lines.scan();
		for (let i = 0; i < 4; i++) {
			other.mesh.onBeforeRender(s.renderer, s.scene, s.camera);
			s.picture();
			await tick();
		}
		expect(s.lines.state.drawn).toBe(2);
		expect(bad).toEqual([]);
		other.dispose();
	});
	it('the part of the picture a head is in holds all of it', () => {
		const cam = new W.PerspectiveCamera(50, 1.6, 0.1, 100);
		cam.updateProjectionMatrix();
		const p = cam.projectionMatrix.elements;
		const [w, h] = [1600, 1000];
		for (const [x, y, z, r] of [[0, 0, -5, 1], [2, -1, -6, 1.5], [-3, 1, -4, 1], [0.4, 0.2, -2, 1.5]]) {
			const [x0, y0, rw, rh] = rectOf({ x, y, z }, r, p, w, h);
			for (let i = 0; i < 400; i++) {
				const [a, b] = [i * 2.399963, Math.acos(1 - (2 * (i + 0.5)) / 400)];
				const v = new W.Vector3(x + r * Math.sin(b) * Math.cos(a), y + r * Math.sin(b) * Math.sin(a), z + r * Math.cos(b)).applyMatrix4(cam.projectionMatrix);
				const [sx, sy] = [(v.x * 0.5 + 0.5) * w, (0.5 - v.y * 0.5) * h];
				if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue;
				expect(sx >= x0 && sx <= x0 + rw && sy >= y0 && sy <= y0 + rh).toBe(true);
			}
		}
		expect(rectOf({ x: 0, y: 0, z: 5 }, 1, p, w, h)).toBe(null); // behind
		expect(rectOf({ x: 40, y: 0, z: -5 }, 1, p, w, h)).toBe(null); // beside
		expect(rectOf({ x: 0, y: 0, z: -0.5 }, 1, p, w, h)).toEqual([0, 0, w, h]); // the eye is in it
	});
	it('a head at the edge that only its shadow was drawn of is lit at the scale of the picture', async () => {
		const s = setup();
		s.lines.scan();
		for (let i = 0; i < 3; i++) (s.picture(), await tick());
		const view = s.hair.mesh.strandUniforms.hsView.value;
		const right = (s.camera.projectionMatrix.elements[5] * 1080) / 2;
		const seen = [];
		s.renderer.render = () => seen.push(view.x);
		view.x = right / 100; // what a shadow's camera leaves there
		s.lines.render(s.camera, {});
		expect(s.lines.state.drawn).toBe(1);
		expect(seen).toEqual([right]);
	});
	it('a shadow drawn between preparing a head and drawing it leaves the head as prepared', () => {
		const s = setup();
		const { mesh } = s.hair;
		const sun = new W.OrthographicCamera(-9, 9, 9, -9, 0.1, 50);
		sun.position.set(0, 0, 9);
		sun.updateMatrixWorld(true);
		for (const asLines of [false, true]) {
			mesh.drawnAsLines = asLines;
			mesh.onBeforeRender(s.renderer, s.scene, s.camera);
			const state = () => [mesh.geometry.instanceCount, mesh.strandUniforms.hsView.value.x, mesh.strandsShown];
			const prepared = state();
			expect(prepared[0] > 0).toBe(!asLines);
			// as three does it (ShadowBaseNode)
			mesh.onBeforeShadow(s.renderer, mesh, s.camera, sun);
			mesh.onBeforeRender(s.renderer, s.scene, sun);
			expect(state()).not.toEqual(prepared);
			mesh.onAfterRender(s.renderer, s.scene, sun);
			mesh.onAfterShadow(s.renderer, mesh, s.camera, sun);
			expect(state()).toEqual(prepared);
			mesh.onAfterRender(s.renderer, s.scene, s.camera);
		}
	});
	it('full pixels are looked for where hair is crowded, not close up', () => {
		const tall = (d) => (2 * 540) / Math.tan((17.5 * Math.PI) / 180) / d; // a head of 2 m in a picture of 1080 lines
		for (const d of [1.5, 2, 2.5]) expect(firstOf(34722, 2, tall(d))).toBe(34722); // all in one go
		for (const d of [4, 9, 20]) expect(firstOf(34722, 2, tall(d))).toBeLessThan(34722 / 4);
	});
	it('lines and ribbons come from one set of formulas', () => {
		const m = new W.Mesh(new W.SphereGeometry(1, 12, 8), new W.MeshStandardMaterial());
		const h = growHair(m, m, hairOf({ length: 1, density: 0 }), 'pc', 1);
		expect(strandNodes({ W, T }, h.mesh.strandUniforms).wide).toBeUndefined();
		const n = strandNodes({ W, T }, h.mesh.strandUniforms, true);
		for (const k of ['positionNode', 'colorNode', 'normalNode', 'roughnessNode', 'metalnessNode', 'wide']) expect(n[k]).toBeTruthy();
		h.dispose();
	});
	it('the first colour by hand: the lines get their program beside the drawing, and only then', async () => {
		const s = setup();
		s.lines.scan();
		s.picture();
		await tick();
		await tick();
		s.picture();
		expect(s.picture()[1]).toBe(1);
		const dots = s.scene.children.find((o) => o.name === 'hair-points');
		const plain = dots.material.customProgramCacheKey();
		expect(s.lines.handJobs(s.camera, s.scene)).toHaveLength(0);
		s.hair.mesh.strandUniforms.hsMapAt.value.x = 1;
		s.renderer.depth = true;
		const deep = [];
		s.renderer.compileAsync = vi.fn(async () => void deep.push(s.renderer.depth));
		const [job] = s.lines.handJobs(s.camera, s.scene);
		const made = job.prepare();
		expect(s.lines.preparing()).toBeTruthy(); // its atlas stays
		await made;
		expect(s.lines.preparing()).toBeFalsy();
		expect([deep, s.renderer.depth]).toEqual([[false], true]); // as its atlas is, or it is made once more in the picture
		const twin = s.renderer.compileAsync.mock.calls[0][0];
		expect(twin).not.toBe(dots);
		expect(dots.visible).toBe(false);
		expect(dots.material.customProgramCacheKey()).toBe(plain);
		// a build makes the outputs anew (three's MRTNode.setup): the program keeps its name, or it is made once more in the picture
		const name = twin.material.customProgramCacheKey();
		twin.material.mrtNode.setup({ renderer: { getMRT: () => null, getRenderTarget: () => ({ textures: [{ name: 'output' }, { name: 'place' }] }) }, getOutputType: () => 'half4', getNodeProperties: () => ({}) });
		job.put();
		expect(dots.material.customProgramCacheKey()).toBe(name);
		expect(dots.material.customProgramCacheKey()).not.toBe(plain);
		expect(dots.material.handColours && twin.material.handColours).toBe(true);
		expect(dots.material.customProgramCacheKey()).toBe(twin.material.customProgramCacheKey());
		expect(s.lines.handJobs(s.camera, s.scene)).toHaveLength(0);
		job.drop();
		s.lines.dispose();
		s.hair.dispose();
	});
});
