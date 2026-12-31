// 65 M4 (68 V9) — THE FRAME-EXACT EXPORT: a timeline, a turntable or a flythrough rendered FRAME BY FRAME
// into MP4 / WebM (WebCodecs + Mediabunny), a GIF or WebP loop, or a PNG sequence.
//
// It rides the 36-share recorder's two threlte stages (RecordingDriver → recorder.js `setFrameHooks`),
// but on FRAME time instead of wall time:
//   pose stage    pose frame i — the timeline through `scrubSequence(id, i / fps)` (the Timeline
//                 editor's own local scrub: clips posed at their offsets, the shot at that moment;
//                 no events, no audio, nothing sent), the camera path at `pathT(i)`
//   capture stage once a frame has been RENDERED with that pose — and rendered once more, because a
//                 shot's camera is copied in the main stage, one frame after the scrub that chose it
//                 (the SETTLE frame) — and the encoder has room, copy it (centre crop, never stretched)
//                 and hand it to the sink; only then does i advance.
// So the file has exactly round(duration × fps) frames, each showing its own instant, however long a
// 4K frame took to draw or the encoder to swallow it. A hidden tab simply pauses the export (no frames
// are drawn, none are lost). What the scene moves by itself (effects of a flow, physics, cloth, hair, water, wind)
// goes by the same clock (filmClock.js); a value a flow computes from the Time node and fluid tanks still run live.
// 102b-sound (row 2): the SOUND is rendered offline first (exportAudio.js) to the same clock — the
// timeline's audio clips where each frame shows them, and the scene's music bed — and muxed beside the
// frames; sounds a flow plays on its own clock are not in a frame-exact file.
//
// Loaded LAZILY (the dialog's Start): the encoders never reach the boot graph. Everything is LOCAL:
// the camera, the scrub and the file are this viewer's; nothing is sent, nothing is undone.
import { get } from 'svelte/store';
import { frameCanvas, frameCount, frameRenderer } from '../render/view.js'; // 100 C1: the Cinematic view's canvas when it draws
import { wayWatch, CANNOT_FILM } from '../render/filmCheck.js';
import { filmReaderFor } from '../render/gpuFilm.js';
import { globalRenderer, globalScene, isVRMode, isLocked } from '../../stores/sceneStore';
import { isPhoneDevice, qualityState } from '../qualityGovernor';
import { cinematicState, cinematicView } from '../cinematic/cinematicState.js';
import { PHONE_START_LEVEL } from '../qualityGovernorCore';
import { recordingState, recordingPrefs, IDLE_RECORDING, exportJob, frameExact } from './recordingStores.js';
import { coerceRecordingPrefs, coverRect, recordingFileName, filmName, takeWatch, takeTimer, NO_PICTURES } from './recordingCore.js';
import { pathT, timelineTime, sinkHasRoom, rangeTime, rangesDuration } from './frameClock.js';
import { exportPlan, probeCaps, FORMAT_INFO } from './videoExportCore.js';
import { createSink, canEncodeWebp } from './exportSinks.js';
import {
	sceneBlocker,
	takeOverScene,
	planPose,
	applyPose,
	setGizmoHidden,
	setFrameHooks,
	recordingDriver,
	startRecording,
	thumbnailOf,
	saveToExplorer
} from './recorder.js';
import { sequences } from '../sequences';
import { findSequence, hasCutContent } from '../sequenceCore';
import { scrubSequence, releaseScrub, previewShots } from '../sequencePlayer';
/** 195-reds-fix: does the sequence have a caption cue to burn in (sequenceCore.captionsAt's tracks)? @param {any} seq */
const hasCaptionCues = (seq) => !!seq?.tracks?.some((/** @type {any} */ tr) => tr.kind === 'caption' && !tr.muted && tr.items?.some((/** @type {any} */ i) => i.text));
/** 77 C1: the caption painter for a timeline export, loaded by the first one that burns captions in @type {((ctx: CanvasRenderingContext2D, w: number, h: number, seq: any, t: number) => void) | null} */
let burnCaptionsAt = null;

