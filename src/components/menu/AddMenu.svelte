<script>
	// Add-object SEARCH popover (phase 77): opened from the viewport menu's
	// 🔍 entry or Shift+A. Results are Category · Label over the full catalog;
	// Enter/click spawns at the menu's ground point and replicates.
	import { minimalScroll } from '$lib/ui/minimalScroll.js';
	import { untrack } from 'svelte';
	import { addMenu, aiAssistantHidden } from '../../stores/appStore.js';
	import { primitivesCatalog } from '$lib/primitivesCatalog';
	import { spawnAtPoint } from '$lib/addObjects';
	import { moduleAddItems, runModuleCallback } from '$lib/moduleWorldItems.js';
	import { rightDragMove, inputContextMenu } from '$lib/searchMenuUx';
	import Icon from '../ui/Icon.svelte';
	import { openAssetBrowser } from '$lib/cc0/assetBrowserState.js'; // 47-cc0
	import { openWindowHere } from '$lib/dockMenu'; // dock-fixes D: opens where you work

	// 38 NOTES-38 #24 (design page): "one menu style — 32px rows, icons, sections". Browsing
	// (no query) shows the catalog under faint section labels with an icon per row; a search
	// stays one flat ranked list with the group on the right, since a hit can come from any.
	/** @type {Record<string, string>} */
	const GROUP_ICONS = { Mesh: 'box', 'Building blocks': 'boxes', Ground: 'mountain', Simulation: 'atom', Camera: 'camera', Light: 'sun' };

	let query = $state('');
	let selectedIndex = $state(0);
	/** @type {any} */
	let inputEl = $state(null);
	/** @type {any} */
	let boxEl = $state(null);
	let pos = $state({ left: 0, top: 0 });

	// Placement: the popover is anchored to the point that opened it (the cursor for
	// Shift+A / the viewport menu). It opens below-right, FLIPS to the other side of
	// the anchor when there is no room, and is then clamped so it can never hang off
	// the viewport even partially. The size is MEASURED rather than assumed — the box
	// grows and shrinks with the results list, so the old hardcoded 270x320 guess both
	// pushed a short box up needlessly and let a tall one overflow.
	const MARGIN = 8;
	const GAP = 8;
	// plain let, not $state: only place()/onDragMove read it, both untracked — keeping
	// it out of the reactive graph removes one more way to feed an update loop
	let dragged = false;

	/**
	 * Pin a position so no edge of the box leaves the viewport.
	 * @param {number} left @param {number} top
	 */
	function clampTo(left, top) {
		const w = boxEl?.offsetWidth || 256;
		const h = boxEl?.offsetHeight || 320;
		return {
			left: Math.max(MARGIN, Math.min(left, Math.max(MARGIN, window.innerWidth - w - MARGIN))),
			top: Math.max(MARGIN, Math.min(top, Math.max(MARGIN, window.innerHeight - h - MARGIN)))
		};
	}

	function place() {
		const menu = $addMenu;
		if (!menu || !boxEl) return;
		// a box the user moved deliberately stays put — just keep it on-screen
		if (dragged) {
			pos = clampTo(pos.left, pos.top);
			return;
		}
		const w = boxEl.offsetWidth || 256;
		const h = boxEl.offsetHeight || 320;
		let left = menu.x + GAP;
		if (left + w > window.innerWidth - MARGIN) left = menu.x - w - GAP; // flip left
		let top = menu.y + GAP;
		if (top + h > window.innerHeight - MARGIN) top = menu.y - h - GAP; // flip above
		pos = clampTo(left, top);
	}

	/**
	 * Right-drag: own the position here so it survives the re-place on resize.
	 * @param {number} dx @param {number} dy
	 */
	function onDragMove(dx, dy) {
		dragged = true;
		pos = clampTo(pos.left + dx, pos.top + dy);
	}

	// Re-place on open, and keep it on-screen as the box resizes (typing filters the
	// list, so its height changes) or the window does.
	//
	// place() is called through untrack(): it READS pos/dragged and WRITES pos, so a
	// tracked call would make this effect depend on what its own ResizeObserver
	// writes — an update loop that trips effect_update_depth_exceeded and kills the
	// component's reactivity (positioning then freezes). The effect must depend on
	// the OPEN state and the element only.
	$effect(() => {
		const open = !!$addMenu;
		const el = boxEl;
		if (!open || !el) return;
		untrack(() => place());
		const observer = new ResizeObserver(() => untrack(() => place()));
		observer.observe(el);
		return () => observer.disconnect();
	});

	function close() {
		addMenu.set(null);
		query = '';
		selectedIndex = 0;
		dragged = false; // the next open re-anchors to wherever it is invoked from
	}

	// the menu's last row opens the AI assistant — the AiHudButton's own path, opening rather than
	// toggling (86-fix N1: always; with no provider the window offers Connect Claude or Settings ▸ AI)
	function openAi() {
		close();
		aiAssistantHidden.set('');
	}

	/** @param {string} command */
	function spawn(command) {
		const menu = $addMenu;
		spawnAtPoint(command, menu?.point ?? null);
		close();
	}

	/** a core row runs its /create command; a module row its place(point) @param {any} entry */
	function pick(entry) {
		if (!entry.place) return spawn(entry.command);
		const menu = $addMenu;
		close();
		runModuleCallback(entry.label ?? 'Add item', entry.place, menu?.point ?? null);
	}

	// plan 81: phones / Quest have no Ctrl+V: a Paste row where the browser lets us read the clipboard
	let canPaste = $state(false);
	$effect(() => {
		if (!$addMenu) return;
		void import('$lib/clipboardPaste').then((m) => m.canReadClipboard()).then((ok) => (canPaste = ok));
	});
	async function pasteFromClipboard() {
		close();
		const { readClipboardFiles } = await import('$lib/clipboardPaste');
		const files = await readClipboardFiles();
		if (files.length) window.dispatchEvent(new CustomEvent('tp-paste-files', { detail: files }));
	}

	// focus the input whenever the popover opens
	$effect(() => {
		if ($addMenu) setTimeout(() => inputEl?.focus(), 0);
	});

	// parametric-part-12: a module's Add items (api.registerAddItem) follow the core groups; `place`
	// makes the object (the key stands in for a command)
	const entries = $derived([
		...primitivesCatalog.flatMap((group) => group.items.map((item) => ({ ...item, group: group.group, place: null }))),
		...$moduleAddItems.map((item) => ({ label: item.label, command: item.key, group: item.group, place: item.place }))
	]);
	const browsing = $derived(!query.trim());
	const results = $derived.by(() => {
		const q = query.trim().toLowerCase();
		if (!q) return entries;
		const starts = entries.filter((e) => e.label.toLowerCase().startsWith(q));
		const contains = entries.filter(
			(e) => !e.label.toLowerCase().startsWith(q) && e.label.toLowerCase().includes(q)
		);
		return [...starts, ...contains];
	});

	/** @param {any} event */
	function onSearchKeydown(event) {
		if (event.key === 'Escape') {
			event.stopPropagation();
			close();
		} else if (event.key === 'Enter' && results[selectedIndex]) {
			pick(results[selectedIndex]);
		} else if (event.key === 'ArrowDown') {
			event.preventDefault();
			selectedIndex = Math.min(selectedIndex + 1, results.length - 1);
			scrollSelectedIntoView();
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			selectedIndex = Math.max(selectedIndex - 1, 0);
			scrollSelectedIntoView();
		}
	}

	function scrollSelectedIntoView() {
		requestAnimationFrame(() =>
			document
				.querySelector('#add-search-box [data-selected="true"]')
				?.scrollIntoView({ block: 'nearest' })
		);
	}
