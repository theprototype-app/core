import { EventEmitter } from 'node:events';
import { installPolyfills } from './polyfills.js';
import { Registry } from './registry.js';
import { hostsMsg, userdataMsg, lockedMsg, deleteMsg } from './messages.js';
import { fetchTurn, iceServersFrom } from './turn.js';

installPolyfills();

/** 80a R4: how long an inbound link may wait for the roster */
const INBOUND_WAIT_MS = 5000;

// peerjs 1.5's socket does not always attach an 'error' handler to the raw ws in
// time, so a transient signaling error (e.g. the public cloud's 429 rate limit)
// surfaces as an UNCAUGHT 'error' event that would crash the process. Swallow only
// those transient socket errors (the bridge's own retry/timeout drives recovery);
// let anything else through. Installed once, process-wide.
let errorGuardInstalled = false;
function installErrorGuard() {
	if (errorGuardInstalled) return;
	errorGuardInstalled = true;
	process.on('uncaughtException', (e) => {
		const msg = String((e && e.message) || e);
		if (msg.includes('429') || msg.toLowerCase().includes('websocket') || msg.includes('ECONN') || msg.includes('socket hang up')) {
			return; // transient signaling — bridge retry handles it
		}
		throw e;
	});
}

/**
 * Connects to a theprototype.app session as a peer and mirrors the browser's
 * approval + handshake dance (verified against peerHandler.svelte.js):
 *
 *   connect(host) -> host closes the unknown conn -> a human clicks Approve ->
 *   the host opens ITS OWN conn back and gossips {type:'hosts'} -> we (re)open a
 *   fresh outgoing conn (now whitelisted) -> on open we send our minimal handshake
 *   -> connected. A stable, already-whitelisted id skips approval (the first conn
 *   just opens).
 *
 * Emits: 'open' (agentId), 'connected', 'approval-needed', 'failed' (reason),
 *        'message' ({from, msg}), 'closed'.
 */
export class PeerBridge extends EventEmitter {
	/**
	 * @param {Object} opts
	 * @param {string} opts.agentId
	 * @param {string} [opts.name]
	 * @param {string} [opts.hostId]
	 * @param {{host:string,port:number,secure?:boolean,path?:string,key?:string}|null} [opts.server] null = public cloud
	 * @param {string[]} [opts.stun] STUN urls (from the link's origin, link.js endpointsFor)
	 * @param {string|null} [opts.turnApi] where to fetch short-lived TURN credentials (production: PocketBase)
	 * @param {any[]} [opts.iceServers] a ready RTCIceServer[] (wins over stun/turnApi)
	 * @param {number} [opts.approvalTimeout] ms (default 120000)
	 * @param {boolean} [opts.verbose]
	 */
	constructor(opts) {
		super();
		this.agentId = opts.agentId;
		this.name = opts.name || 'agent';
		this.hostId = opts.hostId || null;
		this.server = opts.server || null;
		this.stun = opts.stun || [];
		this.turnApi = opts.turnApi || null;
		/** @type {any[] | null} */
		this.iceServers = opts.iceServers || null;
		/** 'none' (no endpoint) | 'ok' | why it is missing @type {string} */
		this.turnState = this.turnApi ? 'pending' : 'none';
		this.approvalTimeout = opts.approvalTimeout || 120000;
		this.inboundWaitMs = opts.inboundWaitMs || INBOUND_WAIT_MS;
		this.verbose = !!opts.verbose;

		this.state = 'idle';
		/** @type {Map<string, any>} */
		this.out = new Map(); // outgoing conns by peer id
		/** @type {Set<any>} */
		this.inbound = new Set();
		/** @type {Set<string>} */
		this.whitelist = new Set(this.hostId ? [this.hostId] : []);
		/** @type {any[]} */
		this.queue = [];
		this.registry = new Registry();
		this.everConnected = false;
		/** @type {any} */
		this.peer = null;
		this._approvalTimer = null;
		this._Peer = null;
	}

	/** @param {string} m */
	log(m) {
		if (this.verbose) console.error('[bridge] ' + m);
	}

	_setState(s) {
		if (this.state === s) return;
		this.state = s;
		this.log('state -> ' + s);
	}

