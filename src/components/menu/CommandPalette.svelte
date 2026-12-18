<script>
	import { backClose } from '$lib/backStack.js'; // phone-polish: Android Back closes it
	// 38 R8 (NOTES-38 #14) — THE COMMAND PALETTE (Ctrl+K, the `help.palette` registry row).
	// One search over tools and shortcuts, windows, the menu and every Settings row; what it
	// lists is commandPalette.js, how it ranks is commandRank.js. A pick closes the palette
	// FIRST and then runs the command, so a command that opens a modal never fights it.
	// ↑/↓ move, Enter runs, Esc (or a click outside) closes. Modes (paletteModes.js): '>' commands
	// (typed in on open), nothing = objects + files, '@' objects, '#' files; Tab cycles them. Built fresh on every open, so a
	// shortcut rebound or a tool that is unavailable right now is always current.
	import { minimalScroll } from '$lib/ui/minimalScroll.js';
	import { keyLabel, keyHint } from '$lib/keyLabel.js'; // mac-shortcut-labels: Cmd / Option on a Mac
	import { tick } from 'svelte';
	import { autofocusOk } from '$lib/inputDevice';
	import { commandPaletteOpen, paletteGlow } from '../../stores/appStore';
	import { buildCommands } from '$lib/commandPalette';
	import { rankCommands } from '$lib/commandRank';
	import { PALETTE_MODES, modeInfo, nextMode, parsePaletteText, textInMode, tidyPaletteText } from '$lib/paletteModes';
	import { objectEntries, fileEntries, pickObject, showFile, openFile } from '$lib/paletteSearch';
	import { rememberFocus } from '$lib/keyboardNav';

	/** @type {import('$lib/commandRank').Command[]} */
	let commands = $state.raw([]);
	/** @type {import('$lib/paletteSearch').Entry[]} */
	let objects = $state.raw([]);
	/** @type {import('$lib/paletteSearch').Entry[]} */
	let files = $state.raw([]);
	let text = $state('>');
	let active = $state(0);
	let announce = $state('');
	/** @type {HTMLInputElement | null} */
	let input = $state(null);
	/** @type {HTMLElement | null} */
	let list = $state(null);
	/** the mode last spoken: opening says nothing, a change (Tab, a chip, a typed or deleted prefix) does */
	let heard = 'commands';
	/** puts focus back where it was, when the palette closes without moving it */
	let restore = () => {};

	const parsed = $derived(parsePaletteText(text));
	const mode = $derived(modeInfo(parsed.mode));
	// objects first, then files, each ranked within its own group
	const groups = $derived(
		[
			{ name: '', items: parsed.mode === 'commands' ? rankCommands(commands, parsed.query, 60) : [] },
			{ name: 'Objects', items: parsed.mode === 'all' || parsed.mode === 'objects' ? rankCommands(objects, parsed.query, 40) : [] },
			{ name: 'Files', items: parsed.mode === 'all' || parsed.mode === 'files' ? rankCommands(files, parsed.query, 40) : [] }
		].filter((g) => g.items.length)
	);
	const results = $derived(groups.flatMap((g) => g.items));
	const KIND = { tool: 'Tool', window: 'Window', menu: 'Menu', setting: 'Setting', object: 'Object', file: 'File' };

	$effect(() => {
		if (!$commandPaletteOpen) return;
		restore = rememberFocus(() => document.getElementById('command-palette'));
		commands = buildCommands();
		objects = objectEntries();
		files = fileEntries();
		text = '>';
		active = 0;
		announce = '';
		heard = 'commands';
		// phone-polish item 2: on touch the keyboard would cover the list the user opened this for
		if (autofocusOk())
			tick().then(() => {
				input?.focus();
				input?.setSelectionRange(text.length, text.length);
			});
		return () => paletteGlow.set(null);
	});
	$effect(() => {
		const tidy = tidyPaletteText(text);
		if (tidy !== text) text = tidy;
		active = 0;
	});
	$effect(() => {
		if (mode.id === heard) return;
		heard = mode.id;
		announce = mode.label + ' mode';
	});
	$effect(() => {
		paletteGlow.set($commandPaletteOpen ? ((/** @type {any} */ (results[active]))?.uuid ?? null) : null);
	});

	/** close and hand focus back @param {boolean} [back] */
	function close(back = true) {
		commandPaletteOpen.set(false);
		if (back) tick().then(restore);
	}
	/** @param {any} entry @param {{shift?: boolean, ctrl?: boolean}} [mods] */
	function run(entry, mods = {}) {
		if (!entry) return;
		// Shift+Enter only looks: the person stays where they were
		close(entry.kind === 'object' && !!mods.shift);
		// after the palette has gone: a command that opens a modal or moves focus owns the page
		tick().then(() => {
			if (entry.kind === 'object') pickObject(entry.uuid, mods.ctrl ? 'inspect' : mods.shift ? 'frame' : 'go');
			else if (entry.kind === 'file') (mods.ctrl ? openFile : showFile)(entry.itemId);
			else entry.run();
		});
	}
	/** @param {string} id */
	function setMode(id) {
		text = textInMode(text, id);
		input?.focus();
	}
	/** @param {number} i */
	function scrollTo(i) {
		list?.querySelector(`[data-index="${i}"]`)?.scrollIntoView({ block: 'nearest' });
	}
	/** @param {KeyboardEvent} e */
	function onKey(e) {
		if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
			e.preventDefault();
			const n = results.length;
			if (n) {
				active = (active + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
				scrollTo(active);
			}
		} else if (e.key === 'Tab' && !e.ctrlKey && !e.metaKey && !e.altKey) {
			e.preventDefault();
			setMode(nextMode(parsed.mode, e.shiftKey ? -1 : 1));
		} else if (e.key === 'Enter') {
			e.preventDefault();
			run(results[active], { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey });
		} else if (e.key === 'Escape') {
			e.preventDefault();
			close();
		}
		// the palette's keys are its own — no window handler (Escape deselects) sees them
		e.stopPropagation();
	}
