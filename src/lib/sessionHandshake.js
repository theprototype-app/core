// The session library's handshake half (FORM-08): share-or-stash when another peer first asks for
// this device's state, and the connect decision (keep, save and join, or leave). Builds on
// sessionFormat.js only. `sessions.js` re-exports its public names.

import { backupName } from './proposalAccept.js'; // 141.186: a leaf (appStore only)
import { get } from 'svelte/store';
import { objectsGroup, TControls, pokeScene, lockedObjects } from '../stores/sceneStore';
import { clearGraphs } from '../stores/flowStore';
import { replyNodes } from './nodesHandler';
import { peers, showToast, showInfoToast, dismissToastById, explorerClose, armExplorerSceneSave } from '../stores/appStore';
import { bottomDockActive } from './bottomDock';
// R22 round 33 — both are store-only leaves (svelte/store + localStorage), so this edge
// closes nothing: `mergeOnConnect` chooses which question the gate puts, and
// `pendingConnectDecision` is what sharedLibrary holds its downloads behind.
import { mergeOnConnect, pendingConnectDecision, sessionHost } from './connectionState';
// R22 round 33 — the naming handoff, unchanged, moved from the dial to the approval. This
// module's static imports are appStore/connectionState only, so there is no way back here.
import { waitForSceneName, modalClosed } from './peerApproval';
import { embedRestore } from './embedHook.js';
import { sendObjects, healObjectsTo } from './commandsHandler.svelte';
import { healVerdict, ownChangedSince, missedFor, missedRow, missedWait, missedNext, missedWaiting, missedStill, walkTree, noteGuestTold, missedStandInRow, MISSED_PARTS, MISSED_PARTS_GUEST, MISSED_LANDING_MS } from './editStamps';
import { sessionNow } from './sessionClock';
import { sendToPeer } from './wire/send.js';
import { nameOf } from './lockControl';
import { showChoice } from './confirmDialog';
// 36-community (C4): the scene's permanent game id rides session.json; a load takes it from the file
import { noteSceneLeft } from './gameIdentity.js';
import { buildSessionPayload, persistSession, sceneHasWork } from './sessionFormat.js';

// ---- share-or-stash on connect (50.4) --------------------------------------
// The first time another peer requests our state while we own local objects,
// the objects/nodes replies DEFER behind a choice: share them into the joint
// space (old behavior) or stash them to a session and join clean. Asked once
// per app session; the prompt is STICKY with NO ✕ and waits for an explicit
// Share/Stash click (15-P2 — it used to auto-share after 14s, which could
// silently publish a scene the user meant to stash; a dismiss-that-shares
// would be the same trap smaller).

/**
 * A3: THE VERDICT IS PER ROOM, not per app session.
 *
 * `shareChoiceMade` was one boolean for the whole run, which was right while there was
 * one world to join: answer once, and every later joiner flows into the space you already
 * agreed to share. With scenes it is wrong in both directions - deciding to share into
 * Arena said nothing about Beta, and deciding to STAY OUT of Arena has to survive every
 * later request from Arena or the question comes back on the next `getnodes`.
 *
 * Keyed by the ASKER'S scene name, and `''` IS a key: it is the session's unnamed world,
 * which is where the old boolean's semantics live on unchanged - answer once there, and
 * later unnamed joiners auto-flow.
 *
 * A `stayed` verdict is IGNORED once we are standing in that room ourselves: it recorded
 * "not from over there", and travelling in is the user saying otherwise.
 * @type {Map<string, 'shared'|'stashed'|'stayed'>}
 */
const shareVerdicts = new Map();

/**
 * R22 ROUND 36 (rooms) — THE SESSION'S UNNAMED WORLD, AS A KEY.
 *
 * It MUST equal `peerScenes.UNNAMED_ROOM_TOKEN`, and it is declared here rather than
 * imported for the reason the `getobjects` call site already states: peerScenes -> levels
 * -> sessions closes the cycle, so this module may not import that one. Exported so the
 * truth-table suite can assert the two agree — a copied constant that nothing compares is
 * a copied constant that drifts.
 *
 * The leading space is what keeps it out of the namespace of anything a person can type
 * into the save dialog (`saveSceneAsLevel` trims), so it is safe as a Map key beside real
 * scene names. It must never be rendered: every row that speaks reads `hereLabel`/
 * `roomLabel` instead.
 */
export const UNNAMED_ROOM_TOKEN = ' unnamed';
/** @type {{senders: {objects: Set<string>, nodes: Set<string>}, backupName: string, uuids: string[], room: string, theirHash: string, done: boolean, reask?: () => void} | null} */
let gate = null;

// sendObjects' second param only matters for the null-peerId group path —
// the handshake reply has always called it with the sender alone
const sendObjectsTo = /** @type {any} */ (sendObjects);

/**
 * R22 round 33 — THE SINGLETONS A GATED REPLY OWES, and the seam that can send them.
 *
 * `environment` / `music` / `scenephysics` / `scenepost` / `game` are PUSH-only: the
 * handshake states them once and — apart from scenepost — there is no `get*` request for
 * any of them. Round 32 made the share-or-stash ask hold BOTH directions, which means
 * those pushes are DROPPED while a question is open, and `resolveGate`'s refetch cannot
 * ask for what has no request: the peer who answers sits in the stock studio sky while
 * the room has a sunset, until its author happens to touch a slider. Round 33's connect
 * decision makes that worse rather than better, because dismissing your own world is
 * exactly the case where the room's look is the only look there is.
 *
 * An objects reply is "here is my world", and the sky is part of the world — so the reply
 * re-states them. Latest-wins stamps make it idempotent, so an ordinary (ungated) reply
 * only repeats what the handshake already said a moment earlier.
 *
 * A REGISTRATION SEAM rather than an import, the `registerToneMappingOwner` shape: this
 * module sits in the history family and must not reach environment/scenePost/gameSync,
 * while peerHandler already holds all five and is the module that pushes them.
 * @type {((peerId: string) => void) | null}
 */
let worldStatePush = null;

/** @param {(peerId: string) => void} fn */
export function registerWorldStatePush(fn) {
	worldStatePush = fn;
}

/** no ask reaches further back: a link between two guests that comes back after an hour is not a join */
const MISSED_MS = 180000;
/** who got our objects: what each may have missed, from when on (editStamps.js missedRow) @type {Map<string, import('./editStamps').MissedRow>} */
const answered = new Map();
/** @param {string} [peerId] nobody: we left the session */
export const forgetAnswered = (peerId) => {
	for (const [id, row] of answered) if (peerId === undefined || id === peerId) clearTimeout(row.timer);
	if (peerId === undefined) (answered.clear(), guestsTold.clear());
	else (answered.delete(peerId), guestsTold.delete(peerId));
};
/** guests our host named before they were linked to us, and when (session time): one of them may ask us what it missed
 * when the host has left (editStamps.js missedStandInRow) @type {Map<string, number>} */
const guestsTold = new Map();
/** @param {string} peerId our host's list of people names this guest, and it is not linked to us yet */
export const noteGuestToldByHost = (peerId) => noteGuestTold(guestsTold, peerId, sessionNow());