	/** Load peerjs (ESM default.Peer) and create the Peer, retrying transient
	 * signaling failures (cloud 429) with backoff. @returns {Promise<string>} */
	async start(maxAttempts = 5) {
		installErrorGuard();
		if (!this._Peer) this._Peer = (await import('peerjs')).default.Peer;
		// T4: production mints short-lived TURN credentials; ask once, go without relay if it cannot
		if (!this.iceServers) {
			let turn = null;
			if (this.turnApi) {
				const r = await fetchTurn(this.turnApi);
				turn = r.entry;
				this.turnState = r.reason;
				this.log('TURN from ' + this.turnApi + ': ' + r.reason);
			}
			this.iceServers = iceServersFrom(this.stun, turn);
		}
		let lastErr = 'unknown';
		for (let attempt = 1; attempt <= maxAttempts; attempt++) {
			try {
				return await this._openPeer();
			} catch (e) {
				lastErr = (e && e.message) || String(e);
				this.log('signaling attempt ' + attempt + ' failed: ' + lastErr);
				try {
					this.peer && this.peer.destroy();
				} catch {}
				if (attempt < maxAttempts) {
					const wait = Math.min(30000, 3000 * attempt);
					this.log('retrying signaling in ' + wait + 'ms');
					await new Promise((r) => setTimeout(r, wait));
				}
			}
		}
		throw new Error('signaling failed after ' + maxAttempts + ' attempts (' + lastErr + ')');
	}

	/** One signaling attempt: create the Peer and wait for 'open'. @returns {Promise<string>} */
	_openPeer() {
		this._setState('signaling');
		let peer;
		if (this.server) {
			/** @type {Record<string, any>} */
			const opts = {
				host: this.server.host,
				port: Number(this.server.port) || 443,
				secure: this.server.secure !== false,
				path: this.server.path || '/peerjs'
			};
			if (this.server.key) opts.key = this.server.key;
			if (this.iceServers && this.iceServers.length) opts.config = { iceServers: this.iceServers };
			peer = new this._Peer(this.agentId, opts);
		} else if (this.iceServers && this.iceServers.length) {
			peer = new this._Peer(this.agentId, { config: { iceServers: this.iceServers } });
		} else {
			peer = new this._Peer(this.agentId);
		}
		this.peer = peer;

		return new Promise((resolve, reject) => {
			let settled = false;
			const timer = setTimeout(() => {
				if (!settled) {
					settled = true;
					reject(new Error('no open event in 18s (rate-limited or unreachable)'));
				}
			}, 18000);
			peer.on('open', (id) => {
				if (settled) return;
				settled = true;
				clearTimeout(timer);
				this.agentId = id;
				this.log('peer open: ' + id);
				this.emit('open', id);
				resolve(id);
			});
			peer.on('error', (err) => {
				const type = err && err.type;
				this.log('peer error: ' + type + ' ' + (err && err.message));
				if (type === 'peer-unavailable') {
					this.emit('failed', 'host ' + this.hostId + ' is not available');
					return; // not fatal to signaling
				}
				if (!settled && !this.everConnected) {
					settled = true;
					clearTimeout(timer);
					reject(new Error('signaling error: ' + (type || (err && err.message))));
				}
			});
			peer.on('connection', (conn) => this._onInbound(conn));
			peer.on('disconnected', () => this._onDisconnected());
			peer.on('close', () => this._setState('closed'));
		});
	}

	_onDisconnected() {
		if (this.state === 'closed') return;
		this.log('peer disconnected from signaling; reconnecting');
		this._setState('reconnecting');
		try {
			this.peer.reconnect();
		} catch (e) {
			// ignore
		}
	}

	/** Begin the join dance to the host. @param {string} [hostId] */
	connectToHost(hostId) {
		if (hostId) {
			this.hostId = hostId;
			this.whitelist.add(hostId);
		}
		if (!this.hostId) throw new Error('no hostId to connect to');
		this._setState('requesting');
		this._openOutgoing(this.hostId);
		this._armApprovalTimer();
	}

	_armApprovalTimer() {
		if (this._approvalTimer) return;
		this._approvalTimer = setTimeout(() => {
			if (!this.everConnected) {
				this._setState('failed');
				this.emit('failed', 'approval timed out after ' + Math.round(this.approvalTimeout / 1000) + 's (was the join approved?)');
			}
		}, this.approvalTimeout);
	}

	_clearApprovalTimer() {
		if (this._approvalTimer) {
			clearTimeout(this._approvalTimer);
			this._approvalTimer = null;
		}
	}