</script>

{#if $commandPaletteOpen}
	<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
	<div class="cp-scrim" onclick={() => close()}></div>
	<div id="command-palette" class="tp-ui cp" use:backClose={close} role="dialog" aria-label="Command palette">
		<div class="cp-search">
			<input
				bind:this={input}
				bind:value={text}
				id="command-palette-input"
				class="cp-input"
				type="text"
				autocomplete="off"
				spellcheck="false"
				placeholder={mode.placeholder}
				aria-label={'Search ' + mode.label.toLowerCase()}
				role="combobox"
				aria-autocomplete="list"
				aria-expanded="true"
				aria-haspopup="listbox"
				aria-controls="command-palette-list"
				aria-activedescendant={results[active] ? 'cp-item-' + active : undefined}
				onkeydown={onKey}
			/>
			<kbd class="cp-kbd">Esc</kbd>
		</div>
		<div class="cp-modes">
			{#each PALETTE_MODES as m (m.id)}
				<!-- Tab cycles these from the field, so they are not tab stops of their own -->
				<button type="button" tabindex="-1" class="cp-mode" data-mode={m.id} aria-pressed={m.id === mode.id} onclick={() => setMode(m.id)}>{m.label}</button>
			{/each}
			<span class="cp-hint">{#each PALETTE_MODES.filter((m) => m.prefix) as m (m.id)}<span><kbd>{m.prefix}</kbd> {m.hint}</span>{/each}</span>
		</div>
		<div class="cp-sr" role="status" aria-live="polite">{announce}</div>
		<div id="command-palette-list" class="cp-list" role="listbox" bind:this={list} use:minimalScroll>
			{#each groups as group (group.name)}
				{@const base = results.indexOf(group.items[0])}
				<div role={group.name ? 'group' : 'presentation'} aria-label={group.name || undefined}>
					{#if group.name}<div class="cp-group" aria-hidden="true">{group.name}</div>{/if}
					{#each group.items as cmd, n (cmd.id)}
						{@const i = base + n}
						<button
							type="button"
							tabindex="-1"
							id={'cp-item-' + i}
							class="cp-item"
							role="option"
							aria-selected={i === active}
							data-index={i}
							data-kind={cmd.kind}
							data-command={cmd.id}
							onmousemove={() => (active = i)}
							onclick={(e) => run(cmd, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey })}
						>
							<span class="cp-kind">{KIND[/** @type {'tool'} */ (cmd.kind)] ?? cmd.kind}</span>
							<span class="cp-main">
								<span class="cp-label">{cmd.label}</span>
								{#if cmd.detail}<span class="cp-detail">{cmd.detail}</span>{/if}
							</span>
							{#if cmd.keys}<span class="cp-keys" {@attach keyHint(keyLabel(cmd.keys))}></span>{/if}
						</button>
					{/each}
				</div>
			{:else}
				<div class="cp-empty">{parsed.query ? `Nothing matches “${parsed.query}”.` : 'Nothing here yet.'}</div>
			{/each}
		</div>
	</div>
{/if}

<style>
	.cp-scrim {
		position: fixed;
		inset: 0;
		z-index: var(--z-portal);
		background: var(--scrim);
	}
	.cp {
		position: fixed;
		top: 14vh;
		left: 50%;
		transform: translateX(-50%);
		z-index: calc(var(--z-portal) + 1);
		width: min(600px, calc(100vw - 24px));
		max-height: 64vh;
		display: flex;
		/* showhide-v8 §5: these were stranded inside the keyboard rule below by a merge, so without the on-screen
		   keyboard the palette had no panel and laid its field and list out side by side (the owner's shots) */
		flex-direction: column;
		background: var(--surface-1);
		border: 1px solid var(--border);
		border-radius: var(--radius-modal);
		box-shadow: var(--shadow-window);
		color: var(--text);
		font-family: var(--font-ui);
		overflow: hidden;
	}
	/* phone-polish item 2: the on-screen keyboard covers the lower half — the palette takes the top
	   of what stays visible, and its list scrolls inside */
	:global(:root.kb-open) .cp {
		top: calc(var(--kb-top, 0px) + 8px);
		max-height: calc(100dvh - var(--kb-inset, 0px) - var(--kb-top, 0px) - 16px);
	}
	.cp-search {
		display: flex;
		align-items: center;
		gap: 10px;
		padding: 0 14px;
		border-bottom: 1px solid var(--border);
	}
	.cp-input {
		flex: 1;
		min-width: 0;
		height: 52px;
		border: 0;
		outline: none;
		background: transparent;
		color: var(--text);
		font-size: var(--fs-panel-title);
	}
	/* the forms plugin paints a ring + border on a focused text input; the palette's field
	   is the whole header, so its focus is the open palette itself */
	.cp-input:focus {
		outline: none;
		box-shadow: none;
		border-color: transparent;
	}
	.cp-input::placeholder {
		color: var(--text-faint);
	}
	.cp-kbd,
	.cp-keys {
		font: 500 11px var(--font-ui-mono);
		color: var(--text-faint);
	}
	.cp-kbd {
		padding: 1px 6px;
		border: 1px solid var(--border-strong);
		border-radius: 4px;
	}
	.cp-modes {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		padding: 6px 12px;
		border-bottom: 1px solid var(--border);
	}
	.cp-mode {
		padding: 2px 10px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-pill, 999px);
		background: transparent;
		color: var(--text-muted);
		font-size: var(--fs-badge);
		cursor: pointer;
	}
	.cp-mode[aria-pressed='true'] {
		background: var(--accent-soft);
		color: var(--text);
	}
	.cp-hint {
		display: flex;
		gap: 10px;
		margin-left: auto;
		font-size: var(--fs-badge);
		color: var(--text-faint);
	}
	.cp-hint kbd {
		font-family: var(--font-ui-mono);
	}
	.cp-group {
		padding: 6px 10px 2px;
		font-size: var(--fs-badge);
		font-weight: 600;
		letter-spacing: var(--tracking-section);
		text-transform: uppercase;
		color: var(--text-muted);
	}
	.cp-sr {
		position: absolute;
		width: 1px;
		height: 1px;
		overflow: hidden;
		clip-path: inset(50%);
		white-space: nowrap;
	}
	.cp-list {
		overflow-y: auto;
		min-height: 0; /* shrinks with the palette (the keyboard rule above) */
		padding: 6px;
	}
	.cp-item {
		display: flex;
		align-items: center;
		gap: 12px;
		width: 100%;
		min-height: calc(var(--row-h) + 4px); /* follows Compact density (NOTES-38 #19) */
		padding: 6px 10px;
		border: 0;
		border-radius: var(--radius-button);
		background: transparent;
		color: var(--text);
		text-align: left;
		cursor: pointer;
	}
	.cp-item[aria-selected='true'] {
		background: var(--accent-soft);
	}
	.cp-kind {
		flex: 0 0 56px;
		font-size: var(--fs-badge);
		font-weight: 600;
		letter-spacing: var(--tracking-section);
		text-transform: uppercase;
		color: var(--text-faint);
	}
	.cp-main {
		display: flex;
		flex-direction: column;
		min-width: 0;
		flex: 1;
	}
	.cp-label {
		font-size: var(--fs-body);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.cp-detail {
		font-size: var(--fs-badge);
		color: var(--text-muted);
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	/* 53 A1: at a large UI scale a command's name WRAPS rather than ellipsising (no text clipped) */
	:global(:root[data-ui-large]) .cp-label,
	:global(:root[data-ui-large]) .cp-detail {
		white-space: normal;
		overflow-wrap: anywhere;
	}
	:global(:root[data-ui-large]) .cp-kind {
		flex-basis: auto;
	}
	.cp-empty {
		padding: 18px 12px;
		text-align: center;
		font-size: var(--fs-desc);
		color: var(--text-muted);
	}
	@media (pointer: coarse) {
		.cp-item {
			min-height: 48px;
		}
		.cp-input {
			font-size: 16px;
		}
	}
</style>
