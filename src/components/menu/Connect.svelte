<script lang="ts">
	import { geometry as sidebarGeometry } from '$lib/sidebars'; // 42 I2
	import { micActive, pttActive, toggleMic, speakingPeers } from '$lib/voiceChat';
	import Icon from '../ui/Icon.svelte';
	import ConnectAgentsList from './ConnectAgentsList.svelte'; // 1.93 O2: the one agent icon's list
	import { sessionPeople } from '$lib/sessionPeople'; // 1.93 B1: one count everywhere
	import { phoneShellActive } from '$lib/ui/phoneShell.js';
	import { tours } from '$lib/tours/index.js'; // 76 FW1: the copy is the first-win quest's share step
	import { SIGNALS } from '$lib/onboarding/quests.js';
	import { funnelEvent } from '$lib/onboarding/funnel.js'; // 76 FW2: …and the funnel's first share
	// 43 K3/K4: whether the pill is shown (Edit positions / Customize), and the top-row items it measures against
	import { toolbarSlots } from '$lib/toolbarSlots';
	import { peers, userdata, waitingForApproval, pendingApprovals, showToast, settingsOpen, settingsSection, connectDrawerOpen, connectDrawerTab, connectDrawerPinned, showRoomsButton, connectDocked, connectBarHeight, toastStore, toastsInDrawerOnly, touchTools, aiAssistantHidden } from '../../stores/appStore'
	import { onMount, tick, flushSync } from 'svelte';
	import { createPeer, PeerConnection } from '$lib/peerHandler.svelte';
	import { peerServerStatus, inviteServerParam } from '$lib/peerServer';
	// 27-F: the signaling link's retry state (audit H2). A chip, not a toast per attempt.
	import { signalingRetry, formatElapsed, approvalStartedAt, approvalRemaining, APPROVAL_WINDOW_MS, joinRefusal, clearJoinRefusal, HARD_PEER_CAP } from '$lib/connectionState';
	import { cancelOutboundRequest, requestConnect } from '$lib/peerApproval';
	import { sessionHost } from '$lib/connectionState';
	import { connectSlot, drawerSlot, connectBadge } from '$lib/cloudHooks';
	import { connectorState, connectorLine } from '$lib/connector/connectorStore'; // 86 B2
	// 41 G21: the status is a DOT (grey / yellow pulsing / green / red); its words ride title + aria-label
	import { connectionStatus } from '$lib/connectionStatus';
	import CloudSlot from '../CloudSlot.svelte';
	import ConnectInfoDrawer from './ConnectInfoDrawer.svelte';
	// 55 A4: the invite sheet (uir-people: opened by the pill's Invite, on Person; AI agent is its second tab)
	import InviteSheet from './InviteSheet.svelte';
	import { handleInviteHash } from '$lib/inviteLinks';
	import { inviteSheet, kindOfRow } from '$lib/inviteStore';
	import { rolesInfo } from '$lib/cloudHooks';
	import { safeStorage } from '$lib/safeStorage';
	// 44 M14: pinned to the top row (the full-width bar) or floating (the centred pill, compact when crowded)
	import { connectPinned } from '$lib/connectPin';
	// 78 PL34: the join asks for a name (a card under the pill, never a modal)
	import JoinNameAsk from './JoinNameAsk.svelte';
	import { joinNameAsk, displayName } from '$lib/guestName';

	/**
	 * 1.92.1 (owner, 4 Dec: the Connect row on an unfolded phone). EVERY layout choice of the bar in one place:
	 *  - inlineDialMin: a pinned, idle bar keeps its code field open only on a window at least this wide; narrower,
	 *    it shows Join… (the field opens on press and takes the row: the id, Invite and the status chips step aside).
	 *  - compactPillsMax: below this window width the status chips are dots/round icons (their words are the
	 *    accessible name and show on a first press; a second press does what the chip always did).
	 *  - agentIcons: the most agent icons on the bar before "+N".
	 */
	const LAYOUT = { inlineDialMin: 1024, compactPillsMax: 1180, agentIcons: 3 };
	let vw = $state(typeof window === 'undefined' ? 1280 : window.innerWidth);
	let peerIdToConnect = $state('');
	let displayid = $state('Generating...');
	let myidcap = $state();

	// CN redesign: the chevron opens ONE tabbed drawer (Info/Rooms/Toasts) via shared
	// stores. The chevron defaults to Info; the Rooms shortcut button opens it on the
	// Rooms tab. Clicking the chevron again closes it.
	function toggleInfo() {
		// the chevron toggles the body and REOPENS the last-viewed tab (connectDrawerTab
		// is retained) rather than resetting to Info.
		connectDrawerOpen.update((v) => !v);
	}
	function openRooms() {
		connectDrawerTab.set('rooms');
		connectDrawerOpen.set(true);
	}

	$effect(() => {
		myidcap = displayid === 'Generating...' ? displayid : displayid.toUpperCase();
	});

	const srv = $derived($peerServerStatus);

	// CN (roadmap #14): the pill is a small state machine. "Connected" derives from
	// the transport truth (openedPeers — $peers ticks on every open/close), NEVER
	// from $userdata.length: the roster is populated optimistically at DIAL time.
	const remoteOpen = $derived($peers ? [...$peers.openedPeers] : []);
	const pendingOut = $derived($waitingForApproval.filter((w) => w[1] === 'pending'));

	// 25-F: the host's answer, when it was no. A chip beside the idle pill for a while,
	// because the toast that also says it can be missed or routed into the drawer — and
	// "declined" and "full" call for different next moves.
	const REFUSAL_CHIP_MS = 20000;
	const refusalText = $derived(
		$joinRefusal
			? $joinRefusal.result === 'removed'
				? 'You were removed from this session' // 55 A9
				: String($joinRefusal.peerId).slice(0, 6).toUpperCase() +
					($joinRefusal.result === 'full' ? "'s session is full (" + HARD_PEER_CAP + ')' : ' declined')
			: ''
	);
	$effect(() => {
		const at = $joinRefusal?.at;
		if (!at) return;
		const t = setTimeout(() => {
			if ($joinRefusal?.at === at) clearJoinRefusal();
		}, REFUSAL_CHIP_MS);
		return () => clearTimeout(t);
	});
	// 27-E: the pill COUNTS DOWN. A request that hangs with no end is the worst of the
	// three states a dial can be in — a refusal at least finishes — so the wait is visible
	// and bounded. One 1s tick only while something is pending; the clock itself lives in
	// connectionState so the host's card age cannot disagree with it.
	let nowTick = $state(Date.now());
	$effect(() => {
		if (!pendingOut.length) return;
		const t = setInterval(() => (nowTick = Date.now()), 1000);
		return () => clearInterval(t);
	});
	const pendingLeft = $derived.by(() => {
		void nowTick;
		const id = pendingOut[0]?.[0];
		if (!id) return 0;
		const started = $approvalStartedAt[id];
		// No stamp means no clock, and a fabricated full window is worse than none: it
		// paints a confident 1:30 that never decrements, and it disagrees with the host's
		// card, which ages from the same map and would read zero. Show nothing instead.
		return started ? Math.ceil(approvalRemaining(started) / 1000) : 0;
	});
	// 55 A4: whoever can approve joins can invite — an admin on cloud builds, any peer in the OSS
	// build (no roles there: everyone edits)
	const canInvite = $derived(!$rolesInfo || !!$rolesInfo.amAdmin);
	const connState = $derived(
		remoteOpen.length > 0 ? 'connected' : pendingOut.length > 0 ? 'pending' : 'idle'
	);
	// 38 R8 (NOTES-38 #16): the retry chip reads elapsed time — a 1 s clock, only while retrying
	let retryNow = $state(Date.now());
	$effect(() => {
		if (!$signalingRetry.retrying) return;
		retryNow = Date.now();
		const t = setInterval(() => (retryNow = Date.now()), 1000);
		return () => clearInterval(t);
	});
	// the drawer is visible when open OR pinned (pinned keeps the tab bar under the pill)
	const drawerVisible = $derived($connectDrawerOpen || $connectDrawerPinned);
	// 15-B4: toasts routed drawer-only are INVISIBLE while the drawer is closed —
	// badge the chevron with the same count its Toasts tab shows (approvals ride
	// along; they turn it amber, matching .cxd-tab-badge.req).
	const hiddenToastCount = $derived(
		!$connectDrawerOpen && $toastsInDrawerOnly ? $pendingApprovals.length + $toastStore.length : 0
	);

	// --- Responsive DOCKING (roadmap follow-up) --------------------------------
	// The pill is centred at the top. On a wide screen there's room for it between
	// the logo (left) and the peers/profile chrome (right). As the viewport narrows
	// (or the pill grows — e.g. the Disconnect state), it eventually can't fit
	// without covering that chrome. We MEASURE the free centre span and, the moment
	// the pill would overlap, snap it to a full-width top bar ("docked"): the Rooms
	// shortcut hides and the corner chrome drops below the bar (via connectDocked/
	// connectBarHeight). Measuring the fixed corner anchors (whose HORIZONTAL edges
	// never move with docking) keeps the decision deterministic — no oscillation.
	let pillEl = $state<HTMLElement | null>(null);
	let docked = $state(false);
	/** 44 M14: FLOATING with no room on the top row — the pill shows its compact form (status dot + chevron) */
	let squeezed = $state(false);
	/** …and a tap on the dot shows the full bar over the row until a press elsewhere (or room returns) */
	let peek = $state(false);
	/** 1.93 O3/B10 (owner): FLOATING never becomes the full-width strip (that is what PINNED is). With no room on the
	 *  top row even for the compact form, the floating pill takes its own line UNDER the row, between the logo and
	 *  the right sidebar, and wraps there — it never runs off the screen. */
	let below = $state(false);
	let belowBox = $state({ left: 8, right: 8 });
	/** 1.93 B4: the compact form's MEASURED width per content state (the estimate is only for before its first draw) */
	const compactByKey = new Map<string, number>();
	/** 1.93 B5: the drawn pill's height (it wraps when the docked row is too narrow), for the bar height */
	let pillH = $state(0);
	/** the natural width per content state, so a squeezed pill knows what it would need without drawing it */
	const naturalByKey = new Map<string, number>();
	// last natural (undocked) width of the pill content — frozen while docked so the
	// undock threshold uses a stable value even though the bar is now full-width
	let naturalWidth = 0;
	// 42 I2: how far the pill sits off the window's centre while a full-height column is pinned
	let cxShift = $state(0);

	// 43 K3: the person can hide the pill (Edit positions' "−", Customize ▸ Connect bar). The phone shell's
	// chip is its own chrome and stays.
	const pillShown = $derived($phoneShellActive || $toolbarSlots.connect !== false);

	/** 43 K4: the top row's walls, MEASURED from what is drawn there now. The left wall is the logo — and
	 *  the row beside it (#touch-tools) while that row sits on the logo's row; the right wall is the
	 *  top-right group's left edge (#hud-tr, whatever it holds, when it draws at all — J11) else the profile
	 *  button. It used to be `#notes-toggle` alone, so hiding Scene notes moved the wall to the avatar
	 *  while the bell still stood in the way, and adding a button never moved it at all. Horizontal
	 *  edges only: docking moves this chrome DOWN, never sideways, so the decision cannot oscillate. */
	function topRowWalls(vw: number) {
		const visible = (el: Element | null) => {
			const r = el?.getBoundingClientRect();
			return r && r.width > 0 && r.height > 0 ? r : null;
		};
		// 44 M12b: a cluster MOVED off the top row is not a wall of it (only what overlaps the row's band counts)
		const onRow = (r: DOMRect | null) => (r && r.top < 60 + ($connectDocked ? $connectBarHeight : 0) ? r : null);
		const logo = visible(document.getElementById('logo-menu'));
		let left = logo ? logo.right : 56;
		const row = document.getElementById('touch-tools');
		const rowRect = onRow(visible(row));
		// stacked under the logo, the row is not on the top row at all
		if (rowRect && logo && !row!.classList.contains('tt-stacked')) left = Math.max(left, rowRect.right);
		const group = onRow(visible(document.getElementById('hud-tr')));
		const avatar = visible(document.getElementById('avatar-trigger')) ?? visible(document.getElementById('avatar-menu'));
		const right = group ? group.left : avatar ? avatar.left : vw - 240;
		return { left, right };
	}

	// 43-int: a wall that is still SLIDING (a pinned sidebar moves the corner chrome on a CSS transition)
	// is not a wall yet. Deciding mid-slide parked the pill on a wall that was about to move — over the
	// top-right group on a busy box — and flipped it to its own row for a moment on every pin/unpin. While
	// any wall (or the chrome carrying it) is in a CSS transition, keep the current layout and look again
	// next frame; decide once it has landed (capped, so a stuck transition cannot freeze the pill).
	const WALL_IDS = ['logo-menu', 'touch-tools', 'hud-tr', 'avatar-trigger'];
	let settleRaf = 0;
	let lastPlaced = '';
	let settleSince = 0;
	function wallsSliding() {
		for (const id of WALL_IDS) {
			for (let n = document.getElementById(id); n && n !== document.body; n = n.parentElement) {
				const anims = n.getAnimations?.() ?? [];
				if (anims.some((a) => a.playState === 'running' && typeof CSSTransition !== 'undefined' && a instanceof CSSTransition)) return true;
			}
		}
		return false;
	}

	function measureDock() {
		if (typeof window === 'undefined' || !pillEl) return;
		if (wallsSliding()) {
			const now = performance.now();
			if (!settleSince) settleSince = now;
			if (now - settleSince < 2000) {
				if (!settleRaf)
					settleRaf = requestAnimationFrame(() => {
						settleRaf = 0;
						measureDock();
					});
				return;
			}
		}
		settleSince = 0;
		const vw = window.innerWidth;
		const { left: leftRight, right: rightLeft } = topRowWalls(vw);
		const gap = 12;
		// only trust a fresh content-width reading while the pill is its natural size (drawn full: not docked, not
		// squeezed — a peek draws it full); 44: remembered per content state for while it is not
		const key = naturalKey();
		if (!docked && (!squeezed || peek)) {
			naturalWidth = Math.max(pillEl.scrollWidth, pillEl.offsetWidth) || naturalWidth;
			naturalByKey.set(key, naturalWidth);
		} else if (naturalByKey.has(key)) naturalWidth = naturalByKey.get(key)!;
		// 1.93 B4: the compact form drawn on the row (not wrapped below it) tells its own width
		if (squeezed && !peek && !docked && !below) compactByKey.set(key, Math.max(pillEl.scrollWidth, pillEl.offsetWidth));
		else if (squeezed) {
			// a content state never seen full: draw it full once to learn its width, then decide
			squeezed = false;
			tick().then(measureDock);
			return;
		}
		// 42 I2: a FULL-HEIGHT sidebar slides its corner's buttons inward by the column's width. Centred
		// on the window, the pill then lost the gap on that side and docked for nothing (the cloud
		// build's ~480 px pill at 1440 px) — so while a column is pinned it centres in the gap between
		// the logo and the corner buttons instead (`--cx-shift`); unpinned it stays window-centred.
		const g = $sidebarGeometry;
		const pinned = g.dockLeft > 0 || g.dockRight > 0;
		const centerX = pinned ? (leftRight + rightLeft) / 2 : vw / 2;
		cxShift = pinned ? Math.round(centerX - vw / 2) : 0;
		// a centred element fits iff its width <= twice the SMALLER side gap
		const available = 2 * Math.min(centerX - (leftRight + gap), (rightLeft - gap) - centerX);
		// 44 M14: PINNED = its own full-width row, always; FLOATING = centred while it fits, else COMPACT (dot +
		// chevron) — and its own row only when even the compact form has no room (or on a phone-width window)
		below = false;
		if (!pillShown || (placedPill && vw > 640 && !$connectPinned)) {
			// 44 M12b: hidden, or MOVED by the person (Edit positions) — a placed pill is drawn full where it was put
			docked = false;
			squeezed = false;
		} else if (vw <= 640 || $connectPinned) {
			docked = true;
			squeezed = false;
		} else if (naturalWidth <= available) {
			docked = false;
			squeezed = false;
		} else {
			// 1.93 O3: floating stays floating — compact on the row, else compact on its own line under it
			docked = false;
			squeezed = true;
			if (compactWidth() > available) {
				below = true;
				cxShift = 0;
				// between the logo / an open left column and an open right column (pinned or not)
				belowBox = { left: Math.round(Math.max(leftRight, g.freeLeft || 0) + 8), right: Math.round((g.freeRight || 0) + 8) };
			}
		}
		if (!squeezed) peek = false;
		(window as any).__connectDock = { docked, squeezed, below, peek, pinned: $connectPinned, naturalWidth, available, left: leftRight, right: rightLeft };
		// 45 N3: the pill moved — tell the row beside the logo, whose stacking is measured against the pill (and the
		// pill against the row: its class change re-measures us through the MutationObserver below). Flushed first so
		// the row reads where the pill now IS; the exchange settles in microtasks, so it is painted ONCE, at the end.
		const placedKey = `${docked}|${squeezed}|${below}|${cxShift}`;
		if (placedKey !== lastPlaced) {
			lastPlaced = placedKey;
			queueMicrotask(() => {
				flushSync();
				window.dispatchEvent(new Event('tp:connect-moved'));
			});
		}
	}

	/** 44 M12b: the pill has a place of its own (Edit positions ▸ the Connect bar's grip / Move) */
	const placedPill = $derived.by(() => {
		const c = $toolbarSlots.clusters?.connect;
		return !!c && typeof c.x === 'number' && typeof c.y === 'number';
	});
	/** 44: the compact form's width (dot + chevron + the pill's padding) — a constant, never the element's own
	 *  rect, or the measurement would feed the layout it produced */
	const COMPACT_W = 104;
	/** 1.92.1: the compact form also carries Join (idle) and the status chips: a dot, the Claude icon, the agents */
	function compactWidth() {
		const seen = compactByKey.get(naturalKey());
		if (seen) return seen;
		const icons = agentsIconShown ? 1 : 0;
		return COMPACT_W + (connState === 'idle' ? 76 : 0) + ($connectBadge ? 24 : 0) + icons * 30;
	}
	/** what the full pill's width depends on */
	function naturalKey() {
		return [connState, dialOpen, pillsCompact, agentPeers.length, !!$connectBadge, !!connectorLine($connectorState), $showRoomsButton && !!$drawerSlot, !!$connectSlot, !!$joinRefusal].join('|');
	}
	// 44 M14: the switch re-decides from the full pill (a docked bar's width says nothing about the pill's)
	$effect(() => {
		void $connectPinned;
		docked = false;
		squeezed = false;
		below = false;
		tick().then(measureDock);
	});
	/** the peek ends on a press outside the bar (or Escape) */
	function onPeekDown(e: PointerEvent) {
		if (tip && !(e.target as Element | null)?.closest?.('#connect-tip, #connect-group')) tip = null;
		if (agentsListOpen && !(e.target as Element | null)?.closest?.('#connect-agents-list, #connect-agents')) agentsListOpen = false;
		if (!peek) return;
		if ((e.target as Element | null)?.closest?.('.connect-wrap')) return;
		peek = false;
	}
	function onPeekKey(e: KeyboardEvent) {
		if (tip && e.key === 'Escape') tip = null;
		if (agentsListOpen && e.key === 'Escape') agentsListOpen = false;
		if (peek && e.key === 'Escape') peek = false;
	}

	// 43 K4: the walls change without the window or the pill changing — a button added to / removed from
	// the top-right group or the row beside the logo (Edit positions, Customize, a layout), the row
	// switched on, the group emptying. Re-measure after each, and WATCH the walls themselves (a peer
	// connecting widens the group by its trigger; the row stacks / unstacks on its own measurement).
	$effect(() => {
		void $toolbarSlots;
		void $touchTools;
		void placedPill;
		void pillShown;
		tick().then(measureDock);
		const t = setTimeout(measureDock, 160);
		if (typeof ResizeObserver === 'undefined') return () => clearTimeout(t);
		const ro = new ResizeObserver(() => measureDock());
		for (const id of WALL_IDS) {
			const el = document.getElementById(id);
			if (el) ro.observe(el);
		}
		const mo = new MutationObserver(() => measureDock());
		const tt = document.getElementById('touch-tools');
		if (tt) mo.observe(tt, { attributes: true, attributeFilter: ['class'] });
		return () => {
			clearTimeout(t);
			ro.disconnect();
			mo.disconnect();
		};
	});

	// publish docked + the bar height so the logo/profile chrome can clear it
	const TAB_STRIP_H = 32; // approx height of the drawer's tab bar
	// 38 R9: on the phone shell the bar is a SHEET behind a chip — it docks nothing and
	// pushes nothing down, so it publishes the undocked values
	const docksChrome = $derived(docked && !$phoneShellActive && pillShown);
	$effect(() => {
		connectDocked.set(docksChrome);
	});
	$effect(() => {
		const barVisible = drawerVisible; // track
		let bh = 0;
		if (docksChrome) {
			// 1.93 B5: the DRAWN height (pillH, watched below): a docked row that wraps is taller than one row
			bh = (pillH || pillEl?.offsetHeight || 46) + (barVisible ? TAB_STRIP_H : 0);
		}
		connectBarHeight.set(bh);
		// publish as a CSS var so side drawers (Inspector) can tuck right under the bar,
		// and a root class so side drawers only COVER the top-right chrome when Connect is
		// docked (chrome dropped under it) — otherwise they stay below the profile.
		if (typeof document !== 'undefined') {
			document.documentElement.style.setProperty('--connect-bottom', bh + 'px');
			document.documentElement.classList.toggle('connect-docked', docksChrome);
		}
	});

	// 42 I2: a FULL-HEIGHT sidebar moves the corner chrome inward. 45 N3: in ONE frame now (no slide), so measure
	// as soon as the DOM has it — the 260 ms wait for the old 0.2 s slide made the pill land in a second jump
	$effect(() => {
		$sidebarGeometry; // track
		tick().then(measureDock);
	});
	// 43-int: ...and where it REALLY ends. Under load the slide outlasts that 260 ms timer (a frame can take
	// 250 ms on a busy box), the timer reads the walls mid-slide, and nothing re-measures afterwards — a
	// ResizeObserver never fires for a box that only MOVES — so the pill stayed centred on the old walls,
	// over the top-right group. The slide's own end re-measures: a `left`/`right` transition on a wall or
	// on the corner chrome that carries one (.burger, .top-right-chrome).
	$effect(() => {
		const onEnd = (e: TransitionEvent) => {
			if (e.propertyName !== 'left' && e.propertyName !== 'right') return;
			const t = e.target;
			if (!(t instanceof Element)) return;
			const wall = WALL_IDS.some((id) => {
				const el = document.getElementById(id);
				return !!el && (t.contains(el) || el.contains(t));
			});
			if (wall) measureDock();
		};
		document.addEventListener('transitionend', onEnd, true);
		return () => {
			document.removeEventListener('transitionend', onEnd, true);
			if (settleRaf) cancelAnimationFrame(settleRaf);
			settleRaf = 0;
		};
	});
	// re-measure after any layout-affecting change (state, drawer, viewport)
	$effect(() => {
		connState; // track content-width changes
		drawerVisible; // track
		$showRoomsButton; // rooms button presence changes the natural width
		tick().then(measureDock);
	});
	// 1.93 B5: the pill's own height, so the bar height follows a docked row that wraps (it pushes the toolbar down)
	$effect(() => {
		const el = pillEl;
		if (!el || typeof ResizeObserver === 'undefined') return;
		pillH = el.offsetHeight;
		const ro = new ResizeObserver(() => (pillH = el.offsetHeight));
		ro.observe(el);
		return () => ro.disconnect();
	});
	onMount(() => {
		measureDock();
		const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => measureDock()) : null;
		ro?.observe(document.body);
		window.addEventListener('resize', measureDock);
		return () => {
			ro?.disconnect();
			window.removeEventListener('resize', measureDock);
		};
	});
	// who we're connected to (for the read-only pill textbox): the host we joined, else
	// "Hosting" when we're the host. pending = the peer we're dialing.
	const hostId = $derived($sessionHost ?? remoteOpen[0] ?? null);
	const hostName = $derived($userdata.find((u) => u[0] === hostId)?.[1] || '');
	const hostLabel = $derived(hostName || (hostId ? String(hostId).toUpperCase() : ''));
	const connectedText = $derived(
		$sessionHost ? 'Connected to ' + hostLabel : 'Hosting · ' + remoteOpen.length + ' peer' + (remoteOpen.length === 1 ? '' : 's')
	);

	// 1.92.1 (owner, 4 Dec): ONE connected bar. The old chip <-> full bar switch (a press on the chip, back with an
	// unlabelled <> button) is gone: nothing on the bar changes its layout. The phone shell draws its own chip.
	/** 44 M11: pinned to the top row with a sidebar open below it, the bar's bottom corner on that side is SQUARE —
	 *  a rounded one showed the viewport through the gap between the curve and the column's top edge */
	// 48 F5: …a column that REACHES UP to it. Under a pinned bar an open (unpinned) LEFT column starts below the logo's
	// row (8a73b1c7), so the logo band sits between them and a square corner there hung over the band
	const reachesBar = (col: { shown: unknown; top: number }) => !!col.shown && col.top <= $connectBarHeight + 8;
	const squareLeft = $derived(docked && !$phoneShellActive && $sidebarGeometry.wide && reachesBar($sidebarGeometry.left));
	const squareRight = $derived(docked && !$phoneShellActive && $sidebarGeometry.wide && reachesBar($sidebarGeometry.right));
	/** 44 M14: the squeezed form is drawn (not while a peek shows the full bar, never on the phone shell) */
	const squeezedView = $derived(squeezed && !peek && !$phoneShellActive);
	/** 1.93 O1/B1 (owner, 5 Dec): the agents and the people come from ONE count (sessionPeople) — the bar, the drawer
	 *  and the top-right toolbar say the same numbers. ONE agent icon stands for them all (and for Claude through this
	 *  tab); its press opens one list (ConnectAgentsList). */
	const agentPeers = $derived($sessionPeople.agents);
	const peopleCount = $derived($sessionPeople.peopleCount);
	const agentsIconShown = $derived(!!connectorLine($connectorState) || agentPeers.length > 0);
	let agentsListOpen = $state(false);
	let agentsBtn = $state<HTMLElement | null>(null);
	$effect(() => {
		if (!agentsIconShown) agentsListOpen = false;
	});
	const agentsLabel = $derived(
		($sessionPeople.agentCount === 1 ? '1 AI connected' : $sessionPeople.agentCount + ' AI connected') +
			(agentsListOpen ? ' — close the list' : ' — show who')
	);
	function toggleAgentsList() {
		tip = null;
		agentsListOpen = !agentsListOpen;
	}
	/** the status chips are dots / round icons (words when the window is wide) */
	const pillsCompact = $derived(squeezedView || $phoneShellActive || vw < LAYOUT.compactPillsMax);
	/** a compact chip's words: shown on the first press, the second press does what the chip does */
	let tip = $state<null | { key: string; text: string; run: () => void }>(null);
	let tipTimer = 0;
	function chipPress(key: string, text: string, run: () => void) {
		clearTimeout(tipTimer);
		if (!pillsCompact || tip?.key === key) {
			tip = null;
			run();
			return;
		}
		tip = { key, text, run };
		tipTimer = window.setTimeout(() => (tip = null), 6000);
	}
	function runTip() {
		const t = tip;
		tip = null;
		t?.run();
	}
	const selfSpeaking = $derived(!!$peers?.peer?.id && $speakingPeers.includes($peers.peer.id));

	function updateDisplayId(id) {
		displayid = id;
	}

	onMount(async () => {
		const id = createPeer();

		$peers = new PeerConnection(id, updateDisplayId);

		// A7: nudge users running a local/self-hosted build (not on the official
		// domain) to configure a peer server on first run — the public PeerJS cloud
		// is fine for a quick try but not recommended for real use. Shown once.
		try {
			const isLocalVersion = !/(\.io|\.app)$/i.test(location.hostname);
			const firstRun = !safeStorage.getItem('peerServerConfig');
			const seen = safeStorage.getItem('localPeerNoticeSeen');
			if (isLocalVersion && firstRun && !seen) {
				safeStorage.setItem('localPeerNoticeSeen', '1');
				showToast(
					'It looks like you are running a local build of theprototype. Configure a peer signaling server in Settings for reliable connections — the public PeerJS cloud is not recommended for real use.',
					[
						{
							label: 'Open Settings',
							action: () => {
								settingsSection.set('connection');
								settingsOpen.set(true);
							}
						}
					]
				);
			}
		} catch {
			/* localStorage unavailable — skip the notice */
		}
	});

	// dial a peer — delegates to the shared requestConnect (same path the cloud
	// plugin's "join room" uses via cloudApi.connectToPeer). ASYNC since round 31:
	// dialing with work in an unnamed scene asks first, so the promise settles when
	// the dial has been decided, not when it has completed. Nothing here waits on it.
	const connectToPeer = (peerIdToConnect) => {
		if (peerIdToConnect) void requestConnect(peerIdToConnect);
	};

	// 78 PL34: a dial that ended without a session (cancelled, refused, expired) takes its name ask with it
	// (on approval the pill passes through idle — the request row goes before the host's conn opens, which
	// took seconds on a slow box — while `sessionHost` already names the host: that is not an ended dial;
	// only an idle with no host that LASTS closes the card)
	let dialSeen = false;
	$effect(() => {
		const host = $sessionHost;
		if (connState !== 'idle') {
			dialSeen = true;
			return;
		}
		if (!dialSeen || host) return;
		const t = setTimeout(() => {
			dialSeen = false;
			joinNameAsk.set(false);
		}, 2500);
		return () => clearTimeout(t);
	});
	// uir-people (Connect B, "Invite-first pill"): idle, the pill leads with two verbs — Invite and Join… —
	// and the dial field shows only after Join…. The field takes a peer id OR a pasted invite link; a link goes
	// through the same path as one pasted into the address bar (inviteLinks.handleInviteHash: its token, its
	// server ask, its already-connected answers), an id through requestConnect as before.
	let dialOpen = $state(false);
	let dialEl: HTMLInputElement | null = $state(null);
	function openDial() {
		dialOpen = true;
		tick().then(() => dialEl?.focus());
	}
	function closeDial() {
		dialOpen = false;
		peerIdToConnect = '';
	}
	$effect(() => {
		if (connState === 'connected') dialOpen = false;
	});
	function dialSubmit() {
		const text = String(peerIdToConnect ?? '').trim();
		if (!text) return;
		const hash = text.indexOf('#');
		if (hash >= 0) {
			void handleInviteHash(text.slice(hash));
			peerIdToConnect = '';
			return;
		}
		connectToPeer(text);
	}
	/**
	 * 80a-fix4-ui O3 (owner 2026-11-20, N6 unfolded): the DOCKED bar (a full-width top row) has the room the floating
	 * pill does not, and 1.69 left half of it empty ("Ready" + a big Invite + "Join…", then nothing). Docked and idle,
	 * the bar is the 1.46 one compact row again: the dial field is OPEN, filling the row with its own Connect; the
	 * status word goes while all is well (the dot keeps it as tooltip and name; Offline / Connecting… still show);
	 * Invite steps down to a quiet button so Connect is the row's one primary. The floating pill is unchanged.
	 */
	const inlineDial = $derived(docked && !$phoneShellActive && connState === 'idle' && vw >= LAYOUT.inlineDialMin);
	const dialShown = $derived(dialOpen || inlineDial);
	/** the field took the row: a narrow window, the field open */
	const dialing = $derived(dialOpen && connState === 'idle' && vw < LAYOUT.inlineDialMin);
	/** the idle pill's one word: Ready while the peer server answers (not "Offline"), else what is wrong */
	const readyWord = $derived(
		$connectionStatus.tone === 'failed' ? 'Offline' : $connectionStatus.tone === 'connecting' ? 'Connecting…' : 'Ready'
	);
	/** the connected chip's name for the session: whose it is */
	const sessionWord = $derived($sessionHost ? (hostName || String($sessionHost).toUpperCase()) + '’s session' : 'Your session');

	// cancel OUR pending outbound request (the pill covers the single-dial case;
	// extra simultaneous dials get inline cancels in the info drawer)
	function cancelPending() {
		const target = pendingOut[0]?.[0];
		if (target) cancelOutboundRequest(target);
	}

	// REPORTED: typing an id and pressing Enter did nothing — you had to Tab to the
	// button first. Enter in the dial box IS pressing Connect, which is what every
	// single-field form in the app means by it. No disabled state to mirror: the button
	// carries none, and this whole branch only renders while the pill is idle, so the
	// one thing left to refuse is an empty box (which `connectToPeer` no-ops on anyway —
	// refusing here keeps the keypress from swallowing itself for nothing).
	// The handler rides the attribute form: keydown is DELEGATED, and the pill sits at
	// the app root with no panel chrome between it and the delegation root — verified by
	// the connect-states suite, which presses a real Enter.
	function onDialKey(e: KeyboardEvent) {
		if (e.key !== 'Enter') return;
		e.preventDefault();
		if (!String(peerIdToConnect ?? '').trim()) return;
		dialSubmit();
	}
	/** uir-people: Escape in an EMPTY field folds it back to Join… */
	function onDialEscape(e: KeyboardEvent) {
		if (e.key !== 'Escape' || String(peerIdToConnect ?? '').trim()) return;
		e.preventDefault();
		e.stopPropagation();
		closeDial();
	}

	function disconnect() {
		$peers?.leaveSession?.();
		showToast('Left the session — your local scene is kept.');
	}

	const copy = () => {
		if (displayid === 'Generating...') {
			showToast('Still connecting to the signaling server — try again in a moment.');
			return;
		}
		if (!navigator.clipboard) {
			// use old commandExec() way
		} else {
			// CN-3: pin the signaling world into the link when it differs from the
			// build default (fallback / explicit public / custom) so the joiner lands
			// on the SAME server.
			navigator.clipboard
				// a guest's link names the session host: the host decides who joins, so a joiner dialing
				// the guest would be asked again by the host anyway
				.writeText(window.location.origin + '#' + ($sessionHost ? String($sessionHost).toUpperCase() : myidcap) + inviteServerParam(srv))
				.then(function () {
					// 76 FW1: the first-win quest's last step waits for this
					// (the funnel first: the signal can end the quest, whose own event follows it)
					funnelEvent('ob_first_share');
					tours.signal(SIGNALS.copied);
				})
				.catch(function () {
					// alert("err"); // error
				});
		}
	};
