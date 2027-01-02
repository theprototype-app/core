// Roadmap 107 (connector round 3, owner report 27 Nov) — three more `show` actions, a lazy chunk showTool.js
// loads on their first call. They ride the PANEL kind's first-use answer (Always / This time / No): one
// question covers "your panels and what is selected in them", where three new kinds would be three more
// prompts (the same report asks for fewer). Every one leaves the person a line with Back and pushes its undo.
//
//   reveal  {path | id, state?: 'open'}  a Library file or folder in the Explorer: the tree expanded down to
//           it (explorer.expandExplorerTo), the folder that holds it on screen, its card selected and scrolled
//           to (explorer.revealItem, the Explorer's own Reveal; a folder id reveals the folder). state 'open'
//           walks INTO a folder instead (activeFolder). Only the Explorer's public seams, no component state.
//   select  {uuids, mode: set | add | remove | clear}  the person's selection, and NOTHING moves the camera
//           (show camera {select} is the one that flies). Clear lands the Inspector on the scene's settings and
//           the Flow editor on the scene flow (the Flow editor follows the selection by itself).
//   flow    {object | node, select?}  the Flow editor on the scene flow (nothing / "scene"), an object's flow
//           (object: uuid) or the flow holding a node, with that node selected and framed (node: id). The
//           Flow editor's scope FOLLOWS the selection (H1), so by default the owner is selected the way the
//           Code tab's "Bound nodes" does it (codeWorkspace.goToNode); select: false sets the scope alone,
//           which holds until the person's selection changes.

import { endPlayWords } from '../keyLabel.js';
import { get } from 'svelte/store';
import { objectsGroup, selectedObjects, isLocked } from '../../stores/sceneStore';
import { inspectorClose, inspectorKind, specatorMode, anyModalOpen } from '../../stores/appStore';
import { resolveRef, pathOfFolder, pathOfItem } from './filesCore.js';

/**
 * @typedef {{by: string, fail: (msg: string, extra?: any) => any, line: (text: string) => void,
 *   push: (label: string, undo: () => Promise<string> | string) => void, openPanel: (id: string) => Promise<any>,
 *   isOpen: (id: string) => Promise<boolean>, inVR: () => boolean, nameOf: (uuid: string) => string}} ShowCtx
 */

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** open a panel the action needs, and the undo half that closes it again @param {string} id @param {ShowCtx} ctx */
async function ensurePanel(id, ctx) {
	const was = await ctx.isOpen(id);
	await ctx.openPanel(id); // opens it, or brings an open one forward (focusWindow): the person should SEE the answer
	return was;
}

// ---------------------------------------------------------------- reveal

