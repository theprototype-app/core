// Plan 116 (lane clib-ai): THE COMMUNITY LIBRARY FOR A CONNECTED AI. Three calls, no new tool name:
//   assets {action: "search", source: "community", q?, kind?, page?}                 search kits
//   assets {action: "search", source: "community", item, read: "listing" | "readme", page?}   read one
//   assets {action: "place", asset: "community:<item>@<version>"}                   PROPOSE an add
//     (also {source: "community", item, version})
//   describe_node_types {source: "community", search?}                               search kits of kind node
//
// The person is asked first, on a question of its own (LibraryQuestion.svelte): "For this session" or "Not now".
// It never goes through askPerson, so no level, no "Allow everything", no stored grant, no spoken answer and no tool
// can answer it; there is no Always. What a call may read is libraryAiCore.js: capped plain fields, 8 KB pages,
// 32 KB a minute, the "content by other people" note, and never a kit's code. An add is a proposal: it hands ids to
// the install path, whose own card the person answers every time.
import { get } from 'svelte/store';
import { libraryProvider, getKitProposer } from '../cloudHooks.js';
import { connectorState } from '../connector/connectorStore.js';
import { libraryQuestion, libraryGrantRows, setLibraryRevoker } from './libraryQuestion.js';
import {
	LIBRARY_WORDS, COMMUNITY_NOTE, KIT_KINDS, SEARCH_ROWS, QUESTION_TTL_MS, ARM_MS,
	isItemId, isVersion, line, block, searchRow, listingText, pageOf, bytesOf, createReadBudget, createLibraryConsent
} from './libraryAiCore.js';

const consent = createLibraryConsent();
const budget = createReadBudget();

/** how long one call waits for the person before it answers "still waiting" (seconds) */
const WAIT_S = 45;
const NO_LIBRARY = 'the community library is not available here (it comes with an account on the hosted app)';
const NOT_HERE = 'the community library is asked on the person\'s own screen: only the assistant in their tab or an app they connected there can use source "community"';
const DENIED = 'The person chose "' + LIBRARY_WORDS.notNow + '" for the community library. Do not ask again in this session; build with what is in the scene and the other sources.';

/**
 * who is calling, from the call's OWN options: the person's assistant in this tab, or an app they connected here.
 * Anything else (an agent page, options that say neither) has no person to ask and is refused.
 * @param {any} opts @returns {{app: string, owner: string} | null}
 */
function callerOf(opts) {
	if (!opts || typeof opts !== 'object' || opts.agentPage === true) return null;
	if (typeof opts.owner === 'string' && opts.owner.startsWith('connector:')) return { app: line(String(opts.by || 'An AI app'), 60) || 'An AI app', owner: opts.owner };
	if (opts.person === true && !opts.owner) return { app: 'The assistant', owner: 'self' };
	return null;
}

/** @typedef {{id: string, key: string, owner: string, app: string, at: number, shownAt: number, status: 'pending' | 'yes' | 'no' | 'expired', waiters: (() => void)[], timer: any}} OpenQuestion */
/** @type {OpenQuestion | null} */
let open = null;
let seq = 0;

/** @param {OpenQuestion} q @param {'yes' | 'no' | 'expired'} status */
function close(q, status) {
	if (q.status !== 'pending') return;
	q.status = status;
	clearTimeout(q.timer);
	libraryQuestion.update((c) => (c && c.id === q.id ? null : c));
	if (open === q) open = null;
	for (const wake of q.waiters.splice(0)) wake();
}

/** @param {{app: string, owner: string}} who */
function present(who) {
	/** @type {OpenQuestion} */
	const q = { id: 'lib-' + (++seq).toString(36), key: consent.key(who.app, who.owner), owner: who.owner, app: who.app, at: Date.now(), shownAt: performance.now(), status: 'pending', waiters: [], timer: null };
	q.timer = setTimeout(() => close(q, 'expired'), QUESTION_TTL_MS);
	open = q;
	libraryQuestion.set({
		id: q.id,
		title: LIBRARY_WORDS.title(who.app),
		body: LIBRARY_WORDS.body,
		session: LIBRARY_WORDS.session,
		notNow: LIBRARY_WORDS.notNow,
		armMs: ARM_MS,
		// the person's press: the ONLY writer of an answer. A scripted click (isTrusted false) and a press before the
		// buttons armed do nothing; the answer is written here, inside the question's life.
		press: (yes, event) => {
			if (q.status !== 'pending' || !event || event.isTrusted !== true) return;
			if (performance.now() - q.shownAt < ARM_MS) return;
			consent.answer(who.app, who.owner, yes === true);
			publishRows();
			close(q, yes === true ? 'yes' : 'no');
		}
	});
	return q;
}

