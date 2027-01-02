// Roadmap 108 U1 (lane 108-tree) — THE INTERFACE AS A READ-ONLY TREE, the live half. It rides the uiStateTool chunk
// (uiStateTool.js re-exports it: no lazy file of its own, the export manifest stays where it is). The rules are in
// uiTreeCore.js (pure); this module only finds the allowed panels' roots in the page, collects each element's facts
// and draws the show {point} ring.
//
//   readTree({panel?, since?})  panel = one panel in full (capped, `more: n`); none = every open panel in outline.
//                               since = a token from an earlier read of the same scope: only what changed.
//   pointAt({id})               a ring around one control for 2 s, in this tab only. The id must come from a read on
//                               this page (a made-up id is refused); no press, no focus change, no scroll — only an
//                               open panel that is not in front is brought forward.
//
// WHERE IT READS: only the roots below, one per panel of the registry (panelsCore.PANELS; nothing is added to it).
// Toasts (where every consent card lives), modals (Settings, Publish, Sign in) and the top bar are never under a root.
// Inside a root, a subtree is skipped whole when it is hidden, a dialog, a toast, or itself part of the refused set.
// NOTHING IS SENT: there is no peer argument and no message; the ring is a DOM overlay in this tab, outside the 3D
// canvas, so no recording, photo or export can hold it.

import { get } from 'svelte/store';
import {
	PANELS,
	PANEL_BY_ID,
	panelOf,
	blockedOf,
	BLOCK_REASONS,
} from './panelsCore.js';
import {
	shapeNode,
	modelRows,
	capNodes,
	outlineOf,
	diffNodes,
	refusedEl,
	ringRect,
	shownIn,
	panelOfId,
	TreeTokens,
	MAX_NODES,
	RING_MS,
	DATA_NOTE,
	READ_KIND
} from './uiTreeCore.js';

/** @typedef {import('./uiTreeCore.js').TreeNode} TreeNode @typedef {import('./uiTreeCore.js').RawEl} RawEl */

/** each panel's root elements in the page, first match wins (docked and floating are two elements of one panel) */
const ROOTS = /** @type {Record<string, string[]>} */ ({
	explorer: ['#explorer-window', '#explorer-list'],
	objects: ['#object-list'],
	inspector: ['#inspector[aria-label="Properties"]'],
	scene: ['#inspector-scene', '#inspector[aria-label="Configure Scene"]'],
	flow: ['#flow-window', '#flow-list'],
	animation: ['#animation-window', '#animation-dock'],
	timeline: ['#timeline-window', '#timeline-dock'],
	uv: ['#uv-window', '#uv-dock'],
	shader: ['#shader-window', '#shader-editor'],
	hud: ['#hud-window', '#hud-dock'],
	code: ['#code-ws-window', '#code-ws-dock'],
	profiler: ['#profiler-window', '#profiler-dock'],
	stats: ['#stats-window'],
	assets: ['#asset-browser-window'],
	preview: ['#image-preview-window'],
	debugger: ['#flow-debugger'],
	chat: ['#chat-window[data-tab="session"]'],
	assistant: ['#chat-window[data-tab="assistant"]']
});

/** subtrees never read inside a root: a dialog or card, a toast, the node canvas (its model rows stand in), a code
 * editor's text (files {read} reads code), a pop-up menu that is not the panel's */
const SKIP = [
	'dialog',
	'[role="dialog"]',
	'[role="alertdialog"]',
	'[data-toast]',
	'.toast',
	'.toasts-stack',
	'.tp-toast',
	'[data-consent]',
	'[data-tree-skip]',
	'.svelte-flow__viewport',
	'.svelte-flow__minimap',
	'.cm-scroller',
	'.monaco-editor',
	'[aria-hidden="true"]',
	'[inert]'
].join(',');

/** the elements that may become a node (everything else is only walked through) */
const CANDIDATE =
	'button,a,input,select,textarea,canvas,summary,h1,h2,h3,h4,h5,h6,li,[role],[contenteditable="true"],[contenteditable=""]';