/**
 * WHAT A NEW GUEST MISSED OF A THIRD PERSON'S WORK (`getmissed`). It gets the scene from us alone, and its links to the
 * others open a little later: what one of them (a person, or an agent, which answers no full-state ask at all) sent in
 * between reached us and not the guest, for good: an agent's model whose meshes leave after its root stayed an empty
 * object there, a move or a colour never showed. So the guest asks us once that link works, and we send what that
 * person changed since, the changed part alone where we can, to REPLACE the guest's copy (`override`). Left for its
 * next ask: what somebody holds (the guest's lock gate would refuse it, and send its own older copy back), and what
 * the guest says it holds newer (`known`). What that person REMOVED since is told as well: the removal may have
 * reached the guest before our copy did. Only a guest we gave our objects to is answered (`answered`), and nobody
 * while our question about them is open; how much one guest gets: editStamps.js missedFor.
 * THE HOST LEFT IN THAT GAP: the guest asks one person who is still there. We answer a guest we gave nothing to only
 * when our own host named it to us shortly before (guestsTold), from that time on, as a page that is not its host
 * (fewer parts: each counts as an edit of ours there). Asked about OUR work (the guest heard nothing of it before its
 * link to us worked), we send what we changed ourselves.
 * `again`: objects whose replace the guest could not take (held there when it landed, wire/handshake.js missedRefused):
 * they go once more, whoever of the people we answered about changed them; so many times per guest. Answers are
 * marked `missed`, so the guest's lock gate tells them from an edit of ours.
 * @param {any} conn the guest's link @param {string} from whose work @param {{e?: [string, number][]} | null} [known] the ask's field (shape-checked)
 * @param {string[]} [again] the ask's field (shape-checked)
 * @param {() => boolean} [ok] the check this ask passed when it came; asked again at every turn of the line (editStamps.js missedStill)
 * @returns {number} how many objects were sent
 */
export function sendMissed(conn, from, known, again, ok) {
	let row = answered.get(conn.peer);
	if (!row) {
		row = missedStandInRow(guestsTold, conn.peer, sessionNow()) ?? undefined;
		if (row) answered.set(conn.peer, row);
	}
	if (!row || from === conn.peer || gateHolds(conn.peer)) return 0;
	row.conn = conn;
	row.ok = ok;
	missedWait(row, from, known, again, performance.now());
	return missedTurns(conn.peer, row);
}

/** Answers the asks of one guest whose turn it is, and comes back for the ones that wait (editStamps.js missedNext).
 * While our question about the guest is open, or its link is down, the line stands and is looked at a second later.
 * @param {string} peer @param {import('./editStamps').MissedRow} row @returns {number} how many objects were sent now */
function missedTurns(peer, row) {
	if (answered.get(peer) !== row) return 0;
	const later = (/** @type {number} */ ms) => {
		const due = performance.now() + ms;
		if (row.timer !== undefined && /** @type {number} */ (row.due) <= due) return;
		clearTimeout(row.timer);
		row.due = due;
		row.timer = setTimeout(() => {
			row.timer = undefined;
			missedTurns(peer, row);
		}, Math.max(1, Math.ceil(ms)));
	};
	let n = 0;
	for (;;) {
		// (what the ask passed when it came must still be true now: the scene is read below)
		if (!missedStill(row)) return n;
		const stands = gateHolds(peer) || row.conn?.open === false;
		// (an ask that has waited too long leaves the line there, so this ends)
		if (stands) return (missedWaiting(row, performance.now()) && later(1000), n);
		const next = missedNext(row, performance.now());
		if (!next) return n;
		if ('wait' in next) return (later(next.wait), n);
		n += missedAnswer(row.conn, row, next.from, next.known, next.again);
	}
}

/** @param {any} conn @param {import('./editStamps').MissedRow} row @param {string} from @param {{e?: [string, number][]} | null} [known] @param {string[]} [again] */
function missedAnswer(conn, row, from, known, again) {
	const me = String(/** @type {any} */ (get(peers))?.peer?.id ?? '');
	const held = new Set(/** @type {any[]} */ (get(lockedObjects) ?? []).map((l) => l[1]));
	const once = again?.length ? new Set(again) : undefined;
	// the scene is read once, for everybody this ask is about
	const tree = walkTree(get(objectsGroup)?.children ?? []);
	let n = 0;
	// (in the host's place, asked about ourselves: our own changes carry no name)
	for (const who of once ? [...row.sent.keys()] : [row.standIn && from === me ? '' : from]) n += missedFor(row, who, tree, Math.max(row.since, sessionNow() - MISSED_MS), {
		asker: conn.peer,
		known,
		again: once,
		ok: (ids) => !ids.some((id) => held.has(id)),
		// a guest takes any number of new objects from its host; from a page that is no longer the host only so many
		max: row.standIn || (get(sessionHost) && get(sessionHost) !== me) ? MISSED_PARTS_GUEST : MISSED_PARTS,
		send: (uuids) => healObjectsTo(conn, uuids, { missed: true }),
		tell: (uuid) => void sendToPeer(conn, { type: 'delete', uuid, peerId: me })
	});
	return n;
}

/**
 * @param {'objects'|'nodes'} kind @param {string} sender
 * @param {{override?: boolean}} [opts] forwarded to `sendObjects` — see the ARRIVING row
 *   below for the one caller that sets it. The NODES half needs no flag: a nodes reply
 *   lands in `applyNodesSnapshot`, whose `mergeGraphSnapshot` already updates a node it
 *   already holds in place, so graphs converge without one.
 */
function replyTo(kind, sender, opts = {}) {
	if (kind === 'objects') {
		// the scene singletons ride the objects half only — a nodes reply is the flow
		// document and says nothing about the world's look (see registerWorldStatePush)
		try {
			worldStatePush?.(sender);
		} catch {
			/* a look that failed to send must never cost the objects */
		}
		clearTimeout(answered.get(sender)?.timer);
		answered.set(sender, missedRow(sessionNow() - MISSED_LANDING_MS));
		sendObjectsTo(sender, undefined, opts);
	} else replyNodes(sender);
}

/**
 * RECONNECT KEEPS THE NEWEST COPY (editStamps.js). What an ask over a link that came back says the asker changed
 * and removed last (`known`), read against our scene: an object the asker holds a newer copy of is left out of
 * the reply, and what it removed after our last change is removed here (through `remove`, the whole receive chain
 * as the `delete` it stands for: a role or a lock that refuses it keeps the object, and then it is sent as ever).
 * @param {string} sender @param {any} context the ask's context (`known`, `remove`)
 * @returns {Set<string>} the top-level objects to leave out of the reply
 */
export function applyAskKnown(sender, context) {
	if (!context?.known) return new Set();
	const group = get(objectsGroup);
	const roots = rootsWithIds(group);
	const me = String(/** @type {any} */ (get(peers))?.peer?.id ?? '');
	const { skip, remove, removedAt } = healVerdict(context.known, roots, String(sender) < me, String(sender));
	for (const uuid of remove) {
		try {
			context.remove?.(uuid, removedAt.get(uuid));
		} catch {
			/* a removal that could not run leaves the object, which is then sent */
		}
		if ((group?.children ?? []).some((/** @type {any} */ o) => o.uuid === uuid)) skip.delete(uuid);
	}
	// an agent asking its own host: what it holds newer is left out here, and asked back (`want`, pushOwnChanged)
	const gone = new Set(remove);
	const want = [...skip].filter((uuid) => !gone.has(uuid));
	// ...and when it cannot be asked back, the reply carries our copy after all (both pages end the same)
	// (`want` is there only for an agent's ask; a person's ask leaves out what it holds newer, as ever)
	if (want.length && context.want) {
		let asked = false;
		try {
			asked = context.want(want) === true;
		} catch {
			asked = false;
		}
		if (!asked) for (const uuid of want) skip.delete(uuid);
	}
	return skip;
}