/** renders a frame is held for after its first render (see the header: the shot camera lags one) */
const SETTLE = 1;
/** frames the pixel-ratio change gets to reach the canvas and the composer's targets */
const PREP_FRAMES = 4;
/** ... and then the scene stands in the first pose for a second of its own time (filmClock.js), in this many steps, so hair,
 * cloth and springs do not swing into it on the film */
const SETTLE_FRAMES = 15;

/**
 * @typedef {{
 *   prefs: import('./recordingCore.js').RecordingPrefs, named: string, plan: ReturnType<typeof exportPlan>,
 *   sink: import('./exportSinks.js').Sink, canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D,
 *   seq: any, ranges?: number[][] | null, pose: ((t: number) => any) | null, loop: boolean, phase: 'preparing'|'rendering'|'finishing',
 *   prep: number, i: number, posed: number, settle: number, poseRender: number, thumbnail: string | null,
 *   cut: any, held: number, watch: ReturnType<typeof wayWatch>, reader?: ReturnType<typeof filmReaderFor>, readerOf?: any, reading: number, readNo: number, sure: boolean, gpuOff?: any,
 *   restore: () => void, shotsWere: boolean, lastPublish: number, startedAt: number, soundNote: string, own?: ReturnType<typeof takeTimer>
 * }} ExportSession
 */
/** @type {ExportSession | null} */
let session = null;

/** what this browser can do (the dialog reads it too). 68 V9: + `phone` (the length + size cap) and
 * `hot` — a phone whose quality governor has stepped down past its lighter start, i.e. frames are
 * slow (the browser has no thermal API; slow frames are how heat shows) */
export function exportCaps() {
	const phone = isPhoneDevice();
	return { ...probeCaps(globalThis, canEncodeWebp()), phone, hot: phone && get(qualityState).level > PHONE_START_LEVEL };
}

/** @param {import('./recordingCore.js').RecordingPrefs} prefs */
function planFor(prefs) {
	const dom = /** @type {any} */ (frameCanvas(get(globalRenderer)));
	const seq = prefs.mode === 'timeline' ? findSequence(get(sequences), prefs.sequence) : null;
	return { plan: exportPlan(prefs, exportCaps(), { w: dom?.width || 1280, h: dom?.height || 720 }, seq), seq };
}

/**
 * Why this export cannot start, or ''.
 * @param {import('./recordingCore.js').RecordingPrefs} prefs
 */
export function exportBlocker(prefs) {
	const { plan } = planFor(prefs);
	if (plan.path === 'mediarecorder') return '';
	return sceneBlocker(prefs) || plan.blocker;
}

/**
 * Start an export with the remembered options (or `override`). Resolves once it has STARTED (or was
 * refused, the reason in `recordingState.error`); the file arrives through `recordingState` ('done').
 * Where WebCodecs is missing, MP4/WebM fall back to the live MediaRecorder recorder.
 * @param {Partial<import('./recordingCore.js').RecordingPrefs> & { name?: string }} [override] `name` = the file's, for this film only
 * @returns {Promise<boolean>}
 */
