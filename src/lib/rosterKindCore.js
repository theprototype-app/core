// Session list: a peer's kind (agent / person) comes from the host. Pure: no stores, no DOM.
//
// The host knows how each peer was admitted, so the roster rows it relays carry `hostKind` in slot 6
// beside the row's own `kind`. A page that joined a host reads kind from that host's rows only. A host
// that sends no `hostKind` (an older build) leaves the page reading the row's own `kind`, as before.

/** @typedef {'agent' | 'person'} Kind */

/** @param {any} v @returns {v is Kind} */
export const isKind = (v) => v === 'agent' || v === 'person';

/**
 * people-opens-late: what a peer's OWN row says about how it looks in People (name + avatar), as one comparable
 * string; '' when the roster has no row for it. The host compares it before and after a peer's roster lands: a
 * change is news the earlier members would otherwise wait for their own link to the peer to hear.
 * @param {any[]} rows @param {string} id
 */
export function ownRowLook(rows, id) {
	const row = Array.isArray(rows) ? rows.find((r) => Array.isArray(r) && r[0] === id) : null;
	if (!row) return '';
	let avatar = '';
	try {
		avatar = row[5] ? JSON.stringify(row[5]).slice(0, 2000) : '';
	} catch {
		avatar = '?';
	}
	return String(row[1] ?? '') + '\u0000' + avatar;
}

/** a roster row's `hostKind`, undefined when it has none (or not a known word) @param {any} row @returns {Kind | undefined} */
export function hostKindOf(row) {
	const meta = Array.isArray(row) ? row[6] : null;
	return meta && typeof meta === 'object' && isKind(meta.hostKind) ? meta.hostKind : undefined;
}

/** how many senders' rosters are kept while none of them is our host yet */
const SENDER_CAP = 16;

export function createRosterKinds() {
	/** what our host says each peer is @type {Map<string, Kind>} */
	const held = new Map();
	/** peers another peer that speaks for the session calls an agent @type {Set<string>} */
	const alsoAgent = new Set();
	/** rosters heard from a peer that is not our host (yet) @type {Map<string, {stamps: Map<string, Kind>, stamping: boolean}>} */
	const bySender = new Map();
	/** @type {string | null} */
	let host = null;
	/** does our host send `hostKind`? unknown until its first roster @type {'unknown' | 'new' | 'old'} */
	let hostMode = 'unknown';

	/** @param {any[]} rows @returns {{stamps: Map<string, Kind>, stamping: boolean}} */
	function read(rows) {
		/** @type {Map<string, Kind>} */
		const stamps = new Map();
		for (const row of Array.isArray(rows) ? rows : []) {
			const k = hostKindOf(row);
			if (k && typeof row[0] === 'string') stamps.set(row[0].toLowerCase(), k);
		}
		return { stamps, stamping: stamps.size > 0 };
	}

	return {
		/**
		 * A roster arrived from a peer that speaks for the session.
		 * @param {string} from @param {any[]} rows
		 * @param {{approved?: boolean}} [opts] approved = `from` approved us (not one we are still asking)
		 */
		note(from, rows, opts = {}) {
			const got = read(rows);
			if (from === host) {
				if (got.stamping) hostMode = 'new';
				else if (hostMode !== 'new') hostMode = 'old';
				for (const [id, k] of got.stamps) held.set(id, k);
				return;
			}
			if (opts.approved) for (const [id, k] of got.stamps) if (k === 'agent') alsoAgent.add(id);
			const prev = bySender.get(from);
			if (prev) {
				for (const [id, k] of got.stamps) prev.stamps.set(id, k);
				prev.stamping = prev.stamping || got.stamping;
				return;
			}
			if (bySender.size >= SENDER_CAP) bySender.delete(bySender.keys().next().value ?? '');
			bySender.set(from, got);
		},
		/** the session host changed (null: this page hosts, or is in no session) @param {string | null} id */
		setHost(id) {
			const next = id || null;
			if (next === host) return;
			host = next;
			hostMode = 'unknown';
			if (!host) return;
			const rec = bySender.get(host);
			if (!rec) return;
			bySender.delete(host);
			hostMode = rec.stamping ? 'new' : 'old';
			for (const [k, v] of rec.stamps) held.set(k, v);
		},
		/**
		 * @param {string} id lower case
		 * @param {boolean} declared what this page would say with no host to ask: the row's / dial's own kind, or
		 *   (when this page admitted the peer) the kind of its invite
		 */
		isAgent(id, declared) {
			if (held.get(id) === 'agent' || alsoAgent.has(id)) return true;
			if (!host || hostMode === 'old') return !!declared;
			return held.get(id) !== 'person';
		},
		/** does kind come from the host's rows on this page? */
		fromHost: () => !!host && hostMode !== 'old',
		/** @param {string} id */
		forget(id) {
			held.delete(id);
			alsoAgent.delete(id);
			bySender.delete(id);
		},
		reset() {
			held.clear();
			alsoAgent.clear();
			bySender.clear();
			host = null;
			hostMode = 'unknown';
		}
	};
}

/**
 * The rows a page sends, each with `hostKind` (what this page holds the peer to be). An agent's page speaks for
 * nobody: it sends its rows without the field.
 * @param {any[]} rows @param {{stamp: boolean, kindOf: (id: string) => Kind}} ctx
 * @returns {any[]} copies where a row changed; the input rows are never mutated
 */
export function stampRows(rows, { stamp, kindOf }) {
	if (!Array.isArray(rows)) return rows;
	return rows.map((row) => {
		if (!Array.isArray(row) || typeof row[0] !== 'string') return row;
		const meta = row[6] && typeof row[6] === 'object' ? row[6] : null;
		if (!stamp) {
			if (!meta || meta.hostKind === undefined) return row;
			const { hostKind: _drop, ...rest } = meta;
			const out = row.slice();
			out[6] = rest;
			return out;
		}
		const k = kindOf(row[0]);
		const out = row.slice();
		while (out.length < 6) out.push(out.length < 3 ? '' : null);
		out[6] = meta ? { ...meta, hostKind: k } : { kind: k, hostKind: k };
		return out;
	});
}

/**
 * The rows a page applies: each row's `kind` is the one this page holds the peer to be, `hostKind` is dropped.
 * @param {any[]} rows @param {{self: string, selfKind: Kind, kindOf: (id: string, declared: boolean) => Kind}} ctx
 * @returns {any[]}
 */
export function appliedRows(rows, { self, selfKind, kindOf }) {
	return rows.map((row) => {
		if (!Array.isArray(row) || typeof row[0] !== 'string') return row;
		const meta = row[6] && typeof row[6] === 'object' ? row[6] : null;
		const k = row[0] === self ? selfKind : kindOf(row[0], !!meta && meta.kind === 'agent');
		if (!meta && k !== 'agent') return row;
		if (meta && meta.hostKind === undefined && (meta.kind === 'agent' ? 'agent' : 'person') === k) return row;
		const { hostKind: _drop, ...rest } = meta ?? {};
		const out = row.slice();
		while (out.length < 6) out.push(out.length < 3 ? '' : null);
		out[6] = { ...rest, kind: k };
		return out;
	});
}
