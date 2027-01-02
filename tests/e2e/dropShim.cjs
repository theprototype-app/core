
/** runs in the page before any app code: the hold switch + fake ICE state + the WIRE TRACE (net-drop-1:
 * every peer connection's real ICE/connection state, every data channel's open/close and its sent /
 * delivered / held message counts by label — a peerjs channel's label is its conn's connectionId, so
 * "which conn does each send use, and does anything read it" is answerable on a deployed build) */
function dropShim() {
	const D = (window.__drop = {
		holding: false,
		/** 54-net: the signaling server stays unreachable while this is set (outlives `holding` in the
		 * slow-signaling phase) */
		sigHolding: false,
		queue: /** @type {Function[]} */ ([]),
		pcs: /** @type {RTCPeerConnection[]} */ ([]),
		held: 0,
		log: /** @type {string[]} */ ([]),
		/** label -> {pc, sent, recv, held, state} */
		dcs: /** @type {Record<string, any>} */ ({})
	});
	const realIce = Object.getOwnPropertyDescriptor(RTCPeerConnection.prototype, 'iceConnectionState')?.get;
	// @ts-ignore
	D.note = (/** @type {string} */ what) => {
		D.log.push(new Date().toISOString().slice(14, 23) + ' ' + what);
		if (D.log.length > 600) D.log.splice(0, 100);
	};
	const dcRow = (/** @type {any} */ dc) => (D.dcs[dc.label] ??= { pc: dc.__pc ?? '?', sent: 0, recv: 0, held: 0, state: 'new' });
	const send = RTCDataChannel.prototype.send;
	RTCDataChannel.prototype.send = function (/** @type {any} */ data) {
		const row = dcRow(this);
		row.sent++;
		if (this.readyState !== 'open') D.note(`SEND on ${this.label} (pc${row.pc}) while ${this.readyState}`);
		return send.call(this, data);
	};
	const watchDc = (/** @type {any} */ dc, /** @type {number} */ n, /** @type {string} */ how) => {
		dc.__pc = n;
		const row = dcRow(dc);
		row.pc = n;
		D.note(`dc ${dc.label} ${how} on pc${n} (${dc.readyState})`);
		for (const ev of ['open', 'close', 'closing', 'error'])
			dc.addEventListener(ev, () => {
				row.state = ev;
				D.note(`dc ${dc.label} pc${n} ${ev} sent=${row.sent} recv=${row.recv} held=${row.held}`);
			});
	};
	const wrap = (/** @type {Function} */ fn) =>
		function (/** @type {any} */ event) {
			// @ts-ignore
			const self = this;
			const row = dcRow(self);
			if (D.holding) {
				D.held++;
				row.held++;
				D.queue.push(() => {
					row.recv++;
					return fn.call(self, event);
				});
				return;
			}
			row.recv++;
			return fn.call(self, event);
		};
	const proto = RTCDataChannel.prototype;
	const desc = /** @type {PropertyDescriptor} */ (Object.getOwnPropertyDescriptor(proto, 'onmessage'));
	Object.defineProperty(proto, 'onmessage', {
		configurable: true,
		get() {
			return this.__onmsg ?? null;
		},
		set(fn) {
			this.__onmsg = fn;
			desc.set?.call(this, typeof fn === 'function' ? wrap(fn) : fn);
		}
	});
	const add = proto.addEventListener;
	proto.addEventListener = function (/** @type {string} */ type, /** @type {any} */ fn, /** @type {any} */ opts) {
		return add.call(this, type, type === 'message' && typeof fn === 'function' ? wrap(fn) : fn, opts);
	};
	// the signaling server stays unreachable for the whole drop: offline emulation alone let peerjs's
	// own reconnect back in mid-drop (A was on the server again at 2.8 s), so a socket opened while
	// the drop holds goes nowhere
	const RealWS = window.WebSocket;
	// @ts-ignore
	window.WebSocket = function (/** @type {string} */ url, /** @type {any} */ protocols) {
		return new RealWS(D.holding || D.sigHolding ? 'wss://127.0.0.1:9/' : url, protocols);
	};
	window.WebSocket.prototype = RealWS.prototype;
	Object.setPrototypeOf(window.WebSocket, RealWS);
	const Real = window.RTCPeerConnection;
	// @ts-ignore
	window.RTCPeerConnection = function (/** @type {any[]} */ ...args) {
		const pc = new Real(...args);
		const n = D.pcs.push(pc) - 1;
		const policy = args[0]?.iceTransportPolicy ?? 'all';
		const servers = (args[0]?.iceServers ?? []).map((/** @type {any} */ s) => [].concat(s.urls).map((u) => String(u).split(':')[0]).join('+')).join(',');
		D.note(`pc${n} new policy=${policy} servers=${servers || '-'}`);
		const cdc = pc.createDataChannel.bind(pc);
		pc.createDataChannel = (/** @type {any[]} */ ...a) => {
			// @ts-ignore
			const dc = cdc(...a);
			watchDc(dc, n, 'created');
			return dc;
		};
		pc.addEventListener('datachannel', (e) => watchDc(e.channel, n, 'inbound'));
		pc.addEventListener('iceconnectionstatechange', () => D.note(`pc${n} ice=${realIce?.call(pc)}${D.holding ? ' (held)' : ''}`));
		pc.addEventListener('connectionstatechange', () => D.note(`pc${n} conn=${pc.connectionState}`));
		return pc;
	};
	window.RTCPeerConnection.prototype = Real.prototype;
	Object.setPrototypeOf(window.RTCPeerConnection, Real);
	/** @param {'disconnected' | null} state null = the real one again */
	// @ts-ignore
	D.ice = (state) => {
		for (const pc of D.pcs) {
			if (pc.signalingState === 'closed') continue;
			if (state) Object.defineProperty(pc, 'iceConnectionState', { configurable: true, get: () => state });
			// @ts-ignore
			else delete pc.iceConnectionState;
			pc.dispatchEvent(new Event('iceconnectionstatechange'));
			// @ts-ignore
			pc.oniceconnectionstatechange?.(new Event('iceconnectionstatechange'));
		}
	};
	// @ts-ignore
	D.release = () => {
		D.holding = false;
		for (const run of D.queue.splice(0)) {
			try {
				run();
			} catch (e) {
				setTimeout(() => {
					throw e;
				});
			}
		}
	};
}

module.exports = { dropShim };
