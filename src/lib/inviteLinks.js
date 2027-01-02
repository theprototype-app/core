// 24-D1: an invite link pasted INTO THE OPEN TAB. `https://…#75F41~srv=host` used to
// do nothing there: a hash-only navigation never reloads, and the hash was read exactly
// twice, both at startup (the PeerConnection constructor for `~srv`, `peer.on('open')`
// for the dial). This is the third reader — a `hashchange` listener that decides:
//   · nothing / our own writes            → ignore (`location.hash = ''` fires too)
//   · our own id                          → say so
//   · the host we are already with        → say so
//   · a different server named           → ask, naming the host (a `~srv=` link can point
//                                           at ANY signaling server; 69 T8: the load-time
//                                           path asks the same question, confirmInviteServer)
//   · already in a session               → ask to leave first (the user's rule)
//   · else                               → dial through requestConnect (its own guards)
// The hash is CONSUMED first (replaceState, so no second hashchange and no trailing `#`):
// a runtime server switch rebuilds the Peer, and its `open` handler would otherwise read
// `#id~srv=…` back as a peer id. Store-only + peerServer + peerApproval; started from
// App.svelte like startTrackpadNav.
import { get } from 'svelte/store';
import { showChoice } from './confirmDialog.js';
import { peers, showToast, waitingForApproval, openKitLink } from '../stores/appStore';
import { parseInviteHash, decodeInviteServer, peerServerStatus, sameServer } from './peerServer';
import { requestConnect, cancelOutboundRequest } from './peerApproval';
import { sessionHost } from './connectionState';
import { nameOf } from './lockControl';
import { captureInviteHash } from './inviteStore';

/** @param {any} target the decoded override */
function serverLabel(target) {
	if (!target) return '';
	if (target.forcePublic) return 'the public PeerJS cloud';
	const c = target.custom || {};
	const port = c.port && Number(c.port) !== 443 ? ':' + c.port : '';
	let host = String(c.host || '');
	try {
		host = new URL('https://' + host).hostname; // a lookalike name reads as its ASCII form
	} catch {}
	return host + port;
}

/** @param {string} peerId */
function peerLabel(peerId) {
	let name = '';
	try {
		name = nameOf(peerId) || '';
	} catch {}
	const id = peerId.toUpperCase();
	return name && name.toLowerCase() !== peerId ? name + ' (' + id + ')' : id;
}

/** 69 T8: the one question a link naming another signaling server gets, at load or live
 * @param {string} peerId @param {any} target @returns {Promise<string | null>} 'join' or not */
function askServer(peerId, target) {
	return showChoice({
		title: 'Join on another server?',
		message:
			'Join ' + peerLabel(peerId) + ' on ' + serverLabel(target) + '? This invite connects through that server instead of ' +
			'your usual one. It sees your IP address and relays how you connect. Only join if you trust who sent the link.',
		choices: [{ value: 'join', label: 'Join' }],
		cancelLabel: 'Stay on mine'
	});
}

/**
 * 69 T8: an invite opened IN A NEW TAB that names a signaling server. It used to be switched to
 * silently at load; now it is asked, the way a link pasted into a running tab always was. The same
 * server as ours is no question: wait for our own server, then dial as the bare link would.
 * @param {any} peer the PeerConnection @param {string} peerId @param {any} target decoded `~srv`
 * @returns {Promise<'dial' | 'stay' | 'failed'>}
 */
export async function confirmInviteServer(peer, peerId, target) {
	const opened = () =>
		new Promise((resolve) => {
			const started = Date.now();
			const tick = () => (peer.hasOpened || Date.now() - started > 20000 ? resolve(!!peer.hasOpened) : setTimeout(tick, 200));
			tick();
		});
	if (sameServer(target, get(peerServerStatus))) {
		if (!(await opened())) return 'failed';
		await requestConnect(peerId);
		return 'dial';
	}
	if ((await askServer(peerId, target)) !== 'join') return 'stay';
	if (!(await peer.switchServer(target))) return 'failed'; // switchServer said why
	await requestConnect(peerId);
	return 'dial';
}

