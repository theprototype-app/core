// WORLD SOUNDS, a thing's own sound (userData.surface.sound: a library file by content hash). Only the part a step or hit plays is
// kept, one file is read at a time, and the table starts empty with every scene. What it needs is handed in, so a unit test runs it.

/** the file may be this big, bytes; more is not a step */
export const OWN_BYTES = 1024 * 1024;
/** and this long, seconds */
export const OWN_LONGEST = 10;
/** so much of it is played, seconds */
export const OWN_SECONDS = 1.5;
/** so many are kept in one scene */
export const OWN_FILES = 24;
/** so many files that are not here, or are no use, are remembered */
const OWN_WAITS = 200;
const ASK_FIRST = 2000;
const ASK_LAST = 60000;

/**
 * The part that is played, as a small buffer of its own. A file often opens with silence, and a step may not wait for it.
 * @param {AudioBuffer} b the whole file @param {(channels: number, length: number, rate: number) => AudioBuffer} make @returns {AudioBuffer}
 */
export function playedPart(b, make) {
	const d = b.getChannelData(0);
	const end = Math.min(d.length, b.sampleRate);
	let i = 0;
	while (i < end && Math.abs(d[i]) < 0.02) i++;
	const from = i < end ? Math.max(0, i - Math.round(b.sampleRate * 0.003)) : 0;
	const length = Math.max(1, Math.min(d.length - from, Math.ceil(b.sampleRate * OWN_SECONDS)));
	const part = make(Math.min(2, b.numberOfChannels), length, b.sampleRate);
	for (let c = 0; c < part.numberOfChannels; c++) part.getChannelData(c).set(b.getChannelData(c).subarray(from, from + length));
	return part;
}

/** how long a sound file is, read without unpacking it; NaN = it does not say @param {Blob} blob @returns {Promise<number>} seconds */
export function secondsOf(blob) {
	return new Promise((resolve) => {
		const url = URL.createObjectURL(blob);
		const el = document.createElement('audio');
		const done = (/** @type {number} */ s) => {
			clearTimeout(timer);
			el.onloadedmetadata = el.ondurationchange = el.onerror = null;
			el.removeAttribute('src');
			el.load();
			URL.revokeObjectURL(url);
			resolve(s);
		};
		const timer = setTimeout(() => done(NaN), 5000);
		el.preload = 'metadata';
		el.onerror = () => done(NaN);
		el.onloadedmetadata = () => {
			if (Number.isFinite(el.duration)) return done(el.duration);
			// a recording made in a browser carries no length: going to its end finds it
			el.ondurationchange = () => Number.isFinite(el.duration) && done(el.duration);
			el.currentTime = 1e7;
		};
		el.src = url;
	});
}

/**
 * @param {{item: (hash: string) => any, blob: (id: any) => Promise<Blob | null | undefined>, ask: (hash: string) => any, seconds: (blob: Blob) => Promise<number>,
 *   decode: (bytes: ArrayBuffer) => Promise<AudioBuffer>, make: (channels: number, length: number, rate: number) => AudioBuffer, now: () => number}} io
 */
export function ownSounds(io) {
	/** ready to play @type {Map<string, AudioBuffer>} */
	let ready = new Map();
	/** not here yet, or (`here`) here and no use, for now or for good: these take no place in the table @type {Map<string, {next: number, pause: number, here: boolean}>} */
	let waits = new Map();
	let reading = false;

	/** @param {Map<string, {next: number, pause: number, here: boolean}>} list @param {string} hash @param {number} next @param {number} [pause] 0 = the file is here */
	function wait(list, hash, next, pause = 0) {
		list.delete(hash);
		list.set(hash, { next, pause, here: !pause });
		if (list.size > OWN_WAITS) list.delete(/** @type {string} */ (list.keys().next().value));
	}
	/** @param {any} item @returns {Promise<AudioBuffer | null>} null = no use; throws when there are no bytes */
	async function read(item) {
		const blob = await io.blob(item.id);
		if (!blob) throw new Error('not here');
		if (!(blob.size <= OWN_BYTES) || !((await io.seconds(blob)) <= OWN_LONGEST)) return null;
		const bytes = await blob.arrayBuffer();
		try {
			return playedPart(await io.decode(bytes), io.make);
		} catch {
			return null; // not a sound this browser knows
		}
	}

	return {
		/** the sound, or null for now: the kit speaks until it is here @param {string} hash @returns {AudioBuffer | null} */
		get(hash) {
			const have = ready.get(hash);
			if (have) return have;
			const w = waits.get(hash);
			const now = io.now();
			if (w?.here && now < w.next) return null;
			const item = io.item(hash);
			if (!item) {
				if (w && now < w.next) return null;
				const pause = Math.min(ASK_LAST, (w?.pause ?? 0) * 2 || ASK_FIRST);
				wait(waits, hash, now + pause, pause);
				io.ask(hash);
				return null;
			}
			if (item.kind !== 'audio' || !(item.size <= OWN_BYTES)) wait(waits, hash, Infinity);
			else if (!reading && ready.size < OWN_FILES) {
				reading = true;
				// a scene that went away meanwhile keeps its own two lists
				const [into, no] = [ready, waits];
				void read(item)
					.then(
						(b) => {
							no.delete(hash);
							if (b) into.set(hash, b);
							else wait(no, hash, Infinity);
						},
						() => wait(no, hash, io.now() + 5000) // its bytes are not readable now
					)
					.finally(() => (reading = false));
			}
			return null;
		},
		/** another scene */
		clear() {
			ready = new Map();
			waits = new Map();
		},
		debug: () => ({ ready: ready.size, waits: waits.size, seconds: [...ready.values()].map((b) => b.duration) })
	};
}
