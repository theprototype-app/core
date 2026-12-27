// @ts-nocheck
// A guest that comes back after a reload proves itself on the new link; the invite it came by is read at that moment.
import { it, expect } from 'vitest';
import { handleConnection } from '../../src/lib/wire/admit.js';
import * as invites from '../../src/lib/inviteStore.js';
import { userdata, peers } from '../../src/stores/appStore';
import { WIRE_PROTO } from '../../src/lib/wireProto.js';

const GUEST = '1a2b3c4d-1111-4222-8333-444455556666';
const nothing = () => Object.assign(() => undefined, { has: () => false, get: () => undefined, set() {}, add() {}, delete: () => false });
/** the guest dials back, `during` happens while it proves itself, then the proof is good: is it back? */
function comesBack(during) {
	userdata.set([]);
	peers.set({ send() {}, connections: {} });
	const { record } = invites.createInvite({ hostId: 'host' });
	let proof;
	const own = {
		peer: { id: 'host' }, peerProto: new Map(), protoRefused: new Map(), removedPeers: new Set(), approvedBy: new Set(), cameBack: new Set(),
		invitedRoles: new Map(), openedPeers: new Set(), connections: {}, protoAsked: () => false,
		rj: { supersede() {}, takeReturning: () => ({ s: 'x', role: 'edit', inv: record.id }), putBack() {}, forget() {}, begin: (p, r, s, on) => (proof = on), pending: () => false, opened() {}, closed() {} }
	};
	const host = new Proxy(own, { get: (o, k) => (k in o ? o[k] : nothing()) });
	handleConnection(host, { peer: GUEST, open: true, metadata: { rj: 1, proto: WIRE_PROTO }, on() {}, close() {}, send() {} });
	during(record.id);
	proof.onOk();
	return [host.cameBack.has(GUEST), host.invitedRoles.get(GUEST)];
}

it('CONTROL: back with its role while the invite stands', () => expect(comesBack(() => {})).toEqual([true, 'edit']));
it('the invite is read again when the proof arrives', () => expect(comesBack((id) => invites.revokeInvite(id))).toEqual([false, undefined]));
