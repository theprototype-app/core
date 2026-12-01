<script>
	// THE ORIENTATION CONTROL ON THE GIZMO ITSELF: a small chip beside the gizmo that names the frame the
	// handles are in (World / Local / Face / Custom) and opens the same choices the Inspector's Transform
	// block has. It follows the gizmo ($gizmoChipAt: the gizmo's centre and its handles' reach, written by
	// multiTransform's tick only when it moved), stands down while a handle is dragged, and is a 44 px target
	// on a touch screen. It sits just past the handles, BELOW the gizmo when that spot shows the viewport and
	// otherwise above, right or left of it: on a phone the selection strip and the auto-quality notice take
	// the band under the gizmo, and a chip under them could not be pressed. No free side = no chip (the
	// Inspector's block is the same control).
	// PER PERSON, SESSION ONLY: see $lib/gizmo/gizmoOrientation.js.
	import Icon from '../ui/Icon.svelte';
	import ContextMenu from '../ContextMenu.svelte';
	import { gizmoOrientation, gizmoChipAt, gizmoFace, gizmoFacePicking, gizmoFrameTurning, ORIENTATION_LABEL } from '$lib/gizmo/gizmoOrientation.js';
	import { chooseOrientation, startGizmoFacePick, cancelGizmoFacePick, toggleFrameTurning, resetCustomFrame } from '$lib/gizmo/orientationActions.js';

	/** @type {{x: number, y: number, items: any[]} | null} */
	let menu = $state(null);

	/** [dx, dy] of each side, in the order they are tried */
	const SIDES = /** @type {const} */ ([
		['below', 0, 1],
		['above', 0, -1],
		['right', 1, 0],
		['left', -1, 0]
	]);
	/** half the chip's own size on that axis, so its near edge clears the handles */
	const HALF = { x: 40, y: 22 };
	/** @type {{x: number, y: number} | null} where the chip's centre goes */
	let spot = $state(null);
	let side = 'below';
	let pickedAt = 0;

	/** @param {{x: number, y: number, reach: number}} at @param {string} name */
	function centreFor(at, name) {
		const s = SIDES.find((row) => row[0] === name) ?? SIDES[0];
		return { x: at.x + s[1] * (at.reach + HALF.x), y: at.y + s[2] * (at.reach + HALF.y) };
	}
	/** the first side whose spot shows the viewport (nothing of the app's chrome over it) @param {{x: number, y: number, reach: number}} at */
	function freeSide(at) {
		for (const [name] of SIDES) {
			const c = centreFor(at, name);
			if (c.x < HALF.x + 4 || c.x > window.innerWidth - HALF.x - 4 || c.y < HALF.y + 4 || c.y > window.innerHeight - HALF.y - 4) continue;
			const top = document.elementFromPoint(c.x, c.y);
			if (!top || top.tagName === 'CANVAS' || top.closest('#gizmo-orient-chip')) return name;
		}
		return null;
	}
	/** is the chip seated? A plain mirror of `spot`: the effect below writes `spot` and must not also read it */
	let seated = false;
	/** @param {{x: number, y: number} | null} next */
	function put(next) {
		seated = !!next;
		spot = next;
	}
	/** @param {{x: number, y: number, reach: number} | null} at @param {boolean} ask read the layout for a free side now */
	function seat(at, ask) {
		if (!at) {
			if (seated) put(null);
			return;
		}
		if (ask || !seated) {
			pickedAt = performance.now();
			const free = freeSide(at);
			if (!free) {
				if (seated) put(null);
				return;
			}
			side = free;
		}
		put(centreFor(at, side));
	}
	// the chip follows the gizmo every frame it moves; which side is free is asked a few times a second (it
	// reads layout), and again on a slow timer for chrome that arrives while the gizmo stands still (a toast)
	$effect(() => {
		seat($gizmoChipAt, performance.now() - pickedAt > 250);
	});
	$effect(() => {
		const timer = setInterval(() => seat($gizmoChipAt, true), 700);
		return () => clearInterval(timer);
	});

	const label = $derived(/** @type {Record<string, string>} */ (ORIENTATION_LABEL)[$gizmoOrientation] ?? 'World');
	const armed = $derived($gizmoFacePicking || $gizmoFrameTurning);

	/** the menu's rows: the four frames, then what the frame in force can do */
	function items() {
		/** @type {any[]} */
		const rows = [
			{ section: 'Gizmo orientation' },
			{ label: 'World', hint: 'the world axes', checked: $gizmoOrientation === 'world', action: () => chooseOrientation('world') },
			{ label: 'Local', hint: "the object's own axes", checked: $gizmoOrientation === 'local', action: () => chooseOrientation('local') },
			{
				label: $gizmoFace ? 'Face (' + $gizmoFace.name + ')' : 'Face',
				hint: 'a face you pick',
				checked: $gizmoOrientation === 'face',
				action: () => chooseOrientation('face')
			},
			{ label: 'Custom', hint: 'a frame you turn', checked: $gizmoOrientation === 'custom', action: () => chooseOrientation('custom') },
			{ section: ' ' },
			{ label: $gizmoFacePicking ? 'Cancel the face pick' : 'Pick a face…', icon: 'pipette', action: () => ($gizmoFacePicking ? cancelGizmoFacePick() : startGizmoFacePick()) }
		];
		if ($gizmoOrientation === 'custom')
			rows.push(
				{ label: $gizmoFrameTurning ? 'Done turning the gizmo' : 'Turn the gizmo only', icon: 'rotate-ccw', checked: $gizmoFrameTurning, action: () => toggleFrameTurning() },
				{ label: 'Reset the custom frame', icon: 'undo-2', action: () => resetCustomFrame() }
			);
		return rows;
	}

	/** @param {MouseEvent} e */
	function open(e) {
		const r = /** @type {HTMLElement} */ (e.currentTarget).getBoundingClientRect();
		menu = { x: r.left, y: r.bottom + 4, items: items() };
	}
