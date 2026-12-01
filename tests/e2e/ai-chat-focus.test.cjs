// fix-ai-chat-focus (1.89.1 candidate) — TYPING IN THE AI CHAT SURVIVES AN AGENT AT WORK.
// Owner bug: while the person types in the Assistant composer, a connected AI that changes the viewport (creates or
// moves objects, changes the selection, moves the camera, opens a panel) took the focus away and typing stopped
// mid-word. The agent side runs through the in-tab connector (the fake relay the connector-* suites use).
// After EACH agent step: the composer still has the focus, the caret is where the person left it, and every
// character typed so far (before, and straight after, the step) is in the field.
// Consent / permission asks are NOT part of this row: their focus rule is theirs (grants are given before typing).
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'A', { context: { viewport: { width: 1280, height: 800 } } });
	const page = A.page;
	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-button').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 30000);
	let seq = 0;
	const call = async (tool, args = {}, scope = 'edit', timeout = 60000) => {
		const id = 'f' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, timeout);
	};
	const short = (x) => JSON.stringify(x ?? null).slice(0, 200);
	const answer = (label) => page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label);
	/** ask once, answer Always, so the typed part below meets no ask */
	const grant = async (tool, args) => {
		const first = await call(tool, args);
		if (!first?.result?.needsConfirm) return first;
		await answer('Always');
		return call(tool, { ...args, confirmId: first.result.confirmId, wait: 10 });
	};

	// ---- grants + a scene, before anyone types ------------------------------------------------------------------
	const made = await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Box', name: 'Seed', position: [0, 0.5, 0] }] });
	const seed = made?.result?.created?.[0]?.uuid;
	h.check(!!seed, `premise: a box to work on (${short(made)})`);
	await grant('show', { action: 'select', uuids: [seed] });
	await grant('show', { action: 'panel', name: 'Explorer' });
	await grant('show', { action: 'panel', name: 'Explorer', state: 'close' });
	await grant('show', { action: 'camera', position: [6, 4, 6], target: [0, 0, 0] });
	await page.evaluate(() => window.__tp.test.v1.selectedObjects?.set?.([]));
	await page.waitForTimeout(2200); // the camera's one-move-per-2-s pace

	// every focus loss of the composer, with the stack that caused it (diagnostic, not a check)
	await page.evaluate(() => {
		const w = /** @type {any} */ (window);
		w.__focusLog = [];
		const note = (kind) => function (/** @type {any} */ ...a) {
			const input = document.querySelector('#ai-assistant-window input[type="text"]');
			if (input && document.activeElement === input && this !== input)
				w.__focusLog.push(kind + ' ' + (this?.id || this?.tagName) + '\n' + new Error().stack.split('\n').slice(2, 9).join('\n'));
			return kind === 'focus' ? HTMLElement.prototype.__f.apply(this, a) : HTMLElement.prototype.__b.apply(this, a);
		};
		HTMLElement.prototype.__f = HTMLElement.prototype.focus;
		HTMLElement.prototype.__b = HTMLElement.prototype.blur;
		HTMLElement.prototype.focus = note('focus');
		HTMLElement.prototype.blur = note('blur');
		document.addEventListener('focusout', (e) => {
			const t = /** @type {any} */ (e.target);
			if (t?.matches?.('#ai-assistant-window input[type="text"]'))
				w.__focusLog.push('focusout -> ' + ((/** @type {any} */ (e.relatedTarget))?.id || (/** @type {any} */ (e.relatedTarget))?.tagName || 'nothing') + ' disabled=' + t.disabled + ' connected=' + t.isConnected);
		}, true);
	});

	// ---- open the Assistant and start typing ---------------------------------------------------------------------
	await page.locator('#ai-hud-button').click();
	const input = page.locator('#ai-assistant-window input[type="text"]');
	await input.waitFor({ state: 'visible', timeout: 15000 });
	await input.click();
	let typed = '';
	const type = async (s) => {
		await page.keyboard.type(s, { delay: 15 });
		typed += s;
	};
	await type('make ');
	const state = () =>
		page.evaluate(() => {
			const el = /** @type {HTMLInputElement | null} */ (document.querySelector('#ai-assistant-window input[type="text"]'));
			const a = /** @type {any} */ (document.activeElement);
			return { focused: !!el && a === el, active: a?.id || a?.tagName || null, value: el?.value ?? null, caret: el?.selectionStart ?? null, disabled: !!el?.disabled };
		});
	const s0 = await state();
	h.check(s0.focused && s0.value === typed, `premise: the composer has the focus and the text (${short(s0)})`);

	/** run one agent step mid-word, then keep typing: focus, caret and every character must hold */
	const step = async (label, run, word) => {
		await type(word.slice(0, 2));
		const r = await run();
		await page.waitForTimeout(700); // let the viewport, the selection and any panel settle
		const mid = await state();
		await type(word.slice(2) + ' ');
		await page.waitForTimeout(150);
		const end = await state();
		h.check(mid.focused, `${label}: the composer keeps the focus (active ${mid.active}, ${short(r)})`);
		h.check(mid.focused && mid.caret === (mid.value ?? '').length, `${label}: the caret stays at the end of what was typed (caret ${mid.caret}, length ${(mid.value ?? '').length})`);
		h.check(end.value === typed, `${label}: every typed character is in the field (${JSON.stringify(end.value)} vs ${JSON.stringify(typed)})`);
		if (!end.focused || end.value !== typed) {
			// put the person back where they were, so the next step measures only itself
			await input.click();
			await page.evaluate((t) => {
				const el = /** @type {HTMLInputElement} */ (document.querySelector('#ai-assistant-window input[type="text"]'));
				el.value = t;
				el.dispatchEvent(new Event('input', { bubbles: true }));
				el.setSelectionRange(t.length, t.length);
			}, typed);
		}
	};

	await step('create objects', () => call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', name: 'Ball', position: [2, 0.5, 0] }, { kind: 'primitive', primitive: 'Cone', name: 'Hat', position: [-2, 0.5, 0] }] }), 'three');
	await step('move objects', () => call('update_objects', { objects: [{ uuid: seed, position: [1, 2, -1] }] }), 'red');
	await step('change the selection', () => call('show', { action: 'select', uuids: [seed] }), 'boxes');
	await step('clear the selection', () => call('show', { action: 'select', mode: 'clear' }), 'please');
	await step('move the camera', () => call('show', { action: 'camera', position: [8, 5, 8], target: [0, 0, 0] }), 'near');
	await step('open a panel', () => call('show', { action: 'panel', name: 'Explorer' }), 'the');
	await step('delete objects', () => call('delete_objects', { uuids: [seed] }), 'door');

	const log = await page.evaluate(() => /** @type {any} */ (window).__focusLog);
	console.log('focus log (' + log.length + '):\n' + log.slice(0, 12).join('\n---\n'));
	await browser.close();
});
