/**
 * 2.0 NET-14: the answer to an incoming dial, moved out of peerHandler.svelte.js (`handleConnection`) as ONE
 * block, unedited: the order of the checks in here is security. Refusal dials first, then the protocol check,
 * the blocked list, the returning-link proofs, the approval card or the admission, and last the wiring.
 * This module never imports peerHandler: the PeerConnection comes in as `self`.
 */
import { log } from '$lib/diagnostics';
import { isRefusal } from '$lib/connectionState';
import { applyJoinRefusal } from '$lib/peerApproval';
import { WIRE_PROTO, protoOf, protoVerdict, setPeerFeatures, isRefuseMessage, clearOlderPeer } from '$lib/wireProto';
import { pauseToastText } from '$lib/inviteLimits';
import { resumeInviteJoins } from '$lib/inviteStore';
import { verifyInviteDial, dialingWithInvite, myKind, noteDialKind, noteJoinedVia, agentsAsGuests, isAgentPeer, inviteStillGood } from '$lib/inviteStore';
import { isBlocked, isHeldOut, requireApproval } from '$lib/peerModeration';
import { sessionHost, markPeerJoined, noteApprovalStarted, clearApprovalStarted, approvalStartedAt, APPROVAL_WINDOW_MS, MAX_PENDING_APPROVALS, roomIsFull } from '$lib/connectionState';
import { getAuthProvider, rolesInfo } from '$lib/cloudHooks';
import { confirmRosterRows } from '$lib/rosterOrigin';
import { noteWireDrop } from '$lib/wireErrors';
import { settleRejoin } from '$lib/rejoin';
import { HOST_OPEN_MS } from '$lib/rejoinLinks';
import { peers, userdata, pendingApprovals, waitingForApproval, showToast } from '../../stores/appStore';
import { armCard } from '../askArm.js';
import { get } from 'svelte/store';
import * as testSeams from '../testPlayers/seams.js';

/**
 * 27-E: keep the pending queue bounded, dropping the EXPIRED first and only then the
 * oldest still-live request. A missed request is worse than a stale card, so nothing is
 * dropped while there is room — this only decides who goes when there is not.
 * @param {any[]} approvals @returns {any[]}
 */
function boundApprovals(approvals) {
	if (approvals.length <= MAX_PENDING_APPROVALS) return approvals;
	const started = get(approvalStartedAt);
	const age = (/** @type {any} */ a) => Date.now() - (started[a.peerId] ?? 0);
	const expired = approvals.filter((a) => age(a) > APPROVAL_WINDOW_MS).sort((a, b) => age(b) - age(a));
	const live = approvals.filter((a) => age(a) <= APPROVAL_WINDOW_MS).sort((a, b) => age(b) - age(a));
	const drop = new Set();
	for (const a of [...expired, ...live]) {
		if (approvals.length - drop.size <= MAX_PENDING_APPROVALS) break;
		drop.add(a.peerId);
	}
	for (const peerId of drop) clearApprovalStarted(peerId);
	// the cards that stay slide up into the dropped one's place, on the dialling peer's timing: they wait again
	return approvals.filter((a) => !drop.has(a.peerId)).map((a) => armCard({ ...a }));
}

