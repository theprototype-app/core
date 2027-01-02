// @ts-nocheck
// a join request is timed by the person who sends it: its approve buttons wait like a question's buttons do.
import { describe, expect, test, vi, afterEach, beforeEach } from 'vitest';
import fs from 'node:fs';
import { get } from 'svelte/store';
import * as askArm from '../../src/lib/askArm.js';
import * as cardArm from '../../src/lib/vr/cardArm.js';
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
		// no card, no admit (a menu row that outlived its card)
		now += 10 * askArm.ASK_ARM_MS;
		expect(admitFromPlay('zzzzzz')).toBe(false);
		expect(get(userdata).map((u) => u[0])).toEqual(['cccccc']);
	});
	test('the press that answered one card does not answer the next one that moved up', () => {
		now += 10 * askArm.ASK_ARM_MS;
		pendingApprovals.set([{ peerId: 'dddddd', armAt: 0 }, { peerId: 'eeeeee', armAt: 0 }]);
		expect(admitFromPlay('dddddd')).toBe(true);
		expect(admitFromPlay('eeeeee')).toBe(false);
		now += askArm.ASK_ARM_MS;
		expect(admitFromPlay('eeeeee')).toBe(true);
	});
	test('a soft button is never drawn off, and its early press is refused all the same', () => {
		const node = { disabled: false, dataset: {}, hasAttribute: (n) => n === 'data-arm-soft', getBoundingClientRect: () => ({ left: 0, top: 0 }) };
		const card = { peerId: 'ffffff', armAt: 0 };
		const h = askArm.armWait(node, card);
		expect(node.disabled).toBe(false);
		expect(node.dataset.armed).toBe('wait');
		expect(askArm.pressAllowed(card, { isTrusted: true, currentTarget: node })).toBe(false);
		now += askArm.ASK_ARM_MS;
		expect(askArm.pressAllowed(card, { isTrusted: true, currentTarget: node })).toBe(true);
		h.destroy();
	});
	test('cards whose words change, or that move up when the list is cut, wait again', () => {
		const admit = read('src/lib/wire/admit.js');
		expect(admit).toMatch(/a\.peerId === conn\.peer \? armCard\(\{ \.\.\.a, hearsNo,/);
		expect(admit).toMatch(/filter\(\(a\) => !drop\.has\(a\.peerId\)\)\.map\(\(a\) => armCard\(\{ \.\.\.a \}\)\)/);
		expect(read('src/components/play/VRPeerApprove.svelte')).toMatch(/onDestroy\(\(\) => noteShown\(null\)\)/);
	});
	test('the VR card shows one ask: yes counts only after THAT ask has been on the card for the wait', () => {
		cardArm.noteShown('join:aaaaaa');
		expect(cardArm.shownArmed('join:aaaaaa')).toBe(false);
		now += askArm.ASK_ARM_MS;
		cardArm.noteShown('join:aaaaaa'); // drawn again: the same ask keeps its wait
		expect(cardArm.shownArmed('join:aaaaaa')).toBe(true);
		expect(cardArm.shownArmed('join:bbbbbb')).toBe(false); // not the one shown
		// the first is answered: the next takes its place under the same trigger finger
		cardArm.noteShown('join:bbbbbb');
		expect(cardArm.shownArmed('join:bbbbbb')).toBe(false);
		now += askArm.ASK_ARM_MS;
		expect(cardArm.shownArmed('join:bbbbbb')).toBe(true);
		cardArm.noteShown(null); // the card is hidden (left VR): it waits again when it is back
		cardArm.noteShown('join:bbbbbb');
		expect(cardArm.shownArmed('join:bbbbbb')).toBe(false);
		const radial = read('src/lib/vr/radial.js');
		expect(radial).toMatch(/if \(shownArmed\('join:' \+ first\.peerId\) && pressArmed\(first\)\) approvePeer\(first\.peerId\);/);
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
		// the Play menu page is driven by keys and the pad too: its button waits but is never drawn disabled
		expect(list).toMatch(/data-arm-soft\s+use:armWait=\{card\}/);
		// the failed-invite review: a new row pushes the others down on the dialling peer's timing
		expect(read('src/components/menu/FailedInviteJoins.svelte')).toMatch(/use:armWait=\{armOf\(r\)\} onclick=\{\(e\) => pressAllowed\(armOf\(r\), e\) && letIn\(r\.peerId\)\}/);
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
	test('a button handed to another card (the one above was answered) waits again, whatever that card\'s age', () => {
		const node = { disabled: false, dataset: {}, hasAttribute: () => false, getBoundingClientRect: () => ({ left: 0, top: 0 }) };
		const first = { peerId: 'aaaaaa', armAt: now };
		const second = { peerId: 'bbbbbb', armAt: now }; // made in the same tick
		const older = { peerId: 'cccccc', armAt: now - 5000 };
		const h = askArm.armWait(node, first);
		now += askArm.ASK_ARM_MS;
		h.update({ ...first, label: 'x' }); // the same card redrawn keeps its wait
		expect(askArm.pressAllowed(first, { isTrusted: true, currentTarget: node })).toBe(true);
		h.update(second);
		expect(node.disabled).toBe(true);
		expect(askArm.pressAllowed(second, { isTrusted: true, currentTarget: node })).toBe(false);
		now += askArm.ASK_ARM_MS;
		expect(askArm.pressAllowed(second, { isTrusted: true, currentTarget: node })).toBe(true);
		h.update(older);
		expect(askArm.pressAllowed(older, { isTrusted: true, currentTarget: node })).toBe(false);
		h.destroy();
	});
	test('a ready button that slides waits again by itself, so a later press is not lost', () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
		let top = 100;
		const node = { disabled: false, dataset: {}, hasAttribute: () => false, getBoundingClientRect: () => ({ left: 0, top }) };
		const entry = { armAt: now };
		const h = askArm.armWait(node, entry);
		now += askArm.ASK_ARM_MS + 30;
		vi.advanceTimersByTime(askArm.ASK_ARM_MS + 30);
		expect(node.disabled).toBe(false);
		top = 160; // a row above went away
		now += 200;
		vi.advanceTimersByTime(200);
		expect(node.disabled).toBe(true);
		expect(askArm.pressAllowed(entry, { isTrusted: true, currentTarget: node })).toBe(false);
		now += askArm.ASK_ARM_MS + 30;
		vi.advanceTimersByTime(askArm.ASK_ARM_MS + 30);
		expect(node.disabled).toBe(false);
		expect(askArm.pressAllowed(entry, { isTrusted: true, currentTarget: node })).toBe(true);
		h.destroy();
		vi.useRealTimers();
	});
	test('a redraw with the same entry does not bless the place the button slid to', () => {
		let top = 100;
		const node = { disabled: false, dataset: {}, hasAttribute: () => false, getBoundingClientRect: () => ({ left: 0, top }) };
		const entry = { peerId: 'aaaaaa', armAt: now };
		const h = askArm.armWait(node, entry);
		now += askArm.ASK_ARM_MS;
		h.update(entry);
		expect(askArm.pressAllowed(entry, { isTrusted: true, currentTarget: node })).toBe(true);
		top = 160; // a row was put above it, and the same change redraws this button with its own entry
		h.update(entry);
		expect(askArm.pressAllowed(entry, { isTrusted: true, currentTarget: node })).toBe(false);
		h.destroy();
	});
	test('opening the text inside a card does not cost a second wait; a row pushed by something else still does', () => {
		let top = 100;
		const node = { disabled: false, dataset: {}, hasAttribute: () => false, getBoundingClientRect: () => ({ left: 0, top }) };
		const entry = { armAt: now };
		const h = askArm.armWait(node, entry);
		now += askArm.ASK_ARM_MS;
		h.update(entry);
		expect(askArm.pressAllowed(entry, { isTrusted: true, currentTarget: node })).toBe(true);
		top = 300; // the person opened "Show the program" above the buttons
		askArm.armSettled({ querySelectorAll: () => [node] });
		expect(askArm.pressAllowed(entry, { isTrusted: true, currentTarget: node })).toBe(false); // a short wait, not none
		now += 300;
		h.update(entry);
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
		expect(toast).toMatch(/counts\.missing > libraryOfferCount\) libraryOfferArmAt = performance\.now\(\) \+ ASK_ARM_MS/);
	});
});

