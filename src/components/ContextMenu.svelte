<script lang="ts">
	import { backClose } from '$lib/backStack.js'; // phone-polish: Android Back closes the menu
	import { createEventDispatcher, onDestroy } from 'svelte';
	import { rememberFocus } from '$lib/keyboardNav';
	import ContextMenuItems from './ContextMenuItems.svelte';
	import Icon from './ui/Icon.svelte';
	import { keyLabel, keyHint } from '$lib/keyLabel.js'; // mac-shortcut-labels
	import { collectLeaves, rankMatches } from '$lib/menuFilter';
	import { minimalScroll } from '$lib/ui/minimalScroll.js';
	import { autofocusOk, typeToFocus } from '$lib/inputDevice';
	import { safeStorage } from '$lib/safeStorage';
	import SheetGrip from './ui/SheetGrip.svelte';
	import { readSheetH, saveSheetH } from '$lib/ui/sheetDrag.js';
	import { phoneShellActive, phoneSheetMaxH } from '$lib/ui/phoneShell.js';

	// 53 A3: closing the menu (a pick, Escape, an outside press) hands the keyboard back to what
	// had it before the menu took it for its filter field — a toolbar cell, a tree, the viewport
	let menuEl: HTMLElement | null = null;
	const restoreFocus = rememberFocus(() => menuEl);
	onDestroy(() => queueMicrotask(restoreFocus));

	// Generic context menu. items: [{ label, action?, disabled?, tooltip?, danger?,
	// icon?, hint?, checked?, keepOpen?, rowActions?, children?: items[] } |
	// { section } | { header }]
	//
	// W1: `keepOpen: true` runs the action and LEAVES THE MENU UP — opt-in per item,
	// so every other menu in the app closes on a click exactly as before. It exists for
	// a menu that is a CHECKLIST rather than a command list (the toolbar's Customize
	// pane): toggling one button's visibility used to dismiss the list you were working
	// through. Outside click and Escape still close. The item array is a prop, so a
	// consumer that wants the rows to show the state it just wrote must pass a REACTIVE
	// array (Controls derives its Customize items from the layout record) — re-rendering
	// in place keeps the menu's position and scroll, because the node is never replaced.
	// Submenus (any depth) open on hover, marked with ▸. Flips up/left near screen edges.
	//
	// 15-Q: dense menus grew a TYPE-TO-FILTER row (flattened command-palette matches).
	// 16-P1: the filter INPUT is now always mounted and focused, but COLLAPSED until
	// you type — so no menu shows an empty search box, app shortcuts stay swallowed
	// while a menu is open (the input owns the keyboard), and every menu supports
	// ↑/↓ navigation + Enter. ←/→ are left to the textbox caret; with an EMPTY box
	// they double as open/close-submenu (there is no caret to move).
	export let x: number;
	export let y: number;
	export let items: any[] = [];
	/** 16-Q6: which menu this is, so the search list REMEMBERS the height you drag
	 *  it to — per kind ('viewport', 'nodes', 'object'…), persisted locally. */
	export let sizeKey: string = 'menu';
	/**
	 * R22 round 13 (user): "'mount project...' context when there are too many items,
	 * should not expand on the entire browser window".
	 *
	 * The viewport cap below is a cap in NAME only for a menu whose rows are DATA — one
	 * per saved project, one per anything — because `vh - 8` is exactly "the whole
	 * window". A caller that knows its list grows with the user's files passes a
	 * ceiling here and the scrollbar this menu already has does the rest.
	 *
	 * ABSENT for every other caller, and the placement maths below is written so that
	 * absent is byte-identical to what it did before this prop existed.
	 */
	export let maxHeight: number | null = null;
	/**
	 * Optional close CALLBACK, alongside the `close` event.
	 *
	 * A RUNES-mode consumer cannot listen with `on:close` without earning a
	 * deprecation warning (which counts against the svelte-check baseline), and
	 * createEventDispatcher has no attribute form. The event stays for the existing
	 * consumers; this is the runes-friendly door onto the same moment.
	 */
	export let onclose: (() => void) | null = null;
	/** 36 U11: open already SEARCHING (the node editor's Shift+A / Space "add at cursor").
	 *  Absent = byte-identical to before. */
	export let startSearch: boolean = false;
	/**
	 * 44 M8 — MULTI-PICK. A row marked `multiPick: true` (the "+" window menus) runs on a plain click
	 * and closes, like any row; Ctrl-click (Cmd on a Mac) or Shift-click — and Ctrl/Shift+Enter from the
	 * keyboard — runs it and KEEPS THE MENU UP for the next pick, the checkbox-menu convention (the user:
	 * "open multiple windows when press '+' … and click options while holding Ctrl or Shift"). This
	 * callback is told after such a pick, so the owner can rebuild its rows (their checks and hints
	 * change with every window opened). Absent = nothing is told; the menu stays up all the same.
	 */
	export let onpicked: ((item: any) => void) | null = null;

	// 40 F1: on the phone every menu is a bottom sheet (phone.css), and the Add list is the
	// one opened from the bar — so it wears the shared grab bar: drag to resize (remembered,
	// `menuSheetH`), swipe down to the end to close. The height is ONE root CSS var, so a
	// submenu laid over its parent (drill in place) takes the same height.
	let menuSheetH = readSheetH('menuSheetH', 0);
	/** 1.92 C5: a short menu that must show whole (the gizmo menu: 'fits 353 x 681 without scrolling'): its sheet
	 * grows to its content when that is taller than the usual sheet, up to the shell's sheet room. Off = as before. */
	export let fitSheet = false;
	let fitH = 0;
	$: menuShownH = Math.min(Math.max(menuSheetH || Math.round((typeof window === 'undefined' ? 800 : window.innerHeight) * 0.6), fitSheet ? fitH : 0), $phoneSheetMaxH || 9999);
	$: if ($phoneShellActive && typeof document !== 'undefined') document.documentElement.style.setProperty('--ctx-sheet-h', menuShownH + 'px');
	function menuSheetResize(h: number, done: boolean) {
		menuSheetH = Math.round(h);
		if (done) saveSheetH('menuSheetH', menuSheetH);
	}

	const rawDispatch = createEventDispatcher();
	const dispatch = (name: string) => {
		if (name === 'close') onclose?.();
		rawDispatch(name);
	};

	// The menu positions via left/top only — NO transform (a transform makes it the
	// containing block for its position:fixed submenus, which mis-placed them, 124).
	// It's portaled to <body>, measured + clamped into the viewport by `place`, and
	// caps + scrolls vertically when too tall; submenus place themselves.

	/** 44 M8: does this press ask to keep picking? @param {any} item @param {any} e */
	function multiPress(item: any, e?: MouseEvent | KeyboardEvent) {
		return !!item?.multiPick && !!e && (e.ctrlKey || e.metaKey || e.shiftKey);
	}

	function run(item: any, e?: MouseEvent | KeyboardEvent) {
		if (!item || item.disabled || item.children || item.section || item.header) return;
		// 16-P2: `revealFilter` rows (the node editor's "Search nodes…") just show the
		// filter row — the menu STAYS open and the input keeps the keyboard
		if (item.revealFilter) {
			searchMode = true;
			highlight = -1;
			inputEl?.focus({ preventScroll: true });
			return;
		}
		const multi = multiPress(item, e);
		item.action?.();
		if (multi) {
			onpicked?.(item);
			return;
		}
		if (item.keepOpen) return;
		dispatch('close');
	}

	let query = '';
	/** 16-P7: search MODE is sticky — clearing the query keeps the flat list (now
	 *  showing everything) instead of snapping back to the grouped menu; only Esc
	 *  leaves search. Entered by typing or by a `revealFilter` row. */
	let searchMode = startSearch;
	/** the cursor position we left behind on each level, keyed by its path — so
	 *  stepping OUT of a submenu lands back on the row you came from */
	let levelHighlight: Record<string, number> = {};
	/** labels of the submenu chain currently RENDERED open */
	let openPath: string[] = [];
	/** level the keyboard cursor sits on — usually === openPath, but a pointer
	 *  grazing a sibling row moves the cursor while the open submenu lingers for
	 *  its 150ms close intent (that delay is what lets you reach a submenu
	 *  diagonally without it slamming shut) */
	let navPath: string[] = [];
	/** highlighted row at navPath's level; -1 = nothing yet */
	let highlight = -1;
	/** Did the press that closes this menu also START on the backdrop? A LONG PRESS
	 *  opens the menu while the finger is still down, so the backdrop mounts UNDER
	 *  that finger and the lift lands on it — closing the menu the press just
	 *  opened. Requiring the pointerdown too makes the backdrop dismiss only real
	 *  outside taps. */
	let backdropPressed = false;
	/** 38 R9: the same rule for the MENU itself. On a phone the menu is a bottom sheet,
	 *  so a long press low on the screen opens it UNDER the finger and the lift used to
	 *  tap whatever row landed there. A touch click counts only when its press also
	 *  landed in the menu (keyboard and synthetic clicks carry no pointerType). */
	let menuPressed = false;
	function guardLift(e: MouseEvent) {
		if ((e as PointerEvent).pointerType !== 'touch' || menuPressed) return;
		e.stopPropagation();
		e.preventDefault();
	}
	/** how many rows the empty-query browse list shows (it scrolls) */
	const BROWSE_CAP = 200;
	// 78-wire: a menu that is MEANT to list everything (the wire search's "Show all nodes") raises it
	export let browseCap: number = BROWSE_CAP;
	/** 16-Q5: default height of the SEARCH list. A menu that unfolds down the whole
	 *  screen is unusable, so the list gets a sensible box you can resize from the
	 *  corner grip. */
	const SEARCH_HEIGHT = 360;
	const MIN_LIST_HEIGHT = 140;
	/** the top edge chosen when the menu OPENED — searching keeps it */
	let placedTop: number | null = null;
	const heightStore = () => `ctx:searchHeight:${sizeKey}`;
	/** @param {number} value */
	function rememberHeight(value: number) {
		try {
			safeStorage.setItem(heightStore(), String(Math.round(value)));
		} catch {}
	}
	function storedHeight(): number | null {
		try {
			const raw = parseInt(safeStorage.getItem(heightStore()) ?? "", 10);
			return Number.isFinite(raw) && raw >= MIN_LIST_HEIGHT ? raw : null;
		} catch {
			return null;
		}
	}
	/** user height for the search list, dragged from the corner grip */
	// svelte-ignore state_referenced_locally
	let searchHeight: number | null = storedHeight();
	/** lets the grip re-run the placement after changing `searchHeight` */
	let repositionMenu: () => void = () => {};
	let inputEl: HTMLInputElement | null = null;

	// the header strip (what this menu acts on) leads the menu, ABOVE the filter
	$: headerItem = items[0]?.header ? items[0] : null;
	$: bodyItems = headerItem ? items.slice(1) : items;
	$: leaves = collectLeaves(items);
	/** With a query: ranked matches. In search mode WITHOUT one: every action, so
	 *  the box doubles as a full browse list (the node editor's old search box did
	 *  this, and clearing the query should not throw you out of it). */
	// 78 F1: a `pinned` leaf (the wire search's "Show all nodes") closes the flat list WHATEVER the
	// query and the browse cap — the way out of a filtered list must never be filtered away
	$: pinnedLeaves = leaves.filter((entry) => entry.item.pinned);
	$: freeLeaves = pinnedLeaves.length ? leaves.filter((entry) => !entry.item.pinned) : leaves;
	$: matches = [
		...(query ? rankMatches(freeLeaves, query) : searchMode ? freeLeaves.slice(0, browseCap) : []),
		...(query || searchMode ? pinnedLeaves : [])
	];
	/** flat list instead of the grouped tree? */
	$: listMode = searchMode || !!query;

	/** the item list at a submenu path @param {any[]} list @param {string[]} path */
	function levelItems(list: any[], path: string[]) {
		let current = list;
		for (const label of path) {
			const parent = current?.find((item: any) => item?.label === label && item.children);
			if (!parent) return current ?? [];
			current = parent.children;
		}
		return current ?? [];
	}
	const selectable = (list: any[]) => (list ?? []).filter((item) => item && !item.section && !item.header);
	/** rows the keyboard walks: the flat list while searching, else the cursor's level */
	$: navRows = listMode ? matches.map((entry) => entry.item) : selectable(levelItems(bodyItems, navPath));
	$: if (highlight >= navRows.length) highlight = navRows.length - 1;

	function scrollNavIntoView() {
		requestAnimationFrame(() =>
			(menuEl?.ownerDocument ?? document).querySelector('[data-ctx-active="true"]')?.scrollIntoView({ block: 'nearest' })
		);
	}

	/** move the highlight, skipping disabled rows @param {number} delta */
	function move(delta: number) {
		if (!navRows.length) return;
		let next = highlight;
		for (let step = 0; step < navRows.length; step++) {
			next =
				next < 0
					? delta > 0
						? 0
						: navRows.length - 1
					: (next + delta + navRows.length) % navRows.length;
			if (!navRows[next]?.disabled) break;
		}
		highlight = next;
		scrollNavIntoView();
	}

	const levelKey = (path: string[]) => path.join('|');

	/** @param {any} item */
	function openChildrenOf(item: any) {
		if (!item?.children) return false;
		levelHighlight[levelKey(navPath)] = highlight; // remember where we were
		navPath = [...navPath, item.label];
		openPath = navPath;
		const remembered = levelHighlight[levelKey(navPath)];
		highlight = remembered ?? -1;
		if (highlight < 0) move(1);
		return true;
	}

	function activate(e?: KeyboardEvent) {
		// Enter with no explicit highlight runs the top hit (15-Q behavior)
		const item = navRows[highlight] ?? (query ? navRows.find((entry) => !entry.disabled) : null);
		if (!item || item.disabled) return;
		if (openChildrenOf(item)) return;
		run(item, e);
	}

	function back() {
		if (!navPath.length) return false;
		// leaving a submenu forgets ITS cursor but restores the parent's (Q1: it used
		// to reset to the top row every time)
		delete levelHighlight[levelKey(navPath)];
		navPath = navPath.slice(0, -1);
		openPath = navPath;
		highlight = levelHighlight[levelKey(navPath)] ?? -1;
		return true;
	}

	function onFilterKeydown(event: KeyboardEvent) {
		if (event.key === 'ArrowDown') {
			move(1);
			event.preventDefault();
		} else if (event.key === 'ArrowUp') {
			move(-1);
			event.preventDefault();
		} else if (event.key === 'Enter') {
			activate(event);
			event.preventDefault();
		} else if (event.key === 'Escape') {
			// Esc unwinds one step at a time: query → search mode → open submenu →
			// the menu itself. (Clearing the query by BACKSPACE deliberately stays in
			// search mode showing everything — only Esc goes back to the menu.)
			if (query) {
				query = '';
				highlight = 0;
			} else if (searchMode) {
				searchMode = false;
				highlight = -1;
			} else if (!back()) {
				dispatch('close');
			}
			event.preventDefault();
			event.stopPropagation();
		} else if (!query && event.key === 'ArrowRight') {
			openChildrenOf(navRows[highlight]);
			event.preventDefault();
		} else if (!query && event.key === 'ArrowLeft') {
			back();
			event.preventDefault();
		}
	}

	function onFilterInput(event: Event) {
		query = (event.currentTarget as HTMLInputElement).value;
		// typing enters search mode; DELETING the text keeps you there (the list simply
		// widens to every action) — only Esc returns to the grouped menu
		if (query) searchMode = true;
		// filtering resets the walk to the top hit so Enter is predictable
		openPath = [];
		navPath = [];
		highlight = 0;
	}

	function focusInput(node: HTMLInputElement) {
		// focus without scrolling the page; typing lands here immediately, and the
		// input-focus guards keep global shortcuts quiet while the menu is open.
		// Deferred one frame: the PARENT's use:portal moves the menu into <body>
		// AFTER this child action runs, and moving a focused element blurs it.
		inputEl = node;
		// TOUCH: never autofocus. It slides the on-screen keyboard over the menu the
		// user just opened, and type-to-filter is not why they long-pressed. The
		// feature is not lost on a touch device that HAS a keyboard: `typeToFocus`
		// hands the first printable key to this field and inserts it, so a tablet with
		// a Bluetooth keyboard behaves exactly like a PC. (The "Search nodes…" row
		// still focuses on demand — that tap IS the request.)
		// a11y-250b: a menu opened FROM THE KEYBOARD (its opener has keyboard focus: Shift+F10 or the Menu key) takes
		// the keyboard on a touch screen too, or arrows and Escape go nowhere; a text field's own focus does not count
		const opener = typeof document !== 'undefined' ? document.activeElement : null;
		const byKeys = !!opener && opener !== document.body && !/^(INPUT|TEXTAREA|SELECT)$/.test(opener.tagName) && !(opener as HTMLElement).isContentEditable && opener.matches(':focus-visible');
		const auto = autofocusOk() || byKeys;
		const stopTypeToFocus = auto ? null : typeToFocus(() => inputEl);
		const id = auto
			? requestAnimationFrame(() => node.focus({ preventScroll: true }))
			: 0;
		return {
			destroy: () => {
				if (id) cancelAnimationFrame(id);
				stopTypeToFocus?.();
			}
		};
	}

	// Clicking a row must NOT steal focus from the (invisible) filter input —
	// opening a submenu by click would otherwise hand the keyboard back to the
	// app's global shortcuts. Preventing mousedown's default keeps focus put and
	// still lets the click through.
	function keepFocus(event: MouseEvent) {
		if (event.target !== inputEl) event.preventDefault();
	}

	// Portal to <body> so the menu escapes any z-indexed/stacking-context ancestor
	// (e.g. the Flow editor's docked/floating window) and its z-index:1000 ranks
	// above other windows instead of being trapped at the host window's z-tier.
	// 50-window: into the body of the document this menu was opened in (the code window's,
	// when the workspace is popped out), never blindly the main window's
	function portal(node: HTMLElement) {
		node.ownerDocument.body.appendChild(node);
		return { destroy: () => node.remove() };
	}

	// Position by MEASURING the menu (no width/height guess): open from the click,
	// but clamp fully into the viewport so it never runs off any edge on a narrow
	// screen; too-tall menus cap + scroll (.ctx-scroll). Submenus place themselves.
	function place(node: HTMLElement) {
		let lastW = -1;
		let lastH = -1;
		const win = node.ownerDocument.defaultView ?? window;
		const reposition = () => {
			const vw = win.innerWidth;
			const vh = win.innerHeight;
			// measure the NATURAL height first (uncapped) — every decision needs it
			node.style.maxHeight = 'none';
			const w = node.offsetWidth;
			const natural = node.offsetHeight;
			// fitSheet: the content's whole height, borders included (a sheet's CSS height is fixed, so read the scroll box)
			if (fitSheet) {
				const whole = node.scrollHeight + node.offsetHeight - node.clientHeight;
				if (whole > fitH) fitH = whole;
			}
			lastW = w;
			node.style.right = 'auto';
			node.style.bottom = 'auto';
			let left = x > vw - w - 4 ? x - w : x; // near the right edge -> open leftward
			node.style.left = Math.max(4, Math.min(left, vw - w - 4)) + 'px';

			if (listMode) {
				// 16-Q5: SEARCHING must not move the menu. Keep the top it opened with
				// and give the list a sensible height (resizable from the corner grip)
				// instead of letting it unfold down the whole screen.
				const top = placedTop ?? Math.max(4, Math.min(y, vh - Math.min(natural, SEARCH_HEIGHT) - 4));
				const room = Math.max(MIN_LIST_HEIGHT, vh - top - 8);
				node.style.top = top + 'px';
				node.style.maxHeight = Math.min(searchHeight ?? SEARCH_HEIGHT, room) + 'px';
				lastH = node.offsetHeight;
				return;
			}

			// Opening: sit AT the cursor and prefer downward. Not enough room below?
			// shift the whole menu UP just far enough that its bottom stays inside,
			// keeping the top as close to the cursor as possible — no flipping, so the
			// menu never jumps to the other side of the pointer. A scrollbar appears
			// only when the content is taller than the window itself.
			const maxH = maxHeight ? Math.min(maxHeight, vh - 8) : vh - 8;
			// the shift-up decision reads the height the menu will actually HAVE, not its
			// natural one: a capped menu that shifted up by its uncapped height would leave a
			// gap under itself. With no cap the two are the same number whenever `natural`
			// fits, and both branches land on top=4 when it does not — so an uncapped caller
			// is placed exactly where it was.
			const shown = Math.min(natural, maxH);
			let top = y;
			if (shown > vh - y - 4) top = Math.max(4, vh - shown - 4);
			node.style.top = top + 'px';
			node.style.maxHeight = maxH + 'px';
			placedTop = top;
			lastH = node.offsetHeight;
		};
		repositionMenu = reposition;
		reposition();
		requestAnimationFrame(reposition);
		// 16-P1: the menu RESIZES while it is open now (the filter row reveals, matches
		// replace the item list) — a menu opened near the bottom edge and flipped up
		// would otherwise grow straight off the screen. Re-place on any size change,
		// guarded so the maxHeight write can't loop.
		// 54i: re-placed on the NEXT frame, never inside the observer callback — reposition writes the
		// menu's own max-height (the search list takes its own height once you type), and resizing the
		// observed box inside its callback left minimalScroll's observer on the same box undelivered:
		// "ResizeObserver loop completed with undelivered notifications", toasted as Unexpected error
		let raf = 0;
		const observer = new ResizeObserver(() => {
			if (raf || (node.offsetWidth === lastW && node.offsetHeight === lastH)) return;
			raf = win.requestAnimationFrame(() => {
				raf = 0;
				if (node.isConnected && (node.offsetWidth !== lastW || node.offsetHeight !== lastH)) reposition();
			});
		});
		observer.observe(node);
		win.addEventListener('resize', reposition);
		return {
			destroy: () => {
				if (raf) win.cancelAnimationFrame(raf);
				observer.disconnect();
				win.removeEventListener('resize', reposition);
			}
		};
	}
