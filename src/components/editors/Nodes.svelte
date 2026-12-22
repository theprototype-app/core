<script lang="ts">
	import { ownMenu } from '$lib/ui/ownMenu.js';
	import { untrack, tick, onMount } from 'svelte';
	import { escapeReverts } from '$lib/keyboardNav'; // mac-keyboard-path-2: Escape in a field leaves it without committing
	import PaneHandle from '../ui/PaneHandle.svelte'; // showhide-v8: the one pane-handle pattern
	// 80a-fix4-ui O2: the panes' elements (an open pane's handle is not drawn; its menu moves to the pane's top band)
	let paletteEl = $state<HTMLElement | null>(null);
	let propsEl = $state<HTMLElement | null>(null);
	import Icon from '../ui/Icon.svelte';
	import { minimalScroll } from '$lib/ui/minimalScroll.js';
	import {
		SvelteFlow,
		Background,
		BackgroundVariant,
		Controls,
		ControlButton,
		MiniMap,
		MarkerType,
		SelectionMode,
		useSvelteFlow,
		ViewportPortal,
		type Node,
		type Edge,
		type Connection
	} from '@xyflow/svelte';
	// 👇 this is important! You need to import the styles for Svelte Flow to work
	import '@xyflow/svelte/dist/style.css';
	import '../../styles/flow.css';
	import { get } from 'svelte/store';
	import Sidebar from './Sidebar.svelte';
	import GraphTree from './GraphTree.svelte';
	import NodeProperties from './NodeProperties.svelte'; // 36 (flow-revamp 200)
	// 36 (G1): Main graph label + code <-> node (double-click / Open code)
	import { MAIN_GRAPH_LABEL, nodeHasCode, openCodeRequestFor } from '$lib/graphContract.js';
	import { openCode as openCodeRequest } from '$lib/codeOpen';
	import { pathCaptureNode, endPathCapture } from '$lib/pathCapture'; // fix-batch-2
	import PeerCursors from './PeerCursors.svelte';
	import ContextMenu from '../ContextMenu.svelte';
	import ColorPickerNode from './nodes/ColorPickerNode.svelte';
	import SliderNode from './nodes/SliderNode.svelte';
	import SwitcherNode from './nodes/SwitcherNode.svelte';
	import ObjectSelectorNode from './nodes/ObjectSelectorNode.svelte';
	import AnimationNode from './nodes/AnimationNode.svelte';
	import ToggleAnimNode from './nodes/ToggleAnimNode.svelte'; // 78 F3
	import HudNode from './nodes/HudNode.svelte';
	import GameCameraNode from './nodes/GameCameraNode.svelte';
	import TravelNode from './nodes/TravelNode.svelte';
	import SequenceNode from './nodes/SequenceNode.svelte';
	import BuildInNode from './nodes/BuildInNode.svelte';
	import MoveInputNode from './nodes/MoveInputNode.svelte';
	import ScriptNode from './nodes/ScriptNode.svelte';
	import BehaviourNode from './nodes/BehaviourNode.svelte';
	import CodeRefNode from './nodes/CodeRefNode.svelte'; // 36 (G1)
	import MapRangeNode from './nodes/MapRangeNode.svelte';
	import SelectNode from './nodes/SelectNode.svelte';
	import PathPatrolNode from './nodes/PathPatrolNode.svelte';
	import PathEventNode from './nodes/PathEventNode.svelte'; // 78 F4
	import SoundNode from './nodes/SoundNode.svelte';
	import ParticleNode from './nodes/ParticleNode.svelte';
	import NumberNode from './nodes/NumberNode.svelte';
	import Vector3Node from './nodes/Vector3Node.svelte';
	import ToggleNode from './nodes/ToggleNode.svelte';
	import RandomNode from './nodes/RandomNode.svelte';
	import TimeNode from './nodes/TimeNode.svelte';
	import BinaryNode from './nodes/BinaryNode.svelte';
	import LoopNode from './nodes/LoopNode.svelte';
	import TimerNode from './nodes/TimerNode.svelte';
	import ObjectPairNode from './nodes/ObjectPairNode.svelte';
	import EffectNode from './nodes/EffectNode.svelte';
	import OnClickNode from './nodes/OnClickNode.svelte';
	import ColliderNode from './nodes/ColliderNode.svelte';
	import VelocityNode from './nodes/VelocityNode.svelte';
	import CounterNode from './nodes/CounterNode.svelte';
	import FlowIONode from './nodes/FlowIONode.svelte';
	import ObjectFlowNode from './nodes/ObjectFlowNode.svelte';
	import KeyPressNode from './nodes/KeyPressNode.svelte';
	import GamepadNode from './nodes/GamepadNode.svelte';
	import PlayAnimNode from './nodes/PlayAnimNode.svelte';
	import BlendSpeedNode from './nodes/BlendSpeedNode.svelte'; // 57 M3
	import TimelineSeqNode from './nodes/TimelineSeqNode.svelte';
	import AnimStateNode from './nodes/AnimStateNode.svelte';
	import OnHitNode from './nodes/OnHitNode.svelte';
	import OnClapNode from './nodes/OnClapNode.svelte'; // 31 (Stars Room S3)
	import ContactNode from './nodes/ContactNode.svelte'; // 36 X6
	import UnknownNode from './nodes/UnknownNode.svelte';
	// 36 U11 / N1: the editor-only kinds (a group, a note) and the boundary cards inside a group
	import GroupNode from './nodes/GroupNode.svelte';
	import NoteNode from './nodes/NoteNode.svelte';
	import GroupIONode from './nodes/GroupIONode.svelte';
	import NodeUxProps from './NodeUxProps.svelte';
	import { kitNodeTypes } from '$lib/kit/catalog.js';
	// 2.0 N1: the core card map is generated from the node definitions
	import { coreCardKeys } from '$lib/nodes/index.js';
	import { CARD_KEYS } from '$lib/nodes/registry.js';
	// 2.0 N2: the read-only Code tab (a lazy chunk, off the editor's boot path)
	let codePaneLoad: Promise<typeof import('./FlowCodePane.svelte')> | null = null;
	const codePane = () => (codePaneLoad ??= import('./FlowCodePane.svelte'));
	type CardKey = (typeof CARD_KEYS)[number];
	import { flowNodes as flowNodesStore, flowEdges as flowEdgesStore, customNodeDefs, nodeDesignerOpen, flowGraphs, activeGraphId, SCENE_GRAPH, setActiveGraph, updateGraph } from '../../stores/flowStore';
	import { createObjectGraph, requestDeleteObjectGraph, recordFlowNodesEntry } from '$lib/flowGraphs';
	import { nodeLibraryRev } from '$lib/nodes/library/libraryState.js';
	import { shippedLibrary, libraryUpdatesNow, importLibraryNode, shareLibrary, updateLibrary, myNodesLibrary, saveToMyNodes, planMyNodeRemove, removeFromMyNodes } from '$lib/nodes/library/libraryEdit.js'; // LIB-03, LIB-04, LIB-07
	import { myNodesProvider, libraryProvider } from '$lib/cloudHooks'; // LIB-04: set by the cloud plugin while someone is signed in
	import { deselectObject, applySelectionSet } from '$lib/objectActions';
	import { flowMouseBindings } from '$lib/flowPrefs';
	import Breadcrumbs from '../ui/Breadcrumbs.svelte'; // 41 G15
	import { readPanelOpen, writePanelOpen, handheld } from '$lib/ui/handheldPanels.js'; // 41 G18 (+ 2.0-n3c: the read-only code sheet)
	import { objectsGroup, selectedObject, selectedObjects, lockedObjects, isVRMode, sceneRevision } from '../../stores/sceneStore';
	import { resolveTargets, selectorCoreVersion } from '$lib/selectorPick.js'; // 102b-flows
	import { serializeNode, serializeEdge, deleteFlowNodes, deleteFlowEdges, setNodeData } from '$lib/nodesHandler';
	import ThemedSelect from '../ui/ThemedSelect.svelte';
	import { ensureCodeNodes } from '$lib/nodes/library/libraryState.js';
	import { findNodeSpec, nodeCatalog } from '$lib/nodeCatalog';
	import { STARTER_RECIPES, insertStarterRecipe } from '$lib/starterRecipes.js'; // 78 F27
	import { nodeDocOrLoading, nodeDocsReady } from '$lib/nodeDocsLazy.js'; // lazy manual (not in the editor boot)
	// the ready flag is an argument so the line re-reads when the manual arrives (a comma expression here breaks svelte-check)
	const nodeDocTitle = (_ready: unknown, type: string) => nodeDocOrLoading(type);
	import { isValidFlowConnection, typeColor, socketShape, SOCKET_TYPES, replaceableInputEdges, groupSocketType, resolvedInputType } from '$lib/flowSockets';
	import { lintFlowGraph, type FlowLintFinding } from '$lib/flowLint.js'; // 78 F24
	import { fittingNodes, wireMenuRows, candidateOutputs, type WireEnd } from '$lib/wireSearch.js'; // 78 F1
	import { animateInEditor, toggleAnimateInEditor } from '$lib/editorMotion'; // 78 F6
	import { liveStateGraph, nodeLiveStates, clearLiveStates, INERT_LINE } from '$lib/nodeLiveState'; // 78 F7
	import { variadicSocketExists, switcherItems, MAX_SWITCHER_ITEMS, SWITCHER_TYPES, switcherVType } from '$lib/variadicNodes.js'; // 37 (R6)
	import { removeVariadicSocket, setSwitcherType, addSwitcherItem } from '$lib/variadicEdit.js'; // 37 (R6)
	import KitButton from '../ui/Button.svelte'; // 37: the Switcher ⓘ rows on the redesign kit
	import { moduleNodeGroups, moduleNodeComponents } from '$lib/moduleSDK';
	import { peers, username, modulesOpen, flowFocus, showToast, showToastById, openLibraryBrowser } from '../../stores/appStore';
	import { conversionState } from '$lib/nodes/convertState.js'; // 2.0-int: the applier (convertToCode) loads on the first Convert
	import { safeStorage } from '$lib/safeStorage';
	// 48 D1: the node graph debugger — LOCAL breakpoints (a red dot on the card) + the panel
	import { debugBreakpoints, toggleBreakpoint, setDebugOpen } from '$lib/flowDebug.js';
	import { announceUnread } from '$lib/gameAnnounce'; // 78 F14
	// 36 U11: groups/notes as graph data, the scoped keymap's node actions, undo for editor edits
	import {
		GROUP_TYPE,
		NOTE_TYPE,
		GROUP_IN,
		GROUP_OUT,
		isGroup,
		isNote,
		isPseudo,
		parentMap,
		pathTo,
		graphView,
		computeGroupIO,
		sameIO,
		makeGroup,
		copyPayload,
		instantiatePayload,
		arrange,
		frameRect,
		boundsOf,
		parseIoHandle,
		ioKey,
		withDescendants,
		descendantsOf
	} from '$lib/nodeGroups';
	import { installNodeActions } from '$lib/nodeEditorActions';
	// 80a K4: a held object's flow is view-only (banner, no edits; panning and framing still work)
	import { lockedView, flowHolderOf, myLocks } from '$lib/lockHeld';
	import { nameOf } from '$lib/lockControl';
	import { heldReadOnly } from '$lib/ui/heldReadOnly';
	import HeldBanner from '../menu/HeldBanner.svelte';
	import { onScopeChange, lastScope, setLastScope } from '$lib/keyScope';
	import { bindingOf } from '$lib/shortcuts';
	import { beginHistoryBatch, endHistoryBatch } from '$lib/history';
	import { nodeHasCode as nodeUxHasCode, openNodeCode } from '$lib/nodeCode';
	// 36 B7: the node manager (types switched off on this device) + the .tpnode group file
	import { disabledNodeTypes, enabledCatalog, paletteCatalog, libraryIdFor } from '$lib/nodeTypePrefs';
	import { buildTpnode, parseTpnode, tpnodeFileName } from '$lib/tpnode';
	import { APP_VERSION } from '$lib/version';
	import { nodeEditorOpens, openingView, rememberView, flowViewEpoch, viewportOf, viewOf } from '$lib/flowView';
	import { layeredLayout, repairLayout, lintGraph, lintSummary } from '$lib/graphLayout';

	// 21-D7: DEEP LINK — 'show me the node that drives this HUD element'. A write-once
	// request that we act on and CLEAR, the inspectorScrollTo shape, so it cannot re-fire
	// on an unrelated render. fitView over one node centres it without changing the zoom
	// the user chose.
	// runes mode: $effect, never $: . untrack, because focusRequested writes flowFocus and
	// reads flowNodes - an effect that tracked its own write would loop.
	$effect(() => {
		const id = $flowFocus;
		if (id) untrack(() => focusRequested(id));
	});
	function focusRequested(id: string) {
		// CLEAR FIRST: a write-once request, so it cannot re-fire on the next unrelated
		// render (inspectorScrollTo's rule).
		flowFocus.set(null);
		if (!($flowNodesStore as any[]).some((n) => n.id === id)) return;
		// 36-fb-code (F7): the code workspace's "Bound nodes" means "show me THIS node" — so a
		// node inside a collapsed group is shown by entering its group first (members are hidden
		// outside it), and it is SELECTED through selectOnly (leaveGroup's own path), not centred
		// alone. Then fitView, as before.
		const parent = parentMap(storeNodesNow()).get(id) ?? null;
		if (parent !== level) level = parent;
		tick().then(() => {
			selectOnly([id]);
			setTimeout(() => {
				try {
					fitView({ nodes: [{ id }], duration: 200, maxZoom: 1.2 });
				} catch {
					/* the pane is not up yet */
				}
			}, 60);
		});
	}

	// A6.4: ONE rewrite fixes three bugs that lived in this map.
	//
	// (1) It was `get(moduleNodeGroups)` — a NON-REACTIVE init-time read, so a module
	//     installed after the Flow dock mounted rendered as xyflow's bare default
	//     card. That broke the GOOD case, and it is exactly what a game template
	//     does: install the module, then load the scene.
	// (2) Module types were spread LAST, so a module could silently SHADOW a core
	//     node type. Core wins now, and a collision warns instead of vanishing.
	// (3) A type nothing defines got xyflow's default card with no explanation.
	//     UnknownNode says what is missing and offers to install it.
	// 2.0 N1: the core rows are GENERATED from the node definitions (src/lib/nodes): each definition
	// names its card by KEY, and this is the one place a key becomes a component. A key missing here is
	// a svelte-check error (the Record below), and a definition naming an unknown key fails the build
	// (CARD_KEYS + the node-registry-check plugin) — the "two registries, only one complains" trap is gone.
	const CARDS: Record<CardKey, any> = {
		AnimStateNode,
		AnimationNode,
		BehaviourNode,
		BinaryNode,
		BlendSpeedNode,
		CodeRefNode,
		ColliderNode,
		ColorPickerNode,
		ContactNode,
		CounterNode,
		EffectNode,
		FlowIONode,
		GameCameraNode,
		GamepadNode,
		HudNode,
		KeyPressNode,
		LoopNode,
		MapRangeNode,
		MoveInputNode,
		NumberNode,
		ObjectFlowNode,
		ObjectPairNode,
		ObjectSelectorNode,
		OnClapNode,
		OnClickNode,
		OnHitNode,
		ParticleNode,
		PathEventNode,
		PathPatrolNode,
		PlayAnimNode,
		RandomNode,
		ScriptNode,
		SelectNode,
		SequenceNode,
		BuildInNode,
		SliderNode,
		SoundNode,
		SwitcherNode,
		TimeNode,
		TimelineSeqNode,
		TimerNode,
		ToggleAnimNode,
		ToggleNode,
		TravelNode,
		Vector3Node,
		VelocityNode
	};
	const CORE_NODE_TYPES: any = {
		...Object.fromEntries(Object.entries(coreCardKeys()).map(([type, key]) => [type, CARDS[key as CardKey]])),
		// not palette nodes: user-designed custom nodes and a group's boundary card
		// 34 R2 (T3): every generated kit node renders from its spec params (the card a node
		// in nodeCatalog but NOT here would get is UnknownNode)
		...Object.fromEntries(kitNodeTypes().map((type) => [type, AnimationNode])),
		// 36 U11 / N1: editor-only kinds (never evaluated) + the boundary cards inside a group
		[GROUP_TYPE]: GroupNode,
		[NOTE_TYPE]: NoteNode,
		groupio: GroupIONode
	};

	// module node types default to the spec-driven AnimationNode unless the
	// module registered its own component
	const moduleTypes = $derived(
		Object.fromEntries(
			$moduleNodeGroups
				.flatMap((group) => group.items)
				.map((item) => [item.type, moduleNodeComponents[item.type] ?? AnimationNode])
		)
	);
	// a module type that collides with a core one loses — and says so, because the
	// old silent shadowing left the core node unreachable with no clue why
	$effect(() => {
		const clash = Object.keys(moduleTypes).filter((type) => type in CORE_NODE_TYPES);
		if (clash.length)
			console.log('module node type(s) shadow core types and were ignored:', clash.join(', '));
	});

	// every type present in ANY graph document that nothing can render
	const unknownTypes = $derived(
		[...new Set($flowGraphs ? Object.values($flowGraphs).flatMap((g: any) => (g.nodes ?? []).map((n: any) => n.type)) : [])]
			.filter((type): type is string => !!type && !(type in CORE_NODE_TYPES) && !(type in moduleTypes))
	);
	const nodeTypes: any = $derived({
		...moduleTypes,
		...CORE_NODE_TYPES,
		...Object.fromEntries(unknownTypes.map((type) => [type, UnknownNode]))
	});
	// how many nodes of the VISIBLE graph are unrenderable (the topbar badge)
	const unknownHere = $derived(
		($flowNodesStore as any[]).filter((node) => unknownTypes.includes(node.type)).length
	);
	// what the map resolved to at MOUNT — kept only so a suite can compute the
	// counterfactual of the reactivity fix (see the debug hook below). Capturing the
	// initial value is the WHOLE POINT here, so the warning is silenced deliberately.
	// svelte-ignore state_referenced_locally
	const mountedTypes: string[] = Object.keys(nodeTypes);

	const { screenToFlowPosition, fitView, setViewport, getInternalNode } = useSvelteFlow();

	// e2e hook (debugStores opt-in), the Outline/CameraPreview pattern: the pane's
	// viewport belongs to xyflow, not to any store, and `fitView` runs at MOUNT — so a
	// suite that seeds nodes afterwards has no way to know, or choose, where they
	// landed on screen. Measured while building node-drag-fields: the mount fit left a
	// card at x = -29.5 (off the pane) at zoom 0.5, and a real pane drag panned by
	// 3775px for a 200px gesture. A test that needs to press a field needs this.
	$effect(() => {
		if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
		if (safeStorage.getItem('debugStores') !== 'true') return;
		// TS syntax, not a JSDoc cast: this file is lang="ts", where JSDoc @type is IGNORED
		(window as any).__flowViewport = { setViewport, fitView };
		// 36 F11/S4: the measured geometry the lint and the Tidy command work on
		(window as any).__flowTidy = { model: () => graphModel(), lint: () => lintHere(), tidy: (mode?: 'layout' | 'repair') => tidyGraph(mode) };
		// A6.4: which types this MOUNTED pane can actually render, plus the snapshot it
		// resolved at mount. A suite proves the reactivity fix by comparing the two:
		// with the old non-reactive `get(moduleNodeGroups)` read they were identical,
		// so a module installed after the dock opened rendered as xyflow's bare card.
		(window as any).__flowNodeTypes = {
			live: () => Object.keys(nodeTypes),
			atMount: mountedTypes,
			unknown: () => [...unknownTypes],
			unknownHere: () => unknownHere
		};
		return () => {
			delete (window as any).__flowViewport;
			delete (window as any).__flowTidy;
			delete (window as any).__flowNodeTypes;
		};
	});

	// palette collapse + side (82), persisted. Exported so the docked host (Flow) can
	// inset its content above the Controls HUD only when the palette is actually shown.
	// 41 G18: on a phone it starts HIDDEN until the user opens it (handheldPanels).
	let {
		paletteOpen = $bindable(readPanelOpen('flowPaletteOpen', true))
	}: { paletteOpen?: boolean } = $props();
	let paletteSide = $state(typeof localStorage !== 'undefined' ? safeStorage.getItem('flowPaletteSide') ?? 'left' : 'left');
	// #20 P7: the left column's own height, measured — the graph tree's resize ceiling
	let paletteColH = $state(0);

	// --- xyflow v1 bridge -------------------------------------------------------
	// SvelteFlow 1.x binds PLAIN $state.raw arrays (immutable-style updates), not
	// writable stores. The flowNodes/flowEdges stores REMAIN the contract for all
	// lib code (nodesHandler appliers, history, flowRuntime, FlowCode...); these
	// locals mirror the ACTIVE graph's view store both ways.
	//
	// 36 U11: the locals are a VIEW of the store now, not a copy. At the level being
	// looked at (the graph's top, or the inside of an open group) a node nested deeper is
	// drawn as a HIDDEN copy (xyflow hides its wires by itself), a wire crossing a
	// collapsed group's boundary gets a PROXY wire to the group's socket, and inside a
	// group two boundary cards stand for the outside. None of that reaches the store:
	// the write-back below maps every hidden copy back to the object it was made from and
	// drops the proxies and the boundary cards. A graph with no groups is drawn as-is
	// (the locals ARE the store arrays then — byte-identical to before).
	let nodes = $state.raw<Node[]>([]);
	let edges = $state.raw<Edge[]>([]);
	let pushingToStore = false;
	/** the open group (null = the graph's top level) */
	let level: string | null = $state(null);
	/** hidden copy -> the store object it stands for (rebuilt with every view) */
	let hiddenCopies = new Map<any, any>();
	/** the boundary cards keep a LOCAL position per open group (never stored) */
	const pseudoPos = new Map<string, { x: number; y: number }>();
	const storeNodesNow = () => get(flowNodesStore) as any[];
	const storeEdgesNow = () => get(flowEdgesStore) as any[];

	/** Same objects in the same order? (a write-back that changes nothing writes nothing) */
	function sameRefs(a: any[], b: any[]) {
		if (a.length !== b.length) return false;
		for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
		return true;
	}
	/** Same ids in the same order? (a structural change re-derives the view) */
	function sameIds(a: any[], b: any[]) {
		if (a.length !== b.length) return false;
		for (let i = 0; i < a.length; i++) if (a[i]?.id !== b[i]?.id) return false;
		return true;
	}

	/** Do all notes come before every other node? */
	function notesFirst(list: any[]) {
		let seenOther = false;
		for (const n of list) {
			if (isNote(n)) {
				if (seenOther) return false;
			} else seenOther = true;
		}
		return true;
	}

	function rebuildView() {
		const sn = storeNodesNow();
		const se = storeEdgesNow();
		if (level && !sn.some((n) => n.id === level && isGroup(n))) level = null;
		if (!level && !sn.some(isGroup) && notesFirst(sn)) {
			hiddenCopies = new Map();
			if (nodes !== sn) nodes = sn as Node[];
			if (edges !== se) edges = se as Edge[];
			return;
		}
		const view = graphView(sn, se, level);
		const copies = new Map<any, any>();
		// notes first: xyflow paints in array order, and a note is a backdrop
		const ordered = notesFirst(sn) ? sn : [...sn.filter(isNote), ...sn.filter((n) => !isNote(n))];
		const out: any[] = ordered.map((n) => {
			if (view.visible.has(n.id)) return n;
			const copy = { ...n, hidden: true };
			copies.set(copy, n);
			return copy;
		});
		if (level) {
			const group = sn.find((n) => n.id === level);
			const box = boundsOf(sn.filter((n) => view.visible.has(n.id))) ?? { x: 0, y: 0, w: 0, h: 0 };
			const cy = Math.round(box.y + box.h / 2 - 30);
			out.push({
				id: GROUP_IN,
				type: 'groupio',
				position: pseudoPos.get(level + ':in') ?? { x: Math.round(box.x - 260), y: cy },
				data: { kind: 'in', entries: group?.data?.inputs ?? [] },
				deletable: false,
				class: 'w-[150px]'
			});
			out.push({
				id: GROUP_OUT,
				type: 'groupio',
				position: pseudoPos.get(level + ':out') ?? { x: Math.round(box.x + box.w + 100), y: cy },
				data: { kind: 'out', entries: group?.data?.outputs ?? [] },
				deletable: false,
				class: 'w-[150px]'
			});
		}
		hiddenCopies = copies;
		const proxies = view.proxies.map((p) => ({
			...p,
			type: edgeStyle,
			class: 'tp-proxy-edge',
			markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 }
		}));
		nodes = out as Node[];
		edges = (proxies.length ? [...se, ...proxies] : se) as Edge[];
	}

	// store -> view (remote edits, undo, graph switches). The subscribe callback fires
	// synchronously and reads the locals, so it runs inside untrack() or the effect would
	// re-run (and resubscribe) on every local change.
	$effect(() =>
		untrack(() =>
			flowNodesStore.subscribe(() => {
				if (pushingToStore) return;
				rebuildView();
				scheduleReconcile();
			})
		)
	);
	$effect(() =>
		untrack(() =>
			flowEdgesStore.subscribe(() => {
				if (pushingToStore) return;
				rebuildView();
				scheduleReconcile();
			})
		)
	);
	// entering / leaving a group re-derives the view
	$effect(() => {
		void level;
		untrack(() => rebuildView());
	});
	// view -> store (drag positions, selection, connects made by SvelteFlow)
	$effect(() => {
		const local = nodes; // track
		untrack(() => {
			const real: any[] = [];
			for (const n of local as any[]) {
				if (isPseudo(n)) {
					if (level) pseudoPos.set(level + (n.id === GROUP_IN ? ':in' : ':out'), n.position);
					continue;
				}
				const orig = hiddenCopies.get(n);
				if (orig) real.push(orig);
				else if (n.hidden) {
					const { hidden: _hidden, ...rest } = n;
					real.push(rest);
				} else real.push(n);
			}
			const current = storeNodesNow();
			if (sameRefs(real, current)) return;
			const structural = !sameIds(real, current);
			pushingToStore = true;
			flowNodesStore.set(real);
			pushingToStore = false;
			if (structural) {
				rebuildView();
				scheduleReconcile();
			}
		});
	});
	$effect(() => {
		const local = edges; // track
		untrack(() => {
			const real = (local as any[]).filter((e) => !e.data?.proxy);
			const current = storeEdgesNow();
			if (sameRefs(real, current)) return;
			const structural = !sameIds(real, current);
			pushingToStore = true;
			flowEdgesStore.set(real);
			pushingToStore = false;
			if (structural) {
				rebuildView();
				scheduleReconcile();
			}
		});
	});

	// --- group sockets follow the wires --------------------------------------------
	// A group's IO list is DERIVED from the wires crossing its boundary; whenever the graph
	// changes, any group whose stored list no longer matches is rewritten (replicated,
	// never recorded — it is a consequence, the edit that caused it is what undo replays).
	// Deterministic, so two peers reconciling at once write the same thing.
	let reconcileQueued = false;
	function scheduleReconcile() {
		if (reconcileQueued) return;
		reconcileQueued = true;
		queueMicrotask(() => {
			reconcileQueued = false;
			reconcileGroups();
		});
	}
	// 36 (U10): one rule with the template author (declared script/behaviour outputs included)
	const socketTypeOf = groupSocketType;
	function reconcileGroups() {
		const sn = storeNodesNow();
		if (!sn.some(isGroup)) return;
		const se = storeEdgesNow();
		const parents = parentMap(sn);
		const ids = new Set(sn.map((n) => n.id));
		for (const g of sn.filter(isGroup)) {
			const io = computeGroupIO(sn, se, g, { parents, typeOf: socketTypeOf, socketExists: variadicSocketExists });
			const children = (g.data?.children ?? []).filter((c: string) => ids.has(c));
			const patch: any = {};
			if (!sameIO(io.inputs, g.data?.inputs ?? [])) patch.inputs = io.inputs;
			if (!sameIO(io.outputs, g.data?.outputs ?? [])) patch.outputs = io.outputs;
			if (children.length !== (g.data?.children ?? []).length) patch.children = children;
			if (Object.keys(patch).length) setNodeData(g.id, patch, activeId);
		}
	}

	// 166: flow PROPERTIES panel — curated graph prefs (LOCAL, persisted) + the
	// selected node's props. Right-side, collapses like the palette.
	const LS = typeof localStorage !== 'undefined' ? localStorage : null;
	let propsOpen = $state(readPanelOpen('flowPropsOpen', false));
	// 4.3: right-panel tab — 'info' (selected node's params) | 'settings' (graph + name/note)
	let propsTab = $state(LS?.getItem('flowPropsTab') || 'settings');
	const shownTab = $derived(propsTab);
	// 179: the properties panel auto-reflows to the side OPPOSITE the palette so
	// their divider tabs never overlap (the palette-side toggle used to hide it)
	const propsSide = $derived(paletteSide === 'right' ? 'left' : 'right');
	let edgeStyle = $state(LS?.getItem('flowEdgeStyle') ?? 'bezier');
	// 41 G15: on a phone the minimap was a black slab over the canvas (node-graph-text.jpg):
	// it starts OFF there (the ⚙ Settings tab still turns it on, remembered per device)
	let showMinimap = $state(readPanelOpen('flowMinimap', true));
	let bgPattern = $state(LS?.getItem('flowBg') ?? 'dots');
	let gridSnapOn = $state(LS?.getItem('flowGridSnap') !== 'false');
	let gridSize = $state(+(LS?.getItem('flowGridSize') ?? '25'));
	const BG_LINES = BackgroundVariant.Lines;
	const BG_DOTS = BackgroundVariant.Dots;
	const snapGrid = $derived([gridSnapOn ? gridSize : 1, gridSnapOn ? gridSize : 1] as [number, number]);
	const bgVariant = $derived(bgPattern === 'lines' ? BG_LINES : BG_DOTS);
	const selectedNode = $derived((nodes as any[]).find((n) => n.selected && !n.hidden && !isPseudo(n)) ?? null);

	// 114 (v1.13): MOUSE BINDINGS. Classic (the default, byte-identical to every
	// version before it): left-drag pans. Select-first: left-drag draws a selection
	// rectangle, dragging any selected node moves the set, Shift+click toggles
	// membership, and the middle/right button pans. xyflow 1.6: `panOnDrag` takes the
	// button list, `selectionOnDrag` the rectangle, `multiSelectionKey` the modifier.
	const selectFirst = $derived($flowMouseBindings === 'select');
	// 44 L4: Delete and the Space pan belong to the keymap registry, so xyflow's own two must never fire.
	// `null` said so, but xyflow 1.7's KeyHandler turns a null key into a trigger with NO key, and
	// @svelte-put/shortcut warns about such a trigger on EVERY keydown and keyup — two lines per key event
	// (180 of the 199 lines of the user's 1.34 diagnostics bundle). A key no KeyboardEvent ever carries is
	// the same "never" without the warning (`event.key` is a named key, a character, or 'Unidentified').
	const NO_KEY = 'tp-never';
	// Select-first re-emits a STATIONARY right click as the pane menu: once the right
	// button pans, xyflow's Pane preventDefaults EVERY contextmenu and forwards none
	// (its system layer would re-emit a press that did not travel, but the svelte
	// wrapper never passes that callback through), so the wrapper below tracks the
	// gesture itself. A right DRAG is a pan and opens nothing.
	//
	// The decision is made on POINTERUP, not on the contextmenu event: Chromium fires
	// `contextmenu` on the PRESS, so at that moment the gesture has travelled zero
	// pixels whether it turns out to be a click or a 200px pan — measured, and the
	// first version opened the menu on every right drag because of it. The native menu
	// is suppressed either way, by xyflow's own preventDefault.
	let rightDown: { x: number; y: number } | null = null;
	const onWrapPointerDown = (event: PointerEvent) => {
		const target = event.target as HTMLElement | null;
		const onBarePane =
			!!target?.closest('.svelte-flow__pane') && !target.closest('.svelte-flow__node, .svelte-flow__edge');
		rightDown = event.button === 2 && onBarePane ? { x: event.clientX, y: event.clientY } : null;
	};
	const onWrapPointerUp = (event: PointerEvent) => {
		if (!selectFirst || event.button !== 2 || !rightDown) return; // Classic: xyflow's Pane opens it
		const travelled = Math.hypot(event.clientX - rightDown.x, event.clientY - rightDown.y);
		rightDown = null;
		if (travelled > 4) return; // that gesture was a pan
		onPaneContextMenu({ event });
	};

	// H1 (flow v2): the editor scope follows the viewport selection — a selected
	// object shows ITS graph (or the create-flow empty state), deselecting returns
	// to the scene graph. "Has a selection" MUST be read from the selectedObjects
	// SET: selectedObject keeps the last object after a deselect on purpose (the
	// inspector/outline bind to it), so an empty-space click clears only the set.
	$effect(() => {
		const set = $selectedObjects as string[];
		const primary = ($selectedObject as any)?.uuid;
		// 80a K4: a held object being VIEWED (it cannot be selected) shows its flow, view-only
		const scopeUuid = set.length ? (primary && set.includes(primary) ? primary : set[set.length - 1]) : $lockedView;
		untrack(() => setActiveGraph(scopeUuid ?? SCENE_GRAPH));
	});
	// 80a K4: who holds the object whose flow is on screen (null = editable)
	const flowHolder = $derived.by(() => {
		$lockedObjects;
		$myLocks;
		$peers;
		return flowHolderOf($activeGraphId);
	});
	/** the commands that only look: everything else is refused while the flow is held */
	const VIEW_ACTIONS = new Set(['frame', 'frameAll', 'selectAll', 'copy', 'enterGroup', 'leaveGroup', 'openCode']);
	/** @param {Record<string, (arg?: any) => void>} map */
	function viewOnlyGuard(map: Record<string, (arg?: any) => void>) {
		const out: Record<string, (arg?: any) => void> = {};
		for (const [name, fn] of Object.entries(map))
			out[name] = VIEW_ACTIONS.has(name)
				? fn
				: (arg?: any) => {
						const holder = flowHolderOf(get(activeGraphId));
						if (holder) return showToast(nameOf(holder) + ' is editing this flow: you can look, changes wait until they let go');
						fn(arg);
					};
		return out;
	}
	const activeId = $derived($activeGraphId);
	const hasActiveGraph = $derived(activeId === SCENE_GRAPH || !!$flowGraphs[activeId]);
	const activeOwnerName = $derived(
		activeId === SCENE_GRAPH
			? 'Scene'
			: ($objectsGroup as any)?.getObjectByProperty?.('uuid', activeId)?.name ||
				($objectsGroup as any)?.getObjectByProperty?.('uuid', activeId)?.type ||
				activeId.slice(0, 8)
	);

	function setEdgeStyle(style: string) {
		edgeStyle = style;
		LS?.setItem('flowEdgeStyle', style);
		// restyle existing edges locally (cosmetic — not in the graph hash, 166)
		edges = (edges as any[]).map((e) => ({ ...e, type: style })) as Edge[];
	}

	// shared with <SvelteFlow> (bind:viewport) so peer cursors can be projected
	// to screen space — v1 binds a plain object, not a store
	let viewport = $state.raw({ x: 0, y: 0, zoom: 1 });

	// Stores are initialized with null, so their inferred type is unusable here
	const peer: any = $derived($peers);

	// broadcast the local cursor position in flow coordinates (throttled)
	let lastCursorSent = 0;
	// 36 U11: where the pointer is over the pane ("add at cursor", paste, notes)
	let lastPointer: { x: number; y: number } | null = null;
	const onPointerMoveCursor = (event: PointerEvent) => {
		lastPointer = { x: event.clientX, y: event.clientY };
		if (!peer) return;
		const now = Date.now();
		if (now - lastCursorSent < 50) return;
		lastCursorSent = now;
		const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
		peer.send({
			type: 'flowcursor',
			id: peer.peer.id,
			name: $username || peer.peer.id,
			x: position.x,
			y: position.y,
			graphId: activeId
		});
	};
	const onPointerLeaveCursor = () => {
		lastPointer = null;
		if (peer) peer.send({ type: 'flowcursor', id: peer.peer.id, leave: true });
	};

	// active context menu: { x, y, items, search? }
	let menu: any = $state(null);

	// =================================================================================
	// 36 U11 — EDITS: every editor edit goes through these, so it is replicated (the
	// existing node/edge messages) and UNDOABLE (one `flownodes` entry, or one batch).
	// =================================================================================

	/** the pane's centre in screen px (the fallback "cursor") */
	function paneCentre() {
		const r = (document.querySelector('.svelteFlow .svelte-flow') as HTMLElement | null)?.getBoundingClientRect();
		return r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: window.innerWidth / 2, y: window.innerHeight / 2 };
	}
	/** where "at the cursor" means right now, in flow coordinates */
	function cursorFlowPos() {
		return screenToFlowPosition(lastPointer ?? paneCentre());
	}
	/** the view's drawable nodes (not hidden, not the boundary cards) */
	const visibleNodes = () => (nodes as any[]).filter((n) => !n.hidden && !isPseudo(n));
	const selectedVisible = () => visibleNodes().filter((n) => n.selected);
	const selectedRealEdges = () => (edges as any[]).filter((e) => e.selected && !e.data?.proxy);

	/** ONE undo step for everything inside `fn`, however deeply the helpers nest (the
	 * history batch is not re-entrant: a nested begin would flush the outer one). */
	let batchDepth = 0;
	function inBatch(label: string, fn: () => void) {
		if (batchDepth++ === 0) beginHistoryBatch();
		try {
			fn();
		} finally {
			if (--batchDepth === 0) endHistoryBatch(label);
		}
	}

	/** Put new nodes into the open group (a node made inside a group belongs to it).
	 * Returns the history item, or null at the top level. */
	function joinLevel(ids: string[]) {
		if (!level || !ids.length) return null;
		const group = storeNodesNow().find((n) => n.id === level);
		if (!group) return null;
		const before = { children: [...(group.data?.children ?? [])] };
		const after = { children: [...before.children, ...ids.filter((id) => !before.children.includes(id))] };
		setNodeData(level, after, activeId);
		return { id: level, before, after };
	}

	/** Add nodes + edges as ONE undoable, replicated step; the new nodes become the
	 * selection. @param extraData data items recorded in the same step */
	function commitCreate(newNodes: any[], newEdges: any[] = [], extraData: any[] = [], opts: { join?: boolean } = {}) {
		if (!newNodes.length && !newEdges.length) return;
		if (activeId !== SCENE_GRAPH && !hasActiveGraph) createObjectGraph(activeId);
		const fresh = new Set(newNodes.map((n) => n.id));
		updateGraph(activeId, (g) => ({
			nodes: [...g.nodes.map((n: any) => (n.selected ? { ...n, selected: false } : n)), ...newNodes.map((n) => ({ ...n, selected: true }))],
			edges: [...g.edges, ...newEdges]
		}));
		for (const n of newNodes) peer?.send({ type: 'nodecreate', node: serializeNode(n), graphId: activeId });
		for (const e of newEdges) peer?.send({ type: 'edgecreate', edge: serializeEdge(e), graphId: activeId });
		const joined = opts.join === false ? null : joinLevel([...fresh].filter((id) => !nestedIn(newNodes, id)));
		const items = [...extraData, ...(joined ? [joined] : [])];
		inBatch('Add nodes', () => {
			recordFlowNodesEntry({ op: 'create', graphId: activeId, nodes: newNodes.map(serializeNode), edges: newEdges.map(serializeEdge) });
			if (items.length) recordFlowNodesEntry({ op: 'data', graphId: activeId, items });
		});
	}
	/** is `id` nested inside one of the payload's own groups? */
	function nestedIn(list: any[], id: string) {
		return list.some((n) => isGroup(n) && (n.data?.children ?? []).includes(id));
	}

	/** Delete nodes (groups take their contents) and wires, ONE undoable step. */
	function commitDelete(nodeIds: string[], edgeIds: string[] = [], opts: { contents?: boolean } = {}) {
		const sn = storeNodesNow();
		const se = storeEdgesNow();
		const picked = nodeIds.filter((id) => !isPseudo({ id }));
		// a deleted group takes its contents, unless it is being UNGROUPED
		const ids = opts.contents === false ? new Set(picked) : withDescendants(sn, picked);
		// a FRAME note's members are NOT deleted with it (a frame is an annotation)
		for (const id of nodeIds) {
			const node = sn.find((n) => n.id === id);
			if (isNote(node)) for (const m of node.data?.frame ?? []) if (!nodeIds.includes(m)) ids.delete(m);
		}
		const goneNodes = sn.filter((n) => ids.has(n.id));
		const edgeSet = new Set(edgeIds);
		const goneEdges = se.filter((e) => ids.has(e.source) || ids.has(e.target) || edgeSet.has(e.id));
		if (!goneNodes.length && !goneEdges.length) return;
		const nodeIdList = goneNodes.map((n) => n.id);
		const edgeIdList = goneEdges.map((e) => e.id);
		if (edgeIdList.length) deleteFlowEdges(edgeIdList, activeId);
		if (nodeIdList.length) deleteFlowNodes(nodeIdList, activeId);
		if (edgeIdList.length) peer?.send({ type: 'edgedelete', ids: edgeIdList, graphId: activeId });
		if (nodeIdList.length) peer?.send({ type: 'nodedelete', ids: nodeIdList, graphId: activeId });
		recordFlowNodesEntry({ op: 'delete', graphId: activeId, nodes: goneNodes.map(serializeNode), edges: goneEdges.map(serializeEdge) });
	}

	/** Move nodes (absolute), replicated as `nodemove`, ONE undoable step.
	 * @param moves [{id, x, y}] @param before positions to record as the undo state */
	function commitMoves(moves: { id: string; x: number; y: number }[], before?: Map<string, { x: number; y: number }>) {
		const sn = storeNodesNow();
		const items: any[] = [];
		const map = new Map(moves.map((m) => [m.id, m]));
		for (const m of moves) {
			const node = sn.find((n) => n.id === m.id);
			if (!node) continue;
			const from = before?.get(m.id) ?? node.position;
			if (from.x === m.x && from.y === m.y) continue;
			items.push({ id: m.id, before: { x: from.x, y: from.y }, after: { x: m.x, y: m.y } });
		}
		if (!items.length) return [];
		updateGraph(activeId, (g) => ({
			nodes: g.nodes.map((n: any) => (map.has(n.id) ? { ...n, position: { x: map.get(n.id)!.x, y: map.get(n.id)!.y } } : n)),
			edges: g.edges
		}));
		for (const it of items) peer?.send({ type: 'nodemove', id: it.id, position: it.after, graphId: activeId });
		recordFlowNodesEntry({ op: 'move', graphId: activeId, items });
		return items;
	}

	/** Patch node data, replicated, ONE undoable step. @param patches [{id, patch}] */
	function commitData(patches: { id: string; patch: any }[], label = 'Edit nodes') {
		const sn = storeNodesNow();
		const items: any[] = [];
		for (const { id, patch } of patches) {
			const node = sn.find((n) => n.id === id);
			if (!node) continue;
			const before: any = {};
			for (const key of Object.keys(patch)) before[key] = node.data?.[key] === undefined ? undefined : structuredClone(node.data[key]);
			setNodeData(id, patch, activeId);
			items.push({ id, before, after: patch });
		}
		if (items.length) recordFlowNodesEntry({ op: 'data', graphId: activeId, items });
		void label;
	}

	function addNode(type: string, label: string, position: { x: number; y: number }, extraDefaults: any = null) {
		// NODE-08: a type the library holds is placed as its library node, from every list that still names it
		const lib = libraryIdFor(type, libraryItems);
		if (lib) return void addLibraryNode(lib, position);
		const spec = findNodeSpec(type);
		const newNode = {
			id: crypto.randomUUID(),
			type,
			position,
			data: {
				label: label,
				type: type,
				...(spec?.defaults ?? {}),
				...(extraDefaults ?? {})
			},
			class: 'w-[150px]'
		} satisfies Node;
		// H1: adding a node to a selected object that has no flow yet CREATES the flow
		// implicitly (replicated + undoable) — commitCreate does it; 36 U11: undoable too
		commitCreate([newNode]);
		// 92-dialogue (GC7): the first Dialogue this person adds says how to write it, once (lazy)
		if (type === 'dialogue') void import('$lib/dialogue/hint.js').then((h) => h.dialogueHintOnce({ show: showToastById }));
	}

	// NODE-06: a custom node is its own code node; a palette entry (a module's code-editable `provides.nodes` row)
	// is a template, written out as the node({...}) text the node then owns
	function addCustomNode(def: any, position: { x: number; y: number }) {
		ensureCodeNodes().then((m) => addNode('script', def.name, position, { code: m.customModuleText(def) }));
	}

	// LIB-03: the standard library in the palette. It ships with the app (so it lists offline); a
	// module is embedded in the scene when a node first uses it, and the node pins that text.
	let libraryItems: any[] = $state([]);
	let libraryUpdateRows: any[] = $state([]);
	let libraryRead = 0;
	async function readLibrary() {
		const turn = ++libraryRead;
		const [items, rows] = await Promise.all([shippedLibrary(), libraryUpdatesNow()]);
		if (turn !== libraryRead) return;
		if (items !== libraryItems) libraryItems = items;
		if (JSON.stringify(rows) !== JSON.stringify(libraryUpdateRows)) libraryUpdateRows = rows;
	}
	$effect(() => {
		void $nodeLibraryRev;
		void $flowGraphs;
		void readLibrary();
	});
	// LIB-04: My nodes, the person's own nodes from their account: a third palette source, read when the account
	// appears and after a save (not on every graph change: it is a network read)
	let mineItems: any[] = $state([]);
	let mineRead = 0;
	async function readMine() {
		const turn = ++mineRead;
		const r = await myNodesLibrary();
		if (turn === mineRead) mineItems = r.items;
	}
	$effect(() => {
		void $myNodesProvider;
		void readMine();
	});
	/** a scene's own node({...}) node (no library pin) is what My nodes keeps */
	const savableToMine = (n: any) => !!$myNodesProvider && n?.type === 'script' && !n.data?.use && /\bnode\s*\(/.test(String(n.data?.code ?? ''));
	async function saveNodeToMine(n: any) {
		const r = await saveToMyNodes(String(n.data?.code ?? ''));
		if (!r.ok) return showToast(r.error);
		showToast(r.same ? `${r.name} is already in My nodes (${r.version})` : `Saved ${r.name} ${r.version} to My nodes`);
		void readMine();
	}
	// LIB-07: the person's own Remove / Delete old versions, from the palette's right-click; one confirm each (the AI's
	// way is a card in flowTools, never this menu). A scene that uses the node keeps its own copy.
	async function openMineMenu(lib: string, x: number, y: number) {
		const plan = await planMyNodeRemove(lib);
		if (!plan.ok) return showToast(plan.error);
		const olds = plan.versions.length - 1;
		menu = {
			x,
			y,
			items: [
				{ label: 'Remove from My nodes', icon: 'trash-2', tooltip: 'Take this node out of your account. Scenes that use it keep their own copy.', action: () => void removeMine(lib, false) },
				...(olds > 0
					? [{ label: `Delete old versions (${olds})`, icon: 'history', tooltip: `Keep only the newest version, ${plan.newest}`, action: () => void removeMine(lib, true) }]
					: [])
			]
		};
	}
	async function removeMine(lib: string, old: boolean) {
		const plan = await planMyNodeRemove(lib, { old });
		if (!plan.ok) return showToast(plan.error);
		const { showConfirm } = await import('$lib/confirmDialog.js');
		const n = plan.count;
		const yes = await showConfirm(
			old
				? {
						title: 'Delete old versions?',
						message: `${n} older version${n === 1 ? '' : 's'} of "${plan.name}" will leave your account; ${plan.newest} stays. Scenes that use an older version keep their own copy and still run.`,
						confirmLabel: 'Delete',
						cancelLabel: 'Cancel',
						focusCancel: true
					}
				: {
						title: 'Remove from My nodes?',
						message: `"${plan.name}" (${n === 1 ? 'its one saved version' : `all ${n} saved versions`}) will leave your account. Scenes that use it keep their own copy and still run.`,
						confirmLabel: 'Remove',
						cancelLabel: 'Cancel',
						focusCancel: true
					}
		);
		if (!yes) return;
		const r = await removeFromMyNodes(lib, { old, expect: plan });
		if (!r.ok) showToast(r.error);
		else showToast(old ? `Deleted ${r.removed} old version${r.removed === 1 ? '' : 's'} of ${r.name}; ${r.kept} stays` : `Removed ${r.name} from My nodes`);
		void readMine();
	}
	async function addLibraryNode(id: string, position: { x: number; y: number }) {
		const made = await importLibraryNode(id);
		if (!made.ok) return showToast(made.error);
		commitCreate([{ id: crypto.randomUUID(), type: 'script', position, data: made.data, class: 'w-[150px]' }]);
		shareLibrary(); // after the node exists here: the snapshot carries the modules in use
	}
	/** the palette's Update: every instance of one module moves to the newest version, as ONE undo step */
	async function runLibraryUpdate(lib: string) {
		const r = await updateLibrary({ lib });
		const m = r.moved[0];
		if (m) showToast(`${m.name} ${m.to} on ${r.updated} node${r.updated === 1 ? '' : 's'}. Undo brings ${m.from} back.` + (r.wiresRemoved ? ` ${r.wiresRemoved} wire${r.wiresRemoved === 1 ? '' : 's'} removed: the new version has no such socket.` : ''));
		if (r.held) showToast(`${r.held} node${r.held === 1 ? '' : 's'} not updated: another person is editing that flow`);
	}

	// Touch has no HTML5 drag-and-drop, so a palette TAP adds the node at the flow
	// pane's centre (the node can then be dragged on the canvas, which touch supports).
	function addNodeAtCenter(type: string) {
		const position = screenToFlowPosition(paneCentre());
		if (type.startsWith('library:')) return void addLibraryNode(type.slice('library:'.length), position);
		if (type.startsWith('customnode:')) {
			const def = $customNodeDefs.find((d) => d.id === type.slice('customnode:'.length));
			if (def) addCustomNode(def, position);
			return;
		}
		addNode(type, findNodeSpec(type)?.label ?? `${type} node`, position);
	}

	// Touch drag-to-place: the palette (Sidebar) drags a ghost and drops it here at a
	// screen point; place the node there (mirrors onDrop, which touch can't trigger).
	function addNodeAtScreen(type: string, clientX: number, clientY: number) {
		const position = screenToFlowPosition({ x: clientX, y: clientY });
		if (type.startsWith('library:')) return void addLibraryNode(type.slice('library:'.length), position);
		if (type.startsWith('customnode:')) {
			const def = $customNodeDefs.find((d) => d.id === type.slice('customnode:'.length));
			if (def) addCustomNode(def, position);
			return;
		}
		addNode(type, findNodeSpec(type)?.label ?? `${type} node`, position);
	}

	const onDragOver = (event: DragEvent) => {
		event.preventDefault();
		if (event.dataTransfer) {
			event.dataTransfer.dropEffect = 'move';
		}
	};

	const onDrop = (event: DragEvent) => {
		event.preventDefault();
		if (!event.dataTransfer) return;

		// 36 B7: a .tpnode file dropped on the canvas lands where it was dropped
		const file = [...(event.dataTransfer.files ?? [])].find((f) => f.name.toLowerCase().endsWith('.tpnode'));
		if (file) {
			const at = screenToFlowPosition({ x: event.clientX, y: event.clientY });
			file.text().then((text) => importTpnodeText(text, at));
			return;
		}
		const type = event.dataTransfer.getData('application/svelteflow');
		if (!type) return;

		const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
		// custom node defs are dragged as 'customnode:<defId>'
		if (type.startsWith('library:')) return void addLibraryNode(type.slice('library:'.length), position);
		if (type.startsWith('customnode:')) {
			const def = $customNodeDefs.find((d) => d.id === type.slice('customnode:'.length));
			if (def) addCustomNode(def, position);
			return;
		}
		addNode(type, findNodeSpec(type)?.label ?? `${type} node`, position);
	};

	// --- drags: replicated + undoable, and FRAME notes carry what they frame -----------
	let dragStart: Map<string, { x: number; y: number }> | null = null;
	let frameCarry: { noteId: string; start: { x: number; y: number }; members: Map<string, { x: number; y: number }> }[] = [];
	const onNodeDragStart = ({ nodes: dragged }: { nodes: Node[] }) => {
		dragStart = new Map((nodes as any[]).filter((n) => !n.hidden).map((n) => [n.id, { ...n.position }]));
		const draggedIds = new Set(dragged.map((n) => n.id));
		frameCarry = (dragged as any[])
			.filter((n) => isNote(n) && n.data?.frame?.length)
			.map((n) => ({
				noteId: n.id,
				start: { ...n.position },
				members: new Map(
					(nodes as any[])
						.filter((m) => n.data.frame.includes(m.id) && !draggedIds.has(m.id) && !m.hidden)
						.map((m) => [m.id, { ...m.position }])
				)
			}));
	};
	const onNodeDrag = ({ nodes: dragged }: { nodes: Node[] }) => {
		if (!frameCarry.length) return;
		const byId = new Map((dragged as any[]).map((n) => [n.id, n]));
		const moves = new Map<string, { x: number; y: number }>();
		for (const carry of frameCarry) {
			const note = byId.get(carry.noteId);
			if (!note) continue;
			const dx = note.position.x - carry.start.x;
			const dy = note.position.y - carry.start.y;
			for (const [id, p] of carry.members) moves.set(id, { x: p.x + dx, y: p.y + dy });
		}
		if (moves.size) nodes = (nodes as any[]).map((n) => (moves.has(n.id) ? { ...n, position: moves.get(n.id) } : n)) as Node[];
	};
	// Replicate node positions when a drag ends (v1 payload: plain object) — and record
	// ONE undo step for everything that moved (dragged + carried + refit frames)
	const onNodeDragStop = ({ nodes: dragged }: { targetNode: Node | null; nodes: Node[]; event: MouseEvent | TouchEvent }) => {
		const start = dragStart;
		dragStart = null;
		const carried = frameCarry;
		frameCarry = [];
		if (!start) return;
		const local = new Map((nodes as any[]).map((n) => [n.id, n]));
		const movedIds = new Set<string>(dragged.map((n) => n.id));
		for (const c of carried) for (const id of c.members.keys()) movedIds.add(id);
		const moves = [...movedIds]
			.map((id) => local.get(id))
			.filter((n) => n && !isPseudo(n))
			.map((n) => ({ id: n.id, x: n.position.x, y: n.position.y }));
		// frames whose members moved (without the frame) refit around them
		const sn = storeNodesNow();
		const refits: { id: string; x: number; y: number; w: number; h: number }[] = [];
		for (const note of sn.filter((n) => isNote(n) && n.data?.frame?.length && !movedIds.has(n.id))) {
			if (!note.data.frame.some((m: string) => movedIds.has(m))) continue;
			const members = note.data.frame.map((m: string) => local.get(m)).filter(Boolean);
			const rect = frameRect(members);
			if (rect) refits.push({ id: note.id, ...rect });
		}
		inBatch('Move nodes', () => {
			commitMoves(moves, start);
			for (const r of refits) {
				commitMoves([{ id: r.id, x: r.x, y: r.y }]);
				const note = sn.find((n) => n.id === r.id);
				if (note && (note.data?.w !== r.w || note.data?.h !== r.h)) commitData([{ id: r.id, patch: { w: r.w, h: r.h } }]);
			}
		});
	};

	// --- connections: a group's socket stands for the socket inside it ----------------
	/** Translate a connection drawn onto a group's socket into the real inner endpoint. */
	function realConnection(c: any) {
		let { source, sourceHandle, target, targetHandle } = c;
		const sp = parseIoHandle(sourceHandle);
		if (sp && sp.dir === 'o' && source !== GROUP_IN && source !== GROUP_OUT) {
			source = sp.node;
			sourceHandle = sp.socket;
		}
		const tp = parseIoHandle(targetHandle);
		if (tp && tp.dir === 'i' && target !== GROUP_IN && target !== GROUP_OUT) {
			target = tp.node;
			targetHandle = tp.socket;
		}
		return { ...c, source, sourceHandle, target, targetHandle };
	}

	// 165: reject a drag between incompatible socket types (same type or a sane
	// coercion). Saved edges are not re-validated — only live drags.
	const isValidConnection = (connection: any) => {
		if (connection.source === GROUP_OUT || connection.target === GROUP_IN) return false;
		if (connection.source === GROUP_IN) return connection.target !== GROUP_OUT && !isPseudo({ id: connection.target });
		if (connection.target === GROUP_OUT) return !isPseudo({ id: connection.source });
		const all = storeNodesNow();
		return isValidFlowConnection(realConnection(connection), all);
	};

	/** The canonical edge object (4.1: the id MUST include the handles). */
	function makeEdge(c: { source: string; target: string; sourceHandle?: string | null; targetHandle?: string | null }) {
		return {
			id: `e-${c.source}${c.sourceHandle ? '.' + c.sourceHandle : ''}-${c.target}${c.targetHandle ? '.' + c.targetHandle : ''}`,
			source: c.source,
			target: c.target,
			sourceHandle: c.sourceHandle,
			targetHandle: c.targetHandle,
			// 69: readable edges — same shape on every peer via serializeEdge
			// 150/166: edge style follows the flow properties panel (local pref)
			type: edgeStyle,
			markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 }
		} as any;
	}

	/** Inside a group: a wire onto a boundary card exposes a socket ("＋") or, from an
	 * existing input socket, fans that input out to another inner socket. */
	function connectBoundary(c: any) {
		const group = storeNodesNow().find((n) => n.id === level);
		if (!group) return;
		if (c.source === GROUP_IN) {
			if (c.sourceHandle === 'i|+') {
				const key = ioKey(c.target, c.targetHandle);
				if ((group.data?.inputs ?? []).some((e: any) => e.key === key)) return;
				const node = storeNodesNow().find((n) => n.id === c.target);
				const entry = { key, name: c.targetHandle || node?.data?.label || 'in', type: socketTypeOf(node, c.targetHandle ?? null, 'in'), to: [c.target, c.targetHandle ?? null] };
				commitData([{ id: group.id, patch: { inputs: [...(group.data?.inputs ?? []), entry] } }]);
				return;
			}
			const p = parseIoHandle(c.sourceHandle);
			if (!p) return;
			const inside = descendantsOf(parentMap(storeNodesNow()), group.id);
			const feeds = storeEdgesNow().filter((e) => e.target === p.node && (e.targetHandle ?? null) === p.socket && !inside.has(e.source));
			if (!feeds.length) {
				showToast('Nothing is wired into that group socket outside the group yet');
				return;
			}
			const fresh = feeds
				.map((f) => makeEdge({ source: f.source, sourceHandle: f.sourceHandle, target: c.target, targetHandle: c.targetHandle }))
				.filter((e) => !storeEdgesNow().some((x) => x.id === e.id));
			commitCreate([], fresh);
			return;
		}
		if (c.target === GROUP_OUT) {
			if (c.targetHandle !== 'o|+') {
				showToast('Wire that output outside the group');
				return;
			}
			const key = ioKey(c.source, c.sourceHandle);
			if ((group.data?.outputs ?? []).some((e: any) => e.key === key)) return;
			const node = storeNodesNow().find((n) => n.id === c.source);
			const entry = { key, name: c.sourceHandle || node?.data?.label || 'out', type: socketTypeOf(node, c.sourceHandle ?? null, 'out'), from: [c.source, c.sourceHandle ?? null] };
			commitData([{ id: group.id, patch: { outputs: [...(group.data?.outputs ?? []), entry] } }]);
		}
	}

	// Give new edges a deterministic id and replicate them to all peers.
	// 4.1: the id MUST include the handles — without them, wiring one source into
	// BOTH a and b of a node collided ids, the peer-side dedupe dropped edge #2
	// and the graphs diverged permanently (nodesync could never converge).
	// v1: onbeforeconnect replaces v0's onedgecreate (same return-the-edge contract).
	// 36 U11: a wire drawn onto a group socket is the wire to the socket INSIDE it; the
	// connect (and the wire it replaces) is one undo step.
	const onbeforeconnect = (connection: Connection) => {
		if (connection.source === GROUP_IN || connection.target === GROUP_OUT) {
			connectBoundary(connection);
			return null;
		}
		const real = realConnection(connection);
		// single-connection inputs: a new wire into an occupied VALUE input
		// replaces the old one (effect/event inputs keep multi fan-in; fan-out
		// from an output is always unlimited)
		const stale = replaceableInputEdges(real, storeNodesNow(), storeEdgesNow());
		const edge = makeEdge(real);
		if (storeEdgesNow().some((e) => e.id === edge.id)) return null;
		inBatch('Connect', () => {
			if (stale.length) commitDelete([], stale);
			peer?.send({ type: 'edgecreate', edge: serializeEdge(edge), graphId: activeId });
			recordFlowNodesEntry({ op: 'create', graphId: activeId, nodes: [], edges: [serializeEdge(edge)] });
		});
		return edge;
	};

	// =================================================================================
	// 78 F1 — DRAG A WIRE INTO SPACE → NODE SEARCH. A wire let go over the empty pane opens the
	// pane menu's search at the drop point, listing only the nodes that fit (exact type first,
	// coercions second, "Show all nodes" last — $lib/wireSearch.js probes each with the same
	// isValidFlowConnection a drag runs). A pick adds the node AND the wire as ONE undo step;
	// several fitting sockets on one node are one row each. Tab opens the same search; touch takes
	// the same path (xyflow ends a finger's wire with the same event).
	// =================================================================================
	/** The real endpoint behind a dragged socket (a group card's socket = the one inside it). */
	function wireEndOf(nodeId: string, handleId: string | null, side: 'source' | 'target'): WireEnd | null {
		if (nodeId === GROUP_IN || nodeId === GROUP_OUT || isPseudo({ id: nodeId })) return null;
		const c =
			side === 'source'
				? realConnection({ source: nodeId, sourceHandle: handleId, target: '', targetHandle: null })
				: realConnection({ source: '', sourceHandle: null, target: nodeId, targetHandle: handleId });
		const id = side === 'source' ? c.source : c.target;
		const node = storeNodesNow().find((n) => n.id === id);
		return node ? { node, handle: (side === 'source' ? c.sourceHandle : c.targetHandle) ?? null, side } : null;
	}
	const wireEndName = (from: WireEnd) => (from.node.data?.label || from.node.type) + (from.handle ? ' · ' + from.handle : '');
	const wireEndType = (from: WireEnd) =>
		from.side === 'source' ? groupSocketType(from.node, from.handle, 'out') : resolvedInputType(from.node, from.handle);

	/** Add `type` at `at` wired to `from` through `handle` — ONE undo step (and the wire it replaces). */
	async function placeWired(type: string, label: string, handle: string | null, from: WireEnd, at: { x: number; y: number }) {
		const spec = findNodeSpec(type);
		// NODE-08: the wire search fits a library type by its built-in sockets (the library node has the same); what lands is the library node
		const lib = libraryIdFor(type, libraryItems);
		const made = lib ? await importLibraryNode(lib) : null;
		if (made && !made.ok) return showToast(made.error);
		const node = {
			id: crypto.randomUUID(),
			type: made ? 'script' : type,
			position: from.side === 'source' ? { x: Math.round(at.x), y: Math.round(at.y - 20) } : { x: Math.round(at.x - 170), y: Math.round(at.y - 20) },
			data: made ? made.data : { label, type, ...(spec?.defaults ?? {}) },
			class: 'w-[150px]'
		} as any;
		const conn =
			from.side === 'source'
				? { source: from.node.id, sourceHandle: from.handle, target: node.id, targetHandle: handle }
				: { source: node.id, sourceHandle: handle, target: from.node.id, targetHandle: from.handle };
		const stale = from.side === 'target' ? replaceableInputEdges(conn, storeNodesNow(), storeEdgesNow()) : [];
		inBatch('Add and connect', () => {
			if (stale.length) commitDelete([], stale);
			commitCreate([node], [makeEdge(conn)]);
		});
		if (made) shareLibrary(); // after the node exists here: the snapshot carries the modules in use
	}

	/** The wire search's rows. @param showAll the full catalog under the fitting rows */
	function wireSearchItems(from: WireEnd, at: { x: number; y: number }, showAll: boolean) {
		const catalog = enabledCatalog([...nodeCatalog, ...$moduleNodeGroups], $disabledNodeTypes);
		const rows = wireMenuRows(fittingNodes(from, catalog, findNodeSpec));
		const fits = new Set(rows.map((r) => r.type));
		const row = (r: (typeof rows)[number]) => ({
			label: r.perHandle ? `${r.label} · ${r.handle ?? 'in'}` : r.label,
			fit: r.fit,
			tooltip: r.fit ? `${r.fromType} converts to ${r.toType}` : `${r.toType}: an exact fit`,
			action: () => placeWired(r.type, r.label, r.handle, from, at)
		});
		const items: any[] = [{ header: { title: 'Wire from ' + wireEndName(from), badge: wireEndType(from) } }];
		const exact = rows.filter((r) => r.fit === 0).map(row);
		const converts = rows.filter((r) => r.fit === 1).map(row);
		if (exact.length) items.push({ label: 'Fits', children: exact });
		if (converts.length) items.push({ label: 'Converts', children: converts });
		if (showAll)
			items.push({
				label: 'All nodes',
				children: catalog.flatMap((group: any) =>
					group.items
						.filter((i: any) => !fits.has(i.type) && i.type !== NOTE_TYPE && i.type !== GROUP_TYPE)
						.map((i: any) => ({ label: i.label, fit: 2, tooltip: 'No socket fits this wire; added unwired', action: () => addNode(i.type, i.label, at) }))
				)
			});
		else
			items.push({
				label: 'Show all nodes',
				icon: 'list',
				pinned: true,
				keepOpen: true,
				tooltip: 'List every node (the ones that do not fit are added unwired)',
				action: () => {
					if (menu?.wire) menu = { ...menu, items: wireSearchItems(from, at, true) };
				}
			});
		return items;
	}

	/** Open the wire search at screen (x, y); the node lands at `at` (flow coords, default the point). */
	async function openWireSearch(x: number, y: number, from: WireEnd, at?: { x: number; y: number }) {
		const flowAt = at ?? screenToFlowPosition({ x, y });
		menu = null; // a fresh menu: `startSearch` is read once, when the menu mounts
		await tick();
		menu = { x, y, search: true, wire: true, items: wireSearchItems(from, flowAt, false) };
	}

	const onConnectEnd = (event: MouseEvent | TouchEvent, state: any) => {
		if (!state || state.isValid || state.toHandle || !state.fromNode || !state.fromHandle) return;
		const touch = 'changedTouches' in event && event.changedTouches?.length ? event.changedTouches[0] : null;
		const x = touch ? touch.clientX : (event as MouseEvent).clientX;
		const y = touch ? touch.clientY : (event as MouseEvent).clientY;
		const el = document.elementFromPoint(x, y) as HTMLElement | null;
		// only a drop on the open pane: not on a card, a socket, the minimap or the zoom controls
		if (!el?.closest('.svelteFlow') || el.closest('.svelte-flow__node, .svelte-flow__handle, .svelte-flow__panel, .flow-lint-chip')) return;
		const from = wireEndOf(state.fromNode.id, state.fromHandle.id ?? null, state.fromHandle.type === 'target' ? 'target' : 'source');
		if (!from) return;
		// after the click the pointerup makes, or the pane click would close the menu it opened
		setTimeout(() => openWireSearch(x, y, from), 0);
	};

	// Replicate deletions xyflow made itself (deleteKey is the registry's now — this is the
	// path for any delete xyflow still owns)
	const ondelete = ({ nodes: deletedNodes, edges: deletedEdges }: { nodes: Node[]; edges: Edge[] }) => {
		if (deletedNodes.length)
			peer?.send({ type: 'nodedelete', ids: deletedNodes.map((n) => n.id), graphId: activeId });
		if (deletedEdges.length)
			peer?.send({ type: 'edgedelete', ids: deletedEdges.filter((e) => !(e as any).data?.proxy).map((e) => e.id), graphId: activeId });
	};

	// =================================================================================
	// 36 U11 — THE NODE EDITOR'S COMMANDS (keys: shortcuts.js scope 'nodes'; menus below)
	// =================================================================================
	// 41 G15: the breadcrumb bar sits ABOVE the pane now (the old scope chip floated over the graph,
	// hence a 56px top). Keeping 56 reserved it twice: a short docked pane framed at minZoom.
	const FIT_PADDING = $derived(
		showMinimap
			? { top: '28px', right: '28px', bottom: '118px', left: '28px' }
			: { top: '28px', right: '28px', bottom: '28px', left: '28px' }
	);
	function frameNodes(list: any[]) {
		if (!list.length) return;
		try {
			fitView({ nodes: list.map((n) => ({ id: n.id })), duration: 260, padding: FIT_PADDING as any, maxZoom: 1 });
		} catch {
			/* the pane is not up yet */
		}
	}
	const frameSelected = () => {
		const sel = selectedVisible();
		frameNodes(sel.length ? sel : (nodes as any[]).filter((n) => !n.hidden));
	};
	const frameAll = () => frameNodes((nodes as any[]).filter((n) => !n.hidden));

	// =================================================================================
	// 36 F11 / S4 — TIDY GRAPH. The same layout the game templates are authored with
	// ($lib/graphLayout), on the cards as they are DRAWN: sizes from xyflow's measurement,
	// wire ends from its handle bounds, so a 24-socket group card counts as tall as it is.
	// Every move lands as ONE undo step and one nodemove per card (commitMoves), so peers
	// see the tidy and Ctrl+Z takes it back whole (S8).
	// =================================================================================
	function graphModel() {
		const vis = (nodes as any[]).filter((n) => !n.hidden && !isPseudo(n));
		const ids = new Set(vis.map((n) => n.id));
		const boxes = vis.map((n) => {
			const w = n.measured?.width ?? n.width ?? 150;
			const h = n.measured?.height ?? n.height ?? 80;
			const kind: 'node' | 'note' | 'group' | 'frame' = n.type === 'note' ? (n.data?.frame ? 'frame' : 'note') : n.type === 'group' ? 'group' : 'node';
			return { id: n.id, x: n.position.x, y: n.position.y, w, h, kind };
		});
		const wires: any[] = [];
		for (const e of edges as any[]) {
			if (!ids.has(e.source) || !ids.has(e.target) || e.hidden) continue;
			const s = getInternalNode(e.source);
			const t = getInternalNode(e.target);
			const pick = (list: any[] | null | undefined, id: string | null | undefined) => (list ? (!id ? list[0] : list.find((h) => h.id === id)) : null) ?? null;
			const sh = pick(s?.internals.handleBounds?.source, e.sourceHandle);
			const th = pick(t?.internals.handleBounds?.target, e.targetHandle);
			const sb = boxes.find((b) => b.id === e.source)!;
			const tb = boxes.find((b) => b.id === e.target)!;
			const end = (h: any, b: any, fallback: string) => {
				const pos = h?.position ?? fallback;
				const hx = h?.x ?? (fallback === 'right' ? b.w : 0);
				const hy = h?.y ?? b.h / 2;
				const hw = h?.width ?? 0;
				const hh = h?.height ?? 0;
				if (pos === 'right') return { x: hx + hw, y: hy + hh / 2, pos };
				if (pos === 'top') return { x: hx + hw / 2, y: hy, pos };
				if (pos === 'bottom') return { x: hx + hw / 2, y: hy + hh, pos };
				return { x: hx, y: hy + hh / 2, pos };
			};
			const a = end(sh, sb, 'right');
			const b = end(th, tb, 'left');
			wires.push({ id: e.id, source: e.source, target: e.target, sx: a.x, sy: a.y, sp: a.pos, tx: b.x, ty: b.y, tp: b.pos });
		}
		return { boxes, wires };
	}
	function lintHere() {
		const m = graphModel();
		return lintGraph(m.boxes, m.wires);
	}
	function tidyGraph(mode: 'layout' | 'repair' = 'layout') {
		const m = graphModel();
		if (m.boxes.length < 2) {
			showToast('Nothing to tidy here');
			return null;
		}
		const before = lintGraph(m.boxes, m.wires);
		const r = mode === 'repair' ? repairLayout(m.boxes, m.wires) : layeredLayout(m.boxes, m.wires);
		const moved = commitMoves(r.boxes.map((b) => ({ id: b.id, x: Math.round(b.x), y: Math.round(b.y) })));
		const n = moved?.length ?? 0;
		showToast(
			n
				? `${mode === 'repair' ? 'Fixed' : 'Tidied'}: ${n} card${n === 1 ? '' : 's'} moved; ${r.lint.ok ? 'nothing overlaps, no wire crosses a card' : lintSummary(r.lint)} (Ctrl+Z undoes it)`
				: before.ok
					? 'Already tidy: nothing overlaps, no wire crosses a card'
					: 'Could not tidy this graph: ' + lintSummary(before)
		);
		if (n && mode === 'layout') tick().then(() => setTimeout(frameAll, 60));
		return { moved: n, before, after: r.lint };
	}

	// =================================================================================
	// 36 F10 — WHERE THE EDITOR OPENS. It used to fit ONCE, at mount (xyflow's `fitView`
	// prop): a scene loaded with the editor already open kept the last scene's pan and zoom
	// (Target Toss opened on Mini Golf's view, cut off at the right). Every OPEN — the pane
	// mounting, the active graph switching, a scene replacing the graphs (flowViewEpoch) —
	// now shows the graph's saved view (where a hand left it: this session, or the file's
	// `flowViews`) or frames every node. A graph that is still empty is framed the moment
	// its first nodes arrive (a joiner's snapshot, a recipe). Setting: Node editor opens.
	// =================================================================================
	let paneEl: HTMLDivElement | null = $state(null);
	/** an open is waiting for nodes to frame */
	let framePending = false;
	/** bumps per open, so a slow retry of an older open gives up */
	let openSeq = 0;
	const visibleCount = () => (nodes as any[]).filter((n) => !n.hidden).length;
	function paneSize() {
		return { w: paneEl?.clientWidth ?? 0, h: paneEl?.clientHeight ?? 0 };
	}
	function frameOnOpen() {
		framePending = false;
		try {
			// no `nodes` list: xyflow frames every VISIBLE node once they are measured (the
			// call is queued until then), so this works while the new graph is still mounting
			fitView({ padding: FIT_PADDING as any, maxZoom: 1, duration: 0 });
		} catch {
			/* the pane is not up yet */
		}
	}
	function openView() {
		const seq = ++openSeq;
		const graphId = activeId;
		const choice = openingView(graphId, get(nodeEditorOpens));
		if (choice.kind === 'saved') {
			framePending = false;
			const place = (tries: number) => {
				if (seq !== openSeq) return;
				const { w, h } = paneSize();
				if (w && h) {
					void setViewport(viewportOf(choice.view, w, h)).then((ok) => {
						if (!ok && tries > 0) requestAnimationFrame(() => place(tries - 1));
					});
				} else if (tries > 0) requestAnimationFrame(() => place(tries - 1));
			};
			place(60);
			return;
		}
		if (visibleCount() === 0) framePending = true;
		else frameOnOpen();
	}
	// the opens: mount + a graph switch + a scene load (each re-runs this effect)
	$effect(() => {
		void activeId;
		void $flowViewEpoch;
		untrack(() => tick().then(openView));
	});
	// an empty graph that was opened is framed when its first nodes arrive
	$effect(() => {
		const count = (nodes as any[]).filter((n) => !n.hidden).length;
		// re-checked when it runs: an open queued in the same flush (a switch back to a graph
		// with a saved view) clears it first, and must not be framed over
		if (count > 0 && framePending) untrack(() => tick().then(() => framePending && frameOnOpen()));
	});
	/** where a hand gesture on the pane started (a click with no travel ends one too) */
	let moveFrom: { x: number; y: number; zoom: number } | null = null;
	function onMoveStart(event: MouseEvent | TouchEvent | null, vp: { x: number; y: number; zoom: number }) {
		moveFrom = event ? { ...vp } : null;
	}
	/** a hand moved the view (a programmatic fit or focus passes no event): remember it */
	function onMoveEnd(event: MouseEvent | TouchEvent | null, vp: { x: number; y: number; zoom: number }) {
		const from = moveFrom;
		moveFrom = null;
		// only a gesture a hand STARTED counts: an animated fit (A, F, focus a node) can end with
		// an event attached while its start had none
		if (!event || !from || level) return;
		// a click that went nowhere is not "where it was left" (xyflow ends a move for it too)
		if (Math.abs(from.x - vp.x) < 0.5 && Math.abs(from.y - vp.y) < 0.5 && Math.abs(from.zoom - vp.zoom) < 1e-4) return;
		framePending = false;
		const { w, h } = paneSize();
		if (w && h) rememberView(activeId, viewOf(vp, w, h));
	}

	function selectAll() {
		nodes = (nodes as any[]).map((n) => (!n.hidden && !n.selected ? { ...n, selected: true } : n)) as Node[];
	}
	function selectOnly(ids: string[]) {
		const set = new Set(ids);
		nodes = (nodes as any[]).map((n) => (set.has(n.id) !== !!n.selected && !n.hidden ? { ...n, selected: set.has(n.id) } : n)) as Node[];
	}

	const CLIP_KEY = 'nodeClipboard';
	let clipboard: any = null;
	function readClipboard() {
		if (clipboard) return clipboard;
		try {
			const raw = safeStorage.getItem(CLIP_KEY);
			const parsed = raw ? JSON.parse(raw) : null;
			return parsed?.tp === 'nodes' ? parsed : null;
		} catch {
			return null;
		}
	}
	function copySelection(cut = false) {
		const sel = selectedVisible();
		if (!sel.length) return;
		clipboard = copyPayload(storeNodesNow(), storeEdgesNow(), sel.map((n) => n.id), serializeNode, serializeEdge);
		try {
			safeStorage.setItem(CLIP_KEY, JSON.stringify(clipboard));
		} catch {
			/* too big for storage: this tab keeps it */
		}
		if (cut) commitDelete(sel.map((n) => n.id));
		else showToast(`Copied ${clipboard.nodes.length} node${clipboard.nodes.length === 1 ? '' : 's'}`);
	}
	function pasteAt(at?: { x: number; y: number }) {
		const payload = readClipboard();
		if (!payload?.nodes?.length) {
			showToast('Nothing to paste. Copy some nodes first (Ctrl+C)');
			return;
		}
		const out = instantiatePayload(payload, () => crypto.randomUUID(), { at: at ?? cursorFlowPos() });
		commitCreate(out.nodes, out.edges);
	}
	function duplicateSelection() {
		const sel = selectedVisible();
		if (!sel.length) return;
		const payload = copyPayload(storeNodesNow(), storeEdgesNow(), sel.map((n) => n.id), serializeNode, serializeEdge);
		const out = instantiatePayload(payload, () => crypto.randomUUID(), { offset: { x: 40, y: 40 } });
		commitCreate(out.nodes, out.edges);
	}
	function deleteSelection() {
		const sel = selectedVisible();
		const selE = selectedRealEdges();
		if (!sel.length && !selE.length) return;
		commitDelete(
			sel.map((n) => n.id),
			selE.map((e) => e.id)
		);
	}

	/** members of the selection a data toggle applies to (a group passes it to its contents) */
	function toggleTargets(includeGroupsContents: boolean) {
		const sn = storeNodesNow();
		const parents = parentMap(sn);
		const out = new Set<string>();
		for (const n of selectedVisible()) {
			out.add(n.id);
			if (includeGroupsContents && isGroup(n)) for (const d of descendantsOf(parents, n.id)) out.add(d);
		}
		return sn.filter((n) => out.has(n.id));
	}
	function toggleMute() {
		const targets = toggleTargets(true).filter((n) => !isNote(n));
		if (!targets.length) return;
		const mute = targets.some((n) => !n.data?.muted);
		commitData(targets.map((n) => ({ id: n.id, patch: { muted: mute } })));
		showToast(mute ? `Muted ${targets.length} node${targets.length === 1 ? '' : 's'} (they do nothing until unmuted)` : 'Unmuted');
	}
	// 48 D1: F9 / the node menu — a breakpoint on every selected node (all on unless every one has one)
	function toggleBreakpoints() {
		const targets = toggleTargets(false).filter((n) => !isNote(n) && !isGroup(n));
		if (!targets.length) return;
		const on = targets.some((n) => !bpSet.has(n.id));
		for (const n of targets) toggleBreakpoint(n.id, on);
		showToast(on ? `Breakpoint on ${targets.length === 1 ? 'this node' : targets.length + ' nodes'}. Play pauses when an event reaches it` : 'Breakpoint removed');
	}
	function toggleCollapse() {
		const targets = toggleTargets(false);
		if (!targets.length) return;
		const collapse = targets.some((n) => !n.data?.collapsed);
		commitData(targets.map((n) => ({ id: n.id, patch: { collapsed: collapse } })));
	}

	function arrangeSelection(op: 'column' | 'row' | 'distributeV' | 'distributeH') {
		const sel = selectedVisible();
		if (sel.length < 2) {
			showToast('Select two or more nodes to align them');
			return;
		}
		if ((op === 'distributeV' || op === 'distributeH') && sel.length < 3) {
			showToast('Select three or more nodes to distribute them');
			return;
		}
		commitMoves(arrange(sel, op));
	}
	function nudge(delta: [number, number]) {
		const sel = selectedVisible();
		if (!sel.length) return;
		const step = gridSnapOn ? gridSize : 10;
		commitMoves(sel.map((n) => ({ id: n.id, x: Math.round(n.position.x + delta[0] * step), y: Math.round(n.position.y + delta[1] * step) })));
	}

	// --- groups ------------------------------------------------------------------------
	function groupSelection() {
		const sel = selectedVisible().filter((n) => !isPseudo(n));
		if (!sel.length) {
			showToast('Select the nodes to group first');
			return;
		}
		const sn = storeNodesNow();
		const group = makeGroup(sn, storeEdgesNow(), sel.map((n) => n.id), crypto.randomUUID(), { typeOf: socketTypeOf });
		// the group takes the members' place in the group we are inside
		const extra: any[] = [];
		if (level) {
			const parent = sn.find((n) => n.id === level);
			if (parent) {
				const before = { children: [...(parent.data?.children ?? [])] };
				const memberIds = new Set(sel.map((n) => n.id));
				const after = { children: [...before.children.filter((c: string) => !memberIds.has(c)), group.id] };
				setNodeData(level, after, activeId);
				extra.push({ id: level, before, after });
			}
		}
		// the parent's children were rewritten above, so the group must not join it again
		commitCreate([group], [], extra, { join: false });
		showToast(`Grouped ${sel.length} node${sel.length === 1 ? '' : 's'}. Double-click or Tab to open it`);
	}
	function ungroup(id?: string) {
		const sn = storeNodesNow();
		const sel = selectedVisible().filter(isGroup);
		const targets = id ? sn.filter((n) => n.id === id && isGroup(n)) : sel.length ? sel : level ? sn.filter((n) => n.id === level) : [];
		if (!targets.length) {
			showToast('Select a group to ungroup');
			return;
		}
		const parents = parentMap(sn);
		inBatch('Ungroup', () => {
			for (const g of targets) {
				const parentId = parents.get(g.id) ?? null;
				const children = [...(g.data?.children ?? [])];
				if (parentId) {
					const parent = storeNodesNow().find((n) => n.id === parentId);
					const before = [...(parent?.data?.children ?? [])];
					commitData([{ id: parentId, patch: { children: [...before.filter((c: string) => c !== g.id), ...children] } }]);
				}
				if (level === g.id) level = parentId;
				// the members stay exactly where they are: only the group node goes
				commitDelete([g.id], [], { contents: false });
			}
		});
	}
	function enterGroup(id?: string) {
		const target = id ?? selectedVisible().find(isGroup)?.id;
		if (!target) return;
		level = target;
		tick().then(() => setTimeout(frameAll, 30));
	}
	function leaveGroup() {
		if (!level) return;
		const left = level;
		level = parentMap(storeNodesNow()).get(left) ?? null;
		tick().then(() => {
			selectOnly([left]);
			setTimeout(() => frameNodes((nodes as any[]).filter((n) => n.id === left)), 30);
		});
	}
	/** Tab: enter the one selected group — else (78 F1) open the node search. With ONE node selected
	 * it is the drag-to-search list from that node's output, placed to its right; leaving a group is Esc. */
	function toggleGroup() {
		const sel = selectedVisible();
		const g = sel.find(isGroup);
		if (g && sel.length === 1) {
			enterGroup(g.id);
			return;
		}
		// nothing selected inside a group: Tab leaves it, as it always did
		if (!sel.length && level) {
			leaveGroup();
			return;
		}
		const one = sel.length === 1 && !isNote(sel[0]) ? storeNodesNow().find((n) => n.id === sel[0].id) : null;
		const from = one ? wireEndOf(one.id, candidateOutputs(String(one.type))[0] ?? null, 'source') : null;
		if (!one || !from) {
			addSearch();
			return;
		}
		const p = lastPointer ?? paneCentre();
		const w = sel[0].measured?.width ?? sel[0].width ?? 150;
		openWireSearch(p.x, p.y, from, { x: sel[0].position.x + w + 60, y: sel[0].position.y + 20 });
	}

	// --- notes -------------------------------------------------------------------------
	function addNote(at?: { x: number; y: number }) {
		const p = at ?? cursorFlowPos();
		commitCreate([
			{
				id: crypto.randomUUID(),
				type: NOTE_TYPE,
				position: { x: Math.round(p.x), y: Math.round(p.y) },
				data: { label: 'Note', type: NOTE_TYPE, title: 'Note', text: '', color: 'yellow', w: 220, h: 140 }
			}
		]);
		propsOpenFor('settings');
	}
	function noteAroundSelection() {
		const sel = selectedVisible().filter((n) => !isNote(n));
		if (!sel.length) {
			showToast('Select the nodes the note should frame');
			return;
		}
		const rect = frameRect(sel);
		if (!rect) return;
		commitCreate([
			{
				id: crypto.randomUUID(),
				type: NOTE_TYPE,
				position: { x: rect.x, y: rect.y },
				data: { label: 'Frame', type: NOTE_TYPE, title: 'Frame', text: '', color: 'blue', w: rect.w, h: rect.h, frame: sel.map((n) => n.id) }
			}
		]);
		propsOpenFor('settings');
	}
	function noteResized(arg: { id: string; x: number; y: number; w: number; h: number }) {
		inBatch('Resize note', () => {
			commitMoves([{ id: arg.id, x: Math.round(arg.x), y: Math.round(arg.y) }]);
			commitData([{ id: arg.id, patch: { w: arg.w, h: arg.h } }]);
		});
		// the resizer leaves xyflow's own width/height on the node, which would pin the
		// wrapper at that size forever (an undo or a collapse could not shrink it): the
		// note's size is its DATA, so drop them
		updateGraph(activeId, (g) => ({
			nodes: g.nodes.map((n: any) => {
				if (n.id !== arg.id || (n.width === undefined && n.height === undefined)) return n;
				const { width: _w, height: _h, ...rest } = n;
				return rest;
			}),
			edges: g.edges
		}));
	}
	function propsOpenFor(tab: 'info' | 'settings') {
		propsOpen = true;
		propsTab = tab;
		writePanelOpen('flowPropsOpen', true);
		LS?.setItem('flowPropsTab', tab);
	}

	function openCode(node?: any) {
		const target = node ?? selectedVisible()[0];
		// 36 (G1): the code workspace first (script / behaviour / kit / module / coderef), then U11's built-ins
		const spec = target ? findNodeSpec(String(target.type)) : null;
		if (target && nodeHasCode(target, spec)) {
			void openCodeRequest(openCodeRequestFor(target, activeId, spec));
			return;
		}
		if (!target || !openNodeCode(target, activeId)) showToast('This node has no code to open');
	}

	// --- 36 B7: a group (or any selection) as a .tpnode file -----------------------------
	function exportTpnode(ids?: string[]) {
		const pick = ids ?? selectedVisible().map((n) => n.id);
		if (!pick.length) return;
		const sn = storeNodesNow();
		const first = sn.find((n) => n.id === pick[0]);
		const name = pick.length === 1 && isGroup(first) ? first.data?.label ?? 'Node group' : 'Node group';
		const file = buildTpnode(copyPayload(sn, storeEdgesNow(), pick, serializeNode, serializeEdge), name, { app: APP_VERSION });
		const blob = new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' });
		const a = document.createElement('a');
		a.href = URL.createObjectURL(blob);
		a.download = tpnodeFileName(name);
		document.body.appendChild(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(a.href), 2000);
		showToast('Saved ' + a.download);
	}
	/** Read .tpnode text and place it at `at` (flow coordinates) — one undo step. */
	function importTpnodeText(text: string, at?: { x: number; y: number }) {
		const parsed = parseTpnode(text);
		if (!parsed.ok) {
			showToast(parsed.error);
			return false;
		}
		const out = instantiatePayload(parsed.payload, () => crypto.randomUUID(), { at: at ?? cursorFlowPos() });
		commitCreate(out.nodes, out.edges);
		showToast(`Added "${parsed.name}" (${out.nodes.length} node${out.nodes.length === 1 ? '' : 's'})`);
		return true;
	}
	let tpnodeInput: HTMLInputElement | null = $state(null);
	let tpnodeAt: { x: number; y: number } | null = null;
	function pickTpnode(at?: { x: number; y: number }) {
		tpnodeAt = at ?? cursorFlowPos();
		tpnodeInput?.click();
	}
	async function onTpnodePicked(event: Event) {
		const input = event.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (file) importTpnodeText(await file.text(), tpnodeAt ?? undefined);
	}

	/** Shift+A / Space: the pane menu at the cursor, already searching */
	function addSearch() {
		const p = lastPointer ?? paneCentre();
		openPaneMenu(p.x, p.y, true);
	}

	// the registry's node rows reach these by name (nodeEditorActions)
	onMount(() =>
		installNodeActions(
			viewOnlyGuard({
				frame: frameSelected,
				frameAll,
				addSearch,
				delete: deleteSelection,
				duplicate: duplicateSelection,
				selectAll,
				copy: () => copySelection(false),
				cut: () => copySelection(true),
				paste: () => pasteAt(),
				mute: toggleMute,
				breakpoint: toggleBreakpoints,
				collapse: toggleCollapse,
				group: groupSelection,
				ungroup: () => ungroup(),
				toggleGroup,
				enterGroup: (id?: string) => enterGroup(id),
				leaveGroup,
				addNote: () => addNote(),
				noteAround: noteAroundSelection,
				noteResized,
				tidy: () => tidyGraph('layout'),
				tidyKeep: () => tidyGraph('repair'),
				alignColumn: () => arrangeSelection('column'),
				alignRow: () => arrangeSelection('row'),
				distributeV: () => arrangeSelection('distributeV'),
				distributeH: () => arrangeSelection('distributeH'),
				nudge: (d: [number, number]) => nudge(d),
				openCode: () => openCode()
			}),
			{ insideGroup: () => !!level }
		)
	);

	// the pane shows when it holds the keyboard (keys fire in the focused panel)
	let hasKeys = $state(lastScope() === 'nodes');
	onMount(() => onScopeChange((scope) => (hasKeys = scope === 'nodes')));

	// the open group's breadcrumb
	const crumbs = $derived(
		level
			? pathTo(parentMap(nodes as any[]), level).map((id) => ({
					id,
					label: (nodes as any[]).find((n) => n.id === id)?.data?.label ?? 'Group'
				}))
			: []
	);

	// 41 G15 — THE BREADCRUMB BAR: Scene › <object> › ⧉ group › ⧉ group, one line above the
	// graph (ui/Breadcrumbs). Every crumb opens its SIBLINGS to jump to. At the graph level a
	// crumb's siblings are the scene's flows (Main + every object that owns one) — the same
	// list from Scene and from the object, because that is the one choice at that level. Picking
	// the current one goes back to the TOP of that flow (out of any open group).
	// $objectsGroup is read on purpose: a rename/delete must reach the rows (THREE is not reactive)
	const flowRows = $derived.by(() => {
		const group = $objectsGroup as any;
		const rows = Object.keys($flowGraphs ?? {})
			.filter((key) => key !== SCENE_GRAPH)
			.map((uuid) => {
				const o = group?.getObjectByProperty?.('uuid', uuid);
				return { uuid, name: o?.name || o?.type || 'Object', missing: !o };
			})
			.filter((r) => !r.missing);
		// the object you are on is a flow destination even before it has a document
		if (activeId !== SCENE_GRAPH && !rows.some((r) => r.uuid === activeId))
			rows.push({ uuid: activeId, name: activeOwnerName, missing: false });
		return rows.sort((a, b) => a.name.localeCompare(b.name));
	});
	function flowSwitchItems() {
		const items: any[] = [
			{
				label: MAIN_GRAPH_LABEL + ': the Scene graph',
				icon: 'waypoints',
				checked: activeId === SCENE_GRAPH,
				tooltip: 'The scene-wide graph (deselects the object)',
				action: () => (activeId === SCENE_GRAPH ? (level = null) : deselectObject())
			}
		];
		if (flowRows.length) items.push({ section: 'Object flows' });
		for (const r of flowRows)
			items.push({
				label: r.name,
				icon: 'box',
				checked: r.uuid === activeId,
				tooltip: r.uuid === activeId ? 'The top of this flow' : `Edit ${r.name}'s flow (selects it)`,
				action: () => (r.uuid === activeId ? (level = null) : applySelectionSet([r.uuid]))
			});
		return items;
	}
	/** the groups that share `groupId`'s parent — the crumb's siblings */
	function groupSiblingItems(groupId: string) {
		const all = nodes as any[];
		const parents = parentMap(all);
		const parent = parents.get(groupId) ?? null;
		return all
			.filter((n) => isGroup(n) && (parents.get(n.id) ?? null) === parent)
			.map((n) => ({ id: n.id, label: n.data?.label ?? 'Group' }))
			.sort((a, b) => a.label.localeCompare(b.label))
			.map((g) => ({
				label: g.label,
				icon: 'group',
				checked: g.id === groupId,
				tooltip: g.id === groupId && g.id !== level ? 'Back to this group' : 'Open this group',
				action: () => enterGroup(g.id)
			}));
	}
	const breadcrumbs = $derived.by(() => {
		const list: any[] = [
			{
				key: 'scene',
				label: 'Scene',
				icon: 'house',
				title: activeId === SCENE_GRAPH ? `Scene: the ${MAIN_GRAPH_LABEL} graph` : 'Scene: every flow in it',
				siblings: flowSwitchItems
			}
		];
		if (activeId !== SCENE_GRAPH)
			list.push({ key: 'object', label: activeOwnerName, icon: 'box', title: activeOwnerName + ': object flow', siblings: flowSwitchItems });
		for (const c of crumbs)
			list.push({ key: 'group:' + c.id, label: c.label, icon: 'group', title: c.label + ': group', siblings: () => groupSiblingItems(c.id) });
		return list;
	});

	// =================================================================================
	// 78 F24 — WRONG WIRING IS VISIBLE: the flow lint (pure, $lib/flowLint.js — the agent tools ask
	// the same function) runs over the drawn graph; a flagged wire is dashed red, carries a chip
	// at its middle whose tooltip says what is wrong, and the chip and the wire's own menu offer
	// the fix (Reverse) as ONE undo step.
	// =================================================================================
	const lintFindings: FlowLintFinding[] = $derived.by(() => {
		const drawn = (nodes as any[]).filter((n) => !n.hidden);
		const ids = new Set(drawn.map((n) => n.id));
		void $sceneRevision; // 102b-flows: a tag / group / name set follows the scene
		void $selectorCoreVersion; // …and is only known once the resolver chunk is in
		const root = $objectsGroup;
		return lintFlowGraph(drawn, (edges as any[]).filter((e) => !e.hidden && ids.has(e.source) && ids.has(e.target)), {
			// null = still loading: not flagged yet
			resolve: (data) => resolveTargets(data, root) ?? ['?']
		});
	});
	/** where a flagged wire's chip sits: halfway between the source's right edge and the target's left */
	const lintChips = $derived.by(() => {
		const byId = new Map((nodes as any[]).map((n) => [n.id, n]));
		return lintFindings
			.map((f) => {
				const a = byId.get(f.source);
				const b = byId.get(f.target);
				if (!a || !b) return null;
				const aw = a.measured?.width ?? a.width ?? 150;
				const ah = a.measured?.height ?? a.height ?? 40;
				const bh = b.measured?.height ?? b.height ?? 40;
				const x1 = a.position.x + aw;
				const y1 = a.position.y + ah / 2;
				const x2 = b.position.x;
				const y2 = b.position.y + bh / 2;
				return { f, x: (x1 + x2) / 2, y: (y1 + y2) / 2, x1, y1, x2, y2 };
			})
			.filter((c): c is { f: FlowLintFinding; x: number; y: number; x1: number; y1: number; x2: number; y2: number } => !!c);
	});
	/** Apply a finding's fix: the flagged wire goes, the reversed one comes — ONE undo step. */
	function reverseWire(f: FlowLintFinding) {
		if (!f.fix) return;
		const fresh = makeEdge(f.fix);
		const exists = storeEdgesNow().some((e) => e.id === fresh.id);
		inBatch('Reverse wire', () => {
			commitDelete([], [f.edgeId]);
			if (!exists) commitCreate([], [fresh]);
		});
		showToast(exists ? 'Removed the backwards wire (the right one was already there)' : 'Wire reversed');
	}
	/** The rows a finding adds to a wire's menus. Only a finding with a fix (a backwards wire)
	 *  offers Reverse; a selector that matches nothing is fixed ON the selector, not the wire,
	 *  so its row picks that card (card 141.9891: it used to offer Reverse, which did nothing). */
	function lintRows(f: FlowLintFinding): any[] {
		if (f.code === 'selector-matches-nothing')
			return [
				{ header: { title: 'Matches no objects', badge: 'acts on nothing' } },
				{ label: 'Pick the selector', icon: 'locate-fixed', tooltip: f.message, action: () => focusRequested(f.target) }
			];
		if (!f.fix) return [];
		return [
			{ header: { title: 'Backwards wire', badge: 'never fires' } },
			{ label: 'Reverse wire', icon: 'arrow-left-right', tooltip: f.message, action: () => reverseWire(f) }
		];
	}
	function lintMenu(f: FlowLintFinding, x: number, y: number) {
		if (f.code === 'selector-matches-nothing') {
			menu = {
				x,
				y,
				items: [...lintRows(f), { label: 'Disconnect', icon: 'x', tooltip: f.message, action: () => commitDelete([], [f.edgeId]) }]
			};
			return;
		}
		if (!f.fix) return;
		menu = {
			x,
			y,
			items: [...lintRows(f), { label: 'Disconnect', icon: 'x', action: () => commitDelete([], [f.edgeId]) }
			]
		};
	}

	// 78 F7: LIVE STATE ON THE CARDS — the runtime publishes one short line per card of the graph
	// shown here (~4 Hz, $lib/nodeLiveState.js); each sits just under its card. Only while mounted.
	$effect(() => {
		liveStateGraph.set(activeId);
	});
	onMount(() => () => {
		liveStateGraph.set(null);
		clearLiveStates();
	});
	const liveChips = $derived.by(() => {
		const states = $nodeLiveStates;
		const out: { id: string; text: string; x: number; y: number; w: number }[] = [];
		for (const n of nodes as any[]) {
			const text = states[n.id];
			if (!text || n.hidden || isPseudo(n)) continue;
			const h = n.measured?.height ?? n.height ?? 40;
			out.push({ id: n.id, text, x: n.position.x, y: n.position.y + h + 3, w: n.measured?.width ?? n.width ?? 150 });
		}
		return out;
	});

	// muted / collapsed cards: one generated stylesheet keyed by node id, so no node
	// component has to learn about either (CSS.escape keeps a hostile id inert)
	const bpSet = $derived(new Set($debugBreakpoints));
	const flagsCss = $derived.by(() => {
		const rules: string[] = [];
		const esc = (id: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(id) : id.replace(/[^\w-]/g, ''));
		for (const n of nodes as any[]) {
			if (n.hidden) continue;
			const sel = `.svelteFlow .svelte-flow__node[data-id="${esc(n.id)}"]`;
			if (n.data?.muted) rules.push(`${sel} .node-card{opacity:.45;filter:grayscale(.7)}${sel}::after{content:'muted';position:absolute;top:-9px;right:6px;font-size:9px;padding:0 4px;border-radius:4px;background:var(--border-strong);color:var(--text-2)}`);
			if (n.data?.collapsed && !isNote(n))
				rules.push(
					`${sel} .node-card>:last-child{position:absolute;inset:0 0 auto 0;height:0;padding:0;overflow:visible;visibility:hidden}${sel} .node-card>:last-child *{position:static}${sel} .node-card>:last-child .svelte-flow__handle{position:absolute!important;visibility:visible;top:14px!important}${sel} .node-card>:first-child{border-bottom:0}`
				);
			if (n.data?.collapsed && isNote(n)) rules.push(`${sel} .tp-note{height:28px!important}${sel} .tp-note-body{display:none}`);
			// 48 D1: a breakpoint is a red dot on the card's top-left corner (LOCAL, never node data)
			if (bpSet.has(n.id)) rules.push(`${sel}::before{content:'';position:absolute;z-index:1;top:-5px;left:-5px;width:11px;height:11px;border-radius:9999px;background:var(--danger);box-shadow:0 0 0 2px var(--bg-app)}`);
		}
		// 78 F24: a wire the lint flags draws dashed in the danger colour (the chip on it says why)
		for (const f of lintFindings) rules.push(`.svelteFlow .svelte-flow__edge[data-id="${esc(f.edgeId)}"] .svelte-flow__edge-path{stroke:var(--danger)!important;stroke-dasharray:6 4}`);
		return rules.join('\n');
	});

	// --- context menus ---

	function disconnectNode(id: string) {
		const ids = storeEdgesNow().filter((e) => e.source === id || e.target === id).map((e) => e.id);
		if (ids.length) commitDelete([], ids);
	}

	function deleteEdge(edge: any) {
		const ids = edge?.data?.proxy ? edge.data.reals ?? [] : [edge.id];
		if (ids.length) commitDelete([], ids);
	}

	/** a registry binding's current combo, for the menu hint */
	const hint = (id: string) => bindingOf(id) ?? undefined;

	function addNodeItems(flowPos: { x: number; y: number }) {
		return [
			...paletteCatalog([...nodeCatalog, ...$moduleNodeGroups], $disabledNodeTypes, libraryItems).map((group) => ({
				label: group.group,
				children: group.items.map((item: any) => ({
					label: item.label,
					action: () => addNode(item.type, item.label, flowPos)
				}))
			})),
			...(libraryItems.length ? [{ label: 'Library', children: libraryItems.map((m: any) => ({ label: m.name, action: () => void addLibraryNode(m.lib, flowPos) })) }] : []),
			...(mineItems.length ? [{ label: 'My nodes', children: mineItems.map((m: any) => ({ label: m.name, action: () => void addLibraryNode(m.lib, flowPos) })) }] : []),
			// 116: the community library opens its browser on Nodes; nothing is added from this menu
			...($libraryProvider ? [{ label: 'Community', children: [{ label: 'Browse community nodes', action: () => openLibraryBrowser({ kind: 'node' }) }] }] : []),
			{
				label: 'Custom',
				children: [
					...$customNodeDefs.map((def) => ({
						label: def.name,
						action: () => addCustomNode(def, flowPos)
					})),
					{ label: 'New custom node…', action: () => nodeDesignerOpen.set({ create: (name: string, code: string) => addNode('script', name, flowPos, { code }) }) }
				]
			}
		];
	}

	function openPaneMenu(x: number, y: number, search = false) {
		const flowPos = screenToFlowPosition({ x, y });
		const clip = readClipboard();
		menu = {
			x,
			y,
			flowPos,
			search,
			items: [
				// 16-P2: the pane menu no longer carries its own search POPUP — this row
				// reveals the shared context-menu filter, which flattens every group as
				// "Group ▸ Node" with the same ranking as everywhere else. Typing
				// anywhere in the menu does the same thing (the filter input is always
				// focused), so this row is just the discoverable way in.
				{ label: 'Search nodes…', revealFilter: true, hint: hint('nodes.add-search') },
				{ label: 'Add note', icon: 'sticky-note', hint: hint('nodes.add-note'), action: () => addNote(flowPos) },
				...(clip?.nodes?.length
					? [{ label: `Paste ${clip.nodes.length} node${clip.nodes.length === 1 ? '' : 's'}`, icon: 'file-plus', hint: hint('nodes.paste'), action: () => pasteAt(flowPos) }]
					: []),
				{ label: 'Select all', hint: hint('nodes.select-all'), action: selectAll },
				{ label: 'Frame all', icon: 'focus', hint: hint('nodes.frame-all'), action: frameAll },
				{ label: 'Tidy graph', icon: 'network', hint: hint('nodes.tidy'), action: () => tidyGraph('layout') },
				{ label: 'Fix overlaps and crossings', icon: 'wand-sparkles', hint: hint('nodes.tidy-keep'), action: () => tidyGraph('repair') },
				{ label: 'Import node group (.tpnode)…', icon: 'folder-input', action: () => pickTpnode(flowPos) },
				...(level
					? [
							{ label: 'Leave group', icon: 'undo-2', hint: 'Esc', action: leaveGroup },
							{ label: 'Ungroup this group', hint: hint('nodes.ungroup'), action: () => ungroup(level ?? undefined) }
						]
					: []),
				{ section: 'Add' },
				recipeItems(),
				...addNodeItems(flowPos)
			]
		};
	}

	/** 78 F27: the starter recipes — one-click inserts into the selected object's own flow */
	function recipeItems() {
		const onObject = activeId !== SCENE_GRAPH;
		return {
			label: 'Recipes',
			icon: 'wand-sparkles',
			children: STARTER_RECIPES.map((r) => ({
				label: r.label,
				icon: r.icon,
				tooltip: onObject ? r.tooltip : 'Select an object first: a recipe goes into its own flow',
				disabled: !onObject,
				action: () => {
					const result = insertStarterRecipe(r.id, activeId);
					showToast(result.ok ? `Added the ${r.label.replace(/ \(.*$/, '').toLowerCase()} recipe. Press Play to try it` : result.error);
				}
			}))
		};
	}

	const onPaneContextMenu = ({ event }: { event: MouseEvent }) => {
		event.preventDefault();
		openPaneMenu(event.clientX, event.clientY);
	};

	/** 2.0-n3c: Convert to code / Convert back, one undo step; the converted node is selected after */
	async function runConvert(id: string, back: boolean) {
		const { convertNode } = await import('$lib/convertToCode');
		const result = convertNode(id, { back, graphId: activeId });
		if (!result.ok) showToast(result.error);
		else void tick().then(() => selectOnly([result.focus]));
	}

	/** The menu for a SET of nodes (a multi-selection, or one node). */
	function selectionItems(list: any[]) {
		const one = list.length === 1 ? list[0] : null;
		const groups = list.filter(isGroup);
		const muted = list.some((n) => n.data?.muted);
		const collapsed = list.some((n) => n.data?.collapsed);
		const n = list.length;
		const items: any[] = [];
		if (one && (nodeHasCode(one, findNodeSpec(String(one.type))) || nodeUxHasCode(one))) items.push({ label: 'Open code', icon: 'file-text', action: () => openCode(one) });
		if (one && savableToMine(one)) items.push({ label: 'Save to My nodes', icon: 'bookmark', tooltip: 'Keep this node in your account to add it to any scene', action: () => void saveNodeToMine(one) });
		// 2.0-n3c: a pure value node becomes a Script node holding its own reference JS; back while unchanged
		const conv = one ? conversionState(one, $flowGraphs[activeId]) : null;
		if (conv === 'convert') items.push({ label: 'Convert to code', icon: 'file-code', tooltip: 'Turn this node into a Script node that does the same thing, so you can edit how it works', action: () => runConvert(one.id, false) });
		else if (conv === 'back') items.push({ label: 'Convert back', icon: 'undo-2', tooltip: 'Return the built-in node (its code is unchanged)', action: () => runConvert(one.id, true) });
		else if (conv === 'changed') items.push({ label: 'Convert back', icon: 'undo-2', disabled: true, tooltip: 'The code was edited since Convert to code, so the built-in cannot do what it does now', action: () => {} });
		if (one && isGroup(one)) items.push({ label: 'Open group', icon: 'folder-input', hint: hint('nodes.enter-group'), action: () => enterGroup(one.id) });
		items.push({ label: n > 1 ? `Group ${n} nodes` : 'Group', icon: 'group', hint: hint('nodes.group'), action: groupSelection });
		if (groups.length) items.push({ label: groups.length > 1 ? `Ungroup ${groups.length}` : 'Ungroup', icon: 'ungroup', hint: hint('nodes.ungroup'), action: () => ungroup() });
		items.push({ label: 'Add note around', icon: 'sticky-note', hint: hint('nodes.note-around'), action: noteAroundSelection });
		items.push({ label: one && isGroup(one) ? 'Export group (.tpnode)…' : 'Export as node group (.tpnode)…', icon: 'download', action: () => exportTpnode(list.map((x) => x.id)) });
		items.push({ section: ' ' });
		items.push({ label: 'Duplicate', icon: 'copy', hint: hint('nodes.duplicate'), action: duplicateSelection });
		items.push({ label: 'Copy', icon: 'copy', hint: hint('nodes.copy'), action: () => copySelection(false) });
		items.push({ label: 'Cut', hint: hint('nodes.cut'), action: () => copySelection(true) });
		const clip = readClipboard();
		if (clip?.nodes?.length) items.push({ label: 'Paste', icon: 'file-plus', hint: hint('nodes.paste'), action: () => pasteAt() });
		items.push({ section: ' ' });
		if (!list.every(isNote)) items.push({ label: muted ? 'Unmute' : 'Mute (bypass)', icon: muted ? 'eye' : 'eye-off', hint: hint('nodes.mute'), action: toggleMute });
		if (!list.every((x) => isNote(x) || isGroup(x))) {
			const hasBp = list.some((x) => bpSet.has(x.id));
			items.push({ label: hasBp ? 'Remove breakpoint' : 'Breakpoint (pause Play here)', icon: 'circle', hint: hint('nodes.breakpoint'), action: toggleBreakpoints });
		}
		items.push({ label: collapsed ? 'Expand' : 'Collapse', icon: collapsed ? 'chevron-down' : 'chevron-up', hint: hint('nodes.collapse'), action: toggleCollapse });
		items.push({ label: 'Frame', icon: 'focus', hint: hint('nodes.frame-selected'), action: frameSelected });
		if (n > 1)
			items.push({
				label: 'Align',
				icon: 'sliders-horizontal',
				children: [
					{ label: 'Column (left edges)', hint: hint('nodes.align-column'), action: () => arrangeSelection('column') },
					{ label: 'Row (top edges)', hint: hint('nodes.align-row'), action: () => arrangeSelection('row') },
					{ label: 'Distribute vertically', hint: hint('nodes.distribute-v'), disabled: n < 3, action: () => arrangeSelection('distributeV') },
					{ label: 'Distribute horizontally', hint: hint('nodes.distribute-h'), disabled: n < 3, action: () => arrangeSelection('distributeH') }
				]
			});
		if (one && !isNote(one)) items.push({ label: 'Disconnect all', icon: 'x', action: () => disconnectNode(one.id) });
		items.push({ label: n > 1 ? `Delete ${n} nodes` : 'Delete node', danger: true, icon: 'trash-2', hint: hint('nodes.delete'), action: deleteSelection });
		return items;
	}

	const onNodeContextMenu = ({ node, event }: { node: Node; event: MouseEvent }) => {
		event.preventDefault();
		if (isPseudo(node)) {
			menu = { x: event.clientX, y: event.clientY, items: [{ label: 'Leave group', icon: 'undo-2', hint: 'Esc', action: leaveGroup }] };
			return;
		}
		// right-clicking a node outside the selection makes it the selection (DCC rule)
		const sel = selectedVisible();
		const list = sel.some((n) => n.id === node.id) ? sel : [node];
		if (list.length === 1 && !(node as any).selected) selectOnly([node.id]);
		menu = { x: event.clientX, y: event.clientY, items: selectionItems(list) };
	};

	const onSelectionContextMenu = ({ event }: { nodes: Node[]; event: MouseEvent }) => {
		event.preventDefault();
		const sel = selectedVisible();
		if (!sel.length) return;
		menu = { x: event.clientX, y: event.clientY, items: selectionItems(sel) };
	};

	/**
	 * 36 (G1): double-click a node that has code → its code. xyflow has no node double-click
	 * event, so this listens in CAPTURE on the wrapper: a code node's double-click is consumed
	 * here (the pane's zoom-on-double-click never sees it); every other double-click — a text
	 * field inside a card, the bare pane, a node without code — passes through untouched.
	 */
	function onNodeDoubleClick(event: MouseEvent) {
		const target = event.target as HTMLElement | null;
		if (!target || target.closest('input, textarea, select, [contenteditable="true"], .cm-editor')) return;
		const el = target.closest('.svelte-flow__node') as HTMLElement | null;
		const id = el?.dataset?.id;
		const node = id ? (nodes as any[]).find((n) => n.id === id) : null;
		const spec = node ? findNodeSpec(node.type) : null;
		if (!node || !nodeHasCode(node, spec)) return;
		event.stopPropagation();
		event.preventDefault();
		void openCodeRequest(openCodeRequestFor(node, activeId, spec));
	}

	const onEdgeContextMenu = ({ edge, event }: { edge: Edge; event: MouseEvent }) => {
		event.preventDefault();
		const finding = lintFindings.find((f) => f.edgeId === edge.id); // 78 F24
		menu = {
			x: event.clientX,
			y: event.clientY,
			items: [
				...(finding ? lintRows(finding) : []),
				{ label: (edge as any).data?.proxy ? 'Disconnect (the wire inside the group)' : 'Disconnect', action: () => deleteEdge(edge) }
			]
		};
	};