/** @param {any} args @param {ShowCtx} ctx */
async function revealAction(args, ctx) {
	const ex = await import('../explorer');
	await ex.loadExplorer();
	const folders = /** @type {any[]} */ (get(ex.explorerFolders));
	const items = /** @type {any[]} */ (get(ex.explorerItems));
	if (!args.path && !args.id) return ctx.fail('reveal: path (a Library file "Sounds/boom.ogg" or folder "Sounds/") or id');
	const r = resolveRef({ path: args.path, id: args.id }, folders, items);
	if (r.type === 'none') return ctx.fail(r.missing?.length ? 'no folder "' + r.missing.join('/') + '" in the Library (files {action: "list"})' : 'no file or folder "' + (r.name ?? args.path ?? args.id) + '" in the Library (files {action: "list"} shows what is there)');
	// 113 row 5: open: true (the words agents use) = state "open": the Explorer goes INTO the folder
	const open = String(args.state ?? '') === 'open' || args.open === true || args.open === 'true';
	const root = r.type === 'folder' && r.id === null;
	/** 113 row 5: one file in the opened folder to select there (a name or a path inside it) */
	const pick = open && r.type === 'folder' && args.select ? String(args.select).split('/').pop() : '';
	const inside = pick && r.type === 'folder' ? items.find((i) => (i.folderId ?? null) === (root ? null : r.id) && String(i.name).toLowerCase() === pick.toLowerCase()) : null;
	if (pick && !inside) return ctx.fail('no file "' + pick + '" in that folder (files {action: "list", path} shows what is there)');
	const folder = r.type === 'folder' && !root ? folders.find((f) => f.id === r.id) : null;
	const prevFolder = get(ex.activeFolder);
	const wasOpen = await ensurePanel('explorer', ctx);
	/** the folder the grid should land on, and the card to select there (null = none) */
	let lands = /** @type {string | null} */ (null);
	let card = /** @type {string | null} */ (null);
	if (root) ex.activeFolder.set(null);
	if (inside) {
		card = inside.id;
		if (!root) {
			lands = folder.id;
			ex.expandExplorerTo(folder.id);
			ex.activeFolder.set(folder.id);
		}
		ex.revealItem(inside.id);
	} else if (root) {
		/* the Library root: nothing to select */
	} else if (r.type === 'file') {
		lands = r.item.folderId ?? null;
		card = r.item.id;
		ex.expandExplorerTo(lands);
		ex.revealItem(r.item.id);
	} else if (open) {
		lands = folder.id;
		ex.expandExplorerTo(folder.id);
		ex.activeFolder.set(folder.id);
	} else {
		lands = folder.parentId ?? null;
		card = folder.id;
		ex.expandExplorerTo(lands);
		ex.revealItem(folder.id);
	}
	// the Explorer acts on the next frames (and may be mounting): watch for the card, a few seconds at most
	/** @returns {{at: boolean, shown: boolean, selected: boolean}} */
	const look = () => {
		const el = card && typeof document !== 'undefined' ? document.querySelector('[data-card-id="' + card + '"]') : null;
		return { at: (get(ex.activeFolder) ?? null) === lands, shown: !!el, selected: !!el && /\bborder-accent\b/.test(String(el.className)) };
	};
	let seen = look();
	for (let i = 0; i < 40 && !(seen.at && (!card || seen.selected)); i++) {
		await sleep(75);
		seen = look();
	}
	const path = root ? '/' : r.type === 'file' ? pathOfItem(r.item, folders) : pathOfFolder(String(r.id), folders) + '/';
	ctx.push('showed ' + path + ' in the Explorer', async () => {
		ex.activeFolder.set(prevFolder ?? null);
		if (!wasOpen) {
			const { closeDockView } = await import('../dockMenu');
			closeDockView('explorer');
		}
		return 'put the Explorer back';
	});
	const what = root ? 'the Library' : '"' + (r.type === 'file' ? r.item.name : folder?.name) + '"';
	ctx.line(ctx.by + (open || root ? ' opened ' + what + ' in the Explorer' : ' showed you ' + what + ' in the Explorer'));
	return {
		revealed: r.type,
		path,
		...(open || root ? { opened: true } : { selected: seen.selected }),
		...(inside ? { selected: seen.selected, file: inside.name } : {}),
		inFolder: lands ? pathOfFolder(lands, folders) + '/' : '/',
		// 113 row 5: what the person sees there now (the first 30 names), so "show me what is in it" is one call
		...((open || root) && r.type === 'folder' ? { shows: listed(folders, items, lands) } : {}),
		...(!seen.at ? { note: 'The Explorer is still opening: it lands there as soon as it is up (screenshot to check).' } : {}),
		...(ctx.inVR() ? { note: 'The person is in a headset: they see it when they take it off.' } : {})
	};
}

/** the folder's subfolders and files, by name, at most 30 @param {any[]} folders @param {any[]} items @param {string | null} at */
function listed(folders, items, at) {
	const names = [...folders.filter((f) => (f.parentId ?? null) === at).map((f) => f.name + '/'), ...items.filter((i) => (i.folderId ?? null) === at).map((i) => i.name)];
	return names.length > 30 ? [...names.slice(0, 30), '… ' + (names.length - 30) + ' more'] : names;
}

// ---------------------------------------------------------------- select

const MODES = ['set', 'add', 'remove', 'clear'];

