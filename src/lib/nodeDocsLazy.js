// The flow node manual (nodeDocs.js, ~30 KB raw) is first-use-only: the palette tooltip, the info pane and the AI's
// describe_node_types read it, a page that never opens a flow editor never needs it. So it is NOT in the editor boot:
// this leaf loads it on first need and keeps it (a store tells the views when it arrived).
// Until it has arrived, a view shows NODE_DOC_LOADING, never an empty tooltip. A failed load is retried on the next ask.
import { writable } from 'svelte/store';

/** the one short line a tooltip / info pane shows while the manual loads */
export const NODE_DOC_LOADING = 'Loading description…';

/** true once the manual is loaded; read as `$nodeDocsReady` so a view re-renders when it arrives */
export const nodeDocsReady = writable(false);

/** @type {typeof import('./nodeDocs.js') | null} */
let mod = null;
/** @type {Promise<typeof import('./nodeDocs.js')> | null} */
let loading = null;

/** load the manual (once); resolves to its module. Await it where the answer must be complete (the AI's tool). */
export function ensureNodeDocs() {
	loading ??= import('./nodeDocs.js').then(
		(m) => {
			mod = m;
			nodeDocsReady.set(true);
			return m;
		},
		(e) => {
			loading = null;
			throw e;
		}
	);
	return loading;
}

/** the one-line manual for a node type: the line once loaded, NODE_DOC_LOADING while it loads (and starts the load).
 * '' for a type without a line, exactly as nodeDoc. Read `$nodeDocsReady` in the same expression to re-run on arrival.
 * @param {string} type */
export function nodeDocOrLoading(type) {
	if (mod) return mod.nodeDoc(type);
	ensureNodeDocs().catch(() => {});
	return NODE_DOC_LOADING;
}

/** the line if loaded, else null (never starts a load) @param {string} type */
export function nodeDocIfLoaded(type) {
	return mod ? mod.nodeDoc(type) : null;
}

/** the line a node's card shows under its rows ('' = none, or not here yet: a card asks, so it starts the load). Hand it
 * `$nodeDocsReady`, so the card asks again on arrival. @param {string} type @param {boolean} [_ready] */
export function nodeNoteOrLoad(type, _ready) {
	if (!mod) ensureNodeDocs().catch(() => {});
	return mod ? mod.nodeNote(type) : '';
}
