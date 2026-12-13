import { sayCall } from '../agent/toolFamilies.js'; // result-hints-profile
// Roadmap 107 part 2, row R1 (lane 107b-perf) — the pure half of `perf_recording` (the connector's inspect {record}):
// which recording a name means, which device's limits a recording is judged by, and a recording (or two) in words.
// No stores, no recorder, no DOM: the tool (perfRecordTool.js) reads the recorder and hands the documents in.
//
// A recording is a fact about ONE device (the Profiler's own rule): it is read in the tab that made or holds it and is
// never sent. Text inside a recording (a "Report this moment" note) is counted here, never quoted.

/** a detailed recording's length the tool may ask for, seconds */
// 107b-int-3 (claude:9 on 107b-perf): an app's recording is at most 30 s (light ones too: none runs until stop), at most
// 6 in 10 minutes per tab, never while the tab is hidden
export const RECORD_SECONDS = Object.freeze({ min: 1, max: 30, detailed: 10 });
export const RECORD_RATE = Object.freeze({ count: 6, windowMs: 10 * 60 * 1000 });

/**
 * the sliding-window rate rule: may another recording start now? PURE (the tool keeps the start times)
 * @param {number[]} starts start times (ms) @param {number} now
 * @returns {{ok: true} | {ok: false, retryInSeconds: number}}
 */
export function recordRateVerdict(starts, now) {
	const inWindow = starts.filter((t) => now - t < RECORD_RATE.windowMs).sort((a, b) => a - b);
	if (inWindow.length < RECORD_RATE.count) return { ok: true };
	return { ok: false, retryInSeconds: Math.max(1, Math.ceil((inWindow[0] + RECORD_RATE.windowMs - now) / 1000)) };
}
/** how many rows of each ranking an answer carries */
export const TOP = 5;

/** @param {unknown} n */
const finite = (n) => typeof n === 'number' && Number.isFinite(n);
/** @param {number} n */
const r1 = (n) => Math.round(n * 10) / 10;

/**
 * A recording's name as the tool takes it (the recorder cuts at 120; the Profiler list shows ~40).
 * @param {unknown} name @returns {string}
 */
export function cleanRecName(name) {
	return String(name ?? '')
		.replace(/[\u0000-\u001f\u007f]/g, ' ')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 80);
}

/**
 * seconds for a recording: a detailed one defaults to 10 s, a light one to the cap (30 s). Clamped to 1-30.
 * @param {unknown} seconds @param {'light' | 'detailed'} mode @returns {number}
 */
export function recordSeconds(seconds, mode) {
	const n = Number(seconds);
	if (seconds === undefined || seconds === null || seconds === '' || !Number.isFinite(n))
		return mode === 'detailed' ? RECORD_SECONDS.detailed : RECORD_SECONDS.max;
	return Math.min(RECORD_SECONDS.max, Math.max(RECORD_SECONDS.min, Math.round(n)));
}

/**
 * Which device a recording was made on, by its own meta (never this tab's): a headset session, a phone, else desktop.
 * The names are sceneBudget's live profiles, so the frame limits come from the same table Statistics uses.
 * @param {any} meta @returns {'vr' | 'phone' | 'desktop'}
 */
export function profileOfMeta(meta) {
	if (meta?.xr) return 'vr';
	const ua = String(meta?.device ?? '');
	if (/OculusBrowser|Quest|Pico/i.test(ua)) return 'vr';
	if (/iPhone|iPod|Android.*Mobile|Mobile.*Android/i.test(ua)) return 'phone';
	if (/Android/i.test(ua) && !/CrOS/i.test(ua)) return 'phone';
	return 'desktop';
}

/** what each profile is called in an answer */
export const PROFILE_WORDS = Object.freeze({ vr: 'a headset', phone: 'a phone', desktop: 'a desktop' });

/**
 * One recording from a reference: its id, else its exact name (any case), else the one name that starts with it, else
 * the one name that contains it. `latest` / empty = the newest. Kept Library files (`files`) are matched by name too.
 * @param {{id: string, name: string}[]} rows newest first
 * @param {unknown} ref
 * @param {{name: string, hash: string}[]} [files] .tpprof Library files
 * @returns {{row: any} | {file: any} | {error: string}}
 */
