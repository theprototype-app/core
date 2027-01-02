// Decode an audio file to 16 kHz mono float (ffmpeg, no sound played) and give its 20 ms frame levels.
import { execFileSync } from 'node:child_process';
import { frameLevels, DEFAULTS } from '../lab/detector.js';

export const RATE = 16000;

export function decode(file, rate = RATE) {
	const buf = execFileSync('ffmpeg', ['-nostdin', '-loglevel', 'error', '-i', file, '-ac', '1', '-ar', String(rate), '-f', 'f32le', '-'], {
		maxBuffer: 1 << 30
	});
	return new Float32Array(buf.buffer, buf.byteOffset, buf.byteLength / 4);
}

export function levelsOf(file, frameMs = DEFAULTS.frameMs) {
	return frameLevels(decode(file), RATE, frameMs).map((d) => Math.round(d * 10) / 10);
}

if (import.meta.url === `file://${process.argv[1]}`) {
	const file = process.argv[2];
	if (!file) {
		console.error('usage: node tools/levels.mjs <audio file>');
		process.exit(2);
	}
	console.log(JSON.stringify(levelsOf(file)));
}
