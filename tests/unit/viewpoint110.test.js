// Roadmap 110 (110-tour): viewpoints scored by the app — screenshot {suggest} with no picture, the near-plane cut of
// defect 7, and the pure scoring and ranking (viewpointCore.js).
import { describe, it, expect, beforeAll, vi } from 'vitest';
// the post stack pulls the editor's rune modules; a ray-only answer never touches it
vi.mock('../../src/lib/agent/postShot.js', () => ({ postState: () => ({}), renderWithPost: () => false }));
vi.mock('../../src/lib/agentLog', () => ({ noteAgentView: () => {} }));
import * as THREE from 'three';
import { planSuggest, candidateViews, clippedRect, scoreView, rankViews, suggestAnswer, SUGGEST_MAX } from '../../src/lib/agent/viewpointCore.js';
import { objectsGroup } from '../../src/stores/sceneStore';
import { takeScreenshot, lastShot } from '../../src/lib/agent/screenshot.js';

describe('planSuggest', () => {
	it('takes 1..8, true = 3, the uuid or the whole scene', () => {
		expect(planSuggest({ suggest: true })).toEqual({ problem: null, n: 3, subject: 'scene' });
		expect(planSuggest({ suggest: 5, uuid: 'abc' })).toEqual({ problem: null, n: 5, subject: 'abc' });
		expect(planSuggest({ suggest: 2, subject: 'content' }).problem).toBe(null);
		expect(planSuggest({ suggest: 0 }).problem).toMatch(/1 to 8/);
		expect(planSuggest({ suggest: SUGGEST_MAX + 1 }).problem).toMatch(/1 to 8/);
		expect(planSuggest({ suggest: 2.5 }).problem).toMatch(/1 to 8/);
		expect(planSuggest({ suggest: 3, camera: { position: [0, 0, 1], target: [0, 0, 0] } }).problem).toMatch(/leave camera/);
	});
});

describe('candidateViews', () => {
	const box = { min: [-1, 0, -1], max: [1, 2, 1] };
	const c = candidateViews(box, { fov: 50, aspect: 16 / 9, groundY: 0 });
	it('32 cameras: two rings, two distances, eight sides, all aimed at the middle', () => {
		expect(c.length).toBe(32);
		expect(new Set(c.map((v) => v.side)).size).toBe(8);
		expect(c.filter((v) => v.ring === 'above').length).toBe(16);
		for (const v of c) expect(v.target).toEqual([0, 1, 0]);
	});
	it('the eye ring stands at eye height (capped pitch), the above ring higher; the wide ones further away', () => {
		const eye = c.find((v) => v.ring === 'eye' && !v.far);
		const above = c.find((v) => v.ring === 'above' && !v.far);
		const wide = c.find((v) => v.ring === 'eye' && v.far);
		expect(eye?.position[1]).toBeCloseTo(1.6, 3);
		expect(/** @type {any} */ (above).position[1]).toBeGreaterThan(1.6);
		const d = (/** @type {any} */ v) => Math.hypot(v.position[0] - v.target[0], v.position[1] - v.target[1], v.position[2] - v.target[2]);
		expect(d(wide)).toBeGreaterThan(d(eye) * 1.4);
	});
});

describe('clippedRect (defect 7)', () => {
	// a camera at eye height looking down -Z over a ground slab that runs far behind it and 4 m ahead
	const near = 0.05;
	const cam = new THREE.PerspectiveCamera(50, 16 / 9, near, 100);
	cam.updateProjectionMatrix();
	const project = (/** @type {number[]} */ p) => {
		const v = new THREE.Vector3().fromArray(p).applyMatrix4(cam.projectionMatrix);
		return [v.x, v.y];
	};
	const box = (/** @type {number[]} */ min, /** @type {number[]} */ max) => {
		const out = [];
		for (let k = 0; k < 8; k++) out.push([k & 1 ? max[0] : min[0], k & 2 ? max[1] : min[1], k & 4 ? max[2] : min[2]]);
		return out;
	};
	it('a slab partly behind the camera covers the lower part of the picture, not the whole frame', () => {
		const r = clippedRect(box([-10, -1.6, -4], [10, -1.55, 30]), near, project);
		expect(r).not.toBe(null);
		const [, , , y1] = /** @type {number[]} */ (r);
		expect(y1).toBeLessThan(0); // nothing of it above the middle of the picture
	});
	it('a box wholly behind the camera is not in the picture; one in front is', () => {
		expect(clippedRect(box([-1, -1, 2], [1, 1, 4]), near, project)).toBe(null);
		const r = /** @type {number[]} */ (clippedRect(box([-0.5, -0.5, -6], [0.5, 0.5, -5]), near, project));
		expect(r[0]).toBeLessThan(0);
		expect(r[1]).toBeGreaterThan(0);
	});
});

