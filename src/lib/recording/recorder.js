// 36-share (B13) — THE RECORDER: a turntable or a flythrough of the viewport, written to a webm by
// MediaRecorder over a canvas, saved to the Explorer and offered as a download.
//
// How a frame gets into the file. The drawing buffer is not preserved, so the canvas can only be
// read inside the frame that drew it: `RecordingDriver.svelte` (mounted in Scene) calls
// `recordingBeforeRender()` from a stage between the main stage and the render stage — the camera
// is posed AFTER OrbitControls' own update, so the frame shows exactly our pose — and
// `recordingAfterRender()` from a stage after the render stage, which copies the fresh frame into
// an output canvas of the chosen size (centre-cropped, never stretched) and asks its capture track
// for a frame. A frame the app did not render (paused, throttled, a load holding frames) is
// detected by `renderer.info.render.frame` standing still and is skipped, never captured blank.
//
// Time is WALL time: the camera is where it should be at `now - t0`, so the motion keeps its speed
// when frames drop and the file's length is the requested length (MediaRecorder stamps frames by
// wall clock too). Chrome writes the webm with no Duration; `fixWebmDuration` adds it afterwards.
//
// Everything here is LOCAL: the camera is this viewer's, nothing is sent, nothing is undone. The
// Explorer item is a local library file like any other (private until shared).
import * as THREE from 'three';
import { frameCanvas, frameCount, frameRenderer } from '../render/view.js'; // 100 C1: the Cinematic view's canvas when it draws
import { wayWatch, CANNOT_FILM } from '../render/filmCheck.js';
import { filmReaderFor } from '../render/gpuFilm.js';
import { get } from 'svelte/store';
import { globalCamera, globalRenderer, globalScene, objectsGroup, orbitControls, selectedObjects, isVRMode, isLocked, TControls, cameraClaim } from '../../stores/sceneStore';
import { recordingState, recordingPrefs, IDLE_RECORDING, recordingDriver, setFrameHooks, setMomentTap, registerRecordingDriver, frameHooksNow, momentTapNow, setLiveTake, exportOwnsFrames } from './recordingStores.js';
import { recordingClean, setMarkersHidden, markersAreHidden } from '../helperLayer';
import {
	coerceRecordingPrefs,
	outputSize,
	coverRect,
	dprBoost,
	bitrateFor,
	pickMimeType,
	pickAvMimeType,
	recordingFileName,
	planOrbit,
	turntablePose,
	planFlythrough,
	flythroughPose,
	sphereOfBoxes,
	takeWatch,
	takeTimer,
	NO_PICTURES
} from './recordingCore.js';
import { fixWebmDuration } from './webmDuration.js';
import { sequences } from '../sequences';
import { findSequence } from '../sequenceCore';
import { bookmarks as cameraBookmarks } from '../cameraBookmarks';
// 77 C1: captions burned into the copied frame
/** 77 C1: the caption painter, loaded by the first recording that burns captions in (lazy chunk) @type {((ctx: CanvasRenderingContext2D, w: number, h: number) => void) | null} */
let burnLiveCaptions = null;

export const RECORDINGS_FOLDER = 'Recordings';

// boot-diet-191: the driver, the frame hooks and the moment tap live in recordingStores.js (a leaf on the boot
// path, with the two per-frame stages RecordingDriver.svelte runs); this module loads with the first take and
// plugs its live session into those stages (setLiveTake, at the end of this file).
export { recordingDriver, setFrameHooks, setMomentTap, registerRecordingDriver, exportOwnsFrames };

/**
 * The live recording. One at a time.
 * @typedef {{
 *   prefs: import('./recordingCore.js').RecordingPrefs, durationMs: number, frameMs: number,
 *   pose: ((t: number) => {position: number[], target: number[], fov?: number | null}) | null,
 *   out: {w: number, h: number}, canvas: HTMLCanvasElement, ctx: CanvasRenderingContext2D,
 *   stream: MediaStream, track: any, manual: boolean, recorder: MediaRecorder, chunks: Blob[], mime: string, ext: string,
 *   phase: 'preparing' | 'recording' | 'finishing', t0: number, lastCapture: number, lastRenderFrame: number,
 *   frames: number, thumbnail: string | null, lastPublish: number, cancelled: boolean, stopAt: number,
 *   watch: ReturnType<typeof wayWatch>, reader?: ReturnType<typeof filmReaderFor>, readerOf?: any, gpuOff?: any, shot: number, shown: number,
 *   puts: Promise<void>, stopped?: boolean, own?: ReturnType<typeof takeTimer>,
 *   restore: () => void, onStop: Promise<void>, prepFrames: number, primeAt: number, priming: boolean,
 *   open: () => {stream: MediaStream, track: any, manual: boolean, recorder: MediaRecorder},
 *   sound: {dispose: () => void} | null, soundNote: string
 * }} LiveSession
 */
