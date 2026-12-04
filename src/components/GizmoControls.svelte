<script lang="ts">
	// 103 H7 — the app's transform gizmo, replacing threlte's <TransformControls> in Scene.svelte with
	// the SAME contract: one instance bound out as `controls`, attached to an empty group until a
	// selection takes it, its helper added to the scene, `change` invalidating the frame, camera
	// controls paused while a drag runs (Scene also does that itself, 16-Q5). On top: the face for the
	// style in force, loaded lazily (style A = three's own gizmo, nothing loaded).
	import { T, useThrelte, useThrelteUserContext } from '@threlte/core';
	import { Group } from 'three';
	import { writable, type Writable } from 'svelte/store';
	import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
	import { activeGizmoStyle, handleSet, gizmoSize, SIZE_FACTOR, selectionAppeared } from '$lib/gizmo/gizmoPrefs.js';
	import { theme } from '$lib/themes';
	import { selectedObjects, objectsGroup } from '../stores/sceneStore';
	import { coarsePointer } from '$lib/deviceClass';
	import { setTransformMode } from '$lib/objectActions';
	import { get } from 'svelte/store';
	import { guardReleaseCapture } from '$lib/gizmo/pointerCaptureGuard.js';

	let { controls = $bindable(), onchange, oncreate }: { controls?: any; onchange?: (e: any) => void; oncreate?: (ref: any) => void } = $props();

	const { camera, dom, invalidate, scene } = useThrelte();
	const ctx: Record<string, Writable<any>> = useThrelteUserContext('threlte-controls', {
		orbitControls: writable(undefined),
		trackballControls: writable(undefined),
		cameraControls: writable(undefined),
		transformControls: writable(undefined)
	}) as any;

	const tc: any = new TransformControls(camera.current, dom);
	// HONOR r1900-06: release only a pointer capture the canvas holds (a held touch Grab is released at Stop by a
	// synthetic pointerup); wrapped once per element, however often this mounts
	guardReleaseCapture(dom);
	// 103 H7: three's own gizmo; the faces chunk makes it face-capable when a style B / C / D loads
	tc.isGizmoControls = true;
	// the face driver's own redraw event (styles / show only / attach), never three's 'change'
	tc.addEventListener('facechange', () => invalidate());
	// D's box around a multi-selection: the members the pivot moves
	tc.boxMembers = () => {
		const group: any = get(objectsGroup);
		return get(selectedObjects).map((u: string) => group?.getObjectByProperty('uuid', u)).filter(Boolean);
	};
	// the resize rule (gizmoOrientation.js) on three's OWN gizmo (style A): while only the even resize is
	// offered, the per-axis and per-plane resize handles are neither drawn nor hit (three re-shows every
	// handle in its update, so they are switched off right after it; its pick skips an invisible handle)
	tc.uniformScaleOnly = false;
	{
		const stock: any = tc._gizmo;
		const update = stock.updateMatrixWorld.bind(stock);
		stock.updateMatrixWorld = (force?: boolean) => {
			update(force);
			if (!tc.uniformScaleOnly) return;
			for (const set of [stock.gizmo?.scale, stock.picker?.scale])
				for (const handle of set?.children ?? []) if (handle.name !== 'XYZ') handle.visible = false;
		};
	}
	const attachGroup = new Group();
	let isDragging = $state(false);

	// pause whatever camera controls the context holds while a drag runs (threlte's rule, kept)
	for (const key of ['orbitControls', 'trackballControls', 'cameraControls']) {
		const store = ctx[key];
		$effect(() => {
			const unsub = store.subscribe((c: any) => {
				if (!c || (!c.enabled && isDragging)) return;
				c.enabled = !isDragging;
			});
			return () => {
				unsub();
				const c = (store as any) && getValue(store);
				if (c) c.enabled = true;
			};
		});
	}
	function getValue(store: Writable<any>) {
		let v: any;
		store.subscribe((x) => (v = x))();
		return v;
	}

	$effect(() => {
		tc.camera = $camera;
	});
	$effect.pre(() => {
		tc.attach(attachGroup);
		return () => tc.detach();
	});
	$effect(() => {
		ctx.transformControls.set(tc);
		return () => ctx.transformControls.set(undefined);
	});

	// --- the face for the style in force (row 8: style A's middle step borrows B's all in one) ---
	let faceToken = 0;
	const faceStyle = $derived($activeGizmoStyle === 'A' ? ($handleSet === 'all' ? 'B' : 'A') : $activeGizmoStyle);
	$effect(() => {
		const style = faceStyle;
		const token = ++faceToken;
		tc.gizmoStyle = $activeGizmoStyle;
		if (style === 'A') {
			tc.setFace?.(null);
			invalidate();
			// 1.92 ruling r4 (lock means lock on every style): three's own gizmo takes the chip lock through the face
			// driver's hooks (inert ruled-out handles, the free centre held to the lock), so Separate installs it too,
			// from the same faces chunk (no face is made)
			void import('$lib/gizmo/faces.js').then((m) => {
				if (token === faceToken) m.installFaceDriver(tc);
			});
			return;
		}
		void import('$lib/gizmo/faces.js').then((m) => {
			if (token !== faceToken) return;
			// createFace installs the face driver on tc: make the face BEFORE reading tc.setFace
			const face = m.createFace(style, tc);
			tc.setFace(face);
			invalidate();
		});
	});
	// #778 follow-up: a finger with All in one on the active tool's handles gets B's touch layout (faces.js), whose
	// knob switches the tool on a tap through the toolbar's own path (so the tint, the cycle and the shortcuts agree)
	tc.addEventListener('cycletool', (e: any) => setTransformMode(e.mode));
	$effect(() => {
		tc.touchTools = $coarsePointer && $activeGizmoStyle === 'B' && $handleSet === 'tool';
		tc.syncFace?.();
		invalidate();
	});
	$effect(() => {
		tc.handleSet = $activeGizmoStyle === 'A' ? 'all' : $handleSet;
		tc.syncFace?.();
		invalidate();
	});
	$effect(() => {
		// the size step multiplies whatever base size the theme set (High contrast: 1.35)
		tc.sizeFactor = SIZE_FACTOR[$gizmoSize as 'M'] ?? 1;
		tc.size = (tc.baseSize ?? 1) * tc.sizeFactor;
		invalidate();
	});

	// row 8: a selection that appears starts the style's cycle (B, C, D: all in one; A: the tool)
	let hadSelection = false;
	$effect(() => {
		const has = $selectedObjects.length > 0;
		if (has && !hadSelection) selectionAppeared();
		hadSelection = has;
	});

	// the faces paint from the theme's tokens (a GL colour cannot take var())
	$effect(() => {
		void $theme;
		requestAnimationFrame(() => {
			const cs = getComputedStyle(document.documentElement);
			const v = (n: string, d: number) => {
				const raw = cs.getPropertyValue(n).trim();
				return raw || d;
			};
			tc.faceColors = {
				x: v('--axis-x', 0xf0625a),
				y: v('--axis-y', 0x74c655),
				z: v('--axis-z', 0x5b97f5),
				hover: v('--gizmo-hover', 0xffd166),
				neutral: v('--gizmo-neutral', 0xe8e4d8)
			};
			invalidate();
		});
	});

	function handleChange(event: any) {
		invalidate();
		if (tc.dragging && !isDragging) isDragging = true;
		else if (!tc.dragging && isDragging) isDragging = false;
		onchange?.(event);
	}
</script>

<T
	is={tc}
	bind:ref={controls}
	onchange={handleChange}
	attach={({ ref }: { ref: any }) => {
		const helper = ref.getHelper();
		scene.add(helper);
		return () => {
			scene.remove(helper);
		};
	}}
	dispose={false}
	oncreate={(ref: any) => {
		return () => ref.dispose();
	}}
/>

<T is={attachGroup} {oncreate} />
