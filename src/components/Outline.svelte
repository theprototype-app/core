<script lang="ts">
	import { mainViewStands } from '$lib/render/startAgain.js';
	import { createRenderTarget } from '$lib/render/renderTargets.js'; // 101 F3: the one factory
	import { objectsGroup, selectedObjects, lockedObjects, viewMode, isLocked, editorMode } from '../stores/sceneStore.js';
	import { drawProgramOverlay } from '$lib/programOverlay'; // 77: the cut's overlay
	import { showToast, paletteGlow, aiGlow } from '../stores/appStore.js';
	import { get } from 'svelte/store';
	import { chromiumMajor, postSupported, drawAsWantsAo } from '$lib/viewMode'; // 103 H11: Ambient occlusion only asks for the personal AO pass
	import { registerToneMappingOwner, applyEnvironment } from '$lib/environment';
	// 21/L-C: which camera we are LOOKING THROUGH, so its own look composes on top of
	// the scene's. Exactly how HudLayer resolves an attached HUD — a look on a camera IS
	// a post document keyed by that camera's uuid, so there is no new concept here.
	import { cameraPreview } from '$lib/cameraPreview';
	// P2: while WATCHING a peer, the chain resolves from THEIR look state (camera, view
	// mode, local post switch, Set Look overrides) instead of ours — presence, never data.
	import { specatorMode } from '../stores/appStore.js';
	import { peerLooks, watchedLookOf } from '$lib/lookPresence';
	import {
		scenePost,
		postStacks,
		lookOverride,
		resolvedDoc,
		POST_SCENE_KEY,
		postEnabledLocal,
		effectivePostStack,
		postStackSignature,
		stackOwnsToneMapping
	} from '$lib/scenePost';
	// side-effecting import: registers the built-in effect kinds. It also owns the
	// postprocessing/n8ao imports, which is what keeps scenePost.js a pure leaf.
	import { compilePostStack, disposePostStack, n8aoReady, loadN8ao, applyLiveLook, filmLookDebug, filmLookState, loadFilmLook, needsFilmLook } from '$lib/postEffects';
	import { setLookCamera, setRenderCamera } from '$lib/filmLook';
	// P4: side-effecting too — registers the `graph` kind, so a post-domain shader graph
	// is just another entry in the stack above. This component owns the one thing that
	// module cannot: the NormalPass, added ON DEMAND below when a graph reads normals.
	import '$lib/postGraphs';
	import { registerOutlineLayer } from '$lib/editOverlays';
	import { clearWhenEmpty } from '$lib/outlineStale';
	import { faceEditObject, meshEditOutline } from '$lib/faceEditState';
	import { editingObject } from '$lib/meshEdit';
	import { coarsePointer } from '$lib/inputDevice';
	import { viewPrefs, DEFAULT_VIEW_PREFS } from '$lib/viewPrefs';
	import { highContrast, outlineColors } from '$lib/viewportContrast';
	import { recordingClean } from '$lib/helperLayer';
	// 41 G10: the character studio hides the scene, so the selection glare stands down with it
	import { studioIsolating } from '$lib/avatars/avatarState';
	import { shadowQuality, contactShadowsWanted, contactShadowsRes, contactFrameProbe } from '$lib/lightParams';
	// 106 S2: the local contact-shadow entry (its kind registers lazily with Soft / Far)
	// 106 S2c: one frozen entry per resolution (1 = per pixel, 0.5 = half; the tier decides, shadowLevels.js writes it)
	const CONTACT_ENTRIES = Object.freeze({
		1: Object.freeze({ id: 'builtin-contact', kind: 'contactshadows', enabled: true, params: { steps: 12, res: 1 } }),
		0.5: Object.freeze({ id: 'builtin-contact', kind: 'contactshadows', enabled: true, params: { steps: 12, res: 0.5 } })
	});
	import { useTask, useThrelte } from '@threlte/core';
	import { applyShake, frameHeldByHitPause } from '$lib/gameFeelFx';
	import { applyPlayView } from '$lib/playViewSeam'; // 92-input GC4
	import { framesHeld, registerComposerWarm, schedule } from '$lib/sceneLoader';
	import { tick } from 'svelte';
	import {
		BlendFunction,
		EffectComposer,
		EffectPass,
		NormalPass,
		OutlineEffect,
		RenderPass,
		KernelSize
	} from 'postprocessing';
	import { onMount, onDestroy, untrack } from 'svelte';
	import { renderPaused } from '$lib/overloadGuard';
	import { aiDrawGapMs, AI_SLOW_FRAME_MS } from '$lib/sceneEditBy.js';
	import { qualityOverrides, ingestDrawGap, settleQuality, setContactLive } from '$lib/qualityGovernor';
	import { liteLook } from '$lib/post/proPresetsCore.js';
	import { agentRequested } from '$lib/agent/agentMode';
	// 16-Q4 / 43 K5: every PiP window renders as a view of THIS renderer ($lib/pipViews)
	import { renderPipViews, mainViewCovered, noteMainSkipped } from '$lib/pipViews';
	import { safeStorage } from '$lib/safeStorage';
	// 37-hdri: half-float buffers + the environment's tone-mapping pass while an HDRI shows
	import { envToneMapping } from '$lib/hdri/skyEnv';
	import { setComposerHdr, syncEnvTonePass } from '$lib/hdri/composerHdr';
	import { viewOwnsFrame, drawView, setViewSelection, fine, samplesNow, asPicture, picture } from '$lib/render/view.js'; // 100 C1
	import { softNow } from '$lib/softbody/softProps.js'; // outline the cloth as it hangs
	import { subdivViewNow, subdivDisplay } from '$lib/subdivProp'; // fw-mesh-features: outline the drawn surface
	import { exportOwnsFrames } from '$lib/recording/recordingStores.js'; // 110-tour (int: the boot-path leaf, never the lazy recorder.js)

	let outlineEffectSelected: OutlineEffect | null = null;
	let outlineEffectLocked: OutlineEffect | null = null;

	const { scene, renderer, camera, size, autoRender, renderStage, dpr } = useThrelte();
	const composer = new EffectComposer(renderer);
	composer.removeAllPasses();
	const renderPass = new RenderPass(scene, camera.current);
	composer.addPass(renderPass);
	// L1: ambient occlusion is no longer a hardcoded pass here — it is the first
	// entry of the SCENE POST STACK (scenePost.js / postEffects.js), built and
	// re-built by `rebuildStack` below. The legacy 'shaded-ao' view mode renders
	// exactly that one entry at the parameters this file used to hardcode, so that
	// mode is byte-compatible with the pre-stack chain.
	outlineEffectSelected = new OutlineEffect(scene, camera.current, {
		blendFunction: BlendFunction.ALPHA,
		edgeStrength: 100,
		pulseSpeed: 0.0,
		visibleEdgeColor: 0x353535,
		hiddenEdgeColor: 0x353535,
		xRay: true,
		blur: true
	});
	// 18-A: the SELECTION outline follows the local colour preference. The LOCKED
	// outline below deliberately does not — it means "a peer holds this", which is
	// protocol state, not a look.
	// 53 A2: in the High contrast theme the outline takes the theme's viewport tokens (a thick
	// yellow edge, a peer's lock in the "over" colour) unless the person picked their own colour.
	$effect(() => {
		const c = outlineColors($highContrast, $viewPrefs.outlineColor, DEFAULT_VIEW_PREFS.outlineColor);
		outlineEffectSelected?.visibleEdgeColor.set(c.selected);
		outlineEffectSelected?.hiddenEdgeColor.set(c.selected);
		const locked = c.locked ?? 0x0a0000;
		outlineEffectLocked?.visibleEdgeColor.set(locked);
		outlineEffectLocked?.hiddenEdgeColor.set(locked);
		for (const fx of [outlineEffectSelected, outlineEffectLocked]) if (fx) fx.blurPass.kernelSize = c.thick ? KernelSize.MEDIUM : KernelSize.VERY_SMALL;
	});
	outlineEffectLocked = new OutlineEffect(scene, camera.current, {
		blendFunction: BlendFunction.ALPHA,
		edgeStrength: 100,
		pulseSpeed: 0.0,
		visibleEdgeColor: 0x0a0000,
		hiddenEdgeColor: 0x0a0000,
		xRay: true,
		blur: true
	});
	clearWhenEmpty(outlineEffectSelected);
	clearWhenEmpty(outlineEffectLocked);
	// CHAIN POSITION IS A DECISION, NOT AN ACCIDENT: RenderPass -> the scene's post
	// stack -> these two outline passes, ALWAYS last. The selection and lock
	// outlines are EDITOR GIZMOS, not part of the authored look — they must not be
	// posterised, graded or blurred, and they must stay readable on top. (Same
	// family as the meshEditOutline gotcha: an outline is composited after the
	// scene, so nothing in-scene can beat it.) `rebuildStack` inserts stack passes
	// at index 1.., never appends, which is what preserves this.
	// 100 C1 (W14): the Cinematic view draws the same two outlines (TSL) over the same objects and colours
	setViewSelection(() => ({
		selected: [...(outlineEffectSelected?.selection ?? [])],
		locked: [...(outlineEffectLocked?.selection ?? [])],
		colors: { selected: outlineEffectSelected?.visibleEdgeColor, locked: outlineEffectLocked?.visibleEdgeColor }
	}));
	onDestroy(() => setViewSelection(null));
	const outlinePassLocked = new EffectPass(camera.current, outlineEffectLocked);
	const outlinePassSelected = new EffectPass(camera.current, outlineEffectSelected);
	composer.addPass(outlinePassLocked);
	composer.addPass(outlinePassSelected);
	mainViewStands(); // the start counts as up from here (a context lost before it gets the second chance)
	// R22 — THE OUTLINE'S RENDER LAYER IS NOT SCENE DATA, and it used to be saved.
	// postprocessing marks a selected object by enabling a layer on it, THREE's
	// toJSON writes the layer mask, and ObjectLoader restores it — so a scene saved
	// while something was selected came back with that object wearing the layer
	// while sitting in no selection at all. `Selection.clear()` only ever disables
	// the layer on its OWN members, so nothing could take it off again, and the
	// outline pass (which re-renders only while its set is non-empty, plus one
	// frame after it empties) froze its target holding an outline of that object:
	// the reported ghost that survives a scene replace and does not move with the
	// camera. Publishing the two numbers lets `editOverlays` scrub them at the
	// parse and serialize sites it already owns — the wireframe's own two halves.
	if (outlineEffectSelected) registerOutlineLayer(outlineEffectSelected.selection.layer, outlineEffectSelected.selection);
	if (outlineEffectLocked) registerOutlineLayer(outlineEffectLocked.selection.layer, outlineEffectLocked.selection);

	// ---- the scene post stack ------------------------------------------------
	/** passes compiled from the stack, in chain order (between render and outlines) */
	let stackPasses: any[] = [];
	/** one entry per built Effect/Pass, carrying its registry def (retarget/resize/applyLocal) */
	let stackInstances: any[] = [];
	let stackPlan: any[] = [];
	let stackSkipped: any[] = [];
	/** L4: does the built stack map the frame itself? (environment reads this) */
	let stackTonemaps = false;
	/** P4: the ONE normal pass, built only while something in the stack reads normals —
	 * a second scene render per frame is not a cost to pay for a chain that never asks */
	let normalPass: any = null;
	// "would the compiled chain differ?" — a param scrub that changes nothing must
	// not thrash the composer, and the effect below re-runs on every store write
	let stackSignature = '';
	/** 106 S2b: the contact pass is in the planned stack (the cost meter files each frame under it) */
	let contactInStack = false;

	// L4: answer environment's "does the post stack map the frame itself?" ONCE —
	// the closure reads the live flag, so rebuildStack never re-registers.
	// It must sit BELOW `stackTonemaps`: registerToneMappingOwner re-applies the
	// environment synchronously, which calls this closure, and reading the `let`
	// from above its declaration is a TDZ ReferenceError that takes the whole app
	// down (every suite then dies in setupPage's waitForFunction — the signature).
	registerToneMappingOwner(() => stackTonemaps && !renderer.xr.isPresenting);

	/** Re-apply the LOCAL perf prefs to whatever is currently built. Kept off the
	 * scene data: shadowQuality is one viewer's knob, so it pokes live instead of
	 * forcing a rebuild. */
	function applyLocalPrefs() {
		const prefs = { shadowQuality: get(shadowQuality) };
		// the entry's own PARAMS go along: L4 lets an author PIN AO's quality and
		// half-resolution, in which case the local pref must not override them
		for (const instance of stackInstances)
			instance.def?.applyLocal?.(instance.object, prefs, instance.params);
	}

	function rebuildStack(entries: any[]) {
		for (const pass of stackPasses) (composer as any).removePass(pass);
		disposePostStack(stackPasses, stackInstances);
		if (normalPass) {
			(composer as any).removePass(normalPass);
			normalPass.dispose?.();
			normalPass = null;
		}
		// `size.current` / `camera.current` are PLAIN property reads on threlte's
		// CurrentWritable, so they register no dependency — deliberate: a resize or a
		// camera swap must not rebuild the whole chain, they have their own effects.
		const dpr = renderer.getPixelRatio ? renderer.getPixelRatio() : 1;
		const compiled = compilePostStack(entries, {
			scene,
			camera: camera.current,
			width: size.current.width,
			height: size.current.height,
			dpr,
			prefs: { shadowQuality: get(shadowQuality) }
		});
		stackPasses = compiled.passes;
		stackInstances = compiled.instances;
		// 98-int (device-lab-3, HONOR at Auto): a new chain compiles its shaders on its first frames, and
		// those hitches are not the look's cost — read as overload, three preset switches walked the phone
		// to level 6-9 (no post at all) and the flap lock kept it there. The F27 settle, as water and fluid do.
		if (stackPasses.length) settleQuality();
		stackPlan = compiled.plan;
		stackSkipped = compiled.skipped;
		// index 1.. = after RenderPass, BEFORE the two outline passes. postprocessing's
		// addPass(pass, index) re-assigns renderToScreen to whatever ends up last, so
		// the outlines keep presenting.
		// P4 — THE NORMAL PASS, on demand. A post graph that reads Scene normal (edge
		// detect is the shipped case) needs a buffer nothing else in this app renders, and
		// it costs a second pass over the scene — so it is built only when an effect
		// actually asks, and ONE of them serves every effect that does. It goes in FIRST,
		// right after the beauty render, because a pass can only read a buffer something
		// earlier in the chain has filled.
		const wantNormals = stackInstances.filter((instance: any) => instance.object?.tpNeedsNormals);
		let offsetBase = 1;
		if (wantNormals.length) {
			normalPass = new NormalPass(scene, camera.current);
			(composer as any).addPass(normalPass, 1);
			offsetBase = 2;
			for (const instance of wantNormals) {
				const slot = instance.object.uniforms?.get?.('normalBuffer');
				if (slot) slot.value = normalPass.texture;
			}
		}
		stackPasses.forEach((pass, offset) => (composer as any).addPass(pass, offsetBase + offset));
		applyLocalPrefs();
		// L4 — TONE MAPPING, where the SCOPING is the whole point.
		//
		// MEASURED (three r18x, WebGLPrograms): `renderer.toneMapping` is applied to
		// a material only when the current render target is the CANVAS (or an XR
		// target) — `if (currentRenderTarget === null || isXRRenderTarget)`. The
		// composer renders the scene into a TARGET, so on the desktop the renderer's
		// own tone mapping never reaches the composed frame at all: flipping it
		// changes exactly 0 pixels, which the suite asserts. The paths that DO render
		// straight to the canvas are WebXR and the camera PiP inset.
		//
		// So the renderer stands down only where the stack genuinely replaces it —
		// while the composer is presenting. In VR the composer does not run and the
		// stack is skipped entirely, so standing down there would strip tone mapping
		// with nothing to take its place: a regression in the headset.
		// Registered ONCE below (the predicate reads the live flag), and the
		// environment is re-applied only when ownership actually FLIPS: a param scrub
		// rebuilds this chain on every pointermove, and applyEnvironment rebuilds the
		// light rig, so re-registering per rebuild would rebuild the rig per frame of
		// a slider drag.
		const nextTonemaps = stackOwnsToneMapping(entries);
		if (nextTonemaps !== stackTonemaps) {
			stackTonemaps = nextTonemaps;
			applyEnvironment();
			syncEnvTone();
		}
	}

	// 37-hdri — "EXPOSURE-AWARE" ON THE DESKTOP. The composer renders into a target, where the
	// renderer's tone mapping never applies (L4 above), so an HDRI sky would clip at 1.0 into
	// the 8-bit buffer and Exposure would do nothing. While the environment asks for a curve
	// ($envToneMapping), the buffers go half float and an env-owned ToneMapping pass sits right
	// before the outlines — unless the stack has its own Tone mapping entry, which wins. No
	// HDRI = the stock 8-bit chain. The direct-to-canvas path (nothing to compose, VR) already
	// gets the curve from renderer.toneMapping, which environment.js sets to the same one.
	let envTonePass: any = null;
	function syncEnvTone() {
		const want = get(envToneMapping);
		setComposerHdr(composer, renderer, !!want);
		envTonePass = syncEnvTonePass({
			composer,
			camera: camera.current,
			before: outlinePassLocked,
			mode: want && !stackTonemaps ? want.mode : null,
			current: envTonePass
		});
	}
	$effect(() => {
		void $envToneMapping;
		untrack(syncEnvTone);
	});

	// 16-P5: every pass above baked `camera.current` at CONSTRUCTION, so a camera
	// swap (previewing a camera object makes its real camera the default) would
	// keep rendering through the old one — you'd still see the editor view, camera
	// marker and all. Re-point the whole chain whenever the active camera changes;
	// generic, so any future camera swap is correct for free.
	// NOTE: track `$camera` (the store), NOT `camera.current` — threlte's
	// CurrentWritable exposes `.current` as a plain property, so reading it inside
	// an $effect registers NO dependency and the effect would run exactly once.
	$effect(() => {
		const active = $camera as any;
		if (!active) return;
		(composer as any).setMainCamera?.(active);
		setRenderCamera(active); // 77 L1: tap-to-focus casts through what is on screen
		// Every stack pass gets the same treatment, declared by its registry def: a
		// third-party Pass (N8AO) keeps its OWN camera reference, outside the sweep
		// setMainCamera does over `pass.mainCamera`. Generic, so a future effect that
		// needs the camera is correct for free.
		for (const instance of stackInstances) instance.def?.retarget?.(instance.object, active);
		// the normal pass renders the scene itself, so it needs the camera swap too
		if (normalPass) normalPass.mainCamera = active;
	});

	$effect(() => {
		// B2: size each stack pass to the PHYSICAL drawing buffer. postprocessing's
		// composer.setSize sizes each pass to width*devicePixelRatio; passing the
		// LOGICAL CSS size (the old code) under-sized the N8AO buffer on HiDPI
		// displays, so its output was upsampled and read as a shifted "ghost" of the
		// shading offset from the objects. The per-kind `resize` hook carries that
		// lesson in the registry rather than hardcoded here.
		// 26-D: the governor changes the pixel ratio WITHOUT changing the CSS size, so the
		// composer has to follow the dpr too or its targets stay at the old resolution
		void $dpr;
		const pixelRatio = renderer.getPixelRatio ? renderer.getPixelRatio() : 1;
		composer.setSize($size.width, $size.height);
		for (const instance of stackInstances)
			instance.def?.resize?.(instance.object, $size.width, $size.height, pixelRatio);
	});
	// L4: the capability gate now covers the WHOLE stack, not just AO (see
	// viewMode.postSupported for the three-r185 + Chromium<=150 story, why the
	// version comes from the brand list rather than the UA string, and why the
	// generalisation is deliberately conservative). Mobile is handled by the
	// DEFAULT view mode rather than a lockout: a coarse-pointer device starts in
	// plain 'shaded' and is never auto-promoted to the scene's look, but may still
	// choose either.
	const engineMajor = chromiumMajor();
	const postOk = postSupported();
	const onTouch = coarsePointer();
	let postMobileToasted = false;
	// Only ever explain the gate when the user CHOOSES a mode it affects. Toasting
	// on the boot state made every visitor with an unexpected UA (DevTools device
	// emulation reports a canned old Chrome) open the app to a warning about a mode
	// they never picked.
	let lastMode = get(viewMode);
	// belt-and-braces for unknown engines: post also skips the first composer frames
	// (the boot-compile window is where the breakage bites hardest)
	let postWarm = $state(false);
	/** P2: the peer whose look state the chain was last resolved from ('' = our own) */
	let adoptedFrom = '';
	let warmupFrames = 0;
	let postGateToasted = false;

	// THE CHAIN. Rebuilt only when the EFFECTIVE stack would compile differently:
	// the scene's authored stack filtered through this viewer's own state (view
	// mode, the local kill switch, the capability gate and the warm-up).
	// `postWarm` flipping after 10 frames is one extra rebuild, once.
	$effect(() => {
		// P2: the WATCHED peer's row, when there is one. `specatorMode` holds a peer id
		// while watching; an absent row (an older build) falls through to our own state,
		// and so does leaving the watch — nothing of theirs is ever written into ours.
		void $peerLooks;
		const watching = typeof $specatorMode === 'string' ? $specatorMode : '';
		const adopted = watching ? watchedLookOf(watching) : null; // held to the flash limit
		adoptedFrom = adopted ? watching : '';
		const throughCamera = adopted ? adopted.camera : ($cameraPreview?.uuid ?? null);
		// 77 L1: the camera whose look is on screen — the DOF lens and the live look overrides read it
		setLookCamera(throughCamera);
		// resolvedDoc reads the stores with get(), which registers NO svelte dependency —
		// so BOTH have to be touched here or this effect stops re-running when a document
		// changes (measured: setting a camera to No files replaced rendered nothing new).
		void $postStacks;
		void $lookOverride;
		// 26-D: the quality governor's post steps — AO first (the personal chip reads as plain
		// shaded, an authored AO entry is dropped), then the whole stack. LOCAL overrides: the
		// authored document is never touched, so a peer's look is unchanged.
		// P2 + 26-D: while WATCHING a peer the authored documents and the mode come from THEIR
		// look (`adopted`), but the governor still applies on top — it is this machine giving
		// up post to keep its frames, and that must not be undone by watching somebody.
		const reduced = $qualityOverrides;
		// 64-2d: through an ORTHOGRAPHIC camera (the 2D view, a 2D game camera) AO stands down too
		// — flat layers metres apart in depth only grow screen-space halos around every sprite
		// (106's contact shadows take `&& !orthoView` on their own condition below — 64-int)
		const orthoView = !!($camera as any)?.isOrthographicCamera;
		const aoOff = reduced.aoOff || orthoView;
		const overrides = adopted ? adopted.look : undefined;
		const adoptedMode = adopted ? adopted.mode : $drawAsWantsAo ? 'shaded-ao' : $viewMode;
		const inputs = {
			stack: resolvedDoc(POST_SCENE_KEY, overrides),
			cameraStack: /** @type {any} */ (throughCamera ? resolvedDoc(throughCamera, overrides) : null),
			mode: aoOff && adoptedMode === 'shaded-ao' ? 'shaded' : adoptedMode,
			localEnabled: (adopted ? adopted.overrides.post !== false : $postEnabledLocal) && !reduced.postOff,
			postOk,
			postWarm
		};
		const entries = effectivePostStack(inputs).filter((entry) => !(aoOff && entry.kind === 'ao'));
		// 102-boot-diet-2: N8AO is a lazy chunk. Fetch it as soon as the WARMED stack would draw AO (during the
		// warm-up, so it is usually here by frame 10); `$n8aoReady` in the signature recompiles the chain once it lands
		const aoReady = $n8aoReady;
		if (!aoReady && !aoOff && effectivePostStack({ ...inputs, postWarm: true }).some((entry) => entry.kind === 'ao'))
			void loadN8ao().catch(() => {});
		// 106 S2: contact shadows are the drawn shadow level's, LOCAL (never in a document): first in the chain,
		// on the lit image, wherever post runs at all here; the governor's lighter look and shadows-off drop them
		// 106 S2b: ...and its contact pre-step drops them FIRST (the governor is told whether they would draw)
		const contactLive = $contactShadowsWanted && adoptedMode !== 'wireframe' && postOk && postWarm && !reduced.postOff && !reduced.lookLite && !reduced.shadowsOff && !orthoView; // 64-2d: no contact shadows through an orthographic view
		setContactLive(contactLive);
		const contact = contactLive && !reduced.contactOff;
		contactInStack = contact;
		const withContact = contact ? [CONTACT_ENTRIES[$contactShadowsRes === 0.5 ? 0.5 : 1], ...entries] : entries;
		// 98-int: the governor's "Scene look lighter" step keeps the grade and drops the heavy passes
		const shown = reduced.lookLite ? liteLook(withContact) : withContact;
		// boot-diet-195: the film look's per-frame code is a lazy module. Fetch it as soon as ANY look document holds a
		// dof or letterbox entry (a cut to another camera then finds it here), and while a stack that would show it
		// waits for it, keep the chain as it is: one load's wait, never a frame with the look half-built
		const filmState = $filmLookState;
		if (filmState === 0) {
			const docs = Object.values($postStacks ?? {});
			if (needsFilmLook(shown) || docs.some((doc) => needsFilmLook(/** @type {any} */ (doc)?.effects))) void loadFilmLook().catch(() => {});
			if (needsFilmLook(shown)) return;
		}
		const signature = postStackSignature(shown) + (aoReady ? '' : '|ao-loading') + (filmState < 0 ? '|film-failed' : '');
		if (signature === stackSignature) return;
		stackSignature = signature;
		untrack(() => rebuildStack(shown));
	});

	// the one local perf knob (shadowQuality) pokes the built passes live
	$effect(() => {
		$shadowQuality;
		untrack(() => applyLocalPrefs());
	});

	// Only ever explain the gate when the user CHOOSES a mode that would render
	// post — never for the mode the app happened to boot in. "Would this mode
	// render anything" is the planner's answer, not a string match, so it covers a
	// scene whose authored stack carries AO as well as the legacy shaded-ao mode.
	$effect(() => {
		const mode = $viewMode;
		const justChosen = mode !== lastMode;
		lastMode = mode;
		if (!justChosen) return;
		untrack(() => {
			const through = get(cameraPreview)?.uuid ?? null;
			const wanted = effectivePostStack({
				stack: get(scenePost),
				cameraStack: /** @type {any} */ (through ? get(postStacks)[through] ?? null : null),
				mode,
				localEnabled: get(postEnabledLocal),
				postOk: true,
				postWarm: true
			});
			if (!wanted.length) return;
			// name what is actually being skipped: "ambient occlusion" when that is
			// the whole of it, "the scene look" when a stack is involved
			const onlyAo = wanted.every((entry) => entry.kind === 'ao');
			const subject = onlyAo ? 'Ambient occlusion' : 'The scene look (post-processing)';
			if (!postOk && !postGateToasted) {
				postGateToasted = true;
				showToast(
					subject +
						' stays off because this browser build (Chromium ' +
						engineMajor +
						') has a rendering bug with fullscreen effects. It returns after a browser update.'
				);
			}
			if (postOk && onTouch && !postMobileToasted) {
				postMobileToasted = true;
				showToast(
					subject +
						' is heavy on mobile GPUs, and some drivers render it wrong. If the viewport stops updating as you move, switch the view mode back to Shaded.'
				);
			}
		});
	});
	onMount(() => {
		let before = autoRender.current;
		autoRender.set(false);
		return () => {
			autoRender.set(before);
		};
	});
	// 26-G (roadmap 26 Stage 4): THE ONE PLACE A FRAME IS DRAWN, so the one place a
	// pause can be real — no GPU work at all while it holds, which is what a device that
	// cannot keep up needs. Read through a subscription, never get() per frame. NEVER in
	// a headset: the XR compositor needs frames, and a paused XR session shows the user a
	// frozen world strapped to their face with no overlay (DOM is invisible in VR).
	let renderIsPaused = false;
	const stopPauseWatch = renderPaused.subscribe((value) => (renderIsPaused = !!value));
	// 33 L1: compile the composer's pass shaders OFF-FRAME. A scene load restores its look (the
	// post stack) and the composer would otherwise build every pass's program — the effect pass,
	// SMAA, bloom's internal passes — inside the next frame (the last >200 ms task of a load on a
	// CPU x6 phone). Each pass carries its own fullscreen scene + camera once `addPass` has
	// initialised it, and an effect's internal passes hang off the effect itself. Compiled one per
	// slice against the target that pass draws into, then each program's first use per slice.
	let warmComposerTarget: any = null;
	async function warmComposerPasses() {
		await tick(); // the post document's effect rebuilds the stack first
		if (!warmComposerTarget) warmComposerTarget = createRenderTarget(1, 1);
		const found: any[] = [];
		const seen = new Set<any>();
		const visit = (pass: any) => {
			if (!pass || typeof pass !== 'object' || seen.has(pass)) return;
			seen.add(pass);
			if (pass.fullscreenMaterial && pass.scene && pass.camera) found.push(pass);
			for (const effect of pass.effects ?? [])
				for (const value of Object.values(effect)) if ((value as any)?.fullscreenMaterial) visit(value);
		};
		for (const pass of (composer as any).passes ?? []) visit(pass);
		for (const pass of found)
			await schedule(() => {
				const previous = renderer.getRenderTarget();
				renderer.setRenderTarget(pass.renderToScreen ? null : warmComposerTarget);
				try {
					renderer.compile(pass.scene, pass.camera);
				} finally {
					renderer.setRenderTarget(previous);
				}
			});
		for (const program of [...((renderer.info as any)?.programs ?? [])]) await schedule(() => program.getUniforms?.());
	}
	registerComposerWarm(warmComposerPasses);
	onDestroy(() => {
		registerComposerWarm(null);
		warmComposerTarget?.dispose?.();
	});
	onDestroy(stopPauseWatch);
	// 26-D THE INGEST DRAW GAP (26-E's finding): while a big received scene drains through
	// slow frames, draw at most one frame per gap — every object's parse waits for a frame to
	// pass, so a joiner redrawing a 2,000-object scene 30 times a second was starving its own
	// receive queue (3,000 objects: ~180s drawing, 5.6s not). Never in XR, like the pause.
	let drawGapMs = 0;
	let lastDrawAt = 0;
	// 55: an AI agent's page is headless (software GL — a frame took ~1.4 s) and nobody looks at its
	// viewport (tpAgent.screenshot renders its own offscreen frame), so it draws at most one frame per
	// AGENT_DRAW_GAP_MS. Its frames then come fast, and everything that waits on one — a scene load's
	// slices, an asset's chunks, the flow tick, a followed host — runs ~50x sooner.
	const AGENT_DRAW_GAP_MS = 5000;
	const agentGap = agentRequested() ? AGENT_DRAW_GAP_MS : 0;
	const stopGapWatch = ingestDrawGap.subscribe((value) => (drawGapMs = Math.max(value, agentGap)));
	onDestroy(stopGapWatch);
	// gaps-look-perf: what the last DRAWN frame took (this tick's start minus that one's), for the AI draw gap below
	let tickAt = 0;
	let drewLastTick = false;
	let drawCostMs = 0;
	let slowDrawn = 0;
	let aiDrewAt = 0;
	useTask(
		asPicture((delta: number) => {
			const tickNow = performance.now();
			if (drewLastTick) {
				const cost = document.visibilityState === 'visible' ? tickNow - tickAt : 0;
				// one long frame is a hitch (a shader compile, a big paste), not a slow device: two in a row count
				slowDrawn = cost > AI_SLOW_FRAME_MS ? slowDrawn + 1 : 0;
				drawCostMs = slowDrawn >= 2 ? cost : 0;
			}
			drewLastTick = false;
			tickAt = tickNow;
			if (renderIsPaused && !renderer.xr.isPresenting) return;
			// 33 L1: a scene load holds the last frame while its programs link off-frame (bounded)
			if (framesHeld() && !renderer.xr.isPresenting) return;
			// 102b-hud: a Hit Pause node holds the last frame for a moment (never in a headset)
			if (frameHeldByHitPause() && !renderer.xr.isPresenting) return;
			// 110-tour: a frame-exact export draws every frame it asks for (the agent page's 5 s gap made it 10 s a frame)
			if (drawGapMs > 0 && !renderer.xr.isPresenting && !exportOwnsFrames()) {
				const drawNow = performance.now();
				if (drawNow - lastDrawAt < drawGapMs) return;
				lastDrawAt = drawNow;
			}
			// gaps-look-perf: on a device that draws slowly, a running AI tool call gets the time between frames
			// (each of its async steps waited one whole frame: seconds per call on a software GPU)
			if (!renderer.xr.isPresenting && !exportOwnsFrames()) {
				const aiGap = aiDrawGapMs(drawCostMs);
				if (aiGap > 0 && tickNow - aiDrewAt < aiGap) return;
			}
			aiDrewAt = tickNow;
			drewLastTick = true;
			// 100 C1: the Cinematic view draws this frame (its own renderer, on its own canvas)
			if (viewOwnsFrame() && !renderer.xr.isPresenting) {
				// a third person view and a camera shake move the camera for this one draw here too (and place the player's own body)
				const unview = applyPlayView(camera.current, false);
				const unshake = applyShake(camera.current, false);
				drawView(delta);
				unshake?.();
				unview?.();
				return;
			}
			// In WebXR the EffectComposer can't be used: its passes render to canvas-sized
			// targets, not the XR framebuffer, so blitting them mismatches sizes
			// (GL_INVALID_FRAMEBUFFER_OPERATION) and nothing reaches the headset (dark
			// viewport). Render the scene DIRECTLY through the XR cameras while presenting;
			// the composer (AO/outline) takes over again on the desktop.
			// A8: with no stack passes AND both outlines stood down (play mode), the
			// composer would render the scene into a target and blit it back
			// unchanged — a full-screen copy per frame for nothing. Render straight
			// to the canvas instead, which also gives play mode the renderer's own
			// tone mapping back (the composer path is where it stops applying).
			const nothingToCompose =
				stackPasses.length === 0 &&
				outlineEffectSelected?.selection.size === 0 &&
				outlineEffectLocked?.selection.size === 0;
			picture.into = renderer.xr.isPresenting ? null : nothingToCompose ? 'screen' : 'buffer';
			if (!renderer.xr.isPresenting && fine.wait?.(renderer, scene, camera.current, nothingToCompose ? null : (composer as any).inputBuffer)) return;
			// the warm-up counts FRAMES, not composer frames. Counting only composed
			// ones deadlocks the moment the direct path exists: nothing to compose ->
			// no composer frame -> postWarm never flips -> effectivePostStack stays
			// empty -> still nothing to compose. Measured as a stack that could never
			// compile a pass in play mode.
			if (!postWarm && ++warmupFrames > 10) postWarm = true;
			// P4: the per-frame write a kind may declare — the shared shader clock, which
			// must reach a live uniform WITHOUT a chain rebuild (a rebuild per frame is
			// what the parent plan names as the reason a param-driving node needs a seam
			// like this one first).
			for (const instance of stackInstances) instance.def?.tick?.(instance.object, delta);
			// 77 L1: posed look params (sequencer property tracks) reach their uniforms, no rebuild
			applyLiveLook(stackInstances);
			// 43 K5: every PiP window (camera preview, the maximized dock's viewport PiP) draws FIRST,
			// into a corner the main frame then paints over ($lib/pipViews)
			if (!renderer.xr.isPresenting) renderPipViews(renderer, scene);
			// ...and while a maximized docked window covers the whole 3D view, the main frame is not
			// drawn at all (nothing could see it)
			// 102b-hud: a Camera Shake node sways the PLAY camera for this one draw (null = nothing)
			// 92-input GC4: a third / side / top view draws from behind / beside / above the player (then back)
			const unview = applyPlayView(camera.current, renderer.xr.isPresenting);
			const unshake = applyShake(camera.current, renderer.xr.isPresenting);
			if (!renderer.xr.isPresenting && mainViewCovered()) noteMainSkipped();
			else {
				if (renderer.xr.isPresenting || nothingToCompose) renderer.render(scene, camera.current);
				else {
					// 106 S2b: the contact cost meter times this frame's GPU work (lazy; null until loaded)
					const probe = contactFrameProbe.on;
					probe?.begin(renderer);
					const samples = samplesNow(undefined, $qualityOverrides.dprScale < 1);
					if (composer.multisampling !== samples) composer.multisampling = samples;
					// head hair gets less of the corner shadows, and says where it is (n8aoHalfRes.js spareHair)
					fine.hair = false;
					fine.marks = !fine.samples && stackInstances.some((instance: any) => instance.kind === 'ao' && instance.object?.enabled !== false);
					composer.render(delta);
					fine.marks = false;
					probe?.end(contactInStack);
				}
				// 77: the cut's clips / titles / transitions, over the finished frame
				if (!renderer.xr.isPresenting) drawProgramOverlay(renderer, scene, camera.current);
			}
			unshake?.();
			unview?.();
		}),
		{ stage: renderStage, autoInvalidate: false }
	);

	// 15-K: collect every mesh under a uuid — OutlineEffect only renders MESHES
	// in its selection, so adding a Group outlined nothing useful, and adding a
	// parent mesh skipped its children (imported models). Traversal makes the
	// outline show exactly what the gizmo will move.
	function addMeshes(selection: any, uuid: string) {
		const object = $objectsGroup?.getObjectByProperty('uuid', uuid);
		const view = subdivViewNow();
		object?.traverse((node: any) => {
			if (!node.isMesh) return;
			selection.add(node);
			// fw-mesh-features: a subdivided mesh draws its SURFACE (a scene-root sibling), not the cage
			const surface = view && (node.userData?.subdiv || node.userData?.modifiers) ? view.surfaceOf(node.uuid) : null;
			if (surface) selection.add(surface);
			const soft = node.userData?.cloth || node.userData?.rope ? softNow()?.softSurfaceOf(node.uuid) : null;
			if (soft) selection.add(soft);
		});
	}
	$effect(() => {
		// 15-K1: the outline follows the selection SET, never `selectedObject` —
		// that store deliberately KEEPS the last object after a deselect (the open
		// inspector binds to it), so it can never signal "no outline". Empty set =
		// cleared outline; a multi-selection outlines every member. $objectsGroup
		// is a live dependency, so late-arriving children re-outline on the poke.
		void $subdivDisplay; // fw-mesh-features: a surface built or rebuilt re-outlines
		outlineEffectSelected.selection.clear();
		// While a mesh-edit session is open the outline is glare, not information:
		// it is composited AFTER the whole scene, so it paints over the vertex
		// handles and the edge/face highlights (which already draw depthTest-off
		// on top of the geometry) and hides exactly what you are selecting. The
		// Display section of the mesh toolbox turns it back on.
		const editing = !!($editingObject || $faceEditObject) && !$meshEditOutline;
		// A8: both outline passes stand down in PLAY mode. They are editor
		// information — who has what selected, what a peer has locked — and in play
		// mode they are glare over the thing you are playing with, which is the same
		// argument the mesh-edit session already makes one line up.
		// 30b P1: ...and in INTERACT, which is play's hands without play's lock: a
		// player-style view of the scene has no selection glare either
		// 36-share: a clean recording is a viewer's picture too
		const playing = $isLocked || $editorMode === 'interact' || $recordingClean || $studioIsolating;
		if ($objectsGroup && !editing && !playing)
			for (const uuid of $selectedObjects) addMeshes(outlineEffectSelected.selection, uuid);
		// keyboard-nav: the palette's highlighted object row glows, without selecting it
		if ($objectsGroup && $paletteGlow && !playing) addMeshes(outlineEffectSelected.selection, $paletteGlow);
		// ai-marks: a guide mark's glow (the AI pointing at an object for this person), never in play or a clean recording
		if ($objectsGroup && !playing) for (const uuid of $aiGlow) addMeshes(outlineEffectSelected.selection, uuid);
		outlineEffectLocked.selection.clear();
		if ($lockedObjects && $objectsGroup && !playing) {
			for (let i = 0; i < $lockedObjects.length; i++)
				addMeshes(outlineEffectLocked.selection, $lockedObjects[i][1]);
		}
	});
	// e2e hook (debugStores opt-in), 111 deform: the selection outline's MASK as the pass drew it (the selected
	// meshes through the effect's own material), as a box and a pixel count in 0..1 of the mask. A deformed object's
	// mask must be its drawn silhouette, and only a read of the target can say so (a screenshot also holds the gizmo).
	onMount(() => {
		if (typeof localStorage === 'undefined' || !safeStorage.getItem('debugStores')) return;
		(window as any).__outlineMask = () => {
			const target = (outlineEffectSelected as any)?.renderTargetMask;
			if (!target || !renderer) return null;
			const w = target.width, h = target.height;
			const px = new Uint8Array(w * h * 4);
			(renderer as any).readRenderTargetPixels(target, 0, 0, w, h, px);
			// the object is whichever of the two values covers less of the mask
			let dark = 0;
			for (let i = 0; i < px.length; i += 4) if (px[i] < 128) dark++;
			const objectIsDark = dark * 2 < w * h;
			let count = 0, minX = w, minY = h, maxX = -1, maxY = -1;
			for (let y = 0; y < h; y++)
				for (let x = 0; x < w; x++) {
					if (px[(y * w + x) * 4] < 128 !== objectIsDark) continue;
					count++;
					if (x < minX) minX = x;
					if (x > maxX) maxX = x;
					if (y < minY) minY = y;
					if (y > maxY) maxY = y;
				}
			// rows come bottom-up from GL: top = the highest row
			return { w, h, count: count / (w * h), left: minX / w, right: (maxX + 1) / w, bottom: minY / h, top: (maxY + 1) / h };
		};
	});
	// e2e hook (debugStores opt-in): the effects live in this component only
	onMount(() => {
		if (typeof localStorage !== 'undefined' && safeStorage.getItem('debugStores'))
			(window as any).__outlineDebug = () => ({
				selected: outlineEffectSelected?.selection.size ?? -1,
				locked: outlineEffectLocked?.selection.size ?? -1,
				// 18-A: the colour lives on the effect's uniform, nowhere a store can see
				selectedColor: outlineEffectSelected?.visibleEdgeColor.getHexString() ?? '',
				lockedColor: outlineEffectLocked?.visibleEdgeColor.getHexString() ?? '',
				// 53 A2: the High contrast outline is thicker (the blur kernel)
				kernel: outlineEffectSelected?.blurPass.kernelSize ?? -1
			});
		// L1: the compiled chain lives in this component only, and its ORDER is the
		// thing worth asserting — so the hook names each pass by identity rather than
		// by constructor (minified in a build) and reports the merge plan.
		if (typeof localStorage !== 'undefined' && safeStorage.getItem('debugStores'))
			(window as any).__postDebug = () => ({
				chain: ((composer as any).passes ?? []).map((pass: any) => {
					if (pass === renderPass) return 'render';
					if (pass === outlinePassLocked) return 'outline-locked';
					if (pass === outlinePassSelected) return 'outline-selected';
					if (pass === envTonePass) return 'env-tone';
					const index = stackPasses.indexOf(pass);
					return index >= 0 ? 'stack:' + (stackPlan[index]?.kinds ?? []).join('+') : 'other';
				}),
				composerPasses: ((composer as any).passes ?? []).length,
				// 26-D: the composer's own buffer, which must follow a governor dpr change
				composerBufferWidth: (composer as any).inputBuffer?.width ?? null,
				// 37-hdri: 1009 = UnsignedByte (stock), 1016 = HalfFloat (an HDRI shows)
				composerBufferType: (composer as any).inputBuffer?.texture?.type ?? null,
				envToneMode: envTonePass?.__tpToneEffect?.mode ?? null,
				outlinedSelected: outlineEffectSelected?.selection.size ?? 0,
				outlinedLocked: outlineEffectLocked?.selection.size ?? 0,
				stackPasses: stackPasses.length,
				// boot-diet: the width of each SMAA effect's lookup picture (160 once its lazy chunk arrived)
				smaaArea: stackInstances.map((instance: any) => instance.object?.weightsMaterial?.uniforms.areaTexture.value?.image?.naturalWidth ?? 0),
				// P4: the normal pass is not one of `stackPasses` (it is the chain's, not an
				// entry's), so the suite needs it named to prove it is added ON DEMAND
				normals: !!normalPass,
				graphs: stackInstances
					.filter((instance: any) => instance.object?.tpGraphKey)
					.map((instance: any) => ({
						key: instance.object.tpGraphKey,
						normals: !!instance.object.tpNeedsNormals,
						clock: !!instance.object.tpUsesClock,
						depth: !!(instance.object.getAttributes?.() & 1)
					})),
				plan: stackPlan,
				skipped: stackSkipped.map((entry: any) => entry.kind),
				kinds: stackInstances.map((instance: any) => instance.kind),
				// 77 L1: the film look as built (DOF lens, matte, posed look params)
				film: filmLookDebug(stackInstances),
				// the ordering INVARIANT, as a boolean: the two editor-gizmo outlines
				// are the last two passes in the chain
				outlinesLast:
					((composer as any).passes ?? []).at(-2) === outlinePassLocked &&
					((composer as any).passes ?? []).at(-1) === outlinePassSelected,
				postWarm,
				postOk,
				// P2: whose look state the chain came from ('' = this viewer's own)
				adoptedFrom,
				// L4: what the renderer was TOLD about tone mapping and what it actually
				// holds - double grading is invisible in the stack itself
				stackTonemaps,
				rendererToneMapping: (renderer as any).toneMapping,
				// the RESOLVED AO knobs, which live on the pass and nowhere a store can
				// see (the outline-colour precedent)
				ao: (() => {
					const found = stackInstances.find((instance: any) => instance.kind === 'ao');
					const config = found?.object?.configuration;
					return config
						? {
								aoRadius: config.aoRadius,
								intensity: config.intensity,
								distanceFalloff: config.distanceFalloff,
								halfRes: config.halfRes
							}
						: null;
				})()
			});
	});
</script>
