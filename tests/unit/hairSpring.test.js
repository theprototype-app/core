// @ts-nocheck: plain fixtures
// Curls spring: by the head's motion and a change of the curl only, a little, the same at any rate, and never through the head.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { phoneVertex, strandVertex } from '../../src/lib/hair/hairShader.js';
import { SPRING_MOST, restSprings, springsOf, springy, stepSprings, stretch } from '../../src/lib/hair/hairSpring.js';

/** a head that goes `place(t)`; how much longer its hair is, picture by picture */
function film(place, { curl = () => 0.7, spring = 0.3, hz = 60, seconds = 3, s = springsOf(1) } = {}) {
	const out = [];
	for (let i = 0; i <= seconds * hz; i++) {
		const t = i / hz, points = Float32Array.from([...place(t), 0, 0, 0]);
		stepSprings(s, { dt: 1 / hz, much: springy(spring, curl(t), 0), curl: curl(t), spring, reach: 0.3, points, each: 6, hangs: (_, w) => ([w[0], w[1], w[2]] = [0, -1, 0]) });
		out.push(s.state[0]);
	}
	return out;
}
const still = () => [0, 0, 0];
const stops = (t) => [Math.min(t, 1) * 1.2, 0, 0];

describe('curls spring', () => {
	it('a head at rest has none of it', () => expect(film(still).every((x) => x === 0)).toBe(true));
	it('it pulls up as the head stops, swings past a little and settles within a second and a half', () => {
		const x = film(stops), after = x.slice(62);
		const low = Math.min(...after), high = Math.max(...after.slice(after.indexOf(low)));
		expect(low).toBeLessThan(-0.003);
		expect(high).toBeGreaterThan(0.1 * -low);
		expect(high).toBeLessThan(0.7 * -low);
		expect(Math.max(...after.slice(90).map(Math.abs))).toBeLessThan(0.05 * -low);
	});
	it('a head that stood still from the start springs the first time it sets off', () => {
		const x = film((t) => [Math.max(0, t - 0.5) * 1.2, 0, 0]);
		expect(x.slice(0, 30).every((v) => v === 0)).toBe(true);
		expect(Math.max(...x.slice(30).map(Math.abs))).toBeGreaterThan(0.003);
	});
	it('more curl pulls it up from where it hung, past its place and back', () => {
		const x = film(still, { curl: (t) => (t < 0.5 ? 0.3 : 0.8) });
		expect(Math.max(...x)).toBeGreaterThan(0.02);
		expect(Math.min(...x)).toBeLessThan(-0.005);
		expect(Math.abs(x.at(-1))).toBeLessThan(1e-3);
	});
	it('is never more than a little, however hard the head is thrown about', () => {
		const x = film((t) => [Math.sin(t * 20), Math.cos(t * 17), 0], { spring: 1 });
		expect(Math.max(...x.map(Math.abs))).toBeLessThan(SPRING_MOST + 1e-6);
	});
	it('straight hair and the slider at 0 have none, wet hair little', () => {
		expect(springy(1, 0.05, 0)).toBe(0);
		expect(springy(0, 1, 0)).toBe(0);
		expect(springy(1, 1, 1)).toBeCloseTo(0.2, 6);
		expect(film(stops, { spring: 0 }).every((x) => x === 0)).toBe(true);
	});
	it('comes out the same at 30 and at 120 pictures a second', () => {
		const [a, b] = [30, 120].map((hz) => film(stops, { hz }).filter((_, i) => i % (hz / 30) === 0));
		const most = Math.max(...b.map(Math.abs));
		expect(Math.max(...a.map((x, i) => Math.abs(x - b[i])))).toBeLessThan(0.3 * most);
	});
	it('a head that is first seen in motion, or was put somewhere else, gets no push for that', () => {
		const s = springsOf(1);
		restSprings(s);
		expect(film((t) => [5 + t * 2, 0, 0], { s, seconds: 0.5 }).every((x) => Math.abs(x) < 1e-3)).toBe(true);
	});
	it('what lies on the head stays, what hangs free is drawn out', () => {
		const p = Float32Array.from([0, 0, 0, 0, -1, 0, 0, -2, 0, 0, -3, 0]);
		stretch(p, 0, 4, 0.1, (k) => (k < 2 ? 0 : 1));
		[0, -1, -2.1, -3.2].forEach((y, i) => expect(p[i * 3 + 1]).toBeCloseTo(y, 5));
	});
	it('a curl that pulls up gets wider, but not on a phone, where that cost too much', () => {
		const source = THREE.ShaderLib.physical.vertexShader;
		expect(strandVertex(source, true)).toContain('3.5 * springs.w');
		for (const how of [{ wet: true }, { wet: false }, { wet: true, few: true }, { wet: true, same: true }]) expect(phoneVertex(source, how)).not.toContain('springs.w');
	});
});