export function matchRecording(rows, ref, files = []) {
	const want = cleanRecName(ref).toLowerCase();
	if (!want || want === 'latest' || want === 'newest' || want === 'last') {
		if (rows.length) return { row: rows[0] };
		return { error: 'no recordings yet: ' + sayCall('perf_recording', ' {do: "start"}') + ' makes one' };
	}
	const byId = rows.find((r) => r.id === cleanRecName(ref));
	if (byId) return { row: byId };
	const stem = (/** @type {string} */ n) => n.replace(/\.tpprof$/i, '').toLowerCase();
	/** @param {(n: string) => boolean} test */
	const pick = (test) => {
		const r = rows.filter((x) => test(String(x.name).toLowerCase()));
		const f = files.filter((x) => test(stem(String(x.name))));
		return { r, f };
	};
	for (const test of [
		(/** @type {string} */ n) => n === want || n === stem(want),
		(/** @type {string} */ n) => n.startsWith(stem(want)),
		(/** @type {string} */ n) => n.includes(stem(want))
	]) {
		const { r, f } = pick(test);
		if (r.length === 1) return { row: r[0] };
		if (r.length > 1)
			return { error: '"' + cleanRecName(ref) + '" fits ' + r.length + ' recordings: ' + r.slice(0, 8).map((x) => x.name).join(', ') + '; give the whole name or its id' };
		if (f.length === 1) return { file: f[0] };
		if (f.length > 1)
			return { error: '"' + cleanRecName(ref) + '" fits ' + f.length + ' Library files: ' + f.slice(0, 8).map((x) => x.name).join(', ') };
	}
	const names = rows.slice(0, 10).map((r) => r.name);
	return {
		error:
			'no recording "' + cleanRecName(ref) + '"' + (names.length ? ': ' + names.join(', ') : ': there are none yet') + (files.length ? ' (Library files: ' + files.slice(0, 5).map((x) => x.name).join(', ') + ')' : '')
	};
}

/** a list row in words @param {any} row */
export function rowWords(row) {
	const s = row?.summary ?? {};
	return {
		id: row.id,
		name: row.name,
		mode: row.mode,
		...(row.kind ? { kind: row.kind } : {}),
		seconds: finite(row.durationMs) ? r1(row.durationMs / 1000) : null,
		...(finite(s.fpsP50) ? { fps: Math.round(s.fpsP50) } : {}),
		...(finite(s.msP95) ? { frameP95Ms: s.msP95 } : {}),
		...(finite(s.stalls) ? { stalls: s.stalls } : {}),
		...(row.scene ? { scene: row.scene } : {}),
		...(row.xr ? { vr: true } : {}),
		...(row.pinned ? { pinned: true } : {}),
		at: finite(row.startedAt) ? new Date(row.startedAt).toISOString().slice(0, 19).replace('T', ' ') : null
	};
}

/**
 * A ranking row in words. @param {any} r @param {boolean} [ms]
 */
const rankRow = (r, ms = true) => ({
	name: String(r.label ?? r.name ?? ''),
	...(r.group ? { owner: r.group } : {}),
	...(r.uuid ? { uuid: r.uuid } : {}),
	calls: finite(r.calls) ? r1(r.calls) : 0,
	triangles: finite(r.tris) ? Math.round(r.tris) : 0,
	...(ms && finite(r.ms) && r.ms > 0 ? { cpuMs: Math.round(r.ms * 1000) / 1000 } : {}),
	...(finite(r.shadowCalls) && r.shadowCalls > 0 ? { shadowCalls: r1(r.shadowCalls) } : {}),
	...(finite(r.objects) && r.objects > 1 ? { objects: r.objects } : {})
});

/**
 * The stalls of a recording: count and the worst few, with when.
 * @param {any} doc @returns {{count: number, worst: {atSeconds: number, ms: number}[]}}
 */
