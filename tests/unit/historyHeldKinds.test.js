// @ts-nocheck — entries built ad hoc in each kind's recorded shape
// 141.17 follow-up 2 (claude:9 on #740): HISTORY_BYTES counts every history kind that can hold more than 64 KB, not
// geometry alone. Each row builds the kind's entry at its worst case (the cap the producer enforces, or a size a real
// session reaches where it has none) in the shape its recorder writes, and checks it is counted. The table this logs is
// the one in the PR.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
	HELD_KINDS,
	entryBytes,
	heldBytes,
	historyBytes,
	payloadBytes
} from '../../src/lib/meshBudget.js';

const str = (n, c = 'A') => c.repeat(n);
const dataUrl = (n) => 'data:image/png;base64,' + str(n);
const MB = 1024 * 1024;
const flowDoc = (nodes) => ({
	nodes: Array.from({ length: nodes }, (_, i) => ({
		id: 'n' + i,
		type: 'action',
		position: { x: i, y: i },
		data: { label: 'Node ' + i, text: str(80) }
	})),
	edges: Array.from({ length: nodes - 1 }, (_, i) => ({
		id: 'e' + i,
		source: 'n' + i,
		target: 'n' + (i + 1)
	}))
});
const keys = (n) =>
	Array.from({ length: n }, (_, i) => ({ t: i / 30, v: [i, i, i], ease: 'linear' }));