	/** @param {string} peerId */
	_openOutgoing(peerId) {
		if (!peerId || peerId === this.agentId) return;
		const existing = this.out.get(peerId);
		if (existing) {
			if (existing.open) return;
			// A conn can be legitimately mid-connect — only treat it as stale after a
			// grace period. Stale = the host closed it pre-approval, but with real
			// WebRTC that close is often NOT signaled to us; replace it (mirrors
			// peerHandler's "Restoring connection" branch), or the post-approval
			// reopen is blocked forever.
			const age = Date.now() - (existing.__openedAt || 0);
			if (age < 8000) return;
			this.log('replacing stale non-open conn to ' + peerId);
			try {
				existing.close();
			} catch {}
			this.out.delete(peerId);
		}
		this.log('opening outgoing conn to ' + peerId);
		let conn;
		try {
			// the dial says what it is, as the app's own agent pages do: the host shows it as an agent
			conn = this.peer.connect(peerId, { reliable: true, metadata: { kind: 'agent' } });
		} catch (e) {
			this.log('connect threw: ' + e.message);
			return;
		}
		conn.__openedAt = Date.now(); // stale-detection grace anchor
		this.out.set(peerId, conn);
		conn.on('open', () => this._onOutOpen(peerId, conn));
		conn.on('close', () => this._onOutClose(peerId, conn));
		conn.on('data', (d) => this._onData(peerId, d));
		conn.on('error', (e) => this.log('outgoing conn error (' + peerId + '): ' + (e && e.message)));
	}

	_onOutOpen(peerId, conn) {
		this.log('outgoing conn OPEN to ' + peerId);
		// minimal handshake — NO modules/environment/get* (see B1 notes)
		const hostIds = [this.agentId, ...this.out.keys()].filter((v, i, a) => a.indexOf(v) === i);
		conn.send(lockedMsg());
		conn.send(hostsMsg(this.agentId, hostIds));
		conn.send(userdataMsg(this.agentId, this.name));

		if (!this.everConnected) {
			this.everConnected = true;
			this._clearApprovalTimer();
			this._setState('connected');
			this.emit('connected');
		}
		this._flush();
	}

	_onOutClose(peerId, conn) {
		this.log('outgoing conn CLOSED to ' + peerId);
		if (this.out.get(peerId) === conn) this.out.delete(peerId);
		if (this.state === 'closed') return; // we are the one leaving
		// host closed our unknown conn pre-approval -> wait for the approve + inbound
		if (!this.everConnected && peerId === this.hostId) {
			this._setState('awaiting-approval');
			this.emit('approval-needed');
		} else if (this.everConnected && peerId === this.hostId && this.out.size === 0) {
			// lost the host after being connected — try to re-open (still whitelisted)
			this._setState('reconnecting');
			setTimeout(() => this._openOutgoing(peerId), 2000);
		}
	}

	/** @param {any} conn */
	_onInbound(conn) {
		this.log('inbound conn from ' + conn.peer);
		// 80a R4: roster changes are tied to the connection that made them (a link not in the roster yet waits a moment for it)
		if (!this.whitelist.has(conn.peer)) {
			const since = Date.now();
			const wait = () => {
				if (this.state === 'closed') return;
				if (this.whitelist.has(conn.peer)) return this._acceptInbound(conn);
				if (Date.now() - since >= this.inboundWaitMs) {
					this.log('closing inbound conn (not in the roster): ' + conn.peer);
					try {
						conn.close();
					} catch {}
					return;
				}
				setTimeout(wait, Math.min(250, this.inboundWaitMs / 4));
			};
			conn.on('error', () => {});
			wait();
			return;
		}
		this._acceptInbound(conn);
	}

	/** @param {any} conn */
	_acceptInbound(conn) {
		this.inbound.add(conn);
		conn.on('data', (d) => this._onData(conn.peer, d));
		conn.on('close', () => this.inbound.delete(conn));
		conn.on('error', () => {});
		// An inbound conn from the host is the approval signal (approvePeer connects
		// back). Reopen our outgoing conn once it opens — belt-and-braces alongside
		// the {type:'hosts'} gossip, and required when the pre-approval close of our
		// first conn was never signaled (real-WebRTC behavior). The stale-conn grace
		// in _openOutgoing can defer the first attempts, so RETRY until one opens.
		let tries = 0;
		const reopen = () => {
			if (this.state === 'closed' || this.out.get(conn.peer)?.open) return;
			this._openOutgoing(conn.peer);
			if (++tries < 15 && !this.out.get(conn.peer)?.open) setTimeout(reopen, 3000);
		};
		if (conn.open) setTimeout(reopen, 50);
		else conn.on('open', () => setTimeout(reopen, 50));
	}

