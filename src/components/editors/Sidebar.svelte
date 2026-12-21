<script lang="ts">
	import { nodeCatalog } from '$lib/nodeCatalog';
	import { disabledNodeTypes, paletteCatalog } from '$lib/nodeTypePrefs'; // 36 B7: the node manager
	import { nodeDocOrLoading, nodeDocIfLoaded, nodeDocsReady } from '$lib/nodeDocsLazy.js'; // lazy manual: a short loading line first
	import { searchPalette } from '$lib/nodes/library/paletteSearch.js'; // LIB-03: one ranked search over built-in + library
	// the ready flag is an argument so the title re-reads when the manual arrives (a comma expression here breaks svelte-check)
	const nodeDocTitle = (_ready: unknown, node: any) => (node.lib ? node.title : nodeDocOrLoading(node.type));
	import { moduleNodeGroups } from '$lib/moduleSDK';
	import { roving } from '$lib/keyboardNav';
	import { customNodeDefs } from '../../stores/flowStore';
	// 116: the community library's nodes. A group that only opens the browser (Templates > Community, Nodes); it
	// lists nothing here, so no kit text is in the palette before the person has added a kit.
	import { libraryProvider } from '$lib/cloudHooks';
	import { openLibraryBrowser } from '../../stores/appStore.js';

	// tap/click adds the node (touch has no HTML5 drag); Nodes.svelte places it at
	// the pane centre. A real drag fires no click, so desktop drag is unaffected.
	export let onPick: (type: string) => void = () => {};
	// touch drag-to-place: place the node at a screen point when a touch drag drops
	// onto the flow pane (desktop keeps using native HTML5 drag -> onDrop).
	export let onPlaceAt: (type: string, clientX: number, clientY: number) => void = () => {};
	// LIB-03: the standard library (it ships with the app, so it lists offline): each module is one
	// more entry of the same list, dragged or tapped like a built-in ('library:<id>'); adding it
	// embeds the module in the scene and pins it. `updates` = embedded modules the app has a newer
	// version of; Update is the person's own click, never automatic.
	export let library: any[] = [];
	// LIB-04: My nodes (the person's own, from their account): one more group, placed the same way ('library:mine/…')
	export let mine: any[] = [];
	export let updates: { use: string; lib: string; name: string; here: string; available: string; count: number }[] = [];
	export let onUpdate: (lib: string) => void = () => {};
	// LIB-07: right-click (or long-press) on one of My nodes opens its menu (Remove from My nodes, Delete old versions)
	export let onMineMenu: (lib: string, x: number, y: number) => void = () => {};
	function onItemContextMenu(event: MouseEvent, type: string) {
		if (!type.startsWith('library:mine/')) return;
		event.preventDefault();
		onMineMenu(type.slice('library:'.length), event.clientX, event.clientY);
	}
	// a11y-250b: Enter or Space adds the focused node (a tap); the Menu key or Shift+F10 opens a My nodes node's menu at it
	function onItemKey(e: KeyboardEvent, type: string) {
		if (e.key === 'Enter' || e.key === ' ') {
			e.preventDefault();
			onPick(type);
		} else if ((e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) && type.startsWith('library:mine/')) {
			e.preventDefault();
			const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
			onMineMenu(type.slice('library:'.length), Math.round(r.left + r.width / 2), Math.round(r.bottom));
		}
	}

	const socketNames = (list: any[]) => list.map((s: any) => s.name);
	const libraryEntry = (m: any) => ({
		type: 'library:' + m.lib,
		label: m.name,
		lib: m.use,
		doc: m.doc,
		sockets: [...socketNames(m.inputs), ...socketNames(m.outputs)],
		title: [m.doc, m.inputs.length ? 'In: ' + socketNames(m.inputs).join(', ') : '', m.outputs.length ? 'Out: ' + socketNames(m.outputs).join(', ') : '', 'Library node ' + m.use]
			.filter(Boolean)
			.join('\n')
	});
	/** the library's entries join the group of their family, or make it */
	function withLibrary(groups: any[], list: any[]) {
		const out = groups.map((g) => ({ ...g, items: [...g.items] }));
		for (const m of list) {
			let g = out.find((x) => x.group.toLowerCase() === String(m.family).toLowerCase());
			if (!g) out.push((g = { group: m.family, items: [] }));
			g.items.push(libraryEntry(m));
		}
		return out;
	}

	const onDragStart = (event: DragEvent, nodeType: string) => {
		if (!event.dataTransfer) {
			return null;
		}
		event.dataTransfer.setData('application/svelteflow', nodeType);
		event.dataTransfer.effectAllowed = 'move';
	};

	// --- touch drag: HTML5 DnD is desktop-only, so on touch a HORIZONTAL-dominant
	// drag (vertical stays palette scroll via touch-action: pan-y) drags a ghost to
	// the canvas and drops it there. A plain tap still fires onPick (add at centre). ---
	let dragType: string | null = null;
	let dragging = false;
	let ghostLabel = '';
	let ghostX = 0;
	let ghostY = 0;
	let startX = 0;
	let startY = 0;
	let suppressClick = false;

	function onItemPointerDown(e: PointerEvent, type: string, label: string) {
		if (e.pointerType === 'mouse') return; // desktop uses native HTML5 drag
		dragType = type;
		ghostLabel = label;
		startX = e.clientX;
		startY = e.clientY;
		dragging = false;
		suppressClick = false;
	}
	function onItemPointerMove(e: PointerEvent) {
		if (dragType == null || e.pointerType === 'mouse') return;
		const dx = e.clientX - startX;
		const dy = e.clientY - startY;
		if (!dragging) {
			if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
				dragging = true;
				try {
					(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
				} catch {}
			} else if (Math.abs(dy) > 10) {
				dragType = null; // vertical -> let the palette scroll
			}
			if (!dragging) return;
		}
		e.preventDefault();
		ghostX = e.clientX;
		ghostY = e.clientY;
	}
	function onItemPointerUp(e: PointerEvent) {
		if (dragging && dragType) {
			const overPane = document.elementFromPoint(e.clientX, e.clientY)?.closest('.svelte-flow');
			if (overPane) onPlaceAt(dragType, e.clientX, e.clientY);
			suppressClick = true; // a drag must not also fire the tap-add
		}
		dragging = false;
		dragType = null;
	}
	function onItemClick(type: string) {
		if (suppressClick) {
			suppressClick = false;
			return;
		}
		onPick(type);
	}

	let filter = '';

	$: groups = withLibrary(
		[
			...paletteCatalog([...nodeCatalog, ...$moduleNodeGroups], $disabledNodeTypes, library),
			...($customNodeDefs.length > 0
				? [
						{
							group: 'Custom',
							items: $customNodeDefs.map((def) => ({ type: 'customnode:' + def.id, label: def.name }))
						}
					]
				: []),
			...(mine.length ? [{ group: 'My nodes', items: mine.map(libraryEntry) }] : [])
		],
		library
	);
	// a query makes ONE ranked list: the name first, then the type or library id, the family, a socket, the description
	$: found = filter.trim()
		? searchPalette(
				groups.flatMap((g) => g.items.map((item: any) => ({ ...item, group: g.group, doc: item.lib ? item.doc : $nodeDocsReady ? nodeDocIfLoaded(item.type) : '' }))),
				filter
			)
		: null;
	$: catalog = found ? (found.length ? [{ group: '', items: found }] : []) : groups;