</script>

<!-- top level: svelte:window cannot live inside a block. place() no-ops when closed. -->
<svelte:window onresize={place} />

{#if $addMenu}
	<div class="fixed inset-0" style="z-index: calc(var(--z-popover) - 1)" role="presentation" onclick={close} oncontextmenu={(e) => { e.preventDefault(); close(); }}></div>
	<div
		id="add-search-box"
		bind:this={boxEl}
		class="tp-ui tp-menu fixed w-64"
		style="left: {pos.left}px; top: {pos.top}px; z-index: var(--z-popover);"
		use:rightDragMove={{ onMove: onDragMove }}
	>
		<input
			id="add-search-input"
			bind:this={inputEl}
			type="text"
			class="tp-field w-full"
			placeholder="Search objects…" aria-label="Search objects"
			role="combobox" aria-autocomplete="list" aria-expanded={results.length > 0} aria-haspopup="listbox"
			aria-controls="add-search-list"
			aria-activedescendant={results[selectedIndex] ? 'add-opt-' + selectedIndex : undefined}
			value={query}
			use:inputContextMenu
			oninput={(e) => { query = e.currentTarget.value; selectedIndex = 0; }}
			onkeydown={onSearchKeydown}
		/>
		<div id="add-search-list" class="mt-1 max-h-64 overflow-y-auto" role={results.length ? 'listbox' : undefined} aria-label="Search results" use:minimalScroll>
			<!-- 38 R6: menu rows (32px, the shared hover = the keyboard cursor), group on the right -->
			{#each results as entry, index (entry.command)}
				{#if browsing && (index === 0 || results[index - 1].group !== entry.group)}
					<div class="add-section" role="presentation">{entry.group}</div>
				{/if}
				<button
					id={'add-opt-' + index}
					role="option"
					aria-selected={index === selectedIndex}
					tabindex="-1"
					class="add-row"
					class:add-row-on={index === selectedIndex}
					data-selected={index === selectedIndex}
					onmouseenter={() => (selectedIndex = index)}
					onclick={() => pick(entry)}
				>
					<span class="add-ico" aria-hidden="true"><Icon name={GROUP_ICONS[entry.group] ?? 'box'} size={16} /></span>
					<span class="add-label">{entry.label}</span>
					{#if !browsing}<span class="add-group">{entry.group}</span>{/if}
				</button>
			{/each}
			{#if !results.length}
				<p class="add-empty">No matches for “{query}”</p>
			{/if}
		</div>
		{#if browsing}
			<div class="add-sep" role="presentation"></div>
			<button id="add-generate-ai" class="add-row" onclick={openAi}>
				<span class="add-ico" aria-hidden="true"><Icon name="sparkles" size={16} /></span>
				<span class="add-label">Generate with AI…</span>
			</button>
			{#if canPaste}
				<button id="add-paste" class="add-row" onclick={pasteFromClipboard}>
					<span class="add-ico" aria-hidden="true"><Icon name="clipboard-paste" size={16} /></span>
					<span class="add-label">Paste picture or file</span>
				</button>
			{/if}
			<!-- 47-cc0: the free CC0 models / skies / materials window -->
			<button id="add-free-assets" class="add-row" onclick={() => { close(); openWindowHere('assets', openAssetBrowser); }}>
				<span class="add-ico" aria-hidden="true"><Icon name="package-open" size={16} /></span>
				<span class="add-label">Free assets (CC0)…</span>
			</button>
		{/if}
	</div>
{/if}

<style>
	/* 38 R6: the Add search box is a menu (.tp-menu) with menu rows */
	.add-row {
		display: flex;
		align-items: center;
		gap: 10px;
		width: 100%;
		min-height: 32px;
		padding: 0 10px;
		border: 0;
		border-radius: var(--radius-input);
		background: transparent;
		color: var(--text);
		font-size: var(--fs-desc);
		text-align: left;
		cursor: pointer;
	}
	.add-row-on {
		background: var(--surface-hover);
	}
	.add-label {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.add-group {
		flex-shrink: 0;
		font-size: var(--fs-badge);
		font-weight: 600;
		letter-spacing: var(--tracking-section);
		text-transform: uppercase;
		color: var(--text-faint);
	}
	.add-ico {
		display: inline-flex;
		flex-shrink: 0;
		color: var(--text-muted);
	}
	.add-section {
		padding: 8px 10px 4px;
		font-size: var(--fs-badge);
		font-weight: 600;
		letter-spacing: var(--tracking-section);
		text-transform: uppercase;
		color: var(--text-faint);
	}
	.add-sep {
		height: 1px;
		margin: 5px 4px;
		background: var(--border);
	}
	.add-empty {
		padding: 8px 10px;
		font-size: var(--fs-section);
		color: var(--text-faint);
	}
	@media (max-width: 639.98px) {
		.add-row {
			min-height: 44px;
			font-size: var(--fs-body);
		}
	}
</style>
