<script>
	// ADD SKELETON: a still four-legged model gets bones. Three steps: check the points, look at the bones, try a movement;
	// then Keep. The app guesses the points (guessFor.js), the maker drags the wrong ones. Nothing in the scene changes
	// before "Try a movement", and leaving without Keep takes the bones out again. How it looks: addSkeletonDefaults.js.
	// Loads only when it opens (addSkeletonOpen.js).
	import { onMount, onDestroy, tick } from 'svelte';
	import { get } from 'svelte/store';
	import * as THREE from 'three';
	import Button from '../ui/Button.svelte';
	import Icon from '../ui/Icon.svelte';
	import Segmented from '../ui/Segmented.svelte';
	import SettingRow from '../ui/SettingRow.svelte';
	import Toggle from '../ui/Toggle.svelte';
	import { dragWindow } from '$lib/dragWindow';
	import { phoneShell } from '$lib/ui/phoneShell.js';
	import { globalCamera, globalRenderer, objectsGroup } from '../../stores/sceneStore';
	import { showToast } from '../../stores/appStore';
	import { brushFingers, holdBrushTouch } from '$lib/brushTouch.js';
	import { registerPipView } from '$lib/pipViews';
	import { openSkeleton } from '$lib/characterUi.js';
	import { deselectObject, flyTo, selectObject } from '$lib/objectActions';
	import { undoStack, undoEntry, retractEntry, recordEntry } from '$lib/history';
	import { ADD_SKELETON as START, ADD_SKELETON_LAYOUT as LAYOUT } from '$lib/rig/addSkeletonDefaults.js';
	import { dragTo, figureOf, pointName as nameOf, takenBy, unsureOf, whyWords } from '$lib/rig/addSkeletonCore.js';
	import { BIRD_ORDER, guessFor, landmarksOf, POINT_ORDER, UNSURE } from '$lib/rig/guessFor.js';
	import { tryMovements } from '$lib/rig/addSkeletonTry.js';
	import { fourLegBones } from '$lib/rig/fourLegs.js';
	import { birdBones } from '$lib/rig/bird.js';

	/** @type {{uuid: string, onclose: () => void}} */
	let { uuid, onclose } = $props();

	/** @type {'points' | 'bones' | 'movement'} */
	let step = $state('points');
	let busy = $state('');
	let error = $state('');
	/** the model has bones already: the way on is the Skeleton window */
	let rigged = $state(false);
	/** @type {Record<string, {at: number[], sure: number, why: string}>} */
	let points = $state({});
	/** @type {string[]} */
	let missing = $state([]);
	/** @type {number[]} */
	let side = [0, 0, 1];
	/** @type {number[]} */
	let forward = [1, 0, 0];
	/** the names the maker placed */
	let moved = $state(/** @type {string[]} */ ([]));
	let picked = $state('');
	let dragging = $state(false);
	let settings = $state(false);
	let magnifier = $state(START.magnifier);
	let allNames = $state(START.names === 'all');
	/** the mouth is never guessed: a wrong place would cut the face */
	let mouth = $state(false);
	/** what the shape was read as; the maker can say the other */
	let kind = $state(/** @type {'' | 'four-legs' | 'bird'} */ (''));
	/** the maker said which kind it is */
	let kindSaid = false;
	let keepMovements = $state(START.keepMovements);
	let view = $state(/** @type {string} */ (START.view));
	let movement = $state('');
	/** @type {string[]} */
	let movements = $state([]);
	/** @type {any[]} */
	let bones = $state([]);
	/** where each point is on the screen @type {Record<string, {x: number, y: number, seen: boolean}>} */
	let dots = $state({});
	/** @type {{x1: number, y1: number, x2: number, y2: number, twin: boolean}[]} */
	let sticks = $state([]);
	/** @type {HTMLElement | undefined} */
	let card = $state();
	/** @type {HTMLCanvasElement | undefined} */
	let glass = $state();

	const unsure = $derived(unsureOf(points, kind === 'bird' ? BIRD_ORDER : POINT_ORDER, UNSURE));
	const pointName = (/** @type {string} */ name) => nameOf(name, kind === 'bird');
	const lines = $derived(figureOf(points));
	const said = $derived(picked && points[picked] ? pointName(picked) : '');

	/** the undo steps this window made, taken back when it is left without Keep @type {any[]} */
	let made = [];
	/** @type {any} */
	let trial = null;
	let gone = false;

	const rootNow = () => /** @type {any} */ (get(objectsGroup))?.getObjectByProperty('uuid', uuid) ?? null;
	const canvasNow = () => /** @type {HTMLCanvasElement | null} */ (/** @type {any} */ (get(globalRenderer))?.domElement ?? null);
	const v = new THREE.Vector3();

	/** Says why it cannot go on. The refusals are written for a caller of the AI tool too, so the common one has a person's words here. @param {string} why */
	function refuse(why) {
		const root = rootNow();
		root?.traverse((/** @type {any} */ o) => (rigged ||= !!(o.isBone || o.isSkinnedMesh)));
		error = rigged ? `"${root.name || 'This model'}" already has a skeleton. Open the Skeleton window to change it.` : why;
	}
	function openRig() {
		onclose();
		openSkeleton(uuid);
	}

	// ---- the guess ---------------------------------------------------------------------------
	let asking = false, askAgain = false;
	async function guess() {
		if (asking) return void (askAgain = true); // one at a time, the last one wins
		asking = true;
		try {
			do {
				askAgain = false;
				const r = await guessFor(uuid, { moved: Object.fromEntries(moved.map((n) => [n, [...points[n].at]])), ...(turned ? { forward: turned } : {}), ...(kindSaid && kind ? { kind } : {}) });
				if (gone || askAgain || ('stale' in r && r.stale)) continue;
				if (!r.ok) return refuse(r.error);
				error = '';
				({ side, forward } = r);
				kind = r.kind ?? 'four-legs';
				missing = [...r.missing, ...(mouth ? ['mouth', 'jawTip'].filter((n) => !r.points[n]) : [])];
				if (!dragging) points = r.points;
			} while (askAgain && !gone);
		} finally {
			asking = false;
		}
	}
	/** the way the animal looks, said by the maker @type {number[] | null} */
	let turned = null;
	/** @param {boolean} [round] its head is at the other end */
	async function guessAgain(round = false) {
		if (round) turned = forward.map((n) => -n);
		moved = [];
		picked = '';
		await guess();
		look(view);
	}

	/** the maker says what it is: the points of the other kind go @param {string} to */
	async function setKind(to) {
		if (to === kind || (to !== 'bird' && to !== 'four-legs')) return;
		kind = to;
		kindSaid = true;
		turned = null;
		points = {};
		missing = [];
		settings = false;
		await guessAgain();
	}

	/** @param {boolean} on */
	function setMouth(on) {
		mouth = on;
		if (!on) {
			moved = moved.filter((n) => n !== 'mouth' && n !== 'jawTip');
			delete points.mouth;
			delete points.jawTip;
		}
		settings = false;
		if ($phoneShell) look(view);
		void guess();
	}

	// ---- the camera --------------------------------------------------------------------------
	/** the animal's box in the scene, and how much of the screen the card leaves free */
	function framing() {
		const root = rootNow(), canvas = canvasNow(), camera = /** @type {any} */ (get(globalCamera));
		if (!root || !canvas || !camera?.isPerspectiveCamera) return null;
		const rect = canvas.getBoundingClientRect(), c = card?.getBoundingClientRect();
		const under = $phoneShell && c ? Math.max(0, rect.bottom - c.top) : 0;
		// a card at the side: the picture goes to the middle of the wider part beside it
		const beside = $phoneShell || !c ? 0 : c.left - rect.left > rect.right - c.right ? c.left - rect.right : c.right - rect.left;
		const dir = (/** @type {number[]} */ a) => new THREE.Vector3(...a).transformDirection(root.matrixWorld);
		return { box: new THREE.Box3().setFromObject(root), rect, under, beside, camera, forward: dir(forward), side: dir(side), slope: Math.tan((camera.fov * Math.PI) / 360) };
	}
	/** where the camera stands for a view; 'top' looks down from a little behind, so a bird's wing lies open @param {any} f @param {string} from */
	const standAt = (f, from) => (from === 'front' ? f.forward : from === 'top' ? new THREE.Vector3(0, 0.94, 0).addScaledVector(f.forward, -0.34) : f.side);
	/** the whole animal, once the card has its new height @param {string} from 'side', 'front' or 'top' */
	async function look(from) {
		view = from;
		await tick();
		if (gone) return;
		const f = framing();
		if (!f) return;
		const c = f.box.getCenter(new THREE.Vector3()), s = f.box.getSize(new THREE.Vector3());
		const long = Math.abs(s.x * f.forward.x) + Math.abs(s.z * f.forward.z), wide = Math.abs(s.x * f.side.x) + Math.abs(s.z * f.side.z);
		goTo(f, c, standAt(f, from), from === 'side' ? long : wide, from === 'top' ? long : s.y, (from === 'front' ? long : from === 'top' ? s.y : wide) / 2);
	}
	/** close to one point @param {string} name */
	function lookAt(name) {
		picked = name;
		const f = framing(), root = rootNow();
		if (!f || !points[name]) return;
		const s = f.box.getSize(new THREE.Vector3()), part = LAYOUT.near * Math.max(s.x, s.z);
		goTo(f, root.localToWorld(new THREE.Vector3(...points[name].at)), standAt(f, view), part, part * 0.8, 0);
	}
	/** @param {any} f @param {any} to @param {any} from @param {number} width @param {number} height @param {number} depth */
	function goTo(f, to, from, width, height, depth) {
		const free = Math.max(120, f.rect.height - f.under - 60), open = f.rect.width - Math.abs(f.beside);
		// a point is put in the middle of what the card leaves free
		const far = Math.max((width * 1.16 * f.rect.height) / (2 * f.slope * open), (height * 1.25 * f.rect.height) / (2 * f.slope * free));
		const target = to.clone();
		target.y -= ((f.under - 60) / f.rect.height) * f.slope * far;
		target.addScaledVector(new THREE.Vector3(0, 1, 0).cross(from), -(f.beside / f.rect.height) * f.slope * far);
		const eye = target.clone().addScaledVector(from, far + depth);
		flyTo(eye, target);
	}

	// ---- what is drawn over the picture --------------------------------------------------------
	let frame = 0;
	function draw() {
		frame = requestAnimationFrame(draw);
		const root = rootNow(), canvas = canvasNow(), camera = /** @type {any} */ (get(globalCamera));
		if (!root || !canvas || !camera) return;
		const r = canvas.getBoundingClientRect();
		const at = (/** @type {number[]} */ p) => {
			v.set(p[0], p[1], p[2]).applyMatrix4(root.matrixWorld).project(camera);
			return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height, seen: v.z < 1 };
		};
		if (step === 'points') {
			/** @type {typeof dots} */
			const next = {};
			for (const [name, p] of Object.entries(points)) next[name] = at(p.at);
			dots = next;
		} else if (step === 'bones') {
			sticks = bones.map((b) => {
				const a = at(b.head), z = at(b.tail);
				return { x1: a.x, y1: a.y, x2: z.x, y2: z.y, twin: b.twin };
			});
		}
	}

	/** a name goes to the side where no other name is near, and never off the screen @param {string} name */
	function nameLeft(name) {
		const d = dots[name], wide = typeof window === 'undefined' ? 400 : window.innerWidth;
		if (d.x > wide - 150) return true;
		if (d.x < 150) return false;
		return Object.keys(dots).some((n) => n !== name && (allNames || points[n]?.sure < UNSURE) && dots[n].x > d.x && dots[n].x < d.x + 230 && Math.abs(dots[n].y - d.y) < 26);
	}

	// ---- one finger moves a point, two turn the view -------------------------------------------
	/** @type {(() => void) | null} */
	let release = null;
	/** @type {{name: string, dx: number, dy: number, was: any} | null} */
	let held = null;
	const fingers = brushFingers(() => {
		if (held) points[held.name] = held.was;
		letGo();
	});
	function letGo() {
		held = null;
		dragging = false;
	}
	const ray = new THREE.Raycaster();
	/** @param {number} x @param {number} y */
	function aim(x, y) {
		const canvas = canvasNow(), camera = /** @type {any} */ (get(globalCamera));
		if (!canvas || !camera) return null;
		const r = canvas.getBoundingClientRect();
		ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, 1 - ((y - r.top) / r.height) * 2), camera);
		return { camera, ray: ray.ray };
	}
	/** @param {string} name @param {number} x @param {number} y */
	function moveTo(name, x, y) {
		const root = rootNow(), a = aim(x, y);
		if (!root || !a) return;
		const back = root.matrixWorld.clone().invert();
		const local = a.ray.clone().applyMatrix4(back);
		const facing = a.camera.getWorldDirection(new THREE.Vector3()).transformDirection(back);
		points[name] = { at: dragTo(name, [...points[name].at], { from: local.origin.toArray(), dir: local.direction.toArray() }, facing.toArray(), side), sure: 1, why: 'moved' };
	}
	/** @param {string} name */
	function placed(name) {
		if (!moved.includes(name)) moved = [...moved, name];
		void guess();
	}
	/** @param {PointerEvent} e */
	function down(e) {
		if (step !== 'points' || busy || e.button !== 0 || e.target !== canvasNow()) return;
		e.stopPropagation();
		e.stopImmediatePropagation();
		if (!fingers.press(e)) return;
		e.preventDefault();
		if (missing.length) {
			const root = rootNow(), hit = root && aim(e.clientX, e.clientY) && ray.intersectObject(root, true)[0];
			if (!hit) return;
			const name = missing[0];
			points[name] = { at: root.worldToLocal(hit.point.clone()).toArray(), sure: 1, why: 'moved' };
			missing = missing.slice(1);
			picked = name;
			return placed(name);
		}
		const name = takenBy(Object.entries(dots).map(([n, d]) => ({ name: n, ...d })), e.clientX, e.clientY, LAYOUT.reach);
		picked = name ?? '';
		if (!name) return;
		held = { name, dx: dots[name].x - e.clientX, dy: dots[name].y - e.clientY, was: $state.snapshot(points[name]) };
		dragging = true;
		fingers.own(e);
	}
	/** @param {PointerEvent} e */
	function move(e) {
		fingers.track(e);
		if (!held || fingers.foreign(e)) return;
		e.stopPropagation();
		moveTo(held.name, e.clientX + held.dx, e.clientY + held.dy);
	}
	/** @param {PointerEvent} e */
	function up(e) {
		fingers.lift(e);
		if (!held || fingers.foreign(e)) return;
		e.stopPropagation();
		fingers.done();
		const { name, was } = held, changed = points[name].at.some((c, i) => c !== was.at[i]);
		letGo();
		if (changed) placed(name);
	}
	/** the arrow keys move the point that has the focus @param {KeyboardEvent} e @param {string} name */
	function nudge(e, name) {
		const by = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
		if (!by) return;
		e.preventDefault();
		e.stopPropagation();
		const far = e.shiftKey ? 10 : 2;
		moveTo(name, dots[name].x + by[0] * far, dots[name].y + by[1] * far);
		placed(name);
	}
	$effect(() => {
		if (step !== 'points') return;
		release = holdBrushTouch();
		return () => {
			release?.();
			release = null;
			letGo();
		};
	});

	// ---- the magnifier ---------------------------------------------------------------------------
	const lens = new THREE.PerspectiveCamera();
	const glassAt = $derived.by(() => {
		const d = dots[picked];
		if (!d) return { x: 0, y: 0 };
		const half = LAYOUT.magnifier.size / 2, wide = typeof window === 'undefined' ? 400 : window.innerWidth;
		const above = d.y - LAYOUT.magnifier.above - half > 8;
		return { x: Math.min(wide - half - 8, Math.max(half + 8, above ? d.x : d.x + (d.x > wide / 2 ? -1 : 1) * LAYOUT.magnifier.above)), y: above ? d.y - LAYOUT.magnifier.above : Math.max(half + 8, d.y) };
	});
	$effect(() => {
		if (!glass) return;
		return registerPipView('add-skeleton', {
			canvas: glass,
			scale: 1,
			camera: () => {
				const camera = /** @type {any} */ (get(globalCamera)), canvas = canvasNow(), d = dots[picked];
				if (!camera?.isPerspectiveCamera || !canvas || !d) return null;
				const r = canvas.getBoundingClientRect(), part = LAYOUT.magnifier.size / LAYOUT.magnifier.zoom;
				lens.copy(camera, false);
				lens.setViewOffset(r.width, r.height, d.x - r.left - part / 2, d.y - r.top - part / 2, part, part);
				lens.updateMatrixWorld(true);
				return lens;
			}
		});
	});

	// ---- the steps -------------------------------------------------------------------------------
	function showBones() {
		const r = /** @type {any} */ (kind === 'bird' ? birdBones : fourLegBones)(landmarksOf($state.snapshot(points)));
		if ('error' in r && r.error.includes('wings lie along')) return void (error = 'The wing points lie along the body. A bird gets bones with its wings spread: move the wing points out to the side, or shape the wings held out first.');
		if ('error' in r) return void (error = 'Some points sit on top of each other or are missing. Move them apart, then try again.');
		error = '';
		picked = '';
		bones = r.bones.filter((/** @type {any} */ b) => b.name !== 'Root').map((/** @type {any} */ b) => ({ name: b.name, head: b.head, tail: b.tail, twin: /[LR]$/.test(b.name) && (b.head[0] - points.nose.at[0]) * side[0] + (b.head[2] - points.nose.at[2]) * side[2] < 0 }));
		step = 'bones';
		look(view);
	}
	async function tryMovement() {
		busy = 'Fitting the skin to the bones. This takes a few seconds.';
		error = '';
		await tick();
		try {
			const { createBones } = await import('$lib/rig/bonesBuild.js');
			const r = /** @type {any} */ (await createBones({ object: uuid, space: 'local', landmarks: landmarksOf($state.snapshot(points)) }, { person: true }));
			if (r.error) return refuse(r.error);
			const entry = get(undoStack).at(-1);
			if (entry) made = [entry];
			if (gone) return takeBack();
			const t = await tryMovements(uuid);
			step = 'movement';
			if ('error' in t) return void (error = t.error);
			trial = t;
			movements = t.names;
			play(t.names.find((n) => /^walk$/i.test(n)) ?? t.names[0]);
			deselectObject(); // the swap selected it
			look('side');
		} finally {
			busy = '';
		}
	}
	/** @param {string} name */
	function play(name) {
		movement = name;
		trial?.play(name);
	}
	function stopTrial() {
		trial?.stop();
		trial = null;
	}
	function takeBack() {
		stopTrial();
		for (const e of made.reverse()) undoEntry(e);
		made = [];
	}
	function backToPoints() {
		takeBack();
		error = '';
		step = 'points';
		look(view);
	}
	async function keep() {
		stopTrial();
		if (keepMovements && movements.length) {
			busy = 'Saving the movements.';
			const { animateParts } = await import('$lib/tpanim/animateParts.js');
			const r = /** @type {any} */ (await animateParts(/** @type {any} */ ({ action: 'creature', object: uuid, reset: true })));
			busy = '';
			if (r.error) showToast('The bones are kept. The movements are not: ' + r.error);
			else {
				// bones and movements are one step to undo
				const top = get(undoStack).at(-1);
				if (top && !made.includes(top) && get(undoStack).at(-2) === made[0]) {
					const entries = [made[0], top];
					entries.forEach(retractEntry);
					recordEntry({ kind: 'aibatch', label: 'Add skeleton', entries, before: 'before', after: 'after' });
				}
			}
		}
		made = [];
		onclose();
	}

	onMount(async () => {
		deselectObject(); // no outline and no handles over the points
		frame = requestAnimationFrame(draw);
		for (const [t, f] of LISTEN) window.addEventListener(t, /** @type {any} */ (f), true);
		await guess();
		await tick();
		look(view);
	});
	const LISTEN = /** @type {const} */ ([['pointerdown', down], ['pointermove', move], ['pointerup', up], ['pointercancel', up]]);
	onDestroy(() => {
		gone = true;
		cancelAnimationFrame(frame);
		for (const [t, f] of LISTEN) window.removeEventListener(t, /** @type {any} */ (f), true);
		if (!busy) takeBack();
		if (rootNow()) selectObject(uuid, false);
	});

	const TITLES = { points: 'Check the points', bones: 'Look at the bones', movement: 'Try a movement' };
	const at = $derived(['points', 'bones', 'movement'].indexOf(step));
	const words = (/** @type {string} */ n) => n[0].toUpperCase() + n.slice(1).replace(/[A-Z]/g, (c) => ' ' + c.toLowerCase());