/** Drop the hash without a navigation and without a second hashchange. */
function consumeHash() {
	if (typeof history === 'undefined' || typeof location === 'undefined') return;
	if (!location.hash) return;
	try {
		history.replaceState(history.state, '', location.pathname + location.search);
	} catch {
		location.hash = '';
	}
}

/**
 * Decide what a pasted invite hash means and act on it. Exported so the suite can
 * drive it directly as well as through a real `hashchange`.
 * @param {string} hash e.g. `#75f41~srv=peerjs.example`
 * @returns {Promise<'none'|'startup'|'self'|'already'|'ask-leave'|'ask-server'|'dial'|'no-switch'>}
 */
export async function handleInviteHash(hash) {
	// 116: a kit link opens the library listing and is never an invite
	if (openKitLink(hash || '')) return 'none';
	const { peerId: raw, srv } = parseInviteHash(hash || '');
	const peerId = String(raw || '').trim().toLowerCase();
	if (!peerId) return 'none';
	/** @type {any} */
	const peer = get(peers);
	if (!peer?.peer) return 'none';
	// the signaling link has never opened: the startup path (`peer.on('open')`) owns
	// the hash and will dial it — nothing to do live, and no "not connected yet" toast
	if (!peer.hasOpened) return 'startup';
	// 55 A4: a pasted invite link — keep its token in memory for the dial's proof, then the
	// whole hash goes (consumeHash), so the token never sits in the URL or the history
	captureInviteHash(hash || '');
	consumeHash();
	const myId = String(peer.peer.id || peer.myId || '').toLowerCase();
	if (peerId === myId) {
		showToast("That's your own invite link. Send it to somebody else to have them join you.");
		return 'self';
	}
	const host = String(get(sessionHost) || '').toLowerCase();
	const open = peer.openedPeers ?? new Set();
	if (peerId === host || open.has(peerId)) {
		showToast('Already connected to ' + peerLabel(peerId) + '.');
		return 'already';
	}
	const target = srv ? decodeInviteServer(srv) : null;
	if (srv && !target) {
		showToast('That invite link names a server this app cannot read (' + srv + ').');
		return 'none';
	}
	const needSwitch = !!target && !sameServer(target, get(peerServerStatus));
	const inSession = open.size > 0 || !!host;

	const proceed = async () => {
		if (needSwitch) {
			if (typeof peer.switchServer !== 'function') {
				showToast('This link uses another server (' + serverLabel(target) + '). Settings ▸ Connection to switch.');
				return;
			}
			const ok = await peer.switchServer(target);
			if (!ok) return; // switchServer said why
		}
		// a dial still waiting on somebody else is superseded by this one
		for (const entry of get(waitingForApproval)) {
			if (entry?.[1] === 'pending' && entry[0] !== peerId) cancelOutboundRequest(entry[0]);
		}
		await requestConnect(peerId);
	};

	if (inSession) {
		const who = host ? peerLabel(host) : open.size === 1 ? peerLabel([...open][0]) : open.size + ' peers';
		const where = needSwitch ? ' on ' + serverLabel(target) : '';
		// 41 G16: leaving a session is a blocking choice — a modal, not a toast
		void showChoice({
			title: 'Leave this session?',
			message: "You're in a session with " + who + '. Leave it and join ' + peerLabel(peerId) + where + '?',
			choices: [{ value: 'leave', label: 'Leave & join' }],
			cancelLabel: 'Stay'
		}).then((answer) => {
			if (answer !== 'leave') return;
			try {
				peer.leaveSession();
			} catch {}
			// leaving is one question, trusting another server is another
			if (needSwitch)
				void askServer(peerId, target).then((next) => {
					if (next === 'join') void proceed();
				});
			else proceed();
		});
		return 'ask-leave';
	}
	if (needSwitch) {
		// one extra tap only in the uncommon case, and the user sees where they are going
		void askServer(peerId, target).then((answer) => {
			if (answer === 'join') void proceed();
		});
		return 'ask-server';
	}
	await proceed();
	return 'dial';
}

let started = false;

/** Install the live listener once (App.svelte boot). */
export function startInviteLinks() {
	if (started || typeof window === 'undefined') return;
	started = true;
	window.addEventListener('hashchange', () => {
		handleInviteHash(location.hash);
	});
}