/** @type {LiveSession | null} */
let session = null;

/** @returns {boolean} */
export function isRecording() {
	return !!session;
}

/**
 * Why a recording cannot start right now, or '' when it can.
 * @param {import('./recordingCore.js').RecordingPrefs} [prefs]
 */
export function recordingBlocker(prefs) {
	if (session || frameHooksNow()) return 'A recording is already running.';
	if (typeof MediaRecorder === 'undefined') return 'This browser cannot record video (no MediaRecorder).';
	if (!pickMimeType((m) => MediaRecorder.isTypeSupported(m))) return 'This browser cannot record webm or mp4 video.';
	const r = /** @type {any} */ (get(globalRenderer));
	if (!r?.domElement?.captureStream) return 'The viewport cannot be captured in this browser.';
	return sceneBlocker(prefs);
}

/**
 * 65 M4: why the viewport cannot be filmed right now (either recorder), or ''.
 * @param {import('./recordingCore.js').RecordingPrefs} [prefs]
 */
export function sceneBlocker(prefs) {
	if (session || frameHooksNow()) return 'A recording is already running.';
	if (!get(globalRenderer)) return 'The viewport is not ready yet.';
	if (get(isVRMode)) return 'Leave VR to record. The headset owns the camera.';
	if (get(isLocked) === true) return 'Leave Play to record. The recorder drives the editor camera.';
	if (!get(orbitControls) || !get(globalCamera)) return 'The viewport is not ready yet.';
	if (prefs?.mode === 'flythrough' && !flythroughViews()) return 'A flythrough needs at least two saved camera views (right-click the viewport ▸ Camera bookmarks ▸ Save current view).';
	if (prefs?.mode === 'timeline' && !findSequence(get(sequences), prefs.sequence))
		return Object.keys(get(sequences)).length ? 'Pick the timeline to film.' : 'There is no timeline yet: make one in the Timeline editor (Windows ▸ Timeline).';
	return '';
}

/* --------------------------------------------------------------- planning ---- */

/** the saved camera views, in order. boot-diet-191: a static import again — this module itself loads with the
 * first take now (off the boot graph), so the views are there when the dialog first asks for a flythrough */
const bookmarksStore = /** @type {any} */ (cameraBookmarks);

function flythroughViews() {
	const list = bookmarksStore ? /** @type {any[]} */ (get(bookmarksStore)) : [];
	return planFlythrough(list);
}

/** world boxes of what a turntable orbits: the selection, else every visible object @param {'selection'|'scene'} target */
function framedBoxes(target) {
	const group = /** @type {any} */ (get(objectsGroup));
	if (!group) return [];
	const selected = /** @type {string[]} */ (get(selectedObjects) || []);
	const pick =
		target === 'selection' && selected.length
			? selected.map((uuid) => group.getObjectByProperty('uuid', uuid)).filter(Boolean)
			: group.children.filter((/** @type {any} */ c) => c.visible !== false);
	const box = new THREE.Box3();
	/** @type {{min: number[], max: number[]}[]} */
	const out = [];
	for (const obj of pick) {
		box.setFromObject(obj);
		if (!box.isEmpty()) out.push({ min: box.min.toArray(), max: box.max.toArray() });
	}
	return out;
}

/**
 * The camera path of a take, as a function of t ∈ [0, 1]; null when the take does not move the
 * camera (a timeline: its shots, or the view as it is).
 * @param {import('./recordingCore.js').RecordingPrefs} prefs
 */
export function planPose(prefs) {
	if (prefs.mode === 'timeline') return null;
	const camera = /** @type {any} */ (get(globalCamera));
	const controls = /** @type {any} */ (get(orbitControls));
	if (prefs.mode === 'flythrough') {
		const path = flythroughViews();
		if (!path) return null;
		return (/** @type {number} */ t) => flythroughPose(path, t);
	}
	const sphere = sphereOfBoxes(framedBoxes(prefs.target)) ?? { center: /** @type {[number, number, number]} */ (controls.target.toArray()), radius: 2 };
	const orbit = planOrbit({
		position: camera.position.toArray(),
		center: sphere.center,
		radius: sphere.radius,
		fovDeg: camera.fov,
		aspect: camera.aspect,
		frame: prefs.frame,
		revolutions: prefs.revolutions,
		direction: prefs.direction
	});
	return (/** @type {number} */ t) => turntablePose(orbit, t);
}

