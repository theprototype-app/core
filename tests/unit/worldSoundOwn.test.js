// World sounds: a thing's own sound. What is kept of a file, what takes a place in the table, and when it is emptied.
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { OWN_BYTES, OWN_FILES, OWN_SECONDS, ownSounds, playedPart } from '../../src/lib/worldSound/ownSounds.js';
import { cleanTag } from '../../src/lib/worldSound/surfaces.js';

/** as much of an AudioBuffer as is used */
const make = (/** @type {number} */ channels, /** @type {number} */ length, /** @type {number} */ rate) => {
	const data = Array.from({ length: channels }, () => new Float32Array(length));
	return /** @type {any} */ ({ numberOfChannels: channels, length, sampleRate: rate, duration: length / rate, getChannelData: (/** @type {number} */ c) => data[c] });
};
const settle = () => new Promise((r) => setTimeout(r, 0));

/** @param {Record<string, any>} files hash -> {kind, size, seconds, decoded} */
function table(files) {
	const t = { now: 0 };
	const ask = vi.fn();
	const decode = vi.fn(async (/** @type {any} */ bytes) => {
		if (!bytes.decoded) throw new Error('not a sound');
		return bytes.decoded;
	});
	const own = ownSounds({
		item: (hash) => (files[hash] ? { id: hash, kind: 'audio', size: 1000, ...files[hash] } : null),
		blob: async (id) => /** @type {any} */ (files[id].gone ? null : { size: files[id].real ?? files[id].size ?? 1000, seconds: files[id].seconds ?? 1, arrayBuffer: async () => files[id] }),
		ask,
		seconds: async (blob) => /** @type {any} */ (blob).seconds,
		decode,
		make,
		now: () => t.now
	});
	return { own, ask, decode, t };
}
const second = () => {
	const b = make(1, 8000, 8000);
	b.getChannelData(0).fill(0.5);
	return b;
};

describe('the part that is kept', () => {
	it('is 1.5 s of a long quiet file, on two channels at most, and shares no memory with it', () => {
		const long = make(6, 8000 * 600, 8000);
		long.getChannelData(1)[5] = 0.25;
		const part = playedPart(long, make);
		expect(part.duration).toBe(OWN_SECONDS);
		expect(part.numberOfChannels).toBe(2);
		expect(part.getChannelData(1)[5]).toBe(0.25);
		expect(part.getChannelData(0).buffer.byteLength).toBe(8000 * OWN_SECONDS * 4);
	});
	it('starts where the sound starts, and a short file stays whole', () => {
		const b = make(1, 8000, 8000);
		b.getChannelData(0).fill(0.5, 4000);
		const part = playedPart(b, make);
		expect(part.length).toBe(4000 + 24);
		expect(part.getChannelData(0)[24]).toBe(0.5);
		expect(playedPart(second(), make).length).toBe(8000);
	});
});

describe('the table', () => {
	it('reads a file once and then has it', async () => {
		const { own, decode } = table({ a: { decoded: second() } });
		expect(own.get('a')).toBe(null);
		expect(own.get('a')).toBe(null);
		await settle();
		expect(own.get('a')?.duration).toBe(1);
		expect(decode).toHaveBeenCalledTimes(1);
	});
	it('does not unpack what is too big, too long, of unknown length or not a sound', async () => {
		const { own, decode } = table({
			big: { size: OWN_BYTES + 1 }, lies: { size: 10, real: OWN_BYTES + 1 }, long: { seconds: 11 }, unknown: { seconds: NaN }, picture: { kind: 'image' }
		});
		for (const hash of ['big', 'lies', 'long', 'unknown', 'picture']) {
			own.get(hash);
			await settle();
			expect(own.get(hash)).toBe(null);
		}
		expect(decode).not.toHaveBeenCalled();
	});
	it('gives no place to a file that is missing or refused, and has no more than its places', async () => {
		/** @type {Record<string, any>} */
		const files = {};
		for (let i = 0; i < 40; i++) files['bad' + i] = { decoded: null };
		for (let i = 0; i < OWN_FILES + 1; i++) files['good' + i] = { decoded: second() };
		const { own } = table(files);
		for (let i = 0; i < 500; i++) own.get('missing' + i);
		for (let i = 0; i < 40; i++) {
			own.get('bad' + i);
			await settle();
		}
		for (let i = 0; i < OWN_FILES + 1; i++) {
			own.get('good' + i);
			await settle();
		}
		expect(own.get('good0')).not.toBe(null);
		expect(own.get('good' + (OWN_FILES - 1))).not.toBe(null);
		expect(own.get('good' + OWN_FILES)).toBe(null);
		expect(own.debug().waits).toBeLessThanOrEqual(200);
	});
	it('asks for a missing file less and less often, and reads it as soon as it is here', async () => {
		/** @type {Record<string, any>} */
		const files = {};
		const { own, ask, t } = table(files);
		for (; t.now < 600000; t.now += 500) own.get('late');
		expect(ask.mock.calls.length).toBeLessThan(16);
		files.late = { decoded: second() };
		own.get('late');
		await settle();
		expect(own.get('late')).not.toBe(null);
	});
	it('reads one file at a time, and tries again later when the bytes cannot be read', async () => {
		/** @type {Record<string, any>} */
		const files = { a: { gone: true }, b: { decoded: second() } };
		const { own, decode, t } = table(files);
		own.get('a');
		own.get('b');
		await settle();
		expect(decode).not.toHaveBeenCalled();
		files.a = { decoded: second() };
		own.get('a');
		await settle();
		expect(own.get('a')).toBe(null);
		t.now = 5001;
		own.get('a');
		await settle();
		expect(own.get('a')).not.toBe(null);
	});
	it('is empty again with another scene, also when a file was being read', async () => {
		const { own } = table({ a: { decoded: second() }, b: { decoded: second() }, bad: {} });
		for (const hash of ['a', 'bad']) {
			own.get(hash);
			await settle();
		}
		own.get('b');
		own.clear();
		await settle();
		expect(own.debug()).toEqual({ ready: 0, waits: 0, seconds: [] });
	});
	it('is emptied by the scene clear', () => {
		expect(readFileSync(new URL('../../src/lib/worldSound/runtime.js', import.meta.url), 'utf8')).toContain('sceneClearHandlers.push(own.clear);');
	});
});

describe('a tag from somebody else', () => {
	it('is stored with only what this version knows, in range, and without what is usual anyway', () => {
		const hash = 'a'.repeat(64);
		expect(cleanTag({ type: 'wood', more: 'x'.repeat(5000), steps: { hash, name: 'knock', extra: [1, 2] } })).toEqual({ type: 'wood', steps: { hash, name: 'knock' } });
		expect(cleanTag({ volume: 50, pitch: -99, soft: -1, walks: true, version: 'lava' })).toEqual({ volume: 2, pitch: -12 });
		for (const none of [{ type: 'lava', x: 1 }, null, 'wood', { volume: 1, pitch: 0 }, { volume: NaN }, { walks: 'no' }]) expect(cleanTag(none)).toBe(null);
	});
});