/** @param {any} group @returns {{uuid: string, ids: string[]}[]} each top-level object with every id in its tree */
function rootsWithIds(group) {
	return (group?.children ?? []).map((/** @type {any} */ o) => {
		/** @type {string[]} */
		const ids = [];
		o.traverse((/** @type {any} */ c) => ids.push(c.uuid));
		return { uuid: o.uuid, ids };
	});
}

/**
 * AN AGENT'S EDITS MADE WHILE THE LINK TO ITS HOST WAS AWAY. An agent's page answers no full-state ask, so what it
 * changed during a short drop never reached the host, and the host's older copies came back over it. Its heal ask
 * tells its host what it changed itself since; the host, the one side that decides (healVerdict, the same per-tree
 * rule as between two people), leaves those out of its reply and asks them back by id (`want`). Of what is asked,
 * the page sends only top-level objects it holds and changed itself after it last heard the host (ownChangedSince),
 * once per heal (wire/receive), as a replacing reply: the host's gates (roles, locks) judge each as ever.
 * @param {string} sender its host @param {string[]} want ids the host asked back @param {number} since
 * @returns {number} how many objects were sent
 */
export function pushOwnChanged(sender, want, since) {
	const asked = new Set(want);
	const roots = rootsWithIds({ children: (get(objectsGroup)?.children ?? []).filter((/** @type {any} */ o) => asked.has(o.uuid)) });
	const push = new Set(ownChangedSince(want, roots, since));
	if (!push.size) return 0;
	const all = (get(objectsGroup)?.children ?? []).map((/** @type {any} */ o) => o.uuid);
	sendObjectsTo(sender, undefined, { override: true, skipUuids: new Set(all.filter((/** @type {string} */ u) => !push.has(u))) });
	return push.size;
}

/**
 * The options for an objects reply over a link that came back (applyAskKnown above).
 * @param {string} sender @param {any} context @param {boolean} override replace what the asker holds
 * @returns {{override?: boolean, skipUuids?: Set<string>}}
 */
function healOpts(sender, context, override) {
	/** @type {{override?: boolean, skipUuids?: Set<string>}} */
	const out = override ? { override: true } : {};
	const skip = applyAskKnown(sender, context);
	if (skip.size) out.skipUuids = skip;
	return out;
}

/** hosts whose first request found no objects here: what came later is theirs, not something made before joining */
const keptBefore = new Set();

/** How many objects we own — rides on the handshake getobjects request so the
 * other side only asks share-or-stash when BOTH scenes are non-empty. */
export function localSceneCount() {
	return get(objectsGroup)?.children.length ?? 0;
}

/**
 * R22 round 32 — IS OUR SHARE-OR-STASH ASK HOLDING THIS PEER?
 *
 * The gate was one-directional for its whole life: it queued what we would SEND and said
 * nothing about what we RECEIVE. So a peer who answered Share first — or who carried a
 * latched `shareVerdicts` entry from an earlier count-0 reply — poured its scene into ours
 * while our own question was still on screen, which is the merge happening BEFORE the
 * person was asked to consent to it. Reported as: open an invite link, edit while waiting
 * for approval, and the host's untitled world lands on top of your work mid-question.
 *
 * peerHandler DROPS `ROOM_SCOPED` content from a peer this returns true for — the same
 * treatment `canApplyByRoom` gives a peer standing elsewhere — and `resolveGate` re-asks
 * for full state, so answering loses nothing and Stay means it never lands.
 *
 * Cheap on purpose: it runs on every inbound message and the common case has no gate.
 * @param {string} peerId @returns {boolean}
 */
export function gateHolds(peerId) {
	if (!gate) return false;
	if (gate.done) return false;
	return gate.senders.objects.has(peerId) || gate.senders.nodes.has(peerId);
}

/**
 * R22 round 33 — PEERS WHOSE HANDSHAKE CONTENT HALF WE WITHHELD.
 *
 * When the connect decision is going to be put, our own handshake sends its mesh-wide half
 * and stops (`sendHandshake` in peerHandler): no scene singletons, no `requestFullState`.
 * That is what makes "nothing moves until you decide" true of the
 * direction the gate cannot reach — the gate withholds what a peer SENDS us and what WE
 * send them, but a request we make is an invitation for a world to arrive.
 *
 * The request is not cancelled, it is DEFERRED: whatever ends the decision issues it, by
 * which time we hold either a saved-and-cleared scene or nothing at all, and the host's
 * own fast path answers a count-0 request without ever being asked a question.
 * @type {Set<string>}
 */
const deferredHandshakes = new Set();

/** peerHandler tells us it withheld its content half from this peer. @param {string} peerId */
export function noteHandshakeDeferred(peerId) {
	deferredHandshakes.add(peerId);
}

/**
 * Ask a peer for the half our own handshake did not ask for. Delete-on-read: a deferral is
 * spent the moment it is honoured, and a peer we never deferred to is a no-op — which is
 * why this can sit on every path out of the gate.
 * @param {string} peerId
 * @param {boolean} [full] also re-request full state; `false` for callers that have
 *   arranged an arrival re-sync of their own (`joinRoom` ends in `resyncRoomPeers`)
 * @returns {boolean} did it fire
 */
function askDeferredState(peerId, full = true) {
	if (!deferredHandshakes.delete(peerId)) return false;
	/** @type {any} */
	const peer = get(peers);
	const conn = peer?.connections?.[peerId];
	if (!conn?.open) return false;
	try {
		if (full) peer.requestFullState?.(conn);
	} catch {}
	return true;
}

/**
 * @param {{refetch?: boolean}} [opts] `refetch: false` for the callers that have already
 *   arranged an arrival re-sync of their own (`joinRoom` ends in `resyncRoomPeers`) —
 *   asking twice sends the whole burst twice for nothing.
 */
function resolveGate(opts = {}) {
	if (!gate || gate.done) return;
	gate.done = true;
	const pending = gate;
	gate = null;
	for (const sender of pending.senders.objects) replyTo('objects', sender);
	for (const sender of pending.senders.nodes) replyNodes(sender);
	const every = new Set([...pending.senders.objects, ...pending.senders.nodes]);
	if (opts.refetch === false) {
		// the arrival re-sync covers everything `requestFullState` covers: only clear the deferred mark
		for (const sender of every) askDeferredState(sender, false);
		return;
	}
	// R22 round 32 — ASK BACK. Everything ROOM_SCOPED these peers sent while the question
	// was open was DROPPED on arrival (`gateHolds` in peerHandler), so answering has to
	// collect what the asking cost us. It is the arrival re-sync's move minus its flag:
	// deliberately NO `arriving`, because that flag CLAIMS "what I hold is your own scene"
	// and would walk straight past the other side's still-open ask. A plain request queues
	// behind their gate, which is the consent-preserving shape.
	//
	// This is the ONLY refetch rows 4 and 5 ever get: their rooms are unnamed, and
	// `resyncRoomPeers` needs a named scene, so it returns 0 there and covers nothing.
	/** @type {any} */
	const peer = get(peers);
	for (const sender of every) {
		// R22 round 33: a DEFERRED peer's ask is the same burst, so it stands in for this one entirely
		if (askDeferredState(sender)) continue;
		const conn = peer?.connections?.[sender];
		if (!conn?.open) continue;
		try {
			peer.requestFullState?.(conn);
		} catch {}
	}
}