/** an element inside one of these is content people wrote (rows, lines): rule 4 */
const LIST =
	'ul,ol,table,[role="list"],[role="tree"],[role="listbox"],[role="grid"],[role="log"],[role="treegrid"]';
/** what makes a list item a container, not a line */
const CONTROLS =
	'button,input,select,textarea,a[href],[role="button"],[role="tab"],[role="checkbox"],[role="menuitem"],[role="treeitem"],[role="option"]';

/**
 * M2 (claude:9 read, ai-window-wording): refused by ANCESTOR too, as the walk refuses a container's subtree: an element
 * inside a refused container (#connect-claude, the switch's label) or a skipped one is never resolved for the AI,
 * whatever its own id or text. @param {Element} el @param {Element | null} [root]
 */
function refusedHere(el, root = null) {
	if (el.closest(SKIP) || refusedEl(factsOf(el, false))) return true;
	for (let p = el.parentElement; p && p !== root; p = p.parentElement) if (p.id && refusedEl({ id: p.id })) return true;
	return false;
}

/** the most elements one panel's walk looks at (a runaway list never stalls the tab) */
const WALK_MAX = 4000;

const tokens = new TreeTokens();
/** id -> {el, panel} from the reads of this page, per panel (a new read of a panel replaces its ids) */
/** @type {Map<string, Map<string, {ref: WeakRef<Element> | null, find?: () => Element | null}>>} */
const issued = new Map();
/** the suites' view */
const debug = { reads: 0, points: 0, refused: 0, last: /** @type {any} */ (null) };

/** @param {string} id @returns {Element | null} the panel's root in this page */
function rootOf(id) {
	if (typeof document === 'undefined') return null;
	for (const sel of ROOTS[id] ?? []) {
		const el = document.querySelector(sel);
		if (el && el.isConnected) return el;
	}
	return null;
}

/** is this element drawn (not display:none / visibility:hidden, nor inside such) @param {Element} el */
function drawn(el) {
	const any = /** @type {any} */ (el);
	if (typeof any.checkVisibility === 'function')
		return any.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true });
	const cs = getComputedStyle(el);
	return cs.display !== 'none' && cs.visibility !== 'hidden';
}

/** @param {Element} el @param {string} attr @returns {boolean | 'mixed' | null} */
function aria(el, attr) {
	const v = el.getAttribute(attr);
	if (v === 'true') return true;
	if (v === 'false') return false;
	if (v === 'mixed') return 'mixed';
	return null;
}

/** the text of the elements an aria-labelledby names @param {Element} el */
function labelledBy(el) {
	const ids = String(el.getAttribute('aria-labelledby') ?? '')
		.split(/\s+/)
		.filter(Boolean);
	return ids.map((id) => el.ownerDocument.getElementById(id)?.textContent ?? '').join(' ');
}

