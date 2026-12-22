// Roadmap 107 part 2, row R1 (lane 107b-perf) — `perf_recording`, the connector's inspect {action: "record"}: Profiler
// recordings in the person's OWN tab. Rides uiStateTool.js's chunk (statically imported there: no new build file);
// the recorder and the Profiler's model are reached the way the Profiler reaches them. The pure rules: perfRecordCore.js.
//
//   start {mode, seconds, name, wait}   a Profiler recording on this device (detailed = per-object costs, default 10 s)
//   stop                                stops the running one and saves it (as the Profiler's Stop)
//   status / list                       what runs, the saved recordings (and .tpprof files kept in the Library)
//   read {recording}                    one recording in words: frame time by its own device's limits, stalls, the
//                                       slowest objects, materials, shadow casters, CPU phases
//   compare {a, b}                      two recordings (the Profiler's Compare): faster / slower and what changed
//   rename {recording, name}            the Profiler's rename
//   keep {recording, name}              a `<name>.tpprof` in the person's Library, NOT shared (sharing stays theirs)
//
// SAFETY (claude:9, R1): a recording is a fact about one device. Nothing here is sent, nothing reads or starts a
// recording on another peer (the Live view's watchPeer is not reachable from here), no Settings page is opened.
// Every start shows the person a line in their tab with Stop, and the Profiler's own Recording pill shows it.

import { get } from 'svelte/store';
import { showToastById, dismissToastById } from '../../stores/appStore.js';
import { whileAsking } from '../askWait.js';
import { ownerOf } from '../agent/confirmCore.js';
import {
	cleanRecName,
	recordSeconds,
	recordRateVerdict,
	profileOfMeta,
	matchRecording,
	rowWords,
	readWords,
	compareWords,
	fileNameOf
} from './perfRecordCore.js';

const LINE_ID = 'perf-record-line';
/** the longest a start {wait: true} holds the call, seconds (a confirm wait's own cap is 60) */
const WAIT_MAX = 30;

/** 107b-int-3: when this tab's tool recordings started (the 6-in-10-minutes rule) @type {number[]} */
let starts = [];
/** the recording THIS tool started (so stop / the answer can say who started what) @type {{id: string, name: string, mode: string, seconds: number | null, timer?: any} | null} */
let mine = null;

const rec = () => import('$lib/perf/recorder.js');
const model = () => import('$lib/perf/profilerModel.js');

/** the .tpprof files in the person's Library (kept recordings) */
async function libraryFiles() {
	try {
		const ex = await import('$lib/explorer.js');
		return /** @type {any[]} */ (get(ex.explorerItems) ?? [])
			.filter((i) => /\.tpprof$/i.test(String(i?.name ?? '')))
			.map((i) => ({ id: i.id, name: String(i.name), hash: i.hash }));
	} catch {
		return [];
	}
}

/** a recording reference -> its whole document @param {unknown} ref */
async function docOf(ref) {
	const r = await rec();
	const rows = /** @type {any[]} */ (await r.listRecordings());
	const m = /** @type {any} */ (matchRecording(rows, ref, await libraryFiles()));
	if (m.error) return { error: m.error };
	if (m.row) {
		const doc = await r.getRecording(m.row.id);
		if (!doc) return { error: 'the recording "' + m.row.name + '" could not be read on this device' };
		return { doc, name: String(m.row.name), id: m.row.id, source: 'Profiler' };
	}
	const ex = await import('$lib/explorer.js');
	const blob = await ex.itemBlob(m.file.id);
	if (!blob) return { error: 'the Library file "' + m.file.name + '" has no bytes on this device yet' };
	const { decodeTpprof } = await import('$lib/perf/tpprof.js');
	try {
		const doc = decodeTpprof(new Uint8Array(await blob.arrayBuffer()));
		return { doc, name: String(doc.meta?.name || m.file.name), file: m.file.name, source: 'Library file ' + m.file.name };
	} catch (e) {
		return { error: 'the Library file "' + m.file.name + '" is not a recording this version can read: ' + String(/** @type {any} */ (e)?.message ?? e).slice(0, 120) };
	}
}

