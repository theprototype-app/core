<script lang="ts">
	import { notOnServer } from '$lib/lazyParts'; // 2.0 EDIT-07: the server build holds no import() of a first-open part (its stylesheet would load at boot)
	import Lazy from './shared/Lazy.svelte';
	import Chat from './menu/chat/Chat.svelte';
	import AiAssistant from './menu/AiAssistant.svelte';
	import MeshJobsCard from './menu/MeshJobsCard.svelte';
	import Toasts from './menu/Toasts.svelte';
	import AllowAllCard from './menu/AllowAllCard.svelte';
	import SessionPrompts from './menu/SessionPrompts.svelte';
	import FramingGuide from './menu/FramingGuide.svelte';
	import FocusPickOverlay from './menu/FocusPickOverlay.svelte';
	import CameraPipWindow from './menu/CameraPipWindow.svelte';
	import Connect from './menu/connect/Connect.svelte';
	import Controls from './menu/Controls.svelte';
	import AiBypassBadge from './ai/AiBypassBadge.svelte';
	// 103 H11: the Preview pill (it replaced 46 B1's budget chip and 100 C1's Cinematic switch) and the phone
	// drawer are LAZY; the boot half is the store + the chrome-button entry
	import * as previewPill from '$lib/previewPill.js';
	import { previewDrawerOpen } from '$lib/previewPill.js';
	import { unfoldedPhone } from '$lib/deviceClass.js';
	import Inspector from './menu/Inspector.svelte';
	import SidebarStrips from './menu/SidebarStrips.svelte'; // 42 I2/I3
	import { inspectorDual } from '$lib/sidebars'; // uir-polish E5
	import SidebarHandles from './menu/SidebarHandles.svelte'; // showhide-v8: the viewport sidebar handles
	import MenuSidebar from './menu/Sidebar.svelte';
	import TouchTools from './menu/TouchTools.svelte';
	import MenuSettings from './menu/Settings.svelte';
	// boot-diet-196: the checkpoint timeline (36 B14) loads the first time it opens and then stays mounted (its close
	// restores the panels); the save dialog and the automatic-checkpoint follower it used to carry stay here, at boot
	import CheckpointSaveDialog from './menu/checkpoints/CheckpointSaveDialog.svelte';
	import { startCheckpoints } from '$lib/checkpoints';
	import { checkpointsOpen, sessionsOpen, templatesModalOpen, characterModalOpen, meshGenModalOpen, kitInstallWanted } from '../stores/appStore.js';
	import { registerDebugHook } from '$lib/debugHookRegistry.js';
	import ViewportMenu from './menu/ViewportMenu.svelte';
	// 102-boot-diet-3: the mesh toolbox (MeshEditPopup + MeshToolOptions, ~12 KB gz) is a lazy chunk ($lib/lazyPanels),
	// loaded ONCE -- at idle after the first frame (next to faceEdit's prefetch) or by the first edit session -- and then
	// mounted synchronously as before. Everything it does is gated on an open session, which needs faceEdit anyway.
	import { editingObject } from '$lib/meshEdit';
	import { faceEditObject } from '$lib/faceEditState';
	import { lazyPanels, loadPanel } from '$lib/lazyPanels';
	import { loadPart, quietly } from '$lib/chunkReload.js';
	import { onMount } from 'svelte';
	const MeshEditPopup = $derived(($lazyPanels as Record<string, any>).meshToolbox ?? null);
	const loadMeshEditPopup = () => void loadPanel('meshToolbox').catch(() => {}); // a failure retries on the next session
	$effect(() => {
		if ($editingObject || $faceEditObject) void loadPart(() => loadPanel('meshToolbox')).catch(() => {});
	});
	// ...and (Q3 = b) the five dock editors' modules: $lib/panelPrefetch waits for the page's load event and idle,
	// skips embeds, Save-Data and 2G, and is silent on failure
	const idleLoads = () => {
		loadMeshEditPopup();
		void quietly(() => import('$lib/panelPrefetch.js')).then((m) => m.prefetchDockPanels(), () => {});
	};
	// editor-boot-room: Sessions, Templates, Customize Character and Generate (MenuModals.svelte) load on the first open
	// of any of them and then stay mounted. A failed load puts the window back to closed (the app-wide stale-code card
	// says why it did not open), so the next press asks again and nothing waits on a window that never drew.
	// (loaded HERE, not through $lib/lazyPanels: /play reaches that registry through the debug hook, and a loader there
	// changes /play's chunk signatures -- +6 build files measured)
	let MenuModals = $state<any>(null);
	let menuModalsPending: Promise<any> | null = null;
	function loadMenuModals(): Promise<any> {
		if (MenuModals) return Promise.resolve(MenuModals);
		menuModalsPending ??= (import.meta.env.SSR ? notOnServer() : import('./menu/dialogs/MenuModals.svelte')).then(
			(m) => (MenuModals = m.default),
			(err) => {
				menuModalsPending = null;
				console.warn('[menu] could not load the Sessions / Templates / Character / Generate windows', err);
				throw err;
			}
		);
		return menuModalsPending;
	}
	// test pages preload it before the hook publishes (debugHooks.js), like the lazy panels
	// 103 H11's Preview pill store on the debug hook (editor-boot-room: published here, not as a debugHooks.js import())
	registerDebugHook('previewPill', previewPill);
	registerDebugHook('menuModalsLazy', { load: loadMenuModals, loaded: () => !!MenuModals });
	$effect(() => {
		if (MenuModals || !($sessionsOpen || $templatesModalOpen || $characterModalOpen || $meshGenModalOpen || $kitInstallWanted)) return;
		loadPart(loadMenuModals).catch(() => {
			if (MenuModals) return;
			sessionsOpen.set(false);
			templatesModalOpen.set(false);
			characterModalOpen.set(false);
			meshGenModalOpen.set(null);
			kitInstallWanted.set(false); // a later proposal asks for the chunk again
		});
	});
	onMount(() => startCheckpoints());
	let checkpointsWanted = $state(false);
	$effect(() => {
		if ($checkpointsOpen) checkpointsWanted = true;
	});
	onMount(() => {
		const idle = (window as any).requestIdleCallback;
		if (typeof idle === 'function') idle(idleLoads, { timeout: 5000 });
		else setTimeout(idleLoads, 2000);
	});
	import MarqueeOverlay from './menu/MarqueeOverlay.svelte';
	import AddMenu from './menu/AddMenu.svelte';
	import ObjectSearch from './menu/ObjectSearch.svelte';
	import TabStrips from './menu/TabStrips.svelte';
	import WindowMenu from './menu/WindowMenu.svelte';
	import ChromeButtonMenu from './menu/ChromeButtonMenu.svelte'; // panel-gestures item 5
	import VoiceChat from './menu/VoiceChat.svelte';
	import { activeAnnotation } from '$lib/annotationsHandler'; // 2.0 EDIT-09: the popover loads the first time a note opens
	import AnnotationMarkers from './menu/AnnotationMarkers.svelte';
	import MeasureLabels from './menu/MeasureLabels.svelte'; // 47 M1
	import KnifeOverlay from './menu/KnifeOverlay.svelte';
	// the orientation control on the gizmo itself: loaded with the gizmo's actions when the first object is
	// selected (a gizmo can show only then), not at boot (boot-diet-190)
	import { selectedObjects as gizmoSelection } from '../stores/sceneStore';
	import { warmOrientation } from '$lib/gizmo/orientationLazy.js';
	let GizmoOrientChip: any = $state(null);
	$effect(() => {
		if (GizmoOrientChip || !$gizmoSelection?.length) return;
		loadPart(() => Promise.all([import('./menu/GizmoOrientChip.svelte'), warmOrientation()]), { silent: true })
			.then(([m]) => (GizmoOrientChip = m.default))
			.catch(() => {}); // not loaded: the next selection asks again
	});
	import NotesDrawer from './menu/NotesDrawer.svelte';
	import LayoutsMenu from './menu/LayoutsMenu.svelte'; // 37 R14
	// 21-H2: Library.svelte is GONE. It was a SECOND home for prefabs, and it was
	// unreachable — `libraryClose` is writable(true) and nothing in the app ever set it
	// false, so no menu entry, button or store write could open it. The Explorer owns
	// prefabs now, carrying the CRUD that drawer had.
	import Users from './menu/Users.svelte';
	// RW: replaced the gutted News.svelte stub (empty body, inverted hasSeenModal flag)
	import Welcome from './menu/Welcome.svelte';
	import WhatsNew from './menu/WhatsNew.svelte';
	// 36 U3b/I5: the first-run tours' screen card (and the tours' install)
	import TourCard from './tours/TourCard.svelte';
	import FunnelConsentCard from './tours/FunnelConsentCard.svelte';

	import { isLocked } from '../stores/sceneStore'
	// 29-E: `?embed=1` (playMode.embedMode) hides the editor chrome for the page's life
	import { embedMode } from '../lib/playMode'
	// 38 R9: below 640px the decluttered phone shell (top bar, context strip, bottom bar,
	// sheets) is drawn over the same components — see PhoneShell.svelte
	import PhoneDockHost from './phone/PhoneDockHost.svelte'
	import FocusModeExit from './menu/FocusModeExit.svelte'
	import ViewportPip from './menu/ViewportPip.svelte' // 43 K5
	import SceneLoadBar from './menu/SceneLoadBar.svelte' // the loading line (outside #editor-chrome: Play shows it too)
	import PrepareCard from './menu/PrepareCard.svelte' // 114: an agent's prepared Settings change (flag ai-prepare-card)
	import LibraryQuestion from './menu/LibraryQuestion.svelte' // plan 116: an AI app asks to search the community library
	import { phoneShell } from '$lib/ui/phoneShell.js'
	import { panelAway } from '$lib/windows/panelPlaces.js'