</script>

<!-- Backdrop to catch outside clicks. It closes only on a click whose PRESS also
     landed on the backdrop: a long-press opens this menu while the finger is still
     down, so the backdrop mounts underneath it and the finger's own lift used to
     land here and shut the menu instantly. Requiring the pointerdown too means the
     opening gesture cannot close what it just opened, with no timers involved.
     41 G18: the same rule for `contextmenu`. Android fires its OWN contextmenu for a long press
     at the finger; when that lands after our hold opened this menu (touchHold, 450 ms) its
     target is this backdrop, and it shut the Explorer long-press menu the moment it showed.
     A right-click outside still closes: its pointerdown lands here first. -->
<div
	use:portal
	class="fixed inset-0"
	style="z-index: var(--z-portal);"
	role="presentation"
	on:pointerdown={() => (backdropPressed = true)}
	on:click={() => backdropPressed && dispatch('close')}
	on:contextmenu|preventDefault={() => backdropPressed && dispatch('close')}
></div>

<!-- the menu container takes a mousedown handler only to KEEP focus in the filter
     input (see keepFocus); it is not itself a focus target.

     It also kills the BROWSER menu on itself, which is what makes a right-click
     anywhere in the app show only ours. The menu opens on the button RELEASE, and
     the browser dispatches `contextmenu` AFTER mouseup — so by the time that event
     exists, this menu is already mounted under the cursor and IS its target. No
     blocker on the surface that was right-clicked can help: the event never reaches
     it, in either phase. Submenus are DOM children here, so they bubble to this. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_interactive_supports_focus, a11y_click_events_have_key_events -->
