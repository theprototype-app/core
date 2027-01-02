// @ts-nocheck - hand-built messages
// mesh-msg-chunks: the link's SENDER walks arrays and maps in a loop. The bytes are PeerJS's own, so every build
// reads them; what changes is that a long plain list (an object's JSON geometry) no longer overflows the call stack.
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { pack, unpack } from 'peerjs-js-binarypack';
import {
	packFrame,
	decodeFrame,
	createJoiner,
	PIECE_BYTES,
	SafeBinaryConnection,
	setFrameRefusalHandler
} from '../../src/lib/peerCodec.js';
import { validateWireMessage } from '../../src/lib/wireValidate.js';
import { approxSize, LIMITS } from '../../src/lib/wireBudget.js';

const hex = (buffer) => Buffer.from(new Uint8Array(buffer)).toString('hex');

/** a 4-slot indexed sphere with UVs, as the app holds a multi-slot mesh */
function fourSlots(w, h) {
	const geometry = new THREE.BufferGeometry().copy(new THREE.SphereGeometry(1, w, h));
	const n = geometry.index.count;
	const cuts = [0, 3 * Math.floor(n / 12), 3 * Math.floor(n / 6), 3 * Math.floor(n / 4.5), n];
	geometry.clearGroups();
	[2, 0, 3, 1].forEach((slot, k) => geometry.addGroup(cuts[k], cuts[k + 1] - cuts[k], slot));
	return new THREE.Mesh(
		geometry,
		[0xff2020, 0x20ff20, 0x2020ff, 0xffd020].map(
			(c) => new THREE.MeshStandardMaterial({ color: c })
		)
	);
}

describe('packFrame: the same bytes as PeerJS, without a call per element', () => {
	const corpus = [
		null,
		undefined,
		true,
		false,
		0,
		-1,
		-32,
		-33,
		127,
		128,
		255,
		256,
		-129,
		65535,
		65536,
		-32769,
		2 ** 31,
		-(2 ** 31),
		2 ** 32,
		2 ** 40,
		-(2 ** 40),
		0.5,
		-0.1,
		1e-7,
		123456.789,
		'',
		'a',
		'sixteen chars!!!',
		'ünïcödé ✓ 日本',
		'x'.repeat(70000),
		[],
		[1, 'two', null, [3, [4, [5]]]],
		Array.from({ length: 15 }, (_, i) => i),
		Array.from({ length: 16 }, (_, i) => i * 0.25),
		Array.from({ length: 4000 }, (_, i) => (i % 7) - 3), // as long as the reference packer can still walk
		{},
		{ type: 'chat', message: 'hi', id: 'x', nested: { a: [1, 2, { b: undefined }], c: null } },
		Object.fromEntries(Array.from({ length: 16 }, (_, i) => ['k' + i, i])),
		Object.fromEntries(Array.from({ length: 300 }, (_, i) => ['key' + i, { i }])),
		new Uint8Array([1, 2, 3]).buffer,
		new Float32Array([1.5, -2.5, 3.25]),
		new Uint8Array(20000).fill(7),
		{
			type: 'meshgeo',
			uuid: 'u',
			positions: new Float32Array(9).buffer,
			groups: [{ start: 0, count: 3, materialIndex: 1 }]
		}
	];
	it('every kind of value packs byte for byte as PeerJS packs it', () => {
		for (const value of corpus) expect(hex(packFrame(value))).toBe(hex(pack(value)));
	});
	it('a map with a key named hasOwnProperty packs (PeerJS threw on it) and reads back', () => {
		const odd = { hasOwnProperty: 1, toString: 'x', length: 3 };
		expect(() => pack(odd)).toThrow();
		expect(unpack(packFrame(odd))).toEqual(odd);
	});
	it('a class instance and a Date pack as PeerJS packs them; an unsupported value throws the same way', () => {
		class Row {
			constructor() {
				this.a = 1;
				this.b = [2];
			}
		}
		expect(hex(packFrame(new Row()))).toBe(hex(pack(new Row())));
		const when = new Date(0);
		expect(hex(packFrame({ when }))).toBe(hex(pack({ when })));
		expect(() => packFrame({ f: () => 1 })).toThrow(/not yet supported/);
		expect(() => pack({ f: () => 1 })).toThrow(/not yet supported/);
	});
	it('a Blob inside a list keeps the asynchronous path, same bytes, later elements in order', async () => {
		const value = () => ({
			type: 'x',
			items: [
				1,
				new Blob([new Uint8Array([9, 8, 7])]),
				'after',
				{ b: new Blob([new Uint8Array([6])]), tail: [1, 2] }
			],
			end: true
		});
		const mine = packFrame(value());
		expect(mine).toBeInstanceOf(Promise);
		expect(hex(await mine)).toBe(hex(await pack(value())));
	});
	it('counterfactual: PeerJS overflows the stack on a long plain list; packFrame packs it and it decodes whole', () => {
		const long = Array.from({ length: 300000 }, (_, i) => i * 0.5);
		expect(() => pack({ type: 'x', long })).toThrow(/call stack/);
		const blob = packFrame({ type: 'x', long });
		const back = decodeFrame(blob);
		expect(back.long.length).toBe(300000);
		expect(back.long[299999]).toBe(149999.5);
		// PeerJS's own reader (an older build) reads the same bytes
		expect(unpack(blob).long[12345]).toBe(6172.5);
	});
	it('a long list of maps and a map with very many keys pack too (the walk is a loop for both)', () => {
		const rows = Array.from({ length: 120000 }, (_, i) => ({ i }));
		expect(decodeFrame(packFrame({ rows })).rows[119999].i).toBe(119999);
		const wide = Object.fromEntries(Array.from({ length: 120000 }, (_, i) => ['k' + i, i]));
		expect(decodeFrame(packFrame(wide)).k119999).toBe(119999);
	});
	it('nesting still costs stack (it is depth, not length, that is bounded): a 200-deep value packs', () => {
		let deep = [1];
		for (let i = 0; i < 200; i++) deep = [deep];
		expect(hex(packFrame(deep))).toBe(hex(pack(deep)));
	});
});

