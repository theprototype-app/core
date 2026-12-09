<script>
	// 36 I3: the `?` cheat sheet. GENERATED FROM THE KEYMAP REGISTRY at the moment it
	// opens — rebinds, module shortcuts and every scope included — so it cannot drift from
	// what the keys actually do. The scope that had the keyboard when `?` was pressed is
	// listed first and marked; the rest follow in a fixed order.
	import { cheatSheetOpen, shortcuts } from '$lib/shortcuts';
	import { keyLabel, keyText, keyHint } from '$lib/keyLabel.js'; // mac-shortcut-labels: Cmd / Option on a Mac
	import { lastScope, scopeLabel, SCOPE_LABELS } from '$lib/keyScope';
	import { minimalScroll } from '$lib/ui/minimalScroll.js';

	let query = $state('');
	/** @type {string} */
	let focusedScope = $state('viewport');
	/** @type {{scope: string, label: string, groups: {group: string, rows: any[]}[]}[]} */
	let sections = $state([]);
	/** @type {HTMLInputElement | null} */
	let inputEl = $state(null);

	/** Snapshot the registry (it is a plain array, not a store — read it on open). */
	function build() {
		focusedScope = lastScope();
		/** @type {Map<string, Map<string, any[]>>} */
		const byScope = new Map();
		// the X / Y / Z locks have keys in every preset but act only inside a start-at-once gesture:
		// listed once one of those has a key, so the default sheet stays as it was
		const NOW_ROWS = ['transform.now-move', 'transform.now-rotate', 'transform.now-scale', 'mesh.now-move', 'mesh.now-rotate', 'mesh.now-scale'];
		const gestureBound = shortcuts.some((r) => NOW_ROWS.includes(r.id) && r.keys);
		// the UV editor's U / V locks (X / Y by default) likewise wait for a UV start-at-once key
		const uvGestureBound = shortcuts.some((r) => /^uv\.now-/.test(r.id) && r.keys);
		for (const row of shortcuts) {
			// 103 H5: a row with no key (the start-at-once actions in the default preset) has nothing to show
			if (!row.keys) continue;
			if (row.scope === 'modal' && !gestureBound) continue;
			if ((row.id === 'uv.lock-u' || row.id === 'uv.lock-v') && !uvGestureBound) continue;
			const scope = row.scope || 'global';
			if (!byScope.has(scope)) byScope.set(scope, new Map());
			const groups = /** @type {Map<string, any[]>} */ (byScope.get(scope));
			if (!groups.has(row.group)) groups.set(row.group, []);
			/** @type {any[]} */ (groups.get(row.group)).push({ id: row.id, keys: row.keys, label: row.label });
		}
		const order = Object.keys(SCOPE_LABELS);
		const scopes = [...byScope.keys()].sort((a, b) => {
			if (a === focusedScope) return -1;
			if (b === focusedScope) return 1;
			const ia = order.indexOf(a);
			const ib = order.indexOf(b);
			return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
		});
		sections = scopes.map((scope) => ({
			scope,
			label: scopeLabel(scope),
			groups: [.../** @type {Map<string, any[]>} */ (byScope.get(scope)).entries()].map(([group, rows]) => ({
				group,
				rows
			}))
		}));
	}

	$effect(() => {
		if ($cheatSheetOpen) {
			build();
			query = '';
			queueMicrotask(() => inputEl?.focus({ preventScroll: true }));
		}
	});

	/** @param {any} row */
	function matches(row) {
		const q = query.trim().toLowerCase();
		if (!q) return true;
		return (row.label + ' ' + row.keys + ' ' + keyLabel(row.keys) + ' ' + keyText(row.keys)).toLowerCase().includes(q); // "cmd s" finds ⌘S
	}

	const visible = $derived(
		sections
			.map((s) => ({
				...s,
				groups: s.groups.map((g) => ({ ...g, rows: g.rows.filter(matches) })).filter((g) => g.rows.length)
			}))
			.filter((s) => s.groups.length)
	);

	function close() {
		cheatSheetOpen.set(false);
	}

	/** @param {KeyboardEvent} event */
	function onKey(event) {
		if (event.key === 'Escape') {
			event.preventDefault();
			event.stopPropagation();
			close();
		}
	}

	/**
	 * Split a combo for display: `Ctrl+Shift+G` -> ['Ctrl', 'Shift', 'G']; the macOS glyph form
	 * keyLabel gives on a Mac splits per modifier: `⇧⌘G` -> ['⇧', '⌘', 'G'].
	 * @param {string} keys
	 */
	function parts(keys) {
		if (!keys) return ['none']; // 99 K8: an unbound row (Settings ▸ Shortcuts gives it a key)
		const glyphs = /^[\u2303\u2325\u21E7\u2318]+/.exec(keys);
		if (glyphs) return [...glyphs[0], keys.slice(glyphs[0].length)];
		if (/\s/.test(keys) || keys.length === 1) return [keys];
		return keys.split('+');
	}
</script>

