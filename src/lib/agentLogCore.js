// 55 A8 — the agent action log, PURE half (imports nothing; the unit layer runs it).
//
// One log line per agent tool call: "Claude · created 12 objects (Rock, Log +10)", "set 11
// objects static", "added 2 nodes (spin) to Sign". The line is a SUMMARY the agent's page
// writes from the call it just made; the edits themselves travel on the replicated ops as
// always, so a line never carries content — only what to say and which objects it touched
// (click → select). An entry is `{id, peer, name, tool, text, uuids, at, ok, undone?}`.

/** how many entries a peer keeps (and a late joiner is sent) */
export const AGENT_LOG_CAP = 200;
/** what the handshake sends a late joiner */
export const AGENT_LOG_HANDSHAKE = 50;
/** a line's text cap — it is the agent's own words about its call, shown as text only */
export const TEXT_MAX = 160;

// The summary half (summarizeToolCall / touchedUuids / nameList) is agentLogSummary.js since 107b-int-1: agentLog.js
// (on both boots) imports this file, and the summarizer is only run by the lazy recorder, so it stays off the boots.

/** a line's id: the agent's peer id + a per-page counter (unique without a clock) @param {string} peer @param {number} n */
export const entryId = (peer, n) => String(peer) + ':' + n;

/** is this a log entry we can show? (it arrived from a peer — untrusted shape) @param {any} e */
export function isEntry(e) {
	return (
		!!e &&
		typeof e === 'object' &&
		typeof e.id === 'string' &&
		e.id.length <= 64 &&
		typeof e.peer === 'string' &&
		typeof e.text === 'string' &&
		Number.isFinite(e.at) &&
		(e.uuids === undefined || (Array.isArray(e.uuids) && e.uuids.length <= 500 && e.uuids.every((/** @type {any} */ u) => typeof u === 'string')))
	);
}

/** a received entry made safe to keep @param {any} e */
export function cleanEntry(e) {
	return {
		id: e.id,
		peer: String(e.peer).toLowerCase(),
		name: String(e.name ?? '').slice(0, 32),
		tool: String(e.tool ?? '').slice(0, 40),
		text: e.text.slice(0, TEXT_MAX),
		uuids: (e.uuids ?? []).slice(0, 500),
		at: e.at,
		ok: e.ok !== false,
		undone: e.undone === true,
		undoable: e.undoable !== false,
		// 56 C11: the chat the agent was answering when it made the call (absent = none / an older agent)
		...(typeof e.chatId === 'string' && e.chatId && e.chatId.length <= 64 ? { chatId: e.chatId } : {})
	};
}

/**
 * Merge arriving entries into a log: by id (an arriving copy updates `undone`), ordered by
 * time then id, capped to the newest AGENT_LOG_CAP. Returns the same array when nothing changed.
 * @param {any[]} log @param {any[]} arriving
 */
export function mergeEntries(log, arriving) {
	const byId = new Map(log.map((e) => [e.id, e]));
	let changed = false;
	for (const raw of arriving) {
		if (!isEntry(raw)) continue;
		const e = cleanEntry(raw);
		const had = byId.get(e.id);
		if (!had) {
			byId.set(e.id, e);
			changed = true;
		} else if (e.undone && !had.undone) {
			byId.set(e.id, { ...had, undone: true });
			changed = true;
		}
	}
	if (!changed) return log;
	const all = [...byId.values()].sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
	return all.slice(-AGENT_LOG_CAP);
}

/**
 * Group consecutive lines by agent, for the window: `[{peer, name, entries}]`, oldest first.
 * @param {any[]} log
 */
export function groupEntries(log) {
	/** @type {{peer: string, name: string, entries: any[]}[]} */
	const groups = [];
	for (const e of log) {
		const last = groups[groups.length - 1];
		if (last && last.peer === e.peer) {
			last.entries.push(e);
			if (e.name) last.name = e.name;
		} else groups.push({ peer: e.peer, name: e.name, entries: [e] });
	}
	return groups;
}
