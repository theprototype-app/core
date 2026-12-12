<script>
	import { keyLabel, keyText } from '$lib/keyLabel.js'; // mac-shortcut-labels: Cmd / Option on a Mac
	import { behavioursModule } from '$lib/behaviours/load.js'; // 102-boot-diet
	import { onLayoutRestore, storedPanelLayout } from '$lib/uiLayoutsCore';
	// 36-code (plan 75.2) — THE CODE WORKSPACE: a notebook of sources, docked as the bottom
	// dock's `code` tab or floating (FlowCode's shell). Every tab buffers its text; Ctrl+S
	// saves — re-validates, writes, and hot-reloads the node(s) the tab feeds. The verbs and the
	// follow-the-source watch live in $lib/codeWorkspace; this file is chrome.
	//
	// It replaces the single-script ScriptPanel: a Script node's typed-sockets editor rides
	// here for the tab that edits ONE script node (same element ids, so its suites carry over).
	import { untrack, onMount } from 'svelte';
	import { registerDockCloser } from '$lib/dockMenu';
	import { get } from 'svelte/store';
	import PaneHandle from '../ui/PaneHandle.svelte';
	// 80a-fix4-ui O2: the panes' elements (an open pane's handle is not drawn; its menu moves to the pane's top band)
	let leftEl = $state(/** @type {HTMLElement | null} */ (null));
	let rightEl = $state(/** @type {HTMLElement | null} */ (null));
	import { paneLocks } from '$lib/ui/paneLocks.js';
	import Icon from '../ui/Icon.svelte';
	import HeadDockPop from '../ui/HeadDockPop.svelte'; // uir-polish G2/G3
	import CodeEditor from './CodeEditor.svelte';
	import CodeSidebarLeft from './CodeSidebarLeft.svelte';
	import CodeSidebarRight from './CodeSidebarRight.svelte';
	import CodeQuickPick from './CodeQuickPick.svelte';
	import { quickItems } from '$lib/codeProject';
	import { outlineOf } from '$lib/codeOutline';
	import DockTabs from '../DockTabs.svelte';
	import WindowChrome from '../ui/WindowChrome.svelte';
	import ContextMenu from '../ContextMenu.svelte';
	import { codeWorkspaceClose, showToast } from '../../stores/appStore.js';
	import { objectsGroup } from '../../stores/sceneStore';
	import { flowGraphs, scriptErrors, findNodeAnyGraph } from '../../stores/flowStore';
	import {
		codeTabs,
		activeCodeTab,
		scriptFileErrors,
		codeWorkspaceRaise,
		codeRevealLine,
		codeApplyLive,
		setTabCode,
		saveCodeTab,
		reloadCodeTab,
		closeCodeTab,
		boundNodesOf,
		goToNode,
		convertTabToFile,
		bindTabToFile,
		unbindTab,
		forkCodeTab,
		forkNodeTab,
		openEngineSource,
		canFork,
		tabById,
		openCode,
		moveCodeTab,
		revealInTab,
		dirtyTabs,
		saveAllCodeTabs,
		discardAllCodeTabs,
		codeCloseAsk,
		hostCodeCloseAsk,
		currentProjectTree,
		sharedKeyOfTab
	} from '$lib/codeWorkspace';
	// 50 Y1/Y2: shared buffers — who else is in the active tab's document, and the viewer rule
	import { sharedDocKey, presenceLabel } from '$lib/sharedTextCore';
	import { sharedPresence, sharedDocs } from '$lib/sharedText';
	import { rolesInfo } from '$lib/cloudHooks';
	import { codeLeftOpen, codeLeftWidth, codeRightOpen, codeRightWidth, sidebarKey, focusFind, clampSidebarWidth } from '$lib/codeSidebars';
	import { dragReorder } from '$lib/dragReorder';
	import { minimalScroll } from '$lib/ui/minimalScroll.js';
	import { arrowNav } from '$lib/arrowNav';
	import { isDirty } from '$lib/codeTabs';
	import { BUILTIN_CODE } from '$lib/builtinCode.js';
	import { explorerItems, revealItem } from '$lib/explorer';
	import { scriptInputs, scriptOutputs, isCodeModule, SCRIPT_INPUT_TYPES, SCRIPT_OUTPUT_TYPES } from '$lib/scriptIO';
	import { setScriptSockets, upgradeScriptToV2 } from '$lib/scriptSockets';
	import { dragWindow } from '$lib/dragWindow';
	import { focusStack, raiseWindow } from '$lib/windowFocus';
	import { tabbable, resizeGroup, tabGroups } from '$lib/windowTabs';
	import { setDockOccupant, dockHeight, visibleDockKey, dockShownKeys, dockPaneOf, dockMinimized, activateDock, dockModeArm, forgetDockTab } from '$lib/bottomDock';
	import { bottomDockable } from '$lib/bottomDockDrop';
	import { safeStorage } from '$lib/safeStorage';
	import { keyOf } from '$lib/keyOf';
	import { popOutSupported, popOutCode, codePoppedOut, dockCodeBack, focusCodePopout } from '$lib/codePopout';

	// 50-window (C1): `popped` = THIS instance lives in the code window ($lib/codePopout mounts
	// it there). It shares every store with the main window's instance, so it only skips the
	// main window's chrome duties: the dock slot, the layouts, the dock closer.
	let { popped = false } = $props();
	/** @type {HTMLElement | null} */
	let poppedEl = $state(null);
	/** the document this instance renders into (the popup's, when popped) */
	const hostDoc = () => poppedEl?.ownerDocument ?? document;
	// the main window's instance never shows while the code window is open: it hands the
	// request (openCode, the dock's Code entry) to that window. 70 W2: App.svelte unmounts it while
	// Code is away (one panel, one place), so the workspace stays OPEN — closing it here would read
	// as the popped panel closing itself and send it home.
	$effect(() => {
		if (popped || !$codePoppedOut) return;
		untrack(() => focusCodePopout());
	});
	function popOut() {
		void popOutCode();
	}

	let docked = $state(true);
	let winW = $state(900);
	let winH = $state(500);
	if (typeof localStorage !== 'undefined') {
		docked = safeStorage.getItem('codeDocked') !== 'false';
		winW = parseInt(safeStorage.getItem('codeWinW') ?? '900') || 900;
		winH = parseInt(safeStorage.getItem('codeWinH') ?? '500') || 500;
	}
	// 37 R14: a named workspace layout was applied — re-read the mode + floating size
	// this panel read ONCE above (it stays mounted while closed, so nothing else would)
	$effect(() =>
		popped ? undefined : onLayoutRestore(() => {
			const stored = storedPanelLayout(safeStorage.getItem, 'code', 900, 500);
			docked = !!(stored.docked);
			winW = stored.w;
			winH = stored.h;
		})
	);

	function setDocked(/** @type {boolean} */ v) {
		docked = v;
		safeStorage.setItem('codeDocked', String(v));
		if (v) activateDock('code');
		else forgetDockTab('code');
	}
	// the shared dock-mode arm (tab strip menu, drag a tab out, the "+" menu)
	$effect(() => {
		const arm = $dockModeArm;
		if (popped || !arm || arm.key !== 'code') return;
		dockModeArm.set(null);
		untrack(() => {
			if (arm.docked !== docked) setDocked(arm.docked);
			codeWorkspaceClose.set(false);
		});
	});
	$effect(() => {
		if (popped) return;
		setDockOccupant('code', docked, $dockHeight);
		return () => setDockOccupant('code', false);
	});
	const dockVisible = $derived($dockShownKeys.includes('code'));
	// a repeat open RAISES (the previewRaise shape): a docked view becomes the dock tab
	$effect(() => {
		if (!$codeWorkspaceRaise) return;
		untrack(() => (popped ? hostDoc().defaultView?.focus() : docked ? activateDock('code') : raiseWindow('code')));
	});

	const myGroup = $derived($tabGroups.find((g) => g.members.includes('code')) ?? null);
	const effW = $derived(myGroup ? myGroup.rect.width : winW);
	const effH = $derived(myGroup ? myGroup.rect.height : winH);

	// ------------------------------------------------------------- the active tab

	const tabs = $derived($codeTabs);
	const active = $derived(tabs.find((t) => t.id === $activeCodeTab) ?? tabs[0] ?? null);
	// 50 Y1: a viewer (a roles plugin's read-only peer) sees the shared text move and cannot type
	const viewer = $derived(/** @type {any} */ ($rolesInfo)?.myRole === 'viewer');
	/** the other people in the active tab's shared document */
	const here = $derived.by(() => {
		void $sharedDocs;
		const key = active ? sharedDocKey(active) : null;
		return key ? ($sharedPresence[key] ?? []) : [];
	});
	const activeShared = $derived.by(() => {
		void $sharedDocs;
		return !!(active && sharedKeyOfTab(active));
	});
	/** the nodes the active tab feeds (go-to-node, badges); re-read when the graphs move */
	const bound = $derived.by(() => {
		void $flowGraphs;
		return active ? boundNodesOf(active) : [];
	});
	/** the ONE script node whose sockets this tab can edit */
	const socketNode = $derived.by(() => {
		void $flowGraphs;
		if (!active) return null;
		if (active.kind === 'node') return bound[0]?.node.type === 'script' ? bound[0] : null;
		if (active.kind === 'file' && active.fromNode) {
			const f = findNodeAnyGraph((/** @type {any} */ n) => n.id === active.fromNode?.nodeId);
			return f && f.node.type === 'script' ? f : null;
		}
		return null;
	});
	/** a tab's error badges: its own parse error, then what its nodes report at run time
	 * @param {any} tab @param {Record<string, string>} $se @param {Record<string, string>} $sfe @param {any} $graphs @returns {string[]} */
	function problemsOf(tab, $se, $sfe, $graphs) {
		void $graphs;
		const out = [];
		if (tab.error) out.push('line ' + tab.error.line + ': ' + tab.error.message);
		for (const b of boundNodesOf(tab)) {
			const label = b.node.data?.name || b.node.data?.label || b.node.type;
			if ($sfe[b.node.id] && !tab.error) out.push(label + ': ' + $sfe[b.node.id]);
			if ($se[b.node.id]) out.push(label + ': ' + $se[b.node.id]);
			const bs = behaviourStatus[b.node.id];
			if (bs?.status === 'error' && bs.errors?.[0]) out.push(label + ': line ' + (bs.errors[0].line ?? '?') + ': ' + bs.errors[0].message);
		}
		return out;
	}
	/** 36-fb-code (F7): what a tab's NODES reported, for the Problems panel (its own text's
	 * problems the panel reads itself, live) @param {any} tab @returns {{message: string, line?: number}[]} */
	function runtimeOf(tab) {
		const out = [];
		if (tab.error && tab.kind !== 'graph') out.push({ message: 'not saved, line ' + tab.error.line + ': ' + tab.error.message, line: tab.error.line });
		for (const b of boundNodesOf(tab)) {
			const label = b.node.data?.name || b.node.data?.label || b.node.type;
			if ($scriptErrors[b.node.id]) out.push({ message: label + ': ' + $scriptErrors[b.node.id] });
			const bs = behaviourStatus[b.node.id];
			if (bs?.status === 'error' && bs.errors?.[0]) out.push({ message: label + ': ' + bs.errors[0].message, line: bs.errors[0].line ?? undefined });
		}
		return out;
	}

	/** behaviours/app.js's status, once something has loaded it (the card's rule: it must not join this
	 * import graph). 102-boot-diet: followed through behaviours/load.js instead of imported on mount, so an
	 * open workspace with no behaviour in the scene does not fetch the behaviours chunk (and acorn) */
	let behaviourStatus = $state(/** @type {Record<string, any>} */ ({}));
	$effect(() => {
		const m = $behavioursModule;
		if (!m) return;
		return m.behaviourStatus.subscribe((/** @type {any} */ all) => (behaviourStatus = all));
	});
	const problems = $derived(active ? problemsOf(active, $scriptErrors, $scriptFileErrors, $flowGraphs) : []);

	// ------------------------------------------------------------- script sockets (from ScriptPanel)

	// LIB-01: a node({...}) module (or a library instance) declares its sockets in its code: no socket rows
	const sNode = $derived(socketNode && !isCodeModule(socketNode.node.data) ? socketNode.node : null);
	const sInputs = $derived(sNode ? scriptInputs(sNode.data) : null);
	const sOutputs = $derived(sNode ? scriptOutputs(sNode.data) : []);
	const sV2 = $derived(!!sInputs || sOutputs.length > 0);
	const sections = $derived([
		{ kind: /** @type {'inputs'} */ ('inputs'), list: sInputs ?? [], types: SCRIPT_INPUT_TYPES },
		{ kind: /** @type {'outputs'} */ ('outputs'), list: sOutputs, types: SCRIPT_OUTPUT_TYPES }
	]);
	// The lint is ADVICE for every Script (LIB-01 (d): the compile no longer refuses on it). It carries acorn, so
	// it loads when a Script tab is first shown, not with the workspace (which every editor loads).
	let lintScript = $state(/** @type {null | ((code: string) => {line: number, message: string}[])} */ (null));
	$effect(() => {
		if (sNode && !lintScript) void import('$lib/scriptLint').then((m) => (lintScript = m.lintScript));
	});
	const advice = $derived(sNode && active && lintScript ? lintScript(active.code) : []);
	/** @param {'inputs' | 'outputs'} kind @param {any[]} list */
	function writeSockets(kind, list) {
		if (socketNode) setScriptSockets(socketNode.node.id, { [kind]: list }, socketNode.graphId);
	}
	/** @param {'inputs' | 'outputs'} kind */
	function addSocket(kind) {
		const list = (kind === 'inputs' ? sInputs : sOutputs) ?? [];
		let n = list.length + 1;
		const base = kind === 'inputs' ? 'in' : 'out';
		while (list.some((s) => s.name === base + n)) n++;
		writeSockets(kind, [...list, { name: base + n, type: 'number' }]);
	}
	/** @param {'inputs' | 'outputs'} kind @param {number} i @param {any} patch @param {any} [field] */
	function editSocket(kind, i, patch, field) {
		const list = [...((kind === 'inputs' ? sInputs : sOutputs) ?? [])];
		list[i] = { ...list[i], ...patch };
		// normalizing DROPS an invalid or duplicate name: refuse the edit, put the field back
		const kept = kind === 'inputs' ? scriptInputs({ inputs: list }) : scriptOutputs({ outputs: list });
		if ((kept?.length ?? 0) !== list.length) {
			if (field) field.value = (kind === 'inputs' ? sInputs : sOutputs)?.[i]?.name ?? '';
			return;
		}
		writeSockets(kind, list);
	}
	/** @param {'inputs' | 'outputs'} kind @param {number} i */
	function removeSocket(kind, i) {
		const list = [...((kind === 'inputs' ? sInputs : sOutputs) ?? [])];
		list.splice(i, 1);
		writeSockets(kind, list);
	}

	// ------------------------------------------------------------- actions

	let confirmClose = $state(/** @type {string | null} */ (null));
	/** @param {string} id */
	function requestClose(id) {
		if (closeCodeTab(id)) return;
		confirmClose = id;
	}
	async function confirmSave() {
		const id = confirmClose;
		confirmClose = null;
		if (!id) return;
		const r = await saveCodeTab(id);
		if (r.ok) closeCodeTab(id);
		else activeCodeTab.set(id);
	}
	function confirmDiscard() {
		const id = confirmClose;
		confirmClose = null;
		if (id) closeCodeTab(id, { force: true });
	}

	async function save() {
		if (!active) return;
		const r = await saveCodeTab(active.id);
		if (r.ok && r.nodes && r.nodes > 1) showToast('Saved: ' + r.nodes + ' nodes reloaded');
	}

	let menu = $state(/** @type {{x: number, y: number, items: any[]} | null} */ (null));
	/** @param {MouseEvent} e */
	function openGoto(e) {
		if (bound.length === 1) return void goToNode(bound[0].node.id, bound[0].graphId);
		const r = /** @type {HTMLElement} */ (e.currentTarget).getBoundingClientRect();
		menu = {
			x: r.left,
			y: r.bottom + 4,
			items: bound.map((b) => ({
				label: (b.node.data?.name || b.node.data?.label || b.node.type) + (b.graphId === 'scene' ? '' : ' (object flow)'),
				tooltip: 'Show this node in the Node editor',
				action: () => goToNode(b.node.id, b.graphId)
			}))
		};
	}
	/** @param {MouseEvent} e */
	function openBind(e) {
		if (!active) return;
		const scripts = get(explorerItems).filter((i) => /\.js$/i.test(i.name));
		const r = /** @type {HTMLElement} */ (e.currentTarget).getBoundingClientRect();
		const id = active.id;
		menu = {
			x: r.left,
			y: r.bottom + 4,
			items: scripts.length
				? scripts.map((i) => ({ label: i.name, tooltip: 'This node runs ' + i.name + ' (its code is replaced by the file)', action: () => bindTabToFile(id, { itemId: i.id }) }))
				: [{ label: 'No .js files in your Library', disabled: true, tooltip: 'Save a node as a script file first, or import a .js file into the Explorer' }]
		};
	}
	function showInExplorer() {
		if (!active?.itemId) return;
		import('../../stores/appStore.js').then((m) => m.explorerClose.set(false));
		revealItem(active.itemId);
	}
	/** @param {any} tab */
	function kindLabel(tab) {
		if (tab.nodeType) return BUILTIN_CODE[tab.nodeType]?.title + ' code';
		if (tab.kind === 'file' && tab.lang === 'text') return 'Text document'; // 50 Y2
		return { node: 'Script node', behaviour: 'Behaviour node', file: 'Script file', module: 'Module source (read-only)', graph: 'Graph JSON' }[/** @type {string} */ (tab.kind)] ?? tab.kind;
	}
	/** @param {any} tab */
	function revealLineOf(tab) {
		return $codeRevealLine && $codeRevealLine.tabId === tab.id ? $codeRevealLine : null;
	}
	let jumpToken = 0;
	let jump = $state(/** @type {any} */ (null));
	function revealError() {
		if (active?.error) jump = { tabId: active.id, line: active.error.line, token: ++jumpToken + 1e6 };
	}

	/** Ctrl+S anywhere in the workspace (CodeMirror handles it while the editor has focus) */
	function keys(/** @type {HTMLElement} */ node) {
		/** @param {KeyboardEvent} e */
		const down = (e) => {
			// CodeMirror's own Mod-s already saved (and prevented) — a second save here would race it
			if ((e.ctrlKey || e.metaKey) && !e.shiftKey && keyOf(e) === 'S' && !e.defaultPrevented) {
				e.preventDefault();
				e.stopPropagation();
				save();
				return;
			}
			// 36-fb-code (F7): Ctrl+B left · Ctrl+Alt+B right · Ctrl+Shift+F find — the workspace's
			// own, so they win over CodeMirror and never reach the viewport
			const side = sidebarKey(e);
			if (!side) return;
			e.preventDefault();
			e.stopPropagation();
			if (side === 'find') {
				if (narrow) narrowSide = 'right';
				focusFind();
			} else if (side === 'quickOpen') openQuick('files');
			else if (side === 'symbols') openQuick('symbols');
			else toggleSide(side);
		};
		node.addEventListener('keydown', down);
		return { destroy: () => node.removeEventListener('keydown', down) };
	}

	// ------------------------------------------------------------- the sidebars (36-fb-code F6/F7)
	// WIDE: both sit beside the editor and their open/closed state is the remembered pref.
	// NARROW (a phone dock, a small window): they would leave the editor no room, so they
	// OVERLAY it, one at a time, and are closed until asked for (not remembered — it is a
	// fact about this width, not a preference).
	let mainW = $state(0);
	// narrow = the open sidebars would leave the editor under ~340 px
	const needW = $derived(($codeLeftOpen ? $codeLeftWidth : 0) + ($codeRightOpen ? $codeRightWidth : 0) + 340);
	// showhide-v8: a LOCKED window (the handle's menu) keeps its sidebars as they are, so a narrow one does not fold them
	const codeLocked = $derived(!!$paneLocks.code);
	const narrow = $derived(!codeLocked && mainW > 0 && mainW < needW);
	let narrowSide = $state(/** @type {'left' | 'right' | null} */ (null));
	const leftShown = $derived(narrow ? narrowSide === 'left' : $codeLeftOpen);
	const rightShown = $derived(narrow ? narrowSide === 'right' : $codeRightOpen);
	/** @param {'left' | 'right'} side */
	function toggleSide(side) {
		if (codeLocked) return;
		// closing the sidebar that holds the focus would drop it to <body>, where the workspace's
		// own keys (Ctrl+Alt+B to bring it back) no longer reach — hand it to the editor first
		const doc = hostDoc();
		const panel = doc.getElementById(side === 'left' ? 'code-ws-left' : 'code-ws-right');
		if (panel?.contains(doc.activeElement) && active) {
			// a read-only source's editor is not focusable (contenteditable=false): its tab in the
			// strip is, and it is the strip's one tab stop anyway
			const editor = /** @type {HTMLElement | null} */ (doc.querySelector(`[data-pane="${active.id}"] .cm-content[contenteditable="true"]`));
			(editor ?? /** @type {HTMLElement | null} */ (doc.querySelector(`.code-tab[data-tab-id="${active.id}"]`)))?.focus();
		}
		if (narrow) narrowSide = narrowSide === side ? null : side;
		else (side === 'left' ? codeLeftOpen : codeRightOpen).update((v) => !v);
	}
	const leftW = $derived(narrow ? Math.min($codeLeftWidth, Math.round(mainW * 0.85)) : $codeLeftWidth);
	const rightW = $derived(narrow ? Math.min($codeRightWidth, Math.round(mainW * 0.85)) : $codeRightWidth);
	let sideDrag = /** @type {null | {side: 'left' | 'right', x: number, w: number}} */ (null);
	/** @param {PointerEvent} e @param {'left' | 'right'} side */
	function startSide(e, side) {
		sideDrag = { side, x: e.clientX, w: side === 'left' ? $codeLeftWidth : $codeRightWidth };
		/** @type {HTMLElement} */ (e.currentTarget).setPointerCapture(e.pointerId);
		e.preventDefault();
		e.stopPropagation();
	}
	/** @param {PointerEvent} e */
	function moveSide(e) {
		if (!sideDrag) return;
		const dx = e.clientX - sideDrag.x;
		const w = clampSidebarWidth(sideDrag.side, sideDrag.side === 'left' ? sideDrag.w + dx : sideDrag.w - dx);
		(sideDrag.side === 'left' ? codeLeftWidth : codeRightWidth).set(w);
	}
	/** @param {PointerEvent} e */
	function endSide(e) {
		if (!sideDrag) return;
		sideDrag = null;
		/** @type {HTMLElement} */ (e.currentTarget).releasePointerCapture?.(e.pointerId);
	}

	// ------------------------------------------------------------- quick picks (36-fb-code S7)
	let quick = $state(/** @type {null | {mode: 'files' | 'symbols', items: any[]}} */ (null));
	/** @param {string} id */
	function graphName(id) {
		if (id === 'scene') return 'Main graph';
		/** @type {any} */
		const g = get(objectsGroup);
		return g?.getObjectByProperty?.('uuid', id)?.name || 'Object ' + id.slice(0, 6);
	}
	const MARK = { function: 'ƒ', method: 'ƒ', handler: 'ϟ', param: '◆', state: '▣', input: '→', output: '←', class: 'C', const: '·', node: '◇' };
	/** Ctrl+P: every project script · Ctrl+Shift+O: the symbols of the active file @param {'files' | 'symbols'} mode */
	function openQuick(mode) {
		if (mode === 'files') {
			quick = { mode, items: quickItems(currentProjectTree(graphName)) };
			return;
		}
		if (!active) return;
		const o = outlineOf(active.code, { lang: active.lang, kind: active.kind });
		quick = {
			mode,
			items: o.items.map((it, i) => ({ key: i + ':' + it.name, label: it.name, detail: it.kind + ' · line ' + it.line, mark: MARK[it.kind] ?? '·', line: it.line }))
		};
	}
	/** @param {any} item */
	function pickQuick(item) {
		const mode = quick?.mode;
		quick = null;
		if (mode === 'files') void openCode(item.request);
		else if (active) revealInTab(active.id, item.line);
	}

	// ------------------------------------------------------------- closing with unsaved code (S7)
	let confirmCloseAll = $state(false);
	let closeFailed = $state(0);
	/** the workspace's ✕: with unsaved tabs it asks Save all / Don't save / Cancel first */
	function requestCloseWorkspace() {
		if (!dirtyTabs().length) return void codeWorkspaceClose.set(true);
		closeFailed = 0;
		confirmCloseAll = true;
	}
	// 40 F8: a docked workspace closes from its TAB's ✕ — which takes this same path, so the
	// unsaved-tabs question still comes first
	onMount(() => (popped ? undefined : registerDockCloser('code', requestCloseWorkspace)));
	// card 141.9904: the same question when something else is about to close this window (Windows > Layouts);
	// the asker closes it on a yes, Cancel leaves everything as it was
	onMount(hostCodeCloseAsk);
	$effect(() => {
		if (!$codeCloseAsk) return;
		closeFailed = 0;
		confirmCloseAll = true;
	});
	/** the dialog's answer: to the outside asker when there is one, else the ✕'s own close @param {boolean} ok */
	function answerClose(ok) {
		confirmCloseAll = false;
		const ask = $codeCloseAsk;
		if (ask) ask.resolve(ok);
		else if (ok) codeWorkspaceClose.set(true);
	}
	async function closeSavingAll() {
		const failed = await saveAllCodeTabs();
		if (failed.length) {
			// a tab whose code does not check stays open on screen, with its error
			closeFailed = failed.length;
			activeCodeTab.set(failed[0]);
			return;
		}
		answerClose(true);
	}
	function closeDiscarding() {
		discardAllCodeTabs();
		answerClose(true);
	}

	// ------------------------------------------------------------- the tab strip (36-fb-code F8)
	let stripEl = $state(/** @type {HTMLElement | null} */ (null));
	/** the wheel scrolls a strip that overflows SIDEWAYS (a mouse has no horizontal wheel) @param {WheelEvent} e */
	function stripWheel(e) {
		if (!stripEl || stripEl.scrollWidth <= stripEl.clientWidth) return;
		const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
		if (!d) return;
		e.preventDefault();
		stripEl.scrollLeft += d * (e.deltaMode === 1 ? 16 : 1);
	}
	// the active tab is always scrolled into view (opened from the tree, Find, a node…)
	$effect(() => {
		const id = active?.id;
		void tabs.length;
		const strip = stripEl;
		if (!id || !strip) return;
		requestAnimationFrame(() => {
			const el = /** @type {HTMLElement | null} */ (strip.querySelector(`[data-tab-id="${id}"]`));
			if (!el) return;
			const l = el.offsetLeft - strip.offsetLeft;
			if (l < strip.scrollLeft) strip.scrollLeft = l - 8;
			else if (l + el.offsetWidth > strip.scrollLeft + strip.clientWidth) strip.scrollLeft = l + el.offsetWidth - strip.clientWidth + 8;
		});
	});
	/** S12: Delete closes the focused tab (asking when it is unsaved) @param {KeyboardEvent} e */
	function stripKeys(e) {
		if (e.key !== 'Delete') return;
		const id = /** @type {HTMLElement} */ (e.target).closest('[data-tab-id]')?.getAttribute('data-tab-id');
		if (!id) return;
		e.preventDefault();
		e.stopPropagation();
		requestClose(id);
	}
	/** @param {any} tab */
	const badOf = (tab) => problemsOf(tab, $scriptErrors, $scriptFileErrors, $flowGraphs).length > 0;

	// resize: docked = shared dock height; floating = corner grip
	const clampH = (/** @type {number} */ h) => Math.min(Math.max(h || 320, 200), Math.round(window.innerHeight * 0.8));
	let resizing = false;
	let winResizing = false;
	function startResize(/** @type {any} */ e) { resizing = true; e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault(); }
	function doResize(/** @type {any} */ e) { if (resizing) dockHeight.update((h) => clampH(h - e.movementY)); }
	function endResize(/** @type {any} */ e) { if (resizing) { resizing = false; e.currentTarget.releasePointerCapture?.(e.pointerId); } }
	function startWinResize(/** @type {any} */ e) { winResizing = true; e.currentTarget.setPointerCapture(e.pointerId); e.preventDefault(); e.stopPropagation(); }
	function doWinResize(/** @type {any} */ e) {
		if (!winResizing) return;
		winW = Math.min(Math.max(360, (myGroup ? myGroup.rect.width : winW) + e.movementX), window.innerWidth - 8);
		winH = Math.min(Math.max(260, (myGroup ? myGroup.rect.height : winH) + e.movementY), window.innerHeight);
		resizeGroup('code', winW, winH);
	}
	function endWinResize(/** @type {any} */ e) {
		if (!winResizing) return;
		winResizing = false;
		e.currentTarget.releasePointerCapture?.(e.pointerId);
		safeStorage.setItem('codeWinW', String(winW));
		safeStorage.setItem('codeWinH', String(winH));
	}