describe('scoreView + rankViews', () => {
	it('a view that shows the subject beats one that shows only the ground; nothing of the subject = 0', () => {
		const good = scoreView({ rays: 100, hits: [{ name: 'Chest', count: 30, subject: true, backdrop: false }, { name: 'Ground', count: 40, subject: false, backdrop: true }], things: 1, hidden: [], pitchDeg: -10 });
		const none = scoreView({ rays: 100, hits: [{ name: 'Ground', count: 90, subject: false, backdrop: true }], things: 1, hidden: [], pitchDeg: -10 });
		expect(good.score).toBeGreaterThan(80);
		expect(none.score).toBe(0);
		expect(none.why).toMatch(/not in this picture/);
		expect(good.sees[0]).toEqual({ name: 'Ground', share: 0.4 });
	});
	it('hidden things cost score and are named', () => {
		const base = { rays: 100, hits: [{ name: 'Wall', count: 60, subject: true, backdrop: false }], things: 4, pitchDeg: 0 };
		const open = scoreView({ ...base, hidden: [] });
		const blocked = scoreView({ ...base, hidden: ['Chest', 'Fountain', 'Tree'] });
		expect(blocked.score).toBeLessThan(open.score);
		expect(blocked.hides).toEqual(['Chest', 'Fountain', 'Tree']);
	});
	it('ranks best first and spreads the picks over sides', () => {
		const mk = (/** @type {number} */ side, /** @type {number} */ score, far = false) => ({ position: [side, 1, 5], target: [0, 1, 0], ring: 'eye', far, side, score, sees: [], hides: [], why: '' });
		const r = rankViews([mk(0, 90), mk(0, 89, true), mk(1, 70), mk(2, 0)], 3);
		expect(r.map((x) => x.score)).toEqual([90, 70, 89]);
		expect(r[0].rank).toBe(1);
		expect(r.every((x) => x.score > 0)).toBe(true);
		const a = suggestAnswer(r, 32, 'the scene');
		expect(a.count).toBe(32);
		expect(a.items.length).toBe(3);
		expect(a.summary).toMatch(/32 viewpoints of the scene/);
	});
});

describe('screenshot {suggest} on a courtyard (rays, no renderer)', () => {
	/** @type {Record<string, THREE.Object3D>} */
	const o = {};
	beforeAll(() => {
		const group = new THREE.Group();
		const add = (/** @type {string} */ name, /** @type {number[]} */ size, /** @type {number[]} */ at) => {
			const m = new THREE.Mesh(new THREE.BoxGeometry(size[0], size[1], size[2]), new THREE.MeshBasicMaterial());
			m.name = name;
			m.position.fromArray(at);
			group.add(m);
			o[name] = m;
			return m;
		};
		add('Ground', [20, 0.1, 20], [0, -0.05, 0]);
		add('Wall', [8, 3, 0.3], [0, 1.5, -4]);
		add('Chest', [0.8, 0.6, 0.5], [-2, 0.3, 0]);
		add('Fountain', [1.6, 1, 1.6], [0, 0.5, -1]);
		add('Tree', [0.6, 3, 0.6], [2.5, 1.5, -2]);
		add('Lamp 1', [0.2, 2, 0.2], [-3, 1, 2]);
		add('Lamp 2', [0.2, 2, 0.2], [3, 1, 2]);
		const camMarker = add('Tour camera', [0.3, 0.3, 0.5], [0, 2, 5]);
		camMarker.userData.camera = { fov: 50 };
		objectsGroup.set(group);
	});

	it('answers narrow ranked viewpoints, no picture; a camera is not a thing to look at', async () => {
		const url = await takeScreenshot(/** @type {any} */ ({ suggest: 3 }));
		expect(url).toBe(null);
		const a = /** @type {any} */ (lastShot).suggest;
		expect(a.count).toBe(32);
		expect(a.items.length).toBe(3);
		expect(Object.keys(a).sort()).toEqual(['count', 'items', 'more', 'next', 'summary']);
		for (const it of a.items) {
			expect(it.camera.position.length).toBe(3);
			expect(it.score).toBeGreaterThan(0);
			expect(it.sees.map((/** @type {any} */ s) => s.name)).not.toContain('Tour camera');
		}
		expect(a.items[0].score).toBeGreaterThanOrEqual(a.items[1].score);
		// the best view sees most of the courtyard's things
		const names = a.items[0].sees.map((/** @type {any} */ s) => s.name);
		expect(names.filter((/** @type {string} */ n) => ['Wall', 'Chest', 'Fountain', 'Tree', 'Lamp 1', 'Lamp 2'].includes(n)).length).toBeGreaterThanOrEqual(3);
	});

	it('the back of the wall is not the best view of the courtyard', async () => {
		await takeScreenshot(/** @type {any} */ ({ suggest: 1 }));
		const best = /** @type {any} */ (lastShot).suggest.items[0];
		expect(best.camera.position[2]).toBeGreaterThan(-4);
	});

	it('one object as the subject: it leads what the best view sees', async () => {
		await takeScreenshot(/** @type {any} */ ({ suggest: 2, uuid: o.Chest.uuid }));
		const a = /** @type {any} */ (lastShot).suggest;
		expect(a.summary).toMatch(/of Chest/);
		expect(a.items[0].sees.map((/** @type {any} */ s) => s.name)).toContain('Chest');
		expect(a.items[0].why).toMatch(/the subject fills/);
	});

	it('refuses a bad count and an unknown uuid, in words', async () => {
		await expect(takeScreenshot(/** @type {any} */ ({ suggest: 12 }))).rejects.toThrow(/1 to 8/);
		await expect(takeScreenshot(/** @type {any} */ ({ suggest: 2, uuid: 'nope' }))).rejects.toThrow(/subject: no object "nope" has that uuid or name/);
	});
});