/** kind -> [worst case, entry] (shapes from each recordEntry site; see the PR table) */
const WORST = {
	material: [
		'type switch under the cap: two whole materials with their pictures (SNAPSHOT_LIMIT)',
		{
			kind: 'material',
			uuid: 'u',
			param: 'type',
			before: {
				value: 'MeshPhysicalMaterial',
				materials: {
					materials: [{}],
					images: [{ uuid: 'i', url: dataUrl(1.2 * MB) }],
					mapDataUrls: [dataUrl(1.2 * MB)]
				}
			},
			after: {
				value: 'MeshStandardMaterial',
				materials: {
					materials: [{}],
					images: [{ uuid: 'i', url: dataUrl(1.2 * MB) }],
					mapDataUrls: [dataUrl(1.2 * MB)]
				}
			},
			bytes: 4.8 * MB
		}
	],
	materialmaps: [
		'a 1024 px map slot data URL per side',
		{
			kind: 'materialmaps',
			uuid: 'u',
			param: 'normalMap',
			before: { value: dataUrl(2 * MB) },
			after: { value: dataUrl(2 * MB) }
		}
	],
	prefabsync: [
		'8 instances x a 300 KB serialized object, before and after (uncapped)',
		{
			kind: 'prefabsync',
			items: Array.from({ length: 8 }, (_, i) => ({
				uuid: 'i' + i,
				parentUuid: null,
				before: { object: { uuid: 'i' + i }, images: [{ url: dataUrl(300_000) }] },
				after: { object: { uuid: 'i' + i }, images: [{ url: dataUrl(300_000) }] }
			})),
			graphs: [],
			before: 'before',
			after: 'after'
		}
	],
	selection: [
		'select-all on a 500k-triangle mesh',
		{
			kind: 'selection',
			uuid: 'u',
			mode: 'faces',
			sig: 1,
			before: [],
			after: Array.from({ length: 500_000 }, (_, i) => i)
		}
	],
	terrainSplat: [
		'a 512 px RGBA splat map per side',
		{
			kind: 'terrainSplat',
			uuid: 'u',
			before: { bytes: new Uint8Array(512 * 512 * 4), res: 512 },
			after: { bytes: new Uint8Array(512 * 512 * 4), res: 512 }
		}
	],
	terrainScatter: [
		'8000 mesh-host instances (16 B each, base64) + overrides',
		{
			kind: 'terrainScatter',
			uuid: 'u',
			before: { block: { sets: [{ data: str(171_000), ov: {} }] } },
			after: { block: { sets: [{ data: str(171_000), ov: {} }] } }
		}
	],
	rigbytes: [
		'a 40 MB rigged file, old and new',
		{
			kind: 'rigbytes',
			uuid: 'u',
			label: 'Rig edit',
			before: { bytes: new ArrayBuffer(40 * MB) },
			after: { bytes: new ArrayBuffer(40 * MB) }
		}
	],
	animimport: [
		'a 40 MB imported animated file',
		{
			kind: 'animimport',
			uuid: 'u',
			name: 'm',
			fileKind: 'glb',
			buffer: new ArrayBuffer(40 * MB),
			pos: [0, 0, 0],
			before: { present: false },
			after: { present: true }
		}
	],
	shadergraph: [
		'two 64 KB code stages per side',
		{
			kind: 'shadergraph',
			key: 'k',
			before: { nodes: [{ id: 'c', code: { vertex: str(65_536), fragment: str(65_536) } }] },
			after: { nodes: [{ id: 'c', code: { vertex: str(65_536), fragment: str(65_536) } }] }
		}
	],
	graphjson: [
		'a 1000-node flow document per side',
		{ kind: 'graphjson', graphId: 'g', before: flowDoc(1000), after: flowDoc(1000) }
	],
	flowgraph: [
		'a deleted 1000-node flow document',
		{
			kind: 'flowgraph',
			id: 'g',
			graph: flowDoc(1000),
			before: { present: true },
			after: { present: false }
		}
	],
	flownodes: [
		'500 nodes pasted',
		{
			kind: 'flownodes',
			graphId: 'g',
			nodes: flowDoc(500).nodes,
			edges: flowDoc(500).edges,
			before: 'before',
			after: 'after'
		}
	],
	flowreplace: [
		'a 1000-node flow given to one target',
		{
			kind: 'flowreplace',
			uuid: 'u',
			before: { graph: flowDoc(1000), from: null },
			after: { graph: flowDoc(1000), from: 'p' }
		}
	],
	vectorbake: [
		'a vector record at its cap (64 subpaths, 4000 nodes)',
		{
			kind: 'vectorbake',
			uuid: 'u',
			before: {
				gtype: 'vector',
				params: {
					paths: Array.from({ length: 64 }, () => ({
						nodes: Array.from({ length: 62 }, (_, i) => ({
							x: i,
							y: i,
							inX: i,
							inY: i,
							outX: i,
							outY: i,
							type: 'smooth'
						}))
					}))
				}
			},
			after: null
		}
	],
	geometry: [
		'the vector gtype, as vectorbake',
		{
			kind: 'geometry',
			uuid: 'u',
			before: {
				gtype: 'vector',
				params: {
					paths: Array.from({ length: 64 }, () => ({
						nodes: Array.from({ length: 62 }, (_, i) => ({
							x: i,
							y: i,
							inX: i,
							inY: i,
							outX: i,
							outY: i,
							type: 'smooth'
						}))
					}))
				}
			},
			after: { gtype: 'vector', params: {} }
		}
	],
	annotation: [
		'a note with 200 replies of 2000 chars',
		{
			kind: 'annotation',
			id: 'a',
			label: 'Edit note',
			before: {
				text: str(2000),
				replies: Array.from({ length: 200 }, () => ({ text: str(2000) }))
			},
			after: { text: str(2000), replies: Array.from({ length: 200 }, () => ({ text: str(2000) })) }
		}
	],
	anim: [
		'a baked 10 s x 30 fps keyframe set per side',
		{
			kind: 'anim',
			uuid: 'u',
			beforeSet: keys(3000),
			afterSet: keys(3000),
			before: 'before',
			after: 'after'
		}
	],
	bake: [
		'a bake record of 4000 objects',
		{
			kind: 'bake',
			label: 'Bake light',
			beforeRec: null,
			afterRec: {
				atlas: ['h'],
				objects: Array.from({ length: 4000 }, (_, i) => ({
					uuid: 'u-' + i,
					atlas: 0,
					rect: [0, 0, 0.1, 0.1]
				}))
			},
			before: 'before',
			after: 'after'
		}
	],
	transformSet: [
		'a 5000-object selection moved',
		{
			kind: 'transformSet',
			items: Array.from({ length: 5000 }, (_, i) => ({
				uuid: 'u-' + i,
				before: { pos: [0, 0, 0], rot: [0, 0, 0], scale: [1, 1, 1] },
				after: { pos: [1, 1, 1], rot: [0, 0, 0], scale: [1, 1, 1] }
			})),
			before: 'before',
			after: 'after'
		}
	],
	seq: [
		'a 50-track sequence, 200 keys each',
		{
			kind: 'seq',
			key: 's',
			before: { tracks: Array.from({ length: 50 }, () => ({ keys: keys(200) })) },
			after: { tracks: Array.from({ length: 50 }, () => ({ keys: keys(200) })) }
		}
	],
	hud: [
		'a 500-element HUD document',
		{
			kind: 'hud',
			key: 'h',
			before: {
				elements: Array.from({ length: 500 }, (_, i) => ({
					id: 'e' + i,
					type: 'text',
					text: str(60),
					x: i,
					y: i
				}))
			},
			after: {
				elements: Array.from({ length: 500 }, (_, i) => ({
					id: 'e' + i,
					type: 'text',
					text: str(60),
					x: i,
					y: i
				}))
			}
		}
	],
	game: [
		'a game state with 2000 variables',
		{
			kind: 'game',
			before: {
				vars: Array.from({ length: 2000 }, (_, i) => ({ name: 'v' + i, value: i, note: str(20) }))
			},
			after: {
				vars: Array.from({ length: 2000 }, (_, i) => ({ name: 'v' + i, value: i, note: str(20) }))
			}
		}
	],
	animGraph: [
		'a 600-state animation graph (uncapped: 64 KB at ~500 states)',
		{
			kind: 'animGraph',
			uuid: 'u',
			before: {
				states: Array.from({ length: 600 }, (_, i) => ({
					id: 's' + i,
					clip: 'c' + i,
					next: ['s' + (i + 1)],
					cond: str(40)
				}))
			},
			after: {
				states: Array.from({ length: 600 }, (_, i) => ({
					id: 's' + i,
					clip: 'c' + i,
					next: ['s' + (i + 1)],
					cond: str(40)
				}))
			}
		}
	],
	scenepaths: [
		'500 paths of 20 points',
		{
			kind: 'scenepaths',
			before: {
				paths: Array.from({ length: 500 }, () => ({
					points: Array.from({ length: 20 }, () => [1, 2, 3])
				}))
			},
			after: { paths: [] }
		}
	]
};

