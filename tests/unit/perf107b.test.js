// @ts-nocheck — recordings built ad hoc (the checkJs rule for test fixtures)
// Roadmap 107b R1 (lane 107b-perf) — Performance by tool, in the person's own tab: perf_recording (start, stop, list,
// read in words, compare two, rename, keep as a Library file), set_quality low / hold / full, and fps / memory / stalls
// in status. The recorder and the Library are stand-ins with the real seams' shape (an in-memory recorder index, an
// Explorer that keeps the bytes); the Profiler's model and the .tpprof codec are the real ones.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { get } from 'svelte/store';

const R = vi.hoisted(() => ({ docs: new Map(), rows: [], active: null, files: [], blobs: new Map(), seq: 0, adds: [] }));

vi.mock('$lib/perf/recorder.js', async () => {
	const { summarize } = await import('../../src/lib/perf/tpprof.js');
	const { writable } = await import('svelte/store');
	const perfState = writable({ recording: null });
	const info = () => (R.active ? { id: R.active.id, mode: R.active.mode, startedAt: R.active.startedAt, frames: 30 } : null);
	const save = (id, doc) => {
		R.docs.set(id, doc);
		R.rows = [{ id, name: doc.meta.name, mode: doc.meta.mode, startedAt: doc.meta.startedAt, durationMs: doc.meta.durationMs, pinned: false, scene: null, game: null, xr: !!doc.meta.xr, build: 'x', frames: doc.frames.length, summary: summarize(doc) }, ...R.rows.filter((r) => r.id !== id)];
	};
	return {
		listRecordings: async () => R.rows,
		getRecording: async (id) => R.docs.get(id) ?? null,
		perfState,
		recordingInfo: info,
		startRecording: (opts = {}) => {
			if (R.active) return R.active.id;
			R.active = { id: 'r' + ++R.seq, mode: opts.mode ?? 'light', name: opts.name ?? 'Light 2026-11-29 12:00:00', startedAt: Date.now(), durationMs: opts.durationMs, quiet: opts.quiet };
			perfState.set({ recording: info() });
			return R.active.id;
		},
		stopRecording: async () => {
			if (!R.active) return null;
			const a = R.active;
			R.active = null;
			save(a.id, makeDoc({ name: a.name, mode: a.mode, ms: 16, detailed: a.mode === 'detailed' }));
			perfState.set({ recording: null });
			return a.id;
		},
		renameRecording: async (id, name) => {
			const d = R.docs.get(id);
			d.meta.name = name;
			save(id, d);
			return true;
		},
		__save: save
	};
});
vi.mock('$lib/explorer.js', async () => {
	const { writable } = await import('svelte/store');
	const explorerItems = writable([]);
	return {
		explorerItems,
		itemBlob: async (id) => R.blobs.get(id) ?? null,
		addItemFromBytes: async (buffer, name, folderId, opts) => {
			const id = 'i' + ++R.seq;
			R.adds.push({ name, folderId, opts });
			R.blobs.set(id, new Blob([buffer]));
			const item = { id, name, hash: 'h' + id, kind: opts.kind, share: opts.share };
			explorerItems.update((l) => [...l, item]);
			return item;
		}
	};
});

/** a T1 document: `n` frames of `ms`, optional stalls and one detailed capture */
function makeDoc({ name = 'A', mode = 'light', ms = 16, n = 120, stalls = [], detailed = false, xr = false, device = 'Mozilla/5.0 (X11; Linux x86_64) Chrome/130', heavy = 'Tree', calls = 40 } = {}) {
	const frames = [];
	for (let i = 0; i < n; i++) frames.push({ t: (i + 1) * ms, ms: stalls.includes(i) ? 180 : ms, calls, tris: 50000, quality: 0, ...(detailed ? { cpu: { input: 0.2, physics: 1, modules: 0.1, flow: 0.4, render: 6, other: 0.3 } } : {}) });
	const events = stalls.map((i) => ({ t: (i + 1) * ms, kind: 'stall', detail: { ms: 180, doing: ['scene-load', 'mode:edit'] } }));
	const doc = { tpprof: 1, meta: { name, mode, build: 'x', version: '1.88.0', modules: {}, device, gpu: null, xr, refreshRate: 60, framebufferScale: 1, scene: 'Test', game: null, startedAt: Date.UTC(2026, 10, 29, 12), durationMs: n * ms }, frames, events };
	if (detailed)
		doc.captures = [{ t: 500, frames: 3, objects: [
			{ uuid: 'u1', name: heavy, path: [heavy], module: null, calls: calls * 0.6, tris: 30000, material: 'Bark', shadow: false, transparent: false, ms: 0.8 },
			{ uuid: 'u1', name: heavy, path: [heavy], module: null, calls: calls * 0.2, tris: 30000, material: 'Bark', shadow: true, transparent: false },
			{ uuid: 'u2', name: 'Glass', path: ['Glass'], module: null, calls: 4, tris: 200, material: 'Glass', shadow: false, transparent: true, ms: 0.1 }
		], memory: { heap: 1, geometries: 2, textures: 3, programs: 4 } }];
	return doc;
}