</script>

{#snippet statusGroup()}
	<!-- 1.92.1 D: ONE status group — privacy (the cloud's setting badge), the people, Claude through this tab, the
	     agents. On a narrow window each is a dot or a round icon whose words are its accessible name and show on a
	     first press; ids, texts and titles are the ones the suites and the tour read. -->
	{#if $connectBadge || connState === 'connected' || connectorLine($connectorState) || agentPeers.length}
		<span class="cx-group" id="connect-group" class:cx-group-compact={pillsCompact} role="group" aria-label="Session status">
			{#if $connectBadge}
				<!-- F-5: a standing setting the host must never forget (the cloud plugin's "Public · guests join" while a
				     listed room auto-admits guests). A press opens what it names. -->
				<button
					type="button"
					id="connect-setting-badge"
					class="cx-setting-badge"
					data-testid="connect-setting-badge"
					title={$connectBadge.title || $connectBadge.text}
					aria-label={pillsCompact ? $connectBadge.text : null}
					onclick={() =>
						chipPress('badge', $connectBadge?.title || $connectBadge?.text || '', () =>
							$connectBadge?.onClick ? $connectBadge.onClick() : openRooms()
						)}
					>{#if pillsCompact}<span class="cx-pdot" aria-hidden="true"></span><span class="sr-only">{$connectBadge.text}</span
						>{:else}{$connectBadge.text}{/if}</button
				>
			{/if}
			{#if connState === 'connected' && !squeezedView}
				<!-- D: the people (you included) — a press opens the drawer, where each one is listed -->
				<button
					type="button"
					id="connect-people-count"
					class="cx-count"
					title={connectedText}
					aria-label={connectedText + '. ' + ($connectDrawerOpen ? 'Close connection drawer' : 'Open connection drawer')}
					onclick={toggleInfo}><Icon name="users" size={16} aria-hidden="true" /><span>{peopleCount}</span></button
				>
			{/if}
			{#if agentsIconShown}
				<!-- 1.93 O1 (owner): ONE round agent icon for every AI here — Claude through THIS tab (86 B2: always shown
				     while it is; ring = reconnecting) and each connected agent; a badge counts them from two up. A press
				     opens ONE list (O2): the AI assistant window's connection, then each agent with its status, Stop, Mute. -->
				<button
					type="button"
					id="connect-agents"
					class="cx-claude cx-claude-icon"
					class:cx-claude-warn={!!connectorLine($connectorState) && ($connectorState.phase !== 'connected' || $connectorState.throttled)}
					data-count={$sessionPeople.agentCount}
					aria-haspopup="dialog"
					aria-expanded={agentsListOpen}
					aria-label={agentsLabel}
					title={agentsLabel}
					bind:this={agentsBtn}
					onclick={toggleAgentsList}
					><span class="cx-claude-av" aria-hidden="true"><Icon name="bot" size={16} aria-hidden="true" /></span
					>{#if $sessionPeople.agentCount >= 2}<span class="cx-agents-n" aria-hidden="true">{$sessionPeople.agentCount}</span>{/if}{#if connectorLine($connectorState)}<span
							id="connect-claude-chip"
							class="sr-only"
							data-phase={$connectorState.phase}
							title={($connectorState.who || 'Claude') + ' uses theprototype through this tab — keep it open. Open the AI assistant to disconnect.'}
							>{connectorLine($connectorState)}</span
						>{/if}</button
				>
			{/if}
		</span>
	{/if}
{/snippet}

<!-- Top-centre connect bar. pointer-events:none on the wrapper lets its
	 transparent margin pass clicks to windows underneath (z-index 300); the pill
	 re-enables them. Narrow screens drop the bar to its own row BELOW the logo
	 (left) and the peers/profile chrome (right) instead of squeezing between them. -->
<svelte:window bind:innerWidth={vw} onpointerdown={onPeekDown} onkeydown={onPeekKey} />
<div class="connect-wrap" data-key-scope="keep" class:docked class:squeezed={squeezedView} class:cx-narrow={squeezedView && !docked} class:cx-below={below && !docked} class:peek class:body-open={$connectDrawerOpen} class:cx-lift={!!tip} class:cx-hidden={!pillShown} style:--cx-shift="{cxShift}px" style:--cx-below-l="{belowBox.left}px" style:--cx-below-r="{belowBox.right}px">
	<!-- 38 R8: one glass bar (styles/hud.css) — your invite id as a mono chip, the dial field
	     with ONE primary button, status as a Badge, icon buttons for the rest. Every id,
	     testid, placeholder and button name the suites and the tour read is unchanged. -->
	<div class="connect-pill tp-ui hud-glass" class:drawer-open={drawerVisible && !(squeezedView && !docked)} class:docked class:cx-dialing={dialing} class:squeezed={squeezedView} class:sq-left={squareLeft} class:sq-right={squareRight} bind:this={pillEl} role="group" data-state={connState}>
		{#if squeezedView}
			<!-- 44 M14: floating with no room on the top row — the compact form (the phone chip's dot + the
			     chevron). The dot shows the full bar over the row; it expands by itself when room returns.
			     1.92.1: Join… stays (it opens the full bar with the field), and so do the status chips -->
			<button
				type="button"
				id="connect-squeeze-dot"
				class="cx-chip cx-squeeze"
				title={$connectionStatus.words + ' — tap for the full bar'}
				aria-label={$connectionStatus.words + '. Show the full connection bar'}
				aria-expanded="false"
				data-tone={$connectionStatus.tone}
				onclick={() => (peek = true)}
			>
				<span class="cx-dot cx-status-dot" data-tone={$connectionStatus.tone} aria-hidden="true"></span>
			</button>
			{#if connState === 'idle'}
				<button
					type="button"
					id="connect-join"
					class="cx-join"
					title="Join somebody's session — paste their invite link or type their peer id"
					onclick={() => {
						peek = true;
						openDial();
					}}><Icon name="log-in" size={16} aria-hidden="true" /><span>Join…</span></button
				>
			{/if}
			{@render statusGroup()}
		{:else}
		<!-- 41 G21: the connection status as a dot — grey idle, yellow pulsing while connecting or
			 reconnecting, green connected, red when the peer server cannot be reached. The words
			 (with the retry's elapsed time) are its tooltip and accessible name; no toast says them. -->
		<span
			id="connect-status"
			class="cx-status-dot"
			role="img"
			data-tone={$connectionStatus.tone}
			data-testid="connect-status"
			title={(connState === 'connected' ? sessionWord + ' · ' : '') + $connectionStatus.words + ($signalingRetry.retrying ? ' (' + formatElapsed(retryNow - ($signalingRetry.since ?? retryNow)) + ')' : '')}
			aria-label={$connectionStatus.words}
		></span>
		{#if connState === 'idle' && !dialOpen && !(inlineDial && readyWord === 'Ready')}
			<!-- uir-people (Connect B): the status in one word, beside its dot (O3: the docked row shows it only when
			     something is wrong) -->
			<span class="cx-ready" id="connect-ready" data-tone={$connectionStatus.tone}>{readyWord}</span>
		{/if}
		<!-- your invite id (click to copy the share link) — the FIRST button in the pill -->
		<button type="button" class="cx-id" onclick={copy} title={$sessionHost ? "Copy the session's invite link (it names the host)" : 'Copy your invite link'}
			><span class="cx-id-text">{myidcap}</span><Icon name="copy" size={16} aria-hidden="true" /></button
		>
		{#if canInvite}
			<!-- uir-people (Connect B, F4): ONE Invite button, the pill's lead verb. The sheet opens on Person; the
			     AI agent tab is inside it (was the robot "Request AI", 55 A4). -->
			<button
				type="button"
				id="connect-invite"
				class="cx-invite"
				class:cx-invite-quiet={inlineDial}
				class:on={!!$inviteSheet}
				title="Invite a person or an AI agent — a link that joins without an approval card"
				aria-label="Invite a person or an AI agent"
				aria-expanded={!!$inviteSheet}
				onclick={() => inviteSheet.set($inviteSheet ? null : 'person')}
			><Icon name="user-plus" size={16} aria-hidden="true" /><span>Invite</span></button>
		{/if}
		{#if connState === 'idle' && !dialShown}
			<button
				type="button"
				id="connect-join"
				class="cx-join"
				title="Join somebody's session — paste their invite link or type their peer id"
				onclick={openDial}><Icon name="log-in" size={16} aria-hidden="true" /><span>Join…</span></button
			>
		{/if}
		<span class="hud-sep"></span>

		{#if connState === 'connected'}
			<!-- 1.92.1: connected, the ONE bar: the session's name rides the dot's tooltip (no "Your session" words),
			     the people count and the agents are in the status group, then the mic and Disconnect -->
			<span class="sr-only" id="connect-session-name">{sessionWord}</span>
			<button
				type="button"
				class="hud-cell cx-mic"
				class:on={$micActive || $pttActive}
				class:speaking={selfSpeaking}
				title={$micActive ? 'Microphone on — click to mute' : 'Microphone off — click to talk, or hold V for push-to-talk'}
				aria-label={$micActive ? 'Mute microphone' : 'Unmute microphone'}
				onclick={() => toggleMic()}
			>
				{#if $micActive || $pttActive}<Icon name="mic" size={20} aria-hidden="true" />{:else}<Icon name="mic-off" size={20} aria-hidden="true" />{/if}
			</button>
			<button
				type="button"
				id="disconnect-button"
				class="cx-btn cx-btn-leave cx-leave-solo"
				onclick={disconnect}
				title="Leave the session (your local scene is kept)">Disconnect</button
			>
		{:else if connState === 'pending'}
			<!-- pending: the same disabled field for a stable width + Cancel -->
			<div class="cx-connect">
				<input
					type="text"
					disabled
					title="Waiting for approval — the request ends by itself if they do not answer"
					class="cx-input"
					value={'Requesting ' +
						String(pendingOut[0]?.[0] ?? peerIdToConnect ?? '').toUpperCase() +
						(pendingLeft > 0 ? ' · ' + Math.floor(pendingLeft / 60) + ':' + String(pendingLeft % 60).padStart(2, '0') : '')}
				/>
				<button
					type="button"
					id="cancel-request-button"
					class="cx-btn cx-btn-quiet"
					onclick={cancelPending}
					title="Cancel the connection request">Cancel</button
				>
			</div>
		{:else if dialShown}
			<!-- idle: dial a peer — the field shrinks (down to cx-input's min-width) so the
				 Connect button stays visible when the row is tight. autocomplete off + a
				 non-loginish name: Chrome's password manager autofilled Settings keys here -->
			<div class="cx-connect">
				<!-- uir-people (F3): the placeholder is kept (every two-peer suite reads it); the field also takes
				     a pasted invite link, which its title and accessible name say -->
				<input
					type="text"
					name="peer-id"
					autocomplete="off"
					placeholder="Enter peer ID to connect"
					aria-label="Peer id or invite link"
					title="A peer id, or paste an invite link"
					class="cx-input"
					bind:this={dialEl}
					bind:value={peerIdToConnect}
					onkeydown={(e) => { onDialEscape(e); onDialKey(e); }}
				/>
				<button type="button" class="cx-btn cx-btn-primary" onclick={dialSubmit}>Connect</button>
				{#if !inlineDial}
					<button type="button" id="connect-join-close" class="cx-btn cx-btn-quiet cx-join-close" title="Close (Esc)" aria-label="Close the join field" onclick={closeDial}
						><Icon name="x" size={16} aria-hidden="true" /></button
					>
				{/if}
			</div>
		{/if}

		{/if}

		{#if $joinRefusal && connState === 'idle' && !squeezedView}
			<!-- 25-F: declined, or full — told apart, and dismissable -->
			<button
				id="connect-refusal-chip"
				class="cx-refused"
				data-result={$joinRefusal.result}
				data-testid="connect-refusal-chip"
				title="Dismiss"
				onclick={clearJoinRefusal}>{refusalText} ✕</button
			>
		{/if}

		{#if !squeezedView}{@render statusGroup()}{/if}

		<!-- Rooms shortcut → opens the drawer on its Rooms tab. Shown only when the cloud
			 plugin provides room content ($drawerSlot) and Settings ▸ Show Rooms button is on. -->
		{#if $drawerSlot && $showRoomsButton && !squeezedView}
			<button
				id="connect-rooms-button"
				class="hud-cell cx-rooms"
				class:on={$connectDrawerOpen && $connectDrawerTab === 'rooms'}
				data-testid="connect-rooms-button"
				title="Browse public rooms"
				aria-label="Browse public rooms"
				onclick={openRooms}
			><Icon name="globe" size={20} aria-hidden="true" /></button>
		{/if}

		<!-- connection/server info disclosure — a chevron that turns on open; the drawer
			 hangs flush under the pill. Present in every state; the warn dot surfaces a
			 signaling fallback without a permanent label. -->
		<button
			id="connect-info-button"
			class="hud-cell cx-toggle"
			class:open={$connectDrawerOpen}
			data-testid="connect-info-button"
			title={$connectDrawerOpen ? 'Close drawer' : 'Open drawer'}
			aria-label={$connectDrawerOpen ? 'Close connection drawer' : 'Open connection drawer'}
			aria-expanded={$connectDrawerOpen}
			onclick={toggleInfo}
		>
			<Icon name="chevron-down" size={20} class="cx-chevron" aria-hidden="true" />
			<!-- 15-B4: with toasts routed drawer-only, a CLOSED drawer hid them — surface the
				 same count the Toasts tab shows -->
			{#if hiddenToastCount > 0}
				<span class="hud-count cx-toast-badge" class:req={$pendingApprovals.length > 0} data-testid="connect-toast-badge"
					>{hiddenToastCount > 9 ? '9+' : hiddenToastCount}</span
				>
			{/if}
			{#if srv?.didFallback}
				<span class="cx-info-warn" data-testid="connect-info-warn" title="Self-hosted server unreachable — on the public cloud"></span>
			{/if}
		</button>

		<!-- open-core (M1d): cloud plugin mount point. Empty in the OSS build. -->
		{#if $connectSlot && !squeezedView}
			<span class="hud-sep"></span>
			<CloudSlot mount={$connectSlot} />
		{/if}
	</div>

	{#if tip}
		<!-- 1.92.1: a compact chip's words; a press does what the chip does -->
		<button type="button" id="connect-tip" class="cx-tip tp-ui hud-glass" onclick={runTip}>{tip.text}</button>
	{/if}
	{#if drawerVisible}
		<ConnectInfoDrawer onClose={() => connectDrawerOpen.set(false)} />
	{:else if $joinNameAsk && connState !== 'idle'}
		<JoinNameAsk />
	{/if}
</div>
{#if agentsListOpen && agentsIconShown}
	<ConnectAgentsList anchor={agentsBtn} onclose={() => (agentsListOpen = false)} />
{/if}
{#if $inviteSheet}
	<InviteSheet />
{/if}

<style>
	/* 103 H15: on the HUD grid's top row (styles/hud.css) — the logo's inset, the row's one height */
	.connect-wrap {
		position: fixed;
		top: var(--hud-inset);
		/* 42 I2: centred in the gap between the corner chrome while a full-height column is pinned
		   (measureDock; 0 = the window's centre) */
		left: calc(50% + var(--cx-shift, 0px));
		/* 45 N3: no slide when a sidebar re-centres it — the top clusters move in one frame */
		transform: translateX(-50%);
		z-index: var(--z-chrome-top);
		pointer-events: none;
		max-width: 100vw;
		/* 1.93 B4/B10: as wide as the pill — a fixed box at left 50% shrank to the room right of its left edge and
		   clamped the pill, whose icons then drew outside its background */
		width: max-content;
	}
	/* 1.93 O3/B10: no room on the top row even compact — its own line under the row, never off the screen */
	.connect-wrap.cx-below {
		top: calc(var(--hud-inset) + var(--hud-row-h) + 6px);
		left: var(--cx-below-l);
		right: var(--cx-below-r);
		width: auto;
		transform: none;
		display: flex;
		justify-content: center;
	}
	.connect-wrap.cx-below .connect-pill {
		max-width: 100%;
		flex-wrap: wrap;
		height: auto;
		min-height: var(--hud-row-h);
	}
	/* 44 M12b / 45 N1: a pill the person PLACED (Edit positions, or Move from its menu) is drawn where Controls'
	   layoutClusters put it. Here, not in hud.css: that file is a LAYERED import and the unlayered rule above won. */
	:global(:root.cl-connect-placed) .connect-wrap:not(.docked) {
		left: var(--cl-connect-x);
		top: var(--cl-connect-y);
		right: auto;
		transform: none;
	}
	/* when the drawer BODY is open, lift the whole pill+drawer above the corner chrome
	   (logo/profile/notifications/notes all sit at or below --z-menu) */
	.connect-wrap.body-open,
	/* 1.93 B3: a compact chip's words sit above the top-right toolbar (same z, later in the DOM) while they show */
	.connect-wrap.cx-lift {
		z-index: calc(var(--z-popover) + 5);
	}
	/* 38 R8: the bar (hud-glass gives the surface, border, shadow, blur) */
	.connect-pill {
		pointer-events: auto;
		display: inline-flex;
		align-items: center;
		gap: 6px;
		box-sizing: border-box;
		height: var(--hud-row-h);
		border-radius: var(--hud-radius);
		padding: 0 5px 0 6px;
		white-space: nowrap;
		/* 1.93 B4: never clamped below its content (measureDock squeezes it, or moves it under the row, instead) */
		max-width: calc(100vw - 16px);
	}
	/* while the tabbed drawer is open, square the pill's BOTTOM corners and drop its
	   bottom border so the drawer (hanging flush below) reads as one surface */
	.connect-pill.drawer-open {
		border-bottom-left-radius: 0;
		border-bottom-right-radius: 0;
		border-bottom-color: transparent;
	}
	/* your invite id: mono, copy on click */
	.cx-id {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		flex: 0 0 auto;
		height: var(--control-h-sm);
		padding: 0 8px 0 10px;
		border: 0;
		border-radius: var(--radius-button);
		background: transparent;
		color: var(--text-faint);
		cursor: pointer;
	}
	.cx-id:hover {
		background: var(--surface-hover);
		color: var(--text-2);
	}
	.cx-id-text {
		font: 500 0.78rem var(--font-ui-mono);
		color: var(--text);
		letter-spacing: 0.02em;
	}
	/* uir-people (Connect B): the idle word, and the two verbs that lead the pill */
	.cx-ready {
		flex: 0 0 auto;
		font-size: var(--fs-desc);
		color: var(--text-2);
		padding-right: 2px;
	}
	.cx-ready[data-tone='failed'] {
		color: var(--ink-bad);
	}
	.cx-invite,
	.cx-join {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		flex: 0 0 auto;
		height: var(--control-h-sm);
		padding: 0 10px;
		border-radius: var(--radius-button);
		font-size: var(--fs-desc);
		font-weight: 600;
		cursor: pointer;
		white-space: nowrap;
	}
	.cx-invite {
		border: 1px solid var(--accent-fill);
		background: var(--accent-fill);
		color: var(--on-accent);
	}
	.cx-invite:hover,
	.cx-invite.on {
		filter: brightness(1.1);
	}
	/* O3: the docked row's Invite is quiet (the field's Connect is the row's primary) */
	.cx-invite.cx-invite-quiet {
		border-color: var(--border-input);
		background: var(--surface-inset);
		color: var(--text);
	}
	.cx-invite.cx-invite-quiet:hover,
	.cx-invite.cx-invite-quiet.on {
		filter: none;
		background: var(--surface-hover);
	}
	.cx-join {
		border: 1px solid var(--border-input);
		background: var(--surface-inset);
		color: var(--text);
	}
	.cx-join:hover {
		background: var(--surface-hover);
	}
	.cx-invite:focus-visible,
	.cx-join:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 1px;
	}
	.cx-join-close {
		display: inline-flex;
		align-items: center;
		padding: 0 8px;
	}
	/* the dial field + its one button, joined */
	.cx-connect {
		display: inline-flex;
		align-items: stretch;
		min-width: 0; /* the group shrinks so its field can */
		height: var(--control-h-sm);
		border: 1px solid var(--border-input);
		border-radius: var(--radius-button);
		background: var(--surface-inset);
		overflow: hidden;
	}
	.cx-connect:focus-within {
		border-color: var(--accent);
	}
	.cx-input {
		width: 12rem;
		min-width: 2.5rem;
		height: 100%;
		padding: 0 10px;
		border: 0;
		outline: none;
		background: transparent;
		color: var(--text);
		font-size: var(--fs-desc);
	}
	.cx-input::placeholder {
		color: var(--text-faint);
	}
	.cx-input:disabled {
		color: var(--text-muted);
	}
	.cx-btn {
		flex: 0 0 auto;
		padding: 0 12px;
		border: 0;
		font-size: var(--fs-desc);
		font-weight: 600;
		cursor: pointer;
		white-space: nowrap;
	}
	.cx-btn-primary {
		background: var(--accent-fill);
		color: var(--on-accent);
	}
	.cx-btn-primary:hover {
		filter: brightness(1.1);
	}
	/* leaving keeps your scene: a soft action in the warn ink, not a destructive red fill */
	.cx-btn-leave {
		background: transparent;
		border-left: 1px solid var(--border-input);
		color: var(--warn-text);
	}
	.cx-btn-quiet {
		background: transparent;
		border-left: 1px solid var(--border-input);
		color: var(--text-2);
	}
	/* 1.92.1: connected, Disconnect stands on its own (no field beside it) */
	.cx-btn-leave.cx-leave-solo {
		align-self: center;
		height: 28px;
		border: 1px solid var(--border-input);
		border-radius: var(--radius-pill);
	}
	.cx-btn-leave:hover,
	.cx-btn-quiet:hover {
		background: var(--surface-hover);
	}
	.cx-btn:focus-visible,
	.cx-id:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: -2px;
	}
	/* 25-F: the refusal answer, dismissable — a status pill in the theme's state inks */
	.cx-refused {
		flex: 0 0 auto;
		display: inline-flex;
		align-items: center;
		height: 20px;
		padding: 0 8px;
		border: 0;
		border-radius: var(--radius-pill);
		font-size: var(--fs-badge);
		font-weight: 600;
		color: var(--ink-bad);
		background: color-mix(in srgb, var(--ink-bad) 16%, transparent);
		cursor: pointer;
	}
	.cx-setting-badge {
		flex: 0 0 auto;
		display: inline-flex;
		align-items: center;
		height: 20px;
		padding: 0 8px;
		border: 0;
		border-radius: var(--radius-pill);
		font-size: var(--fs-badge);
		font-weight: 600;
		white-space: nowrap;
		color: var(--ink-warn);
		background: color-mix(in srgb, var(--ink-warn) 16%, transparent);
		cursor: pointer;
	}
	.cx-refused[data-result='full'] {
		color: var(--ink-warn);
		background: color-mix(in srgb, var(--ink-warn) 16%, transparent);
	}
	.cx-toggle :global(.cx-chevron) {
		transition: transform 0.2s ease;
	}
	.cx-toggle.open :global(.cx-chevron) {
		transform: rotate(180deg);
	}
	/* B4: the count of toasts the closed drawer holds; a pending approval reads warn */
	.cx-toast-badge {
		top: -4px;
		right: auto;
		left: -4px;
	}
	.cx-toast-badge.req {
		background: var(--ink-warn);
		color: var(--bg-app);
	}
	.cx-info-warn {
		position: absolute;
		top: 2px;
		right: 2px;
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--ink-warn);
		box-shadow: 0 0 0 2px var(--surface-1);
	}
	/* Connect stays centred while it fits between the logo (left) and the peers/profile
	   chrome (right). The moment the centred pill would COVER that chrome, Connect.svelte
	   flips to DOCKED (measured in script): a full-width bar stuck to the top edge — the
	   field flexes to fill, the buttons stay visible, the Rooms shortcut hides, and the
	   corner chrome drops below the bar (Sidebar/Users read connectDocked/BarHeight). */
	/* 44 M14: the compact form — dot + chevron; its drawer keeps a readable width (centred under it) */
	.connect-pill.squeezed {
		gap: 2px;
		padding: 0 4px;
	}
	.cx-squeeze {
		padding: 0 10px;
	}
	/* 78 PL35 (C1): the connected CHIP is narrow too — its drawer used to span the chip and cut every row
	   ("connectec", "self-hoste"). A narrow pill's drawer is its own card at a readable width, centred
	   under it, exactly like the squeezed form's. */
	.connect-wrap.cx-narrow :global(.cxd-panel) {
		left: 50%;
		right: auto;
		width: min(420px, calc(100vw - 16px));
		margin-left: calc(min(420px, calc(100vw - 16px)) / -2);
		border-top: 1px solid var(--border);
		border-radius: var(--radius-window);
		margin-top: 4px;
	}
	/* the peek: the full bar over the row's chrome, until a press elsewhere */
	.connect-wrap.peek {
		z-index: calc(var(--z-popover) + 5);
	}
	/* 1.92.1: the peek covers the row's chrome anyway — it may take the window's width, so a field opened from the
	   compact form's Join… shows whole with its Connect and close */
	.connect-wrap.peek .connect-pill {
		max-width: calc(100vw - 16px);
	}
	/* 43 K3: hidden from Edit positions / Customize — it takes no room and docks nothing */
	.connect-wrap.cx-hidden {
		display: none;
	}
	.connect-wrap.docked {
		top: 0;
		left: 0;
		width: auto;
		transition: none;
		right: 0;
		transform: none;
		max-width: none;
	}
	.connect-pill.docked {
		width: 100%;
		max-width: none;
		/* 1.93 B5: a row too narrow for its content wraps and grows (the bar height follows it), never spills over
		   the toolbar under it */
		height: auto;
		min-height: var(--hud-row-h);
		flex-wrap: wrap;
		border-radius: 0 0 var(--radius-window) var(--radius-window);
		border-top: 0;
		white-space: normal;
	}
	.connect-pill.docked.sq-left {
		border-bottom-left-radius: 0;
	}
	.connect-pill.docked.sq-right {
		border-bottom-right-radius: 0;
	}
	.connect-pill.docked.drawer-open {
		border-bottom-left-radius: 0;
		border-bottom-right-radius: 0;
	}
	.connect-pill.docked .cx-connect {
		flex: 1 1 auto;
	}
	/* the Rooms shortcut hides in the tight docked bar (the drawer's Rooms tab has it) */
	.connect-pill.docked .cx-rooms {
		display: none;
	}
	.connect-pill.docked .cx-input {
		width: auto;
		flex: 1 1 auto;
		min-width: 0;
	}
	/* touch: the field and its button reach the touch height too */
	@media (pointer: coarse) {
		.cx-connect,
		.cx-invite,
		.cx-join,
		.cx-id {
			height: 44px;
		}
		.cx-input {
			font-size: 16px; /* no iOS zoom */
		}
	}
	/* NOTES-38 #10: the connected chip */
	.cx-chip {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		height: var(--control-h-sm);
		padding: 0 8px 0 10px;
		border: 0;
		border-radius: var(--radius-button);
		background: transparent;
		color: var(--text);
		font-size: var(--fs-desc);
		font-weight: 500;
		cursor: pointer;
		min-width: 0;
	}
	.cx-chip:hover {
		background: var(--surface-hover);
	}
	.cx-chip:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: -2px;
	}
	.cx-dot {
		flex: 0 0 auto;
	}
	/* NOTES-38 #12: speaking = a soft pulsing ring in --speaking, never --live (the avatars' own ring is
	   PeerAvatar's, 78 PL33) */
	.cx-mic.speaking {
		box-shadow: 0 0 0 2px var(--surface-1), 0 0 0 4px var(--speaking);
		animation: cx-speak 1.4s ease-in-out infinite;
	}
	@keyframes cx-speak {
		50% {
			box-shadow: 0 0 0 2px var(--surface-1), 0 0 0 4px color-mix(in srgb, var(--speaking) 35%, transparent);
		}
	}
	@media (prefers-reduced-motion: reduce) {
		.cx-mic.speaking {
			animation: none;
		}
	}
	/* 1.92.1 D: the status group — the badge, the people count, Claude, the agents, side by side */
	.cx-group {
		flex: 0 0 auto;
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	.cx-group-compact {
		gap: 2px;
		padding: 0 2px;
	}
	.cx-group-compact .cx-setting-badge {
		width: 28px;
		height: 28px;
		padding: 0;
		justify-content: center;
		background: transparent;
	}
	.cx-pdot {
		width: 12px;
		height: 12px;
		border-radius: 50%;
		background: var(--ink-warn);
	}
	.cx-count {
		display: inline-flex;
		align-items: center;
		gap: 3px;
		height: 28px;
		padding: 0 6px;
		border: 0;
		border-radius: var(--radius-pill);
		background: transparent;
		color: var(--text-2);
		font-size: var(--fs-badge);
		font-variant-numeric: tabular-nums;
		cursor: pointer;
	}
	.cx-count:hover,
	.cx-agent:hover {
		background: var(--surface-hover);
	}
	.cx-agent {
		display: inline-grid;
		place-items: center;
		width: 28px;
		height: 28px;
		padding: 0;
		border: 0;
		border-radius: 50%;
		background: transparent;
		cursor: pointer;
	}
	.cx-agent-more {
		width: auto;
		min-width: 28px;
		padding: 0 4px;
		border-radius: var(--radius-pill);
		color: var(--text-2);
		font-size: var(--fs-badge);
		font-variant-numeric: tabular-nums;
	}
	.cx-count:focus-visible,
	.cx-agent:focus-visible,
	.cx-tip:focus-visible {
		outline: var(--focus-ring-width) solid var(--focus-ring);
		outline-offset: var(--focus-ring-offset);
	}
	/* narrow: Claude through this tab is the round agent icon (a ring in the agent ink), a ring when reconnecting */
	.cx-claude.cx-claude-icon {
		width: 28px;
		height: 28px;
		margin: 0;
		padding: 0;
		justify-content: center;
		border: 0;
		background: transparent;
	}
	.cx-claude-av {
		display: inline-grid;
		place-items: center;
		width: 24px;
		height: 24px;
		border-radius: 50%;
		color: var(--ink-good);
		box-shadow: inset 0 0 0 2px var(--ink-good);
	}
	/* 1.93 O1: the one agent icon's count (two AIs and up) */
	#connect-agents {
		position: relative;
	}
	.cx-agents-n {
		position: absolute;
		top: -3px;
		right: -5px;
		min-width: 15px;
		height: 15px;
		padding: 0 3px;
		box-sizing: border-box;
		border-radius: var(--radius-pill, 999px);
		background: var(--surface-2);
		box-shadow: inset 0 0 0 1px var(--border);
		color: var(--text);
		font-size: var(--fs-badge);
		line-height: 15px;
		font-variant-numeric: tabular-nums;
		text-align: center;
	}
	.cx-claude-warn .cx-claude-av {
		color: var(--ink-warn);
		box-shadow: inset 0 0 0 2px var(--ink-warn);
	}
	/* a compact chip's words, under the bar's right end */
	.cx-tip {
		position: absolute;
		top: calc(100% + 6px);
		right: 0;
		max-width: min(320px, calc(100vw - 16px));
		padding: 8px 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius-window);
		color: var(--text);
		font-size: var(--fs-desc);
		text-align: left;
		pointer-events: auto;
		cursor: pointer;
		z-index: 3;
	}
	/* 1.92.1 A: the field took a narrow row — the id, Invite and the status step aside until it closes, so its
	   placeholder shows whole */
	.connect-pill.cx-dialing .cx-id,
	.connect-pill.cx-dialing .cx-invite,
	.connect-pill.cx-dialing .cx-ready,
	.connect-pill.cx-dialing .cx-group,
	.connect-pill.cx-dialing .cx-rooms,
	.connect-pill.cx-dialing .cx-refused,
	.connect-pill.cx-dialing .hud-sep {
		display: none;
	}
	.connect-pill.cx-dialing .cx-connect {
		flex: 1 1 auto;
	}
	.connect-pill.cx-dialing .cx-input {
		flex: 1 1 auto;
		min-width: calc(24ch + 12px);
		padding: 0 6px;
	}
	.connect-pill.cx-dialing .cx-btn,
	.connect-pill.cx-dialing .cx-join-close {
		padding: 0 8px;
	}
	/* 86 B2: the Claude connector chip — the setting-badge's shape, a status dot in front */
	.cx-claude {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		align-self: center;
		margin: 0 4px;
		padding: 2px 8px;
		border: 1px solid var(--border);
		border-radius: var(--radius-pill, 999px);
		background: var(--surface-2);
		color: var(--text);
		font-size: var(--fs-badge);
		white-space: nowrap;
		cursor: pointer;
	}
	.cx-claude:hover {
		background: var(--surface-hover);
	}
	.cx-claude:focus-visible {
		outline: var(--focus-ring-width) solid var(--focus-ring);
		outline-offset: var(--focus-ring-offset);
	}
	.cx-claude-dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		background: var(--ink-good);
	}
	.cx-claude-warn .cx-claude-dot {
		background: transparent;
		border: 2px solid var(--ink-warn);
	}
</style>