/** the frame limits of a profile, from the table Statistics uses (sceneBudget BUDGETS 'frameP95') @param {'vr' | 'phone' | 'desktop'} profile */
async function frameLimits(profile) {
	const sb = await import('$lib/sceneBudget.js');
	const b = /** @type {any} */ (sb.budgetFor('frameP95'));
	const pair = b?.[profile] ?? (profile === 'phone' ? b?.vr : null) ?? b?.desktop ?? [20, 33];
	return { green: Number(pair[0]), amber: Number(pair[1]) };
}

/** @param {any} doc @param {string} [source] */
async function wordsOf(doc, source) {
	const m = await model();
	const details = m.selectionDetails(doc, null);
	const caps = Array.isArray(doc.captures) ? doc.captures : [];
	const rank = caps.length ? m.rankings(m.mergeCaptures(caps), 12) : null;
	const profile = profileOfMeta(doc.meta);
	return readWords(doc, { details, rank, limits: await frameLimits(profile), profile, source });
}

/** what runs now @param {any} r the recorder */
function runningOf(r) {
	const info = /** @type {any} */ (r.recordingInfo());
	if (!info) return null;
	const byTool = !!mine && mine.id === info.id;
	return {
		id: info.id,
		mode: info.mode,
		frames: info.frames,
		seconds: Math.round((Date.now() - info.startedAt) / 100) / 10,
		startedBy: byTool ? 'you' : 'person',
		...(byTool && mine?.name ? { name: mine.name } : {}),
		...(byTool && mine?.seconds ? { stopsAfterSeconds: mine.seconds } : {})
	};
}

/** @param {any} args @param {string} by @param {string} [owner] whose call it is (askWait.js) */
async function start(args, by, owner) {
	const r = await rec();
	const running = runningOf(r);
	if (running)
		return running.startedBy === 'person'
			? { error: 'the person is recording in the Profiler right now (' + running.seconds + ' s so far): wait for it, or ask them to stop it', running }
			: { already: true, running, note: 'one recording at a time: perf_recording {do: "stop"} ends it' };
	// 107b-int-3: never in a hidden tab (its frames say nothing about the device, and the person cannot see the line)
	if (typeof document !== 'undefined' && document.visibilityState === 'hidden')
		return { error: 'the theprototype tab is in the background, so nothing would be measured: ask the person to bring it to the front, then start again', hidden: true };
	const verdict = recordRateVerdict(starts, Date.now());
	if (!verdict.ok) return { error: 'at most 6 recordings in 10 minutes: try again in ' + verdict.retryInSeconds + ' s, or read the ones already made', retryInSeconds: verdict.retryInSeconds };
	const mode = String(args.mode ?? 'detailed') === 'light' ? 'light' : 'detailed';
	const seconds = recordSeconds(args.seconds, mode);
	const name = cleanRecName(args.name) || undefined;
	const id = r.startRecording({ mode, quiet: true, ...(name ? { name } : {}), durationMs: mode === 'detailed' ? /** @type {number} */ (seconds) * 1000 : 0 });
	const info = /** @type {any} */ (r.recordingInfo());
	mine = { id, name: name ?? '', mode, seconds };
	starts = [...starts.filter((t) => Date.now() - t < 10 * 60 * 1000), Date.now()];
	// a light recording with a length: the recorder only times detailed ones, so the tool stops it
	if (mode === 'light' && seconds) mine.timer = setTimeout(() => void stopMine(id), seconds * 1000);
	// the line goes when the recording ends, however it ends (its own length, the Profiler's Stop, the line's Stop)
	const unsub = r.perfState.subscribe((st) => {
		if (/** @type {any} */ (st)?.recording?.id === id) return;
		queueMicrotask(() => unsub?.());
		if (mine?.id === id) {
			clearTimeout(mine.timer);
			mine = null;
		}
		dismissToastById(LINE_ID);
	});
	showToastById(LINE_ID, by + ' is recording ' + (seconds ? seconds + ' s of ' : '') + "this device's frames (" + mode + ', Profiler). Nothing leaves this device.', [
		{ label: 'Stop', action: () => void stopMine(id) }
	]);
	const answer = {
		started: true,
		id,
		name: name ?? null,
		mode,
		seconds,
		...(info?.startedAt ? { startedAt: new Date(info.startedAt).toISOString().slice(11, 19) } : {}),
		note: seconds
			? 'It stops itself after ' + seconds + ' s and is saved in the Profiler; then perf_recording {do: "read"} says what was slow.'
			: 'A light recording runs until perf_recording {do: "stop"} (at most 10 minutes).'
	};
	// wait: seconds (the other tools' shape) or true; the call holds only when the recording ends inside it
	const waitS = args.wait === true ? WAIT_MAX : Math.min(WAIT_MAX, Number(args.wait) || 0);
	if (waitS > 0 && seconds && seconds <= waitS) {
		const done = await whileAsking(() => waitFor(id, seconds * 1000 + 4000), ownerOf(owner));
		if (done) return { ...answer, finished: true, recording: await wordsFor(id) };
		return { ...answer, finished: false, note: 'still running: read it in a moment' };
	}
	return answer;
}