/**
 * R22 round 33 — DROP THE WORK THE GATE CAPTURED, locally and silently.
 *
 * Extracted from `stashAndJoin` because the connect decision's two answers both end here
 * and only one of them writes a session first: Dismiss banks a backup, Save has already
 * written the whole world into a library scene and would only be duplicating it.
 *
 * `gate.uuids` was captured when the question opened, so anything that arrived from the
 * peer since is NOT in it and survives — the sweep takes exactly the work we brought.
 */
function sweepGateWork() {
	if (!gate) return;
	// published-link-scene: our work leaves, the host's scene is the one on screen now
	noteSceneLeft();
	const group = get(objectsGroup);
	/** @type {any} */
	const controls = get(TControls);
	for (const uuid of gate.uuids) {
		const object = group?.getObjectByProperty('uuid', uuid);
		if (!object) continue;
		if (controls?.object?.uuid === uuid) controls.detach();
		object.parent?.remove(object);
	}
	pokeScene();
	clearGraphs(); // H1: a cleared scene empties every graph document
}

/**
 * Write the backup of the scene as it is NOW: the question can stay open for minutes while the person goes on
 * working, and the sweep takes that work too. Null when it could not be saved (too big, storage full).
 * @param {string} name @returns {Promise<any>}
 */
async function saveBackup(name) {
	try {
		return await persistSession(buildSessionPayload(name));
	} catch (error) {
		console.log('The backup could not be saved: ' + error);
		return null;
	}
}

/**
 * Stash: the backup FIRST, and only then the sweep, the answer and (`travel`) the other room. Our gate stays closed
 * while the backup is written, so nothing leaves or arrives half way, and the arrival ask goes out with it open.
 * @param {(after: () => void) => Promise<void>} [travel] `joinRoom` for this gate's room: it asks for the room's state itself
 */
async function stashAndJoin(travel) {
	const mine = gate;
	if (!mine || mine.done) return;
	const payload = await saveBackup(mine.backupName);
	if (gate !== mine || mine.done) return; // answered or gone while it was being written
	if (!payload) {
		// 141.2: no backup, no sweep — and the question comes back, or this peer would be held with nothing to answer
		showToast('Your scene was kept: it could not be stashed, so nothing was cleared.');
		mine.reask?.();
		return;
	}
	shareVerdicts.set(mine.room, 'stashed');
	const finish = (/** @type {{refetch?: boolean}} */ opts) => {
		// drop OUR pre-connect objects locally WITHOUT broadcasting deletes —
		// anything that already arrived from the peer stays untouched
		sweepGateWork();
		showToast('Stashed to Sessions: ' + payload.name);
		resolveGate(opts);
	};
	if (travel) await travel(() => finish({ refetch: false }));
	else finish({});
}

/**
 * Gatekeeper for the handshake state requests. Runs the reply immediately
 * when no choice is needed (empty scene on either side, or already answered);
 * otherwise queues it behind the Share/Stash toast.
 *
 * A3 MADE IT SCENE-AWARE. The old question — "share your objects or stash them?" — has
 * exactly one answer shape because it assumed one world. Once two peers can stand in two
 * scenes it is the wrong question twice over: it never names the scene the objects would
 * land in, and it offers no way to decline, so the only route to "leave me where I am"
 * was to leave the prompt on screen forever and never sync anything again.
 *
 * M is OUR ROOM, T is THEIRS, and the table is five rows.
 *
 * R22 ROUND 36 (rooms) — ROOMS, NOT NAMES. Every row below used to be written in scene
 * NAMES, with `''` meaning "no evidence of a split" — the same only-on-evidence rule the
 * gates used, and wrong in the same place. The caller now resolves both sides through
 * `peerScenes.roomOf` and hands us ROOMS: a named scene is its own name, the session's
 * unnamed world is `UNNAMED_ROOM_TOKEN`, and only a peer we have never heard from is
 * still `''`. The NAMES ride along as `mineName`/`theirName` for the two questions that
 * are genuinely about a name rather than a room (see `hereName`/`roomName` below).
 *
 *   1. we hold NOTHING  ->  reply at once (and adopt T if they are the peer we joined).
 *      There is no merge to consent to; the world arriving is the only world there is.
 *   2. M != T and they are NOT the peer we joined  ->  WITHHOLD, silently. This is the
 *      HOST-SIDE half, and silence is the whole point: nothing of ours is at stake, they
 *      are the one who wandered off, and asking US about THEIR situation is how you get
 *      two prompts for one decision. Their side owns the verdict, and when they act on it
 *      their arrival re-sync collects everything this row refused.
 *   3. M != T and they ARE the peer we joined  ->  the three-option ask. This is the only
 *      row where a person is genuinely being asked to leave a scene, so it is the only
 *      one that offers STAY.
 *   4. GONE, and its disappearance is the whole of R22 round 36 (rooms). It read "we are
 *      UNNAMED and they are named -> two options, NO STAY", and its own note said why:
 *      "an unnamed scene cannot be ISOLATED (only-on-evidence: an empty scene is not
 *      evidence of being elsewhere), so a Stay button here would promise a separation the
 *      gate cannot deliver." That sentence was the BUG, written down as a design note —
 *      the same hole that let a shared private scene pour into an unnamed host's world.
 *      The unnamed world is a ROOM now, with the host's identity, so the gate CAN deliver
 *      the separation and a split is a split: an unnamed peer facing a named one falls
 *      into row 3 when it joined them (three options, Stay included) or row 2 when it did
 *      not (silent withhold, their decision to make). Nothing was lost with the row —
 *      "writing your work into a named document deserves the question" is exactly what
 *      row 3 asks, and it now asks it with the third answer that was missing.
 *   5. same room (both named the same, or both unnamed)  ->  exactly today's behaviour:
 *      both sides non-empty is the classic Share/Stash merge, anything else replies.
 *
 * @param {'objects'|'nodes'} kind @param {string} sender
 * @param {{otherCount?: number, theirScene?: string, theirName?: string, theirHash?: string, fromHost?: boolean, mineScene?: string, mineName?: string, arriving?: boolean, back?: boolean, known?: any, theyReloaded?: () => boolean, remove?: (uuid: string, at?: number) => void, want?: (uuids: string[]) => boolean}|number} [opts]
 *   a bare number is read as `otherCount` — the pre-A1 shape, kept so no call site can
 *   silently pass a count into a field that ignores it. R22 round 36 (rooms):
 *   `mineScene`/`theirScene` are ROOMS and `mineName`/`theirName` are scene NAMES; a
 *   caller that passes only the old fields is read exactly as it was, because the names
 *   DEFAULT to the rooms and a build that never sends the token never sees one.
 */