export function stallsOf(doc) {
	const events = Array.isArray(doc?.events) ? doc.events.filter((/** @type {any} */ e) => e?.kind === 'stall') : [];
	const worst = events
		.map((/** @type {any} */ e) => {
			// the recorder's own labels of what was happening (scene-load, loading, mode:edit, long-task:180)
			const doing = Array.isArray(e.detail?.doing) ? e.detail.doing.filter((/** @type {any} */ x) => typeof x === 'string' && /^[a-z0-9:-]{1,40}$/i.test(x)).slice(0, 4) : [];
			return { atSeconds: r1((Number(e.t) || 0) / 1000), ms: r1(Number(e.detail?.ms ?? 0) || 0), ...(doing.length ? { during: doing } : {}) };
		})
		.sort((/** @type {any} */ a, /** @type {any} */ b) => b.ms - a.ms)
		.slice(0, 3);
	return { count: events.length, worst };
}

/**
 * ONE recording in words: frame time judged by the limits of the device it was recorded on, stalls, Quality, and (when
 * detailed) the slowest objects, materials, shadow casters, transparent overdraw and CPU phases.
 * @param {any} doc a T1 document
 * @param {{details: any, rank: any | null, limits: {green: number, amber: number}, profile: 'vr' | 'phone' | 'desktop', source?: string}} p
 *   details = profilerModel.selectionDetails(doc, null); rank = rankings(mergeCaptures(captures)) or null
 */
export function readWords(doc, p) {
	const meta = doc?.meta ?? {};
	const d = p.details ?? {};
	const ms = d.ms ?? {};
	const p95 = finite(ms.p95) ? ms.p95 : null;
	const tier = p95 === null ? null : p95 <= p.limits.green ? 'green' : p95 <= p.limits.amber ? 'amber' : 'red';
	const stalls = stallsOf(doc);
	const rank = p.rank;
	const cpu = Array.isArray(d.cpu) && d.cpu.length ? d.cpu.map((/** @type {any} */ c) => ({ phase: c.phase, meanMs: c.mean, share: Math.round(c.share * 100) })) : null;
	/** @type {Record<string, any>} */
	const out = {
		name: meta.name ?? 'Recording',
		mode: meta.mode ?? 'light',
		...(meta.kind ? { kind: meta.kind } : {}),
		seconds: finite(meta.durationMs) ? r1(meta.durationMs / 1000) : null,
		frames: d.frames ?? 0,
		recordedOn: PROFILE_WORDS[p.profile],
		...(meta.version ? { appVersion: meta.version } : {}),
		...(meta.scene ? { scene: meta.scene } : {}),
		frame: {
			...(finite(d.fps) ? { fps: Math.round(d.fps) } : {}),
			...(finite(ms.p50) ? { medianMs: ms.p50 } : {}),
			...(p95 !== null ? { p95Ms: p95 } : {}),
			...(finite(ms.max) ? { worstMs: ms.max } : {}),
			...(tier ? { tier, limits: { greenUpToMs: p.limits.green, amberUpToMs: p.limits.amber, for: PROFILE_WORDS[p.profile] } } : {})
		},
		...(d.calls ? { drawCalls: { median: d.calls.p50, max: d.calls.max } } : {}),
		...(d.tris ? { triangles: { median: d.tris.p50, max: d.tris.max } } : {}),
		...(d.gpu ? { gpuMs: d.gpu } : {}),
		...(d.quality ? { qualityLevel: d.quality } : {}),
		stalls,
		...(cpu ? { cpu } : {}),
		...(rank
			? {
					slowestObjects: rank.objects.slice(0, TOP).map((/** @type {any} */ r) => rankRow(r)),
					materials: rank.materials.slice(0, TOP).map((/** @type {any} */ r) => rankRow(r)),
					shadowCasters: rank.shadows.slice(0, TOP).map((/** @type {any} */ r) => rankRow(r, false)),
					...(rank.transparent.length ? { transparent: rank.transparent.slice(0, 3).map((/** @type {any} */ r) => rankRow(r)) } : {}),
					...(rank.totals?.editorCalls > 0 ? { editorCalls: rank.totals.editorCalls } : {})
				}
			: { perObject: 'a light recording counts the whole frame only: record with mode "detailed" for the slowest objects, materials and shadow casters' }),
		...(Array.isArray(doc?.notes) && doc.notes.length ? { notes: doc.notes.length } : {}),
		...(p.source ? { from: p.source } : {})
	};
	out.say = sayRecording(out, rank);
	return out;
}

