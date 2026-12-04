<script>
	// 60 Q5: Tools ▸ Reference images… — the one place a reference image is changed (the planes
	// themselves cannot be clicked: they are locked and unpickable). On the shared ToolboxWindow
	// shell: a floating palette on desktop, a bottom sheet on a phone. Also hosts the image-DROP
	// menu ("Use as reference"), which App's drop handler opens through `underlayDropMenu`.
	import Icon from '../ui/Icon.svelte';
	import ToolboxWindow from '../ui/ToolboxWindow.svelte';
	import Slider from '../ui/Slider.svelte';
	import ContextMenu from '../ContextMenu.svelte';
	import {
		underlays,
		underlayWindowOpen,
		underlayDropMenu,
		addUnderlay,
		updateUnderlay,
		removeUnderlay,
		setUnderlayShared,
		isMine,
		normalizeUnderlay,
		cropOf
	} from '$lib/underlays';
	import { matchesSnapshot, cropPatch, layFlatQuaternion, standUpQuaternion, rotationDegrees, quaternionFromDegrees } from '$lib/underlayEdit';
	import {
		underlayGizmo,
		underlayCalibrate,
		toggleUnderlayGizmo,
		stopUnderlayGizmo,
		startUnderlayCalibrate,
		cancelUnderlayCalibrate,
		applyUnderlayCalibrate,
		underlayBaselines,
		markUnderlayBaselines,
		resetUnderlay,
		underlayTrace,
		startUnderlayTrace,
		cancelUnderlayTrace,
		setUnderlayTraceThin
	} from '$lib/underlayGizmo';
	import { transformMode } from '../../stores/sceneStore';
	import { underlayPoseFromView, GROUND_LIFT } from '$lib/underlayPose';
	import { nameOf } from '$lib/lockControl';
	import { isLocked, isVRMode } from '../../stores/sceneStore';
	import { peers } from '../../stores/appStore';

	const open = $derived($underlayWindowOpen && $isLocked !== true && !$isVRMode);
	/** @type {any} */
	const peerConn = $derived($peers);
	const connected = $derived((peerConn?.openedPeers?.size ?? 0) > 0);
	/** the placement a new image takes ("Add image…" in this window) */
	let addMode = $state(/** @type {'ground' | 'view'} */ ('ground'));
	/** @type {HTMLInputElement | null} */
	let picker = $state(null);

	/** @param {File[]} files @param {'ground' | 'view'} mode */
	async function useAsReference(files, mode) {
		for (const file of files) {
			const pose = underlayPoseFromView(mode);
			if (!pose) return;
			await addUnderlay(file, pose);
		}
		underlayWindowOpen.set(true);
	}

	const dropItems = $derived(
		$underlayDropMenu
			? [
					{ section: $underlayDropMenu.files.length > 1 ? `${$underlayDropMenu.files.length} images` : $underlayDropMenu.files[0]?.name ?? 'Image' },
					{
						label: 'Use as reference — on the ground',
						icon: 'image-up',
						tooltip: 'A see-through, unclickable image lying on the ground to build over (hidden in Play, never exported)',
						action: () => useAsReference($underlayDropMenu?.files ?? [], 'ground')
					},
					{
						label: 'Use as reference — facing the view',
						tooltip: 'A see-through, unclickable image standing in front of you, square to this view',
						action: () => useAsReference($underlayDropMenu?.files ?? [], 'view')
					},
					{
						label: 'Add to the Explorer',
						icon: 'folder-open',
						tooltip: 'Keep the image in your library (drag it onto an object to texture it)',
						action: () => {
							const files = $underlayDropMenu?.files ?? [];
							void import('$lib/explorer').then((m) => m.importFiles(files));
						}
					}
				]
			: []
	);

	/** @param {any} u @param {'ground' | 'view'} mode */
	function setMode(u, mode) {
		if (u.mode === mode) return;
		const pose = underlayPoseFromView(mode);
		if (pose) updateUnderlay(u.id, pose);
	}
	/** @param {any} u */
	function faceView(u) {
		const pose = underlayPoseFromView(u.mode);
		if (pose) updateUnderlay(u.id, { position: pose.position, quaternion: pose.quaternion });
	}
	/** a ground image's height over the ground plane (cm precision is plenty) @param {any} u */
	const lift = (u) => Math.round((u.position[1] - GROUND_LIFT) * 100) / 100;

	// ---- 81 X4: gizmo, numeric pose, lay flat / stand up, lock, calibrate, flip, crop, grayscale ----
	/** the gizmo tools, in the editor toolbar's order */
	const GIZMO_TOOLS = [
		{ mode: 'translate', icon: 'move', label: 'Move' },
		{ mode: 'rotate', icon: 'rotate-cw', label: 'Rotate' },
		{ mode: 'scale', icon: 'scaling', label: "Scale (keeps the picture's proportions)" }
	];
	/** the real distance typed for a calibration (metres) */
	let calLength = $state(1);
	// the window is the only way in, so closing it (or Play / VR hiding it) puts both down
	$effect(() => {
		if (!open) {
			stopUnderlayGizmo();
			cancelUnderlayCalibrate();
			cancelUnderlayTrace();
		} else markUnderlayBaselines(); // 81 X4 follow-up: what each row's Reset goes back to
	});
	const metres = (/** @type {number} */ v) => Math.round(v * 1000) / 1000;
	/** @param {any} u @param {number} axis @param {string} value */
	function setPositionAxis(u, axis, value) {
		const v = Number(value);
		if (value === '' || !Number.isFinite(v)) return;
		const position = [...u.position];
		position[axis] = v;
		updateUnderlay(u.id, { position });
	}
	/** @param {any} u @param {number} axis @param {string} value */
	function setRotationAxis(u, axis, value) {
		const v = Number(value);
		if (value === '' || !Number.isFinite(v)) return;
		const deg = rotationDegrees(u.quaternion);
		deg[axis] = v;
		updateUnderlay(u.id, { quaternion: quaternionFromDegrees(deg) });
	}
	/** a crop side, typed in percent, that leaves the picture where it lies @param {any} u @param {number} side @param {string} value */
	function setCropSide(u, side, value) {
		const v = Number(value);
		if (value === '' || !Number.isFinite(v)) return;
		const next = [...cropOf(u)];
		next[side] = v / 100;
		// what the record will really keep (the 5 % window rule), so the move matches it
		const crop = normalizeUnderlay({ id: 'x', crop: next })?.crop ?? [0, 0, 0, 0];
		updateUnderlay(u.id, cropPatch(u, crop));
	}
	const pct = (/** @type {number} */ v) => Math.round(v * 1000) / 10;
	const CROP_SIDES = ['Left', 'Top', 'Right', 'Bottom'];
