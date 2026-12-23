// @ts-nocheck
import { it, expect, afterEach } from 'vitest';
import * as THREE from 'three';
import { tickRainFall, stopRainFall, lightRain, rainLayers } from '../../src/lib/weather/rainFall.js';
import { fxCoverKind } from '../../src/lib/cinematic/cinematicCore.js';

afterEach(stopRainFall);

it('every layer made while the Cinematic view draws is one that view knows', () => {
	const scene = new THREE.Scene();
	tickRainFall(scene, 'pc', 1, 1, 0);
	expect(rainLayers().map((m) => m.name)).toEqual(['rain-streaks', 'rain-splashes', 'rain-spray', 'rain-drips']);
	tickRainFall(scene, 'pc', 1, 1, 16, true); // made again when the view takes over
	expect(rainLayers()).toHaveLength(2);
	for (const m of rainLayers()) expect(fxCoverKind(m, m.material)).toBe('rain');
});

it('a lamp with a broken colour, place or strength gives the drops finite numbers', () => {
	const scene = new THREE.Scene();
	const bad = [[1e39, 0, 0], [NaN, 1, 1], [-5, 1, 1]].map((c) => Object.assign(new THREE.PointLight(), { color: { isColor: true, r: c[0], g: c[1], b: c[2] }, intensity: Infinity }));
	const lost = new THREE.PointLight();
	lost.position.x = Infinity;
	scene.add(...bad, lost);
	scene.updateMatrixWorld(true);
	expect(lightRain(scene, new THREE.Vector3())).toBe(3);
	tickRainFall(scene, 'pc', 1, 1, 0);
	const u = rainLayers()[0].material.uniforms;
	for (const v of [...u.uLampAt.value, ...u.uLampTone.value]) expect(Number.isFinite(v) && v >= 0).toBe(true);
});
