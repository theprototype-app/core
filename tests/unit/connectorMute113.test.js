// 113-final, owner Q6b (6 Dec): the host's / an admin's "Mute AI lines" for a person: their connector's Chat lines are
// hidden for everyone else. Display only: nothing is dropped on the wire, Unmute shows them again.
import { describe, it, expect, beforeEach } from 'vitest';
import { get } from 'svelte/store';
import { mutedConnectors, connectorMutedPeer, receiveConnectorMute, resetConnectorMutes } from '../../src/lib/connectorMute.js';
import { validateWireMessage } from '../../src/lib/wireValidate.js';
import { buildPeerMenuItems } from '../../src/lib/peerMenu.js';

beforeEach(() => resetConnectorMutes());

describe('Q6b: who may mute a person\'s connector lines', () => {
	it('the host\'s message is believed (any case of id); Unmute takes it back', () => {
		expect(receiveConnectorMute('HOST1', { type: 'connectormute', to: 'Ana1', mute: true }, { host: 'host1' })).toBe(true);
		expect(connectorMutedPeer('ana1')).toBe(true);
		expect(connectorMutedPeer('ANA1')).toBe(true);
		expect(receiveConnectorMute('host1', { type: 'connectormute', to: 'ana1', mute: false }, { host: 'host1' })).toBe(true);
		expect(get(mutedConnectors)).toEqual([]);
	});
	it('an admin\'s is believed; a guest\'s own claim changes nothing', () => {
		const roleOf = (/** @type {string} */ id) => (id === 'adm' ? 'admin' : 'editor');
		expect(receiveConnectorMute('guest', { to: 'ana1', mute: true }, { host: 'host1', roleOf })).toBe(false);
		expect(connectorMutedPeer('ana1')).toBe(false);
		expect(receiveConnectorMute('adm', { to: 'ana1', mute: true }, { host: 'host1', roleOf })).toBe(true);
		expect(connectorMutedPeer('ana1')).toBe(true);
	});
	it('a malformed message is ignored; the wire takes only {to, mute}', () => {
		expect(receiveConnectorMute('host1', { to: 5, mute: true }, { host: 'host1' })).toBe(false);
		expect(receiveConnectorMute('host1', { to: 'a', mute: 'yes' }, { host: 'host1' })).toBe(false);
		expect(validateWireMessage({ type: 'connectormute', to: 'ana1', mute: true })).toBeTruthy();
		expect(validateWireMessage({ type: 'connectormute', to: '', mute: true })).toBeFalsy();
		expect(validateWireMessage({ type: 'connectormute', to: 'x'.repeat(65), mute: true })).toBeFalsy();
		expect(validateWireMessage({ type: 'connectormute', to: 'ana1' })).toBeFalsy();
	});
});

describe('Q6b: the Users menu row', () => {
	const facts = { peerId: 'ana1', name: 'Ana', self: false, canModerate: true, canChangeRole: true, muted: false, hidden: false, away: '', privateRow: false, hasAvatar: true, editingUuid: '', hasLook: false, isAgent: false, inviteId: '', requestAsked: false, canInvite: false, watching: false };
	const rowOf = (/** @type {any[]} */ items) => items.find((i) => i.testid === 'peer-menu-connector-mute');
	it('a person, with the action: "Mute AI lines", then "Unmute AI lines"', () => {
		let pressed = 0;
		expect(rowOf(buildPeerMenuItems(facts, { connectorMute: () => pressed++ }))).toMatchObject({ label: 'Mute AI lines' });
		const r = rowOf(buildPeerMenuItems({ ...facts, connectorMuted: true }, { connectorMute: () => pressed++ }));
		expect(r.label).toBe('Unmute AI lines');
		r.action();
		expect(pressed).toBe(1);
	});
	it('no row without the action (not the host / an admin, or the flag off), and none on an agent row', () => {
		expect(rowOf(buildPeerMenuItems(facts, {}))).toBeUndefined();
		expect(rowOf(buildPeerMenuItems({ ...facts, isAgent: true }, { connectorMute: () => {} }))).toBeUndefined();
	});
	it('an admin without moderation rights still gets it under Moderation', () => {
		const items = buildPeerMenuItems({ ...facts, canModerate: false }, { connectorMute: () => {} });
		const i = items.findIndex((x) => x.testid === 'peer-menu-connector-mute');
		expect(items.slice(0, i).reverse().find((x) => x.section)?.section).toBe('Moderation');
	});
});