/** one element's facts, for uiTreeCore.shapeNode @param {Element} el @param {boolean} inList @returns {RawEl} */
function factsOf(el, inList) {
	const any = /** @type {any} */ (el);
	const tag = el.tagName.toLowerCase();
	const type = tag === 'input' ? String(any.type ?? 'text').toLowerCase() : '';
	const editable =
		any.isContentEditable === true &&
		!(el.parentElement && /** @type {any} */ (el.parentElement).isContentEditable);
	/** @type {string | number | null} */
	let value = null;
	if (tag === 'select') value = any.selectedOptions?.[0]?.textContent ?? any.value ?? '';
	else if (
		tag === 'textarea' ||
		(tag === 'input' && !['checkbox', 'radio', 'button', 'submit', 'reset'].includes(type))
	)
		value = any.value ?? '';
	else if (el.getAttribute('aria-valuetext') || el.getAttribute('aria-valuenow'))
		value = el.getAttribute('aria-valuetext') || el.getAttribute('aria-valuenow');
	// a code editor's or rich text's own text is never read here: files {read} reads code
	if (editable || el.classList.contains('cm-content')) value = null;
	const checkable = tag === 'input' && (type === 'checkbox' || type === 'radio');
	return {
		tag,
		type,
		role: el.getAttribute('role') ?? undefined,
		id: el.id || undefined,
		ariaLabel:
			el.getAttribute('aria-label') ||
			(el.hasAttribute('aria-labelledby') ? labelledBy(el) : '') ||
			undefined,
		labelText: any.labels?.[0]?.textContent || undefined,
		title: el.getAttribute('title') || undefined,
		placeholder: el.getAttribute('placeholder') || undefined,
		text:
			tag === 'input' || tag === 'select' || tag === 'textarea' || editable
				? undefined
				: String(el.textContent ?? '').slice(0, 400),
		name: el.getAttribute('name') || undefined,
		autocomplete: el.getAttribute('autocomplete') || undefined,
		value,
		disabled: !!any.disabled || el.getAttribute('aria-disabled') === 'true',
		pressed: aria(el, 'aria-pressed'),
		expanded: aria(el, 'aria-expanded'),
		checked: checkable ? !!any.checked : aria(el, 'aria-checked'),
		selected: aria(el, 'aria-selected') ?? (tag === 'option' ? !!any.selected : null),
		href: tag === 'a' && el.hasAttribute('href'),
		editable: editable || el.classList.contains('cm-content'),
		secret: el.hasAttribute('data-secret') || undefined,
		data: inList || el.hasAttribute('data-tree-data') || undefined,
		level: /^h[1-6]$/.test(tag) ? Number(tag[1]) : undefined,
		hasControls: tag === 'li' ? !!el.querySelector(CONTROLS) : undefined
	};
}

/**
 * Walk one panel's root: every node in document order, the elements behind them (for show {point}), capped.
 * @param {string} panel @param {Element} root
 * @returns {{nodes: TreeNode[], els: Map<string, Element>, cut: boolean}}
 */
function walk(panel, root) {
	/** @type {TreeNode[]} */
	const nodes = [];
	const els = new Map();
	const seen = new Map();
	let looked = 0;
	let cut = false;
	const doc = root.ownerDocument;
	const tw = doc.createTreeWalker(root, 1 /* NodeFilter.SHOW_ELEMENT */, {
		acceptNode(n) {
			const el = /** @type {Element} */ (n);
			if (el === root) return 3; // FILTER_SKIP: walk inside the root itself
			if (el.matches(SKIP) || !drawn(el)) return 2; // FILTER_REJECT: the whole subtree
			// a container that is itself part of the refused set takes its subtree with it
			if (el.id && refusedEl({ id: el.id })) return 2;
			return el.matches(CANDIDATE) ? 1 : 3;
		}
	});
	for (let n = tw.nextNode(); n; n = tw.nextNode()) {
		if (++looked > WALK_MAX) {
			cut = true;
			break;
		}
		const el = /** @type {Element} */ (n);
		const list = el.parentElement?.closest(LIST);
		const node = shapeNode(factsOf(el, !!list && root.contains(list)), panel, seen);
		if (!node) continue;
		nodes.push(node);
		els.set(node.id, el);
	}
	return { nodes, els, cut };
}

/** the panel's own model rows, for the panels that draw their content (Flow, Shader editor, Timeline) @param {string} panel */
async function modelOf(panel) {
	try {
		if (panel === 'flow') {
			const { flowNodes } = await import('../../stores/flowStore.js');
			const list = /** @type {any[]} */ (get(flowNodes) ?? []);
			return {
				role: /** @type {const} */ ('node'),
				rows: list.map((n) => ({
					key: String(n.id),
					name: String(n.data?.label || ''),
					kind: String(n.type ?? ''),
					...(n.selected ? { state: ['selected'] } : {})
				})),
				find: (/** @type {Element} */ root, /** @type {string} */ key) =>
					root.querySelector('.svelte-flow__node[data-id="' + CSS.escape(key) + '"]')
			};
		}
		if (panel === 'shader') {
			const sg = await import('$lib/shaderGraph.js');
			const key = /** @type {string | null} */ (get(sg.activeShaderGraph));
			const doc = key ? sg.shaderGraphOf(key) : null;
			return {
				role: /** @type {const} */ ('node'),
				rows: (doc?.nodes ?? []).map((/** @type {any} */ n) => ({
					key: String(n.id),
					name: String(n.data?.label || ''),
					kind: String(n.type ?? '')
				})),
				find: (/** @type {Element} */ root, /** @type {string} */ key) =>
					root.querySelector('.svelte-flow__node[data-id="' + CSS.escape(key) + '"]')
			};
		}
		if (panel === 'timeline') {
			const { activeSequence, sequenceOf } = await import('$lib/sequences.js');
			const id = /** @type {string | null} */ (get(activeSequence));
			const s = /** @type {any} */ (id ? sequenceOf(id) : null);
			return {
				role: /** @type {const} */ ('track'),
				rows: (s?.tracks ?? []).map((/** @type {any} */ t) => ({
					key: String(t.id),
					name: String(t.name || ''),
					kind: String(t.kind ?? ''),
					...(t.muted ? { state: ['muted'] } : {})
				})),
				find: (/** @type {Element} */ root, /** @type {string} */ key) =>
					root.querySelector('[data-track-head="' + CSS.escape(key) + '"]')
			};
		}
	} catch {}
	return null;
}