describe('the VR card: a yes needs a fresh press', () => {
	/** a headset: selectstart at the press, select then selectend when it is let go */
	const answer = (slot, key) => {
		cardArm.answeringPress(slot);
		const yes = cardArm.shownArmed(key);
		cardArm.answeringPress(null);
		return yes;
	};
	afterEach(() => {
		cardArm.noteShown(null);
		for (const slot of [0, 1]) cardArm.notePressEnd(slot);
	});
	test('a press held before the ask came up never counts, however late it is let go', () => {
		cardArm.notePressStart(0);
		now += 50;
		cardArm.noteShown('join:cccccc');
		now += askArm.ASK_ARM_MS * 3;
		expect(answer(0, 'join:cccccc')).toBe(false);
	});
	test('a press begun during the wait and let go after it does not count', () => {
		cardArm.noteShown('join:cccccc');
		now += askArm.ASK_ARM_MS - 1;
		cardArm.notePressStart(0);
		now += 500;
		expect(answer(0, 'join:cccccc')).toBe(false);
	});
	test('a press begun after the wait counts; the other hand holding its trigger does not block it', () => {
		cardArm.notePressStart(1); // the other hand, held since before
		cardArm.noteShown('join:cccccc');
		now += askArm.ASK_ARM_MS;
		cardArm.notePressStart(0);
		now += 120;
		expect(answer(0, 'join:cccccc')).toBe(true);
		expect(answer(1, 'join:cccccc')).toBe(false);
	});
	test('a card that takes a new place waits again', () => {
		cardArm.noteShown('join:cccccc');
		now += askArm.ASK_ARM_MS;
		cardArm.notePressStart(0);
		cardArm.rearmShown(); // it moved in front of the person under a ray that was already pressed
		now += askArm.ASK_ARM_MS * 2;
		expect(answer(0, 'join:cccccc')).toBe(false);
		cardArm.notePressEnd(0);
		cardArm.notePressStart(0);
		expect(answer(0, 'join:cccccc')).toBe(true);
	});
	test('a controller that answers with no known press start does not count; a fresh press does', () => {
		cardArm.noteShown('join:cccccc');
		now += askArm.ASK_ARM_MS * 2;
		// its trigger went down before anything could note it (the VR controls were still loading)
		expect(answer(0, 'join:cccccc')).toBe(false);
		cardArm.answeringPress(0);
		expect(cardArm.pressArmed(askArm.armCard({ peerId: 'ffffff' }))).toBe(false);
		cardArm.answeringPress(null);
		cardArm.notePressEnd(0);
		cardArm.notePressStart(0);
		expect(answer(0, 'join:cccccc')).toBe(true);
		// nobody's controller answering (a stick press, a direct call) still means now
		expect(cardArm.shownArmed('join:cccccc')).toBe(true);
	});
	test('one press never answers two asks', () => {
		cardArm.noteShown('join:cccccc');
		now += askArm.ASK_ARM_MS;
		cardArm.notePressStart(0);
		expect(answer(0, 'join:cccccc')).toBe(true);
		cardArm.noteShown('join:dddddd'); // the next ask takes the card under the same finger
		now += askArm.ASK_ARM_MS * 2;
		expect(answer(0, 'join:dddddd')).toBe(false);
		cardArm.notePressEnd(0);
		cardArm.notePressStart(0);
		expect(answer(0, 'join:dddddd')).toBe(true);
	});
	test('the card entry wait is read the same way, and the performance ask uses the same rule', () => {
		const card = askArm.armCard({ peerId: 'eeeeee' });
		cardArm.notePressStart(0);
		now += askArm.ASK_ARM_MS * 2;
		cardArm.answeringPress(0);
		expect(cardArm.pressArmed(card)).toBe(false);
		cardArm.answeringPress(null);
		expect(cardArm.pressArmed(card)).toBe(true); // an answer with no open press began now (a stick press, the emulator)
		const radial = read('src/lib/vr/radial.js');
		expect(radial).toMatch(/action === 'yes' && shownArmed\('perf:' \+ askFrom\.peerId\)/);
		const scene = read('src/components/Scene.svelte');
		expect(scene).toMatch(/arm\?\.answeringPress\(xrControllers\.indexOf\(event\.target\)\);\n\t\t\ttry \{\n\t\t\t\tonXRSelectOf\(event\);\n\t\t\t\} finally \{\n\t\t\t\tarm\?\.answeringPress\(null\);/);
		expect(scene).toMatch(/onXRSelectStart = \(event: any\) => \{\n\t\t\t\$vrControlsModule\?\.notePressStart\(/);
		expect(scene).toMatch(/onXRSelectEnd = \(event: any\) => \{\n\t\t\t\$vrControlsModule\?\.notePressEnd\(/);
		// play boot must not load the card's wait: the scene imports neither file
		expect(scene).not.toMatch(/from '\$lib\/(askArm|vr\/cardArm)\.js'/);
	});
});