</script>

{#if $underlayDropMenu}
	<ContextMenu x={$underlayDropMenu.x} y={$underlayDropMenu.y} items={dropItems} sizeKey="underlayDrop" on:close={() => underlayDropMenu.set(null)} />
{/if}

{#if open}
	<ToolboxWindow id="underlay-window" key="underlayWindow" title="Reference images" width={264} onclose={() => underlayWindowOpen.set(false)}>
		{#snippet actions()}
			<button id="underlay-close" class="tbx-hbtn" aria-label="Close" title="Close" onclick={() => underlayWindowOpen.set(false)}
				><Icon name="x" size={16} aria-hidden="true" /></button
			>
		{/snippet}

		<div class="tbx-row text-xs">
			<button id="underlay-add" class="tbx-cmd" title="Pick an image to lay in the scene as a reference" onclick={() => picker?.click()}>Add image…</button>
			<select id="underlay-add-mode" class="tbx-cmd" aria-label="Where a new image goes" bind:value={addMode}>
				<option value="ground">On the ground</option>
				<option value="view">Facing the view</option>
			</select>
			<input
				bind:this={picker}
				type="file"
				accept="image/*"
				multiple
				hidden
				onchange={(e) => {
					const files = [...(e.currentTarget.files ?? [])];
					e.currentTarget.value = '';
					if (files.length) void useAsReference(files, addMode);
				}}
			/>
		</div>

		{#if !$underlays.length}
			<div class="tbx-row text-xs text-text-muted" id="underlay-empty">Drop an image on the viewport, or Add image…, to trace over a plan, a sketch or a photo.</div>
		{/if}

		{#each $underlays as u (u.id)}
			{@const mine = isMine(u.id)}
			<div class="ul-item" data-underlay={u.id}>
				<div class="tbx-row text-xs ul-head">
					<img class="ul-thumb" src={u.src} alt="" />
					<span class="ul-name" title={u.name}>{u.name}</span>
					{#if mine}
						<button
							class="tbx-hbtn"
							data-ul="lock"
							aria-pressed={u.locked === true}
							title={u.locked ? 'Unlock: let it be moved, turned and scaled again' : 'Lock where it is: no moving, turning or scaling'}
							aria-label={u.locked ? 'Unlock' : 'Lock'}
							onclick={() => updateUnderlay(u.id, { locked: !u.locked })}><Icon name={u.locked ? 'lock' : 'lock-open'} size={16} aria-hidden="true" /></button
						>
						<button class="tbx-hbtn" data-ul="visible" aria-pressed={u.visible} title={u.visible ? 'Hide' : 'Show'} aria-label={u.visible ? 'Hide' : 'Show'} onclick={() => updateUnderlay(u.id, { visible: !u.visible })}
							><Icon name={u.visible ? 'eye' : 'eye-off'} size={16} aria-hidden="true" /></button
						>
						<button class="tbx-hbtn" data-ul="remove" title="Remove this reference image" aria-label="Remove" onclick={() => removeUnderlay(u.id)}
							><Icon name="trash-2" size={16} aria-hidden="true" /></button
						>
					{/if}
				</div>
				{#if mine}
					<div class="tbx-row text-xs">
						<span class="text-text-muted">Opacity</span>
						<Slider value={u.opacity} min={0.05} max={1} step={0.05} label="Opacity" width="120px" format={(v) => Math.round(v * 100) + '%'} data-ul="opacity" onchange={(v) => updateUnderlay(u.id, { opacity: v })} />
					</div>
					{#if u.locked}
						<div class="tbx-row text-xs text-text-muted" data-ul="locked-note">Locked where it is. Unlock to move, turn or scale it.</div>
					{:else}
					<div class="tbx-row text-xs ul-tools">
						{#each GIZMO_TOOLS as t (t.mode)}
							<button
								class="tbx-btn"
								data-ul={'gizmo-' + t.mode}
								aria-pressed={$underlayGizmo === u.id && $transformMode === t.mode}
								title={t.label + ' with the gizmo (press again to put it away)'}
								aria-label={t.label}
								onclick={() => toggleUnderlayGizmo(u.id, t.mode)}><Icon name={t.icon} size={16} aria-hidden="true" /></button
							>
						{/each}
						<button class="tbx-cmd" data-ul="lay-flat" title="Turn it to lie face up, keeping the way it points" onclick={() => updateUnderlay(u.id, { mode: 'ground', quaternion: layFlatQuaternion(u.quaternion) })}>Lay flat</button>
						<button class="tbx-cmd" data-ul="stand-up" title="Turn it upright, keeping the way it faces" onclick={() => updateUnderlay(u.id, { mode: 'view', quaternion: standUpQuaternion(u.quaternion) })}>Stand up</button>
					</div>
					<div class="tbx-row text-xs">
						<span class="text-text-muted">Size</span>
						<Slider value={u.width} min={0.5} max={Math.max(200, u.width)} step={0.5} label="Width in metres" width="120px" format={(v) => v.toFixed(1) + ' m'} data-ul="width" onchange={(v) => updateUnderlay(u.id, { width: v })} />
					</div>
					{#if u.mode === 'ground'}
						<div class="tbx-row text-xs">
							<span class="text-text-muted">Height</span>
							<Slider
								value={lift(u)}
								min={-5}
								max={20}
								step={0.05}
								label="Height over the ground"
								width="120px"
								format={(v) => v.toFixed(2) + ' m'}
								data-ul="lift"
								onchange={(v) => updateUnderlay(u.id, { position: [u.position[0], v + GROUND_LIFT, u.position[2]] })}
							/>
						</div>
					{/if}
					<div class="tbx-row text-xs">
						<select class="tbx-cmd" data-ul="mode" aria-label="Placement" value={u.mode} onchange={(e) => setMode(u, /** @type {any} */ (e.currentTarget.value))}>
							<option value="ground">On the ground</option>
							<option value="view">Facing the view</option>
						</select>
						<button class="tbx-cmd" data-ul="here" title={u.mode === 'view' ? 'Stand it in front of the current view again' : 'Move it under the point you are looking at, turned to this view'} onclick={() => faceView(u)}
							>{u.mode === 'view' ? 'Face the view' : 'Move here'}</button
						>
					</div>
					<details class="ul-more" data-ul="pose">
						<summary class="text-xs text-text-muted">Position, rotation, width</summary>
						<div class="ul-grid text-xs">
							<span class="text-text-muted">Position</span>
							{#each ['X', 'Y', 'Z'] as ax, i (ax)}
								<input class="ul-num" type="number" step="0.1" data-ul={'pos-' + ax.toLowerCase()} aria-label={'Position ' + ax + ' (m)'} title={'Position ' + ax + ' (m)'} value={metres(u.position[i])} onchange={(e) => setPositionAxis(u, i, e.currentTarget.value)} />
							{/each}
							<span class="text-text-muted">Rotation</span>
							{#each ['X', 'Y', 'Z'] as ax, i (ax)}
								<input class="ul-num" type="number" step="1" data-ul={'rot-' + ax.toLowerCase()} aria-label={'Rotation ' + ax + ' (degrees)'} title={'Rotation ' + ax + ' (degrees)'} value={rotationDegrees(u.quaternion)[i]} onchange={(e) => setRotationAxis(u, i, e.currentTarget.value)} />
							{/each}
							<span class="text-text-muted">Width</span>
							<input class="ul-num" type="number" step="0.1" min="0.01" data-ul="width-num" aria-label="Width (m)" title="Width (m)" value={metres(u.width)} onchange={(e) => { const v = Number(e.currentTarget.value); if (v > 0) updateUnderlay(u.id, { width: v }); }} />
							<span class="text-text-muted ul-unit">m</span>
						</div>
					</details>
					{#if $underlayCalibrate?.id === u.id}
						{@const pts = $underlayCalibrate.points}
						<div class="tbx-row text-xs" data-ul="cal-status">
							{#if pts.length < 2}
								Click point {pts.length + 1} of 2 on the image
							{:else}
								Measured {metres(Math.hypot(pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]))} m. Really:
							{/if}
						</div>
						<div class="tbx-row text-xs">
							{#if pts.length >= 2}
								<input
									class="ul-num ul-len"
									type="number"
									min="0"
									step="any"
									data-ul="cal-length"
									aria-label="The real distance between the two points (m)"
									bind:value={calLength}
									onkeydown={(e) => {
										// the field owns its keys (the capture stack lets a typing Esc pass): Esc cancels here too
										if (e.key === 'Escape') {
											e.preventDefault();
											e.stopPropagation();
											cancelUnderlayCalibrate();
										}
									}}
								/>
								<span class="text-text-muted">m</span>
								<button class="tbx-primary" data-ul="cal-apply" onclick={() => applyUnderlayCalibrate(calLength)}>Apply</button>
							{/if}
							<button class="tbx-cmd" data-ul="cal-cancel" onclick={() => cancelUnderlayCalibrate()}>Cancel</button>
						</div>
					{:else}
						<div class="tbx-row text-xs">
							<button class="tbx-cmd" data-ul="calibrate" title="Click two points on the image whose real distance you know, then type it: the image is scaled to match" onclick={() => startUnderlayCalibrate(u.id)}
								><Icon name="ruler" size={16} aria-hidden="true" /> Calibrate scale…</button
							>
						</div>
					{/if}
					{/if}
					<div class="tbx-row text-xs">
						<button class="tbx-cmd" class:tbx-on={u.flipX === true} data-ul="flip-x" aria-pressed={u.flipX === true} title="Mirror the image left to right" onclick={() => updateUnderlay(u.id, { flipX: !u.flipX })}>Flip H</button>
						<button class="tbx-cmd" class:tbx-on={u.flipY === true} data-ul="flip-y" aria-pressed={u.flipY === true} title="Mirror the image top to bottom" onclick={() => updateUnderlay(u.id, { flipY: !u.flipY })}>Flip V</button>
						{#if !u.locked}
							<button
								class="tbx-cmd"
								data-ul="reset"
								disabled={!$underlayBaselines[u.id] || matchesSnapshot(u, $underlayBaselines[u.id])}
								title="Put this image back as it was when you opened this window: place, size, opacity, flip, crop and grayscale (reference images are not in Undo)"
								onclick={() => resetUnderlay(u.id)}>Reset</button
							>
						{/if}
						<label class="flex items-center gap-1" title="Show the image in shades of grey, so colour in the scene stands out over it">
							<input class="tbx-check" type="checkbox" data-ul="gray" checked={u.gray === true} onchange={(e) => updateUnderlay(u.id, { gray: e.currentTarget.checked })} />
							Grayscale
						</label>
					</div>
					<details class="ul-more" data-ul="crop">
						<summary class="text-xs text-text-muted">Crop{cropOf(u).some((v) => v > 0) ? ' (on)' : ''}</summary>
						<div class="ul-grid ul-grid-crop text-xs">
							{#each CROP_SIDES as side, i (side)}
								<span class="text-text-muted">{side}</span>
								<input class="ul-num" type="number" min="0" max="95" step="1" data-ul={'crop-' + side.toLowerCase()} aria-label={'Crop ' + side.toLowerCase() + ' (% of the image)'} value={pct(cropOf(u)[i])} onchange={(e) => setCropSide(u, i, e.currentTarget.value)} />
							{/each}
						</div>
					</details>
					<div class="tbx-row text-xs">
						<label class="flex items-center gap-1" title={connected ? 'Everyone in your room sees it (read-only); off takes it back' : 'Shared with whoever is in your room once you connect'}>
							<input class="tbx-check" type="checkbox" data-ul="share" checked={u.shared} onchange={(e) => setUnderlayShared(u.id, e.currentTarget.checked)} />
							Share with session
						</label>
					</div>
				{:else}
					<div class="tbx-row text-xs text-text-muted" data-ul="from">Shared by {nameOf(u.owner ?? '') || 'a peer'} · read-only</div>
				{/if}
				<!-- 110 row 3: TRACE, for any image shown here: one click inside a shape, the app follows its edge -->
				{#if $underlayTrace?.id === u.id}
					<div class="tbx-row text-xs" data-ul="trace-status" role="status">
						{$underlayTrace.busy ? 'Tracing…' : 'Click inside a shape on the image. Works on flat art and plans; photos need drawing by hand or by the AI.'}
					</div>
					<div class="tbx-row text-xs">
						<label class="flex items-center gap-1" title="Door swings, dimension lines and hatching that touch the shape are left out">
							<input class="tbx-check" type="checkbox" data-ul="trace-thin" checked={$underlayTrace.thin} onchange={(e) => setUnderlayTraceThin(e.currentTarget.checked)} />
							Leave out thin lines
						</label>
						<button class="tbx-cmd" data-ul="trace-cancel" onclick={() => cancelUnderlayTrace()}>Cancel</button>
					</div>
				{:else}
					<div class="tbx-row text-xs">
						<button
							class="tbx-cmd"
							data-ul="trace"
							disabled={!u.visible}
							title={u.visible ? 'Click inside a shape on the image: the app follows its edge and makes a flat shape on it. Works on flat art and plans; photos need drawing by hand or by the AI.' : 'Show the image to trace it'}
							onclick={() => startUnderlayTrace(u.id)}><Icon name="lasso" size={16} aria-hidden="true" /> Trace…</button
						>
					</div>
				{/if}
			</div>
		{/each}

		{#snippet status()}
			<span id="underlay-status">Locked · hidden in Play · never exported{connected ? '' : ' · on this device'}</span>
		{/snippet}
	</ToolboxWindow>
{/if}

<style>
	/* one image's block: a full-width cell of the toolbox body's button grid (the .tbx-row rule) —
	   without it the block took one 36px cell and every slider in it measured 0px */
	.ul-item {
		grid-column: 1 / -1;
		min-width: 0;
		border-top: 1px solid var(--border);
		padding-top: 4px;
	}
	.ul-head {
		gap: 6px;
		align-items: center;
	}
	.ul-thumb {
		width: 28px;
		height: 28px;
		object-fit: cover;
		border-radius: 3px;
		flex: none;
	}
	/* 81 X4 */
	.ul-tools {
		gap: 4px;
		align-items: center;
		flex-wrap: wrap;
	}
	.ul-more {
		padding: 2px 0;
	}
	.ul-more > summary {
		cursor: pointer;
		padding: 2px 0;
	}
	.ul-grid {
		display: grid;
		grid-template-columns: auto repeat(3, minmax(0, 1fr));
		gap: 4px;
		align-items: center;
		padding: 2px 0;
	}
	.ul-grid-crop {
		grid-template-columns: auto minmax(0, 1fr) auto minmax(0, 1fr);
	}
	.ul-num {
		width: 100%;
		min-width: 0;
		padding: 2px 4px;
		border: 1px solid var(--border);
		border-radius: 4px;
		background: transparent;
		color: inherit;
		font: inherit;
	}
	.ul-len {
		width: 72px;
	}
	.ul-unit {
		grid-column: span 2;
	}
	.ul-name {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
</style>