/** @param {any} args @param {ShowCtx} ctx */
async function selectAction(args, ctx) {
	if (get(isLocked) === true) return ctx.fail('the person is playing (Play mode): ask them to ' + endPlayWords() + ' first', { refused: true });
	const mode = String(args.mode ?? (args.uuids === undefined && args.frame === undefined ? '' : 'set'));
	if (!MODES.includes(mode)) return ctx.fail('select: mode set | add | remove | clear (with uuids: the objects, list_scene gives them)');
	const raw = args.uuids ?? args.frame;
	const want = (Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : []).map(String).filter(Boolean);
	if (mode !== 'clear' && !want.length) return ctx.fail('select: uuids, the objects to ' + (mode === 'remove' ? 'take out of' : mode === 'add' ? 'add to' : 'select as') + ' the selection');
	/** @type {any} */
	const group = get(objectsGroup);
	const missing = want.filter((u) => !group?.getObjectByProperty('uuid', u));
	if (missing.length) return ctx.fail(missing.length + ' of those uuids are not in the scene (list_scene gives real ones)', { missing: missing.slice(0, 10) });
	const prev = /** @type {string[]} */ ([...(get(selectedObjects) ?? [])]);
	const prevHeld = (await import('../lockHeld')).heldOf(prev);
	const prevKind = get(inspectorKind);
	const oa = await import('../objectActions');
	const { activeGraphId } = await import('../../stores/flowStore');
	const next = mode === 'set' ? want : mode === 'add' ? [...prev, ...want.filter((u) => !prev.includes(u))] : mode === 'remove' ? prev.filter((u) => !want.includes(u)) : [];
	if (next.length) oa.applySelectionSet(next, false);
	else {
		oa.deselectObject();
		// the owner's rule (107): a cleared selection shows the SCENE in an open Inspector, never the last object
		if (!get(inspectorClose) && get(inspectorKind) === 'selection') inspectorKind.set('scene');
	}
	const now = /** @type {string[]} */ ([...(get(selectedObjects) ?? [])]);
	const held = next.filter((u) => !now.includes(u));
	ctx.push(mode === 'clear' ? 'cleared the selection' : 'changed the selection', () => {
		if (prev.length) oa.applySelectionSet(prev, false, prevHeld);
		else oa.deselectObject();
		if (get(inspectorKind) !== prevKind && !get(inspectorClose)) inspectorKind.set(prevKind);
		return 'put the selection back';
	});
	const say = now.length === 1 ? ctx.nameOf(now[0]) : now.length + ' objects';
	ctx.line(ctx.by + (now.length ? ' selected ' + say : ' cleared your selection'));
	return {
		selected: now,
		count: now.length,
		...(held.length ? { notSelected: held, why: 'someone else holds ' + (held.length === 1 ? 'it' : 'them') + ' (a peer is editing)' } : {}),
		inspector: get(inspectorClose) ? 'closed' : get(inspectorKind),
		flow: get(activeGraphId),
		camera: 'unchanged'
	};
}

// ---------------------------------------------------------------- flow