</script>

{#if spot}
	<button
		type="button"
		id="gizmo-orient-chip"
		class="gizmo-orient-chip"
		class:gizmo-orient-armed={armed}
		style:left={spot.x + 'px'}
		style:top={spot.y + 'px'}
		aria-haspopup="menu"
		aria-expanded={!!menu}
		aria-label={'Gizmo orientation: ' + label}
		title={'Gizmo orientation: ' + label}
		data-orientation={$gizmoOrientation}
		onclick={open}
	>
		<span class="gizmo-orient-face">
			<Icon name="move-3d" size={16} aria-hidden="true" />
			<span>{$gizmoFacePicking ? 'Pick a face' : $gizmoFrameTurning ? 'Turning' : label}</span>
		</span>
	</button>
{/if}
{#if menu}
	<ContextMenu x={menu.x} y={menu.y} items={menu.items} onclose={() => (menu = null)} />
{/if}

<style>
	/* the BUTTON is the hit target (44 px on a coarse pointer); the pill inside is what is drawn */
	.gizmo-orient-chip {
		position: fixed;
		z-index: var(--z-canvas-overlay);
		transform: translate(-50%, -50%);
		display: inline-flex;
		align-items: center;
		justify-content: center;
		min-width: 28px;
		min-height: 28px;
		padding: 2px;
		border: 0;
		background: transparent;
		cursor: pointer;
		touch-action: manipulation;
	}
	.gizmo-orient-face {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 2px 8px;
		border-radius: var(--radius-pill, 999px);
		border: 1px solid var(--border);
		background: var(--surface-2);
		color: var(--text-2);
		font-size: var(--fs-badge, 11px);
		line-height: 1.6;
		white-space: nowrap;
		opacity: 0.86;
	}
	.gizmo-orient-chip:hover .gizmo-orient-face,
	.gizmo-orient-chip:focus-visible .gizmo-orient-face {
		opacity: 1;
		color: var(--text);
	}
	.gizmo-orient-chip:focus-visible {
		outline: none;
	}
	.gizmo-orient-chip:focus-visible .gizmo-orient-face {
		outline: 2px solid var(--focus-ring, var(--accent));
		outline-offset: 1px;
	}
	.gizmo-orient-armed .gizmo-orient-face {
		border-color: var(--accent);
		color: var(--text);
		opacity: 1;
	}
	@media (pointer: coarse) {
		.gizmo-orient-chip {
			min-width: 44px;
			min-height: 44px;
		}
	}
</style>