/**
 * One panel's nodes, read now, and the ids issued for show {point}.
 * @param {string} panel @returns {Promise<{nodes: TreeNode[], cut: boolean} | null>} null = not on this page
 */
async function readPanelNodes(panel) {
	const root = rootOf(panel);
	if (!root) return null;
	const { nodes, els, cut } = walk(panel, root);
	/** @type {Map<string, {ref: WeakRef<Element> | null, find?: () => Element | null}>} */
	const ids = new Map();
	for (const [id, el] of els) ids.set(id, { ref: new WeakRef(el) });
	const model = await modelOf(panel);
	if (model) {
		const rows = modelRows(panel, model.role, model.rows);
		for (const r of rows) {
			const key = r.id.slice(panel.length + 1);
			const raw =
				model.rows.find(
					(/** @type {{key: string}} */ x) => String(x.key).replace(/[^A-Za-z0-9_:-]/g, '_') === key
				)?.key ?? key;
			ids.set(r.id, {
				ref: null,
				find: () => (rootOf(panel) ? model.find(/** @type {Element} */ (rootOf(panel)), raw) : null)
			});
		}
		nodes.push(...rows);
	}
	issued.set(panel, ids);
	return { nodes, cut };
}

// ---------------------------------------------------------------- the grants (claude:9 ruling, 29 Nov)
// TEST-ONLY WIRING: nothing in the app calls readTree / pointAt yet. The Deck lane 108-grants-read registers both seams:
//   setReadGate(fn)   fn(READ_KIND, args, by, run) -> run() once the person allowed `read` for that app, or the card's
//                     needsConfirm answer / a refusal (showTool.gateShowKind's shape)
//   setPointGate(fn)  fn(by) -> null when the app's Guide marks switch is on, else the refusal text (no question);
//                     fn(by, 'draw') once a ring is about to be drawn (108-grants-read: the app's one-time toast)
// With no gate registered (the suites) the read runs: there is no caller that is not a test.

/** @typedef {(kind: string, args: any, by: string, run: () => Promise<any>, owner?: string) => Promise<any>} ReadGate
 * @typedef {(by: string, phase?: 'draw') => string | null | Promise<string | null>} PointGate */
/** @type {ReadGate | null} */
let readGate = null;
/** @type {PointGate | null} */
let pointGate = null;
/** @param {ReadGate | null} fn */
export function setReadGate(fn) {
	readGate = fn;
}
/** @param {PointGate | null} fn */
export function setPointGate(fn) {
	pointGate = fn;
}

/** a refusal in the words every person tool uses @param {string} error @param {any} [extra] */
const fail = (error, extra = {}) => {
	debug.refused++;
	return { error, ...extra };
};

/** a dialog over the app (window table, `via: 'dialog'`): never read @param {string} id */
const isDialog = (id) => PANEL_BY_ID[id]?.via === 'dialog';