/**
 * Take the viewport over for a take: the editor camera stops answering the mouse, the pixel ratio
 * grows so the cropped region holds the output's pixels, the editor helpers hide, and (65 M4)
 * `transparent` drops the sky and the fog. Returns the restore, which puts every one of those back.
 * Shared by the live recorder and the frame-exact export (offlineRender.js).
 * @param {{hideHelpers: boolean, transparent?: boolean}} prefs @param {{w: number, h: number}} out
 * @returns {() => void}
 */
export function takeOverScene(prefs, out) {
	const driver = recordingDriver(); // boot-diet-191: the driver lives in recordingStores.js
	const camera = /** @type {any} */ (get(globalCamera));
	const controls = /** @type {any} */ (get(orbitControls));
	const dom = /** @type {HTMLCanvasElement} */ (/** @type {any} */ (get(globalRenderer)).domElement);
	// --- the scene as the recording wants it, every change remembered for the restore
	const saved = {
		position: camera.position.clone(),
		target: controls.target.clone(),
		fov: camera.fov,
		enabled: controls.enabled,
		dpr: driver ? driver.getDpr() : 0,
		markers: markersAreHidden()
	};
	controls.enabled = false;
	cameraClaim.update((n) => n + 1);
	/** @type {number | null} */
	let boostedDpr = null;
	if (driver) {
		const boost = dprBoost({ w: dom.clientWidth, h: dom.clientHeight }, saved.dpr || window.devicePixelRatio || 1, out);
		if (boost > 1.001) {
			boostedDpr = (saved.dpr || window.devicePixelRatio || 1) * boost;
			driver.setDpr(boostedDpr);
		}
	}
	if (prefs.hideHelpers) {
		recordingClean.set(true);
		setMarkersHidden(true);
	}

	const scene = /** @type {any} */ (get(globalScene));
	const sky = prefs.transparent && scene ? { background: scene.background, fog: scene.fog } : null;
	if (sky) {
		scene.background = null;
		scene.fog = null;
	}

	return function restoreScene() {
		const cam = /** @type {any} */ (get(globalCamera));
		const ctl = /** @type {any} */ (get(orbitControls));
		if (cam) {
			cam.position.copy(saved.position);
			if (typeof saved.fov === 'number' && cam.fov !== saved.fov) {
				cam.fov = saved.fov;
				cam.updateProjectionMatrix();
			}
		}
		if (ctl) {
			ctl.target.copy(saved.target);
			ctl.enabled = saved.enabled;
			ctl.update?.();
		}
		// put the pixel ratio back only if nothing else (the quality governor) moved it meanwhile
		const drvNow = recordingDriver(); // the driver at restore time, as before
		if (drvNow && boostedDpr !== null && Math.abs(drvNow.getDpr() - boostedDpr) < 1e-6) drvNow.setDpr(saved.dpr);
		if (prefs.hideHelpers) {
			recordingClean.set(false);
			setMarkersHidden(saved.markers);
		}
		if (sky && scene) {
			scene.background = sky.background;
			scene.fog = sky.fog;
		}
		setGizmoHidden(false);
	};
}

/* ------------------------------------------------------------------- start ---- */

/**
 * Start recording with the remembered options (or `override`). Resolves when the recording has
 * STARTED (or refused, with the reason in `recordingState.error`); the file arrives later through
 * `recordingState` (status 'done').
 * @param {Partial<import('./recordingCore.js').RecordingPrefs>} [override]
 * @returns {Promise<boolean>}
 */