describe('a multi-slot mesh as an `object` message, at the sizes that never left', () => {
	for (const [name, w, h] of [
		['3k', 60, 48],
		['7.5k', 100, 74],
		['14.6k (just under the 15k-vertex cap)', 140, 103]
	]) {
		it(`${name} vertices: packs, travels in pieces, decodes, passes the validator and the size budget, and loads with its slots`, () => {
			const mesh = fourSlots(w, h);
			const message = { type: 'object', element: mesh.toJSON(), pos: [0, 1, 0] };
			const blob = packFrame(message);
			// in pieces through the receive-side joiner, as a link delivers it
			const joiner = createJoiner();
			const total = Math.ceil(blob.byteLength / PIECE_BYTES);
			let joined = null;
			for (let n = 0, start = 0; start < blob.byteLength; n++, start += PIECE_BYTES) {
				const piece = decodeFrame(
					packFrame({
						__peerData: 1,
						n,
						data: blob.slice(start, Math.min(blob.byteLength, start + PIECE_BYTES)),
						total
					})
				);
				joined = joiner.add(piece) ?? joined;
			}
			expect(joined).toBeTruthy();
			const back = decodeFrame(joined);
			expect(validateWireMessage(back)).toBe(true);
			expect(approxSize(back, LIMITS.objectBytes)).toBeLessThan(LIMITS.objectBytes);
			const loaded = new THREE.ObjectLoader().parse(back.element);
			expect(loaded.geometry.attributes.position.count).toBe(
				mesh.geometry.attributes.position.count
			);
			expect(loaded.geometry.index.count).toBe(mesh.geometry.index.count);
			expect(loaded.geometry.attributes.uv.count).toBe(mesh.geometry.attributes.uv.count);
			expect(loaded.geometry.groups.map((g) => [g.start, g.count, g.materialIndex])).toEqual(
				mesh.geometry.groups.map((g) => [g.start, g.count, g.materialIndex])
			);
			expect(loaded.material.map((m) => m.color.getHex())).toEqual([
				0xff2020, 0x20ff20, 0x2020ff, 0xffd020
			]);
			expect(Array.from(loaded.geometry.index.array.slice(-6))).toEqual(
				Array.from(mesh.geometry.index.array.slice(-6))
			);
		});
	}
	it('counterfactual: PeerJS cannot pack the 14.6k one (its index alone is 85,680 numbers)', () => {
		const mesh = fourSlots(140, 103);
		expect(mesh.geometry.index.count).toBe(85680);
		expect(() => pack({ type: 'object', element: mesh.toJSON() })).toThrow(/call stack/);
	});
});

describe('a message that cannot be encoded', () => {
	it('is reported as send-encode and skipped: the send does not throw, and the next message still goes', () => {
		const seen = [];
		setFrameRefusalHandler((peer, reason) => seen.push(peer + ':' + reason));
		const sent = [];
		const link = {
			peer: 'p1',
			_refuse: SafeBinaryConnection.prototype._refuse,
			_bufferedSend: (b) => sent.push(b.byteLength),
			_sendPieces: () => sent.push('pieces')
		};
		expect(() =>
			SafeBinaryConnection.prototype._send.call(link, { type: 'x', f: () => 1 }, false)
		).not.toThrow();
		expect(seen).toEqual(['p1:send-encode']);
		expect(sent).toEqual([]);
		SafeBinaryConnection.prototype._send.call(link, { type: 'ok' }, false);
		expect(sent.length).toBe(1);
		setFrameRefusalHandler(() => {});
	});
});