<div
	bind:this={menuEl}
	use:portal
	use:place
	use:backClose={() => dispatch('close')}
	use:minimalScroll
	class="ctx-scroll tp-ui tp-menu fixed min-w-36 overflow-y-auto overflow-x-hidden"
	style="left: 0; top: 0; z-index: calc(var(--z-portal) + 1);"
	role="menu"
	on:mousedown={keepFocus}
	on:pointerdown|capture={() => (menuPressed = true)}
	on:click|capture={guardLift}
	on:contextmenu|preventDefault
>
	{#if $phoneShellActive}
		<SheetGrip class="ctx-grip-bar" label="menu" height={menuShownH} onresize={menuSheetResize} onclose={() => dispatch('close')} />
	{/if}
	{#if headerItem}
		<ContextMenuItems items={[headerItem]} onrun={run} />
	{/if}
	<!-- always mounted (it owns the keyboard) but collapsed until there's a query -->
	<div class="ctx-filter" class:on={listMode} role="presentation">
		<Icon name="search" size={16} />
		<input
			class="ctx-filter-input"
			type="text"
			placeholder="Filter…"
			aria-label="Filter menu actions"
			value={query}
			use:focusInput
			on:input={onFilterInput}
			on:keydown={onFilterKeydown}
			on:click|stopPropagation
		/>
	</div>
	{#if listMode}
		<!-- flattened command-palette view: matches for a query, or EVERY action when
		     the query is empty (the browse list the node search box used to be) -->
		{#each matches as match, index}
			<!-- pointer-driven like every other menu row (the filter input owns the
			     keyboard: ↑/↓ move, Enter runs the highlighted hit) -->
			<!-- svelte-ignore a11y_interactive_supports_focus, a11y_click_events_have_key_events -->
			<div
				class="ctx-match {match.item.disabled
					? 'ctx-match-off cursor-default'
					: 'cursor-pointer'} {match.item.danger && !match.item.disabled ? 'ctx-match-danger' : ''}"
				class:ctx-active={index === highlight}
				data-ctx-active={index === highlight}
				role="menuitem"
				aria-disabled={match.item.disabled ? 'true' : undefined}
				title={keyLabel(match.item.tooltip ?? '')}
				on:mouseenter={() => (highlight = index)}
				on:click={() => run(match.item)}
			>
				{#if match.path.length}
					<span class="ctx-match-path">{match.path.join(' ▸ ')} ▸ </span>
				{/if}{match.item.label}
				{#if match.item.hint}<span class="ctx-hint-inline" {@attach keyHint(keyLabel(match.item.hint))}></span>{/if}
			</div>
		{/each}
		{#if !matches.length}
			<div class="ctx-empty" role="presentation">
				{query ? 'No matching action' : 'Nothing to search here'}
			</div>
		{/if}
		<!-- 16-Q5: drag to resize the search list (only while searching) -->
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="ctx-grip"
			title="Drag to resize the list"
			on:pointerdown={(event) => {
				const startY = event.clientY;
				const startH = (event.currentTarget as HTMLElement).closest('[role="menu"]')?.clientHeight ?? SEARCH_HEIGHT;
				const move = (moveEvent: PointerEvent) => {
					searchHeight = Math.max(MIN_LIST_HEIGHT, startH + (moveEvent.clientY - startY));
					repositionMenu();
				};
				const gripWin = (event.currentTarget as HTMLElement).ownerDocument.defaultView ?? window;
				const up = () => {
					gripWin.removeEventListener('pointermove', move);
					gripWin.removeEventListener('pointerup', up);
					if (searchHeight) rememberHeight(searchHeight); // 16-Q6: keep it next time
				};
				gripWin.addEventListener('pointermove', move);
				gripWin.addEventListener('pointerup', up);
				event.preventDefault();
				event.stopPropagation();
			}}
		></div>
	{:else}
		<ContextMenuItems
			items={bodyItems}
			onrun={run}
			{openPath}
			{navPath}
			{highlight}
			onopen={(next) => {
				// hover-intent opened a submenu (deeper) or closed one (shallower):
				// the keyboard cursor follows into a fresh submenu, and never stays
				// stranded below a level that just closed
				const deeper = next.length > openPath.length;
				openPath = next;
				if (deeper || navPath.length > next.length) {
					navPath = next;
					highlight = -1;
				}
			}}
			onhover={(level, index) => {
				// pointer moves the cursor immediately; the OPEN submenu keeps its
				// close-intent delay (owned by ContextMenuItems)
				navPath = level;
				highlight = index;
			}}
		/>
	{/if}
</div>

<style>
	/* NOTES-38 #1: a too-tall menu scrolls with the app's minimal auto-hiding thumb
	   (src/styles/windows.css) — no native bar of its own */
	/* 16-P1: collapsed by default — mounted + focused, but taking no space. NOT
	   display:none / hidden: the input must stay focusable to own the keyboard. */
	.ctx-filter {
		display: flex;
		align-items: center;
		gap: 6px;
		height: 0;
		padding: 0 12px;
		opacity: 0;
		overflow: hidden;
		color: var(--text-faint);
	}
	/* typing reveals it as a normal menu ROW (same padding/size as an item) */
	.ctx-filter.on {
		height: auto;
		padding: 0 10px;
		height: 32px;
		opacity: 1;
		margin-bottom: 4px;
		border-radius: var(--radius-input);
		background: var(--surface-inset);
		border: 1px solid var(--border-input);
	}
	.ctx-filter-input {
		flex: 1 1 auto;
		min-width: 0;
		width: 130px;
		padding: 0;
		background: transparent;
		border: 0;
		font-size: var(--fs-desc);
		line-height: 1.25;
		color: var(--text);
	}
	/* the app's global input styling paints a heavy focus ring — the row's own
	   tint is the affordance here */
	.ctx-filter-input,
	.ctx-filter-input:focus {
		outline: none !important;
		box-shadow: none !important;
	}
	/* 16-Q5: resize grip for the search list — sticks to the bottom-right corner */
	.ctx-grip {
		position: sticky;
		bottom: 0;
		margin-left: auto;
		margin-right: 2px;
		width: 14px;
		height: 14px;
		cursor: ns-resize;
		background: linear-gradient(
			135deg,
			transparent 42%,
			var(--border-strong) 42%,
			var(--border-strong) 58%,
			transparent 58%
		);
	}
	/* 38 R6: the search list's rows are menu rows (see ContextMenuItems' .ctx-row) */
	.ctx-match {
		display: flex;
		align-items: center;
		min-height: 32px;
		padding: 0 10px;
		border-radius: var(--radius-input);
		white-space: nowrap;
		color: var(--text);
	}
	.ctx-match-off {
		color: var(--text-faint);
	}
	.ctx-match-danger {
		color: var(--warn-text);
	}
	/* ONE highlight for mouse and keyboard (they always agree) */
	.ctx-match.ctx-active {
		background: var(--surface-hover);
	}
	.ctx-match-path {
		margin-right: 4px;
		color: var(--text-faint);
	}
	.ctx-hint-inline {
		margin-left: 16px;
		font-family: var(--font-ui-mono);
		font-size: var(--fs-badge);
		color: var(--text-faint);
	}
	.ctx-empty {
		padding: 8px 10px;
		font-size: var(--fs-section);
		color: var(--text-faint);
	}
</style>