</script>

{#snippet strip()}
	<div
		id="code-ws-tabs"
		data-tour="code-tabs"
		class="code-strip tp-noscrollbar"
		role="tablist"
		tabindex="-1"
		aria-label="Open sources"
		bind:this={stripEl}
		onwheel={stripWheel}
		use:dragReorder={{ axis: 'x', item: '.code-tab', idAttr: 'data-tab-id', onMove: moveCodeTab, handleIgnore: '.code-tab-close' }}
		use:arrowNav={{ item: '.code-tab', axis: 'x', onMove: (el) => activeCodeTab.set(el.dataset.tabId ?? null), onKey: stripKeys }}
	>
		{#each tabs as tab (tab.id)}
			{@const dirty = isDirty(tab)}
			{@const bad = badOf(tab)}
			<div
				class="code-tab"
				class:code-tab-on={active?.id === tab.id}
				role="tab"
				id="code-tab-{tab.id}"
				tabindex={active?.id === tab.id ? 0 : -1}
				aria-selected={active?.id === tab.id}
				aria-controls="code-pane-{tab.id}"
				aria-keyshortcuts="Delete"
				data-tab-id={tab.id}
				data-kind={tab.kind}
				data-dirty={dirty}
				data-error={bad}
				title={tab.title + ' — ' + kindLabel(tab) + (tab.readOnly ? '' : keyLabel(' · Ctrl+S saves')) + ' · drag to reorder'}
				onclick={() => activeCodeTab.set(tab.id)}
				onkeydown={(e) => e.key === 'Enter' && activeCodeTab.set(tab.id)}
				onauxclick={(e) => e.button === 1 && requestClose(tab.id)}
			>
				{#if tab.readOnly}<Icon name="lock" size={16} aria-hidden="true" />{/if}
				<span class="code-tab-name">{tab.title}</span>
				{#if bad}<span class="code-tab-bad" aria-label="has errors">!</span>{/if}
				{#if dirty}<span class="code-tab-dirty" aria-label="unsaved">●</span>{/if}
				<!-- 50-int (axe nested-interactive): a role=tab may hold no control, so the ✕ is a pointer
				     affordance only; the keyboard closes the focused tab with Delete (aria-keyshortcuts) -->
				<span class="code-tab-close" aria-hidden="true" onclick={(e) => { e.stopPropagation(); requestClose(tab.id); }}>✕</span>
			</div>
		{/each}
	</div>
{/snippet}

{#snippet toolbar()}
	{#if active}
		<div id="code-ws-toolbar" class="flex shrink-0 flex-wrap items-center gap-1 px-1 pb-1 text-xs">
			<span class="code-kind" data-kind={active.kind}>{kindLabel(active)}</span>
			<span class="flex-1"></span>
			{#if active.readOnly && (active.kind === 'node' || active.kind === 'behaviour')}
				<span id="script-readonly" class="code-muted">a module's code, read-only</span>
				<button id="script-make-editable" class="ui-button-quiet" title="Copy this code into a script file you own; the node then runs your copy" onclick={() => forkNodeTab(active.id)}><Icon name="copy" size={16} aria-hidden="true" />Make editable copy</button>
				{#if bound.length}
					<button id="code-ws-goto" class="ui-button-quiet" title="Show the node in the Node editor" onclick={openGoto}><Icon name="crosshair" size={16} aria-hidden="true" />Go to node</button>
				{/if}
			{:else if active.kind === 'module'}
				{#if canFork('module') && active.moduleId !== 'core'}
					<button id="code-ws-fork" class="ui-button-quiet" title="Copy this source into an editable script the scene owns" onclick={() => forkCodeTab(active.id)}><Icon name="copy" size={16} aria-hidden="true" />Make editable copy</button>
				{/if}
			{:else}
				{#if bound.length}
					<button id="code-ws-goto" class="ui-button-quiet" title={bound.length === 1 ? 'Show the node in the Node editor' : 'Show one of the ' + bound.length + ' nodes that run this'} onclick={openGoto}><Icon name="crosshair" size={16} aria-hidden="true" />Go to node{bound.length > 1 ? ' (' + bound.length + ')' : ''}</button>
				{/if}
				{#if active.nodeType}
					<span id="code-ws-builtin-help" class="code-muted" title="What this code receives and returns">{BUILTIN_CODE[active.nodeType]?.help}</span>
					<button id="code-ws-engine" class="ui-button-quiet" title="Read the engine code this node steers (read-only)" onclick={() => openEngineSource(active.id)}><Icon name="file-code" size={16} aria-hidden="true" />Engine source</button>
				{:else if active.kind === 'node' || active.kind === 'behaviour'}
					<button id="code-ws-to-file" class="ui-button-quiet" title="Save this code as a .js file in the Explorer; the node then runs that file" onclick={() => convertTabToFile(active.id)}><Icon name="file-code" size={16} aria-hidden="true" />Save as file</button>
					<button id="code-ws-bind" class="ui-button-quiet" title="Run a .js file from your Library instead of this inline code" onclick={openBind}><Icon name="link" size={16} aria-hidden="true" />Use file…</button>
				{/if}
				{#if active.kind === 'file'}
					{#if active.itemId}
						<button id="code-ws-reveal" class="ui-button-quiet" title="Show this file in the Explorer" onclick={showInExplorer}><Icon name="folder-open" size={16} aria-hidden="true" />Explorer</button>
					{/if}
					{#if active.fromNode || bound.length}
						<button id="code-ws-unbind" class="ui-button-quiet" title="The node keeps this code inline and forgets the file" onclick={() => unbindTab(active.id)}><Icon name="unlink" size={16} aria-hidden="true" />Unbind</button>
					{/if}
				{/if}
				{#if active.kind === 'node' || active.kind === 'behaviour'}
					<label class="code-live" title={keyLabel('Apply inline node edits as you type (otherwise Ctrl+S)')}><input id="code-ws-live" type="checkbox" class="tp-check" bind:checked={$codeApplyLive} />Live</label>
				{/if}
				{#if active.stale || isDirty(active)}
					<button id="code-ws-reload" class="ui-button-quiet" title={activeShared ? 'Throw away the unsaved edits (everyone\'s in this shared file) and show the source as it is now' : 'Throw away your edits and show the source as it is now'} onclick={() => reloadCodeTab(active.id)}><Icon name="rotate-ccw" size={16} aria-hidden="true" />Revert</button>
				{/if}
				<button id="code-ws-save" class="ui-button-quiet" class:code-save-armed={isDirty(active)} title={active.kind === 'graph' ? (active.format === 'text' ? keyLabel('Apply the flow code to the graph (Ctrl+S)') : keyLabel('Apply the JSON to the graph (Ctrl+S)')) : keyLabel('Save and reload what runs it (Ctrl+S)')} onclick={save}><Icon name="save" size={16} aria-hidden="true" />{active.kind === 'graph' ? 'Apply' : 'Save'}</button>
			{/if}
		</div>
	{/if}
{/snippet}

{#snippet body()}
	{@render toolbar()}
	{#if active && here.length}
		<!-- 50 Y1: who else has this source open — the caret in the editor carries their colour,
		     this strip carries their name and line for everyone, screen readers included -->
		<div id="code-ws-presence" class="code-presence" data-count={here.length}>
			<span class="code-muted">Editing with you:</span>
			<ul class="code-presence-list" aria-label="People editing this file">
				{#each here as p (p.peerId)}
					<li class="code-presence-peer" data-peer={p.peerId} data-line={p.line ?? ''} aria-label={presenceLabel(p)} title={presenceLabel(p)}>
						<span class="code-presence-dot" style:background-color={p.color} aria-hidden="true"></span>
						<span aria-hidden="true">{p.name || 'A peer'}{p.line ? ' · line ' + p.line : ''}</span>
					</li>
				{/each}
			</ul>
		</div>
	{/if}
	{#if active?.stale}
		<div id="code-ws-stale" class="code-banner code-banner-warn">
			<span class="flex-1">This source changed somewhere else while you were editing it.</span>
			<button class="ui-button-quiet" onclick={() => reloadCodeTab(active.id)}>Load theirs</button>
			<button class="ui-button-quiet" title="Keep your text; Save overwrites the other change" onclick={() => tabById(active.id) && codeTabs.update((l) => l.map((t) => (t.id === active.id ? { ...t, stale: false, external: undefined } : t)))}>Keep mine</button>
		</div>
	{/if}
	{#if problems.length}
		<div id="code-ws-error" class="code-banner code-banner-bad" role="alert">
			<button class="code-banner-text" title={active?.error ? 'Go to the line' : ''} onclick={revealError}><Icon name="triangle-alert" size={16} class="inline-block shrink-0 align-[-2px]" /> {problems[0]}{problems.length > 1 ? ' (+' + (problems.length - 1) + ' more)' : ''}</button>
			{#if active?.error && bound.length}<span class="code-muted">not applied: the nodes keep the last good version</span>{/if}
		</div>
	{/if}
	{#if sNode && active && !active.readOnly}
		<div id="script-sockets" class="flex max-h-[30%] shrink-0 flex-col gap-1 overflow-auto px-1 pb-1 text-xs" use:minimalScroll>
			{#if !sV2}
				<div class="flex items-center gap-2">
					<span class="code-muted flex-1">Inputs a, b, c (numbers). No outputs.</span>
					<button id="script-upgrade-v2" class="ui-button-quiet" title="Declare typed inputs and outputs (the code returns its outputs)" onclick={() => socketNode && upgradeScriptToV2(socketNode.node.id, socketNode.graphId)}>Typed sockets…</button>
				</div>
			{:else}
				{#each sections as { kind, list, types } (kind)}
					<div class="flex items-center gap-2">
						<span class="font-semibold">{kind === 'inputs' ? 'Inputs' : 'Outputs'}</span>
						<span class="flex-1"></span>
						<button class="script-add-socket ui-button-quiet" data-kind={kind} onclick={() => addSocket(kind)}>+ {kind === 'inputs' ? 'input' : 'output'}</button>
					</div>
					{#each list as socket, i (socket.name)}
						<div class="script-socket-row flex items-center gap-1" data-kind={kind} data-socket={socket.name}>
							<input class="code-field w-28" aria-label="{kind} name" value={socket.name} onchange={(e) => editSocket(kind, i, { name: e.currentTarget.value.trim() }, e.currentTarget)} />
							<select class="code-field" aria-label="{kind} type" value={socket.type} onchange={(e) => editSocket(kind, i, { type: e.currentTarget.value })}>
								{#each types as t (t)}<option value={t}>{t}</option>{/each}
							</select>
							<button class="code-tab-close ml-auto" aria-label="Remove {socket.name}" onclick={() => removeSocket(kind, i)}>✕</button>
						</div>
					{/each}
				{/each}
				<button id="script-back-v1" class="code-muted self-start underline" onclick={() => socketNode && setScriptSockets(socketNode.node.id, { inputs: null, outputs: null }, socketNode.graphId)}>Back to a, b, c</button>
			{/if}
			<p class="code-muted">
				{#if sV2}inputs.&lt;name&gt;, time, dist/lerp/clamp: {sOutputs.length ? 'return { ' + sOutputs.map((o) => o.name).join(', ') + ' }' : 'drives its object (object, base, data)'}. No DOM, Math.random, Date.now or storage: peers must agree.
				{:else}object, base ({'{'}pos, rot, scale, visible{'}'}), data, time. Keep it a pure function of these so peers stay in sync.{/if}
			</p>
			{#if advice.length}
				<p id="script-lint-advice" class="code-warn">line {advice[0].line}: {advice[0].message}{advice.length > 1 ? ' (+' + (advice.length - 1) + ' more)' : ''}</p>
			{/if}
		</div>
	{/if}
	<div class="relative min-h-0 flex-1 p-1">
		<!-- 50 Y1: keyed by the shared document too — a tab that changes identity (Save as file, a
		     rename) remounts its editor on the RIGHT document instead of staying bound to the old one -->
		{#each tabs as tab (tab.id + '|' + (sharedDocKey(tab) ?? ''))}
			<div class="code-pane h-full" class:hidden={active?.id !== tab.id} id="code-pane-{tab.id}" role="tabpanel" aria-labelledby="code-tab-{tab.id}" data-pane={tab.id} data-readonly={!!tab.readOnly}>
				<CodeEditor
					value={tab.code}
					readOnly={!!tab.readOnly || viewer}
					lang={tab.lang}
					label={tab.title + ' — ' + kindLabel(tab)}
					shareKey={sharedDocKey(tab)}
					onChange={(/** @type {string} */ c, /** @type {{remote: boolean}} */ meta) => setTabCode(tab.id, c, meta)}
					onSave={() => saveCodeTab(tab.id).then((r) => r.ok && r.nodes && r.nodes > 1 && showToast('Saved: ' + r.nodes + ' nodes reloaded'))}
					reveal={jump && jump.tabId === tab.id ? jump : revealLineOf(tab)}
					diagnostic={tab.error ? { line: tab.error.line, message: tab.error.message } : null}
				/>
			</div>
		{/each}
		{#if !tabs.length}
			<p class="code-muted p-4">No open sources. Pick one in Project ({keyText('Ctrl+B')}), "Edit code" or double-click a code node, double-click a .js file in the Explorer, or open the graph as JSON with "Graph JSON".</p>
		{/if}
		{#if confirmClose}
			<!-- 113-consent: data-ai-dialog marks the app's own unsaved-changes question (run ui lists it, show dialog answers it) -->
			<div id="code-ws-confirm" class="absolute inset-0 z-10 flex items-center justify-center bg-scrim" role="alertdialog" aria-modal="true" aria-labelledby="code-ws-confirm-title" data-ai-dialog="unsaved" data-file={tabById(confirmClose)?.title}>
				<div class="ui-panel w-80 rounded-lg p-4 text-sm shadow-2xl">
					<p id="code-ws-confirm-title" class="mb-3 font-semibold">Save changes to {tabById(confirmClose)?.title}?</p>
					<p class="code-muted mb-4 text-xs">Your edits are lost if you close without saving.</p>
					<div class="flex justify-end gap-2">
						<button id="code-ws-confirm-cancel" data-choice="cancel" class="ui-button-quiet" onclick={() => (confirmClose = null)}>Cancel</button>
						<button id="code-ws-confirm-discard" data-choice="discard" class="ui-button-quiet code-bad" onclick={confirmDiscard}>Don't save</button>
						<button id="code-ws-confirm-save" data-choice="save" class="ui-button-quiet code-save-armed" onclick={confirmSave}>Save</button>
					</div>
				</div>
			</div>
		{/if}
	</div>
{/snippet}


{#snippet main()}
	<div class="code-main" class:code-narrow={narrow} bind:clientWidth={mainW}>
		{#if leftShown}
			<div class="code-side code-side-left" bind:this={leftEl} style:width="{leftW}px">
				<CodeSidebarLeft {badOf} onClose={requestClose} />
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div class="code-side-grip code-side-grip-l" title="Drag to resize" onpointerdown={(e) => startSide(e, 'left')} onpointermove={moveSide} onpointerup={endSide}></div>
			</div>
		{/if}
		<!-- uir-polish B4: the right handle owns the window's edge — the editor (and its scrollbar) ends where the handle's tab starts -->
		<div class="code-center" style:padding-right={narrow ? null : rightShown ? '16px' : '8px'}>
			{@render strip()}
			{@render body()}
		</div>
		{#if quick}
			<CodeQuickPick
				id={quick.mode === 'files' ? 'code-ws-quick-open' : 'code-ws-quick-symbol'}
				placeholder={quick.mode === 'files' ? keyLabel('Open a script by name (Ctrl+P)…') : 'Go to a symbol in ' + (active?.title ?? 'this file') + keyLabel(' (Ctrl+Shift+O)…')}
				items={quick.items}
				onPick={pickQuick}
				onClose={() => (quick = null)}
			/>
		{/if}
		{#if confirmCloseAll}
			<!-- 113-consent: the window's own close question is the owner's case (show Code close): marked like code-ws-confirm -->
			<div id="code-ws-confirm-all" class="absolute inset-0 z-29 flex items-center justify-center bg-scrim" role="dialog" aria-modal="true" aria-label="Unsaved changes" data-ai-dialog="unsaved" data-file={dirtyTabs().map((t) => t.title).join(', ')}>
				<div class="ui-panel w-96 rounded-lg p-4 text-sm shadow-2xl">
					<p class="mb-2 font-semibold">{dirtyTabs().length === 1 ? '1 file has' : dirtyTabs().length + ' files have'} unsaved changes</p>
					<ul class="code-muted mb-3 max-h-24 overflow-auto text-xs" use:minimalScroll>
						{#each dirtyTabs() as t (t.id)}<li>● {t.title}</li>{/each}
					</ul>
					{#if closeFailed}<p class="code-bad mb-3 text-xs">{closeFailed} could not be saved. Their code has an error (shown in the editor). Fix it, or close without saving.</p>{/if}
					<div class="flex justify-end gap-2">
						<button id="code-ws-confirm-all-cancel" data-choice="cancel" class="ui-button-quiet" onclick={() => answerClose(false)}>Cancel</button>
						<button id="code-ws-confirm-all-discard" data-choice="discard" class="ui-button-quiet code-bad" onclick={closeDiscarding}>Don't save</button>
						<button id="code-ws-confirm-all-save" data-choice="save" class="ui-button-quiet code-save-armed" onclick={closeSavingAll}>Save all</button>
					</div>
				</div>
			</div>
		{/if}
		{#if rightShown}
			<div class="code-side code-side-right" bind:this={rightEl} style:width="{rightW}px">
				<!-- svelte-ignore a11y_no_static_element_interactions -->
				<div class="code-side-grip code-side-grip-r" title="Drag to resize" onpointerdown={(e) => startSide(e, 'right')} onpointermove={moveSide} onpointerup={endSide}></div>
				<CodeSidebarRight {runtimeOf} />
			</div>
		{/if}
		<!-- showhide-v8 §2: the sidebar toggles are edge handles (no header buttons, no margin); Ctrl+B / Ctrl+Alt+B still work -->
		<PaneHandle
			id="code-ws-toggle-left"
			edge="left"
			open={leftShown}
			pane={leftEl}
			label="the files sidebar"
			windowKey="code"
			role="folder-tree"
			onclick={() => toggleSide('left')}
			style="top: 40px; left: {leftShown ? leftW : 0}px"
		/>
		<PaneHandle
			id="code-ws-toggle-right"
			edge="right"
			open={rightShown}
			pane={rightEl}
			label="the tools sidebar"
			windowKey="code"
			role="list-tree"
			onclick={() => toggleSide('right')}
			style="top: 40px; right: {rightShown ? rightW : 0}px"
		/>
	</div>
{/snippet}

{#if popped}
	<!-- 50-window (C1): the whole window is the workspace -->
	<div
		bind:this={poppedEl}
		id="code-ws-popped"
		class="code-ws code-ws-popped tp-ui flex flex-col p-1"
		role="region"
		aria-label="Code (own window)"
		use:keys
	>
		<div class="flex shrink-0 items-center gap-1 pb-1">
			<span class="tp-dock-title" data-wc-chrome>Code</span>
			<span class="flex-1"></span>
			<button id="code-ws-dock-back" class="ui-button-quiet" title="Close this window and put the code editor back in the app" onclick={dockCodeBack}><Icon name="panel-bottom" size={16} aria-hidden="true" />Dock back</button>
		</div>
		{@render main()}
	</div>
{:else if docked}
	<div
		id="code-ws-dock"
		data-tour="code-workspace"
		class="code-ws tp-ui tp-dock-panel fixed inset-x-0 bottom-0 flex flex-col p-2 {dockVisible ? '' : 'hidden'}"
		data-dock-pane={$dockPaneOf['code']}
		style="z-index: var(--z-dock); height: {$dockHeight}px"
		data-key-scope="panel"
		role="region"
		aria-label="Code (docked)"
		use:keys
	>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="resize-cue absolute -top-1 left-0 right-0 z-28 h-2 cursor-ns-resize hover:bg-accent/30"
			style="touch-action: none"
			title="Drag to resize"
			onpointerdown={startResize}
			onpointermove={doResize}
			onpointerup={endResize}
		></div>
		<DockTabs />
		<!-- uir-polish G1 (owner 2026-11-11): docked, Code has no header row of its own — the dock tab names it; it
		     pops out from the tab's menu or by tearing the tab off -->
		{@render main()}
	</div>
{:else}
	<div
		id="code-ws-window"
		data-tour="code-workspace"
		class="code-ws ui-panel tp-ui tp-window fixed flex flex-col overflow-hidden"
		use:dragWindow={{ key: 'codeWin', defaultRect: { left: 200, top: 110 } }}
		use:focusStack={'code'}
		use:tabbable={{ key: 'code', title: 'Code', openStore: codeWorkspaceClose, isOpen: (v) => !v, close: requestCloseWorkspace, minW: 360, minH: 260 }}
		use:bottomDockable={{ key: 'code' }}
		use:keys
		style="z-index: var(--z-window); max-width: 96vw; max-height: 85vh"
		style:width="{effW}px"
		style:height="{effH}px"
	>
		<!-- 38 R6: the one window header (ui/WindowChrome, tool) -->
		<WindowChrome
			size="tool"
			bare
			dockedHead="hide"
			body={false}
			title="Code"
			headerClass="ui-panel-header move-handle cursor-move select-none"
			onclose={requestCloseWorkspace}
			closeLabel="Close the code workspace"
			closeAttrs={{ id: 'code-ws-close', title: 'Close the code workspace' }}
		>
			{#snippet heading()}
				<span class="wc-label">Code</span>
				<span class="flex-1"></span>
			{/snippet}
			{#snippet actions()}
				<HeadDockPop key="code" title="Code" ondock={() => setDocked(true)} onpopout={popOut} popId="code-ws-popout" />
			{/snippet}
		</WindowChrome>
		<div class="flex min-h-0 flex-1 flex-col p-1">{@render main()}</div>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="resize-cue absolute bottom-0 right-0 z-10 h-3.5 w-3.5 cursor-se-resize rounded-tl bg-border-strong/40"
			style="touch-action: none"
			title="Drag to resize"
			onpointerdown={startWinResize}
			onpointermove={doWinResize}
			onpointerup={endWinResize}
		></div>
	</div>
{/if}

{#if menu}
	<ContextMenu x={menu.x} y={menu.y} items={menu.items} onclose={() => (menu = null)} />
{/if}

<style>
	.code-ws :global(.ui-button-quiet) {
		display: inline-flex;
		align-items: center;
		gap: 4px;
	}
	/* 38 R6: the surface is the shared window / dock panel (src/styles/windows.css) and the
	   header is WindowChrome — this file paints neither any more */
	.code-ws-popped {
		position: fixed;
		inset: 0;
		color: var(--text);
		background: var(--surface-1);
	}
	.code-main {
		position: relative;
		display: flex;
		flex: 1;
		min-height: 0;
		min-width: 0;
	}
	.code-center {
		display: flex;
		flex: 1;
		flex-direction: column;
		min-width: 0;
		min-height: 0;
	}
	.code-side {
		position: relative;
		flex-shrink: 0;
		min-height: 0;
	}
	/* narrow: a sidebar overlays the editor instead of squeezing it */
	.code-narrow .code-side {
		position: absolute;
		top: 0;
		bottom: 0;
		z-index: 20;
		box-shadow: var(--shadow-window);
	}
	.code-narrow .code-side-left {
		left: 0;
	}
	.code-narrow .code-side-right {
		right: 0;
	}
	.code-side-grip {
		position: absolute;
		top: 0;
		bottom: 0;
		z-index: 5;
		width: 6px;
		cursor: ew-resize;
		touch-action: none;
	}
	.code-side-grip:hover {
		background: color-mix(in srgb, var(--accent) 35%, transparent);
	}
	.code-side-grip-l {
		right: -3px;
	}
	.code-side-grip-r {
		left: -3px;
	}
	/* 36-fb-code (F8): the strip scrolls — the wheel (stripWheel); 38 R11: no bar (tp-noscrollbar) */
	.code-strip {
		display: flex;
		flex-shrink: 0;
		min-width: 0;
		gap: 2px;
		margin: 0 4px 2px;
		padding-bottom: 3px;
		overflow-x: auto;
		overflow-y: hidden;
		border-bottom: 1px solid var(--border);
	}
	/* drag to reorder (dragReorder.js) */
	.code-tab:global([data-dragging]) {
		opacity: 0.45;
	}
	.code-tab:global([data-drop='before']) {
		box-shadow: inset 2px 0 0 var(--accent);
	}
	.code-tab:global([data-drop='after']) {
		box-shadow: inset -2px 0 0 var(--accent);
	}
	.code-tab {
		display: flex;
		align-items: center;
		gap: 4px;
		flex-shrink: 0;
		max-width: 220px;
		height: 22px;
		padding: 0 4px 0 8px;
		border-radius: 4px 4px 0 0;
		font-size: 11px;
		cursor: pointer;
		color: var(--text-muted);
		background: var(--surface-2);
		user-select: none;
	}
	.code-tab-on {
		color: var(--text);
		background: var(--surface-active);
		box-shadow: inset 0 -2px 0 var(--accent);
	}
	.code-tab-name {
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
	}
	.code-tab-dirty {
		color: var(--ink-warn);
	}
	.code-tab-bad {
		display: inline-flex;
		align-items: center;
		justify-content: center;
		width: 13px;
		height: 13px;
		border-radius: 9999px;
		font-size: 9px;
		font-weight: 700;
		color: var(--on-danger);
		background: var(--danger);
	}
	.code-tab-close {
		padding: 0 3px;
		border-radius: 3px;
		color: var(--text-muted);
		cursor: pointer;
	}
	.code-tab-close:hover {
		color: var(--ink-bad);
	}
	.code-kind {
		color: var(--text-muted);
	}
	.code-live {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		padding: 0 4px;
		color: var(--text-muted);
	}
	.code-save-armed {
		color: var(--on-accent);
		background: var(--accent-fill);
	}
	.code-banner {
		display: flex;
		align-items: center;
		gap: 6px;
		flex-shrink: 0;
		margin: 0 4px 4px;
		padding: 3px 8px;
		border-radius: 4px;
		font-size: 11px;
	}
	.code-banner-bad {
		color: var(--ink-bad);
		background: color-mix(in srgb, var(--ink-bad) 14%, transparent);
	}
	.code-banner-warn {
		color: var(--ink-warn);
		background: color-mix(in srgb, var(--ink-warn) 14%, transparent);
	}
	.code-banner-text {
		text-align: left;
		color: inherit;
	}
	.code-muted {
		color: var(--text-muted);
		font-size: 11px;
	}
	/* 50 Y1: the people sharing the active buffer */
	.code-presence {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		flex-shrink: 0;
		margin: 0 4px 4px;
		font-size: 11px;
	}
	.code-presence-list {
		display: flex;
		flex-wrap: wrap;
		gap: 4px 10px;
	}
	.code-presence-peer {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		color: var(--text);
	}
	.code-presence-dot {
		width: 8px;
		height: 8px;
		border-radius: 50%;
		flex-shrink: 0;
	}
	.code-warn {
		color: var(--ink-warn);
		font-size: 11px;
	}
	.code-bad {
		color: var(--ink-bad);
	}
	.code-field {
		padding: 0 4px;
		border-radius: 3px;
		color: var(--text);
		background: var(--surface-inset);
		border: 1px solid var(--border);
	}
</style>