export async function startExport(override) {
	let prefs = coerceRecordingPrefs({ ...get(recordingPrefs), ...(override || {}) });
	// fix-film: Film's chosen shots — the next file of the job films only its ranges
	const ranges = jobRanges(prefs);
	if (ranges) prefs = coerceRecordingPrefs({ ...prefs, duration: rangesDuration(ranges) });
	const { plan, seq } = planFor(prefs);
	if (plan.path === 'mediarecorder') {
		if (ranges) {
			exportJob.set(null);
			recordingState.set({ ...IDLE_RECORDING, status: 'error', error: 'Exporting chosen shots needs a browser that encodes video frame by frame (Chrome, Edge or Safari 17+). Export the whole timeline instead.' });
			return false;
		}
		return startRecording(prefs);
	}
	const blocked = session ? 'An export is already running.' : sceneBlocker(prefs) || plan.blocker;
	if (blocked) {
		recordingState.set({ ...IDLE_RECORDING, status: 'error', error: blocked });
		return false;
	}
	// 77 C1: a timeline export burns the sequence's own caption cues AT each frame's time (lazy chunk). Only a
	// sequence that HAS cues waits for the chunk (195-reds-fix: every timeline export waited for it before its bar)
	if (prefs.captions && hasCaptionCues(seq) && !burnCaptionsAt) burnCaptionsAt = (await import('../captionBurn.js')).burnCaptionsAt;
	// 77 K6: a cut (clips, titles, transitions) — frame i is held until every clip frame it shows has decoded
	const cut = seq && hasCutContent(seq) ? await import('../cut/cutRuntime.js') : null;
	const canvas = document.createElement('canvas');
	canvas.width = plan.size.w;
	canvas.height = plan.size.h;
	canvas.id = 'recording-canvas';
	canvas.style.cssText = 'position:fixed;left:-100000px;top:0;width:2px;height:2px;pointer-events:none';
	document.body.appendChild(canvas);
	// willReadFrequently: the GIF encoder reads every frame back
	const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { alpha: plan.alpha, willReadFrequently: plan.path === 'gif' }));
	const named = filmName(override?.name);
	const name = named ? named + '.' + plan.ext : recordingFileName(prefs.mode, new Date(), plan.ext);
	recordingState.set({ ...IDLE_RECORDING, status: 'preparing', duration: plan.duration });
	// the Cinematic view may have stepped down while it was live: a film is drawn in the quality that was picked
	if (get(cinematicState).dropped) await (await cinematicView()).requalify();
	// 102b-sound: the take's sound, rendered offline to the file's own clock before the first frame
	/** @type {import('./exportSinks.js').SinkAudio | null} */
	let audio = null;
	let soundNote = '';
	if (plan.path === 'webcodecs' && prefs.sound) {
		try {
			audio = await (await import('./exportAudio.js')).renderExportAudio({ mode: prefs.mode, seq, ranges, seconds: plan.frames / plan.fps });
		} catch (e) {
			soundNote = 'No sound: ' + (e instanceof Error ? e.message : String(e));
		}
	}
	/** @type {import('./exportSinks.js').Sink} */
	let sink;
	try {
		sink = await createSink(plan.path, canvas, {
			audio,
			format: plan.format,
			size: plan.size,
			fps: plan.fps,
			frames: plan.frames,
			quality: prefs.quality,
			alpha: plan.alpha,
			name
		});
	} catch (e) {
		canvas.remove();
		recordingState.set({ ...IDLE_RECORDING, status: 'error', error: e instanceof Error ? e.message : String(e) });
		return false;
	}
	// the dialog may have been cancelled, or another take started, while the encoder loaded
	const again = sceneBlocker(prefs);
	if (again || get(recordingState).status !== 'preparing') {
		sink.cancel();
		canvas.remove();
		if (again) recordingState.set({ ...IDLE_RECORDING, status: 'error', error: again });
		return false;
	}
	const restore = takeOverScene({ hideHelpers: prefs.hideHelpers, transparent: plan.alpha }, plan.size);
	const shotsWere = get(previewShots);
	if (seq) previewShots.set(true); // an export films the shots, whatever the editor's preview pref says
	frameExact.set(true);
	session = {
		prefs,
		named,
		plan,
		sink,
		canvas,
		ctx,
		seq,
		ranges,
		pose: planPose(prefs),
		// a whole number of turns comes back to its first frame: never draw it twice
		loop: prefs.mode === 'turntable' && Number.isInteger(prefs.revolutions),
		phase: 'preparing',
		watch: wayWatch({ alpha: !!plan.alpha }),
		reading: 0,
		readNo: 0,
		sure: false,
		prep: 0,
		i: 0,
		posed: -1,
		settle: 0,
		cut,
		held: 0,
		poseRender: -1,
		thumbnail: null,
		restore,
		shotsWere,
		lastPublish: 0,
		startedAt: performance.now(),
		soundNote
	};
	// its OWN timer for the start: a view that draws nothing left the export at "preparing" for ever (later frames may
	// take as long as they need, and a hidden tab pauses it: neither is counted)
	const s = session;
	const own = (s.own = takeTimer(() => {
		if (session !== s) return own.stop();
		if (takeWatch({ phase: s.phase, quiet: own.quiet() }) === 'stop') fail('The export stopped: ' + NO_PICTURES);
	}));
	setFrameHooks({ before, after, cancel: cancelExport, time: filmTime });
	recordingDriver()?.invalidate?.();
	return true;
}