export function deferUntilShareChoice(kind, sender, opts = {}) {
	/** @type {{otherCount?: number, theirScene?: string, theirName?: string, theirHash?: string, fromHost?: boolean, mineScene?: string, mineName?: string, arriving?: boolean, back?: boolean, known?: any, theyReloaded?: () => boolean, remove?: (uuid: string, at?: number) => void, want?: (uuids: string[]) => boolean}} */
	const context = typeof opts === 'number' ? { otherCount: opts } : opts || {};
	const { otherCount = 0, theirScene = '', theirHash = '', fromHost = false, mineScene = '', arriving = false, back = false } = context;
	// `??`, never `||`: an explicit empty NAME beside a non-empty room is the whole point
	// of the pair (we are standing in the session's world, which has no name).
	const theirName = String(context.theirName ?? theirScene ?? '').trim();
	const mineName = String(context.mineName ?? mineScene ?? '').trim();
	const group = get(objectsGroup);
	const count = group?.children.length ?? 0;
	// M and T — the two ROOMS the whole table is written in.
	//
	// `asRoom` TRIMS EVERYTHING EXCEPT THE TOKEN, and that exception is load-bearing: the
	// unnamed room's label is deliberately a string no typed scene name can be (a LEADING
	// SPACE), so trimming it turns it into the perfectly ordinary scene name "unnamed" —
	// which the connect decision then hands to `joinRoom`, and the joiner adopts as its
	// scene. MEASURED that way: connect-decision read `the joiner claims no scene name
	// ("unnamed")` red, its Dismiss ending stranded (the joiner sat in a room of its own
	// called "unnamed" while the host stood in the real unnamed world, so the host's reply
	// was gated away and never arrived). A legacy caller never sends the token, so the trim
	// it always had is what it still gets.
	const asRoom = (/** @type {string | undefined} */ v) =>
		v === UNNAMED_ROOM_TOKEN ? v : String(v ?? '').trim();
	const here = asRoom(mineScene);
	const room = asRoom(theirScene);
	// …and the two NAMES, which are a different question and are asked in exactly two
	// places: "has THIS scene ever been saved" (the connect decision, which must not read
	// an adopted room as a save) and "which scene does Bring travel to" (the unnamed room
	// is not a scene, so there is nothing to travel to and `joinRoom` clears instead).
	const hereName = here === UNNAMED_ROOM_TOKEN ? '' : mineName;
	const roomName = room === UNNAMED_ROOM_TOKEN ? '' : room;
	// …and how each is SPOKEN, because the token must never reach a person.
	const hereLabel = here === UNNAMED_ROOM_TOKEN ? "the session's world" : '"' + here + '"';
	const roomLabel = room === UNNAMED_ROOM_TOKEN ? "the session's world" : '"' + room + '"';
	// DEMONSTRABLY different rooms: two rooms that disagree. An ABSENT row is still the one
	// answer that is no evidence at all (`roomLabelOf` answers '' for a peer we have never
	// heard from), so an older build allows exactly as it always did.
	const split = !!here && !!room && here !== room;
	if (gate && !gate.done) {
		gate.senders[kind].add(sender); // a dialog is already open — queue behind it
		return;
	}
	// ---- ROW 1: we hold nothing ------------------------------------------------
	if (count === 0) {
		// A1 ADOPTION. We hold NOTHING and the peer we joined is standing in a named
		// scene, so the world about to arrive down this handshake IS that scene — there
		// is no other world it could be. Without this a joiner who never travelled keeps
		// `currentLevel === null` for the whole session: it shows no name, it publishes an
		// empty `atscene` row, and every scene-aware read on BOTH sides answers "no
		// evidence" about the most ordinary peer there is.
		//
		// Through a DYNAMIC import, because levels.js imports THIS module (applySession)
		// and a static edge back would close the cycle. Fire-and-forget: a name is
		// presentation and the objects are the point, so the reply never waits on it.
		//
		// R22 round 36 (rooms): the NAME, never the room. Adoption writes `currentLevel`,
		// and a room label is not something a person can be standing in — adopting the
		// unnamed room's private token would name this joiner's world after it, gate it
		// away from the very host it just joined, and put the token on screen. Measured
		// exactly that way before the split: the joiner took nothing.
		// no objects is not nothing: a menu, a graph or notes made before joining go into Sessions, since the host's
		// scene lands on them (built now, before anything of theirs can arrive)
		if (fromHost && kind === 'objects' && !keptBefore.has(sender) && sceneHasWork())
			void persistSession(buildSessionPayload('Before joining ' + nameOf(sender) + ' ' + new Date().toLocaleTimeString()), { listOnly: true }).then(
				(saved) => saved && showToast('What you made before joining is in Sessions: ' + saved.name),
				() => showToast('What you made before joining could not be kept in Sessions')
			);
		if (fromHost && kind === 'objects') keptBefore.add(sender); // from here on it is the session's scene
		// published-link-scene: an empty joiner takes the host's scene, so the link we last
		// published (another scene's) is no longer this one's
		if (fromHost) noteSceneLeft();
		if (fromHost && theirName) {
			// the world arriving is the host's scene: whatever embed lists this device still
			// held belong to another one (the lists are not on the wire, so none arrive)
			embedRestore(null);
			// the hash goes along because the caller has it, and it is what the next
			// phase's "same scene, same version?" question will be asked with. Adoption
			// itself deliberately does not store it — a joiner loaded no file.
			import('./levels')
				.then((m) => m.adoptSceneIdentity(theirName, theirHash))
				.catch(() => {});
		}
		replyTo(kind, sender);
		// R22 round 33: no decision is coming (we hold nothing to decide about), so
		// whatever our own handshake withheld is owed now. A no-op unless it withheld.
		askDeferredState(sender);
		return;
	}

	// ---- BACK: the link came back through the reconnect check ----------------
	// `back` is OUR record (peerHandler's `cameBack`), never a field off the wire: this peer was in this session,
	// its page or ours reloaded, and the link proved it with the secret the host gave it. What each side holds is
	// the session's scene, so there are not two worlds to merge and nothing to ask. The reply is the plain one
	// (add-only, never `override`): a reloaded host that dismissed its restore gets the session's scene back from
	// its guests, and a host that restored keeps it (the uuids are the same). No verdict is recorded.
	// Reconnect keeps the newest copy: toward a peer this page saw go away and prove itself back (its page reloaded), and on
	// a later heal of this link, the reply replaces, so a host that restored an older copy ends with the session's
	// scene; the page that reloaded answers add-only as before, and takes the removals the asker names.
	if (back && !split) {
		// `theyReloaded` (peerHandler): we saw this peer go away and prove itself back; taken here, by the reply it shapes
		replyTo(kind, sender, kind === 'objects' ? healOpts(sender, context, context.theyReloaded?.() === true || arriving) : {});
		askDeferredState(sender);
		return;
	}

	// ---- the standing verdict for THAT room ------------------------------------
	// Answered once, honoured for every later request out of the same scene — which is
	// what makes a Stay stick: `getnodes` follows `getobjects` by milliseconds, and a
	// per-call decision would re-ask the question the user has just answered.
	const verdict = shareVerdicts.get(room);
	if (verdict === 'stayed' && split) return; // decided: not from over there
	if (verdict === 'shared' || verdict === 'stashed') {
		// R22 round 32 — A STANDING VERDICT DECIDED *WHETHER* WE ANSWER, NOT *HOW*. This
		// short-circuit sits ABOVE the ARRIVING row below, so without the flag here an
		// arrival heal degrades silently to the old add-only reply for any room we have
		// already answered once — which is every travel BACK into a room we agreed to share
		// with, the case the arrival re-sync exists for. The verdict is consent to send this
		// peer our scene; sending it as a heal is the same bytes with one more field.
		replyTo(kind, sender, arriving ? (kind === 'objects' ? healOpts(sender, context, true) : { override: true }) : {});
		askDeferredState(sender); // R22 round 33 — answered already, so nothing is deferred
		return;
	}

	// ---- ROW 2: the HOST-SIDE silent withhold ----------------------------------
	// They are somewhere else and they did not join US, so this is their decision to make
	// and they are already being asked. Nothing is queued: a queued reply would fire the
	// moment some unrelated gate resolved, which is precisely the leak this row closes.
	if (split && !fromHost) return;

	// ---- ARRIVING: they just travelled INTO our room ----------------------------
	// A traveller loads the room's scene file and then asks for what has happened since
	// (`resyncRoomPeers`), so it asks while HOLDING objects - which is exactly the shape
	// every row below reads as "two worlds are merging". It is not: what they hold is OUR
	// scene, out of OUR project, and asking us to consent to it would put a prompt in
	// front of everybody in the room every time somebody walked in.
	//
	// It is a CLAIM, not a proof, and that is fine: the row above has already established
	// we are in the same room, and inside one room the only thing this skips is a merge
	// question whose honest answer is Share. It records NO verdict - nothing was decided.
	//
	// R22 round 32 - AND IT IS THE ONE REPLY THAT MAY OVERWRITE. `createObject` DEDUPES BY
	// UUID, so the plain reply only ever ADDS what the traveller is missing: a box both
	// sides hold keeps the pose the .tpscene was saved with, forever, and the two peers
	// stand in one room looking at different worlds. Every other row is a MERGE of two
	// authored worlds, where overwriting somebody's object would be the wrong answer -
	// but this row has already decided the traveller is holding a snapshot of OUR scene,
	// and the live room is what it came to catch up with. `override` is additive on the
	// wire and only reaches builds that sent `arriving` in the first place.
	if (arriving) {
		replyTo(kind, sender, kind === 'objects' ? healOpts(sender, context, true) : { override: true });
		askDeferredState(sender); // R22 round 33 — a traveller is not a decision either
		return;
	}

	const objects = count + ' object' + (count === 1 ? '' : 's');
	// R22 round 32 — SAY WHAT THE UNNAMED CASE ACTUALLY IS. Rows 4 and 5 are the two that
	// can be reached with no name on our side, and the person there is being asked to merge
	// without being told the thing that decides it: an unsaved scene is not a room (an empty
	// name is no evidence of a split), so their world and the asker's are already counted as
	// one. The second sentence is the round-32 fix speaking for itself — the ask now holds
	// BOTH directions, so nothing has moved yet and answering is the only thing that moves it.
	// R22 round 36 (rooms) CORRECTED THE FIRST SENTENCE, which said "unsaved scenes all
	// count as one shared room" — true of round 32's gate and false of this one. An unsaved
	// scene is the SESSION'S world (the host's, whatever it is called), which is a room like
	// any other; what has not changed is that you are standing in it with them, which is the
	// fact the person answering needs.
	const unnamed = hereName
		? ''
		: 'This scene is unsaved, so you are standing in the session\u2019s own world rather than one of your own. ';
	const held = hereName
		? ''
		: ' Nothing of yours leaves this screen, and nothing of theirs arrives, until you answer.';
	// R22 round 33: the BACKUP'S NAME is the caller's, because the two questions bank it
	// for different reasons — a Stash is work you meant to keep separate, a Dismiss is work
	// you said goodbye to and may still want back. The payload itself is built when the
	// person answers (`saveBackup`), so an edit made while the question is open is in it.
	const openGate = (/** @type {string} */ backupName) => {
		gate = {
			senders: { objects: new Set(), nodes: new Set() },
			backupName: backupName + ' ' + nameOf(sender) + ' ' + new Date().toLocaleTimeString(),
			uuids: (group?.children ?? []).map((/** @type {any} */ child) => child.uuid),
			room,
			theirHash,
			done: false
		};
		gate.senders[kind].add(sender);
	};
	// 15-P2, and it still holds with three buttons: a STICKY prompt with NO ✕. This
	// decides whether the user's work merges into somebody else's scene, so nothing may
	// decide it implicitly — the 14s auto-share could silently publish a scene they meant
	// to stash, and a dismiss-that-shares would be the same trap smaller.
	// mac-play-sim-successor-2: and a question that BLOCKS PLAY reaches a player in Play. Until it is answered the
	// joiner gets nothing of this room (gateHolds: the game's moves included, so it sees a frozen game), and a host in
	// Play never saw the toast (Play hides #editor-chrome). #717's Play notice option mirrors the same sticky card,
	// the same words and buttons, no close, into PlayNotices; a press there answers it here too. The `any` keeps this
	// line typed on a base without #717 (there showInfoToast takes five arguments and the option is not read).
	const ask = (/** @type {string} */ text, /** @type {any[]} */ actions) => {
		const show = () => showInfoToast('share-or-stash', text, actions, undefined, true, { play: 'hand', offer: 'scene-share' });
		if (gate) gate.reask = show;
		show();
	};
	const bring = {
		label: 'Bring into ' + roomLabel,
		action: () => {
			shareVerdicts.set(room, 'shared');
			dismissToastById('share-or-stash');
			// ADOPT FIRST, REPLY SECOND, and that order is load-bearing: our reply is
			// scene CONTENT, and the peer receiving it runs the same room gate we do —
			// while our `atscene` row over there still names the scene we came from,
			// every object we send is DROPPED ON ARRIVAL. Adoption publishes the new row
			// down the same ordered conn, so the reply lands behind it.
			//
			// NO refetch here: `joinRoom` ends in `resyncRoomPeers`, which asks the whole
			// destination room for full state with `arriving` set — a strictly better ask
			// than this one, and asking twice would send the burst twice.
			void joinRoom(roomName, theirHash, () => resolveGate({ refetch: false }));
		}
	};
	const stash = {
		label: 'Stash & join ' + roomLabel,
		action: () => {
			dismissToastById('share-or-stash');
			// joinRoom's own `resyncRoomPeers` is the arrival ask, asked once: the stash is written
			// and our gate is open by then, or the reply would be dropped by our own gate.
			void stashAndJoin((after) => joinRoom(roomName, theirHash, after));
		}
	};

	// ---- ROW 3: a real fork — their scene, our work, our call -------------------
	if (split) {
		openGate('Stashed before joining');
		ask(
			'Share your ' + objects + ' into ' + roomLabel + ', stash them to a session first, or stay in ' + hereLabel + '?',
			[
				bring,
				stash,
				{
					label: 'Stay in ' + hereLabel,
					action: () => {
						shareVerdicts.set(room, 'stayed');
						dismissToastById('share-or-stash');
						// SEND NOTHING — not even an empty `loading: 0`. Withholding is the
						// honest signal here; a zero-length sync would claim we had answered
						// and had nothing, which is a different and untrue statement.
						if (gate) gate.done = true;
						gate = null;
					}
				}
			]
		);
		return;
	}

	// ---- ROW 5 FAST PATH: they hold nothing ------------------------------------
	// LIFTED ABOVE the connect decision, and deliberately: taking your scratch world to a
	// friend who has nothing is the flow this whole feature must not break. There is no
	// merge, so there is nothing to decide. R22 round 36 (rooms): the test is `!roomName`
	// — "the room they are in has no name" — which is what `!room` meant when this table
	// was written in names. Reading the ROOM here would never fire, since the unnamed room
	// is a non-empty token by construction.
	if (!roomName && !otherCount) {
		shareVerdicts.set(room, 'shared'); // we shared into the space
		replyTo(kind, sender);
		askDeferredState(sender); // R22 round 33 — no decision is coming
		return;
	}

	// ---- R22 ROUND 33: THE CONNECT DECISION ------------------------------------
	// Rows 4 and 5, but only when the asker is the peer we JOINED and only when our own
	// scene has never been saved. Two people both holding unmerged objects in untitled
	// scenes is a state with no use, so the question with an answer replaces the question
	// without one: your work has no identity to be merged INTO, so save it or let it go —
	// and if neither, this connection was a mistake and should end.
	//
	// A MODAL (`showChoice` -> ConfirmModal, the app's one truly modal dialog) rather than
	// the sticky toast the other rows use, because unlike them it can END THE SESSION, and
	// a dialog whose ✕ disconnects may not be something you click past by accident. Every
	// way out — the labelled button, Esc, the backdrop — resolves through the same cancel
	// path, which is why the copy says so out loud.
	//
	// Everything else in this table is untouched: row 1's adoption, row 2's silent
	// withhold, row 3's three options, the arriving branch, both verdict short-circuits and
	// the HOST-side row 5 (`fromHost` false) all read exactly as they did. They are the
	// backstop against a peer on an older build, and against this branch being bypassed.
	// R22 round 36 (rooms): the NAME, not the room. `connectDecisionApplies` asks whether
	// OUR scene has ever been saved — an unnamed joiner that resolves into the host's named
	// room has still saved nothing, and reading the room here would silently retire the
	// whole connect decision.
	if (connectDecisionApplies(fromHost, hereName)) {
		openGate('Dismissed before joining');
		// the NAME again: this question's answers TRAVEL (`joinRoom`), and its copy names
		// the scene it would put your work into — the unnamed room is neither
		void askConnectDecision(sender, roomName, theirHash, count);
		return;
	}

	// ---- ROW 4 IS GONE (R22 round 36, rooms) — see the table's own note ---------
	// It sat here, and every state that reached it now reaches row 3 or row 2 above,
	// because an unnamed peer beside a named one is a SPLIT and the gate can hold it.

	// ---- ROW 5: one room — exactly what this gate always did --------------------
	if (!otherCount) {
		shareVerdicts.set(room, 'shared'); // we shared into the space
		replyTo(kind, sender);
		askDeferredState(sender); // R22 round 33 — no decision is coming
		return;
	}
	openGate('Stashed before joining');
	ask(
		unnamed + 'Share your ' + objects + ' with ' + nameOf(sender) + ', or stash them to a session first?' + held,
		[
			{
				label: 'Share',
				action: () => {
					shareVerdicts.set(room, 'shared');
					resolveGate();
				}
			},
			{
				label: 'Stash',
				action: () => {
					dismissToastById('share-or-stash');
					void stashAndJoin();
				}
			}
		]
	);
}