describe('141.17 follow-up 2: every history kind that can hold over 64 KB is counted', () => {
	it('the worst case of each counted kind passes 64 KB and is counted (none counted before)', () => {
		const rows = [];
		for (const kind of HELD_KINDS) {
			expect(WORST[kind], `a worst-case row for ${kind}`).toBeTruthy();
			const [what, entry] = WORST[kind];
			const bytes = entryBytes(entry);
			rows.push(`${kind.padEnd(15)} ${String(Math.round(bytes / 1024)).padStart(7)} KB  ${what}`);
			expect(bytes, kind).toBeGreaterThan(64 * 1024);
			expect(payloadBytes(entry), kind).toBe(bytes);
		}
		console.log('kind            counted     worst case\n' + rows.join('\n'));
		expect(Object.keys(WORST).sort()).toEqual([...HELD_KINDS].sort());
	});

	it('a small kind still counts 0, and an entry is counted once (cached)', () => {
		expect(
			entryBytes({ kind: 'tags', uuid: 'u', before: { tags: ['a'] }, after: { tags: ['a', 'b'] } })
		).toBe(0);
		expect(entryBytes({ uuid: 'u', before: { pos: [0, 0, 0] }, after: { pos: [1, 1, 1] } })).toBe(
			0
		);
		const entry = WORST.materialmaps[1];
		const first = payloadBytes(entry);
		entry.after.value = ''; // mutated without forgetPayloadBytes: the measure stands
		expect(payloadBytes(entry)).toBe(first);
	});

	it('what a step only REFERENCES from the live scene counts 0; a file or a tree counts its buffers', () => {
		const pixels = new Uint8Array(256 * 256 * 4);
		const texture = new THREE.DataTexture(pixels, 256, 256);
		const material = new THREE.MeshStandardMaterial({ map: texture });
		expect(heldBytes({ map: texture, source: texture.source, material })).toBe(
			'map'.length + 'source'.length + 'material'.length
		);
		expect(heldBytes({ held: new Map([['i', texture.source]]) })).toBe('held'.length);
		const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1, 8, 8, 8), material);
		const root = new THREE.Group();
		root.add(mesh);
		const g = mesh.geometry;
		const arrays = Object.values(g.attributes).reduce(
			(n, a) => n + a.array.byteLength,
			g.index.array.byteLength
		);
		expect(heldBytes(root)).toBe(arrays);
		const file = new ArrayBuffer(1000);
		expect(heldBytes([file, file, new Uint8Array(file)])).toBe(2000); // the same buffer once, a view on it as its bytes
	});

	it('mixed with geometry: the stack total is the sum, and the 99 K3 shared-array rule still holds', () => {
		const ids = new Int32Array(1000);
		const geo = (n) => ({
			kind: 'meshgeo',
			uuid: 'u',
			before: { positions: new Float32Array(n), ids: { cornerVertex: ids, triFace: ids } },
			after: { positions: new Float32Array(n), ids: { cornerVertex: ids, triFace: ids } }
		});
		const a = geo(100);
		const b = geo(100);
		const splat = WORST.terrainSplat[1];
		expect(historyBytes([a, b, splat])).toBe(4 * 400 + 4000 + entryBytes(splat));
	});
});