</script>

<!-- 36 U11: the node editor is a KEY SCOPE — its keymap rows fire while a press landed here last -->
<div class="flex h-full w-full" data-key-scope="nodes">
	<!-- muted / collapsed cards (generated, keyed by node id) -->
	{@html '<style>' + flagsCss + '</style>'}
	<input id="flow-tpnode-input" type="file" accept=".tpnode,application/json" class="hidden" bind:this={tpnodeInput} onchange={onTpnodePicked} />
	{#if paletteOpen}
		<div
			class="flex h-full w-40 shrink-0 flex-col overflow-hidden"
			bind:this={paletteEl}
			style="order: {paletteSide === 'right' ? 3 : 1}"
			bind:clientHeight={paletteColH}
		>
			<!-- #20 P7: the graph navigator sits ABOVE the palette in the same pane -->
			<GraphTree
				kind="flow"
				documents={$flowGraphs}
				sceneKey={SCENE_GRAPH}
				label="Flows"
				paneHeight={paletteColH}
			/>
			<div class="min-h-0 flex-1 overflow-y-auto" use:minimalScroll>
				<Sidebar onPick={addNodeAtCenter} onPlaceAt={addNodeAtScreen} library={libraryItems} mine={mineItems} updates={libraryUpdateRows} onUpdate={runLibraryUpdate} onMineMenu={(lib, x, y) => void openMineMenu(lib, x, y)} />
			</div>
		</div>
	{/if}
	<!-- showhide-v8 (owner 2026-11-09): the palette's ARROW handle (the one pane-handle pattern, $components/ui/PaneHandle)
	     on the divider, taking no margin; the swap button went — "Move the palette to the other side" is in its menu -->
	<div class="relative z-10 w-0" style="order: 2">
		<PaneHandle
			id="palette-toggle"
			edge={paletteSide === 'right' ? 'right' : 'left'}
			open={paletteOpen}
			label="the node palette"
			pane={paletteEl}
			windowKey="flow"
			style="top: 2.5rem; {paletteSide === 'right' ? 'right' : 'left'}: 0"
			onclick={() => {
				paletteOpen = !paletteOpen;
				writePanelOpen('flowPaletteOpen', paletteOpen);
			}}
			extraItems={[
				{
					label: 'Move the palette to the other side',
					icon: 'arrow-left-right',
					tooltip: 'The palette and the properties trade sides',
					action: () => {
						paletteSide = paletteSide === 'right' ? 'left' : 'right';
						safeStorage.setItem('flowPaletteSide', paletteSide);
					}
				}
			]}
		/>
	</div>
	<!-- 41 G15: the graph column = the breadcrumb bar (in the layout flow, so it can never cover
	     the graph — the old floating chips wrapped into a tower over the nodes on a phone) + the pane -->
	<div class="flex h-full min-w-0 grow flex-col" style="order: {paletteSide === 'right' ? 1 : 3}">
		<Breadcrumbs id="flow-scope-chip" label="Flow location" menuKey="flowCrumbs" crumbs={breadcrumbs}>
			{#snippet actions()}
				<!-- A6.4: how many nodes in THIS graph cannot be rendered. Counted per graph, because that
				     is the graph the user is looking at; the Notification Center entry on scene load covers
				     the case where the editor is closed entirely. -->
				{#if unknownHere}
					<KitButton
						id="flow-unknown-badge"
						variant="warn-text"
						size="sm"
						icon="circle-alert"
						title="These nodes come from a module that isn't installed. Click to open Modules"
						onclick={() => modulesOpen.set(true)}
					>{unknownHere} node{unknownHere === 1 ? ' needs' : 's need'} modules</KitButton>
				{/if}
				<!-- 48 D1: the Debugger panel (breakpoints, watch list, Step / Resume in Play) -->
				<KitButton id="flow-debugger-open" variant="icon" size="sm" icon="bug" label="Debugger" title={$announceUnread ? $announceUnread + ' new in the Debugger console (Announce in Edit)' : 'Debugger: breakpoints, watch list, step through Play'} onclick={() => setDebugOpen(true)} />
				<!-- 78 F14: an Announce in Edit goes to the Debugger's console; a dot says something arrived -->
				{#if $announceUnread}<span id="flow-console-dot" class="flow-console-dot" aria-label="{$announceUnread} new console lines"></span>{/if}
				{#if level}
					<!-- 36 U11: one level out of a group (Esc / Tab do the same) -->
					<KitButton id="flow-group-leave" variant="icon" size="sm" icon="corner-left-up" label="Leave the group (Esc)" title="Leave the group (Esc)" onclick={leaveGroup} />
				{/if}
				{#if activeId !== SCENE_GRAPH && hasActiveGraph}
					<KitButton
						id="flow-scope-delete"
						variant="icon"
						size="sm"
						icon="trash-2"
						label="Delete this object's flow"
						title="Delete this object's flow"
						onclick={() => requestDeleteObjectGraph(activeId, activeOwnerName)}
					/>
				{/if}
			{/snippet}
		</Breadcrumbs>
	{#if flowHolder}
		<div class="flow-held"><HeldBanner id="flow-held-banner" uuid={$activeGraphId} holder={flowHolder} where="flow" /></div>
	{/if}
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="svelteFlow relative min-h-0 w-full flex-1"
		data-flow-view-only={flowHolder ? '' : null}
		use:heldReadOnly={{ held: !!flowHolder, pan: '.svelte-flow__pane, .svelte-flow__controls, .svelte-flow__minimap' }}
		bind:this={paneEl}
		class:tp-has-keys={hasKeys}
		ondblclickcapture={onNodeDoubleClick}
		onpointerdown={onWrapPointerDown}
		onpointerup={onWrapPointerUp}
		onpointermove={onPointerMoveCursor}
		onpointerleave={onPointerLeaveCursor}
	>

		<!-- H1: empty state — the selected object has no flow document yet.
		     21-G1: it covers the pane, so a RIGHT-CLICK has to be forwarded or the pane
		     menu is unreachable in exactly the state where an object is selected — which
		     is the state the collectible recipe is FOR. (`addNode` already creates the
		     object's flow implicitly from here, for the palette; this gives the menu the
		     same courtesy.) An explanation must not behave like a modal. -->
		{#if activeId !== SCENE_GRAPH && !hasActiveGraph}
			<!-- svelte-ignore a11y_no_static_element_interactions -->
			<div
				id="flow-empty-state"
				class="absolute inset-0 z-5 flex flex-col items-center justify-center gap-3 bg-app/60 backdrop-blur-[2px]"
				use:ownMenu={(event) => onPaneContextMenu({ event })}
			>
				<p class="text-sm text-text-2">
					<span class="font-semibold text-text">{activeOwnerName}</span> has no flow yet
				</p>
				<button
					id="flow-create-btn"
					disabled={!!flowHolder}
					class="rounded-lg bg-accent-fill px-4 py-2 text-sm font-medium text-on-accent hover:brightness-110"
					onclick={() => createObjectGraph(activeId)}
				>
					Create flow
				</button>
				<p class="text-[11px] text-text-faint">Nodes here will drive this object (no Object Selector needed)</p>
			</div>
		{/if}
		<SvelteFlow
			bind:nodes
			{nodeTypes}
			bind:edges
			{snapGrid}
			bind:viewport
			{onbeforeconnect}
			nodesDraggable={!flowHolder}
			nodesConnectable={!flowHolder}
			onconnectend={onConnectEnd}
			{ondelete}
			{isValidConnection}
			panOnDrag={selectFirst ? [1, 2] : true}
			selectionOnDrag={selectFirst}
			selectionMode={SelectionMode.Partial}
			multiSelectionKey={selectFirst ? 'Shift' : undefined}
			defaultEdgeOptions={{ type: edgeStyle, markerEnd: { type: MarkerType.ArrowClosed, width: 16, height: 16 } }}
			deleteKey={NO_KEY}
			panActivationKey={NO_KEY}
			disableKeyboardA11y={true}
			onmovestart={onMoveStart}
			onmoveend={onMoveEnd}
			maxZoom={1}
			minZoom={0.2}
			ondragover={onDragOver}
			ondrop={onDrop}
			onnodedragstart={onNodeDragStart}
			onnodedrag={onNodeDrag}
			onnodedragstop={onNodeDragStop}
			onpanecontextmenu={onPaneContextMenu}
			onnodecontextmenu={onNodeContextMenu}
			onselectioncontextmenu={onSelectionContextMenu}
			onedgecontextmenu={onEdgeContextMenu}
			onpaneclick={() => {
				menu = null;
				endPathCapture(); // fix-batch-2: a click back in the editor ends waypoint placing
			}}
			onnodeclick={({ node }) => {
				if ($pathCaptureNode && node.id !== $pathCaptureNode) endPathCapture();
			}}
		>
			{#if bgPattern !== 'none'}
				<!-- 180: {#key} forces a remount so a dots<->lines switch applies at
				     once (xyflow ignores a live variant change); softer low-alpha
				     colour so the grid stops reading like a high-contrast notebook -->
				{#key bgPattern}
					<Background bgColor="transparent" variant={bgVariant} lineWidth={0.6} patternColor="color-mix(in srgb, var(--text-faint) 18%, transparent)" />
				{/key}
			{/if}
			<Controls showLock={false}>
				<!-- 36 S4: Tidy graph (L) — the same layout the game templates are authored with -->
				<ControlButton id="flow-tidy" title={'Tidy graph (' + (hint('nodes.tidy') || 'L') + ')'} aria-label="Tidy graph" onclick={() => tidyGraph('layout')}>
					<Icon name="network" size={16} aria-hidden="true" />
				</ControlButton>
				<!-- 78 F6: Animate in editor — off rests every flow-moved object at its authored pose until Play -->
				<ControlButton
					id="flow-animate-edit"
					class={$animateInEditor ? '' : 'flow-motion-off'}
					title={$animateInEditor ? 'Animate in editor: on (click to rest every moving object until Play)' : 'Animate in editor: off: moving objects rest until Play (click to animate)'}
					aria-label="Animate in editor"
					aria-pressed={$animateInEditor}
					onclick={() => toggleAnimateInEditor()}
				>
					<Icon name={$animateInEditor ? 'rotate-cw' : 'pause'} size={16} aria-hidden="true" />
				</ControlButton>
			</Controls>
			{#if showMinimap}
				<MiniMap
					pannable
					zoomable
					width={140}
					height={90}
					nodeColor={() => 'var(--border-strong)'}
					maskColor="color-mix(in srgb, var(--bg-app) 65%, transparent)"
				/>
			{/if}
			<!-- 78 F7: what each node is doing right now, under its card -->
			{#each liveChips as chip (chip.id)}
				<ViewportPortal target="front">
					<div class="flow-live-state" class:flow-live-warn={chip.text === INERT_LINE} data-node-id={chip.id} style="transform: translate({chip.x}px, {chip.y}px); max-width: {chip.w}px">{chip.text}</div>
				</ViewportPortal>
			{/each}
			<!-- 78 F24: a chip on every wire the lint flags (tooltip = what is wrong; press = the fix) -->
			{#each lintChips as chip (chip.f.edgeId)}
				{@const bend = Math.max(40, Math.abs(chip.x2 - chip.x1) / 2)}
				<!-- the flagged wire, drawn here too: xyflow cannot draw a wire into a card with no input
				     socket (On Click has none), so the backwards wire would otherwise be invisible -->
				<ViewportPortal target="back">
					<svg class="flow-lint-wire" data-edge-id={chip.f.edgeId} aria-hidden="true">
						<path d="M {chip.x1} {chip.y1} C {chip.x1 + bend} {chip.y1}, {chip.x2 - bend} {chip.y2}, {chip.x2} {chip.y2}" />
					</svg>
				</ViewportPortal>
				<ViewportPortal target="front">
					<button
						type="button"
						class="flow-lint-chip nodrag nopan"
						data-edge-id={chip.f.edgeId}
						style="transform: translate({chip.x}px, {chip.y}px) translate(-50%, -50%)"
						title={chip.f.message}
						aria-label={'Wire warning: ' + chip.f.message}
						onclick={(e) => lintMenu(chip.f, e.clientX, e.clientY)}
					>
						<Icon name="triangle-alert" size={16} aria-hidden="true" />
					</button>
				</ViewportPortal>
			{/each}
		</SvelteFlow>
		<PeerCursors {viewport} />
	</div>
	</div>
	<!-- 166/179: flow PROPERTIES panel, auto-reflowed opposite the palette; showhide-v8: its arrow handle carries
	     the panel's role icon (the hybrid) -->
	<div class="relative z-10 w-0" style="order: {propsSide === 'left' ? 0 : 4}">
		<PaneHandle
			id="flow-props-toggle"
			edge={propsSide === 'left' ? 'left' : 'right'}
			open={propsOpen}
			label="properties"
			pane={propsEl}
			role={propsTab === 'info' ? 'info' : 'settings'}
			windowKey="flow"
			style="top: 2.5rem; {propsSide === 'left' ? 'left' : 'right'}: 0"
			onclick={() => {
				propsOpen = !propsOpen;
				writePanelOpen('flowPropsOpen', propsOpen);
			}}
		/>
	</div>
	{#if propsOpen}
		<div id="flow-props" use:escapeReverts bind:this={propsEl} class="relative flex h-full {shownTab === 'code' ? 'w-[min(26rem,88vw)]' : 'w-52'} shrink-0 flex-col gap-2 overflow-y-auto bg-surface-1 p-2 text-xs text-text-2" use:minimalScroll style="order: {propsSide === 'left' ? -1 : 5}">
			<!-- 4.3: Explorer-style tabs — ⓘ = the selected node's PARAMETERS,
			     the cog = graph settings + node name/note (as before) -->
			<div class="flex gap-1">
				<button id="flow-tab-info" class="flex-1 rounded-sm px-2 py-1 {shownTab === 'info' ? 'bg-accent-fill text-on-accent' : 'bg-surface-2 hover:bg-surface-active'}"
					onclick={() => { propsTab = 'info'; LS?.setItem('flowPropsTab', 'info'); }}>ⓘ Params</button>
				<button id="flow-tab-settings" class="flex-1 rounded-sm px-2 py-1 {shownTab === 'settings' ? 'bg-accent-fill text-on-accent' : 'bg-surface-2 hover:bg-surface-active'}"
					onclick={() => { propsTab = 'settings'; LS?.setItem('flowPropsTab', 'settings'); }}><Icon name="settings" size={16} class="inline-block shrink-0 align-[-2px]" /> Settings</button>
				<button id="flow-tab-code" class="rounded-sm px-2 py-1 {shownTab === 'code' ? 'bg-accent-fill text-on-accent' : 'bg-surface-2 hover:bg-surface-active'}"
					title="The graph as code (read-only)" aria-label="Code" aria-pressed={shownTab === 'code'}
					onclick={() => { propsTab = 'code'; LS?.setItem('flowPropsTab', 'code'); }}><Icon name="code" size={16} class="inline-block shrink-0 align-[-2px]" />{#if shownTab === 'code'} Code{/if}</button>
			</div>
			{#if shownTab === 'code'}
				{#await codePane() then { default: FlowCodePane }}
					<FlowCodePane graph={$flowGraphs[activeId]} graphId={activeId} selectedId={selectedNode?.id ?? null} />
				{/await}
			{:else if shownTab === 'info'}
				{#if selectedNode}
					<p class="ui-section-label">{selectedNode.data?.label ?? selectedNode.type}</p>
					{@const nodeDocLine = nodeDocTitle($nodeDocsReady, selectedNode.type)}
					{#if nodeDocLine}
						<p id="flow-node-doc" class="text-[11px] leading-snug text-text-muted">{nodeDocLine}</p>
					{/if}
					{@const sheetConv = conversionState(selectedNode, $flowGraphs[activeId])}
					{#if sheetConv}
						<!-- 2.0-n3c: the node sheet's Convert action (phone, VR and desktop alike) -->
						<button
							id="flow-node-convert"
							type="button"
							class="flex items-center justify-center gap-1 rounded-sm bg-surface-2 px-2 py-1 hover:bg-surface-active disabled:opacity-60"
							data-conversion={sheetConv}
							disabled={sheetConv === 'changed'}
							title={sheetConv === 'convert' ? 'Turn this node into a Script node that does the same thing' : sheetConv === 'back' ? 'Return the built-in node (its code is unchanged)' : 'The code was edited since Convert to code, so the built-in cannot do what it does now'}
							onclick={() => runConvert(selectedNode.id, sheetConv !== 'convert')}
							><Icon name={sheetConv === 'convert' ? 'file-code' : 'undo-2'} size={16} class="shrink-0" />{sheetConv === 'convert' ? 'Convert to code' : 'Convert back'}</button
						>
					{/if}
					{#if selectedNode.type === 'script' && selectedNode.data?.convertedFrom && !selectedNode.data.use && (handheld() || $isVRMode)}
						<p class="ui-section-label">Code · read-only on this device</p>
						<pre id="flow-node-code-ro" use:minimalScroll class="max-h-64 overflow-auto whitespace-pre-wrap rounded-sm bg-surface-2 p-1 font-mono text-[length:var(--fs-badge)] text-text-2">{selectedNode.data.code}</pre>
					{/if}
					{#if selectedNode.type === 'slider'}
						<label class="flex items-center justify-between gap-2">Min
							<input id="param-slider-min" class="ui-input w-16" type="number" value={selectedNode.data?.min ?? 0}
								onchange={(e) => setNodeData(selectedNode.id, { min: +e.currentTarget.value || 0 })} /></label>
						<label class="flex items-center justify-between gap-2">Max
							<input id="param-slider-max" class="ui-input w-16" type="number" value={selectedNode.data?.max ?? 40}
								onchange={(e) => setNodeData(selectedNode.id, { max: +e.currentTarget.value || 0 })} /></label>
					{:else if selectedNode.type === 'switcher'}
						{#each selectedNode.data?.items ?? ['cube', 'pyramid'] as item, i}
							<div class="flex items-center gap-1">
								<input class="ui-input flex-1" value={item}
									onchange={(e) => {
										const items = [...(selectedNode.data?.items ?? ['cube', 'pyramid'])];
										items[i] = e.currentTarget.value;
										setNodeData(selectedNode.id, { items });
									}} />
								<!-- 37 (R6): removing an item removes its input socket; wires into later items move
								     down with them, the radio keeps its item, groups follow — ONE undo step -->
								<KitButton variant="icon" size="sm" icon="x" label="Remove item" title="Remove item"
									onclick={() => removeVariadicSocket(selectedNode.id, i, activeId)} />
							</div>
						{/each}
						{#if switcherItems(selectedNode.data).length < MAX_SWITCHER_ITEMS}
							<KitButton id="param-switcher-add" variant="secondary" size="sm" icon="plus" text="Add item"
								onclick={() => addSwitcherItem(selectedNode.id, undefined, activeId)} />
						{/if}
						<!-- 37 (R6): what the item sockets and the `value` output carry -->
						<label class="flex items-center justify-between gap-2">Inputs carry
							<ThemedSelect
								id="param-switcher-vtype"
								items={SWITCHER_TYPES.map((t) => ({ value: t, name: t }))}
								value={switcherVType(selectedNode.data)}
								onchange={(v) => {
									const removed = setSwitcherType(selectedNode.id, v, activeId);
									if (removed > 0) showToast(removed + (removed === 1 ? ' wire' : ' wires') + ' removed. They cannot carry ' + v + '.');
								}} /></label>
					{:else if selectedNode.type === 'number'}
						<label class="flex items-center justify-between gap-2">Step
							<input id="param-number-step" class="ui-input w-16" type="number" min="0" value={selectedNode.data?.step ?? 1}
								onchange={(e) => setNodeData(selectedNode.id, { step: +e.currentTarget.value || 1 })} /></label>
					{:else}
						<NodeProperties node={selectedNode} /><!-- 36: every node's property schema -->
					{/if}
				{:else}
					<p class="text-text-muted">Select a node to edit its parameters.</p>
				{/if}
			{:else}
			{#if selectedNode && (isGroup(selectedNode) || isNote(selectedNode))}
				<!-- 36 U11: a group (name + socket names) / a note (title, markdown, colour) -->
				<NodeUxProps node={selectedNode} graphId={activeId} onOpen={(id) => enterGroup(id)} onUngroup={(id) => ungroup(id)} />
			{:else if selectedNode}
				<p class="ui-section-label">Node</p>
				<label class="flex flex-col gap-1">Name
					<input id="flow-node-name" class="ui-input" value={selectedNode.data?.label ?? ''}
						onchange={(e) => setNodeData(selectedNode.id, { label: e.currentTarget.value })} /></label>
				<label class="flex flex-col gap-1">Note
					<textarea class="ui-input" rows="2" value={selectedNode.data?.note ?? ''}
						onchange={(e) => setNodeData(selectedNode.id, { note: e.currentTarget.value })}></textarea></label>
			{:else}
				<p class="ui-section-label">Graph</p>
				<label class="flex flex-col gap-1">Edge style
					<ThemedSelect
						id="flow-edge-style"
						items={[{ value: 'bezier', name: 'Bezier' }, { value: 'smoothstep', name: 'Step' }, { value: 'straight', name: 'Straight' }]}
						value={edgeStyle}
						onchange={(v) => setEdgeStyle(v)} /></label>
				<label class="flex flex-col gap-1">Background
					<ThemedSelect
						id="flow-bg-pattern"
						items={[{ value: 'dots', name: 'Dots' }, { value: 'lines', name: 'Lines' }, { value: 'none', name: 'None' }]}
						value={bgPattern}
						onchange={(v) => { bgPattern = v; LS?.setItem('flowBg', v); }} /></label>
				<label class="flex items-center gap-2">
					<input id="flow-minimap-toggle" type="checkbox" checked={showMinimap}
						onchange={(e) => { showMinimap = e.currentTarget.checked; writePanelOpen('flowMinimap', showMinimap); }} /> Minimap</label>
				<label class="flex items-center gap-2">
					<input type="checkbox" checked={gridSnapOn}
						onchange={(e) => { gridSnapOn = e.currentTarget.checked; LS?.setItem('flowGridSnap', String(gridSnapOn)); }} /> Snap to grid</label>
				<label class="flex items-center gap-2">Grid size
					<input class="ui-input w-16" type="number" min="1" value={gridSize}
						onchange={(e) => { gridSize = +e.currentTarget.value || 25; LS?.setItem('flowGridSize', String(gridSize)); }} /></label>
				<div class="mt-1 flex gap-1">
					<button id="flow-fit" class="rounded-sm bg-surface-active px-2 py-1 hover:bg-border-strong" onclick={() => fitView()}>Fit</button>
					<button id="flow-reset-view" class="rounded-sm bg-surface-active px-2 py-1 hover:bg-border-strong" onclick={() => setViewport({ x: 0, y: 0, zoom: 1 })}>Reset view</button>
				</div>
				<!-- B4.2: socket type -> color legend (sockets are painted by TYPE now); 53 A2: and shaped by it -->
				<p class="ui-section-label mt-1">Socket types</p>
				<div id="socket-legend" class="flex flex-wrap gap-x-2 gap-y-0.5 text-[10px] text-text-2">
					{#each SOCKET_TYPES as t}
						<span class="flex items-center gap-1">
							<span class="socket-swatch inline-block h-2.5 w-2.5" data-socket-type={t} style="background: {typeColor(t)}; clip-path: {socketShape(t)}"></span>{t}
						</span>
					{/each}
				</div>
			{/if}
			{/if}
		</div>
	{/if}
</div>

{#if menu}
	<ContextMenu x={menu.x} y={menu.y} items={menu.items} sizeKey="nodes" startSearch={!!menu.search} browseCap={menu.wire ? 2000 : undefined} on:close={() => (menu = null)} />
{/if}

<style>
	/* 80a K4: the held-flow banner sits above the pane, inside the editor's padding */
	.flow-held {
		padding: 6px 8px 0;
	}
	:global([data-flow-view-only] [aria-disabled='true']) {
		opacity: 0.6;
		cursor: not-allowed;
	}
	:global(.svelte-flow) {
		background-color: transparent !important;
	}
	:global(.svelte-flow__attribution) {
		display: none;
	}
	/* 36 U11: the pane that holds the keyboard says so (a hairline, the accent) */
	.svelteFlow.tp-has-keys {
		box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--accent) 55%, transparent);
	}
	/* xyflow ships chrome for its own built-in 'group' type (padding, border, a pale fill,
	   a hover shadow); our group draws its own card, so the wrapper must be bare */
	:global(.svelte-flow .svelte-flow__node-group) {
		padding: 0;
		border: none;
		background: transparent;
		width: auto;
		text-align: left;
		box-shadow: none !important;
	}
	/* notes sit BEHIND the cards (drawn first, and never elevated when selected) */
	:global(.svelte-flow__node-note) {
		z-index: 0 !important;
	}
	/* 78 F7: a card's live line (status text, not a control: it never takes the pointer) */
	.flow-live-state {
		position: absolute;
		pointer-events: none;
		padding: 0 6px;
		border-radius: 4px;
		background: color-mix(in srgb, var(--bg-app) 80%, transparent);
		color: var(--text-2);
		font-size: 10px;
		line-height: 16px;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}
	/* 102b-papercuts: an effect that acts on nothing (the words say it too: not colour alone) */
	.flow-live-state.flow-live-warn {
		color: var(--warn-text);
	}
	/* 78 F6: the motion switch reads as OFF at a glance (not by colour alone: the glyph is a pause) */
	:global(.svelte-flow__controls-button.flow-motion-off) {
		color: var(--accent);
	}
	/* 78 F24: the flagged wire (dashed: not colour alone) */
	.flow-lint-wire {
		position: absolute;
		top: 0;
		left: 0;
		width: 1px;
		height: 1px;
		overflow: visible;
		pointer-events: none;
	}
	.flow-lint-wire path {
		fill: none;
		stroke: var(--danger);
		stroke-width: 2;
		stroke-dasharray: 6 4;
	}
	/* 78 F24: the flagged-wire chip (a real button: focusable, named, its tooltip is the finding) */
	.flow-lint-chip {
		position: absolute;
		pointer-events: all;
		display: flex;
		align-items: center;
		justify-content: center;
		width: 24px;
		height: 24px;
		border-radius: 9999px;
		border: 1px solid var(--danger);
		background: var(--bg-app);
		color: var(--danger);
		cursor: pointer;
	}
	.flow-lint-chip:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	:global(.svelte-flow__edge.tp-proxy-edge .svelte-flow__edge-path) {
		stroke-dasharray: 6 3;
	}
	/* 78 F14: new Debugger console lines */
	.flow-console-dot {
		width: 7px;
		height: 7px;
		margin-left: -8px;
		align-self: flex-start;
		border-radius: 9999px;
		background: var(--accent);
		flex: 0 0 auto;
	}
</style>