/** the panels' states (panels.js, 107-panels' registry read) */
async function panelStates() {
	const { readPanels } = await import('./panels.js');
	const r = await readPanels();
	// 2.0 EDIT-07: the dialog windows `show` can open (Sessions, Publish / Export, ...) have no root here: the tree
	// neither lists nor reads them, open or not
	return r.panels ? { ...r, panels: r.panels.filter((/** @type {any} */ p) => !isDialog(p.id)) } : r;
}

/**
 * THE READ, under the `read` kind. @param {any} args {panel?, since?} @param {{by?: string, owner?: string}} [ctx]
 * @returns {Promise<any>}
 */
export async function readTree(args, ctx = {}) {
	const by = String(ctx.by || 'The assistant');
	// 107b-int-3: the question is the CALL's own (1.88.1 per-call identity): only its owner reads its confirmId
	return readGate ? readGate(READ_KIND, args, by, () => readNow(args), ctx.owner) : readNow(args);
}

/** @param {any} args */
async function readNow(args) {
	const a = args && typeof args === 'object' ? args : {};
	const asked = a.panel === undefined || a.panel === null || a.panel === '' ? '' : String(a.panel);
	const r = await panelStates();
	if (r.playing)
		return fail('the person is playing: the editor panels are hidden in Play', { playing: true });
	debug.reads++;
	if (asked) {
		const id = panelOf(asked);
		if (!id) {
			const b = blockedOf(asked);
			if (b)
				return fail(
					'"' +
						asked.slice(0, 60) +
						'" is not read (' +
						b.reason +
						'): ' +
						(BLOCK_REASONS[b.reason] ?? "it stays the person's own") +
						'.',
					{ refused: true }
				);
			return fail(
				'no panel "' +
					asked.slice(0, 60) +
					'". The panels are ' +
					PANELS.filter((p) => !isDialog(p.id)).map((p) => p.title).join(', ') +
					'.'
			);
		}
		if (isDialog(id))
			return fail('"' + asked.slice(0, 60) + '" is not read: it is a dialog over the app, and what is inside it is the person\'s.', { refused: true });
		const state = r.panels.find((/** @type {any} */ p) => p.id === id);
		const title = PANEL_BY_ID[id].title;
		if (!state?.open)
			return fail(
				title +
					' is not open: nothing to read (show {action: "panel"} opens it, with the person\'s say).',
				{ open: false }
			);
		if (state.where === 'window')
			return fail(title + ' is in its own pop-out window: it is read only in the main window.', {
				where: 'window'
			});
		const got = await readPanelNodes(id);
		const all = got?.nodes ?? [];
		const scope = 'panel:' + id;
		const before = a.since ? tokens.find(a.since) : null;
		const token = tokens.keep(scope, all);
		const head = {
			panel: id,
			title,
			where: state.where,
			visible: !!state.visible,
			...(state.visible ? {} : { note: 'open but not showing: what is drawn is read' })
		};
		if (before && before.scope === scope) {
			const d = diffNodes(before.sigs, all);
			const added = capNodes(d.added);
			const changed = capNodes(d.changed);
			return {
				...head,
				since: a.since,
				token,
				...(d.added.length ? { added: added.nodes } : {}),
				...(d.changed.length ? { changed: changed.nodes } : {}),
				...(d.removed.length ? { removed: d.removed.slice(0, MAX_NODES) } : {}),
				...(added.more + changed.more ? { more: added.more + changed.more } : {}),
				...(d.added.length + d.changed.length + d.removed.length ? {} : { unchanged: true }),
				note: DATA_NOTE
			};
		}
		const { nodes, more } = capNodes(all);
		return {
			...head,
			token,
			...(a.since
				? {
						since: a.since,
						sinceUnknown: 'that token is not from this page or is too old: a full read'
					}
				: {}),
			nodes,
			...(more || got?.cut ? { more: more || 1 } : {}),
			note: DATA_NOTE
		};
	}
	// every open panel, in outline
	/** @type {any[]} */
	const panels = [];
	/** @type {TreeNode[]} */
	const flat = [];
	for (const p of r.panels) {
		if (!p.open) continue;
		if (p.where === 'window') {
			panels.push({
				panel: p.id,
				title: p.title,
				where: 'window',
				note: 'in its own pop-out window: not read'
			});
			continue;
		}
		const got = await readPanelNodes(p.id);
		const all = got?.nodes ?? [];
		flat.push(...all);
		const o = outlineOf(all);
		panels.push({ panel: p.id, title: p.title, where: p.where, visible: !!p.visible, ...o });
	}
	const before = a.since ? tokens.find(a.since) : null;
	const token = tokens.keep('outline', flat);
	if (before && before.scope === 'outline') {
		const d = diffNodes(before.sigs, flat);
		const added = capNodes(d.added);
		const changed = capNodes(d.changed);
		return {
			outline: true,
			since: a.since,
			token,
			open: panels.map((p) => p.panel),
			...(d.added.length ? { added: added.nodes } : {}),
			...(d.changed.length ? { changed: changed.nodes } : {}),
			...(d.removed.length ? { removed: d.removed.slice(0, MAX_NODES) } : {}),
			...(added.more + changed.more ? { more: added.more + changed.more } : {}),
			...(d.added.length + d.changed.length + d.removed.length ? {} : { unchanged: true }),
			note: DATA_NOTE
		};
	}
	return {
		outline: true,
		token,
		...(a.since
			? {
					since: a.since,
					sinceUnknown: 'that token is not from this page or is too old: a full read'
				}
			: {}),
		panels,
		more: 'one panel in full: {panel: <id>}',
		note: DATA_NOTE
	};
}