// ---- R22 round 33: the connect decision ------------------------------------------------

/**
 * IS THE CONNECT DECISION THE QUESTION FOR THIS PEER? Two callers, and they must agree or
 * the deferral and the dialog fall out of step: `deferUntilShareChoice` below, and
 * `sendHandshake` in peerHandler, which withholds its content half on the strength of it.
 *
 * The one thing peerHandler cannot know at handshake time is the other side's object
 * COUNT, which is why the row-5 fast path is a separate test at the call site: an empty
 * peer never asks anything, so a handshake deferred for one is released the moment its
 * `getobjects` arrives and takes the fast path.
 * @param {boolean} fromHost is this the peer whose session we joined
 * @param {string} here our own scene name — '' when it has never been saved
 * @returns {boolean}
 */
export function connectDecisionApplies(fromHost, here) {
	if (!fromHost) return false; // a peer that joined US decides nothing about our scene
	if (get(mergeOnConnect)) return false; // opted back into the classic Share/Stash merge
	if (String(here ?? '').trim()) return false; // a named scene has an identity to merge into
	return localSceneCount() > 0; // and nothing at stake means nothing to ask
}

/** The decision is over, however it ended. Clearing this is what releases sharedLibrary's
 * held auto-download. @returns {void} */
function finishDecision() {
	pendingConnectDecision.set(null);
}

