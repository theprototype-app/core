<script>
	import { MAIN_GRAPH_LABEL } from '$lib/graphContract.js';
	// #20 P7: the GRAPHS tree — a navigator for the documents of one editor kind.
	//
	// A collapsible section stacked ABOVE the palette in the same left pane (the fork
	// answer): both visible at once, no new column, and the collapse state persists like
	// every other section. It is a NAVIGATOR, not a second object list, so it lists only
	// `Scene` plus the objects that actually own a document of this kind — an object with
	// no flow graph has nothing to navigate to.
	//
	// Clicking a row SELECTS the object, which is what switches the editor's scope: both
	// editors derive their scope from the selection rather than from a scope control, so
	// there is one way for the scope to change and the tree does not need its own.
	//
	// THREE trees are not reactive, so the rows list `objectsGroup` as a dependency —
	// without it a rename or a delete leaves a stale name in the tree.
	import Icon from '../ui/Icon.svelte';
	import { minimalScroll } from '$lib/ui/minimalScroll.js';
	import { objectsGroup, selectedObjects } from '../../stores/sceneStore';
	import { applySelectionSet, deselectObject } from '$lib/objectActions';
	import { activeMaterialSlot } from '$lib/slotDraw.js';

	/** `paneHeight` is the LEFT COLUMN's measured height — see the resize ceiling below.
	 * 105-slot-shaders: `keyParts` (the shader editor passes shaderGraph's `shaderKeyParts`) reads a key as
	 * `{uuid, slot}`, so a slot document lists UNDER its object; `slotsOf` names an object's slots. Absent (the
	 * flow editor) = every key is an object uuid, exactly as before.
	 * @type {{ kind: 'flow'|'shader', documents: Record<string, any>, sceneKey: string,
	 *   label?: string, paneHeight?: number,
	 *   keyParts?: ((key: string) => {uuid: string | null, slot: string | null}) | null,
	 *   slotsOf?: ((object: any) => {id: string, name: string}[]) | null }} */
	let { kind, documents, sceneKey, label = 'Graphs', paneHeight = 0, keyParts = null, slotsOf = null } = $props();

	const LS = typeof localStorage !== 'undefined' ? localStorage : null;
	// a ONE-TIME read of `kind` on purpose: an editor never changes which kind it shows,
	// so the persisted collapse state is looked up once at mount
	// svelte-ignore state_referenced_locally
	let open = $state(LS?.getItem('graphTree:' + kind) !== 'false');
	function toggle() {
		open = !open;
		LS?.setItem('graphTree:' + kind, String(open));
	}

	// ---- the resize grip, the animation clip list's shape exactly ---------------
	// That list's cap used to be a FLAT 360px with no relation to its pane, so on a short
	// dock the grip was pushed clean off the bottom of the window with no way back. So the
	// ceiling is derived from the MEASURED column, less the room the palette below needs
	// (a group header plus a few entries), and the floor keeps the grip grabbable.
	const TREE_RESERVE = 132;
	// svelte-ignore state_referenced_locally
	let treeH = $state(parseInt(LS?.getItem('graphTree:h:' + kind) ?? '120') || 120);
	let resizing = $state(false);
	const treeMax = $derived(Math.max(56, (paneHeight || 320) - TREE_RESERVE));
	// re-clamp whenever the pane SHRINKS (dock resize, window resize, undock, or a stored
	// height from a taller pane): a height that was legal before must not strand the grip
	$effect(() => {
		const max = treeMax;
		if (treeH > max) treeH = max;
	});
	function startResize(/** @type {any} */ e) {
		resizing = true;
		e.currentTarget.setPointerCapture(e.pointerId);
		e.preventDefault();
	}
	function doResize(/** @type {any} */ e) {
		if (!resizing) return;
		treeH = Math.min(Math.max(56, treeH + e.movementY), treeMax);
	}
	function endResize(/** @type {any} */ e) {
		if (!resizing) return;
		resizing = false;
		e.currentTarget.releasePointerCapture?.(e.pointerId);
		LS?.setItem('graphTree:h:' + kind, String(treeH));
	}

	// $objectsGroup is READ here on purpose: a derived that only watched `documents`
	// would keep a deleted object's name forever (the THREE-trees-are-not-reactive rule)
	const rows = $derived(
		[...new Set(Object.keys(documents ?? {})
			.filter((key) => key !== sceneKey)
			.map((key) => (keyParts ? (keyParts(key).uuid ?? key) : key)))]
			.map((uuid) => {
				const object = $objectsGroup?.getObjectByProperty('uuid', uuid);
				const slots = keyParts ? slotRowsOf(uuid, object) : [];
				return {
					uuid,
					name: object?.name || object?.type || 'Object',
					// an ORPHAN: the document outlives its object until the next save prunes
					// it, so say so rather than pretending it is navigable
					missing: !object,
					own: !!documents?.[uuid],
					nodes: (documents?.[uuid]?.nodes ?? []).length,
					slots
				};
			})
			.sort((a, b) => a.name.localeCompare(b.name))
	);

	/** 105-slot-shaders: an object's slot documents, in slot order (a gone slot = an orphan, listed last)
	 * @param {string} uuid @param {any} object */
	function slotRowsOf(uuid, object) {
		const names = object && slotsOf ? slotsOf(object) : [];
		return Object.keys(documents ?? {})
			.map((key) => ({ key, parts: /** @type {any} */ (keyParts)(key) }))
			.filter(({ parts }) => parts.uuid === uuid && parts.slot)
			.map(({ key, parts }) => {
				const index = names.findIndex((n) => n.id === parts.slot);
				return {
					key,
					index,
					name: index >= 0 ? names[index].name : 'Removed slot',
					missing: !object || index < 0,
					nodes: (documents?.[key]?.nodes ?? []).length
				};
			})
			.sort((a, b) => (a.index < 0 ? 1e9 : a.index) - (b.index < 0 ? 1e9 : b.index));
	}

	const sceneNodes = $derived((documents?.[sceneKey]?.nodes ?? []).length);
	const sceneActive = $derived(($selectedObjects?.length ?? 0) !== 1);
	/** @param {string} uuid */
	const isActive = (uuid) => $selectedObjects?.length === 1 && $selectedObjects[0] === uuid;
