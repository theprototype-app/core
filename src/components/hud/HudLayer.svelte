<script>
	// A2 — the HUD render layer. Mounted at the App root BESIDE <DungeonMinimap />, OUTSIDE
	// the `{#if !$isLocked}` block: a game HUD that dies the moment you press play is no HUD
	// at all, and every editor window in that block is correctly hidden in Play mode.
	//
	// `position: fixed; inset: 0; pointer-events: none; z-index: var(--z-hud)` — NO NEW TIER.
	// --z-hud is 45 ("toolbar pills, play button, burger"): it beats the camera PiP
	// (deliberately z-index 2) and LOSES to modal/toast/menu, which is right — an approval
	// toast must beat a game HUD. Only buttons opt back into pointer events.
	//
	// Not rendered in VR: DOM is invisible in a headset. The in-scene VR path is a later
	// phase (the AnnotationPins / AnnotationMarkers split).
	import { loadPart } from '$lib/chunkReload.js';
	import { onMount } from 'svelte';
	// 94 SP6: the top-anchored game HUD moves below the play chrome row when they would overlap
	import { bottomFootprint, hudBottomLift, hudCenterFit, hudTopShift, playChromeRects, topFootprint } from '$lib/play/hudSafeArea.js';
	import { hudHoldsKeys, hudScreensKey, onHudPress, pressReturnsKeys, walkKeyTakes } from '$lib/play/hudKeys.js'; // the ring or the player
	import HudElement from './HudElement.svelte';
	import { hudDocs, hudRuntime, hudScreenOverride, hudPreviewInViewport, hudIsGame, visibleScreen, activeHudKeys, setHudValue, hudValueOf } from '$lib/hudDocs';
	import { isVRMode, isLocked, playPointerFree, editorMode } from '../../stores/sceneStore';
	import { momentOpen } from '$lib/moment/momentStores.js'; // 95 SM2
	import { arTable } from '$lib/arTableState.js'; // 50 R1: a phone playing a scene on a table
	import { hudEditorClose } from '../../stores/appStore.js';
	import { viewportOverrides, renderLayer } from '$lib/viewportOverrides';
	import { loadHeld } from '$lib/play/loadHold.js';
	// 21-E7.4: RENDERABLE is no longer the same list as HUD_KINDS - a module kind is
	// renderable and is not in it, so every render-time filter reads the registry instead.
	import { isInteractiveKind, isRenderableKind } from '$lib/hudKinds';
	import { gameState } from '$lib/gameState';
	import { moduleHudKinds } from '$lib/moduleHudKinds';
	import { hudOptionsOf } from '$lib/flowRuntime';
	import { cameraPreview } from '$lib/cameraPreview';
	import { claimInput, releaseInput, onInput } from '$lib/inputRuntime';
	import { gamepadPrefs } from '$lib/gamepadPrefs';
	import { activeInput } from '$lib/activeDevice.js'; // a finger needs no focus ring
	import { fireHudButton } from '$lib/flowRuntime';
	import { debugStatus } from '$lib/flowDebug.js'; // 48 D1: a debugger pause owns the pointer
	// 30b (vr-play): api.announce's banner — drawn here on the desktop, and by the VR game
	// panel's head-locked banner in a headset (DOM is invisible there)
	import { gameAnnouncement } from '$lib/gameAnnounce';
	// 31 K3: the game shell's pause menu frees the pointer through the SAME single writer
	import { shellMenu, openFromHud } from '$lib/gameShell';
	import { titleScreen } from '$lib/gameMenus'; // 92 (GC1): the title screen frees the pointer too
	// 53 (A6): the player's HUD text size (per game, LOCAL) — boxes and type grow together
	import { accessValues, playCode } from '$lib/playerAccess';
	import { hudTextScale } from '$lib/playerAccessCore';
	import { dialogueView } from '$lib/dialogue/view.js'; // 92-dialogue GC6 (the box itself is lazy)
	import { gameFeelOn } from '$lib/gameFeel';

	// 21-D5: WHICH documents are on screen — the scene HUD, plus the one keyed by the
	// camera being looked through (attaching a HUD to a camera IS keying it by that
	// camera's uuid, so there is no new concept here).
	const throughCamera = $derived($cameraPreview?.uuid ?? null);

	// 21-D5: is the HUD painted over the viewport at all?
	//
	// TWO separate switches, deliberately. `viewportOverrides.hud` is the persistent LOCAL
	// kill switch every authored layer gets ("the scene says X, but not on my screen") —
	// this is renderLayer()'s first real consumer. `hudPreviewInViewport` is about the
	// AUTHORING SESSION: while the HUD editor is open you work on the artboard and the
	// viewport stays clean, which is the answer to "why do I immediately see the HUD while
	// I am building it". $viewportOverrides is read as the dependency, since renderLayer
	// reaches the store through get().
	// the store is the DEPENDENCY, passed as an unused argument: renderLayer reaches it
	// through get(), and the comma-operator form is an error under svelte-check
	const allowed = (/** @type {any} */ _overrides) => renderLayer('hud');
	// the play page's loading screen: the game's HUD stays quiet until the start
	const layerAllowed = $derived(allowed($viewportOverrides) && !$loadHeld);
	const authoringHidden = $derived(!$hudEditorClose && !$hudPreviewInViewport);

	// 21-E1.5: WHICH Z-TIER, and it depends on what you are doing.
	//
	// --z-hud (45) is right in PLAY: a HUD must beat the camera PiP and lose to
	// modal/toast/menu (the 21-A rule, unchanged — an approval toast covers a game HUD).
	// It is wrong while AUTHORING, where floating windows sit at 40 and the docked
	// editors at 35: a previewed HUD painted straight over the editor you were using to
	// build it, and an interactive kind (`pointer-events: auto`) SWALLOWED the clicks
	// meant for the window underneath. So the layer drops under every window and under the
	// app's own floating buttons (the toolbar with Play), still over the viewport.
	//
	// `isLocked` is THREE-state (null = editor, true = playing, false = just exited, which
	// Controls turns back to null), so playing is `=== true` and everything else is
	// authoring. `=== false` would read the transient value and flip back a moment later.
	const playing = $derived($isLocked === true);
	/** a press: the page the button opens, or its event @param {string} id */
	function pressButton(id) {
		if (openFromHud(elements.find((el) => el.id === id)?.opens)) returnKeys();
		else fireHudButton(id); // tells onHudPress, as the AI's press does
	}
	/** a control on screen was pressed: the walking keys are the player's again */
	function returnKeys() {
		if (!pressReturnsKeys({ playing, screens })) return;
		keysReturned = screensKey;
		// a clicked button keeps the browser's focus, and the player's next Space (jump) would press it again
		const active = /** @type {any} */ (document.activeElement);
		if (active?.closest?.('#hud-layer')) active.blur();
	}
	// 50 R1: an AR TABLE playing is the one XR session whose screen can show DOM — the WebXR
	// dom-overlay. The game's screens draw there (moved into the overlay's #ar-hud-slot by
	// `arPortal`) instead of on the headset's VR board, and they count as played, not authored.
	const arPlaying = $derived(($arTable.phase === 'placed' || $arTable.phase === 'room') && $arTable.playing); // VH2: a room plays too
	const shown = $derived(playing || arPlaying);
	// 78-int u1: the Announce banner also draws in Interact — it is IN the game (gameShell.shellPlaying; Untangle is
	// played there). Only the banner: the rest of the layer keeps its Play-only `shown`
	const bannerShown = $derived(shown || $editorMode === 'interact');

	// 30 P1: THE EDITOR STOPS MASQUERADING AS THE GAME. Outside Play a GAME's screens (the
	// `hudIsGame` rule: a screen bound to a game state) are not drawn at all — the menu of
	// a Games-tab game used to sit over the scene being built, with a LIVE Start that began
	// the round for every peer with nobody in Play. The game chip (GameChip.svelte) stands
	// in for them. The HUD editor's preview eye still draws them for authoring, and then
	// every control is INERT (`editor` on HudElement — the artboard's own swallow), so
	// laying out a menu can never fire the game. A HUD with no state-bound screen is a
	// plain overlay and keeps its old behaviour exactly.
	const gameInEditor = $derived(!shown && $hudIsGame);
	const gameHidden = $derived(gameInEditor && !$hudPreviewInViewport);

	// BOTH stores are read as dependencies. `visibleScreen` reaches the override through
	// `get()`, and a `get()` inside a $derived registers NOTHING — so with only $hudDocs
	// here, showing a screen wrote the store and the layer never re-rendered. It looked
	// like it worked, because the next write to the DOCUMENT flushed the stale override
	// too. (The `$derived`-cannot-see-a-plain-read family.)
	// `_override` is the DEPENDENCY, not an argument: visibleScreen reads the override
	// store through get(), which registers nothing. `_state` is the same rule for the
	// GAME STATE (B8): `showWhile` resolves through get(gameState) too, so a pure state
	// transition — a data-authored template whose Start button writes NO override and NO
	// document — left the layer on the stale screen. The menu stayed up over a running
	// round while visibleScreen() already answered 'hud'.
	const screensFor = (
		/** @type {any} */ _override,
		/** @type {string|null} */ cam,
		/** @type {any} */ _docs,
		/** @type {any} */ _state
	) =>
		activeHudKeys(cam)
			.map((key) => ({ key, screen: visibleScreen(key) }))
			.filter((entry) => !!entry.screen);
	const screens = $derived(screensFor($hudScreenOverride, throughCamera, $hudDocs, $gameState));

	// Unknown kinds are SKIPPED at render, never dropped from the document.
	// any[]: an element carries PER-KIND fields beyond the base typedef (enabled, min/max,
	// options, shared - declared open in hudKinds, the registry rule), and this component
	// reads several of them for the ring. The cast says so once instead of nine times.
	// $moduleHudKinds is the DEPENDENCY: isRenderableKind reads a plain map, which a
	// $derived cannot see, so installing a module would otherwise not make its elements
	// appear until something else happened to flush this (the non-reactive-registry family).
	const renderableOf = (/** @type {any} */ _registry, /** @type {any[]} */ list) => list;
	const elements = $derived(
		/** @type {any[]} */ (renderableOf($moduleHudKinds, screens).flatMap((entry) =>
			(entry.screen?.elements ?? [])
				.filter((/** @type {any} */ el) => isRenderableKind(el.kind))
				.map((/** @type {any} */ el) => ({ ...el, __key: entry.key }))
		))
	);
	// 21-E3: every INTERACTIVE kind, not buttons alone - a settings menu is sliders and
	// dropdowns, and under pointer lock the ring is the only hand a player has. A
	// disabled control is skipped the way it ignores presses.
	const focusables = $derived(elements.filter((el) => isInteractiveKind(el.kind) && el.enabled !== false && $hudRuntime[el.id]?.hidden !== true));
	// 94 SP6 — THE SAFE AREAS (top row + bottom row). While playing (never while authoring: the artboard is the author's
	// own frame), measured twice a second like the badge's lift (MadeWithBadge): the play chrome
	// changes as chips come and go, and a 500 ms check costs a few rect reads.
	let topShift = $state(0);
	let bottomLift = $state(0);
	let centerFit = $state(1);
	$effect(() => {
		if (!shown) {
			topShift = 0;
			bottomLift = 0;
			centerFit = 1;
			return;
		}
		const list = elements;
		const scale = textScale;
		const measure = () => {
			const vw = window.innerWidth;
			const vh = window.innerHeight;
			const tops = [];
			const bottoms = [];
			for (const el of list) {
				const k = textScaled(el.kind) ? scale : 1;
				const t = topFootprint(el, vw, k);
				if (t) tops.push(t);
				const b = bottomFootprint(el, vw, vh, k);
				if (b) bottoms.push(b);
			}
			const chrome = playChromeRects();
			// fix-play-link: a centred menu wider/taller than this screen shrinks to fit (folded N6)
			centerFit = hudCenterFit(list, vw, vh, (el) => (textScaled(el.kind) ? scale : 1));
			topShift = hudTopShift(tops, chrome, vh);
			bottomLift = hudBottomLift(bottoms, chrome, vh);
		};
		measure();
		const id = setInterval(measure, 500);
		window.addEventListener('resize', measure);
		return () => {
			clearInterval(id);
			window.removeEventListener('resize', measure);
		};
	});

	const anyVisible = $derived(elements.length > 0 && (!$isVRMode || arPlaying) && layerAllowed && !authoringHidden && !gameHidden);
	// 92-dialogue (GC6): an open talk on THIS device draws in the layer even with no HUD authored
	// (Play or Interact; the headset has its own panel, Scene's VRDialoguePanel)
	const talking = $derived(!!$dialogueView && $gameFeelOn && (!$isVRMode || arPlaying));
	/** @type {Promise<any> | null} */
	let dialogueBox = $state(null);
	$effect(() => {
		if (talking && !dialogueBox) dialogueBox = loadPart(() => import('./DialogueBox.svelte'));
	});

	// this device's best per game and level: the finish card, loaded with the first round somebody plays here
	/** @type {Promise<any> | null} */
	let roundCard = $state(null);
	$effect(() => {
		if (!roundCard && $gameFeelOn && $gameState.state === 'playing') roundCard = loadPart(() => import('./RoundResult.svelte'), { silent: true });
	});

	// ---- 21-E3: the MENU SUBSTATE - this component is the SINGLE WRITER ------------
	// Visibility IS the state: any visible screen marked input:'menu' while playing
	// frees the pointer, and a menu hidden by ANY path (a node, showWhile, undo, a doc
	// edit) restores gameplay by construction. Per-peer correct, because isLocked and
	// the screen override are both local. An `inputmode` flow node was rejected for
	// exactly this: replicated pulses vs a per-peer pointer is a desync, and a second
	// source of truth strands the pointer free when the screen goes away.
	// 31 K3: the game shell's pause menu is a menu too — folded in HERE so this component
	// stays the one writer of playPointerFree (it frees the pointer while the menu is open,
	// and closing it by any path gives the game its pointer back by construction)
	// 48 D1: ...and so is a debugger pause (its panel needs the pointer for Step / Resume)
	// 95 SM2: ...and so is the Share a moment preview (its trim and buttons need the pointer)
	const menuWanted = $derived(
		((screens.some((entry) => entry.screen?.input === 'menu') && anyVisible) || ($shellMenu.open && !$isVRMode) || ($titleScreen.open && !$isVRMode) || ($debugStatus.mode === 'paused' && !$isVRMode) || ($momentOpen && !$isVRMode) || (talking && ($dialogueView?.choices.length ?? 0) > 0)) && playing
	);
	$effect(() => {
		playPointerFree.set(menuWanted);
		return () => playPointerFree.set(false);
	});

	// ---- the keyboard, under pointer lock -----------------------------------------
	// The dungeon-realms menu done properly. Claiming through inputRuntime is strictly
	// better than intercepting window keys on our own: PointerLockControls and
	// editorNavigation then STAND DOWN, which is exactly what DEVX #14 complains about.
	//
	// VERIFIED before shipping (the cannot-ship risk): the claim only sets a flag, and its
	// two consumers gate a per-frame MOVEMENT task (PointerLockControls' useTask) and
	// editorNavigation — NOT PointerLockControls' onKeyDown, which owns Escape ->
	// exitPointerLock. So the claim itself can never strand a player in a HUD screen.
	//
	// The real hazard is THIS handler: a window-CAPTURE stopImmediatePropagation would kill
	// that document-level onKeyDown. So Escape is never consumed here — it falls through,
	// and both the native pointer-lock exit and the component's rescue path still work.
	let focused = $state(0);
	const screensKey = $derived(hudScreensKey(screens));
	/** the screens a button press gave the keys back on (play/hudKeys.js) @type {string | null} */
	let keysReturned = $state(null);
	$effect(() => {
		// another screen, or Play over: the next screen with a control takes the keys again
		if (keysReturned !== null && (keysReturned !== screensKey || !playing)) keysReturned = null;
	});
	// 30 P1: an INERT preview has nothing to drive, so it must not pause editor flight
	const holdsKeys = $derived(hudHoldsKeys({ visible: anyVisible, controls: focusables.length, inert: gameInEditor, playing, returned: keysReturned, screensKey }));
	const NAV = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter', 'NumpadEnter', 'Space', 'Tab']);

	/** @param {KeyboardEvent} event */
	function onKeyDown(event) {
		if (!anyVisible || focusables.length === 0) return;
		// 31 K3: the pause menu is on top and owns the keys (GameShellMenu's own handler)
		if ($shellMenu.open) return;
		// W A S D = "I want to walk": the player has the keys from this very press on (never consumed, so it also walks).
		// Not while typing in a field
		const typing = /** @type {any} */ (event.target)?.closest?.('input, textarea, select, [contenteditable]');
		if (holdsKeys && !typing && walkKeyTakes(event.isTrusted === false ? event.code : playCode(event.code), event)) {
			returnKeys();
			return;
		}
		// 21-E3: pointer-free, a control the player has natively focused gets native
		// semantics - our Space on top of the browser's Space would double-fire it.
		if (!document.pointerLockElement && /** @type {any} */ (event.target)?.closest?.('#hud-layer')) return;
		// mac-play-notices: the same for a Play notice's own button (Tab reached it): Enter / Space press THAT, not the ring
		if (/** @type {any} */ (event.target)?.closest?.('#play-notice')) return;
		// 21-E1.5: PLAY MODE ONLY. This is a window-CAPTURE listener that preventDefaults
		// and stopImmediatePropagations Tab / the arrows / Space, so while a screen with a
		// button was merely being PREVIEWED it took those keys off every panel in the app —
		// including the HUD editor whose own Tab cycles the selection. A menu ring is for a
		// player, and a player is someone who pressed play.
		if (!playing) return;
		// never steal keys from text entry (the inputRuntime / shortcuts guard)
		const target = /** @type {any} */ (event.target);
		if (
			target &&
			(target.tagName === 'INPUT' ||
				target.tagName === 'TEXTAREA' ||
				target.tagName === 'SELECT' ||
				target.isContentEditable)
		)
			return;
		// ESCAPE IS NEVER OURS. See the note above — swallowing it here is how a player
		// gets stuck inside a HUD screen with no way back to the editor.
		if (event.code === 'Escape') return;
		// 21-E3: Tab drives the ring only UNDER LOCK. Pointer-free (the menu substate)
		// native DOM tabbing over the opted-in controls is strictly better - and a game
		// binding "hold Tab for the map" through keypress needs the key to reach it.
		if (event.code === 'Tab' && !document.pointerLockElement) return;
		if (!NAV.has(event.code)) return;
		// after a press the arrows, Space and Enter are the player's; Tab alone takes the ring back
		if (!holdsKeys && event.code !== 'Tab') return;
		keysReturned = null;
		event.preventDefault();
		// capture phase + stopImmediatePropagation, so the gizmo/nav digits and the flow
		// editor's own capture listeners do not also act on the same press
		event.stopImmediatePropagation();
		// 21-E5: the codes map to ring ACTIONS and the ring itself lives in one place
		// (ringAction), because a gamepad drives exactly the same five moves. Tab walks
		// FORWARD, which is what 'down' means here.
		const action =
			event.code === 'Enter' || event.code === 'NumpadEnter' || event.code === 'Space'
				? 'activate'
				: event.code === 'ArrowUp'
					? 'up'
					: event.code === 'ArrowDown' || event.code === 'Tab'
						? 'down'
						: event.code === 'ArrowLeft'
							? 'left'
							: 'right';
		ringAction(/** @type {'up'|'down'|'left'|'right'|'activate'} */ (action));
	}

	/** WHAT THE RING DOES, once. The keyboard handler above translates its codes into
	 * these five actions and the gamepad channel below maps its d-pad and A onto the same
	 * five — so there is one implementation, and a pad cannot drift from the keyboard.
	 * @param {'up'|'down'|'left'|'right'|'activate'} action */
	function ringAction(action) {
		const el = focusables[focused % focusables.length];
		if (action === 'activate') {
			if (!el) return;
			// 21-E3: activation is PER KIND now that the ring reaches every input.
			if (el.kind === 'button') pressButton(el.id);
			else if (el.kind === 'toggle') {
				// the same pair a pointer click writes: flip the value, then the pulse
				setHudValue(el.id, !hudValueOf(el.id, el.value), { shared: !!el.shared });
				fireHudButton(el.id);
			}
			// slider/dropdown/textfield have no press semantics; left/right below adjust
			return;
		}
		const horizontal = action === 'left' || action === 'right';
		if (horizontal && el && (el.kind === 'slider' || el.kind === 'dropdown' || el.kind === 'tabs')) {
			// 21-E3: a focused slider/dropdown takes Left/Right for its VALUE; Up/Down
			// still walk the ring, so a menu of sliders stays navigable.
			const dir = action === 'right' ? 1 : -1;
			if (el.kind === 'tabs') {
				// 21-E7.6: a tabs element HOLDS the index, so the ring steps the number and
				// wraps - the dropdown branch below steps through option TEXT instead.
				const options = hudOptionsOf(el.id, el);
				if (options.length) {
					const at = Math.max(0, Math.round(Number(hudValueOf(el.id, el.value ?? 0))));
					setHudValue(el.id, (at + dir + options.length) % options.length, { shared: !!el.shared });
				}
			} else if (el.kind === 'slider') {
				const min = Number(el.min ?? 0);
				const max = Number(el.max ?? 100);
				const step = Number(el.step || 1);
				const held = Number(hudValueOf(el.id, el.value ?? min));
				const next = Math.min(max, Math.max(min, held + dir * step));
				setHudValue(el.id, next, { shared: !!el.shared });
			} else {
				// 21-E7.2: the LIVE list. A node feeding the options must move the ring's idea of
				// 'the next option' with them, or a pad player cycles through a stale list.
				const options = hudOptionsOf(el.id, el);
				if (options.length) {
					const held = String(hudValueOf(el.id, el.value ?? options[0]));
					const at = Math.max(0, options.indexOf(held));
					const next = options[(at + dir + options.length) % options.length];
					setHudValue(el.id, next, { shared: !!el.shared });
				}
			}
			return;
		}
		const forward = action === 'down' || action === 'right';
		const n = focusables.length;
		focused = (focused + (forward ? 1 : n - 1)) % n;
	}

	// ---- 21-E5: the same ring, from a gamepad --------------------------------------
	// The d-pad walks and A activates, through inputRuntime's OWN channel rather than
	// synthesized KeyboardEvents. Two reasons: a synthetic event does not travel the path
	// a real one does (svelte delegates key handlers, and this one is a window-CAPTURE
	// listener that preventDefaults), so faking a press would be fragile in exactly the
	// way this repo has been bitten before; and the ring is already factored, so there is
	// nothing to gain by pretending to be a keyboard.
	//
	// B IS DELIBERATELY UNBOUND. "Back" is a screen-STACK concern and this HUD has no
	// stack yet; wiring it to "hide the screen" would strand a player whose menu is
	// showWhile-bound and therefore cannot be hidden, and Escape already owns the
	// guaranteed way out. It becomes meaningful when screens gain history.
	/** @type {Record<string, 'up'|'down'|'left'|'right'|'activate'>} */
	const PAD_RING = {
		GamepadUp: 'up',
		GamepadDown: 'down',
		GamepadLeft: 'left',
		GamepadRight: 'right',
		GamepadA: 'activate'
	};

	/** @param {'down'|'up'} kind @param {string} code */
	function onPadInput(kind, code) {
		if (kind !== 'down') return; // the ring acts on the press, like the keyboard
		const action = PAD_RING[code];
		if (!action || !$gamepadPrefs.enabled) return;
		// the same premise the keyboard needs: a visible screen with something to focus,
		// while playing. No text-entry guard and no lock check - a pad edge has no target
		// element and no pointer, and this ring is precisely what a controller player has
		// INSTEAD of a pointer, free or locked.
		if (!anyVisible || focusables.length === 0 || !playing || $shellMenu.open) return;
		// after a press A is the player's (jump); the d-pad takes the ring back
		if (!holdsKeys && action === 'activate') return;
		keysReturned = null;
		ringAction(action);
	}

	onMount(() => {
		window.addEventListener('keydown', onKeyDown, true);
		const stopPad = onInput(onPadInput);
		// a module kind's sub-button presses as `<id>-<sub>`
		const stopPress = onHudPress((id) => {
			if (anyVisible && elements.some((el) => id === el.id || id.startsWith(el.id + '-'))) returnKeys();
		});
		return () => {
			window.removeEventListener('keydown', onKeyDown, true);
			stopPad();
			stopPress();
		};
	});

	// Claim only while a screen with focusables is actually up, and release the moment it
	// is not — a claim left standing pauses editor fly for good.
	$effect(() => {
		if (!holdsKeys) return;
		claimInput('keys');
		return () => releaseInput('keys');
	});

	// keep the ring inside the list as screens change
	$effect(() => {
		if (focusables.length && focused >= focusables.length) focused = 0;
	});

	/** Split an anchor into its vertical and horizontal halves. `'center'` is a SINGLE
	 * token, so a naive split gives ['center', undefined] and the horizontal half is lost
	 * — the element then sat with `left: 50%` and no counter-translate, i.e. half its own
	 * width to the right of centre. @param {string} anchor */
	function axes(anchor) {
		if (anchor === 'center') return { v: 'middle', h: 'center' };
		const [v, h] = String(anchor ?? 'top-left').split('-');
		return { v: v || 'top', h: h || 'left' };
	}

	/** The 9-grid: an anchor picks the corner, x/y are PIXEL offsets from it. Fractions
	 * would stretch text and borders on resize. @param {any} el */
	function place(el) {
		const { v, h } = axes(el.anchor);
		// 53 (A6): a text-carrying element grows with the player's HUD text size (box and type
		// together, so the words still fit); the anchor offsets stay where the author put them
		const f = textScaled(el.kind) ? textScale : 1;
		/** @type {string[]} */
		const out = [`width: ${el.w * f}px`, `height: ${el.h * f}px`, `z-index: ${el.z}`, `--hud-text-scale: ${f}`];
		// 94 SP6: below the play chrome row when they would overlap, and never under a notch
		if (v === 'top') out.push(`top: calc(${el.y}px + var(--hud-top-shift, 0px))`);
		else if (v === 'bottom') out.push(`bottom: calc(${el.y}px + var(--hud-bottom-lift, 0px))`);
		else out.push('top: 50%', `--hud-ty: ${el.y * fitOf(el)}px`);
		if (h === 'left') out.push(`left: ${el.x}px`);
		else if (h === 'right') out.push(`right: ${el.x}px`);
		else out.push('left: 50%', `--hud-tx: ${el.x * fitOf(el)}px`);
		return out.join('; ');
	}
	const textScale = $derived(shown ? hudTextScale($accessValues.hudText) : 1);
	/** kinds with no text to grow (pictures, plots, the crosshair, a flash, module DOM) */
	const NO_TEXT = new Set(['image', 'minimap', 'crosshair', 'damageflash', 'custom']);
	/** @param {string} kind */
	function textScaled(kind) {
		return !NO_TEXT.has(kind);
	}
	/** @param {any} el */
	function centering(el) {
		const { v, h } = axes(el.anchor);
		const cx = h === 'center';
		const cy = v === 'middle';
		if (!cx && !cy) return '';
		const k = fitOf(el);
		return `transform: translate(${cx ? 'calc(-50% + var(--hud-tx, 0px))' : '0'}, ${cy ? 'calc(-50% + var(--hud-ty, 0px))' : '0'})${k < 1 ? ` scale(${k})` : ''}`;
	}
	/** fix-play-link: the fit scale of a CENTRE-anchored element (1 for every other anchor) @param {any} el */
	function fitOf(el) {
		return (el.anchor ?? 'top-left') === 'center' ? centerFit : 1;
	}

	/** 50 R1: while an AR table plays, the node lives in the AR overlay (the only DOM a phone's AR
	 *  session shows); otherwise back where svelte put it. The overlay is always mounted (App.svelte).
	 * @param {HTMLElement} node @param {boolean} on */
	function arPortal(node, on) {
		const home = node.parentNode;
		const anchor = document.createComment('ar-portal');
		home?.insertBefore(anchor, node);
		/** @param {boolean} want */
		const place = (want) => {
			const slot = want ? document.getElementById('ar-hud-slot') : null;
			if (slot && node.parentNode !== slot) slot.appendChild(node);
			else if (!slot && node.parentNode !== home && anchor.parentNode) anchor.parentNode.insertBefore(node, anchor.nextSibling);
		};
		place(on);
		return {
			/** @param {boolean} want */
			update: (want) => place(want),
			destroy() {
				anchor.remove();
				node.remove();
			}
		};
	}
