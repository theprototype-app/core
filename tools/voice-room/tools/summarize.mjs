// Turns the owner's downloaded hf-room-*.json files into the markdown tables of PHASE0-RESULTS.md.
//   node tools/summarize.mjs results/*.json > results/tables.md
import { readFileSync } from 'node:fs';
import { median, maxOf } from '../lab/detector.js';

const files = process.argv.slice(2);
if (!files.length) {
	console.error('usage: node tools/summarize.mjs <hf-room-*.json ...>');
	process.exit(2);
}
const rows = { echo: [], synth: [], room: [], talk: [], barge: [] };
const ticks = [];
for (const f of files) {
	const R = JSON.parse(readFileSync(f, 'utf8'));
	for (const r of R.runs) (rows[r.kind] ||= []).push({ ...r, file: f });
	for (const [k, v] of Object.entries(R.ticks || {})) ticks.push(`${R.setup?.device || f}: ${k} = ${v}`);
	if (R.notes) ticks.push(`${R.setup?.device || f} notes: ${R.notes.replace(/\s+/g, ' ')}`);
}
const dev = (r) => `${r.setup.device || '?'} / ${r.setup.output}`;
const groups = (list) => Object.entries(Object.groupBy(list, dev));
const ms = (x) => (x === null || x === undefined ? '-' : String(x));
const lat = (r) => (r.mic?.outputLatency ? Math.round(r.mic.outputLatency * 1000) : '-');

console.log('### Echo and tail (page audio)\n\n| Device / output | Runs | Tail worst ms | Echo peak dB | Heard as voice | outputLatency ms | Suggested guard ms |\n|---|---|---|---|---|---|---|');
for (const [k, l] of groups(rows.echo))
	console.log(`| ${k} | ${l.length} | ${ms(maxOf(l.map((r) => r.tailMaxMs)))} | ${ms(maxOf(l.map((r) => r.echoPeakMaxDb)))} | ${Math.round(100 * (maxOf(l.map((r) => r.voiceFracMax)) || 0))} % | ${lat(l[0])} | ${ms(maxOf(l.map((r) => r.suggestedTailGuardMs)))} |`);

console.log('\n### System voice (speechSynthesis) vs page audio\n\n| Device / output | Echo peak dB (system) | Echo peak dB (page) | Heard as voice | End event missing |\n|---|---|---|---|---|');
for (const [k, l] of groups(rows.synth.filter((r) => r.supported)))
	console.log(`| ${k} | ${ms(maxOf(l.map((r) => r.echoPeakDb)))} | ${ms(maxOf(l.map((r) => r.pageEchoPeakDb)))} | ${Math.round(100 * (maxOf(l.map((r) => r.voiceFrac)) || 0))} % | ${l.filter((r) => !r.endFired).length} of ${l.length} |`);

console.log('\n### Quiet room\n\n| Device | TV | Seconds | False starts | Room dB |\n|---|---|---|---|---|');
for (const r of rows.room) console.log(`| ${dev(r)} | ${r.setup.tv ? 'on' : 'off'} | ${r.seconds} | ${r.starts} | ${r.floorMedDb} |`);

console.log('\n### Talk (half-duplex)\n\n| Device / output | Turns | Felt right | Cut me off | Too slow | Heard itself | Began < 1.5 s after reopen | Dropped | Voice dB (median / lowest) | Hanging 1200 used |\n|---|---|---|---|---|---|---|---|---|---|');
for (const [k, l] of groups(rows.talk)) {
	const t = l.flatMap((r) => r.turns);
	const c = (v) => t.filter((x) => x.tick === v).length;
	const v = t.map((x) => x.voiceMedDb).filter(Number.isFinite);
	console.log(`| ${k} | ${t.length} | ${c('right')} | ${c('cut')} | ${c('slow')} | ${c('self')} | ${t.filter((x) => x.soonAfterOpen).length} | ${l.reduce((a, r) => a + r.dropped.length, 0)} | ${ms(median(v))} / ${v.length ? Math.min(...v) : '-'} | ${t.filter((x) => x.silenceMs > 700).length} |`);
}

console.log('\n### Voice interruption (headphones switch)\n\n| Device / output | Stops ticked "I spoke" | Delay median ms | Delay worst ms | Ticked "I did not speak" | Silent minutes | False stops / min |\n|---|---|---|---|---|---|---|');
for (const [k, l] of groups(rows.barge)) {
	const live = l.filter((r) => !r.quiet).flatMap((r) => r.stops);
	const spoke = live.filter((x) => x.tick !== 'false');
	const q = l.filter((r) => r.quiet);
	const qm = q.reduce((a, r) => a + r.playedMs, 0) / 60000;
	const qs = q.reduce((a, r) => a + r.stops.length, 0);
	console.log(`| ${k} | ${spoke.length} | ${ms(median(spoke.map((x) => x.delayMs)))} | ${ms(maxOf(spoke.map((x) => x.delayMs)))} | ${live.length - spoke.length} | ${qm.toFixed(1)} | ${qm ? (qs / qm).toFixed(1) : '-'} |`);
}

console.log('\n### Ticks and notes\n');
for (const t of ticks) console.log(`- ${t}`);