	/** @param {string} from @param {any} msg */
	_onData(from, msg) {
		if (!msg || typeof msg !== 'object') return;
		this.registry.observe(msg, from);
		this.emit('message', { from, msg });
		// 80a R4: roster changes are tied to the connection that made them
		const trusted = from === this.hostId;
		if (msg.type === 'hosts' && Array.isArray(msg.hosts)) {
			for (const id of msg.hosts) {
				if (typeof id !== 'string' || !id || id === this.agentId) continue;
				if (!trusted && !this.whitelist.has(id)) continue;
				this.whitelist.add(id);
				this._openOutgoing(id); // mirror the browser mesh gossip
			}
		} else if (msg.type === 'userdata' && Array.isArray(msg.userdata) && trusted) {
			for (const row of msg.userdata) if (row && typeof row[0] === 'string' && row[0]) this.whitelist.add(row[0]);
		}
	}

	_flush() {
		if (!this.queue.length) return;
		const pending = this.queue.splice(0);
		for (const msg of pending) this.broadcast(msg);
	}

	/**
	 * Broadcast a mutation to every open outgoing conn (queues until connected).
	 * @param {any} msg
	 */
	broadcast(msg) {
		const open = [...this.out.values()].filter((c) => c && c.open);
		if (!open.length) {
			this.queue.push(msg);
			return false;
		}
		this.registry.observeOutgoing(msg);
		for (const conn of open) {
			try {
				conn.send(msg);
			} catch (e) {
				this.log('send failed: ' + e.message);
			}
		}
		return true;
	}

	/** Wait until at least one outgoing conn is open. @param {number} [timeout] */
	waitUntilConnected(timeout = this.approvalTimeout) {
		if (this.everConnected) return Promise.resolve();
		return new Promise((resolve, reject) => {
			const t = setTimeout(() => {
				this.off('connected', onC);
				this.off('failed', onF);
				reject(new Error('not connected within ' + Math.round(timeout / 1000) + 's'));
			}, timeout);
			const onC = () => {
				clearTimeout(t);
				this.off('failed', onF);
				resolve();
			};
			const onF = (reason) => {
				clearTimeout(t);
				this.off('connected', onC);
				reject(new Error(reason));
			};
			this.once('connected', onC);
			this.once('failed', onF);
		});
	}

	/** Human-readable status. */
	status() {
		return {
			state: this.state,
			agentId: this.agentId,
			hostId: this.hostId,
			connected: this.everConnected,
			outgoingPeers: [...this.out.keys()],
			turn: this.turnState,
			objects: this.registry.size
		};
	}

	/** Send a delete for an object we created (helper for shutdown/cleanup). */
	deleteObject(id) {
		this.broadcast(deleteMsg(id, this.agentId));
	}

	/**
	 * Leave the way a browser tab does (T5): say goodbye on every open connection —
	 * `{type:'disconnected', peerId}` is what peerHandler's `pagehide` sends, and the host tears
	 * the peer down at once instead of keeping a ghost in Users and toasting "Connection error"
	 * — then close the connections and the Peer. The state is 'closed' straight away (nothing
	 * redials); the returned promise settles once the goodbye had time to leave.
	 * @param {number} [graceMs]
	 */
	shutdown(graceMs = 300) {
		if (this.state === 'closed' && !this.peer) return Promise.resolve();
		this._clearApprovalTimer();
		this._setState('closed');
		const conns = [...this.out.values(), ...this.inbound].filter((c) => c && c.open);
		const bye = { type: 'disconnected', peerId: this.agentId };
		for (const c of conns) {
			try {
				c.send(bye);
			} catch {}
		}
		const peer = this.peer;
		this.peer = null;
		const finish = () => {
			for (const c of [...this.out.values(), ...this.inbound]) {
				try {
					c.close();
				} catch {}
			}
			this.out.clear();
			this.inbound.clear();
			try {
				peer && peer.destroy();
			} catch {
				// ignore
			}
			this.emit('closed');
		};
		if (!conns.length || !graceMs) {
			finish();
			return Promise.resolve();
		}
		return new Promise((resolve) =>
			setTimeout(() => {
				finish();
				resolve(undefined);
			}, graceMs)
		);
	}
}