</script>

<!-- a11y-250b: the palette's nodes are ONE tab stop (arrows move along them, Enter or Space adds the focused one, as a tap does) -->
<!-- a11y: on a phone the scroll box ends under the bottom bar; the pad keeps the last item clear of it -->
<aside class="flex flex-col gap-2 p-2 pointer-coarse:pb-5" use:roving={{ item: '[data-palette]', axis: 'both', watch: true }}>
	<input
		id="palette-filter"
		class="rounded-sm border border-border-input bg-transparent px-2 py-1 text-xs text-text-2 placeholder:text-text-faint focus:outline-hidden focus:ring-1 focus:ring-accent"
		placeholder="Filter nodes…"
		aria-label="Filter nodes"
		bind:value={filter}
	/>
	{#each updates as u (u.use)}
		<div class="library-update flex flex-col gap-1 rounded-lg border border-border bg-surface-2 p-2 text-xs text-text-2" data-lib={u.lib}>
			<span><span class="font-semibold">{u.name}</span>: {u.here} here, {u.available} available</span>
			<button
				class="rounded-sm bg-accent-fill px-2 py-0.5 text-on-accent hover:brightness-110"
				title="Move {u.count} node{u.count === 1 ? '' : 's'} in this scene to {u.name} {u.available}. Undo brings {u.here} back."
				on:click={() => onUpdate(u.lib)}
			>
				Update
			</button>
		</div>
	{/each}
	<p class="text-center text-xs italic text-text-muted">Drag a node to the canvas, or tap to add it</p>
	{#if found && !found.length}
		<p class="palette-empty text-center text-xs text-text-muted">No node matches</p>
	{/if}
	{#each catalog as group}
		{#if group.group}<p class="mt-1 text-xs font-semibold uppercase text-text-muted">{group.group}</p>{/if}
		{#each group.items as node}
			<div
				class="touch-pan-y cursor-grab rounded-2xl border border-solid border-border bg-surface-2 hover:border-border-strong focus-visible:outline-2 focus-visible:outline-accent"
				role="button"
				tabindex="-1"
				title={nodeDocTitle($nodeDocsReady, node)}
				data-palette={node.type}
				on:dragstart={(event) => onDragStart(event, node.type)}
				on:pointerdown={(event) => onItemPointerDown(event, node.type, node.label)}
				on:pointermove={onItemPointerMove}
				on:pointerup={onItemPointerUp}
				on:click={() => onItemClick(node.type)}
				on:contextmenu={(event) => onItemContextMenu(event, node.type)}
				on:keydown={(e) => onItemKey(e, node.type)}
				draggable={true}
			>
				<div
					class="family-mono rounded-2xl px-3 py-2 text-center font-mono text-xs font-semibold text-text-2"
				>
					{node.label}
					{#if node.lib}<span class="block truncate text-[10px] font-normal text-text-muted">{node.lib}</span>{/if}
				</div>
			</div>
		{/each}
	{/each}
	{#if $libraryProvider && !found}
		<p class="mt-1 text-xs font-semibold uppercase text-text-muted">Community</p>
		<button
			id="palette-community"
			class="cursor-pointer rounded-2xl border border-solid border-border bg-surface-2 px-3 py-2 text-center text-xs font-semibold text-text-2 hover:border-border-strong pointer-coarse:min-h-11"
			title="Find nodes other people published. Adding one always asks you first"
			on:click={() => openLibraryBrowser({ kind: 'node' })}>Browse community nodes</button
		>
	{/if}
</aside>

<!-- drag ghost that follows the finger while touch-dragging a node onto the canvas -->
{#if dragging}
	<div
		class="pointer-events-none fixed z-(--z-portal) -translate-x-1/2 -translate-y-1/2 rounded-2xl border border-accent bg-surface-1 px-3 py-2 text-center font-mono text-xs font-semibold text-text shadow-lg"
		style="left: {ghostX}px; top: {ghostY}px;"
	>
		{ghostLabel}
	</div>
{/if}
