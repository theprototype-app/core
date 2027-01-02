<script lang="ts">
	import { createDockWindow } from '$lib/windows/dockWindow.svelte.js';
	// Flow host: the Node editor. DOCKED mode is a Flow-family TAB in the shared bottom
	// dock (DockTabs strip; shares dockHeight with Flow Code + Animation; only the
	// visible tab renders). UNDOCKED mode is a floating, resizable window. Both persist.
	import { flowGraphClose } from '../stores/appStore.js';
	import { onMount } from 'svelte';
	import ContextMenu from './ContextMenu.svelte';
	import ModuleSourceWindow from './editors/ModuleSourceWindow.svelte'; // 36 (G1): read-only module code
	import NodeDesigner from './editors/NodeDesigner.svelte';
	import DockTabs from './DockTabs.svelte';
	import WindowChrome from './ui/WindowChrome.svelte';
	import Icon from './ui/Icon.svelte';
	import HeadDockPop from './ui/HeadDockPop.svelte'; // uir-polish G2/G3
	import { dragWindow } from '$lib/dragWindow';
	import { focusStack } from '$lib/windowFocus';
	import { tabbable } from '$lib/windowTabs';
	import { dockable } from '$lib/docking';
	import { dockHeight, visibleDockKey, dockPaneOf, dockMinimized } from '$lib/bottomDock';
	import { bottomDockable } from '$lib/bottomDockDrop';
	import { dockAddItems, rebuildAfterPick } from '$lib/dockMenu';
	import { fly } from 'svelte/transition';
	import { motionMs } from '$lib/motion'; // 53 A5: instant under reduced motion
	import { safeStorage } from '$lib/safeStorage';
	import { readPanelOpen } from '$lib/ui/handheldPanels.js';
	import { registerDebugHook } from '$lib/debugHookRegistry.js';
	import { loadPart, quietly } from '$lib/chunkReload.js';

	// nodes-panel-lazy: the canvas (Nodes.svelte + @xyflow + d3, editors/FlowCanvas.svelte) loads the first time the
	// panel shows -- at once when a scene starts with it open -- and then stays loaded. This host (dock place, window
	// chrome, the N shortcut's store) stays in the boot, so opening never jumps; until the canvas is there the body says
	// "Loading". A failed load says so in the body (the app-wide stale-code card says why) and the next open retries;
	// the flow data lives in the stores, so nothing is lost. The AI's flow tools never need this file.
	// (loaded HERE, not through $lib/lazyPanels: /play reaches that registry through the debug hook -- editor-boot-room)
	let FlowCanvas = $state<any>(null);
	let canvasFailed = $state(false);
	let canvasPending: Promise<any> | null = null;
	function loadFlowCanvas(): Promise<any> {
		if (FlowCanvas) return Promise.resolve(FlowCanvas);
		// `ask` apart from its .then: written as import().then(ok, failed), the build moves both into vite's preload step,
		// and a lost STYLE file never reaches `failed` (the panel kept the first failure for good)
		const ask = () => import('./editors/FlowCanvas.svelte');
		canvasPending ??= ask().then(
			(m) => (FlowCanvas = m.default),
			(err) => {
				canvasPending = null;
				console.warn('[flow] could not load the Node editor', err);
				throw err;
			}
		);
		return canvasPending;
	}
	// test pages preload it before the hook publishes (debugHooks.js), like the lazy panels
	registerDebugHook('flowCanvasLazy', { load: loadFlowCanvas, loaded: () => !!FlowCanvas });
	$effect(() => {
		if (FlowCanvas || $flowGraphClose) return;
		canvasFailed = false;
		loadPart(loadFlowCanvas).catch(() => {
			if (!FlowCanvas) canvasFailed = true;
		});
	});
	// closed at start: fetch it once the page is idle (silent on failure; not on Save-Data / 2G, nor when a suite
	// measures the cold open), so a later first open usually only mounts
	onMount(() => {
		if (FlowCanvas || safeStorage.getItem('debugPanelPrefetch') === 'off' || safeStorage.getItem('debugLazyPanels') === 'cold') return;
		const conn = (navigator as any).connection;
		if (conn?.saveData === true || /(^|-)2g$/.test(conn?.effectiveType ?? '')) return;
		let stop = false;
		const run = () => {
			if (!stop && !FlowCanvas) quietly(loadFlowCanvas).catch(() => {});
		};
		const idle = (window as any).requestIdleCallback;
		const t = setTimeout(() => (typeof idle === 'function' ? idle(run, { timeout: 5000 }) : run()), 4000);
		return () => {
			stop = true;
			clearTimeout(t);
		};
	});

	// 70 W2: `popped` = this instance lives in a pop-out window ($lib/windows/panelHost mounts it there)
	let { popped = false } = $props();
	// 2.0 EDIT-05: the dock / float / resize scaffold every dock view shares ($lib/windows/dockWindow.svelte.js)
	// svelte-ignore state_referenced_locally (popped is fixed for the life of an instance)
	const win = createDockWindow({
		key: 'flow',
		popped,
		size: { w: 760, h: 480 },
		min: { minW: 280, minH: 240 },
		coarseDocks: true,
		capH: 0.9,
		open: () => !$flowGraphClose,
		show: () => flowGraphClose.set(false)
	});
	const docked = $derived(win.docked);
	const winW = $derived(win.winW);
	const winH = $derived(win.winH);
	const effW = $derived(win.effW);
	const effH = $derived(win.effH);
	const dockVisible = $derived(win.dockVisible);
	const { setDocked, startResize, doResize, endResize, startWinResize, doWinResize, endWinResize, resetWinSize, fitToViewport } = win;
	// mirrors Nodes' palette-open (bound below) so the docked content only insets above
	// the Controls HUD when the node palette is actually shown (overlapping the HUD)
	// 41 G18: the same per-device rule as the palette itself (hidden on a phone until opened)
	let paletteOpen = $state(readPanelOpen('flowPaletteOpen', true));

	// Flow "+" (floating window only — docked mode uses the DockTabs strip): open
	// another dock view. They start docked, so they appear as dock tabs. Same list the
	// strip's "+" renders ($lib/dockMenu) — they used to be two copies that drifted.
	let addMenu: { x: number; y: number } | null = $state(null);
	// 41 G22: built per open (it reads what is docked right now) and without this window's own row
	let addItems: any[] = $state([]);
	function openAddMenu(e: MouseEvent) {
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		addItems = dockAddItems({ exclude: ['flow'] });
		addMenu = { x: r.left, y: r.bottom + 4 };
	}