// ---------------------------------------------------------------- show {point}

/** @type {{el: HTMLElement, timer: any, raf: number} | null} */
let ring = null;

function clearRing() {
	if (!ring) return;
	clearTimeout(ring.timer);
	if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(ring.raf);
	ring.el.remove();
	ring = null;
}

/** the nearest scrolling box around an element, inside its panel root (what the person sees of it) @param {Element} el @param {Element} root */
function clipBoxOf(el, root) {
	let box = root.getBoundingClientRect();
	for (let p = el.parentElement; p && p !== root.parentElement; p = p.parentElement) {
		const cs = getComputedStyle(p);
		if (/(auto|scroll|hidden|clip)/.test(cs.overflowY + cs.overflowX)) {
			const r = p.getBoundingClientRect();
			const left = Math.max(box.left, r.left);
			const top = Math.max(box.top, r.top);
			box = /** @type {DOMRect} */ ({
				left,
				top,
				width: Math.max(0, Math.min(box.left + box.width, r.left + r.width) - left),
				height: Math.max(0, Math.min(box.top + box.height, r.top + r.height) - top)
			});
		}
		if (p === root) break;
	}
	return box;
}

/** draw (or move) the ring @param {Element} el @param {Element} root */
function drawRing(el, root) {
	const view = { width: window.innerWidth, height: window.innerHeight };
	const box = ringRect(el.getBoundingClientRect(), view);
	if (!box) return false;
	clearRing();
	const div = document.createElement('div');
	div.className = 'tp-point-ring';
	div.setAttribute('aria-hidden', 'true');
	div.setAttribute('data-tree-skip', '');
	Object.assign(div.style, {
		position: 'fixed',
		left: box.left + 'px',
		top: box.top + 'px',
		width: box.width + 'px',
		height: box.height + 'px',
		border: '2px solid var(--accent)',
		borderRadius: '6px',
		boxShadow: '0 0 0 2px var(--surface-1)',
		pointerEvents: 'none',
		zIndex: 'var(--z-chrome-top)'
	});
	document.body.appendChild(div);
	const started = performance.now();
	const follow = () => {
		if (!ring || ring.el !== div) return;
		if (!el.isConnected || !root.isConnected || performance.now() - started > RING_MS)
			return clearRing();
		const b = ringRect(el.getBoundingClientRect(), {
			width: window.innerWidth,
			height: window.innerHeight
		});
		if (!b) return clearRing();
		Object.assign(div.style, {
			left: b.left + 'px',
			top: b.top + 'px',
			width: b.width + 'px',
			height: b.height + 'px'
		});
		ring.raf = requestAnimationFrame(follow);
	};
	ring = { el: div, timer: setTimeout(clearRing, RING_MS), raf: requestAnimationFrame(follow) };
	return true;
}