/**
 * The gate every community call passes: null = allowed, else the answer to give (refused, or still waiting).
 * @param {{app: string, owner: string}} who
 */
async function gate(who) {
	if (consent.allowed(who.app, who.owner)) return null;
	if (consent.refused(who.app, who.owner)) return { error: DENIED, refused: true };
	let q = open;
	if (q && q.key !== consent.key(who.app, who.owner)) return { error: 'another question is on the person\'s screen: one at a time. Ask again after they answer it.', busy: true };
	if (!q) q = present(who);
	const asked = q;
	if (asked.status === 'pending')
		await new Promise((resolve) => {
			const t = setTimeout(resolve, WAIT_S * 1000);
			asked.waiters.push(() => {
				clearTimeout(t);
				resolve(undefined);
			});
		});
	if (asked.status === 'yes' && consent.allowed(who.app, who.owner)) return null;
	if (asked.status === 'no') return { error: DENIED, refused: true };
	if (asked.status === 'expired') return { error: 'the person did not answer the community library question: nothing was read. Ask again only if they ask for it.', expired: true };
	return { status: 'pending', waitingFor: 'the person', note: 'A question on the person\'s screen asks whether ' + who.app + ' may search the community library ("' + LIBRARY_WORDS.session + '" or "' + LIBRARY_WORDS.notNow + '"). Nothing was read yet: tell them, then make the same call again.' };
}

// an app that goes away takes its open question down (nobody is left to read the answer)
let phase = '';
connectorState.subscribe((s) => {
	const was = phase;
	phase = String(s?.phase ?? '');
	if (!['connected', 'reconnecting'].includes(was) || ['connected', 'reconnecting'].includes(phase)) return;
	if (open && open.owner !== 'self') close(open, 'expired');
});

/** the provider, or null */
const provider = () => get(libraryProvider);

/** an answer with kit text: counted against the caller's budget, and marked @param {string} owner @param {Record<string, any>} out */
function marked(owner, out) {
	const bytes = bytesOf(JSON.stringify(out));
	if (!budget.take(owner, bytes)) return { error: 'too much community text in a short time (32 KB a minute): wait a minute, then read the next page', busy: true };
	return { ...out, note: COMMUNITY_NOTE };
}

/** the latest confirmed, not withdrawn version of a listing (or undefined) @param {any} p @param {string} item */
async function latestOf(p, item) {
	try {
		const rows = await p.versions(item);
		return (Array.isArray(rows) ? rows : []).find((v) => isVersion(v?.version) && v.yanked !== true);
	} catch {
		return undefined;
	}
}

/**
 * @param {any} p @param {{app: string, owner: string}} who @param {any} args @param {string} [onlyKind]
 */
async function search(p, who, args, onlyKind) {
	const kind = onlyKind ?? args.kind;
	if (kind !== undefined && !KIT_KINDS.includes(kind)) return { error: 'kind: one of ' + KIT_KINDS.join(', ') };
	const page = args.page === undefined ? 1 : Number(args.page);
	if (!Number.isInteger(page) || page < 1 || page > 500) return { error: 'page: a whole number from 1' };
	const q = line(args.q ?? args.query ?? args.search, 80);
	let res;
	try {
		res = await p.search({ q, kind, sort: 'recent', page });
	} catch {
		return { error: 'the community library did not answer: try again in a moment' };
	}
	const cards = (Array.isArray(res?.items) ? res.items : []).slice(0, SEARCH_ROWS);
	const rows = (await Promise.all(cards.map(async (/** @type {any} */ c) => (isItemId(c?.id) ? searchRow(c, await latestOf(p, c.id)) : null)))).filter(Boolean);
	return marked(who.owner, {
		source: 'community',
		results: rows,
		page,
		pages: Math.max(1, Math.min(500, Math.floor(Number(res?.pages) || 1))),
		next: 'read one: {source: "community", item, read: "listing" or "readme"}. Suggest one to the person: action place {asset: "community:<item>@<version>"}; their own card decides. Code is not readable here.'
	});
}

