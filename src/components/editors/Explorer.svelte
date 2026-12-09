<script lang="ts">
	import { keyLabel } from '$lib/keyLabel.js'; // mac-shortcut-labels: Cmd / Option on a Mac
	import { ownMenu } from '$lib/ui/ownMenu.js';
	import { httpsUrl } from '$lib/safeUrl.js';
	import { roving, SEG_ROW } from '$lib/keyboardNav'; // mac-keyboard-path-2: a tp-seg pill row is one tab stop
	import { explorerTouchDrop, explorerTouchHover, explorerTouchEnd } from '$lib/explorerDropTarget.js';
	import { parseCheckedObject } from '$lib/loadGuard.js';
	import { uiHaptic } from '$lib/uiHaptics';
	import { onLayoutRestore, storedPanelLayout } from '$lib/uiLayoutsCore';
	import { showChoice, showConfirm } from '$lib/confirmDialog.js';
	import { safeHtml } from '$lib/sandbox/sanitize.js';
	import Icon from '../ui/Icon.svelte';
	import HeadDockPop from '../ui/HeadDockPop.svelte'; // uir-polish G2/G3
	import EmptyState from '../ui/EmptyState.svelte';
	import ModalDialog from '../ui/ModalDialog.svelte';
	import { FILE_TEMPLATES, nameTakenBy } from '$lib/codeFilesCore.js';
	import { isViewer } from '$lib/objectPermissions';
	// Explorer (95, tree v2 in 106): dockable asset browser — real file-manager
	// tree on the left (inline create/rename, expand/collapse, drag re-parent,
	// cascade delete, resizable), thumbnail grid on the right (subfolder cards
	// + items), drag files in to import. It is an ordinary bottom-dock TAB beside
	// the Flow-family views (bottomDock.js), sharing their strip and their height;
	// undocks into a floating window.
	import { get } from 'svelte/store';
	import { tick, untrack } from 'svelte';
	import { explorerClose, mobileUndockAllowed, explorerSceneSaveArm, explorerRevealArm, peers, userdata } from '../../stores/appStore.js';
	import { settingsOpen, settingsSection } from '../../stores/appStore.js';
	import { explainMissing, openToolRow } from '$lib/tools/toolLinks.js'; // 73 AI4
	import { featureStatus } from '$lib/tools/toolStatus.js';
	import { showToast, enable3dPreview, stackOnDrop, confirmPrefabUpdate, meshGenModalOpen } from '../../stores/appStore.js';
	import { meshGenReady, meshTakesImage, activeMeshConfig } from '$lib/ai/meshProviders.js';
	import {
		explorerFolders,
		explorerItems,
		hiddenItems,
		activeFolder,
		loadExplorer,
		createFolder,
		renameFolder,
		// R22 round 36 ("Deleted keeps its structure"): `deleteFolder` — the DESTROYER —
		// is no longer imported here. Every library folder the Explorer deletes now goes
		// through `deleteFolderToBin`, which is reversible and tells the peers; the
		// destroyer stays in the leaf for `clearLibrary`-class callers and for the
		// mounted-volume path, which has its own `deleteVolumeFolder`.
		folderCounts,
		folderSubtree,
		// ...and the NAMES on the way to a folder, so a bin row can say where it was even
		// after the folder itself is gone (`logLocalDeletion` records the path).
		folderPath,
		moveFolder,
		moveItem,
		importFiles,
		revealItemId,
		explorerExpandTo,
		deleteItem,
		renameItem,
		isValidName,
		itemBlob,
		itemByHash,
		inspectedFile,
		setItemHidden,
		addItemFromBytes,
		patchRecord,
		parseObjectFile,
		hashBytes,
		kindOf,
		maxItemBytes,
		duplicateItem,
		duplicateFolder
	} from '$lib/explorer';
	import { decodeMeta } from '$lib/audioEngine';
	import { videoMeta } from '$lib/recording/videoMeta.js';
	import {
		openTextEditor,
		openImagePreview,
		openFilePreview,
		openModelPreview,
		previewSuspended
	} from '$lib/fileWindows';
	// R22 round 11: a prefab may BE a file now — see $lib/saveAs for what each format keeps.
	import * as THREE from 'three';
	import { prefabFormatOf, prefabFileName, saveBytes } from '$lib/saveAs';
	import { containerType } from '$lib/download/containerType.js';
	// R22 round 11: a pack you make yourself — see packs.js for why it is an "imported"
	// pack with no zip behind it rather than a fourth kind.
	import { createPack, addToPack, packItemUrls } from '$lib/packs';
	// R22 round 11: the preview window's arrows walk THIS folder, in the order THIS grid is
	// showing it — a question only the Explorer can answer (filters, search, view mode,
	// sort), so it is published rather than derived over there. The noteMarkers shape.
	import { previewSiblings, explorerSelection } from '$lib/filePreview';
	import AudioPlayer from './AudioPlayer.svelte';
	// 21-F4: scenes as LEVELS — .tpscene items in a Levels folder, saved from here
	// 21-G9: `currentLevel` is WHERE WE ARE — the header breadcrumb's scene half and
	// the accent on the open scene's own card.
	// 21-I4: double-click OPENS a scene — the unsaved-changes guard it goes through lives
	// in `$lib/sceneOpenGuard` (see `openSceneItem`).
	import {
		saveSceneAsLevel,
		newLevel,
		renameOpenLooseScene,
		// ROADMAP 22 R5: the header's double-click and the card's "Rename scene…"
		renameScene,
		travelToLevel,
		levelSceneName,
		currentLevel,
		// 24-C3: a scene copy is a NEW scene (the name is inside the file), so it is named
		// inline like a save and written through levels, not through explorer.duplicateItem
		duplicateScene,
		sceneCopyName,
		sceneNameTaken
	} from '$lib/levels';
	// R22 round 35: opening a scene the session has never seen asks whether to share it or
	// edit it privately. It answers itself (share) when nobody is connected or the session
	// already knows the scene, so this costs a solo user nothing.
	import { askScenePrivacy } from '$lib/scenePrivacy';
	// 21-G9 already computes "does the open scene differ from the version its name points
	// at", behind a throttle, because the answer costs a whole-scene serialization. This
	// READS that flag (the header asterisk) and never recomputes it — the one caller that
	// must have a CURRENT answer is the guard, and it does its own.
	import { sceneDirty } from '$lib/sceneIdentity';
	// R22 round 30 B1: the shared unsaved-changes guard, one copy for every authoring
	// route that replaces the world.
	import { guardSceneReplace, travelToPeerScene } from '$lib/sceneOpenGuard';
	import VersionHistory from './VersionHistory.svelte';
	import ImageHistory from './ImageHistory.svelte'; // showhide-v8 §2: File history tab
	import ImportSettingsPanel from './ImportSettingsPanel.svelte'; // 46 P2
	import Cc0Credit from './Cc0Credit.svelte'; // 47-cc0: a CC0 download names its source
	// 21-G2: the "update available" dot on old scene versions. The manifest store is
	// passed as the reactive dependency — a helper reading through get() registers none
	// (the documented rule), so the badge would otherwise never appear live.
	// R22-R1/R2: the shared library — Share/Unshare, the adoption marks, and the rows
	// whose bytes are not on this device. `remoteSharedRows`/`sharedIndexInUse` take the
	// manifest as an argument on purpose: a helper reading a store through get()
	// registers no svelte dependency (the documented rule), so the badges would never
	// appear live.
	import {
		shareItem,
		unshareItem,
		shareFolder,
		unshareFolder,
		remoteSharedRows,
		pullSharedItem,
		pendingPulls,
		sharedIndexInUse,
		unshareHash,
		canUnshare,
		deleteSharedItem,
		deletedLog,
		restoreDeletedItem,
		purgeDeletedItem,
		emptyDeletedLog,
		clearDeletedRecords,
		deletedThumb,
		// R22 round 13: the bin lists what it can put back; the LOG is the record beside it.
		// One array, two readings — see partitionDeleted.
		partitionDeleted,
		// R22 round 36 — DELETED KEEPS ITS STRUCTURE. The log grew a `folderId` and a
		// folder ROW kind, so the bin is a tree read out of the rows' original locations
		// (`buildDeletedTree`, pure) and every delete goes through the two bin functions
		// rather than through the destroyer. `isFolderRow`/`folderRowId` are the one place
		// the `'folder:'` key prefix is decoded.
		isFolderRow,
		folderRowId,
		buildDeletedTree,
		deleteItemsToBin,
		deleteFolderToBin,
		restoreDeletedFolder,
		purgeDeletedFolder,
		deletedLogEnabled,
		logLocalDeletion,
		deleteWithoutConfirm,
		// R22 round 30 C2: the share-new-files ask. A STORE rather than a callback, so the
		// strip below and the toast in Toasts.svelte read the same standing question — see
		// `pendingShareAsk` for why the detector cannot know which surface is on screen.
		pendingShareAsk,
		resolveShareAsk
	} from '$lib/sharedLibrary';
	// R22 round 2: a shared file's PICTURE travels on its own tiny channel, so a card can
	// show a thumbnail before anybody downloads the bytes (see assetShare).
	import { sharedThumbs, requestAssetThumb, unavailableHashes } from '$lib/assetShare';
	// R22 round 9: THUMBNAILS OR A LIST. The comparator and the column model live in a
	// pure leaf ($lib/explorerView): the MODE is global, columns and sort are per view.
	import {
		explorerViewMode,
		explorerColumns,
		explorerSort,
		explorerDeletedGroup,
		// R22 round 36: the bin's two LOCAL view prefs. Tree or flat, and whether the rows
		// whose bytes are already gone are shown beside the ones that can still be put back
		// (round 13's Bin|Log tabs, re-read as the view flag they always were).
		explorerBinLayout,
		explorerBinShowSpent,
		explorerColumnWidths,
		explorerColumnOrder,
		columnsFor,
		columnVisible,
		toggleColumn,
		sortBy,
		sortEntries,
		groupByDeleter,
		orderColumns,
		widthOf,
		setColumnWidth,
		resetColumnWidth,
		moveColumn
	} from '$lib/explorerView';
	// R22 round 13 P3: MOUNTED PROJECT VOLUMES — other saved projects browsed as roots of
	// their own, above Library. The namespace ('vol:<id>[:<folderId>]') is threaded through
	// ONE derived scope below (`volScope`) rather than sprinkled as startsWith checks; the
	// leaf carries the reasoning, including why none of this can reach the shared index.
	import {
		mountedVolumes,
		loadMountedVolumes,
		mountVolume,
		unmountVolume,
		refreshVolume,
		revalidateVolumes,
		saveVolume,
		volumeOf,
		volumeKey,
		volumeFolders,
		volumeBlob,
		volumeCreateFolder,
		volumeRenameFolder,
		volumeRenameItem,
		volumeMoveItem,
		volumeMoveFolder,
		volumeDeleteItem,
		volumeDeleteFolder,
		volumeFolderCounts,
		volumeAddBytes,
		volumeUpdateBytes,
		volumeItems
	} from '$lib/mountedVolumes';
	// 56 C13: the host's files while joined — a READ-ONLY volume in the same `vol:` namespace
	// (the store is a boot-light leaf; the runtime behind Open / Copy / Save on host loads on first use)
	import { sessionVolumes, isSessionVolumeId } from '$lib/sessionVolumeState';
	const sessionRuntime = () => import('$lib/sessionVolumes');
	import { formatBytes, SHARE_SCOPE_LABELS } from '$lib/sessionVolumeCore';
	import { fromPeer, sharerName, keptAsText, downloadName, downloadAsks, downloadQuestion, downloadQuestionMany, cleanFileName, cleanLabel } from '$lib/shareDownload';
	// ROADMAP 22 R4 — WHO IS IN THIS SCENE, on the card. The session is the mesh and every
	// peer in it carries a scene tag (peerScenes); a scene card reads the tags for the scene
	// it stands for and says who is standing there, you included, and offers to JOIN them.
	// The store is passed as the reactive dependency (the get()-registers-nothing rule).
	import { peerScenes, peersAtScene } from '$lib/peerScenes';
	import { sessionHost } from '$lib/connectionState';
	import { nameOf, peerColor } from '$lib/lockControl';
	// R22 round 13 P2: the header reading opens a breakdown of it. The leaf owns the
	// open store, so the chip, this view's background menu and Settings all reach one
	// action with no component owning the state.
	import { openStorageModal } from '$lib/storageUsage';
	import {
		projectManifest,
		staleSceneHash,
		manifestInUse,
		setProjectName,
		sceneOfHash,
		sceneEntry,
		// 24-C2: a shared row and a deleted-log row are keyed by RECORD id now (a copy is its
		// own row); these two are the one place the key rule lives, so the card ids here
		// cannot drift from the documents they address
		rowKeyOf,
		logKeyOf
	} from '$lib/projectManifest';
	const staleScene = (_manifest: any, hash: string) => staleSceneHash(hash);
	/**
	 * ROADMAP 22 R4 — THE SESSION ROSTER OF ONE SCENE CARD: who is standing in the scene
	 * this file belongs to, us included. The scene is found by HASH first (a version file
	 * of "Arena" is Arena whatever it is called) and by file name only for a loose file the
	 * project has never recorded. Every argument is a store VALUE so the badge re-renders
	 * when anybody moves — a helper reading through get() registers no dependency.
	 */
	function sceneRoster(map: any, level: any, host: any, item: any) {
		const scene = sceneOfHash(item.hash) ?? levelSceneName(item.name);
		const mine = level?.private ? '' : String(level?.name ?? '');
		return peersAtScene(map, scene, mine, host);
	}
	/** the badge's title: "You are here" / "Alice is here" / "You, Alice and Bob are here" */
	function rosterTitle(roster: { peerIds: string[]; me: boolean }) {
		const names = roster.peerIds.map((id: string) => nameOf(id));
		if (roster.me) names.unshift('You');
		if (names.length === 1) return roster.me ? 'You are here' : names[0] + ' is here';
		return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] + ' are here';
	}
	/** how many people the badge counts */
	function rosterCount(roster: { peerIds: string[]; me: boolean }) {
		return roster.peerIds.length + (roster.me ? 1 : 0);
	}
	/**
	 * "Join <peer>" — one entry per peer standing in this scene, travelling there through
	 * the guarded route the peers popover's Go to already uses (the unsaved-changes guard
	 * runs inside it). Nothing for ourselves: you cannot join where you already are.
	 */
	function joinEntries(item: any) {
		const roster = sceneRoster($peerScenes, $currentLevel, $sessionHost, item);
		return roster.peerIds.slice(0, 6).map((id: string) => ({
			label: 'Join ' + nameOf(id),
			icon: 'arrow-right',
			tooltip: 'Travel to this scene, where ' + nameOf(id) + ' is. You leave the one you are in',
			action: () => void travelToPeerScene(id)
		}));
	}
	// 21-I5 REVISED: the ONE filesystem sanitiser, plus the version-date stamp the zip
	// entries and the panel's per-row download both name their files with.
	import { fileNameBase, versionStamp } from '$lib/saveName';
	// 21-G3: the whole project as ONE .tp file (manifest + scenes + assets).
	import { downloadProject } from '$lib/projectFile';
	import ModelPreview from './ModelPreview.svelte';
	// R22-R8: the transfer indicator and the Logs pane, one component in two modes
	import TransferLog from './TransferLog.svelte';
	import {
		packs,
		openPackItems,
		loadPacks,
		loadPackItems,
		packByName,
		importPackZip,
		installDefaultPackZip,
		removeImportedPack,
		renamePack,
		licenseLabel,
		rememberThumb,
		openPackLoading
	} from '$lib/packs';
	import { importFile, exportObjectsAsGltf, openScenePayload } from '$lib/fileHandler.svelte';
	import { packRefFromUrl } from '$lib/packRefs';
	// 21-H2: the Explorer is the prefab HOME (the Library modal is gone), so it owns
	// their whole CRUD — add, export both ways, update, rename, properties, delete.
	import {
		prefabs,
		loadPrefabs,
		prefabById,
		prefabObject,
		prefabFacts,
		instantiatePrefab,
		removePrefab,
		renamePrefab,
		updatePrefab,
		prefabSnapshot,
		restorePrefabBytes,
		savePrefabSelection,
		addPrefabRecord,
		exportPrefab, duplicatePrefab } from '$lib/prefabs';
	// 37 R4: an edited prefab offers to update its instances (replicated, one undo)
	import { offerInstanceUpdate, updateInstances, selectInstances, prefabInstanceCounts } from '$lib/prefabLinks';
	// 37 R4: the prefab tab's folders + tags (local organisation of a local library)
	import {
		prefabFolder,
		prefabTagFilter,
		prefabFolderList,
		loadPrefabFolders,
		createPrefabFolder,
		renamePrefabFolder,
		deletePrefabFolder,
		movePrefabsTo
	} from '$lib/prefabLibrary';
	import { prefabView, folderPaths, nameOf as folderLeaf } from '$lib/prefabLibraryCore';
	import PrefabTagBar from './PrefabTagBar.svelte';
	import PrefabDetails from './PrefabDetails.svelte';
	// 21-I3: Export ▸ scene (.tpscene) — a scene containing just this prefab. Built from
	// the EMPTY payload plus this one object, never a capture of the live scene.
	// R22 round 13 P3: `sessions` is read for the Mount picker (which saved entries are
	// PROJECTS) and to notice a mounted volume whose source record has been deleted.
	import { emptySessionPayload, exportSessionZip, sessions, loadSessions } from '$lib/sessions';
	import { sceneBlobForDoor } from '$lib/chat/tpchatDoor.js'; // 56 C10
	// 56 C10/C8: Scene ▸ chats (.tpchat cards) and Scene ▸ references (kept chat pictures)
	import { chats as tpchats, openChat, renameChat, deleteChat, setChatInclude, downloadChatMarkdown, downloadTpchat, chatIdOfItem, forgetReference } from '$lib/chat/tpchatStore.js';
	import { selectedObjects } from '../../stores/sceneStore.js';
	import { sceneAssets } from '$lib/sceneAssets';
	import { findNodeAnyGraph } from '../../stores/flowStore';
	import { bottomDockActive, visibleDockKey, dockShownKeys, dockPaneOf, dockMinimized, setDockOccupant, dockHeight, dockModeArm, forgetDockTab } from '$lib/bottomDock';
	import { bottomDockable } from '$lib/bottomDockDrop';
	import { dragWindow } from '$lib/dragWindow';
	// 24-C1: the in-app clipboard for files and folders
	import { explorerClipboard, setClipboard, clearClipboard, isCutPending, clipboardLabel } from '$lib/explorerClipboard';
	import { focusStack } from '$lib/windowFocus';
	import ScrollStrip from '../ui/ScrollStrip.svelte';
	import { phoneShellActive } from '$lib/ui/phoneShell.js';
	import { holdEvent, HOLD_MS } from '$lib/ui/touchHold.js';
	import { tabbable, resizeGroup, tabGroups } from '$lib/windowTabs';
	import { dockable } from '$lib/docking';
	import ContextMenu from '../ContextMenu.svelte';
	import DockTabs from '../DockTabs.svelte';
	import WindowChrome from '../ui/WindowChrome.svelte';
	import { createAttachmentKey, fromAction } from 'svelte/attachments';
	import WindowShell from '../shared/WindowShell.svelte';
	import { clampWinSize, clampResize, anchorOf } from '$lib/windowSize';
	import { fly } from 'svelte/transition';
	import { motionMs } from '$lib/motion'; // 53 A5: instant under reduced motion
	import { safeStorage } from '$lib/safeStorage';
	import { minimalScroll } from '$lib/ui/minimalScroll.js';
	import { beginPlaceDrag, isPlaceable } from '$lib/placeDrag';
	import { packCacheIndex, loadPackCacheIndex, cachedBytesOf, deletePackCache } from '$lib/packCache';
	import { bytesLabel } from '$lib/placementDims';

	const clampH = (h: number) =>
		Math.min(Math.max(h || 300, 200), Math.round(window.innerHeight * 0.8));

	// 18-B: floating-window size limits, shared with the clamp helpers
	const WIN_MIN = { minW: 420, minH: 280 };
	const WIN_DEFAULT = { w: 720, h: 440 };

	let inlineStats: any = $state(null); // N4: poly stats for the Properties inline preview
	// 70 W2: `popped` = this instance lives in a pop-out window ($lib/windows/panelHost mounts it there)
	let { popped = false } = $props();
	let docked = $state(true);
	let winW = $state(720);
	let winH = $state(440);
	// 197: LOCAL explorer prefs (persisted). Folder-tree width/collapse/side now
	// live in WindowShell (keyed 'explorer'); these are Explorer-specific toggles.
	let singleClickOpen = $state(false);
	let showBreadcrumb = $state(true);
	// 197b: the WindowShell instance (imperative showSecondary) + what's selected
	// for the Properties (ⓘ) inspector: { kind:'item'|'folder', ... } | null
	let shell = $state<any>(null);
	let selected = $state<any>(null);
	if (typeof localStorage !== 'undefined') {
		// one-shot migration: the Explorer used to keep a docked height of its own
		// ('explorerHeight'). It is a dock TAB now, so the dock's shared height owns
		// it — adopt the old value once, then drop the key.
		try {
			const legacyH = safeStorage.getItem('explorerHeight');
			if (legacyH) {
				dockHeight.set(clampH(parseInt(legacyH) || 300));
				safeStorage.removeItem('explorerHeight');
			}
		} catch {}
		docked = safeStorage.getItem('explorerDocked') !== 'false';
		// 18-B: a size saved on a bigger screen must not come back oversized —
		// that is the state whose resize grip sits off-screen. Fitted BEFORE the
		// assignment so nothing reads $state during init (state_referenced_locally).
		const savedWin = clampWinSize(
			parseInt(safeStorage.getItem('explorerWinW') ?? '720') || 720,
			parseInt(safeStorage.getItem('explorerWinH') ?? '440') || 440,
			WIN_MIN
		);
		winW = savedWin.w;
		winH = savedWin.h;
		singleClickOpen = safeStorage.getItem('explorerSingleClickOpen') === 'true';
		showBreadcrumb = safeStorage.getItem('explorerBreadcrumb') !== 'false';
	}
	// touch / limited-width: keep the Explorer docked (no room to float; undock hidden),
	// unless the user opted into undocking on touch (Settings > Allow undocking)
	if (
		typeof window !== 'undefined' &&
		window.matchMedia?.('(pointer: coarse)').matches &&
		!get(mobileUndockAllowed)
	)
		docked = true;
	loadExplorer();
	loadPrefabs();
	loadPrefabFolders();
	loadMountedVolumes();

	// 37 R14: a named workspace layout was applied — re-read the mode + floating size
	// this panel read ONCE above (it stays mounted while closed, so nothing else would)
	// 70 W2: a popped-out instance renders its floating layout inside its window, never docked
	// svelte-ignore state_referenced_locally
	if (popped) docked = false;
	$effect(() =>
		popped ? undefined : onLayoutRestore(() => {
			const stored = storedPanelLayout(safeStorage.getItem, 'explorer', 720, 440);
			docked = !!(stored.docked || (window.matchMedia?.('(pointer: coarse)').matches && !get(mobileUndockAllowed)));
			const fit = clampWinSize(stored.w, stored.h, WIN_MIN);
			winW = fit.w;
			winH = fit.h;
		})
	);

	function setDocked(v: boolean) {
		docked = v;
		safeStorage.setItem('explorerDocked', String(v));
		if (v) bottomDockActive.set('explorer'); // re-docking makes it the visible panel
		else forgetDockTab('explorer'); // an undock gives up its slot, so re-docking is a fresh add at the end of the strip
	}

	// 4b: CONSUME the dock arm. The Controls toolbar's Explorer menu offers "Open as
	// dock tab" / "Open as floating window", and `docked` above is read from
	// localStorage exactly ONCE, at mount — so the toolbar writing that flag would be
	// inert at a live panel and the row would read as a dead button. It asks through
	// the store instead and `setDocked` (which owns the flag, this branch and the dock
	// occupancy together) is what acts. Same write-once shape as `explorerSceneSaveArm`.
	// W5: the seam is GENERAL now (`dockModeArm`, keyed by dock key) so the tab strip's
	// own context menu can undock any tab; the Explorer-only `explorerDockArm` it used
	// to own is gone, and the Controls menu asks through this one.
	$effect(() => {
		if (popped) return; // 70 W2: the main window's instance answers the arm
		const arm = $dockModeArm;
		if (!arm || arm.key !== 'explorer') return;
		dockModeArm.set(null);
		untrack(() => {
			if (arm.docked !== docked) setDocked(arm.docked);
			explorerClose.set(false); // the rows say "Open as …", so open it
		});
	});

	// A dock tab like any other: report docked+open (+ the SHARED dock height, which
	// feeds --bottom-inset) so the strip lists it, and render only while it is the
	// visible tab. Being covered by another tab closes nothing — this stays open.
	$effect(() => {
		if (popped) return; // 70 W2: a popped panel is no dock tab
		setDockOccupant('explorer', !$explorerClose && docked, $dockHeight);
		return () => setDockOccupant('explorer', false);
	});
	// W2: a MINIMIZED dock renders nothing while every tab stays open (the occupant
	// report above is untouched, so the strip comes back with its tabs intact)
	const dockVisible = $derived($dockShownKeys.includes('explorer'));

	// tab-grouped windows share one size: show the group's rect so a resize on any
	// member updates every tab, not just the active one.
	const myGroup = $derived($tabGroups.find((g: any) => g.members.includes('explorer')) ?? null);
	const effW = $derived(myGroup ? myGroup.rect.width : winW);
	const effH = $derived(myGroup ? myGroup.rect.height : winH);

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
		resizeGroup('explorer', winW, winH); // if grouped, resize the whole group
	}
	function endWinResize(e: any) {
		if (!winResizing) return;
		winResizing = false;
		e.currentTarget.releaseCapture?.(e.pointerId);
		saveWinSize();
	}
	function saveWinSize() {
		safeStorage.setItem('explorerWinW', String(winW));
		safeStorage.setItem('explorerWinH', String(winH));
	}
	/** 18-B: double-click the grip — back to the default size, position kept */
	function resetWinSize() {
		const fit = clampWinSize(WIN_DEFAULT.w, WIN_DEFAULT.h, WIN_MIN);
		winW = fit.w;
		winH = fit.h;
		resizeGroup('explorer', winW, winH);
		saveWinSize();
	}
	/** a shrinking viewport must not strand the window at a size that no longer fits */
	function fitToViewport() {
		const fit = clampWinSize(winW, winH, WIN_MIN);
		if (fit.w === winW && fit.h === winH) return;
		winW = fit.w;
		winH = fit.h;
		resizeGroup('explorer', winW, winH);
	}

	// --- content state ---
	let search = $state('');

	// ---- R22-R7: FILTERS -----------------------------------------------------------
	//
	// Two axes, because they answer two different questions a library gets asked: WHAT
	// IS IT (kind) and WHO CAN SEE IT (share state). The kind half has no dependency on
	// anything in this batch; the share half only means something once R1 exists.
	//
	// LOCAL COMPONENT STATE, not a store and not a saved pref: a filter is a thing you
	// do for a minute while looking for something, and one that survived a reload would
	// hide files from a user who had forgotten setting it — the same reasoning that keeps
	// `search` local.
	/** empty = every kind. @type {Set<string>} */
	let kindFilter = $state(new Set<string>());
	/**
	 * R22-R8 (user): a TOGGLE named "Local only", not a three-way. "Shared only" was the
	 * weaker half of the pair — the shared files are the ones with a dot, so they are
	 * already findable, while the local ones are exactly what you cannot pick out of a
	 * grid. One switch, one question: show me what is NOT in the project yet.
	 */
	let localOnly = $state(false);
	/** 39 P5: show only the pack items this device has downloaded (LOCAL, like the others) */
	let downloadedOnly = $state(false);

	/** R22-R8: is the Logs pane showing? LOCAL and session-only — it is a debugging
	 * view, and one that came back on every reload would be clutter. */
	let logOpen = $state(false);

	/**
	 * R22 ROUND 20 — IS THE HEADER ROW TOO NARROW FOR EVERYTHING IN IT.
	 *
	 * The row has a contract that `explorer-header-panels` pins: it must not overflow, the
	 * search box keeps its width, and the identity chip is the item that gives way by
	 * truncating its names. Round 11's view toggle (~52px) pushed it past what the chip has
	 * left to surrender, so the row overflowed — a control that is right at full width
	 * silently breaking a narrow one.
	 *
	 * The storage reading is what yields: it is the only thing up there answering a
	 * question nobody asked while working, and it is already conditional on the browser
	 * implementing `storage.estimate()`, so it has no claim on space the working controls
	 * need. The filter, the view and the transfers all change or report something you are
	 * doing.
	 *
	 * MEASURED, not a media query: the UNDOCKED window is ~700px wide inside a 1280px
	 * viewport, so a viewport query cannot see the case it exists for (and the suite checks
	 * exactly that case). A container query would read the right box, but `container-type`
	 * brings containment that makes the element a containing block for `position: fixed`
	 * descendants — the documented transform/backdrop-filter trap by another door, and this
	 * header hosts popovers.
	 */
	// ZERO IS NOT A WIDTH — see FilePreviewWindow's note: a tab group hides its inactive
	// members with `display: none`, and a hidden header measured 0, which trips every
	// threshold at once.
	let headerW = $state(1000);
	function headerWidth(node: HTMLElement) {
		const read = () => {
			const w = node.clientWidth;
			if (w > 0) headerW = w;
		};
		const ro = new ResizeObserver(read);
		ro.observe(node);
		read();
		return { destroy: () => ro.disconnect() };
	}
	const headerNarrow = $derived(headerW < 700);
	/**
	 * R22 ROUND 25 (user): "same for explorer undocked header if no space (dock button and X
	 * button should be always visible), you may hide 'Explorer' text keeping only its Lucide
	 * icon and hide 'search assets…' box, hide project name".
	 *
	 * The same ranking the preview window has, and for the same reason: when a row
	 * overflows, what falls off the end is whatever is LAST in the markup — here the dock
	 * button and the close. Both are the only way out of the state you are in, so they are
	 * the two that must never go, and everything else earns its place ahead of them.
	 *
	 * The order is the user's and it is the right one. The search box is the biggest single
	 * item and the least urgent (the grid is right there). The word "Explorer" goes next,
	 * keeping the icon — a titled window you are already looking at does not need to say its
	 * own name. The project chip is last to go because it answers "which project am I in",
	 * which is worth more than the rest of the chrome.
	 */
	const hideSearch = $derived(headerW < 520);
	const hideLabel = $derived(headerW < 420);
	// 38 R6: WindowChrome draws the floating header now; the width probe rides on it
	const headerAttrs = { [createAttachmentKey()]: fromAction(headerWidth) };
	const hideIdentity = $derived(headerW < 340);
	const filtering = $derived(kindFilter.size > 0 || localOnly || downloadedOnly);

	/** R22-R2: the share state of a card, and the ONE place the vocabulary is read. A
	 * derived remote row is shared BY DEFINITION — it is in the index and that is the
	 * only reason we know about it. */
	function shareOf(item: any) {
		if (item?.remoteItem) return 'peer';
		return item?.share ?? '';
	}
	const isShared = (item: any) => {
		const v = shareOf(item);
		return v === 'mine' || v === 'peer';
	};

	/** Applied to the assembled grid list. A card with no library record of its own (a
	 * pack entry, a scene asset, a project scene) is exempt from the SHARE axis rather
	 * than being filtered out by it — it has no share state to be wrong about. */
	function passesFilter(item: any) {
		if (kindFilter.size && !kindFilter.has(item.kind)) return false;
		if (localOnly) {
			// R22 round 13 P3: a mounted file is local BY CONSTRUCTION — it is a file on this
			// machine that no peer can reach, which is exactly what this filter asks for. It
			// takes the early yes because the share axis below reads a library record it has
			// none of (isOwnedItem excludes it, so the next line would empty every mount).
			if (item.volumeItem) return true;
			// a card with no library record of its own has no share state to be wrong about,
			// and a REMOTE row is by definition not local — both are out
			if (!isOwnedItem(item)) return false;
			if (isShared(item)) return false;
		}
		return true;
	}

	/**
	 * R22-R8 (user): "make sure local only applies to folders also (and shows only local
	 * files in those folders)". Two halves, and the second one falls out of `passesFilter`
	 * already scoping the grid. This is the first: a SHARED folder is not a local thing,
	 * so it goes. A folder that merely CONTAINS local files stays, or the filter would
	 * hide the way to reach them.
	 */
	function folderPassesFilter(folder: any) {
		// R22 round 10 (user): "should not show folders where no filtered items exist". It IS
		const subtree = folderSubtree(folder.id);
		// the standard — a filter narrows to what you asked for, and a folder you can open
		// only to find it empty is a dead end the filter itself created. Applied at ANY DEPTH,
		// so a match three folders down keeps the whole route to it visible: hiding an
		// ancestor would strand exactly the file the filter exists to show.
		if (kindFilter.size) {
			const inside = $explorerItems.filter((i) => subtree.includes(i.folderId ?? ''));
			if (!inside.some((i) => passesFilter(i))) return false;
		}
		if (!localOnly) return true;
		if (folder?.share === 'mine' || folder?.share === 'peer') {
			// ...unless something local is inside it, in which case it is a route rather than
			// a result, and hiding it would strand the files the filter exists to show
			return $explorerItems.some((i) => subtree.includes(i.folderId ?? '') && !isShared(i));
		}
		return true;
	}

	/** R22-R2: is the local/shared distinction worth drawing at all? In a project that
	 * has never shared a thing, muting every card would be pure noise. */
	/**
	 * R22 round 5 — WHEN IS THE LOCAL/SHARED DISTINCTION WORTH DRAWING?
	 *
	 * Whenever there is somebody to be distinguished FROM. The first rule was "once
	 * something in this project is shared", which produced the reported oddity: connect,
	 * drop one file, and it is not greyed — but drop a second after anything at all has
	 * been shared and both are. The question a session makes urgent is "can my peers see
	 * this?", and that question exists from the first file.
	 *
	 * Still off in a SOLO library, where every file is local and muting all of them says
	 * nothing while costing legibility everywhere.
	 */
	const sharingOn = $derived(
		// `openedPeers` is a SET, so this is `.size` — `.length` is undefined on one, which
		// is a silent always-false and exactly the bug this rule was written to fix
		($peers?.openedPeers?.size ?? 0) > 0 || sharedIndexInUse($projectManifest) || filtering
	);

	/** The owner of a shared row, in cloudHooks' three tiers. The checkmark is the whole
	 * point of the third one: only a plugin-vouched account earns it. */
	function ownerLabel(item: any) {
		const o = item?.owner;
		if (!o) return '';
		if (o.account) return o.account + ' ✓';
		// R22 round 9: with no name AND no id there is nobody to name — the old fallback
		// produced a bare "peer", which reads as a label rather than as the gap it is
		if (!o.name && !o.id) return '';
		return o.name || 'peer ' + String(o.id ?? '').slice(0, 4);
	}

	/**
	 * Who a Library row came from, '' for our own files and for cards that are views of something else
	 * (a pack, the Scene manifest, a mounted project, the bin). The rules live in shareDownload.js; this
	 * is only the wording. The name is the roster name of the participant the bytes came from, never the
	 * owner a shared row claims; a row with no bytes here yet says only that it came from someone.
	 */
	function fromLabel(item: any) {
		if (!item || item.packEntry || item.sceneEntry || item.volumeItem || item.deletedEntry || !fromPeer(item)) return '';
		return sharerName(item, $userdata, $peers?.peer?.id ?? null) || 'another participant';
	}
	/** a row from somebody else that is stored as text although its name says another kind */
	const keptText = (item: any) => !!item && !item.remoteItem && !!fromLabel(item) && keptAsText(item, kindOf(String(item.name ?? '')));
	const fromTitle = (item: any) =>
		'Shared here by ' + fromLabel(item) + (keptText(item) ? '. Kept as text: it downloads with .txt added.' : '');

	/**
	 * R22 round 2 (user) — THE MUTED TREATMENT, in one place because it lands on four
	 * different things: a file's icon, a file's thumbnail, a folder's icon and a name. A
	 * local file is not broken or absent, so this is a TINT and a fade rather than a
	 * different colour — the same reading the remote `.tpscene` cards already had.
	 *
	 * Only while `sharingOn`: in a project that has never shared anything there is no
	 * distinction to draw, and muting everything would cost legibility for no information.
	 */
	function mutedItem(item: any) {
		return sharingOn && isOwnedItem(item) && !isShared(item);
	}
	/** the same question for a folder (no `kind`, so no isOwnedItem) */
	function mutedFolder(folder: any) {
		return sharingOn && folder?.share !== 'mine' && folder?.share !== 'peer';
	}
	/** a thumbnail cannot be recoloured, so it is desaturated and faded instead */
	const MUTED_IMG = 'opacity-50 saturate-50';
	/** an icon is a glyph in currentColor, so it just goes quiet */
	const MUTED_ICON = 'text-text-faint';

	/**
	 * R22 round 2 (user): the PICTURE for a card. A file we hold renders its own
	 * thumbnail; a shared file we do NOT hold renders the one its owner pushed over the
	 * thumbnail channel, and asks for it if it has not arrived. Requesting from inside a
	 * getter is safe: `requestAssetThumb` carries the one-ask-per-session guard, so a grid
	 * of fifty remote cards asks fifty times once and never again.
	 */
	function thumbFor(item: any) {
		if (item?.thumbnail) return item.thumbnail;
		if (!item?.hash) return null;
		const cached = $sharedThumbs[item.hash];
		if (cached) return cached;
		if (item.remoteItem || item.remoteScene) requestAssetThumb(item.hash);
		return null;
	}

	/** The tooltip a card's share dot carries. */
	function shareTitle(item: any) {
		const who = ownerLabel(item);
		// R22 round 5: nobody in this session holds the bytes. Say so — a card that looks
		// like a download which never finishes is worse than one that admits the file is
		// out of reach, and this clears itself the moment a new peer arrives.
		if (item?.remoteItem && $unavailableHashes.has(item.hash))
			return (
				'Nobody here has this file' +
				(who ? ' \u2014 ' + who + ' shared it and has left' : '') +
				'. It will be fetched if they come back.'
			);
		if (item?.remoteItem)
			return 'Shared' + (who ? ' by ' + who : '') + '. Not on this device yet. Open it to download it.';
		if (shareOf(item) === 'mine') return 'Shared by you. Peers can see and download this';
		if (shareOf(item) === 'peer') return 'Shared' + (who ? ' by ' + who : '') + '. You have a copy';
		if (item?.wasShared) return 'No longer shared. Your copy is still here';
		return 'Local: only on this device';
	}
	let dropActive = $state(false);
	/**
	 * R22 round 11: a library drag is IN FLIGHT. The Deleted row hides itself while the bin
	 * is empty (round 7 — a destructive place should not be permanently on screen), which
	 * would make the very first drag onto it impossible; so it unhides for the duration of
	 * a drag and goes back to hiding afterwards.
	 *
	 * Cleared from `dragend` on WINDOW rather than from five `ondragend` attributes: the
	 * event fires on the source element and bubbles, and a drag that ends anywhere — over
	 * the viewport, off the window, cancelled with Esc — has to clear it.
	 */
	let libraryDragging = $state(false);
	/**
	 * R22 round 36: ...and its MIRROR — a drag that started IN the bin. The two are
	 * exclusive by construction (one drag, one origin), and a separate flag rather than a
	 * three-state one because every existing consumer of `libraryDragging` asks a question
	 * about the Deleted ROW, which a bin drag must answer with "no": the row may not offer
	 * itself as a target for something already in it, and a `dragover` can only read
	 * `dataTransfer.types`, never the payload, so the origin has to be remembered.
	 */
	let binDragging = $state(false);
	/** ...and the Deleted row is under the pointer right now */
	let binDropActive = $state(false);
	// R22 round 10: where the drop band goes — the scroller's own offset and visible
	// height, re-read on every dragover so a drag that also scrolls stays correct
	let dropBandTop = $state(4);
	let dropBandH = $state(0);
	function markDropActive() {
		dropActive = true;
		dropBandTop = (gridEl?.scrollTop ?? 0) + 4;
		dropBandH = Math.max(0, (gridEl?.clientHeight ?? 0) - 8);
	}
	let menu: any = $state(null); // {x, y, items, maxHeight?}
	/** highlighted drop target while dragging: folder id | 'root' | null (106.4) */
	let dropFolder: string | 'root' | null = $state(null);
	/** inline editor (106.1/2): {mode:'create'|'rename', parentId, folderId?, value} */
	let editing: any = $state(null);
	let expanded = $state(new Set<string>());
	if (typeof localStorage !== 'undefined') {
		try {
			expanded = new Set(JSON.parse(safeStorage.getItem('explorerExpanded') ?? '[]'));
		} catch {}
	}
	function toggleExpand(id: string) {
		const next = new Set(expanded);
		next.has(id) ? next.delete(id) : next.add(id);
		expanded = next;
		safeStorage.setItem('explorerExpanded', JSON.stringify([...next]));
	}

	// 197: Library is always open (no caret). Scene is pinned at the bottom and
	// collapsed by default; double-click it to reveal audio/config/textures.
	let sceneExpanded = $state(
		typeof localStorage !== 'undefined' && safeStorage.getItem('explorerSceneExpanded') === 'true'
	);
	function toggleScene() {
		sceneExpanded = !sceneExpanded;
		safeStorage.setItem('explorerSceneExpanded', String(sceneExpanded));
	}

	// N6: Packs section (mirror Scene) — expandable, lists packs; opening a pack
	// shows its items with lazily-resolved thumbnails.
	let packsExpanded = $state(
		typeof localStorage !== 'undefined' && safeStorage.getItem('explorerPacksExpanded') === 'true'
	);
	function togglePacks() {
		packsExpanded = !packsExpanded;
		safeStorage.setItem('explorerPacksExpanded', String(packsExpanded));
		if (packsExpanded && $packs.length === 0) loadPacks();
	}
	let thumbIdx: Record<string, number> = $state({}); // per pack-item webp->png->screenshot cursor
	let packZipInput: HTMLInputElement | undefined = $state();
	// 21-G8: the "Import project as folder (.tp)…" menu entry's hidden picker
	let tpImportInput: HTMLInputElement | undefined = $state();
	let hideBuiltinPacks = $state(
		typeof localStorage !== 'undefined' && safeStorage.getItem('explorerHideBuiltinPacks') === 'true'
	);
	// P5: per-pack hide (built-ins can't be truly deleted — they're bundled/CDN — so
	// hiding is the reversible alternative; imported packs delete outright)
	let hiddenPacks = $state(new Set<string>(loadHiddenPacks()));
	function loadHiddenPacks(): string[] {
		try {
			return JSON.parse(safeStorage.getItem('explorerHiddenPacks') || '[]');
		} catch {
			return [];
		}
	}
	function hidePack(name: string) {
		const s = new Set(hiddenPacks);
		s.add(name);
		hiddenPacks = s;
		safeStorage.setItem('explorerHiddenPacks', JSON.stringify([...s]));
		if ($activeFolder === 'pack:' + name) openFolder('packs');
	}
	function showAllHiddenPacks() {
		hiddenPacks = new Set();
		safeStorage.setItem('explorerHiddenPacks', '[]');
	}
	let shownPacks = $derived(
		$packs.filter(
			(p: any) => !(hideBuiltinPacks && p.source === 'default') && !hiddenPacks.has(p.name)
		)
	);
	loadPacks();
	async function importPackZipFile(file: File) {
		try {
			const pack = await importPackZip(file);
			packsExpanded = true;
			openFolder('pack:' + pack.name);
			showToast(`Imported pack "${pack.title}"`);
		} catch (err: any) {
			showToast('Pack import failed: ' + (err?.message ?? 'bad .zip'));
		}
	}
	async function onImportPackZip(e: Event) {
		const file = (e.target as HTMLInputElement).files?.[0];
		(e.target as HTMLInputElement).value = '';
		if (file) importPackZipFile(file);
	}
	// pack currently open (for the Properties attribution panel)
	let openPack = $derived(
		typeof $activeFolder === 'string' && $activeFolder.startsWith('pack:')
			? packByName($activeFolder.slice(5))
			: null
	);
	let packAttribModal = $state(false);
	let packAttribHtml = $state('');
	let packAttribLoading = $state(false);
	async function showPackAttribution(pack: any) {
		let html = pack.attributionHtml || '';
		if (!html && pack.attributionUrl) {
			// QW: the first fetch has a visible delay — open the modal immediately in a
			// loading state instead of leaving the click apparently ignored
			packAttribHtml = '';
			packAttribLoading = true;
			packAttribModal = true;
			try {
				const res = await fetch(pack.attributionUrl);
				if (res.ok) html = await res.text();
			} catch {}
			packAttribLoading = false;
			if (html) pack.attributionHtml = html; // second open is instant
		}
		if (!html)
			html =
				`<h3>${pack.title}</h3>` +
				(pack.copyright ? `<p>${pack.copyright}</p>` : '') +
				(pack.license ? `<p>License: ${licenseLabel(pack.license)}</p>` : '');
		packAttribHtml = html;
		packAttribModal = true;
	}
	// RP: where a pack's content comes from (index `source` field; imported packs
	// reuse their manifest homepage). Labelled with the repo slug for GitHub URLs,
	// the bare hostname otherwise.
	function packSourceUrl(pack: any): string {
		// a pack's own words (a zip's manifest, the pack index): a link only when it is plain https
		return httpsUrl(pack?.sourceUrl) || httpsUrl(pack?.homepage);
	}
	function packSourceLabel(url: string): string {
		const gh = /github\.com\/([^/]+\/[^/#?]+)/.exec(url);
		if (gh) return gh[1].replace(/\.git$/, '');
		try {
			return new URL(url).hostname;
		} catch {
			return url;
		}
	}
	// M-2/RP: install a default-list .zip pack (audio/SFX). Shared by the row menu
	// AND the in-grid install card — a zip-only pack has no item list, so its open
	// view must offer the install itself (right-click-only was undiscoverable).
	let installingPack = $state(false);
	async function installZipPack(pack: any) {
		if (installingPack) return;
		installingPack = true;
		try {
			const imported = await installDefaultPackZip(pack);
			packsExpanded = true;
			openFolder('pack:' + imported.name);
			// the $activeFolder effect won't re-fire when we were ALREADY viewing this
			// pack (same value -> no rerun in svelte 5) — load the items explicitly
			loadPackItems(imported);
			showToast(`Installed "${imported.title}"`);
		} catch (err: any) {
			showToast('Install failed: ' + (err?.message ?? 'bad .zip'));
		} finally {
			installingPack = false;
		}
	}
	function packRowMenu(e: MouseEvent, pack: any) {
		e.preventDefault();
		const items: any[] = [
			// 21-G1: the missing entry. A pack row LOOKS like a folder row and carries the
			// same name as the library folder its install created — that folder always
			// renamed; this row had no rename at all, which is what got reported.
			{
				label: 'Rename',
				tooltip: 'Your name for this pack: local to you, and it survives a reload',
				action: () => {
					packsExpanded = true;
					startRenamePack(pack);
				}
			},
			{ label: 'Attribution / license', action: () => showPackAttribution(pack) }
		];
		if (packSourceUrl(pack))
			items.push({ label: 'Open source', action: () => window.open(packSourceUrl(pack), '_blank', 'noopener') });
		// 39 P5: free every download of this pack (its items stay listed)
		if (pack.source === 'default') {
			const prefix = (pack.base ?? '') + '/';
			const urls = [...$packCacheIndex.keys()].filter((u) => u.startsWith(prefix));
			if (urls.length)
				items.push({
					label: 'Delete downloads (' + bytesLabel(cachedBytesOf(urls, $packCacheIndex)) + ')',
					icon: 'trash-2',
					tooltip: 'Frees what this device downloaded from this pack. Every item stays in the pack.',
					action: async () => {
						const freed = await deletePackCache(urls);
						showToast('Freed ' + bytesLabel(freed) + ' from ' + pack.title);
					}
				});
		}
		// M-2: a default-list .zip pack (e.g. audio/SFX) installs on demand
		if (pack.source === 'default' && pack.zip)
			items.push({ label: 'Install pack', action: () => installZipPack(pack) });
		if (pack.source === 'imported')
			items.push({
				label: 'Delete pack',
				danger: true,
				action: () => {
					removeImportedPack(pack.name);
					if ($activeFolder === 'pack:' + pack.name) openFolder('packs');
				}
			});
		else
			// P5: built-in packs are bundled/CDN — can't delete, so HIDE (reversible)
			items.push({ label: 'Hide pack', action: () => hidePack(pack.name) });
		menu = { x: e.clientX, y: e.clientY, items };
	}
	// fetch a pack's items when it's opened
	$effect(() => {
		const a = $activeFolder;
		if (typeof a === 'string' && a.startsWith('pack:')) {
			thumbIdx = {};
			loadPackItems(packByName(a.slice(5)));
		}
		// 39 P5: the cached badges and the pack rows' "Delete downloads"
		if (typeof a === 'string' && (a === 'packs' || a.startsWith('pack:'))) void loadPackCacheIndex();
	});
	// pack-item thumbnail: imported items carry a dataURL; default items resolve
	// webp -> png -> screenshot via the <img> onerror cursor, else a placeholder icon
	// 33 P2: the "animated" badge's words — what the item does and what sets it off, so a
	// door reads differently from a fan before anyone places it
	const BEHAVIOR_WORDS: Record<string, string> = {
		door: 'Opens and closes',
		toggle: 'Switches on and off',
		oneshot: 'Plays once',
		loop: 'Loops'
	};
	const TRIGGER_WORDS: Record<string, string> = {
		click: 'on a click',
		proximity: 'when you walk up to it',
		knock: 'when you knock on it'
	};
	function behaviorTitle(spec: any): string {
		if (!spec) return '';
		const what = BEHAVIOR_WORDS[spec.type] ?? 'Animated';
		const when = spec.type === 'loop' && spec.autoplay ? 'by itself' : (TRIGGER_WORDS[spec.trigger] ?? 'on a click');
		return 'Animated: ' + what.toLowerCase() + ' ' + when + ' in Interact or Play (never in Edit)';
	}

	function packThumb(item: any): string | null {
		if (item.resolvedThumb) return item.resolvedThumb; // P2: cached resolution
		if (item.thumbnail) return item.thumbnail;
		const cands = item.thumbs || [];
		return cands[thumbIdx[item.name] ?? 0] ?? null;
	}
	function packThumbError(item: any) {
		thumbIdx = { ...thumbIdx, [item.name]: (thumbIdx[item.name] ?? 0) + 1 };
	}
	// P2: the URL that actually loaded — remember it so switching packs doesn't re-probe
	function packThumbOk(item: any, src: string) {
		if (item.packName && !item.resolvedThumb && !item.thumbnail) {
			item.resolvedThumb = src;
			rememberThumb(item.packName, item.name, src);
		}
	}

	// icon-system: lucide kebab names, rendered through ui/Icon.svelte (data-driven)
	const KIND_ICONS: Record<string, string> = {
		image: 'image',
		audio: 'music',
		video: 'video', // 36-share: a recording
		text: 'file-text',
		object: 'box',
		prefab: 'boxes',
		'prefab-folder': 'folder', // 37 R4: a folder inside the Prefabs view
		scene: 'map', // 21-F4: a level (.tpscene)
		anim: 'person-standing', // 57 M1: an animation clip (.tpanim)
		splat: 'scan-box', // 102: a Gaussian splat (.ply / .spz / .splat)
		svg: 'pen-tool', // 81 X2: a vector drawing (.svg)
		tpchat: 'message-square', // 56 C10: a chat of the scene (Scene ▸ chats)
		perf: 'gauge' // 107b R1: a kept Profiler recording (.tpprof)
	};
	// semantic icon colors (ui.css classes over the --icon-* theme tokens)
	/** R22-R7: what a kind is CALLED in the filter. The store values are internal
	 * (`object` is a 3D model, `text` covers configs), so the raw key is not a label. */
	const KIND_LABELS: Record<string, string> = {
		image: 'Images',
		audio: 'Audio',
		video: 'Videos',
		text: 'Text and config',
		object: '3D models',
		prefab: 'Prefabs',
		scene: 'Scenes',
		anim: 'Animation clips',
		splat: 'Gaussian splats',
		perf: 'Performance recordings',
		svg: 'SVG drawings'
	};
	/** R22-R7: the filter's fixed order. Every kind the Explorer can hold, so the menu is
	 * a statement about the app rather than about this library's current contents. */
	const FILTER_KINDS = ['image', 'svg', 'object', 'splat', 'anim', 'audio', 'video', 'text', 'scene', 'prefab', 'perf'];
	const KIND_COLORS: Record<string, string> = {
		image: 'ico-image',
		audio: 'ico-audio',
		video: 'ico-image', // a moving picture takes the picture tint
		text: 'ico-doc',
		object: 'ico-object',
		prefab: 'ico-prefab',
		'prefab-folder': 'ico-folder',
		scene: 'ico-prefab', // 21-F4: levels share the prefab tint
		anim: 'ico-object', // 57 M1: a clip belongs with the models it moves
		splat: 'ico-object', // 102: a scan is placed like a model
		svg: 'ico-image', // 81 X2: a drawing takes the picture tint
		tpchat: 'ico-doc' // 56 C10
	};

	// ---- R22 round 13 P3: WHERE AM I, when it is not the library ----------------------
	/**
	 * THE MOUNT SCOPE, and the only `vol:` test in this component. Declared ABOVE every
	 * derived that reads it — a `$derived` referenced by an earlier one is a
	 * use-before-declaration (the same family as the module-level TDZ trap), which is the
	 * rule `listView` states for itself further down.
	 *
	 * Threading one scope rather than sprinkling `startsWith('vol:')` is what keeps the
	 * eleven read paths that must learn the namespace honest: each asks "am I in a mount,
	 * and which folder of it", and the parse lives in the leaf where it is testable.
	 */
	const volScope = $derived(volumeOf($activeFolder));
	/** the mounted volume RECORD for the current scope, or null. Reads the store directly
	 *  so the grid re-renders on a buffered edit — `volumeById` reaches it through get(),
	 *  which registers no dependency (the documented rule). */
	const volume: any = $derived(
		volScope
			? ($mountedVolumes.find((v: any) => v.id === volScope.volumeId) ??
					// 56 C13: a session volume is drawn by every read path a mount is
					$sessionVolumes.find((v: any) => v.id === volScope.volumeId) ??
					null)
			: null
	);
	/** 56 C13: the open place is a session volume — read-only, every edit verb is refused */
	const inSessionVol = $derived(!!volume?.session);
	/**
	 * 56 C13: A SESSION VOLUME IS READ-ONLY. Every edit verb a mount offers (rename, new folder,
	 * delete, drop or paste in) lands here first and is refused with the two things that DO work.
	 * @returns true when it refused
	 */
	function sessionReadOnly(volumeId: string | null | undefined): boolean {
		if (!isSessionVolumeId(volumeId)) return false;
		const v: any = $sessionVolumes.find((x: any) => x.id === volumeId);
		showToast(
			(v?.name ?? 'This session') +
				' is read-only. Copy to my library' +
				(v?.role === 'editor' ? ', or Save on host' : '')
		);
		return true;
	}
	/** a volume folder as a GRID/TREE row. Its `id` is the namespaced key, not the bare
	 *  folder uuid, for a reason that bites immediately: a project saved from THIS machine
	 *  carries the library's own folder uuids verbatim, so a bare id would make one drag
	 *  highlight two rows and one selection ambiguous. The raw id rides as `folderId`. */
	const volFolderRow = (vol: any, f: any): any => ({
		id: volumeKey(vol.id, f.id),
		volumeId: vol.id,
		folderId: f.id,
		name: f.name,
		parentId: f.parentId ?? null
	});
	/** the kind filter, applied to a volume's own subtree (the library's `folderPassesFilter`
	 *  walks `explorerItems`, which holds nothing of a mount). The share axis has no meaning
	 *  here — a mount is local by construction — so `localOnly` never hides a mounted row. */
	function volFolderPasses(vol: any, folder: any) {
		if (!kindFilter.size) return true;
		const subtree = [folder.folderId];
		for (let i = 0; i < subtree.length; i++)
			for (const f of vol.folders) if (f.parentId === subtree[i]) subtree.push(f.id);
		return vol.items.some(
			(i: any) => subtree.includes(i.folderId ?? '') && kindFilter.has(i.kind)
		);
	}

	// folders as a flat indented tree, respecting expansion (106.6)
	const folderTree = $derived.by(() => {
		const list = $explorerFolders;
		const out: { folder: any; depth: number; hasChildren: boolean }[] = [];
		const walk = (parentId: string | null, depth: number) => {
			for (const folder of list.filter((f) => (f.parentId ?? null) === parentId)) {
				const hasChildren = list.some((f) => f.parentId === folder.id);
				out.push({ folder, depth, hasChildren });
				if (expanded.has(folder.id)) walk(folder.id, depth + 1);
			}
		};
		walk(null, 0);
		return out;
	});

	// ---- R22 round 36: THE BIN IS A TREE ---------------------------------------------
	/**
	 * WHERE IN DELETED AM I. `'deleted'` is the bin's root and `'deleted:<folderId>'` is a
	 * node inside it — one scope derived once, the `volScope` precedent, rather than the
	 * `=== 'deleted' || === 'deletedlog'` pair that was spelled out in eleven places and
	 * had to be found in all eleven every time the namespace grew.
	 *
	 * `'deletedlog'` is still answered here because the store can hold it (a saved value, a
	 * deep link, an older suite); `openFolder` rewrites it to `'deleted'` + the spent
	 * toggle, so it never survives a navigation.
	 */
	const binScope = $derived.by((): { inBin: boolean; folderId: string | null } => {
		const a = $activeFolder;
		if (a === 'deleted' || a === 'deletedlog') return { inBin: true, folderId: null };
		if (typeof a === 'string' && a.startsWith('deleted:'))
			return { inBin: true, folderId: a.slice('deleted:'.length) || null };
		return { inBin: false, folderId: null };
	});
	/**
	 * The log, the held set and the tree read off it.
	 *
	 * DECLARED HERE, above everything that reads them, for the reason `listView` is:
	 * a `$derived` referenced by an earlier one is a use-before-declaration.
	 *
	 * The held set is read from the STORES, never through a sharedLibrary helper: a helper
	 * that reaches the shelves with `get()` registers no dependency, so a purge would leave
	 * every derivation below byte-identical (round 9's bug, verbatim). `buildDeletedTree`
	 * takes `$explorerFolders` as an ARGUMENT for the same reason — a folder that still
	 * exists is a GHOST node in the bin, and the store has to be the dependency.
	 */
	const deletedRows = $derived(deletedLog($projectManifest));
	const deletedHeld = $derived(new Set([...$explorerItems, ...$hiddenItems].map((i: any) => i.hash)));
	// 24-C2: a log row written since carries the RECORD id it is about, so "do we still hold
	// it" is asked of that record — two deleted copies share a hash, and purging one must
	// not leave the other's row looking spent (or vice versa). An older row is judged by
	// hash as before. Same STORE-read rule as `deletedHeld`, for the same reason.
	const deletedHeldIds = $derived(new Set([...$explorerItems, ...$hiddenItems].map((i: any) => i.id)));
	const binHeld = (r: any): boolean => (r?.id ? deletedHeldIds.has(r.id) : deletedHeld.has(r?.hash));
	const deletedTree = $derived(buildDeletedTree(deletedRows, $explorerFolders));
	/** the rows this view is showing at all: the bin, or the whole record when the
	 *  cleaned-up toggle is on (those extra rows are dimmed and offer no Restore). */
	const binRows = $derived(
		$explorerBinShowSpent
			? deletedRows
			: partitionDeleted(deletedRows, deletedHeld, $explorerFolders, deletedHeldIds).bin
	);
	// keyed by the row's LOG KEY (24-C2: the record id when it has one, the hash otherwise) —
	// the card id namespace below is built from the same key
	const binVisibleKeys = $derived(new Set(binRows.map((r: any) => logKeyOf(r))));
	/**
	 * The FOLDER NODES of the node you are standing in. Plain layout offers none — that is
	 * the whole of what "plain" means here, and it is why navigation into a node is not
	 * offered there either.
	 *
	 * A real deleted folder shows when its own row is visible; a GHOST (a folder still in
	 * the Library that holds deleted files) has no row of its own, so it shows when
	 * anything under it does. Without that second rule the default empty-on-load bin would
	 * draw a ghost for every folder anybody ever deleted out of.
	 */
	const binFolderNodes = $derived.by((): any[] => {
		if (!binScope.inBin || $explorerBinLayout !== 'tree') return [];
		const kids = deletedTree.children.get(binScope.folderId) ?? { folders: [], items: [] };
		return kids.folders
			.filter((node: any) => {
				if (!node.ghost) return binVisibleKeys.has(logKeyOf(node.row));
				const under = deletedTree.descendants(node.id);
				return (
					under.items.some((r: any) => binVisibleKeys.has(logKeyOf(r))) ||
					under.folders.some((n: any) => n.row && binVisibleKeys.has(logKeyOf(n.row)))
				);
			})
			.map((node: any) => ({
				// the card id namespace the whole view addresses these by. It is NOT a library
				// folder id, and every handler that could write to one checks the prefix.
				id: 'deletedfolder:' + node.id,
				nodeId: node.id,
				name: node.name,
				parentId: node.parentId ?? null,
				deletedNode: true,
				ghost: node.ghost,
				row: node.row ?? null
			}));
	});
	/** ...and the ITEM rows beside them: this node's own in tree layout, every row in the
	 *  library flat in plain layout (where the Location column is what carries the place). */
	const binItemCards = $derived.by((): any[] => {
		if (!binScope.inBin) return [];
		const rows =
			$explorerBinLayout === 'tree'
				? (deletedTree.children.get(binScope.folderId) ?? { folders: [], items: [] }).items.filter(
						(r: any) => binVisibleKeys.has(logKeyOf(r))
					)
				: binRows.filter((r: any) => !isFolderRow(r));
		return rows.map((r: any) => ({
			// 24-C2: the card is the LOG ROW, keyed as the row is — the record id for a
			// deletion logged since C2 (so two deleted copies are two cards), the hash before
			id: 'deleted:' + logKeyOf(r),
			binKey: logKeyOf(r),
			name: r.name,
			kind: r.kind || 'text',
			hash: r.hash,
			// the parent AT DELETION TIME, which is what Restore puts it back into
			folderId: r.folderId ?? null,
			location: deletedTree.locationOf(r),
			size: 0,
			createdAt: r.at,
			// R22 round 7: the picture was recorded when the file was deleted, because once
			// the bytes are reclaimed it can never be derived again
			thumbnail: deletedThumb(r),
			owner: r.by ?? null,
			deletedEntry: true,
			restorable: binHeld(r)
		}));
	});
	/** the ancestor chain of a bin NODE as text ("A / B"), for the Location column and the
	 *  node menus. Empty string at the bin root, which reads as "the Library". */
	function binNodePath(nodeId: string | null): string {
		const parts: string[] = [];
		let cur: any = nodeId ? deletedTree.nodes.get(nodeId) : null;
		while (cur) {
			parts.unshift(cur.name);
			cur = cur.parentId ? deletedTree.nodes.get(cur.parentId) : null;
		}
		return parts.join(' / ');
	}

	const childFolders = $derived.by((): any[] => {
		// P3: inside a mount the subfolders come from the VOLUME, and nothing about the
		// library is read at all
		if (volScope)
			return volume
				? volume.folders
						.filter((f: any) => (f.parentId ?? null) === volScope.folderId)
						.map((f: any) => volFolderRow(volume, f))
						.filter((f: any) => volFolderPasses(volume, f))
				: [];
		// R22 round 36: the bin's folder cards come from the deleted TREE, not the library.
		// They ride this derivation so that the grid, the list, the sort ("folders first"),
		// the Shift-range and the arrow keys all see them without a second code path.
		if (binScope.inBin) return binFolderNodes;
		return $explorerFolders
			.filter((f) => (f.parentId ?? null) === ($activeFolder === 'prefabs' ? '__none__' : ($activeFolder ?? null)))
			// R22-R8: the Local-only filter reaches FOLDERS too, not just their contents
			.filter(folderPassesFilter);
	});

	const gridItems = $derived.by(() => {
		// P3: A MOUNTED PROJECT'S FILES. First branch, and deliberately the whole of it —
		// none of the five library sources below (items, prefabs, packs, the manifest's
		// missing scenes, the shared index's remote rows) means anything inside a mount, and
		// mixing any of them in would put a card from THIS project into a view of another.
		if (volScope) {
			if (!volume) return [];
			const q = search.trim().toLowerCase();
			const rows = q
				? volume.items.filter((i: any) => i.name.toLowerCase().includes(q))
				: volume.items.filter((i: any) => (i.folderId ?? null) === volScope.folderId);
			return rows
				.map((i: any) => ({
					...i,
					volumeId: volume.id,
					volumeName: volume.name,
					volumeItem: true,
					...(volume.session ? { sessionItem: true } : {})
				}))
				.filter(passesFilter);
		}
		if ($activeFolder === 'prefabs') {
			// 37 R4: the tab has FOLDERS and TAGS now — folder cards first, then the prefabs
			// filed here; a search or a tag filter reaches everything below (prefabLibraryCore)
			const view = prefabView($prefabs, $prefabFolderList, $prefabFolder, $prefabTagFilter, search);
			return [
				...view.folders.map((f) => ({
					id: 'prefabfolder:' + f.path,
					name: f.name,
					kind: 'prefab-folder',
					prefabFolder: f.path,
					count: f.count
				})),
				...view.items.map((p: any) => ({
					id: 'prefab:' + p.id,
					name: p.name,
					kind: 'prefab',
					thumbnail: p.thumbnail,
					prefabId: p.id,
					tags: p.tags ?? []
				}))
			];
		}
		// P4: the Packs root — one card per pack (single-click a pack card opens it)
		if ($activeFolder === 'packs') {
			return shownPacks.map((p: any) => ({
				id: 'packfolder:' + p.name,
				name: p.title,
				kind: 'pack-folder',
				packName: p.name
			}));
		}
		// N6: a pack's items (default packs from libraryList, imported from a manifest).
		// Give each a stable unique id — default items have none, and the keyed {#each}
		// needs one (duplicate undefined keys crash the block).
		if (typeof $activeFolder === 'string' && $activeFolder.startsWith('pack:')) {
			// 39 P5: the ONE filter axis a pack view answers is "Downloaded" (the type / Local only
			// axes have always left pack items alone — a pack item has no share state)
			return $openPackItems
				.filter((it) => !downloadedOnly || !it.glbUrl || $packCacheIndex.has(it.glbUrl))
				.map((it) => ({ ...it, packEntry: true, id: it.id ?? `pack:${it.packName}:${it.name}` }));
		}
		// the Scene manifest (108): a derived, always-shared view — never editable
		// R22 round 4: THE RECYCLE BIN, a derived view like the Scene manifest — the log is
		// the truth and these cards are a reading of it, so there is no CRUD to keep in step.
		//
		// R22 round 9 / 13 left their marks on the shape (`restorable` read off the SHELVES
		// rather than through a get()-helper, and the bin being the half of the array whose
		// bytes are still here). Round 22 moved the whole derivation UP to `binItemCards`,
		// beside the tree it is now read out of — the cards of one NODE in tree layout, every
		// row flat in plain layout — because `childFolders` needs the same tree and a
		// derivation cannot be declared after the one that reads it.
		if (binScope.inBin) return binItemCards;
		if (typeof $activeFolder === 'string' && $activeFolder.startsWith('scene')) {
			const group = $activeFolder.split(':')[1] ?? null;
			return $sceneAssets
				.filter((entry) => !group || entry.group === group)
				.map((entry) => ({ ...entry, sceneEntry: true, thumbnail: entry.dataUrl ?? null }));
		}
		const inFolder = $explorerItems.filter((item) => (item.folderId ?? null) === ($activeFolder ?? null));
		const q = search.trim().toLowerCase();
		const scoped = q ? $explorerItems.filter((item) => item.name.toLowerCase().includes(q)) : inFolder;
		// P2a: PROJECT SCENES THIS PEER DOES NOT HOLD. Reported as "when a user connects
		// they will not see project scenes" and "if peers create a scene in the project it
		// disappears" — both the same gap: the manifest replicates and names every scene,
		// while the library (placement + bytes) is local, so a joiner could TRAVEL to a
		// scene it could not SEE. These cards are DERIVED from the manifest, never stored:
		// no message type, nothing to migrate, and the moment the bytes land the real item
		// takes over (the card is keyed by the same pointer hash). Opening one pulls it
		// through travel's existing hash pull. The `sceneEntry` precedent, one view over:
		// a derived card carries no CRUD.
		const held = new Set([...$explorerItems, ...$hiddenItems].map((i) => i.hash));
		const missing = Object.entries($projectManifest.scenes)
			.map(([name, entry]: [string, any]) => ({
				name,
				hash: entry.history[entry.history.length - 1]
			}))
			.filter((r) => r.hash && !held.has(r.hash))
			.filter((r) => !q || r.name.toLowerCase().includes(q))
			.sort((a, b) => a.name.localeCompare(b.name))
			.map((r) => ({
				id: 'remote:' + r.hash,
				name: r.name + '.tpscene',
				kind: 'scene',
				hash: r.hash,
				folderId: null,
				size: 0,
				thumbnail: null,
				createdAt: 0,
				// the marker every consumer branches on. `remoteScene` and not a reuse of
				// `sceneEntry`: that one means the Scene ASSET view, and conflating them would
				// put this card in a menu written for a different thing.
				remoteScene: true
			}));
		// R22-R1: THE SHARED ROWS WHOSE BYTES ARE NOT HERE. Same idea as `missing` above and
		// deliberately the same shape — an index row is not a library record, so writing one
		// would leave a phantom card behind the moment its owner unshared it. Unlike a
		// project scene these DO have a folder, because the row carries placement, so they
		// appear inside the shared folder they belong to.
		const remoteShared = remoteSharedRows($projectManifest)
			.filter((r: any) => !missing.some((m) => m.hash === r.hash))
			.filter((r: any) => (q ? r.name.toLowerCase().includes(q) : (r.folderId ?? null) === ($activeFolder ?? null)))
			.sort((a: any, b: any) => String(a.name).localeCompare(String(b.name)))
			.map((r: any) => ({
				// 24-C2: keyed by the ROW (two copies nobody here holds share a hash, and a
				// keyed each over one key would throw); `rowKey` is what Unshare tombstones
				id: 'shared:' + rowKeyOf(r),
				rowKey: rowKeyOf(r),
				name: r.name,
				kind: r.kind || 'text',
				hash: r.hash,
				folderId: r.folderId ?? null,
				size: 0,
				thumbnail: null,
				createdAt: 0,
				owner: r.owner ?? null,
				// its own marker rather than a reuse of `remoteScene`: that one means a project
				// SCENE the manifest names, and its menu is written for travelling there
				remoteItem: true
			}));
		// they belong to the PROJECT rather than to a folder, so they show at the library
		// root (and in any search) — never inside a folder they were never placed in
		const atRoot = !q && ($activeFolder ?? null) === null;
		const all = atRoot || q ? [...scoped, ...missing, ...remoteShared] : [...scoped, ...remoteShared];
		return all.filter(passesFilter);
	});

	// ---- 21-G9: IDENTITY (who am I / where am I), above the LOCATION crumbs -----------
	// Two different questions, deliberately two rows: the crumbs below say which FOLDER
	// you are browsing, this one says which PROJECT and SCENE you are in. The project
	// name is editable in place (the file's own inline-rename convention: Enter and blur
	// commit, Escape cancels) — never a window.prompt (fork 14).
	// The scene half reads `currentLevel`, the manifest's authoritative NAME, and not
	// the item's filename: `renameItem` can rename the file under it, and travel-by-name
	// resolves the name, so the filename is not the identity.
	// 21-H1 (locked answer 7): blur COMMITS here too — `commitProjectEdit` is the blur
	// handler, and Escape nulls the state before any blur can read it, so cancelling and
	// then losing focus cannot re-commit the name Escape just dropped.
	let projectEdit: string | null = $state(null);
	const projectLabel = $derived($projectManifest.name || 'Untitled project');
	const openSceneHash = $derived($currentLevel?.hash ?? null);
	// ROADMAP 22 R5 — RENAME THE OPEN SCENE FROM THE CHIP. Fork 3, locked: the scene is
	// primary and its files follow, so the chip shows both halves — the scene NAME (the
	// manifest key) and, in brackets, the FILE it is currently loaded from — and renaming
	// the name is what moves the file. Double-click or the chip's own context menu opens
	// the same inline editor the project name uses (Enter/blur commit, Escape cancels; the
	// no-prompt rule). `renameScene` decides whether it is a project rename (replicated)
	// or a loose file's (local), and says so in its toast.
	let sceneEdit: string | null = $state(null);
	/** the file the open scene was loaded from, on either shelf; '' for an adopted identity */
	const openSceneFile = $derived(
		openSceneHash
			? ([...$explorerItems, ...$hiddenItems].find((i: any) => i.hash === openSceneHash)?.name ?? '')
			: ''
	);
	function startSceneEdit() {
		if (!$currentLevel?.name) return;
		settlePendingEdit();
		sceneEdit = $currentLevel.name;
	}
	function commitSceneEdit() {
		if (sceneEdit === null) return;
		const next = sceneEdit.trim();
		const from = $currentLevel?.name ?? '';
		sceneEdit = null;
		if (!next || next === from) return;
		if (!isValidName(next)) return showToast('A scene name cannot be empty or contain * \\ /');
		renameScene(from, next);
	}
	function sceneKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter') commitSceneEdit();
		else if (e.key === 'Escape') sceneEdit = null;
		e.stopPropagation();
	}
	function sceneChipMenu(e: MouseEvent) {
		e.preventDefault();
		e.stopPropagation();
		menu = {
			x: e.clientX,
			y: e.clientY,
			items: [
				{
					label: 'Rename scene…',
					icon: 'pencil',
					tooltip: 'Rename "' + ($currentLevel?.name ?? '') + '". Its files follow, on every peer',
					action: startSceneEdit
				},
				{ label: 'Find its file', icon: 'search', action: () => void revealOpenScene() }
			]
		};
	}
	function startProjectEdit() {
		projectEdit = $projectManifest.name ?? '';
	}
	function commitProjectEdit() {
		if (projectEdit === null) return;
		setProjectName(projectEdit);
		projectEdit = null;
	}
	function projectKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter') commitProjectEdit();
		else if (e.key === 'Escape') projectEdit = null;
		e.stopPropagation();
	}
	/**
	 * 21-I2: clicking the SCENE half of the chip finds its card — navigate to the folder
	 * the file lives in, select it and scroll it into view. It does NOT open or travel:
	 * you are already in that scene, and the question the chip answers is "where IS it".
	 * The card it lands on already wears 21-G9's emerald accent, so the answer is visible
	 * the moment the grid redraws.
	 *
	 * The two ticks are load-bearing: changing `activeFolder` fires the view-change effect
	 * that WIPES the selection (21-H3), so a selection written before it flushes is thrown
	 * away — and `activeFolder.set` notifies even when the id is unchanged, so the
	 * already-here case needs the same wait.
	 */
	/** Save the open scene under the name it already has - the same act Ctrl+S performs
	 * and the same two arguments `sceneOpenGuard` passes when it saves before opening
	 * something else. Only reachable while `$sceneDirty`, so there is no clean branch
	 * here: the button is disabled instead, which is also what greys it. */
	async function saveOpenScene() {
		const name = $currentLevel?.name;
		if (!name) return;
		const saved = await saveSceneAsLevel(name, activeLibraryFolder());
		showToast(saved ? 'Saved "' + name + '"' : 'Could not save "' + name + '"');
	}
	async function revealOpenScene() {
		const hash = openSceneHash;
		if (!hash) return;
		const item = $explorerItems.find((i) => i.hash === hash);
		if (!item) {
			showToast('The open scene has no file in this library');
			return;
		}
		await revealItem(item);
	}

	/**
	 * The body of the above, taking the ITEM rather than finding it — the same walk is
	 * what the import-duplicates modal's Reveal asks for, and that asker is a modal at the
	 * App root which cannot reach any of this component's state.
	 * @param item the library item to land on
	 */
	async function revealItem(item: any) {
		if (search) search = '';
		activeFolder.set(item.folderId ?? null);
		await tick();
		await tick();
		setSel([item.id]);
		inspectItem(item);
		await tick();
		document
			.querySelector(`[data-card-id="${item.id}"]`)
			?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	}

	/** chat-menu-s1: land on a Scene card: open its Scene folder, select the card, scroll it into view */
	async function revealSceneCard(card: any) {
		if (search) search = '';
		sceneExpanded = true;
		activeFolder.set('scene:' + card.group);
		await tick();
		await tick();
		setSel([card.id]);
		document.querySelector(`[data-card-id="${card.id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	}

	/** 199-int: the Scene list is computed 400 ms after a change (sceneAssets.js), so a chat just saved,
	 *  or an Explorer just opened by the toast's Show, has no card yet: wait up to 3 s before giving up */
	async function revealSceneCardWhenListed(id: string) {
		for (let i = 0; i < 30; i++) {
			const card = get(sceneAssets).find((a: any) => a.id === id);
			if (card) return revealSceneCard(card);
			await new Promise((r) => setTimeout(r, 100));
		}
		showToast('That file is no longer in your library');
	}

	// loose-scenes fix (bug 2a): Reveal, asked for from the import-duplicates modal.
	// A request store rather than a callback because the asker lives at the App root
	// and this component may not even be mounted; the id is CLEARED on the way through
	// so a second Reveal of the same item still fires.
	$effect(() => {
		const id = $revealItemId;
		if (!id) return;
		untrack(() => {
			revealItemId.set(null);
			const item = [...$explorerItems].find((i) => i.id === id);
			const folder = item ? null : $explorerFolders.find((f: any) => f.id === id);
			// chat-menu-s1: a Scene card (a chat in Scene > chats) is revealed in its own Scene folder
			const sceneCard = item || folder ? null : $sceneAssets.find((a: any) => a.id === id);
			if (item) void revealItem(item);
			else if (folder) void revealFolder(folder);
			else if (sceneCard) void revealSceneCard(sceneCard);
			else if (String(id).startsWith('chat:')) void revealSceneCardWhenListed(id);
			else showToast('That file is no longer in your library');
		});
	});

	// 107: expandExplorerTo (the assistant's show {reveal}, beside Reveal above): open the tree down to a
	// folder — its ancestors and itself — and scroll its row into view. Cleared on the way through.
	$effect(() => {
		const id = $explorerExpandTo;
		if (!id) return;
		untrack(() => {
			explorerExpandTo.set(null);
			expandAll(ancestorsOf(id));
			void tick().then(() => document.querySelector(`[data-tree-folder="${id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
		});
	});
	/** the folder ids from `id` up to the root @param {string | null} id */
	function ancestorsOf(id: string | null): string[] {
		const out: string[] = [];
		for (let at = id, i = 0; at && i < 64; i++) {
			const f = $explorerFolders.find((x: any) => x.id === at);
			if (!f) break;
			out.push(f.id);
			at = f.parentId ?? null;
		}
		return out;
	}
	function expandAll(ids: string[]) {
		if (ids.every((id) => expanded.has(id))) return;
		const next = new Set(expanded);
		for (const id of ids) next.add(id);
		expanded = next;
		safeStorage.setItem('explorerExpanded', JSON.stringify([...next]));
	}
	/** 107: Reveal for a FOLDER — its card selected in its parent, the same walk as a file's @param {any} folder */
	async function revealFolder(folder: any) {
		if (search) search = '';
		activeFolder.set(folder.parentId ?? null);
		await tick();
		await tick();
		setSel([folder.id]);
		await tick();
		document.querySelector(`[data-card-id="${folder.id}"]`)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	}

	/**
	 * 21-G9: the active folder AS A REAL LIBRARY FOLDER, or null. `activeFolder` also
	 * holds pseudo locations — `prefabs`, `packs`, `pack:<name>`, `scene…` — which are
	 * views, not places a file can be written to. levels.js validates the id it is given
	 * as well (a folder can be deleted between here and there); this is the cheap half.
	 */
	function activeLibraryFolder(): string | null {
		return activeLibraryFolderOf($activeFolder);
	}
	/** the library folder a key names, or null (the root, a mount, the bin, a derived view) @param {string | null} a */
	function activeLibraryFolderOf(a: string | null | undefined): string | null {
		if (typeof a !== 'string' || !a) return null;
		// R22 round 13: the two DELETED views belong here as well. They were missing, which
		// was only unreachable rather than harmless — neither view offers Save scene, so
		// nothing could ask; a scene written with folderId 'deleted' would be an orphan.
		// R22 round 36: and a bin NODE is not a place either — the folder it names has been
		// deleted, so writing a scene into it would mint an orphan with a plausible id.
		if (a === 'deleted' || a === 'deletedlog' || a.startsWith('deleted:')) return null;
		if (a === 'prefabs' || a === 'packs' || a.startsWith('pack:') || a.startsWith('scene')) return null;
		// P3: a MOUNT is not a place in this library either — a scene saved while browsing
		// one must not be written with a folderId no library folder holds (which is an
		// orphan: invisible, and in the Scenes folder's case unreachable)
		if (volumeOf(a)) return null;
		return a;
	}

	// 197d: breadcrumb trail for the current location (click a crumb to navigate)
	const crumbs = $derived.by(() => {
		const a = $activeFolder;
		// P3: a mount's trail starts at the mount, never at "Library" — that is precisely
		// where these files are not (the bin's own lesson, one root over)
		if (volScope) {
			const out = [
				{ label: volume?.name ?? 'Mounted project', id: volumeKey(volScope.volumeId) as string | null }
			];
			const rows = volume?.folders ?? [];
			const chain: any[] = [];
			let cur: any = rows.find((f: any) => f.id === volScope.folderId);
			while (cur) {
				chain.unshift(cur);
				cur = cur.parentId ? rows.find((f: any) => f.id === cur.parentId) : undefined;
			}
			for (const f of chain) out.push({ label: f.name, id: volumeKey(volScope.volumeId, f.id) });
			return out;
		}
		if (a === 'prefabs') {
			// 37 R4: "Prefabs / Furniture / Chairs" — each crumb a `prefabs/<path>` id that
			// openFolder answers by moving the view's own folder, not `activeFolder`
			const out = [{ label: 'Prefabs', id: 'prefabs' as string | null }];
			let path = '';
			for (const seg of ($prefabFolder || '').split('/').filter(Boolean)) {
				path = path ? path + '/' + seg : seg;
				out.push({ label: seg, id: 'prefabs/' + path });
			}
			return out;
		}
		if (a === 'packs') return [{ label: 'Packs', id: 'packs' as string | null }];
		// R22 round 7: the bin is its own place, so the breadcrumb has to say so — it read
		// "Library", which is exactly where these files are not.
		//
		// R22 round 36: ...and now it is a TREE, so the trail walks it exactly as the library's
		// does — "Deleted / A / B". Round 13's "Deleted / Log" is gone with the tabs: the
		// cleaned-up rows are a view FLAG over whatever node you are standing in, and a flag
		// that appeared as a crumb would claim to be somewhere you can walk into.
		if (binScope.inBin) {
			const out = [{ label: 'Deleted', id: 'deleted' as string | null }];
			const chain: any[] = [];
			let cur: any = binScope.folderId ? deletedTree.nodes.get(binScope.folderId) : null;
			while (cur) {
				chain.unshift(cur);
				cur = cur.parentId ? deletedTree.nodes.get(cur.parentId) : null;
			}
			for (const n of chain) out.push({ label: n.name, id: 'deleted:' + n.id });
			return out;
		}
		if (typeof a === 'string' && a.startsWith('pack:')) {
			const p = packByName(a.slice(5));
			return [
				{ label: 'Packs', id: 'packs' as string | null },
				{ label: p?.title || a.slice(5), id: a as string | null }
			];
		}
		if (typeof a === 'string' && a.startsWith('scene')) {
			const sub = a.split(':')[1];
			const out = [{ label: 'Scene', id: 'scene' as string | null }];
			if (sub) out.push({ label: sub, id: a });
			return out;
		}
		const out = [{ label: 'Library', id: null as string | null }];
		if (typeof a === 'string') {
			const chain: any[] = [];
			let cur: any = $explorerFolders.find((f: any) => f.id === a);
			while (cur) {
				chain.unshift(cur);
				cur = cur.parentId ? $explorerFolders.find((f: any) => f.id === cur.parentId) : undefined;
			}
			for (const f of chain) out.push({ label: f.name, id: f.id });
		}
		return out;
	});

	// 197: rich Properties for the selected item (Kind/Size/Folder/Added/Hash +
	// per-kind Details) — ported from the old file inspector.
	const selItem = $derived(selected?.kind === 'item' ? selected.item : null);
	const itemFolderPath = $derived.by(() => {
		if (!selItem) return '';
		const parts: string[] = [];
		// P3: a mounted file's path is inside its own project, and saying "Library" would
		// name the one place it is not
		if (selItem.volumeItem) {
			const rows: any[] = isSessionVolumeId(selItem.volumeId)
				? (($sessionVolumes.find((v: any) => v.id === selItem.volumeId) as any)?.folders ?? [])
				: volumeFolders(selItem.volumeId);
			let at: any = selItem.folderId ?? null;
			while (at) {
				const f = rows.find((x: any) => x.id === at);
				if (!f) break;
				parts.unshift(f.name);
				at = f.parentId ?? null;
			}
			return (selItem.volumeName ?? 'Mounted project') + (parts.length ? ' / ' + parts.join(' / ') : '');
		}
		let parent: any = selItem.folderId ?? null;
		while (parent) {
			const f = $explorerFolders.find((x: any) => x.id === parent);
			if (!f) break;
			parts.unshift(f.name);
			parent = f.parentId ?? null;
		}
		return 'Library' + (parts.length ? ' / ' + parts.join(' / ') : '');
	});
	// 21-H2: a prefab's facts. `$prefabs` is passed as an UNUSED first argument for the
	// same reason `staleScene` above takes the manifest — a helper reading a store
	// through get() registers no dependency, and the comma-operator workaround does not
	// typecheck (the documented rule). So the pane re-reads after a rename or an update.
	const factsFor = (_list: any, id: string) => prefabFacts(id);
	const selPrefab = $derived(selItem?.kind === 'prefab' ? factsFor($prefabs, selItem.prefabId) : null);
	let itemDetails = $state('');
	$effect(() => {
		const item = selItem;
		itemDetails = '';
		if (!item) return;
		if (item.kind === 'prefab') return; // 21-H2: no stored blob — its facts come from prefabFacts
		itemBlob(item.id).then(async (blob: any) => {
			if (!blob || selItem?.id !== item.id) return;
			try {
				if (item.kind === 'image') {
					const bitmap = await createImageBitmap(blob);
					itemDetails = bitmap.width + ' × ' + bitmap.height + ' px';
				} else if (item.kind === 'text') {
					itemDetails = (await blob.text()).split('\n').length + ' lines';
				} else if (item.kind === 'audio') {
					const meta = await decodeMeta(blob);
					itemDetails = meta.duration.toFixed(2) + ' s · ' + meta.channels + ' ch';
				} else if (item.kind === 'video') {
					const meta = await videoMeta(blob);
					if (meta && selItem?.id === item.id) itemDetails = meta.duration.toFixed(2) + ' s · ' + meta.width + ' × ' + meta.height;
				}
			} catch {}
		});
	});
	function fmtSize(bytes: number) {
		if (bytes == null || isNaN(bytes)) return '—';
		if (bytes < 1024) return bytes + ' B';
		if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
		// R22 round 9: a GB tier, because the storage estimate reads a whole browser QUOTA
		// and "10240.1 MB" is a number nobody parses at a glance
		if (bytes < 1024 * 1024 * 1024) return (bytes / 1024 / 1024).toFixed(1) + ' MB';
		return (bytes / 1024 / 1024 / 1024).toFixed(1) + ' GB';
	}

	// ---- R22 round 9: THE LIST VIEW ---------------------------------------------------
	/**
	 * WHICH COLUMN SET AND SORT THIS VIEW USES. Two views, not one — see $lib/explorerView
	 * for why a bin and a library cannot share a column set. Declared ABOVE everything that
	 * reads it: a `$derived` referenced by an earlier one is a use-before-declaration, the
	 * same family as the module-level TDZ trap one scope out.
	 */
	/**
	 * R22 round 13: THE LOG SHARES THE BIN'S VIEW KEY, deliberately. Its columns are the
	 * same four — name, type, deleted by, deleted at — because a log row and a bin row
	 * ARE the same row read twice; a third key would need a default in four per-view
	 * stores (visible set, sort, widths, order) to produce an identical header, and would
	 * then make a width dragged in one view mean nothing in the other.
	 */
	const listView = $derived(binScope.inBin ? 'deleted' : 'library');
	/** a date a column can hold: short, sortable-looking, and locale-correct */
	function fmtDate(t: number) {
		if (!t) return '—';
		const d = new Date(t);
		return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
	}
	/**
	 * What one cell SHOWS. The pure leaf answers what a cell sorts BY; this answers what
	 * it reads as, and the two are deliberately different functions — sorting on a
	 * formatted date string would order March before February.
	 */
	function cellText(row: any, key: string): string {
		if (row.kind === 'folder') {
			if (key === 'name') return row.folder?.name;
			if (key === 'kind') return 'Folder';
			// R22 round 36: a bin folder row answers WHERE IT WAS, the same question the column
			// asks of the files beside it — a column that is blank for half the rows in a view
			// reads as missing data rather than as "not applicable".
			if (key === 'location' && row.folder?.deletedNode)
				return binNodePath(row.folder.parentId) || '—';
			return '—';
		}
		const item = row.item;
		switch (key) {
			case 'location':
				// where the file was when it was deleted. Empty IS the library root, and the
				// em dash says that rather than pretending the answer is unknown.
				return String(item?.location ?? '') || '—';
			case 'kind':
				return kindLabel(item);
			case 'size':
				// a row we do not hold has no size to report, and a zero would read as an empty
				// file rather than as an unknown one
				return item?.remoteItem || item?.remoteScene || item?.deletedEntry
					? '—'
					: fmtSize(item?.size);
			case 'added':
			case 'deletedAt':
				return fmtDate(Number(item?.createdAt) || 0);
			case 'owner':
			case 'deletedBy':
				// MY OWN row reads "Me", matching the group header one control over. `ownerLabel`
				// falls back to 'peer ' + the first four characters of an id, which offline is
				// the empty string — so a solo user's own deletions all read a bare "peer".
				if (!item?.owner?.id) return ownerLabel(item) || '—';
				return String(item.owner.id) === String($peers?.peer?.id ?? '')
					? 'Me'
					: ownerLabel(item) || '—';
			default:
				return String(item?.name ?? '');
		}
	}
	/**
	 * R22 round 12 (user): "kind prefab should show in brackets filetype (.tpscene/.glb
	 * etc)". Round 11 gave a prefab a FORMAT, so "prefab" alone stopped being the whole
	 * answer — two cards reading `prefab` can now be a three.js snapshot and a .glb, which
	 * behave differently when you drag them to the Library or download them.
	 *
	 * A snapshot prefab reads plain `prefab`, with no invented extension: it is not a file,
	 * which is exactly what `prefabToLibrary` refuses on.
	 * @param {any} item @returns {string}
	 */
	function kindLabel(item: any): string {
		const kind = String(item?.kind ?? '—');
		if (kind !== 'prefab') return kind;
		const prefab = item.prefabId ? prefabById(item.prefabId) : null;
		const format = prefab ? prefabFormatOf(prefab) : 'snapshot';
		return format === 'snapshot' ? kind : kind + ' (.' + format + ')';
	}

	/**
	 * The columns actually drawn — the user's order, filtered to the visible set. The
	 * canonical declaration order is the FALLBACK now rather than the rule; see
	 * `orderColumns`, which also pins NAME first.
	 */
	const shownColumns = $derived(
		orderColumns(columnsFor(listView), $explorerColumnOrder[listView]).filter((c: any) =>
			columnVisible(listView, c.key, $explorerColumns)
		)
	);
	/** each drawn column's width in px, in the same order */
	const columnPx = $derived(shownColumns.map((c: any) => widthOf(c, $explorerColumnWidths[listView])));
	/**
	 * The table's own width. `table-layout: fixed` distributes any SURPLUS across the
	 * columns that declare a width, which would silently undo every drag — so the table is
	 * exactly as wide as its columns and a trailing SPACER cell absorbs the remainder.
	 * When the total exceeds the pane, this `min-width` is what makes `.ex-list` overflow,
	 * which is the reported "when no space for columns horizontal bar appears". The PAGE
	 * never scrolls sideways — the scroller is the table's own container.
	 */
	const tableMinPx = $derived(columnPx.reduce((sum: number, w: number) => sum + w, 0));

	// ---- R22 round 11: RESIZE ---------------------------------------------------------
	/** the grip owns the gesture through a pointer CAPTURE, so no window listeners */
	let colResize = $state<{ key: string; x0: number; w0: number } | null>(null);
	function colResizeStart(e: PointerEvent, col: any, px: number) {
		if (e.button !== 0) return;
		// the grip sits inside the header BUTTON's cell; without this the same press would
		// also arm a reorder, and the column would follow the pointer as it was resized
		e.preventDefault();
		e.stopPropagation();
		(e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
		colResize = { key: col.key, x0: e.clientX, w0: px };
	}
	function colResizeMove(e: PointerEvent) {
		if (!colResize) return;
		setColumnWidth(listView, colResize.key, colResize.w0 + (e.clientX - colResize.x0));
	}
	function colResizeEnd(e: PointerEvent) {
		if (!colResize) return;
		(e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
		colResize = null;
	}

	// ---- R22 round 11: REORDER --------------------------------------------------------
	/**
	 * A press on a header means SORT; a press that TRAVELS means reorder. That is this
	 * app's rule wherever one control carries two gestures (the mesh and UV editors both
	 * say it: a press that does not travel keeps the old meaning), and it is why this is a
	 * pointer gesture rather than HTML5 drag-and-drop — the Explorer already uses HTML5
	 * DnD for cards, and a header dragstart would look like one to every drop target.
	 */
	let colDrag = $state<{ key: string; x: number; over: number; moved: boolean } | null>(null);
	/** the click that ENDS a reorder must not also sort (the marquee's hazard 3, verbatim) */
	let colDragSuppressClick = false;
	function colDragStart(e: PointerEvent, col: any) {
		if (e.button !== 0 || col.always) return; // NAME is pinned — see orderColumns
		colDrag = { key: col.key, x: e.clientX, over: -1, moved: false };
		window.addEventListener('pointermove', colDragMove);
		window.addEventListener('pointerup', colDragEnd);
		window.addEventListener('pointercancel', colDragEnd);
	}
	function colDragMove(e: PointerEvent) {
		if (!colDrag) return;
		if (Math.abs(e.clientX - colDrag.x) > 4) colDrag = { ...colDrag, moved: true };
		if (!colDrag.moved) return;
		// which header cell is the pointer over? read the LIVE rects rather than the stored
		// widths — a resize during the same session would put the two out of step
		const heads = [...document.querySelectorAll('#explorer-list-head .ex-th[data-col]')];
		let over = -1;
		heads.forEach((el, i) => {
			const box = el.getBoundingClientRect();
			if (e.clientX >= box.left && e.clientX <= box.right) over = i;
		});
		colDrag = { ...colDrag, over };
	}
	function colDragEnd() {
		window.removeEventListener('pointermove', colDragMove);
		window.removeEventListener('pointerup', colDragEnd);
		window.removeEventListener('pointercancel', colDragEnd);
		const drag = colDrag;
		colDrag = null;
		if (!drag?.moved) return;
		colDragSuppressClick = true;
		if (drag.over >= 0)
			moveColumn(
				listView,
				shownColumns.map((c: any) => c.key),
				drag.key,
				drag.over
			);
	}
	/** the header's click, once the reorder has had its say */
	function colHeaderClick(key: string) {
		if (colDragSuppressClick) {
			colDragSuppressClick = false;
			return;
		}
		sortBy(listView, key);
	}
	/**
	 * Right-click the header: which columns show. One entry per column with a checkmark,
	 * the `checked` item style the Grid/Snapping menus established — and NAME is offered
	 * as a disabled row rather than omitted, so the list is complete and it says why.
	 */
	function columnMenu(e: MouseEvent) {
		e.preventDefault();
		e.stopPropagation();
		const custom =
			Object.keys($explorerColumnWidths[listView] ?? {}).length > 0 ||
			($explorerColumnOrder[listView] ?? []).length > 0;
		menu = {
			x: e.clientX,
			y: e.clientY,
			items: [
				...columnsFor(listView).map((c: any) =>
					c.always
						? {
								label: c.label,
								checked: true,
								tooltip: 'A row has to be identifiable. This column cannot be hidden',
								action: () => {}
							}
						: {
								label: c.label,
								checked: columnVisible(listView, c.key, $explorerColumns),
								action: () => toggleColumn(listView, c.key)
							}
				),
				// R22 round 11: the way back. A width dragged to 48px and an order shuffled by
				// accident are both easy to reach and, without this, impossible to undo except
				// by dragging every column back one at a time. Offered only when there IS
				// something to reset, so an untouched header does not carry a dead row.
				...(custom
					? [
							{ section: 'Layout' },
							{
								label: 'Reset widths and order',
								tooltip: 'Back to the default column layout for this view',
								action: () => {
									explorerColumnWidths.update((all) => ({ ...all, [listView]: {} }));
									explorerColumnOrder.update((all) => ({ ...all, [listView]: [] }));
								}
							}
						]
					: [])
			]
		};
	}
	/**
	 * `navigator.storage.estimate()` in the header — how much of this origin's quota the
	 * library is using. Sampled rather than watched: there is no event for it, and the
	 * number moves only when bytes are written, so the library's own store is the signal.
	 * Absent on a browser that does not implement it, which is why it renders nothing at
	 * all rather than a zero.
	 */
	let storage: { used: number; quota: number } | null = $state(null);
	/** the tooltip, as a function so the markup stays readable */
	function storageTitle(s: { used: number; quota: number }) {
		return (
			'Browser storage for this app: ' +
			fmtSize(s.used) +
			' used of ' +
			fmtSize(s.quota) +
			' granted. That covers everything this origin stores, not the library alone.'
		);
	}
	async function sampleStorage() {
		try {
			const est = await navigator.storage?.estimate?.();
			if (est && typeof est.usage === 'number')
				storage = { used: est.usage ?? 0, quota: est.quota ?? 0 };
		} catch {}
	}
	$effect(() => {
		// the library changing is the only thing that moves the number
		void $explorerItems;
		void $hiddenItems;
		untrack(() => void sampleStorage());
	});

	// 197: keyboard navigation in the grid (focused region) — arrows move the
	// selection, Enter opens, Backspace goes up a level, Esc closes the window.
	let gridEl: any = $state(null);
	/**
	 * The grid's rows in VISUAL ORDER, and the one array everything downstream reads:
	 * Shift-ranges, the arrow keys, Ctrl+A/I and the marquee all derive their order from
	 * here. Sorting HERE rather than in the list markup is what keeps those four agreeing
	 * with what is on screen — a list sorted only where it is drawn would leave a
	 * Shift-range selecting cards from two rows away.
	 *
	 * The sort applies in LIST MODE ONLY: the thumbnail grid has never had a sort control,
	 * so leaving its order alone keeps it byte-identical to before this existed.
	 */
	const gridEntries = $derived.by(() => {
		const base = [
			...(!search &&
			$activeFolder !== 'prefabs' &&
			!(typeof $activeFolder === 'string' && $activeFolder.startsWith('scene'))
				? childFolders.map((f: any) => ({ kind: 'folder', folder: f }))
				: []),
			...gridItems.map((it: any) => ({ kind: 'item', item: it }))
		];
		if ($explorerViewMode !== 'list') return base;
		// project each entry onto the flat shape the pure comparator reads, sort, then hand
		// back the ORIGINAL entries — the leaf never learns the Explorer's two-kind wrapper
		const rows = base.map((e: any) =>
			e.kind === 'folder'
				? { folder: true, id: e.folder.id, name: e.folder.name, kind: 'folder', entry: e }
				: {
						folder: false,
						id: e.item.id,
						name: e.item.name,
						kind: e.item.kind,
						size: e.item.size,
						createdAt: e.item.createdAt,
						owner: e.item.owner,
						entry: e
					}
		);
		const sort = $explorerSort[listView] ?? { key: 'name', dir: 1 };
		return sortEntries(rows, sort, { ownerLabel }).map((r: any) => r.entry);
	});
	/**
	 * R22 round 11 — WHAT THE PREVIEW WINDOW'S ARROWS WALK.
	 *
	 * `gridEntries` is the one array the grid is built from, so publishing it is publishing
	 * exactly what the user can see, in the order they can see it — including the sort, the
	 * kind filter and the search box. `untrack` on the write keeps this a one-way tap: the
	 * store is not read here, and an effect that both reads and writes a store is how a
	 * flush loop starts.
	 */
	$effect(() => {
		const entries = gridEntries;
		const folderId = $activeFolder;
		const parentId =
			typeof folderId === 'string' && !folderId.includes(':')
				? ($explorerFolders.find((f: any) => f.id === folderId)?.parentId ?? null)
				: null;
		untrack(() => previewSiblings.set({ folderId, parentId, entries }));
	});
	/**
	 * uir-preview — WHAT THE PINNED PREVIEW FOLLOWS: the single-click anchor (`selected`, the card the
	 * Properties pane shows), published the same one-way way as the siblings above.
	 */
	$effect(() => {
		const sel = selected;
		untrack(() => explorerSelection.set(sel ? { ...sel } : null));
	});

	/**
	 * R22 round 13: THE TWO COUNTS THE ROOTS SHOW. The bin counts what it can put back,
	 * the log counts the whole record — so "Deleted (2) / Deleted log (5)" says at a
	 * glance what the old single dimmed list never did.
	 *
	 * The held set is read from the STORES here, not through `canRestoreDeleted`: a helper
	 * that reaches them with `get()` registers no dependency, so these would never re-run
	 * on a purge (round 9's bug, verbatim).
	 */
	const binCount = $derived(
		partitionDeleted(deletedRows, deletedHeld, $explorerFolders, deletedHeldIds).bin.length
	);
	const logCount = $derived(deletedRows.length);
	/** the cleaned-up records: what "Clear the log" forgets and nothing more (round 36) */
	const spentCount = $derived(Math.max(0, logCount - binCount));
	/**
	 * R22 round 13 (user): "'Deleted log' button should be somewhere within 'Deleted' ...
	 * having it in two different elements within tree style left section could be confusing
	 * for users, as technically it belongs to the same".
	 *
	 * Right: they are ONE PLACE read two ways - `partitionDeleted` splits one array, and
	 * two sibling tree roots claimed two places for it. So the tree keeps ONE root.
	 *
	 * R22 round 36 REVERSES the other half of round 13, deliberately. The split moved onto
	 * a segmented Bin|Log control INSIDE the view, on the reasoning that `deletedlog` was
	 * "somewhere you can be standing" — but the user asked for the cleaned-up rows as a
	 * CHECKED MENU ITEM and an icon button, and that is a view flag by nature. A navigable
	 * log would also have needed a parallel `deletedlog:<id>` namespace beside every
	 * `deleted:<id>` the tree now mints, for two readings of one array. So the flag is
	 * `explorerBinShowSpent`, `deletedlog` survives as an ALIAS that turns it on
	 * (`openFolder`), and the pinned-roots guard keeps its meaning.
	 *
	 * THE ROOT'S COUNT IS THE SIZE OF THE PLACE, not of the bin. With the log on, the place
	 * holds every recorded deletion; with it off, the place is the bin and nothing else. The
	 * alternative was worse, because `emptyRecycleBinOnLoad` empties the bin on most starts,
	 * so a root labelled with the BIN count would read "Deleted (0)" over a record of five
	 * and nobody would open it.
	 */
	const deletedRootCount = $derived($deletedLogEnabled ? logCount : binCount);
	/**
	 * ...which is also why the root's VISIBILITY follows that number and not `binCount`.
	 * Hiding it on an empty bin used to be safe because the log had a root of its own; with
	 * one root it would take the record away on every start that auto-empties the bin.
	 * (Still shown during a drag: a row you cannot see is a row you cannot drop on.)
	 */
	const showDeletedRoot = $derived(deletedRootCount > 0 || libraryDragging);
	const inDeletedView = $derived(binScope.inBin);
	/**
	 * ...and you cannot be left LOOKING at a record the settings say is switched off. Round
	 * 13 bounced you out of the `deletedlog` FOLDER; with the log as a flag there is nowhere
	 * to bounce to, so the flag itself is forced down. One-way and narrow on purpose: the
	 * log going off hides the spent rows, and nothing turns them back on for you.
	 */
	$effect(() => {
		if (!$deletedLogEnabled) untrack(() => explorerBinShowSpent.set(false));
	});

	/**
	 * The bin, grouped by whoever deleted each row. Rendered as collapsible SECTIONS
	 * rather than navigable folders: a bin is read by comparing (who threw what away),
	 * and a folder you have to walk into and back out of to compare is the one shape that
	 * makes that harder. Nothing is minted — there is no folder record and no CRUD, the
	 * same reasoning the bin's cards already follow.
	 */
	const deletedGroups = $derived.by(() => {
		if (listView !== 'deleted' || $explorerDeletedGroup !== 'deleter') return null;
		const rows = gridEntries.filter((e: any) => e.kind === 'item').map((e: any) => e.item);
		// read the id off the STORE, not through a sharedLibrary helper: a get() inside a
		// helper registers no dependency, so the groups would not re-label when the mesh
		// comes up (the documented reactivity rule)
		return groupByDeleter(rows, { ownerLabel, myId: $peers?.peer?.id ?? '' });
	});
	let collapsedGroups = $state(new Set<string>());
	function toggleGroup(id: string) {
		const next = new Set(collapsedGroups);
		next.has(id) ? next.delete(id) : next.add(id);
		collapsedGroups = next;
	}

	// ---- 21-H3: MULTI-SELECT ---------------------------------------------------------
	// `selected` (the single anchor) is UNCHANGED: it still drives the Properties pane,
	// and it is the Shift-range anchor. `selectedIds` is the SET beside it, keyed by the
	// card's own id — which already exists and is already unique for every kind the grid
	// can draw (library item / 'prefab:<id>' / 'pack:<pack>:<name>' / 'packfolder:<name>'
	// / a folder's uuid), so nothing had to be minted for this.
	//
	// THE RULE: a Set mutated in place gives a `$derived` (and this component's own
	// template reads) no signal at all — everything compares with `===`. Every write
	// therefore REPLACES it, which is what `setSel` is for.
	let selectedIds = $state(new Set<string>());
	/** the card id of a grid ENTRY — the one place the two kinds are folded together */
	const entryId = (entry: any): string =>
		entry.kind === 'folder' ? entry.folder.id : entry.item.id;
	function setSel(ids: Iterable<string>) {
		selectedIds = new Set(ids);
	}
	/** read through a helper so the template's `selectedIds` argument is the dependency */
	const inSel = (ids: Set<string>, id: string) => ids.has(id);
	/** the anchor as a card id (the Shift range's fixed end) */
	function anchorId(): string | null {
		if (!selected) return null;
		return (selected.kind === 'folder' ? selected.folder?.id : selected.item?.id) ?? null;
	}
	/**
	 * The ids between the anchor and `toId` in the CURRENT VISUAL ORDER. That order is
	 * read off `gridEntries` — the ONE array the grid is built from — rather than
	 * reasoned about across the two `{#each}` blocks that render it, which is how a
	 * range silently starts skipping the folder row at the top.
	 */
	function rangeIds(fromId: string | null, toId: string): string[] {
		const order = gridEntries.map(entryId);
		const b = order.indexOf(toId);
		if (b < 0) return [toId];
		const a = fromId ? order.indexOf(fromId) : -1;
		if (a < 0) return [toId];
		return a <= b ? order.slice(a, b + 1) : order.slice(b, a + 1);
	}
	/**
	 * The selection half of a MODIFIED card click. Ctrl/Cmd toggles and MOVES the anchor
	 * (so the next Shift range starts where you last clicked); Shift ranges and leaves
	 * the anchor where it is, because a second Shift-click has to be able to re-range
	 * from the same card rather than from its own previous end.
	 */
	function modifierSelect(e: MouseEvent, id: string, moveAnchor: () => void) {
		if (e.shiftKey) {
			const range = rangeIds(anchorId(), id);
			setSel(e.ctrlKey || e.metaKey ? [...selectedIds, ...range] : range);
			return;
		}
		const next = new Set(selectedIds);
		next.has(id) ? next.delete(id) : next.add(id);
		selectedIds = next;
		moveAnchor();
	}
	/** the selected grid entries, in visual order (stale ids simply do not match) */
	function selectedEntries(): any[] {
		return gridEntries.filter((entry: any) => selectedIds.has(entryId(entry)));
	}
	/**
	 * A view change wipes the set. Ctrl+A in one folder followed by Delete in another
	 * would otherwise act on cards nobody can see — and a search narrows the grid the
	 * same way a folder does, so both are the trigger.
	 */
	$effect(() => {
		void $activeFolder;
		void search;
		untrack(() => {
			if (selectedIds.size) selectedIds = new Set();
		});
	});

	/**
	 * THREE states have to stay apart on one card: the INSPECTED card (whose facts the
	 * Properties pane is showing), the OPEN SCENE's emerald ring (21-G9, drawn as a ring
	 * so it composes with either), and now a multi-selected member. The anchor keeps the
	 * primary treatment it has always had — a single selection is therefore byte-identical
	 * to before this phase — and the rest of the set takes the sky tint.
	 */
	function cardClass(ids: Set<string>, inspected: string | null, sel: any, id: string): string {
		const picked = ids.has(id);
		const isAnchor =
			inspected === id || (sel?.kind === 'item' ? sel.item?.id : sel?.folder?.id) === id;
		// The anchor keeps the primary treatment it has always had — but only while it is
		// PART of the set, or while nothing is selected at all (the pre-21-H3 "this is what
		// Properties is showing" state, which the tree's own menu still reaches). A card
		// Ctrl-clicked OUT of a set must stop looking picked even though the anchor stays
		// on it, or the highlight and the set disagree about what Delete would take.
		const tint =
			isAnchor && (ids.size === 0 || picked)
				? 'border-accent bg-accent-soft'
				: picked
					? 'border-accent/50 bg-accent/15'
					: 'border-transparent hover:border-border hover:bg-surface-hover';
		// `explorer-selected` marks MEMBERSHIP independently of which of the two tints the
		// card ended up with, so nothing has to infer the set from a colour
		return picked ? 'explorer-selected ' + tint : tint;
	}

	function gridIndex() {
		if (!selected) return -1;
		return gridEntries.findIndex((e: any) =>
			e.kind !== selected.kind
				? false
				: e.kind === 'folder'
					? e.folder.id === selected.folder?.id
					: e.item.id === selected.item?.id
		);
	}
	function moveSel(delta: number) {
		if (!gridEntries.length) return;
		let i = gridIndex();
		i = i < 0 ? (delta > 0 ? 0 : gridEntries.length - 1) : Math.min(Math.max(i + delta, 0), gridEntries.length - 1);
		const e: any = gridEntries[i];
		// 21-H3: an arrow step is a fresh single selection, so the SET follows the
		// anchor — leaving it behind would make Delete act on the card you walked away
		// from while the highlight sits somewhere else
		setSel([entryId(e)]);
		if (e.kind === 'folder') selectFolder(e.folder);
		else inspectItem(e.item);
	}
	function goUp() {
		const a = $activeFolder;
		if (a == null) return;
		// P3: up out of a mount's subfolder walks the VOLUME's tree; up from its root leaves
		// for the Library, which is what every other pinned root here does
		if (volScope) {
			if (!volScope.folderId) return openFolder(null);
			const f = volumeFolders(volScope.volumeId).find((x: any) => x.id === volScope.folderId);
			return openFolder(volumeKey(volScope.volumeId, f?.parentId ?? null));
		}
		if (typeof a === 'string' && a.startsWith('pack:')) return openFolder('packs'); // P4
		// R22 round 36: up inside the bin walks the DELETED tree — the library's own rule, one
		// root over. Up from the bin root leaves for the Library, as every pinned root does.
		if (binScope.inBin) {
			if (!binScope.folderId) return openFolder(null);
			const node = deletedTree.nodes.get(binScope.folderId);
			return openFolder(node?.parentId ? 'deleted:' + node.parentId : 'deleted');
		}
		if (a === 'prefabs' || a === 'packs' || (typeof a === 'string' && a.startsWith('scene')))
			return openFolder(null);
		const f = $explorerFolders.find((x: any) => x.id === a);
		openFolder(f?.parentId ?? null);
	}
	function gridKeydown(e: KeyboardEvent) {
		const tag = (e.target as HTMLElement)?.tagName;
		if (tag === 'INPUT' || tag === 'TEXTAREA') return; // don't hijack typing
		// 81 X1: a BUTTON in the grid (the empty view's "Add files…", Install pack) keeps its own
		// Enter / Space — the grid's Enter opened the selection and swallowed the press
		if (tag === 'BUTTON' && (e.key === 'Enter' || e.key === ' ')) return;
		// 21-H3: the selection keys. `stopPropagation` as well as `preventDefault`,
		// because shortcuts.js listens on WINDOW — svelte delegates this handler to the
		// app root, which is BELOW window, so stopping here is what keeps Ctrl+A from
		// ALSO selecting every object in the scene behind the panel.
		const mod = e.ctrlKey || e.metaKey;
		if (mod && e.code === 'KeyA') {
			e.preventDefault();
			e.stopPropagation();
			setSel(gridEntries.map(entryId));
		} else if (mod && e.code === 'KeyI') {
			e.preventDefault();
			e.stopPropagation();
			setSel(gridEntries.map(entryId).filter((id: string) => !selectedIds.has(id)));
		} else if (mod && (e.code === 'KeyD' || e.code === 'KeyC' || e.code === 'KeyX' || e.code === 'KeyV')) {
			// 24-C1: by `code` like Ctrl+A/I above, stopped so the viewport's Ctrl+D
			// (Duplicate object) and the window shortcuts never also fire
			if (e.code !== 'KeyV' && !selectedIds.size) return;
			e.preventDefault();
			e.stopPropagation();
			if (e.code === 'KeyD') void duplicateSelection();
			else if (e.code === 'KeyC') clipSelection('copy');
			else if (e.code === 'KeyX') clipSelection('cut');
			else void pasteClipboard();
		} else if (e.key === 'Escape') {
			// only when there IS a selection: Escape belongs to a dozen local handlers in
			// this app, and swallowing it while nothing is selected steals it from them
			if (!selectedIds.size) return;
			e.preventDefault();
			e.stopPropagation();
			setSel([]);
		} else if (e.key === 'Delete') {
			if (!selectedIds.size) return;
			e.preventDefault();
			e.stopPropagation();
			deleteSelection();
		} else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') (e.preventDefault(), moveSel(1));
		else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') (e.preventDefault(), moveSel(-1));
		else if (e.key === 'Enter') {
			e.preventDefault();
			if (selected?.kind === 'item') openItem(selected.item);
			else if (selected?.kind === 'folder') openFolder(selected.folder.id);
		} else if (e.key === 'Backspace') (e.preventDefault(), goUp());
	}

	// --- inline create/rename (106.1/2) ---
	// 21-G10: `inGrid` says WHICH view hosts the input. The tree and the grid can both
	// be showing the same parent folder, so without it a "New folder" started from the
	// grid mounted a SECOND input in the tree — the duplicate focus/blur that
	// startRename already documents, one mode over.
	/**
	 * REPORTED (bug 1, second half): "when I create a new scene the filename renames
	 * back in Explorer to what it was". Every opener below ASSIGNED `editing`
	 * directly, so opening a second inline editor threw the first one's typed value
	 * away - the card simply reverted to its old name with no message. Clicking away
	 * already commits (21-H1 locked answer 7); opening another editor is the same
	 * intent and now commits too.
	 */
	function settlePendingEdit() {
		if (editing) void commitEdit();
	}
	function startCreate(parentId: string | null, inGrid = false) {
		if (sessionReadOnly(volumeOf(parentId)?.volumeId ?? (parentId === null ? volScope?.volumeId : null))) return;
		// P3b: inside a mount this is a BUFFERED create. The 'vol:…' key is converted to the
		// volume's own ids HERE, at the one entry point, because everything downstream —
		// the edit row's match, commitEdit, the mutator — wants the raw pair. Letting the
		// key through instead is what would write a library folder parented to a 'vol:…'
		// id: an orphan, drawn nowhere and reachable by nothing.
		const inVol = volumeOf(parentId) ?? (parentId === null ? volScope : null);
		if (inVol) {
			settlePendingEdit();
			editing = {
				mode: 'create',
				volumeId: inVol.volumeId,
				parentId: inVol.folderId,
				value: 'New folder',
				inGrid
			};
			return;
		}
		// R22 round 7 (user): pressing New folder again must not COMMIT the pending one and
		// open another — that is how you end up with "New folder", "New folder (2)"… from
		// a double-press. An edit already open for the same place is the same intent, so
		// keep it and put the caret back in it.
		if (editing?.mode === 'create' && editing.parentId === parentId && editing.inGrid === inGrid) {
			queueMicrotask(() => {
				const el = document.querySelector<HTMLInputElement>('#explorer-new-card input, .explorer-edit-input');
				el?.focus();
				el?.select();
			});
			return;
		}
		settlePendingEdit();
		if (parentId) {
			const next = new Set(expanded);
			next.add(parentId);
			expanded = next;
		}
		editing = { mode: 'create', parentId, value: 'New folder', inGrid };
	}
	// inGrid keeps the tree + thumbnail inputs from BOTH mounting for a root folder
	// (it shows in both), whose duplicate focus/blur would tear the edit down instantly
	function startRename(folder: any, inGrid = false) {
		if (sessionReadOnly(folder?.volumeId)) return;
		settlePendingEdit();
		// P3b: a volume folder's CARD id is its namespaced key while its own id is the raw
		// uuid, and the two markup sites that host this input match on the card. `cardId`
		// carries that; for a library folder the two are the same value, so nothing moves.
		editing = {
			mode: 'rename',
			folderId: folder.volumeId ? folder.folderId : folder.id,
			cardId: folder.id,
			...(folder.volumeId ? { volumeId: folder.volumeId } : {}),
			parentId: folder.parentId ?? null,
			value: folder.name,
			inGrid
		};
	}
	// 170: inline item rename (replaces the browser prompt), works in either view
	function startRenameItem(item: any) {
		if (sessionReadOnly(item?.volumeId)) return;
		settlePendingEdit();
		editing = {
			mode: 'rename-item',
			itemId: item.id,
			...(item.volumeId ? { volumeId: item.volumeId } : {}),
			value: item.name
		};
	}
	/**
	 * ROADMAP 22 R5: rename the SCENE a card belongs to — the manifest key, not the file
	 * name — through the same inline editor, prefilled with the scene's name. Only for a
	 * file the project records (a loose file's identity IS its file, and plain Rename
	 * already carries the open scene's name for it).
	 */
	function startRenameScene(item: any) {
		const sceneName = sceneOfHash(item.hash);
		if (!sceneName) return;
		settlePendingEdit();
		editing = { mode: 'rename-scene', itemId: item.id, sceneName, value: sceneName };
	}
	function renameSceneEntry(item: any) {
		const sceneName = item?.kind === 'scene' && !item.remoteScene ? sceneOfHash(item.hash) : null;
		if (!sceneName) return [];
		return [
			{
				label: 'Rename scene…',
				icon: 'pencil',
				tooltip: 'Rename "' + sceneName + '". Every version file follows, on every peer',
				action: () => startRenameScene(item)
			}
		];
	}
	// 21-H2: a PREFAB renames through the SAME inline editor — never window.prompt(),
	// which is what the deleted Library modal used (fork 14's rule, one surface over).
	// Its own mode because the id addresses the prefab library, not `explorerItems`.
	function startRenamePrefab(item: any) {
		settlePendingEdit();
		editing = { mode: 'rename-prefab', prefabId: item.prefabId, value: item.name };
	}
	// 21-G1: a PACK row renames too — same inline editor, and it writes the pack's
	// display TITLE only (its `name` is the identity every cache and view key uses;
	// packs.js carries the reasoning)
	function startRenamePack(pack: any) {
		settlePendingEdit();
		editing = { mode: 'rename-pack', packName: pack.name, value: pack.title || pack.name };
	}
	// 21-G10 (fork 14): naming a SCENE is a create like any other, so it goes through
	// the same inline editor rather than window.prompt() — the one input in this panel
	// that no theme reaches, that blocks the page while it is up, and whose Escape is
	// the browser's rather than ours. It always shows in the GRID: both entries live on
	// the grid background's menu, and the tree has no row to hang a scene name on.
	// R22 round 33: `consent` rides through to `saveSceneAsLevel` — absent (undefined) is
	// the ordinary save and stays byte-identical; only the connect decision passes false.
	function startSceneName(mode: 'save-scene' | 'new-scene', consent?: boolean) {
		settlePendingEdit();
		editing = { mode, value: mode === 'save-scene' ? 'Scene' : 'New scene', inGrid: true, consent };
	}
	/**
	 * 24-C3: DUPLICATE A SCENE asks for the copy's NAME first — the name is the manifest
	 * key and it lives inside the file, so a scene copy is a new scene, not a second
	 * record of the same one (levels.js carries the reasoning). Same inline input as a
	 * save, prefilled with the Finder/Blender copy name ("Arena copy"), in the grid where
	 * the copy will land. A taken name is refused at Enter and discarded at blur.
	 */
	function startDuplicateScene(item: any) {
		settlePendingEdit();
		editing = { mode: 'duplicate-scene', itemId: item.id, value: sceneCopyName(item.name), inGrid: true };
	}
	/** the one name rule the inline editor adds for a scene copy: not one the project has */
	function duplicateNameTaken(edit: any) {
		return edit?.mode === 'duplicate-scene' && sceneNameTaken(edit.value);
	}
	// 107 (scout): two TEXT files never share a name — an open text file's shared typing is matched by its name,
	// so the Code tab's rename refuses it (codeFilesCore.nameTakenBy) and this Rename now does too
	function textNameHolder(edit: any): any {
		if (edit?.mode !== 'rename-item' || edit.volumeId) return null;
		return nameTakenBy(String(edit.value ?? '').trim(), $explorerItems, edit.itemId);
	}
	/**
	 * R22 round 11 (user): "for packs add right click create pack, so I can set name and
	 * create items there". The name is typed INLINE, in the grid, like every other thing
	 * this app makes — never a browser prompt (the no-prompt rename convention).
	 */
	function startPackName() {
		settlePendingEdit();
		editing = { mode: 'new-pack', value: 'My pack', inGrid: true };
	}
	// 21-H1 (locked answer 7): CLICKING AWAY COMMITS. Every inline name in this panel —
	// scene save/new, folder create, item/folder/pack rename, and the project name —
	// used to be thrown away by its own blur, which is the opposite of what every file
	// browser does and of what typing a name then reaching for the mouse means. ESCAPE
	// is the only cancel now.
	//
	// The ordering hazard, and why Escape clears the state FIRST: unmounting the input
	// can deliver a blur, and `commitEdit`/`commitProjectEdit` are the same functions
	// that blur calls — so both bail on null state, and Escape nulls it before anything
	// else can read it. That also makes Enter safe, since it closes before awaiting.
	// An INVALID name (empty, or carrying `* \ /`) is the one thing blur cannot commit,
	// and leaving the input mounted after focus has gone would strand it on screen with
	// no way back to it. Clicking away from a name that cannot exist discards it.
	function blurCommit() {
		if (!editing) return;
		if (!isValidName(editing.value)) {
			editing = null;
			return;
		}
		// 24-C3: a scene copy named after a scene the project already has cannot be
		// committed either (it would become a VERSION of that scene) — same rule, same
		// exit, said out loud because the input vanishes with it
		if (duplicateNameTaken(editing)) {
			showToast('Duplicate cancelled: a scene called "' + editing.value.trim() + '" already exists');
			editing = null;
			return;
		}
		const holder = textNameHolder(editing);
		if (holder) {
			showToast('Rename cancelled: a file called "' + holder.name + '" already exists');
			editing = null;
			return;
		}
		void commitEdit();
	}
	async function commitEdit() {
		if (!editing || !isValidName(editing.value)) return;
		// 24-C3: Enter on a taken scene name keeps the input open with the reason (focus is
		// still inside, so nothing is stranded — blur has its own exit above)
		if (duplicateNameTaken(editing)) {
			showToast('A scene called "' + editing.value.trim() + '" already exists. Choose another name');
			return;
		}
		const holder = textNameHolder(editing);
		if (holder) {
			showToast('A file called "' + holder.name + '" already exists: two text files with one name would share one editor');
			return;
		}
		// snapshot and CLOSE first: the scene modes await, and an input still mounted over
		// an in-flight save is one blur away from committing the same name twice
		const edit = editing;
		editing = null;
		// P3b: every buffered edit lands in ONE branch, ahead of the library's own — the
		// mutators are different functions writing a different store, and nothing below
		// this line would address a volume correctly.
		if (edit.volumeId) {
			if (edit.mode === 'create') volumeCreateFolder(edit.volumeId, edit.value, edit.parentId);
			else if (edit.mode === 'rename') volumeRenameFolder(edit.volumeId, edit.folderId, edit.value);
			else if (edit.mode === 'rename-item') volumeRenameItem(edit.volumeId, edit.itemId, edit.value);
			return;
		}
		if (edit.mode === 'create') createFolder(edit.value, edit.parentId);
		else if (edit.mode === 'rename-item') {
			renameItem(edit.itemId, edit.value);
			// REPORTED (bug 1): a file rename never reached `currentLevel.name`, so the
			// next save of a LOOSE scene filed it under the old name and a second
			// .tpscene appeared beside the renamed one
			const renamed = $explorerItems.find((i) => i.id === edit.itemId);
			if (renamed?.kind === 'scene') renameOpenLooseScene(renamed.hash, edit.value);
		}
		// R5: the scene rename — replicated through the manifest, its files follow
		else if (edit.mode === 'rename-scene') renameScene(edit.sceneName, edit.value);
		else if (edit.mode === 'rename-prefab') renamePrefab(edit.prefabId, edit.value);
		else if (edit.mode === 'rename-chat') renameChat(edit.chatId, edit.value.replace(/\.tpchat$/i, '')); // 56 C10
		else if (edit.mode === 'rename-prefab-folder') await renamePrefabFolder(edit.folderPath, edit.value);
		else if (edit.mode === 'new-prefab-folder') await createPrefabFolder($prefabFolder, edit.value);
		else if (edit.mode === 'rename-pack') renamePack(edit.packName, edit.value);
		// 21-G9 (union): land the scene where the user is looking — Scenes when the
		// active folder is a pseudo view or a stale id
		else if (edit.mode === 'save-scene') await saveSceneAsLevel(edit.value, activeLibraryFolder(), { consent: edit.consent });
		else if (edit.mode === 'new-scene') await newLevel(edit.value, activeLibraryFolder());
		// 24-C3: the copy lands beside its source (levels.duplicateScene reads the folder off
		// the record), so the active folder plays no part here
		else if (edit.mode === 'duplicate-scene') {
			const source = $explorerItems.find((i: any) => i.id === edit.itemId);
			if (!source) return showToast('That scene is no longer in the Library');
			const made: any = await duplicateScene(source, edit.value);
			if (made) setSel([made.id]);
		}
		else if (edit.mode === 'new-pack') {
			const pack = createPack(edit.value);
			openFolder('pack:' + pack.name);
			showToast('Pack created: ' + pack.title + '. Drag files here to fill it');
		}
		else renameFolder(edit.folderId, edit.value);
	}
	function editKeydown(e: KeyboardEvent) {
		if (e.key === 'Enter') commitEdit();
		else if (e.key === 'Escape') editing = null;
		e.stopPropagation();
	}
	function focusSelect(node: HTMLInputElement) {
		node.focus();
		node.select();
	}
	// 21-H1 (locked answer 5): CONSUME the arm store. projectFile's empty-library
	// bootstrap ("Save a scene" on the export refusal) opens this panel and asks for the
	// inline save input, in a folder it premade. A write-once store rather than a
	// callback, because that module must not import a component — and it is consumed
	// (cleared) as it is acted on, so a stale request cannot re-open the input the next
	// time this panel mounts.
	$effect(() => {
		const arm = $explorerSceneSaveArm;
		if (!arm) return;
		explorerSceneSaveArm.set(null);
		untrack(() => {
			openFolder(arm.folderId);
			startSceneName('save-scene', arm.consent);
		});
	});

	// R22 round 32: the same write-once shape for "show me this scene's versions". The
	// divergence dialog knows a scene NAME and the hash that won; only this panel can turn
	// that into a selected card with its Version history open.
	//
	// The hash is a PREFERENCE, not a requirement: the winning version can easily be the
	// one this machine has not pulled yet, and the history panel is keyed by the scene, so
	// any held version of it opens the same list. Falling back down the manifest line
	// (newest held first) is what makes the button land rather than explain itself.
	$effect(() => {
		const arm = $explorerRevealArm;
		if (!arm) return;
		explorerRevealArm.set(null);
		untrack(() => {
			const entry: any = sceneEntry(arm.name);
			const line: string[] = [...(entry?.history ?? [])].reverse();
			const wanted = [arm.hash, ...line].filter(Boolean);
			let item: any = null;
			for (const hash of wanted) {
				item = itemByHash(hash);
				if (item) break;
			}
			if (!item) {
				// nothing to select: the scene is in the project document but its bytes are on
				// somebody else's disk. Say where they are rather than opening an empty panel.
				// 56 C17: ...and offer the fetch instead of pointing at a card
				const tip = line[0] ?? arm.hash;
				const remote = tip ? { id: 'remote:' + tip, name: arm.name + '.tpscene', kind: 'scene', hash: tip, folderId: null, remoteScene: true } : null;
				showToast(
					`No copy of "${arm.name}" here yet. Its versions are on a peer.`,
					remote ? [{ label: 'Fetch it', action: () => void openSceneItem(remote) }] : undefined
				);
				return;
			}
			showProperties({ kind: 'item', item }, 'history');
		});
	});

	// 21-G10: which inline edit the GRID hosts, rendered as a placeholder CARD sitting
	// where the thing being named will land. A `create` qualifies only when it was
	// started from the grid — the tree keeps its own row editor for its own button.
	const pendingCard = $derived(
		editing &&
			(editing.mode === 'save-scene' ||
				editing.mode === 'new-scene' ||
				editing.mode === 'duplicate-scene' ||
				editing.mode === 'new-pack' ||
				editing.mode === 'new-prefab-folder' ||
				(editing.mode === 'create' && editing.inGrid))
			? (editing.mode as string)
			: null
	);

	// --- 21-G10: the tree's roots section resizes -------------------------------------
	// The pinned block under "New folder" (Prefabs / Packs / Scene, each expandable) used
	// to grow without limit and shove the folder list off the top of the pane. The grip
	// is GraphTree's verbatim with the SIGN FLIPPED: it sits ABOVE what it sizes, so
	// dragging DOWN gives the folder list the room. The ceiling comes from the MEASURED
	// column and never a constant — a flat cap is how a grip ends up off-screen on a
	// short dock (18-B).
	const ROOTS_MIN = 56;
	let treeColH = $state(0);
	let mountsH = $state(0); // the mounts section as rendered, rounded UP (measureChrome)
	let rootsResizing = $state(false);
	let rootsH = $state(
		(typeof localStorage !== 'undefined' && parseInt(safeStorage.getItem('explorerRootsH') ?? '')) ||
			160
	);

	/*
	 * R22 (user): "when I have mounted multiple projects (on some clicked and expanded tree
	 *  view) and also expanded 'Scene' ... the Library becomes impossible to see, even when
	 *  I try to adjust vertical slider ... so I have to adjust dock window size ... likely
	 *  just a rule that dissalows Library to fully dissapear."
	 *
	 * THE MEASUREMENT, on a 256px tree column with three mounts expanded and Scene expanded:
	 * the mounts section took 177px (its list carried an ABSOLUTE 140px ceiling that knew
	 * nothing about the column it lives in) and the bottom took 185, so the middle Library
	 * list — `flex-1 min-h-0` between two `shrink-0` ends — collapsed to 8px and the column
	 * overflowed its own height by 114. Dragging the roots grip all the way DOWN reclaimed
	 * 80 of those and the middle stayed at 8: the grip can only give back what the ROOTS
	 * took, and here the mounts had eaten the room.
	 *
	 * So neither pinned end may be sized by a constant any more: BOTH ceilings are expressed
	 * against the measured column, and between them they leave the middle `LIBRARY_MIN`.
	 * A second slider was the other option and is worse — the middle already scrolls, so a
	 * ceiling on the ends costs nothing but a scrollbar on a handful of fixed rows, while a
	 * second grip would be one more thing to find when the thing you wanted was never to
	 * have to look for it.
	 *
	 * The two chromes are not policy, and since mac-ui-leads-1 they are not constants either:
	 * they were MEASURED once at 37 and 49 and rounded up to 40/50, then the chrome grew and
	 * ate the margin (the Library floor measured 94 < 96, explorer-tree-floor). Each is now
	 * DERIVED from the chrome itself (measureChrome): the section's padding and border, its
	 * fixed children and the gaps between them, rounded UP. Never "section minus list": the
	 * list is what these ceilings size, and a value read off it fed transient frames back in
	 * (probed: the mount cap swung 140 -> 132 and the Library dropped to 91 meanwhile). The old
	 * numbers are only the guess before the first layout.
	 */
	const LIBRARY_MIN = 96; // the Library row plus ~3 folder rows: visible AND usable
	let MOUNTS_CHROME = $state(40); // the pinned "＋ Mount project…" row and the section padding (guess until measured)
	let ROOTS_CHROME = $state(50); // "＋ New folder", the grip and the section padding (guess until measured)

	/**
	 * mac-ui-leads-1: measure a pinned section's CHROME (everything in it but its scrolling list) and its
	 * own height, both in fractional px rounded UP, so the reserve errs toward the Library as the rule
	 * wants (offsetHeight floored 38.33 and 242.33 and left the Library at 95.34 < 96). One observer on the
	 * section: a chrome row that grows (font, UI scale) grows the section, which re-measures.
	 */
	function measureChrome(section: HTMLElement, opts: { list: string; chrome: (px: number) => void; height?: (px: number) => void }) {
		const run = () => {
			const cs = getComputedStyle(section);
			const px = (v: string) => parseFloat(v) || 0;
			let sum = px(cs.paddingTop) + px(cs.paddingBottom) + px(cs.borderTopWidth) + px(cs.borderBottomWidth);
			const kids = [...section.children] as HTMLElement[];
			for (const kid of kids) {
				if (kid.matches(opts.list)) continue;
				const ks = getComputedStyle(kid);
				sum += kid.getBoundingClientRect().height + px(ks.marginTop) + px(ks.marginBottom);
			}
			sum += px(cs.rowGap) * Math.max(0, kids.length - 1);
			opts.chrome(Math.ceil(sum));
			opts.height?.(Math.ceil(section.getBoundingClientRect().height));
		};
		const ro = new ResizeObserver(run);
		ro.observe(section);
		run();
		return { destroy: () => ro.disconnect() };
	}
	const MOUNT_LIST_CAP = 140; // round 13's ceiling, now the UPPER bound rather than the only one
	const MOUNT_LIST_MIN = 28; // one row: a column too short for the rule still reaches its mounts

	/**
	 * The mounts list's ceiling. Derived from `treeColH` ALONE — never from the section it
	 * sits in — because a child measured from its parent must not be able to size that
	 * parent, and this cap is what the parent's height is made of.
	 */
	const mountListMax = $derived(
		Math.min(
			MOUNT_LIST_CAP,
			Math.max(
				MOUNT_LIST_MIN,
				(treeColH || 320) - LIBRARY_MIN - MOUNTS_CHROME - ROOTS_CHROME - ROOTS_MIN
			)
		)
	);
	/** the mounts section as RENDERED. One way only: it feeds the roots ceiling below and
	 *  nothing feeds back into it, so there is no loop to unwind. (`mountsH`, declared above, set by measureChrome) */
	/**
	 * The roots ceiling, and the reason the grip works now: it is what the column has left
	 * once the mounts have taken their share and the Library has been given its floor. So a
	 * mount being expanded, a project being mounted, or the dock being shortened all
	 * re-derive it — and the re-clamp below then pulls a too-tall `rootsH` down with it.
	 */
	const rootsMax = $derived(
		Math.max(
			ROOTS_MIN,
			(treeColH || 320) - (mountsH || MOUNTS_CHROME) - LIBRARY_MIN - ROOTS_CHROME
		)
	);
	// re-clamp whenever the room SHRINKS (dock resize, undock, a project mounted or expanded,
	// or a height stored on a taller pane): a size that was legal before must not strand the
	// grip off the bottom — or, since the mounts started counting, squeeze out the Library
	$effect(() => {
		const max = rootsMax;
		if (rootsH > max) rootsH = max;
	});
	function startRootsResize(e: PointerEvent) {
		rootsResizing = true;
		(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
		e.preventDefault();
	}
	function doRootsResize(e: PointerEvent) {
		if (!rootsResizing) return;
		rootsH = Math.min(Math.max(ROOTS_MIN, rootsH - e.movementY), rootsMax);
	}
	function endRootsResize(e: PointerEvent) {
		if (!rootsResizing) return;
		rootsResizing = false;
		(e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
		safeStorage.setItem('explorerRootsH', String(rootsH));
	}
	// 18-B's rule for every grip in the app: a double-click restores a size you might
	// otherwise have no way to get back
	function resetRootsH() {
		rootsH = Math.min(160, rootsMax);
		safeStorage.setItem('explorerRootsH', String(rootsH));
	}

	// ---- R22 round 13 P3: THE MOUNTS SECTION -----------------------------------------
	/**
	 * A volume's folder tree, flat and indented, reusing the LIBRARY tree's own expansion
	 * set — a volume folder's expansion key is its namespaced `volumeKey`, so it persists
	 * to localStorage with everything else and no second store had to be invented.
	 */
	function mountTree(vol: any) {
		const out: { folder: any; depth: number; hasChildren: boolean }[] = [];
		const walk = (parentId: string | null, depth: number) => {
			for (const f of vol.folders.filter((x: any) => (x.parentId ?? null) === parentId)) {
				const row = volFolderRow(vol, f);
				out.push({ folder: row, depth, hasChildren: vol.folders.some((c: any) => c.parentId === f.id) });
				if (expanded.has(row.id)) walk(f.id, depth + 1);
			}
		};
		walk(null, 0);
		return out;
	}
	/**
	 * WHICH SAVED ENTRIES CAN BE MOUNTED: the ones carrying a library, which is what makes
	 * an entry a PROJECT (`meta.hasLibrary` — derived, so every session ever saved answers
	 * correctly). A scene has no files to browse, and offering one would produce an empty
	 * root with no way to say why.
	 *
	 * `loadSessions` first: the store is filled by the Sessions manager, which the user may
	 * never have opened this session, and a picker that is empty for that reason reads as
	 * "you have no projects".
	 */
	async function openMountPicker(e: MouseEvent) {
		const el = e.currentTarget as HTMLElement;
		await loadSessions();
		const box = el?.getBoundingClientRect();
		const projects = ($sessions ?? []).filter((m: any) => m.hasLibrary);
		const mountedIds = new Set($mountedVolumes.map((v: any) => v.sessionId));
		menu = {
			x: box ? box.right : e.clientX,
			y: box ? box.bottom : e.clientY,
			/**
			 * R22 round 13 (user): "'mount project...' context when there are too many
			 * items, should not expand on the entire browser window, make size reasonable
			 * and we already have scrollbar in case there are many items".
			 *
			 * This list is one row per saved project, so it grows with the user’s work and
			 * the shared menu's own viewport cap is, for it, no cap at all. 360 is not a new
			 * number: it is `ContextMenu`'s SEARCH_HEIGHT, the height that menu already gives
			 * a list it knows is long — so typing to filter a long list does not resize the
			 * menu under the pointer, and the grip that mode offers resizes the same box.
			 */
			maxHeight: 360,
			items: projects.length
				? [
						{ section: 'Mount a saved project' },
						...projects.map((m: any) => ({
							label: m.name + '  (' + plural(m.libraryCount ?? 0, 'file') + ')',
							icon: 'hard-drive',
							checked: mountedIds.has(m.id),
							tooltip: mountedIds.has(m.id)
								? 'Already mounted'
								: 'Browse this project’s files here. Your open project is not touched',
							action: () => void doMount(m.id)
						})),
						...importRow()
					]
				: [
						{
							label: 'No saved projects yet',
							tooltip:
								'Sessions ▸ "Save current project" stores the scene AND every Explorer file: that is what a mount reads',
							action: () => {}
						},
						...importRow()
					]
		};
	}
	/**
	 * R22 round 13 (user): "'mount project...' context should also have import project
	 * option".
	 *
	 * R22 ROUND 13, SECOND ASK (user): "import session file, when chosen in '+ Mount
	 * project...' Explorer button, it should automatically also mount this session file,
	 * not just import (do not change 'Import project (.tp)…' text in context menu)".
	 *
	 * The first version routed to `importProjectAsFolder` and told the user, in a tooltip,
	 * to go and do the other two steps themselves — import, save as a project, then come
	 * back and mount. That was honest about a gap rather than closing it, and the gap was
	 * real: `mountVolume` takes a SESSION ID, so there was nothing to mount a loose file
	 * as. The answer is the missing writer, not the tooltip: `importProjectAsSession`
	 * reads a .tp into ONE saved record (round 13's Sessions fix) and that record is
	 * exactly what a mount reads. Import, then mount, then walk into it.
	 *
	 * IT DOES NOT ALSO FURNISH THE LIBRARY, and that is the user's own division: the
	 * Library's right-click "Import project as folder" exists for that intent and is
	 * untouched — `tpImportInput` and `onImportTpFile` are not on this path at all.
	 * Doing both would put every byte in two places and leave "which copy am I editing?"
	 * as an open question, when a mount already IS that project's files, editable and
	 * saveable back.
	 *
	 * THE LABEL IS FROZEN by the ask; the tooltip is not, and it now says what happens.
	 */
	function importRow() {
		return [
			{ section: 'From a file' },
			{
				label: 'Import project (.tp)…',
				icon: 'folder-input',
				tooltip:
					'Reads a .tp file into your saved projects and mounts it here straight away. Your open project, its Library and its manifest are untouched.',
				action: () => tpMountInput?.click()
			}
		];
	}
	/**
	 * The mount picker's OWN file input — see `importRow`. A second input rather than a
	 * flag on the shared one, because the shared one's job ("merge this .tp into my
	 * Library as a folder") must stay byte-identical: two intents, two inputs, and no
	 * branch in the middle where they could drift.
	 */
	let tpMountInput: HTMLInputElement | undefined = $state();
	async function onImportTpMount(e: Event) {
		const input = e.currentTarget as HTMLInputElement; // capture BEFORE any await
		const file = input?.files?.[0];
		if (file) {
			const { importProjectAsSession } = await import('$lib/projectFile');
			const saved = await importProjectAsSession(await file.arrayBuffer(), { fileName: file.name });
			// a declined format confirm resolves null, and a mount of nothing is not a
			// silent failure to invent — the importer has already said why
			if (saved?.id) await doMount(saved.id);
		}
		if (input) input.value = '';
	}
	async function doMount(sessionId: string) {
		const vol = await mountVolume(sessionId);
		if (!vol) return;
		// open it, and expand it in the tree: a root you mounted and cannot see is a
		// button that appears to have done nothing
		const next = new Set(expanded);
		next.add(volumeKey(vol.id));
		expanded = next;
		safeStorage.setItem('explorerExpanded', JSON.stringify([...next]));
		openFolder(volumeKey(vol.id));
	}
	/**
	 * Unmount. THE CONFIRM IS THE DIRTY CASE ONLY, and it is asked in the Explorer's own
	 * strip rather than the app modal (round 11's rule: the question belongs where the
	 * files are). A clean mount is a view — dropping it costs nothing, so asking would be
	 * noise.
	 *
	 * R22 round 13 (user): "it should also navigate user forcefully to that project in
	 * explorer, so user would see what he dismiss, and logical to have to have option
	 * 'save and unmount' there and all save/discard/cancel options after complete should
	 * return user to the folder he were, right? unless I have navigated to some folder
	 * while this notification is opened".
	 *
	 * Four rules, and the last is the whole subtlety:
	 *
	 * 1. FORCE the view onto the volume's root before asking. The strip is STICKY at the
	 *    top of the grid, so once the view is the mount the files in question sit
	 *    directly underneath the question — which is the point: a warning about work you
	 *    cannot see is a warning you cannot weigh.
	 * 2. THREE outcomes. Save and unmount is the PRIMARY — it is the answer that loses
	 *    nothing and the one Enter takes, so the red is left to Discard. (That flips what
	 *    `#explorer-confirm-yes` MEANS for this one question, deliberately: on every other
	 *    strip the primary is the destructive answer because there is no other.)
	 * 3. Put the user back where the flow found them, whichever outcome they pick.
	 * 4. UNLESS they walked off while the question stood. The restore fires only while
	 *    they are still where rule 1 PUT them; anywhere else is a choice of their own,
	 *    and overriding it would be the same rudeness rule 1 is allowed exactly once.
	 *
	 * After a real unmount the volume’s folders cease to exist, so BOTH "where they were"
	 * and "where they walked to" are re-checked against what is still there — either one
	 * inside this volume lands on the Library root instead.
	 */
	function doUnmount(vol: any) {
		const cameFrom = $activeFolder;
		const parked = volumeKey(vol.id);
		/**
		 * Rules 3 and 4, in one place because they are one decision. `unmounted` says
		 * whether the volume is still a place at all.
		 */
		const settle = (unmounted: boolean) => {
			if ($activeFolder !== parked) {
				// they navigated while the question stood — leave them there, UNLESS "there"
				// is inside the volume that has just gone (walking into one of its subfolders
				// is the ordinary way to inspect what you are about to lose)
				if (unmounted && volumeOf($activeFolder)?.volumeId === vol.id) openFolder(null);
				return;
			}
			let target = cameFrom;
			if (unmounted && volumeOf(target)?.volumeId === vol.id) target = null;
			// R22 round 36: PUT THEM BACK, do not re-navigate. `openFolder` normalises the
			// `deletedlog` ALIAS onto `deleted`, which is right for somebody GOING somewhere
			// and wrong here — this restores the value they were standing on, and answering a
			// question about an unrelated mount may not quietly rewrite where they were.
			// `search` is already clear (rule 1's `openFolder(parked)` cleared it).
			const back = placeStillThere(target) ? target : null;
			activeFolder.set(back);
		};
		const leave = () => {
			void unmountVolume(vol.id);
			settle(true);
		};
		if (!vol.dirty) return leave();
		openFolder(parked); // rule 1
		askInExplorer({
			icon: 'hard-drive',
			safe: true,
			// the recycle-bin settings have nothing to say about a mount: this question is
			// not a delete, and there is no "stop asking me" for it
			noSettings: true,
			title: 'Unmount “' + vol.name + '” with unsaved changes?',
			detail:
				'These are its files. Save writes them back into the saved project; discard throws the edits away.',
			confirmLabel: 'Save and unmount',
			run: () => {
				void (async () => {
					// a save that FAILED (the saved entry is gone) must not be followed by an
					// unmount — the buffer is then the only copy of the work, so the mount stays
					// and the user is simply put back
					if (await saveVolume(vol.id)) leave();
					else settle(false);
				})();
			},
			altLabel: 'Discard and unmount',
			alt: leave,
			cancel: () => settle(false)
		});
	}
	/**
	 * Is this `activeFolder` value still a place? Only two kinds of value can stop being
	 * one — a library folder that was deleted, and anything inside a volume that has been
	 * unmounted. Everything else is a pinned pseudo root (prefabs / packs / pack:<name> /
	 * scene / scene:<sub> / deleted / deletedlog), and those do not go away.
	 *
	 * IT TESTS THE SHAPE RATHER THAN LISTING THE ROOTS, and that is not a style choice.
	 * The first version enumerated them the way `goUp` does — and `deletedlog` arrived from
	 * another lane the same day, merged textually clean, and left this answering "gone" for
	 * a root the user can be standing in: cancel an unmount from the Deleted log and you
	 * were dumped at the Library instead of put back. A library folder is a uuid
	 * (`createFolder` mints one, and an adopted shared folder carries a network uuid), so
	 * "not uuid-shaped and not a `vol:` key" IS the pseudo-root test, and it cannot go
	 * stale the next time somebody pins a row.
	 */
	const LIBRARY_FOLDER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
	function placeStillThere(key: string | null) {
		if (key == null) return true;
		const scope = volumeOf(key);
		if (scope) {
			const v: any =
				$mountedVolumes.find((x: any) => x.id === scope.volumeId) ??
				$sessionVolumes.find((x: any) => x.id === scope.volumeId);
			if (!v) return false;
			return !scope.folderId || v.folders.some((f: any) => f.id === scope.folderId);
		}
		// R22 round 36: a bin NODE is the second kind of key that can stop being a place —
		// the folder row it names leaves the log the moment somebody restores or purges it.
		// It is checked BEFORE the uuid shape test, because `deleted:<uuid>` is not a library
		// folder and answering it against `$explorerFolders` would say "gone" for every ghost.
		if (key.startsWith('deleted:')) return deletedTree.nodes.has(key.slice('deleted:'.length));
		if (!LIBRARY_FOLDER_ID.test(key)) return true;
		return $explorerFolders.some((f: any) => f.id === key);
	}
	/**
	 * P3b — COPY OUT: a mounted file becomes a LIBRARY file. An ordinary
	 * `addItemFromBytes` import, hash-deduped like any other, which is the whole reason
	 * copying out needs no new concept: the bytes are the same bytes, so a library that
	 * already holds them answers with the item it has.
	 *
	 * `imported: true` because the provenance is honest — a person brought these in from
	 * outside this library, which is what that stamp means (and it is what keeps the
	 * by-name version fold from swallowing a scene copied out of a mount).
	 */
	async function copyOutOfVolume(rows: any[], folderId: string | null) {
		// 56 C13: a session volume's rows are pulled from the host (one confirm for the lot)
		const fromSession = rows.filter((r: any) => isSessionVolumeId(r?.volumeId));
		let sessionCopied = 0;
		for (const volId of new Set(fromSession.map((r: any) => r.volumeId)))
			sessionCopied += await (await sessionRuntime()).copySessionItems(
				volId,
				fromSession.filter((r: any) => r.volumeId === volId).map((r: any) => r.id),
				folderId
			);
		rows = rows.filter((r: any) => !isSessionVolumeId(r?.volumeId));
		if (!rows.length) return sessionCopied;
		let copied = 0;
		let missing = 0;
		for (const row of rows) {
			const blob = await volumeBlob(row.volumeId, row.id);
			if (!blob) {
				missing++;
				continue;
			}
			await addItemFromBytes(await blob.arrayBuffer(), row.name, folderId, { imported: true });
			copied++;
		}
		if (copied)
			showToast(
				plural(copied, 'file') +
					' copied into your Library' +
					(missing ? ' (' + missing + ' had no bytes)' : '')
			);
		else if (missing) showToast('Those bytes are not in the saved project any more');
		return copied;
	}
	/**
	 * P3b — COPY IN: a library file becomes a row in the mount's BUFFER, bytes and all, so
	 * it survives a reload before any save. Deduped on the volume's own hashes, for the
	 * same reason the library dedupes on its: a volume is hash-addressed inside itself.
	 */
	async function copyIntoVolume(volumeId: string, folderId: string | null, ids: string[]) {
		let copied = 0;
		for (const id of ids) {
			const record = $explorerItems.find((i: any) => i.id === id);
			if (!record) continue;
			const blob = await itemBlob(record.id);
			if (!blob) continue;
			volumeAddBytes(volumeId, {
				name: record.name,
				kind: record.kind,
				hash: record.hash,
				buffer: await blob.arrayBuffer(),
				folderId,
				thumbnail: record.thumbnail ?? null
			});
			copied++;
		}
		if (copied)
			showToast(plural(copied, 'file') + ' copied into the mount. Press Save to write it back');
		return copied;
	}
	/**
	 * P3b: remove a file from a mount. NO confirm, deliberately — the edit is BUFFERED, so
	 * Refresh puts it back and nothing has reached the saved project, which is the very
	 * thing a confirm exists to protect. A cascade still asks, because it takes many rows
	 * at once and the count IS the information.
	 */
	function deleteVolumeItem(item: any) {
		volumeDeleteItem(item.volumeId, item.id);
		setSel([]);
		showToast(item.name + ' removed from the mount. Refresh undoes it, Save writes it back');
	}
	function deleteVolumeFolder(folder: any) {
		const counts = volumeFolderCounts(folder.volumeId, folder.folderId);
		askInExplorer({
			title: 'Remove "' + folder.name + '" from this mount?',
			detail:
				plural(counts.folders, 'folder') +
				' and ' +
				plural(counts.items, 'file') +
				' (buffered, so Refresh undoes it and nothing reaches the saved project until you press Save).',
			confirmLabel: 'Remove',
			run: () => {
				volumeDeleteFolder(folder.volumeId, folder.folderId);
				setSel([]);
			}
		});
	}
	function mountMenu(e: MouseEvent, vol: any) {
		e.preventDefault();
		e.stopPropagation();
		menu = {
			x: e.clientX,
			y: e.clientY,
			items: [
				{ label: 'Open', icon: 'folder', action: () => openFolder(volumeKey(vol.id)) },
				...(canAddFilesAt(volumeKey(vol.id)) ? [addFilesItem(volumeKey(vol.id))] : []),
				{
					label: 'Refresh',
					icon: 'refresh-cw',
					tooltip: vol.dirty
						? 'Re-read this project from disk. YOUR UNSAVED EDITS HERE ARE DISCARDED'
						: 'Re-read this project from disk',
					action: () => void refreshVolume(vol.id)
				},
				...(vol.dirty
					? [
							{
								label: 'Save changes',
								icon: 'save',
								tooltip: 'Write these files back into the saved project',
								action: () => void saveVolume(vol.id)
							}
						]
					: []),
				{ section: 'Mount' },
				{
					label: 'Unmount',
					icon: 'x',
					danger: vol.dirty,
					tooltip: 'Stop showing this project here. The saved project is not deleted.',
					action: () => doUnmount(vol)
				}
			]
		};
	}
	/**
	 * fork 3: the source of a mount is a session record, and the Sessions manager can
	 * delete it. Re-checking when that store TICKS is the whole of "how does it notice a
	 * change" — the source is IndexedDB, which this app owns, so there are no change events
	 * to miss and nothing to poll.
	 */
	$effect(() => {
		const list = $sessions;
		if (!$mountedVolumes.length) return;
		untrack(() => void revalidateVolumes());
		void list;
	});

	// ---- R22 round 11: THE QUESTION IS ASKED WHERE THE FILES ARE ---------------------
	/**
	 * REPORTED: "when right click delete instead of toast confirmation I should have
	 * confirmation within Explorer (otherwise its confusing to see toast its almost
	 * invisible for user eye in that case as viewport is above and file operations happen
	 * inside Explorer)".
	 *
	 * BOTH shapes the Explorer used were somewhere else on the screen, and the report names
	 * the second: `showConfirm` is the app-wide modal (item delete, prefab delete, Empty
	 * Deleted) and `showToast` with two buttons is the toast stack over the viewport
	 * (folder delete, batch delete). Five destructive file actions, not one of them answered
	 * where the files are — and the toast pair is the worse of the two, because it is small,
	 * it is over the 3D view, and it expires.
	 *
	 * This is round 7's rule one surface over: THE BUTTON BECOMES THE QUESTION AND THE
	 * SECOND PRESS IS THE ANSWER. Here the button is a strip pinned to the top of the grid,
	 * so the question sits directly above the rows it is about, cannot be missed, and cannot
	 * be covered by the viewport. It is NOT modal — clicking elsewhere in the Explorer is
	 * allowed and simply leaves the question standing, which is the honest reading of a
	 * strip rather than of a dialog.
	 *
	 * `deleteWithoutConfirm` still skips it entirely. That setting says "do not ask me", and
	 * moving WHERE the asking happens must not quietly re-enable it.
	 */
	/**
	 * R22 round 13 (user): the strip grew a THIRD outcome, because one question needed
	 * it — unmounting a mount with unsaved edits is genuinely save / discard / cancel and
	 * not yes / no. Everything below `run` is OPTIONAL and absent on all five delete
	 * questions, so those are byte-identical: no alt button, the red primary, the trash
	 * icon and the File-settings link, exactly as before.
	 */
	type ConfirmSpec = {
		title: string;
		detail: string;
		confirmLabel: string;
		run: () => void;
		/** the strip icon; absent = the delete question’s trash can */
		icon?: string;
		/** the PRIMARY answer is not the destructive one here, so it must not wear red */
		safe?: boolean;
		altLabel?: string;
		alt?: () => void;
		/** Cancel is an ANSWER too, once the question has MOVED the user to ask it */
		cancel?: () => void;
		noSettings?: boolean;
		/** the keyboard starts on Cancel: a question where Enter must not be the risky answer */
		focusNo?: boolean;
	};
	let confirmStrip = $state<ConfirmSpec | null>(null);
	/**
	 * R22 round 12 (user): "for delete add Settings button after tooltip 'It moves to
	 * Deleted...' which will open app settings modal with Files accordion expanded".
	 *
	 * The question mentions the bin and the "do not ask me again" switch, and both live in
	 * Settings ▸ Explorer — so the strip offers the way there rather than describing it.
	 * `settingsSection` is the app's existing deep-link seam (Settings.svelte maps it onto
	 * its accordions); the Explorer section was simply never in that map.
	 */
	function openFileSettings() {
		confirmStrip = null;
		settingsSection.set('explorer');
		settingsOpen.set(true);
	}
	/**
	 * Arm the strip. A second arming REPLACES the first — the same rule `showConfirm` has,
	 * for the same reason: a question the user has already moved on from must not linger
	 * and then be answered by accident.
	 */
	function askInExplorer(spec: ConfirmSpec) {
		confirmStrip = spec;
	}
	function confirmStripYes() {
		const armed = confirmStrip;
		confirmStrip = null;
		armed?.run();
	}
	/** the second ACT (never the cancel) — present only on a question that has one */
	function confirmStripAlt() {
		const armed = confirmStrip;
		confirmStrip = null;
		armed?.alt?.();
	}
	function confirmStripNo() {
		const armed = confirmStrip;
		confirmStrip = null;
		// clearing the strip is not the whole of cancelling once a question has MOVED the
		// user in order to ask it — the unmount question owes them the view it took away
		armed?.cancel?.();
	}
	/**
	 * R22 round 30 C2 — THE SHARE ASK, on the same strip as the delete question.
	 *
	 * The user asked for it in exactly those terms ("same as its for deleting items"),
	 * and the reasoning is round 11's: the question belongs above the rows it is about,
	 * not in a toast over the 3D view that expires while you are looking at your files.
	 *
	 * The DELETE confirm wins when both are armed. A destructive question the user just
	 * asked for beats an offer the app volunteered, and the ask survives underneath it —
	 * nothing is lost by waiting, because `pendingShareAsk` holds until it is answered.
	 */
	const shareAsk = $derived($pendingShareAsk);
	let shareStashArmed = $state(false);
	/**
	 * Round 31 (user) — REMEMBER MY CHOICE, and the reason it is one box rather than a
	 * "share automatically" toggle: it modifies whichever ANSWER is pressed, so Share and
	 * Keep local each write their own standing rule from one control, and the box can never
	 * contradict the button it travels with. It also never acts alone — the action stays
	 * primary and the checkbox is a modifier on it, which is the browser-permission pattern.
	 */
	let shareRemember = $state(false);
	$effect(() => {
		// a fresh question disarms the destructive button: the second press must always be
		// an answer to the question that is on screen (the toast's own rule, one surface over)
		// — and it clears the box for the same reason, since a standing rule must be asked
		// for about THIS batch and never inherited from the last one
		void shareAsk;
		shareStashArmed = false;
		shareRemember = false;
	});
	// lang="ts": a JSDoc @param is IGNORED here (the documented Inspector rule in reverse)
	function answerShareAsk(choice: 'share' | 'keep' | 'stash') {
		const n = shareAsk?.items?.length ?? 0;
		// the consequence toast for a REMEMBERED answer belongs to the store call that writes
		// the preference, so it fires wherever the ask is answered from; this one is about the
		// act, not the rule, and the two are different pieces of news
		resolveShareAsk(choice, shareRemember);
		if (choice === 'share') showToast(`Sharing ${n} file${n === 1 ? '' : 's'} with the session`);
	}
	/** focus the answer, so Enter confirms and Esc has a handler inside the strip to reach */
	function focusConfirmBtn(node: HTMLElement, on: boolean = true) {
		if (on) node.focus();
	}
	/** mac-keyboard-path-2: the SHARE ASK is not something you pressed — it arrives with a connect or a batch of new files,
	 * and an Explorer a tool opens shows it at once — so it takes the keyboard only when the keyboard is already in the
	 * Explorer (you are working here); anywhere else it waits to be reached (it stole the focus from a toolbar) */
	function focusIfInExplorer(node: HTMLElement) {
		const box = node.closest('#explorer-window, .tp-dock-panel, .tp-window');
		const now = document.activeElement;
		if (box && now && now !== document.body && box.contains(now)) node.focus();
	}

	/** the bin move a FILE takes — shared by the menu, the strip and the Deleted drop */
	function binLocalItem(item: any) {
		// R22 round 36: WHERE IT WAS travels with the row. `folderId` is what Restore puts it
		// back into (the id is network identity for a shared folder, so it resolves on every
		// peer); `path` is the NAMES, the display fallback for when that id resolves to
		// nothing — the folder purged from both the library and the log, or evicted by the
		// cap. Same argument as the thumbnail: it cannot be re-derived later.
		logLocalDeletion({
			hash: item.hash,
			name: item.name,
			kind: item.kind,
			thumb: item.thumbnail,
			folderId: item.folderId ?? null,
			path: folderPath(item.folderId)
		});
		setItemHidden(item.id, true);
	}
	/** ...and a PREFAB, which is local by nature. See deletePrefabToBin for the caveat. */
	function binPrefab(prefab: any) {
		// a prefab's identity is its id, not a content hash — prefix it so the two can
		// never collide in one log
		logLocalDeletion({
			hash: 'prefab:' + prefab.id,
			name: prefab.name ?? 'Prefab',
			kind: 'prefab',
			thumb: prefab.thumbnail ?? null
		});
		removePrefab(prefab.id);
	}

	function confirmDeleteFolder(folder: any) {
		const counts = folderCounts(folder.id);
		askInExplorer({
			title: 'Delete "' + folder.name + '"?',
			// R22 round 36: it no longer says DESTROYED, because nothing is. The old wording was
			// honest about `deleteFolder`, which reclaimed every blob in the subtree and wrote no
			// tombstone and no log row — which is also why a peer with "share new files: always"
			// adopted the deleter's own folder straight back. `deleteFolderToBin` moves the
			// subtree to Deleted with its shape intact and tells the project, so the sentence can
			// promise a restore and the third clause is now the important half.
			detail:
				plural(counts.folders, 'folder') +
				' and ' +
				plural(counts.items, 'file') +
				' move to Deleted, where the folder can be restored with its structure.' +
				" Peers' copies move to their Deleted too.",
			confirmLabel: 'Delete folder',
			run: () => {
				deleteFolderToBin(folder.id);
				showToast('\u201c' + folder.name + '\u201d moved to Deleted', [
					{ label: 'Open Deleted', action: () => openFolder('deleted') }
				]);
			}
		});
	}

	// --- drag & drop (106.4): items AND folders move into folders/root ---
	function payloadOf(e: DragEvent) {
		const rawItem = e.dataTransfer?.getData('application/x-explorer-item');
		if (rawItem) return { type: 'item', ...JSON.parse(rawItem) };
		const rawFolder = e.dataTransfer?.getData('application/x-explorer-folder');
		if (rawFolder) return { type: 'folder', ...JSON.parse(rawFolder) };
		return null;
	}
	function canAccept(e: DragEvent) {
		const types = e.dataTransfer?.types ?? [];
		return types.includes('application/x-explorer-item') || types.includes('application/x-explorer-folder');
	}
	/**
	 * R22 round 36 — WHAT A DRAG OUT OF DELETED CARRIES. The bin's cards keep their own id
	 * namespaces (`deleted:<hash>` for a row, `deletedfolder:<id>` for a node), so a payload
	 * that came from there is recognisable by prefix alone and needs no second DnD system:
	 * the drag start, the payload shape, `payloadOf` and every `dropInto` target are the
	 * ones the library already uses. The prefixes are decoded in exactly TWO places, this
	 * one and `openFolder`.
	 * @param {any} payload @returns {{hashes: string[], nodes: string[]}}
	 */
	function binPayloadIds(payload: any): { hashes: string[]; nodes: string[] } {
		const dragged = payload?.items?.length
			? payload.items
			: payload?.type === 'item'
				? [payload]
				: [];
		const folderIds: string[] = payload?.folders?.length
			? payload.folders
			: payload?.type === 'folder' && payload.id
				? [payload.id]
				: [];
		// 24-C2: the suffix is the row's LOG KEY (a record id, or a hash for an older row) —
		// `restoreDeletedItem` takes either
		const hashes = dragged
			.map((p: any) => String(p?.id ?? ''))
			.filter((id: string) => id.startsWith('deleted:'))
			.map((id: string) => id.slice('deleted:'.length))
			.filter(Boolean);
		const nodes = folderIds
			.map((id: any) => String(id ?? ''))
			.filter((id: string) => id.startsWith('deletedfolder:'))
			.map((id: string) => id.slice('deletedfolder:'.length))
			.filter(Boolean);
		return { hashes, nodes };
	}

	/**
	 * R22 round 36 (user) — DRAG IT OUT OF DELETED TO PUT IT BACK SOMEWHERE ELSE.
	 *
	 * Restore already knows where a row WAS and recreates the way there; this gesture is
	 * the answer to the question that decision otherwise makes FOR you. Dropping a bin card
	 * on a Library folder says "not there, HERE" — and it is the same act, through the same
	 * function, with the destination stated (`{ into }`) instead of derived, which is why
	 * nothing about the recorded location had to change to allow it.
	 *
	 * It runs BEFORE the ordinary move path and returns true to claim the drop, because
	 * every consumer below looks its ids up in `$explorerItems` / `$explorerFolders` — a
	 * hash and a deleted folder id are in neither, so the move would have found nothing and
	 * said nothing, which is exactly how this gesture used to fail.
	 *
	 * @param {any} payload @param {string | null} target the LIBRARY folder, null = the root
	 * @returns {boolean} true when the drop was a restore and is finished
	 */
	function restoreDroppedFromBin(payload: any, target: string | null): boolean {
		const { hashes, nodes } = binPayloadIds(payload);
		if (!hashes.length && !nodes.length) return false;
		// P3's boundary: a mount is another project's saved payload, and a restore writes a
		// record into THIS library. Refusing with the reason beats moving it somewhere else.
		if (volumeOf(target)) {
			showToast('Restore puts files back in your Library. A mounted project is a different one');
			return true;
		}
		const into = target ?? null;
		const where = into
			? ($explorerFolders.find((f: any) => f.id === into)?.name ?? 'the Library')
			: 'the Library';
		let files = 0;
		let folders = 0;
		let ghosts = 0;
		const names: string[] = [];
		for (const id of nodes) {
			const node = deletedTree.nodes.get(id);
			if (!node) continue;
			if (node.ghost) {
				ghosts++;
				continue;
			}
			const back = restoreDeletedFolder(id, { into });
			folders += back.folders;
			files += back.files;
			if (back.folders || back.files) names.push(node.name);
		}
		for (const hash of hashes) {
			const row = deletedRows.find((r: any) => logKeyOf(r) === hash) ?? deletedRows.find((r: any) => r.hash === hash);
			if (restoreDeletedItem(hash, { into })) {
				files++;
				names.push(String(row?.name ?? 'file'));
			}
		}
		setSel([]);
		deselect();
		if (ghosts && !files && !folders)
			return (
				showToast(
					'That folder is still in your Library. What is deleted are the files under it, so drag those'
				),
				true
			);
		if (!files && !folders) return showToast('Nothing there could be put back'), true;
		const what =
			names.length === 1
				? '\u201c' + names[0] + '\u201d'
				: [folders && plural(folders, 'folder'), files && plural(files, 'file')]
						.filter(Boolean)
						.join(' and ');
		showToast('Restored ' + what + ' into ' + where, [
			{ label: 'Open', action: () => openFolder(into) }
		]);
		return true;
	}

	/**
	 * R22 round 10, THE REPORTED BUG: "when I ctrl click some selected files I should be
	 * able to move them within explorer... for now only the latest clicked is moved".
	 *
	 * The drag ALREADY carried the whole selection — `dragPayloadFor` has attached an
	 * `items` array since 21-H3, because the VIEWPORT drop needs it to place N objects. This
	 * function simply never read it: it moved `payload.id` and nothing else. So the feature
	 * existed on the wire and was dropped on arrival.
	 *
	 * A MIXED selection moves too, folders included, which is why both drag starts publish
	 * the same `folders`/`items` block: dragging any member of a set means the set.
	 * @param {DragEvent} e @param {string | null} target
	 */
	function dropInto(e: DragEvent, target: string | null) {
		if (typeof target === 'string' && target.startsWith('deletedfolder:')) return; // see dragOverInto
		const payload = payloadOf(e);
		dropFolder = null;
		if (!payload) return;
		e.preventDefault();
		e.stopPropagation();
		// R22 round 36: FIRST, because a bin card's id is in neither of the two stores every
		// branch below reads — see `restoreDroppedFromBin`.
		if (restoreDroppedFromBin(payload, target)) return;
		const dragged = payload.items?.length ? payload.items : payload.type === 'item' ? [payload] : [];
		// R22 round 11: a PREFAB card used to be dropped on the floor here — it carries no
		// library record, so there was nothing to re-file. There is now: a prefab that IS a
		// .glb or a .tpscene becomes a library item OF THAT FORMAT, bytes untouched.
		for (const p of dragged.filter((p: any) => p?.prefabId)) {
			const prefab = prefabById(p.prefabId);
			if (prefab) void prefabToLibrary(prefab, target);
		}
		const folders = payload.folders?.length
			? payload.folders
			: payload.type === 'folder'
				? [payload.id]
				: [];
		/**
		 * P3b — ACROSS THE BOUNDARY, and only ONE of the four cases is a move.
		 *
		 * Inside one mount a drag re-files the buffer (a move). Between the library and a
		 * mount it is a COPY in both directions, because they are two different stores with
		 * two different identities — the library is content-hash addressed and the volume
		 * keeps its own rows, so "moving" a row from one to the other is not expressible.
		 * Copying out is a real import; copying in is buffered until Save.
		 */
		const targetVol = volumeOf(target);
		const fromVol = dragged.filter((p: any) => p?.volumeId);
		if (targetVol && sessionReadOnly(targetVol.volumeId)) return;
		if (targetVol) {
			const vol = targetVol.volumeId;
			for (const row of fromVol.filter((r: any) => r.volumeId === vol))
				volumeMoveItem(vol, row.id, targetVol.folderId);
			let crossed = 0;
			let cycles = 0;
			for (const id of folders) {
				const f = volumeOf(id);
				// `folderId` is null only for a volume ROOT key, which is never a draggable card
				if (f?.volumeId === vol && f.folderId) {
					if (!volumeMoveFolder(vol, f.folderId, targetVol.folderId)) cycles++;
				} else crossed++;
			}
			const libraryIds = dragged
				.filter((r: any) => r && !r.prefabId && r.id && !r.volumeId)
				.map((r: any) => r.id);
			if (libraryIds.length) void copyIntoVolume(vol, targetVol.folderId, libraryIds);
			if (cycles) showToast("A folder can't move into its own subtree");
			// a FOLDER cannot be copied across: it would have to mint rows on the other side
			// and there is no import path for that. Its files can, one drag at a time.
			if (crossed)
				showToast(
					plural(crossed, 'folder') + ' stayed put. Drag the FILES across, not the folder'
				);
			if (fromVol.some((r: any) => r.volumeId !== vol))
				showToast('Copy between two mounted projects through your Library');
			return;
		}
		// dropping ONTO the library: a mounted file is copied in (an import), and anything
		// else in the same drag takes the ordinary move below
		if (fromVol.length) void copyOutOfVolume(fromVol, target);
		const items = dragged
			.filter((p: any) => p && !p.prefabId && p.id && !p.volumeId)
			.map((p: any) => p.id);
		let refused = 0;
		const libFolders = folders.filter((id: string) => !volumeOf(id));
		if (folders.length !== libFolders.length)
			showToast('A folder in a mounted project stays there. Drag its FILES across');
		for (const id of libFolders) if (!moveFolder(id, target)) refused++;
		for (const id of items) moveItem(id, target);
		if (refused)
			showToast(
				refused === 1 && libFolders.length === 1
					? "A folder can't move into its own subtree"
					: `${refused} folder${refused === 1 ? '' : 's'} could not move into their own subtree`
			);
	}
	function dragOverInto(e: DragEvent, target: string | 'root' | null) {
		// R22 round 36: a bin folder node is not a drop target. It is a record of a folder
		// that is gone, so "move it in here" has nothing to write to.
		if (typeof target === 'string' && target.startsWith('deletedfolder:')) return;
		if (!canAccept(e)) return;
		e.preventDefault();
		e.stopPropagation();
		dropFolder = target;
	}

	function folderMenu(e: MouseEvent, folder: any, inTree = true) {
		e.preventDefault();
		// R22 round 36: a bin NODE reaches this the way every other folder card does (it rides
		// `childFolders`, so the grid, the sort and the keyboard see it for free) — and then
		// gets its own list, because Share / Rename / Delete all address a library folder it
		// is precisely the record of NOT having.
		if (folder?.deletedNode) return deletedFolderMenu(e, folder);
		// 21-H3: the grid's folder cards join the selection like any other card (the TREE
		// row is a different surface — it is a navigator, and it always means one folder)
		if (!inTree) {
			if (!selectedIds.has(folder.id)) setSel([folder.id]);
			if (selectedIds.size > 1) return batchMenu(e);
		}
		// P3: a folder INSIDE a mount. Share / Unshare / Export / Delete all read the
		// library's own tree, so the mount gets the two entries that mean something here.
		// 56 C13: a folder in a SESSION volume: walk into it, or copy what it holds
		if (folder.volumeId && isSessionVolumeId(folder.volumeId)) {
			const vol: any = $sessionVolumes.find((v: any) => v.id === folder.volumeId);
			const inside = new Set<string>([folder.folderId]);
			for (let grew = true; grew; ) {
				grew = false;
				for (const f of vol?.folders ?? [])
					if (f.parentId && inside.has(f.parentId) && !inside.has(f.id)) (inside.add(f.id), (grew = true));
			}
			const rows = (vol?.items ?? []).filter((i: any) => inside.has(i.folderId));
			menu = {
				x: e.clientX,
				y: e.clientY,
				items: [
					{ label: 'Open', icon: 'folder', action: () => openFolder(folder.id) },
					{
						label: 'Copy to my library',
						icon: 'download',
						disabled: !rows.length,
						tooltip: rows.length ? 'Copy its ' + plural(rows.length, 'file') + ' into your Library, folders kept' : 'Nothing in it',
						action: () => void sessionRuntime().then((m) => m.copySessionItems(vol.id, rows.map((r: any) => r.id), activeLibraryFolder()))
					}
				]
			};
			return;
		}
		if (folder.volumeId) {
			menu = {
				x: e.clientX,
				y: e.clientY,
				items: [
					{ label: 'Open', icon: 'folder', action: () => openFolder(folder.id) },
					{ label: 'New folder', icon: 'folder-plus', action: () => startCreate(folder.id, !inTree) },
					...(canAddFilesAt(folder.id) ? [addFilesItem(folder.id)] : []),
					{ label: 'Rename', icon: 'pencil', action: () => startRename(folder, !inTree) },
					{
						label: 'Remove',
						icon: 'trash-2',
						danger: true,
						tooltip: 'Buffered: Refresh undoes it, Save writes it back to the saved project',
						action: () => deleteVolumeFolder(folder)
					},
					{ section: 'Mount' },
					{
						label: 'Refresh mount',
						icon: 'refresh-cw',
						tooltip: 'Re-read this project from disk. Any unsaved edits here are discarded',
						action: () => void refreshVolume(folder.volumeId)
					}
				]
			};
			return;
		}
		menu = {
			x: e.clientX,
			y: e.clientY,
			items: [
				// R22-R2: A FOLDER IS THE UNIT OF INTENT. Sharing one shares its subtree and its
				// contents, and — the rule the user asked for — anything dropped into it LATER.
				// Only the peer who shared a folder can stop sharing it, so a peer's folder gets
				// a statement rather than a button that could not work.
				...(folder.share === 'peer'
					? [
							{
								label: 'Shared by ' + (ownerLabel(folder) || 'a peer'),
								icon: 'users',
								tooltip: 'Only whoever shared this folder can stop sharing it',
								action: () => {}
							}
						]
					: [
							folder.share === 'mine'
								? {
										label: 'Unshare folder',
										icon: 'eye-off',
										tooltip:
											'Stop offering this folder and its files to peers. Copies they already have stay theirs.',
										action: () => {
											unshareFolder(folder.id);
											showToast(folder.name + ' is no longer shared');
										}
									}
								: {
										label: 'Share folder',
										icon: 'users',
										tooltip:
											'Peers see this folder and its files, and anything you add to it later',
										action: () => {
											shareFolder(folder.id);
											showToast('Sharing ' + folder.name + ' with peers');
										}
									}
						]),
				{ label: 'Properties', icon: 'info', action: () => showProperties({ kind: 'folder', folder }) },
				// 81 X1: into THIS folder, routed like a drop on it
				addFilesItem(folder.id),
				newFileItem(folder.id),
				// 24-C1: a folder copies as new records (new folder id — network identity is
				// minted here), and pastes INTO it land in it
				{
					label: 'Duplicate folder',
					icon: 'copy',
					hint: 'Ctrl+D',
					tooltip: 'A copy of this folder and everything in it, beside it',
					action: () => void duplicateFolder(folder.id).then((made: any) => made && showToast('Duplicated ' + folder.name + ' as ' + made.name))
				},
				{
					label: 'Copy',
					icon: 'clipboard-copy',
					hint: 'Ctrl+C',
					action: () => {
						setClipboard([{ id: folder.id, kind: 'folder' }], 'copy', activeLibraryFolder());
						showToast('Copied ' + folder.name + '. Paste into a folder');
					}
				},
				{
					label: 'Cut',
					icon: 'scissors',
					hint: 'Ctrl+X',
					action: () => {
						setClipboard([{ id: folder.id, kind: 'folder' }], 'cut', activeLibraryFolder());
						showToast('Cut ' + folder.name + '. Paste into a folder to move it');
					}
				},
				{
					label: clipboardLabel($explorerClipboard) + ' here',
					icon: 'clipboard-paste',
					hint: 'Ctrl+V',
					disabled: !$explorerClipboard?.entries.length,
					tooltip: $explorerClipboard?.entries.length ? 'Into ' + folder.name : 'Copy or cut something first',
					action: () => void pasteClipboard(folder.id)
				},
				// 170: "New subfolder" only makes sense in the tree; the thumbnail grid drops it
				...(inTree ? [{ label: 'New subfolder', icon: 'folder-plus', action: () => startCreate(folder.id) }] : []),
				{ label: 'Rename', icon: 'pencil', action: () => startRename(folder, !inTree) },
				// 21-I4 (locked answer 3): the folder's SUBTREE as a project file. The
				// folder becomes that project's root and gives it its name, so what comes
				// back out of an import is this folder, not a folder inside a folder.
				{
					label: 'Export folder as .tp',
					icon: 'arrow-down-to-line',
					tooltip:
						'This folder and everything under it as a project file: its scenes, their version history and the assets they use',
					action: () => downloadProject({ folderId: folder.id })
				},
				{ label: 'Delete folder', icon: 'trash-2', danger: true, action: () => confirmDeleteFolder(folder) }
			]
		};
	}

	// 21-G1: hand a library item back to the user as a file. fileHandler's own save
	// path verbatim (anchor + object URL + revoke) — there is no other way to start a
	// download from a page, and copying eight lines beats exporting a helper that would
	// pull fileHandler's whole export machinery into the Explorer.
	async function downloadItem(item: any, answered = false) {
		// A file somebody else shared, of a type that can run code when opened, asks first: once per
		// item (and again if its bytes change). Our own files never ask. Rules: shareDownload.js.
		const claimed = kindOf(String(item?.name ?? ''));
		if (!answered && downloadAsks(item, claimed) && !downloadAnswered.has(downloadKey(item))) {
			askInExplorer({
				title: 'Download ' + cleanLabel(item.name, 48) + '?',
				detail: downloadQuestion(item, $userdata, $peers?.peer?.id ?? null),
				confirmLabel: 'Download',
				icon: 'download',
				noSettings: true,
				focusNo: true,
				run: () => {
					downloadAnswered.add(downloadKey(item));
					void downloadItem(item, true);
				}
			});
			return;
		}
		const stored = await itemBlob(item.id);
		if (!stored) return showToast('That file has no stored bytes to download');
		// 56 C10 (fork F5): a scene file's private AI chats stay on this machine
		const { blob, dropped } = await sceneBlobForDoor(stored, item.name);
		if (dropped) showToast(dropped + ' private AI chat' + (dropped === 1 ? '' : 's') + ' left out of the download (switch "Include when publishing" on a chat to keep it)');
		const a = document.createElement('a');
		document.body.appendChild(a);
		a.style.display = 'none';
		const url = URL.createObjectURL(blob);
		a.href = url;
		a.download = downloadName(item, claimed);
		a.click();
		URL.revokeObjectURL(url);
		a.remove();
	}

	/** the downloads the person already said yes to, `<id>:<hash>`; this page's memory only */
	const downloadAnswered = new Set<string>();
	const downloadKey = (item: any) => String(item?.id ?? '') + ':' + String(item?.hash ?? '');

	/** the anchor + object-URL download, factored out of `downloadItem` for the zip */
	function saveBlob(blob: Blob, filename: string) {
		const a = document.createElement('a');
		document.body.appendChild(a);
		a.style.display = 'none';
		const url = URL.createObjectURL(blob);
		a.href = url;
		// a folder name can be one somebody else chose
		a.download = cleanFileName(filename);
		a.click();
		URL.revokeObjectURL(url);
		a.remove();
	}

	// ---- 21-H3: BATCH OPERATIONS -----------------------------------------------------
	// Everything here answers the same two questions: which of the selected cards can
	// this actually act on, and what happens to the rest. A pack card and a Scene-manifest
	// entry are VIEWS of something else — a pack item is a remote URL with no stored blob,
	// a Scene entry is derived from the live scene — so they are skipped and SAID to be
	// skipped, never quietly dropped from a count the user is reading.

	const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

	/** a real, deletable library thing: a stored item, a prefab, or a folder */
	const isOwnedItem = (item: any) =>
		!!item &&
		!item.packEntry &&
		!item.sceneEntry &&
		!item.remoteScene &&
		// R22-R1: a shared row whose bytes are not here has no local record either — it is
		// a card built from the index, so every batch op (download, delete, GLTF export)
		// would be addressing an id that does not exist
		!item.remoteItem &&
		// R22 round 13 P3: a MOUNTED file has no library record either — it lives in another
		// project's saved payload. Same reasoning as the shared row above: every batch op
		// (download, delete, GLTF export) would address an id `explorerItems` does not hold.
		!item.volumeItem &&
		// R22 round 36: ...and a BIN card is a reading of the log, not a record. Its id is
		// `deleted:<hash>`, which `explorerItems` has never held — so every batch op here was
		// addressing nothing, silently. The bin's own menus are where its rows are acted on.
		!item.deletedEntry &&
		item.kind !== 'pack-folder' &&
		item.kind !== 'prefab-folder';

	/** what the selection breaks down into, once and for every batch entry point */
	// ---- 24-C1: Duplicate / Copy / Cut / Paste --------------------------------------
	// A copy is a NEW RECORD with the same hash (explorer.duplicateItem); the clipboard is
	// in-app (a page cannot put a file on the OS clipboard). Paste lands in the folder
	// the menu was opened on, or the active library folder for the keys.
	/** the library place a paste can land: `{ok}` false outside the library */
	function pasteTarget(folderId?: string | null): { ok: boolean; folderId: string | null } {
		if (folderId !== undefined) return { ok: true, folderId };
		const a = $activeFolder;
		if (typeof a !== 'string' || !a) return { ok: !binScope.inBin, folderId: null }; // the Library root
		const lib = activeLibraryFolder();
		return { ok: lib !== null, folderId: lib };
	}
	/** what the current selection would put on the clipboard (library rows + mount files) */
	function clipEntriesOfSelection(): { id: string; kind: 'item' | 'folder'; volumeId?: string }[] {
		const out: { id: string; kind: 'item' | 'folder'; volumeId?: string }[] = [];
		for (const e of selectedEntries()) {
			if (e.kind === 'folder' && e.folder && !e.folder.deletedNode && !e.folder.volumeId) out.push({ id: e.folder.id, kind: 'folder' });
			else if (e.kind === 'item' && e.item?.volumeItem) out.push({ id: e.item.id, kind: 'item', volumeId: e.item.volumeId });
			else if (e.kind === 'item' && e.item && isOwnedItem(e.item) && !e.item.packEntry && !e.item.deletedEntry) out.push({ id: e.item.id, kind: 'item' });
		}
		return out;
	}
	/**
	 * Duplicate: every selected library file and folder, beside itself. 24-C3: a SCENE
	 * needs a name before it can be copied (the name is inside the file), so a selection
	 * that is exactly one scene opens the naming input instead; scenes inside a bigger
	 * selection are skipped and the toast says how to do them.
	 */
	async function duplicateSelection() {
		const entries = clipEntriesOfSelection().filter((e) => !e.volumeId);
		const itemOf = (e: any) => (e.kind === 'item' ? $explorerItems.find((i: any) => i.id === e.id) : null);
		if (entries.length === 1 && itemOf(entries[0])?.kind === 'scene') {
			startDuplicateScene(itemOf(entries[0]));
			return;
		}
		const ids: string[] = [];
		let skippedScenes = 0;
		for (const e of entries) {
			if (e.kind === 'folder') {
				const made = await duplicateFolder(e.id);
				if (made) ids.push(made.id);
			} else {
				const item = itemOf(e);
				if (item?.kind === 'scene') { skippedScenes++; continue; }
				const made = await duplicateItem(e.id);
				if (made) ids.push(made.id);
			}
		}
		if (ids.length) setSel(ids);
		if (!ids.length && !skippedScenes) return showToast('Nothing to duplicate here');
		showToast(
			(ids.length ? 'Duplicated ' + plural(ids.length, 'item') : '') +
				(skippedScenes ? (ids.length ? ' — ' : '') + plural(skippedScenes, 'scene') + ' skipped (duplicate a scene on its own, so it can take a name)' : '')
		);
	}
	/** Copy / Cut the selection onto the in-app clipboard */
	function clipSelection(mode: 'copy' | 'cut') {
		const entries = clipEntriesOfSelection();
		if (mode === 'cut') {
			// a cut MOVES; mount files and shared-by-peer rows are copied instead
			const movable = entries.filter((e) => !e.volumeId);
			if (!movable.length) return showToast('Nothing here can be cut. Use Copy');
			setClipboard(movable, 'cut', activeLibraryFolder());
			showToast('Cut ' + plural(movable.length, 'item') + '. Paste into a folder to move');
			return;
		}
		if (!entries.length) return showToast('Nothing to copy');
		setClipboard(entries, 'copy', activeLibraryFolder());
		showToast('Copied ' + plural(entries.length, 'item') + '. Paste into a folder');
	}
	/** Paste the clipboard into a library folder (null = the root) */
	async function pasteClipboard(folderId?: string | null) {
		const clip = $explorerClipboard;
		if (!clip?.entries.length) return showToast('Nothing to paste');
		const target = pasteTarget(folderId);
		if (!target.ok) return showToast('Paste into a Library folder');
		const into = target.folderId;
		const landed: string[] = [];
		const fromMount = clip.entries.filter((e) => e.volumeId);
		if (fromMount.length) {
			const rows = fromMount.map((e) => volumeRow(e.volumeId as string, e.id)).filter(Boolean);
			await copyOutOfVolume(rows, into);
		}
		for (const e of clip.entries) {
			if (e.volumeId) continue;
			if (clip.mode === 'cut') {
				if (e.kind === 'folder') {
					if (moveFolder(e.id, into)) landed.push(e.id);
				} else {
					const item = $explorerItems.find((i: any) => i.id === e.id);
					if (!item) continue;
					if ((item.folderId ?? null) !== (into ?? null)) moveItem(e.id, into);
					landed.push(e.id);
				}
			} else if (e.kind === 'folder') {
				const made = await duplicateFolder(e.id, into);
				if (made) landed.push(made.id);
			} else {
				// ROADMAP 22 R6: a SCENE pastes as a scene COPY under the Finder copy name
				// ("Arena copy"), the file a Save would have made — its own name inside the
				// file, its own hash, its own version history. A plain record copy would put
				// a second card named "Arena.tpscene" beside the first, pointing at the SAME
				// hash and carrying the same name inside: one scene, two cards, and the next
				// fold would hide one of them. Every other kind is its content hash, and a
				// second record of it is exactly what Copy/Paste means (24-C2).
				const item = $explorerItems.find((i: any) => i.id === e.id);
				const made =
					item?.kind === 'scene'
						? await duplicateScene(item, sceneCopyName(item.name), { folderId: into })
						: await duplicateItem(e.id, { folderId: into });
				if (made) landed.push(made.id);
			}
		}
		if (clip.mode === 'cut') clearClipboard(); // a cut is spent; a copy can paste again
		if (landed.length) {
			if ((into ?? null) !== ($activeFolder ?? null) && typeof $activeFolder !== 'string') setSel(landed);
			else setSel(landed);
			showToast((clip.mode === 'cut' ? 'Moved ' : 'Pasted ') + plural(landed.length, 'item'));
		} else if (!fromMount.length) showToast('Nothing pasted');
	}
	/** a mount's row by id (for a paste out of a mount) */
	function volumeRow(volumeId: string, id: string): any {
		const vol = $mountedVolumes.find((v: any) => v.id === volumeId);
		const row = vol?.items?.find((i: any) => i.id === id);
		return row ? { ...row, volumeId } : null;
	}

	function selectionParts() {
		const entries = selectedEntries();
		const folders = entries
			.filter((e: any) => e.kind === 'folder' && !e.folder?.deletedNode)
			.map((e: any) => e.folder);
		const items = entries
			.filter((e: any) => e.kind === 'item' && isOwnedItem(e.item))
			.map((e: any) => e.item);
		return { entries, folders, items, skipped: entries.length - folders.length - items.length };
	}

	/**
	 * ONE confirm naming the count. A folder brings its subtree with it, so its existing
	 * `folderCounts` numbers go into the same sentence — otherwise "delete 2 folders"
	 * hides however many files that is.
	 */
	function deleteSelection() {
		if (sessionReadOnly(volScope?.volumeId)) return;
		const { folders, items, skipped } = selectionParts();
		if (!folders.length && !items.length)
			return showToast(
				skipped
					? `Nothing to delete: ${plural(skipped, 'card')} here ${skipped === 1 ? 'is a view' : 'are views'} of something else (pack or scene contents)`
					: 'Nothing selected'
			);
		let subFolders = 0;
		let subItems = 0;
		for (const folder of folders) {
			const counts = folderCounts(folder.id);
			subFolders += counts.folders - 1; // folderCounts includes the folder itself
			subItems += counts.items;
		}
		const parts: string[] = [];
		if (items.length) parts.push(plural(items.length, 'item'));
		if (folders.length) parts.push(plural(folders.length, 'folder'));
		// R22 round 36: the cascade says where the inside GOES, because it goes somewhere now.
		// `folderCounts` still supplies the numbers, so the sentence and the act cannot drift.
		const cascade =
			subFolders || subItems
				? `With ${plural(subFolders, 'subfolder')} and ${plural(subItems, 'file')} inside, all moving to Deleted where they can be restored.`
				: '';
		const note = skipped ? `${plural(skipped, 'pack/scene card')} will be skipped.` : '';
		askInExplorer({
			title: `Delete ${parts.join(' and ')}?`,
			detail: [cascade, note].filter(Boolean).join(' ') || 'This cannot be undone.',
			confirmLabel: 'Delete',
			run: () => void runDeleteSelection(folders, items)
		});
	}
	/**
	 * R22 round 36: a batch delete takes THE BIN'S PATH, like every other delete in the
	 * Explorer now. A prefab keeps its own removal (it is local by nature and has no hidden
	 * shelf); library files go through ONE `deleteItemsToBin` call rather than N, because
	 * each one used to be a separate publish of the whole shared index; a folder goes
	 * through `deleteFolderToBin`, which keeps the subtree's shape in the log.
	 */
	async function runDeleteSelection(folders: any[], items: any[]) {
		const prefabs = items.filter((i: any) => i.kind === 'prefab');
		const files = items.filter((i: any) => i.kind !== 'prefab');
		for (const item of prefabs) await removePrefab(item.prefabId);
		if (files.length) deleteItemsToBin(files.map((i: any) => i.id));
		for (const folder of folders) deleteFolderToBin(folder.id);
		setSel([]);
		deselect();
	}

	/** a name no other entry in the zip has yet ("a.png" -> "a (2).png") */
	function uniqueZipName(taken: Record<string, any>, name: string) {
		if (!taken[name]) return name;
		const dot = name.lastIndexOf('.');
		const stem = dot > 0 ? name.slice(0, dot) : name;
		const ext = dot > 0 ? name.slice(dot) : '';
		let n = 2;
		while (taken[`${stem} (${n})${ext}`]) n++;
		return `${stem} (${n})${ext}`;
	}

	/** the name a batch download takes — the folder you are looking at */
	function currentFolderName() {
		const id = activeLibraryFolder();
		return (id && $explorerFolders.find((f: any) => f.id === id)?.name) || 'Library';
	}

	/**
	 * ONE item = today's direct download, byte for byte. N = ONE .zip, because N
	 * simultaneous anchor clicks are a download prompt storm in every browser and an
	 * outright block in some. fflate is already a dependency (the .tpscene / .tp
	 * precedent), and the menu LABEL says .zip so nobody wonders where their files went.
	 */
	async function downloadSelection(answered = false) {
		const files = selectionParts().items.filter((item: any) => item.kind !== 'prefab' && item.id);
		if (!files.length) return showToast('Nothing in this selection has stored bytes to download');
		if (files.length === 1) return downloadItem(files[0]);
		// the .zip asks ONE question for every file in it that would ask on its own
		const asking = files.filter(
			(item: any) => downloadAsks(item, kindOf(String(item.name ?? ''))) && !downloadAnswered.has(downloadKey(item))
		);
		if (!answered && asking.length) {
			askInExplorer({
				title: 'Download ' + plural(files.length, 'file') + '?',
				detail: downloadQuestionMany(asking, $userdata, $peers?.peer?.id ?? null),
				confirmLabel: 'Download',
				icon: 'download',
				noSettings: true,
				focusNo: true,
				run: () => {
					for (const item of asking) downloadAnswered.add(downloadKey(item));
					void downloadSelection(true);
				}
			});
			return;
		}
		const { zipSync } = await import('fflate');
		/** @type {Record<string, Uint8Array>} */
		const entries: Record<string, Uint8Array> = {};
		let missing = 0;
		for (const item of files) {
			const stored = await itemBlob(item.id);
			if (!stored) {
				missing++;
				continue;
			}
			const { blob } = await sceneBlobForDoor(stored, item.name); // 56 C10
			entries[uniqueZipName(entries, downloadName(item, kindOf(String(item.name ?? ''))))] = new Uint8Array(
				await blob.arrayBuffer()
			);
		}
		const count = Object.keys(entries).length;
		if (!count) return showToast('None of those files still have stored bytes');
		saveBlob(
			new Blob([zipSync(entries, { level: 6 })], { type: 'application/zip' }),
			fileStem(currentFolderName()) + '.zip'
		);
		showToast(
			`Downloaded ${plural(count, 'file')} as a .zip` + (missing ? ` (${missing} had no bytes)` : '')
		);
	}

	// ---- 21-I5 REVISED: DOWNLOADING A SCENE'S VERSIONS -------------------------------
	// The interim 21-I5 build bundled versions into the working .tpscene from an Export
	// Settings checkbox, and it could not work: that path exports whatever is in the
	// viewport, so a scene that is not a NAMED project scene has no manifest entry, no
	// history to look up, and the box silently produced nothing. HERE the scene card
	// makes both unambiguous, which is the whole reason the action moved.

	/** The DISTINCT versions the manifest records for the scene a card points at, newest
	 * last (history order). A restore RE-APPENDS a hash it already had — the manifest's
	 * own rule — so one history can name the same version twice and it is one file either
	 * way. Empty for anything that is not a scene card of ours. */
	function sceneVersionHashes(item: any): string[] {
		if (!item || item.kind !== 'scene' || item.packEntry || item.sceneEntry || item.remoteScene)
			return [];
		const scene = sceneOfHash(item.hash);
		const entry = scene ? sceneEntry(scene) : null;
		return [...new Set((entry?.history ?? []).filter(Boolean))];
	}

	/**
	 * Every version of ONE scene as a single .zip of .tpscene files.
	 *
	 * ONE archive rather than N downloads for the reason `downloadSelection` already
	 * documents: a burst of anchor clicks is a prompt storm in every browser and an
	 * outright block in some. `itemByHash` reaches the HIDDEN shelf (21-G7), so the
	 * folded-away older versions resolve here with nothing extra.
	 *
	 * A version whose bytes this machine no longer holds is COUNTED and reported — the
	 * `exportProject` rule, because a lossy export you are not told about is how a gap
	 * gets discovered a month later. The manifest keeps such a hash regardless (fork 4):
	 * a peer who still has it can serve it back.
	 */
	async function downloadSceneVersions(item: any) {
		const scene = sceneOfHash(item.hash);
		const hashes = sceneVersionHashes(item);
		if (!scene || hashes.length < 2)
			return showToast('That scene has only one version. Use Download for it');
		const { zipSync } = await import('fflate');
		const entries: Record<string, Uint8Array> = {};
		let missing = 0;
		for (const hash of hashes) {
			const record: any = itemByHash(hash);
			const blob = record ? await itemBlob(record.id) : null;
			if (!blob) {
				missing++;
				continue;
			}
			// ISO date FIRST so a file listing sorts chronologically, then a short hash so
			// two versions written in the same millisecond still differ. `uniqueZipName` is
			// the backstop for a collision even that cannot rule out.
			const name = `${versionStamp(record.createdAt)}-${String(hash).slice(0, 8)}.tpscene`;
			entries[uniqueZipName(entries, name)] = new Uint8Array(await blob.arrayBuffer());
		}
		const count = Object.keys(entries).length;
		if (!count)
			return showToast(
				`None of ${scene}'s ${plural(hashes.length, 'version')} still have stored bytes here`
			);
		saveBlob(
			new Blob([zipSync(entries, { level: 6 })], { type: 'application/zip' }),
			`${fileNameBase(scene) || 'scene'}-versions.zip`
		);
		showToast(
			`Downloaded ${plural(count, 'version')} of ${scene} as a .zip` +
				(missing
					? ` (${missing} whose bytes are not on this machine ${missing === 1 ? 'was' : 'were'} left out)`
					: '')
		);
	}

	/**
	 * N prefabs / 3D objects as ONE file. `exportGltf` has always taken an ARRAY of roots
	 * (that is how the viewport's multi-selection export works), so this reuses 21-H2's
	 * `exportObjectsAsGltf` seam — with its park, its origin bake and its animation bake —
	 * rather than growing a second exporter here.
	 */
	async function exportSelectionGltf() {
		const roots: any[] = [];
		let failed = 0;
		for (const item of selectionParts().items) {
			if (item.kind === 'prefab') {
				const object = prefabObject(item.prefabId);
				object ? roots.push(object) : failed++;
			} else if (item.kind === 'object') {
				const blob = await itemBlob(item.id);
				if (!blob) {
					failed++;
					continue;
				}
				try {
					roots.push(
						await parseObjectFile(await blob.arrayBuffer(), item.name.split('.').pop()?.toLowerCase() ?? 'glb')
					);
				} catch {
					failed++;
				}
			}
		}
		if (!roots.length) return showToast('Select prefabs or 3D objects to export as GLTF');
		exportObjectsAsGltf(roots, fileStem(currentFolderName()) + '.gltf');
		showToast(`Exported ${plural(roots.length, 'object')} as one GLTF` + (failed ? ` (${failed} could not be read)` : ''));
	}

	/** how many of the selected cards each batch entry can actually act on */
	function batchCounts() {
		const { items, folders, skipped } = selectionParts();
		return {
			files: items.filter((item: any) => item.kind !== 'prefab' && item.id).length,
			models: items.filter((item: any) => item.kind === 'prefab' || item.kind === 'object').length,
			deletable: items.length + folders.length,
			skipped
		};
	}

	/** the menu a right-click gets while several cards are selected */
	function batchMenu(e: MouseEvent) {
		const n = selectedIds.size;
		const counts = batchCounts();
		const items: any[] = [];
		if (counts.files)
			items.push({
				label: counts.files === 1 ? 'Download' : `Download ${plural(counts.files, 'file')} as .zip`,
				icon: 'arrow-down-to-line',
				tooltip: 'Save them to your computer: several files come down as one .zip',
				action: () => void downloadSelection()
			});
		if (counts.models)
			items.push({
				label: `Export ${plural(counts.models, 'object')} as GLTF`,
				icon: 'box',
				tooltip: 'One .gltf file containing every selected prefab and 3D object',
				action: () => void exportSelectionGltf()
			});
		// R22-R2: the SET, and only the members we are actually the writer for. Counting
		// them separately is what lets the two entries state a number the press will
		// honour — offering "Share 6" over a selection containing three of a peer's files
		// would be a lie in the label rather than a silent partial action.
		const parts = selectionParts();
		const shareable = parts.items.filter((i: any) => shareOf(i) !== 'mine' && shareOf(i) !== 'peer');
		const unshareable = parts.items.filter((i: any) => shareOf(i) === 'mine');
		const shareableFolders = parts.folders.filter((f: any) => f.share !== 'mine' && f.share !== 'peer');
		const unshareableFolders = parts.folders.filter((f: any) => f.share === 'mine');
		if (shareable.length || shareableFolders.length)
			items.push({
				label: 'Share ' + plural(shareable.length + shareableFolders.length, 'item'),
				icon: 'users',
				tooltip: 'Let peers in this session see and download them',
				action: () => {
					for (const f of shareableFolders) shareFolder(f.id);
					for (const i of shareable) shareItem(i.id);
					showToast('Sharing ' + plural(shareable.length + shareableFolders.length, 'item') + ' with peers');
				}
			});
		if (unshareable.length || unshareableFolders.length)
			items.push({
				label: 'Unshare ' + plural(unshareable.length + unshareableFolders.length, 'item'),
				icon: 'eye-off',
				tooltip: 'Stop offering them. Copies peers already downloaded stay theirs.',
				action: () => {
					for (const f of unshareableFolders) unshareFolder(f.id);
					for (const i of unshareable) unshareItem(i.id);
					showToast(plural(unshareable.length + unshareableFolders.length, 'item') + ' no longer shared');
				}
			});
		// 24-C1: the set as a whole — every library file/folder in it (mount files copy)
		const clipCount = clipEntriesOfSelection().length;
		if (clipCount)
			items.push(
				{ label: `Duplicate ${plural(clipCount, 'item')}`, icon: 'copy', hint: 'Ctrl+D', action: () => void duplicateSelection() },
				{ label: `Copy ${plural(clipCount, 'item')}`, icon: 'clipboard-copy', hint: 'Ctrl+C', action: () => clipSelection('copy') },
				{ label: `Cut ${plural(clipCount, 'item')}`, icon: 'scissors', hint: 'Ctrl+X', action: () => clipSelection('cut') }
			);
		if (counts.deletable)
			items.push({
				label: `Delete ${plural(counts.deletable, 'item')}`,
				icon: 'trash-2',
				danger: true,
				action: deleteSelection
			});
		items.push({ label: `Clear selection (${n})`, icon: 'x', action: () => setSel([]) });
		menu = { x: e.clientX, y: e.clientY, items };
	}

	// ---- 21-H2: prefab CRUD ----------------------------------------------------------
	// A prefab card used to have NO menu at all (`itemMenu` early-returned on the kind,
	// "derived views have no CRUD") while a second surface — the Library modal, which
	// nothing could open — carried export/delete/rename for the same prefabs. The kind is
	// derived, but a prefab is not: it is a real stored asset, and this is its home.

	/**
	 * What is selected RIGHT NOW, for the two prefab entries that write from a selection.
	 *
	 * 21-I3: this used to fold in the sticky primary (`$selectedObject`) the way
	 * fileHandler's `selectedRoots` does. That is wrong for a menu entry that has to
	 * REFUSE: `deselectObject` clears only the SET — the primary is kept on purpose,
	 * because the open inspector binds to it and would crash on an empty value — so a
	 * fold-in answers "something was selected at some point" and never goes back to
	 * empty. An instant prefab replace off that would overwrite the library from an empty
	 * viewport with whatever was last clicked. Same finding as 21-G1's recipe menu, one
	 * domain over: act on the SET, never `selectionUuids`.
	 */
	const selectedSet = (): string[] => [...($selectedObjects ?? [])];

	/** A filename stem safe on every OS, matching the old Library download */
	const fileStem = (name: string) => String(name || 'prefab').replace(/[^\w-]+/g, '_');

	/** Export ▸ prefab (.json): the same bytes `importPrefab` reads back */
	function downloadPrefabJson(prefab: any) {
		const blob = new Blob([exportPrefab(prefab)], { type: 'application/json' });
		const a = document.createElement('a');
		document.body.appendChild(a);
		a.style.display = 'none';
		const url = URL.createObjectURL(blob);
		a.href = url;
		a.download = fileStem(prefab.name) + '.prefab.json';
		a.click();
		URL.revokeObjectURL(url);
		a.remove();
	}

	/** Export ▸ GLTF: the parsed tree through fileHandler's own exporter (park + origin
	 *  bake + animation bake), never a second copy of that ritual here. */
	function downloadPrefabGltf(prefab: any) {
		const object = prefabObject(prefab.id);
		if (!object) return showToast('This prefab could not be loaded');
		exportObjectsAsGltf(object, fileStem(prefab.name) + '.gltf');
	}

	/**
	 * 21-I3 — Export ▸ scene (.tpscene): a SCENE CONTAINING JUST THIS PREFAB, so a prefab
	 * can be handed to someone who has no import-a-prefab habit and opened like any other
	 * scene file.
	 *
	 * Built from `emptySessionPayload` + this one object's `toJSON()`, never
	 * `buildSessionPayload` — that captures whatever scene happens to be OPEN (its
	 * environment, its flow, its HUD, its game), and a prefab export must not smuggle the
	 * author's current world into the file. For the same reason `assets: false`: the asset
	 * bundle is derived from the LIVE scene manifest, which has nothing to do with this
	 * prefab, and a prefab's own textures already ride inside its `toJSON` as data URLs.
	 */
	async function downloadPrefabScene(prefab: any) {
		const object = prefabObject(prefab.id);
		if (!object) return showToast('This prefab could not be loaded');
		const payload: any = emptySessionPayload(prefab.name);
		payload.objects = [object.toJSON()];
		payload.count = 1;
		payload.thumbnail = prefab.thumbnail ?? null; // the card's own picture, so the file has one
		const bytes = await exportSessionZip(payload, { assets: false, packs: false, flow: true });
		saveBlob(new Blob([bytes], { type: containerType('.tpscene') }), fileStem(prefab.name) + '.tpscene');
		showToast(`Exported "${prefab.name}" as a scene`);
	}

	/**
	 * 21-I3 (locked answer 6) — REPLACE INSTANTLY, REPORT WITH AN UNDO.
	 *
	 * The confirm toast this replaces asked a question the user had already answered by
	 * choosing the menu entry, and it asked it every single time. What made the dialog
	 * defensible was that the replace could not be taken back; giving the report an Undo
	 * removes the reason for it.
	 *
	 * THE CONSTRAINT that shapes everything here: **that Undo belongs to the toast and
	 * must never enter the scene history stack.** Ctrl+Z is expected to undo viewport
	 * changes and nothing else, and a prefab is a LIBRARY edit, not a scene edit — so
	 * there is no `recordEntry` and no history kind anywhere in this path. The previous
	 * bytes live in a closure for exactly as long as the toast that offers to put them
	 * back (prefabs.js `prefabSnapshot` carries the reasoning).
	 *
	 * Still refused WITH THE REASON when nothing is selected — that is not a dialog, it
	 * is the difference between a menu entry that explains itself and a dead one.
	 */
	function updatePrefabFromSelection(prefab: any) {
		// the SET, not `selectionUuids()`: an instant replace off a STICKY primary would
		// overwrite a prefab from an empty viewport with whatever was last clicked
		const uuids = selectedSet();
		if (!uuids.length)
			return showToast('Select the object (or objects) to save into this prefab first');
		// the opt-in prompt for people who want to be asked (default OFF)
		if ($confirmPrefabUpdate)
			return void showChoice({
				title: 'Update this prefab?',
				message: `Replace "${prefab.name}" with ${uuids.length === 1 ? 'the selected object' : uuids.length + ' selected objects'}?`,
				choices: [{ value: 'update', label: 'Update' }]
			}).then((answer) => {
				if (answer === 'update') void applyPrefabUpdate(prefab, uuids);
			});
		void applyPrefabUpdate(prefab, uuids);
	}

	/** @see updatePrefabFromSelection — the replace itself, shared by both routes. */
	async function applyPrefabUpdate(prefab: any, uuids: string[]) {
		const before = prefabSnapshot(prefab.id); // captured BEFORE, held in this closure
		const next = await updatePrefab(prefab.id, uuids, { toast: false });
		if (!next) return; // updatePrefab already said why (missing object / too large)
		// 37 R4: the report doubles as the offer — "Update N instances" beside the Undo. The
		// Undo still belongs to the toast (a library edit); the instance update is a scene
		// edit and takes ONE Ctrl+Z of its own.
		offerInstanceUpdate(prefab.id, {
			exclude: uuids,
			fallback: before ? { element: before.element, graphs: before.graphs } : null,
			// `undefined`, never `[]` — showToast treats any array as an action toast, and an
			// action toast with no buttons is a card the user cannot dismiss by acting on it
			extra: before ? [{ label: 'Undo', action: () => void undoPrefabUpdate(before, next.name) }] : undefined
		});
	}

	async function undoPrefabUpdate(snapshot: any, name: string) {
		const back = await restorePrefabBytes(snapshot);
		showToast(back ? `Restored the previous "${back.name}"` : `"${name}" is no longer in your library`);
	}

	/** 21-I3: the Prefabs grid's own background entry — the one way to MAKE a prefab from
	 *  inside the view that holds them. Same refusal shape as the update entry. */
	async function createPrefabFromSelection() {
		const uuids = selectedSet();
		if (!uuids.length) return showToast('Select the object (or objects) to save as a prefab first');
		await savePrefabSelection(uuids);
	}

	/** 56 C10: a chat is the conversation itself — deleting it is for everyone in the scene */
	function confirmDeleteChat(item: any) {
		void showConfirm({
			title: 'Delete this chat?',
			message: `"${item.name}" will be removed from the scene for everyone. Pictures kept in References stay.`,
			confirmLabel: 'Delete'
		}).then((ok) => {
			if (ok) deleteChat(item.chatId);
		});
	}

	function confirmDeletePrefab(prefab: any) {
		// 41 G16: a destructive question is a modal, not a toast
		void showConfirm({
			title: 'Delete this prefab?',
			message: `"${prefab.name}" will be removed from your prefab library.`,
			confirmLabel: 'Delete'
		}).then((ok) => {
			if (ok) void removePrefab(prefab.id);
		});
	}

	/** 37 R4: "Move to folder ▸" — every folder of the tab, the root first, and a new one.
	 * @param {string[]} ids @param {string} current */
	function prefabMoveItem(ids: string[], current: string) {
		const paths = [...folderPaths($prefabs, $prefabFolderList)].sort();
		return {
			label: 'Move to folder',
			icon: 'folder-input',
			children: [
				{ label: 'Prefabs (top level)', checked: !current, action: () => void movePrefabsTo(ids, '') },
				...paths.map((path) => ({ label: path.split('/').join(' / '), checked: current === path, action: () => void movePrefabsTo(ids, path) })),
				{ section: ' ' },
				{
					label: 'New folder here',
					icon: 'folder-plus',
					tooltip: 'Make a folder where you are standing and move this into it',
					action: async () => {
						const path = await createPrefabFolder($prefabFolder);
						await movePrefabsTo(ids, path);
						startRenamePrefabFolder(path);
					}
				}
			]
		};
	}

	/** 37 R4: a folder card's menu in the Prefabs view. */
	function prefabFolderMenu(e: MouseEvent, item: any) {
		menu = {
			x: e.clientX,
			y: e.clientY,
			items: [
				{ label: 'Open', icon: 'folder', action: () => openFolder('prefabs/' + item.prefabFolder) },
				{ label: 'Rename', icon: 'pencil', action: () => startRenamePrefabFolder(item.prefabFolder) },
				{
					label: 'Delete folder',
					icon: 'trash-2',
					danger: true,
					tooltip: 'Its prefabs and folders move up one level. Nothing is deleted with it',
					action: () => void deletePrefabFolder(item.prefabFolder)
				}
			]
		};
	}

	/** @param {string} path */
	function startRenamePrefabFolder(path: string) {
		settlePendingEdit();
		editing = { mode: 'rename-prefab-folder', cardId: 'prefabfolder:' + path, folderPath: path, value: folderLeaf(path) };
	}
	function startNewPrefabFolder() {
		settlePendingEdit();
		editing = { mode: 'new-prefab-folder', value: 'New folder', inGrid: true };
	}

	/** a prefab card dropped on a folder card files it there @param {DragEvent} e @param {any} item */
	function dropOnPrefabFolder(e: DragEvent, item: any) {
		const payload = payloadOf(e);
		dropFolder = null;
		if (!payload) return;
		const dragged = payload.items?.length ? payload.items : [payload];
		const ids = dragged.map((p: any) => p?.prefabId).filter(Boolean);
		if (!ids.length) return;
		e.preventDefault();
		e.stopPropagation();
		void movePrefabsTo(ids, item.prefabFolder).then(() =>
			showToast('Moved ' + (ids.length === 1 ? 'the prefab' : ids.length + ' prefabs') + ' to ' + item.name)
		);
	}

	/** 37 R4: the instances in this scene, from the card — only when there are some. */
	function prefabInstanceItems(prefab: any) {
		const n = $prefabInstanceCounts[prefab.id] ?? 0;
		if (!n) return [];
		const s = n === 1 ? '' : 's';
		return [
			{
				label: `Instances in scene (${n})`,
				icon: 'boxes',
				children: [
					{
						label: `Update ${n} instance${s}`,
						tooltip: 'Bring every placed copy up to this prefab. Each keeps its own changes (one undo)',
						action: () => void updateInstances(prefab.id)
					},
					{
						label: 'Update, reset overrides',
						tooltip: 'Make every placed copy match this prefab exactly. Only where each one stands is kept',
						action: () => void updateInstances(prefab.id, { reset: true })
					},
					{
						label: `Select ${n} instance${s}`,
						action: () => selectInstances(prefab.id)
					}
				]
			}
		];
	}

	function prefabMenu(e: MouseEvent, item: any) {
		const prefab = prefabById(item.prefabId);
		if (!prefab) return;
		menu = {
			x: e.clientX,
			y: e.clientY,
			items: [
				{
					label: 'Add to scene',
					icon: 'boxes',
					tooltip: 'Place a copy of this prefab in the scene (every peer gets it)',
					action: () => instantiatePrefab(prefab)
				},
				{
					// 24-C1: a second prefab record with the same snapshot, its own id
					label: 'Duplicate',
					icon: 'copy',
					hint: 'Ctrl+D',
					tooltip: 'A copy of this prefab under a new name',
					action: () => void duplicatePrefab(prefab.id).then((made: any) => made && showToast('Duplicated as ' + made.name))
				},
				{
					label: 'Export',
					icon: 'arrow-down-to-line', // Icon.svelte's MAP falls back to a plain Box for an unknown name
					children: [
						// R22 round 11: a prefab SAVED as a .glb or a .tpscene hands its own bytes
						// back rather than being re-exported. Offered FIRST and only when there are
						// bytes to offer — for a snapshot prefab the three rows below are still the
						// only answer, and an always-present row that sometimes cannot work is the
						// shape this codebase keeps refusing.
						...(prefabFormatOf(prefab) !== 'snapshot' && prefab.bytes
							? [
									{
										label: 'The original file (.' + prefabFormatOf(prefab) + ')',
										tooltip:
											'The exact bytes this prefab was saved from. Nothing is converted or re-exported',
										action: () => saveBytes(prefab.bytes, prefabFileName(prefab))
									}
								]
							: []),
						{
							label: 'GLTF',
							tooltip: 'A .gltf model file other tools can open',
							action: () => downloadPrefabGltf(prefab)
						},
						{
							label: 'prefab (.json)',
							tooltip: 'This prefab as a file. Import it back on any machine',
							action: () => downloadPrefabJson(prefab)
						},
						{
							// 21-I3: the third format, and the only one this app itself can OPEN —
							// a scene whose entire content is this prefab
							label: 'scene (.tpscene)',
							tooltip: 'A scene containing just this prefab. Opens like any other scene file',
							action: () => void downloadPrefabScene(prefab)
						}
					]
				},
				{
					label: 'Update from selection',
					tooltip: 'Re-save this prefab from the objects selected in the scene',
					action: () => updatePrefabFromSelection(prefab)
				},
				...prefabInstanceItems(prefab),
				prefabMoveItem([prefab.id], prefab.folder ?? ''),
				{ label: 'Edit tags…', icon: 'tag', tooltip: 'Tags filter the Prefabs view', action: () => showProperties({ kind: 'item', item }) },
				{ label: 'Properties', icon: 'info', action: () => showProperties({ kind: 'item', item }) },
				{ label: 'Rename', icon: 'pencil', action: () => startRenamePrefab(item) },
				{ label: 'Delete', icon: 'trash-2', danger: true, action: () => void deletePrefabToBin(prefab) }
			]
		};
	}

	function itemMenu(e: MouseEvent, item: any) {
		e.preventDefault();
		e.stopPropagation();
		// 21-H3: right-clicking a card OUTSIDE the selection replaces the selection with
		// it — every file manager does this, and the alternative is a batch menu acting
		// on cards nowhere near the one you pointed at. Inside it, the whole set gets the
		// BATCH menu instead of the single-card one.
		if (!selectedIds.has(item.id)) setSel([item.id]);
		if (selectedIds.size > 1) return batchMenu(e);
		// 21-G1: a PACK CARD in the Packs grid is not an item at all — it is the same
		// registry row the tree draws, so it gets the same menu. Without this it fell
		// through to Properties/Rename/Delete, every one of which addressed an item id
		// ('packfolder:<name>') that does not exist.
		if (item.kind === 'pack-folder') {
			const pack = packByName(item.packName);
			if (pack) packRowMenu(e, pack);
			return;
		}
		if (item.kind === 'prefab-folder') return prefabFolderMenu(e, item);
		// P3: a file in a MOUNTED project. Its own menu, for the reason every branch here
		// has one: Rename / Delete / Share / Download all address a library record it has
		// none of, and Properties is the only one of them that would have worked.
		// 56 C13: a file in the HOST'S session volume — read-only: Open, Copy to my library, Properties
		if (item.sessionItem) {
			menu = {
				x: e.clientX,
				y: e.clientY,
				items: [
					{
						label: 'Open',
						icon: 'external-link',
						tooltip: 'Fetch it from ' + (item.volumeName ?? 'the host') + ' and open it read-only (' + formatBytes(item.size) + ')',
						action: () => void openItem(item)
					},
					{
						label: 'Copy to my library',
						icon: 'download',
						tooltip: 'Fetch it once and keep a copy in your own Library, in a folder of the same name',
						action: () => void copyOutOfVolume(sessionRowsFor(item), activeLibraryFolder())
					},
					{ section: item.volumeName ?? 'Session' },
					{ label: 'Properties', icon: 'info', action: () => showProperties({ kind: 'item', item }) }
				]
			};
			return;
		}
		if (item.volumeItem) {
			menu = {
				x: e.clientX,
				y: e.clientY,
				items: [
					// R22 round 14: a SCENE says what opening it does, because what it does is
					// replace the world — the library card's entry has worn that label since
					// 21-F4 and a mounted scene now takes the identical route.
					item.kind === 'scene'
						? {
								label: 'Open here (this screen)',
								icon: 'external-link',
								tooltip:
									'Load this scene into the viewport. It stays outside your Library until you save it in.',
								action: () => void openItem(item)
							}
						: { label: 'Open', icon: 'external-link', action: () => void openItem(item) },
					{
						label: 'Copy to Library',
						icon: 'download',
						tooltip:
							'Import these bytes into your own library: deduped by content hash, like any other import',
						action: () => void copyOutOfVolume([item], activeLibraryFolder())
					},
					{
						// 24-C1: the clipboard route to the same import — paste into the folder you want
						label: 'Copy',
						icon: 'clipboard-copy',
						hint: 'Ctrl+C',
						tooltip: 'Paste into a Library folder to import it there',
						action: () => {
							setClipboard([{ id: item.id, kind: 'item', volumeId: item.volumeId }], 'copy', activeLibraryFolder());
							showToast('Copied ' + item.name + '. Paste into a Library folder');
						}
					},
					{ section: item.volumeName ?? 'Mounted project' },
					{ label: 'Rename', icon: 'pencil', action: () => startRenameItem(item) },
					{
						label: 'Remove',
						icon: 'trash-2',
						danger: true,
						tooltip: 'Buffered: Refresh undoes it, Save writes it back to the saved project',
						action: () => deleteVolumeItem(item)
					},
					{ label: 'Properties', icon: 'info', action: () => showProperties({ kind: 'item', item }) }
				]
			};
			return;
		}
		// 21-H2: a PREFAB has its own menu — it is a stored asset, not a derived view.
		if (item.kind === 'prefab') {
			prefabMenu(e, item);
			return;
		}
		// R22 round 4: a row in the recycle bin. Restore is offered only when the bytes are
		// actually here — the documented rule about not offering a gesture that cannot work.
		if (item.deletedEntry) {
			const who = ownerLabel(item);
			menu = {
				x: e.clientX,
				y: e.clientY,
				items: [
					item.restorable
						? {
								label: 'Restore',
								icon: 'rotate-ccw',
								// R22 round 36: it says WHERE. Restore puts a file back in the folder it was
								// deleted from — recreating that folder if it has to — so the tooltip that
								// only promised "the project" was under-describing the act by a whole tree.
								tooltip: item.location
									? 'Put it back in ' + item.location
									: 'Put it back in the Library',
								action: () => {
									restoreDeletedItem(item.binKey ?? item.hash);
									showToast('Restored ' + item.name);
								}
							}
						: {
								// ...and this one said something it cannot know. Whether a PEER still holds
								// the bytes is unknowable from here; what this machine knows is what IT did.
								label: 'Cleaned up on this device',
								tooltip:
									'The bytes were freed from Deleted on this machine, so it cannot be restored from here. A peer who still has it in their Deleted can restore it.',
								action: () => {}
							},
					...(item.restorable
						? [
								{
									label: 'Delete permanently',
									icon: 'trash-2',
									danger: true,
									tooltip: 'Free the disk on THIS machine. Peers keep their own copies.',
									action: () => {
										void purgeDeletedItem(item.binKey ?? item.hash);
										showToast(item.name + ' removed from this device');
									}
								}
							]
						: []),
					{
						label: 'Deleted by ' + (who || 'someone') + ' · ' + new Date(item.createdAt).toLocaleString(),
						action: () => {}
					},
					// ...and WHERE it was, which in plain layout is the only thing on screen that
					// says it at all. Omitted at the library root: "Location: " with nothing after
					// it reads as missing data rather than as the root.
					...(item.location ? [{ label: 'Location: ' + item.location, action: () => {} }] : [])
				]
			};
			return;
		}
		// 56 C10: a chat IS scene data with its own small CRUD (rename / delete / the publish switch) —
		// the store's, never a library record's
		if (item.sceneEntry && item.kind === 'tpchat' && item.chatId) {
			const chat = $tpchats[item.chatId];
			menu = {
				x: e.clientX,
				y: e.clientY,
				items: [
					{ label: 'Open in AI assistant', icon: 'message-square', action: () => openChat(item.chatId) },
					{
						label: 'Rename',
						icon: 'pencil',
						action: () => {
							settlePendingEdit();
							editing = { mode: 'rename-chat', itemId: item.id, chatId: item.chatId, value: chat?.title ?? item.name.replace(/\.tpchat$/i, '') };
						}
					},
					{
						label: 'Include when publishing',
						icon: chat?.include ? 'check' : 'eye-off',
						tooltip: 'Off (the default): this chat stays out of downloads, Publish, game exports and .tp files. Its pictures and notes are private. On: it travels with the scene.',
						action: () => setChatInclude(item.chatId, !chat?.include)
					},
					{ label: 'Download as Markdown', icon: 'file-text', action: () => downloadChatMarkdown(item.chatId) },
					{ label: 'Download (.tpchat)', icon: 'download', action: () => downloadTpchat(item.chatId) },
					{ label: 'Delete chat', icon: 'trash-2', danger: true, action: () => confirmDeleteChat(item) }
				]
			};
			return;
		}
		// 56 C8: a kept picture's card — its file lives in Library ▸ References
		if (item.sceneEntry && item.refEntry) {
			menu = {
				x: e.clientX,
				y: e.clientY,
				items: [
					...(item.itemId
						? [
								{
									label: 'Show in References',
									icon: 'folder-open',
									action: () => {
										const backing = $explorerItems.find((i) => i.id === item.itemId);
										if (backing) void revealItem(backing);
									}
								}
							]
						: []),
					{
						label: 'Remove from the scene’s references',
						icon: 'x',
						tooltip: 'The picture stays in Library ▸ References; the scene just stops listing (and bundling) it',
						action: () => forgetReference(item.hash)
					}
				]
			};
			return;
		}
		if (item.sceneEntry) return; // the Scene manifest IS a derived view — no CRUD
		// P2a: so is a project scene we do not hold — there is no record to rename or
		// delete here, only a scene to open. One entry, and it says what it will do.
		// R22-R1: a shared file whose bytes are not on this device. Same reasoning as the
		// project scene below — there is no record to rename or delete, only bytes to
		// fetch — and the two are kept apart because a scene's one entry TRAVELS there
		// while this one only downloads.
		if (item.remoteItem) {
			const who = ownerLabel(item);
			menu = {
				x: e.clientX,
				y: e.clientY,
				items: [
					{
						label: 'Download from peers',
						icon: 'download',
						tooltip:
							'Shared' +
							(who ? ' by ' + who : '') +
							'. The bytes are not here yet. This asks the mesh for them.',
						action: () => {
							if (pullSharedItem(item.hash)) showToast('Fetching ' + item.name + ' from peers…');
						}
					},
					...(canUnshare(item)
						? [
								{
									label: 'Unshare',
									icon: 'eye-off',
									tooltip:
										'Take it out of the project. You do not hold this file, so there is nothing here to lose.',
									action: () => {
										unshareHash(item.rowKey ?? item.hash);
										showToast(item.name + ' is no longer shared');
									}
								}
							]
						: []),
					{ label: 'Properties', icon: 'info', action: () => showProperties({ kind: 'item', item }) }
				]
			};
			return;
		}
		if (item.remoteScene) {
			menu = {
				x: e.clientX,
				y: e.clientY,
				items: [
					{
						label: 'Open here (downloads it)',
						icon: 'download',
						tooltip: 'This project scene is not on this device yet. Opening it fetches it from a peer',
						action: () => void openSceneItem(item)
					},
					// R4: the peers standing there are the reason to fetch it
					...joinEntries(item)
				]
			};
			return;
		}
		menu = {
			x: e.clientX,
			y: e.clientY,
			items: [
				// 21-F4: a scene loads LOCALLY from here (authoring convenience) — the
				// travel NODE is how a game moves everyone together
				...(item.kind === 'scene'
					? [
							{
								label: 'Open here (this screen)',
								icon: 'external-link',
								tooltip: 'Load this scene locally. Use a Travel node to move every player together',
								// 21-I4: the same fix as `openSceneItem` — the FILE name is not
								// the scene name, and `currentLevel.name` is the manifest key.
								// REPORTED: this called travelToLevel DIRECTLY, so the menu route skipped
								// the unsaved-changes guard the double-click route has - the one action in
								// this grid that can destroy work was reachable two ways and guarded one.
								action: () => void openSceneItem(item)
							},
							{
								// 21-G7: the scene's past. It lives in the file PROPERTIES (that is where a
								// file's facts are), so this entry is a signpost to it rather than a second
								// place the history could drift into.
								label: 'Version history',
								icon: 'history',
								tooltip: 'Earlier versions of this scene: restore, pin or free their bytes',
								action: () => showProperties({ kind: 'item', item }, 'history')
							},
							// R4: one Join per peer standing in this scene
							...joinEntries(item),
							// R5: a PROJECT scene renames as a scene (files follow); a loose file keeps plain Rename
							...renameSceneEntry(item)
						]
					: []),
				// 24-C1: a copy is a new RECORD with the same bytes; Copy/Cut go to the in-app
				// clipboard (a page cannot put a file on the OS clipboard — text kinds keep
				// "Copy contents" below for that)
				// 24-C3: a SCENE duplicates too — as a new scene under a name you type, because
				// the name is inside the file and is the project's key for it
				{
					label: 'Duplicate',
					icon: 'copy',
					hint: 'Ctrl+D',
					disabled: !!item.packEntry,
					tooltip: item.packEntry
						? 'Packs are read-only bundles'
						: item.kind === 'scene'
							? 'A copy of this scene under a new name: its own file, its own version history'
							: 'A second copy beside this one: same bytes, its own record',
					action: () =>
						item.kind === 'scene'
							? startDuplicateScene(item)
							: void duplicateItem(item.id).then((made: any) => made && setSel([made.id]))
				},
				...(!item.packEntry
					? [
							{
								label: 'Copy',
								icon: 'clipboard-copy',
								hint: 'Ctrl+C',
								tooltip: 'Then paste into another folder',
								action: () => {
									setClipboard([{ id: item.id, kind: 'item' }], 'copy', activeLibraryFolder());
									showToast('Copied ' + item.name + '. Paste into a folder');
								}
							},
							{
								label: 'Cut',
								icon: 'scissors',
								hint: 'Ctrl+X',
								tooltip: 'Then paste into another folder to move it',
								action: () => {
									setClipboard([{ id: item.id, kind: 'item' }], 'cut', activeLibraryFolder());
									showToast('Cut ' + item.name + '. Paste into a folder to move it');
								}
							}
						]
					: []),
				...(item.kind === 'text' && /\.js$/i.test(item.name) && !item.packEntry
					? [
							{
								label: 'Open in code editor',
								icon: 'file-code',
								tooltip: 'Edit this script in a code workspace tab; saving reloads every node that runs it',
								action: () => import('$lib/codeWorkspace').then((m) => m.openCode({ source: 'script', ref: { itemId: item.id, hash: item.hash } }))
							}
						]
					: []),
				// 50 Y2: a text document's editor is the Code tab, shared with everyone who opens it
				...(item.kind === 'text' && !/\.js$/i.test(item.name) && !item.packEntry
					? [
							{
								label: 'Edit in the Code tab',
								icon: 'square-pen',
								tooltip: 'Edit this text in a Code tab. People who open it type with you; Ctrl+S saves the file',
								action: () => import('$lib/codeWorkspace').then((m) => m.openCode({ source: 'text', ref: { itemId: item.id, hash: item.hash } }))
							}
						]
					: []),
				// 40-image (F13): an image in YOUR library opens in the Image editor (crop, rotate,
				// resize, adjust, versions). A pack item is a reference to bytes on a CDN, so it
				// has nothing to save into — copy it into the Library first.
				// roadmap 73 AI1: the picture as the start of a generated model
				// 73 AI4: always listed for your own pictures; with no provider (or one that cannot start from a
				// picture) the press says what is missing and opens its row in Tools & connections
				...(item.kind === 'image' && !item.packEntry && !item.dataUrl
					? [
							{
								label: 'Make a 3D model…',
								icon: 'sparkles',
								tooltip: meshGenReady()
									? meshTakesImage(activeMeshConfig())
										? 'Generate a 3D model from this picture with your mesh provider'
										: 'Your mesh provider can’t start from a picture: use Meshy, or a ComfyUI workflow with {{IMAGE}}'
									: featureStatus('generateMesh').message,
								action: () => {
									if (explainMissing('generateMesh')) return;
									if (!meshTakesImage(activeMeshConfig())) {
										showToast('Your mesh provider can’t start from a picture: use Meshy, or a ComfyUI workflow with {{IMAGE}} in a LoadImage node');
										openToolRow('mesh');
										return;
									}
									meshGenModalOpen.set({ imageItemId: item.id });
								}
							}
						]
					: []),
				...(item.kind === 'image' && !item.packEntry && !item.dataUrl
					? [
							{
								label: 'Edit image…',
								icon: 'square-pen',
								tooltip: 'Crop, rotate, resize and adjust it; saving updates every texture made from it',
								action: () => import('$lib/image/imageEditor').then((m) => m.openImageEditor(item.id))
							}
						]
					: []),
				...(item.kind === 'text'
					? [
							{
								label: 'Copy contents',
								icon: 'copy',
								tooltip: 'Copy the file text to the clipboard (96)',
								action: async () => {
									const blob = await itemBlob(item.id);
									if (blob) navigator.clipboard?.writeText(await blob.text());
								}
							}
						]
					: []),
				// 21-G1: get the bytes back OUT. Offered for every library kind, not just
				// scenes — the library already holds the only copy of an imported model or
				// a painted texture, and the code is identical whatever the kind, so
				// restricting it would be a decision with nothing behind it. A PACK-view
				// entry is excluded: a default pack's card is a remote URL with no stored
				// blob (its library copy, which does have one, offers this normally).
				...(item.packEntry
					? []
					: [
							// who it came from, right above the way out
							...(fromLabel(item)
								? [{ label: 'Shared here by ' + fromLabel(item), icon: 'users', disabled: true, tooltip: fromTitle(item) }]
								: []),
							{
								label: item.kind === 'scene' ? 'Download (.tpscene)' : 'Download',
								icon: 'download',
								tooltip: keptText(item)
									? 'Save this file to your computer. It is kept as text, so it is saved with .txt added.'
									: 'Save this file to your computer',
								action: () => downloadItem(item)
							}
						]),
				// 21-I5 REVISED / user: the scene's PAST, as files, used to be a menu row here.
				// It moved INTO the Version history panel: its subject IS that history, the row
				// sat one line under Download and read as a second Download, and the panel is
				// where the version count it acts on is already shown.
				// R22-R2: SHARE / UNSHARE, the objectPermissions vocabulary one domain over.
				// A file a PEER shares gets neither: we are not its writer, and an Unshare that
				// silently did nothing would be worse than no entry at all.
				// R22 round 2 (locked answer): ANYONE may unshare — a project's library belongs
				// to the project, not to whoever happened to press the button first. The old
				// owner-only rule survives as a setting, so this asks `canUnshare` rather than
				// testing ownership itself. When it refuses, the row still NAMES the owner,
				// because "you cannot" is only useful with "they can".
				...(shareOf(item) === 'peer'
					? [
							canUnshare(item)
								? {
										label: 'Unshare',
										icon: 'eye-off',
										tooltip:
											'Take it out of the project for everyone. Owner: ' +
											(ownerLabel(item) || 'unknown') +
											'. Nobody loses the copy they already have.',
										action: () => {
											unshareItem(item.id);
											showToast(item.name + ' is no longer shared');
										}
									}
								: {
										label: 'Owner: ' + (ownerLabel(item) || 'a peer'),
										icon: 'users',
										tooltip:
											'Settings has this project set so only the owner may unshare. Your copy stays either way.',
										action: () => {}
									}
						]
					: [
							shareOf(item) === 'mine'
								? {
										label: 'Unshare',
										icon: 'eye-off',
										tooltip:
											'Stop offering this to peers. Copies they already downloaded stay theirs.',
										action: () => {
											unshareItem(item.id);
											showToast(item.name + ' is no longer shared');
										}
									}
								: {
										label: 'Share with peers',
										icon: 'share-2',
										tooltip: 'Let peers in this session see and download this file',
										action: () => {
											shareItem(item.id);
											showToast('Sharing ' + item.name + ' with peers');
										}
									}
						]),
				{ label: 'Properties', icon: 'info', action: () => showProperties({ kind: 'item', item }) },
				{
					label: 'Rename',
					icon: 'pencil',
					action: () => startRenameItem(item)
				},
				// R22 round 4: deleting a SHARED file removes it from the project for everyone,
				// and every peer's copy goes to their recycle bin rather than being destroyed.
				// A LOCAL file keeps the plain delete — there is nobody else to tell.
				// 39 P5: a PACK item is not ours to delete — what this device holds of it is a
				// download, so its Delete frees that (and the item stays in the pack).
				item.packEntry && item.glbUrl
					? packCacheEntry(item)
					: isShared(item)
					? {
							label: 'Delete for everyone',
							icon: 'trash-2',
							danger: true,
							tooltip:
								'Removes it from the project. Every copy moves to Deleted files, where it can be restored.',
							action: () => {
								deleteSharedItem(item.id);
								showToast(item.name + ' deleted for everyone. Restore it from Deleted files');
							}
						}
					: {
							label: 'Delete',
							icon: 'trash-2',
							danger: true,
							tooltip: 'Moves it to Deleted, where you can restore it',
							action: () => void deleteLocalItem(item)
						}
			]
		};
	}

	/** 39 P5: the pack item's "Delete cache" row — the download's size, or why there is none */
	function packCacheEntry(item: any) {
		const urls = packItemUrls(item);
		const bytes = cachedBytesOf(urls, $packCacheIndex);
		const held = $packCacheIndex.has(item.glbUrl);
		return {
			label: held ? 'Delete cache (' + bytesLabel(bytes) + ')' : 'Delete cache',
			icon: 'trash-2',
			danger: held,
			disabled: !held,
			tooltip: held
				? 'Frees this download on this device. The item stays in the pack and downloads again when it is placed.'
				: 'Not downloaded on this device. Nothing to free',
			action: async () => {
				const freed = await deletePackCache(urls);
				showToast('Freed ' + bytesLabel(freed) + ' — ' + (item.label || item.name) + ' stays in the pack');
			}
		};
	}

	// right-click on the grid background = new folder HERE (106.7)
	/**
	 * R22-R7. Kinds come from what the library ACTUALLY HOLDS rather than from the full
	 * EXTENSIONS table: a filter offering `Audio` in a project with no sounds in it is a
	 * row that can only ever produce an empty grid.
	 */
	/**
	 * R22 round 7 (user) — DELETING MY OWN FILE GOES TO THE BIN TOO. Round 11 moved the
	 * question out of the app-wide modal and into the Explorer's own strip; see
	 * `askInExplorer` for why. `deleteWithoutConfirm` still skips it.
	 */
	function deleteLocalItem(item: any) {
		const run = () => {
			binLocalItem(item);
			showToast(item.name + ' moved to Deleted');
		};
		if ($deleteWithoutConfirm) return run();
		askInExplorer({
			title: 'Delete \u201c' + item.name + '\u201d?',
			detail:
				'It moves to Deleted, where you can restore it or free the disk. Nobody else has this file, so nobody else is affected.',
			confirmLabel: 'Delete',
			run
		});
	}

	/** ...and a PREFAB, which is local by nature and was simply gone before. */
	function deletePrefabToBin(prefab: any) {
		const run = () => {
			binPrefab(prefab);
			showToast((prefab.name ?? 'Prefab') + ' moved to the Deleted log');
		};
		if ($deleteWithoutConfirm) return run();
		askInExplorer({
			title: 'Delete prefab \u201c' + (prefab?.name ?? '') + '\u201d?',
			// R22 round 9: it says "a record of it" because that is all that survives. A
			// prefab has no hidden shelf — `removePrefab` drops the record and
			// `canRestoreDeleted` asks the two ITEM shelves, so a binned prefab can never be
			// restored and the old wording promised exactly the button the bin then refuses
			// to offer. See the round-9 report: making it true needs a prefab shelf.
			detail:
				'The prefab is removed. A record of it stays in the Deleted log, but a prefab cannot be restored from there yet.',
			confirmLabel: 'Delete',
			run
		});
	}

	/**
	 * R22 round 7: emptying the bin is destructive and LOCAL, so it asks and says which of
	 * those two it is — peers keep their own copies either way.
	 *
	 * It asks EVEN WITH `deleteWithoutConfirm` on, and that is deliberate: the setting is
	 * about a DELETE, which the bin makes reversible, and this is the one act in the
	 * Explorer that takes the bytes for good.
	 */
	function emptyBin() {
		const n = deletedLog($projectManifest).length;
		if (!n) return;
		askInExplorer({
			title: 'Empty Deleted?',
			detail:
				'Reclaims the disk for ' +
				plural(n, 'deleted file') +
				' and clears the record. This machine only: every peer keeps its own bin, and nothing already restored is affected.',
			confirmLabel: 'Empty',
			run: () =>
				void emptyDeletedLog().then((gone) =>
					showToast('Emptied ' + plural(gone, 'file') + ' from Deleted')
				)
		});
	}

	/** R22 round 36 (user): forget the cleaned-up records only — see `clearDeletedRecords`. */
	function clearLog() {
		const n = spentCount;
		if (!n) return;
		askInExplorer({
			title: 'Clear the log?',
			detail:
				'Forgets ' +
				plural(n, 'cleaned-up record') +
				': deletions whose bytes are already gone from this device. Files still in Deleted stay restorable, and peers keep their own record.',
			confirmLabel: 'Clear',
			run: () => {
				const gone = clearDeletedRecords();
				showToast('Cleared ' + plural(gone, 'record') + ' from the log');
			}
		});
	}

	/**
	 * R22 round 9: the VIEW controls the bin owns, shared by its tree row and its own
	 * background menu. Group-by is a `checked` PAIR rather than one toggle, because "off"
	 * is a choice here and a lone checked row leaves you guessing what unchecking gives
	 * you; sort-by-date is offered as the two directions for the same reason.
	 *
	 * R22 round 36 puts LAYOUT at the top and folds in what used to be the second half of
	 * the Bin|Log tabs. Both were asked for as menu entries — "maybe as tab or a checkbox to
	 * toggle log view" — and a checked entry is the shape that survives the breadcrumb being
	 * hideable: the icon toggle beside the crumbs is the fast way, this is the way that is
	 * always there. ONE list for the tree row, the background and the bin's own menus, so
	 * the three surfaces cannot drift.
	 */
	function deletedViewItems() {
		const sort = $explorerSort['deleted'] ?? { key: 'deletedAt', dir: -1 };
		const byDate = sort.key === 'deletedAt';
		const n = binCount;
		return [
			// R22 round 36 (user): ONE section, TWO TOGGLES, and the layout pair became one of
			// them. The checked PAIR was the round-9 group-by reasoning applied where it does
			// not hold: "off" is not a choice here, it is the DEFAULT — the bin is a tree,
			// and a flat list is the departure from it. A pair also read as two competing
			// modes beside a lone flag, when both rows are the same kind of thing: a switch
			// on how this one view is drawn.
			{ section: 'View' },
			{
				label: 'Plain list without folders',
				checked: $explorerBinLayout === 'plain',
				tooltip: 'Every deleted file in one flat list, with a Location column saying where it was',
				action: () => explorerBinLayout.set($explorerBinLayout === 'plain' ? 'tree' : 'plain')
			},
			{
				label: 'Show cleaned-up files',
				checked: $explorerBinShowSpent,
				// disabled WITH the reason rather than hidden — the Watch-and-say-why convention.
				// With the log off there is no record to show, and that is a setting, not a state.
				disabled: !$deletedLogEnabled,
				tooltip: $deletedLogEnabled
					? 'Also list the deletions whose bytes are already gone from this device'
					: 'Switched off in File settings',
				action: () => explorerBinShowSpent.update((v: boolean) => !v)
			},
			{ section: 'Group' },
			{
				label: 'No grouping',
				checked: $explorerDeletedGroup === 'none',
				action: () => explorerDeletedGroup.set('none')
			},
			{
				label: 'By who deleted it',
				checked: $explorerDeletedGroup === 'deleter',
				tooltip: 'One section per person, yours first',
				action: () => explorerDeletedGroup.set('deleter')
			},
			{ section: 'Sort' },
			{
				label: 'Newest deleted first',
				checked: byDate && sort.dir === -1,
				action: () => explorerSort.update((a) => ({ ...a, deleted: { key: 'deletedAt', dir: -1 } }))
			},
			{
				label: 'Oldest deleted first',
				checked: byDate && sort.dir === 1,
				action: () => explorerSort.update((a) => ({ ...a, deleted: { key: 'deletedAt', dir: 1 } }))
			},
			{
				label: 'By name',
				checked: sort.key === 'name',
				action: () => explorerSort.update((a) => ({ ...a, deleted: { key: 'name', dir: 1 } }))
			},
			...(n || (logCount && $explorerBinShowSpent) ? [{ section: 'Disk' }] : []),
			...(n
				? [
						{
							label: 'Empty Deleted (' + n + ')',
							danger: true,
							icon: 'trash-2',
							tooltip:
								'Reclaim the disk on THIS machine and clear the record. Peers keep their own bins.',
							action: () => void emptyBin()
						}
					]
				: []),
			// the record's own act, offered only where the record is on screen: clearing a log
			// you cannot see is the kind of destructive surprise a bin exists to avoid.
			// R22 round 36 (user): it clears the LOG — the cleaned-up records — and leaves every
			// file still in Deleted restorable. It used to run `emptyBin`, which took the bytes
			// too; that act keeps the "Empty Deleted" name above, where the word says so.
			...(spentCount && $explorerBinShowSpent
				? [
						{
							label: 'Clear the log (' + spentCount + ')',
							danger: true,
							icon: 'trash-2',
							tooltip:
								'Forgets the deletions whose bytes are already gone from this device. Files still in Deleted stay restorable; peers keep their own record.',
							action: () => void clearLog()
						}
					]
				: [])
		];
	}

	/**
	 * R22 round 36: a FOLDER NODE in the bin. No rename, no share, no drag and no drop — it
	 * is a record of a place, not a place, which is why every one of those would address a
	 * folder id the library no longer has.
	 *
	 * `Delete permanently` appears only when something under the node is HELD here: a purge
	 * reclaims BYTES, and offering it over a subtree whose bytes are already gone is the
	 * gesture-that-cannot-work the bin's own rule forbids. A GHOST still offers Restore —
	 * it restores what is under it, which is the only thing there was to restore.
	 */
	function deletedFolderMenu(e: MouseEvent, node: any) {
		e.preventDefault();
		e.stopPropagation();
		const under = deletedTree.descendants(node.nodeId);
		const heldUnder = under.items.filter((r: any) => binHeld(r)).length;
		const counts =
			plural(under.folders.length, 'folder') + ' and ' + plural(under.items.length, 'file');
		const who = node.row ? ownerLabel({ owner: node.row.by ?? null }) : '';
		menu = {
			x: e.clientX,
			y: e.clientY,
			items: [
				{ label: 'Open', icon: 'folder', action: () => openFolder('deleted:' + node.nodeId) },
				{
					label: 'Restore folder (' + counts + ')',
					icon: 'rotate-ccw',
					tooltip:
						'Puts back the folder and everything in it that this machine still holds, where it was',
					action: () => {
						const back = restoreDeletedFolder(node.nodeId);
						showToast(
							'Restored ' + node.name + ' — ' + plural(back.files, 'file') + ' put back'
						);
					}
				},
				...(heldUnder
					? [
							{
								label: 'Delete permanently (' + heldUnder + ')',
								icon: 'trash-2',
								danger: true,
								tooltip:
									'Free the disk on THIS machine for everything inside. Peers keep their own copies.',
								action: () => {
									void purgeDeletedFolder(node.nodeId).then((gone: number) =>
										showToast('Freed ' + plural(gone, 'file') + ' from this device')
									);
								}
							}
						]
					: []),
				{
					label: node.ghost
						? 'Still in Library: holds deleted files'
						: 'Deleted by ' +
							(who || 'someone') +
							' · ' +
							new Date(Number(node.row?.at) || 0).toLocaleString(),
					action: () => {}
				}
			]
		};
	}

	/** the Deleted tree row's own menu */
	function deletedRowMenu(e: MouseEvent) {
		e.preventDefault();
		menu = {
			x: e.clientX,
			y: e.clientY,
			items: [{ label: 'Open', action: () => openFolder('deleted') }, ...deletedViewItems()]
		};
	}

	function filterMenu(e: MouseEvent) {
		e.preventDefault();
		e.stopPropagation();
		// R22 round 2 (user): EVERY category, not only the ones the library happens to hold.
		// The first version listed present kinds on the reasoning that an absent one can only
		// produce an empty grid — but a filter is also how you learn what the app sorts files
		// INTO, and three of the six were missing from a fresh library, which reads as a bug
		// rather than as a tidy-up. Fixed order, so the menu does not reshuffle as files land.
		const kinds = FILTER_KINDS;
		const toggleKind = (k: string) => {
			const next = new Set(kindFilter);
			if (next.has(k)) next.delete(k);
			else next.add(k);
			// REPLACE the Set — an in-place mutation gives svelte no signal (the documented
			// rule this component already follows for `selectedIds`)
			kindFilter = next;
		};
		const items: any[] = kinds.map((k) => ({
			label: KIND_LABELS[k] ?? k,
			checked: kindFilter.has(k),
			action: () => toggleKind(k)
		}));
		// two axes answering two different questions, so they get a divider: ContextMenu's
		// own `section` label, which is what the rest of the app uses for exactly this
		items.unshift({ section: 'Type' });
		items.push({ section: 'Visibility' });
		items.push({
			label: 'Local only',
			checked: localOnly,
			icon: 'eye-off',
			tooltip: 'Show only the files nobody else can see yet, folders included',
			action: () => (localOnly = !localOnly)
		});
		// 39 P5: inside the Packs, which items are already on this device
		if (typeof $activeFolder === 'string' && ($activeFolder === 'packs' || $activeFolder.startsWith('pack:'))) {
			items.push({ section: 'Packs' });
			items.push({
				label: 'Downloaded',
				checked: downloadedOnly,
				icon: 'circle-check',
				tooltip: 'Show only the pack items this device has already downloaded',
				action: () => (downloadedOnly = !downloadedOnly)
			});
		}
		if (filtering)
			items.push({
				label: 'Clear filters',
				action: () => {
					kindFilter = new Set();
					localOnly = false;
					downloadedOnly = false;
				}
			});
		menu = { x: e.clientX, y: e.clientY, items };
	}

	function gridMenu(e: MouseEvent) {
		if ((e.target as HTMLElement)?.closest('.explorer-card, .explorer-folder-card')) return;
		// P3: inside a MOUNT the background menu is about the mount. New folder / Save scene
		// / Export project all act on the open project, which is exactly what a mount must
		// not touch — so they stay out and the three mount verbs take their place.
		// 56 C13: inside a session volume the background menu is about the session
		if (volScope && inSessionVol) {
			e.preventDefault();
			const vol: any = volume;
			menu = {
				x: e.clientX,
				y: e.clientY,
				items: [
					{ section: vol?.name ?? 'Session' },
					{
						label: 'Save on host',
						icon: 'save',
						disabled: vol?.role === 'viewer',
						tooltip:
							vol?.role === 'viewer'
								? "You're view-only in this session. Copy to my library instead"
								: 'Save the session scene into ' + (vol?.host ?? 'the host') + "'s library",
						action: () => void sessionRuntime().then((m) => m.saveOnHost(vol.id))
					}
				]
			};
			return;
		}
		if (volScope) {
			e.preventDefault();
			const vol = volume;
			menu = {
				x: e.clientX,
				y: e.clientY,
				items: [
					{
						label: 'New folder',
						icon: 'folder-plus',
						tooltip: 'Inside this mounted project: buffered until you press Save',
						action: () => startCreate($activeFolder ?? null, true)
					},
					// 81 X1: buffered like a drop into the mount
					...(canAddFilesAt($activeFolder ?? null) ? [addFilesItem($activeFolder ?? null)] : []),
					{ section: vol?.name ?? 'Mounted project' },
					{
						label: 'Refresh',
						icon: 'refresh-cw',
						tooltip: vol?.dirty
							? 'Re-read this project from disk. YOUR UNSAVED EDITS HERE ARE DISCARDED'
							: 'Re-read this project from disk',
						action: () => void refreshVolume(volScope.volumeId)
					},
					...(vol?.dirty
						? [
								{
									label: 'Save changes',
									icon: 'save',
									tooltip: 'Write these files back into the saved project',
									action: () => void saveVolume(volScope.volumeId)
								}
							]
						: []),
					{
						label: 'Unmount',
						icon: 'x',
						danger: !!vol?.dirty,
						tooltip: 'Stop showing this project here. The saved project is not deleted.',
						action: () => vol && doUnmount(vol)
					}
				]
			};
			return;
		}
		// R22 round 7: the bin is not a folder you put things in, so New folder / Save scene
		// are meaningless here. What IS meaningful is how it is READ and what it can empty.
		//
		// R22 round 36: ONE branch for the whole bin — root and node alike — and one item
		// list, because the layout / spent / group / sort choices mean the same thing wherever
		// you are standing in it. They are offered over an EMPTY bin too: "how do I read this"
		// is the question you have when the view surprises you, and the old
		// "The bin is empty" dead end was the one state in which it could not be answered.
		if (binScope.inBin) {
			e.preventDefault();
			// R22 round 9: group and sort belong HERE as well as on the tree row — this is the
			// surface you are looking at when you decide you want them
			menu = { x: e.clientX, y: e.clientY, items: deletedViewItems() };
			return;
		}
		const inPacks =
			$activeFolder === 'packs' || (typeof $activeFolder === 'string' && $activeFolder.startsWith('pack:'));
		const inPrefabs = !inPacks && $activeFolder === 'prefabs';
		// 21-I3: the Prefabs view gets its OWN small menu. It used to fall into the same
		// early return as the derived Scene view — but a prefab library is not a derived
		// view: prefabs are stored things you CREATE, and the one surface that owns them
		// offered no way to make one. The New-folder / scene / project entries below stay
		// out, because none of them means anything in a virtual folder.
		if (!inPacks && !inPrefabs && typeof $activeFolder === 'string' && $activeFolder.startsWith('scene')) return;
		e.preventDefault();
		if (inPrefabs) {
			menu = {
				x: e.clientX,
				y: e.clientY,
				items: [
					{
						label: 'Create from selection',
						icon: 'boxes',
						tooltip: 'Save the objects selected in the scene as a new prefab',
						action: () => void createPrefabFromSelection()
					},
					{
						label: 'New folder',
						icon: 'folder-plus',
						tooltip: 'A folder for prefabs, here',
						action: () => startNewPrefabFolder()
					}
				]
			};
			return;
		}
		menu = {
			x: e.clientX,
			y: e.clientY,
			// P6: the Packs view adds pack-import affordances instead of New folder
			items: inPacks
				? [
						{
							label: '＋ Create pack…',
							icon: 'package-open',
							tooltip: 'An empty pack of your own: drag files from the Library into it',
							action: startPackName
						},
						{ label: '＋ Import pack (.zip)', icon: 'package', action: () => packZipInput?.click() },
						{ label: 'Load pack from URL', icon: 'globe', action: loadPackFromUrl }
					]
				: [
						// 24-C1: what the clipboard holds lands in THIS folder
						{
							label: clipboardLabel($explorerClipboard),
							icon: 'clipboard-paste',
							hint: 'Ctrl+V',
							disabled: !$explorerClipboard?.entries.length,
							tooltip: $explorerClipboard?.entries.length
								? ($explorerClipboard.mode === 'cut' ? 'Move' : 'Copy') + ' into this folder'
								: 'Copy or cut something first (Ctrl+C / Ctrl+X on a card)',
							action: () => void pasteClipboard()
						},
						{ label: 'New folder', icon: 'folder-plus', action: () => startCreate($activeFolder ?? null, true) },
						// 81 X1: the phone / Quest way in (no drag and drop there), and a text file from a template
						...(canAddFilesAt($activeFolder ?? null) ? [addFilesItem($activeFolder ?? null), newFileItem(activeLibraryFolder())] : []),
						// 21-F4: a saved scene is an ordinary content-hashed .tpscene item —
						// a Travel node loads it by hash. 21-G1: the `Scenes` folder is only
						// where a save LANDS; discovery is BY KIND, so that folder can be
						// renamed, moved or deleted without stranding a single scene.
						{
							label: 'Save scene…',
							icon: 'save',
							tooltip: 'Save this scene as a .tpscene asset a Travel node can load',
							// 21-G10 fork 14: the name is typed INLINE (commitEdit lands it in
							// the active folder — the G9 half of this union)
							action: () => startSceneName('save-scene')
						},
						{
							label: 'New scene…',
							icon: 'file-plus',
							tooltip: 'An EMPTY scene asset: it captures nothing from what is open',
							action: () => startSceneName('new-scene')
						},
						// 21-G3: the whole project as ONE file. Offered only once there IS
						// something to export — an entry that can only produce nothing is
						// worse than no entry.
						// 21-G8: OPENING one (replace everything) rides the Sidebar's Load;
						// this menu's import MERGES the file in as a folder (fork 12).
						// 21-H1: the same widened gate `downloadProject` now uses — fork 11
						// made a .tp the WHOLE Explorer, so a library of models with no scene
						// in it is a real project. Only a genuinely empty one hides this.
						// 21-I4 (locked answer 3): the background menu means WHERE YOU ARE.
						// At the library root that is the project; INSIDE a folder it is that
						// folder, and offering "Export project" there would hand the user a
						// file of everything they are not looking at.
						...($activeFolder
							? [
									{
										label: 'Export folder as .tp',
										icon: 'arrow-down-to-line',
										tooltip:
											'This folder and everything under it as a project file: its scenes, their version history and the assets they use',
										action: () => downloadProject({ folderId: $activeFolder })
									}
								]
							: manifestInUse() || $explorerItems.length > 0 || $explorerFolders.length > 0
								? [
										{
											label: 'Export project (.tp)',
											icon: 'arrow-down-to-line',
											tooltip:
												'The project manifest, every scene version still stored here, and the assets it uses, as one file',
											action: () => downloadProject()
										}
									]
								: []),
						{
							label: 'Import project as folder (.tp)…',
							icon: 'folder-input',
							tooltip:
								'Adds a .tp file’s contents to your library as one folder. Nothing opens, your project stays',
							action: () => tpImportInput?.click()
						},
						// R22 round 13 P2: the SECOND way into the storage breakdown. The header
						// chip is the first and it is hidden below 700px, so this row is what keeps
						// the action reachable on a phone - the same function, not a second one.
						{ section: 'Disk' },
						{
							label: 'Storage used…',
							icon: 'hard-drive',
							tooltip:
								'What is using this device’s storage, and what can be cleaned up',
							action: openStorageModal
						}
					]
		};
	}
	// P6: load a pack from a .zip URL (or a GitHub repo link -> codeload .zip). Remote
	// manifest.json / jsDelivr repos are the PACKS_BASE path (later). CORS-gated.
	async function loadPackFromUrl() {
		const url = prompt('Pack URL (a .zip, or a GitHub repo link):');
		if (!url) return;
		let fetchUrl = url.trim();
		const gh = fetchUrl.match(/^https?:\/\/github\.com\/([^/]+)\/([^/?#]+)\/?$/);
		if (gh) fetchUrl = `https://codeload.github.com/${gh[1]}/${gh[2].replace(/\.git$/, '')}/zip/refs/heads/main`;
		try {
			const res = await fetch(fetchUrl);
			if (!res.ok) return showToast(`Could not fetch that URL (HTTP ${res.status})`);
			const isZip = /\.zip($|\?)/i.test(fetchUrl) || !!gh || (res.headers.get('content-type') || '').includes('zip');
			if (!isZip) return showToast('Only .zip / GitHub-repo pack URLs are supported for now');
			const pack = await importPackZip(new File([await res.blob()], (fetchUrl.split('/').pop() || 'pack') + '.zip'));
			packsExpanded = true;
			openFolder('pack:' + pack.name);
			showToast(`Loaded pack "${pack.title}"`);
		} catch {
			showToast('Could not load the pack (network / CORS, try a direct .zip URL)');
		}
	}

	function onDrop(e: DragEvent) {
		dropActive = false;
		// internal payloads are handled by the row/card targets
		if (canAccept(e)) return;
		e.preventDefault();
		const files = e.dataTransfer?.files;
		if (!files?.length) return;
		routeIncomingFiles(files, $activeFolder);
	}

	/**
	 * 81 X1: THE ONE ROUTER for files arriving from the device — a drop on the Explorer and
	 * "Add files…" (the file picker phones and the Quest browser need: they have no drag and
	 * drop) both land here, so a picked file goes exactly where the same file dropped there
	 * would. `folder` is an `activeFolder`-style key: a library folder id, null (the root), a
	 * mount key, `packs`/`pack:<name>`, a scene view.
	 */
	function routeIncomingFiles(files: FileList | File[], folder: string | null) {
		// P3b: files dropped straight into a mount are a BUFFERED import — the same act as
		// copying one in from the library, so it goes through the same store and the same
		// Save. Nothing about the live library is touched on the way.
		const intoVol = volumeOf(folder);
		if (intoVol && sessionReadOnly(intoVol.volumeId)) return;
		if (intoVol) {
			void importIntoVolume(files, intoVol);
			return;
		}
		// B1.1: the Packs view accepts ONLY pack .zip files — anything else would
		// import with a bogus folderId and orphan (invisible). Mirror the Import path.
		if (folder === 'packs' || (typeof folder === 'string' && folder.startsWith('pack:'))) {
			const zip = Array.from(files).find((f) => f.name.toLowerCase().endsWith('.zip'));
			if (zip) importPackZipFile(zip);
			else showToast('Only pack .zip files can be dropped into Packs');
			return;
		}
		// the derived Scene view is read-only — don't orphan a drop here
		if (typeof folder === 'string' && folder.startsWith('scene')) {
			showToast('This view is read-only. Drop files into a Library folder');
			return;
		}
		// 21-G8 fork 12: a dropped .tp is an IMPORT — it merges in as a folder named
		// after the project and never opens anything (the Sidebar's Load is the OPEN
		// path). Everything else takes the ordinary item import, .tpscene included —
		// a scene file is an ordinary kind-'scene' item in the active folder.
		const rest: File[] = [];
		for (const f of Array.from(files)) {
			if (f.name.toLowerCase().endsWith('.tp')) void importTpAsFolder(f);
			else rest.push(f);
		}
		// loose-scenes fix (bug 2a): a DROP is a person importing, so bytes we already
		// hold get the visible treatment — the setting decides ask / skip / copy. Every
		// other importFiles caller (the texture pickers, a generated mesh) leaves this
		// off and silently reuses the item it finds, which is what they want.
		if (rest.length)
			importFiles(rest, folder === 'prefabs' ? null : folder, { duplicates: 'ask' });
	}

	/**
	 * P3b: dropped files, imported into a mount's buffer. The kind and the 25 MB cap are
	 * the library's own rules read from the same module — a mount is a project's library,
	 * so a file this app would refuse there is refused here for the same reason.
	 */
	async function importIntoVolume(files: FileList | File[], scope: { volumeId: string; folderId: string | null }) {
		let added = 0;
		let skipped = 0;
		for (const file of [...files]) {
			const kind = kindOf(file.name);
			if (!kind || file.size > maxItemBytes(kind)) {
				skipped++;
				continue;
			}
			let buffer = await file.arrayBuffer();
			if (kind === 'svg') {
				// 81 X2: the library's rule holds in a mount too: an SVG enters as the sanitiser's output
				const clean = (await import('$lib/svg/svgItem.js')).cleanSvgFile(buffer);
				if (!clean.ok) {
					skipped++;
					continue;
				}
				buffer = clean.buffer;
			}
			volumeAddBytes(scope.volumeId, {
				name: file.name,
				kind,
				hash: await hashBytes(buffer),
				buffer,
				folderId: scope.folderId
			});
			added++;
		}
		if (added)
			showToast(plural(added, 'file') + ' added to the mount. Press Save to write it back');
		if (skipped)
			showToast(plural(skipped, 'file') + ' skipped (unsupported, or over the 25 MB limit)');
	}

	/** 21-G8: route a .tp file to the merge-as-folder import (never OPEN from a drop).
	 *  21-I (user): it lands WHERE THE COMMAND WAS STARTED, in a folder named after the
	 *  FILE. Both facts are read HERE — "where I am" belongs to this component, and the
	 *  filename only exists on the File the caller holds. */
	async function importTpAsFolder(file: File) {
		const { importProjectAsFolder } = await import('$lib/projectFile');
		await importProjectAsFolder(await file.arrayBuffer(), {
			fileName: file.name,
			parentId: activeLibraryFolder()
		});
	}
	// 81 X1: "Add files…" — a real file picker into `addFilesTarget`, routed like a drop
	let addFilesInput: HTMLInputElement | undefined = $state();
	let addFilesTarget: string | null = null;
	/** open the device's file picker for files that land in `target` (an activeFolder-style key) */
	function pickFiles(target: string | null) {
		addFilesTarget = target;
		if (!addFilesInput) return;
		addFilesInput.value = '';
		addFilesInput.click();
	}
	function onAddFiles(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const files = input?.files ? Array.from(input.files) : [];
		if (files.length) routeIncomingFiles(files, addFilesTarget);
		if (input) input.value = '';
	}
	/** can files be added at this key (the drop's own refusals: packs take zips, scene views and the bin are read-only) */
	function canAddFilesAt(key: string | null) {
		if (key == null) return true;
		const vol = volumeOf(key);
		// a PURE check: this runs inside menus and the empty-state template, where sessionReadOnly's
		// toast is a state write (state_unsafe_mutation) -- the drop path keeps the toasting refusal
		if (vol) return !isSessionVolumeId(vol.volumeId);
		return activeLibraryFolderOf(key) !== null;
	}
	const addFilesItem = (target: string | null) => ({
		label: 'Add files…',
		icon: 'upload',
		tooltip: 'Pick files from this device into here: the same as dropping them',
		action: () => pickFiles(target)
	});
	/** 81 X1: New file ▸ Script / Note / JSON / Text — the Code tab's own templates, into a library folder */
	function newFileItem(folderId: string | null) {
		const viewer = isViewer();
		return {
			label: 'New file',
			icon: 'file-plus',
			disabled: viewer,
			tooltip: viewer ? 'View only: files can be changed by editors' : 'A text file from a template, opened in the code editor',
			children: FILE_TEMPLATES.map((t) => ({
				label: t.label,
				icon: t.icon,
				tooltip: t.tooltip,
				action: () => void import('$lib/codeFiles.js').then((m) => m.createCodeFile({ template: t.key, folderId }))
			}))
		};
	}

	async function onImportTpFile(e: Event) {
		const input = e.currentTarget as HTMLInputElement; // capture BEFORE any await
		const file = input?.files?.[0];
		if (file) await importTpAsFolder(file);
		if (input) input.value = '';
	}

	function itemDragPayload(item: any) {
		return {
			// P3: which MOUNT this row came from, absent for a library file. The drop reads
			// it to decide between a move (within one library) and a copy (across a boundary)
			...(item.volumeId ? { volumeId: item.volumeId, hash: item.hash, size: item.size } : {}),
			id: item.id ?? null,
			kind: item.kind,
			name: item.name,
			prefabId: item.prefabId ?? null,
			url: item.glbUrl ?? null,
			// 33: a pack item's LOD files travel with the drag so the drop places the group
			...(item.lods ? { lods: item.lods } : {}),
			// 33 P2: a functional pack item's spec rides the drag to the drop
			...(item.behavior ? { behavior: item.behavior } : {}),
			// 39: the item's size travels with the drag (the ghost draws it before any download),
			// and a pack item names its pack (the placed reference records it)
			...(item.dims ? { dims: item.dims } : {}),
			...(item.glbUrl && item.packName ? { packName: item.packName } : {}),
			// 56 C10/C8: a Scene ▸ chats card drops onto the AI window as its chat; a kept picture as its file
			...(item.chatId ? { chatId: item.chatId } : {}),
			...(item.refEntry && item.itemId ? { refItemId: item.itemId } : {})
		};
	}
	/**
	 * 21-H3: the payload for a drag STARTING on `item`. A single drag keeps EXACTLY its
	 * old top-level shape and gains nothing, so `dropExplorerItem`, the Inspector's
	 * texture target and every other consumer of this payload are byte-compatible; the
	 * `items` array appears only when the dragged card is part of a multi-selection.
	 * A card OUTSIDE the selection drags alone and leaves the selection untouched — it
	 * is a drag, not a click, so it has no business changing what is picked.
	 */
	function dragPayloadFor(item: any) {
		const base = itemDragPayload(item);
		if (!selectedIds.has(item.id) || selectedIds.size < 2) return base;
		const carried = selectedEntries()
			.filter((entry: any) => entry.kind === 'item')
			.map((entry: any) => itemDragPayload(entry.item));
		// R22 round 10: the FOLDERS in the same selection travel with it, so an
		// Explorer-internal move re-files everything the user picked rather than the items
		// only. The viewport drop ignores the key, which is why this is additive.
		const folders = selectedFolderIds();
		const out: any = carried.length > 1 ? { ...base, items: carried } : { ...base };
		if (folders.length) out.folders = folders;
		return out;
	}
	/** every FOLDER id in the current multi-selection (empty unless there is a real set) */
	function selectedFolderIds(): string[] {
		if (selectedIds.size < 2) return [];
		return selectedEntries()
			.filter((entry: any) => entry.kind === 'folder')
			.map((entry: any) => entry.folder.id);
	}
	/** the payload a FOLDER card drags, carrying its selection the same way an item does */
	function folderDragPayload(folder: any) {
		const out: any = { id: folder.id };
		if (!selectedIds.has(folder.id) || selectedIds.size < 2) return out;
		const folders = selectedFolderIds();
		if (folders.length > 1) out.folders = folders;
		const items = selectedEntries()
			.filter((entry: any) => entry.kind === 'item')
			.map((entry: any) => itemDragPayload(entry.item));
		if (items.length) out.items = items;
		return out;
	}
	function onItemDragStart(e: DragEvent, item: any) {
		// 39 P1: a REAL drag of something that places as an object becomes a pointer drag — the
		// ghost, R / wheel rotation and Esc need input a native drag never delivers. Every HTML5
		// target the card used to reach still gets it (placeDrag bridges it); a synthetic
		// dragstart (the suites) keeps the native path below.
		if (e.isTrusted && isPlaceable(item)) {
			e.preventDefault();
			libraryDragging = true;
			beginPlaceDrag({ payload: dragPayloadFor(item), x: e.clientX, y: e.clientY, pointerType: 'mouse', source: e.currentTarget as HTMLElement });
			return;
		}
		// 96 consumes these payloads (viewport placement / texture drop). N6: a
		// default-pack item carries a `url` so the drop can fetch+place it without
		// first storing it in the Explorer library.
		e.dataTransfer?.setData('application/x-explorer-item', JSON.stringify(dragPayloadFor(item)));
		// R22 round 36: a card picked up IN the bin is a RESTORE in flight, not a library
		// drag — the two flags are what keep the Deleted row from offering itself as a
		// target for a row it already holds.
		if (item?.deletedEntry) binDragging = true;
		else libraryDragging = true;
	}
	/** every FOLDER card and row starts its drag here, so the flag has one writer per kind */
	function onFolderDragStart(e: DragEvent, folder: any) {
		if (folder?.deletedNode) {
			// R22 round 36: a REAL deleted folder drags out to be put back somewhere; a GHOST
			// is a folder that still exists in the Library, so there is nothing to restore and
			// no id a drop could write — it is a place the bin draws, not a thing it holds.
			if (folder.ghost || !folder.row) return e.preventDefault();
			e.dataTransfer?.setData(
				'application/x-explorer-folder',
				JSON.stringify(folderDragPayload(folder))
			);
			binDragging = true;
			return;
		}
		e.dataTransfer?.setData('application/x-explorer-folder', JSON.stringify(folderDragPayload(folder)));
		libraryDragging = true;
	}

	// ---- R22 round 11: DRAG SOMETHING ONTO Deleted ------------------------------------
	/**
	 * REPORTED: "should be able to drag to 'Deleted' files and folder from library without
	 * confirmation".
	 *
	 * NO CONFIRM, and the reason it is defensible is that the gesture is its own consent:
	 * you have to pick the thing up, carry it to a row labelled Deleted, and let go. A
	 * right-click Delete is one press on a list of similar-looking words, which is why THAT
	 * one still asks.
	 *
	 * It reads `items`/`folders` off the payload rather than re-deriving the selection —
	 * round 10's rule, and the bug it fixed: the whole multi-selection has travelled on
	 * every Explorer drag since 21-H3, and a consumer that only reads `payload.id` silently
	 * acts on the last card clicked.
	 *
	 * TWO DELETES, not one, because they are different acts (see DELETE IS NOT UNSHARE):
	 * a SHARED file is tombstoned for the project so every peer's copy moves to their own
	 * bin; a local one only writes a row and hides itself, which nobody else needs to hear
	 * about. R22 round 36 folds both into `deleteItemsToBin`, which applies the per-item
	 * rule and publishes ONCE — this loop used to publish the whole shared index per file.
	 *
	 * A FOLDER was the interesting case, and round 36 is where it stops being one. This
	 * used to bin every file inside and then call `deleteFolder` on the emptied shell,
	 * CLEARING each file's `folderId` on the way so Restore landed it at the library root —
	 * which is precisely the reported bug: the structure was thrown away by the delete, not
	 * lost by the restore. `deleteFolderToBin` records a folder row per folder in the
	 * subtree and keeps every item's `folderId`, so THE LOCATION IS THE POINT: the bin shows
	 * the shape you deleted and Restore recreates the way back.
	 */
	/**
	 * R22 round 11 (user): "for dragging to Library and back: 3d objects automatically
	 * placed as existing format (.glb/.gltf), .tpscene are placed as .tpscene (with
	 * thumbnail). This solves converting dilemma, we do not need to convert anything."
	 *
	 * NOTHING IS CONVERTED, in either direction. A prefab that IS a .glb becomes a .glb
	 * library item; a prefab that IS a .tpscene becomes a .tpscene, thumbnail included. A
	 * SNAPSHOT prefab has no file to be — it is a three.js serialization and always was —
	 * so it declines and says so, which is honest rather than inventing a format for it.
	 * @param {any} prefab @param {string | null} folderId
	 */
	async function prefabToLibrary(prefab: any, folderId: string | null) {
		const format = prefabFormatOf(prefab);
		if (format === 'snapshot' || !prefab.bytes)
			return showToast(
				'"' + prefab.name + '" is a snapshot prefab, not a file. Re-save it with Save as… ▸ Prefab (.glb) or (.tpscene) to move it into the Library'
			);
		const item = await addItemFromBytes(prefab.bytes, prefabFileName(prefab), folderId);
		if (!item) return showToast('Could not store "' + prefab.name + '"');
		// the picture travels with it: a .tpscene has no thumbnail an importer could derive
		if (prefab.thumbnail) patchRecord(item.id, { thumbnail: prefab.thumbnail });
		showToast('"' + prefab.name + '" is in the Library as a .' + format);
		return item;
	}

	/**
	 * ...and back. A library file dropped on the Prefabs row becomes a prefab OF THAT
	 * FORMAT — its bytes are kept verbatim and a snapshot is built beside them so the card
	 * has a picture and the drag-into-the-viewport still lands where you let go.
	 * @param {any} record a library item
	 */
	async function libraryToPrefab(record: any) {
		const format = record.kind === 'scene' ? 'tpscene' : 'glb';
		if (record.kind !== 'scene' && record.kind !== 'object')
			return showToast('Only 3D objects and scene files can become prefabs (' + record.name + ' is ' + record.kind + ')');
		const blob = await itemBlob(record.id);
		if (!blob) return showToast('The bytes for "' + record.name + '" are not on this device');
		const bytes = await blob.arrayBuffer();
		let element: any = null;
		try {
			if (format === 'glb') {
				const object = await parseObjectFile(bytes, record.name.split('.').pop()?.toLowerCase() ?? 'glb');
				element = object?.toJSON() ?? null;
			} else {
				// a .tpscene's objects, wrapped in a holder so ONE prefab is one card
				const { readSessionZip } = await import('$lib/sessions');
				const payload = await readSessionZip(bytes);
				const holder = new THREE.Group();
				holder.name = record.name.replace(/\.tpscene$/i, '');
				for (const el of payload?.objects ?? []) {
					try {
						holder.add(parseCheckedObject(el, 'file', 'prefab'));
					} catch {}
				}
				element = holder.children.length ? holder.toJSON() : null;
			}
		} catch {
			element = null;
		}
		if (!element) return showToast('"' + record.name + '" could not be read as a prefab');
		const entry = await addPrefabRecord({
			name: record.name.replace(/\.[^.]+$/, ''),
			element,
			thumbnail: record.thumbnail ?? undefined,
			format,
			bytes
		});
		if (entry) showToast('"' + entry.name + '" is a prefab, still a .' + format);
		return entry;
	}

	/**
	 * R22 round 11 (user): "...so I can set name and create items there, by dragging from
	 * explorer folders or multiple items".
	 *
	 * A pack ITEM is a REFERENCE to a library record, which is exactly what an imported
	 * pack's items already are — so nothing is copied, no bytes move, and a placed item
	 * resolves through the path packs have always used. FOLDERS come too, and a dropped
	 * folder means everything in its SUBTREE: "dragging from explorer folders" is the
	 * user's own phrasing for the case where you do not want to pick out twenty files.
	 *
	 * Only a pack YOU MADE (or imported) can be filled — a default pack is a CDN listing
	 * whose contents this machine does not own, so adding to it would be a promise the
	 * next reload breaks.
	 * @param {DragEvent} e @param {any} pack
	 */
	async function dropIntoPack(e: DragEvent, pack: any) {
		const payload = payloadOf(e);
		dropFolder = null;
		libraryDragging = false;
		if (!payload || !pack) return;
		e.preventDefault();
		e.stopPropagation();
		if (pack.source === 'default')
			return showToast('"' + pack.title + '" is a built-in pack. Create one of your own to fill it');
		const dragged = payload.items?.length ? payload.items : payload.type === 'item' ? [payload] : [];
		const folderIds: string[] = payload.folders?.length
			? payload.folders
			: payload.type === 'folder'
				? [payload.id]
				: [];
		/** @type {any[]} */
		const records: any[] = [];
		for (const p of dragged) {
			if (p?.prefabId || !p?.id) continue;
			const record = $explorerItems.find((i: any) => i.id === p.id);
			if (record) records.push(record);
		}
		for (const id of folderIds) {
			const subtree = folderSubtree(id);
			for (const record of $explorerItems.filter((i: any) => subtree.includes(i.folderId ?? '')))
				records.push(record);
		}
		if (!records.length) return showToast('Drop library files or folders here to add them to this pack');
		const added = addToPack(pack.name, records);
		showToast(
			added
				? added + ' file' + (added === 1 ? '' : 's') + ' added to "' + pack.title + '"'
				: 'Already in "' + pack.title + '"'
		);
	}

	/** the Prefabs row's drop: every dragged LIBRARY file becomes a prefab in its own format */
	async function dropToPrefabs(e: DragEvent) {
		const payload = payloadOf(e);
		dropFolder = null;
		libraryDragging = false;
		if (!payload) return;
		e.preventDefault();
		e.stopPropagation();
		const dragged = payload.items?.length ? payload.items : payload.type === 'item' ? [payload] : [];
		const records = dragged
			.filter((p: any) => p && !p.prefabId && p.id)
			.map((p: any) => $explorerItems.find((i: any) => i.id === p.id))
			.filter(Boolean);
		if (!records.length) return showToast('Drop a 3D object or a scene file here to make a prefab');
		for (const record of records) await libraryToPrefab(record);
	}

	async function dropToBin(e: DragEvent) {
		const payload = payloadOf(e);
		dropFolder = null;
		binDropActive = false;
		libraryDragging = false;
		if (!payload) return;
		e.preventDefault();
		e.stopPropagation();
		// R22 round 36: a card dragged OUT of the bin and dropped back on it has nothing to
		// delete — it is already here. Say which gesture does what instead of silently
		// re-binning rows whose ids `$explorerItems` has never held.
		{
			const { hashes, nodes } = binPayloadIds(payload);
			if (hashes.length || nodes.length)
				return showToast(
					'Already in Deleted. Drop it on a Library folder to put it back there'
				);
		}
		const dragged = payload.items?.length ? payload.items : payload.type === 'item' ? [payload] : [];
		const folderIds: string[] = payload.folders?.length
			? payload.folders
			: payload.type === 'folder'
				? [payload.id]
				: [];
		let files = 0;
		let folders = 0;
		let skipped = 0;
		const binIds: string[] = [];
		for (const p of dragged) {
			if (p.prefabId) {
				const prefab = $prefabs.find((x: any) => x.id === p.prefabId);
				if (prefab) {
					binPrefab(prefab);
					files++;
				} else skipped++;
				continue;
			}
			const record = $explorerItems.find((i: any) => i.id === p.id);
			// a pack or scene CARD is a view of something the library does not own
			if (record) binIds.push(record.id);
			else skipped++;
		}
		if (binIds.length) files += deleteItemsToBin(binIds);
		for (const id of folderIds) {
			const moved = deleteFolderToBin(id);
			files += moved.files;
			folders++;
		}
		setSel([]);
		deselect();
		if (!files && !folders)
			return showToast(
				skipped
					? `Nothing moved: ${plural(skipped, 'card')} here ${skipped === 1 ? 'is a view' : 'are views'} of something else`
					: 'Nothing to delete'
			);
		const parts = [];
		if (files) parts.push(plural(files, 'file'));
		if (folders) parts.push(plural(folders, 'folder'));
		showToast(parts.join(' and ') + ' moved to Deleted', [
			{ label: 'Open Deleted', action: () => openFolder('deleted') }
		]);
	}

	// --- MOBILE drag-to-place (HTML5 DnD is desktop-only). On touch a LONG-PRESS on a
	// card picks the item up; dragging a ghost onto the viewport and releasing there
	// places it at that spot (dropExplorerItem raycasts the screen coords — same path
	// the desktop drop uses). A quick tap still selects; a swipe still scrolls the grid. ---
	let tDrag = $state<{ payload: any; label: string } | null>(null);
	let tDragging = $state(false);
	let tGhostX = $state(0);
	let tGhostY = $state(0);
	let tPressTimer = 0;
	let tStartX = 0;
	let tStartY = 0;
	let tSuppressClick = false;
	/** 39: this touch drag belongs to placeDrag (it reads the pointer from the window) */
	let tPlace = false;
	/** 40 F3: a HOLD opened the card's menu (the phone action sheet); moving on from there
	 *  closes it and picks the card up instead (`pickUp`), lifting keeps the menu */
	let tHeld: { pickUp: () => void } | null = null;

	function onCardPointerDown(e: PointerEvent, item: any) {
		if (e.pointerType === 'mouse') return; // desktop uses native HTML5 drag
		tPlace = false; // a cancelled place drag (the browser took the pan) left nothing behind
		tStartX = e.clientX;
		tStartY = e.clientY;
		const target = e.currentTarget as HTMLElement;
		const pid = e.pointerId;
		// 21-H3: the touch path carries the SET too, on the same rule as the HTML5 drag —
		// press a card that is part of the selection and the whole set comes; press one
		// outside it and only that card does
		const payload: any = dragPayloadFor(item);
		const carried = payload.items?.length ?? 1;
		const label = carried > 1 ? `${item.name} + ${carried - 1} more` : item.name;
		clearTimeout(tPressTimer);
		tHeld = null;
		const pickUp = () => {
			// 39 P1: an object card picked up by touch is a PLACE drag — the ghost on the viewport,
			// the sheet collapsed out of the way; the controller owns the gesture from here
			if (isPlaceable(item)) {
				tDragging = true;
				tPlace = true;
				try {
					target.setPointerCapture?.(pid);
				} catch {}
				uiHaptic('select', { kind: 'gestures', touch: true });
				beginPlaceDrag({ payload, x: tStartX, y: tStartY, pointerType: e.pointerType || 'touch', pointerId: pid, collapse: true });
				return;
			}
			tDrag = { payload, label };
			tDragging = true;
			tGhostX = tStartX;
			tGhostY = tStartY;
			try {
				target.setPointerCapture?.(pid);
			} catch {}
			uiHaptic('select', { kind: 'gestures', touch: true });
		};
		// 40 F3: a still HOLD opens the card's menu (long-press-explorer-file); the drag is the
		// hold that then MOVES (onCardPointerMove) — hold-and-lift keeps the menu
		tPressTimer = window.setTimeout(() => {
			tHeld = { pickUp };
			uiHaptic('select', { kind: 'gestures', touch: true });
			itemMenu(holdEvent(tStartX, tStartY), item);
		}, HOLD_MS);
	}
	function onCardPointerMove(e: PointerEvent) {
		if (e.pointerType === 'mouse') return;
		if (tPlace) return void e.preventDefault();
		if (!tDragging) {
			const travelled = Math.abs(e.clientX - tStartX) > 10 || Math.abs(e.clientY - tStartY) > 10;
			// 40 F3: held (the menu is up) and now moving: the menu gives way to the pick-up
			if (tHeld && travelled) {
				const { pickUp } = tHeld;
				tHeld = null;
				menu = null;
				pickUp();
				return;
			}
			// moved before the long-press fired -> it's a scroll, not a pick-up
			if (travelled) clearTimeout(tPressTimer);
			return;
		}
		e.preventDefault();
		tGhostX = e.clientX;
		tGhostY = e.clientY;
		explorerTouchHover(e.clientX, e.clientY); // 105 T1: arm the drop target under the finger
	}
	function onCardPointerUp(e: PointerEvent) {
		clearTimeout(tPressTimer);
		if (tHeld) {
			// 40 F3: hold-and-lift — the menu stays; the lift is not a tap-select
			tHeld = null;
			tSuppressClick = true;
			return;
		}
		if (tPlace) {
			// placeDrag already took the release (its window listener runs first)
			tPlace = false;
			tDragging = false;
			tSuppressClick = true;
			return;
		}
		if (tDragging && tDrag) {
			const el = document.elementFromPoint(e.clientX, e.clientY);
			// drop only when released over the viewport, not back onto the Explorer
			if (!el?.closest?.('#explorer-list') && !el?.closest?.('#explorer-window')) {
				const payload = tDrag.payload;
				const x = e.clientX;
				const y = e.clientY;
				// 105 T1: a drop target under the finger (a map slot, the UV editor) takes it first
				if (!explorerTouchDrop(x, y, payload)) import('$lib/explorerDrop').then((m) => m.dropExplorerItem(payload, x, y));
			} else explorerTouchEnd();
			tSuppressClick = true; // the drag must not also fire the tap-select
		}
		tDragging = false;
		tDrag = null;
	}
	function onCardClick(e: MouseEvent, item: any) {
		if (tSuppressClick) {
			tSuppressClick = false;
			return;
		}
		// 21-H3: a MODIFIED click is a selection gesture and never an open — a pack card
		// would otherwise navigate away from the set you are still building
		if (e.shiftKey || e.ctrlKey || e.metaKey) {
			modifierSelect(e, item.id, () => (selected = { kind: 'item', item }));
			return;
		}
		setSel([item.id]);
		inspectItem(item);
	}
	/** the folder card's twin of `onCardClick` (single-click-open stays a plain click) */
	function onFolderCardClick(e: MouseEvent, folder: any) {
		if (e.shiftKey || e.ctrlKey || e.metaKey) {
			modifierSelect(e, folder.id, () => selectFolder(folder));
			return;
		}
		setSel([folder.id]);
		if (singleClickOpen) openFolder(folder.id);
		else selectFolder(folder);
	}

	// N6: place a default-pack item into the scene (double-click / Enter) at origin
	// 15-B3: the CDN fetch takes seconds — hold the SAME loading toast the drop
	// path shows (it used to look like nothing happened until the model popped in)
	async function placePackItem(item: any) {
		const { holdLoadingToast } = await import('$lib/explorerDrop');
		const dismiss = holdLoadingToast(String(item.name || 'model'));
		try {
			// 39 P5: through the pack cache, so the item reads as downloaded afterwards
			const { fetchPackBuffer } = await import('$lib/packCache');
			let buffer: ArrayBuffer;
			try {
				buffer = await fetchPackBuffer(item.glbUrl);
			} catch {
				dismiss();
				return showToast('Could not fetch the pack item');
			}
			// 30c: the placed piece carries its pack reference (packRefs.js)
			const { placementGroupFor } = await import('$lib/lodGroup');
			await importFile(new File([buffer], item.name + '.glb'), item.name, 'glb', undefined, undefined, {
				packRef: packRefFromUrl(item.glbUrl, { pack: item.packName, item: item.name }),
				lod: placementGroupFor(item.glbUrl, item.lods),
				behavior: item.behavior ?? null // 33 P2
			});
			dismiss();
		} catch {
			dismiss();
			showToast('Could not load the pack item (check the network / CORS)');
		}
	}

	// 197b: single-click = select + show properties in the ⓘ panel; double-click
	// opens/previews (openItem). Right-click Properties routes here too.
	function inspectItem(item: any) {
		if (item.kind === 'prefab') {
			// 21-H2: a prefab inspects like any other card — the highlight reads off
			// `inspectedFile`, so it takes the card's own ('prefab:<id>') id
			inspectedFile.set(item.id);
			selected = { kind: 'item', item };
			return;
		}
		if (item.kind === 'pack-folder') {
			openFolder('pack:' + item.packName); // P4: single-click a pack card opens it
			return;
		}
		if (item.kind === 'prefab-folder') {
			openFolder('prefabs/' + item.prefabFolder); // 37 R4: the pack card's rule
			return;
		}
		if (item.packEntry) {
			// pack items aren't library items (no inspectedFile highlight); just select
			// for the Properties panel
			selected = { kind: 'item', item };
			return;
		}
		if (item.remoteScene) {
			// P2a: a project scene we do not hold. It selects (so the card reads as picked)
			// but claims no `inspectedFile`, because there is no library record behind it —
			// every panel that reads one would be reading a card we invented.
			inspectedFile.set(null);
			selected = { kind: 'item', item };
			return;
		}
		if (item.sceneEntry) {
			// hash-backed Scene entries inspect the real library item (108)
			const backing = item.itemId ? $explorerItems.find((i) => i.id === item.itemId) : null;
			if (backing) inspectItem(backing);
			return;
		}
		// P3: a MOUNTED file selects and shows its properties, but claims no
		// `inspectedFile` — that id addresses the library, which holds no record for it
		if (item.volumeItem) {
			inspectedFile.set(null);
			selected = { kind: 'item', item };
			return;
		}
		inspectedFile.set(item.id);
		selected = { kind: 'item', item };
	}
	function selectFolder(folder: any) {
		inspectedFile.set(null);
		selected = { kind: 'folder', folder };
	}
	// right-click Properties: select AND open the panel. A plain single-click only
	// selects — it never forces the (closed) Properties panel open (197 note).
	/** @param mode showhide-v8 §2: 'history' lands on the File history tab (the Version history route) */
	function showProperties(t: any, mode: 'props' | 'history' = 'props') {
		if (t.kind === 'item') inspectItem(t.item);
		else selectFolder(t.folder);
		shell?.showSecondary(mode);
	}
	function openFolder(id: string | null) {
		search = '';
		// 37 R4: a folder INSIDE the Prefabs view is the view's own state, not a location
		if (id === 'prefabs' || (typeof id === 'string' && id.startsWith('prefabs/'))) {
			prefabFolder.set(id === 'prefabs' ? '' : id.slice('prefabs/'.length));
			activeFolder.set('prefabs');
			return;
		}
		// R22 round 36: `deletedlog` is an ALIAS now, not a place. Round 13 made the log a
		// navigable folder id so it could be deep-linked and returned to; round 36 makes the
		// same reading a view FLAG over the bin (see `deletedRootCount`). Answering the old id
		// here is what keeps every one of those entry points — the pinned-roots guard, a saved
		// `activeFolder`, an older suite — landing somewhere that shows what it asked for.
		if (id === 'deletedlog') {
			explorerBinShowSpent.set(true);
			activeFolder.set('deleted');
			return;
		}
		// ...and a bin folder CARD carries the card-id namespace, not the location one, so the
		// nine handlers that call `openFolder(folder.id)` need no branch of their own.
		if (typeof id === 'string' && id.startsWith('deletedfolder:')) {
			activeFolder.set('deleted:' + id.slice('deletedfolder:'.length));
			return;
		}
		activeFolder.set(id);
	}
	// ---- 21-H3: the MARQUEE ----------------------------------------------------------
	// A rubber band over empty grid space. Three hazards, all of them already paid for
	// elsewhere in this codebase, are called out at the line that answers them.
	//
	// MOUSE ONLY, and that is a decision rather than an oversight: on touch a drag
	// across the background must keep SCROLLING the grid, and touch already has its own
	// pick-up gesture (the long press below), so a marquee there would take both away.
	let mq = $state<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
	let mqBase = new Set<string>();
	let mqMoved = false;
	let mqSuppressClick = false;
	const MQ_SLOP = 4;

	/** the band in the grid's own coordinates — CLIENT coords are what the gesture
	 *  tracks (the list scrolls under it), converted only for drawing */
	const mqRect = $derived.by(() => {
		if (!mq || !gridEl) return null;
		const box = gridEl.getBoundingClientRect();
		return {
			left: Math.min(mq.x0, mq.x1) - box.left + gridEl.scrollLeft,
			top: Math.min(mq.y0, mq.y1) - box.top + gridEl.scrollTop,
			width: Math.abs(mq.x1 - mq.x0),
			height: Math.abs(mq.y1 - mq.y0)
		};
	});

	/** every card the band touches, hit-tested where the cards actually are */
	function cardsInBand(band: { x0: number; y0: number; x1: number; y1: number }): string[] {
		const left = Math.min(band.x0, band.x1);
		const right = Math.max(band.x0, band.x1);
		const top = Math.min(band.y0, band.y1);
		const bottom = Math.max(band.y0, band.y1);
		const hit: string[] = [];
		for (const el of gridEl?.querySelectorAll('[data-card-id]') ?? []) {
			const box = (el as HTMLElement).getBoundingClientRect();
			if (box.right >= left && box.left <= right && box.bottom >= top && box.top <= bottom)
				hit.push((el as HTMLElement).dataset.cardId ?? '');
		}
		return hit.filter(Boolean);
	}

	function onGridPointerDown(e: PointerEvent) {
		if (e.pointerType !== 'mouse' || e.button !== 0) return;
		const target = e.target as HTMLElement;
		if (target?.closest('.explorer-card, .explorer-folder-card, input, button, textarea')) return;
		// HAZARD 1: without this, a sweep across the card LABELS starts a native text
		// drag — after which Chromium delivers dragstart/drag/dragend and NO pointermove
		// or pointerup at all, so the gesture hangs with its box on screen and its window
		// listeners attached (the HUD artboard bug, verbatim). `select-none` on the grid
		// is the other half of that cure.
		e.preventDefault();
		gridEl?.focus(); // preventDefault also suppresses the implicit focus
		mqBase = e.ctrlKey || e.metaKey ? new Set(selectedIds) : new Set();
		mqMoved = false;
		mq = { x0: e.clientX, y0: e.clientY, x1: e.clientX, y1: e.clientY };
		// HAZARD 2: on WINDOW for the duration, so a release outside the grid — or
		// outside the panel entirely — still ends the gesture.
		window.addEventListener('pointermove', onMarqueeMove);
		window.addEventListener('pointerup', onMarqueeUp);
		window.addEventListener('pointercancel', onMarqueeUp);
	}
	function onMarqueeMove(e: PointerEvent) {
		if (!mq) return;
		const band = { ...mq, x1: e.clientX, y1: e.clientY };
		mq = band;
		if (Math.abs(band.x1 - band.x0) > MQ_SLOP || Math.abs(band.y1 - band.y0) > MQ_SLOP)
			mqMoved = true;
		// a plain drag REPLACES the selection, Ctrl+drag ADDS to what was already there
		if (mqMoved) setSel([...mqBase, ...cardsInBand(band)]);
	}
	function onMarqueeUp() {
		window.removeEventListener('pointermove', onMarqueeMove);
		window.removeEventListener('pointerup', onMarqueeUp);
		window.removeEventListener('pointercancel', onMarqueeUp);
		// HAZARD 3: `gridBackgroundClick` deselects, and a click follows every drag that
		// began on the background — so a marquee that TRAVELLED would undo itself the
		// instant it ended (the file's own `tSuppressClick` precedent, one gesture over).
		if (mqMoved) mqSuppressClick = true;
		mq = null;
		mqMoved = false;
	}

	// 197b: single-click empty grid space clears the selection + closes the ⓘ panel
	function deselect() {
		selected = null;
		setSel([]);
		inspectedFile.set(null);
		// keep the panel if the user pinned it (opened via the ⓘ tab) — just clear
		// the selection; close it only if it auto-opened from a pick (197 note)
		const st = shell?.secondaryStatus?.();
		if (st?.open && st.mode === 'props' && !st.pinned) shell.hideSecondary();
	}
	function gridBackgroundClick(e: MouseEvent) {
		gridEl?.focus(); // focus the region so keyboard nav works after any grid click
		if ((e.target as HTMLElement)?.closest('.explorer-card, .explorer-folder-card')) return;
		// 21-H3 (hazard 3): the click that ENDS a marquee must not clear what it picked
		if (mqSuppressClick) {
			mqSuppressClick = false;
			return;
		}
		deselect();
	}
	/**
	 * 21-I4 — DOUBLE-CLICK A SCENE, AND IT OPENS. The right-click menu has offered this
	 * ("Open here") since 21-F4; the double-click every other card answers to did
	 * nothing at all, which reads as a broken card rather than as a missing feature.
	 *
	 * It is `travelToLevel`, and that is a LOCAL, SILENT scene replace: the replicated
	 * half of travel is the travel NODE's pulse, so opening a scene out of your own file
	 * browser broadcasts nothing and moves nobody else. Authoring, not a game move.
	 *
	 * THE GUARD that asks before this replaces the world is `guardSceneReplace` in
	 * `$lib/sceneOpenGuard` — the reasoning, and why the travel NODE has none, are there.
	 */
	async function openSceneItem(item: any) {
		// the scene you are standing in. Re-applying the file over your own edits is not
		// what a double-click means, and it is the one "open" that can only lose work.
		if ($currentLevel?.hash === item.hash) {
			showToast(`"${item.name}" is the scene you are already in`);
			return;
		}
		// R22 round 30 B1: THE UNSAVED-CHANGES GUARD lives in `$lib/sceneOpenGuard` — one
		// copy for both authoring routes into a scene replace (this card, and the peers
		// popover's "Go to"). Its header carries the reasoning that used to sit here.
		// 56 C13 (addendum d, kept by e): A GUEST OPENING ITS OWN LIBRARY SCENE asks first — the
		// session's world is the host's, and nothing is ever swapped into it silently. Leaving
		// opens the scene on this device alone; staying takes the ordinary route (which asks
		// share-or-private for a scene the session has never seen).
		// A project scene's REMOTE card is not in our Library (it exists because the bytes are not
		// here): the question would say it was, and Leave would cut us off from the peers that hold it.
		if ($sessionHost && !item.volumeItem && !item.remoteScene && $sessionVolumes.length) {
			const host = ($sessionVolumes[0] as any).host;
			const answer = await showChoice({
				title: 'Open "' + levelSceneName(item.name) + '"?',
				message: "You're in " + host + "'s session. This scene is in your own Library.",
				choices: [
					{ value: 'leave', label: 'Leave the session and open it' },
					{ value: 'stay', label: 'Bring a copy into this session' }
				]
			});
			if (!answer) return;
			if (answer === 'leave') {
				(get(peers) as any)?.leaveSession?.();
				await new Promise((r) => setTimeout(r, 300));
			}
		}
		if (!(await guardSceneReplace(item.name))) return;
		// R22 round 35 — SHARE IT, OR EDIT IT PRIVATELY? Asked ONLY when there are peers and
		// only for a scene the session has never heard of; `askScenePrivacy` answers 'share'
		// itself in every other case, so a solo user's double-click is unchanged. This is the
		// AUTHORING seam (both Explorer routes come through here) and deliberately not the
		// travel node — a replicated pulse has nobody at a dialog.
		const mode = await askScenePrivacy(levelSceneName(item.name));
		if (!mode) return;
		// NO name is passed, and that is a fix rather than an omission. `currentLevel.name`
		// is the MANIFEST KEY — travel-away publishes under it — and an item name carries
		// the `.tpscene` extension, so handing it over filed every version of "Arena"
		// under a second scene called "Arena.tpscene": a duplicate card per open, and a
		// history split in two. `travelToLevel` falls back to the payload's own `name`,
		// which is the name the scene saved itself under and the key the manifest uses.
		await travelToLevel(item.hash, '', { private: mode === 'private', askModules: true, freshGame: true });
	}
	/** 56 C13: the session rows a Copy acts on — the selection when this card is in it, else the card */
	function sessionRowsFor(item: any): any[] {
		const sel = gridEntries
			.filter((e: any) => e.kind === 'item' && e.item?.sessionItem && selectedIds.has(entryId(e)))
			.map((e: any) => e.item);
		return sel.some((r: any) => r.id === item.id) ? sel : [item];
	}
	/**
	 * 56 C13 — OPEN A FILE FROM THE HOST'S SESSION, READ-ONLY. The bytes are pulled by hash from the
	 * host (one confirm above ~50 MB) and handed to a viewer; nothing lands in the Library. Images and
	 * video preview, text opens WITHOUT a Save; a scene, a model or a sound needs a Library id for its
	 * viewer (the mounted-project rule), so those ask for Copy to my library — opening a scene here
	 * would also swap the session's world, which the volume must never do.
	 */
	async function openSessionItem(item: any) {
		const viewable = item.kind === 'image' || item.kind === 'video' || item.kind === 'text';
		if (!viewable) {
			showToast('Copy ' + item.name + ' to your library to open it (a ' + item.kind + ' viewer reads it from there)', [
				{ label: 'Copy to my library', action: () => void copyOutOfVolume([item], activeLibraryFolder()) }
			]);
			return;
		}
		const blob = await (await sessionRuntime()).sessionVolumeBlob(item.volumeId, item.id);
		if (!blob) {
			showToast(item.name + ' did not arrive from ' + (item.volumeName ?? 'the host'));
			return;
		}
		if (item.kind === 'text') {
			openTextEditor({
				title: item.name + ' — ' + (item.volumeName ?? 'session') + ' (read-only)',
				code: await blob.text(),
				readOnly: true,
				onClose: () => gridEl?.focus()
			});
			return;
		}
		openFilePreview({
			title: item.name,
			kind: item.kind,
			itemId: item.id,
			name: item.name,
			url: URL.createObjectURL(blob),
			onClose: () => gridEl?.focus()
		});
	}
	/**
	 * P3: open a file that lives in a MOUNTED project. Its bytes come from the saved
	 * payload (or, once copied in, from the mount's own buffer) — never from
	 * `explorer:blob:<id>`, which holds nothing for it.
	 *
	 * Image, text and — since R22 round 14 — SCENES open here; audio and 3D are DISABLED
	 * WITH THE REASON rather than silently doing nothing, because their viewers resolve
	 * their own bytes by library id (`AudioPlayer`, `ModelPreview`) and a mounted file has
	 * no library id to resolve. Copying it into the Library is one drag away and makes
	 * every viewer work.
	 */
	async function openVolumeItem(item: any) {
		if (item.sessionItem) return openSessionItem(item);
		const blob = await volumeBlob(item.volumeId, item.id);
		if (!blob) {
			showToast(item.name + ' is not in the saved project any more');
			return;
		}
		// R22 round 14 (user): "why cannot open a scene from mounted project? ... wouldn't
		// it be simple to load this scene into viewport in same way as untitled scene opens
		// ... its not stored in library, but can be saved. IF its simple to implement it
		// also should ask to save current changes in viewport in case they are not saved."
		//
		// It IS simple, because the machinery is the LOOSE-FILE path a .tpscene dragged in
		// off disk already takes: guard, parse, apply, and mark the identity unsaved. The
		// refusal below was the leftover of the read-only round, and it was refusing the one
		// kind whose viewer is the whole app.
		if (item.kind === 'scene') {
			await openVolumeScene(item, blob);
			return;
		}
		if (item.kind === 'image') {
			openFilePreview({
				title: item.name,
				kind: 'image',
				itemId: item.id,
				name: item.name,
				url: URL.createObjectURL(blob),
				onClose: () => gridEl?.focus()
			});
			return;
		}
		if (item.kind === 'text') {
			openTextEditor({
				title: item.name + ' — ' + (item.volumeName ?? 'mounted project'),
				code: await blob.text(),
				onSave: (code: string) => void saveVolumeText(item, code),
				onClose: () => gridEl?.focus()
			});
			return;
		}
		showToast(
			'Copy ' + item.name + ' into your Library to open it (a ' + item.kind + ' viewer reads it from there)'
		);
	}
	/**
	 * R22 round 14 — A SCENE INSIDE A MOUNTED PROJECT OPENS INTO THE VIEWPORT.
	 *
	 * Three deliberate differences from `openSceneItem`, the library card's opener, and
	 * every one of them follows from the same fact: a mounted file's bytes exist ONLY on
	 * this machine (the mount's own header: "a mount is a view of a file on THIS machine;
	 * a peer has no access to it").
	 *
	 *  · NOT `travelToLevel`. Travel is addressed by content HASH and resolves through the
	 *    library (pulling from a peer when the bytes are missing) — a volume row is in
	 *    neither, so there is nothing for it to resolve. The bytes come from `volumeBlob`
	 *    and are parsed here.
	 *  · NOT a local, silent apply. Travel replicates through the travel NODE's pulse, and
	 *    peers re-read the file for themselves; they CANNOT do that for a mounted file, so
	 *    the ordinary session apply — which sends the objects — is the only shape in which
	 *    a peer can follow. That is `openScenePayload`, the same path a .tpscene opened off
	 *    disk takes, proposal and all.
	 *  · NO privacy prompt. `askScenePrivacy` asks whether a scene the session has never
	 *    heard of should be published to it; this one is marked `unsaved`, so
	 *    `publishCurrentIfChanged` refuses on its own and there is nothing to consent to —
	 *    which is why the disk-file route does not ask either.
	 *
	 * The guard runs AFTER the bytes are in hand (`openVolumeItem` resolved them), so a
	 * file whose saved record has gone says so instead of asking a question about work it
	 * was never going to replace.
	 */
	async function openVolumeScene(item: any, blob: Blob) {
		if (!(await guardSceneReplace(item.name))) return;
		const { readSessionZip } = await import('$lib/sessions');
		let payload: any = null;
		try {
			// refuses a NEWER format with its own toast and answers null — the same read
			// travel performs, and the same reason it is `readSessionZip` and not
			// `importSessionZip`: opening a file must not mint a saved entry beside it
			payload = await readSessionZip(await blob.arrayBuffer());
		} catch {
			payload = null;
		}
		if (!payload) {
			showToast('"' + item.name + '" could not be read as a scene');
			return;
		}
		await openScenePayload(payload);
	}
	/** P3b: editing a mounted text file writes the volume's BUFFER — its hash moves with
	 *  its bytes, because a volume is hash-addressed inside itself exactly as the library
	 *  is, and the mount goes dirty until Save writes it back. */
	async function saveVolumeText(item: any, code: string) {
		const buffer = new TextEncoder().encode(code).buffer;
		volumeUpdateBytes(item.volumeId, item.id, { buffer, hash: await hashBytes(buffer) });
	}

	async function openItem(item: any) {
		// 56 C10: a `.tpchat` FILE (a download, a copy someone sent) joins the scene's chats and opens
		if (!item.sceneEntry && !item.volumeItem && /\.tpchat$/i.test(item.name ?? '')) {
			const id = await chatIdOfItem(item);
			if (id) openChat(id);
			else showToast(item.name + ' is not a chat this version can read');
			return;
		}
		// 67 P4: a saved agent panel opens (read-only until its agent, or one with the same tool, takes it)
		if (!item.sceneEntry && !item.volumeItem && !item.remoteItem && /\.tppanel$/i.test(item.name ?? '')) {
			void import('$lib/agentPanels.js').then((m) => m.openSavedPanelItem(item));
			return;
		}
		// P3: a file in a mounted project — its own opener, because its bytes are not in
		// the library's blob store
		if (item.volumeItem) {
			await openVolumeItem(item);
			return;
		}
		// R22-R1: opening a shared file we do not hold means FETCHING it. There is nothing
		// else a double-click could sensibly do — the card exists because the index says the
		// file does, and the bytes are one ask away.
		if (item.remoteItem) {
			if (pullSharedItem(item.hash)) showToast('Fetching ' + item.name + ' from peers…');
			else showToast(item.name + ' is already here');
			return;
		}
		if (item.kind === 'pack-folder') {
			openFolder('pack:' + item.packName);
			return;
		}
		if (item.kind === 'prefab-folder') {
			openFolder('prefabs/' + item.prefabFolder);
			return;
		}
		if (item.kind === 'prefab') {
			// 21-H2: full model parity — double-click opens the POP-OUT preview. The
			// inline one in Properties stands down while it is open (previewSuspended).
			openModelPreview({
				title: item.name,
				prefabId: item.prefabId,
				name: item.name,
				onClose: () => gridEl?.focus()
			});
			return;
		}
		if (item.packEntry && item.glbUrl) {
			// default-pack item: place it into the scene (double-click)
			placePackItem(item);
			return;
		}
		if (item.sceneEntry) {
			// derived Scene entries open live views (108): textures preview,
			// scripts edit the NODE code (replicated via setNodeData)
			if (item.kind === 'tpchat' && item.chatId) openChat(item.chatId); // 56 C10
			else if (item.kind === 'image' && item.dataUrl) openImagePreview({ title: item.name, url: item.dataUrl, onClose: () => gridEl?.focus() });
			else if (item.kind === 'image' && item.refEntry && item.itemId) {
				// 56 C8: a kept picture opens its References file
				const backing = $explorerItems.find((i) => i.id === item.itemId);
				if (backing) void openItem(backing);
			}
			else if (item.kind === 'text' && item.nodeId) {
				// H1: the script node can live in any graph document; 36-code: its tab in the
				// code workspace (a node bound to a file opens the FILE's tab)
				const found = findNodeAnyGraph((n: any) => n.id === item.nodeId);
				if (found) import('$lib/codeWorkspace').then((m) => m.openCode({ source: 'script', ref: { nodeId: item.nodeId, graphId: found.graphId } }));
			} else if (item.kind === 'audio' && item.itemId) {
				const backing = $explorerItems.find((i) => i.id === item.itemId);
				if (backing) inspectItem(backing);
			}
			return;
		}
		// 21-I4: a SCENE opens. Every other kind here opens a viewer; this one opens a
		// world, which is why it has a guard and they do not.
		if (item.kind === 'scene' && !item.packEntry) {
			await openSceneItem(item);
			return;
		}
		// 36-code (75.1): a .js file is a SCRIPT — it opens as a code-workspace tab, where Ctrl+S
		// also hot-reloads every node bound to it. Other text keeps the plain editor window.
		if (item.kind === 'text' && /\.js$/i.test(item.name)) {
			import('$lib/codeWorkspace').then((m) => m.openCode({ source: 'script', ref: { itemId: item.id, hash: item.hash } }));
		} else if (item.kind === 'text') {
			// 50 Y2: a text document opens in the Code tab too — the ONE shared surface, where
			// everyone with it open types together (Yjs) and Ctrl+S writes the file's bytes as before
			import('$lib/codeWorkspace').then((m) => m.openCode({ source: 'text', ref: { itemId: item.id, hash: item.hash } }));
		} else if (item.kind === 'image') {
			const blob = await itemBlob(item.id);
			if (blob)
				openFilePreview({
					title: item.name,
					kind: 'image',
					itemId: item.id,
					name: item.name,
					url: URL.createObjectURL(blob),
					onClose: () => gridEl?.focus()
				});
		} else if (item.kind === 'svg') {
			// 81 X2: a drawing is LOOKED AT through an <img> of its sanitised text and nothing else: never
			// as a document, never inline. No itemId on the window, so it is a picture to look at (the
			// image editor and the folder walk are for raster files)
			const svg = await import('$lib/svg/svgItem.js');
			const clean = await svg.safeSvgOfItem(item.id);
			if (!clean) showToast(item.name + ' could not be read as an SVG');
			else
				openFilePreview({
					title: item.name,
					kind: 'image',
					name: item.name,
					url: svg.svgImageUrl(clean.text),
					onClose: () => gridEl?.focus()
				});
		} else if (item.kind === 'audio') {
			// R22 round 11 (user): "I should be able to double click to open audio preview in a
			// window". Before this a double-click on a sound merely SELECTED it, which is what
			// a single click already did — the one card kind in the library that answered
			// nothing. It opens the same window an image does, with a transport instead of a
			// picture, so the arrows walk from a texture to a sound without a mode change.
			openFilePreview({
				title: item.name,
				kind: 'audio',
				itemId: item.id,
				name: item.name,
				onClose: () => gridEl?.focus()
			});
		} else if (item.kind === 'video') {
			// 36-share: a recording plays in the same window (a <video> face)
			const blob = await itemBlob(item.id);
			if (blob)
				openFilePreview({
					title: item.name,
					kind: 'video',
					itemId: item.id,
					name: item.name,
					url: URL.createObjectURL(blob),
					onClose: () => gridEl?.focus()
				});
		} else if (item.kind === 'anim') {
			// 57 M1: a clip PLAYS on the selected character (the drop's assign, without the drag); 108 clip-keys: and opens
			const pick = selectedSet()[0];
			if (!pick) {
				// 107b-timeline (owner 29 Nov): with nothing selected the clip OPENS — the Preview window plays it on
				// its own skeleton, with trim / split / loop and "Play on the selection" (it used to only toast)
				openFilePreview({ title: item.name, kind: 'anim', itemId: item.id, name: item.name, onClose: () => gridEl?.focus() });
				return;
			}
			// 108 clip-keys: it OPENS on the selection — the rig the selection belongs to, else (a parts model) its
			// top-level object — in the Animation window with that clip chosen (Edit as keys is one press away)
			const { openClipOn, CLIP_NEEDS_TARGET } = await import('$lib/tpanim/clipAssets.js');
			if (!(await openClipOn(pick, { hash: item.hash, name: item.name }))) showToast(CLIP_NEEDS_TARGET);
		} else if (item.kind === 'object' && !item.packEntry) {
			// R22 round 12 (user): "double click on 3d objects should open same preview as
			// when opening image". ONE window for every kind, so the arrows walk from a
			// texture to a model to a sound without a mode change — and the statistics the
			// old pop-out showed come with it (`previewShowStats`, on by default), because
			// adding a switch is no reason to take something away.
			//
			// `ModelPreviewWindow` survives for the PREFAB shelf's own "3D preview" button: a
			// prefab is not a library file, it has no place in a folder walk, and 20-odd
			// checks in prefab-explorer address that window by name.
			openFilePreview({
				title: item.name,
				kind: 'object',
				itemId: item.id,
				name: item.name,
				onClose: () => gridEl?.focus()
			});
		} else if (item.kind === 'perf') {
			// 107b R1: a kept Profiler recording (.tpprof) opens in the Profiler ("Showing … (not saved)", with Save)
			const blob = await itemBlob(item.id);
			if (!blob) return showToast(item.name + ' has no bytes on this device yet');
			try {
				const { decodeTpprof } = await import('$lib/perf/tpprof.js');
				const doc = decodeTpprof(new Uint8Array(await blob.arrayBuffer()));
				const { openProfiler } = await import('$lib/perf/profilerView.js');
				await openProfiler({ doc, label: String(doc.meta?.name || item.name) });
			} catch (e: any) {
				showToast(item.name + ': ' + String(e?.message ?? e).slice(0, 120));
			}
		}
	}
</script>


<svelte:window
	onresize={fitToViewport}
	ondragend={() => ((libraryDragging = false), (binDragging = false), (binDropActive = false))}
/>

{#snippet editRow(depth: number)}
	<div class="flex flex-col gap-0.5" style="padding-left: {8 + depth * 14}px">
		<input
			class="ex-edit ui-input w-40 py-0.5 {isValidName(editing.value) ? '' : 'border-ink-bad'}"
			value={editing.value}
			use:focusSelect
			oninput={(e) => (editing = { ...editing, value: e.currentTarget.value })}
			onkeydown={editKeydown}
			onblur={blurCommit}
		/>
		{#if !isValidName(editing.value)}
			<span class="text-[10px] text-ink-bad">names can't contain * \ /</span>
		{/if}
	</div>
{/snippet}

<!-- 170: inline rename input sized for a thumbnail card (folders + items) -->
{#snippet cardEdit()}
	<!-- `select-text`: the grid is `select-none` (the marquee's text-drag cure), which
	     would otherwise reach into the one input that lives inside it -->
	<input
		class="ex-edit ui-input w-full select-text py-0 text-center text-[10px] {isValidName(editing.value) ? '' : 'border-ink-bad'}"
		value={editing.value}
		use:focusSelect
		oninput={(e) => (editing = { ...editing, value: e.currentTarget.value })}
		onkeydown={editKeydown}
		onclick={(e) => e.stopPropagation()}
		onblur={blurCommit}
	/>
{/snippet}

<!--
	R22-R7: THE FILTER. One snippet rendered in both headers (docked and undocked never
	both mount), beside the search box because it narrows the same question a different
	way. The shared ContextMenu rather than a ThemedSelect: the kind list grows, and a
	select cannot shrink below its longest option — the documented trap that pushed the
	post-stack's add control off a narrow panel.
-->
{#snippet filterChip()}
	<button
		id="explorer-filter"
		class="ui-button-quiet shrink-0 {filtering ? 'text-accent-text' : ''}"
		title={filtering
			? 'Filtering: click to change or clear'
			: 'Filter by type, and by who can see it'}
		aria-label="Filter files"
		onclick={(e) => filterMenu(e)}>☷{filtering ? ' •' : ''}</button
	>
{/snippet}

<!--
	R22 ROUND 20 (user): "it seems to be good to show Filter by type, Thumbnails/List view
	and then download files box button" — so the transfer log moved OUT of the filter
	snippet and sits after the view toggle.

	It reads better for a reason worth keeping: the filter and the view are both ways of
	changing WHAT YOU SEE in the grid below, so they belong beside each other; the log is
	about bytes moving between machines, a different subject entirely, and it was sitting
	between the two controls that answer one question.

	R22 round 6, still true: ALWAYS VISIBLE. An indicator that comes and goes reflows the
	header and trains nobody where to look; a permanent one has to be honest in every state
	instead — see the four in TransferLog.
-->
{#snippet logChip()}
	<TransferLog bind:open={logOpen} />
{/snippet}

<!--
	R22 round 9: THUMBNAILS | LIST. A SEGMENTED control rather than a menu entry, for the
	reason the toolbox contract already gives: this is a mode you flip often and want to
	see the state of at a glance, and burying a frequently-used two-state switch behind two
	clicks costs more than the 52px it takes. Icon-only, so it survives the narrow header.
-->
{#snippet viewChip()}
	<div class="tp-seg shrink-0" role="group" aria-label="View mode" use:roving={SEG_ROW}>
		<button
			id="explorer-view-thumbnails"
			class="tp-seg-btn"
			aria-pressed={$explorerViewMode === 'thumbnails'}
			title="Thumbnails"
			aria-label="Thumbnails"
			onclick={() => explorerViewMode.set('thumbnails')}><Icon name="layout-grid" size={16} aria-hidden="true" /></button
		>
		<button
			id="explorer-view-list"
			class="tp-seg-btn"
			aria-pressed={$explorerViewMode === 'list'}
			title="List: sortable columns; right-click the header to choose them"
			aria-label="List"
			onclick={() => explorerViewMode.set('list')}><Icon name="list" size={16} aria-hidden="true" /></button
		>
	</div>
{/snippet}

<!--
	R22 round 9: HOW FULL IS THE DISK. `navigator.storage.estimate()` is a quota for the
	whole ORIGIN and not for the library alone, which is why it reads "used / quota" rather
	than claiming the library is responsible for all of it. Nothing renders where the
	browser does not implement it — a zero would be a claim, an absence is the truth.
-->
{#snippet storageChip()}
	{#if storage && !headerNarrow}
		<!--
			R22 round 13 P2: the reading is now the ENTRY POINT to the breakdown, which changes
			the argument above for letting it disappear below 700px - a control that DOES
			something cannot only exist on a wide screen. So the same action also has a row in
			this view's background menu and a row in Settings: three ways in, none of them lost
			on a phone, and the header still yields the space it always did.
		-->
		<button
			id="explorer-storage"
			type="button"
			class="ex-meter shrink-0 cursor-pointer whitespace-nowrap"
			title={storageTitle(storage) + ' Click for the breakdown.'}
			onclick={openStorageModal}
			><!-- 38 NOTES-38 #24 (design page): storage as a small meter --><i
				class="ex-meter-bar"
				aria-hidden="true"
				style="--used: {storage.quota ? Math.min(100, Math.max(2, (storage.used / storage.quota) * 100)) : 0}%"
			></i>{fmtSize(storage.used)} / {fmtSize(storage.quota)}</button
		>
	{/if}
{/snippet}

<!--
	R22 round 9: ONE ROW OF THE LIST. Deliberately rendered here rather than in a separate
	component: a card and a row share nine handlers, six helpers and the inline-rename
	snippet, so a component would need thirty props to say the same thing — and the two
	would then drift on the next behaviour added to either. Every interaction below is the
	SAME function the card calls, so drag, touch-drag, the context menus, multi-select and
	double-click-to-open are the same behaviour by construction and not by imitation.
-->
{#snippet listRow(entry: any)}
	{@const isFolder = entry.kind === 'folder'}
	{@const item = entry.item}
	{@const folder = entry.folder}
	{@const id = isFolder ? folder.id : item.id}
	<!--
		`explorer-card` / `explorer-folder-card` are BEHAVIOURAL markers, not styling —
		nothing in any stylesheet matches them. Three handlers on #explorer-grid ask
		`closest('.explorer-card, .explorer-folder-card')` to tell a card from the
		background, so without them a row WAS background: a plain click selected it and
		`gridBackgroundClick` immediately deselected it, a press started a marquee on top
		of it, and a right-click opened the item menu only to have the background one
		replace it. A row IS a card in this view.
	-->
	<tr
		data-card-id={id}
		class:opacity-50={!!$explorerClipboard && isCutPending(id)}
		data-cut={!!$explorerClipboard && isCutPending(id) ? '1' : undefined}
		class="ex-row {isFolder ? 'explorer-folder-card' : 'explorer-card'} {isFolder && folder.deletedNode
			? 'ex-deleted-node'
			: ''} {isFolder && folder.ghost ? 'ex-deleted-ghost' : ''} {cardClass(selectedIds, $inspectedFile, selected, id)} {!isFolder &&
		openSceneHash &&
		item.hash === openSceneHash
			? 'explorer-open-scene'
			: ''} {!isFolder && (item.remoteScene || item.remoteItem || (item.deletedEntry && !item.restorable)) ? 'explorer-remote opacity-60' : ''} {dropFolder ===
			id && isFolder
			? 'ex-row-drop'
			: ''}"
		draggable={!(isFolder && folder.deletedNode && (folder.ghost || !folder.row))}
		title={isFolder
			? folder.ghost
				? 'Still in Library: holds deleted files'
				: folder.name
			: item.name}
		style:touch-action={tDragging ? 'none' : 'pan-y'}
		ondragstart={(e) => (isFolder ? onFolderDragStart(e, folder) : onItemDragStart(e, item))}
		ondragover={(e) => isFolder && dragOverInto(e, folder.id)}
		ondragleave={() => isFolder && (dropFolder = null)}
		ondrop={(e) => isFolder && dropInto(e, folder.id)}
		onpointerdown={(e) => !isFolder && onCardPointerDown(e, item)}
		onpointermove={(e) => !isFolder && onCardPointerMove(e)}
		onpointerup={(e) => !isFolder && onCardPointerUp(e)}
		onpointercancel={() => (clearTimeout(tPressTimer), explorerTouchEnd())}
		use:ownMenu={{
			menu: (e) => (isFolder ? folderMenu(e, folder, false) : itemMenu(e, item)),
			hold: isFolder ? (x, y) => folderMenu(holdEvent(x, y), folder, false) : null
		}}
		onclick={(e) => (isFolder ? onFolderCardClick(e, folder) : onCardClick(e, item))}
		ondblclick={() => (isFolder ? openFolder(folder.id) : openItem(item))}
	>
		{#each shownColumns as col, ci (col.key)}
			<td
				class="ex-cell {col.numeric ? 'text-right tabular-nums' : ''}"
				data-col={col.key}
				style:width="{columnPx[ci]}px"
			>
				{#if col.key === 'name'}
					<span class="flex min-w-0 items-center gap-1.5">
						{#if isFolder}
							<span class="shrink-0 {mutedFolder(folder) ? MUTED_ICON : 'ico-folder'}"
								><Icon name="folder" size={16} aria-hidden="true" /></span
							>
						{:else if thumbFor(item)}
							<img
								src={thumbFor(item)}
								alt=""
								class="h-4 w-4 shrink-0 rounded-sm object-cover {mutedItem(item) ? MUTED_IMG : ''}"
							/>
						{:else}
							<span
								class="shrink-0 {mutedItem(item) ? MUTED_ICON : (KIND_COLORS[item.kind] ?? 'text-text-muted')}"
								><Icon name={KIND_ICONS[item.kind] ?? 'package'} size={16} /></span
							>
						{/if}
						{#if (editing?.mode === 'rename' && editing.inGrid && (editing.cardId ?? editing.folderId) === id) || (editing?.mode === 'rename-item' && editing.itemId === id) || (editing?.mode === 'rename-scene' && editing.itemId === id) || (editing?.mode === 'rename-chat' && editing.itemId === id) || (editing?.mode === 'rename-prefab' && editing.prefabId === item?.prefabId) || (editing?.mode === 'rename-prefab-folder' && editing.cardId === id)}
							{@render cardEdit()}
						{:else}
							<span
								class="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap {(
									isFolder ? mutedFolder(folder) : mutedItem(item)
								)
									? 'text-text-faint'
									: 'text-text-2'}">{isFolder ? folder.name : item.name}</span
							>
						{/if}
						<!-- the same status the card carries in its corners, folded into ONE inline dot:
						     a row has no corners, and four possible dots on one line is noise. The
						     precedence is the card's own, top to bottom. -->
						{#if !isFolder && item.behavior}
							<span
								class="explorer-animated shrink-0 text-icon-warning"
								title={behaviorTitle(item.behavior)}
								data-behavior={item.behavior.type}
							><Icon name="play" size={16} aria-hidden="true" /></span>
						{/if}
						{#if !isFolder}
							{#if item.volumeItem}
								<span
									class="ex-dot explorer-mount-dot bg-icon-image"
									title={'In the mounted project “' + (item.volumeName ?? '') + '”: not in your library'}
								></span>
							{:else if openSceneHash && item.hash === openSceneHash}
								<span class="ex-dot bg-ink-good" title="The scene you have open"></span>
							{:else if item.remoteScene}
								<span
									class="ex-dot bg-icon-accent"
									title="In this project, not on this device yet. Open it to download it"
								></span>
							{:else if item.remoteItem}
								<span
									class="ex-dot {$unavailableHashes.has(item.hash)
										? 'bg-ink-bad'
										: $pendingPulls.has(item.hash)
											? 'animate-pulse bg-ink-warn'
											: 'bg-icon-accent'}"
									title={$pendingPulls.has(item.hash) ? 'Downloading from peers…' : shareTitle(item)}
								></span>
							{:else if sharingOn && isShared(item)}
								<span
									class="ex-dot {shareOf(item) === 'mine' ? 'bg-icon-audio' : 'bg-icon-accent'}"
									title={shareTitle(item)}
								></span>
							{:else if sharingOn && item.wasShared}
								<span class="ex-dot border border-border-strong" title={shareTitle(item)}></span>
							{/if}
							{#if item.kind === 'scene' && !item.remoteScene && staleScene($projectManifest, item.hash)}
								<span
									class="ex-dot bg-ink-warn"
									title={'An update of "' +
										staleScene($projectManifest, item.hash) +
										'" exists. This file is an older version'}
								></span>
							{/if}
							{#if item.kind === 'scene'}
								{@const roster = sceneRoster($peerScenes, $currentLevel, $sessionHost, item)}
								{#if roster.me || roster.peerIds.length}
									<span
										class="explorer-here ml-1 shrink-0 rounded-full bg-surface-active px-1 text-[9px] leading-4 text-text-2"
										title={rosterTitle(roster)}
										data-here={rosterCount(roster)}>{rosterCount(roster)} here</span
									>
								{/if}
							{/if}
							{#if fromLabel(item)}
								<span
									class="explorer-from ml-1 shrink-0 rounded-full bg-surface-active px-1 text-[9px] leading-4 text-text-2"
									title={fromTitle(item)}
									data-from={fromLabel(item)}>shared here by {fromLabel(item)}</span
								>
							{/if}
							{#if keptText(item)}
								<span
									class="explorer-kept-text ml-1 shrink-0 rounded-full bg-surface-active px-1 text-[9px] leading-4 text-text-2"
									title="Stored as text although its name says another kind. It downloads with .txt added."
									>kept as text</span
								>
							{/if}
						{:else if sharingOn && (folder.share === 'mine' || folder.share === 'peer')}
							<span
								class="ex-dot {folder.share === 'mine' ? 'bg-icon-audio' : 'bg-icon-accent'}"
								title={folder.share === 'mine'
									? 'Shared by you: peers see this folder, and anything you add to it'
									: 'Shared: a peer offered this folder'}
							></span>
						{/if}
					</span>
				{:else}
					<span class="overflow-hidden text-ellipsis whitespace-nowrap text-text-muted"
						>{cellText(entry, col.key)}</span
					>
				{/if}
			</td>
		{/each}
		<td class="ex-cell ex-cell-spacer" aria-hidden="true"></td>
	</tr>
{/snippet}

<!-- R22 round 9: the column header. Click sorts, right-click chooses columns. -->
{#snippet listHead()}
	<thead>
		<tr id="explorer-list-head" class="ex-head" use:ownMenu={(e) => columnMenu(e)}>
			{#each shownColumns as col, i (col.key)}
				<th
					class="ex-th {col.numeric ? 'text-right' : ''} {colDrag?.moved && colDrag.over === i
						? 'ex-th-over'
						: ''} {colDrag?.moved && colDrag.key === col.key ? 'ex-th-dragging' : ''}"
					data-col={col.key}
					style:width="{columnPx[i]}px"
				>
					<button
						class="ex-th-btn"
						data-col={col.key}
						title={col.always
							? 'Sort by ' + col.label.toLowerCase() + '. This column stays first'
							: 'Sort by ' + col.label.toLowerCase() + ' · drag sideways to reorder'}
						onpointerdown={(e) => colDragStart(e, col)}
						onclick={() => colHeaderClick(col.key)}
					>
						{col.label}<!--
							the indicator sits on the ACTIVE column only, so "which column is this
							sorted by" is answerable without reading a preference
						-->{#if ($explorerSort[listView] ?? {}).key === col.key}<span class="ex-sort"
								>{($explorerSort[listView] ?? {}).dir === -1 ? '▾' : '▴'}</span
							>{/if}
					</button>
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div
						class="ex-grip {colResize?.key === col.key ? 'ex-grip-on' : ''}"
						data-grip={col.key}
						title="Drag to resize · double-click to reset"
						style="touch-action: none"
						onpointerdown={(e) => colResizeStart(e, col, columnPx[i])}
						onpointermove={colResizeMove}
						onpointerup={colResizeEnd}
						onpointercancel={colResizeEnd}
						ondblclick={() => resetColumnWidth(listView, col.key)}
					></div>
				</th>
			{/each}
			<!-- the remainder. `table-layout: fixed` would otherwise share any surplus out
			     across the sized columns and quietly undo the last drag. -->
			<th class="ex-th ex-th-spacer" aria-hidden="true"></th>
		</tr>
	</thead>
{/snippet}

{#snippet identityChip()}
	{#if !hideIdentity}
	<!-- 21-I2 (locked answer 4): WHO AM I, compact and beside the search box —
	     Project ▸ Scene ●. It RETIRES 21-G9's own row, which spent a whole line
	     of a bottom dock on two words. The LOCATION crumbs inside the shell stay exactly
	     as they were: they answer a different question (which folder am I browsing).

	     `min-w-0` is what makes it TRUNCATE instead of shoving the search box off a
	     narrow dock (the documented flex trap: a flex item's min-width is `auto`, so it
	     refuses to shrink below its content). The search keeps its width; this absorbs
	     the shrinkage, and every segment carries a title so the full text is still
	     readable once it is clipped. -->
	<div id="explorer-identity" class="flex min-w-0 flex-1 items-center gap-0.5 text-[11px] font-normal">
		{#if projectEdit !== null}
			<input
				id="explorer-project-input"
				class="ui-input w-40 shrink py-0 text-[11px]"
				aria-label="Project name"
				value={projectEdit}
				use:focusSelect
				oninput={(e) => (projectEdit = e.currentTarget.value)}
				onkeydown={projectKeydown}
				onblur={commitProjectEdit}
			/>
		{:else}
			<button
				id="explorer-project"
				class="min-w-0 truncate rounded-sm px-1 py-0.5 font-medium hover:bg-surface-hover {$projectManifest.name
					? 'text-text-2'
					: 'italic text-text-faint'}"
				title={projectLabel + '. Click to rename this project'}
				onclick={startProjectEdit}>{projectLabel}</button
			>
		{/if}
		{#if $currentLevel?.name}
			<span class="shrink-0 px-0.5 text-text-faint" aria-hidden="true">▸</span>
			{#if sceneEdit !== null}
				<input
					id="explorer-scene-input"
					class="ui-input w-40 shrink py-0 text-[11px]"
					aria-label="Scene name"
					value={sceneEdit}
					use:focusSelect
					oninput={(e) => (sceneEdit = e.currentTarget.value)}
					onkeydown={sceneKeydown}
					onblur={commitSceneEdit}
				/>
			{:else}
				<button
					id="explorer-scene"
					class="min-w-0 truncate rounded-sm px-1 py-0.5 text-text hover:bg-surface-hover"
					title={'The scene you have open: ' +
						$currentLevel.name +
						'. Click to find its file, double-click to rename it'}
					onclick={revealOpenScene}
					ondblclick={startSceneEdit}
					use:ownMenu={sceneChipMenu}>{$currentLevel.name}</button
				>
				{#if openSceneFile}
					<!-- R5: the FILE half — the scene is the identity, this is where it is loaded
					     from right now, and a rename moves it -->
					<span
						id="explorer-scene-file"
						class="min-w-0 shrink truncate text-[10px] text-text-faint"
						title={'Loaded from ' + openSceneFile + '. Renaming the scene renames its files'}
						>[{openSceneFile}]</span
					>
				{/if}
			{/if}
			<!--
				R22 round 13 (user): "before this yellow dot should have lucid save icon, its
				standard, right? the icon should be gray if nothing to save". It is, so the
				icon is ALWAYS drawn beside an open scene and only its colour moves - a
				control that appears only when there is work to do is a control nobody learns
				where to find.

				It is a BUTTON, not decoration: a save affordance beside the thing it saves is
				what makes the icon standard, and it runs the SAME action Ctrl+S runs
				(shortcuts.js, 'Save scene'), so the key and the button cannot drift apart.
				Disabled while clean, which is also what greys it - no second colour rule.
			-->
			<button
				id="explorer-save-scene"
				class="shrink-0 rounded-sm p-0.5 {$sceneDirty ? 'text-ink-warn hover:bg-surface-hover' : 'text-text-faint'}"
				disabled={!$sceneDirty}
				title={$sceneDirty
					? 'Save "' + $currentLevel.name + keyLabel('" (Ctrl+S)')
					: 'Nothing to save - this scene matches the version its name points at'}
				aria-label={$sceneDirty ? 'Save scene' : 'Nothing to save'}
				onclick={saveOpenScene}><Icon name="save" size={16} aria-hidden="true" /></button
			>
			{#if $sceneDirty}
				<!-- the same signal the window title's asterisk uses (sceneIdentity.js) -->
				<span
					id="explorer-dirty"
					class="shrink-0 text-[9px] leading-none text-ink-warn"
					title="This scene has changes that are not in the version its name points at"
					aria-label="Unsaved changes">●</span
				>
			{/if}
		{/if}
	</div>
	{/if}
{/snippet}

{#snippet content()}
	<WindowShell
		key="explorer"
		mainLabel="Files"
		bind:this={shell}
		primaryLabel="folder tree"
		secondaryModes={[
			{ key: 'props', icon: 'ⓘ', label: 'Properties' },
			// showhide-v8 §2: one right handle, three tabs; a file's past has its own tab (scenes and images today)
			{ key: 'history', icon: '⟲', label: 'File history' },
			{ key: 'settings', icon: 'settings', label: 'Settings' }
		]}
	>
		{#snippet topbar()}
			<!-- 21-I2: the identity row that used to sit here is now the CHIP beside the
			     search box. What is left is the LOCATION trail — which folder am I in —
			     which is a different question and keeps its own cog toggle. -->
			{#if showBreadcrumb}
				<div id="explorer-crumbs" class="tp-noscrollbar flex items-center gap-0.5 overflow-x-auto whitespace-nowrap border-b border-border px-2 py-1 text-[11px] text-text-2">
					{#each crumbs as c, i (c.id ?? 'root')}
						{#if i > 0}<span class="px-0.5 text-text-faint">/</span>{/if}
						<button
							class="rounded-sm px-1 py-0.5 hover:bg-surface-hover {i === crumbs.length - 1 ? 'text-text' : ''}"
							onclick={() => openFolder(c.id)}>{c.label}</button
						>
					{/each}
					<!--
						R22 round 36 (user): "I like Lucid icon, could be used as just a button to toggle
						it". Round 13 read that as a Bin|Log tab strip, which cost the grid a whole row of
						height and put a scrollbar on the view it introduced. An icon on the END of the
						breadcrumb row costs NOTHING: the row exists, it is already one line tall, and
						`ml-auto` puts the toggle where a view control belongs — opposite the location.

						The breadcrumb is HIDEABLE, which is what sank this idea in round 13: the only way
						into the log must not sit behind a preference. It is not the only way in now — the
						same flag is a checked entry in the bin's background menu and on its tree row
						(`deletedViewItems`), which is a surface no preference can hide.

						`aria-pressed` drives the armed paint so the styling and the accessibility tree
						cannot disagree, and the counts the two tabs used to carry survive in its title.
					-->
					{#if inDeletedView}
						<button
							id="deleted-log-toggle"
							class="ex-crumb-toggle"
							aria-pressed={$explorerBinShowSpent}
							aria-label="Show cleaned-up files"
							disabled={!$deletedLogEnabled}
							title={$deletedLogEnabled
								? 'Show cleaned-up files: the record of deletions whose bytes are gone from this device (' +
									binCount +
									' of ' +
									logCount +
									' can be put back)'
								: 'The deleted files log is switched off in File settings'}
							onclick={() => explorerBinShowSpent.update((v: boolean) => !v)}
							><Icon name="history" size={16} aria-hidden="true" /></button
						>
					{/if}
				</div>
			{/if}
			{#if $activeFolder === 'prefabs'}<PrefabTagBar />{/if}
		{/snippet}
		{#snippet primary()}
		<!-- folder tree (106.6); width/collapse/side owned by WindowShell (197) -->
		<div id="explorer-tree" class="flex h-full flex-col text-xs" bind:clientHeight={treeColH}>
			<!--
				56 C13: THE HOST'S SESSION, one read-only root per connection, above everything (owner
				decision 2026-10-28e). The banner says where you are and where a save goes; the row has
				Save on host (editors; a viewer sees it disabled with the reason) and no unmount — leaving
				the session is what unmounts it. Rows came on join; bytes only on Open / Copy.
			-->
			{#if $sessionVolumes.length}
				<div id="explorer-sessions" class="flex shrink-0 flex-col gap-0.5 border-b border-border p-1">
					{#each $sessionVolumes as vol (vol.id)}
						<div class="session-banner rounded px-1.5 py-1 text-text-muted" data-session-banner={vol.id} role="status">
							You're in {vol.host}'s session · saves go to {vol.host} ({vol.role === 'viewer' ? 'view-only: Copy to my library' : 'Save on host'})
						</div>
						<div class="flex items-center whitespace-nowrap">
							<button
								class="w-4 shrink-0 text-text-faint"
								aria-label={expanded.has(volumeKey(vol.id)) ? 'Collapse' : 'Expand'}
								onclick={() => toggleExpand(volumeKey(vol.id))}
								>{vol.folders.length ? (expanded.has(volumeKey(vol.id)) ? '▾' : '▸') : ''}</button
							>
							<button
								data-session-volume={vol.id}
								class="min-w-0 flex-1 truncate rounded px-1.5 py-1 text-left {volScope?.volumeId === vol.id
									? 'ex-tree-on'
									: 'text-text-2 hover:bg-surface-hover'}"
								title={vol.name + ': read-only. Showing: ' + ((SHARE_SCOPE_LABELS as any)[vol.scope] ?? vol.scope) + ' (' + plural(vol.items.length, 'file') + ', ' + formatBytes(vol.items.reduce((n: number, i: any) => n + (i.size || 0), 0)) + '). Nothing is downloaded until you open or copy a file.'}
								ondragover={(e) => dragOverInto(e, volumeKey(vol.id))}
								ondragleave={() => (dropFolder = null)}
								ondrop={(e) => dropInto(e, volumeKey(vol.id))}
								onclick={() => openFolder(volumeKey(vol.id))}
							>
								<Icon name="users" size={16} class="mr-1.5 text-icon-image" aria-hidden="true" />{vol.name}
							</button>
							<button
								id={'session-save-' + vol.id}
								class="session-save shrink-0 rounded px-1 py-1 {vol.role === 'viewer'
									? 'cursor-default text-text-faint'
									: 'text-text-muted hover:bg-surface-hover hover:text-text-2'}"
								disabled={vol.role === 'viewer'}
								aria-label={'Save on host: ' + vol.host}
								title={vol.role === 'viewer'
									? "You're view-only in " + vol.host + "'s session. Use Copy to my library instead"
									: 'Save on host: save the session scene into ' + vol.host + "'s library"}
								onclick={() => void sessionRuntime().then((m) => m.saveOnHost(vol.id))}><Icon name="save" size={16} aria-hidden="true" /></button
							>
						</div>
						{#if expanded.has(volumeKey(vol.id))}
							{#each mountTree(vol) as row (row.folder.id)}
								<div class="flex items-center whitespace-nowrap" style="padding-left: {16 + row.depth * 14}px" role="treeitem" aria-selected={$activeFolder === row.folder.id} tabindex="-1">
									<button
										class="w-4 shrink-0 text-text-faint"
										aria-label={row.hasChildren ? 'Expand or collapse' : 'No subfolders'}
										onclick={() => toggleExpand(row.folder.id)}
										>{row.hasChildren ? (expanded.has(row.folder.id) ? '▾' : '▸') : ''}</button
									>
									<button
										data-vol-folder={row.folder.id}
										class="flex-1 truncate rounded px-1.5 py-1 text-left {$activeFolder === row.folder.id
											? 'ex-tree-on'
											: 'text-text-2 hover:bg-surface-hover'}"
										use:ownMenu={(e) => folderMenu(e, row.folder)}
										onclick={() => openFolder(row.folder.id)}
									>
										<Icon name="folder" size={16} class="ico-folder mr-1.5" aria-hidden="true" />{row.folder.name}
									</button>
								</div>
							{/each}
						{/if}
					{/each}
				</div>
			{/if}
			<!--
				R22 round 13 P3: MOUNTED PROJECTS, above Library and pinned there.

				"it would likely be better to be able to mount/unmount multiple projects and have
				 them above 'Library' with save icon and x icon, so current open project memory is
				 not affected."

				Above rather than beside the read-only roots at the bottom, because a mount is a
				place you WORK in: it holds real files, it can be edited, and it is the only root
				here whose contents belong to a different project. Pinned (its own scroller) so a
				long library tree cannot scroll the thing you mounted out of view.
			-->
			<div
				id="explorer-mounts"
				class="flex shrink-0 flex-col gap-0.5 border-b border-border p-1"
				use:measureChrome={{ list: '#explorer-mount-list', chrome: (px) => (MOUNTS_CHROME = px), height: (px) => (mountsH = px) }}
			>
				<!--
					R22 round 13 (user): "'mount project...' button should be always on top of
					mounted projects in Explorer".

					FIRST CHILD, so it is at a fixed place: below the list it moved down every time
					a project was mounted and back up on every unmount, and past four volumes the list
					scrolls, which put the way IN below the fold. The 140px ceiling moved WITH that:
					it belongs to the volume list below, not to the section, so the rows scroll under
					a button that never moves. `shrink-0` keeps the button its own height when the
					list is at full stretch.
				-->
				<button
					id="explorer-mount-add"
					class="shrink-0 whitespace-nowrap ex-side-btn"
					title="Browse another saved project's files here, without replacing the one you have open"
					onclick={openMountPicker}>＋ Mount project…</button
				>
				<!-- the volumes, in their OWN scroller: the ceiling belongs to the LIST, so a
				     long list scrolls under a button that never moves. It is `mountListMax`
				     rather than a flat 140 since the Library-floor rule — see LIBRARY_MIN:
				     140 was fine for one mount and, at three expanded, was 55% of a short
				     column all by itself. -->
				<div
					id="explorer-mount-list"
					class="flex min-h-0 flex-col gap-0.5 overflow-y-auto"
					style="max-height: {mountListMax}px"
					use:minimalScroll
				>
				{#each $mountedVolumes as vol (vol.id)}
					<div class="flex items-center whitespace-nowrap">
						<button
							class="w-4 shrink-0 text-text-faint"
							aria-label={expanded.has(volumeKey(vol.id)) ? 'Collapse' : 'Expand'}
							onclick={() => toggleExpand(volumeKey(vol.id))}
							>{vol.folders.length ? (expanded.has(volumeKey(vol.id)) ? '▾' : '▸') : ''}</button
						>
						<button
							data-mount={vol.id}
							class="min-w-0 flex-1 truncate rounded px-1.5 py-1 text-left {volScope?.volumeId === vol.id
								? 'ex-tree-on'
								: 'text-text-2 hover:bg-surface-hover'} {dropFolder === volumeKey(vol.id)
								? 'outline-solid outline-2 outline-accent'
								: ''}"
							title={(vol.missing
								? 'The saved project behind this mount is gone. These rows are what was read before it went'
								: 'A saved project, browsed from here. Your open project is not affected.') +
								(vol.dirty ? ', unsaved changes' : '')}
							use:ownMenu={(e) => mountMenu(e, vol)}
							ondragover={(e) => dragOverInto(e, volumeKey(vol.id))}
							ondragleave={() => (dropFolder = null)}
							ondrop={(e) => dropInto(e, volumeKey(vol.id))}
							onclick={() => openFolder(volumeKey(vol.id))}
						>
							<Icon name="hard-drive"
								size={16}
								class="mr-1.5 {vol.missing ? 'text-ink-warn' : 'text-icon-image'}"
								aria-hidden="true"
							/>{vol.name}{#if vol.dirty}<span class="mount-dirty text-ink-warn" title="Unsaved changes"
									>&nbsp;•</span
								>{/if}
						</button>
						<!-- the two icons the ask names. Save is LIT only while dirty: a mount with
						     nothing to write is not a save waiting to happen. -->
						<button
							id={'mount-save-' + vol.id}
							class="shrink-0 rounded px-1 py-1 {vol.dirty
								? 'text-ink-warn hover:bg-surface-hover'
								: 'cursor-default text-text-faint'}"
							disabled={!vol.dirty}
							aria-label={'Save ' + vol.name}
							title={vol.dirty
								? 'Write these files back into the saved project'
								: 'No unsaved changes'}
							onclick={() => void saveVolume(vol.id)}><Icon name="save" size={16} aria-hidden="true" /></button
						>
						<button
							id={'mount-unmount-' + vol.id}
							class="shrink-0 rounded px-1 py-1 text-text-muted hover:bg-surface-hover hover:text-text-2"
							aria-label={'Unmount ' + vol.name}
							title="Stop showing this project here. The saved project is not deleted"
							onclick={() => doUnmount(vol)}><Icon name="x" size={16} aria-hidden="true" /></button
						>
					</div>
					{#if expanded.has(volumeKey(vol.id))}
						{#each mountTree(vol) as row (row.folder.id)}
							{#if editing?.mode === 'rename' && !editing.inGrid && editing.volumeId === vol.id && editing.folderId === row.folder.folderId}
								{@render editRow(row.depth + 1)}
							{:else}
								<div
									class="flex items-center whitespace-nowrap"
									style="padding-left: {16 + row.depth * 14}px"
									role="treeitem"
									aria-selected={$activeFolder === row.folder.id}
									tabindex="-1"
									ondragover={(e) => dragOverInto(e, row.folder.id)}
									ondragleave={() => (dropFolder = null)}
									ondrop={(e) => dropInto(e, row.folder.id)}
								>
									<button
										class="w-4 shrink-0 text-text-faint"
										aria-label={row.hasChildren ? 'Expand or collapse' : 'No subfolders'}
										onclick={() => toggleExpand(row.folder.id)}
										>{row.hasChildren ? (expanded.has(row.folder.id) ? '▾' : '▸') : ''}</button
									>
									<button
										data-vol-folder={row.folder.id}
										class="flex-1 truncate rounded px-1.5 py-1 text-left {$activeFolder === row.folder.id
											? 'ex-tree-on'
											: 'text-text-2 hover:bg-surface-hover'} {dropFolder === row.folder.id
											? 'outline-solid outline-2 outline-accent'
											: ''}"
										draggable="true"
										ondragstart={(e) => onFolderDragStart(e, row.folder)}
										use:ownMenu={(e) => folderMenu(e, row.folder)}
										onclick={() => openFolder(row.folder.id)}
									>
										<Icon name="folder" size={16} class="ico-folder mr-1.5" aria-hidden="true" />{row
											.folder.name}
									</button>
								</div>
							{/if}
							{#if editing?.mode === 'create' && !editing.inGrid && editing.volumeId === vol.id && editing.parentId === row.folder.folderId}
								{@render editRow(row.depth + 2)}
							{/if}
						{/each}
						{#if editing?.mode === 'create' && !editing.inGrid && editing.volumeId === vol.id && editing.parentId === null}
							{@render editRow(1)}
						{/if}
					{/if}
				{/each}
				</div>
			</div>
			<!-- scrollable folder list; the roots below stay pinned to the bottom. It is the
			     MIDDLE of the column, so it is what the two pinned ends' ceilings protect
			     (LIBRARY_MIN) — and it carries an id because a rule about its height is only
			     as good as something's ability to measure it. -->
			<div
				id="explorer-folder-list"
				class="flex min-h-0 flex-1 flex-col gap-0.5 overflow-x-auto overflow-y-auto p-1"
				use:minimalScroll
			>
			<button
				id="explorer-root-row"
				class="whitespace-nowrap rounded px-2 py-1 text-left {$activeFolder === null && !search
					? 'ex-tree-on'
					: 'text-text-2 hover:bg-surface-hover'} {dropFolder === 'root' ? 'outline-solid outline-2 outline-accent' : ''}"
				ondragover={(e) => dragOverInto(e, 'root')}
				ondragleave={() => (dropFolder = null)}
				ondrop={(e) => dropInto(e, null)}
				onclick={() => openFolder(null)}><Icon name="house" size={16} class="mr-1.5 text-text-muted" aria-hidden="true" />Library</button
			>
			{#if editing?.mode === 'create' && !editing.inGrid && editing.parentId === null}
				{@render editRow(0)}
			{/if}
			{#each folderTree as row (row.folder.id)}
				{#if editing?.mode === 'rename' && !editing.inGrid && editing.folderId === row.folder.id}
					{@render editRow(row.depth)}
				{:else}
					<div
						class="flex items-center whitespace-nowrap"
						style="padding-left: {2 + row.depth * 14}px"
						role="treeitem"
						aria-selected={$activeFolder === row.folder.id}
						data-tree-folder={row.folder.id}
						tabindex="-1"
						ondragover={(e) => dragOverInto(e, row.folder.id)}
						ondragleave={() => (dropFolder = null)}
						ondrop={(e) => dropInto(e, row.folder.id)}
					>
						<button
							class="w-4 shrink-0 text-text-faint"
							onclick={() => toggleExpand(row.folder.id)}
							title={row.hasChildren ? (expanded.has(row.folder.id) ? 'Collapse' : 'Expand') : ''}
						>
							{row.hasChildren ? (expanded.has(row.folder.id) ? '▾' : '▸') : ''}
						</button>
						<button
							class="flex-1 rounded px-1.5 py-1 text-left {$activeFolder === row.folder.id
								? 'ex-tree-on'
								: 'text-text-2 hover:bg-surface-hover'} {dropFolder === row.folder.id ? 'outline-solid outline-2 outline-accent' : ''}"
							draggable="true"
							ondragstart={(e) =>
								onFolderDragStart(e, row.folder)}
							use:ownMenu={(e) => folderMenu(e, row.folder)}
							onclick={() => openFolder(row.folder.id)}
							ondblclick={() => toggleExpand(row.folder.id)}
						>
							<Icon name="folder" size={16} class="ico-folder mr-1.5" aria-hidden="true" />{row.folder.name}
						</button>
					</div>
				{/if}
				{#if editing?.mode === 'create' && !editing.inGrid && editing.parentId === row.folder.id}
					{@render editRow(row.depth + 1)}
				{/if}
			{/each}
			<!-- New folder + the read-only roots are pinned to the bottom together -->
			</div>
			<div class="flex shrink-0 flex-col gap-0.5 border-t border-border p-1" use:measureChrome={{ list: '#explorer-roots', chrome: (px) => (ROOTS_CHROME = px) }}>
				<button
					id="new-folder"
					class="whitespace-nowrap ex-side-btn"
					onclick={() => startCreate(typeof $activeFolder === 'string' && ($activeFolder === 'prefabs' || $activeFolder.startsWith('scene')) ? null : $activeFolder)}>＋ New folder</button
				>
				<!-- 21-G10: the divider became the grip. GraphTree's shape verbatim (pointer
				     events, capture, a MEASURED ceiling, dblclick to reset) — startRootsResize
				     carries the reasoning, including why dragging DOWN shrinks this. -->
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div
					id="explorer-roots-resize"
					class="my-0.5 h-1.5 shrink-0 cursor-ns-resize border-t border-border {rootsResizing
						? 'bg-accent/60'
						: 'hover:bg-surface-active'}"
					style="touch-action: none"
					title="Drag to resize this section (double-click to reset)"
					onpointerdown={startRootsResize}
					onpointermove={doRootsResize}
					onpointerup={endRootsResize}
					onpointercancel={endRootsResize}
					ondblclick={resetRootsH}
				></div>
				<div id="explorer-roots" class="flex flex-col gap-0.5 overflow-y-auto" style="max-height: {rootsH}px" use:minimalScroll>
					<button
						id="prefabs-folder"
						class="whitespace-nowrap rounded px-2 py-1 text-left {dropFolder === 'prefabs'
							? 'bg-accent/20 ring-1 ring-accent text-text'
							: $activeFolder === 'prefabs'
								? 'ex-tree-on'
								: 'text-text-2 hover:bg-surface-hover'}"
						title="Your prefab library. Drop a 3D object or a scene file here to make one. It keeps its own format."
						ondragover={(e) => {
							if (!canAccept(e)) return;
							e.preventDefault();
							e.stopPropagation();
							dropFolder = 'prefabs';
						}}
						ondragleave={() => (dropFolder = null)}
						ondrop={(e) => void dropToPrefabs(e)}
						onclick={() => openFolder('prefabs')}><Icon name="boxes" size={16} class="ico-prefab mr-1.5" aria-hidden="true" />Prefabs</button
					>
					<button
						id="packs-folder"
						class="whitespace-nowrap rounded px-2 py-1 text-left {$activeFolder === 'packs'
							? 'ex-tree-on'
							: 'text-text-2 hover:bg-surface-hover'}"
						title="Asset packs. Click to list them, double-click to expand the tree"
						onclick={() => openFolder('packs')} ondblclick={togglePacks}><Icon name="package-open" size={16} class="mr-1.5 text-text-muted" aria-hidden="true" />Packs {packsExpanded ? '▾' : '▸'}</button
					>
					{#if packsExpanded}
						{#each shownPacks as pack (pack.name)}
							{#if editing?.mode === 'rename-pack' && editing.packName === pack.name}
								{@render editRow(1)}
							{:else}
							<button
								data-pack={pack.name}
								class="whitespace-nowrap rounded px-2 py-1 text-left {dropFolder === 'pack:' + pack.name
									? 'bg-accent/20 text-text ring-1 ring-accent'
									: $activeFolder === 'pack:' + pack.name
										? 'ex-tree-on'
										: 'text-text-muted hover:bg-surface-hover'}"
								style="padding-left: 22px"
								title={pack.source === 'default'
									? (pack.license ? pack.title + ' · ' + pack.license : pack.title) + ', built in'
									: (pack.license ? pack.title + ' · ' + pack.license : pack.title) +
										'. Drop library files or folders here to add them'}
								use:ownMenu={(e) => packRowMenu(e, pack)}
								ondragover={(e) => {
									if (!canAccept(e) || pack.source === 'default') return;
									e.preventDefault();
									e.stopPropagation();
									dropFolder = 'pack:' + pack.name;
								}}
								ondragleave={() => (dropFolder = null)}
								ondrop={(e) => void dropIntoPack(e, pack)}
								onclick={() => openFolder('pack:' + pack.name)}
							>
								<Icon name="package-open" size={16} class="mr-1.5 text-text-faint" aria-hidden="true" />{pack.title}
							</button>
							{/if}
						{/each}
						{#if shownPacks.length === 0}
							<span class="px-2 py-1 text-[10px] italic text-text-faint" style="padding-left: 22px">No packs</span>
						{/if}
					{/if}
					<button
						id="scene-folder"
						class="whitespace-nowrap rounded px-2 py-1 text-left {$activeFolder === 'scene'
							? 'ex-tree-on'
							: 'text-text-2 hover:bg-surface-hover'}"
						title="Assets the shared scene uses right now: identical on every peer"
						onclick={() => openFolder('scene')} ondblclick={toggleScene}><Icon name="globe" size={16} class="mr-1.5 text-text-muted" aria-hidden="true" />Scene {sceneExpanded ? '▾' : '▸'}</button
					>
					{#if sceneExpanded}
					{#each ['audio', 'config', 'textures', 'splats', 'chats', 'references', 'generated'] as sub}
						<button
							class="whitespace-nowrap rounded px-2 py-1 text-left {$activeFolder === 'scene:' + sub
								? 'ex-tree-on'
								: 'text-text-muted hover:bg-surface-hover'}"
							style="padding-left: 22px"
							onclick={() => openFolder('scene:' + sub)}
						>
							<Icon name="folder" size={16} class="ico-folder mr-1.5" aria-hidden="true" />{sub} ({$sceneAssets.filter((a) => a.group === sub).length})
						</button>
					{/each}
					{/if}
					<!-- R22 round 7: the bin sits BELOW Scene. It is the least-used pinned row,
					     and a destructive place belongs under the things you reach for rather
					     than above them. Still hidden while empty — EXCEPT during a drag (round
					     11), because a row you cannot see is a row you cannot drop on, and the
					     very first delete-by-drag is exactly the one that finds the bin empty.

					     R22 round 13 (user): ONE ROOT NOW. The Deleted log used to be a second
					     root beside this one, which claimed two places in the tree for what
					     `partitionDeleted` proves is one array read twice; the split moved onto
					     the tabs at the top of the view. So the count and the gate below are the
					     size of the PLACE (`deletedRootCount` / `showDeletedRoot`), not of the
					     bin — see the comment on those. -->
					{#if showDeletedRoot}
						<button
							id="deleted-folder"
							class="whitespace-nowrap rounded px-2 py-1 text-left {binDropActive
								? 'bg-danger/30 text-text ring-1 ring-ink-bad'
								: binScope.inBin
									? 'ex-tree-on'
									: 'text-text-2 hover:bg-surface-hover'}"
							title={($deletedLogEnabled && logCount !== binCount
								? logCount +
									' deleted, of which ' +
									binCount +
									' can still be restored. '
								: '') +
								'Files removed from the project. Restore them, or free the disk. Drop files or folders here to delete them.'}
							onclick={() => openFolder('deleted')}
							use:ownMenu={deletedRowMenu}
							ondragover={(e) => {
								// R22 round 36: not for something already in here — see `binDragging`
								if (binDragging || !canAccept(e)) return;
								e.preventDefault();
								e.stopPropagation();
								binDropActive = true;
							}}
							ondragleave={() => (binDropActive = false)}
							ondrop={(e) => void dropToBin(e)}
							><Icon name="trash-2" size={16} class="mr-1.5 text-text-muted" aria-hidden="true" />Deleted
							{#if libraryDragging && !deletedRootCount}
								<span class="text-text-faint">(drop here)</span>
							{:else}
								<span class="text-text-faint">({deletedRootCount})</span>
							{/if}</button
						>
					{/if}
				</div>
			</div>
		</div>
		{/snippet}
		{#snippet main()}
		<!-- item grid (+ subfolder cards, 106.7); click empty space to deselect (197b) -->
		<!-- svelte-ignore a11y_click_events_have_key_events a11y_no_noninteractive_element_interactions a11y_no_noninteractive_tabindex a11y_no_static_element_interactions -->
		<!-- 21-H3: `select-none` is half the cure for the native text drag (see
		     onGridPointerDown); the inline name inputs opt back in with `select-text`. -->
		<div
			bind:this={gridEl}
			id="explorer-grid"
			data-list-focus
			class="relative h-full min-w-0 select-none overflow-y-auto p-1 outline-hidden"
			style="scrollbar-gutter: stable"
			use:minimalScroll
			tabindex="-1"
			use:ownMenu={gridMenu}
			onclick={gridBackgroundClick}
			onpointerdown={onGridPointerDown}
			onkeydown={gridKeydown}
			role="region"
		>
			<!--
				R22 round 11 — THE QUESTION, WHERE THE FILES ARE. Sticky at the top of the
				scrolling grid rather than floating over the viewport; see `askInExplorer`.
				It stops `click` and `pointerdown` because #explorer-grid answers both — the
				background click deselects and the press starts a marquee — and answering a
				question is neither of those. (`onGridPointerDown` already ignores presses
				inside a `button`, so only the strip's own body needed it.)
			-->
			{#if confirmStrip}
				<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
				<div
					id="explorer-confirm"
					class="ex-confirm"
					onclick={(e) => e.stopPropagation()}
					onpointerdown={(e) => e.stopPropagation()}
					onkeydown={(e) => {
						if (e.key !== 'Escape') return;
						e.stopPropagation();
						confirmStripNo();
					}}
				>
					<span class="ex-confirm-icon {confirmStrip.safe ? 'ex-confirm-icon--safe' : ''}"
						><Icon name={confirmStrip.icon ?? 'trash-2'} size={16} /></span
					>
					<span class="ex-confirm-text">
						<span class="ex-confirm-title">{confirmStrip.title}</span>
						<span class="ex-confirm-detail">{confirmStrip.detail}</span>
					</span>
					<!--
						R22 round 13: the PRIMARY is not always the destructive answer. Unmounting a
						dirty mount asks save / discard / cancel, and the answer that loses nothing
						is the one that should be focused, wear the calm colour and take Enter — so
						`safe` moves the red one button to the right, onto the alt.
					-->
					<button
						id="explorer-confirm-yes"
						class="ex-confirm-yes {confirmStrip.safe ? 'ex-confirm-safe' : ''}"
						use:focusConfirmBtn={!confirmStrip.focusNo}
						onclick={confirmStripYes}>{confirmStrip.confirmLabel}</button
					>
					{#if confirmStrip.altLabel}
						<button id="explorer-confirm-alt" class="ex-confirm-yes" onclick={confirmStripAlt}
							>{confirmStrip.altLabel}</button
						>
					{/if}
					<button id="explorer-confirm-no" class="ex-confirm-no" use:focusConfirmBtn={!!confirmStrip.focusNo} onclick={confirmStripNo}>Cancel</button>
					{#if !confirmStrip.noSettings}
						<button
							id="explorer-confirm-settings"
							class="ex-confirm-settings"
							title="Open the file settings: the recycle bin, and whether deleting asks at all"
							onclick={openFileSettings}>File settings</button
						>
					{/if}
				</div>
			{:else if shareAsk}
				<!--
					R22 round 30 C2 — the OFFER, on the delete strip's layout with a neutral
					modifier: the red belongs to the destructive question, and wearing it here
					would make sharing a file look like losing one.
				-->
				<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
				<div
					id="explorer-share-ask"
					class="ex-confirm ex-confirm--ask"
					onclick={(e) => e.stopPropagation()}
					onpointerdown={(e) => e.stopPropagation()}
					onkeydown={(e) => {
						if (e.key !== 'Escape') return;
						e.stopPropagation();
						answerShareAsk('keep');
					}}
				>
					<span class="ex-confirm-icon ex-ask-icon"><Icon name="share-2" size={16} aria-hidden="true" /></span>
					<span class="ex-confirm-text">
						<span class="ex-confirm-title">
							{#if shareAsk.kind === 'connect'}Share your {shareAsk.items.length} file{shareAsk
									.items.length === 1
									? ''
									: 's'} with the session?{:else if shareAsk.items.length === 1}Share “{shareAsk
									.items[0].name}” with the session?{:else}Share {shareAsk.items.length} new files with
								the session?{/if}
						</span>
						<span class="ex-confirm-detail">
							{shareAsk.kind === 'connect'
								? 'They are only on this device. Only shared files are visible to peers.'
								: 'Only shared files are visible to peers. Everything else stays on this device.'}
						</span>
					</span>
					<!--
						ONE box for BOTH standing rules — checked, Share means "always" and Keep local
						means "never". It sits between the question and the answers because that is the
						reading order: you decide whether this is a rule, then which way it goes. Stash
						ignores it (see `resolveShareAsk`) — a one-off act is not a policy.
					-->
					<label
						class="ex-ask-remember"
						title="Share: every file on this device is shared now, and every file you add later. Keep local: nothing is shared automatically and you are not asked again. Change it any time in File settings."
					>
						<input
							id="explorer-share-remember"
							class="tp-check"
							type="checkbox"
							checked={shareRemember}
							onchange={(e) => (shareRemember = e.currentTarget.checked)}
						/>
						Apply to all my files, now and from now on
					</label>
					<button
						id="explorer-share-yes"
						class="ex-confirm-yes ex-ask-yes"
						use:focusIfInExplorer
						onclick={() => answerShareAsk('share')}
						>{shareAsk.items.length === 1 ? 'Share' : 'Share all'}</button
					>
					<button id="explorer-share-no" class="ex-confirm-no" onclick={() => answerShareAsk('keep')}
						>Keep local</button
					>
					{#if shareAsk.kind === 'connect'}
						<!--
							The destructive option keeps round 7's ritual: the button becomes the
							question and the second press is the answer. No modal — this strip IS the
							place the question is asked.
						-->
						<button
							id="explorer-share-stash"
							class="ex-confirm-no"
							title="Save your library into a session, then take the session's files instead"
							onclick={() => {
								if (!shareStashArmed) {
									shareStashArmed = true;
									return;
								}
								resolveShareAsk('stash');
							}}
							>{shareStashArmed ? 'Really replace my library?' : 'Stash mine'}</button
						>
					{/if}
					<button
						id="explorer-share-settings"
						class="ex-confirm-settings"
						title="Open the file settings: what happens to files you add during a session"
						onclick={openFileSettings}>File settings</button
					>
				</div>
			{/if}
			<!--
				R22 round 13's `#explorer-bin-tabs` strip is GONE (round 36). Reported: "Bin/Log
				toggle adds a scrollbar" — the strip sat inside the grid column and cost it a row of
				height, which a view that is mostly a list can least afford. The two readings it
				switched between are one flag now (`explorerBinShowSpent`), and the flag lives where
				a view control costs nothing: the breadcrumb row above, and a checked entry in the
				bin's own menus. See `deletedRootCount` for why the navigable-log ruling was reversed.
			-->
			{#if !pendingCard && childFolders.length === 0 && gridItems.length === 0}
				{#if openPack && $openPackLoading}
					<!-- QW: first open of a pack fetches its item list from the CDN — show a
					     real loading state instead of "no items" (or the stale previous list) -->
					<div id="pack-loading" class="flex items-center justify-center gap-2 p-6 text-xs text-text-muted">
						<Icon name="loader-circle" size={16} class="animate-spin" aria-hidden="true" /> Loading pack contents…
					</div>
				{:else if openPack && openPack.source === 'default' && openPack.zip}
					<!-- RP: a zip-only pack (audio-essentials) has no browsable item list —
					     its open view IS the install prompt (right-click-only was undiscoverable) -->
					<div class="flex flex-col items-center gap-2 p-6 text-center">
						<span class="text-4xl text-text-2"><Icon name="gift" size={16} aria-hidden="true" /></span>
						<span class="text-sm text-text-2">"{openPack.title}" installs into your local library.</span>
						<button
							id="pack-install"
							class="rounded-sm bg-accent-fill px-3 py-1.5 text-sm text-on-accent hover:brightness-110 disabled:opacity-50"
							disabled={installingPack}
							onclick={() => installZipPack(openPack)}
						><Icon name="download" size={16} class="mr-1" aria-hidden="true" />{installingPack ? 'Installing…' : `Install ${openPack.title}`}</button>
					</div>
				{:else}
				<!-- 38 NOTES-38 #24 (design page): an empty view is an EmptyState, not italic text -->
				<EmptyState
					compact
					icon={volScope ? 'hard-drive' : $activeFolder === 'prefabs' ? 'package' : 'folder-open'}
					title={volScope ? 'Nothing here' : 'Nothing here yet'}
					description={volScope
						? volume?.missing
							? 'The saved project behind this mount is gone. Unmount it, or save it back to store it again.'
							: 'This folder of the mounted project is empty.'
						: $activeFolder === 'prefabs'
						? 'No prefabs yet. Right-click an object and Save as prefab.'
						: $activeFolder === 'packs' ? 'No packs. Right-click here to import a pack (.zip) or load one from a URL.'
						: typeof $activeFolder === 'string' && $activeFolder.startsWith('pack:') ? 'This pack has no items.'
						: typeof $activeFolder === 'string' && $activeFolder.startsWith('scene') ? 'No shared assets in this scene group yet.' : 'Drop images, audio, text or 3D files here, or add them from this device.'}
					actionLabel={canAddFilesAt($activeFolder ?? null) && !volume?.missing ? 'Add files…' : ''}
					onaction={() => pickFiles($activeFolder ?? null)}
					data-testid="explorer-empty"
				/>
				{/if}
			{:else}
				<!-- fixed-width columns (not 1fr) so cards don't resize/jiggle when the
				     Properties sidebar toggles main's width -->
				<!--
					R22-R8: with the Logs pane open the body becomes two columns — the cards and the
					log. The split is CSS rather than measured JS: `.ex-split` is a flex row, the log
					takes a fixed 300px, and at <=640px the cards hide and the log takes the whole
					drawer ("if limited space, then it takes entire explorer drawer"). No
					ResizeObserver, and nothing to get wrong on a re-dock.
				-->
				<div class="ex-split" class:ex-split-on={logOpen}>
				{#if $explorerViewMode === 'list'}
					<!--
						R22 round 9: THE LIST. A real <table>, because that is what a sortable grid of
						columns IS — the header/row relationship comes with it, and so does column
						width agreement between the head and every row, which a flexbox imitation has
						to keep in step by hand.
					-->
					<div class="ex-list" use:minimalScroll>
						{#if pendingCard}
							<!-- 21-G10: name it where it will appear, in this view too — a placeholder
							     that only exists in one of two layouts is a trap. -->
							<div id="explorer-new-card" class="ex-new flex items-center gap-1.5">
								<span class={pendingCard === 'create' || pendingCard === 'new-prefab-folder' ? 'ico-folder' : 'text-text-muted'}>
									{#if pendingCard === 'create' || pendingCard === 'new-prefab-folder'}
										<Icon name="folder" size={16} aria-hidden="true" />
									{:else}
										<Icon name={KIND_ICONS.scene} size={16} />
									{/if}
								</span>
								{@render cardEdit()}
							</div>
						{/if}
						<table class="ex-table" style:min-width="{tableMinPx}px">
							{@render listHead()}
							{#if deletedGroups}
								<!-- grouped bin: one SECTION per deleter, collapsible. The rows inside a
								     section are the same rows in the same order the sort produced.

								     R22 round 36: the FOLDER NODES sit above the sections, ungrouped. A node
								     is a place, and a place has no single deleter to file it under — the
								     files inside it may have been thrown away by three different people. So
								     grouping keeps meaning exactly what it meant (compare who threw what
								     away) over the rows it can answer for, and "folders first" survives. -->
								{#if binFolderNodes.length}
									<tbody>
										{#each gridEntries.filter((e: any) => e.kind === 'folder') as entry (entry.folder.id)}
											{@render listRow(entry)}
										{/each}
									</tbody>
								{/if}
								{#each deletedGroups as group (group.id)}
									<tbody>
										<tr class="ex-group">
											<td colspan={shownColumns.length + 1}>
												<button class="ex-group-btn" onclick={() => toggleGroup(group.id)}>
													<span class="ex-group-caret">{collapsedGroups.has(group.id) ? '▸' : '▾'}</span>
													{group.name}<span class="ex-group-n">{group.rows.length}</span>
												</button>
											</td>
										</tr>
										{#if !collapsedGroups.has(group.id)}
											{#each group.rows as row (row.id)}
												{@render listRow({ kind: 'item', item: row })}
											{/each}
										{/if}
									</tbody>
								{/each}
							{:else}
								<tbody>
									{#each gridEntries as entry (entry.kind === 'folder' ? 'f:' + entry.folder.id : 'i:' + entry.item.id)}
										{@render listRow(entry)}
									{/each}
								</tbody>
							{/if}
						</table>
						{#if !gridEntries.length && !pendingCard}
							<p class="px-2 py-3 text-[11px] text-text-faint">Nothing here.</p>
						{/if}
					</div>
				{:else}
				<div class="ex-cards grid grid-cols-[repeat(auto-fill,96px)] justify-start gap-1" use:minimalScroll>
					{#if pendingCard}
						<!-- 21-G10: name it where it will appear. A placeholder card, not a modal and
						     not a browser prompt — Esc removes it having created nothing. -->
						<div
							id="explorer-new-card"
							class="explorer-folder-card flex flex-col items-center gap-1 rounded border border-dashed border-accent/70 bg-accent/5 p-1.5"
						>
							<span class="flex h-14 w-14 items-center justify-center {pendingCard === 'create' || pendingCard === 'new-prefab-folder' ? 'ico-folder' : 'text-text-muted'}">
								{#if pendingCard === 'create' || pendingCard === 'new-prefab-folder'}
									<Icon name="folder" size={32} aria-hidden="true" />
								{:else}
									<Icon name={KIND_ICONS.scene} size={32} />
								{/if}
							</span>
							{@render cardEdit()}
						</div>
					{/if}
					{#if !search && $activeFolder !== 'prefabs'}
						{#each childFolders as folder (folder.id)}
							<div
								data-card-id={folder.id}
								class="explorer-folder-card relative flex cursor-pointer flex-col items-center gap-1 rounded border p-1.5 {dropFolder === folder.id
									? 'border-accent bg-accent/10'
									: cardClass(selectedIds, null, selected, folder.id)} {folder.deletedNode
									? 'ex-deleted-node'
									: ''} {folder.ghost ? 'ex-deleted-ghost' : ''}"
								title={folder.ghost ? 'Still in Library: holds deleted files' : folder.name}
								role="button"
								tabindex="0"
								draggable={!(folder.deletedNode && (folder.ghost || !folder.row))}
								ondragstart={(e) =>
									onFolderDragStart(e, folder)}
								ondragover={(e) => dragOverInto(e, folder.id)}
								ondragleave={() => (dropFolder = null)}
								ondrop={(e) => dropInto(e, folder.id)}
								use:ownMenu={{ menu: (e) => folderMenu(e, folder, false), hold: (x, y) => folderMenu(holdEvent(x, y), folder, false) }}
								onclick={(e) => onFolderCardClick(e, folder)}
								ondblclick={() => openFolder(folder.id)}
								onkeydown={(e) => e.key === 'Enter' && openFolder(folder.id)}
							>
								{#if sharingOn && (folder.share === 'mine' || folder.share === 'peer')}
									<!-- R22-R2: a SHARED folder, same two colours as an item's dot. It matters
									     more here than on a file, because a shared folder also shares whatever
									     you drop into it later. -->
									<span
										class="explorer-share-dot absolute bottom-1 left-1 h-2 w-2 {folder.share === 'mine' ? 'bg-icon-audio rotate-45 rounded-[1px]' : 'bg-icon-accent rounded-full'}"
										role="img"
										aria-label={folder.share === 'mine' ? 'Shared by you' : 'Shared by another person'}
										title={folder.share === 'mine'
											? 'Shared by you: peers see this folder, and anything you add to it'
											: 'Shared' + (ownerLabel(folder) ? ' by ' + ownerLabel(folder) : '') + ': a peer offered this folder'}
									></span>
								{/if}
								<!-- R22 round 2 (user): an unshared folder is quiet too — the ICON, not
								     just the name, because the icon is what the eye lands on in a grid. -->
								<span
									class="flex h-14 w-14 items-center justify-center {mutedFolder(folder)
										? MUTED_ICON
										: 'ico-folder'}"><Icon name="folder" size={32} aria-hidden="true" /></span
								>
								{#if editing?.mode === 'rename' && editing.inGrid && (editing.cardId ?? editing.folderId) === folder.id}
									{@render cardEdit()}
								{:else}
									<span
										class="w-full overflow-hidden text-ellipsis whitespace-nowrap text-center text-[10px] {mutedFolder(folder) ? 'text-text-faint' : 'text-text-2'}"
									>
										{folder.name}
									</span>
								{/if}
							</div>
						{/each}
					{/if}
					{#each gridItems as item (item.id)}
						<div
							data-card-id={item.id}
							class="explorer-card group relative flex cursor-grab flex-col items-center gap-1 rounded border p-1.5 {cardClass(
								selectedIds,
								$inspectedFile,
								selected,
								item.id
							)} {openSceneHash && item.hash === openSceneHash
								? 'explorer-open-scene ring-1 ring-ink-good'
								: ''} {item.remoteScene || item.remoteItem || (item.deletedEntry && !item.restorable) ? 'explorer-remote opacity-60' : ''}"
							draggable="true"
							role="listitem"
							title={item.name}
							style:touch-action={tDragging ? 'none' : 'pan-y'}
							ondragstart={(e) => onItemDragStart(e, item)}
							onpointerdown={(e) => onCardPointerDown(e, item)}
							onpointermove={onCardPointerMove}
							onpointerup={onCardPointerUp}
							onpointercancel={() => (clearTimeout(tPressTimer), explorerTouchEnd())}
							data-cut={!!$explorerClipboard && isCutPending(item.id) ? '1' : undefined}
							class:opacity-50={!!$explorerClipboard && isCutPending(item.id)}
							use:ownMenu={{ menu: (e) => itemMenu(e, item), hold: null }}
							onclick={(e) => onCardClick(e, item)}
							ondblclick={() => openItem(item)}
							ondragover={(e) => {
								if (item.kind !== 'prefab-folder') return;
								e.preventDefault();
								dropFolder = item.id;
							}}
							ondrop={(e) => item.kind === 'prefab-folder' && dropOnPrefabFolder(e, item)}
						>
							{#if openSceneHash && item.hash === openSceneHash}
								<!-- 21-G9: THIS is the scene you have open. The ring alone reads as a
								     selection at a glance, so the dot carries the meaning in words. -->
								<span
									class="explorer-open-dot absolute left-1 top-1 h-2.5 w-2.5 rounded-full bg-ink-good"
									title="The scene you have open"
								></span>
							{/if}
							{#if item.volumeItem}
								<!-- P3: THIS FILE LIVES IN A MOUNTED PROJECT, not in your library. Said on
								     the card because every other signal here (share dots, the stale-version
								     dot, the open-scene ring) describes a library record, and a row that
								     looks like one but answers no library operation is the confusing case. -->
								<span
									class="explorer-mount-dot absolute right-1 top-1 h-2.5 w-2.5 rounded-full bg-icon-image"
									title={'In the mounted project “' + (item.volumeName ?? '') + '”: not in your library'}
								></span>
							{/if}
							{#if item.remoteScene}
							<!-- P2a: a project scene whose bytes are not on this device. Dimmed rather
							     than hidden: the project agrees it exists, and opening it fetches it. -->
							<span
								class="explorer-remote-dot absolute right-1 top-1 h-2.5 w-2.5 rounded-full bg-icon-accent"
								title="In this project, not on this device yet. Open it to download it"
							></span>
						{/if}
						{#if item.remoteItem}
							<!-- R22-R1: a SHARED file whose bytes are not on this device. Same treatment
						     as a project scene one branch up, and for the same reason: the session
						     agrees it exists, so hiding it would be a worse lie than dimming it.
						     `$pendingPulls` is the only thing that distinguishes "not here" from "on
						     its way", which is what stops the card reading as dead when clicked. -->
							<span
								class="explorer-remote-dot absolute right-1 top-1 h-2.5 w-2.5 rounded-full {$unavailableHashes.has(item.hash) ? 'bg-ink-bad' : $pendingPulls.has(item.hash) ? 'animate-pulse bg-ink-warn' : 'bg-icon-accent'}"
								title={$pendingPulls.has(item.hash) ? 'Downloading from peers…' : shareTitle(item)}
							></span>
						{:else if sharingOn && isShared(item)}
							<!-- R22-R2: WHO CAN SEE THIS. Teal = shared by you, sky = a peer's. Bottom
						     LEFT because both top corners are taken (the open scene; the remote/stale
						     pair), and drawn only once something in the project is actually shared —
						     in a solo project the distinction is pure noise. -->
							<span
								class="explorer-share-dot absolute bottom-1 left-1 h-2 w-2 {shareOf(item) === 'mine' ? 'bg-icon-audio rotate-45 rounded-[1px]' : 'bg-icon-accent rounded-full'}"
								role="img"
								aria-label={shareOf(item) === 'mine' ? 'Shared by you' : 'Shared by another person'}
								title={shareTitle(item)}
							></span>
						{:else if sharingOn && item.wasShared}
							<!-- R22-R2: a copy whose owner stopped sharing it. Hash-addressing means we
						     never lost the file, and this says so rather than leaving it looking
						     identical to something that was never shared at all. -->
							<span
								class="explorer-unshared-dot absolute bottom-1 left-1 h-2 w-2 rounded-full border border-border-strong"
								title={shareTitle(item)}
							></span>
						{/if}
						{#if item.kind === 'scene' && !item.remoteScene && staleScene($projectManifest, item.hash)}
								<!-- 21-G2: this file is an OLD version — the project's pointer for its
								     scene moved past it. The manifest keeps every hash, so it still
								     opens; the dot just says "not the latest". -->
								<span
									class="absolute right-1 top-1 h-2.5 w-2.5 rounded-full bg-ink-warn"
									title={'An update of "' + staleScene($projectManifest, item.hash) + '" exists. This file is an older version'}
								></span>
							{/if}
							{#if item.kind === 'scene'}
								{@const roster = sceneRoster($peerScenes, $currentLevel, $sessionHost, item)}
								{#if roster.me || roster.peerIds.length}
									<!-- R4: WHO IS HERE. Bottom RIGHT, the one corner nothing else claims. A dot
									     per person in that person's own colour (emerald = you, the open-scene
									     dot's colour) and the count, names in the title. -->
									<span
										class="explorer-here absolute bottom-1 right-1 flex items-center gap-0.5 rounded-full bg-app/80 px-1 py-px text-[9px] leading-none text-text-2"
										title={rosterTitle(roster)}
										data-here={rosterCount(roster)}
									>
										{#if roster.me}<span class="h-1.5 w-1.5 rounded-full bg-ink-good"></span>{/if}
										{#each roster.peerIds.slice(0, 3) as id (id)}<span class="h-1.5 w-1.5 rounded-full" style:background={peerColor(id)}></span>{/each}
										<span>{rosterCount(roster)}</span>
									</span>
								{/if}
							{/if}
							{#if item.behavior}
								<!-- 33 P2: an ANIMATED, functional item (a door, a lid, a fan). Top LEFT: a
								     pack card has no scene dots, so that corner is free on every card that
								     can carry this. -->
								<span
									class="explorer-animated absolute left-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-app/80 text-icon-warning"
									title={behaviorTitle(item.behavior)}
									data-behavior={item.behavior.type}
								><Icon name="play" size={16} aria-hidden="true" /></span>
							{/if}
							{#if item.packEntry && item.glbUrl && $packCacheIndex.has(item.glbUrl)}
								<!-- 39 P5: DOWNLOADED. Bottom RIGHT: a pack card carries no roster or share dot. -->
								<span
									class="explorer-cached absolute bottom-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-app/80 text-ink-good"
									title={'Downloaded · ' + bytesLabel(cachedBytesOf(packItemUrls(item), $packCacheIndex)) + ' on this device'}
									data-cached-bytes={cachedBytesOf(packItemUrls(item), $packCacheIndex)}
								><Icon name="circle-check" size={16} aria-hidden="true" /></span>
							{/if}
							{#if item.packEntry}
								{#if packThumb(item)}
									<!-- N6: lazily resolve webp -> png -> screenshot via onerror; P2: cache the winner -->
									<img
										src={packThumb(item)}
										alt={item.name}
										onerror={() => packThumbError(item)}
										onload={(e) => packThumbOk(item, (e.currentTarget as HTMLImageElement).src)}
										class="h-14 w-14 rounded-sm object-cover"
									/>
								{:else}
									<span class="flex h-14 w-14 items-center justify-center rounded-sm bg-surface-active {KIND_COLORS[item.kind] ?? 'text-text-muted'}"><Icon name={KIND_ICONS[item.kind] ?? 'package'} size={32} /></span>
								{/if}
							{:else if thumbFor(item)}
								<!-- R22: the picture may be the item's OWN thumbnail or one a peer pushed
							     for a file we have not downloaded. Muted for a local file, so the
							     shared/local distinction reads on the artwork and not only on a dot. -->
								<img
									src={thumbFor(item)}
									alt={item.name}
									class="h-14 w-14 rounded-sm object-cover {mutedItem(item) ? MUTED_IMG : ''}"
								/>
							{:else}
								<span
									class="flex h-14 w-14 items-center justify-center rounded-sm bg-surface-active {mutedItem(item)
										? MUTED_ICON
										: (KIND_COLORS[item.kind] ?? 'text-text-muted')}"
								>
									<Icon name={KIND_ICONS[item.kind] ?? 'package'} size={32} />
								</span>
							{/if}
							{#if (editing?.mode === 'rename-item' && editing.itemId === item.id) || (editing?.mode === 'rename-scene' && editing.itemId === item.id) || (editing?.mode === 'rename-chat' && editing.itemId === item.id) || (editing?.mode === 'rename-prefab' && editing.prefabId === item.prefabId) || (editing?.mode === 'rename-prefab-folder' && editing.cardId === item.id)}
								{@render cardEdit()}
							{:else}
								<!-- R22-R2: the plan asks for local items in a distinct colour. Drawn only
							     while `sharingOn` — muting every name in a project that has never shared
							     anything would say nothing and cost legibility everywhere. -->
								<span
									class="w-full overflow-hidden text-ellipsis whitespace-nowrap text-center text-[10px] {mutedItem(item) ? 'text-text-faint' : 'text-text-2'}"
									title={item.name + ' — ' + shareTitle(item)}
								>
									{item.name}
								</span>
							{/if}
							{#if fromLabel(item)}
								<!-- who shared it, in words: the dots say HOW a file is shared, this says whose it is -->
								<span
									class="explorer-from w-full overflow-hidden text-ellipsis whitespace-nowrap text-center text-[9px] leading-3 text-text-faint"
									title={fromTitle(item)}
									data-from={fromLabel(item)}
									data-kept-text={keptText(item) ? '1' : undefined}
								>
									shared here by {fromLabel(item)}{keptText(item) ? ' · kept as text' : ''}
								</span>
							{/if}
						</div>
					{/each}
				</div>
				{/if}
				{#if logOpen}
					<div class="ex-log"><TransferLog mode="pane" bind:open={logOpen} /></div>
				{/if}
				</div>
			{/if}
			{#if mqRect}
				<!-- 21-H3: the band. An absolutely-positioned child of the (already
				     `relative`) grid, so it scrolls with the cards it is picking. -->
				<div
					id="explorer-marquee"
					class="pointer-events-none absolute z-20 rounded-xs border border-accent-text bg-accent/15"
					style="left: {mqRect.left}px; top: {mqRect.top}px; width: {mqRect.width}px; height: {mqRect.height}px"
				></div>
			{/if}
			{#if dropActive}
				<!--
					R22 round 10, REPORTED: with the grid scrolled down, this band stayed at the
					top. It is an absolutely-positioned child of #explorer-grid, which is the
					SCROLLER — so `inset-1` pins it to the top of the CONTENT, not of the visible
					area, and at 800px down it is drawn 800px above what you can see.

					The marquee above is absolute for the OPPOSITE reason (it must scroll with the
					cards it is picking), so the two cannot share a rule. Offsetting by scrollTop
					and taking the visible height keeps this one in view without `position: fixed`,
					which would be measured against any transformed or backdrop-filtered ancestor
					(the documented containing-block trap).
				-->
				<div
					id="explorer-drop-band"
					class="pointer-events-none absolute left-1 right-1 z-20 rounded-lg border-2 border-dashed border-accent bg-accent/10"
					style="top: {dropBandTop}px; height: {dropBandH}px"
				></div>
			{/if}
		</div>
		{/snippet}
		{#snippet secondary(mode)}
		{#if mode === 'props'}
			<div class="flex flex-col gap-2 p-2 text-xs text-text-2">
				{#if openPack}
					<!-- N6: pack-level properties + attribution -->
					<div class="flex flex-col gap-1 border-b border-border pb-2">
						<div class="flex items-center gap-2">
							<span class="text-text-muted"><Icon name="package-open" size={20} aria-hidden="true" /></span>
							<span class="min-w-0 flex-1 wrap-break-word font-semibold">{openPack.title}</span>
						</div>
						{#if openPack.license}<div class="text-[11px] text-text-muted">License: {licenseLabel(openPack.license)}</div>{/if}
						{#if openPack.copyright}<div class="text-[11px] text-text-muted">{openPack.copyright}</div>{/if}
						<button id="pack-attribution" class="ui-button-quiet mt-1 self-start" onclick={() => showPackAttribution(openPack)}>ⓘ Attribution / license</button>
						{#if packSourceUrl(openPack)}
							<a
								id="pack-source"
								class="ui-button-quiet mt-1 inline-flex items-center gap-1.5 self-start"
								href={packSourceUrl(openPack)}
								target="_blank"
								rel="noopener"
								title="Open the content source"
							><Icon name="external-link" size={16} aria-hidden="true" /> {packSourceLabel(packSourceUrl(openPack))}</a>
						{/if}
					</div>
				{/if}
				{#if selItem}
					<div class="flex items-center gap-2">
						{#if selItem.thumbnail}
							<img src={selItem.thumbnail} alt="" class="h-12 w-12 rounded-sm object-cover" />
						{:else}
							<span class="flex h-12 w-12 items-center justify-center rounded-sm bg-surface-active {KIND_COLORS[selItem.kind] ?? 'text-text-muted'}"
								><Icon name={KIND_ICONS[selItem.kind] ?? 'package'} size={24} /></span
							>
						{/if}
						<span class="min-w-0 flex-1 wrap-break-word font-semibold">{selItem.name}</span>
					</div>
					{#if selItem.kind === 'prefab'}
						<!-- 21-H2: a prefab's own facts. Size/Folder/Hash say nothing about it (it
						     is not a file in a folder), so it gets the numbers that do: what it
						     holds, and when it was last saved. -->
						<div id="prefab-facts" class="flex flex-col gap-1">
							<div class="flex gap-2"><span class="w-14 shrink-0 text-text-faint">Kind</span><span>prefab</span></div>
							<div class="flex gap-2">
								<span class="w-14 shrink-0 text-text-faint">Objects</span>
								<span id="prefab-objects">{selPrefab?.objects ?? 0}</span>
							</div>
							<div class="flex gap-2">
								<span class="w-14 shrink-0 text-text-faint">Mesh</span>
								<span id="prefab-tris"
									>{(selPrefab?.tris ?? 0).toLocaleString()} tris · {(selPrefab?.verts ?? 0).toLocaleString()} verts
									· {selPrefab?.meshes ?? 0} mesh{selPrefab?.meshes === 1 ? '' : 'es'}</span
								>
							</div>
							{#if selPrefab?.createdAt}
								<div class="flex gap-2">
									<span class="w-14 shrink-0 text-text-faint">Saved</span>
									<span id="prefab-saved">{new Date(selPrefab.createdAt).toLocaleString()}</span>
								</div>
							{/if}
							{#if selPrefab?.updatedAt}
								<div class="flex gap-2">
									<span class="w-14 shrink-0 text-text-faint">Updated</span>
									<span id="prefab-updated">{new Date(selPrefab.updatedAt).toLocaleString()}</span>
								</div>
							{/if}
							<PrefabDetails prefabId={selItem.prefabId} />
						</div>
					{:else}
					<div class="flex flex-col gap-1">
						<div class="flex gap-2"><span class="w-14 shrink-0 text-text-faint">Kind</span><span>{selItem.kind}</span></div>
						<div class="flex gap-2"><span class="w-14 shrink-0 text-text-faint">Size</span><span>{fmtSize(selItem.size)}</span></div>
						<div class="flex gap-2">
							<span class="w-14 shrink-0 text-text-faint">Folder</span>
							<span class="min-w-0 truncate" title={itemFolderPath}>{itemFolderPath}</span>
						</div>
						<!--
							R22 round 2 (user) — OWNER. "Owner" rather than "Created by" or "Author", on
							the DCC convention: Perforce, ShotGrid and ftrack all use owner for the person
							RESPONSIBLE for an asset, and keep created-by for provenance — which is
							exactly the distinction that matters here, because nothing in this app can say
							who MADE a file, only who put it into the project. The checkmark is the point
							of the third tier: it appears only when a cloud plugin vouched for an account.
						-->
						<div class="flex gap-2">
							<span class="w-14 shrink-0 text-text-faint">Owner</span>
							<span class="min-w-0 truncate" title={shareTitle(selItem)}>
								{ownerLabel(selItem) || 'You'}
							</span>
						</div>
						<div class="flex gap-2">
							<span class="w-14 shrink-0 text-text-faint">Sharing</span>
							<span class="min-w-0 truncate">
								{selItem.remoteItem
									? 'Shared \u2014 not downloaded'
									: shareOf(selItem) === 'mine'
										? 'Shared by you'
										: shareOf(selItem) === 'peer'
											? 'Shared'
											: selItem.wasShared
												? 'No longer shared'
												: 'Local only'}
							</span>
						</div>
						{#if selItem.createdAt}
							<div class="flex gap-2">
								<span class="w-14 shrink-0 text-text-faint">Added</span>
								<span>{new Date(selItem.createdAt).toLocaleString()}</span>
							</div>
						{/if}
						{#if selItem.hash}
							<div class="flex items-center gap-2">
								<span class="w-14 shrink-0 text-text-faint">Hash</span>
								<span class="min-w-0 flex-1 truncate font-mono text-[10px]" title={selItem.hash}>{selItem.hash.slice(0, 16)}…</span>
								<button class="ui-button-quiet shrink-0" title="Copy full hash" aria-label="Copy full hash" onclick={() => navigator.clipboard?.writeText(selItem.hash)}>⧉</button>
							</div>
						{/if}
						{#if itemDetails}
							<div class="flex gap-2"><span class="w-14 shrink-0 text-text-faint">Details</span><span>{itemDetails}</span></div>
						{/if}
					</div>
					{/if}
					<!-- N4: rotatable inline 3D preview + poly stats (behind the global toggle).
					     21-H2: prefabs render here too (the `prefabId` source), and the whole
					     block stands down while the POP-OUT window is open — two WebGL contexts
					     on the same tree is the reported double-click hang. `previewSuspended` is
					     RUNTIME state; `enable3dPreview` is the user's stored preference and is
					     never written here (fileWindows.js carries the reasoning). -->
					{#if (selItem.kind === 'object' || selItem.kind === 'prefab') && $enable3dPreview && !selItem.packEntry && $previewSuspended}
						<!-- 21-I3: the STILL, at the live preview's own size, instead of H2's text
						     note. One live viewport per asset is the DCC-standard answer and it is
						     what makes the suspension read as a deliberate hand-off rather than a
						     hole in the panel — the pane keeps its shape, and what it shows is
						     still this item. The id is unchanged: it is the anchor for "the pane
						     says where the preview went", which is still exactly what this is. -->
						<div id="preview-suspended" class="relative mt-1 overflow-hidden rounded-sm bg-app" style="height: 150px">
							{#if selItem.thumbnail}
								<img id="preview-suspended-thumb" src={selItem.thumbnail} alt={selItem.name} class="h-full w-full object-contain" />
							{:else}
								<div class="flex h-full w-full items-center justify-center text-text-faint">
									<Icon name="box" size={48} aria-hidden="true" />
								</div>
							{/if}
							<div class="pointer-events-none absolute inset-x-0 bottom-0 bg-app/60 px-2 py-1 text-center text-[10px] text-text-2">
								Previewing in its own window
							</div>
						</div>
					{:else if selItem.kind === 'audio' && !selItem.packEntry && !selItem.remoteItem}
						<!-- R22 round 11 (user): "plus same preview in properties as 3d preview for
						     objects". An object gets a live viewport in this pane; a sound got a
						     duration in text and no way to hear it. It is the SAME AudioPlayer the
						     preview window uses, in its compact face, so the two cannot drift —
						     the ModelPreview precedent one kind over. -->
						<div id="inline-audio" class="mt-1">
							{#key selItem.id}
								<AudioPlayer itemId={selItem.id} name={selItem.name} compact />
							{/key}
						</div>
					{:else if (selItem.kind === 'object' || selItem.kind === 'prefab') && $enable3dPreview && !selItem.packEntry}
						<div id="inline-preview" class="mt-1 overflow-hidden rounded-sm bg-app" style="height: 150px">
							{#key selItem.id}
								<ModelPreview
									itemId={selItem.kind === 'prefab' ? '' : selItem.id}
									prefabId={selItem.kind === 'prefab' ? selItem.prefabId : ''}
									name={selItem.name}
									onStats={(s) => (inlineStats = s)}
								/>
							{/key}
						</div>
						{#if inlineStats}
							<div class="flex gap-2 text-[11px]">
								<span class="w-14 shrink-0 text-text-faint">Mesh</span>
								<span class="text-text-2"
									>{inlineStats.tris.toLocaleString()} tris · {inlineStats.verts.toLocaleString()} verts · {inlineStats.meshes}
									mesh{inlineStats.meshes === 1 ? '' : 'es'}</span
								>
							</div>
						{/if}
					{/if}
					<div class="mt-1 flex flex-wrap gap-2">
						{#if selItem.kind === 'prefab'}
							<!-- 21-H2: the two things you actually do with a prefab, one click away;
							     the rest live on the card's right-click menu -->
							<button
								id="prefab-add"
								class="ui-button-quiet"
								onclick={() => {
									const p = prefabById(selItem.prefabId);
									if (p) instantiatePrefab(p);
								}}>Add to scene</button
							>
							<button id="prefab-rename" class="ui-button-quiet" onclick={() => startRenamePrefab(selItem)}>Rename</button>
							{#if $enable3dPreview}
								<button id="prefab-preview" class="ui-button-quiet" onclick={() => openItem(selItem)}>3D preview</button>
							{/if}
						{:else if selItem.packEntry}
							<button class="ui-button-quiet" onclick={() => openItem(selItem)}>Place in scene</button>
						{:else}
							<button class="ui-button-quiet" onclick={() => startRenameItem(selItem)}>Rename</button>
							{#if selItem.kind === 'text' || selItem.kind === 'image'}
								<button class="ui-button-quiet" onclick={() => openItem(selItem)}>{selItem.kind === 'text' ? 'Edit' : 'Preview'}</button>
							{:else if selItem.kind === 'object' && $enable3dPreview}
								<button class="ui-button-quiet" onclick={() => openItem(selItem)}>3D preview</button>
							{/if}
						{/if}
					</div>
					<!-- 47-cc0: where a free CC0 download came from (site / authors / licence / link) -->
					<Cc0Credit id="explorer-cc0-source" source={selItem.source} />
					<!-- showhide-v8 §2: a scene's Version history moved to the File history tab -->
					<!-- 46 P2: a model's import settings (per-asset override + Reimport); away for other kinds -->
					<ImportSettingsPanel item={selItem} />
				{:else if selected?.kind === 'folder'}
					{@const counts = folderCounts(selected.folder.id)}
					<div class="flex items-center gap-2">
						<span class="ico-folder"><Icon name="folder" size={20} aria-hidden="true" /></span>
						<span class="min-w-0 flex-1 wrap-break-word font-semibold">{selected.folder.name}</span>
					</div>
					<p class="text-text-muted">
						{counts.folders} folder{counts.folders === 1 ? '' : 's'}, {counts.items} item{counts.items === 1
							? ''
							: 's'}
					</p>
					<div class="mt-1 flex gap-2">
						<button class="ui-button-quiet" onclick={() => openFolder(selected.folder.id)}>Open</button>
						<button class="ui-button-quiet" onclick={() => startRename(selected.folder, false)}>Rename</button>
					</div>
				{:else}
					<p class="leading-relaxed text-text-muted">
						Select a folder or file (or right-click ▸ Properties) to see its details here.
					</p>
				{/if}
			</div>
		{:else if mode === 'history'}
			<!-- showhide-v8 §2: THE FILE HISTORY TAB. 21-G7's scene Version history (it renders itself away for every other
			     kind and for a pack card) and the image editor's versions; other kinds have no past yet (proposal B) -->
			<div id="explorer-file-history" class="flex flex-col gap-2 p-2 text-xs text-text-2">
				{#if selItem}
					<div class="flex items-center gap-2">
						<span class="min-w-0 flex-1 wrap-break-word font-semibold">{selItem.name}</span>
					</div>
					{#if selItem.kind === 'scene' && !selItem.packEntry}
						<VersionHistory item={selItem} onDownloadAll={downloadSceneVersions} />
					{:else if selItem.kind === 'image' && !selItem.packEntry}
						<ImageHistory item={selItem} />
					{:else}
						<p class="leading-relaxed text-text-muted">Scenes and images keep a history here. This kind of file has none yet.</p>
					{/if}
				{:else}
					<p class="leading-relaxed text-text-muted">Select a scene or an image to see its earlier versions here.</p>
				{/if}
			</div>
		{:else}
			<div class="flex flex-col gap-2 p-2 text-xs text-text-2">
				<label class="flex items-center gap-2">
					<input
						class="tp-check"
						type="checkbox"
						checked={singleClickOpen}
						onchange={(e) => {
							singleClickOpen = e.currentTarget.checked;
							safeStorage.setItem('explorerSingleClickOpen', String(singleClickOpen));
						}}
					/>
					Single-click opens folders
				</label>
				<label class="flex items-center gap-2">
					<input
						class="tp-check"
						type="checkbox"
						checked={showBreadcrumb}
						onchange={(e) => {
							showBreadcrumb = e.currentTarget.checked;
							safeStorage.setItem('explorerBreadcrumb', String(showBreadcrumb));
						}}
					/>
					Show path bar
				</label>
				<label class="flex items-center gap-2" title="Show a rotatable 3D preview for model items in Properties + on open">
					<input
						class="tp-check"
						type="checkbox"
						checked={$enable3dPreview}
						onchange={(e) => enable3dPreview.set(e.currentTarget.checked)}
					/>
					3D model preview
				</label>
				<!-- 21-H3: what a MULTI-selection does when it lands in the viewport -->
				<label
					class="flex items-center gap-2"
					title="Drop several selected cards on the same spot instead of spreading them out"
				>
					<input
						id="explorer-stack-on-drop"
						type="checkbox"
						checked={$stackOnDrop}
						onchange={(e) => stackOnDrop.set(e.currentTarget.checked)}
					/>
					Stack multiple drops on one spot
				</label>
				<!-- 21-I3 (locked answer 6): "Update from selection" replaces instantly and
				     offers an Undo. This puts the old prompt back for anyone who wants to be
				     asked — default OFF, and it lives beside the other Explorer prefs because
				     that is where the thing it governs lives. -->
				<label
					class="flex items-center gap-2"
					title="Ask before 'Update from selection' replaces a prefab's stored bytes"
				>
					<input
						id="explorer-confirm-prefab-update"
						class="tp-check"
						type="checkbox"
						checked={$confirmPrefabUpdate}
						onchange={(e) => confirmPrefabUpdate.set(e.currentTarget.checked)}
					/>
					Confirm before updating a prefab
				</label>
				<label class="flex items-center gap-2" title="Hide the bundled packs, showing only your imported ones">
					<input
						class="tp-check"
						type="checkbox"
						checked={hideBuiltinPacks}
						onchange={(e) => {
							hideBuiltinPacks = e.currentTarget.checked;
							safeStorage.setItem('explorerHideBuiltinPacks', String(hideBuiltinPacks));
						}}
					/>
					Hide built-in packs
				</label>
				{#if hiddenPacks.size > 0}
					<button class="ui-button-quiet self-start text-[11px]" onclick={showAllHiddenPacks}
						>Show {hiddenPacks.size} hidden pack{hiddenPacks.size === 1 ? '' : 's'}</button
					>
				{/if}
				<div class="mt-1 border-t border-border pt-2">
					<button class="ui-button-quiet w-full" onclick={() => packZipInput?.click()}>＋ Import pack (.zip)</button>
					<input bind:this={packZipInput} type="file" accept=".zip" class="hidden" onchange={onImportPackZip} />
				</div>
			</div>
		{/if}
		{/snippet}
	</WindowShell>
{/snippet}

{#if !$explorerClose}
	<!-- 21-G8: the "Import project as folder (.tp)…" picker — mounted whenever the
	     Explorer is open (the menu entry that clicks it can open from any view) -->
	<input bind:this={tpImportInput} type="file" accept=".tp" class="hidden" onchange={onImportTpFile} />
	<!-- 81 X1: "Add files…" (menus + the empty view) — routed like a drop (routeIncomingFiles) -->
	<input bind:this={addFilesInput} id="explorer-add-files" type="file" multiple class="hidden" aria-label="Add files" onchange={onAddFiles} />
	<!-- R22 round 13: the MOUNT picker's own .tp picker — a different intent (import into
	     Sessions, then mount) and therefore a different input; see `importRow` -->
	<input bind:this={tpMountInput} type="file" accept=".tp" class="hidden" onchange={onImportTpMount} />
	{#if docked}
		<div
			id="explorer-list"
			transition:fly={{ y: 300, duration: motionMs(200) }}
			class="tp-ui tp-dock-panel fixed inset-x-0 bottom-0 p-2 {dockVisible ? '' : 'hidden'}"
			data-dock-pane={$dockPaneOf['explorer']}
			style="z-index: var(--z-dock); height: {$dockHeight}px"
			data-key-scope="panel"
			aria-label="Explorer (docked)"
			ondragover={(e) => {
				if (canAccept(e)) return;
				e.preventDefault();
				markDropActive();
			}}
			ondragleave={() => (dropActive = false)}
			ondrop={onDrop}
			role="region"
		>
			<div
				class="resize-cue absolute -top-1 left-0 right-0 z-28 h-2 cursor-ns-resize hover:bg-accent/30"
				style="touch-action: none"
				title="Drag to resize"
				onpointerdown={startResize}
				onpointermove={doResize}
				onpointerup={endResize}
			></div>
			<DockTabs />
			{#snippet dockRow()}
				<span class="tp-dock-title"><Icon name="folder-tree" size={16} />Explorer</span>
				<!-- `shrink-0`: the identity chip beside it is the flex item that gives way.
				     W6 deliberately left this row's LAYOUT alone — its narrow-width behaviour
				     is explorer-header-panels' own measured contract, and the docked chrome
				     matches Flow's exactly (undock only, no ✕: a docked view is closed from
				     its TAB's right-click menu). -->
				<input
					id="explorer-search"
					class="tp-field tp-field-sm w-48 shrink-0"
					placeholder="Search assets…"
					aria-label="Search assets"
					bind:value={search}
				/>
				{@render filterChip()}
				{@render viewChip()}
				{@render logChip()}
				{@render storageChip()}
				{@render identityChip()}
			{/snippet}
			<!-- showhide-v8 §3 (owner: "when split view and short in space in width, header breaks and covers interface of
			     right window split"): in a SPLIT dock the row scrolls / drags sideways too, so it never runs into the other pane -->
			{#if $phoneShellActive || $dockPaneOf['explorer']}
				<!-- 40 F3: on the phone the toolbar SCROLLS sideways (ui/ScrollStrip) instead of
				     squeezing the project name to "Unt…" — every chip stays reachable -->
				<div class="mb-1" use:headerWidth>
					<ScrollStrip id="explorer-dock-strip" gap="var(--space-2)" label="Explorer tools">{@render dockRow()}</ScrollStrip>
				</div>
			{:else}
				<div class="mb-1 flex items-center gap-2" use:headerWidth>
					{@render dockRow()}
				</div>
			{/if}
			<div style="height: {$dockHeight - 44}px">
				{@render content()}
			</div>
		</div>
	{:else}
		<div
			id="explorer-window"
			class="ui-panel tp-ui tp-window fixed flex flex-col overflow-hidden"
			use:dragWindow={{ key: 'explorerWin', defaultRect: { left: 160, top: 120 } }}
			use:focusStack={'explorer'}
			use:tabbable={{ key: 'explorer', title: 'Explorer', openStore: explorerClose, isOpen: (v) => !v, close: () => explorerClose.set(true) }}
			use:bottomDockable={{ key: 'explorer' }}
			use:dockable={{ key: 'explorer' }}
			style="z-index: var(--z-window)"
			style:width="{effW}px"
			style:height="{effH}px"
			ondragover={(e) => {
				if (canAccept(e)) return;
				e.preventDefault();
				markDropActive();
			}}
			ondragleave={() => (dropActive = false)}
			ondrop={onDrop}
			role="region"
		>
			<!-- 38 R6: the one window header (ui/WindowChrome, tool). Its R22 ranking stays: the
			     search leaves first, then the word "Explorer" (the icon stands in); Dock and ✕
			     never leave -->
			<WindowChrome
				size="tool"
				bare
				dockedHead="tools"
				body={false}
				title="Explorer"
				headerClass="ui-panel-header move-handle cursor-move select-none"
				{headerAttrs}
				onclose={() => explorerClose.set(true)}
				closeLabel="Close the Explorer"
				closeAttrs={{ id: 'explorer-close', title: 'Close' }}
			>
				{#snippet heading()}
					<span class="wc-label" title="Explorer">{#if hideLabel}<Icon name="folder-tree" size={16} />{:else}Explorer{/if}</span>
					<!-- W6: the header's overflow lives HERE. The ✕ was never missing — every
					     item ahead of it was `shrink-0`, so the row's minimum width (~730px)
					     exceeded the window's own 420px minimum and the two trailing buttons
					     were pushed OUT of an `overflow-hidden` window: measured at winW 420,
					     the ✕ sat at x=743 against a right edge of 580, unhittable. That is the
					     "the Explorer has no close button" report. Clipping the search + chips
					     instead keeps Dock and ✕ inside the window at every width. -->
					<div class="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
					{#if !hideSearch}
						<input
							id="explorer-search"
							class="tp-field tp-field-sm w-44 shrink-0"
							placeholder="Search assets…"
							aria-label="Search assets"
							bind:value={search}
						/>
					{/if}
						{@render filterChip()}
						{@render viewChip()}
						{@render logChip()}
						{@render storageChip()}
						{@render identityChip()}
					</div>
				{/snippet}
				{#snippet actions()}
					<HeadDockPop key="explorer" title="Explorer" ondock={() => setDocked(true)} dockId="explorer-dock" />
				{/snippet}
			</WindowChrome>
			<div class="min-h-0 flex-1 p-1">
				{@render content()}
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

{#if menu}
	<!-- R22 round 13 (user): a menu whose rows are DATA gets a ceiling — see the
	     `maxHeight` prop. Absent for every other menu here, which keeps them all
	     byte-identical. -->
	<ContextMenu
		x={menu.x}
		y={menu.y}
		items={menu.items}
		maxHeight={menu.maxHeight ?? null}
		on:close={() => (menu = null)}
	/>
{/if}

<!-- mobile touch-drag ghost that follows the finger onto the viewport -->
{#if tDragging && tDrag}
	<div
		id="explorer-touch-ghost"
		class="pointer-events-none fixed z-(--z-portal) max-w-[160px] -translate-x-1/2 -translate-y-1/2 truncate rounded-sm border border-accent bg-surface-1 px-2 py-1 text-center text-xs font-semibold text-text shadow-lg"
		style="left: {tGhostX}px; top: {tGhostY}px;"
	>
		{tDrag.label}
	</div>
{/if}

<!-- N6: pack attribution / license (raw HTML fragment, like the Library popup).
     Backdrop is a <button> so no div needs a click handler (a11y-clean). -->
<ModalDialog bind:open={packAttribModal} modal width="sm" title="Attribution" id="pack-attrib-modal" bodyClass="text-sm">
	{#if packAttribLoading}
		<div class="flex items-center gap-2 p-4 text-sm text-text-muted">
			<Icon name="loader-circle" size={16} class="animate-spin" aria-hidden="true" /> Loading attribution…
		</div>
	{:else}
		<div class="prose prose-invert prose-sm max-w-none" use:safeHtml={packAttribHtml}></div>
	{/if}
	<div class="mt-3 flex justify-end">
		<button class="ui-button-quiet" onclick={() => (packAttribModal = false)}>Close</button>
	</div>
</ModalDialog>

<style>
	/* 38 NOTES-38 #24 (design page): the Explorer's sidebar + header in the redesign tokens */
	:global(.ex-tree-on) {
		background: var(--accent-soft);
		color: var(--text);
	}
	:global(.ex-tree-on svg) {
		color: var(--accent-text);
	}
	.ex-side-btn {
		display: flex;
		align-items: center;
		gap: 6px;
		padding: 4px 10px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-input);
		background: transparent;
		color: var(--text-2);
		font-size: var(--fs-desc);
		text-align: left;
	}
	.ex-side-btn:hover {
		background: var(--surface-hover);
		color: var(--text);
	}
	.ex-meter {
		display: inline-flex;
		align-items: center;
		gap: 8px;
		padding: 0;
		border: 0;
		background: transparent;
		color: var(--text-faint);
		font-family: var(--font-ui-mono);
		font-size: var(--fs-badge);
	}
	.ex-meter:hover {
		color: var(--text-2);
	}
	.ex-meter-bar {
		position: relative;
		width: 56px;
		height: 4px;
		border-radius: 2px;
		background: var(--surface-inset);
		box-shadow: inset 0 0 0 1px var(--border);
		overflow: hidden;
	}
	.ex-meter-bar::after {
		content: '';
		position: absolute;
		inset: 0 auto 0 0;
		width: var(--used, 0%);
		background: var(--accent);
	}
	/*
		R22-R8 — THE SPLIT. A flex row holding the cards and the Logs pane. Each half keeps
		its own scroll, and the log takes a FIXED width so the card grid’s auto-fill
		columns reflow around it rather than the two fighting over the remainder.
	*/
	.ex-split {
		display: block;
		min-height: 0;
	}
	.ex-split-on {
		display: flex;
		height: 100%;
		align-items: stretch;
		gap: 6px;
	}
	.ex-split-on .ex-cards,
	.ex-split-on .ex-list {
		min-width: 0;
		flex: 1;
		align-content: start;
		overflow-y: auto;
	}
	/* R22 round 11: the list's own container is the sideways scroller, here too. The PAGE
	   may never scroll horizontally (the documented rule), so the overflow stops here. */
	.ex-split-on .ex-list {
		overflow-x: auto;
	}
	.ex-log {
		min-height: 0;
		flex: 0 0 300px;
	}

	/*
		R22 round 9 — THE LIST VIEW.

		The surface is owned EXPLICITLY (`var(--surface, ...)`) wherever a header row has to
		sit over scrolling content: the documented `ui-panel` trap is that an `@apply`-built
		utility is compiled onto the class, so a theme's `.bg-gray-800` remap never reaches
		it and the row would stay dark in every theme but one. A sticky header over a
		transparent background shows the rows sliding under it, so this one cannot be left
		to inherit.
	*/
	.ex-list {
		min-width: 0;
		overflow: auto;
	}

	/*
		R22 round 11 — THE INLINE CONFIRM. It owns its surface for the same reason the list
		header does (the `ui-panel`/`@apply` trap): it is sticky over scrolling content, so
		a transparent background would show the cards sliding under the question.

		`z-index: 3` puts it over the list's own sticky header (z 1) and the drop band —
		while a question is standing it is the thing to read.
	*/
	.ex-confirm {
		position: sticky;
		top: 0;
		z-index: 3;
		display: flex;
		align-items: center;
		gap: 8px;
		margin-bottom: 4px;
		padding: 6px 8px;
		border: 1px solid var(--danger);
		border-radius: 4px;
		background: var(--surface-1);
		box-shadow: 0 2px 8px color-mix(in srgb, var(--bg-app) 35%, transparent);
		font-size: 11px;
	}
	.ex-confirm-icon {
		flex: 0 0 auto;
		color: var(--ink-bad);
	}
	.ex-confirm-text {
		display: flex;
		min-width: 0;
		flex: 1;
		flex-direction: column;
		line-height: 1.35;
	}
	.ex-confirm-title {
		font-weight: 600;
		color: var(--text);
	}
	.ex-confirm-detail {
		color: var(--text-muted);
	}
	.ex-confirm-yes,
	.ex-confirm-no {
		flex: 0 0 auto;
		border-radius: 3px;
		padding: 3px 10px;
		font-weight: 600;
	}
	.ex-confirm-yes {
		background: var(--danger);
		color: var(--on-danger);
	}
	.ex-confirm-yes:hover {
		background: color-mix(in srgb, var(--danger) 88%, var(--on-danger));
	}
	.ex-confirm-no {
		border: 1px solid var(--border);
		color: var(--text-2);
	}
	.ex-confirm-no:hover {
		background: var(--surface-hover);
	}
	/*
		R22 round 13 — the SAFE primary. Declared AFTER `.ex-confirm-yes` on purpose: both
		are one class, so source order is what decides, and the same goes for the two
		`:hover` rules (the documented `.tbx-sel` ordering trap, one component over).

		Amber rather than red for the icon, because amber is what this app already means by
		"unsaved" — the mount row wears the same colour for its dirty dot and its Save.
	*/
	.ex-confirm-safe {
		background: var(--accent-fill);
		color: var(--on-accent);
	}
	.ex-confirm-safe:hover {
		background: color-mix(in srgb, var(--accent-fill) 88%, var(--on-accent));
	}
	.ex-confirm-icon--safe {
		color: var(--ink-warn);
	}
	/*
		R22 round 30 C2 — the OFFER wears the same layout and a different colour. Red is the
		destructive question's; an offer to share a file must not read as a warning.
	*/
	.ex-confirm--ask {
		border-color: var(--border);
		/* the offer carries one more control than the delete question, so it is the only
		   strip allowed to wrap — on a narrow panel the remember box drops under the text
		   with the buttons rather than squeezing the question to nothing */
		flex-wrap: wrap;
	}
	/* a MODIFIER, so it reads quieter than the answers it modifies and never competes
	   with them for the press */
	.ex-ask-remember {
		display: flex;
		flex: 0 0 auto;
		align-items: center;
		gap: 6px;
		color: var(--text-muted);
		cursor: pointer;
	}
	.ex-ask-remember:hover {
		color: var(--text-2);
	}
	.ex-ask-icon {
		color: var(--accent-text);
	}
	.ex-ask-yes {
		background: var(--accent-fill);
		color: var(--on-accent);
	}
	.ex-ask-yes:hover {
		background: color-mix(in srgb, var(--accent-fill) 88%, var(--on-accent));
	}
	/* the way OUT of being asked, offered beside the question rather than described in it */
	.ex-confirm-settings {
		flex: 0 0 auto;
		border-radius: 3px;
		padding: 3px 8px;
		color: var(--text-muted);
		text-decoration: underline;
	}
	.ex-confirm-settings:hover {
		color: var(--text);
	}
	/* R22 round 36: the cleaned-up toggle, at the END of the breadcrumb row. `margin-left:
	   auto` is the whole layout — the row is a flex line that already exists and already has
	   its height, which is the entire reason this replaced round 13's sticky strip (that one
	   cost the grid a row and put a scrollbar on the view). `flex: 0 0 auto` so a long trail
	   scrolls under it rather than squeezing it. */
	.ex-crumb-toggle {
		flex: 0 0 auto;
		margin-left: auto;
		display: inline-flex;
		align-items: center;
		border-radius: 3px;
		padding: 2px 4px;
		color: var(--text-muted);
	}
	.ex-crumb-toggle:hover:not(:disabled) {
		background: var(--surface-active);
		color: var(--text);
	}
	/* armed through aria-pressed, so the paint and the accessibility tree cannot disagree */
	.ex-crumb-toggle[aria-pressed='true'] {
		background: var(--accent-soft);
		color: var(--accent-soft-text);
	}
	.ex-crumb-toggle:disabled {
		opacity: 0.4;
		cursor: not-allowed;
	}
	/* a bin folder NODE. Dimmed because it is a record of a place rather than a place; a
	   GHOST (still in the Library, holding deleted files) dimmer still, because it is the
	   one node here that is not itself deleted. */
	.ex-deleted-node {
		opacity: 0.75;
	}
	.ex-deleted-ghost {
		opacity: 0.5;
	}
	.ex-table {
		width: 100%;
		border-collapse: collapse;
		font-size: 11px;
		table-layout: fixed;
	}
	/*
		R22 round 11 — RESIZE AND REORDER.

		`.ex-th` becomes the grip's containing block. The grip is 7px wide and sits ON the
		boundary (half of it over each side) so the target is the line the eye aims at
		rather than a strip inside one column.
	*/
	.ex-th {
		position: relative;
	}
	/* the remainder cell: no width, so fixed layout gives it everything left over */
	.ex-th-spacer,
	.ex-cell-spacer {
		width: auto;
		padding: 0;
	}
	.ex-grip {
		position: absolute;
		top: 0;
		right: -4px;
		z-index: 2;
		height: 100%;
		width: 7px;
		cursor: col-resize;
	}
	.ex-grip::after {
		content: '';
		position: absolute;
		top: 3px;
		bottom: 3px;
		left: 3px;
		width: 1px;
		background: transparent;
	}
	.ex-grip:hover::after,
	.ex-grip-on::after {
		background: var(--accent);
	}
	/* the column being carried, and the one it would land on */
	.ex-th-dragging .ex-th-btn {
		opacity: 0.45;
	}
	.ex-th-over {
		box-shadow: inset 2px 0 0 var(--accent);
	}
	.ex-head {
		position: sticky;
		top: 0;
		z-index: 1;
	}
	.ex-th {
		background: var(--surface-1);
		border-bottom: 1px solid var(--border);
		padding: 0;
		text-align: left;
		font-weight: 600;
		white-space: nowrap;
	}
	.ex-th.text-right .ex-th-btn {
		justify-content: flex-end;
	}
	.ex-th-btn {
		display: flex;
		width: 100%;
		align-items: center;
		gap: 3px;
		padding: 3px 6px;
		color: var(--text-muted);
		text-align: inherit;
	}
	.ex-th-btn:hover {
		color: var(--text);
	}
	.ex-sort {
		font-size: 9px;
		line-height: 1;
		color: var(--accent);
	}
	.ex-row {
		cursor: pointer;
		border-left: 2px solid transparent;
	}
	/* the selection tints come from `cardClass`, which paints a BORDER on a card; on a
	   row the border would draw a box round every cell, so only the background is wanted */
	.ex-row {
		border-top: 0;
		border-right: 0;
		border-bottom: 0;
	}
	.ex-row-drop {
		outline: 1px solid var(--accent);
		outline-offset: -1px;
	}
	.ex-cell {
		max-width: 0;
		overflow: hidden;
		padding: 2px 6px;
		white-space: nowrap;
	}
	.ex-dot {
		flex: 0 0 auto;
		height: 7px;
		width: 7px;
		border-radius: 9999px;
	}
	.ex-group td {
		padding: 0;
	}
	.ex-group-btn {
		display: flex;
		width: 100%;
		align-items: center;
		gap: 4px;
		padding: 3px 6px;
		background: color-mix(in srgb, var(--surface-1) 70%, transparent);
		font-size: 10px;
		font-weight: 600;
		letter-spacing: 0.02em;
		color: var(--text-2);
		text-transform: uppercase;
	}
	.ex-group-caret {
		width: 8px;
		color: var(--text-muted);
	}
	.ex-group-n {
		color: var(--text-faint);
		font-weight: 400;
	}
	.ex-new {
		padding: 2px 6px;
	}

	/*
	   R22 ROUND 20 — THE HEADER'S NARROW-WIDTH CASUALTY.

	   The header row has a contract, and `explorer-header-panels` pins it: at 520px it must
	   not overflow, the search box keeps its width, and the IDENTITY CHIP is the item that
	   gives way by truncating its project and scene names. Round 11's view toggle (~52px)
	   pushed the row past what the chip has left to surrender, so the row overflowed —
	   which is how a control that is right at full width silently breaks a narrow one.

	   The storage reading is what yields. It is the only thing up there that answers a
	   question nobody asked while working — how full the disk is — and it is already
	   conditional on the browser implementing `storage.estimate()`, so it has no claim on
	   space the working controls need. The filter, the view and the transfers all change or
	   report something you are doing.
	*/
	/* the view toggle uses the shared `tp-seg` / `tp-seg-btn` utilities — the Sessions
	   filter wanted the same control in the same round, which is when it stopped being
	   local (see ui.utilities.css) */
	/* "if limited space, then it takes entire explorer drawer": under this width there
	   is no room for two columns, so the log becomes the view rather than a sliver */
	@media (max-width: 640px) {
		.ex-split-on .ex-cards,
		.ex-split-on .ex-list {
			display: none;
		}
		.ex-log {
			flex: 1;
		}
	}
	/* 40 F3: the rename field's SELECTED text is readable in every theme — the browser default
	   selection (and the phone's) fought the field's own colours; the kit's accent pair is the
	   one guaranteed to contrast. The field inside a card keeps the platform text callout. */
	.ex-edit::selection {
		background: var(--accent-fill);
		color: var(--on-accent);
	}
	.ex-edit {
		-webkit-touch-callout: default;
	}
</style>