/**
 * A ring around one control for 2 s, asking nothing (claude:9: a picture that takes no clicks). @param {any} args {id}
 * @param {{by?: string, owner?: string}} [ctx] @returns {Promise<any>}
 */
export async function pointAt(args, ctx = {}) {
	const id = String(args?.id ?? '').slice(0, 120);
	if (!id) return fail('id: a control id from ui_tree (read the panel first)');
	const off = pointGate ? await pointGate(String(ctx.by || 'The assistant')) : null;
	if (off) return fail(off, { refused: true, marksOff: true });
	const panel = panelOfId(id);
	const entry = panel ? issued.get(panel)?.get(id) : undefined;
	// only ids a read on this page gave out: an id made up to look like one (a refused surface, a Settings field) is not one
	if (!panel || !PANEL_BY_ID[panel] || !entry)
		return fail(
			'no control "' +
				id +
				'" from a read on this page: read the panel with ui_tree first, then point at one of its ids',
			{ refused: true, unknown: true }
		);
	const r = await panelStates();
	if (r.playing)
		return fail('the person is playing: the editor panels are hidden in Play', { playing: true });
	const state = r.panels.find((/** @type {any} */ p) => p.id === panel);
	const title = PANEL_BY_ID[panel].title;
	if (!state?.open)
		return fail(title + ' is not open any more: nothing to point at', { open: false });
	if (state.where === 'window')
		return fail(title + ' is in its own pop-out window: show {point} rings only in the main window', {
			where: 'window'
		});
	// a modal (Settings, a dialog) covers the page: no ring under it
	if (document.querySelector('dialog[open]:modal, [aria-modal="true"]:not(#render-paused)'))
		return fail("a dialog is open on the person's screen: point at it after they close it", {
			busy: true
		});
	let brought = false;
	if (!state.visible) {
		// the one movement allowed: an OPEN panel that is not in front comes forward where it is (no focus change)
		const before = document.activeElement;
		const { bringForward } = await import('./panels.js');
		await bringForward(PANEL_BY_ID[panel]);
		brought = true;
		if (before instanceof HTMLElement && before.isConnected && document.activeElement !== before)
			before.focus({ preventScroll: true });
		await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
	}
	const root = rootOf(panel);
	const el = entry.ref?.deref() ?? entry.find?.() ?? null;
	if (!root || !el || !el.isConnected || !root.contains(el))
		return fail('that control is gone from ' + title + ': read it again', { gone: true });
	// checked again now: the element must still be one the tree may name
	if (refusedHere(el, root))
		return fail('no control "' + id + '": read the panel again', { refused: true });
	const shown = () => shownIn(el.getBoundingClientRect(), clipBoxOf(el, root));
	let scrolled = false;
	let asked = false;
	if (!shown() && !typingIn(root)) {
		if (pointGate) await pointGate(String(ctx.by || 'The assistant'), 'draw');
		asked = true;
		scrolled = scrollTo(el, root);
	}
	if (!shown())
		return {
			id,
			panel,
			ringed: false,
			scrolledOut: true,
			...(brought ? { broughtForward: true } : {}),
			note:
				'It is scrolled out of view in ' +
				title +
				': nothing was scrolled. Tell the person where to scroll.'
		};
	if (pointGate && !asked) await pointGate(String(ctx.by || 'The assistant'), 'draw');
	const ok = drawRing(el, root);
	debug.points++;
	debug.last = { id, at: Date.now() };
	return ok
		? {
				id,
				panel,
				ringed: true,
				seconds: RING_MS / 1000,
				...(brought ? { broughtForward: true } : {}),
				...(scrolled ? { scrolled: true } : {}),
				note: "A ring shows on the person's screen for 2 s. " + (scrolled ? title + ' was scrolled to it. ' : '') + 'Nothing was pressed.'
			}
		: { id, panel, ringed: false, note: 'It is not on screen now.' };
}

/** the person is typing in this panel: it stays where it is @param {Element} root */
function typingIn(root) {
	const at = document.activeElement;
	return !!at && root.contains(at) && at.matches('input:not([type=checkbox], [type=radio], [type=range], [type=button], [type=color]), textarea, [contenteditable=true]');
}