/** @param {any} p @param {{app: string, owner: string}} who @param {any} args */
async function read(p, who, args) {
	if (!isItemId(args.item)) return { error: 'item: an id from a community search' };
	const what = args.read ?? 'listing';
	if (what !== 'listing' && what !== 'readme') return { error: 'read: "listing" or "readme" (a kit\'s code is read by the person, in View code)' };
	let card, versions;
	try {
		card = await p.get(args.item);
		versions = card ? await p.versions(args.item) : [];
	} catch {
		return { error: 'the community library did not answer: try again in a moment' };
	}
	versions = (Array.isArray(versions) ? versions : []).filter((v) => isVersion(v?.version));
	if (!card || !isItemId(card.id) || card.id !== args.item) return { error: 'no kit with that id in the community library' };
	const text = what === 'listing' ? listingText(card, versions) : block(versions.find((v) => v.yanked !== true)?.readme, 20000);
	const part = pageOf(text, args.page);
	if ('error' in part) return part;
	return marked(who.owner, { source: 'community', item: args.item, read: what, ...part });
}

/** a proposal that is still on the person's screen, per caller and kit @type {Map<string, Promise<any>>} */
const proposals = new Map();

/** @param {any} p @param {{app: string, owner: string}} who @param {any} args */
async function propose(p, who, args) {
	// asset: "community:<item>@<version>", or the fields item + version
	const m = typeof args.asset === 'string' ? /^community:([^@]*)@(.*)$/.exec(args.asset) : null;
	const item = m ? m[1] : args.item;
	const version = m ? m[2] : args.version;
	if (!isItemId(item) || !isVersion(version)) return { error: 'asset: "community:<item>@<version>", both from a community search (e.g. community:abc123@1.2.0)' };
	if (consent.declinedItem(item)) return { declined: true, error: 'The person chose "Not now" for this kit: it cannot be suggested again in this session.' };
	const run = getKitProposer();
	if (!run) return { error: 'adding kits is not available in this build' };
	const key = who.owner + '\n' + item + '\n' + version;
	let going = proposals.get(key);
	if (!going) {
		let versions;
		try {
			versions = await p.versions(item);
		} catch {
			return { error: 'the community library did not answer: try again in a moment' };
		}
		if (!(Array.isArray(versions) ? versions : []).some((v) => v?.version === version && v.yanked !== true)) return { error: 'no version ' + version + ' of that kit in the community library' };
		// ids and the app's name only: no text of the call reaches the card
		going = Promise.resolve()
			.then(() => run({ item, version, by: who.app }))
			.catch(() => ({ refused: 'the kit could not be opened' }))
			.finally(() => proposals.delete(key));
		proposals.set(key, going);
	}
	const answer = await Promise.race([going, new Promise((resolve) => setTimeout(() => resolve('waiting'), WAIT_S * 1000))]);
	if (answer === 'added') return { added: true, item, version, note: 'The person pressed Add on their own card: the kit is in the scene (list_scene shows it).' };
	if (answer === 'declined') {
		consent.noteDeclined(item);
		return { declined: true, note: 'The person chose "Not now": nothing was added. Do not suggest this kit again in this session.' };
	}
	if (answer === 'busy') return { busy: true, error: 'another card is on the person\'s screen: one at a time. Ask again after they answer it.' };
	if (answer === 'waiting') return { status: 'pending', waitingFor: 'the person', note: 'The card is on the person\'s screen. Nothing was added yet: tell them, then make the same call again to read their answer.' };
	return { error: 'This kit was not added: ' + line(String(/** @type {any} */ (answer)?.refused ?? 'it could not be checked'), 200) };
}

/**
 * The one entry (tools.js routes here when a call names source "community").
 * @param {'search_assets' | 'place_asset' | 'describe_node_types'} name @param {any} args @param {any} opts
 */
export async function communityTool(name, args, opts) {
	const a = args && typeof args === 'object' ? args : {};
	const who = callerOf(opts);
	if (!who) return { error: NOT_HERE, refused: true };
	const p = provider();
	if (!p) return { error: NO_LIBRARY };
	const held = await gate(who);
	if (held) return held;
	if (name === 'place_asset') return propose(p, who, a);
	if (name === 'describe_node_types') return search(p, who, a, 'node');
	if (a.item !== undefined || a.read !== undefined) return read(p, who, a);
	return search(p, who, a);
}

/** the Settings rows: the apps that may search the community library on this page */
function publishRows() {
	libraryGrantRows.set(consent.rows().map((r) => ({ key: r.key, app: r.app, label: LIBRARY_WORDS.row, desc: LIBRARY_WORDS.rowDesc(r.app) })));
}

// the person's Revoke (one row, or every row): that app asks again
setLibraryRevoker((key) => {
	consent.revoke(key);
	publishRows();
});

/** tests: forget every answer, budget and open question */
export function libraryAiResetForTest() {
	if (open) close(open, 'expired');
	consent.reset();
	budget.reset();
	proposals.clear();
	publishRows();
}