/**
 * THE QUESTION ITSELF. Opened by the gate above, resolved into one of three endings that
 * all leave the world in a state somebody chose.
 * @param {string} sender @param {string} room @param {string} theirHash @param {number} count
 */
async function askConnectDecision(sender, room, theirHash, count) {
	const mine = gate; // the gate this question owns — see the staleness test below
	pendingConnectDecision.set({ peerId: sender });
	const objects = count + ' object' + (count === 1 ? '' : 's');
	const theirs = room ? '"' + room + '"' : 'their scene';
	const answer = await showChoice({
		title: nameOf(sender) + ' approved your connection',
		message:
			'You have ' +
			objects +
			' in a scene that was never saved. Peers tell worlds apart by scene name, so an unsaved one cannot be a room of its own. Joining puts your work into ' +
			theirs +
			'. Save this scene to your library and join clean, or dismiss your changes. A backup goes to Sessions, so nothing is lost either way. Closing this dialog disconnects instead, and leaves your scene exactly as it is.',
		choices: [
			{ value: 'save', label: 'Save scene & connect' },
			{ value: 'dismiss', label: 'Dismiss changes' }
		],
		// EVERY way out means the same thing. ConfirmModal resolves Esc, the backdrop and
		// this button through one cancel path, so making them differ is not on offer — and
		// the least surprising thing they can all mean is the one the copy names.
		cancelLabel: 'Disconnect'
	});
	// the connection can die while a dialog is up (the host leaves, the link drops), and
	// `showChoice` also resolves a dialog that a SECOND dialog replaced
	if (gate !== mine || !gate || gate.done) return finishDecision();
	if (answer === 'save') return void saveAndJoin(sender, room, theirHash);
	if (answer === 'dismiss') return void dismissAndJoin(sender, room, theirHash);
	disconnectFromDecision(sender);
}

/**
 * DISMISS: the stash machinery with a different name on the backup. Records NO verdict —
 * after the sweep we hold nothing, and row 1 answers everything from here.
 * @param {string} sender @param {string} room @param {string} theirHash
 */
async function dismissAndJoin(sender, room, theirHash) {
	if (!gate || gate.done) return finishDecision();
	const mine = gate;
	const payload = await saveBackup(mine.backupName);
	if (gate !== mine || mine.done) return finishDecision();
	// 141.2: no backup, no sweep — fall back to the dialog's own Disconnect, which leaves the scene as it is
	if (!payload) return disconnectFromDecision(sender);
	const done = () => {
		sweepGateWork();
		showToast('Your changes were dismissed. A backup is in Sessions: ' + payload.name);
		finishDecision();
	};
	if (room) {
		// row 4 — TAKE THE ROOM FIRST, for the reason Bring/Stash spell out: our reply is
		// scene content, and while our `atscene` row over there still names another scene
		// every object we send is dropped on arrival. `refetch: false` because joinRoom
		// ends in `resyncRoomPeers`, which is the better ask.
		await joinRoom(room, theirHash, () => {
			done();
			resolveGate({ refetch: false });
		});
		return;
	}
	done();
	resolveGate();
}

