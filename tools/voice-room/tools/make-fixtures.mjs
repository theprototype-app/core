// Writes test/fixtures/*.json: 20 ms frame levels of real clips from fw-handsfree (files only, no sound).
import { writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { frameLevels } from '../lab/detector.js';
import { RATE } from './levels.mjs';
const W = process.env.HF_WORK;
if (!W) {
	console.error('Set HF_WORK to the folder of recorded clips (see README.md)');
	process.exit(2);
}
function slice(file, ss, t) {
	const args = ['-nostdin', '-loglevel', 'error', '-ss', String(ss), '-t', String(t), '-i', file, '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'];
	const b = execFileSync('ffmpeg', args, { maxBuffer: 1 << 28 });
	return frameLevels(new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4), RATE).map((d) => Math.round(d * 10) / 10);
}
const F = [
	{ name: 'human-en-eot', src: 'turn/human/en_000_full.wav', ss: 0, t: 30, note: 'one finished English sentence, real speaker (FLEURS), quiet room' },
	{ name: 'quiet-session', src: 'sess/quiet_00_mic.wav', ss: 6, t: 8, note: 'simulated session, no playback; meta event window 8.465-10.965 s of the session; the voice itself is at about 4.24-4.96 s here', voice: [4220, 4980] },
	{ name: 'echo-session', src: 'sess/e+0_00_mic.wav', ss: 4, t: 8, note: 'raw microphone (no canceller), assistant echo at 0 dB SER; person speaks at 6.019-8.518 s of the session (2.019-4.518 s here)', voice: [2019, 4518] }
];
for (const f of F) {
	const levels = slice(`${W}/${f.src}`, f.ss, f.t);
	writeFileSync(`test/fixtures/${f.name}.json`, JSON.stringify({ src: f.src, ss: f.ss, note: f.note, voiceMs: f.voice || null, frameMs: 20, levels }) + '\n');
	console.log(f.name, levels.length);
}