export async function startRecording(override) {
	const prefs = coerceRecordingPrefs({ ...get(recordingPrefs), ...(override || {}) });
	const blocked = recordingBlocker(prefs);
	if (!blocked && prefs.captions && !burnLiveCaptions) burnLiveCaptions = (await import('../captionBurn.js')).burnLiveCaptions;
	if (blocked) {
		recordingState.set({ ...IDLE_RECORDING, status: 'error', error: blocked });
		return false;
	}
	const renderer = /** @type {any} */ (get(globalRenderer));
	const camera = /** @type {any} */ (get(globalCamera));
	const controls = /** @type {any} */ (get(orbitControls));
	const pose = planPose(prefs);
	if (!pose && prefs.mode !== 'timeline') {
		recordingState.set({ ...IDLE_RECORDING, status: 'error', error: 'Nothing to record along.' });
		return false;
	}
	let picked = /** @type {{mime: string, ext: string}} */ (pickMimeType((m) => MediaRecorder.isTypeSupported(m)));
	// 102b-sound: the scene's own sound (music and sound effects, never voices or a mic) as a second track
	const sound = prefs.sound ? await openSound(prefs) : { audio: null, note: '' };
	if (sound.audio) {
		const av = pickAvMimeType((m) => MediaRecorder.isTypeSupported(m));
		if (av) picked = av;
		else {
			sound.audio.dispose();
			sound.audio = null;
			sound.note = 'No sound: this browser cannot record audio into a video, so the take is silent.';
		}
	}
	// the take may have been refused or another started while the sound was being set up
	if (session || frameHooksNow()) {
		sound.audio?.dispose();
		recordingState.set({ ...IDLE_RECORDING, status: 'error', error: 'A recording is already running.' });
		return false;
	}
	const dom = /** @type {HTMLCanvasElement} */ (frameCanvas(renderer));
	const out = outputSize(prefs.resolution, { w: dom.width, h: dom.height });

	const restoreScene = takeOverScene(prefs, out);

	const canvas = document.createElement('canvas');
	canvas.width = out.w;
	canvas.height = out.h;
	canvas.id = 'recording-canvas';
	canvas.style.cssText = 'position:fixed;left:-100000px;top:0;width:2px;height:2px;pointer-events:none';
	document.body.appendChild(canvas);
	const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext('2d', { alpha: false }));
	ctx.fillStyle = '#000';
	ctx.fillRect(0, 0, out.w, out.h);
	/** @type {Blob[]} */
	const chunks = [];
	/** @type {(v?: any) => void} */
	let stopped = () => {};
	const onStop = /** @type {Promise<void>} */ (new Promise((resolve) => (stopped = resolve)));
	// the stream of the film's canvas and its recorder. Made here to hear a refusal before anything is
	// taken over, and made AGAIN when the first picture is in the canvas (begin): a stream begins with
	// the canvas as it was when the stream was made, which here is still black
	const open = () => {
		let stream = canvas.captureStream(0);
		let track = /** @type {any} */ (stream.getVideoTracks()[0]);
		const manual = typeof track?.requestFrame === 'function';
		if (!manual) {
			stream.getTracks().forEach((t) => t.stop());
			stream = canvas.captureStream(prefs.fps);
			track = stream.getVideoTracks()[0];
		}
		if (sound.audio) stream.addTrack(sound.audio.track);
		try {
			const recorder = new MediaRecorder(stream, { mimeType: picked.mime, videoBitsPerSecond: bitrateFor(out, prefs.fps, prefs.quality) });
			recorder.ondataavailable = (e) => {
				if (e.data && e.data.size) chunks.push(e.data);
			};
			recorder.onstop = () => stopped();
			return { stream, track, manual, recorder };
		} catch (e) {
			stream.getVideoTracks().forEach((t) => t.stop());
			throw e;
		}
	};
	let made;
	try {
		made = open();
	} catch (e) {
		sound.audio?.dispose();
		canvas.remove();
		restoreScene();
		recordingState.set({ ...IDLE_RECORDING, status: 'error', error: 'The video encoder refused these settings: ' + (e instanceof Error ? e.message : String(e)) });
		return false;
	}
	const { stream, track, manual, recorder } = made;

	session = {
		prefs,
		durationMs: prefs.duration * 1000,
		frameMs: 1000 / prefs.fps,
		pose,
		out,
		canvas,
		ctx,
		stream,
		track,
		manual,
		recorder,
		chunks,
		mime: picked.mime,
		ext: picked.ext,
		phase: 'preparing',
		t0: 0,
		lastCapture: -Infinity,
		lastRenderFrame: -1,
		watch: wayWatch(),
		puts: Promise.resolve(),
		shot: 0,
		shown: 0,
		frames: 0,
		thumbnail: null,
		lastPublish: 0,
		cancelled: false,
		stopAt: 0,
		restore: restoreScene,
		onStop,
		prepFrames: 0,
		primeAt: 0,
		priming: false,
		open,
		sound: sound.audio,
		soundNote: sound.note
	};
	document.addEventListener('visibilitychange', onVisibility);
	// the take's OWN timer: its start and its length were counted by the picture loop alone, and a view that draws
	// nothing left it at "preparing" for ever
	const s = session;
	const own = (s.own = takeTimer(() => {
		if (session !== s) return own.stop();
		const what = takeWatch({ phase: s.phase, quiet: own.quiet(), elapsed: performance.now() - s.t0, durationMs: s.durationMs, frames: s.frames });
		if (what === 'finish') void finish();
		else if (what === 'stop') abort('Recording stopped: ' + NO_PICTURES);
	}));
	recordingState.set({ ...IDLE_RECORDING, status: 'preparing', duration: prefs.duration });
	// 102b-sound: the session now starts after an await (the sound), so the renders the Start click caused may
	// have run before it existed: ask for the next frame, as the frame-exact export does
	recordingDriver()?.invalidate?.();
	return true;
}

