<script>
	import { keyLabel, keyText, keyHint } from '$lib/keyLabel.js'; // mac-shortcut-labels: Cmd / Option on a Mac
	import { viewportHasKeys } from '$lib/keyScope'; // 36 U11
	import { tabEditsMesh } from '$lib/keyboardNav'; // 53 A3
	// Desktop mesh-edit toolbar (135 -> 144 pinned strip -> CL-B B5 floating
	// strip -> M0 TOOLBOX): a professional tool-palette window on the shared
	// ToolboxWindow shell — header-drag, width-resize reflows the square icon
	// buttons into more/fewer rows, section labels, a status footer with the
	// live counts, and per-kind state feedback (armed tool = solid accent +
	// mesh-op-active; toggles = tinted well via aria-pressed; one-shots flash).
	// All ids, stores and behavior are the pre-M0 contract, unchanged.
	// D3: keyboard shortcuts are active only while the toolbar is mounted AND
	// the meshEditHotkeys pref is on (the toggle here; while on, shortcuts.js
	// skips bare mesh-edit keys and editorNavigation parks the fly keys);
	// typing in inputs skips. Esc always works.
	import { comboOf, meshCommandFor, bindingOf } from '$lib/shortcuts'; // 36 B8: the mesh keymap
	import { untrack } from 'svelte';
	import { get } from 'svelte/store';
	import {
		bevelWidth,
		bevelSegments,
		bevelProfile,
		bevelDirection,
		bevelFaceProfile,
		loopCuts,
		loopCutPosition,
		bridgeCuts,
		bridgeTwist,
		bridgeInvert,
		extrudeIndividual,
		insetDepth,
		insetIndividual,
		subdivideLevelCount,
		subdivideSmooth,
		meshPathSelect,
		meshPathTopological,
		edgeExtrudeDistance,
		smoothFactor,
		smoothIterations,
		edgeSlideFactor,
		solidifyThickness,
		shearAxis,
		shearAlong,
		shearAmount,
		mergeDistance,
		symAxis,
		symKeep,
		liveSymmetry,
		optionsFocus,
		focusTool,
		hasOptions,
		defaultFocus
	} from '$lib/meshToolParams';
	import ToolboxSection from '../ui/ToolboxSection.svelte';
	import DragRow from '../ui/DragRow.svelte';
	import MeshToolOptions from './MeshToolOptions.svelte';
	import {
		editingObject,
		enterEditMode,
		exitEditMode,
		createSelectedFace,
		clearVertexSelection,
		weldSelectedVerts,
		vertexSelectionSize,
		selectAllVerts,
		invertVertexSelection,
		beginVertexBevelAdjust,
		deleteSelectedVerts,
		smoothSelectedVerts,
		shearSelectedVerts,
		connectSelectedVerts,
		dissolveSelectedVerts,
		proportionalEdit,
		proportionalRadius,
		vertexHandleScale,
		vertexHandleAdaptive,
		vertexSlide
	} from '$lib/meshEdit';
	import { undo, redo, canUndo, canRedo } from '$lib/history';
	import { pathGestureKeys, faceEditObject, faceEditHighlight, faceEditHoverTri, faceEditAmount, faceEditOp, faceAutoApply, faceEditGranularity, faceEditSelectedTris, faceGizmoSpace, meshGizmoEnabled, meshEditWireframe, meshEditHotkeys, meshEditOutline, meshEditTriWire, faceEditSubmode, edgeEditSelected, opAdjustState, meshHealthLine, meshHealthFacts, edgeCreaseAmount } from '$lib/faceEditState';
	import { aiEnabled } from '$lib/ai/providers';
	import { faceEditNow, withFaceEdit } from '$lib/faceEditLazy';
	/** 102-boot-diet-2: an op adjust only opens inside a session (faceEdit loaded); false = refused, as before
	 * @param {Parameters<typeof import('$lib/faceEdit').beginOpAdjust>} args @returns {boolean} */
	function beginOpAdjustLazy(...args) {
		return faceEditNow()?.beginOpAdjust(...args) ?? false;
	}
	import Icon from '../ui/Icon.svelte';
	import ToolboxWindow from '../ui/ToolboxWindow.svelte';
	import {
		colliderEditObject,
		addColliderPiece,
		commitColliderEdit,
		exitColliderEdit,
		colliderShellCount
	} from '$lib/colliderEdit';
	import { sealEditHistorySession } from '$lib/editSession';
	import {
		meshPivots,
		meshPivotPicking,
		setMeshPivotFromSelection,
		startMeshPivotPick,
		cancelMeshPivotPick,
		clearMeshPivot,
		escapeConsumedByPivotPick,
		meshPivotMoving,
		toggleMeshPivotMove,
		escapeConsumedByPivotMove
	} from '$lib/meshPivot';
	// The app-wide GRID SNAP, surfaced in the Gizmo section. `snapping.apply()`
	// writes the step onto the SHARED TControls instance, and the mesh element
	// gizmo attaches its proxy to that very instance — so vertex/edge/face drags
	// have always obeyed this setting. Measured before wiring the row: the same
	// real-mouse vertex drag landed on (1.904, 0.956, 1.941) with it off and
	// exactly (2.5, 1, 3) with it on at 0.5. So this is the EXISTING setting
	// brought to where the modelling happens, never a mesh-only twin.
	import { snapEnabled, snapSettings } from '$lib/snapping';
	import { isVRMode, selectedObject, objectsGroup } from '../../stores/sceneStore';
	import { showToast } from '../../stores/appStore';

	const active = $derived(!$isVRMode && (!!$editingObject || !!$faceEditObject));
	// 107-int-2: the press that STARTED a session is not this window listener's. Since 102-boot-diet-3 this toolbox
	// mounts lazily, so its listener runs AFTER shortcuts.js's in the same dispatch: Tab entered Edit Mesh there, the
	// session was already active here, and the same Tab was handled a second time (keyboard-walk: nothing in Edit
	// Mesh after a canvas press). A store subscription is synchronous, so it stamps the start before this handler runs.
	let sessionStartedAt = 0;
	$effect(() => {
		const stamp = (/** @type {any} */ v) => {
			if (v) sessionStartedAt = performance.now();
		};
		const offs = [editingObject.subscribe(stamp), faceEditObject.subscribe(stamp)];
		return () => offs.forEach((off) => off());
	});
	// M4: three modes — vertices | edges | faces. EDGES is a sub-mode of the
	// face session (same lifecycle, undo barrier, wireframe and VR entry), so
	// switching to it never tears the session down.
	const mode = $derived(
		$faceEditObject ? ($faceEditSubmode === 'edges' ? 'edges' : 'faces') : 'vertices'
	);
	// 15-A2: live shell count for the collider banner — applyMeshGeo pokes
	// objectsGroup on every proxy geometry swap, so this tracks adds/deletes/welds
	const shellCount = $derived($colliderEditObject && $objectsGroup ? colliderShellCount() : 0);
	/** the uuid the session is editing, whichever element mode is open */
	const editedUuid = $derived($editingObject ?? $faceEditObject ?? null);
	/** does this object carry a placed pivot? reads the STORE so it stays live */
	const pivotSet = $derived(!!editedUuid && !!$meshPivots[editedUuid]);

	/** @param {'vertices' | 'edges' | 'faces'} next */
	function setMode(next) {
		const uuid = /** @type {string} */ ($editingObject || $faceEditObject || $selectedObject?.uuid);
		if (!uuid) return;
		if (next === mode) return;
		faceEditNow()?.endOpAdjust(); // 19-A P2: a mode switch ends a live adjust (the edit stays)
		// remember what THIS mode had picked before leaving it, so coming back
		// restores it (unless the geometry changed underneath)
		faceEditNow()?.stashSelections();
		if (next === 'vertices') {
			faceEditNow()?.exitFaceEdit();
			enterEditMode(uuid);
			return;
		}
		// M4: edges and faces share ONE session — only the sub-mode differs, so
		// switching between them keeps the undo barrier and the wireframe intact.
		// setFaceSubmode owns the stash/restore + both overlay refreshes + the
		// gizmo, so the leaving mode's highlight can't survive the switch.
		exitEditMode();
		// 102-boot-diet-2: faceEdit is a lazy chunk; inside a session it is loaded, so this runs now
		void withFaceEdit((fe) => {
			if (!$faceEditObject) fe.enterFaceEdit(uuid);
			fe.setFaceSubmode(next === 'edges' ? 'edges' : 'faces');
		});
	}

	// armed tools (extrude/inset reveal the amount row; move seats the gizmo);
	// one-shots commit immediately on the current target. 18-C4: every tool has a
	// custom duotone glyph now — lucide had no vocabulary for these operations, so
	// Bevel and Knife both ended up as Scissors, i.e. the same button twice.
	// `param: true` = a PARAMETERIZED one-shot: clicking it in the grid selects
	// the tool and shows its options, and the pane's own button commits. With the
	// parameters no longer permanently on screen, a click that committed straight
	// away would be committing with numbers the user cannot see. The hotkey still
	// commits immediately — a toolbar arms, a shortcut executes.
	// 18-C5: split into TOOLS and OPERATIONS, the split every DCC makes (Blender's
	// toolbar vs its Mesh menu, Maya's tools vs actions). A TOOL is armed and
	// changes what your next viewport click/drag does; an OPERATION runs on the
	// current selection right now. Mixing them in one grid meant a row where
	// clicking Move armed a mode, clicking Delete destroyed geometry, and nothing
	// in the layout said which was which.
	//
	// `param: true` = the operation carries settings: clicking it in the grid
	// SELECTS the tool and opens its options, and the pane's button commits. The
	// parameterized ones come first within each group so the two kinds are not
	// interleaved either.
	const TOOL_OPS = [
		{ op: 'move', label: 'Move', hint: 'G', key: 'mesh.move', oneShot: false, param: false, icon: 'move', desc: 'seat the gizmo on the selection and drag it' },
		{ op: 'extrude', label: 'Extrude', hint: 'E', key: 'mesh.extrude', oneShot: false, param: false, icon: 'extrude', desc: 'pull the face out along its normal' },
		{ op: 'inset', label: 'Inset', hint: 'I', key: 'mesh.inset', oneShot: false, param: false, icon: 'inset', desc: 'shrink a copy inside a stitched ring' },
		{ op: 'knife', label: 'Knife', hint: 'K', oneShot: false, param: false, icon: 'knife', desc: 'cut across the mesh: click one end of the line, then the other (Shift+click adds corners)' },
		{ op: 'bisect', label: 'Bisect', hint: '', key: 'mesh.bisect', oneShot: false, param: false, icon: 'bisect', desc: 'cut the selection (or the whole mesh) with a plane: two clicks draw it, the gizmo adjusts it, Apply cuts' }
	];
	const ACTION_OPS = [
		{ op: 'bevel', label: 'Bevel', hint: '', oneShot: true, param: true, icon: 'bevel', desc: "chamfer the selected face's border" },
		{ op: 'loopcut', label: 'Loop cut', hint: 'C', key: 'mesh.loopcut', oneShot: true, param: true, icon: 'loop-cut', desc: 'insert edge loops across the ring this face lies on' },
		{ op: 'bridge', label: 'Bridge', hint: 'B', key: 'mesh.bridge', oneShot: true, param: true, icon: 'bridge', desc: 'tunnel between two selected pieces' },
		{ op: 'subdivide', label: 'Subdivide', hint: 'S', key: 'mesh.subdivide', oneShot: true, param: true, icon: 'subdivide', desc: 'split each quad into four, once per level' },
		{ op: 'solidify', label: 'Solidify', hint: '', oneShot: true, param: true, icon: 'solidify', desc: 'give an open surface thickness: a back copy plus a rim joining it' },
		{ op: 'shear', label: 'Shear', hint: '', oneShot: true, param: true, icon: 'shear', desc: "lean the selection: one of the gizmo's axes moves with the distance along another, about the gizmo's point" },
		{ op: 'duplicate', label: 'Duplicate', hint: '', oneShot: true, param: false, icon: 'duplicate-face', desc: 'copy the selected faces in place, coincident until you drag the gizmo' },
		{ op: 'separate', label: 'Separate', hint: '', oneShot: true, param: false, icon: 'separate', desc: 'move the selected faces into a NEW object of their own (same place, own material)' },
		{ op: 'flip', label: 'Flip normals', hint: 'F', key: 'mesh.flip', oneShot: true, param: false, icon: 'flip-normals', desc: 'reverse the winding' },
		{ op: 'delete', label: 'Delete', hint: 'X', key: 'mesh.delete', oneShot: true, param: false, icon: 'delete-face', desc: 'remove the selection' }
	];
	// 19-A P5b: pane-only param ops — they live in a MODE's hand-written tool row
	// (edges / vertices), never in the faces grids, but runOp still needs their spec
	// so a button click focuses the pane AND attempts the apply, like Bevel's.
	const PANE_OPS = [
		{ op: 'edge-extrude', label: 'Extrude edges', hint: '', oneShot: true, param: true, icon: 'edge-extrude', desc: '' },
		{ op: 'smooth', label: 'Smooth', hint: '', oneShot: true, param: true, icon: 'smooth', desc: '' },
		{ op: 'edge-slide', label: 'Slide edges', hint: '', oneShot: true, param: true, icon: 'edge-slide', desc: '' }
	];
	const OPS = [...TOOL_OPS, ...ACTION_OPS, ...PANE_OPS];

	const GRANULARITIES = [
		{
			value: 'quad',
			label: 'Quad',
			title:
				'Pick the quad under the cursor: the two triangles that form it (a 3-sided face picks alone)'
		},
		{ value: 'face', label: 'Face', title: 'Pick the whole coplanar face' },
		{ value: 'triangle', label: 'Tri', title: 'Pick the single triangle under the cursor' },
		{
			value: 'shell',
			label: 'Shell',
			title: 'Pick the connected island under the cursor. On a one-piece mesh that IS the whole object'
		},
		{
			value: 'object',
			label: 'Object',
			title: 'Pick every triangle, including islands that are not connected to each other'
		}
	];

	// M2/M6: selection COMMANDS. They change what is picked, never the geometry,
	// so they flash like one-shots and never stay lit.
	// They render as TEXT, not icons, and deliberately: six near-identical
	// outline glyphs in a row are indistinguishable at 18px, and two reports
	// ("loop select selects everything", "invert selects everything") both turn
	// out to be Select-linked and Select-all being pressed by mistake. Icons are
	// for TOOLS you arm; commands read better as words. (Photoshop's toolbar is
	// tools; its Select menu is words.)
	const FACE_CMDS = [
		{ id: 'loop', label: 'Loop', hint: 'L', key: 'mesh.loop', run: () => faceEditNow()?.selectFaceLoop(), desc: 'the quad ring running through this face. Press again for the perpendicular one' },
		{ id: 'grow', label: 'Grow', hint: 'Ctrl +', key: 'mesh.grow', run: () => faceEditNow()?.growSelection(), desc: 'add the neighbouring ring' },
		{ id: 'shrink', label: 'Shrink', hint: 'Ctrl -', key: 'mesh.shrink', run: () => faceEditNow()?.shrinkSelection(), desc: 'drop the border ring' },
		{ id: 'all', label: 'All', hint: 'Ctrl A', key: 'mesh.select-all', run: () => faceEditNow()?.selectAllFaces(), desc: 'every face of the mesh' },
		{ id: 'invert', label: 'Invert', hint: 'Ctrl I', key: 'mesh.select-invert', run: () => faceEditNow()?.invertFaceSelection(), desc: 'swap picked and unpicked' },
		{ id: 'linked', label: 'Linked', hint: '', run: () => faceEditNow()?.selectLinkedFaces(), desc: 'the whole connected island this face belongs to' }
	];
	// Every mode gets the SAME command vocabulary — Ctrl+A / Ctrl+I were wired
	// for faces only, so they silently did nothing in edges and vertices.
	const EDGE_CMDS = [
		{ id: 'eloop', label: 'Loop', hint: 'L', key: 'mesh.loop', run: () => faceEditNow()?.selectEdgeLoop(), desc: 'the edge chain running end to end through this edge' },
		{ id: 'ering', label: 'Ring', hint: '', run: () => faceEditNow()?.selectEdgeRing(), desc: 'the parallel rungs a face loop crosses: the other half of the standard pair' },
		{ id: 'eall', label: 'All', hint: 'Ctrl A', key: 'mesh.select-all', run: () => faceEditNow()?.selectAllEdges(), desc: 'every edge of the mesh' },
		{ id: 'einvert', label: 'Invert', hint: 'Ctrl I', key: 'mesh.select-invert', run: () => faceEditNow()?.invertEdgeSelection(), desc: 'swap picked and unpicked' },
		{ id: 'enone', label: 'None', hint: '', run: () => (faceEditNow()?.clearEdgeSelection(), true), desc: 'deselect everything' }
	];
	const VERT_CMDS = [
		{ id: 'vall', label: 'All', hint: 'Ctrl A', key: 'mesh.select-all', run: selectAllVerts, desc: 'every vertex of the mesh' },
		{ id: 'vinvert', label: 'Invert', hint: 'Ctrl I', key: 'mesh.select-invert', run: invertVertexSelection, desc: 'swap picked and unpicked' },
		{ id: 'vnone', label: 'None', hint: '', run: () => (clearVertexSelection(), true), desc: 'deselect everything' }
	];
	const SELECT_CMDS = $derived(
		mode === 'edges' ? EDGE_CMDS : mode === 'vertices' ? VERT_CMDS : FACE_CMDS
	);

	/** @param {any} cmd */
	function runSelectCmd(cmd) {
		if (cmd.run()) flash(cmd.id);
	}

	/** something is picked in the current mode, so "Change with AI" has a part to talk about */
	const hasPick = $derived(mode === 'edges' ? $edgeEditSelected.length > 0 : mode === 'vertices' ? $vertexSelectionSize > 0 : $faceEditSelectedTris.length > 0);
	/** open the Assistant with the request started; the AI reads the pick itself. Edit Mesh stays open. */
	async function changeWithAi() {
		const uuid = $faceEditObject || $editingObject;
		const name = uuid ? $objectsGroup?.getObjectByProperty('uuid', uuid)?.name : '';
		const { seedAssistant, pickedRequest } = await import('$lib/chat/composerSeed.js');
		seedAssistant(pickedRequest(mode === 'edges' ? 'edges' : mode === 'vertices' ? 'vertices' : 'faces', name));
	}

	// M6: whole-mesh cleanup commands — they act on the OBJECT, not the pick
	const CLEANUP_CMDS = [
		{
			id: 'normals',
			label: 'Recalculate normals',
			icon: 'recalc-normals',
			run: () => faceEditNow()?.recalculateNormals(),
			desc: 'rewind every face to point outward'
		},
		{
			id: 'merge',
			label: 'Merge by distance',
			icon: 'merge-distance',
			run: () => faceEditNow()?.mergeByDistance($mergeDistance),
			desc: 'collapse near-coincident vertices and drop the degenerate faces'
		},
		// P5a: the two TOPOLOGY-only ops. They move no vertex — they rewrite the
		// stored face partition, which is what Quad granularity, the loop tools and
		// the structure wireframe read — so they belong with the other whole-mesh
		// repairs rather than in a mode's tool row.
		{
			id: 'triangulate',
			label: 'Triangulate',
			icon: 'triangulation',
			run: () => faceEditNow()?.triangulateMesh(),
			desc: 'split every quad and n-gon back into its triangles (positions are untouched)'
		},
		{
			id: 'quads',
			label: 'Tris to quads',
			icon: 'tris-to-quads',
			run: () => faceEditNow()?.trisToQuadsMesh(),
			desc: 'pair coplanar triangles back into quads (positions are untouched)'
		}
	];

	/** a target exists for a one-shot op (E10: the selection first, else a picked unit) */
	function hasTarget() {
		if ($faceEditSelectedTris.length) return true;
		if (($faceEditGranularity === 'face' ? $faceEditHighlight : $faceEditHoverTri) >= 0) return true;
		return false;
	}

	// E10: live counts — selected faces/tris + boundary-edge counts when exactly
	// two faces are picked (a bridge mismatch shows BEFORE clicking Bridge)
	const selInfo = $derived.by(() => {
		void $faceEditSelectedTris; // the trigger; the geometry poke rides objectsGroup
		void $objectsGroup;
		return faceEditNow()?.faceSelectionInfo() ?? { tris: 0, faces: 0, pieces: 0, loops: null };
	});

	// 110-named-parts: the Parts list (re-read on every pick and every geometry swap, like selInfo)
	const partsInfo = $derived.by(() => {
		void $faceEditSelectedTris;
		void $objectsGroup;
		return faceEditNow()?.facePartsList?.() ?? { parts: [], lost: [] };
	});
	let newPartName = $state('');
	let partError = $state('');
	/** @param {'new' | 'add' | 'remove' | 'rename' | 'forget'} action @param {string} name @param {string} [to] */
	function partAct(action, name, to) {
		partError = faceEditNow()?.editFacePart(action, name, to) ?? '';
	}
	function savePart() {
		const name = newPartName.trim();
		if (!name) {
			partError = 'Type a name first';
			return;
		}
		partAct('new', name);
		if (!partError) newPartName = '';
	}

	// 19-A P2: the PRECONDITION map — what the focused tool's pane says when its
	// op cannot apply yet (the selInfo pattern: reactive triggers voided, cheap
	// exported checkers do the work). '' = ready, so the grid click auto-applies.
	const paneHint = $derived.by(() => {
		void $faceEditSelectedTris;
		void $objectsGroup;
		void $faceEditHoverTri;
		void $faceEditHighlight;
		void $edgeEditSelected;
		void $faceEditGranularity;
		const focus = $optionsFocus;
		if (mode === 'vertices') {
			if (focus === 'bevel' && !$vertexSelectionSize) return keyText('Pick a vertex first (Ctrl+click adds)');
			if (focus === 'smooth' && !$vertexSelectionSize) return keyText('Pick a vertex first (Ctrl+click adds)');
			if (focus === 'shear' && !$vertexSelectionSize) return keyText('Pick vertices first (Ctrl+click adds)');
			return '';
		}
		if (mode === 'edges') {
			if (focus === 'bevel' && !$edgeEditSelected.length) return 'Pick an edge first';
			if (focus === 'edge-extrude' && !$edgeEditSelected.length) return 'Pick a border edge first';
			if (focus === 'edge-slide' && !$edgeEditSelected.length)
				return 'Pick an edge first (Loop picks a whole line)';
			if (focus === 'shear' && !$edgeEditSelected.length) return 'Pick an edge first';
			return '';
		}
		if (focus === 'extrude' || focus === 'inset') {
			if (!hasTarget()) return 'Click a face first';
			if (focus === 'extrude' && !faceEditNow()?.faceBevelReady())
				return 'The selection is a closed surface, so there is nothing to extrude from';
			return '';
		}
		if (focus === 'bevel') {
			if (!hasTarget()) return 'Select a face with a border';
			if (!faceEditNow()?.faceBevelReady()) return 'The selection is a closed surface, so there is no border to fold';
			return '';
		}
		if (focus === 'loopcut') return faceEditNow()?.loopCutReady() ? '' : 'Click a quad to choose the ring';
		if (focus === 'subdivide') return hasTarget() || $subdivideSmooth ? '' : 'Click a face first';
		if (focus === 'solidify') return hasTarget() ? '' : 'Select the surface to thicken first';
		if (focus === 'bridge') {
			if (selInfo.pieces !== 2) return keyText('Select two separate pieces (Ctrl+click both)');
			if (!selInfo.loops) return 'Each piece needs one closed boundary';
			if (selInfo.loops[0] !== selInfo.loops[1])
				return `${selInfo.loops[0]} ↔ ${selInfo.loops[1]} edges. The counts must match`;
			return '';
		}
		return '';
	});

	// the pane is the LIVE ADJUST while the engine's op is the focused tool
	const adjusting = $derived(!!$opAdjustState && $opAdjustState.op === $optionsFocus);

	// M0: one-shot buttons FLASH on commit (armed tools stay lit instead).
	// onanimationend clears it the moment the flash finishes; the timer is the
	// FALLBACK for prefers-reduced-motion, where animation:none means the end
	// event never fires and the class would stick forever.
	let flashOp = $state('');
	/** @type {any} */
	let flashTimer = 0;
	/** @param {string} op */
	function flash(op) {
		flashOp = op;
		clearTimeout(flashTimer);
		flashTimer = setTimeout(() => (flashOp = ''), 400);
	}

	/** 19-A P2: attempt an op through the ADJUST ENGINE — it applies immediately
	 * (one history entry, recorded at apply) and the options pane becomes the
	 * live adjust. Returns false when a precondition refused (the pane's hint
	 * line says why). ONE path for the grid, the pane's Apply buttons and the
	 * C/B hotkeys. @param {string} op */
	function applyOp(op) {
		let ok = false;
		// P3: the direction buttons own the SIGN of the edge/vertex cap profile
		// (the store keeps the magnitude), so the two controls cannot disagree
		const signedProfile = ($bevelDirection === 'in' ? -1 : 1) * Math.abs($bevelProfile);
		if (op === 'extrude' || op === 'inset') {
			if (!hasTarget()) {
				showToast('Click a face first');
				return false;
			}
			ok = beginOpAdjustLazy(
				/** @type {any} */ (op),
				op === 'inset'
					? { distance: $faceEditAmount, depth: $insetDepth, individual: $insetIndividual }
					: { distance: $faceEditAmount, individual: $extrudeIndividual }
			);
		} else if (op === 'bevel') {
			// three different operators with three different signatures, one entry
			ok =
				mode === 'vertices'
					? beginVertexBevelAdjust($bevelWidth, signedProfile, $bevelSegments)
					: mode === 'edges'
						? beginOpAdjustLazy(
								'bevel',
								{ width: $bevelWidth, segments: $bevelSegments, profile: signedProfile },
								{ kind: 'edges' }
							)
						: beginOpAdjustLazy(
								'bevel',
								{
									width: $bevelWidth,
									segments: $bevelSegments,
									profile: $bevelFaceProfile,
									direction: $bevelDirection
								},
								{ kind: 'faces' }
							);
		} else if (op === 'loopcut') {
			ok = beginOpAdjustLazy('loopcut', { cuts: $loopCuts, position: $loopCutPosition });
		} else if (op === 'bridge') {
			ok = beginOpAdjustLazy('bridge', {
				cuts: $bridgeCuts,
				twist: $bridgeTwist,
				invert: $bridgeInvert
			});
		} else if (op === 'subdivide') {
			// 99 K8: Smooth (Catmull-Clark) with nothing picked smooths the whole mesh
			if (!hasTarget() && !$subdivideSmooth) {
				showToast('Click a face first');
				return false;
			}
			ok = beginOpAdjustLazy('subdivide', { levels: $subdivideLevelCount, smooth: $subdivideSmooth });
		} else if (op === 'edge-extrude') {
			// P5b: an adjust-engine op — the engine validates the edge pick and the
			// border rule, and toasts its own refusals
			ok = beginOpAdjustLazy('edge-extrude', { distance: $edgeExtrudeDistance });
		} else if (op === 'smooth') {
			// P5b: a plain one-shot — one meshgeo commit per click, never an adjust
			ok = smoothSelectedVerts($smoothFactor, $smoothIterations);
		} else if (op === 'shear') {
			// lane mac-edit-mesh-shear: a plain one-shot in the gizmo's frame, one meshgeo commit per click
			const params = { axis: $shearAxis, along: $shearAlong, amount: $shearAmount };
			ok = mode === 'vertices' ? shearSelectedVerts(params) : (faceEditNow()?.shearSelection(params) ?? false);
		} else if (op === 'edge-slide') {
			// P6: adjust-engine ops — the engine validates and toasts its refusals
			ok = beginOpAdjustLazy('edge-slide', { factor: $edgeSlideFactor });
		} else if (op === 'solidify') {
			if (!hasTarget()) {
				showToast('Select the surface to thicken first');
				return false;
			}
			ok = beginOpAdjustLazy('solidify', { thickness: $solidifyThickness });
		}
		if (ok) flash(op);
		return ok;
	}

	/** From the tool GRID. 19-A P2 (the contract FLIP): selecting a parameterized
	 * op also ATTEMPTS the apply with the current pane values — with a valid
	 * target it commits on the spot and the pane becomes the live adjust; without
	 * one it only focuses, and the pane's hint says what is missing.
	 * @param {string} op */
	function runOp(op) {
		// P5b: Duplicate is an instant one-shot with its own operator (it is not a
		// commitFaceOp case — it appends and re-seats the gizmo itself, and it owns
		// its refusal toast)
		if (op === 'duplicate') {
			if (faceEditNow()?.duplicateSelectedFaces()) flash(op);
			return;
		}
		// P6: Separate makes a new OBJECT — its own operator, its own toasts
		if (op === 'separate') {
			if (faceEditNow()?.separateSelectedFaces()) flash(op);
			return;
		}
		const spec = OPS.find((o) => o.op === op);
		if (spec?.param) {
			focusTool(op);
			applyOp(op);
			return;
		}
		if (spec?.oneShot) {
			if (!hasTarget()) {
				showToast('Click a face first');
				return;
			}
			if (faceEditNow()?.commitFaceOp(/** @type {any} */ (op), $faceEditAmount)) flash(op);
			return;
		}
		// Extrude/Inset/Move arm as the current tool; extrude/inset apply on a
		// face click (auto-apply) or via Apply; Move seats the gizmo (B1)
		faceEditNow()?.setFaceOp(/** @type {any} */ (op));
	}

	// 176: force-apply the active op on the currently highlighted face.
	// 19-A P2: extrude/inset route through the adjust engine (same as a face
	// click with auto-apply); the other armed ops keep the direct commit.
	function applyActive() {
		if (!hasTarget()) {
			showToast('Click a face first');
			return;
		}
		const op = $faceEditOp;
		if (op === 'extrude' || op === 'inset') applyOp(op);
		else faceEditNow()?.commitFaceOp(/** @type {any} */ (op), $faceEditAmount);
	}

	/** Bevel for whichever element mode is open, via the adjust engine. */
	function applyBevel() {
		applyOp('bevel');
	}

	/** Loop cut, from the options pane or the C hotkey (via the engine). */
	function applyLoopCut() {
		applyOp('loopcut');
	}

	/** Bridge, from the options pane or the B hotkey. The engine validates the
	 * two-piece selection and toasts on its own. */
	function applyBridge() {
		applyOp('bridge');
	}

	/** Subdivide at the pane's level count, via the engine (P3). */
	function applySubdivide() {
		applyOp('subdivide');
	}

	// Cleanup and Symmetry act on the whole OBJECT, so they are offered in every
	// element mode — but they all guard on the face session's `faceEdited`, and
	// vertices is a separate meshEdit session where that is null. Rather than
	// hiding them (they were faces-only, so recalculating normals meant leaving
	// edge mode), they show disabled-but-clickable and say why: the repo's
	// convention, and it keeps the section's contents stable across tabs.
	const wholeMeshReady = $derived(!!$faceEditObject);
	/** @param {() => void} fn */
	function runWholeMesh(fn) {
		if (!wholeMeshReady) {
			showToast('Switch to Edges or Faces to run whole-mesh tools');
			return;
		}
		fn();
	}

	// Which tool's options are showing. Arming a tool takes the pane with it, so
	// the parameters are always the ones the next commit will use — and arming a
	// tool with NO parameters (Move) CLEARS the pane rather than leaving the
	// previous tool's rows describing something that is no longer selected.
	$effect(() => {
		const armed = $faceEditOp;
		untrack(() => {
			if (mode === 'vertices') return; // vertices has no armed op
			focusTool(hasOptions(armed) ? armed : '');
		});
	});
	// A mode switch resets the pane: the previous tab's tool may not exist here
	// (a face bevel and a vertex bevel are different operators), and a stale
	// options block would be describing a tool that is no longer selectable.
	$effect(() => {
		void mode;
		untrack(() => focusTool(defaultFocus(mode, $faceEditOp)));
	});
	$effect(() => {
		if (!active) focusTool('');
	});
	// the proportional toggle owns the pane while it is ON (its radius is the
	// only thing to set), and hands it back when switched off
	$effect(() => {
		const on = $proportionalEdit;
		untrack(() => {
			if (on) focusTool('proportional');
			else if (get(optionsFocus) === 'proportional') focusTool('');
		});
	});

	// 177: build a face from the 3-4 selected vertices
	function createFace() {
		if (!createSelectedFace()) showToast('Select 3 or 4 vertices (Ctrl+click adds) to create a face');
	}

	// B4: weld the vertex selection to its centroid
	function weld() {
		if (!weldSelectedVerts()) showToast('Select 2+ vertices (Ctrl+click adds) to weld them');
	}

	function finish() {
		exitEditMode();
		faceEditNow()?.exitFaceEdit();
		sealEditHistorySession(); // 15-F: Done seals the session into ONE undo entry
	}

	// Cancel = revert EVERYTHING done since Edit Mesh opened. Destructive and
	// not undoable-back, so it confirms first — inline in the toolbox rather than
	// a modal, because a modal over a tool palette is heavier than the action.
	let confirmCancel = $state(false);
	$effect(() => {
		if (!active) confirmCancel = false;
	});
	function askCancel() {
		if (!faceEditNow()?.sessionHasChanges()) {
			showToast('Nothing to revert. No edits yet this session');
			return;
		}
		confirmCancel = true;
	}
	function doCancel() {
		confirmCancel = false;
		faceEditNow()?.cancelEditSession();
		exitEditMode();
		faceEditNow()?.exitFaceEdit();
		// 'discard' drops the session's undo entries: they describe edits that no
		// longer exist, so keeping them would make Ctrl+Z replay into thin air
		sealEditHistorySession('discard');
	}

	/** @param {KeyboardEvent} event */
	function onKeydown(event) {
		if (!active) return;
		if (event.timeStamp <= sessionStartedAt) return; // 107-int-2: the key that opened this session (see above)
		// 36 U11: a mesh session's letters (E/I/G/C/L…) and Escape belong to the VIEWPORT;
		// typed in the node editor they mean the node editor's own commands
		if (!viewportHasKeys(event)) return;
		if (event.key === 'Escape') {
			// M9b: a pending knife cut owns Escape first. ALL THREE Escape handlers
			// (here, meshEdit's and faceEdit's) have to ask, since whichever runs
			// first would otherwise tear the session down mid-gesture — which is why
			// the verdict rides the EVENT and not a one-shot store flag.
			if (faceEditNow()?.escapeConsumedByKnife(event)) return;
			if (escapeConsumedByPivotPick(event)) return; // ...and so does an armed pivot pick
			if (escapeConsumedByPivotMove(event)) return; // ...and an armed pivot MOVE
			if (!$colliderEditObject) finish(); // a collider session tears down via its watcher
			return;
		}
		if (!$meshEditHotkeys) return; // D3: toggled off — Esc/Done still work above
		const target = /** @type {any} */ (event.target);
		if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT' || target.isContentEditable)) return;
		// 36 B8: the keys come from the KEYMAP REGISTRY (Settings ▸ Shortcuts can rebind
		// every one); comboOf is layout-independent like letterOf was (24-A1)
		const combo = comboOf(event);
		/** @type {string | null} */
		let cmd = meshCommandFor(combo);
		if (!cmd && event.key === 'Delete' && !event.ctrlKey && !event.metaKey && !event.altKey) cmd = 'mesh.delete';
		if (!cmd) return;
		// 99 K8: the Path toggle (an unbound row: Settings ▸ Shortcuts can give it a key) works in all three modes
		if (cmd === 'mesh.path-toggle') {
			meshPathSelect.update((on) => !on);
			event.preventDefault();
			return;
		}
		// 103 H4 row 5: Move / Rotate / Resize now — the picked elements follow the pointer at once,
		// in every element mode (the engine drives this session's own gizmo proxy; lazy)
		if (cmd === 'mesh.now-move' || cmd === 'mesh.now-rotate' || cmd === 'mesh.now-scale') {
			const now = cmd === 'mesh.now-move' ? 'translate' : cmd === 'mesh.now-rotate' ? 'rotate' : 'scale';
			void import('$lib/modalTransform').then((m) => m.startMeshModal(now));
			event.preventDefault();
			return;
		}
		// M2/M6: the SELECTION commands resolve against the CURRENT mode's list, so
		// Ctrl+A / Ctrl+I work in all three modes instead of faces only
		/** @type {Record<string, string[]>} */
		const selectIds = {
			'mesh.grow': ['grow'],
			'mesh.shrink': ['shrink'],
			'mesh.select-all': ['all', 'eall', 'vall'],
			'mesh.select-invert': ['invert', 'einvert', 'vinvert'],
			'mesh.loop': ['loop', 'eloop']
		};
		if (selectIds[cmd]) {
			const found = SELECT_CMDS.find((c) => selectIds[/** @type {string} */ (cmd)].includes(c.id));
			if (!found) return;
			runSelectCmd(found);
			event.preventDefault();
			return;
		}
		// TAB CYCLES the element mode (Shift+Tab backwards). It used to be 1/2/3,
		// which cost the session its gizmo transform modes: 1/2/3 are Move/Rotate/
		// Scale everywhere else in the app. Tab still enters Edit Mesh from outside
		// (shortcuts.js); Esc/Done is still how you leave.
		if (cmd === 'mesh.mode-next' || cmd === 'mesh.mode-prev') {
			// 53 A3: Tab on a focused control (this toolbox's buttons) moves focus, never the mode
			if (!tabEditsMesh(event.target)) return;
			const order = /** @type {('vertices'|'edges'|'faces')[]} */ ([
				'vertices',
				'edges',
				'faces'
			]);
			const at = order.indexOf(mode);
			const step = cmd === 'mesh.mode-prev' ? -1 : 1;
			setMode(order[(at + step + order.length) % order.length]);
			event.preventDefault();
			return;
		}
		if (mode === 'faces') {
			// C commits the loop cut outright: a shortcut EXECUTES. 19-A P2: it routes
			// through runOp — the same focus-and-apply path as the grid.
			/** @type {Record<string, string>} */
			const ops = {
				'mesh.extrude': 'extrude',
				'mesh.inset': 'inset',
				'mesh.move': 'move',
				'mesh.subdivide': 'subdivide',
				'mesh.flip': 'flip',
				'mesh.delete': 'delete',
				'mesh.loopcut': 'loopcut',
				'mesh.bridge': 'bridge',
				'mesh.bisect': 'bisect'
			};
			// 99 K8: Shift+S = Subdivide with the Smooth method on (the pane shows it checked)
			if (cmd === 'mesh.subdivide-smooth') {
				subdivideSmooth.set(true);
				runOp('subdivide');
				event.preventDefault();
				return;
			}
			const op = ops[cmd];
			if (!op) return;
			runOp(op);
			event.preventDefault();
		} else if (mode === 'vertices' && cmd === 'mesh.weld') {
			weld();
			event.preventDefault();
		} else if (mode === 'vertices' && cmd === 'mesh.connect') {
			// 19-A P6: J = connect (the Blender key)
			if (connectSelectedVerts()) flash('vconnect');
			event.preventDefault();
		} else if (mode === 'edges' && cmd === 'mesh.flip') {
			// 19-A P6: F = fill the hole the picked rim goes around (the flip key's edge-mode
			// meaning, as L is loop in faces and chain in edges: one rebindable row)
			if (faceEditNow()?.fillHole()) flash('efill');
			event.preventDefault();
		}
	}

	// D3: the "?" bindings popover (local, closes with the session)
	let showKeys = $state(false);
	$effect(() => {
		if (!active) showKeys = false;
	});
	// Grouped by SECTION so the sheet reads as a reference instead of a blob of
	// text; the section matching the CURRENT mode is marked so the eye lands on
	// the keys that are live right now.
	// 36 B8: generated from the keymap registry, so a rebind shows here too (re-read
	// whenever the sheet opens — the registry is a plain array, not a store)
	/** @param {string} id @param {string} fallback */
	const k = (id, fallback) => keyLabel(bindingOf(id) ?? fallback).replace(/\+/g, ' ');
	// 48 D2: a button's tooltip names the key it answers to NOW — a rebind used to leave the
	// default letter here while the sheet and Settings showed the new one
	/** @param {{hint?: string, key?: string}} o */
	const hintOf = (o) => (o.key ? k(o.key, o.hint ?? '') : (o.hint ?? ''));
	const KEY_SECTIONS = $derived(
		showKeys
			? [
					{
						id: 'any',
						title: 'Any mode',
						rows: [
							[k('mesh.mode-next', 'Tab'), 'Next element mode (Vertices - Edges - Faces)'],
							[k('mesh.mode-prev', 'Shift+Tab'), 'Previous element mode'],
							['1 / 2 / 3', 'Gizmo: Move / Rotate / Scale'],
							// 103 row 5: shown once a preset (or the user) binds them
							...(bindingOf('mesh.now-move') || bindingOf('mesh.now-rotate') || bindingOf('mesh.now-scale')
								? [[[k('mesh.now-move', ''), k('mesh.now-rotate', ''), k('mesh.now-scale', '')].filter(Boolean).join(' / '), 'Move / Rotate / Resize now (X / Y / Z lock, type a number, Enter keeps, Esc cancels)']]
								: []),
							[k('mesh.select-all', 'Ctrl+A'), 'Select all'],
							[k('mesh.select-invert', 'Ctrl+I'), 'Invert the selection'],
							// mac-path-gesture: the one click gesture the sheet has to teach (its Mac spelling differs)
							[pathGestureKeys(), 'Add the shortest path from the last pick'],
							['Esc', 'Done: leave the session']
						]
					},
					{
						id: 'faces',
						title: 'Faces',
						rows: [
							[[k('mesh.extrude', 'E'), k('mesh.inset', 'I'), k('mesh.move', 'G')].filter(Boolean).join(' / '), 'Arm Extrude / Inset / Move'],
							[[k('mesh.subdivide', 'S'), k('mesh.loopcut', 'C')].join(' / '), 'Subdivide / Loop cut'],
							[[k('mesh.bridge', 'B'), k('mesh.flip', 'F'), k('mesh.delete', 'X')].join(' / '), 'Bridge / Flip normals / Delete'],
							[k('mesh.loop', 'L'), 'Loop select (again = perpendicular)'],
							[[k('mesh.grow', 'Ctrl+='), k('mesh.shrink', 'Ctrl+-')].join(' / '), 'Grow / shrink the selection']
						]
					},
					{
						id: 'edges',
						title: 'Edges',
						rows: [
							[k('mesh.loop', 'L'), 'Edge loop: the chain end to end'],
							[k('mesh.flip', 'F'), 'Fill the hole the picked rim goes around']
						]
					},
					{
						id: 'vertices',
						title: 'Vertices',
						rows: [
							[k('mesh.weld', 'W'), 'Weld the selected vertices'],
							[k('mesh.connect', 'J'), 'Connect two corners of a face (cut it in two)']
						]
					}
				]
			: []
	);