/** resolves true once the recording `id` is no longer running (saved) @param {string} id @param {number} ms */
async function waitFor(id, ms) {
	const r = await rec();
	const until = Date.now() + ms;
	while (Date.now() < until) {
		const info = /** @type {any} */ (r.recordingInfo());
		if (!info || info.id !== id) {
			// the save is a promise the recorder awaits: give the index a moment to carry the row
			for (let i = 0; i < 20; i++) {
				const rows = /** @type {any[]} */ (await r.listRecordings());
				if (rows.some((x) => x.id === id)) return true;
				await new Promise((res) => setTimeout(res, 100));
			}
			return true;
		}
		await new Promise((res) => setTimeout(res, 200));
	}
	return false;
}

/** @param {string} id */
async function wordsFor(id) {
	const r = await rec();
	const doc = await r.getRecording(id);
	return doc ? wordsOf(doc, 'Profiler') : null;
}

/** the tool's own recording stopped (the line's Stop, a light timer) @param {string} id */
async function stopMine(id) {
	const r = await rec();
	const info = /** @type {any} */ (r.recordingInfo());
	if (info?.id === id) await r.stopRecording();
	if (mine?.id === id) {
		clearTimeout(mine.timer);
		mine = null;
	}
	dismissToastById(LINE_ID);
}

async function stop() {
	const r = await rec();
	const running = runningOf(r);
	if (!running) {
		dismissToastById(LINE_ID);
		return { stopped: false, note: 'nothing is recording' };
	}
	if (mine) clearTimeout(mine.timer);
	const id = await r.stopRecording();
	mine = null;
	dismissToastById(LINE_ID);
	const rows = /** @type {any[]} */ (await r.listRecordings());
	const row = rows.find((x) => x.id === id);
	return { stopped: true, startedBy: running.startedBy, ...(row ? { saved: rowWords(row) } : { id }), note: 'perf_recording {do: "read"} says what was slow' };
}

async function status() {
	const r = await rec();
	const rows = /** @type {any[]} */ (await r.listRecordings());
	return {
		recording: runningOf(r),
		saved: rows.length,
		...(rows[0] ? { newest: rowWords(rows[0]) } : {}),
		note: 'Recordings stay on this device (the Profiler keeps 40; pinned ones and kept Library files stay).'
	};
}

async function list() {
	const r = await rec();
	const rows = /** @type {any[]} */ (await r.listRecordings());
	const files = await libraryFiles();
	return {
		recording: runningOf(r),
		recordings: rows.slice(0, 20).map(rowWords),
		...(rows.length > 20 ? { more: rows.length - 20 } : {}),
		...(files.length ? { libraryFiles: files.slice(0, 20).map((f) => f.name) } : {})
	};
}

/** @param {any} args */
async function read(args) {
	const got = /** @type {any} */ (await docOf(args.recording ?? args.name ?? 'latest'));
	if (got.error) return { error: got.error };
	return { ...(got.id ? { id: got.id } : {}), ...(await wordsOf(got.doc, got.source)), note: "Read on this device only; the person's screen did not change." };
}