</script>

<svelte:window
	onkeydown={(e) => {
		if (e.key === 'Escape' && !e.defaultPrevented && !busy) onclose();
	}}
/>

<div class="tp-ui over" data-step={step}>
	{#if step === 'points'}
		<svg aria-hidden="true">
			{#each lines as [a, b] (a + b)}
				{#if dots[a]?.seen && dots[b]?.seen}<line x1={dots[a].x} y1={dots[a].y} x2={dots[b].x} y2={dots[b].y} />{/if}
			{/each}
		</svg>
		{#each Object.entries(dots) as [name, d] (name)}
			{#if d.seen && points[name]}
				{@const open = points[name].sure < UNSURE}
				<button
					type="button"
					class="dot"
					class:unsure={open}
					class:placed={points[name].why === 'moved'}
					class:picked={picked === name}
					data-point={name}
					aria-label="{pointName(name)}{open ? ', not sure' : ''}. Arrow keys move it."
					style:left="{d.x}px"
					style:top="{d.y}px"
					onfocus={() => (picked = name)}
					onkeydown={(e) => nudge(e, name)}
				></button>
				{#if ((open && START.names !== 'none') || allNames || picked === name) && !(dragging && magnifier)}
					<span class="name" class:unsure={open} class:left={nameLeft(name)} style:left="{d.x}px" style:top="{d.y}px">{pointName(name)}</span>
				{/if}
			{/if}
		{/each}
		{#if dragging && magnifier}
			<div class="glass" style:left="{glassAt.x}px" style:top="{glassAt.y}px" style:--size="{LAYOUT.magnifier.size}px">
				<canvas bind:this={glass}></canvas>
				<i></i>
				<span>{said}</span>
			</div>
		{/if}
	{:else if step === 'bones'}
		<svg aria-hidden="true">
			{#each sticks as b, i (i)}
				{@const dx = b.x2 - b.x1}
				{@const dy = b.y2 - b.y1}
				{@const w = Math.min(7, Math.hypot(dx, dy) * 0.14) / (Math.hypot(dx, dy) || 1)}
				<polygon class="bone" class:twin={b.twin} points="{b.x1},{b.y1} {b.x1 + dx * 0.2 - dy * w},{b.y1 + dy * 0.2 + dx * w} {b.x2},{b.y2} {b.x1 + dx * 0.2 + dy * w},{b.y1 + dy * 0.2 - dx * w}" />
				<circle class="joint" class:twin={b.twin} cx={b.x1} cy={b.y1} r="3" />
			{/each}
		</svg>
	{/if}
</div>

<section
	class="tp-ui ui-panel card"
	class:phone={$phoneShell}
	id="add-skeleton"
	aria-label="Add skeleton"
	bind:this={card}
	style:--card-w="{LAYOUT.card.width}px"
	use:dragWindow={{ key: 'addSkeleton', defaultRect: { left: LAYOUT.card.left, top: LAYOUT.card.top }, inert: () => $phoneShell }}
>
	<header class="move-handle">
		<div class="head">
			<small>Add skeleton, step {at + 1} of 3</small>
			<h2>{TITLES[step]}</h2>
		</div>
		{#if step === 'points' && Object.keys(points).length}<Button variant="icon" icon="sliders-horizontal" label="Settings" pressed={settings} onclick={() => { settings = !settings; if ($phoneShell) look(view); }} />{/if}
		<Button variant="icon" icon="x" label="Close without keeping" disabled={!!busy} onclick={onclose} />
	</header>
	<div class="bar" aria-hidden="true">{#each [0, 1, 2] as i (i)}<i class:on={i <= at}></i>{/each}</div>

	{#if error}<p class="error" role="alert"><Icon name="circle-alert" />{error}</p>{/if}

	{#if busy}
		<p class="busy" role="status"><span class="spin"></span>{busy}</p>
	{:else if step === 'points' && !Object.keys(points).length}
		{#if error}
			<div class="foot">
				<Button variant={rigged ? 'outline' : 'primary'} text="Close" onclick={onclose} />
				{#if rigged}<Button variant="primary" icon="bone" text="Open Skeleton" onclick={openRig} />{/if}
			</div>
		{:else}
			<p class="busy" role="status"><span class="spin"></span>Looking for the joints.</p>
		{/if}
	{:else if step === 'points'}
		{#if missing.length}
			<p>Tap the animal where this is: <b>{pointName(missing[0])}</b></p>
		{:else if picked && points[picked] && points[picked].sure < UNSURE}
			<div class="ask">
				<p><b>{said}.</b> {whyWords(points[picked].why)} Drag it, or say it is right.</p>
				<Button size="sm" icon="check" text="It is right" onclick={() => { points[picked].why = 'moved'; points[picked].sure = 1; placed(picked); }} />
			</div>
		{:else if unsure.length}
			<p>Drag the {START.unsureColour} points to the right place. The other side follows by itself.</p>
		{:else}
			<p>All points look right. Drag any point that is not.</p>
		{/if}
		{#if unsure.length}
			<div class="list" class:more={unsure.length > 3} role="group" aria-label="Points to check">
				{#each unsure as name (name)}
					<button type="button" class="chip" aria-pressed={picked === name} onclick={() => lookAt(name)}><i></i>{pointName(name)}</button>
				{/each}
			</div>
		{/if}
		{#if settings}
			<div class="settings">
				<SettingRow label="Magnifier" description="Shows the place under your finger"><Toggle bind:checked={magnifier} label="Magnifier" /></SettingRow>
				<SettingRow label="All names" description="Off: only the points to check have a name"><Toggle bind:checked={allNames} label="All names" /></SettingRow>
				<SettingRow label="Kind of animal" description="The app reads it from the shape"><Segmented label="Kind of animal" options={[{ value: 'four-legs', label: 'Four legs' }, { value: 'bird', label: 'Bird' }]} value={kind} onchange={setKind} /></SettingRow>
				<SettingRow label={kind === 'bird' ? 'The beak can open' : 'The mouth can open'} description={kind === 'bird' ? 'You tap the corner of the beak and the tip of the lower beak' : 'You tap the corner of the mouth and the chin'}><Toggle checked={mouth} label="The mouth can open" onchange={setMouth} /></SettingRow>
				<Button variant="ghost" size="sm" icon="refresh-cw" text="Guess all points again" onclick={() => guessAgain()} />
				<Button variant="ghost" size="sm" icon="rotate-ccw" text="Its head is at the other end" onclick={() => guessAgain(true)} />
			</div>
		{/if}
		<div class="foot">
			<Segmented label="View" options={[{ value: 'side', label: 'Side' }, { value: 'front', label: 'Front' }, ...(kind === 'bird' ? [{ value: 'top', label: 'Top' }] : [])]} value={view} onchange={look} />
			<Button variant="primary" text="Show the bones" disabled={!!missing.length} onclick={showBones} />
		</div>
	{:else if step === 'bones'}
		<p>Turn the animal and check: each bone should run inside a leg, {kind === 'bird' ? 'along the front of a wing, ' : ''}the neck or the tail.</p>
		<div class="foot">
			<Button variant="outline" icon="arrow-left" text="Points" onclick={backToPoints} />
			<Button variant="primary" text="Try a movement" onclick={tryMovement} />
		</div>
	{:else}
		{#if movements.length}
			<div class="list rows" role="group" aria-label="Movements">
				{#each movements as name (name)}
					<button type="button" class="chip" aria-pressed={movement === name} onclick={() => play(name)}>{words(name)}</button>
				{/each}
			</div>
			<SettingRow label="Keep the movements too" description="It then walks and runs by how fast it moves"><Toggle bind:checked={keepMovements} label="Keep the movements too" /></SettingRow>
		{/if}
		<div class="foot">
			<Button variant="outline" icon="arrow-left" text="Points" onclick={backToPoints} />
			<Button variant="primary" icon="check" text="Keep" onclick={keep} />
		</div>
	{/if}
</section>

<style>
	.over {
		position: fixed;
		inset: 0;
		z-index: var(--z-canvas-overlay);
		pointer-events: none;
		--open: color-mix(in srgb, var(--status-warn) 45%, var(--live));
	}
	svg {
		position: absolute;
		inset: 0;
		width: 100%;
		height: 100%;
	}
	line {
		stroke: var(--text);
		stroke-width: 1.5;
		opacity: 0.45;
	}
	.bone {
		fill: var(--accent);
		stroke: var(--text);
		stroke-width: 1;
		fill-opacity: 0.85;
	}
	.joint {
		fill: var(--text);
	}
	.twin {
		opacity: 0.4;
	}
	.dot {
		position: absolute;
		width: 12px;
		height: 12px;
		padding: 0;
		translate: -50% -50%;
		border-radius: 50%;
		border: 2px solid var(--surface-1);
		background: var(--text);
		pointer-events: none;
	}
	.dot.placed {
		background: var(--accent);
	}
	.dot.unsure {
		width: 20px;
		height: 20px;
		background: var(--open);
	}
	.dot.picked {
		outline: 3px solid var(--accent);
		outline-offset: 2px;
	}
	.name {
		position: absolute;
		translate: 16px -50%;
		padding: 2px 8px;
		border-radius: 6px;
		background: var(--surface-1);
		color: var(--text);
		font-size: var(--fs-desc);
		white-space: nowrap;
	}
	.name.left {
		translate: calc(-100% - 16px) -50%;
	}
	.glass {
		position: absolute;
		width: var(--size);
		height: var(--size);
		translate: -50% -50%;
	}
	.glass canvas {
		width: 100%;
		height: 100%;
		border-radius: 50%;
		border: 3px solid var(--text);
		background: var(--surface-1);
	}
	.glass i {
		position: absolute;
		left: 50%;
		top: 50%;
		width: 16px;
		height: 16px;
		translate: -50% -50%;
		border-radius: 50%;
		border: 2px solid var(--open);
	}
	.glass span {
		position: absolute;
		left: 50%;
		bottom: 100%;
		translate: -50% -4px;
		padding: 2px 8px;
		border-radius: 6px;
		background: var(--surface-1);
		color: var(--text);
		font-size: var(--fs-desc);
		white-space: nowrap;
	}
	.card {
		position: fixed;
		z-index: var(--z-window);
		width: var(--card-w);
		padding: var(--space-3);
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		color: var(--text);
	}
	.card.phone {
		left: 0 !important;
		right: 0;
		top: auto !important;
		bottom: 0;
		width: auto;
		z-index: var(--z-side-panel);
		border-radius: 14px 14px 0 0;
		padding-bottom: calc(var(--space-3) + env(safe-area-inset-bottom, 0px));
	}
	.card :global(.setting-row) {
		padding-inline: 0;
	}
	header {
		display: flex;
		align-items: center;
		gap: var(--space-1);
	}
	.head {
		flex: 1;
		min-width: 0;
	}
	small {
		color: var(--text-muted);
		font-size: var(--fs-badge);
	}
	h2 {
		margin: 0;
		font-size: var(--fs-body);
		font-weight: 600;
	}
	p {
		margin: 0;
		font-size: var(--fs-desc);
		color: var(--text-2);
	}
	p b {
		color: var(--text);
	}
	.bar {
		display: grid;
		grid-template-columns: repeat(3, 1fr);
		gap: 4px;
	}
	.bar i {
		height: 3px;
		border-radius: 2px;
		background: var(--border);
	}
	.bar i.on {
		background: var(--accent);
	}
	.ask {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}
	.ask p {
		flex: 1;
	}
	.list {
		display: flex;
		gap: 6px;
		overflow-x: auto;
		scrollbar-width: none;
	}
	.phone .list.more:not(.rows) {
		padding-right: 28px;
		mask-image: linear-gradient(to right, black calc(100% - 28px), transparent);
	}
	.card:not(.phone) .list,
	.list.rows {
		flex-wrap: wrap;
	}
	.chip {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		flex: none;
		height: var(--control-h);
		padding: 0 12px;
		border-radius: 999px;
		border: 1px solid var(--border);
		background: var(--surface-2);
		color: var(--text);
		font-size: var(--fs-desc);
	}
	.chip i {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: color-mix(in srgb, var(--status-warn) 45%, var(--live));
	}
	.chip[aria-pressed='true'] {
		border-color: var(--accent);
		background: var(--accent-muted);
	}
	.foot {
		display: flex;
		justify-content: space-between;
		align-items: center;
		gap: var(--space-2);
		margin-top: var(--space-1);
	}
	.error,
	.busy {
		display: flex;
		align-items: center;
		gap: var(--space-2);
	}
	.error {
		color: var(--warn-text);
	}
	.busy {
		min-height: 72px;
	}
	.spin {
		width: 18px;
		height: 18px;
		border-radius: 50%;
		border: 2px solid var(--border);
		border-top-color: var(--accent);
		animation: turn 0.9s linear infinite;
	}
	@keyframes turn {
		to {
			rotate: 360deg;
		}
	}
</style>
