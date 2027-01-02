<script lang="ts">
	// 102-boot-diet-3 — ONE bottom-dock window whose body loads on first open ($lib/lazyPanels.js has the rules).
	// Until the body has loaded this is a LIGHT PLACEHOLDER: closed, it renders nothing; opened, it holds the
	// window's place for the few frames the chunk takes — docked, it reports the dock occupant at the dock's
	// height and draws the tab strip with the window's title (so the dock neither collapses nor jumps); floating,
	// a frame at the window's stored rect and size. Once loaded the body is mounted and STAYS mounted, closed
	// or open, exactly as the static import kept it.
	import { onDestroy } from 'svelte';
	import { lazyPanels, loadPanel, mark } from '$lib/lazyPanels';
	import { storedPanelLayout } from '$lib/uiLayoutsCore';
	import { loadPart } from '$lib/chunkReload.js';
	import { safeStorage } from '$lib/safeStorage';
	import {
		setDockOccupant,
		dockHeight,
		dockShownKeys
	} from '$lib/bottomDock';
	import { WINDOW_BY_KEY } from '$lib/windows/windowTable.js';
	import { dragWindow } from '$lib/dragWindow';
	import DockTabs from '../DockTabs.svelte';
	import Icon from '../ui/Icon.svelte';

	// 2.0 EDIT-07: the title, the icon, the default size and place, and whether the body needs the flow provider are
	// the window table's row for this key
	let { key, closed }: { key: string; closed: boolean } = $props();
	const row = $derived(WINDOW_BY_KEY[key]);
	const lazy = $derived(row?.lazy ?? { w: 640, h: 460, left: 200, top: 120 });
	const flow = $derived(!!lazy.flow);
	const defaultRect = $derived({ left: lazy.left, top: lazy.top });

	const title = $derived(row?.title ?? key);
	const icon = $derived(row?.icon ?? 'square');
	const Loaded = $derived(($lazyPanels as Record<string, any>)[key] ?? null);
	let failed = $state(false);
	// nodes-panel-lazy: a flow body (the Shader editor) gets its Svelte Flow provider with it, so @xyflow is not in the
	// editor's boot (the import resolves to the chunk the body already brought)
	let Provider = $state<any>(null);
	const Body = $derived(Loaded && (!flow || Provider) ? Loaded : null);

	$effect(() => {
		if (closed || Body) return;
		failed = false;
		loadPart(() => Promise.all([loadPanel(key), flow ? import('@xyflow/svelte') : null])).then(
			([, xy]) => {
				if (xy) Provider = xy.SvelteFlowProvider;
			},
			() => (failed = true)
		);
	});

	// the placeholder's layout: the same keys the window itself reads when it mounts
	const layout = $derived.by(() => {
		void closed; // re-read on every open (a workspace / layout restore may have changed it)
		return storedPanelLayout(safeStorage.getItem, key, lazy.w, lazy.h);
	});
	const placeholder = $derived(!Body && !closed);
	const dockVisible = $derived(($dockShownKeys as string[]).includes(key));

	// the first-open timing: the body is in the DOM (an effect runs after the mount)
	let markedMount = false;
	$effect(() => {
		if (Body && !markedMount) {
			markedMount = true;
			mark(key, 'mounted');
		}
	});

	// a docked placeholder IS the dock's occupant until the body takes over (the body reports the same key)
	$effect(() => {
		if (!placeholder || !layout.docked) return;
		setDockOccupant(key, true, $dockHeight);
		return () => {
			if (!($lazyPanels as Record<string, any>)[key]) setDockOccupant(key, false);
		};
	});
	onDestroy(() => {
		if (!Body) setDockOccupant(key, false);
	});
</script>

{#if Body}
	{#if flow}<Provider><Body /></Provider>{:else}<Body />{/if}
{:else if placeholder}
	{#if layout.docked}
		<div
			class="tp-ui tp-dock-panel fixed inset-x-0 bottom-0 flex flex-col p-2 {dockVisible
				? ''
				: 'hidden'}"
			style="z-index: var(--z-dock); height: {$dockHeight}px"
			data-lazy-panel={key}
			aria-busy="true"
			role="region"
			aria-label="{title} (loading)"
		>
			<DockTabs />
			<div class="lazy-dock-body text-text-2 text-xs">
				<Icon name={icon} size={16} />
				<span
					>{failed
						? `${title} could not load. Close it and open it again.`
						: `Loading ${title}…`}</span
				>
			</div>
		</div>
	{:else}
		<div
			class="ui-panel tp-ui tp-window fixed flex flex-col overflow-hidden"
			use:dragWindow={{ key, defaultRect }}
			style="z-index: var(--z-window); max-width: 96vw; max-height: 88vh"
			style:width="{layout.w}px"
			style:height="{layout.h}px"
			data-lazy-panel={key}
			aria-busy="true"
			role="dialog"
			aria-label="{title} (loading)"
		>
			<div class="ui-panel-header lazy-dock-head">
				<Icon name={icon} size={16} /><span>{title}</span>
			</div>
			<div class="lazy-dock-body text-text-2 text-xs">
				<span
					>{failed
						? `${title} could not load. Close it and open it again.`
						: `Loading ${title}…`}</span
				>
			</div>
		</div>
	{/if}
{/if}

<style>
	.lazy-dock-head {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}
	.lazy-dock-body {
		display: flex;
		flex: 1;
		align-items: center;
		justify-content: center;
		gap: 0.5rem;
		min-height: 0;
	}
</style>
