<script lang="ts">
	import { untrack } from 'svelte';
	import { T, useTask, useThrelte } from '@threlte/core';
	import { OrbitControls } from '@threlte/extras';
	import * as THREE from 'three';
	import { objectsGroup, TControls, isLocked, isVRMode } from '../stores/sceneStore';
	import { cameraPreview, writeBackPose, previewOrbit, seatOrbitBehind, previewPoseOverride, applyMarkerLens } from '$lib/cameraPreview';
	import { cameraSpec, aspectRatio, syncCameraToObject } from '$lib/cameraObjects';
	import { screenShape, viewFov } from '$lib/screenShape';
	import { safeStorage } from '$lib/safeStorage';
	import { filmCameraMount } from '$lib/film/filmState';

	// 16-P5: while a camera OBJECT is previewed, THIS is the render camera — a real
	// perspective/orthographic camera (`makeDefault`, so threlte's `camera.current`
	// and everything reading it follow the swap; Outline re-points its composer).
	// It rides the marker's world pose every frame, EXCEPT while controlling, when
	// the flow reverses: the viewport navigation drives this camera (it owns the
	// OrbitControls, so Scene's existing per-frame nav call just works) and each
	// frame writes the pose back onto the marker.

	const { size, camera: activeCamera } = useThrelte();

	const object = $derived(
		$cameraPreview ? ($objectsGroup?.getObjectByProperty('uuid', $cameraPreview.uuid) ?? null) : null
	);
	const spec = $derived(object ? cameraSpec(object) : null);
	const viewportAspect = $derived($size.width && $size.height ? $size.width / $size.height : 16 / 9);
	// 'free' framing follows the viewport; a preset letterboxes (the guide overlay
	// in Menu.svelte masks the leftover bars)
	const ratio = $derived(spec ? aspectRatio(spec.aspect) || viewportAspect : viewportAspect);
	const halfH = $derived(spec ? Math.max(0.01, spec.orthoSize) : 5);

	/** @type {any} */
	let cameraRef: any = $state(null);
	/** @type {any} */
	let controlsRef: any = $state(null);

	// debug probe for the suites (opt-in, like __outlineDebug)
	$effect(() => {
		if (typeof window === 'undefined' || !safeStorage.getItem('debugStores')) return;
		(window as any).__cameraPreviewDebug = () => ({
			preview: $cameraPreview,
			hasObject: !!object,
			fov: cameraRef?.fov ?? null,
			hasSpec: !!spec,
			cameraMounted: !!cameraRef,
			controlsMounted: !!controlsRef,
			cameraParent: cameraRef?.parent?.name || cameraRef?.parent?.type || null,
			defaultCamera: (activeCamera as any)?.current?.type ?? null,
			defaultIsMine: (activeCamera as any)?.current === cameraRef,
			frustum: cameraRef?.isOrthographicCamera ? [cameraRef.left, cameraRef.right, cameraRef.top, cameraRef.bottom] : null
		});
	});

	// 64-2d: an orthographic camera's frustum is OURS (`manual` below) — threlte otherwise resets
	// it to the canvas size in PIXELS on mount and every resize, so a 5 m ortho size drew the
	// scene at 1 m per pixel
	$effect(() => {
		const camera = cameraRef;
		if (!camera?.isOrthographicCamera) return;
		camera.left = -halfH * ratio;
		camera.right = halfH * ratio;
		camera.top = halfH;
		camera.bottom = -halfH;
		camera.updateProjectionMatrix();
	});

	// starting a preview always puts its camera on screen: entering Play takes the view for the player's own
	// camera, and asking for a preview that is already mounted would otherwise mount, and change, nothing
	$effect(() => {
		if ($cameraPreview && cameraRef) untrack(() => (activeCamera as any).current !== cameraRef && (activeCamera as any).set(cameraRef));
	});

	// pose sync, both directions
	const pos = new THREE.Vector3();
	const quat = new THREE.Quaternion();
	const scale = new THREE.Vector3();
	useTask(() => {
		if (!cameraRef || !object) return;
		// 72 LK4: a clip can drive the lens, and it writes the marker's settings in place (no store fires)
		// 2.11: a phone held upright in Play may get its own angle (this player only)
		const lens = object.userData?.camera;
		const fov = lens ? viewFov(lens, screenShape().shape, $isLocked === true) : NaN;
		if (cameraRef.isPerspectiveCamera && Number.isFinite(fov) && cameraRef.fov !== fov) {
			cameraRef.fov = fov;
			cameraRef.updateProjectionMatrix();
		}
		if ($cameraPreview?.controlling) {
			// the nav/orbit already moved the camera this frame — push it to the marker
			writeBackPose(cameraRef, object);
			return;
		}
		// 48 S1: a Timeline shot gliding between two marks poses the camera itself
		if (previewPoseOverride(cameraRef, $cameraPreview!.uuid)) return;
		object.updateWorldMatrix(true, false);
		object.matrixWorld.decompose(pos, quat, scale);
		cameraRef.position.copy(pos);
		cameraRef.quaternion.copy(quat);
		// 68: a marker's fov / dutch roll (prop tracks, Film takes) reach the lens here
		applyMarkerLens(cameraRef, object, Number.isFinite(fov) ? fov : undefined);
	});

	// a previewed camera must not also be gizmo-attached (dragging the marker while
	// looking through it is a fight nobody wins)
	$effect(() => {
		if ($cameraPreview) ($TControls as any)?.detach?.();
	});

	// Control on/off: publish the preview's controls (own store — see the comment
	// in cameraPreview.js) and SEAT them behind the camera so pressing Control
	// doesn't snap the view to the world origin.
	$effect(() => {
		const controls = $cameraPreview?.controlling ? controlsRef : null;
		previewOrbit.set(controls);
		if (!controls || !cameraRef) return;
		// OrbitControls already ran one update() during construction, targeting the
		// world origin — that rotated the camera before this effect runs. Re-sync the
		// camera from the MARKER (still untouched: the write-back task runs on the next
		// frame), then seat the target ahead of it so the controls' own lookAt is a
		// no-op. Without the re-sync the small mount rotation gets baked into the pose.
		if (object) syncCameraToObject(cameraRef, object);
		seatOrbitBehind(controls, cameraRef);
	});
</script>

{#if $cameraPreview && spec}
	<!-- 68 V3: the camera's own mount — identity, except during Film's AR walk (filmState.filmCameraMount) -->
	<T.Group bind:ref={$filmCameraMount} name="preview-camera-mount">
	{#if spec.kind === 'orthographic'}
		<T.OrthographicCamera
			makeDefault
			manual
			left={-halfH * ratio}
			right={halfH * ratio}
			top={halfH}
			bottom={-halfH}
			near={spec.near}
			far={spec.far}
			bind:ref={cameraRef}
		>
			{#if $cameraPreview.controlling}
				<!-- taking the controls: same OrbitControls the editor camera uses, so
				     mouse look + Scene's WASD nav behave identically (damping off in a
				     headset for the same reason: see Scene.svelte) -->
				<OrbitControls bind:ref={controlsRef} enableZoom={true} enableDamping={!$isVRMode} />
			{/if}
		</T.OrthographicCamera>
	{:else}
		<T.PerspectiveCamera
			makeDefault
			fov={spec.fov}
			aspect={ratio}
			near={spec.near}
			far={spec.far}
			bind:ref={cameraRef}
		>
			{#if $cameraPreview.controlling}
				<OrbitControls bind:ref={controlsRef} enableZoom={true} enableDamping={!$isVRMode} />
			{/if}
		</T.PerspectiveCamera>
	{/if}
	</T.Group>
{/if}