</script>

<div class="gt-wrap" id={'graph-tree-' + kind}>
	<button class="gt-head" onclick={toggle} aria-expanded={open}>
		{#if open}
			<Icon name="chevron-down" size={16} aria-hidden="true" />
		{:else}
			<Icon name="chevron-right" size={16} aria-hidden="true" />
		{/if}
		<span class="flex-1 text-left">{label}</span>
		<span class="gt-count">{rows.length + (sceneNodes ? 1 : 0)}</span>
	</button>
	{#if open}
		<div class="gt-body" use:minimalScroll role="tree" aria-label={label} style="max-height: {treeH}px">
			<!-- Scene is ALWAYS the root, whether or not it owns a document: it is where a
			     deselect takes you, so it must be reachable even when empty -->
			<button
				class="gt-row gt-root"
				role="treeitem"
				aria-level={1}
				aria-selected={!!sceneActive}
				class:gt-active={sceneActive}
				id={'graph-tree-' + kind + '-scene'}
				onclick={() => deselectObject()}
				title={kind === 'flow' ? 'Main: the scene-wide graph every game\'s logic is reachable from (deselects everything)' : 'The scene-wide graph. Deselect everything'}
			>
				<span class="gt-ico"><Icon name="waypoints" size={16} aria-hidden="true" /></span>
				<!-- 36 (G1): the scene's flow graph IS "Main" -->
				<span class="flex-1 truncate text-left">{kind === 'flow' ? MAIN_GRAPH_LABEL : 'Scene'}</span>
				{#if sceneNodes}<span class="gt-count">{sceneNodes}</span>{/if}
			</button>
			{#each rows as row (row.uuid)}
				<button
					class="gt-row gt-child"
					role="treeitem"
					aria-level={2}
					aria-selected={!!isActive(row.uuid)}
					class:gt-active={isActive(row.uuid)}
					class:gt-missing={row.missing}
					onclick={() => !row.missing && applySelectionSet([row.uuid])}
					disabled={row.missing}
					title={row.missing
						? row.name + ': the object is gone; the graph is dropped on the next save'
						: 'Edit ' + row.name + "'s own graph"}
				>
					<span class="flex-1 truncate text-left">{row.name}</span>
					{#if row.own || !keyParts}<span class="gt-count">{row.nodes}</span>{/if}
				</button>
				{#each row.slots as slot (slot.key)}
					<button
						class="gt-row gt-child gt-slot"
						role="treeitem"
						aria-level={3}
						aria-selected={!!(isActive(row.uuid) && slot.index === $activeMaterialSlot)}
						class:gt-active={isActive(row.uuid) && slot.index === $activeMaterialSlot}
						class:gt-missing={slot.missing}
						data-shader-key={slot.key}
						onclick={() => {
							if (slot.missing) return;
							applySelectionSet([row.uuid]);
							activeMaterialSlot.set(slot.index);
						}}
						disabled={slot.missing}
						title={slot.missing
							? 'That slot is gone; its shader is dropped on the next save (undo brings the slot back)'
							: "Edit the shader of " + row.name + "'s slot " + slot.name}
					>
						<span class="gt-ico"><Icon name="layers" size={16} aria-hidden="true" /></span>
						<span class="flex-1 truncate text-left">{slot.name}</span>
						<span class="gt-count">{slot.nodes}</span>
					</button>
				{/each}
			{/each}
			{#if !rows.length}
				<p class="gt-empty">
					{kind === 'shader'
						? 'No object has its own shader yet. Select one and create it.'
						: 'No object has its own flow yet.'}
				</p>
			{/if}
		</div>
		<!-- drag to give the tree more (or less) room, the animation clip list's grip -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			id={'graph-tree-' + kind + '-resize'}
			class="gt-grip"
			class:gt-grip-on={resizing}
			style="touch-action: none"
			title="Drag to resize the list"
			onpointerdown={startResize}
			onpointermove={doResize}
			onpointerup={endResize}
		></div>
	{/if}
</div>

<style>
	.gt-wrap {
		border-bottom: 1px solid var(--border);
		flex: 0 0 auto;
	}
	.gt-head {
		display: flex;
		align-items: center;
		gap: 4px;
		width: 100%;
		padding: 4px 6px;
		font-size: 10px;
		font-weight: 600;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		/* 38 R11: semantic tokens, defined in every theme */
		color: var(--text-muted);
	}
	.gt-head:hover {
		color: var(--text);
	}
	.gt-body {
		/* bounded by the grip's height (inline), so a scene with fifty flows can never
		   push the palette off the pane */
		overflow-y: auto;
		/* the minimal-scroll thumb is placed against this box; the inline max-height is
		   re-rendered, so `relative` lives here rather than in the action's inline style */
		position: relative;
	}
	.gt-grip {
		height: 6px;
		cursor: ns-resize;
		border-top: 1px solid var(--border);
		background: var(--surface-2);
	}
	.gt-grip:hover,
	.gt-grip-on {
		background: color-mix(in srgb, var(--accent) 40%, transparent);
	}
	.gt-row {
		display: flex;
		align-items: center;
		gap: 4px;
		width: 100%;
		padding: 2px 6px;
		font-size: 11px;
		color: var(--text-2);
		min-width: 0;
	}
	.gt-row:hover:not(:disabled) {
		background: var(--surface-hover);
	}
	.gt-child {
		padding-left: 20px;
	}
	.gt-slot {
		padding-left: 32px;
	}
	.gt-active {
		background: var(--accent-soft);
		color: var(--accent-soft-text);
	}
	.gt-missing {
		opacity: 0.45;
		font-style: italic;
	}
	.gt-ico {
		display: inline-flex;
		color: var(--text-muted);
	}
	.gt-count {
		font-size: 9px;
		color: var(--text-muted);
		font-variant-numeric: tabular-nums;
	}
	.gt-empty {
		padding: 4px 8px 6px 20px;
		font-size: 10px;
		color: var(--text-muted);
	}
</style>