</script>

<svelte:window onresize={fitToViewport} />

{#if !$flowGraphClose}
	{#if docked}
		<div
			id="flow-list"
			transition:fly={{ y: 320, duration: motionMs(200) }}
			class="tp-ui tp-dock-panel fixed inset-x-0 bottom-0 p-2 {dockVisible ? '' : 'hidden'}"
			data-dock-pane={$dockPaneOf['flow']}
			style="z-index: var(--z-dock); height: {$dockHeight}px"
			data-key-scope="panel"
			role="region"
			aria-label="Node editor (docked)"
		>
			<!-- top-edge resize hot zone -->
			<div
				class="resize-cue absolute -top-1 left-0 right-0 z-28 h-2 cursor-ns-resize hover:bg-accent/30"
				style="touch-action: none"
				title="Drag to resize"
				onpointerdown={startResize}
				onpointermove={doResize}
				onpointerup={endResize}
			></div>
			<DockTabs />
			<div class="relative" style="height: {$dockHeight - 16}px">
				{#if FlowCanvas}
					<FlowCanvas bind:paletteOpen />
				{:else}
					<div class="flex h-full items-center justify-center text-text-2 text-xs" data-flow-canvas-wait aria-busy={!canvasFailed}>
						{canvasFailed ? 'The Node editor could not load. Close it and open it again.' : 'Loading the Node editor…'}
					</div>
				{/if}
			</div>
		</div>
	{:else}
		<!--
			R22 round 28: a node editor is a canvas with a palette down one side and a toolbar
			across the top, and none of that survives a 260px box — see `groupFloor` in
			windowTabs. Declaring `minW`/`minH` on the tab registration is how a member keeps a
			GROUP from being shrunk past what it can render, the group being one box for all of
			them.
		-->
		<div
			id="flow-window"
			class="ui-panel tp-ui tp-window fixed flex flex-col overflow-hidden"
			use:dragWindow={{ key: 'flowWin', defaultRect: { left: 120, top: 90 } }}
			use:focusStack={'flow'}
			use:tabbable={{ key: 'flow', title: 'Node editor', openStore: flowGraphClose, isOpen: (v) => !v, close: () => flowGraphClose.set(true), minW: 460, minH: 320 }}
			use:bottomDockable={{ key: 'flow' }}
			use:dockable={{ key: 'flow' }}
			style="z-index: var(--z-window)"
			style:width="{effW}px"
			style:height="{effH}px"
		>
			<!-- 38 R6: the one window header (ui/WindowChrome, tool) -->
			<WindowChrome
				size="tool"
				bare
				body={false}
				title="Node editor"
				headerClass="ui-panel-header move-handle cursor-move select-none"
				onclose={() => flowGraphClose.set(true)}
				closeAttrs={{ title: 'Close (N)' }}
			>
				{#snippet actions()}
					<button id="flow-add-view" data-wc-chrome class="wc-act" title="Add a view (Flow Code, Animation, UV editor, Shader editor)" aria-label="Add a view" onclick={openAddMenu}><Icon name="plus" size={16} /></button>
					<HeadDockPop key="flow" title="Node editor" ondock={() => setDocked(true)} dockId="flow-dock" />
				{/snippet}
			</WindowChrome>
			<div class="relative min-h-0 flex-1">
				{#if FlowCanvas}
					<FlowCanvas bind:paletteOpen />
				{:else}
					<div class="flex h-full items-center justify-center text-text-2 text-xs" data-flow-canvas-wait aria-busy={!canvasFailed}>
						{canvasFailed ? 'The Node editor could not load. Close it and open it again.' : 'Loading the Node editor…'}
					</div>
				{/if}
			</div>
			<div
				class="resize-cue absolute bottom-0 right-0 z-10 h-3.5 w-3.5 cursor-se-resize rounded-tl bg-text-faint/40"
				style="touch-action: none"
				title="Drag to resize · double-click to reset size"
				onpointerdown={startWinResize}
				onpointermove={doWinResize}
				onpointerup={endWinResize}
				ondblclick={resetWinSize}
			></div>
		</div>
	{/if}
{/if}

<ModuleSourceWindow />
<NodeDesigner />

{#if addMenu}
	<ContextMenu x={addMenu.x} y={addMenu.y} items={addItems} on:close={() => (addMenu = null)} onpicked={() => rebuildAfterPick(() => addMenu && (addItems = dockAddItems({ exclude: ['flow'] })))} />
{/if}
