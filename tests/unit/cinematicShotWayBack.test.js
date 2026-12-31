// @ts-nocheck: a hand-made view, renderer and pipeline stand in for the browser's
// A picture taken while the Cinematic view is on (viewShot) sets the scene up for the moment of drawing: waiting hair is shown,
// the shot's `hide` takes out what is not in the picture (a draft), the hair lines step aside. Whatever throws on the way in or
// on the way back, EVERY step that was taken is undone: the draft is in the scene again and the hair is as it was.
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';

vi.mock('$app/navigation', () => ({ pushState() {}, replaceState() {}, goto() {}, beforeNavigate() {}, afterNavigate() {} }));
vi.mock('../../src/lib/render/view.js', async (original) => ({ ...(await original()), mainContextReleased: () => true }));
vi.mock('../../src/lib/render/readCanvas.js', async (original) => ({
	...(await original()),
	drawnPicture: async (canvas, draw) => {
		draw();
		return canvas;
	}
}));
vi.mock('../../src/lib/render/shadowUpdates.js', async (original) => ({ ...(await original()), renderHeldShadows: (_s, _c, f) => f() }));
const pipeline = vi.hoisted(() => ({ render: () => {} }));
vi.mock('../../src/lib/cinematic/pipeline.js', async (original) => ({
	...(await original()),
	buildPipeline: async () => ({ nodes: { scenePass: { getTexture: (n) => 'shot-' + n } }, render: () => pipeline.render(), prepare: async () => {}, dispose() {} })
}));

const { viewShot, setLiveForTest } = await import('../../src/lib/cinematic/cinematicView.js');

const hadDocument = 'document' in globalThis;
if (!hadDocument) globalThis.document = { createElement: () => ({}) };
afterAll(() => {
	setLiveForTest(null);
	if (!hadDocument) delete globalThis.document;
});

/** a view that is on, with one head whose new hair waits for its programs, and a scene with one draft */
function stage() {
	const old = { name: 'hair-old', visible: true };
	const hair = { name: 'hair-strands', waits: true, visible: false, inShot: false, takesOver: old };
	const draft = { name: 'draft', visible: true };
	const depth = [];
	const r = { toneMappingExposure: 1, getCanvasTarget: () => 'c', getRenderTarget: () => null, getMRT: () => null, setCanvasTarget() {}, setRenderTarget() {}, setMRT() {} };
	const g = {
		W: { CanvasTarget: class { setSize() {} dispose() {} } },
		T: {},
		r,
		scene: { children: [hair, old, draft] },
		swap: { kinds: [], scan() {} },
		shown: true,
		built: { nodes: { scenePass: { getTexture: (n) => 'view-' + n } } },
		fx: { scan() {}, handsComing: () => false, setSceneDepth: (t) => depth.push(t) },
		lines: { scan: () => false, handsWait: () => false, aside: () => () => {} }
	};
	/** the shot's `hide`, as cover.js gives it: the draft out, and the way back */
	const hide = () => {
		draft.visible = false;
		return () => {
			draft.visible = true;
		};
	};
	const hairAsItWas = () => hair.visible === false && hair.inShot === false && old.visible === true;
	return { g, hair, draft, depth, hide, hairAsItWas, shot: (o = {}) => viewShot({ camera: {}, width: 4, height: 4, plain: true, hide, ...o }) };
}

describe('a picture with the Cinematic view on: the way back', () => {
	beforeEach(() => {
		pipeline.render = () => {};
	});

	it('nothing throws: the picture is drawn without the draft and with the waiting hair, then all is back', async () => {
		const s = stage();
		const seen = [];
		pipeline.render = () => seen.push([s.draft.visible, s.hair.visible]);
		setLiveForTest(s.g);
		expect(await s.shot()).toBeTruthy();
		expect(seen.length).toBeGreaterThan(0);
		expect(seen.every(([d, h]) => d === false && h === true)).toBe(true);
		expect(s.draft.visible).toBe(true);
		expect(s.hairAsItWas()).toBe(true);
		expect(s.depth.at(-1)).toBe('view-depth');
	});

	it('(a) the hair lines cannot step aside: the draft is back, the hair is back', async () => {
		const s = stage();
		s.g.lines.aside = () => {
			throw new Error('aside');
		};
		setLiveForTest(s.g);
		await expect(s.shot()).rejects.toThrow('aside');
		expect(s.draft.visible).toBe(true);
		expect(s.hairAsItWas()).toBe(true);
	});

	it('(b) the hair lines cannot come back: the draft is back, the hair is back, the view reads its own picture again', async () => {
		const s = stage();
		s.g.lines.aside = () => () => {
			throw new Error('lines back');
		};
		setLiveForTest(s.g);
		await expect(s.shot()).rejects.toThrow('lines back');
		expect(s.draft.visible).toBe(true);
		expect(s.hairAsItWas()).toBe(true);
		expect(s.depth.at(-1)).toBe('view-depth');
	});

	it('(b) the view cannot read its own picture again: the draft is back, the hair is back', async () => {
		const s = stage();
		let n = 0;
		s.g.fx.setSceneDepth = () => {
			if (++n === 3) throw new Error('read back'); // 1 = before the picture, 2 = the shot's own, 3 = the way back
		};
		setLiveForTest(s.g);
		await expect(s.shot()).rejects.toThrow('read back');
		expect(s.draft.visible).toBe(true);
		expect(s.hairAsItWas()).toBe(true);
	});

	it('(c) the shot cannot set the scene up: the hair is back', async () => {
		const s = stage();
		setLiveForTest(s.g);
		await expect(
			s.shot({
				hide: () => {
					throw new Error('hide');
				}
			})
		).rejects.toThrow('hide');
		expect(s.hairAsItWas()).toBe(true);
	});

	it('the drawing throws and a step back throws too: the first error is the one told, and all is back', async () => {
		const s = stage();
		pipeline.render = () => {
			throw new Error('drawing');
		};
		s.g.lines.aside = () => () => {
			throw new Error('lines back');
		};
		setLiveForTest(s.g);
		await expect(s.shot()).rejects.toThrow('drawing');
		expect(s.draft.visible).toBe(true);
		expect(s.hairAsItWas()).toBe(true);
		expect(s.depth.at(-1)).toBe('view-depth');
	});

	it('the way back of the draft throws: the hair is back all the same', async () => {
		const s = stage();
		setLiveForTest(s.g);
		await expect(
			s.shot({
				hide: () => () => {
					throw new Error('draft back');
				}
			})
		).rejects.toThrow('draft back');
		expect(s.hairAsItWas()).toBe(true);
	});
});
