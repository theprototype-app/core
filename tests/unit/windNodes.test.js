// @ts-nocheck
// Wind Zone, Read Wind and Set Wind: the data boundary and what each node hands the runtime.
import { describe, it, expect, afterEach } from 'vitest';
import { zoneOf, windReading, windVector, MAX_WIND } from '../../src/lib/wind/windCore.js';
import { setSceneWind, driveWind, sceneWind, hasWind, windAt, setWindZones, needWind, windRt } from '../../src/lib/wind/windField.js';

await needWind(); // the lazy half; without it the air is still
import { findNodeSpec } from '../../src/lib/nodeCatalog.js';
import scene from '../../src/lib/nodes/families/scene.js';

afterEach(() => {
	setSceneWind(null);
	driveWind(undefined);
	setWindZones([]);
});

describe('zoneOf', () => {
	it('is finite and in range whatever the data', () => {
		const z = zoneOf({ shape: 'evil', strength: 1e9, length: NaN, radius: -5, falloff: 'x' }, [0, 0, 0], [0, 0, 1]);
		expect(z).toMatchObject({ shape: 'fan', strength: MAX_WIND, length: 6, radius: 0.05, falloff: 0.5 });
		for (const n of windVector(null, [z], 0, 0, 1, 0)) expect(Number.isFinite(n)).toBe(true);
	});
	it('off is a zone with no strength; negative sucks', () => {
		expect(zoneOf({ strength: 9, enabled: false }, [0, 0, 0], [0, 0, 1]).strength).toBe(0);
		expect(zoneOf({ strength: 9, enabled: 0 }, [0, 0, 0], [0, 0, 1]).strength).toBe(0);
		expect(windVector(null, [zoneOf({ strength: -9 }, [0, 0, 0], [0, 0, 1])], 0, 0, 1, 0)[2]).toBeLessThan(0);
	});
	it('a zone that is nowhere blows nowhere', () => {
		for (const bad of [NaN, Infinity, -Infinity, 1e308]) {
			expect(zoneOf({}, [bad, 0, 0], [0, 0, 1])).toBeNull();
			expect(zoneOf({}, [0, 0, 0], [0, bad, 1])).toBeNull();
		}
	});
	it("the node's own defaults are zoneOf's", () => {
		const d = findNodeSpec('windzone').defaults;
		expect(zoneOf({}, [0, 0, 0], [0, 0, 1])).toEqual(zoneOf(d, [0, 0, 0], [0, 0, 1]));
	});
});

describe('Set Wind', () => {
	it('is over the scene wind while on, and gives it back', () => {
		const own = { direction: 0, strength: 5, gust: 0 };
		setSceneWind(own);
		driveWind({ direction: 90, strength: 20, gust: 0 });
		expect(windAt(0, 0, 0, 0)[2]).toBeCloseTo(-20, 9);
		driveWind(null); // on, at strength 0: still air, not the node's own numbers
		expect(sceneWind()).toBeNull();
		expect(hasWind()).toBe(true);
		driveWind(undefined);
		expect(sceneWind()).toBe(own);
	});
});

describe('Read Wind', () => {
	it('speed, heading and vector at the object', () => {
		const def = scene.nodes.find((n) => n.type === 'readwind');
		setSceneWind({ direction: 90, strength: 6, gust: 0 });
		const out = def.eval({ id: 'r' }, { input: () => null, time: 1 }, { implicitOwnerOf: () => null, sceneObjects: null, windNow: () => windRt, effectTime: (t) => t });
		expect(out.__default).toBeCloseTo(6, 9);
		expect(out.__handles.direction).toBeCloseTo(90, 9);
		expect(out.__handles.vector[2]).toBeCloseTo(-6, 9);
		// before the wind is in, the air is still
		const early = def.eval({ id: 'r' }, { input: () => null, time: 1 }, { implicitOwnerOf: () => null, sceneObjects: null, windNow: () => undefined, effectTime: (t) => t });
		expect(early).toEqual({ __default: 0, __handles: { direction: 0, vector: [0, 0, 0] } });
		expect(windReading([0, 3, 0])).toEqual({ speed: 3, direction: 0 });
	});
});
