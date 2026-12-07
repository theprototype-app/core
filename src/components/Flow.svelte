<script lang="ts">
	import { onLayoutRestore, storedPanelLayout } from '$lib/uiLayoutsCore';
	// Flow host: the Node editor. DOCKED mode is a Flow-family TAB in the shared bottom
	// dock (DockTabs strip; shares dockHeight with Flow Code + Animation; only the
	// visible tab renders). UNDOCKED mode is a floating, resizable window. Both persist.
	import { flowGraphClose, mobileUndockAllowed } from '../stores/appStore.js';
	import { get } from 'svelte/store';
	import { onMount, untrack } from 'svelte';
	import ContextMenu from './ContextMenu.svelte';
	import ModuleSourceWindow from './editors/ModuleSourceWindow.svelte'; // 36 (G1): read-only module code
	import NodeDesigner from './editors/NodeDesigner.svelte';
	import DockTabs from './DockTabs.svelte';
	import WindowChrome from './ui/WindowChrome.svelte';
	import Icon from './ui/Icon.svelte';
	import HeadDockPop from './ui/HeadDockPop.svelte'; // uir-polish G2/G3
	import { dragWindow } from '$lib/dragWindow';
	import { focusStack } from '$lib/windowFocus';
	import { tabbable, resizeGroup, tabGroups } from '$lib/windowTabs';
	import { clampWinSize, clampResize, anchorOf } from '$lib/windowSize';
	import { dockable } from '$lib/docking';
	import { setDockOccupant, dockHeight, visibleDockKey, dockShownKeys, dockPaneOf, dockMinimized, activateDock, dockModeArm, forgetDockTab } from '$lib/bottomDock';
	import { bottomDockable } from '$lib/bottomDockDrop';
	import { dockAddItems, rebuildAfterPick } from '$lib/dockMenu';
	import { fly } from 'svelte/transition';
	import { motionMs } from '$lib/motion'; // 53 A5: instant under reduced motion
	import { safeStorage } from '$lib/safeStorage';
	import { readPanelOpen } from '$lib/ui/handheldPanels.js';
	import { registerDebugHook } from '$lib/debugHookRegistry.js';
	import { quietly } from '$lib/chunkReload.js';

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
		canvasPending ??= import('./editors/FlowCanvas.svelte').then(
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
		loadFlowCanvas().catch(() => {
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

	const clampH = (h: number) => Math.min(Math.max(h || 320, 200), Math.round(window.innerHeight * 0.8));
	// 18-B: floating-window size limits, shared with the clamp helpers
	const WIN_MIN = { minW: 280, minH: 240 };
	const WIN_DEFAULT = { w: 760, h: 480 };
	// 70 W2: `popped` = this instance lives in a pop-out window ($lib/windows/panelHost mounts it there)
	let { popped = false } = $props();
	let docked = $state(true);
	// mirrors Nodes' palette-open (bound below) so the docked content only insets above
	// the Controls HUD when the node palette is actually shown (overlapping the HUD)
	// 41 G18: the same per-device rule as the palette itself (hidden on a phone until opened)
	let paletteOpen = $state(readPanelOpen('flowPaletteOpen', true));
	let winW = $state(760);
	let winH = $state(480);
	// keep the floating window within the viewport (a persisted wide rect used to push
	// the header buttons off a narrow screen)
	function clampWin() {
		if (typeof window === 'undefined') return;
		const fit = clampWinSize(winW, winH, WIN_MIN);
		winW = fit.w;
		winH = Math.min(fit.h, Math.round(window.innerHeight * 0.9));
	}
	if (typeof localStorage !== 'undefined') {
		docked = safeStorage.getItem('flowDocked') !== 'false';
		winW = parseInt(safeStorage.getItem('flowWinW') ?? '760') || 760;
		winH = parseInt(safeStorage.getItem('flowWinH') ?? '480') || 480;
		clampWin();
	}
	// touch / limited-width: keep the editor docked (no room to float; undock hidden),
	// unless the user opted into undocking on touch (Settings > Allow undocking)
	if (
		typeof window !== 'undefined' &&
		window.matchMedia?.('(pointer: coarse)').matches &&
		!get(mobileUndockAllowed)
	)
		docked = true;
	onMount(() => {
		clampWin();
		const onResize = () => clampWin();
		window.addEventListener('resize', onResize);
		return () => window.removeEventListener('resize', onResize);
	});

	// 37 R14: a named workspace layout was applied — re-read the mode + floating size
	// this panel read ONCE above (it stays mounted while closed, so nothing else would)
	// 70 W2: a popped-out instance renders its floating layout inside its window, never docked
	// svelte-ignore state_referenced_locally
	if (popped) docked = false;
	$effect(() =>
		popped ? undefined : onLayoutRestore(() => {
			const stored = storedPanelLayout(safeStorage.getItem, 'flow', 760, 480);
			docked = !!(stored.docked || (window.matchMedia?.('(pointer: coarse)').matches && !get(mobileUndockAllowed)));
			winW = stored.w;
			winH = stored.h;
			clampWin();
		})
	);

	function setDocked(v: boolean) {
		docked = v;
		safeStorage.setItem('flowDocked', String(v));
		if (v) activateDock('flow'); // re-docking makes it the visible tab
		else forgetDockTab('flow'); // an undock gives up its slot, so re-docking is a fresh add at the end of the strip
	}

	// W5: consume the shared dock-mode arm — the tab strip's right-click menu asks
	// through it (the Explorer has had this exact effect since 4b). `docked` is read
	// from localStorage ONCE at mount, so writing that flag from outside is inert;
	// `setDocked` owns the mode and is what has to run. Cleared as it is acted on.
	$effect(() => {
		if (popped) return; // 70 W2: the main window's instance answers the arm
		const arm = $dockModeArm;
		if (!arm || arm.key !== 'flow') return;
		dockModeArm.set(null);
		untrack(() => {
			if (arm.docked !== docked) setDocked(arm.docked);
			flowGraphClose.set(false);
		});
	});

	// tab-grouped windows share one size: show the group's rect so a resize on any
	// member updates every tab, not just the active one.
	const myGroup = $derived($tabGroups.find((g: any) => g.members.includes('flow')) ?? null);
	const effW = $derived(myGroup ? myGroup.rect.width : winW);
	const effH = $derived(myGroup ? myGroup.rect.height : winH);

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

	// report docked+open (+ the shared dock height) so the dock knows this tab exists;
	// only the visible Flow-family tab actually renders
	$effect(() => {
		if (popped) return; // 70 W2: a popped panel is no dock tab
		setDockOccupant('flow', !$flowGraphClose && docked, $dockHeight);
		return () => setDockOccupant('flow', false);
	});
	// W2: a MINIMIZED dock renders nothing while every tab stays open (the occupant
	// report above is untouched, so the strip comes back with its tabs intact)
	const dockVisible = $derived($dockShownKeys.includes('flow'));

	// --- docked: top-edge resize (shared dock height, persisted by the store) ---
	let resizing = $state(false);
	function startResize(e: any) {
		resizing = true;
		e.currentTarget.setPointerCapture(e.pointerId);
		e.preventDefault();
	}
	function doResize(e: any) {
		if (!resizing) return;
		dockHeight.update((h) => clampH(h - e.movementY));
	}
	function endResize(e: any) {
		if (!resizing) return;
		resizing = false;
		e.currentTarget.releasePointerCapture?.(e.pointerId);
	}

	// --- undocked: corner resize ---
	let winResizing = $state(false);
	function startWinResize(e: any) {
		winResizing = true;
		e.currentTarget.setPointerCapture(e.pointerId);
		e.preventDefault();
		e.stopPropagation();
	}
	function doWinResize(e: any) {
		if (!winResizing) return;
		const baseW = myGroup ? myGroup.rect.width : winW;
		const baseH = myGroup ? myGroup.rect.height : winH;
		// 18-B: the corner stops at the viewport edge, so this grip stays reachable
		const at = anchorOf(e.currentTarget.parentElement);
		const fit = clampResize(baseW + e.movementX, baseH + e.movementY, at.left, at.top, WIN_MIN);
		winW = fit.w;
		winH = fit.h;
		resizeGroup('flow', winW, winH); // if grouped, resize the whole group
	}
	/** 18-B: double-click the grip — back to the default size, position kept */
	function resetWinSize() {
		const fit = clampWinSize(WIN_DEFAULT.w, WIN_DEFAULT.h, WIN_MIN);
		winW = fit.w;
		winH = fit.h;
		resizeGroup('flow', winW, winH);
		safeStorage.setItem('flowWinW', String(winW));
		safeStorage.setItem('flowWinH', String(winH));
	}
	function endWinResize(e: any) {
		if (!winResizing) return;
		winResizing = false;
		e.currentTarget.releasePointerCapture?.(e.pointerId);
		safeStorage.setItem('flowWinW', String(winW));
		safeStorage.setItem('flowWinH', String(winH));
	}
</script>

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
