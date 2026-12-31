// @ts-nocheck: plain fixtures; the code under test is typed
// prepare-at-once: programs made without a shadow leave the shadow alone that the pictures still draw (three's own nodes, no GPU).
import { describe, it, expect, vi, beforeEach } from 'vitest';

const asked = vi.hoisted(() => []);
vi.mock('../../src/lib/render/lightArrival.js', () => ({ lightsChange: (change) => new Promise((done) => asked.push({ change, done })) }));
import { readFileSync } from 'node:fs';
import * as W from 'three/webgpu';
import { globalScene } from '../../src/stores/sceneStore';
import { switchShadow } from '../../src/lib/render/lightSet.js';
import { asPicture } from '../../src/lib/render/view.js';
import { keepSwitchedShadows } from '../../src/lib/cinematic/shadowKeep.js';

const turn = () => new Promise((r) => setTimeout(r, 5));
const builder = { renderer: { shadowMap: { enabled: true } }, object: { receiveShadow: true }, context: {}, lightsNode: {} };
let light, node, freed;
beforeEach(() => {
	keepSwitchedShadows(W);
	asked.length = 0;
	const scene = new W.Scene();
	light = new W.DirectionalLight();
	scene.add(light);
	globalScene.set(scene);
	node = new W.AnalyticLightNode(light);
	freed = 0;
	node.setupShadowNode = () => Object.assign(new W.Node('vec3'), { dispose: () => freed++ });
});
/** three builds a lit program */
const build = () => node.setup(builder);
const inPicture = (f) => asPicture(f)();
/** what the light puts into the key of the programs with its shadow */
const version = () => node.version;
async function arrive() {
	asked[0].change.end();
	asked[0].done();
	await turn();
}

describe('a shadow that is switched in the Cinematic view', () => {
	it('off: the pictures keep it, with the same key, until the programs without it are there; then it is freed once', async () => {
		light.castShadow = true;
		build();
		const [was, shadow] = [version(), node.shadowNode];
		expect(shadow).toBeTruthy();
		switchShadow(light, false);
		await turn();
		const [plain, shaded] = [node.baseColorNode, node.shadowColorNode];
		for (let i = 0; i < 2; i++) {
			build(); // the program without it: nothing of the shadow is there (a ShadowMaterial takes what it finds)
			expect([node.colorNode, node.shadowNode, node.shadowColorNode]).toEqual([plain, null, null]);
			inPicture(build); // one with it meanwhile: the same shadow
			expect([node.colorNode, node.shadowNode]).toEqual([shaded, shadow]);
			expect([version(), freed]).toEqual([was, 0]);
		}
		build();
		await arrive();
		expect([node.shadowNode, freed]).toEqual([null, 1]);
	});
	it('on: a picture that builds something meanwhile leaves the new one alone', async () => {
		build();
		switchShadow(light, true);
		await turn();
		build();
		const [was, shadow] = [version(), node.shadowNode];
		expect(shadow).toBeTruthy();
		inPicture(build);
		expect(node.shadowNode).toBe(null);
		await arrive();
		expect([version(), node.shadowNode, freed]).toEqual([was, shadow, 0]);
	});
	it('the view asks for it before it makes its renderer', () => {
		const src = readFileSync('src/lib/cinematic/cinematicView.js', 'utf8');
		expect(src.indexOf('keepSwitchedShadows(W);')).toBeGreaterThan(src.indexOf("import('three/webgpu')"));
		expect(src.indexOf('keepSwitchedShadows(W);')).toBeLessThan(src.indexOf('new W.WebGPURenderer'));
	});
	it('nothing is switched: freed at once, as three does it', () => {
		light.castShadow = true;
		build();
		light.castShadow = false;
		build();
		expect([node.shadowNode, freed]).toEqual([null, 1]);
	});
});