/** The panel's own lists scroll until `el` is in the middle of them; nothing outside the panel moves. @param {Element} el @param {Element} root */
function scrollTo(el, root) {
	let moved = false;
	for (let list = el.parentElement; list && root.contains(list); list = list.parentElement) {
		if (list.scrollHeight <= list.clientHeight + 1 || !/auto|scroll/.test(getComputedStyle(list).overflowY)) continue;
		const [a, b] = [el.getBoundingClientRect(), list.getBoundingClientRect()];
		if (a.top >= b.top && a.bottom <= b.top + list.clientHeight) continue;
		const was = list.scrollTop;
		list.scrollTop += (a.top + a.bottom) / 2 - (b.top + list.clientHeight / 2);
		moved ||= list.scrollTop !== was;
	}
	return moved;
}

/**
 * 108-grants-read: how a guide mark anchors on a control (108-marks' setControlResolver). The ONLY way a mark resolves a
 * control: an id a read on THIS page issued, whose element is still in its panel's root and still one the tree may name
 * (not under a dialog, toast or hidden subtree, not part of the refused set). A made-up id is refused. check runs every
 * frame a mark is up, so it is a lookup plus the same two element tests show {point} makes.
 * @type {{element: (id: string) => Element | null, check: (id: string) => true | string, refusedIn: (box: {x0: number, y0: number, x1: number, y1: number}) => boolean}}
 */
export const controlResolver = {
	element(id) {
		const panel = panelOfId(String(id));
		const entry = panel ? issued.get(panel)?.get(String(id)) : undefined;
		if (!entry) return null;
		const el = entry.ref?.deref();
		return el?.isConnected ? el : (entry.find?.() ?? null);
	},
	check(id) {
		const key = String(id ?? '').slice(0, 120);
		const panel = panelOfId(key);
		if (!panel || !PANEL_BY_ID[panel] || !issued.get(panel)?.has(key))
			return 'no control "' + key + '" from a read on this page: read the panel with ui_tree first, then anchor on one of its ids';
		const el = controlResolver.element(key);
		const root = rootOf(panel);
		if (!el || !el.isConnected || !root || !root.contains(el)) return 'that control is gone from ' + PANEL_BY_ID[panel].title + ': read it again';
		if (refusedHere(el, root)) return 'no control "' + key + '": read the panel again';
		return true;
	},
	/** card-ai-screen-marks: does a control this tree refuses (by id, an ancestor's id or its words) sit in this page box?
	 * A guide-marks path is not drawn over one. @param {{x0: number, y0: number, x1: number, y1: number}} box */
	refusedIn(box) {
		if (typeof document === 'undefined') return false;
		for (const el of document.querySelectorAll(CONTROLS)) {
			const r = el.getBoundingClientRect();
			if (r.width < 1 || r.height < 1 || r.right <= box.x0 || r.left >= box.x1 || r.bottom <= box.y0 || r.top >= box.y1) continue;
			if (refusedHere(el)) return true;
		}
		return false;
	}
};

/** unit / e2e: forget this page's tokens, ids and ring */
export function uiTreeResetForTest() {
	readGate = null;
	pointGate = null;
	tokens.clear();
	issued.clear();
	clearRing();
	debug.reads = debug.points = debug.refused = 0;
	debug.last = null;
}

/** the suites' view */
export function uiTreeDebug() {
	return {
		...debug,
		ring: !!ring,
		/** the live element behind an issued id (108-marks' suite finds the control it anchored on) @param {string} id */
		element: (id) => controlResolver.element(id),
		issued: [...issued].map(([p, m]) => [p, m.size]),
		/** the issued ids whose element sits inside `sel` (the never-touch walk: must be none) @param {string} sel */
		inside: (sel) => {
			const out = [];
			for (const m of issued.values())
				for (const [id, e] of m) {
					const el = e.ref?.deref() ?? e.find?.() ?? null;
					if (el?.closest(sel)) out.push(id);
				}
			return out;
		}
	};
}