/**
 * 102b-sound: the scene-sound track for a take, when the scene has sound. A timeline whose audio track
 * holds a clip starts the audio context itself (its first sound plays a moment into the take), so the
 * context is made here first, from the Start click.
 * @param {import('./recordingCore.js').RecordingPrefs} prefs
 * @returns {Promise<{audio: {track: MediaStreamTrack, dispose: () => void} | null, note: string}>}
 */
async function openSound(prefs) {
	try {
		const sa = await import('./sceneAudio.js');
		if (prefs.mode === 'timeline' && timelineHasSound(prefs.sequence)) (await import('../audioEngine')).ensureAudioContext();
		return { audio: await sa.openSceneAudioTrack(), note: '' };
	} catch (e) {
		return { audio: null, note: 'No sound: ' + (e instanceof Error ? e.message : String(e)) };
	}
}

/** does the timeline carry a sound clip on an audible track? @param {string} id */
export function timelineHasSound(id) {
	const seq = /** @type {any} */ (findSequence(get(sequences), id));
	return !!seq?.tracks?.some((/** @type {any} */ t) => t.kind === 'audio' && !t.muted && t.items?.some((/** @type {any} */ i) => i.sound));
}

function onVisibility() {
	if (document.visibilityState === 'hidden' && session && session.phase !== 'finishing') abort('Recording stopped: the tab was hidden, and a hidden tab draws no frames.');
}

/** @type {{obj: any, was: boolean} | null} */
let gizmoHidden = null;
/** the transform gizmo's visuals live in `getHelper()`, not on the controls (three r16x+) @param {boolean} hide */
export function setGizmoHidden(hide) {
	if (hide) {
		const tc = /** @type {any} */ (get(TControls));
		const gizmo = tc?.getHelper?.() ?? tc;
		if (!gizmo) return;
		if (!gizmoHidden || gizmoHidden.obj !== gizmo) gizmoHidden = { obj: gizmo, was: gizmo.visible };
		gizmo.visible = false;
	} else if (gizmoHidden) {
		gizmoHidden.obj.visible = gizmoHidden.was;
		gizmoHidden = null;
	}
}

/* -------------------------------------------------------------- per frame ---- */

/** @param {{position: number[], target: number[], fov?: number | null}} p */
export function applyPose(p) {
	const camera = /** @type {any} */ (get(globalCamera));
	const controls = /** @type {any} */ (get(orbitControls));
	if (!camera || !controls) return;
	camera.position.fromArray(p.position);
	controls.target.fromArray(p.target);
	camera.lookAt(controls.target);
	if (typeof p.fov === 'number' && Number.isFinite(p.fov) && camera.fov !== p.fov) {
		camera.fov = p.fov;
		camera.updateProjectionMatrix();
	}
	camera.updateMatrixWorld();
}

/** the driver's pose stage: after OrbitControls' update, before the render */
function sessionBeforeRender() {
	const s = session;
	if (!s) return;
	s.own?.ran();
	if (get(isVRMode)) return abort('Recording stopped: VR started.');
	if (get(isLocked) === true) return abort('Recording stopped: Play started.');
	if (s.prefs.hideHelpers) setGizmoHidden(true);
	if (s.phase === 'preparing') {
		if (s.pose) applyPose(s.pose(0));
		// a few frames for a pixel-ratio change to reach the canvas and the composer's targets; then the
		// first picture is put into the film's canvas (firstPicture) and the recorder starts on it
		if (++s.prepFrames >= 4 && !s.primeAt) s.primeAt = performance.now();
		return;
	}
	if (s.phase !== 'recording') return;
	const t = Math.min(1, (performance.now() - s.t0) / s.durationMs);
	if (s.pose) applyPose(s.pose(t));
}

/** the recorder starts: the film's canvas holds the first picture @param {LiveSession} s */
function begin(s) {
	if (session !== s || s.phase !== 'preparing') return;
	// a new stream of the canvas now that it holds the first picture (see `open`)
	try {
		const next = s.open();
		s.stream.getVideoTracks().forEach((t) => t.stop());
		Object.assign(s, next);
	} catch (e) {
		return abort('The video encoder refused these settings: ' + (e instanceof Error ? e.message : String(e)));
	}
	s.phase = 'recording';
	s.recorder.start(500);
	if (s.manual) s.track.requestFrame();
	s.t0 = performance.now();
	// 65: a timeline take (the fallback where WebCodecs is missing) plays it live, as a preview
	if (s.prefs.mode === 'timeline') {
		const id = s.prefs.sequence;
		void import('../sequencePlayer').then((m) => m.playSequence(id, { mode: 'preview' }));
	}
	recordingState.update((st) => ({ ...st, status: 'recording' }));
}