</script>

<!-- 78 F14: full-screen only while playing — in Edit the line goes to the Debugger's Console -->
{#if $gameAnnouncement && bannerShown && (!$isVRMode || arPlaying) && layerAllowed}
	{#key $gameAnnouncement.id}
		<div id="game-announce" class="game-announce" role="status" aria-live="polite" style="--announce-ms: {$gameAnnouncement.ms}ms" use:arPortal={arPlaying}>
			<div class="game-announce-title" style:color={$gameAnnouncement.color}>{$gameAnnouncement.text}</div>
			{#if $gameAnnouncement.sub}<div class="game-announce-sub">{$gameAnnouncement.sub}</div>{/if}
		</div>
	{/key}
{/if}

{#if roundCard}
	<div style="display: contents" use:arPortal={arPlaying}>
		{#await roundCard then m}<m.default {screens} visible={shown && (!$isVRMode || arPlaying) && layerAllowed} />{/await}
	</div>
{/if}

{#if anyVisible || talking}
	<div id="hud-layer" class="hud-layer" style:--hud-top-shift={shown ? `max(env(safe-area-inset-top, 0px), ${topShift}px)` : '0px'} data-top-shift={topShift} style:--hud-bottom-lift={shown ? `max(env(safe-area-inset-bottom, 0px), ${bottomLift}px)` : '0px'} data-bottom-lift={bottomLift} class:hud-authoring={!shown} class:hud-inert={gameInEditor} data-authoring={!shown} data-inert={gameInEditor} use:arPortal={arPlaying}>
		{#if talking && dialogueBox}
			{#await dialogueBox then m}<m.default />{/await}
		{/if}
		{#each elements as el (el.__key + ':' + el.id)}
			<!-- 102b-hud: a Show / Hide Element node hides one element (per peer); the slot stays so
			     focus order and the box are kept, it just draws nothing and takes no press -->
			<div
				class="hud-slot"
				class:hud-hidden={$hudRuntime[el.id]?.hidden === true}
				aria-hidden={$hudRuntime[el.id]?.hidden === true ? 'true' : undefined}
				class:hud-focused={playing &&
				holdsKeys &&
				$activeInput.kind !== 'touch' &&
				isInteractiveKind(el.kind) &&
				focusables[focused % Math.max(1, focusables.length)]?.id === el.id}
				data-hud-id={el.id}
				data-hud-kind={el.kind}
				style="{place(el)}; {centering(el)}"
			>
				<HudElement element={el} runtime={$hudRuntime[el.id]} editor={gameInEditor} onpress={pressButton} />
			</div>
		{/each}
	</div>
{/if}

<style>
	/* 102b-hud: Show / Hide Element */
	.hud-slot.hud-hidden {
		display: none;
	}
	.hud-layer {
		position: fixed;
		inset: 0;
		/* NO new tier: --z-hud is the toolbar-pill band, which beats the camera PiP and
		   loses to modal/toast/menu — an approval toast must cover a game HUD. */
		z-index: var(--z-hud, 45);
		/* the viewport keeps every click; only buttons opt back in */
		pointer-events: none;
		overflow: hidden;
	}
	/* 21-E1.5: while authoring, BELOW every window and docked editor, and below the app's own floating
	   buttons: a scene's button in the toolbar's place took the press meant for the editor's Play. Still
	   above the viewport. Not a new tier: the chrome band, one step down (3: note markers are at -2). */
	.hud-authoring {
		z-index: calc(var(--z-chrome) - 3);
	}
	.hud-slot {
		position: absolute;
	}
	/* 30b: api.announce — a big centred banner over the game, never clickable, gone by
	   itself (the store clears it; the fade only dresses the exit) */
	.game-announce {
		position: fixed;
		left: 50%;
		top: 32%;
		transform: translate(-50%, -50%);
		z-index: var(--z-hud, 45);
		pointer-events: none;
		text-align: center;
		padding: 18px 40px;
		border-radius: 18px;
		background: color-mix(in srgb, var(--bg-app) 72%, transparent);
		color: var(--text);
		box-shadow: var(--shadow-window);
		animation: game-announce-in 220ms ease-out, game-announce-out 300ms ease-in calc(var(--announce-ms, 1800ms) - 300ms) forwards;
	}
	.game-announce-title {
		font-size: clamp(32px, 6vw, 72px);
		font-weight: 800;
		letter-spacing: 0.02em;
		line-height: 1.05;
		text-shadow: 0 2px 12px color-mix(in srgb, var(--bg-app) 60%, transparent);
	}
	.game-announce-sub {
		margin-top: 6px;
		font-size: clamp(14px, 2vw, 22px);
		color: var(--text-2);
	}
	@keyframes game-announce-in {
		from {
			opacity: 0;
			transform: translate(-50%, -50%) scale(0.85);
		}
	}
	@keyframes game-announce-out {
		to {
			opacity: 0;
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.game-announce {
			animation: none;
		}
	}
	/* 30 P1: a previewed GAME screen is a picture of the menu, not the menu — every click
	   goes through it to the viewport (the elements opt back INTO pointer events one by
	   one, so the override has to reach them) */
	.hud-inert :global(*) {
		pointer-events: none !important;
	}
	/* 92-dialogue: a talk opened in Interact is the player's, not a preview: it takes its clicks */
	.hud-inert :global(#dialogue-box),
	.hud-inert :global(#dialogue-box *) {
		pointer-events: auto !important;
	}
	/* the keyboard ring, so a player under pointer lock can see where they are */
	.hud-focused {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
		border-radius: 6px;
	}
	/* On a narrow screen the bottom Controls HUD owns the strip the layer would draw
	   over, so bottom-anchored elements lift above it — the --controls-inset bus. */
	@media (max-width: 640px) {
		.hud-layer {
			bottom: var(--controls-inset, 0px);
		}
	}
</style>
