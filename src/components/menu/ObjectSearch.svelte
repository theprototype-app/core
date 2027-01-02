<script>
	// Viewport object SEARCH (125): opened from the viewport menu's "Search
	// objects…" entry (opt-in). Lists the scene's top-level objects with a type
	// icon + lock chip, type-to-filter; Enter/click selects and flies the
	// camera to it. Mirrors the Add search swap-box.
	import { objectSearch } from '../../stores/appStore.js';
	import { objectsGroup, lockedObjects } from '../../stores/sceneStore.js';
	import { selectObject, focusObject } from '$lib/objectActions';
	import { nameOf } from '$lib/lockControl';
	import { rightDragMove, inputContextMenu } from '$lib/searchMenuUx';
	import { minimalScroll } from '$lib/ui/minimalScroll.js';

	let query = $state('');
	let selectedIndex = $state(0);
	/** @type {any} */
	let inputEl = $state(null);

	function close() {
		objectSearch.set(null);
		query = '';
		selectedIndex = 0;
	}

	/** @param {any} child */
	function pick(child) {
		selectObject(child.uuid);
		focusObject(child.uuid);
		close();
	}

	$effect(() => {
		if ($objectSearch) setTimeout(() => inputEl?.focus(), 0);
	});

	const TYPE_ICONS = /** @type {Record<string, string>} */ ({ Mesh: '▣', Group: '⧉', Line: '✎' });
	/** @param {any} child */
	function iconFor(child) {
		if (child.type?.endsWith('Light')) return '✹';
		return TYPE_ICONS[child.type] ?? '▪';
	}

	const results = $derived.by(() => {
		const children = /** @type {any} */ ($objectsGroup)?.children ?? [];
		const q = query.trim().toLowerCase();
		const named = children.map((/** @type {any} */ c) => ({
			child: c,
			label: c.name || c.type,
			lock: $lockedObjects.find((/** @type {any} */ l) => l[1] === c.uuid)?.[0] ?? null
		}));
		if (!q) return named;
		return named.filter((/** @type {any} */ e) => e.label.toLowerCase().includes(q));
	});

	/** @param {any} event */
	function onKeydown(event) {
		if (event.key === 'Escape') {
			event.stopPropagation();
			close();
		} else if (event.key === 'Enter' && results[selectedIndex]) {
			pick(results[selectedIndex].child);
		} else if (event.key === 'ArrowDown') {
			event.preventDefault();
			selectedIndex = Math.min(selectedIndex + 1, results.length - 1);
		} else if (event.key === 'ArrowUp') {
			event.preventDefault();
			selectedIndex = Math.max(selectedIndex - 1, 0);
		}
	}
</script>

{#if $objectSearch}
	<div class="fixed inset-0" style="z-index: calc(var(--z-popover) - 1)" role="presentation" onclick={close} oncontextmenu={(e) => { e.preventDefault(); close(); }}></div>
	<div
		id="object-search-box"
		class="fixed w-64 rounded-lg border border-border bg-surface-1 p-1.5 text-xs text-text-2 shadow-xl"
		style="left: {Math.min($objectSearch.x, window.innerWidth - 270)}px; top: {Math.min($objectSearch.y, window.innerHeight - 320)}px; z-index: var(--z-popover);"
		use:rightDragMove
	>
		<input
			id="object-search-input"
			bind:this={inputEl}
			type="text"
			class="ui-input w-full"
			placeholder="Search scene objects…" aria-label="Search scene objects"
			role="combobox" aria-autocomplete="list" aria-expanded={results.length > 0} aria-haspopup="listbox"
			aria-controls="object-search-list"
			aria-activedescendant={results[selectedIndex] ? 'object-opt-' + selectedIndex : undefined}
			value={query}
			use:inputContextMenu
			oninput={(/** @type {any} */ e) => { query = e.currentTarget.value; selectedIndex = 0; }}
			onkeydown={onKeydown}
		/>
		<div id="object-search-list" class="mt-1 max-h-64 overflow-y-auto" role={results.length ? 'listbox' : undefined} aria-label="Matching objects" use:minimalScroll>
			{#each results as entry, index (entry.child.uuid)}
				<button
					id={'object-opt-' + index}
					role="option"
					aria-selected={index === selectedIndex}
					tabindex="-1"
					class={'flex w-full items-baseline gap-2 rounded-sm px-2 py-1 text-left ' +
						(index === selectedIndex ? 'bg-accent-soft text-accent-soft-text' : 'hover:bg-surface-hover')}
					data-selected={index === selectedIndex}
					onmouseenter={() => (selectedIndex = index)}
					onclick={() => pick(entry.child)}
				>
					<span class="text-text-muted">{iconFor(entry.child)}</span>
					<span class="flex-1 truncate {entry.lock ? 'text-ink-bad' : ''}">{entry.label}</span>
					{#if entry.lock}<span class="text-[9px] text-ink-bad">{nameOf(entry.lock)}</span>{/if}
				</button>
			{/each}
			{#if !results.length}
				<p class="px-2 py-1 italic text-text-muted">No objects match “{query}”</p>
			{/if}
		</div>
	</div>
{/if}