/** longest wait for the first picture (a look being answered, a gpu that never answers): then the film
 * starts on what is there */
const FIRST_WAIT = 3000;

/**
 * Before the recorder starts, the view's picture is put into the film's canvas: the film never begins
 * with the canvas's own black while the first look is answered or the first gpu picture is on its way.
 * Called in the capture stage of the frames after the preparing ones. @param {LiveSession} s
 */
function firstPicture(s) {
	const renderer = /** @type {any} */ (get(globalRenderer));
	if (!renderer) return;
	// the wait is over, also while a gpu picture is still on its way (a gpu that never answers): the film
	// starts on what is there; begin() is safe for a late answer
	if (performance.now() - s.primeAt > FIRST_WAIT) return begin(s);
	if (s.priming) return;
	const dom = frameCanvas(renderer);
	const drawn = frameRenderer(renderer);
	const crop = coverRect(dom.width, dom.height, s.out.w, s.out.h);
	const way = s.watch.at(dom, drawn);
	if (way === 'pending') return;
	if (way === 'none') return abort(CANNOT_FILM);
	const fast = () => {
		s.ctx.drawImage(dom, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, s.out.w, s.out.h);
		if (s.prefs.captions) burnLiveCaptions?.(s.ctx, s.out.w, s.out.h);
		begin(s);
	};
	const reader = way === 'fast' || s.gpuOff === drawn ? null : filmReaderFor(s, drawn);
	if (!reader) return way === 'slow' ? abort(CANNOT_FILM) : fast();
	const failedBefore = reader.stats().failed;
	const read = reader.read(crop, s.out.w, s.out.h);
	if (!read) {
		if (reader.stats().failed === failedBefore) return; // a full ring: the next frame
		if (way === 'slow') return abort(CANNOT_FILM);
		s.gpuOff = drawn;
		return fast();
	}
	s.priming = true;
	read.then(
		(/** @type {Uint8ClampedArray<ArrayBuffer>} */ px) => {
			if (session !== s || s.phase !== 'preparing') return;
			s.priming = false;
			s.ctx.putImageData(new ImageData(px, s.out.w, s.out.h), 0, 0);
			if (s.prefs.captions) burnLiveCaptions?.(s.ctx, s.out.w, s.out.h);
			begin(s);
		},
		() => {
			if (session !== s || s.phase !== 'preparing') return;
			s.priming = false; // the next frame asks again: the view may have changed, or the way is known now
			if (frameRenderer(get(globalRenderer)) !== drawn) return;
			if (way === 'slow') abort(CANNOT_FILM);
			else s.gpuOff = drawn;
		}
	);
}

