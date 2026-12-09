<script lang="ts">
	import { backClose } from '$lib/backStack.js'; // phone-polish: Android Back closes it
	import { cameraPreviews, joinPeerPreview, previewLabel } from '$lib/cameraPreview';
	import Icon from '../ui/Icon.svelte';
	import { sessionPeople } from '$lib/sessionPeople'; // 1.93 B1: the one count of who is here
	import PeerAvatar from '../ui/PeerAvatar.svelte'; // 78 PL33: one avatar everywhere
	import { roving, SEG_ROW } from '$lib/keyboardNav'; // 53 A3: the top-right group is one tab stop; mac-keyboard-path-2: the Peers view pair too
	import * as THREE from 'three';
	import { onMount, untrack, tick } from 'svelte';
	import { fade } from 'svelte/transition';
	import { motionMs } from '$lib/motion'; // 53 A5: instant under reduced motion
	import { sineIn } from 'svelte/easing';
	import ModalDialog from '../ui/ModalDialog.svelte';
	import NavRow from '../ui/NavRow.svelte';
	import SheetGrip from '../ui/SheetGrip.svelte';
	import { readSheetH, saveSheetH } from '$lib/ui/sheetDrag.js';
	import { phoneShellActive } from '$lib/ui/phoneShell.js';
	import UiButton from '../ui/Button.svelte';
	import { minimalScroll } from '$lib/ui/minimalScroll.js';
	import {
		chatHidden,
		specatorMode,
		username,
		userdata,
		peers,
		hidePanels,
		characterModalOpen,
		profileSettingsOpen,
		profileMenuRequest,
		notesDrawerOpen,
		cloudIdentity,
		connectDocked,
		connectBarHeight,
		peersPanelOpen,
		peerListFocus,
		showToast,
		agentTools
	} from '../../stores/appStore.js';
	import { isViewer } from '$lib/objectPermissions';
	import WindowChrome from '../ui/WindowChrome.svelte';
	// 55 A4/A7: agent rows (robot + "AI") and the active invites with Revoke / Revoke all
	import { invites, listInvites, revokeInvite, revokeAllInvites, inviteSheet, kindOfRow, myKind } from '$lib/inviteStore';
	import { inviteShortId } from '$lib/inviteCore';
	// 78 PL34: nobody is "Peer" — a nameless person is "Guest N" (the host 1, joiners from 2)
	import { displayName, nextGuestName, guestClash } from '$lib/guestName';
	import { globalScene, globalCamera, camSave, peerHands, isLocked, objectsGroup, sceneRevision } from '../../stores/sceneStore.js';
	// 21-F3: who is in play mode, and who may end the round
	import { peerPlayModes, resetAllowed, requestResetGame } from '$lib/gamePresence';
	// P2b: WHICH SCENE each peer is standing in. Reported as "if a peer opens another
	// scene, peers would not see where he is" — the roster said present and nothing
	// said where. Our own row reads `currentLevel` directly; peers read the map.
	// R22 round 30 B2: `roomsOfSession` is the DERIVED grouping the Rooms view renders —
	// a session is the mesh, a scene is the tag, a room is who is standing in one.
	// R22 round 36 (rooms): `UNNAMED_ROOM` is the answer for a peer standing in the
	// session's world — a place with no name, so the row offers Join rather than Go to.
	// `roomOf`/`roomCtx` are the SAME pure resolver the gates use, which is what keeps the
	// untitled bucket below (which this component builds itself) from disagreeing with
	// `roomsOfSession` about where a quiet peer is standing.
	import { peerScenes, elsewhereThan, roomsOfSession, UNNAMED_ROOM, roomOf, roomCtx } from '$lib/peerScenes';
	// travel, for "Go to": by HASH when the row carries one (the exact world they are
	// looking at), by NAME as the fallback.
	import { currentLevel } from '$lib/levels';
	// …behind the same unsaved-changes guard the Explorer's own open goes through. One
	// copy, two callers — a guard with two copies is a guard with one bug. R22 round 35
	// moved the whole Go-to body in there, because the grant toast needs the same path.
	import { travelToPeerScene } from '$lib/sceneOpenGuard';
	// R22 round 35: a peer editing a scene of its own — nothing to watch and nowhere to go,
	// so the row offers the one thing that can work, which is to ASK.
	import { requestSceneAccess, sceneAccessAsked, rejoinSession, joinSessionWorld, shareWithSession } from '$lib/scenePrivacy';

	/**
	 * WHY WATCH IS GATED. Watching a peer attaches your camera to theirs — in THIS
	 * world. A peer standing in another scene is looking at a world you do not have
	 * loaded, so following them shows you nothing and leaves you somewhere you cannot
	 * get back from. 21-G5 already made exactly this call for peers in other rooms via
	 * the cloud bridge (disabled, WITH the reason, never hidden — a dead button with no
	 * explanation is how it gets filed as a bug); now that peers in ONE mesh can be in
	 * different scenes, the same rule has to hold inside the session.
	 *
	 * ONLY ON EVIDENCE. An absent row means "we have not been told", which is not the
	 * same as "somewhere else" — a peer on an older build never sends one, and that one
	 * unknown still leaves Watch enabled: refusing on a guess would break a working
	 * feature for anybody on an older build.
	 *
	 * R22 ROUND 36 (rooms) TOOK THE SECOND UNKNOWN AWAY, and it was never an unknown: "we
	 * are not in a named scene" means we are standing in the SESSION'S world, which is a
	 * room with the host's identity. So a peer in a named scene of their own IS elsewhere
	 * from an unnamed us, Watch is refused with the reason, and the row offers the thing
	 * that works instead.
	 * @returns {string} their scene when they are demonstrably elsewhere, else empty
	 */
	const watchBlockedBy = elsewhereThan;

	/**
	 * WHAT THE CHIP SAYS. A peer with a row and no scene name is in the session's
	 * UNNAMED world — the ordinary state before anybody saves anything, and the state a
	 * joiner is in when the host has never named a scene. Saying so beats an empty gap
	 * that reads as "we lost them". No row at all still renders nothing: that is a peer
	 * on an older build, and inventing a location for them would be a guess.
	 */
	const UNNAMED = 'Untitled scene';
	/** R22 round 35: a private peer's row carries no name — there is nothing to say but WHAT
	 * it is. Our own private scene keeps its name (this is our screen) with the state added,
	 * because the whole point is that we can see what nobody else can. */
	const PRIVATE_CHIP = 'Private scene';
	function chipFor(map: any, mine: any, peerId: string, self: boolean): string {
		if (self) return mine?.private ? (mine?.name || UNNAMED) + ' (private)' : mine?.name || UNNAMED;
		const row = map?.[peerId];
		if (row?.private) return PRIVATE_CHIP;
		return row ? row.scene || UNNAMED : '';
	}
	/** Is THIS row a peer editing privately? Takes the map as an ARGUMENT so the read is
	 * tracked where the template calls it (the modeOf rule). */
	const privateRow = (map: any, peerId: string, self: boolean): boolean =>
		!self && map?.[peerId]?.private === true;
	import { gameState } from '$lib/gameState';
	import { sessionHost } from '$lib/connectionState';
	import { mutedPeers, toggleMutePeer, speakingPeers } from '$lib/voiceChat';
	// 55 A9: the peer menu (Profile · Find · Character · Talk · For you only · Moderation)
	import { buildPeerMenuItems } from '$lib/peerMenu';
	import { removePeer, allowBack, blockedPeers, inviteStoreModule } from '$lib/peerModeration';
	import { olderPeers } from '$lib/wireProto'; // 101 F1: peers on an older protocol, refused here
	import { shaderGraphs, shaderKeyParts } from '$lib/shaderGraph'; // 105-slot-shaders: the older-peer note
	import { copyLookOf } from '$lib/peerActions';
	import { canModerateWith } from '$lib/peerModerationCore';
	import { hiddenPeers, setPeerHidden } from '$lib/peerHide';
	import { peerActivity, agoText } from '$lib/peerFacts';
	import { showConfirm } from '$lib/confirmDialog';
	import { selectObject, focusObject, flyTo } from '$lib/objectActions';
	import { lockedObjects } from '../../stores/sceneStore.js';
	import PeerProfileCard from './PeerProfileCard.svelte';
	// uir-people (Peers B): a row press flips the popover to that person's card
	import PersonCard from './PersonCard.svelte';
	import { presenceOf, publishPresence, presenceEnabled, myPresence, PRESENCE_ICON, PRESENCE_LABEL } from '$lib/peoplePresence';
	import { settingsOpen, settingsSection } from '../../stores/appStore.js';
	import { peerQuality, qGlyph } from '$lib/networkQuality';
	import ContextMenu from '../ContextMenu.svelte';
	import { panelsButtonShown, panelsOpen, togglePanels } from '$lib/panelsButton';
	import { chromeButton } from '$lib/chromeButtons'; // panel-gestures item 5: the Panels button's menu
	import NotificationCenter from './NotificationCenter.svelte';
	// 42 I9: which of the group's own buttons are placed here, in what order (Controls' layout)
	import { toolbarSlots, slotOrder, TOP_DEFAULT } from '$lib/toolbarSlots';
	import { phoneShell } from '$lib/ui/phoneShell.js';
	import CloudSlot from '../CloudSlot.svelte';
	import { usersSlot, profileSlot, rolesInfo, scenePresence, peerMenuItems } from '$lib/cloudHooks';
	import { agentChatState, agentStatusOf, stopAgent, muteAgent, canMuteAgents, canStop } from '$lib/agentChat'; // 56 C5/C6
	import { mutedConnectors, connectorMutedPeer, canMuteConnectors, setConnectorMute } from '$lib/connectorMute.js'; // 113-final Q6b
	import { together3On } from '$lib/ai/together3.js';
	import { runningRequest, samePeer } from '$lib/agentChatCore';
	import { safeStorage } from '$lib/safeStorage';
	import { consentingSpeakers } from '$lib/liveCaptions';
	// 45 N4: a pinned / closed right sidebar moves the profile circle while its menu may be open
	import { geometry as sidebarGeometry } from '$lib/sidebars';
	import { hudGrid } from '$lib/hudGrid'; // 103 H15: the stack decision reads the grid's numbers

	// N3: latency-band dot color for a peer's network-quality indicator
	const qColor = (level: string) =>
		level === 'good' ? 'var(--ink-good)' : level === 'ok' ? 'var(--ink-warn)' : level === 'bad' ? 'var(--ink-bad)' : 'var(--text-faint)';
	// 53 A2: and its SHAPE, so the band never rides on colour alone ($lib/networkQuality)

    let openDropdown = $state(false);
	/** 55 A9: the open peer menu (was `muteMenu`, which offered Mute voice alone) */
	let peerMenu: { x: number; y: number; peerId: string; self: boolean; row: HTMLElement | null } | null = $state(null);
	/** uir-people: the Person card open in the popover (null = the list) */
	let cardFor: { peerId: string; self: boolean; x: number; y: number } | null = $state(null);
	function openCard(peerId: string, self: boolean, from: HTMLElement | null) {
		const r = from?.getBoundingClientRect?.();
		cardFor = { peerId, self, x: r ? r.left + 24 : window.innerWidth / 2, y: r ? r.bottom : 120 };
		peerMenu = null;
		peersPanelOpen.set(true);
	}
	/** a press on the ROW itself (not on one of its buttons) opens the card */
	function rowClick(e: MouseEvent, peerId: string, self: boolean) {
		if ((e.target as HTMLElement)?.closest?.('button, a, input, select, [role="listbox"]')) return;
		openCard(peerId, self, e.currentTarget as HTMLElement);
	}
	// the popover closing, or the person leaving, ends the card
	$effect(() => {
		if (!$peersPanelOpen) cardFor = null;
	});
	// 1.92.1 C (owner, 4 Dec): an agent icon on the Connect bar opens THIS list with that agent's row picked out (and
	// scrolled to); its +N opens it at the Agents section. The pick lasts while the list is open.
	let focusId: string | null = $state(null);
	$effect(() => {
		if (!$peersPanelOpen) focusId = null;
	});
	$effect(() => {
		const f = $peerListFocus;
		if (!f) return;
		untrack(() => {
			peerListFocus.set(null);
			cardFor = null;
			peersView === 'rooms' && f.section === 'agents' && setPeersView('flat');
			focusId = f.id ?? null;
		});
		tick().then(() => {
			const sel = f.id ? '#peers-popover .peers-row[data-peer-id="' + CSS.escape(f.id) + '"]' : '#peers-agents';
			document.querySelector(sel)?.scrollIntoView({ block: 'nearest' });
		});
	});
	/** the flat list: you and the people, then the agents under their own head */
	const flatPeople = $derived(($userdata as any[]).filter((u, i) => i === 0 || kindOfRow(u) !== 'agent'));
	// 1.93 B1: the agents CONNECTED now (sessionPeople's), not every agent row the roster still holds
	const openAgentIds = $derived(new Set($sessionPeople.agents.map((a) => a.id)));
	const flatAgents = $derived(($userdata as any[]).filter((u, i) => i > 0 && kindOfRow(u) === 'agent' && openAgentIds.has(String(u[0]))));
	/** 1.93 B1: the people on the trigger (you included, no agents): the avatars and the number agree with the Connect bar */
	const trPeople = $derived(($userdata as any[]).filter((u, i) => i > 0 && kindOfRow(u) !== 'agent').slice(0, 3));
	/** 1.93 O1: the Connect bar's one agent icon stands for the agents; the toolbar shows them only when that bar is hidden */
	const connectBarShowsAgents = $derived($phoneShellActive || $toolbarSlots.connect !== false);
	$effect(() => {
		if (cardFor && !($userdata as any[]).some((u) => u[0] === cardFor!.peerId)) cardFor = null;
	});
	// our own status rides our roster row (slot 6); write it whenever the row or the setting changes —
	// publishPresence sends only when there is something new to say
	$effect(() => {
		void $userdata;
		void $peers;
		void $presenceEnabled;
		void $myPresence;
		untrack(() => publishPresence());
	});
	/** the View profile / View character card */
	let profileFor: { peerId: string; focus: 'profile' | 'character' } | null = $state(null);
	/** "Show their recent changes" */
	let changesMenu: { x: number; y: number; peerId: string } | null = $state(null);
	/** 55-invite's store, when that lane is on this build (how they joined, Revoke invite) */
	let inviteMod: any = $state(null);
	onMount(() => {
		void inviteStoreModule().then((m) => (inviteMod = m));
	});
	// 130: the peers overflow is a proper popover listing EVERY peer (none
	// hidden by stacking) with a labeled Watch affordance
	/** @param {string} id */
	function shortId(id) {
		return String(id ?? '').slice(0, 6);
	}

	// --- 55 A9: THE PEER MENU, opened four ways onto one list (lib/peerMenu.js) ------------
	// right-click · a touch LONG-PRESS · the context-menu key / Shift+F10 on a focused row ·
	// the VR Users panel. A long press leaves the finger down when the menu appears, so the
	// click that ends it must not also press the row's Watch button.
	function openPeerMenu(x: number, y: number, peerId: string, self: boolean, row: HTMLElement | null) {
		roleMenuFor = null;
		peerMenu = { x, y, peerId, self, row };
	}
	function closePeerMenu() {
		const row = peerMenu?.row;
		peerMenu = null;
		// keyboard users land back on the row they opened it from (53 A3)
		if (row && row.isConnected && (document.activeElement === document.body || !document.activeElement)) row.focus({ preventScroll: true });
	}
	function rowContextMenu(e: MouseEvent, peerId: string, self: boolean) {
		e.preventDefault();
		openPeerMenu(e.clientX, e.clientY, peerId, self, e.currentTarget as HTMLElement);
	}
	/** 78 PL31: the visible ⋯ — the same menu a right-click or a long press opens, now reachable by a tap */
	function rowMoreClick(e: MouseEvent, peerId: string, self: boolean) {
		e.stopPropagation();
		const btn = e.currentTarget as HTMLElement;
		const r = btn.getBoundingClientRect();
		openPeerMenu(Math.max(8, r.right - 200), r.bottom + 4, peerId, self, btn.closest('.peers-row') as HTMLElement | null);
	}
	function rowKeydown(e: KeyboardEvent, peerId: string, self: boolean) {
		if ((e.key === 'Enter' || e.key === ' ') && e.target === e.currentTarget) {
			e.preventDefault();
			openCard(peerId, self, e.currentTarget as HTMLElement);
			return;
		}
		if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
		e.preventDefault();
		e.stopPropagation();
		const row = e.currentTarget as HTMLElement;
		const r = row.getBoundingClientRect();
		openPeerMenu(r.left + 24, r.bottom - 6, peerId, self, row);
	}
	const LONG_PRESS_MS = 500;
	let press: { id: number; x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null;
	let swallowClick = false;
	function rowPointerDown(e: PointerEvent, peerId: string, self: boolean) {
		if (e.pointerType === 'mouse') return;
		const row = e.currentTarget as HTMLElement;
		const start = { id: e.pointerId, x: e.clientX, y: e.clientY };
		if (press) clearTimeout(press.timer);
		press = {
			...start,
			timer: setTimeout(() => {
				press = null;
				swallowClick = true;
				openPeerMenu(start.x, start.y, peerId, self, row);
			}, LONG_PRESS_MS)
		};
	}
	function rowPointerMove(e: PointerEvent) {
		if (press && press.id === e.pointerId && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) {
			clearTimeout(press.timer);
			press = null;
		}
	}
	function rowPointerEnd() {
		if (press) clearTimeout(press.timer);
		press = null;
	}
	function rowClickCapture(e: MouseEvent) {
		if (!swallowClick) return;
		swallowClick = false;
		e.preventDefault();
		e.stopPropagation();
	}

	/** 56: the requests an agent is answering now, across the scene's chats @param {string} agentId */
	function agentRuns(agentId: string): any[] {
		return Object.values($agentChatState.chats)
			.filter((c: any) => samePeer(c.agent, agentId))
			.map((c: any) => runningRequest(c))
			.filter(Boolean);
	}
	function nameOf(peerId: string) {
		const row = ($userdata as any[]).find((u) => u[0] === peerId);
		return row?.[1] || (row ? displayName(row) : shortId(peerId).toUpperCase());
	}
	/** fly the editor camera to stand a few metres off their avatar, looking at it */
	function goToPeer(peerId: string) {
		const avatar = ($globalScene as any)?.getObjectByName?.(peerId);
		if (!avatar) {
			showToast(nameOf(peerId) + ' has no avatar in this scene yet.');
			return;
		}
		const at = new THREE.Vector3();
		avatar.getWorldPosition(at);
		const cam = $globalCamera as any;
		const away = cam ? cam.position.clone().sub(at) : new THREE.Vector3(0, 1, 3);
		away.y = Math.max(away.y, 0.6);
		away.setLength(3.2);
		flyTo(at.clone().add(away), at);
		peersPanelOpen.set(false);
	}
	function showEditing(peerId: string) {
		const lock = ($lockedObjects as any[]).find((l) => l[0] === peerId);
		if (!lock) return;
		selectObject(lock[1], true);
		focusObject(lock[1]);
		peersPanelOpen.set(false);
	}
	async function confirmRemove(peerId: string, block: boolean) {
		const who = nameOf(peerId);
		const ok = await showConfirm({
			title: block ? 'Remove and block ' + who + '?' : 'Remove ' + who + '?',
			message: block
				? who + ' leaves the session for everyone, and cannot rejoin it until you allow them back from the Connected panel.'
				: who + ' leaves the session for everyone. They can ask to join again.',
			confirmLabel: block ? 'Remove and block' : 'Remove'
		});
		if (ok) removePeer(peerId, { block });
	}
	function copyPeerId(peerId: string) {
		try {
			void navigator.clipboard?.writeText(peerId);
			showToast('Peer id copied');
		} catch {
			showToast(peerId);
		}
	}
	function peerMenuRows(m: { x: number; y: number; peerId: string; self: boolean }) {
		const id = m.peerId;
		const row = ($userdata as any[]).find((u) => u[0] === id);
		const away = m.self ? '' : watchBlockedBy($peerScenes, $currentLevel?.name ?? '', id, $sessionHost);
		const inviteId = inviteMod?.inviteIdOf?.(id) || '';
		const items = buildPeerMenuItems(
			{
				peerId: id,
				name: nameOf(id),
				self: m.self,
				canModerate: mayModerate,
				canChangeRole: !!(ri && ri.amAdmin),
				muted: $mutedPeers.includes(id),
				hidden: $hiddenPeers.includes(id),
				away: away === UNNAMED_ROOM ? 'the session’s world' : away || '',
				privateRow: privateRow($peerScenes, id, m.self),
				hasAvatar: !!($globalScene as any)?.getObjectByName?.(id),
				editingUuid: (($lockedObjects as any[]).find((l) => l[0] === id)?.[1]) || '',
				hasLook: !!row?.[5] && Object.keys(row[5]).length > 0,
				isAgent: row?.[6]?.kind === 'agent',
				agentBusy: agentRuns(id).length > 0,
				agentMuted: !!agentStatusOf($agentChatState, id)?.muted,
				connectorMuted: connectorMutedPeer(id, $mutedConnectors),
				agentTools: $agentTools[id.toLowerCase()] ?? [], // 67 P6
				viewerMe: isViewer(),
				inviteId,
				requestAsked: $sceneAccessAsked.includes(id),
				canInvite: typeof $scenePresence?.invite === 'function',
				watching: ($specatorMode as any) === id
			},
			{
				editProfile: () => profileSettingsOpen.set(true),
				changeCharacter: () => characterModalOpen.set(true),
				copyId: () => copyPeerId(id),
				// uir-people (F5): View profile IS the Person card now; View character keeps the turntable
					viewProfile: () => openCard(id, false, (m as any).row ?? null),
				viewCharacter: () => (profileFor = { peerId: id, focus: 'character' }),
				goTo: () => goToPeer(id),
				goToScene: () => (away === UNNAMED_ROOM ? doJoinWorld() : goToScene(id)),
				watch: () => { specate(id); peersPanelOpen.set(false); },
				showEditing: () => showEditing(id),
				copyLook: () => copyLookOf(id),
				toggleMute: () => toggleMutePeer(id),
				agentStop: agentRuns(id).some((r) => canStop(r)) ? () => stopAgent(id) : undefined,
				agentMute: row?.[6]?.kind === 'agent' && canMuteAgents() ? () => muteAgent(id, !agentStatusOf($agentChatState, id)?.muted) : undefined,
				// 113-final Q6b (flag ai-together-3): hide a person's connector lines in the Chat, for everyone
				connectorMute: row?.[6]?.kind !== 'agent' && together3On() && canMuteConnectors() ? () => setConnectorMute(id, !connectorMutedPeer(id, $mutedConnectors)) : undefined,
				openToolPanel: (toolId: string) => void import('$lib/agentPanels.js').then((m) => m.requestToolPanel(id, toolId)),
				requestAccess: () => askForScene(id),
				invite: () => $scenePresence?.invite?.(id),
				toggleHide: () => setPeerHidden(id),
				changeRole: () => {
					roleMenuPos = { top: m.y, right: Math.max(8, window.innerWidth - m.x - 120) };
					roleMenuFor = id;
				},
				recentChanges: () => (changesMenu = { x: m.x, y: m.y, peerId: id }),
				remove: () => void confirmRemove(id, false),
				removeBlock: () => void confirmRemove(id, true),
				revokeInvite: inviteId ? () => inviteMod?.revokeInvite?.(inviteId) : undefined
			}
		);
		// fix-live: the plugin's entries (the cloud's "Report…") after core's own, with the name the roster shows
		const extra = m.self ? [] : ($peerMenuItems as any[]);
		if (!extra.length) return items;
		return [
			...items,
			{ section: 'More' },
			...extra.map((item) => ({
				testid: 'peer-menu-plugin-' + item.id,
				label: item.label,
				action: () => item.run(id, { name: String(($userdata as any[]).find((e) => e[0] === id)?.[1] ?? '') })
			}))
		];
	}
	/** what they changed this session, newest first — a row selects the object */
	function changesItems(peerId: string) {
		const log = peerActivity(peerId);
		const group = $objectsGroup as any;
		const items: any[] = [{ section: 'Recent changes by ' + nameOf(peerId) }];
		if (!log.length) items.push({ label: 'Nothing yet this session', disabled: true, testid: 'peer-changes-empty' });
		for (const e of log) {
			const obj = e.uuid ? group?.getObjectByProperty?.('uuid', e.uuid) : null;
			const what = e.uuid ? (obj ? obj.name || obj.type : 'an object since removed') : '';
			items.push({
				testid: 'peer-change',
				label: e.verb + (what ? ' ' + what : '') + (e.n > 1 ? ' (×' + e.n + ')' : ''),
				hint: agoText(e.at),
				disabled: !obj,
				action: () => {
					if (!obj) return;
					selectObject(e.uuid, true);
					focusObject(e.uuid);
				}
			});
		}
		return items;
	}

	// $effect(() => {
	// 	Object.keys($peers.connections).forEach((element) => {
	// 		// if(element != peerId)
	// 		console.log(element);
	// 	});
	// });

	 let avatarImage = $state('');
	 function avatar_load(event) {
		let avatarFile = event.target.files[0];
		if (event.target.files && avatarFile) {
			const reader = new FileReader();
			reader.onload = function(fileLoadedEvent) {			
			avatarImage = fileLoadedEvent.target.result;
			safeStorage.setItem('avatar', avatarImage);

			//find and update, same for image
			$userdata.forEach(element => {
				// console.log("for "  + element[0])
				if (element[0] === $peers.peer.id)
					element[2] = avatarImage
			})

			$peers.send({type: 'userdata', userdata: $userdata})
			
			};
			reader.readAsDataURL(avatarFile);
			// an uploaded image is a CUSTOM avatar
			try { safeStorage.removeItem('avatarReset'); } catch {}
		}
	 }

	// --- identity (roadmap #14 profile-fixes) ---------------------------------
	// The collaborative username/avatar default to the signed-in cloud account
	// (pushed by the plugin via cloudApi.setAccountIdentity -> $cloudIdentity) UNLESS
	// the user set a custom one. "Custom username" = the usernameCustom flag; "custom
	// avatar" = an uploaded image in localStorage.avatar.
	const ls = (k: string) => (typeof localStorage !== 'undefined' ? safeStorage.getItem(k) : null);
	const usernameIsCustom = () => ls('usernameCustom') === '1';
	const cid = $derived($cloudIdentity);
	/** what the header/button/peers show */
	const effName = $derived($username || cid?.username || 'Anonymous');
	/** avatar src: session upload > stored custom > cloud account > default */
	const effAvatar = $derived(avatarImage || ls('avatar') || cid?.avatar || '');
	/** cloud roles bridge (null without the cloud plugin) */
	const ri = $derived($rolesInfo);
	/** may WE moderate — the menu's Moderation group (peerModerationCore.canModerateWith) */
	// 105-slot-shaders: connected peers whose build has no per-slot shaders (no `slotShaders` cap) — counted only
	// while this scene holds a slot shader, since that is the one thing they would not see
	const noSlotShaderPeers = $derived.by(() => {
		const pc: any = $peers;
		void $userdata;
		if (!Object.keys($shaderGraphs).some((k) => shaderKeyParts(k).slot)) return 0;
		const links = pc?.connections ?? {};
		return Object.keys(links).filter((id) => links[id]?.open && !pc?.peerCaps?.get?.(id)?.slotShaders).length;
	});
	// 111 deform-ui (claude:9 ruling 3): connected peers whose build has no lattice (no `lat` cap) — counted only while
	// this scene holds a deformation: they keep the shape they joined with and do not see later deform changes
	const noLatticePeers = $derived.by(() => {
		const pc: any = $peers;
		void $sceneRevision;
		let any = false;
		($objectsGroup as any)?.traverse?.((o: any) => {
			if (!any && o.userData?.lattice) any = true;
		});
		if (!any) return 0;
		const links = pc?.connections ?? {};
		return Object.keys(links).filter((id) => links[id]?.open && !pc?.peerCaps?.get?.(id)?.lat).length;
	});
	const mayModerate = $derived(canModerateWith({ host: $sessionHost, amAdmin: ri?.amAdmin, hasRoles: !!ri, connected: !!($peers as any)?.openedPeers?.size }));
	// 21-G5 (F7): the project's OTHER rooms — mine is excluded, and a room with no
	// members to show is skipped rather than rendering an empty header
	// 55 A4: the invites still granting something — active, or used and not revoked (so the
	// host sees "used by" and can take it back). A slow clock: expiry is minutes, not seconds.
	let inviteNow = $state(Date.now());
	onMount(() => {
		const t = setInterval(() => (inviteNow = Date.now()), 30000);
		return () => clearInterval(t);
	});
	const inviteRows = $derived(listInvites($invites, inviteNow).filter((r: any) => r.state === 'active' || r.state === 'used'));
	const inviteText = (r: any) =>
		(r.kind === 'agent' ? 'AI agent' : 'Person') +
		// 1.92.1: the same short id the failed-invite toast names
		' link ' + inviteShortId(r.id) +
		(r.usedBy.length ? ' · used by ' + r.usedBy.join(', ') : r.maxUses > 1 ? ' · up to ' + r.maxUses : ' · not used yet') +
		(r.state === 'active' ? ' · ' + Math.max(1, Math.round((r.expiresAt - inviteNow) / 60000)) + ' min left' : '');
	const crossRooms = $derived(
		(($scenePresence?.rooms as any[]) ?? []).filter(
			(room) => room && room.id !== $scenePresence?.myRoomId && (room.members?.length ?? 0) > 0
		)
	);

	// --- R22 round 30 B2: ALL or ROOMS -------------------------------------------
	/**
	 * WHICH VIEW. LOCAL and remembered: how you read the peer list is a fact about this
	 * screen, so it never replicates and never saves — and a view you have to re-pick
	 * every time the popover opens is a view you stop using. Flat by default: grouping
	 * says nothing at all until a session actually holds more than one scene.
	 */
	let peersView = $state(ls('peers:view') === 'rooms' ? 'rooms' : 'flat');
	/** @param {string} v */
	function setPeersView(v: string) {
		peersView = v;
		try { safeStorage.setItem('peers:view', v); } catch {}
	}
	/** WHO AM I in the roster. The flat list has always taken index 0 as self (userdata
	 * is built that way), so the fallback is not a guess — it is the same rule, reached
	 * for only while the peer id has not settled. */
	const selfId = $derived($peers?.peer?.id || ($userdata as any[])?.[0]?.[0] || '');
	/**
	 * THE ROOMS. `roomsOfSession` does the grouping and is REMOTE-ONLY — peerScenes never
	 * holds us — so our own roster row is prepended to our own room by hand. Two buckets
	 * it cannot produce sit beside it, and both exist because "we have not been told" and
	 * "they are in the unnamed world" are different facts:
	 *
	 *   · UNTITLED — a row that says scene '' is a real room: the session's unnamed world,
	 *     which is where everybody starts and where a joiner stands until somebody saves.
	 *   · SCENE UNKNOWN — a roster peer with NO row at all is on an older build. It goes
	 *     LAST because it describes our ignorance rather than their place, and Watch stays
	 *     ENABLED inside it: only-on-evidence, the same rule the chip and the gate follow.
	 *
	 * Rows are looked up in `$userdata` and an id the roster does not carry is skipped —
	 * the peer list may only draw peers the roster knows about.
	 */
	const peerGroups = $derived.by(() => {
		const map: any = $peerScenes ?? {};
		const roster: any[] = ($userdata as any[]) ?? [];
		const rowOf = (id: string) => roster.find((u) => u[0] === id);
		// R22 round 35: while WE are private our scene is not a ROOM — nobody can be in it and
		// nobody can be told its name, so it must not become a group of its own here. We sit in
		// the private bucket at the foot of the list instead, which is what everybody else's
		// screen shows about us.
		const iAmPrivate = $currentLevel?.private === true;
		const mineScene = iAmPrivate ? '' : $currentLevel?.name ?? '';
		// R22 round 36 (rooms): one resolver, two consumers. `roomsOfSession` groups the
		// REMOTE rows through this same context, and the untitled bucket below asks
		// `roomOf` about each leftover row rather than testing `!row.scene` — which is how
		// the two are kept from disagreeing about an unnamed peer standing in a host's
		// named room (it belongs in that room's group, not in a bucket of its own).
		const host = $sessionHost;
		const ctx = roomCtx(map, host, mineScene);
		const myRoom = iAmPrivate ? null : roomOf({ scene: mineScene }, ctx) ?? '';
		const seen = new Set<string>();
		const take = (id: string) => {
			const r = rowOf(id);
			if (r) seen.add(id);
			return r;
		};
		const mine = () => {
			const me = rowOf(selfId);
			if (me) seen.add(selfId);
			return me ? [me] : [];
		};
		const body: any[] = [];
		for (const room of roomsOfSession(map, iAmPrivate ? null : { scene: mineScene }, host)) {
			const users = [...(room.mine ? mine() : []), ...room.peerIds.map(take).filter(Boolean)];
			if (!users.length) continue;
			body.push({
				key: 'scene:' + room.scene,
				label: room.scene,
				mine: room.mine,
				title: 'Standing in ' + room.scene,
				users
			});
		}
		const untitled = [
			...(myRoom === '' ? mine() : []),
			// a PRIVATE row also says scene '' on the wire — deliberately, that is the whole
			// design — so the untitled bucket has to exclude it or a private peer would read as
			// standing in the session's shared world, which is the opposite of true.
			// R22 round 36 (rooms): and a row that RESOLVES into the host's named room has
			// already been listed there, so the test is the resolved room, not the raw name.
			...Object.keys(map)
				.filter((id) => !map[id]?.private && roomOf(map[id], ctx) === '')
				.map(take)
				.filter(Boolean)
		];
		if (untitled.length)
			body.push({
				key: 'untitled',
				label: UNNAMED,
				mine: myRoom === '',
				title: 'The session\u2019s unnamed world — nobody has saved a scene yet',
				users: untitled
			});
		// mine first: "which room am I in" is the first thing the list has to answer.
		// Array.sort is stable, so everything else keeps roomsOfSession’s own order.
		body.sort((a, b) => (a.mine === b.mine ? 0 : a.mine ? -1 : 1));
		// R22 round 35: PRIVATE SCENES, collected before `unknown` so their rows count as seen
		// (they are known — what is unknown is only the NAME, which is the point). The group
		// itself is pushed LAST, after the ignorance bucket: these people are deliberately
		// outside every room, so putting them anywhere above would sort a decision above a
		// location. `mine: false` even when we are in it — "your room" is not what a private
		// scene is, and the strip in the header is where our own state is spoken to.
		const privateUsers = [
			...(iAmPrivate ? mine() : []),
			...Object.keys(map).filter((id) => map[id]?.private).map(take).filter(Boolean)
		];
		const unknown = roster.filter((u) => !seen.has(u[0]));
		if (unknown.length)
			body.push({
				key: 'unknown',
				label: 'Scene unknown',
				mine: false,
				title: 'They have not said which scene they are in — an older build',
				users: unknown
			});
		if (privateUsers.length)
			body.push({
				key: 'private',
				label: 'In a private scene',
				mine: false,
				title:
					'A scene of their own that this session has never seen — its name never leaves their machine, and nothing they edit crosses over',
				users: privateUsers
			});
		return body;
	});
	/**
	 * GO TO: open the scene this peer is standing in — the thing Watch cannot do.
	 *
	 * HASH FIRST, name as the fallback. The row carries the exact hash they loaded, which
	 * is the world in front of them; `travelToScene` resolves the NAME through the
	 * manifest pointer, which can be NEWER than the version they are looking at (and
	 * toasts "no scene called…" for a loose scene the project has never heard of).
	 * Arriving in a different version of the right name is not arriving where they are.
	 *
	 * The guard runs BEFORE the popover closes: cancelling has to leave the list exactly
	 * where it was, and the confirm dialog is top-layer, so it paints above the popover
	 * either way.
	 *
	 * THE TIMEOUT WRAPS THE CALL SITE, never `resolveLevelItem`. Travel WATCHES for the
	 * bytes by design (the LUT rule) and must keep watching — a peer may be standing in a
	 * scene whose file has not reached us yet. This only stops the UI pretending nothing
	 * happened while that fetch runs, and says as much.
	 *
	 * R22 round 35 MOVED the body into `sceneOpenGuard` (`travelToPeerScene`), because the
	 * "they shared it" toast has to land in exactly the same place through exactly the same
	 * guard — the second copy this component's own header warns about. What stays here is
	 * the one thing that is this component's: closing the popover, and only once the guard
	 * has been answered, so cancelling leaves the list where it was.
	 * @param {string} peerId
	 */
	function goToScene(peerId: string) {
		void travelToPeerScene(peerId, () => (peersPanelOpen.set(false)));
	}

	/** R22 round 35: ask a private peer to share. One press per peer — the store remembers,
	 * so the button cannot be hammered into a silence it cannot explain. */
	function askForScene(peerId: string) {
		requestSceneAccess(peerId);
	}
	/** R22 round 36 (rooms): the row's **Join** — leave the named scene we are standing in
	 * and take the session's own world, which is where the peer this button sits beside is.
	 * Same body as Rejoin (`rejoinSession`), same guard, and the popover stays put until the
	 * guard is answered; only the destination is pinned, because this button names a place. */
	function doJoinWorld() {
		void joinSessionWorld().then((ok) => {
			if (ok) peersPanelOpen.set(false);
		});
	}
	/** Leave private mode and stand where the session is. The unsaved-changes guard runs
	 * INSIDE `rejoinSession`, so the popover stays put until it is answered. */
	function doRejoin() {
		void rejoinSession().then((ok) => {
			if (ok) peersPanelOpen.set(false);
		});
	}
	/** …or stay here and let everybody in. The scene keeps its name and its file; what
	 * changes is that the session may now see both. */
	function doShareScene() {
		void shareWithSession();
	}

	// --- 21-F3: play-mode presence + the admin reset -------------------------------
	/** A chip only appears when it SAYS something: a peer who is PLAYING, or — while a
	 * round is actually running — a peer who is not, which is the moment "who is still
	 * in the editor" becomes worth knowing. In a scene with no game every row would
	 * otherwise carry a permanent "editor" badge that means nothing at all. */
	const roundRunning = $derived($gameState.state === 'playing' || $gameState.state === 'paused');
	/** the stores come in as ARGUMENTS so the read is tracked where the template calls
	 * it — a helper reaching a store through `get()` registers no dependency, and the
	 * `($store, expr)` workaround fails svelte-check */
	const modeOf = (modes: Record<string, string>, locked: any, id: string, self: boolean) =>
		self ? (locked === true ? 'playing' : 'editor') : modes[id] === 'playing' ? 'playing' : 'editor';
	/** Is there a game to reset at all? A pristine shell has nothing to say. */
	const gameInUse = $derived($gameState.round > 0 || $gameState.state !== 'menu');
	/** INERT without a cloud plugin: falls back to the session host (see canResetGame) */
	const canReset = $derived(resetAllowed(ri, $sessionHost, $peers));
	function doResetGame() {
		const result = requestResetGame();
		if (!result.ok && result.reason) showToast(result.reason);
		peersPanelOpen.set(false);
	}
	/** peerId whose role dropdown is open (null = none) */
	let roleMenuFor: string | null = $state(null);
	/** fixed-position anchor for the (portaled) role dropdown */
	let roleMenuPos: { top: number; right: number } = $state({ top: 0, right: 0 });
	/** open/toggle the role dropdown for a peer, anchored under its pill button. The
	 * menu is PORTALED to <body> so it escapes the peers-list overflow clip (an
	 * absolute child of an overflow:auto ancestor is clipped — it rendered invisibly). */
	function toggleRoleMenu(e: MouseEvent, peerId: string) {
		e.stopPropagation();
		if (roleMenuFor === peerId) {
			roleMenuFor = null;
			return;
		}
		const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
		roleMenuPos = { top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right) };
		roleMenuFor = peerId;
	}
	/** portal a node to <body> so no overflow/stacking ancestor can clip it */
	function portal(node: HTMLElement) {
		document.body.appendChild(node);
		return { destroy() { node.remove(); } };
	}

	function broadcastUserdata() {
		if (!$peers?.peer) return;
		($userdata as any[]).forEach((el: any) => {
			if (el[0] === $peers.peer.id) { el[1] = $username || ''; el[2] = ls('avatar') || avatarImage || cid?.avatar || ''; }
		});
		$peers.send({ type: 'userdata', userdata: $userdata });
	}

	onMount(() => {
		// seed the live username from a previously-set custom value
		if (usernameIsCustom() && ls('username')) untrack(() => username.set((ls('username') || '') as any));
	});

	// adopt the cloud identity as the default when nothing custom is set
	$effect(() => {
		const id = $cloudIdentity; // track
		untrack(() => {
			let changed = false;
			if (!usernameIsCustom() && id?.username && $username !== id.username) {
				username.set(id.username as any);
				changed = true;
			}
			// avatar: only adopt when there's no custom upload stored
			if (!ls('avatar') && id?.avatar && avatarImage !== id.avatar) {
				// keep avatarImage empty (custom marker); effAvatar falls back to cloud
				changed = true;
			}
			if (changed) broadcastUserdata();
		});
	});

	// 78 PL34 — THE GUEST NAME. A person with no name of their own (none typed, no account) takes the smallest
	// free "Guest N" once a session forms, and says it on the roster like any name — so the popover, the pill,
	// the chat and the name tags agree on every screen. Never stored: it is dropped when the session ends.
	let autoGuest = '';
	$effect(() => {
		const pc: any = $peers;
		const rows: any[] = ($userdata as any[]) ?? [];
		const host = $sessionHost;
		void $cloudIdentity;
		untrack(() => {
			const me = pc?.peer?.id;
			if (!me || myKind()) return;
			const live = (pc?.openedPeers?.size ?? 0) > 0;
			const mine = String($username ?? '').trim();
			if (!live) {
				// the session ended: an automatic name goes with it (a typed one is untouched)
				if (autoGuest && mine === autoGuest) {
					username.set('' as any);
					for (const row of rows) if (row[0] === me) row[1] = '';
				}
				autoGuest = '';
				return;
			}
			if (cid?.username && !usernameIsCustom()) return;
			const isAuto = !!autoGuest && mine === autoGuest;
			if (mine && !isAuto) return;
			// re-pick only when the automatic name no longer fits: a clash, or a joiner holding the host's "Guest 1"
			if (isAuto && !guestClash(rows, me, mine) && !(host && mine === 'Guest 1')) return;
			const name = nextGuestName(rows, me, !host);
			if (name === mine) return;
			autoGuest = name;
			username.set(name as any);
			broadcastUserdata();
		});
	});

	function onUsernameEdited() {
		try {
			safeStorage.setItem('username', $username || '');
			safeStorage.setItem('usernameCustom', ($username || '').trim() ? '1' : '0');
		} catch {}
		broadcastUserdata();
	}

	function resetAvatarToDefault() {
		avatarImage = '';
		try { safeStorage.removeItem('avatar'); } catch {}
		broadcastUserdata(); // falls back to the cloud-account avatar (or default)
	}

	 function specate(user) {
		// $peers.send({ type: 'specator', peerId: $peers.peer.id });
		// console.log($peers.connections);
		// const conn = $peers.connections[user];
		// conn.send({ type: 'specator', peerId: $peers.peer.id });
		// console.log('clicked ' + user);
		if($specatorMode)
			return;
		$specatorMode = user;
		// hide the editing panels while spectating, chat and flow stay available
		hidePanels(['chat', 'flow']);
		$camSave = new THREE.PerspectiveCamera();
		$camSave.position.copy($globalCamera.position)
		$camSave.rotation.copy($globalCamera.rotation)
		$camSave.zoom = $globalCamera.zoom
		$camSave.fov = $globalCamera.fov
		let playerToSpecate = $globalScene.getObjectByName(user)

		if (playerToSpecate) {
			$globalScene.getObjectByName(user).visible = false
			$globalCamera.position.set(playerToSpecate.position.x, playerToSpecate.position.y, playerToSpecate.position.z);
			$globalCamera.rotation.set(playerToSpecate.rotation.x, playerToSpecate.rotation.y, playerToSpecate.rotation.z);

			playerToSpecate.attach($globalCamera);
			if ($userdata) {
				$userdata.forEach(element => {
					if (element[0] === user)
					if (element[4]) $globalCamera.fov = element[4]
				})
			}
			
			$globalCamera.updateProjectionMatrix()
			//send to peers that you are spectating
			$peers.send({ type: 'specator', peerId: $peers.peer.id, watching: user });

		}
	 }

	// --- 38 R11: the profile menu (was flowbite's <Dropdown>) ----------------------
	// KEPT ON PURPOSE from flowbite's Popper: a TOP-LAYER native popover
	// (`popover="manual"`), so it still paints above every piece of chrome it used to cover
	// (the CLAUDE.md top-layer gotcha — the profile circle lives INSIDE the panel for that
	// reason), `[popover]` keeps shortcuts.js letting Tab walk its rows, and the suites'
	// `[popover]:popover-open` probes keep reading it. The trigger semantics are flowbite's
	// too: a press TOGGLES, focus arriving OPENS (the later one wins, as the debounce did),
	// focus leaving to somewhere outside closes, an outside click or Escape closes, and a
	// script `el.click()` does nothing (suites rely on that). Placement is bottom-end with
	// the old 2px offset; the horizontal edge stays pinned in CSS (see the style block).
	let triggerEl: HTMLElement | null = $state(null);
	let dropdownEl: HTMLElement | null = null;
	function placeDropdown() {
		if (!dropdownEl || !triggerEl) return;
		const r = triggerEl.getBoundingClientRect();
		// 80a-fix4-ui O5 (owner 2026-11-20): the panel's top edge IS the button's top edge (it used to be the button's
		// bottom + 2 px pulled up by a -50 px margin, which only fit a 48 px circle), and the avatar it carries sits
		// across its 1 px border (.pm-seat), so opening the menu moves the picture by 0 px
		dropdownEl.style.top = `${r.top}px`;
		// 45 N4: the RIGHT edge follows the circle too. It was pinned at the corner's 20 px, so with a pinned
		// right sidebar (which moves the circle inward by its width) the menu opened over the sidebar, far from the
		// button ("clicking profile button when right sidebar pinned opens menu in wrong place"). The edge is
		// still the CIRCLE's right edge, read from its rect (never floating-ui's drifting maths, the mobile-
		// viewport trap below), so the notch's circle sits exactly over the trigger wherever it is.
		dropdownEl.style.setProperty('--pm-right', `${Math.max(0, Math.round(window.innerWidth - r.right))}px`);
		// 103 H15 row 9 (owner 2026-11-22: "the avatar shifts a few pixels when the menu opens"): the seated circle is
		// drawn at the trigger's OWN rect, `position: fixed` (.pm-seat). It used to sit at top/right -1px inside the
		// panel, and the panel scrolls (overflow-y: auto, the cap below), so its padding box CLIPPED the circle's top
		// and right border: the picture lost a CSS px on two sides and read as a jump down-left (3 device px on the N6).
		// A fixed child is not clipped by a scrolling ancestor, and it stays on the trigger if the menu scrolls.
		// anchored from the RIGHT like the trigger (the corner chrome is right-anchored): at a fractional DPR a box placed
		// from the left rasterises up to half a device px off one placed from the right
		dropdownEl.style.setProperty('--pm-seat-top', `${r.top}px`);
		dropdownEl.style.setProperty('--pm-seat-right', `${document.documentElement.clientWidth - r.right}px`);
		// phone-polish item 6: the menu grew tall (account, sign-in methods, community, sponsor …) and on a
		// short screen — a phone in landscape, a browser with its bars showing — it ran off the bottom with no
		// way to reach its last rows. It stops at the visible bottom and SCROLLS (wheel and a finger's drag);
		// `overscroll-behavior` keeps the drag from scrolling or zooming the page behind it. The visible top is
		// the rect's top: the -50 px margin seats the notch over the trigger. The phone sheet (phone.css) owns
		// its own height.
		// The cap is a CSS variable read by the rule below, not an inline overflow: the inline `overflow-y` was dropped
		// again after placement (measured: max-height stayed, overflow-y vanished), leaving a clipped menu.
		if ($phoneShellActive) {
			dropdownEl.style.removeProperty('--pm-max-h');
			return;
		}
		const visTop = dropdownEl.getBoundingClientRect().top;
		const vh = window.visualViewport?.height ?? window.innerHeight;
		dropdownEl.style.setProperty('--pm-max-h', `${Math.max(160, Math.round(vh - Math.max(0, visTop) - 8))}px`);
	}
	/** fix-batch-1 #23: the trigger's keys — Enter / Space toggle, ↓ opens; opening moves focus in */
	function triggerKey(e: KeyboardEvent) {
		if (e.key !== 'Enter' && e.key !== ' ' && e.key !== 'ArrowDown') return;
		e.preventDefault();
		const opening = e.key === 'ArrowDown' || !openDropdown;
		openDropdown = opening;
		if (opening) focusFirstRow = true;
	}
	/** set by a keyboard open: the panel's mount focuses its first row */
	let focusFirstRow = false;
	// FW-AI (76): another window asks for this pop-up ("Sign in to connect"): open it with focus on the
	// account section's first button, which is where that press was heading
	let focusAccount = false;
	$effect(() => {
		if (!$profileMenuRequest) return;
		profileMenuRequest.set(false);
		focusAccount = true;
		openDropdown = true;
	});
	/** profile-notify: a plugin row that opens a window (Cloud saves, Your games & stats, Staff) closes the menu
	 * after its own click handler ran — a window opened beside an open menu was finding 7 of the review */
	function closeOnPluginRows(node: HTMLElement) {
		// a listener, not an onclick attribute: the block is not itself interactive (the rows inside are buttons)
		const onClick = (e: MouseEvent) => {
			const t = e.target as Element | null;
			if (t?.closest?.('[data-pm-close]')) openDropdown = false;
		};
		node.addEventListener('click', onClick);
		return () => node.removeEventListener('click', onClick);
	}
	/** focus moving OUT of the menu or its trigger (to a real element) closes it */
	function dropdownFocusOut(e: FocusEvent) {
		const to = e.relatedTarget as Node | null;
		if (!to) return;
		if (dropdownEl?.contains(to) || triggerEl?.contains(to)) return;
		openDropdown = false;
	}
	// 40 F1: on the phone the profile menu is a SHEET above the bottom bar — NOT a top-layer
	// popover there, because nothing can sit above the top layer and the bar's raised Play circle
	// must (the sheet carries no `popover` attribute on the phone, see the markup). It wears the
	// shared grab bar: resize (remembered, `profileSheetH`; 0 = fit the content), swipe away.
	let profileH = $state(readSheetH('profileSheetH', 0));
	function profileResize(h: number, done: boolean) {
		profileH = Math.round(h);
		if (done) saveSheetH('profileSheetH', profileH);
	}
	/** mount: enter the top layer, place, and listen for the ways out */
	function dropdownAttach(node: HTMLElement) {
		dropdownEl = node;
		try {
			if (node.hasAttribute('popover')) node.showPopover?.();
		} catch {}
		placeDropdown();
		// "outside" is decided by where the PRESS started: the panel's own avatar circle sits
		// in the top layer exactly over the trigger, so the press that opens the menu ends on
		// that circle and Chrome targets its click at the two elements' common ancestor —
		// outside both, which closed the menu it had just opened.
		// (true at mount: the press that opened us happened before this listener existed)
		let pressInside = true;
		const inside = (path: EventTarget[]) => path.includes(node) || (!!triggerEl && path.includes(triggerEl));
		const onDocDown = (e: PointerEvent) => {
			pressInside = inside(e.composedPath());
		};
		const onDocClick = (e: MouseEvent) => {
			if (pressInside || inside(e.composedPath())) return;
			openDropdown = false;
		};
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== 'Escape') return;
			// fix-batch-1 #23: focus inside the panel goes back to the button that opened it
			const inPanel = !!document.activeElement && node.contains(document.activeElement);
			openDropdown = false;
			if (inPanel) triggerEl?.focus();
		};
		if (focusAccount) {
			focusAccount = false;
			queueMicrotask(() => node.querySelector<HTMLElement>('.cloud-profile button')?.focus());
		}
		if (focusFirstRow) {
			focusFirstRow = false;
			queueMicrotask(() => {
				// the first ROW — not the notch's avatar circle, which only closes the panel again
				const rows = 'a[href], button:not([disabled]), input, [tabindex]:not([tabindex="-1"])';
				const first = node.querySelector<HTMLElement>(`.pm-card :is(${rows})`) ?? node.querySelector<HTMLElement>(rows);
				first?.focus();
			});
		}
		const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(placeDropdown) : null;
		if (triggerEl) ro?.observe(triggerEl);
		window.addEventListener('resize', placeDropdown);
		document.addEventListener('pointerdown', onDocDown, true);
		document.addEventListener('click', onDocClick);
		document.addEventListener('keydown', onKey);
		return () => {
			ro?.disconnect();
			window.removeEventListener('resize', placeDropdown);
			document.removeEventListener('pointerdown', onDocDown, true);
			document.removeEventListener('click', onDocClick);
			document.removeEventListener('keydown', onKey);
			if (dropdownEl === node) dropdownEl = null;
		};
	}
	// the docked Connect bar moves the trigger while the menu may be open
	$effect(() => {
		void $connectDocked;
		void $connectBarHeight;
		void $sidebarGeometry; // 45 N4: the circle moves with a pinned right sidebar
		if (openDropdown) queueMicrotask(placeDropdown);
	});

	// 42 I9 — THE TOP-RIGHT GROUP IS A LAYOUT REGION. Notes, the bell and the peers trigger are
	// drawn here (their panels hang off them) wherever the toolbar's layout record puts them in
	// this group, in its order (CSS `order` — Controls portals any OTHER button placed here into
	// the same flex row with the same numbers); one moved elsewhere or removed is not drawn, and
	// while Edit positions runs Controls draws the whole group's placeholders instead. The folded
	// phone shell keeps the default group (its chrome is the phone bar's).
	// 43 K3: the phone shell keeps the group's default ORDER, but a native the person took out (Edit
	// positions / Customize, on the unfolded screen) stays out here too — hidden stays hidden
	const trSlots = $derived($phoneShell ? { top: TOP_DEFAULT.filter((id) => $toolbarSlots.top.includes(id)), editing: false } : $toolbarSlots);
	// dock-fixes item 8 — the Panels button. panel-gestures item 5: its menu (right-click, a long press on
	// touch) is the generic chrome-button one — `use:chromeButton={'top.panels'}`, registered BOUND in
	// $lib/panelsButton with its own "Show / Hide the sidebars" row on top
	// dock-fixes item 4 — the top row between two columns that both reach it (a pinned left one + a right one under a
	// docked Connect bar: the unfolded N6) can be narrower than the group + the profile. The group then STACKS into a
	// column under the profile, inside the free width, instead of drawing over the left column. The row width is
	// measured only while it is a row (the stacked box would feed its own decision back — the frozen-span rule).
	let trEl = $state<HTMLElement | null>(null);
	let trRowW = 0;
	let trStacked = $state(false);
	function measureTr() {
		if (!trEl || $phoneShell) {
			trStacked = false;
			return;
		}
		if (!trStacked) trRowW = trEl.offsetWidth;
		const g = $sidebarGeometry;
		const free = window.innerWidth - (g?.freeTopLeft ?? 0) - (g?.freeTopRight ?? 0);
		// the group sits one tile + one gap in from the corner's inset (the profile's place, 103 H15's grid) and wants
		// the grid's inset clear of the left column
		const { inset, tile, gap } = hudGrid();
		trStacked = !!trRowW && free < trRowW + inset + tile + gap + inset;
	}
	$effect(() => {
		void $sidebarGeometry;
		void $toolbarSlots;
		void $panelsButtonShown;
		const t = setTimeout(measureTr, 0);
		window.addEventListener('resize', measureTr);
		return () => {
			clearTimeout(t);
			window.removeEventListener('resize', measureTr);
		};
	});

	const trOrder = (id: string) => slotOrder(trSlots.top, id);
	const trShown = (id: string) => !trSlots.editing && trOrder(id) != null;