</script>

<Chat />
<AiAssistant />
<!-- 42 I14: focus mode's exit pill + wiring (outside #editor-chrome, which focus mode hides) -->
<FocusModeExit />
<!-- 43 K5: the 3D view as a picture-in-picture while a docked window fills the whole window -->
<ViewportPip />
<SceneLoadBar />
{#if MenuModals}<MenuModals part="outside" />{/if}
<MeshJobsCard />

<!-- the editor chrome: hidden while playing, and for good in an embed (29-E) -->
<div id="editor-chrome" class={$isLocked || $embedMode ? 'hidden' : ''}>
<Welcome />
<WhatsNew />
<TourCard />
<FunnelConsentCard />
<!-- 53 A3: DOCUMENT ORDER IS TAB ORDER — the top bar reads left to right (logo menu, touch tools,
     Connect, the top-right group + profile) before the toolbar and the panels; every one of these
     is position:fixed on an explicit z tier, so the order moves no pixel -->
<MenuSidebar />
<TouchTools />
<Connect />
<Users />
<Controls />
<!-- 103 H11: the Preview pill (Preview + the judged devices' budget + the menu) at the top right of the free
     viewport; never on a phone (folded: the phone shell; unfolded: its own toolbar) — they get the drawer -->
{#if !$phoneShell && !$unfoldedPhone}
	<Lazy load={import.meta.env.SSR ? notOnServer : () => import('./preview/PreviewPill.svelte')} />
{/if}
<!-- AI trust level: "<App>: bypass" while a connected AI app is on Bypass (a toolbar cluster: movable, hideable) -->
<AiBypassBadge />
{#if $previewDrawerOpen}
	<Lazy load={import.meta.env.SSR ? notOnServer : () => import('./preview/PreviewDrawer.svelte')} />
{/if}
<!-- 70 W2: in a pop-out window the Inspector is unmounted here (one panel, one place) -->
{#if !$panelAway.inspector}<Inspector />{#if $inspectorDual}<Inspector pane="scene" />{/if}{/if}<!-- uir-polish E5: Configure Scene in its own column -->
<SidebarStrips />
<SidebarHandles />
<MenuSettings />
{#if MenuModals}<MenuModals part="chrome" />{/if}
<CheckpointSaveDialog />
{#if checkpointsWanted}
	<Lazy load={() => import('./menu/checkpoints/CheckpointTimeline.svelte')} />
{/if}
<ViewportMenu />
{#if MeshEditPopup}<MeshEditPopup />{/if}
<MarqueeOverlay />
<AddMenu />
<ObjectSearch />
<TabStrips />
<WindowMenu />
<ChromeButtonMenu />
<VoiceChat />
<!-- screen-space note markers (badge + leader line); VR uses the in-scene pins -->
<AnnotationMarkers />
<!-- 47 M1: measure dimension labels (screen-space, local) -->
<MeasureLabels />
<KnifeOverlay />
{#if GizmoOrientChip}<GizmoOrientChip />{/if}
{#if $activeAnnotation}<Lazy load={import.meta.env.SSR ? notOnServer : () => import('./menu/AnnotationPopover.svelte')} />{/if}
<NotesDrawer />
<LayoutsMenu />
<!-- 41b H1: on a phone the content panels are dock tabs; the frame they sit in (+ the posture memory) -->
<PhoneDockHost />
<Toasts />
<!-- 114: the "allow everything" question, a card of its own (never hidden with the toasts) -->
<AllowAllCard />
<SessionPrompts />
<!-- 114: "<agent> prepared a change", a card of its own (never hidden with the toasts); only the person presses Apply -->
<PrepareCard />
<LibraryQuestion />
<!-- 16-P5: letterbox bars while previewing a camera at a fixed aspect -->
<FramingGuide />
<!-- 77 L1: tap-to-focus layer, only while a camera's focus pick is armed -->
<FocusPickOverlay />
<!-- 16-Q4: live preview window for the selected camera (chrome only — the image
     is an inset viewport drawn by the render loop) -->
<CameraPipWindow />
</div>
{#if $phoneShell && !$isLocked && !$embedMode}
	<Lazy load={import.meta.env.SSR ? notOnServer : () => import('./phone/PhoneShell.svelte')} />
{/if}