/** @param {any} self the PeerConnection @param {any} conn */
export function handleConnection(self, conn) {

	// 101 F1: A PROTOCOL REFUSAL DIAL — the far side speaks another session protocol and said so
	// in the metadata of a short dial (no data channel ever opens on a refused link). Read FIRST:
	// it also carries `joinresult: 'denied'`, which is what a build before this one understands.
	const refuseMeta = conn?.metadata?.refuse;
	if (refuseMeta && typeof refuseMeta === 'object') {
		const said = { type: 'refuse', reason: refuseMeta.reason, need: refuseMeta.need };
		// only an answer to a link WE asked for counts (a join request or a dial of ours); anything else is noise
		if (isRefuseMessage(said) && said.need !== WIRE_PROTO && self.protoAsked(conn.peer)) self.refuseProto(conn.peer, said.need, null, { told: true });
		else noteWireDrop(conn.peer, 'proto', 'refuse-dial');
		try { conn.close(); } catch {}
		return;
	}

	// 25-F: A REFUSAL DIAL. Its metadata IS the answer, so it is read here, before
	// anything below can treat an incoming conn from the host as the approval it
	// used to mean. Never whitelisted, never adopted, never wired — closed at once.
	if (isRefusal(conn?.metadata?.joinresult)) {
		const ended = applyJoinRefusal(conn.peer, conn.metadata.joinresult, conn.metadata.why);
		log('info', 'net', 'join refused', { peer: conn.peer, result: conn.metadata.joinresult, ended });
		try { conn.close(); } catch {}
		return;
	}

	// 101 F1: THE PROTOCOL CHECK, before anything below can whitelist, card or wire this conn.
	// Same protocol = everything below exactly as before. Different (or unreadable) = refused
	// here: the dialer hears it through a refusal dial (`jr` dials) and no data channel opens.
	// The host decides for a joiner; a mesh-fill dial meets the same rule at every peer.
	const theirProto = protoOf(conn?.metadata?.proto);
	if (protoVerdict(theirProto) !== 'ok') {
		log('info', 'net', 'protocol mismatch, refused', { peer: conn.peer, theirs: theirProto, mine: WIRE_PROTO });
		const hears = !!conn?.metadata?.jr;
		try { conn.close(); } catch {}
		// a blocked peer is refused as blocked (below), and a protocol that is not a number is closed quietly
		if (isBlocked(conn.peer)) {
			if (hears) self.sendJoinResult(conn.peer, 'removed', undefined, 'auto');
			return;
		}
		if (!Number.isInteger(theirProto)) {
			noteWireDrop(conn.peer, 'proto', 'dial');
			return;
		}
		self.refuseProto(conn.peer, theirProto, null, { dial: hears, unasked: !self.protoAsked(conn.peer) });
		return;
	}
	/** @type {any} */ (conn).__proto = theirProto;
	/** @type {any} */ (conn).__protoOk = true;
	self.peerProto.set(conn.peer, theirProto);
	setPeerFeatures(conn.peer, conn?.metadata?.features);
	self.prunePeerProto();
	// a peer we refused is back on our protocol (it reloaded): the refusal is history
	if (self.protoRefused.delete(conn.peer)) clearOlderPeer(conn.peer);

	// 55 A9: a peer REMOVED AND BLOCKED from this session. Refused before anything
	// below can whitelist it (an auth provider's auto-admit included), and told so when
	// its dial can hear a join result — "You were removed from this session".
	if (isBlocked(conn.peer)) {
		log('info', 'net', 'blocked peer refused', { peer: conn.peer });
		if (conn?.metadata?.jr) self.sendJoinResult(conn.peer, 'removed', undefined, 'auto');
		try { conn.close(); } catch {}
		return;
	}

	// our host's id while its page is away: between our own dials nothing on that id is let in (a
	// link from it is only taken while one of our dials is proving itself, and that link proves too)
	if (self.hostAway?.id === conn.peer && !self.rj.pending(conn.peer)) {
		/** @type {any} */ (conn).__rjRefused = true;
		try { conn.close(); } catch (e) { /* not open yet */ }
		return;
	}

	// A DIAL THAT SAYS IT COMES BACK (a guest after its reload, or after ours) is let in again
	// without a card ONLY once it has proven it holds the secret we gave it, on this link, before
	// anything crosses it either way. The secret is taken once; a dial that cannot prove it is a
	// stranger and goes the ordinary way below, with nothing different for it to read.
	if (!conn.__rjDone) {
		/** @type {any} */ (conn).__rjDone = true;
		if (conn?.metadata?.rj === 1 && !get(sessionHost)) self.rj.supersede(conn.peer);
		// "Require approval to join" overrides this admit like every other: the dial goes the ordinary way (a card) and
		// its secret is left where it is. A guest that came by an invite comes back only while that invite stands:
		// revoked, expired or forgotten, its secret is spent and it asks again.
		let back = conn?.metadata?.rj === 1 && !get(sessionHost) && myKind() !== 'agent' && !self.removedPeers.has(conn.peer) && !get(requireApproval)
			? self.rj.takeReturning(conn.peer)
			: null;
		if (back && back.inv && !inviteStillGood(back.inv)) {
			self.rj.putBack(conn.peer, false);
			self.rj.forget(conn.peer);
			back = null;
		}
		if (conn?.metadata?.rj === 1) log('info', 'net', 'a dial says it comes back', { peer: conn.peer, held: !!back, hosting: !get(sessionHost) });
		if (back && !roomIsFull(self) && !isHeldOut(conn.peer)) {
			const again = () => handleConnection(self, conn);
			self.rj.begin(conn.peer, 'host', back.s, {
				onOk: () => {
					self.rj.putBack(conn.peer, false); // proven: spent (a fresh one is issued on the greeting)
					/** @type {any} */ (conn).__rjOk = back;
					again();
				},
				onFail: () => {
					self.rj.putBack(conn.peer);
					if (conn.open === false) {
						// never opened (or gone): nothing more is read from it
						/** @type {any} */ (conn).__rjRefused = true;
						try { conn.close(); } catch (e) { /* not open */ }
						return;
					}
					again();
				}
			}, HOST_OPEN_MS);
			conn.on('open', () => self.rj.opened(conn, () => {}));
			conn.on('close', () => self.rj.closed(conn));
			self.wireData(conn);
			if (conn.open) self.rj.opened(conn, () => {});
			return;
		}
	}

	// Update approval status on expected connections
	let waiting = get(waitingForApproval);
	waiting.forEach(element => {
		if(element[0] === conn.peer) {
			// 27-E (audit M10): the row is REMOVED on approval, not mutated in place
			// with a discarded filter — the old shape grew one dead row per join for
			// the tab's lifetime, and mutating a store's array in place is how the
			// next reader gets a value nobody published.
			clearApprovalStarted(conn.peer);
			waitingForApproval.set(get(waitingForApproval).filter((/** @type {any} */ w) => w[0] !== conn.peer));
			element[1] = 'approved';

			// CN: OUR outbound request was approved — that peer is the session
			// host (first approval wins; null while hosting ourselves).
			if (!get(sessionHost)) sessionHost.set(conn.peer);
			self.approvedBy.add(conn.peer);
			confirmRosterRows(conn.peer); // 80a R1
			// Our own guests ask that peer too, and it decides: it approved us, not them.
			self.announceJoinedHost(conn.peer, undefined, conn);
			settleRejoin('joined'); // fix-agenttest 6: no-op unless this was the reload's dial

			// Show approved toast message
			// 55 A4: an invite's dial-back says the role it carried — no approval happened
			const invited = conn?.metadata?.invited;
			// the host's roster name when its row is here, the short id only as the fallback
			const hostLabel = (/** @type {any[]} */ (get(userdata)) ?? []).find((/** @type {any} */ u) => Array.isArray(u) && u[0] === element[0])?.[1]?.toString().trim() || String(element[0]).slice(0, 6).toUpperCase();
			if (invited || dialingWithInvite(conn.peer)) {
				showToast('Joined ' + hostLabel + "'s session by invite" + (invited === 'edit' ? '. You can edit.' : invited === 'view' ? '. View-only.' : '.'));
			} else
			// with roles active (cloud), joiners default to view-only — say so + link docs
			if (get(rolesInfo)) {
				showToast(hostLabel + ' approved your request. You joined with view-only access. An admin can grant edit access.', [{ label: 'Read more', action: () => { try { window.open('https://docs.theprototype.app', '_blank'); } catch {} } }]);
			} else {
				showToast(hostLabel + ' has approved your connection request.');
			}
			// waitingForApproval.set(waiting);
			// waitingForApproval.update((value) => value);
		}
	})
	//Trigger reactivity to hide connnection request toast
	waitingForApproval.update((value) => value);

	// This block prevents unauthorized peers from accessing data
	const users = get(userdata);
	let found = users.some(element => element[0] === conn.peer);

	// M1b (open-core): a cloud auth provider may pre-approve a known /
	// authenticated peer, skipping the manual Approve. Default — no provider
	// — keeps the whitelist + approval flow byte-identical.
	/** 29: the approval card's plugin label ("Ada wants to join Amber Mesa") */
	let knockLabel = '';
	// 55 A4: what the dial says it is — self-declared, so it decides intent and what the
	// host SEES (the robot on the card), never what anybody may do
	let dialKind = conn?.metadata?.kind === 'agent' ? 'agent' : undefined;
	if (dialKind) noteDialKind(conn.peer, dialKind);
	// 55 owner finding 1(a): an AGENT page is never anybody's host — nothing auto-admits through it
	// (no invite check, no plugin admit). A mesh dial that beat the roster takes the ordinary card
	// path and is let in when the host's roster names it, as on any page.
	const agentPage = myKind() === 'agent';
	if (!found) {
		const auth = agentPage ? null : getAuthProvider();
		try {
			// 55 A4: AN INVITE FIRST. The proof is checked here, by the one peer holding the
			// key, before any plugin is asked: a valid one admits with the role the link
			// carries (the cloud roles plugin grants it from `inviteGrantFor`); an invalid one
			// is NEVER auto-admitted — the normal card, saying why, and the host decides.
			const inviteMeta = conn?.metadata?.invite;
			/** @type {any} */
			let invite = null;
			if (inviteMeta !== undefined && !agentPage) {
				invite = verifyInviteDial(conn.peer, inviteMeta, self.peer.id, { kind: dialKind });
				log('info', 'net', 'invite dial', { peer: conn.peer, ok: invite.ok, reason: invite.ok ? undefined : invite.reason });
			}
			// a peer that came in by an AGENT invite is an agent whatever its dial says: the invite
			// record is this host's own, the dial's kind is only the dialer's claim
			if (!dialKind && isAgentPeer(conn.peer)) dialKind = 'agent';
			// 29 (rooms access): a provider with `decide(peerId, cloudMeta)` answers
			// 'admit' | 'deny' | {label} (knock). 'deny' refuses with no card — told to a
			// joiner that can hear it. Without `decide`, `authorize` as before.
			const cloudMeta = conn?.metadata?.cloud ?? null;
			// F-5: someone the host removed stays out (the setting would just let them back,
			// and so would an invite: a removal outranks the link they arrived with)
			if (self.removedPeers.has(conn.peer)) {
				if (conn?.metadata?.jr) self.sendJoinResult(conn.peer, 'denied', undefined, 'auto');
				conn.close();
				return;
			}
			// fix-agenttest 6: a guest that came back (its reload, or ours) and PROVED it on this link
			// (the relink above) — re-admitted as the auto-approve below does, no new card, with the
			// role an invite gave it
			let proven = /** @type {any} */ (conn).__rjOk;
			/** @type {any} */ (conn).__rjOk = undefined;
			// the proof took its time: the invite it came by is asked again, at the moment it counts
			if (proven?.inv && !inviteStillGood(proven.inv)) {
				self.rj.forget(conn.peer);
				proven = undefined;
			}
			if (proven && !roomIsFull(self) && !isHeldOut(conn.peer) && !get(requireApproval)) {
				found = true;
				self.cameBack.add(conn.peer);
				if (proven.role) self.invitedRoles.set(conn.peer, proven.role);
				const roster = /** @type {any[]} */ (get(userdata));
				if (!roster.some((/** @type {any} */ e) => e[0] === conn.peer))
					// 55 A7: an agent's row keeps saying so (slot 6), so no avatar is built
					userdata.set(/** @type {any} */ ([...roster, dialKind ? [conn.peer, '', '', null, null, null, { kind: dialKind }] : [conn.peer, '', '']]));
				// the HOST answers as an approval (roster + dial-back); a fellow guest just takes the
				// mesh link, as it would with the host's roster already in hand
				if (!get(sessionHost)) {
					self.send({ type: 'userdata', userdata: get(userdata) });
					self.approveDialBack(conn.peer);
				}
				log('info', 'net', 'a guest proved it is back, re-admitted', { peer: conn.peer });
			}
			// 61 G3: a bot this tab started, over its local link — admitted with no card and no toast
			const testBot = !found && !!testSeams.botAdmit?.(conn);
			// 71 AS4: an invite that did not check out is NEVER a card any more — it is counted in the
			// collapsed "N failed invite joins" row (the 12-card cap is for real requests). Paused or
			// re-joining too fast: the joiner is told why. The joiner of a failed proof keeps waiting,
			// and the host may still let them in from the row's Review.
			if (!found && !testBot && invite && !invite.ok) {
				const hears = !!conn?.metadata?.jr;
				if (invite.reason === 'paused' || invite.reason === 'slow') {
					if (hears) self.sendJoinResult(conn.peer, 'denied', { why: 'invite-' + invite.reason }, 'auto');
				}
				if (invite.justPaused) showToast(pauseToastText(invite.inWindow), [{ label: 'Resume now', action: resumeInviteJoins }]);
				conn.close();
				return;
			}
			const verdict = found
				? undefined
				: testBot
					? 'admit'
				: invite
					? invite.ok ? 'admit' : { label: knockLabel }
					: auth && typeof auth.decide === 'function' ? auth.decide(conn.peer, cloudMeta, { kind: dialKind }) : undefined;
			if (verdict === 'deny') {
				if (conn?.metadata?.jr) self.sendJoinResult(conn.peer, 'denied', undefined, 'auto');
				conn.close();
				return;
			}
			if (verdict && typeof verdict === 'object' && verdict.label) knockLabel = String(verdict.label).slice(0, 120);
			let authorized =
				!found &&
				(verdict !== undefined
					? verdict === 'admit'
					: !!auth && typeof auth.authorize === 'function' && auth.authorize(conn.peer));
			// 55 A4: AGENTS NEVER RIDE THE GUEST AUTO-ADMIT. A plugin's admit (guests join
			// automatically, a room code) becomes the card for a dial that says it is an agent,
			// unless the host ticked "Let AI agents join as guests". Only an invite skips it.
			if (authorized && !invite && dialKind === 'agent' && !get(agentsAsGuests)) {
				authorized = false;
				knockLabel = knockLabel || 'An AI agent wants to join (guests join automatically, but AI agents ask first)';
			}
			// 71 AS3: "Require approval to join" (this session) — nothing joins by itself, a working invite
			// included: the card, saying why. A bot this tab started is the tab's own and still admits.
			if (authorized && !testBot && get(requireApproval)) {
				authorized = false;
				knockLabel = invite?.ok ? 'Has a working invite link. You asked to approve everyone who joins' : knockLabel || 'You asked to approve everyone who joins';
			}
			if (authorized) {
				// the OSS build has no roles: an invite simply admits, and everyone edits
				if (invite?.ok) self.invitedRoles.set(conn.peer, get(rolesInfo) ? invite.role : 'edit');
				noteJoinedVia(conn.peer, invite?.ok ? 'invite' : 'guest');
			}
			if (authorized && roomIsFull(self) && conn?.metadata?.jr) {
				// 25-F: a plugin would let them in, but the mesh cannot take one more —
				// say so rather than auto-approving past the hard cap
				self.sendJoinResult(conn.peer, 'full', undefined, 'auto');
				conn.close();
				return;
			} else if (authorized) {
				found = true;
				// AUTO-APPROVE == the manual Approve: whitelist the peer, broadcast the
				// roster, and DIAL BACK. The joiner only leaves its "waiting for
				// approval" state on an INCOMING connection from us, so without the
				// dial-back it waits forever (the autoaccept join bug).
				const roster = /** @type {any[]} */ (get(userdata));
				if (!roster.some((/** @type {any} */ e) => e[0] === conn.peer)) {
					// 55 A7: an agent's row says so from the start (slot 6), so no avatar is built
					roster.push(dialKind ? [conn.peer, '', '', null, null, null, { kind: dialKind }] : [conn.peer, '', '']);
					userdata.set(roster);
				}
				get(peers).send({ type: 'userdata', userdata: get(userdata) });
				self.approveDialBack(conn.peer);
				if (!testBot) self.announceAutoAdmit(conn.peer, auth, cloudMeta, invite?.ok ? invite.role : undefined);
			}
		} catch (e) {
			console.error('cloud auth provider threw:', e);
		}
	}

	if (!found) {
		// If peer is not found, add it to the pending approvals
		var approvals = get(pendingApprovals);
		// 25-F: remember whether this dial can HEAR a refusal (see denyPeer). A re-dial
		// refreshes the answer on the card that is already there.
		const hearsNo = !!conn?.metadata?.jr;
		const known = approvals.find(toast => toast.peerId === conn.peer);
		if (known && (known.hearsNo !== hearsNo || (knockLabel && known.label !== knockLabel) || (dialKind && known.kind !== dialKind))) {
			pendingApprovals.set(/** @type {any} */ (approvals.map((/** @type {any} */ a) => (a.peerId === conn.peer ? armCard({ ...a, hearsNo, ...(knockLabel ? { label: knockLabel } : {}), ...(dialKind ? { kind: dialKind } : {}) }) : a))));
		}
		if (!known) {
			// 55 A4: the card carries the dial's kind (the robot badge)
			/** @type {any} */
			const card = armCard(knockLabel ? { peerId: conn.peer, hearsNo, label: knockLabel } : { peerId: conn.peer, hearsNo });
			if (dialKind) card.kind = dialKind;
			approvals.push(card);
			// 27-E: stamp the SAME clock the joiner's countdown uses, so the card's
			// age and their pill agree; and BOUND the queue — a host who walked away
			// used to collect a card per dial with nothing dropping them (audit H3).
			noteApprovalStarted(conn.peer);
			pendingApprovals.set(boundApprovals(approvals));
			log('info', 'net', 'a join request is waiting for an answer', { peer: conn.peer, inRoster: /** @type {any[]} */ (get(userdata)).some((/** @type {any} */ u) => u[0] === conn.peer), linked: !!self.connections[conn.peer]?.open, back: conn?.metadata?.rj === 1 });
		}
		conn.close();
	}

	// test-health-1: an inbound redial from a peer we are waiting for is a heal in progress
	if (self.reconnecting.has(conn.peer)) {
		/** @type {any} */ (conn).__dialedAt = Date.now();
		self.inboundDials.set(conn.peer, conn);
	}

	// ADOPT an open inbound conn as our send channel when our outgoing one
	// is dead (P-A find): the host closes the joiner's original conn before
	// approving, the close is often never signaled, and the fresh reopen can
	// wedge mid-ICE — leaving the JOINER unable to send ANYTHING to the host.
	// DataConnections are bidirectional, and this one is provably alive.
	conn.on('close', () => self.rj.closed(conn));
	const adoptOpen = () => self.rj.opened(conn, () => {
		if (conn.open === false) return;
		const existing = self.connections[conn.peer];
		if (existing?.open) return; // stable outgoing conn stays preferred
		log('warn', 'net', 'adopting inbound connection as the send channel', { peer: conn.peer });
		if (existing) { try { existing.close(); } catch {} }
		self.connections[conn.peer] = conn;
		conn.on('close', () => self.onConnClose(conn.peer, conn));
		self.openedPeers.add(conn.peer);
		markPeerJoined(conn.peer);
		peers.update((value) => value);
		// the adopted conn stands in for OUR dead outgoing dial, so it asks
		// for full state only when that dial would have: a join/approve
		// relationship, or a reconnect resyncing what the blip dropped. A
		// mesh-fill adoption asking a JOINER for its objects was pure
		// duplication — and could pop a bogus share-or-stash prompt (B5).
		const healing = self.reconnecting.has(conn.peer);
		const wantState = self.wantsStateFrom.has(conn.peer) || healing;
		self.sendHandshake(conn, conn.peer, wantState, self.peer.id, { heal: healing });
	});
	// a relinked dial is admitted only once it proved itself, by which time it is already open
	if (conn.open) adoptOpen();
	else conn.on('open', adoptOpen);

	self.wireData(conn);
}
