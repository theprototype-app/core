// 1.93 (owner B1, 5 Dec: "Connect bar people 1, toolbar agents 2 next to 3 agent avatars, all at once") — WHO IS
// HERE, counted ONCE. PURE and import-free (vitest drives it); sessionPeople.js is its store.
//
// The transport is the truth (openedPeers: the roster `userdata` is filled optimistically at dial time and keeps a
// row a moment after its peer left); the roster only says what each open peer is (row[6].kind, 55's contract) and
// its name. People = you + every open peer that is not an agent. Agents = every open agent peer, plus the AI that
// uses THIS tab through the connector while it is connected (it is not a peer: it has no row).
// The Connect bar, its agents list, the connection drawer's header and the toolbar's people button all read this.

/** @param {any} row */
const isAgentRow = (row) => Array.isArray(row) && !!row[6] && row[6].kind === 'agent';

/**
 * @param {Iterable<string>|null|undefined} openIds the open peer connections
 * @param {any[]|null|undefined} rows the roster (`userdata`: [id, name, …, row[6] = {kind}])
 * @param {{phase?: string}|null|undefined} connector the connector's state (connectorStore)
 * @param {(row: any) => string} [nameOf] the display name of a row
 */
export function countSession(openIds, rows, connector, nameOf = (r) => String(r?.[1] || r?.[0] || '')) {
	const list = Array.isArray(rows) ? rows : [];
	/** @type {{id: string, name: string, row: any[]}[]} */
	const people = [];
	/** @type {{id: string, name: string, row: any[]}[]} */
	const agents = [];
	for (const id of openIds ?? []) {
		const row = list.find((r) => Array.isArray(r) && r[0] === id);
		const entry = { id: String(id), name: row ? nameOf(row) || String(id) : String(id), row: row ?? [id, ''] };
		(isAgentRow(row) ? agents : people).push(entry);
	}
	const claude = connector?.phase === 'connected';
	return {
		people,
		agents,
		/** you included */
		peopleCount: people.length + 1,
		/** the agent peers + the AI through this tab (connected) */
		agentCount: agents.length + (claude ? 1 : 0),
		claude
	};
}