/* -------------------------------------------------------------- per frame ---- */

/** the second of the file it draws now; the second before 0 is the settling */
function filmTime() {
	const s = session;
	if (!s) return 0;
	if (s.phase === 'preparing') return Math.max(0, s.prep - PREP_FRAMES) / SETTLE_FRAMES - 1;
	return s.i / s.plan.fps;
}

/** the pose stage */
function before() {
	const s = session;
	if (!s || s.phase === 'finishing') return;
	s.own?.ran();
	if (get(isVRMode)) return fail('The export stopped: VR started.');
	if (get(isLocked) === true) return fail('The export stopped: Play started.');
	if (s.prefs.hideHelpers) setGizmoHidden(true);
	if (s.plan.alpha) {
		// the sky may be re-applied (a peer's environment edit) while we film: keep it off
		const scene = /** @type {any} */ (get(globalScene));
		if (scene && scene.background) scene.background = null;
	}
	const frame = s.phase === 'preparing' ? 0 : s.i;
	const { plan } = s;
	if (s.seq) scrubSequence(s.seq.id, s.ranges ? rangeTime(frame, plan.fps, s.ranges) : timelineTime(frame, plan.fps, s.seq));
	if (s.pose) applyPose(s.pose(pathT(frame, plan.frames, s.loop)));
	if (s.posed !== frame) {
		s.posed = frame;
		s.settle = SETTLE;
	}
	s.poseRender = rendererFrame();
	recordingDriver()?.invalidate?.();
}

function rendererFrame() {
	return frameCount(get(globalRenderer) ?? null);
}

/** the capture stage */
function after() {
	const s = session;
	if (!s || s.phase === 'finishing') return;
	if (s.phase === 'preparing') {
		if (++s.prep >= PREP_FRAMES + SETTLE_FRAMES) s.phase = 'rendering';
		return;
	}
	// nothing was rendered since the pose (a paused or throttled frame): it is not frame i yet
	if (rendererFrame() === s.poseRender) return;
	// 77 K6: a clip frame still decoding: hold frame i, and once it lands give it one more render
	if (s.cut && !s.cut.cutReady()) {
		s.settle = Math.max(s.settle, SETTLE);
		s.held++;
		return;
	}
	if (s.settle > 0) {
		s.settle--;
		return;
	}
	const err = s.sink.error();
	if (err) return fail('The encoder failed: ' + err.message);
	if (!sinkHasRoom(s.sink.pending(), s.sink.limit)) return;
	if (s.reading) {
		// picture i is on its way back from the gpu; a device that never answers is not waited for
		if (performance.now() - s.reading > READ_WAIT) readLost(s);
		return;
	}
	const main = /** @type {any} */ (get(globalRenderer));
	const dom = /** @type {any} */ (frameCanvas(main));
	const renderer = frameRenderer(main);
	const { w, h } = s.plan.size;
	const crop = coverRect(dom.width, dom.height, w, h);
	// which way this canvas can be filmed (filmCheck.js); picture i is held while a look is answered
	const way = s.watch.at(dom, renderer);
	if (way === 'pending') return;
	if (way === 'none') return fail(CANNOT_FILM);
	// 'slow' is read on the gpu. So is 'undecided' (one colour both ways, e.g. a long black start), where
	// there is a gpu: that reading is right in every browser, the fast copy may be the empty one
	if (way === 'slow' || (way === 'undecided' && s.gpuOff !== renderer)) {
		s.sure = way === 'slow';
		// the reader of the renderer that draws now (the view may have changed since the last picture)
		const read = filmReaderFor(s, renderer)?.read(crop, w, h, { unpremultiply: !!s.plan.alpha }) ?? null;
		if (read) {
			const no = ++s.readNo;
			s.reading = performance.now();
			read.then(
				(/** @type {Uint8ClampedArray<ArrayBuffer>} */ px) => {
					if (session !== s || no !== s.readNo) return;
					s.reading = 0;
					s.ctx.putImageData(new ImageData(px, w, h), 0, 0);
					keep(s);
				},
				() => void (session === s && no === s.readNo && readLost(s))
			);
			return;
		}
		if (s.sure) return fail(CANNOT_FILM);
		s.gpuOff = renderer; // undecided and no gpu reading: the fast copy, as before
	}
	if (s.plan.alpha) s.ctx.clearRect(0, 0, w, h);
	s.ctx.drawImage(dom, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, w, h);
	keep(s);
}