/**
 * SAVE: hand over to the Explorer's own inline naming — the round-31 handoff, moved here
 * whole — and finish the join once a name lands.
 *
 * The save is the ONE place this differs from an ordinary one: it must not record the C4
 * publish consent. Saving a scene in order to LEAVE it is not the act of publishing it to
 * the room ("it should not share any changes unless I choose"), so the arm carries
 * `consent: false` all the way to `saveSceneAsLevel`, whose `noteSceneOpened` is the
 * single thing that widens the outbound manifest scope.
 * @param {string} sender @param {string} room @param {string} theirHash
 */
async function saveAndJoin(sender, room, theirHash) {
	if (!gate || gate.done) return finishDecision();
	// WAIT FOR THE MODAL TO REALLY BE GONE: closing a <dialog> restores focus to whatever
	// held it, and arming the naming card before that lands hands the user a field that
	// looks ready and swallows every keystroke (peerApproval measured it).
	await modalClosed();
	// armed the way projectFile's bootstrap arms it: open the Explorer, make it the VISIBLE
	// dock panel (the card is useless behind the Flow tab), then hand it the write-once
	// request and let it own the input. Inventing a name here would be worse than asking.
	explorerClose.set(false);
	bottomDockActive.set('explorer');
	armExplorerSceneSave(null, { consent: false });
	showToast('Name your scene in the Explorer. You join as soon as it is saved.');
	/** @type {any} */
	let levels = null;
	try {
		levels = await import('./levels');
	} catch {
		/* the naming cannot happen without it — fall through to the offer below */
	}
	const named = levels ? await waitForSceneName(levels.currentLevel) : false;
	if (!gate || gate.done) return finishDecision(); // torn down while they were typing
	if (!named) {
		// ABANDONED. The gate is still holding both directions, so the decision has not
		// been dropped — it has to be reachable again, and a sticky info toast with the
		// same three answers is the share-or-stash shape for exactly that.
		offerDecisionAgain(sender, room, theirHash);
		return;
	}
	// the save wrote the whole world into a library scene, so the live copy has a home to
	// come back from. No second backup: `stashAndJoin`'s session would be the same bytes.
	sweepGateWork();
	showToast('Scene saved. Joining ' + nameOf(sender) + ' with a clean scene.');
	if (room) {
		await joinRoom(room, theirHash, () => {
			finishDecision();
			resolveGate({ refetch: false });
		});
		return;
	}
	// ROW 5 — LET THE SAVED NAME GO. `saveSceneAsLevel` writes it into `currentLevel`, and
	// that publishes an `atscene` row: standing in the host's unnamed world while claiming
	// to be in "Mine" is a lie every room-aware read would then believe, and the bytes that
	// name describes are not the ones on screen. The projectFile OPEN precedent.
	levels.currentLevel.set(null);
	finishDecision();
	resolveGate();
}

/**
 * The naming was abandoned. The question stands, so put it back where it can be answered.
 * @param {string} sender @param {string} room @param {string} theirHash
 */
function offerDecisionAgain(sender, room, theirHash) {
	showInfoToast(
		'connect-decision',
		'Your scene was not saved, so nothing has moved either way yet. ' +
			nameOf(sender) +
			' is connected and waiting.',
		[
			{
				label: 'Save scene & connect',
				action: () => {
					dismissToastById('connect-decision');
					void saveAndJoin(sender, room, theirHash);
				}
			},
			{
				label: 'Dismiss changes',
				action: () => {
					dismissToastById('connect-decision');
					void dismissAndJoin(sender, room, theirHash);
				}
			},
			{
				label: 'Disconnect',
				action: () => {
					dismissToastById('connect-decision');
					disconnectFromDecision(sender);
				}
			}
		],
		undefined,
		true
	);
}

/**
 * DISCONNECT: drop the gate the way Stay drops it — SEND NOTHING, not even an empty
 * `loading: 0`, which would claim we had answered and had nothing — and then leave the
 * session through the same call the Connect pill's own Disconnect makes.
 * @param {string} sender
 */
function disconnectFromDecision(sender) {
	const who = nameOf(sender); // read BEFORE leaving: the roster is what names a peer
	if (gate) gate.done = true;
	gate = null;
	deferredHandshakes.delete(sender);
	finishDecision();
	try {
		/** @type {any} */ (get(peers))?.leaveSession?.();
	} catch {}
	showToast('Disconnected from ' + who + '. Your scene is unchanged. Connect again any time.');
}

/**
 * A3 — TAKE THE ROOM, THEN DO THE THING THAT HAD TO WAIT FOR IT.
 *
 * Adoption is `levels.adoptSceneIdentity` (the NAME and nothing else — see its comment
 * for why no hash), and writing `currentLevel` is what publishes our new `atscene` row.
 * `after` runs once that has happened, which matters for anything that SENDS: the room
 * gate on the far side drops scene content from a peer whose row still names another
 * scene, so a reply issued a moment early is silently discarded.
 *
 * Then the arrival re-sync, for the mirror-image reason: while our row said elsewhere,
 * every reply THEY owed us was withheld by their own gate, so walking in means asking
 * again for the state we could not be given.
 *
 * Both imports are DYNAMIC: peerScenes -> levels -> sessions is a real cycle, and a
 * static edge either way TDZ-crashes the SSR prerender.
 * @param {string} room @param {string} hash @param {() => void} after
 */
async function joinRoom(room, hash, after) {
	try {
		const m = await import('./levels');
		// R22 round 36 (rooms): an EMPTY room here is the session's unnamed world, which has
		// no identity to adopt — becoming unnamed IS how you stand in it, and `currentLevel`
		// publishes the row that says so. (Every caller passes a NAME or this.)
		if (room) m.adoptSceneIdentity(room, hash);
		else m.currentLevel.set(null);
		noteSceneLeft(); // published-link-scene: we stand in the room's scene now
	} catch {}
	try {
		after();
	} catch {}
	try {
		const p = await import('./peerScenes');
		// `resyncRoomPeers` needs a name (it asks the peers standing in ours), so the unnamed
		// room asks for itself: everybody this gate does not read as elsewhere.
		if (room) p.resyncRoomPeers();
		else askUnnamedRoomForState(p);
	} catch {}
}

/**
 * R22 round 36 (rooms) — THE ARRIVAL ASK FOR A ROOM WITH NO NAME.
 *
 * `rejoinSession`'s ending, minus the wipe: Bring keeps the work it is bringing. Deliberately
 * WITHOUT `arriving` — that flag claims to be holding the room's own scene file, and what we
 * hold is our own world, which is exactly the thing the far side may still want to be asked
 * about.
 * @param {any} p the already-imported peerScenes module @returns {number} peers asked
 */
function askUnnamedRoomForState(p) {
	/** @type {any} */
	const peer = get(peers);
	const map = get(p.peerScenes);
	const host = get(sessionHost);
	let asked = 0;
	for (const [id, conn] of Object.entries(peer?.connections ?? {})) {
		/** @type {any} */
		const c = conn;
		if (!c?.open) continue;
		if (p.elsewhereThan(map, '', id, host)) continue;
		try {
			peer.requestFullState?.(c);
			asked++;
		} catch {}
	}
	return asked;
}