</script>

<svelte:window onkeydown={onKeydown} />

<!-- one button per op, shared by the Tools and Operations groups so the two
     differ only in WHICH ops they list, never in how a button behaves -->
{#snippet opGrid(/** @type {any[]} */ ops)}
	{#each ops as o (o.op)}
		<button
			id={`mesh-op-${o.op}`}
			class="tbx-btn {o.op === 'delete'
				? 'tbx-danger'
				: o.param && $optionsFocus === o.op
					? 'tbx-sel'
					: !o.oneShot && o.op === $faceEditOp
						? 'tbx-on bg-accent-fill text-on-accent'
						: ''}"
			class:mesh-op-active={!o.oneShot && o.op === $faceEditOp}
			class:tbx-flash={flashOp === o.op}
			onanimationend={() => (flashOp = '')}
			aria-label={o.label}
			aria-pressed={o.param ? $optionsFocus === o.op : undefined}
			title={`${hintOf(o) ? `${o.label} (${hintOf(o)})` : o.label}: ${o.desc}${o.param ? ' (sets options below)' : ''}`}
			onclick={() => runOp(o.op)}
		>
			<Icon name={'tool:' + o.icon} size={20} />
		</button>
	{/each}
{/snippet}

<!-- 19-A P4: proportional editing works in ALL THREE element modes now (the
     falloff rides beginFaceGrab for edges/faces), so the toggle renders in each
     mode's Tools area. One snippet, one id — only one mode branch mounts at a
     time. A TOGGLE, not an armed op: it never joins TOOL_OPS. -->
{#snippet proportionalBtn()}
	<button
		id="mesh-proportional"
		class="tbx-btn {$proportionalEdit ? 'tbx-on bg-accent-fill text-on-accent' : ''}"
		aria-pressed={$proportionalEdit}
		aria-label="Proportional editing"
		title="Proportional editing: drag a vertex, edge or face and its neighbourhood follows, weighted by distance (radius below). For smooth bulges and dips instead of a crease."
		onclick={() => proportionalEdit.set(!$proportionalEdit)}><Icon name="tool:proportional" size={20} /></button
	>
{/snippet}

{#if active}
	<ToolboxWindow
		id="mesh-edit-popup"
		key="meshToolbox"
		title={$colliderEditObject ? 'Edit Collider' : 'Edit Mesh'}
		width={212}
		minW={180}
	>
		{#snippet actions()}
			<!-- 18-C1: the cheat sheet is HELP for the whole toolbox, not a display
			     toggle for the current mode — it belongs with the window's own
			     controls, where it is reachable from every tab without scrolling. -->
			<button
				id="mesh-keys-help"
				class="tbx-hbtn"
				aria-label="Show mesh-edit key bindings"
				aria-pressed={showKeys}
				title="Key bindings: opens a movable cheat sheet you can park anywhere"
				onclick={() => (showKeys = !showKeys)}><Icon name="circle-help" size={16} aria-hidden="true" /></button
			>
			{#if $colliderEditObject}
				<!-- CL-A A8: collider session — commit or drop -->
				<button
					id="collider-edit-done"
					class="tbx-hbtn tbx-ok"
					aria-label="Save the collider"
					title="Save the custom collider (each shell = one convex piece)"
					onclick={() => commitColliderEdit()}><Icon name="check" size={16} aria-hidden="true" /></button
				>
				<button
					id="collider-edit-cancel"
					class="tbx-hbtn"
					aria-label="Cancel the collider edit"
					title="Drop the collider edit (Esc)"
					onclick={() => exitColliderEdit()}><Icon name="x" size={16} aria-hidden="true" /></button
				>
			{:else}
				<!-- 19-A P2 (plan §6): undo/redo IN the toolbox header, before
				     Cancel/Done. Session-barrier semantics come free (history.js
				     stops at the session's first step), and the adjust engine's
				     identity guard makes undo-under-a-live-adjust safe. -->
				<button
					id="mesh-undo"
					class="tbx-hbtn"
					aria-label="Undo"
					disabled={!$canUndo}
					title={keyLabel('Undo (Ctrl+Z): steps back inside this edit session')}
					onclick={() => undo()}><Icon name="undo-2" size={16} aria-hidden="true" /></button
				>
				<button
					id="mesh-redo"
					class="tbx-hbtn"
					aria-label="Redo"
					disabled={!$canRedo}
					title={keyLabel('Redo (Ctrl+Y): replay the step you just undid')}
					onclick={() => redo()}><Icon name="redo-2" size={16} aria-hidden="true" /></button
				>
				<!-- The session discard is NOT a bigger undo, and drawing it as one
				     (it used Undo2, sitting immediately beside #mesh-undo's Undo2)
				     read as a duplicate button. It is the Cancel half of a
				     Cancel/Done pair — the same X/Check the collider branch above
				     uses — and it is the destructive one, hence the danger tint. -->
				<button
					id="mesh-edit-cancel"
					class="tbx-hbtn tbx-danger"
					aria-label="Cancel: revert every change made in this session"
					title="Cancel: revert EVERY change made since Edit Mesh opened (asks first)"
					onclick={askCancel}><Icon name="x" size={16} aria-hidden="true" /></button
				>
				<button
					id="mesh-edit-done"
					class="tbx-hbtn tbx-done"
					aria-label="Done"
					title="Finish (Esc)"
					onclick={finish}><Icon name="check" size={16} aria-hidden="true" /></button
				>
			{/if}
		{/snippet}

		<!-- 18-C1: element MODE is the toolbox's primary navigation, so it reads as
		     a TAB BAR pinned under the header rather than one control among the
		     rows. The active tab keeps the literal `bg-accent-fill` (e2e contract)
		     alongside the `tbx-tab-on` marker the shell paints. -->
		{#snippet tabs()}
			<button
				id="mesh-mode-vertices"
				role="tab"
				aria-selected={mode === 'vertices'}
				class="tbx-tab {mode === 'vertices' ? 'tbx-tab-on bg-accent-fill text-on-accent' : ''}"
				title="Vertices (1): drag single points"
				onclick={() => setMode('vertices')}>Vertices</button
			>
			<button
				id="mesh-mode-edges"
				role="tab"
				aria-selected={mode === 'edges'}
				class="tbx-tab {mode === 'edges' ? 'tbx-tab-on bg-accent-fill text-on-accent' : ''}"
				title="Edges (2): loops, rings, bevel and dissolve act on them"
				onclick={() => setMode('edges')}>Edges</button
			>
			<button
				id="mesh-mode-faces"
				role="tab"
				aria-selected={mode === 'faces'}
				class="tbx-tab {mode === 'faces' ? 'tbx-tab-on bg-accent-fill text-on-accent' : ''}"
				title="Faces (3): extrude, inset, bridge and the rest"
				onclick={() => setMode('faces')}>Faces</button
			>
		{/snippet}

		{#if confirmCancel}
			<div id="mesh-cancel-confirm" class="tbx-row text-xs">
				<span class="text-text-2">Revert all mesh edits?</span>
				<button id="mesh-cancel-yes" class="tbx-cmd tbx-danger" onclick={doCancel}>Revert</button>
				<button id="mesh-cancel-no" class="tbx-cmd" onclick={() => (confirmCancel = false)}>Keep</button>
			</div>
		{/if}

		<!-- SELECT: how a click picks (faces only), then the selection commands.
		     The SAME vocabulary in every mode (the list swaps with the mode, so
		     Ctrl+A/I mean the right thing everywhere) and always in the same place,
		     so the muscle memory survives a tab switch. -->
		<span class="tbx-label">Select</span>
		{#if mode === 'faces'}
			<div class="tbx-row">
				<div class="tbx-seg">
					{#each GRANULARITIES as g (g.value)}
						<button
							id={`mesh-gran-${g.value}`}
							class="px-2 py-0.5 {$faceEditGranularity === g.value ? 'bg-accent-fill text-on-accent' : 'bg-surface-2 hover:bg-surface-hover'}"
							title={g.title}
							onclick={() => faceEditNow()?.setFaceGranularity(/** @type {any} */ (g.value))}>{g.label}</button
						>
					{/each}
				</div>
			</div>
		{/if}
		<div class="tbx-row">
			{#each SELECT_CMDS as c (c.id)}
				<button
					id={`mesh-sel-${c.id}`}
					class="tbx-cmd"
					class:tbx-flash={flashOp === c.id}
					onanimationend={() => (flashOp = '')}
					title={hintOf(c) ? `${c.label} (${hintOf(c)}): ${c.desc}` : `${c.label}: ${c.desc}`}
					onclick={() => runSelectCmd(c)}>{c.label}</button
				>
			{/each}
		</div>
		{#if $aiEnabled}
			<div class="tbx-row">
				<button
					id="mesh-change-with-ai"
					class="tbx-cmd"
					disabled={!hasPick}
					title={hasPick ? 'Open the Assistant to change only what is picked. A connected AI app sees the pick too: ask it to change what you picked.' : `Pick ${mode === 'edges' ? 'an edge' : mode === 'vertices' ? 'a vertex' : 'a face'} first`}
					onclick={changeWithAi}>Change with AI…</button
				>
			</div>
		{/if}
		{#if mode === 'faces'}
			<!-- 110-named-parts: PARTS = selections saved on the mesh under a name (not a material: a face can be in
			     several). Select brings a part back as the pick; + / - add or take away the pick; the name renames on
			     Enter. One undo step each, replicated. The AI does the same with edit_mesh {name / forget / rename}. -->
			<span class="tbx-label">Parts</span>
			<div id="mesh-parts" class="tbx-row flex-col items-stretch gap-1">
				{#each partsInfo.parts as p (p.name)}
					<div class="flex items-center gap-1" data-part={p.name}>
						<input
							class="mesh-part-name min-w-0 flex-1 rounded border border-border bg-surface-2 px-1 text-[11px]"
							value={p.name}
							aria-label={`Part ${p.name}: rename`}
							onkeydown={(e) => {
								if (e.key === 'Enter') partAct('rename', p.name, /** @type {HTMLInputElement} */ (e.currentTarget).value);
							}}
						/>
						<span class="text-[10px] text-text-muted" title="triangles">{p.tris}</span>
						<button class="tbx-cmd mesh-part-select" title="Select this part's faces" onclick={() => faceEditNow()?.selectFacesOfPart(p.name)}>Select</button>
						<button class="tbx-cmd mesh-part-add" title="Add the picked faces to this part" onclick={() => partAct('add', p.name)}>+</button>
						<button class="tbx-cmd mesh-part-remove" title="Take the picked faces out of this part" onclick={() => partAct('remove', p.name)}>-</button>
						<button class="tbx-cmd mesh-part-forget" title="Forget this part (the faces stay)" aria-label={`Forget ${p.name}`} onclick={() => partAct('forget', p.name)}><Icon name="x" size={16} /></button>
					</div>
				{/each}
				{#if partsInfo.lost.length}
					<div id="mesh-parts-lost" class="text-[10px] italic text-text-muted">
						Lost by an edit that does not keep parts: {partsInfo.lost.join(', ')}. Pick the faces and save them again.
					</div>
				{/if}
				<div class="flex items-center gap-1">
					<input
						id="mesh-part-new-name"
						class="min-w-0 flex-1 rounded border border-border bg-surface-2 px-1 text-[11px]"
						placeholder="Name the pick…"
						bind:value={newPartName}
						onkeydown={(e) => {
							if (e.key === 'Enter') savePart();
						}}
					/>
					<button id="mesh-part-save" class="tbx-cmd" title="Save the picked faces as a part under this name" onclick={savePart}>Save</button>
				</div>
				{#if partError}<div id="mesh-part-error" class="text-[10px] italic text-text-muted" role="status">{partError}</div>{/if}
			</div>
		{/if}

		{#if mode === 'edges'}
			<!-- M4: edge tools — the pick is a set of EDGES, not faces.
			     Loop select and Clear are WORD commands in the Select row above:
			     they duplicated two of these icons, and near-identical glyphs in a
			     row is exactly what got the wrong one pressed. -->
			<span class="tbx-label">Tools</span>
			<button
				id="edge-move"
				class="tbx-btn {$faceEditOp === 'move' ? 'tbx-on bg-accent-fill text-on-accent' : ''}"
				aria-label="Move edges with the gizmo"
				title="Move: seat the gizmo on the selected edges (X runs along the edge, Z out of the surface). The welded neighbours stretch with it."
				onclick={() => faceEditNow()?.setFaceOp('move')}
				><Icon name="tool:move" size={20} /></button
			>
			<button
				id="edge-bevel"
				class="tbx-btn {$optionsFocus === 'bevel' ? 'tbx-sel' : ''}"
				class:tbx-flash={flashOp === 'bevel'}
				onanimationend={() => (flashOp = '')}
				aria-pressed={$optionsFocus === 'bevel'}
				aria-label="Bevel edges"
				title="Bevel: replace the selected edge with a chamfer strip, adjustable below (P3: with an edge picked the click applies immediately, like the faces grid). An end where four or more faces meet gets a mitered corner (a small cap joining the strip to every face there); an end that runs straight on into a flat surface is refused."
				onclick={() => runOp('bevel')}><Icon name="tool:bevel" size={20} /></button
			>
			<button
				id="edge-extrude"
				class="tbx-btn {$optionsFocus === 'edge-extrude' ? 'tbx-sel' : ''}"
				class:tbx-flash={flashOp === 'edge-extrude'}
				onanimationend={() => (flashOp = '')}
				aria-pressed={$optionsFocus === 'edge-extrude'}
				aria-label="Extrude edges"
				title="Extrude: pull the selected BORDER edges out into a new strip, distance adjustable below (with an edge picked the click applies immediately). A chain of edges extrudes as ONE welded strip; an interior edge (a face on both sides) is refused."
				onclick={() => runOp('edge-extrude')}><Icon name="tool:edge-extrude" size={20} /></button
			>
			<button
				id="edge-slide"
				class="tbx-btn {$optionsFocus === 'edge-slide' ? 'tbx-sel' : ''}"
				class:tbx-flash={flashOp === 'edge-slide'}
				onanimationend={() => (flashOp = '')}
				aria-pressed={$optionsFocus === 'edge-slide'}
				aria-label="Slide edges"
				title="Slide: move the selected edges along the faces either side of them, keeping the shape (factor below: 0 = where they are, ±1 = onto the neighbouring line). Pick a whole loop with Loop first. A vertex with no single edge to run along stays put."
				onclick={() => runOp('edge-slide')}><Icon name="tool:edge-slide" size={20} /></button
			>
			<button
				id="mesh-op-shear"
				class="tbx-btn {$optionsFocus === 'shear' ? 'tbx-sel' : ''}"
				class:tbx-flash={flashOp === 'shear'}
				onanimationend={() => (flashOp = '')}
				aria-pressed={$optionsFocus === 'shear'}
				aria-label="Shear"
				title="Shear: lean the selected edges. One of the gizmo's axes moves with the distance along another, about the gizmo's point (axes and amount below; with something picked the click applies immediately)."
				onclick={() => runOp('shear')}><Icon name="tool:shear" size={20} /></button
			>
			<button
				id="edge-subdivide"
				class="tbx-btn"
				class:tbx-flash={flashOp === 'esubdivide'}
				onanimationend={() => (flashOp = '')}
				aria-label="Subdivide edges"
				title="Subdivide: split every face along the selected edges at their midpoints. Both sides split at the identical welded point, so the mesh stays watertight; the two halves stay selected."
				onclick={() => {
					if (faceEditNow()?.subdivideSelectedEdges()) flash('esubdivide');
				}}><Icon name="tool:edge-subdivide" size={20} /></button
			>
			<button
				id="edge-fill"
				class="tbx-btn"
				class:tbx-flash={flashOp === 'efill'}
				onanimationend={() => (flashOp = '')}
				aria-label="Fill the hole"
				title="Fill: close the hole the selected border edges go around with one new face (pick ONE rim edge to fill its whole hole). The cap is wound to match the faces around it."
				onclick={() => {
					if (faceEditNow()?.fillHole()) flash('efill');
				}}><Icon name="tool:fill-hole" size={20} /></button
			>
			<button
				id="edge-dissolve"
				class="tbx-btn tbx-danger"
				class:tbx-flash={flashOp === 'dissolve'}
				onanimationend={() => (flashOp = '')}
				aria-label="Dissolve edges"
				title="Dissolve: remove the edge and merge the two coplanar faces it joins"
				onclick={() => {
					if (faceEditNow()?.dissolveEdges()) flash('dissolve');
				}}><Icon name="tool:dissolve" size={20} /></button
			>
			<button
				id="edge-delete"
				class="tbx-btn tbx-danger"
				class:tbx-flash={flashOp === 'edelete'}
				onanimationend={() => (flashOp = '')}
				aria-label="Delete edges"
				title="Delete: remove the faces on BOTH sides of the selected edges, leaving a hole. (Dissolve keeps the surface; this opens it up, which is how you make a hole to bridge or fill.)"
				onclick={() => {
					if (faceEditNow()?.deleteSelectedEdges()) flash('edelete');
				}}><Icon name="tool:delete-face" size={20} /></button
			>
			{@render proportionalBtn()}
			<!-- fw-mesh-features stage 3 (DESIGN 5): edge marks. Word commands (no new icons): a crease shapes the
			     subdivision surface, sharp splits shading, a seam is where an unwrap cuts. -->
			<span class="tbx-label">Marks</span>
			<div id="edge-marks" class="tbx-row text-xs text-text-2 flex-wrap">
				<DragRow
					id="edge-crease-amount"
					label="crease"
					value={$edgeCreaseAmount}
					step={0.05}
					snap={0.25}
					decimals={2}
					min={0}
					max={1}
					title="How hard the subdivided surface holds the edge: 0 = smooth, 1 = a sharp corner"
					onchange={(v) => edgeCreaseAmount.set(Math.max(0, Math.min(1, v)))}
				/>
				<button id="edge-crease" class="tbx-cmd" title="Crease the selected edges by the amount (shows with Subdivision on)" onclick={() => faceEditNow()?.markSelectedEdges({ crease: $edgeCreaseAmount })}>crease</button>
				<button id="edge-uncrease" class="tbx-cmd" title="Clear the crease on the selected edges" onclick={() => faceEditNow()?.markSelectedEdges({ crease: 0 })}>uncrease</button>
				<button id="edge-sharp" class="tbx-cmd mark-sharp" title="Mark sharp: shading splits along these edges, at any subdivision level" onclick={() => faceEditNow()?.markSelectedEdges({ sharp: true })}>sharp</button>
				<button id="edge-unsharp" class="tbx-cmd" title="Clear sharp on the selected edges" onclick={() => faceEditNow()?.markSelectedEdges({ sharp: false })}>unsharp</button>
				<button id="edge-seam" class="tbx-cmd mark-seam" title="Mark seam: an unwrap cuts the UVs here" onclick={() => faceEditNow()?.markSelectedEdges({ seam: true })}>seam</button>
				<button id="edge-unseam" class="tbx-cmd" title="Clear seams on the selected edges" onclick={() => faceEditNow()?.markSelectedEdges({ seam: false })}>unseam</button>
			</div>
			<div id="edge-marks-select" class="tbx-row text-xs text-text-2 flex-wrap">
				<span title="Select every edge with this mark">select</span>
				<button id="edge-sel-creased" class="tbx-cmd mark-crease" onclick={() => faceEditNow()?.selectMarkedEdges('crease')}>creased</button>
				<button id="edge-sel-sharp" class="tbx-cmd mark-sharp" onclick={() => faceEditNow()?.selectMarkedEdges('sharp')}>sharp</button>
				<button id="edge-sel-seam" class="tbx-cmd mark-seam" onclick={() => faceEditNow()?.selectMarkedEdges('seam')}>seam</button>
			</div>
			<div id="edge-marks-derive" class="tbx-row text-xs text-text-2 flex-wrap">
				<button id="edge-sharp-angle" class="tbx-cmd" title="Mark sharp where faces meet at more than 30° (the selected edges, or the whole mesh when none are picked)" onclick={() => faceEditNow()?.deriveEdgeMarks('sharp-angle', { angle: 30 })}>sharp by angle</button>
				<button id="edge-seams-uv" class="tbx-cmd" title="Mark seams where the UV islands meet" onclick={() => faceEditNow()?.deriveEdgeMarks('seams-islands')}>seams from UVs</button>
				<button id="edge-crease-sharp" class="tbx-cmd" title="Give every sharp edge a full crease" onclick={() => faceEditNow()?.deriveEdgeMarks('crease-sharp')}>crease sharp</button>
			</div>
		{:else if mode === 'faces'}
			<!-- TOOLS = armed: they change what your next viewport click does, and
			     stay lit (solid accent) until you pick another. -->
			<span class="tbx-label">Tools</span>
			{@render opGrid(TOOL_OPS)}
			{@render proportionalBtn()}
			<!-- OPERATIONS = they run on the CURRENT selection. The ones carrying
			     settings come first and open the options pane (accent ring); the
			     rest commit on the spot and flash. -->
			<span class="tbx-label">Operations</span>
			{@render opGrid(ACTION_OPS)}
		{:else}
			<!-- TOOLS: vertex mode (D5: ONE selection — click selects, Ctrl+click
			     adds, the gizmo on the last pick drags the whole set) -->
			<!-- Deselect is the "None" WORD command in the Select row above -->
			<span class="tbx-label">Tools</span>
			<button
				id="mesh-weld"
				class="tbx-btn {$vertexSelectionSize >= 2 ? 'tbx-on bg-accent-fill text-on-accent' : 'tbx-disabled'}"
				aria-label="Weld the selected vertices"
				title="Weld ({k('mesh.weld', 'W')}): merge the selected vertices into one (Ctrl+click adds)"
				onclick={weld}><Icon name="tool:weld" size={20} /></button
			>
			<button
				id="mesh-create-face"
				class="tbx-btn {$vertexSelectionSize >= 3 && $vertexSelectionSize <= 4
					? 'tbx-on bg-accent-fill text-on-accent'
					: 'tbx-disabled'}"
				aria-label="Create a face from the selected vertices"
				title={keyLabel('Create face: select 3-4 vertices (Ctrl+click adds) first')}
				onclick={createFace}><Icon name="tool:create-face" size={20} /></button
			>
			<button
				id="mesh-vertex-bevel"
				class="tbx-btn {$optionsFocus === 'bevel' ? 'tbx-sel' : ''}"
				class:tbx-flash={flashOp === 'bevel'}
				onanimationend={() => (flashOp = '')}
				aria-pressed={$optionsFocus === 'bevel'}
				aria-label="Bevel the selected vertices"
				title="Bevel: cut the corner off every selected vertex and cap it, adjustable below (P3: with a vertex picked the click applies immediately, like the faces grid). Works on any number of vertices."
				onclick={() => runOp('bevel')}><Icon name="tool:bevel" size={20} /></button
			>
			<button
				id="mesh-smooth"
				class="tbx-btn {$optionsFocus === 'smooth' ? 'tbx-sel' : ''}"
				class:tbx-flash={flashOp === 'smooth'}
				onanimationend={() => (flashOp = '')}
				aria-pressed={$optionsFocus === 'smooth'}
				aria-label="Smooth the selected vertices"
				title="Smooth: relax each selected vertex toward the average of its neighbours (factor and passes below; with a vertex picked the click applies immediately). Evens out lumps; unselected vertices never move."
				onclick={() => runOp('smooth')}><Icon name="tool:smooth" size={20} /></button
			>
			<button
				id="mesh-op-shear"
				class="tbx-btn {$optionsFocus === 'shear' ? 'tbx-sel' : ''}"
				class:tbx-flash={flashOp === 'shear'}
				onanimationend={() => (flashOp = '')}
				aria-pressed={$optionsFocus === 'shear'}
				aria-label="Shear"
				title="Shear: lean the selected vertices. One of the gizmo's axes moves with the distance along another, about the gizmo's point (axes and amount below; with something picked the click applies immediately)."
				onclick={() => runOp('shear')}><Icon name="tool:shear" size={20} /></button
			>
			<button
				id="mesh-connect"
				class="tbx-btn {$vertexSelectionSize === 2 ? '' : 'tbx-disabled'}"
				class:tbx-flash={flashOp === 'vconnect'}
				onanimationend={() => (flashOp = '')}
				aria-label="Connect the two selected vertices"
				title="Connect ({k('mesh.connect', 'J')}): cut the face two selected corners share along the line between them, making two faces (Ctrl+click adds the second vertex). They must be corners of ONE face and not already neighbours."
				onclick={() => {
					if (connectSelectedVerts()) flash('vconnect');
				}}><Icon name="tool:connect" size={20} /></button
			>
			<button
				id="mesh-dissolve-verts"
				class="tbx-btn {$vertexSelectionSize >= 1 ? '' : 'tbx-disabled'}"
				class:tbx-flash={flashOp === 'vdissolve'}
				onanimationend={() => (flashOp = '')}
				aria-label="Dissolve the selected vertices"
				title="Dissolve: remove each selected vertex and merge the faces around it into one (a vertex in the middle of an edge just leaves it). Unlike Delete, the surface stays closed."
				onclick={() => {
					if (dissolveSelectedVerts()) flash('vdissolve');
				}}><Icon name="tool:dissolve-vertex" size={20} /></button
			>
			{@render proportionalBtn()}
			<button
				id="mesh-slide"
				class="tbx-btn {$vertexSlide ? 'tbx-on bg-accent-fill text-on-accent' : ''} {$vertexSelectionSize === 1
					? ''
					: 'tbx-disabled'}"
				aria-pressed={$vertexSlide}
				aria-label="Slide the vertex along an edge"
				title="Slide: constrain the drag to one of this vertex's own edges (it picks the edge you drag toward and clamps to its ends). Adjusts a profile without pulling the vertex off the surface."
				onclick={() => {
					const on = !$vertexSlide;
					vertexSlide.set(on);
					// P7b: arming Slide brings up its options (the clamp toggle) — the
					// proportional button's shape
					if (on) focusTool('slide');
					else if (get(optionsFocus) === 'slide') focusTool('');
				}}><Icon name="tool:vertex-slide" size={20} /></button
			>
			<button
				id="mesh-delete-verts"
				class="tbx-btn tbx-danger {$vertexSelectionSize >= 1 ? '' : 'tbx-disabled'}"
				class:tbx-flash={flashOp === 'vdelete'}
				onanimationend={() => (flashOp = '')}
				aria-label="Delete the selected vertices"
				title={keyLabel('Delete: remove every face that uses a selected vertex, leaving a hole (Ctrl+click adds vertices)')}
				onclick={() => {
					if (deleteSelectedVerts()) flash('vdelete');
				}}><Icon name="tool:delete-face" size={20} /></button
			>
		{/if}

		<!-- TOOL OPTIONS: the parameters of whichever tool is selected, directly
		     under the grid that selected it. Before this they were scattered — the
		     bevel width lived under GIZMO, the extrude amount at the very bottom of
		     the window, the merge distance two sections from its own button.
		     It sits IMMEDIATELY under the grid now: the Gizmo/Pivot rows used to
		     stand between the two, which is the adjacency this pane exists for. -->
		<MeshToolOptions
			{mode}
			focus={$optionsFocus}
			hint={paneHint}
			{adjusting}
			onApplyOp={applyActive}
			onApplyBevel={applyBevel}
			onApplyLoopCut={applyLoopCut}
			onApplyBridge={applyBridge}
			onApplySubdivide={applySubdivide}
			onApplyEdgeExtrude={() => applyOp('edge-extrude')}
			onApplySmooth={() => applyOp('smooth')}
			onApplyShear={() => applyOp('shear')}
			onApplyEdgeSlide={() => applyOp('edge-slide')}
			onApplySolidify={() => applyOp('solidify')}
			onAdjust={(patch) => faceEditNow()?.reapplyOpAdjust(patch)}
			onScrubStart={() => faceEditNow()?.beginAdjustScrub()}
			onSettle={() => faceEditNow()?.settleOpAdjust()}
			onRevert={() => faceEditNow()?.cancelOpAdjust()}
		/>

		<!-- 99 K8: shortest-path select. Ctrl+click (Shift+Cmd+click on a Mac: pathGestureKeys) does it on desktop; the toggle is the touch way in (a tap then
		     adds the path from the last pick). Steps = count steps instead of length. It sits UNDER the tool options,
		     not in the Select rows above the grid: a row there pushed the grid and the options pane down (the knife's
		     touch Cut button moved 23 px down onto a spot something covers: mesh-knife went 3/3 red against 1/2 on base). -->
		<div class="tbx-row text-xs text-text-2">
			<button
				id="mesh-path-select"
				class="tbx-cmd {$meshPathSelect ? 'tbx-on bg-accent-fill text-on-accent' : ''}"
				aria-pressed={$meshPathSelect}
				title={`Path: a click adds the shortest path from the last pick to the one you click (${pathGestureKeys()} does it without this${hintOf({ key: 'mesh.path-toggle' }) ? '; ' + hintOf({ key: 'mesh.path-toggle' }) : ''})`}
				onclick={() => meshPathSelect.update((on) => !on)}>Path</button
			>
			<label class="flex items-center gap-1" title="Count steps (faces, edges or vertices crossed) instead of length">
				<input id="mesh-path-steps" class="tbx-check" type="checkbox" bind:checked={$meshPathTopological} />
				steps
			</label>
		</div>

		<!-- GIZMO & PIVOT: ONE collapsible section, offered in EVERY element mode.
		     The switch and the orientation used to live inside the faces-only
		     branch (so vertices and edges had neither), and the pivot commands
		     arrived beside them as loose rows — five rows of chrome permanently
		     between the tool grid and the tool options. They are one subject:
		     WHERE the gizmo sits, HOW it is oriented, and WHAT it lands on.
		     Open by default, like Display: a modeller reaches the orientation and
		     the snap step constantly, while Cleanup and Symmetry are occasional. -->
		<ToolboxSection key="gizmo" label="Gizmo & pivot" open={true} id="mesh-sec-gizmo">
			<div class="tbx-row" id="mesh-gizmo-row">
				<button
					id="mesh-gizmo-toggle"
					class="tbx-btn {$meshGizmoEnabled ? 'tbx-on bg-accent-fill text-on-accent' : ''}"
					aria-pressed={$meshGizmoEnabled}
					aria-label="Show the transform gizmo"
					title={$meshGizmoEnabled
						? 'Gizmo ON. Click to hide it and select/operate without handles in the way'
						: 'Gizmo OFF. Click to show it again (vertices, edges and faces)'}
					onclick={() => meshGizmoEnabled.set(!$meshGizmoEnabled)}
					><Icon name="tool:gizmo" size={20} /></button
				>
				<div
					id="mesh-gizmo-space"
					class="tbx-seg"
					title="Gizmo orientation: Local aligns to what is selected (for a face, Z = its normal; for an edge, X runs along it). Scale handles always orient local."
				>
					<button
						id="mesh-space-local"
						class="px-2 py-0.5 {$faceGizmoSpace === 'local' ? 'bg-accent-fill text-on-accent' : 'bg-surface-2 hover:bg-surface-hover'}"
						disabled={!$meshGizmoEnabled}
						onclick={() => faceGizmoSpace.set('local')}>Local</button
					>
					<button
						id="mesh-space-world"
						class="px-2 py-0.5 {$faceGizmoSpace === 'world' ? 'bg-accent-fill text-on-accent' : 'bg-surface-2 hover:bg-surface-hover'}"
						disabled={!$meshGizmoEnabled}
						onclick={() => faceGizmoSpace.set('world')}>World</button
					>
				</div>
			</div>
			<!-- SNAP: the APP-WIDE grid snap, not a mesh-only twin. snapping.js
			     writes the step onto the shared TControls instance and the element
			     gizmo attaches its proxy to that same instance, so these drags have
			     always obeyed this setting — it was just unreachable from here
			     (Configure Scene ▸ Snapping was the only place). Same stores, so
			     changing it here changes it for object drags too, which the note
			     line says out loud. -->
			<div class="tbx-row" id="mesh-snap-row">
				<label
					class="flex items-center gap-1"
					title="Snap gizmo drags to a grid: vertices, edges, faces AND whole objects, the one app-wide setting"
				>
					<input
						id="mesh-snap-enabled"
						class="tbx-check"
						type="checkbox"
						checked={$snapEnabled}
						onchange={(e) => snapEnabled.set(e.currentTarget.checked)}
					/>
					grid snap
				</label>
				<DragRow
					id="mesh-snap-translate"
					label="step"
					value={$snapSettings.translate}
					step={0.005}
					snap={0.1}
					decimals={2}
					min={0.01}
					disabled={!$snapEnabled}
					title="Translate drags land on multiples of this (world units)"
					onchange={(v) => snapSettings.update((s) => ({ ...s, translate: v || s.translate }))}
				/>
				<DragRow
					id="mesh-snap-rotate"
					label="angle"
					value={$snapSettings.rotateDeg}
					step={0.2}
					snap={5}
					decimals={1}
					min={0.1}
					disabled={!$snapEnabled}
					title="Rotate drags land on multiples of this (degrees)"
					onchange={(v) => snapSettings.update((s) => ({ ...s, rotateDeg: v || s.rotateDeg }))}
				/>
			</div>
			<div id="mesh-snap-note" class="tbx-row text-[10px] italic text-text-muted">
				App-wide: the same setting as Configure Scene ▸ Snapping.
			</div>
			<!-- PIVOT: where the gizmo sits, and what rotate/scale turn around. Without
			     one the answer is "the middle of what you picked", which is the right
			     default and no help at all for rotating a face about a corner or scaling
			     a row of vertices toward one end. Placed per object and REMEMBERED
			     (local pref) — re-placing it on every re-entry would make it a gesture
			     rather than a setting. COMMANDS, so they read as words. -->
			<span class="tbx-label">Pivot</span>
			<div class="tbx-row" id="mesh-pivot-row">
				<button
					id="mesh-pivot-set"
					class="tbx-cmd"
					title="Put the pivot at the centre of what is selected right now"
					onclick={() => setMeshPivotFromSelection(mode)}>Set here</button
				>
				<button
					id="mesh-pivot-pick"
					class="tbx-cmd {$meshPivotPicking ? 'tbx-on bg-accent-fill text-on-accent' : ''}"
					aria-pressed={$meshPivotPicking}
					title="Click a point on the mesh to place the pivot (a nearby vertex wins; Esc cancels)"
					onclick={() => ($meshPivotPicking ? cancelMeshPivotPick() : startMeshPivotPick())}
					>{$meshPivotPicking ? 'Picking…' : 'Pick…'}</button
				>
				<button
					id="mesh-pivot-move"
					class="tbx-cmd {$meshPivotMoving ? 'tbx-on bg-accent-fill text-on-accent' : ''}"
					aria-pressed={$meshPivotMoving}
					title="Drag the transform gizmo to place the pivot: the mesh does not move (Esc leaves)"
					onclick={() => toggleMeshPivotMove()}>{$meshPivotMoving ? 'Moving…' : 'Move'}</button
				>
				<button
					id="mesh-pivot-clear"
					class="tbx-cmd tbx-danger"
					disabled={!pivotSet}
					title="Back to the selection's own centre"
					onclick={() => clearMeshPivot(editedUuid)}>Clear</button
				>
			</div>
			<div id="mesh-pivot-state" class="tbx-row text-[11px] text-text-muted">
				{$meshPivotMoving
					? 'Drag the gizmo to place the pivot. The mesh stays put.'
					: pivotSet
						? 'Rotate and scale turn about the placed pivot.'
						: 'Rotate and scale turn about the selection centre.'}
			</div>
		</ToolboxSection>

		<!-- WHOLE-MESH work below. None of it depends on which element mode is open,
		     so it is offered in all three (it used to be faces-only, which meant
		     leaving edge mode to recalculate normals). Collapsed by default so the
		     tools stay the first thing in the window. -->
		<ToolboxSection key="cleanup" label="Cleanup" id="mesh-sec-cleanup">
			{#each CLEANUP_CMDS as c (c.id)}
				<button
					id={`mesh-fix-${c.id}`}
					class="tbx-btn {wholeMeshReady ? '' : 'tbx-disabled'}"
					class:tbx-flash={flashOp === c.id}
					onanimationend={() => (flashOp = '')}
					aria-label={c.label}
					title={`${c.label}: ${c.desc}`}
					onclick={() => runWholeMesh(() => runSelectCmd(c))}
					><Icon name={'tool:' + c.icon} size={20} /></button
				>
			{/each}
			<button
				id="mesh-shading"
				class="tbx-btn {wholeMeshReady ? '' : 'tbx-disabled'}"
				aria-label="Smooth shading"
				aria-pressed={faceEditNow()?.shadingMode() === 'smooth'}
				title={faceEditNow()?.shadingMode() === 'smooth'
					? 'Smooth shading. Click for flat'
					: 'Flat shading. Click for smooth'}
				onclick={() =>
					runWholeMesh(() => {
						faceEditNow()?.setShadingSmooth(faceEditNow()?.shadingMode() !== 'smooth');
						flash('shading');
					})}><Icon name="tool:shading" size={20} /></button
			>
			<!-- owner addition (5 Dec): Repair = weld + drop slivers + fix normals, one undo step -->
			<button
				id="mesh-repair"
				class="tbx-cmd {wholeMeshReady ? '' : 'tbx-disabled'}"
				title="Repair: weld vertices closer than the merge distance, remove zero-area slivers, turn faces outward"
				onclick={() => runWholeMesh(() => faceEditNow()?.repairMeshNow($mergeDistance))}>repair</button
			>
			{#if $meshHealthLine}
				<div id="mesh-health" class="tbx-row text-xs {$meshHealthFacts?.clean ? 'text-text-2' : 'text-warn-text'}" role="status">
					{$meshHealthLine}
				</div>
			{/if}
						<!-- the merge threshold sits with its own button now -->
			<div class="tbx-row text-xs text-text-2">
				<DragRow
					id="mesh-merge-dist"
					label="merge dist"
					value={$mergeDistance}
					unit="length"
					step={0.0005}
					snap={0.01}
					decimals={4}
					min={0.0001}
					max={1}
					title="Vertices closer than this merge into one"
					onchange={(v) => mergeDistance.set(v)}
				/>
			</div>
		</ToolboxSection>

		<ToolboxSection key="symmetry" label="Symmetry" id="mesh-sec-symmetry">
			<div id="mesh-symmetrize" class="tbx-row text-xs text-text-2">
				<span title="Keep one half and replace the other with its mirror image, across an object-local axis through the origin">mirror</span>
				<div class="tbx-seg">
					{#each ['x', 'y', 'z'] as a (a)}
						<button
							id={`mesh-sym-${a}`}
							class="px-2 py-0.5 {$symAxis === a ? 'bg-accent-fill text-on-accent' : 'bg-surface-2 hover:bg-surface-hover'}"
							title={`Mirror across the ${a.toUpperCase()} plane`}
							onclick={() => symAxis.set(/** @type {'x'|'y'|'z'} */ (a))}>{a.toUpperCase()}</button
						>
					{/each}
				</div>
				<button
					id="mesh-sym-side"
					class="tbx-cmd"
					title="Which half to KEEP: the other one is replaced by its mirror"
					onclick={() => symKeep.set(-$symKeep)}>{$symKeep > 0 ? 'keep +' : 'keep -'}</button
				>
				<button
					id="mesh-sym-apply"
					class="tbx-primary"
					onclick={() =>
						runWholeMesh(() => {
							if (faceEditNow()?.symmetrizeMesh($symAxis, $symKeep)) flash('symmetrize');
						})}>Symmetrize</button
				>
			</div>
			<!-- 37 R11: LIVE symmetry — every edit mirrored, vertex drags move their twin -->
			<label
				class="tbx-row flex items-center gap-1 text-xs text-text-2"
				title="While on, every edit is mirrored across the axis above, from the side you edited, and dragging a vertex moves its mirror twin with it. Symmetrize first if the mesh is not symmetric yet."
			>
				<input
					id="mesh-sym-live"
					class="tbx-check"
					type="checkbox"
					checked={$liveSymmetry}
					onchange={(e) => {
						liveSymmetry.set(e.currentTarget.checked);
						if (e.currentTarget.checked)
							showToast(
								'Live symmetry on: edits are mirrored across ' +
									$symAxis.toUpperCase() +
									'. Symmetrize first if the mesh is not symmetric yet.'
							);
					}}
				/>
				live symmetry
			</label>
		</ToolboxSection>

		<ToolboxSection key="display" label="Display" open={true} id="mesh-sec-display">
			<button
				id="mesh-wireframe-toggle"
				class="tbx-btn"
				aria-label="Wireframe overlay"
				aria-pressed={$meshEditWireframe}
				title="Show the edit wireframe overlay"
				onclick={() => meshEditWireframe.update((v) => !v)}><Icon name="tool:wireframe" size={20} /></button
			>
			<!-- the object outline is a postprocessing pass, so it paints OVER the
			     handles and highlights — off while editing unless you ask for it -->
			<button
				id="mesh-outline-toggle"
				class="tbx-btn"
				aria-label="Selection outline"
				aria-pressed={$meshEditOutline}
				title={$meshEditOutline
					? 'Selection outline ON: it draws over vertices and edges'
					: 'Selection outline OFF while editing (clearer handles)'}
				onclick={() => meshEditOutline.update((v) => !v)}
				><Icon name="tool:outline" size={20} /></button
			>
			<!-- quad structure by default; the diagonals are triangulation artifacts
			     the pick/dissolve tools deliberately refuse to touch -->
			<button
				id="mesh-triwire-toggle"
				class="tbx-btn"
				aria-label="Show triangulation"
				aria-pressed={$meshEditTriWire}
				title={$meshEditTriWire
					? 'Showing triangulation: every triangle edge, diagonals included'
					: 'Showing quads: the diagonals are hidden (they cannot be picked)'}
				onclick={() => meshEditTriWire.update((v) => !v)}
				><Icon name="tool:triangulation" size={20} /></button
			>
			<!-- D3: hotkeys on/off (the "?" cheat sheet lives in the window header) -->
			<button
				id="mesh-hotkeys-toggle"
				class="tbx-btn"
				aria-label="Toggle mesh-edit keyboard shortcuts"
				aria-pressed={$meshEditHotkeys}
				title={$meshEditHotkeys
					? 'Keyboard shortcuts ON: E/I/G/S/B/F/X, W (camera fly keys pause)'
					: 'Keyboard shortcuts OFF: W/A/S/D fly the camera again'}
				onclick={() => meshEditHotkeys.update((v) => !v)}><Icon name="keyboard" size={20} aria-hidden="true" /></button
			>
			{#if mode === 'vertices'}
				<!-- vertex HANDLE size is a display preference, not a tool -->
				<div class="tbx-row text-xs text-text-2">
					<label class="flex items-center gap-1" title="Vertex dot size: a multiplier over the size derived from the object, so it stays sane on a terrain and on a cube">
						dots
						<input
							id="mesh-handle-scale"
							type="range"
							min="0.2"
							max="3"
							step="0.1"
							class="w-20"
							bind:value={$vertexHandleScale}
						/>
						<span class="w-8 text-right tabular-nums">{$vertexHandleScale.toFixed(1)}x</span>
					</label>
					<button
						id="mesh-handle-adaptive"
						class="tbx-cmd"
						aria-pressed={$vertexHandleAdaptive}
						title={$vertexHandleAdaptive
							? 'Adaptive: the dots keep a constant SCREEN size as you zoom (what modelling tools do). Click for a fixed world size.'
							: 'Fixed world size: the dots grow as you zoom in and shrink away as you zoom out. Click for adaptive.'}
						onclick={() => vertexHandleAdaptive.set(!$vertexHandleAdaptive)}
						>{$vertexHandleAdaptive ? 'adaptive' : 'fixed'}</button
					>
				</div>
			{/if}
		</ToolboxSection>

		{#if $colliderEditObject}
			<!-- CL-A A8: add compound pieces to the collider session. Forced open —
			     it only exists while a collider session is running. -->
			<ToolboxSection key="collider" label="Collider" forceOpen id="mesh-sec-collider">
				<button
					id="collider-add-box"
					class="tbx-btn"
					aria-label="Add a box piece"
					title="Merge a box into the collider as a new convex piece"
					onclick={() => addColliderPiece('box')}><Icon name="box" size={20} aria-hidden="true" /></button
				>
				<button
					id="collider-add-sphere"
					class="tbx-btn"
					aria-label="Add a sphere piece"
					title="Merge a sphere into the collider as a new convex piece"
					onclick={() => addColliderPiece('sphere')}><Icon name="circle" size={20} aria-hidden="true" /></button
				>
			</ToolboxSection>
		{/if}


		{#snippet status()}
			{#if mode === 'edges'}
				<span id="edge-sel-count">{$edgeEditSelected.length} edge{$edgeEditSelected.length === 1 ? '' : 's'}</span>
			{:else if mode === 'faces'}
				<!-- E10: Multi button retired — ctrl-click always adds; live counts here -->
				<span id="mesh-sel-counts" title={keyLabel('Selected faces · triangles (Ctrl+click adds)')}>
					{selInfo.faces} face{selInfo.faces === 1 ? '' : 's'} · {selInfo.tris} tri{selInfo.tris === 1 ? '' : 's'}{#if selInfo.loops}<span
							class={selInfo.loops[0] === selInfo.loops[1] ? '' : 'text-ink-bad'}
							title="Boundary edges of the two selected pieces: Bridge needs them EQUAL"
						>
							· {selInfo.loops[0]} ↔ {selInfo.loops[1]} edges</span
						>{/if}
				</span>
			{:else}
				<span id="mesh-sel-count">{$vertexSelectionSize} sel</span>
			{/if}
			{#if $colliderEditObject}
				<span
					id="collider-shell-count"
					class="text-ink-good"
					title="Disconnected shells: each becomes one convex piece"
					>{shellCount} shell{shellCount === 1 ? '' : 's'}</span
				>
			{/if}
		{/snippet}
	</ToolboxWindow>

	<!-- The key bindings are a CHEAT SHEET, so they are their own movable window
	     rather than a popover glued under the ? button: you park it beside the
	     viewport and keep working while it stays visible. -->
	{#if showKeys}
		<ToolboxWindow
			id="mesh-keys-popover"
			key="meshKeysCheatsheet"
			title="Mesh edit keys"
			width={260}
			minW={200}
			defaultRect={{ left: 12, top: 320 }}
		>
			{#snippet actions()}
				<button
					id="mesh-keys-close"
					class="tbx-hbtn"
					aria-label="Close the key list"
					title="Close"
					onclick={() => (showKeys = false)}><Icon name="x" size={16} aria-hidden="true" /></button
				>
			{/snippet}
			<div class="tbx-row flex-col items-stretch gap-0 text-xs">
				{#each KEY_SECTIONS as section (section.id)}
					<div
						class="mt-1.5 mb-0.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider first:mt-0 {section.id ===
						mode
							? 'text-accent-text'
							: 'text-text-faint'}"
					>
						{section.title}
						{#if section.id === mode}<span class="rounded-sm bg-accent-fill px-1 text-[9px] text-on-accent"
								>active</span
							>{/if}
					</div>
					{#each section.rows as [keys, what] (keys)}
						<div class="flex items-baseline justify-between gap-3 py-0.5">
							<span class="shrink-0 font-mono text-accent-text" {@attach keyHint(keys)}></span>
							<span class="text-right text-text-2">{what}</span>
						</div>
					{/each}
				{/each}
			</div>
		</ToolboxWindow>
	{/if}
{/if}