const core = () => import('../../src/lib/ai/perfRecordCore.js');
const tool = () => import('../../src/lib/ai/perfRecordTool.js');

beforeEach(async () => {
	R.docs.clear();
	R.rows = [];
	R.active = null;
	R.blobs.clear();
	R.adds = [];
	(await import('$lib/explorer.js')).explorerItems.set([]);
	(await tool()).perfRecordResetForTest();
});

describe('perfRecordCore', () => {
	it('picks a recording by id, exact name, prefix, contains; "latest" is the newest; an ambiguous word lists the names', async () => {
		const { matchRecording } = await core();
		const rows = [{ id: 'b', name: 'After trees' }, { id: 'a', name: 'Before trees' }, { id: 'c', name: 'Empty room' }];
		expect(matchRecording(rows, 'a').row.id).toBe('a');
		expect(matchRecording(rows, 'before TREES').row.id).toBe('a');
		expect(matchRecording(rows, 'after').row.id).toBe('b');
		expect(matchRecording(rows, 'room').row.id).toBe('c');
		expect(matchRecording(rows, 'latest').row.id).toBe('b');
		expect(matchRecording(rows, '').row.id).toBe('b');
		expect(matchRecording(rows, 'trees').error).toMatch(/fits 2 recordings/);
		expect(matchRecording(rows, 'nothing').error).toMatch(/After trees/);
		expect(matchRecording([], 'latest').error).toMatch(/no recordings yet/);
		expect(matchRecording(rows, 'kept', [{ name: 'kept one.tpprof', hash: 'x' }]).file.name).toBe('kept one.tpprof');
	});

	it('seconds: detailed defaults to 10, light to the 30 s cap, clamped 1-30 (107b-int-3)', async () => {
		const { recordSeconds } = await core();
		expect(recordSeconds(undefined, 'detailed')).toBe(10);
		expect(recordSeconds(undefined, 'light')).toBe(30);
		expect(recordSeconds(500, 'detailed')).toBe(30);
		expect(recordSeconds(0, 'light')).toBe(1);
		expect(recordSeconds('7', 'light')).toBe(7);
	});

	it('107b-int-3: at most 6 recordings in a sliding 10 minutes', async () => {
		const { recordRateVerdict } = await core();
		const now = 1e9;
		expect(recordRateVerdict([], now)).toEqual({ ok: true });
		const five = [1, 2, 3, 4, 5].map((k) => now - k * 60000);
		expect(recordRateVerdict(five, now).ok).toBe(true);
		const six = [...five, now - 9 * 60000];
		expect(recordRateVerdict(six, now)).toEqual({ ok: false, retryInSeconds: 60 });
		expect(recordRateVerdict(six, now + 60000).ok).toBe(true); // the oldest left the window
	});

	it('the device a recording was made on comes from its own meta (never this tab)', async () => {
		const { profileOfMeta } = await core();
		expect(profileOfMeta({ xr: true, device: 'X11' })).toBe('vr');
		expect(profileOfMeta({ device: 'Mozilla/5.0 (X11; Linux x86_64; Quest 3) OculusBrowser/35' })).toBe('vr');
		expect(profileOfMeta({ device: 'Mozilla/5.0 (Linux; Android 15; PKH110) Mobile Safari/537.36' })).toBe('phone');
		expect(profileOfMeta({ device: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' })).toBe('phone');
		expect(profileOfMeta({ device: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130' })).toBe('desktop');
		expect(profileOfMeta(null)).toBe('desktop');
	});

	it('a library file name never carries a path', async () => {
		const { fileNameOf } = await core();
		expect(fileNameOf('a/b:c')).toBe('a-b-c.tpprof');
		expect(fileNameOf('')).toBe('Recording.tpprof');
		expect(fileNameOf('x.tpprof')).toBe('x.tpprof');
	});
});

describe('perf_recording', () => {
	it('start shows the person a line with Stop; a detailed recording takes its seconds; status says who started it', async () => {
		const { perfRecording } = await tool();
		const { toastStore } = await import('../../src/stores/appStore.js');
		toastStore.set([]);
		const r = await perfRecording({ do: 'start', name: 'Before trees', seconds: 5 }, { by: 'Claude' });
		expect(r).toMatchObject({ started: true, mode: 'detailed', seconds: 5, name: 'Before trees' });
		expect(R.active.durationMs).toBe(5000);
		// 107b-int-3 (claude:9 #687 row 4): an app's recording starts quiet, so liveSource never announces it on the mesh
		expect(R.active.quiet).toBe(true);
		const line = get(toastStore).find((t) => t?.id === 'perf-record-line');
		expect(line.text).toMatch(/^Claude is recording 5 s of this device's frames/);
		expect(line.actions.map((a) => a.label)).toEqual(['Stop']);
		const s = await perfRecording({ do: 'status' });
		expect(s.recording.startedBy).toBe('you');
		// a second start returns the running one, never a second recording
		expect((await perfRecording({ do: 'start' })).already).toBe(true);
		// the line's Stop stops it and saves it
		await line.actions[0].action();
		await new Promise((r) => setTimeout(r, 0));
		expect(R.active).toBe(null);
		expect(R.rows[0].name).toBe('Before trees');
		expect(get(toastStore).some((t) => t?.id === 'perf-record-line')).toBe(false);
	});

	it('the line goes when the recording ends by itself (its own length, or the Profiler\'s Stop)', async () => {
		const { perfRecording } = await tool();
		const { toastStore } = await import('../../src/stores/appStore.js');
		const rec = await import('$lib/perf/recorder.js');
		toastStore.set([]);
		await perfRecording({ do: 'start', seconds: 3 }, { by: 'Claude' });
		expect(get(toastStore).some((t) => t?.id === 'perf-record-line')).toBe(true);
		await rec.stopRecording();
		expect(get(toastStore).some((t) => t?.id === 'perf-record-line')).toBe(false);
		expect((await perfRecording({ do: 'status' })).recording).toBe(null);
	});

	it('wait: seconds (a number, the other tools\' shape) answers with the reading once it ends', async () => {
		const { perfRecording } = await tool();
		const rec = await import('$lib/perf/recorder.js');
		const p = perfRecording({ do: 'start', seconds: 1, name: 'Quick', wait: 5 });
		setTimeout(() => void rec.stopRecording(), 50);
		const r = await p;
		expect(r).toMatchObject({ started: true, finished: true });
		expect(r.recording.name).toBe('Quick');
	});

	it("never starts over a recording the person started by hand; stop says it was theirs", async () => {
		const { perfRecording } = await tool();
		const rec = await import('$lib/perf/recorder.js');
		rec.startRecording({ mode: 'light' });
		const r = await perfRecording({ do: 'start' });
		expect(r.error).toMatch(/the person is recording/);
		const s = await perfRecording({ do: 'stop' });
		expect(s).toMatchObject({ stopped: true, startedBy: 'person' });
		expect((await perfRecording({ do: 'stop' })).stopped).toBe(false);
	});

	it('read: in words, judged by the RECORDING device (a phone by the phone limits), stalls with when, the slowest objects, materials, shadow casters', async () => {
		const { perfRecording } = await tool();
		const rec = await import('$lib/perf/recorder.js');
		rec.__save('p1', makeDoc({ name: 'On the phone', mode: 'detailed', ms: 30, stalls: [10, 50], detailed: true, device: 'Mozilla/5.0 (Linux; Android 15) Mobile' }));
		const r = await perfRecording({ do: 'read', recording: 'phone' });
		expect(r.recordedOn).toBe('a phone');
		// 30 ms p95 is green for a phone (34 / 50) — it would be red for a headset (13.9)
		expect(r.frame.tier).toBe('green');
		expect(r.frame.limits).toMatchObject({ greenUpToMs: 34, amberUpToMs: 50 });
		expect(r.stalls.count).toBe(2);
		expect(r.stalls.worst[0]).toMatchObject({ ms: 180, during: ['scene-load', 'mode:edit'] });
		expect(r.slowestObjects[0].name).toBe('Tree');
		expect(r.materials.map((m) => m.name)).toContain('Bark');
		expect(r.shadowCasters[0].name).toBe('Tree');
		expect(r.transparent[0].name).toBe('Glass');
		expect(r.cpu[0].phase).toBe('render');
		expect(r.say).toMatch(/^On the phone: 33 fps.*2 stalls.*slowest: Tree/);
		// the same frames recorded on a desktop are judged by the desktop's limits
		rec.__save('d1', makeDoc({ name: 'Desk', ms: 30 }));
		const d = await perfRecording({ do: 'read', recording: 'Desk' });
		expect(d.recordedOn).toBe('a desktop');
		expect(d.frame.tier).toBe('amber');
		expect(d.perObject).toMatch(/detailed/);
	});

	it('compare: the newest two by default (a = the baseline), faster / slower and the objects that changed', async () => {
		const { perfRecording } = await tool();
		const rec = await import('$lib/perf/recorder.js');
		rec.__save('a', makeDoc({ name: 'Before trees', mode: 'detailed', ms: 12, detailed: true, calls: 40 }));
		rec.__save('b', makeDoc({ name: 'After trees', mode: 'detailed', ms: 20, detailed: true, calls: 90 }));
		const c = await perfRecording({ do: 'compare' });
		expect(c.a).toBe('Before trees');
		expect(c.b).toBe('After trees');
		expect(c.overall).toBe('slower');
		expect(c.say).toMatch(/"After trees" is slower than "Before trees" \(fps 83 -> 50/);
		expect(c.changedObjects[0].name).toBe('Tree');
		expect((await perfRecording({ do: 'compare', a: 'Before', b: 'Before' })).error).toMatch(/same recording/);
	});

	it('rename; keep = a .tpprof in the Library root, share "no", kind perf, readable back by name', async () => {
		const { perfRecording } = await tool();
		const rec = await import('$lib/perf/recorder.js');
		rec.__save('k', makeDoc({ name: 'Light 1' }));
		expect(await perfRecording({ do: 'rename', recording: 'latest', name: 'Empty room' })).toMatchObject({ renamed: true, was: 'Light 1', name: 'Empty room' });
		const k = await perfRecording({ do: 'keep', recording: 'Empty room' }, { by: 'Claude' });
		expect(k).toMatchObject({ kept: true, file: 'Empty room.tpprof', shared: false });
		expect(R.adds[0]).toMatchObject({ name: 'Empty room.tpprof', folderId: null, opts: { share: 'no', kind: 'perf' } });
		// the kept file reads back after the Profiler forgot the recording (its 40-recording cap)
		R.rows = [];
		R.docs.clear();
		const r = await perfRecording({ do: 'read', recording: 'Empty room' });
		expect(r.name).toBe('Empty room');
		expect(r.from).toBe('Library file Empty room.tpprof');
		expect((await perfRecording({ do: 'list' })).libraryFiles).toEqual(['Empty room.tpprof']);
	});

	it('reads only on status / list / read / compare (a read-scoped connector and a viewer)', async () => {
		const { personToolReads } = await import('../../src/lib/ai/personToolNames.js');
		for (const d of ['status', 'list', 'read', 'compare']) expect(personToolReads('perf_recording', { do: d })).toBe(true);
		for (const d of ['start', 'stop', 'rename', 'keep']) expect(personToolReads('perf_recording', { do: d })).toBe(false);
		expect(personToolReads('perf_recording', {})).toBe(true);
	});

	it('the connector reaches it as inspect {action: "record"} and the tool reaches no live peer stream', async () => {
		const { FAMILY_ACTIONS } = await import('../../src/lib/agent/toolFamilies.js');
		expect(FAMILY_ACTIONS.inspect.record).toBe('perf_recording');
		const fs = await import('node:fs');
		const src = fs.readFileSync(new URL('../../src/lib/ai/perfRecordTool.js', import.meta.url), 'utf8') + fs.readFileSync(new URL('../../src/lib/ai/perfRecordCore.js', import.meta.url), 'utf8');
		// the code, not the comments that say so
		const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '');
		expect(code).not.toMatch(/liveSink|watchPeer|requestCapture|saveLive|sendCloud|peer\.send/);
	});
});