/** the driver's capture stage: right after the render, while the drawing buffer still holds it */
function sessionAfterRender() {
	const s = session;
	if (s && s.phase === 'preparing' && s.primeAt) return firstPicture(s);
	if (!s || s.phase !== 'recording') return momentTapNow()?.();
	const renderer = /** @type {any} */ (get(globalRenderer));
	if (!renderer) return;
	const frameNo = frameCount(renderer);
	const rendered = frameNo !== s.lastRenderFrame;
	s.lastRenderFrame = frameNo;
	const now = performance.now();
	const elapsed = now - s.t0;
	const last = elapsed >= s.durationMs;
	// capture at the requested rate; a 60 Hz display recording 30 fps takes every other frame
	if (rendered && (now - s.lastCapture >= s.frameMs * 0.92 || last)) {
		const dom = frameCanvas(renderer);
		const drawn = frameRenderer(renderer);
		const crop = coverRect(dom.width, dom.height, s.out.w, s.out.h);
		// which way this canvas can be filmed (filmCheck.js). Only a canvas known to copy right is copied
		// the fast way: while a look is answered, and while nothing can be told (one colour both ways, e.g.
		// a long black start), the gpu way is taken where there is one. It holds the picture in every browser.
		const way = s.watch.at(dom, drawn);
		if (way === 'none') return abort(CANNOT_FILM);
		const wantThumb = !s.thumbnail && elapsed >= s.durationMs * 0.4;
		const sure = way === 'slow';
		const no = ++s.shot;
		// the reader of the renderer that draws now (the view may have changed since the last picture)
		const reader = way === 'fast' || s.gpuOff === drawn ? null : filmReaderFor(s, drawn);
		if (sure && !reader) return abort(CANNOT_FILM);
		const failedBefore = reader?.stats().failed ?? 0;
		const read = reader?.read(crop, s.out.w, s.out.h) ?? null;
		const broke = !!reader && !read && reader.stats().failed !== failedBefore;
		if (broke) {
			if (sure) return abort(CANNOT_FILM);
			s.gpuOff = drawn; // not known to be needed and not working: the fast copy, as before
		}
		if (read) {
			// 1 to 3 pictures behind, put into the film in order
			const { w, h } = s.out;
			s.puts = s.puts
				.then(() => read)
				.then(
					(/** @type {Uint8ClampedArray<ArrayBuffer>} */ px) => {
						if (session !== s || s.stopped || no < s.shown) return; // never over a newer picture
						s.shown = no;
						s.ctx.putImageData(new ImageData(px, w, h), 0, 0);
						if (s.prefs.captions) burnLiveCaptions?.(s.ctx, w, h);
						if (s.manual) s.track.requestFrame();
						if (wantThumb && !s.thumbnail) s.thumbnail = thumbnailOf(s.canvas);
					},
					() => {
						// a picture of a view that was left since (its device went with it) is only lost; the film goes on
						if (session !== s || s.readerOf !== drawn || frameRenderer(renderer) !== drawn) return;
						if (sure) abort(CANNOT_FILM);
						else s.gpuOff = drawn;
					}
				);
			s.frames++;
			s.lastCapture = now;
		} else if (reader && !broke) {
			s.lastCapture = now; // a full ring skips this picture, never a stop
		} else {
			s.shown = no;
			s.ctx.drawImage(dom, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, s.out.w, s.out.h);
			if (s.prefs.captions) burnLiveCaptions?.(s.ctx, s.out.w, s.out.h);
			if (s.manual) s.track.requestFrame();
			s.lastCapture = now;
			s.frames++;
			if (wantThumb) s.thumbnail = thumbnailOf(s.canvas);
		}
	}
	if (now - s.lastPublish > 100 || last) {
		s.lastPublish = now;
		recordingState.update((st) => ({ ...st, progress: Math.min(1, elapsed / s.durationMs), elapsed: Math.min(elapsed, s.durationMs) / 1000, frames: s.frames }));
	}
	if (last) finish();
}

/** a small picture for the Explorer card @param {HTMLCanvasElement} src */
export function thumbnailOf(src) {
	try {
		const scale = Math.min(1, 160 / Math.max(src.width, src.height));
		const c = document.createElement('canvas');
		c.width = Math.max(1, Math.round(src.width * scale));
		c.height = Math.max(1, Math.round(src.height * scale));
		c.getContext('2d')?.drawImage(src, 0, 0, c.width, c.height);
		return c.toDataURL('image/webp', 0.75);
	} catch {
		return null;
	}
}

/* ------------------------------------------------------------ the ending ---- */

function teardown() {
	const s = session;
	if (!s) return;
	s.own?.stop();
	document.removeEventListener('visibilitychange', onVisibility);
	if (s.prefs.mode === 'timeline') {
		const id = s.prefs.sequence;
		void import('../sequencePlayer').then((m) => m.stopSequence(id, { restore: true }));
	}
	s.stream.getTracks().forEach((t) => t.stop());
	s.sound?.dispose();
	s.canvas.remove();
	s.reader?.dispose();
	s.restore();
	session = null;
}

/** longest wait at the end of a film for pictures still on their way back from the gpu */
const PUTS_WAIT = 3000;

async function finish() {
	const s = session;
	if (!s || s.phase !== 'recording') return;
	s.phase = 'finishing';
	s.stopAt = performance.now();
	recordingState.update((st) => ({ ...st, status: 'finishing', progress: 1 }));
	// the gpu way's last pictures land before the file closes; a lost device or a browser that never
	// answers is not waited for: the file closes with what is there
	await Promise.race([s.puts.catch(() => {}), new Promise((r) => setTimeout(r, PUTS_WAIT))]);
	s.stopped = true;
	try {
		s.recorder.stop();
	} catch {
		/* already inactive */
	}
	await s.onStop;
	// a film shorter than the look at its first picture: never saved empty
	if ((await s.watch.answer()) === 'none' && !s.cancelled) {
		s.cancelled = true;
		recordingState.set({ ...IDLE_RECORDING, status: 'error', error: CANNOT_FILM });
	}
	teardown();
	if (s.cancelled) return;
	try {
		const durationMs = Math.round(Math.min(s.stopAt - s.t0, s.durationMs + s.frameMs));
		const raw = new Uint8Array(await new Blob(s.chunks).arrayBuffer());
		const bytes = s.ext === 'webm' ? fixWebmDuration(raw, durationMs) : raw;
		const type = s.mime.split(';')[0];
		const blob = new Blob([/** @type {BlobPart} */ (bytes)], { type });
		const name = recordingFileName(s.prefs.mode, new Date(), s.ext);
		const saved = await saveToExplorer(bytes, name, s.thumbnail, type);
		recordingState.set({
			...IDLE_RECORDING,
			status: 'done',
			progress: 1,
			elapsed: durationMs / 1000,
			duration: s.prefs.duration,
			frames: s.frames,
			result: {
				name,
				url: URL.createObjectURL(blob),
				blob,
				bytes: blob.size,
				durationMs,
				width: s.out.w,
				height: s.out.h,
				fps: s.prefs.fps,
				mime: type,
				itemId: saved.itemId,
				savedNote: [s.soundNote, saved.note].filter(Boolean).join(' '),
				sound: s.sound ? s.mime.split('codecs=')[1]?.split(',')[1] ?? 'audio' : null
			}
		});
	} catch (e) {
		recordingState.set({ ...IDLE_RECORDING, status: 'error', error: 'Could not finish the video: ' + (e instanceof Error ? e.message : String(e)) });
	}
}

