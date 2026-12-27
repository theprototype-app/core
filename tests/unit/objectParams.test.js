// @ts-nocheck
// 2.0 NET-11: the object parameters are a table. One row per kind (wire/registry.js OBJECT_PARAMS), one
// shape test (wireValidate.js PARAM_SHAPES), one applier (commandsHandler.svelte.js PARAM_APPLY).
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { OBJECT_PARAMS, objectParamKinds, objectParamFields } from '$lib/wire/registry.js';
import { validateWireMessage, shapedObjectParams, objectParameterRefusal, objectParameterRefusalText } from '$lib/wireValidate.js';

const handler = readFileSync(new URL('../../src/lib/commandsHandler.svelte.js', import.meta.url), 'utf8');
/** the applier table's keys, read from the source (a rune file does not load in node) */
const appliers = () => {
	const a = handler.indexOf('const PARAM_APPLY = {');
	const b = handler.indexOf('\n};', a);
	return [...handler.slice(a, b).matchAll(/^    (?:async )?([A-Za-z0-9]+)(?:\(data(?:, from)?\) \{|: \(data, from\) => PARAM_APPLY\.[A-Za-z0-9]+\(data, from\),)$/gm)].map((m) => m[1]);
};

// the kinds of the 1.99 chain (commandsHandler.svelte.js:657-982 at v1.99.0), in its order
const KINDS_199 =
	'visible material materials map materialParam materialUnlink mapSlot texTransform normalStrength animation character expression clipRefs animGraph attachTo animParam castShadow receiveShadow shading subdiv modifiers physics constraints lattice latticePt latticeForm fluid sprite layer2d fluidEmitter flowPath portal checkpoint textPath decal splat layer array fluidInteraction tags variants flowFrom pick lod origin particles water bubbles pour device camera terrainSplat terrainLayers terrainScatter measure renderOrder frustumCulled'.split(
		' '
	);

const uuid = '3f1c9a52-0000-4000-8000-000000000001';
const msg = (parameter, rest = {}) => ({ type: 'objectparams', parameter, uuid, ...rest });
/** one shape a real sender sends, per kind */
const REAL = {
	visible: { visible: false },
	material: { material: 'standard', slot: 1 },
	materials: null, // the schema's verdict (materialSetVerdict) has its own tests
	map: { map: 'data:image/png;base64,AAAA', slot: 0 },
	materialParam: { key: 'roughness', value: 0.5 },
	materialUnlink: {},
	mapSlot: { key: 'normalMap', map: null },
	texTransform: { transform: { repeat: [2, 2], offset: [0, 0], rotation: 0 } },
	relief: { relief: { shadow: true, cut: false } },
	normalStrength: { value: 1 },
	animation: { clip: 'Walk', playing: true, speed: 1 },
	character: { character: { map: {} } },
	expression: { name: 'happy', weight: 1 },
	clipRefs: { clipRefs: [{ hash: 'ab', name: 'Walk' }] },
	animGraph: { animGraph: null },
	attachTo: { attachTo: null },
	animParam: { name: 'speed', value: 1, at: 5 },
	castShadow: { castShadow: true },
	receiveShadow: { receiveShadow: true },
	shading: { shading: 'smooth' },
	subdiv: { subdiv: { levels: 2 } },
	modifiers: { modifiers: [{ type: 'mirror', axis: 'x' }] },
	physics: { physics: null },
	constraints: { constraints: [{ id: 'c1', type: 'lookAt' }] },
	lattice: { lattice: null },
	latticePt: { i: 3, v: [0, 1, 0] },
	latticeForm: { name: 'bent', seconds: 1 },
	fluid: { fluid: null },
	sprite: { sprite: { frame: 0 } },
	layer2d: { layer2d: null },
	cloth: { cloth: null },
	rope: { rope: null },
	breakable: { breakable: null },
	visitorClick: { visitorClick: null },
	surface: { surface: null },
	fluidEmitter: { fluidEmitter: null },
	flowPath: { flowPath: null },
	portal: { portal: null },
	checkpoint: { checkpoint: null },
	textPath: { textPath: { text: 'hi' } },
	decal: { decal: { size: 1 } },
	splat: { splat: null },
	layer: { layer: 'l1' },
	array: { array: { count: 3 } },
	fluidInteraction: { fluidInteraction: 'auto' },
	tags: { tags: ['a'] },
	variants: { variants: null },
	flowFrom: { flowFrom: null },
	pick: { pick: 'through' },
	lod: { lod: { levels: [] } },
	spawnPoint: { spawnPoint: { team: 2, order: 1 } },
	origin: { origin: null },
	particles: { particles: null },
	water: { water: {} },
	bubbles: { bubbles: null },
	pour: { pour: {} },
	wet: { wet: { amount: 0.5, rain: true } },
	hair: { hair: { shine: 0.5, along: 'down' } },
	fur: { fur: { length: 0.05, comb: 'back' } },
	device: { device: null },
	camera: { camera: null },
	sectionCut: { sectionCut: { on: true, flip: false, visitors: true } },
	terrainSplat: { bytes: null },
	terrainLayers: { terrainLayers: [] },
	terrainScatter: { terrainScatter: null },
	measure: { measure: { points: [] } },
	renderOrder: { renderOrder: 2 },
	frustumCulled: { frustumCulled: false }
};
/** one wrong shape per kind that had a test in 1.99, and the fields the refusal names */
const WRONG = {
	materialParam: [{ key: 'nope', value: 1 }, 'key, value'],
	mapSlot: [{ key: 'normalMap', map: 'https://example.com/a.png' }, 'key, map'],
	map: [{ map: 'https://example.com/a.png' }, 'map, source'],
	texTransform: [{ transform: 5 }, 'transform'],
	relief: [{ relief: 'x' }, 'relief'],
	normalStrength: [{ value: 'x' }, 'value'],
	expression: [{ name: 'happy', weight: 'x' }, 'name, weight'],
	character: [{ character: [] }, 'character'],
	clipRefs: [{ clipRefs: [{ hash: 1 }] }, 'clipRefs, clipsOff'],
	animGraph: [{ animGraph: { states: 1 } }, 'animGraph'],
	animParam: [{ name: 'speed', value: 'x', at: 5 }, 'name, value, at'],
	attachTo: [{ attachTo: { uuid } }, 'attachTo'],
	subdiv: [{ subdiv: { levels: 9 } }, 'subdiv'],
	modifiers: [{ modifiers: [{ type: 5 }] }, 'modifiers'],
	constraints: [{ constraints: [{ id: 5 }] }, 'constraints'],
	lattice: [{ lattice: { n: [1] } }, 'lattice'],
	latticePt: [{ i: 200, v: [0, 0, 0] }, 'i, v'],
	latticeForm: [{ name: 'a', seconds: 99 }, 'name, seconds'],
	textPath: [{ textPath: { text: 'x'.repeat(4001) } }, 'textPath, bake'],
	decal: [{ decal: null }, 'decal'],
	splat: [{ splat: { hash: 'https://x' } }, 'splat'],
	layer: [{ layer: 5 }, 'layer'],
	array: [{ array: [] }, 'array'],
	tags: [{ tags: 'a' }, 'tags'],
	variants: [{ variants: { looks: [] } }, 'variants'],
	flowFrom: [{ flowFrom: 5 }, 'flowFrom'],
	lod: [{ lod: { levels: 1 } }, 'lod'],
	spawnPoint: [{ spawnPoint: { team: 9 } }, 'spawnPoint'],
	water: [{ water: [] }, 'water'],
	bubbles: [{ bubbles: 1 }, 'bubbles'],
	pour: [{ pour: 'x' }, 'pour'],
	wet: [{ wet: 'x' }, 'wet'],
	hair: [{ hair: 'x' }, 'hair'],
	fur: [{ fur: 'x' }, 'fur'],
	sectionCut: [{ sectionCut: { on: 'yes' } }, 'sectionCut'],
	terrainSplat: [{ res: 4, bytes: new Uint8Array(3) }, 'res, bytes'],
	terrainLayers: [{ terrainLayers: {} }, 'terrainLayers'],
	terrainScatter: [{ terrainScatter: { sets: 1 } }, 'terrainScatter'],
	measure: [{ measure: null }, 'measure'],
	materials: [{ payload: 5 }, 'payload']
};

// 2.1 (roadmap 112): the start mark joins after lod
// later kinds sit where the registry puts them: spawnPoint after lod, sectionCut (section-cut) after camera, cloth + rope + breakable + visitorClick + surface after layer2d
const KINDS = KINDS_199.flatMap((k) => (k === 'lod' ? [k, 'spawnPoint'] : k === 'camera' ? [k, 'sectionCut'] : k === 'texTransform' ? [k, 'relief'] : k === 'layer2d' ? [k, 'cloth', 'rope', 'breakable', 'visitorClick', 'surface'] : k === 'pour' ? [k, 'wet', 'hair', 'fur'] : [k]));

describe('object parameters table (NET-11)', () => {
	test('the 57 kinds of the 1.99 chain, in its order, plus the start mark', () => {
		expect(objectParamKinds()).toEqual(KINDS);
		expect(objectParamKinds().length).toBe(68);
	});

	test('every row has ONE applier and ONE shape test, and neither table has a kind with no row', () => {
		expect(appliers()).toEqual(objectParamKinds());
		expect(shapedObjectParams()).toEqual(objectParamKinds());
		// the applier is looked up by kind; no branch chain is left
		expect(handler).toContain('const apply = Object.hasOwn(PARAM_APPLY, data.parameter) ? PARAM_APPLY[data.parameter] : null;');
		expect(handler.match(/else if ?\(data\.parameter ==/g)).toBe(null);
	});

	test('fields: one named like the kind unless the row says otherwise; slot only where a material is addressed', () => {
		expect(objectParamFields('visible')).toEqual(['visible']);
		expect(objectParamFields('materialParam')).toEqual(['key', 'value', 'slot']);
		expect(objectParamFields('materialUnlink')).toEqual([]);
		expect(objectParamFields('newerKind')).toBe(null);
		expect(objectParamFields('constructor')).toBe(null);
		expect(Object.keys(OBJECT_PARAMS).filter((k) => OBJECT_PARAMS[k].slot)).toEqual(['material', 'map', 'materialParam', 'mapSlot', 'texTransform', 'relief', 'normalStrength']);
	});

	test('a real sender shape of every kind passes', () => {
		expect(Object.keys(REAL)).toEqual(KINDS);
		for (const kind of KINDS) {
			if (REAL[kind] === null) continue;
			expect(validateWireMessage(msg(kind, REAL[kind])), kind).toBe(true);
		}
	});

	test('a wrong shape is refused, and the refusal names the kind and its fields', () => {
		for (const [kind, [rest, fields]] of Object.entries(WRONG)) {
			const m = msg(kind, rest);
			expect(validateWireMessage(m), kind).toBe(false);
			expect(objectParameterRefusalText(m), kind).toBe('parameter ' + kind + ': check ' + fields);
		}
	});

	test('every kind needs an id string in uuid (the 22 kinds with no test in 1.99 too)', () => {
		for (const kind of KINDS) {
			const m = { ...msg(kind, REAL[kind] ?? {}), uuid: 5 };
			expect(validateWireMessage(m), kind).toBe(false);
			expect(objectParameterRefusal(m), kind).toEqual({ parameter: kind, fields: ['uuid'] });
		}
	});

	test('slot, where a message carries one, is a small index (every kind, a newer one too)', () => {
		expect(validateWireMessage(msg('newerKind', { slot: 'x' }))).toBe(false);
		for (const kind of KINDS) {
			if (REAL[kind] === null) continue;
			expect(objectParameterRefusal(msg(kind, { ...REAL[kind], slot: -1 })), kind).toEqual({ parameter: kind, fields: ['slot'] });
			expect(objectParameterRefusal(msg(kind, { ...REAL[kind], slot: 255 })), kind).toBe(null);
		}
	});

	test('a kind this build does not know is allowed (a newer peer), and names nothing', () => {
		expect(validateWireMessage(msg('newerKind', { newerKind: 1 }))).toBe(true);
		expect(validateWireMessage({ type: 'objectparams', parameter: 'constructor', uuid })).toBe(true);
		expect(objectParameterRefusalText(msg('newerKind'))).toBe(undefined);
		expect(objectParameterRefusalText({ type: 'move', uuid })).toBe(undefined);
	});
});