</script>

<!--
	ONE ROW, TWO VIEWS. The flat list and the Rooms grouping draw the same peer — the
	avatar, the id, the mode/scene chips, the role control, Watch or Go to — so the row
	is a snippet rather than a second copy that drifts on the next thing added to either.

	`self` replaces the old `i === 0`: index 0 IS us in the flat roster, but a grouped
	row sits wherever its room is, so the caller has to say. `showScene` is off in the
	Rooms view for the same reason a filename is not repeated inside its own folder —
	the header already names the scene.
-->
<!-- 38 R11: the avatar circle (was flowbite's <Avatar>): an <img> when there is a picture,
	 else the same silhouette in a circle — same element shapes the suites and phone.css read -->
<!-- `cls` carries the FILL: a list row takes the translucent --surface-active, the profile
     circle over the 3D viewport an opaque one (translucent, the light theme's dark silhouette
     vanished into the scene) -->
{#snippet avatarImg(src: string | undefined, cls: string)}
	<!-- 80a-fix4-ui O4 (owner 2026-11-20): the profile button wears the burger button's shape exactly: the same 44 px
	     tile (--hud-fab), the same corner radius (rounded-xl) and the logo's inset mirrored on the right -->
	{#if src}
		<img alt="" {src} class="pm-avatar relative flex items-center justify-center overflow-hidden rounded-xl object-cover text-text-2 {cls}" />
	{:else}
		<div class="pm-avatar relative flex items-center justify-center overflow-hidden rounded-xl text-text-2 {cls}">
			<svg class="h-full w-full" fill="currentColor" viewBox="0 0 16 16" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"
				><path fill-rule="evenodd" d="M8 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z" clip-rule="evenodd"></path></svg
			>
		</div>
	{/if}
{/snippet}

{#snippet peerRow(user: any, self: boolean, showScene: boolean)}
	<!-- 41b H15: ONE row per peer — avatar · name over ONE muted line (where they are, their role, the
	     small facts; the place ellipsizes first, so nothing wraps) · actions on the right. The name
	     ellipsizes too and carries the full name as its tooltip. -->
	<!-- 55 A9: the ROW opens the peer menu — right-click, a touch long-press, or the
	     context-menu key / Shift+F10 once it has focus (it is a tab stop for that reason). -->
	<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
	<div
		class="peers-row rounded {$specatorMode === user[0]
			? 'bg-accent-soft'
			: 'hover:bg-surface-hover'}"
		class:peers-row-hidden={!self && $hiddenPeers.includes(user[0])}
		class:peers-row-focus={focusId === user[0]}
		data-focus={focusId === user[0] ? 'true' : null}
		data-peer-id={user[0]}
		role="group"
		tabindex="0"
		aria-label={displayName(user) + (self ? ' (you)' : '') + ' — menu: Shift+F10'}
		oncontextmenu={(e) => rowContextMenu(e, user[0], self)}
		onkeydown={(e) => rowKeydown(e, user[0], self)}
		onpointerdown={(e) => rowPointerDown(e, user[0], self)}
		onpointermove={rowPointerMove}
		onpointerup={rowPointerEnd}
		onpointercancel={rowPointerEnd}
		onclickcapture={rowClickCapture}
		onclick={(e) => rowClick(e, user[0], self)}
		title={self ? 'Your card' : 'Open ' + (user[1] || 'their') + ' card'}
	>
		<!-- 78 PL33: their photo, else their colour + initial, ringed in their lock / cursor colour; a speaking ring while they talk -->
		<PeerAvatar id={user[0]} row={user} size={32} speaking={$speakingPeers.includes(user[0])} />
		<div class="peer-info">
			<div class="peer-name">
				<span class="truncate" title={displayName(user)}>{displayName(user)}</span>
				{#if kindOfRow(user) === 'agent'}
					<!-- 55 A7: an AI agent is not a person — no character, the robot and "AI" instead -->
					<span class="peer-ai" title="AI agent — joined over MCP or an agent link; it has no character"
						><Icon name="bot" size={16} aria-hidden="true" />AI</span
					>
				{/if}
				{#if self}<span class="peer-you">(you)</span>{/if}
				{#if presenceOf(user)}
					<!-- uir-people: their status (a shape AND a colour, 53 A2) -->
					<span class="peer-presence" data-presence={presenceOf(user)} title={PRESENCE_LABEL[presenceOf(user) || 'available']}
						><Icon name={PRESENCE_ICON[presenceOf(user) || 'available']} size={16} aria-hidden="true" /><span class="sr-only">{PRESENCE_LABEL[presenceOf(user) || 'available']}</span></span
					>
				{/if}
				<!-- 77 C3: this person lets the session caption their voice -->
				{#if $consentingSpeakers.includes(user[0])}<span class="peer-cc" title={self ? 'Your voice is captioned for the session (Settings ▸ Accessibility ▸ Live captions)' : 'Allows live captions of their voice'} aria-label="Live captions on">CC</span>{/if}
			</div>
			<div class="peer-meta">
				<!-- P2b: where this peer is. Absent means we have not been told — which is
				     not the same as "nowhere", so it renders nothing rather than guessing.
				     `{@const}` may only be the IMMEDIATE child of a block, so the expression is
				     repeated in the `{#if}` and named inside it — the mode chip below does the
				     same, for the same reason. -->
				{#if showScene && chipFor($peerScenes, $currentLevel, user[0], self)}
					{@const sceneName = chipFor($peerScenes, $currentLevel, user[0], self)}
					<span
						class="scene-chip"
						class:scene-chip-here={sceneName === ($currentLevel?.name ?? null)}
						title={self
							? 'The scene you have open'
							: sceneName === UNNAMED
								? 'They have not saved a scene — you share one world until they do.'
								: 'In ' + sceneName}>{sceneName}</span
					>
				{/if}
				{#if ri && (self || !ri.amAdmin)}
					<span class="role-badge" data-role={self ? ri.myRole : ri.roleOf(user[0])} title={self ? 'Your role' : 'Their role'}>{self ? ri.myRole : ri.roleOf(user[0])}</span>
				{/if}
				<!-- 21-F3: play-mode presence. `{@const}` may only be the IMMEDIATE
					 child of a block, so the mode is resolved in the `{#if}` and
					 named inside it. -->
				{#if modeOf($peerPlayModes, $isLocked, user[0], self) === 'playing' || roundRunning}
					{@const pmode = modeOf($peerPlayModes, $isLocked, user[0], self)}
					<span
						class="mode-chip"
						data-mode={pmode}
						title={pmode === 'playing' ? 'In play mode' : 'In the editor, not playing'}>{pmode}</span
					>
				{/if}
				{#if user[3]}<span class="text-ink-warn">▸ {shortId(user[3])}</span>{/if}
				{#if !self && $hiddenPeers.includes(user[0])}<span class="peer-hidden-chip" title="Hidden on your screen — open their menu to show them again"><Icon name="eye-off" size={16} aria-hidden="true" /></span>{/if}
				{#if $mutedPeers.includes(user[0])}<span title="Muted"><Icon name="volume-x" size={16} aria-hidden="true" /></span>{/if}
				{#if $peerHands[user[0]]?.active}<span title="In VR"><Icon name="glasses" size={16} aria-hidden="true" /></span>{/if}
				{#if !self && $peerQuality[user[0]]}
					{@const q = $peerQuality[user[0]]}
					<!-- 78 PL31 (O7): "relayed" is a fact, not a fault — it rides the tooltip, and shows only on a slow link -->
					<span
						title={(q.rtt != null ? `${Math.round(q.rtt)} ms round-trip` : 'measuring…') + (q.relayed ? ' · relayed through a TURN server' : '')}
						style="color: {qColor(q.level)}">{qGlyph(q.level)}{q.rtt != null ? ` ${Math.round(q.rtt)}ms` : ''}</span
					>
					{#if q.relayed && q.level === 'bad'}<span class="text-ink-warn" title="Relayed through a TURN server">relayed</span>{/if}
				{/if}
				<span class="peer-id" title={user[0]}>{shortId(user[0]).toUpperCase()}</span>
			</div>
		</div>
		<div class="peer-actions">
		{#if ri && ri.amAdmin && !self}
			<button type="button" class="role-badge role-btn" data-role={ri.roleOf(user[0])} aria-haspopup="listbox" aria-expanded={roleMenuFor === user[0]} title="Change role" onclick={(e) => toggleRoleMenu(e, user[0])}>{ri.roleOf(user[0])}<Icon name="chevron-down" size={16} class="role-caret" aria-hidden="true" /></button>
		{/if}
		{#if !self && $cameraPreviews[user[0]] && !watchBlockedBy($peerScenes, $currentLevel?.name ?? '', user[0], $sessionHost)}
			<!-- 16-P5: this peer is looking through a scene camera — you can join.
			     P2b: not across scenes — the camera MARKER lives in their scene, so
			     there would be nothing here to look through. -->
			<button
				class="peer-watch peer-preview shrink-0 rounded px-2 py-0.5 text-xs bg-surface-active text-text hover:bg-border-strong"
				title={`Previewing ${previewLabel($cameraPreviews[user[0]])} — click to look through it too`}
				onclick={() => { joinPeerPreview(user[0]); peersPanelOpen.set(false); }}
			>
				<Icon name="camera" size={16} class="mr-1" aria-hidden="true" />{previewLabel($cameraPreviews[user[0]])}
			</button>
		{/if}
		{#if !self}
			<!-- R22 round 36 (rooms): `$sessionHost` is PASSED, not read through get() — it is
				 what resolves the session's unnamed world to a room, and a component that read
				 it any other way would stop re-rendering when the host changed. -->
			{@const away = watchBlockedBy($peerScenes, $currentLevel?.name ?? '', user[0], $sessionHost)}
			{#if privateRow($peerScenes, user[0], self)}
				<!-- R22 round 35: a peer in a scene of its own. Watch cannot reach them and
					 neither can Go to — there is no name and no hash to travel by, which is the
					 whole point. R22 (Deleted keeps its structure, user): the disabled Watch that
					 used to sit here is GONE. The disabled-with-the-reason rule (21-G5) is for a
					 control that will work again once something changes; in this row Watch can
					 never work — the peer has to share the scene first, and the button that
					 asks them to is the one beside it — so a permanently grey Watch was a second
					 button saying nothing. Request access takes its place. -->
				<button
					class="peer-request shrink-0 rounded px-2 py-0.5 text-xs {$sceneAccessAsked.includes(user[0])
						? 'bg-surface-2 text-text-faint'
						: 'bg-surface-active text-text hover:bg-border-strong'}"
					disabled={$sceneAccessAsked.includes(user[0])}
					title={$sceneAccessAsked.includes(user[0])
						? 'Asked — they decide'
						: 'Ask them to share this scene with the session'}
					onclick={() => askForScene(user[0])}
				>
					{$sceneAccessAsked.includes(user[0]) ? 'Requested…' : 'Request access'}
				</button>
			{:else if away === UNNAMED_ROOM}
				<!-- R22 round 36 (rooms): they are in the SESSION'S OWN WORLD and we are not.
					 Go to cannot reach it — it travels by hash and by name, and this room has
					 neither, which is precisely what made it invisible to the gate until now.
					 Join is the `rejoinSession` path generalised beyond privacy: leave the
					 named scene, take the session's world back, and ask the peers standing in
					 it for what it holds. -->
				<button
					class="peer-join shrink-0 rounded bg-surface-active px-2 py-0.5 text-xs text-text hover:bg-border-strong"
					title="In the session's world — go back there"
					onclick={() => doJoinWorld()}
				>
					<Icon name="arrow-right" size={16} class="mr-1" aria-hidden="true" />Join
				</button>
			{:else if away}
				<!-- R22 round 30 B2: they are demonstrably in ANOTHER SCENE, so Watch cannot
					 reach them — it would attach your camera to a world you do not have
					 loaded. The disabled button said so and left you to find that scene
					 yourself; this offers the one thing that DOES work, which is to go there. -->
				<button
					class="peer-goto shrink-0 rounded bg-surface-active px-2 py-0.5 text-xs text-text hover:bg-border-strong"
					title={'In ' + away + ' — travel to their scene'}
					onclick={() => goToScene(user[0])}
				>
					<Icon name="arrow-right" size={16} class="mr-1" aria-hidden="true" />Go to
				</button>
			{:else}
				<button
					class="peer-watch shrink-0 rounded px-2 py-0.5 text-xs {away
						? 'bg-surface-2 text-text-faint'
						: $specatorMode === user[0]
							? 'bg-accent-fill text-on-accent'
							: 'bg-surface-active text-text hover:bg-border-strong'}"
					disabled={!!away}
					title={away
						? 'In ' + away + ' — open that scene to watch them'
						: $specatorMode === user[0]
							? 'Watching (exit from the banner)'
							: 'Watch this peer'}
					onclick={() => { specate(user[0]); peersPanelOpen.set(false); }}
				>
					<Icon name="eye" size={16} class="mr-1" aria-hidden="true" />{$specatorMode === user[0] ? 'Watching' : 'Watch'}
				</button>
				{#if !$phoneShellActive && kindOfRow(user) !== 'agent'}
					<!-- 78 PL31 (O4): Go to beside Watch — fly the camera to stand by their avatar (same scene; on a
					     phone it stays in ⋯). Not .peer-goto: that class is the travel-to-their-scene button. -->
					<button
						type="button"
						class="peer-find peer-icon-btn"
						title={'Go to ' + displayName(user) + ' — fly your camera to them'}
						aria-label={'Go to ' + displayName(user)}
						onclick={() => goToPeer(user[0])}
					><Icon name="locate-fixed" size={16} aria-hidden="true" /></button>
				{/if}
			{/if}
		{/if}
		<!-- 78 PL31 (O4): the peer menu as a visible button on every row (it was right-click / long-press only) -->
		<button
			type="button"
			class="peer-more peer-icon-btn"
			title={self ? 'Your menu' : 'More for ' + displayName(user)}
			aria-label={self ? 'Your menu' : 'More for ' + displayName(user)}
			aria-haspopup="menu"
			onclick={(e) => rowMoreClick(e, user[0], self)}
		><Icon name="ellipsis" size={16} aria-hidden="true" /></button>
		</div>
	</div>
{/snippet}

<!-- when Connect docks to a full-width top bar, drop this corner chrome below it (plus
	 its tab strip when pinned) so nothing overlaps — connectBarHeight is the bar's height -->
<!-- 42 I2: a FULL-HEIGHT right sidebar takes the corner — the cluster moves inward by its width.
     45 N3: in ONE frame (no `right` transition): the user asked for no animation on the profile and the top
     clusters when a sidebar opens, closes or hides -->
<!-- dock-fixes (owner 2026-11-08): ANY right column that reaches this row (pinned, or tucked under a docked Connect
     bar) takes the corner — the group drew over the column's header before (--sb-free-top-right, $lib/sidebars) -->
<div class="top-right-chrome" style="position: fixed; right: var(--sb-free-top-right, 0px); z-index: var(--z-chrome-top); top: {$connectDocked ? $connectBarHeight + 'px' : '0px'};">
	<!-- 38 R8: one glass group (styles/hud.css) — notes, notifications, peers — sitting just
	     left of the profile circle, which keeps its own place (its dropdown is anchored to it) -->
	<div id="hud-tr" bind:this={trEl} class="tp-ui hud-glass hud-tr" class:tr-stacked={trStacked} style="position: absolute; top: var(--hud-inset); right: calc(var(--hud-inset) + var(--hud-tile) + var(--hud-gap)); z-index: 2;" role="toolbar" aria-label="Notes, notifications and people" use:roving={{ item: '.hud-cell:not(.hud-edit-item):not(.hud-edit-add)', axis: 'x' }}>
	<!-- E2: scene-notes drawer toggle -->
	{#if trShown('notes')}
	<button
		id="notes-toggle"
		class="hud-cell"
		class:on={$notesDrawerOpen}
		style:order={trOrder('notes')}
		title="Scene notes"
		aria-label="Scene notes"
		onclick={() => notesDrawerOpen.update((v) => !v)}
	>
		<Icon name="sticky-note" size={20} aria-hidden="true" />
	</button>
	{/if}
	<!-- E1: notifications bell + history panel -->
	{#if trShown('notifications')}
	<div class="hud-tr-slot" style:order={trOrder('notifications')}>
		<NotificationCenter />
	</div>
	{/if}
<!-- CN: gate on LIVE connections (openedPeers), not the roster — userdata is
	 populated optimistically at dial time, which showed a phantom peer while an
	 outbound request was still pending.
	 21-G5: OR on cross-scene presence — being alone in YOUR scene is exactly when
	 "where is everyone" matters, and a popover that only exists once somebody is
	 already in your mesh could never show you the people who are not. -->
{#if trShown('peers') && (($userdata && $userdata.length > 1 && $peers && $peers.openedPeers?.size > 0) || crossRooms.length > 0 || inviteRows.length > 0 || $blockedPeers.length > 0 || $olderPeers.length > 0)}
	<div class="relative flex items-center gap-1" style:order={trOrder('peers')}>
		{#if flatAgents.length && !connectBarShowsAgents}
			<!-- 1.92.1 B/C, 1.93 O1: the agents sign, only while the Connect bar (whose one agent icon lists them) is
			     hidden; a press opens the list at its Agents section -->
			<button
				type="button"
				id="peers-agents-trigger"
				class="hud-cell hud-tr-agents"
				title={'Agents (' + flatAgents.length + ')'}
				aria-label={'Agents (' + flatAgents.length + ')'}
				onclick={() => {
					peerListFocus.set({ section: 'agents', at: Date.now() });
					peersPanelOpen.set(true);
				}}><Icon name="bot" size={20} aria-hidden="true" /><span class="hud-tr-count">{flatAgents.length}</span></button
			>
		{/if}
		<!-- compact trigger: a few stacked avatars + the peer count -->
		<button
			id="peers-trigger"
			class="hud-cell hud-tr-peers"
			class:on={$peersPanelOpen}
			title="Connected peers"
			aria-label={'People here: ' + $sessionPeople.peopleCount}
			onclick={() => peersPanelOpen.update((v) => !v)}
		>
			<!-- 1.93 B2: the people icon always stands by its number (a bare "1" read as nothing) -->
			<Icon name="users" size={20} aria-hidden="true" />
			{#if trPeople.length}
				<div class="flex items-center gap-1.5 px-0.5">
					{#each trPeople as user (user[0])}
						<PeerAvatar id={user[0]} row={user} size={22} speaking={$speakingPeers.includes(user[0])} class="hud-tr-av" />
					{/each}
				</div>
			{/if}
			<span class="hud-tr-count">{$sessionPeople.peopleCount}</span>
		</button>

		{#if $peersPanelOpen}
			<div class="peers-backdrop fixed inset-0" style="z-index: 1;" role="presentation" onclick={() => { peersPanelOpen.set(false); roleMenuFor = null; }}></div>
			<!-- 41b H15: the same tool window as the notification centre beside it (ui/WindowChrome:
			     title + count + actions + close), and as wide as its rows need — 320 px at least,
			     growing to fit a long name or place up to 420 px, where the rows ellipsize. On a
			     phone the shell frames it as a DRAWER like the notifications (grab bar, swipe down). -->
			<div id="peers-popover" data-key-scope="panel" class="peers-pop absolute right-0 top-11" style="z-index: 3; {$connectDocked ? `position: fixed; top: ${$connectBarHeight + 44}px; right: 8px; left: auto;` : ''}">
				<WindowChrome
					size="tool"
					title="Connected"
					elevated
					padded={false}
					onclose={() => {
						peersPanelOpen.set(false);
						roleMenuFor = null;
					}}
				>
				<!-- SELF-INCLUSIVE, in both places. The trigger badge and the header count the
					 same thing and disagreed by one: the badge said 4 while the list drew 5
					 rows. "Connected" is the people in the session, and you are one of them. -->
				{#snippet actions()}
					<!-- R22 round 30 B2: ALL or ROOMS. One mesh can hold several scenes now, so
						 "who is here" and "who is WHERE" became two questions; this answers the
						 second. The armed half is `aria-pressed`, so the styling and the
						 accessibility tree cannot disagree (the tp-seg contract). -->
					<div class="tp-seg" role="group" aria-label="Peers view" use:roving={SEG_ROW}>
						<button
							id="peers-view-flat"
							class="tp-seg-btn"
							aria-pressed={peersView === 'flat'}
							title="Every peer in one list"
							onclick={() => setPeersView('flat')}>All</button
						>
						<button
							id="peers-view-rooms"
							class="tp-seg-btn"
							aria-pressed={peersView === 'rooms'}
							title="Grouped by the scene each peer is standing in"
							onclick={() => setPeersView('rooms')}>Rooms</button
						>
					</div>
				{/snippet}
				{#if cardFor}
					<div class="peers-body peers-card-body" use:minimalScroll>
						{#key cardFor.peerId}
							<PersonCard
								peerId={cardFor.peerId}
								self={cardFor.self}
								items={peerMenuRows({ x: cardFor.x, y: cardFor.y, peerId: cardFor.peerId, self: cardFor.self, row: null } as any)}
								where={chipFor($peerScenes, $currentLevel, cardFor.peerId, cardFor.self)}
								onback={() => (cardFor = null)}
								onshowediting={() => showEditing(cardFor!.peerId)}
								onopensettings={() => {
									peersPanelOpen.set(false);
									settingsSection.set('interface');
									settingsOpen.set(true);
								}}
							/>
						{/key}
					</div>
				{:else}
				<div class="peers-body">
				<!-- R22 round 35: OUR OWN private state, said once at the top rather than as a
					 badge on our row — it is a fact about this whole list (nobody in it can see
					 what we are editing), and it is where the two ways out belong. Share keeps
					 us here and lets everybody in; Rejoin takes us to them. -->
				{#if $currentLevel?.private}
					<div id="peers-private-note" class="peers-private-note">
						<span class="truncate"
							>Editing <b>{$currentLevel.name}</b> privately — nobody here can see it.</span
						>
						<div class="peers-private-actions">
							<button
								id="peers-share-scene"
								class="peers-private-btn"
								title="Share this scene with everyone in the session — its name, and the world in it"
								onclick={doShareScene}>Share with session</button
							>
							<button
								id="peers-rejoin"
								class="peers-private-btn"
								title="Leave this scene and stand where the session is"
								onclick={doRejoin}>Rejoin session</button
							>
						</div>
					</div>
				{/if}
				<div class="peers-scroll" use:minimalScroll>
				{#if peersView === 'rooms'}
					{#each peerGroups as group (group.key)}
						<!-- an inert header, not a folder: a room is where somebody is standing and
							 there is nothing to walk into — the flat list is one press away. -->
						<div class="peers-room-head" data-mine={group.mine ? 'true' : null} title={group.title}>
							<span class="truncate">{group.label}</span>
							<span class="peers-room-count">({group.users.length})</span>
							{#if group.mine}<span class="peers-room-mine">— your room</span>{/if}
						</div>
						{#each group.users as user (user[0])}
							{@render peerRow(user, user[0] === selfId, false)}
						{/each}
					{/each}
				{:else}
					{#each flatPeople as user, i (user[0])}
						{@render peerRow(user, i === 0, true)}
					{/each}
					{#if flatAgents.length}
						<!-- 1.92.1 C: the agents, grouped (the Connect bar's +N lands here) -->
						<div class="peers-room-head" id="peers-agents">
							<span class="truncate">Agents</span>
							<span class="peers-room-count">({flatAgents.length})</span>
						</div>
						{#each flatAgents as user (user[0])}
							{@render peerRow(user, false, true)}
						{/each}
					{/if}
				{/if}
				</div>
				<!-- 55 A4: ACTIVE INVITES — each one revocable, all at once too. A revoke stops new uses at
					 once; on cloud builds the peers it let in lose the edit it granted. -->
				{#if inviteRows.length}
					<div class="mt-1 border-t border-border pt-1" id="peers-invites">
						<div class="peers-inv-head">
							<span>Invites</span>
							<button type="button" id="peers-invite-new" class="peers-inv-btn" title="Create another invite link" onclick={() => inviteSheet.set('person')}>New…</button>
							<button type="button" id="peers-revoke-all-invites" class="peers-inv-btn peers-inv-danger" title="Every invite link stops working" onclick={revokeAllInvites}>Revoke all</button>
						</div>
						{#each inviteRows as inv (inv.id)}
							<div class="peers-inv-row" data-invite={inv.id} data-state={inv.state} data-kind={inv.kind}>
								<Icon name={inv.kind === 'agent' ? 'bot' : 'user-plus'} size={16} aria-hidden="true" />
								<span class="min-w-0 flex-1 truncate" title={inviteText(inv)}>{inviteText(inv)}</span>
								<button type="button" class="peers-inv-btn peers-inv-danger peers-inv-revoke" title="This link stops working" onclick={() => revokeInvite(inv.id)}>Revoke</button>
							</div>
						{/each}
					</div>
				{/if}
					<!-- 55 A9: who this session refuses, and the way back in. A moderator sees Allow
					     back; anyone else only that the list exists (it is the host's decision). -->
					{#if $blockedPeers.length}
						<div id="peers-blocked" class="mt-1 border-t border-border pt-1">
							<div class="peers-room-head">
								<span class="truncate">Blocked</span>
								<span class="peers-room-count">({$blockedPeers.length})</span>
							</div>
							{#each $blockedPeers as b (b.peerId)}
								<div class="peers-row peers-blocked-row rounded" data-peer-id={b.peerId}>
									<div class="peer-info">
										<div class="peer-name"><span class="truncate" title={b.name}>{b.name || shortId(b.peerId)}</span></div>
										<div class="peer-meta"><span class="peer-id" title={b.peerId}>{shortId(b.peerId)}</span><span>removed for this session</span></div>
									</div>
									{#if mayModerate}
										<div class="peer-actions">
											<button
												type="button"
												class="peer-allow-back shrink-0 rounded bg-surface-active px-2 py-0.5 text-xs text-text hover:bg-border-strong"
												data-peer-id={b.peerId}
												title="Let them ask to join this session again"
												onclick={() => allowBack(b.peerId)}>Allow back</button
											>
										</div>
									{/if}
								</div>
							{/each}
						</div>
					{/if}
					<!-- 101 F1: a peer on an OLDER session protocol was refused before any scene data moved;
					     this is the one place it shows on this side (it sees "Reload to update"). -->
					{#if $olderPeers.length || noSlotShaderPeers || noLatticePeers}
						<div id="peers-older" class="mt-1 border-t border-border pt-1">
							{#if noSlotShaderPeers}
								<div id="peers-older-slots" class="peers-row peers-older-row rounded">
									<Icon name="refresh-cw" size={16} aria-hidden="true" />
									<div class="peer-info">
										<div class="peer-meta"><span class="truncate">{noSlotShaderPeers + (noSlotShaderPeers === 1 ? ' person here uses' : ' people here use') + ' an older version — they do not see per-slot shaders'}</span></div>
									</div>
								</div>
							{/if}
							{#if noLatticePeers}
								<div id="peers-older-deform" class="peers-row peers-older-row rounded">
									<Icon name="refresh-cw" size={16} aria-hidden="true" />
									<div class="peer-info">
										<div class="peer-meta"><span class="truncate" title="They see each object as it was bent when they joined, and Apply waits until everyone is on this version">{noLatticePeers + (noLatticePeers === 1 ? ' person here uses' : ' people here use') + ' an older version — they do not see deform changes'}</span></div>
									</div>
								</div>
							{/if}
							{#each $olderPeers as o (o.peerId)}
								<div class="peers-row peers-older-row rounded" data-peer-id={o.peerId}>
									<Icon name="refresh-cw" size={16} aria-hidden="true" />
									<div class="peer-info">
										<div class="peer-meta"><span class="truncate" title={o.peerId}>{(o.name || shortId(o.peerId)) + ' needs to reload (older version)'}</span></div>
									</div>
								</div>
							{/each}
						</div>
					{/if}
				<!-- 21-F3: the ADMIN half of "the game resets only when everyone has left
					 play, or an admin resets it". Offered only when there is a game to
					 reset, and DISABLED (with the reason in its tooltip) for anyone who is
					 not entitled — an admin where a roles plugin says so, the session host
					 otherwise. The flow node behind "Reset the game" is deliberately NOT
					 gated: a node in a replicated graph is the author's intent, not an
					 administrative act. -->
				{#if gameInUse}
					<div class="mt-1 border-t border-border pt-1">
						<button
							id="reset-game"
							type="button"
							class="reset-game-btn"
							disabled={!canReset}
							title={canReset
								? 'Send everyone back to the game menu'
								: ri
									? 'Only an admin can reset the game'
									: 'Only the session host can reset the game'}
							onclick={doResetGame}>Reset game</button
						>
					</div>
				{/if}
				<!-- 21-G5 (F7): CROSS-SCENE PRESENCE — who is in the project's OTHER
					 rooms/scenes, published by the rooms plugin (null in OSS = nothing
					 renders). Watch is DISABLED with the reason, not hidden: it cannot
					 reach a peer outside this mesh, and a dead button with no explanation
					 is how that gets filed as a bug. Invite's transport belongs to the
					 plugin; the button renders only when it provides one. -->
				{#if crossRooms.length}
					<!-- 94 SP6: under their OWN heading. These are the project's listed (public) live rooms,
						 not people in your session — on a fresh page they used to read as your session's
						 roster (83-batch3 finding 1). -->
					<div class="mt-1 border-t border-border pt-1" id="cross-scene-presence" role="group" aria-labelledby="cross-scene-heading">
						<h3 id="cross-scene-heading" class="cross-scene-heading px-1.5 pt-1 text-xs font-semibold text-text-2">Public rooms</h3>
						<p class="px-1.5 pb-1 text-xs text-text-faint">Live rooms anyone can join — not part of your session.</p>
						{#each crossRooms as room (room.id)}
							<div class="px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-text-faint">
								in {room.scene || room.name || 'another scene'}
							</div>
							{#each room.members ?? [] as m (m.peerId)}
								<!-- 94 SP6: its own row, not `.peers-row` — that is the roster's 3-column grid
									 (avatar | info | actions), which put the mode chip in the stretching column -->
								<div class="cross-scene-row flex items-center gap-2 rounded px-1.5 py-1">
									<span class="min-w-0 flex-1 truncate text-sm" title={m.name || m.peerId}
										>{m.name || String(m.peerId ?? '').slice(0, 6)}</span
									>
									<span class="mode-chip" data-mode={m.mode === 'playing' ? 'playing' : 'editor'}
										>{m.mode === 'playing' ? 'playing' : 'editor'}</span
									>
									<button
										class="rounded px-1.5 py-0.5 text-xs text-text-faint"
										disabled
										title="In another scene — Watch cannot reach a peer outside your session. Join their room to watch."
										>Watch</button
									>
									{#if typeof $scenePresence?.invite === 'function'}
										<button
											class="cross-scene-invite rounded bg-accent-fill px-1.5 py-0.5 text-xs text-on-accent hover:brightness-110"
											title="Ask them to join your scene — they get a toast; accepting connects them to your session"
											onclick={() => $scenePresence.invite(m.peerId, room)}>Invite</button
										>
									{/if}
								</div>
							{/each}
						{/each}
					</div>
				{/if}
				<!-- open-core (M1d): cloud plugin roles section. Empty in the OSS
					 build; the cloud plugin fills it via cloudApi.mountUsersSection(). -->
				{#if $usersSlot}
					<div class="mt-1 border-t border-border pt-1">
						<CloudSlot mount={$usersSlot} />
					</div>
				{/if}
				</div>
				{/if}
				</WindowChrome>
			</div>
			<!-- role dropdown — PORTALED to <body> (fixed position) so it isn't clipped by
				 the peers list's overflow container -->
			{#if roleMenuFor && ri && ri.amAdmin}
				{@const pid = roleMenuFor}
				<div use:portal class="role-menu role-menu-portal" role="listbox" style="top:{roleMenuPos.top}px; right:{roleMenuPos.right}px;">
					{#each ri.order as r}
						<button type="button" class="role-menu-item" class:sel={ri.roleOf(pid) === r} role="option" aria-selected={ri.roleOf(pid) === r} onclick={(e) => { e.stopPropagation(); ri.setRole(pid, r); roleMenuFor = null; }}><span class="role-badge" data-role={r} style="pointer-events:none">{r}</span>{#if ri.roleOf(pid) === r}<Icon name="check" size={16} class="role-check" aria-hidden="true" />{/if}</button>
					{/each}
				</div>
			{/if}
		{/if}
	</div>
{/if}
	<!-- dock-fixes item 8 (owner 2026-11-08): the PANELS button — shows / hides both sidebars ($lib/panelsButton),
	     the last cell of the group, beside the profile. On by default on a touch screen with sidebars; its menu
	     (right-click, a long press on touch) hides it, Settings ▸ Interface ▸ Panels button brings it back -->
	{#if $panelsButtonShown && !trSlots.editing}
	<button
		id="panels-toggle"
		class="hud-cell"
		class:on={$panelsOpen}
		style:order={900}
		aria-pressed={$panelsOpen}
		aria-label={$panelsOpen ? 'Hide the sidebars' : 'Show the sidebars'}
		title={$panelsOpen ? 'Hide the sidebars (their tabs stay open) — right-click or long-press for more' : 'Show the sidebars — right-click or long-press for more'}
		onclick={() => togglePanels()}
		use:chromeButton={'top.panels'}
	>
		<Icon name="columns-3" size={20} aria-hidden="true" />
	</button>
	{/if}
	</div>
	<!-- main profile button: a single clean Avatar (no href -> no navigation bug; no
		 3-branch) that picks the effective avatar (custom upload > stored > cloud
		 account > default). This is the dropdown trigger. -->
	<!-- The panel anchors to THIS wrapper, not to #avatar-menu: that is an invisible
	     208px-wide flex box whose right edge merely COINCIDES with the circle (both are
	     inset 20px), so any width or zoom that broke the coincidence slid the menu
	     sideways — reported as "on mobile the menu shifts to the right edge". Anchored to
	     the circle, the panel's right edge IS the circle's right edge by construction.
	     It also stops that invisible box from catching clicks across the whole
	     top-right corner. -->
	<div id="avatar-menu" class="mr-5 flex w-52 items-center md:order-2">
		<div class="flex items-center space-x-3">
			<!-- tabindex 0 + press semantics. fix-batch-1 #23 (53-int Q5): it opened on FOCUS too (what
			     flowbite's Popper did), so Tab walked the whole panel — sign-in and every link on a cloud
			     build. Now the ARIA menu-button pattern: Tab passes it, Enter / Space / ↓ open it and move
			     focus to its first row, Escape closes it and gives focus back here. -->
			<div
				id="avatar-trigger"
				bind:this={triggerEl}
				role="button"
				tabindex="0"
				aria-label="Profile and account"
				aria-haspopup="true"
				aria-expanded={openDropdown}
				style="position: absolute; top: var(--hud-inset); right: var(--hud-inset); cursor: pointer; z-index: 4; line-height: 0;"
				onmousedown={() => (openDropdown = !openDropdown)}
				onkeydown={triggerKey}
				onfocusout={dropdownFocusOut}
			>
				{@render avatarImg(effAvatar || undefined, 'bg-surface-2 h-[var(--hud-tile)] w-[var(--hud-tile)] border-2 border-border-strong')}
			</div>
		</div>
	</div>
	<!-- NO z-index will put the profile circle over this panel: it is a TOP-LAYER popover
	     (`popover="manual"`, `:popover-open` — flowbite 1.x's Dropdown was, and 38 R11 kept
	     the mechanism when it replaced the component), and the top layer paints above the
	     entire page whatever the z-index — measured, the panel at 996 covered an avatar at
	     2000. Same family as the modal/top-layer trap in CLAUDE.md. So the circle is drawn
	     INSIDE the panel instead (below), where it rides the same layer; the z-index here
	     only orders it against ordinary chrome. -->
	{#if openDropdown}
		<div
			id="avatar-dropdown"
			use:backClose={() => (openDropdown = false)}
			use:minimalScroll
			popover={$phoneShellActive ? undefined : 'manual'}
			role="tooltip"
			{@attach dropdownAttach}
			in:fade|global={{ duration: motionMs(100), easing: sineIn }}
			onfocusout={dropdownFocusOut}
			class="tp-ui w-72 overflow-visible rounded-lg border border-border bg-surface-2 text-text shadow-sm"
			style="position: fixed; bottom: auto; left: auto; padding-right: 0px; z-index: 1;{$phoneShellActive && profileH ? ` --profile-sheet-h: ${profileH}px;` : ''}"
		>
		{#if $phoneShellActive}
			<SheetGrip class="pm-grip" label="profile menu" height={profileH || dropdownEl?.offsetHeight || 240} onresize={profileResize} onclose={() => (openDropdown = false)} />
		{/if}
		<!-- the profile button, seated in this panel's top-right corner, which takes the button's own radius
		     (80a-fix4-ui O5: across the 1 px border, so it lands exactly on the trigger). Clicking it closes the
		     menu, the same as clicking the trigger again.
		     41b H11: NOT on the phone — there the menu is a bottom sheet, nowhere near the corner,
		     and the avatar is already on screen top right; a second copy in the sheet's header
		     only repeated it (the grab bar and a swipe close the sheet). -->
		{#if !$phoneShellActive}
			<button
				type="button"
				class="pm-seat z-10 cursor-pointer rounded-xl leading-none"
				aria-label="Close profile menu"
				onclick={() => (openDropdown = false)}
			>
				{@render avatarImg(effAvatar || undefined, 'bg-surface-2 h-[var(--hud-tile)] w-[var(--hud-tile)] border-2 border-border-strong')}
			</button>
		{/if}
		<!-- PM (roadmap #14): identity header — name, then the cloud email (or "You") under it.
			 No avatar here (it's already the profile button, seated in the notch on the right).
			 38 R8 (design page "Profile and peers"): the kit's NavRows below, one card. -->
		<!-- profile-notify (direction A): with a cloud plugin and nobody signed in, the line under the name says so -->
		<div class="pm-head" class:pm-head-phone={$phoneShellActive}>
			<span class="pm-name">{effName}</span>
			<span class="pm-sub">{cid?.email || ($profileSlot ? 'Not signed in' : 'You')}</span>
		</div>
		<!-- profile-notify: the groups wear small headings on a desktop (Profile · the plugin's Your stuff · Account);
		     the phone sheet drops them (the proposal's folded layout) -->
		{#if !$phoneShellActive}<div class="pm-group">Profile</div>{/if}
		<div class="pm-card">
			<NavRow
				icon="user"
				label="Customize character"
				onclick={() => {
					characterModalOpen.set(true);
					openDropdown = false;
				}}
			/>
			<NavRow
				icon="settings"
				label="Edit profile…"
				description="Picture and name"
				onclick={() => {
					profileSettingsOpen.set(true);
					openDropdown = false;
				}}
			/>
		</div>
		<!-- open-core (PM): cloud account section — the plugin mounts Sign in/out +
			 preferences here (moved out of the Connect pill). Plain block: the plugin
			 owns its own clicks, so it is NOT a menu row. -->
		{#if $profileSlot}
			<!-- profile-notify: the plugin brings its own groups (kit cards, like .pm-card), so no divider or padding here.
			     A plugin row that opens a window carries `data-pm-close`: the menu closes after its click. -->
			<div class="cloud-profile" class:cloud-profile-phone={$phoneShellActive} {@attach closeOnPluginRows}>
				<CloudSlot mount={$profileSlot} />
			</div>
		{/if}
		</div>
	{/if}
</div>



{#if peerMenu}
	<!-- 55 A9: the peer menu (lib/peerMenu.js builds it; the VR panel renders the same list) -->
	<ContextMenu x={peerMenu.x} y={peerMenu.y} sizeKey="peer" items={peerMenuRows(peerMenu)} onclose={closePeerMenu} />
{/if}
{#if changesMenu}
	<ContextMenu x={changesMenu.x} y={changesMenu.y} sizeKey="peer-changes" items={changesItems(changesMenu.peerId)} onclose={() => (changesMenu = null)} />
{/if}
{#if profileFor}
	{#key profileFor.peerId + profileFor.focus}
		<PeerProfileCard
			peerId={profileFor.peerId}
			focus={profileFor.focus}
			joinedVia={inviteMod?.joinedVia?.(profileFor.peerId) ?? ''}
			onclose={() => (profileFor = null)}
		/>
	{/key}
{/if}

<ModalDialog title="Edit profile" bind:open={$profileSettingsOpen} outsideclose width="md" onkeydown={(e: KeyboardEvent) => { if (e.key === 'Escape') profileSettingsOpen.set(false); }}>

	<!-- 38 R8: kit rows (label left, control right) instead of the boxed label | input table.
	     Same ids, same handlers: #avatar-file / #avatar-preview / #avatar-reset / #peer-id /
	     #update-username. -->
	<div class="modal-content pf-list">
		<div class="pf-row">
			<span class="pf-label">Picture<small>Press it to choose an image</small></span>
			<input type="file" id="avatar-file" style="display: none" onchange={e => avatar_load(e)}/>
			<div class="flex items-center gap-3">
				<!-- reset to the signed-in account's picture (or the default) -->
				{#if avatarImage || (typeof localStorage !== 'undefined' && safeStorage.getItem('avatar'))}
				<UiButton id="avatar-reset" variant="ghost" size="sm" onclick={resetAvatarToDefault}>Reset to {cid?.avatar ? 'account picture' : 'default'}</UiButton>
				{/if}
				<!-- a11y-controls A3: the picture is a real button (Tab, Enter / Space), so the keyboard and a screen reader can change it -->
				<button type="button" id="avatar-pick" class="pf-avatar-btn" aria-label="Choose a picture" title="Choose a picture" onclick={() => document.getElementById('avatar-file').click()}>
				{#if effAvatar}
				<img id="avatar-preview" src={effAvatar} alt="" class="pf-avatar" />
				{:else}
				<svg aria-hidden="true"
				fill="currentColor"
				viewBox="0 0 16 16"
				xmlns="http://www.w3.org/2000/svg"
				class="pf-avatar"
				><path
					fill-rule="evenodd"
					d="M8 9a3 3 0 100-6 3 3 0 000 6zm-7 9a7 7 0 1114 0H3z"
					clip-rule="evenodd"
				></path></svg>
				{/if}
				</button>
			</div>
		</div>
		<div class="pf-row">
			<label class="pf-label" for="update-username">Name<small>What others see above you and in chat</small></label>
			<input
				id="update-username"
				class="tp-field pf-input"
				placeholder={cid?.username ? '' + cid.username : 'Username'}
				bind:value={$username}
				onchange={onUsernameEdited}
			/>
		</div>
		<div class="pf-row">
			<label class="pf-label" for="peer-id">Peer ID<small>Your address in a session</small></label>
			<!-- profile-notify (review decision 11): the id + Copy (it was a disabled field nobody could copy from) -->
			<div class="pf-copy">
				<input
					id="peer-id"
					class="tp-field pf-input pf-mono"
					placeholder={$peers.peer.id}
					disabled
				/>
				<UiButton
					id="peer-id-copy"
					variant="ghost"
					size="sm"
					disabled={!$peers.peer.id}
					onclick={() => {
						void navigator.clipboard?.writeText($peers.peer.id).then(
							() => showToast('Peer ID copied'),
							() => showToast('Could not copy the peer ID')
						);
					}}>Copy</UiButton
				>
			</div>
		</div>
	</div>
</ModalDialog>

<style>
	/* dock-fixes item 4: too narrow a top row between two columns — the group stands in a column under the profile
	   (inline `top / right` place the row, so only !important moves it; the cluster's own placement — Edit positions,
	   `cl-top-placed` in hud.css — is untouched: a placed group never stacks, its area is already the free rect) */
	/* 103 H15: on the grid — one gap under the profile tile, centred on its column */
	:global(:root:not(.cl-top-placed)) .hud-tr.tr-stacked {
		flex-direction: column;
		height: auto;
		padding: 5px 0;
		top: calc(var(--hud-inset) + var(--hud-tile) + var(--hud-gap)) !important;
		right: calc(var(--hud-inset) + (var(--hud-tile) - var(--hud-icon-button) - 2px) / 2) !important;
	}
	/* Role pill + change-role dropdown (cloud-roles bridge). These MUST live outside
	   any media query — they previously sat inside @media(max-width:640px) so on a
	   normal-width screen the "change role" control rendered as an unstyled native
	   button/list (the bug in the screenshot). */
	.role-badge { flex: 0 0 auto; font-size: 10px; font-weight: 600; letter-spacing: 0.02em; padding: 2px 9px; border-radius: 9999px; color: var(--text-2); background: var(--control-off); text-transform: capitalize; line-height: 1.4; }
	.role-btn { display: inline-flex; align-items: center; gap: 5px; border: 0; cursor: pointer; box-shadow: 0 1px 2px color-mix(in srgb, var(--bg-app) 35%, transparent); }
	.role-btn:hover { filter: brightness(1.12); }
	/* the caret is a lucide svg from a child component — needs :global to match */
	.role-btn :global(.role-caret) { opacity: 0.85; }
	/* portaled to <body> — fixed position, anchored via inline top/right */
	.role-menu { position: fixed; z-index: var(--z-portal); min-width: 116px; padding: 4px; border-radius: 10px; background: var(--surface-1); border: 1px solid var(--border); box-shadow: var(--shadow-window); display: flex; flex-direction: column; gap: 2px; }
	.role-menu-item { display: flex; align-items: center; gap: 7px; padding: 5px 8px; border: 0; border-radius: 7px; background: transparent; color: var(--text); font-size: 11px; cursor: pointer; text-transform: capitalize; text-align: left; }
	.role-menu-item:hover { background: var(--surface-hover); }
	.role-menu-item.sel { background: var(--accent-soft); }
	.role-check { font-size: 9px; color: var(--accent-text); }
	.role-badge[data-role='editor'] { background: var(--accent-soft); color: var(--accent-soft-text); }
	.role-badge[data-role='admin'] { background: var(--accent-fill); color: var(--on-accent); }
	/* keep the peers list scrollable so it never spills off a short/narrow screen */
	.peers-scroll { max-height: 264px; overflow-y: auto; }
	/* 41b H15: the peers panel — 320 px at least, as wide as its rows up to 420 px (then they ellipsize) */
	.peers-pop { width: max-content; min-width: min(320px, calc(100vw - 24px)); max-width: min(420px, calc(100vw - 24px)); }
	.peers-body { padding: 6px; }
	/* uir-people: the Person card takes the list's place — as tall as a short screen allows, then it scrolls */
	.peers-card-body { padding: 0; max-height: min(70vh, 560px); overflow-y: auto; width: min(380px, calc(100vw - 24px)); }
	.peers-row { cursor: pointer; }
	.hud-tr-agents { display: inline-flex; align-items: center; gap: 4px; color: var(--ink-good); }
	/* 1.92.1 C: the row an agent icon on the Connect bar asked for */
	.peers-row.peers-row-focus { background: var(--accent-soft); box-shadow: inset 3px 0 0 var(--accent); }
	.peer-presence { display: inline-flex; flex: 0 0 auto; }
	.peer-presence[data-presence='available'] { color: var(--ink-good); }
	.peer-presence[data-presence='busy'] { color: var(--ink-bad); }
	.peer-presence[data-presence='away'] { color: var(--ink-warn); }
	/* 55 A9: a peer you hid stays in the list (it is still in the session), dimmed */
	.peers-row-hidden .peer-info { opacity: 0.6; }
	.peers-blocked-row .peer-meta { gap: 6px; }
	.peers-row { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; align-items: center; gap: 10px; padding: 6px 8px; }
	.peer-info { min-width: 0; }
	.peer-name { display: flex; align-items: baseline; gap: 4px; min-width: 0; font-size: var(--fs-body); color: var(--text); white-space: nowrap; }
	.peer-you { flex: 0 0 auto; font-size: var(--fs-badge); color: var(--accent-text); }
	/* 55 A7: the agent mark — a badge, tokens only */
	.peer-ai { flex: 0 0 auto; display: inline-flex; align-items: center; gap: 2px; padding: 0 5px; border-radius: 999px; font-size: var(--fs-badge); font-weight: 600; background: var(--badge-bg); color: var(--badge-text); }
	/* 55 A4: the active-invites list */
	.peers-inv-head { display: flex; align-items: center; gap: 6px; padding: 2px 6px; font-size: var(--fs-badge); text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-faint); }
	.peers-inv-head > span { flex: 1; }
	.peers-inv-row { display: flex; align-items: center; gap: 6px; padding: 4px 6px; font-size: var(--fs-desc); color: var(--text-2); }
	.peers-inv-btn { flex: 0 0 auto; padding: 1px 6px; border-radius: 6px; font-size: var(--fs-badge); text-transform: none; letter-spacing: 0; color: var(--accent-text); }
	.peers-inv-btn:hover { background: var(--surface-hover); }
	.peers-inv-danger { color: var(--warn-text); }
	/* 77 C3: the "captions on" marker — a small outlined CC, readable in both themes */
	.peer-cc { flex: 0 0 auto; padding: 0 3px; border: 1px solid var(--border-strong); border-radius: 3px; font-size: var(--fs-badge); font-weight: 700; line-height: 1.3; color: var(--text-muted); }
	.peer-meta { display: flex; align-items: center; gap: 6px; min-width: 0; margin-top: 2px; overflow: hidden; white-space: nowrap; font-size: var(--fs-badge); color: var(--text-muted); }
	.peer-meta > * { flex: 0 0 auto; }
	.peer-meta > .scene-chip { flex: 0 1 auto; }
	.peer-id { color: var(--text-faint); }
	.peer-actions { display: flex; align-items: center; justify-content: flex-end; gap: 6px; white-space: nowrap; }
	/* 78 PL31: the row's icon buttons (Go to, ⋯) — quiet until hovered, a 28 px target (44 on touch) */
	.peer-icon-btn { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; flex: 0 0 auto; border: 0; border-radius: 6px; background: transparent; color: var(--text-muted); cursor: pointer; }
	.peer-icon-btn:hover { background: var(--surface-hover); color: var(--text); }
	.peer-icon-btn:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
	@media (pointer: coarse) { .peer-icon-btn { width: 40px; height: 40px; } }
	/* 21-F3 play-mode chip. Deliberately quieter than the role badge beside it: a role
	   is an authority and a mode is a passing fact. */
	.mode-chip { flex: 0 0 auto; font-size: 9px; font-weight: 600; letter-spacing: 0.02em; padding: 0 6px; border-radius: 9999px; text-transform: capitalize; line-height: 1.5; border: 1px solid transparent; }
	.mode-chip[data-mode='playing'] { color: var(--ink-good); background: color-mix(in srgb, var(--ink-good) 16%, transparent); border-color: color-mix(in srgb, var(--ink-good) 35%, transparent); }
	.mode-chip[data-mode='editor'] { color: var(--text-2); background: color-mix(in srgb, var(--text-muted) 14%, transparent); border-color: color-mix(in srgb, var(--text-muted) 30%, transparent); }
	/* P2b: which SCENE a peer is in. Deliberately quieter than the mode chip — a room
	   is where somebody is, not a state they are in — and highlighted only when it is
	   the scene YOU have open, which is the one comparison the list is read for. */
	.scene-chip { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 9px; padding: 0 6px; border-radius: 9999px; line-height: 1.5; color: var(--text-2); background: color-mix(in srgb, var(--text-muted) 14%, transparent); border: 1px solid color-mix(in srgb, var(--text-muted) 30%, transparent); }
	.scene-chip-here { color: var(--accent-text); background: color-mix(in srgb, var(--accent) 16%, transparent); border-color: color-mix(in srgb, var(--accent) 35%, transparent); }
	/* R22 round 30 B2: the Rooms view’s group headers. Inert on purpose — a room is
	   where somebody is standing, not a place you walk into, so there is nothing to
	   click; the flat list is one press away. */
	/* R22 round 35: the private-scene strip. Quieter than a toast and louder than a chip —
	   it is a standing state, not an event, so it sits under the header for as long as it
	   is true. The buttons are the peers list's own flat style (reset-game-btn's shape). */
	.peers-private-note { display: flex; flex-direction: column; gap: 5px; margin: 2px 0 4px; padding: 6px 7px; border-radius: 8px; border: 1px solid color-mix(in srgb, var(--accent) 35%, transparent); background: color-mix(in srgb, var(--accent) 12%, transparent); color: var(--accent-soft-text); font-size: 11px; line-height: 1.4; }
	.peers-private-actions { display: flex; gap: 6px; }
	.peers-private-btn { flex: 1 1 auto; padding: 3px 8px; border-radius: 6px; border: 1px solid var(--border-strong); background: transparent; color: var(--text); font-size: 11px; cursor: pointer; }
	.peers-private-btn:hover { background: var(--surface-hover); }
	.peers-room-head { display: flex; align-items: baseline; gap: 5px; padding: 7px 6px 2px; font-size: 9px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-muted); }
	.peers-room-head[data-mine] { color: var(--accent-text); }
	.peers-room-count, .peers-room-mine { flex: 0 0 auto; color: var(--text-faint); font-weight: 500; letter-spacing: 0; text-transform: none; }
	.reset-game-btn { width: 100%; padding: 5px 8px; border-radius: 7px; border: 1px solid var(--border); background: transparent; color: var(--text); font-size: 11px; text-align: left; cursor: pointer; }
	.reset-game-btn:hover:not(:disabled) { background: var(--surface-hover); }
	.reset-game-btn:disabled { opacity: 0.45; cursor: not-allowed; }
	/* PROFILE PANEL, horizontal edge only. floating-ui places this from the trigger, and
	   under a MOBILE viewport (page scale != 1) its math drifts right by exactly the
	   trigger's inset: on a phone the panel landed flush with the window edge while the
	   circle stayed 20px in, clipping the circle. Reproduced with Playwright's isMobile
	   emulation — a coarse pointer alone does NOT do it, which is why touch-emulated runs
	   looked fine. This edge is fixed chrome geometry (the avatar is right: 20px inside a
	   right: 0 chrome), so pin it and let floating-ui keep only the vertical placement.
	   !important beats floating-ui's non-important inline `left`; :global because the
	   panel is rendered by a child component (no scope class). */
	/* phone-polish item 6: never past the visible bottom; scrolls by wheel and finger (the phone sheet, phone.css,
	   owns its own height and scroll) */
	:global(:root:not(.phone-shell) #avatar-dropdown) {
		max-height: var(--pm-max-h, none);
		overflow-y: auto;
		overscroll-behavior: contain;
		/* 98-int: the app's minimal scrollbar (use:minimalScroll on the panel), never the native bar (NOTES-38 #1) */
		scrollbar-width: none;
	}
	/* 80a-fix4-ui O5: the open panel's top-right corner takes the profile button's shape (the button reads as part of
	   the menu), and the avatar it carries is seated across the panel's 1 px border, so its box is the trigger's box */
	:global(:root:not(.phone-shell) #avatar-dropdown) {
		border-top-right-radius: var(--radius-xl, 0.75rem);
	}
	/* 103 H15 row 9: fixed at the trigger's rect (placeDropdown) — never clipped by the scrolling panel */
	.pm-seat {
		position: fixed;
		top: var(--pm-seat-top, 0px);
		right: var(--pm-seat-right, 0px);
		padding: 0;
		border: 0;
		background: none;
	}
	:global(#avatar-dropdown) {
		left: auto !important;
		/* 45 N4: the circle's CURRENT right edge (placeDropdown measures it); 20 px = the corner's own inset */
		right: var(--pm-right, 20px) !important;
	}
	/* 38 R8: the profile menu's rows (design page "Profile and peers") */
	.pm-head {
		display: flex;
		flex-direction: column;
		min-width: 0;
		padding: 14px 64px 10px 14px; /* clear of the circle seated in the top-right notch */
	}
	/* 41b H11: the phone sheet has no notch circle, so the name takes the whole row */
	.pm-head-phone {
		padding-right: 14px;
	}
	.pm-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--fs-body);
		font-weight: 600;
		color: var(--text);
	}
	.pm-sub {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: var(--fs-section);
		color: var(--text-muted);
	}
	.pm-group {
		margin: 4px 14px 4px;
		font-size: var(--fs-section);
		font-weight: 600;
		letter-spacing: var(--tracking-section);
		text-transform: uppercase;
		color: var(--text-faint);
	}
	/* profile-notify: the phone sheet drops the plugin's group headings too — except one that carries an action
	   (uir-account: Account's "Manage", the menu's only road to Settings ▸ Account) */
	.cloud-profile-phone :global(.tpc-pm-head:not(:has(.tpc-pm-head-action))) {
		display: none;
	}
	.pm-card {
		margin: 0 8px 8px;
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		background: var(--surface-1);
		overflow: hidden;
	}
	.pm-card > :global(* + *) {
		border-top: 1px solid var(--border);
	}
	/* Edit profile: one card of SettingRow-shaped rows (label + hint left, control right) */
	.pf-list {
		margin: 4px 0;
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		background: var(--surface-2);
	}
	.pf-row {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		min-height: var(--row-h);
		padding: 12px 16px;
	}
	.pf-row + .pf-row {
		border-top: 1px solid var(--border);
	}
	.pf-label {
		display: flex;
		flex-direction: column;
		font-size: var(--fs-body);
		color: var(--text);
	}
	.pf-label small {
		font-size: var(--fs-desc);
		color: var(--text-muted);
	}
	.pf-input {
		width: min(260px, 100%);
	}
	.pf-copy {
		display: flex;
		align-items: center;
		gap: 8px;
	}
	.pf-mono {
		font-family: var(--font-ui-mono);
	}
	.pf-avatar-btn {
		display: inline-flex;
		flex-shrink: 0;
		padding: 0;
		border: 0;
		background: none;
		border-radius: 50%;
		cursor: pointer;
	}
	.pf-avatar {
		width: 48px;
		height: 48px;
		flex-shrink: 0;
		border-radius: 50%;
		border: 2px solid var(--border-strong);
		object-fit: cover;
		color: var(--text-muted);
		cursor: pointer;
	}
	/* a narrow screen stacks each label above its control (as Settings does) */
	@media (max-width: 640px) {
		.pf-row {
			flex-direction: column;
			align-items: stretch;
			gap: 8px;
		}
		.pf-input {
			width: 100%;
		}
	}
</style>