{#if $cheatSheetOpen}
	<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
	<div id="shortcut-sheet-backdrop" class="sheet-backdrop" data-key-scope-transient onclick={close}>
		<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
		<div
			id="shortcut-sheet"
			class="sheet"
			role="dialog"
			aria-label="Keyboard shortcuts"
			tabindex="-1"
			onclick={(e) => e.stopPropagation()}
			onkeydown={onKey}
		>
			<header class="sheet-head">
				<h2>Keyboard shortcuts</h2>
				<input
					id="shortcut-sheet-filter"
					class="ui-input sheet-filter"
					placeholder="Filter…" aria-label="Filter shortcuts"
					bind:this={inputEl}
					bind:value={query}
				/>
				<button id="shortcut-sheet-close" class="sheet-close" aria-label="Close" onclick={close}>✕</button>
			</header>
			<p class="sheet-note">
				Keys fire in the panel that has focus — click a panel to give it the keyboard. Rebind them in
				Settings ▸ Shortcuts.
			</p>
			<div class="sheet-body" use:minimalScroll>
				{#each visible as section (section.scope)}
					<section class="sheet-scope" data-scope={section.scope}>
						<h3 class:focused={section.scope === focusedScope}>
							{section.label}{#if section.scope === focusedScope}<span class="sheet-here">&nbsp;· has focus</span>{/if}
						</h3>
						{#each section.groups as group (group.group)}
							<div class="sheet-group">
								<h4>{group.group}</h4>
								{#each group.rows as row (row.id)}
									<div class="sheet-row" data-shortcut-id={row.id}>
										<span class="sheet-keys">
											{#each parts(keyLabel(row.keys)) as part, i (i)}<kbd {@attach keyHint(part)}></kbd>{/each}
										</span>
										<span class="sheet-label">{row.label}</span>
									</div>
								{/each}
							</div>
						{/each}
					</section>
				{:else}
					<p class="sheet-empty">No shortcut matches “{query}”.</p>
				{/each}
			</div>
		</div>
	</div>
{/if}

<style>
	.sheet-backdrop {
		position: fixed;
		inset: 0;
		z-index: var(--z-modal);
		background: var(--scrim);
		display: flex;
		align-items: center;
		justify-content: center;
		padding: 16px;
	}
	.sheet {
		width: min(980px, 100%);
		max-height: min(86vh, 100%);
		display: flex;
		flex-direction: column;
		background: var(--surface-1);
		color: var(--text);
		border: 1px solid var(--border);
		border-radius: 12px;
		box-shadow: var(--shadow-window);
		outline: none;
	}
	.sheet-head {
		display: flex;
		align-items: center;
		gap: 12px;
		padding: 12px 14px 6px;
	}
	.sheet-head h2 {
		font-size: 15px;
		font-weight: 600;
		white-space: nowrap;
	}
	.sheet-filter {
		flex: 1;
		min-width: 0;
		background: var(--surface-inset);
		color: var(--text);
		border-color: var(--border-input);
	}
	.sheet-close {
		color: var(--text-muted);
		padding: 2px 8px;
		border-radius: 6px;
	}
	.sheet-close:hover {
		background: var(--surface-hover);
		color: var(--text);
	}
	.sheet-note {
		padding: 0 14px 8px;
		font-size: 11px;
		color: var(--text-muted);
	}
	.sheet-body {
		overflow-y: auto;
		padding: 0 14px 14px;
		columns: 2 360px;
		column-gap: 20px;
	}
	.sheet-scope {
		break-inside: avoid-column;
		margin-bottom: 12px;
	}
	.sheet-scope h3 {
		font-size: 12px;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: var(--text-2);
		border-bottom: 1px solid var(--border);
		padding-bottom: 3px;
		margin-bottom: 4px;
	}
	.sheet-scope h3.focused {
		color: var(--accent-text);
		border-bottom-color: var(--accent);
	}
	.sheet-here {
		text-transform: none;
		font-weight: 500;
		letter-spacing: 0;
	}
	.sheet-group {
		break-inside: avoid;
		margin-bottom: 6px;
	}
	.sheet-group h4 {
		font-size: 11px;
		color: var(--text-muted);
		margin: 4px 0 2px;
	}
	.sheet-row {
		display: grid;
		grid-template-columns: minmax(96px, auto) 1fr;
		gap: 10px;
		align-items: baseline;
		font-size: 12px;
		padding: 1px 0;
	}
	.sheet-keys {
		display: inline-flex;
		flex-wrap: wrap;
		gap: 2px;
	}
	kbd {
		font-family: inherit;
		font-size: 11px;
		line-height: 1.4;
		padding: 0 5px;
		border-radius: 4px;
		border: 1px solid var(--border-strong);
		background: var(--surface-inset);
		color: var(--text);
		white-space: nowrap;
	}
	.sheet-label {
		color: var(--text-2);
	}
	.sheet-empty {
		font-size: 12px;
		color: var(--text-muted);
	}
</style>