/**
 * The file in the Explorer's Recordings folder, as a `video` item.
 * @param {Uint8Array} bytes @param {string} name @param {string | null} thumbnail @param {string} type
 * @param {string} [kind] the Explorer kind (65: `image` for a GIF / WebP loop)
 * Kept as an ArrayBuffer (`asBytes`): Safari Private Browsing refuses a Blob in IndexedDB.
 * @returns {Promise<{itemId: string | null, note: string}>}
 */
export async function saveToExplorer(bytes, name, thumbnail, type, kind = 'video') {
	try {
		const explorer = await import('../explorer');
		await explorer.loadExplorer();
		if (bytes.byteLength > explorer.MAX_ITEM_BYTES) {
			return { itemId: null, note: `Not kept in the Explorer: it is over the library's ${Math.round(explorer.MAX_ITEM_BYTES / 1048576)} MB file limit. Download it instead.` };
		}
		const folders = /** @type {any[]} */ (get(explorer.explorerFolders));
		const folder = folders.find((f) => f.name === RECORDINGS_FOLDER && !f.parentId) ?? explorer.createFolder(RECORDINGS_FOLDER, null);
		const buffer = /** @type {ArrayBuffer} */ (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
		const item = await explorer.addItemFromBytes(buffer, name, folder?.id ?? null, { kind, type, thumbnail, allowDuplicate: true, asBytes: true });
		return { itemId: item?.id ?? null, note: `Saved to Explorer ▸ ${RECORDINGS_FOLDER}.` };
	} catch (e) {
		return { itemId: null, note: 'Not kept in the Explorer (' + (e instanceof Error ? e.message : String(e)) + '). Download it instead.' };
	}
}

/** @param {string} reason */
function abort(reason) {
	const s = session;
	if (!s) return;
	s.cancelled = true;
	if (s.phase === 'recording') {
		s.phase = 'finishing';
		try {
			s.recorder.stop();
		} catch {
			/* not started */
		}
	}
	teardown();
	recordingState.set({ ...IDLE_RECORDING, status: reason ? 'error' : 'idle', error: reason });
}

/** Cancel the running recording; nothing is saved. */
export function cancelRecording() {
	const hooks = frameHooksNow();
	if (hooks) return hooks.cancel();
	// 65: an export still loading its encoder has no session yet — going idle is what tells it to stop
	if (!session) return recordingState.set({ ...IDLE_RECORDING });
	abort('');
}

/** Forget a finished/failed result (the dialog's Close / New recording). */
export function resetRecording() {
	const st = get(recordingState);
	if (session || frameHooksNow()) return;
	if (st.result?.url) setTimeout(() => URL.revokeObjectURL(/** @type {string} */ (st.result?.url)), 60000);
	const vtt = st.result?.vtt?.url; // 77 K6: the captions file beside it
	if (vtt) setTimeout(() => URL.revokeObjectURL(vtt), 60000);
	recordingState.set({ ...IDLE_RECORDING });
}

/** Download the finished file. */
export function downloadRecording() {
	const r = get(recordingState).result;
	if (!r) return;
	const a = document.createElement('a');
	a.href = r.url;
	a.download = r.name;
	document.body.appendChild(a);
	a.click();
	a.remove();
}

/** test/debug read: the live session's numbers (null when idle) */
export function recordingDebug() {
	const s = session;
	return s ? { phase: s.phase, frames: s.frames, out: s.out, mime: s.mime, manual: s.manual, sound: !!s.sound } : null;
}

// boot-diet-191: the live session's half of the two stages (the leaf runs the frame hooks first, as before)
setLiveTake({ before: sessionBeforeRender, after: sessionAfterRender });
