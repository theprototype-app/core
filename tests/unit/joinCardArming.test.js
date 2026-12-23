// @ts-nocheck
// a join request is timed by the person who sends it: its approve buttons wait like a question's buttons do.
import { describe, expect, test, vi, afterEach, beforeEach } from 'vitest';
import fs from 'node:fs';
import { get } from 'svelte/store';
import * as askArm from '../../src/lib/askArm.js';
import { admitFromPlay } from '../../src/lib/playJoins.js';
import { pendingApprovals, userdata, peers } from '../../src/stores/appStore.js';

const read = (f) => fs.readFileSync(new URL('../../' + f, import.meta.url), 'utf8');
let now = 5000;
beforeEach(() => {
	now = 5000;
	vi.spyOn(performance, 'now').mockImplementation(() => now);
	pendingApprovals.set([]);
	userdata.set([]);
	peers.set(null);
});
afterEach(() => {
	pendingApprovals.set([]);
	vi.restoreAllMocks();
});

describe('join request cards wait before they approve', () => {
	test('a card is marked when it is made, and the mark is read with or without a press', () => {
		const card = askArm.armCard({ peerId: 'aaaaaa' });
		expect(card.armAt).toBe(5000 + askArm.ASK_ARM_MS);
		expect(askArm.armPassed(card)).toBe(false);
		expect(askArm.pressAllowed(card, { isTrusted: true })).toBe(false);
		now += askArm.ASK_ARM_MS;
		expect(askArm.armPassed(card)).toBe(true);
		expect(askArm.pressAllowed(card, { isTrusted: false })).toBe(false);
		expect(askArm.pressAllowed(card, { isTrusted: true })).toBe(true);
		// a card from before the mark existed (or made by a plugin) answers as before
		expect(askArm.armPassed({ peerId: 'bbbbbb' })).toBe(true);
	});
	test('both places that make a card mark it', () => {
		expect(read('src/lib/wire/admit.js')).toMatch(/const card = armCard\(knockLabel \? \{/);
		expect(read('src/lib/peerApproval.js')).toMatch(/pend\.push\(armCard\(\{ peerId, status: 'retry' \}\)\)/);
	});
	test('admit from the Play menu (pointer, pad or keys) does nothing until the card has waited', () => {
		pendingApprovals.set([askArm.armCard({ peerId: 'cccccc' })]);
		expect(admitFromPlay('cccccc')).toBe(false);
		expect(get(pendingApprovals).length).toBe(1);
		expect(get(userdata).length).toBe(0);
		now += askArm.ASK_ARM_MS;
		expect(admitFromPlay('cccccc')).toBe(true);
		expect(get(pendingApprovals).length).toBe(0);
		expect(get(userdata).map((u) => u[0])).toEqual(['cccccc']);
	});
	test('the VR card shows one ask: yes counts only after THAT ask has been on the card for the wait', () => {
		askArm.noteShown('join:aaaaaa');
		expect(askArm.shownArmed('join:aaaaaa')).toBe(false);
		now += askArm.ASK_ARM_MS;
		askArm.noteShown('join:aaaaaa'); // drawn again: the same ask keeps its wait
		expect(askArm.shownArmed('join:aaaaaa')).toBe(true);
		expect(askArm.shownArmed('join:bbbbbb')).toBe(false); // not the one shown
		// the first is answered: the next takes its place under the same trigger finger
		askArm.noteShown('join:bbbbbb');
		expect(askArm.shownArmed('join:bbbbbb')).toBe(false);
		now += askArm.ASK_ARM_MS;
		expect(askArm.shownArmed('join:bbbbbb')).toBe(true);
		askArm.noteShown(null); // the card is hidden (left VR): it waits again when it is back
		askArm.noteShown('join:bbbbbb');
		expect(askArm.shownArmed('join:bbbbbb')).toBe(false);
		const radial = read('src/lib/vr/radial.js');
		expect(radial).toMatch(/if \(shownArmed\('join:' \+ first\.peerId\) && armPassed\(first\)\) approvePeer\(first\.peerId\);/);
		expect(radial).toMatch(/action === 'yes' && shownArmed\('perf:' \+ askFrom\.peerId\)/);
		expect(read('src/components/play/VRPeerApprove.svelte')).toMatch(/noteShown\(!show \? null : first \? 'join:' \+ first\.peerId : perfAsk \? 'perf:' \+ perfAsk\.peerId : null\)/);
	});
	test('every approve button drawn for a card waits and takes only a real press', () => {
		const toast = read('src/components/menu/Toasts.svelte');
		const approves = toast.split('\n').filter((l) => /<button class="cxreq-btn cxreq-(view|editor)"/.test(l));
		expect(approves.length).toBe(3);
		for (const b of approves) {
			expect(b).toMatch(/use:armWait=\{approval\}/);
			expect(b).toMatch(/onclick=\{\(e\) => pressAllowed\(approval, e\) && approvePeer\(approval, (null|'editor')\)\}/);
			expect(b).toMatch(/data-arm-hold=\{roomFull \? '' : null\}/);
		}
		const drawer = read('src/components/menu/connect/ConnectInfoDrawer.svelte');
		const dApproves = drawer.split('\n').filter((l) => /<button class="cxd-approve[^"]*".*approveRequest/.test(l));
		expect(dApproves.length).toBe(3);
		for (const b of dApproves) {
			expect(b).toMatch(/use:armWait=\{a\}/);
			expect(b).toMatch(/onclick=\{\(e\) => pressAllowed\(a, e\) && approveRequest\(a, (null|'editor')\)\}/);
		}
		const list = read('src/components/hud/JoinRequestsList.svelte');
		// the Play menu page is opened on purpose and driven by keys and the pad: the card's own time gates it, the button is never disabled
		expect(list).not.toMatch(/use:armWait/);
		expect(list).toMatch(/onclick=\{\(e\) => pressAllowed\(card, e\) && admitFromPlay\(card\.peerId\)\}/);
	});
	test('a button held off for another reason stays off when its wait ends', () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const node = { disabled: false, dataset: {}, attrs: new Set(['data-arm-hold']), hasAttribute(n) { return this.attrs.has(n); }, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
		const h = askArm.armWait(node, { armAt: now + askArm.ASK_ARM_MS });
		expect(node.disabled).toBe(true);
		expect(node.dataset.armed).toBe('wait');
		now += askArm.ASK_ARM_MS + 50;
		vi.advanceTimersByTime(askArm.ASK_ARM_MS + 50);
		expect(node.disabled).toBe(true);
		node.attrs.clear();
		h.update({ armAt: 5000 + askArm.ASK_ARM_MS });
		expect(node.disabled).toBe(false);
		expect(node.dataset.armed).toBe('ready');
		h.destroy();
		vi.useRealTimers();
	});
	test('opening the text inside a card does not cost a second wait; a row pushed by something else still does', () => {
		let top = 100;
		const node = { disabled: false, hasAttribute: () => false, getBoundingClientRect: () => ({ left: 0, top }) };
		const entry = { armAt: now };
		const h = askArm.armWait(node, entry);
		now += askArm.ASK_ARM_MS;
		h.update(entry);
		expect(askArm.pressAllowed(entry, { isTrusted: true, currentTarget: node })).toBe(true);
		top = 300; // the person opened "Show the program" above the buttons
		askArm.armSettled({ querySelectorAll: () => [node] });
		expect(askArm.pressAllowed(entry, { isTrusted: true, currentTarget: node })).toBe(true);
		top = 500; // another row arrived
		expect(askArm.pressAllowed(entry, { isTrusted: true, currentTarget: node })).toBe(false);
		h.destroy();
		expect(read('src/components/menu/Toasts.svelte')).toMatch(/<details class="ask-program" data-tree-skip ontoggle=\{\(e\) => e\.isTrusted && armSettled\(/);
		expect(read('src/components/menu/NotificationCenter.svelte')).toMatch(/<details class="ask-program" data-tree-skip ontoggle=\{\(e\) => e\.isTrusted && armSettled\(/);
	});
	test('the offer to download other people\'s files waits too, from when it first shows', () => {
		const toast = read('src/components/menu/Toasts.svelte');
		expect(toast).toMatch(/\{ label: 'Download theirs', armAt: libraryOfferArmAt,/);
	});
});