/** @param {any} w @param {any} rank */
function sayRecording(w, rank) {
	const parts = [];
	const f = w.frame ?? {};
	if (finite(f.fps)) parts.push(f.fps + ' fps' + (finite(f.p95Ms) ? ', p95 ' + f.p95Ms + ' ms' : ''));
	if (f.tier) parts.push(f.tier + ' for ' + f.limits.for + ' (green up to ' + f.limits.greenUpToMs + ' ms)');
	parts.push(w.stalls.count ? w.stalls.count + ' stall' + (w.stalls.count === 1 ? '' : 's') + ' (worst ' + w.stalls.worst[0].ms + ' ms at ' + w.stalls.worst[0].atSeconds + ' s)' : 'no stalls');
	if (rank?.objects?.length) parts.push('slowest: ' + rank.objects.slice(0, 3).map((/** @type {any} */ r) => r.label).join(', '));
	if (rank?.shadows?.length) parts.push('top shadow caster: ' + rank.shadows[0].label);
	if (w.cpu?.length) parts.push('CPU mostly ' + w.cpu[0].phase);
	return w.name + ': ' + parts.join('; ') + '.';
}

/**
 * Two recordings compared in words: A = the earlier (baseline), B = the later. `cmp` is profilerModel.compareDocs(a, b).
 * @param {any} cmp @param {{a: string, b: string}} names
 */
export function compareWords(cmp, names) {
	const rows = (cmp?.summary ?? []).map((/** @type {any} */ s) => ({
		name: s.label,
		a: s.a,
		b: s.b,
		...(s.pct !== null && s.pct !== undefined ? { changePct: s.pct } : {}),
		verdict: s.verdict
	}));
	const changedObjects = (cmp?.objects ?? [])
		.filter((/** @type {any} */ o) => o.status !== 'both' || o.calls.verdict !== 'same' || o.tris.verdict !== 'same')
		.slice(0, 8)
		.map((/** @type {any} */ o) => ({
			name: o.label,
			...(o.group ? { owner: o.group } : {}),
			...(o.status !== 'both' ? { status: o.status } : {}),
			calls: { a: o.calls.a, b: o.calls.b },
			triangles: { a: o.tris.a, b: o.tris.b }
		}));
	const fps = rows.find((/** @type {any} */ r) => r.name === 'FPS (median)');
	const p95 = rows.find((/** @type {any} */ r) => r.name === 'Frame ms (p95)');
	const better = rows.filter((/** @type {any} */ r) => r.verdict === 'better').length;
	const worse = rows.filter((/** @type {any} */ r) => r.verdict === 'worse').length;
	const overall = better > worse ? 'faster' : worse > better ? 'slower' : 'about the same';
	const bits = [];
	if (fps && fps.a !== null && fps.b !== null) bits.push('fps ' + Math.round(fps.a) + ' -> ' + Math.round(fps.b));
	if (p95 && p95.a !== null && p95.b !== null) bits.push('p95 ' + p95.a + ' -> ' + p95.b + ' ms');
	const stalls = rows.find((/** @type {any} */ r) => r.name === 'Stalls');
	if (stalls && stalls.a !== null && stalls.b !== null && stalls.a !== stalls.b) bits.push('stalls ' + stalls.a + ' -> ' + stalls.b);
	return {
		a: names.a,
		b: names.b,
		overall,
		rows,
		...(cmp?.detailed ? { changedObjects } : { perObject: 'per-object differences need two detailed recordings' }),
		...(Array.isArray(cmp?.cpu) ? { cpu: cmp.cpu.filter((/** @type {any} */ c) => c.verdict && c.verdict !== 'same').map((/** @type {any} */ c) => ({ phase: c.phase, aMs: c.a, bMs: c.b })) } : {}),
		say: '"' + names.b + '" is ' + overall + ' than "' + names.a + '"' + (bits.length ? ' (' + bits.join(', ') + ')' : '') + '.'
	};
}

/**
 * A recording's name as a Library file name: `<name>.tpprof`, no path characters.
 * @param {unknown} name @returns {string}
 */
export function fileNameOf(name) {
	const base = cleanRecName(name).replace(/[\\/:*?"<>|]+/g, '-').replace(/\.tpprof$/i, '') || 'Recording';
	return base + '.tpprof';
}
