// Pre-hour file run (BRIEF section 9, Phase 0): the level detector over the fw-handsfree clips.
// Files only: ffmpeg decodes, nothing is played, no microphone. Writes out/file-run.json and prints a short table.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { levelsOf } from './levels.mjs';
import { LevelDetector, Segmenter, DEFAULTS } from '../lab/detector.js';

const W = process.env.HF_WORK;
if (!W) {
	console.error('Set HF_WORK to the folder of recorded clips (see README.md)');
	process.exit(2);
}
const items = JSON.parse(readFileSync(`${W}/turn/items.json`, 'utf8'));
const meta = JSON.parse(readFileSync(`${W}/sess/meta.json`, 'utf8'));

function segs(levels, p, gain = 0) {
	const d = new LevelDetector(p);
	const s = new Segmenter(p);
	const ev = [];
	levels.forEach((db, i) => ev.push(...s.feed(d.step(db + gain).voice, i * p.frameMs)));
	// close a turn still open at the end of the clip
	for (let i = 0; i < 100; i++) ev.push(...s.feed(false, (levels.length + i) * p.frameMs));
	return ev;
}

// ---- A. turn clips: is a finished utterance one turn? ----
const VARIANTS = [];
for (const voiceDb of [9, 12, 15]) for (const absMinDbfs of [-50, -60]) for (const silenceMs of [700, 1200]) VARIANTS.push({ voiceDb, absMinDbfs, silenceMs });
const GAINS = [0, 20]; // 20 dB: a stand-in for browser AGC on these quiet studio clips
// 1 s of room before each clip (the microphone is open before the person speaks): the clip's own 5th-percentile level,
// clamped to -100..-55 dBFS. Without it a clip that starts on its first syllable gives the detector no floor.
const lead = (lv) => {
	const s = [...lv].sort((a, b) => a - b);
	const room = Math.min(-55, Math.max(-100, s[Math.floor(s.length * 0.05)]));
	return [...Array(50).fill(room), ...lv];
};
const clips = items.filter((x) => x.label === 'eot').map((x) => ({ ...x, levels: lead(levelsOf(`${W}/turn/${x.wav}`)) }));
const turnRows = [];
for (const v of VARIANTS)
	for (const gain of GAINS) {
		const p = { ...DEFAULTS, ...v };
		let missed = 0;
		let split = 0;
		let one = 0;
		const missedBy = {};
		for (const c of clips) {
			const n = segs(c.levels, p, gain).filter((e) => e.type === 'end').length;
			if (n === 0) {
				missed++;
				missedBy[c.set] = (missedBy[c.set] || 0) + 1;
			}
			else if (n === 1) one++;
			else split++;
		}
		turnRows.push({ ...v, gain, clips: clips.length, one, split, missed, missedBy });
	}

// ---- B. simulated sessions without playback: interruptions found, false starts ----
const sessRows = [];
const quiet = meta.filter((m) => !m.playback);
const qLevels = quiet.map((m) => ({ m, levels: levelsOf(`${W}/sess/${m.id}_mic.wav`) }));
for (const voiceDb of [9, 12, 15])
	for (const startMs of [DEFAULTS.startMs, DEFAULTS.bargeMs]) {
		const p = { ...DEFAULTS, voiceDb, startMs };
		let found = 0;
		let events = 0;
		let falseStarts = 0;
		let minutes = 0;
		const delays = [];
		for (const { m, levels } of qLevels) {
			minutes += (levels.length * p.frameMs) / 60000;
			const starts = segs(levels, p).filter((e) => e.type === 'start');
			const used = new Set();
			for (const e of m.events) {
				events++;
				const hit = starts.find((s) => s.onset >= e.t0 * 1000 - 100 && s.onset <= e.t1 * 1000 + 300 && !used.has(s));
				if (hit) {
					found++;
					used.add(hit);
					delays.push(hit.t - hit.onset);
				}
			}
			falseStarts += starts.filter((s) => !used.has(s)).length;
		}
		sessRows.push({ voiceDb, startMs, sessions: qLevels.length, events, found, falseStarts, falseStartsPerMin: Math.round((falseStarts / minutes) * 100) / 100 });
	}

mkdirSync('out', { recursive: true });
writeFileSync('out/file-run.json', JSON.stringify({ at: new Date().toISOString(), work: W, turnRows, sessRows }, null, 1) + '\n');
console.log('A. finished utterances (eot clips): one turn / split / missed');
for (const r of turnRows) console.log(`  db+${r.voiceDb} abs${r.absMinDbfs} sil${r.silenceMs} gain${r.gain}: ${r.one}/${r.split}/${r.missed} of ${r.clips} ${JSON.stringify(r.missedBy)}`);
console.log('B. sessions without playback: interruptions found, false starts');
for (const r of sessRows) console.log(`  db+${r.voiceDb} start${r.startMs}: ${r.found}/${r.events} found, ${r.falseStarts} false (${r.falseStartsPerMin}/min)`);