/** longest wait for one picture from the gpu (a lost device, a browser that never answers) */
const READ_WAIT = 3000;

/** picture i did not come back from the gpu: the words where only the gpu holds the picture, else the
 * same picture is drawn again and copied the fast way @param {ExportSession} s */
function readLost(s) {
	s.reading = 0;
	s.readNo++;
	// the view was left since (its device went with it): the picture is drawn again on the view of now
	if (frameRenderer(get(globalRenderer)) !== s.readerOf) return;
	if (s.sure) return fail(CANNOT_FILM);
	s.gpuOff = s.readerOf;
}

/** picture i is in s.canvas: captions, into the file, on to the next @param {ExportSession} s */
function keep(s) {
	const { w, h } = s.plan.size;
	if (s.prefs.captions && s.seq) burnCaptionsAt?.(s.ctx, w, h, s.seq, s.ranges ? rangeTime(s.i, s.plan.fps, s.ranges) : timelineTime(s.i, s.plan.fps, s.seq));
	try {
		s.sink.add(s.canvas, s.i);
	} catch (e) {
		return fail('The encoder failed: ' + (e instanceof Error ? e.message : String(e)));
	}
	if (!s.thumbnail && s.i >= Math.floor(s.plan.frames * 0.4)) s.thumbnail = thumbnailOf(s.canvas);
	s.i++;
	const done = s.i >= s.plan.frames;
	const now = performance.now();
	if (now - s.lastPublish > 100 || done) {
		s.lastPublish = now;
		recordingState.update((st) => ({
			...st,
			status: 'recording',
			progress: s.i / s.plan.frames,
			elapsed: s.i / s.plan.fps,
			frames: s.i
		}));
	}
	if (done) void finish();
}

/* ------------------------------------------------------------ the ending ---- */

function teardown() {
	const s = session;
	if (!s) return;
	s.own?.stop();
	setFrameHooks(null);
	session = null;
	frameExact.set(false);
	if (s.seq) {
		releaseScrub();
		previewShots.set(s.shotsWere);
	}
	s.restore();
	s.canvas.remove();
	s.reader?.dispose();
}

/**
 * 77 K6: the sequence's captions as a .vtt on the FILE's clock (Film's chosen shots back to back, a loop
 * repeated), named like the video; kept beside it in the Explorer. Null when the take has no cues.
 * @param {ExportSession} s @param {string} videoName
 */
async function captionsFile(s, videoName) {
	const [sf, mix, ac] = await Promise.all([import('../subtitleFormat.js'), import('../cut/mixCore.js'), import('./exportAudioCore.js')]);
	const cues = mix.fileCues(sf.cuesOfSequence(s.seq), ac.timelineSegments(s.seq, s.plan.frames / s.plan.fps, s.ranges));
	if (!cues.length) return null;
	const text = sf.formatVtt(cues);
	const name = videoName.replace(/\.[a-z0-9]+$/i, '') + '.vtt';
	const blob = new Blob([text], { type: 'text/vtt' });
	const saved = await saveToExplorer(new TextEncoder().encode(text), name, null, 'text/vtt', 'text');
	return { name, url: URL.createObjectURL(blob), cues: cues.length, itemId: saved.itemId, text };
}