/** @param {any} args @param {ShowCtx} ctx */
async function flowAction(args, ctx) {
	const fs = await import('../../stores/flowStore');
	const SCENE = fs.SCENE_GRAPH;
	/** @type {string} */
	let graph = SCENE;
	/** @type {string | null} */
	let node = null;
	if (args.node) {
		const hit = /** @type {any} */ (fs.findNodeAnyGraph((/** @type {any} */ n) => n.id === String(args.node)));
		if (!hit?.node) return ctx.fail('no flow node "' + String(args.node) + '" (list_scene {flow: uuid | "scene"} lists them)');
		graph = hit.graphId;
		node = hit.node.id;
		if (args.object && String(args.object) !== graph && !(String(args.object) === 'scene' && graph === SCENE)) return ctx.fail('node "' + node + '" is in ' + (graph === SCENE ? 'the scene flow' : 'the flow of ' + ctx.nameOf(graph)) + ', not that object\'s');
	} else if (args.object && String(args.object) !== 'scene') {
		graph = String(args.object);
		/** @type {any} */
		const group = get(objectsGroup);
		if (!group?.getObjectByProperty('uuid', graph)) return ctx.fail('"' + graph + '" is not an object in the scene (list_scene gives uuids; object: "scene" or nothing = the scene flow)');
	}
	const prevSel = /** @type {string[]} */ ([...(get(selectedObjects) ?? [])]);
	const { heldOf, heldByOther } = await import('../lockHeld');
	const prevHeld = heldOf(prevSel);
	const prevGraph = get(fs.activeGraphId);
	const oa = await import('../objectActions');
	const select = args.select !== false;
	const wasOpen = await ensurePanel('flow', ctx);
	if (select) {
		// the Flow editor's scope follows the selection: select the owner (or nothing, for the scene flow) the way
		// the Code tab's Bound nodes does — a held object is VIEWED (its flow shows view-only)
		if (graph === SCENE) oa.deselectObject();
		else {
			if (heldByOther(graph)) oa.selectObject(graph);
			else oa.applySelectionSet([graph], false);
		}
	}
	fs.setActiveGraph(graph);
	if (node) {
		const { flowFocus } = await import('../../stores/appStore');
		// the Flow editor consumes it (enters the node's group, selects and frames it); a closed editor on mount
		await sleep(30);
		flowFocus.set(node);
	}
	const graphDoc = /** @type {any} */ (get(fs.flowGraphs))[graph];
	ctx.push('showed a flow', async () => {
		if (select) {
			if (prevSel.length) oa.applySelectionSet(prevSel, false, prevHeld);
			else oa.deselectObject();
		}
		fs.setActiveGraph(prevGraph);
		if (!wasOpen) {
			const { closeDockView } = await import('../dockMenu');
			closeDockView('flow');
		}
		return 'put the Flow editor back';
	});
	const label = graph === SCENE ? 'the scene flow' : 'the flow of ' + ctx.nameOf(graph);
	ctx.line(ctx.by + ' showed you ' + (node ? 'a node in ' : '') + label);
	return {
		flow: graph === SCENE ? 'scene' : graph,
		name: graph === SCENE ? 'Scene' : ctx.nameOf(graph).replace(/"/g, ''),
		nodes: (graphDoc?.nodes ?? []).length,
		...(node ? { node, selectedNode: true } : {}),
		...(graph !== SCENE && !graphDoc ? { empty: true, note: 'That object has no flow yet: the person sees "Create flow" (create_flow_nodes adds one).' } : {}),
		selection: select ? (graph === SCENE ? 'cleared (the scene flow shows with nothing selected)' : 'the object') : 'unchanged: the flow shows until the person selects something else',
		panel: 'Flow editor'
	};
}

// ---------------------------------------------------------------- preview (107b F1)
// "Show me the brick texture." "Next one... next... back." The file Preview window on a named Library file, and its
// own arrows. Both go through the WINDOW's own paths (fileWindows.requestPreview -> its show / step), so the walk is
// the Explorer's folder in the Explorer's order, it clamps at the ends, and an unsaved image edit is never left. The
// Explorer lands in the file's folder first (revealItem's rule), so the next / previous the person presses and the
// one asked for here walk the same folder. Never pins the Preview (show panel Preview does: it is the dock tab).

/** @param {any} win @returns {string} what the window shows, as the walk names it */
const walkIdOf = (win) => String(win?.itemId || win?.folderId || '');

/** wait until window `id` shows `want` (an item or folder id), a few seconds at most @param {any} fw @param {number} id @param {string} want */
async function previewSettled(fw, id, want) {
	for (let i = 0; i < 40; i++) {
		const w = /** @type {any[]} */ (get(fw.previewWindows)).find((x) => x.id === id);
		if (w && walkIdOf(w) === want) return w;
		await sleep(75);
	}
	return null;
}

/** @param {any} args @param {ShowCtx} ctx */
async function previewAction(args, ctx) {
	const [ex, fw, fp, ies] = await Promise.all([import('../explorer'), import('../fileWindows'), import('../filePreview'), import('../image/imageEditorState')]);
	await ex.loadExplorer();
	const state = String(args.state ?? '');
	const delta = state === 'next' ? 1 : state === 'previous' ? -1 : 0;
	if (state && !delta && state !== 'open') return ctx.fail('preview: path or id (a Library file or folder), or state "next" / "previous" to walk its folder');
	const list = /** @type {any[]} */ (get(fw.previewWindows));
	let win = list[list.length - 1] ?? null;
	if (win?.mode === 'edit' && get(ies.imageEditorDirty)) return ctx.fail('an image in the person\'s Preview has unsaved edits: ask them to save or leave the image editor first', { refused: true });
	const folders = /** @type {any[]} */ (get(ex.explorerFolders));
	const items = /** @type {any[]} */ (get(ex.explorerItems));
	const prevFolder = get(ex.activeFolder);
	const before = win ? { ...win } : null;
	/** @type {any} */
	let entry = null;
	if (delta) {
		if (!win || !walkIdOf(win)) return ctx.fail('the Preview shows no file yet: show {action: "preview", preview: {path}} first');
		const sib = get(fp.previewSiblings);
		entry = (win.mode === 'edit' ? fp.stepImage : fp.stepPreview)(sib.entries, walkIdOf(win), delta);
		if (!entry) {
			const pos = fp.previewPosition(sib.entries, walkIdOf(win));
			return { previewing: win.name || win.title, moved: false, at: pos.at + ' / ' + pos.of, note: 'It is already the ' + (delta > 0 ? 'last' : 'first') + ' file of the folder (the walk stops at the ends).' };
		}
		fw.requestPreview(win.id, { delta });
	} else {
		if (!args.path && !args.id) return ctx.fail('preview: path (a Library file "Textures/brick.png" or folder "Textures/") or id, or state "next" / "previous"');
		const r = resolveRef({ path: args.path, id: args.id }, folders, items);
		if (r.type === 'none') return ctx.fail(r.missing?.length ? 'no folder "' + r.missing.join('/') + '" in the Library (files {action: "list"})' : 'no file or folder "' + (r.name ?? args.path ?? args.id) + '" in the Library (files {action: "list"} shows what is there)');
		if (r.type === 'folder' && r.id === null) return ctx.fail('preview: a file or a folder, not the Library root (reveal shows the root in the Explorer)');
		const folder = r.type === 'folder' ? folders.find((f) => f.id === r.id) : null;
		const want = r.type === 'file' ? String(r.item.id) : String(r.id);
		const home = r.type === 'file' ? r.item.folderId ?? null : folder?.parentId ?? null;
		// the Explorer goes to the folder that holds it, so the arrows walk that folder in the Explorer's own order
		if ((prevFolder ?? null) !== home) ex.activeFolder.set(home);
		let sib = get(fp.previewSiblings);
		for (let i = 0; i < 27 && (sib.folderId ?? null) !== home; i++) {
			await sleep(75);
			sib = get(fp.previewSiblings);
		}
		entry = sib.entries.find((/** @type {any} */ e) => fp.previewIdOf(e) === want) ?? (r.type === 'file' ? { kind: 'item', item: r.item } : { kind: 'folder', folder });
		const face = fp.previewFaceOf(entry);
		if (!face) {
			if ((prevFolder ?? null) !== home) ex.activeFolder.set(prevFolder ?? null);
			const item = entry.item ?? {};
			const why = item.kind === 'scene' || /\.tpscene$/i.test(String(item.name)) ? 'a scene has no preview: scene {action: "open"} opens it' : item.remoteItem ? 'its bytes are not on this device yet' : 'the Preview shows images, sounds, videos, 3D models, text, clips and folders';
			return ctx.fail('"' + (item.name ?? args.path) + '" cannot be previewed: ' + why);
		}
		if (!win) {
			// a window of its own, not the pinned dock tab: it takes the request as it mounts
			fw.openFilePreview({ title: 'Preview', kind: /** @type {any} */ ('empty'), url: '' });
			const now = /** @type {any[]} */ (get(fw.previewWindows));
			win = now[now.length - 1] ?? null;
			if (!win) return ctx.fail('the Preview could not open here');
		} else fw.previewRaise.update((n) => n + 1);
		fw.requestPreview(win.id, { entry });
	}
	const want = fp.previewIdOf(entry);
	const shown = await previewSettled(fw, win.id, want);
	const sib = get(fp.previewSiblings);
	const pos = shown?.mode === 'edit' ? { at: fp.imageWalk(sib.entries).findIndex((e) => fp.previewIdOf(e) === want) + 1, of: fp.imageWalk(sib.entries).length } : fp.previewPosition(sib.entries, want);
	const name = String(entry.kind === 'folder' ? entry.folder?.name : entry.item?.name);
	const winId = win.id;
	ctx.push('previewed "' + name + '"', async () => {
		const w = /** @type {any[]} */ (get(fw.previewWindows)).find((x) => x.id === winId);
		if (!before) {
			if (w) await fw.closePreviewGuarded(winId);
		} else if (w) {
			const back = before.folderId ? folders.find((f) => f.id === before.folderId) : before.itemId ? /** @type {any[]} */ (get(ex.explorerItems)).find((i) => i.id === before.itemId) : null;
			if (back) fw.requestPreview(winId, { entry: before.folderId ? { kind: 'folder', folder: back } : { kind: 'item', item: back } });
			else fw.setPreviewWindow(winId, { ...before, url: before.kind === 'image' ? '' : before.url });
		}
		if (!delta) ex.activeFolder.set(prevFolder ?? null);
		return 'put the Preview back';
	});
	ctx.line(ctx.by + ' showed you "' + name + '" in the Preview');
	const inFolder = sib.folderId && typeof sib.folderId === 'string' && !sib.folderId.includes(':') ? pathOfFolder(sib.folderId, folders) + '/' : '/';
	return {
		previewing: name,
		kind: fp.previewFaceOf(entry),
		...(entry.kind === 'item' && entry.item?.id ? { path: pathOfItem(entry.item, folders) } : {}),
		...(pos.at ? { at: pos.at + ' / ' + pos.of, folder: inFolder } : {}),
		...(!shown ? { note: 'The Preview is still opening: it shows the file as soon as it is up (screenshot to check).' } : {}),
		...(ctx.inVR() ? { note: 'The person is in a headset: they see it when they take it off.' } : {}),
		panel: 'Preview'
	};
}

/**
 * @param {string} action @param {any} args @param {ShowCtx} ctx
 */
export async function showMore(action, args, ctx) {
	if (action === 'reveal') return revealAction(args, ctx);
	if (action === 'select') return selectAction(args, ctx);
	if (action === 'flow') return flowAction(args, ctx);
	if (action === 'preview') return previewAction(args, ctx);
	return ctx.fail('action: reveal, select, flow or preview');
}

// ---------------------------------------------------------------- 102b: publish (prepare only)
//
// AI tier "prepare only, the person presses" (claude:9 1 Dec, canonical cloud #563): an app may run the publish check
// and type into the Publish form, and that is all. Publishing and Unpublishing are the person's presses in the tab:
// no tool reaches the plugin's publish or unpublish, the generic show {panel: "Publish"} stays on the deny-list, and
// visibility, licence and contest entry are never filled. No question: nothing leaves the device and the form says
// who filled it, so the person's Publish press is the consent.

/** what the answer says every time */
export const PUBLISH_PREPARE_NOTE =
	"Publishing and Unpublishing are the person's presses in the Publish tab: you cannot do either. Tell them what to check, then let them press Publish.";

/**
 * Why a fill + open cannot happen now (a refusal), or null. showTool asks this BEFORE the panel kind's question, so
 * nobody is asked to allow a Publish form that would not open. @param {any} a @param {{fail: (msg: string, extra?: any) => any, inVR: () => boolean}} ctx
 */
export async function publishNotNow(a, ctx) {
	const state = String(a?.state ?? 'open');
	if (state !== 'open') return ctx.fail('publish: state check (read the publish check) or open (default: fill the form and open it)');
	const S = await import('../export/exportStores.js');
	if (!get(S.publishSlot)) return ctx.fail('this app has no publishing (the hosted app at theprototype.app has it): the person can Export instead', { refused: true, noPublish: true });
	if (get(isLocked) === true) return ctx.fail('the person is playing: the Publish form opens in Edit. Ask them to ' + endPlayWords() + ' first', { refused: true, playing: true });
	if (get(specatorMode)) return ctx.fail("the person is watching someone else's view: ask them to press Exit first", { refused: true });
	if (ctx.inVR()) return ctx.fail('the person is in a VR headset: the Publish form is on their screen, not in the headset', { refused: true, vr: true });
	if (get(anyModalOpen)) return ctx.fail("a dialog is open on the person's screen (Settings, Sessions, ...): ask them to close it first", { busy: true, retryAfter: 5 });
	const { isViewer } = await import('../objectPermissions.js');
	if (isViewer()) return ctx.fail('the person is view-only in this session: an editor publishes', { refused: true, role: 'viewer' });
	return null;
}

/**
 * show {action: 'publish'}: state 'check' reads the publish check (no question, nothing on screen changes); otherwise
 * title / summary / tags go into the Publish form and Publish / Export opens on the Publish tab.
 * @param {any} args @param {{by: string, fail: (msg: string, extra?: any) => any, line: (text: string) => void,
 *   push: (label: string, undo: () => Promise<string> | string) => void, inVR: () => boolean}} ctx
 */
export async function publishAction(args, ctx) {
	const a = args && typeof args === 'object' ? args : {};
	const state = String(a.state ?? 'open');
	const { publishCheckData } = await import('../export/publishCheckData.js');
	const check = async () => publishCheckData({ bundle: a.bundle === true });
	if (state === 'check') return { check: await check(), note: PUBLISH_PREPARE_NOTE };
	const no = await publishNotNow(a, ctx);
	if (no) return no;
	const S = await import('../export/exportStores.js');
	const ignored = ['visibility', 'license', 'licence', 'contest', 'publish', 'unpublish'].filter((k) => a[k] !== undefined);
	const fields = S.cleanPublishDraft(a);
	const filled = Object.keys(fields);
	const before = get(S.publishDraft);
	const wasOpen = get(S.publishExportOpen);
	const wasTab = get(S.publishExportTab);
	// 102b-publish-2: every app open stamps the draft (by, at), filled or not, so the plugin's form knows an app opened
	// it; the Publish tab's buttons wait PUBLISH_PRESS_HOLD_MS (core's guard and the plugin's own)
	const at = Date.now();
	S.publishDraft.set({ ...(before ?? {}), ...fields, by: ctx.by, at });
	S.publishPressHold.set(at + S.PUBLISH_PRESS_HOLD_MS);
	if (!wasOpen) (await import('../keyboardNav.js')).agentOpens(); // N2: no keyboard focus for a window the AI opens
	S.openPublishExport('publish');
	ctx.push('opened the Publish form', () => {
		S.publishDraft.set(before);
		S.publishPressHold.set(0);
		if (wasOpen) S.publishExportTab.set(wasTab);
		else S.publishExportOpen.set(false);
		return wasOpen ? 'put the Publish form back' : 'closed the Publish form';
	});
	ctx.line(ctx.by + (filled.length ? ' filled in the Publish form: you press Publish' : ' opened the Publish form: you press Publish'));
	return {
		opened: true,
		filled,
		...(filled.length ? { draft: fields } : {}),
		...(ignored.length ? { ignored, why: 'only title, summary and tags are yours to fill: the rest is the person\'s choice' } : {}),
		check: await check(),
		pressHoldMs: S.PUBLISH_PRESS_HOLD_MS,
		note: 'A field the person already typed in is kept. The Publish button waits a moment after you fill it, so no press lands on it by accident. ' + PUBLISH_PREPARE_NOTE
	};
}