/** @param {any} args */
async function compare(args) {
	const r = await rec();
	const rows = /** @type {any[]} */ (await r.listRecordings());
	// default: the newest two (A = the older one, the baseline)
	const aRef = args.a ?? (rows[1] ? rows[1].id : null);
	const bRef = args.b ?? (rows[0] ? rows[0].id : null);
	if (!aRef || !bRef) return { error: 'compare needs two recordings: a and b (names or ids), or two saved ones' };
	const a = /** @type {any} */ (await docOf(aRef));
	if (a.error) return { error: 'a: ' + a.error };
	const b = /** @type {any} */ (await docOf(bRef));
	if (b.error) return { error: 'b: ' + b.error };
	if (a.id && a.id === b.id) return { error: 'a and b are the same recording' };
	const m = await model();
	return { ...compareWords(m.compareDocs(a.doc, b.doc), { a: a.name, b: b.name }), note: 'A is the baseline. Objects are matched by owner and name, as the Profiler\'s Compare does.' };
}

/** @param {any} args */
async function rename(args) {
	const name = cleanRecName(args.name);
	if (!name) return { error: 'rename: name (the new name)' };
	const r = await rec();
	const rows = /** @type {any[]} */ (await r.listRecordings());
	const m = /** @type {any} */ (matchRecording(rows, args.recording ?? 'latest'));
	if (m.error) return { error: m.error };
	if (!m.row) return { error: 'rename works on a Profiler recording, not a Library file (the Explorer renames files)' };
	await r.renameRecording(m.row.id, name);
	return { renamed: true, id: m.row.id, was: m.row.name, name };
}

/** @param {any} args @param {string} by */
async function keep(args, by) {
	const got = /** @type {any} */ (await docOf(args.recording ?? 'latest'));
	if (got.error) return { error: got.error };
	if (got.file) return { kept: true, file: got.file, already: true, note: 'it is already a Library file' };
	const { encodeTpprof } = await import('$lib/perf/tpprof.js');
	const bytes = /** @type {Uint8Array} */ (encodeTpprof(got.doc));
	const name = fileNameOf(args.name ?? got.name);
	const ex = await import('$lib/explorer.js');
	const buffer = /** @type {ArrayBuffer} */ (bytes.slice().buffer);
	// share "no": never taken by the share-everything sweep; sharing a file with the session stays the person's own act
	const item = /** @type {any} */ (await ex.addItemFromBytes(buffer, name, null, { allowDuplicate: true, share: 'no', kind: 'perf' }));
	if (!item) return { error: 'the Library could not store the file on this device' };
	showToastById(LINE_ID, by + ' kept the recording "' + got.name + '" in your Library as ' + name + ' (not shared).', []);
	return {
		kept: true,
		file: item.name,
		bytes: bytes.length,
		shared: false,
		note: 'In the Library root, on this device only; the person shares it with the session themselves if they want. Double-click opens it in the Profiler.'
	};
}

/**
 * The person's own tool (personTools.js -> uiStateTool.js re-export).
 * @param {any} args @param {{by?: string, owner?: string}} [ctx]
 */
export async function perfRecording(args, ctx = {}) {
	const a = args && typeof args === 'object' ? args : {};
	const by = String(ctx.by || 'The assistant');
	const what = String(a.do ?? 'status');
	if (what === 'start') return start(a, by, ctx.owner);
	if (what === 'stop') return stop();
	if (what === 'status') return status();
	if (what === 'list') return list();
	if (what === 'read') return read(a);
	if (what === 'compare') return compare(a);
	if (what === 'rename') return rename(a);
	if (what === 'keep') return keep(a, by);
	return { error: 'do: start, stop, status, list, read, compare, rename or keep' };
}

/** unit / e2e: forget the tool's own recording */
export function perfRecordResetForTest() {
	if (mine) clearTimeout(mine.timer);
	mine = null;
	starts = [];
}