async function finish() {
	const s = session;
	if (!s || s.phase !== 'rendering') return;
	s.phase = 'finishing';
	recordingState.update((st) => ({ ...st, status: 'finishing', progress: 1 }));
	teardown();
	try {
		const out = await s.sink.finish();
		const name = s.named ? s.named + '.' + out.ext : recordingFileName(s.prefs.mode, new Date(), out.ext);
		const blob = new Blob([/** @type {BlobPart} */ (out.bytes)], { type: out.mime });
		const kind = out.mime.startsWith('video/') ? 'video' : out.mime.startsWith('image/') ? 'image' : '';
		const saved = kind
			? await saveToExplorer(out.bytes, name, s.thumbnail, out.mime, kind)
			: { itemId: null, note: 'A .zip is not kept in the Explorer: download it.' };
		const vtt = s.prefs.captionsFile && s.seq ? await captionsFile(s, name) : null;
		recordingState.set({
			...IDLE_RECORDING,
			status: 'done',
			progress: 1,
			elapsed: s.plan.duration,
			duration: s.plan.duration,
			frames: s.plan.frames,
			result: {
				name,
				url: URL.createObjectURL(blob),
				blob,
				bytes: blob.size,
				durationMs: Math.round((s.plan.frames / s.plan.fps) * 1000),
				width: s.plan.size.w,
				height: s.plan.size.h,
				fps: s.plan.fps,
				mime: out.mime,
				itemId: saved.itemId,
				savedNote: [s.soundNote || out.extra?.soundNote, saved.note].filter(Boolean).join(' '),
				sound: out.extra?.sound ?? null,
				format: s.plan.format,
				frames: s.plan.frames,
				exact: true,
				encoder: s.sink.label,
				// 77 K6: frames written (the frame-count check) and frames held for a clip / title still loading
				written: s.i,
				held: s.held,
				vtt
			}
		});
		nextInJob();
	} catch (e) {
		recordingState.set({
			...IDLE_RECORDING,
			status: 'error',
			error: `Could not finish the ${/** @type {any} */ (FORMAT_INFO)[s.plan.format]?.label ?? 'file'}: ` + (e instanceof Error ? e.message : String(e))
		});
	}
}

/** fix-film: the ranges the next file of Film's export job films (null = the whole timeline) @param {any} prefs */
function jobRanges(prefs) {
	const job = get(exportJob);
	if (!job || prefs.mode !== 'timeline' || job.sequence !== prefs.sequence) return null;
	const next = job.queue[job.done];
	return Array.isArray(next) && next.length ? next : null;
}

/** fix-film: one file of a per-shot job is done — start the next (every file lands in Explorer ▸ Recordings) */
function nextInJob() {
	const job = get(exportJob);
	if (!job) return;
	const done = job.done + 1;
	exportJob.set({ ...job, done });
	if (done < job.queue.length) setTimeout(() => void startExport(), 0);
	else exportJob.set(null); // the last file: the dialog is an ordinary export again
}

/** @param {string} reason */
function fail(reason) {
	const s = session;
	if (!s) return;
	if (s.ranges) exportJob.set(null); // a failed or cancelled file ends the job
	s.sink.cancel();
	teardown();
	recordingState.set({ ...IDLE_RECORDING, status: reason ? 'error' : 'idle', error: reason });
}

/** Cancel the running export; nothing is saved. */
export function cancelExport() {
	fail('');
}

/** test/debug read: the live export's numbers (null when idle) */
export function exportDebug() {
	const s = session;
	return s
		? { phase: s.phase, frame: s.i, frames: s.plan.frames, path: s.plan.path, size: s.plan.size, pending: s.sink.pending(), alpha: s.plan.alpha, posed: s.posed, drawn: rendererFrame(), settle: s.settle, visible: typeof document === 'undefined' ? null : document.visibilityState }
		: null;
}
