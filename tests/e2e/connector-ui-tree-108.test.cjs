// 108 U1 (lane 108-tree) — THE INTERFACE AS A READ-ONLY TREE, in a real tab (through the uiStateTool chunk's
// exports; not a connector tool yet: GRANT-STOP, the Deck lane wires it under the kind claude:9 names).
//   1. outline: every open panel, landmarks only, counted; one panel in full: role, name, state, value, stable ids
//      (the same ids after a re-render), a canvas reads "drawn, not readable", the Flow editor answers its model rows
//   2. THE NEVER-TOUCH WALK: every refused surface opened in turn (Settings ▸ AI with a sentinel in its key field,
//      Settings ▸ Privacy, Publish / Export, Share a moment, Generate 3D, the Connect drawer, the peers panel, Report a
//      bug) and a first-use consent card: the tree holds no node, name or value from any of them, every node's element
//      sits inside an allowed panel, and show {point} refuses ids made up to look like theirs
//   3. secret fields: a value typed into each kind of secret field reads "(hidden)", the sentinel is nowhere
//   4. since: unchanged -> unchanged; a rename -> only that field changed; a token from nowhere -> a full read
//   5. show {point}: a ring for 2 s, no pointer events, focus, selection, camera and scroll unchanged; a scrolled-out
//      control is not scrolled to; a closed panel is refused
//   6. two tabs: Ana's chat line and Ana's object name come back marked as data; nothing new on the wire both ways
//      (no message type that was not there before), and Ana's screen has no ring
// Drawing is paused on both pages (the 206b94a5 pattern): nothing here asserts a frame.
// Run: APP_URL='https://localhost:7375/' npm run e2e -- connector-ui-tree-108
const h = require('./helpers.cjs');
const path = require('path');

h.run(async () => {
	const t0 = Date.now();
	const lap = (what) =>
		console.log('[ui-tree] ' + what + ' at ' + Math.round((Date.now() - t0) / 1000) + ' s');
	const core = await import(path.join(__dirname, '../../src/lib/ai/uiTreeCore.js'));
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;
	const short = (x) => String(JSON.stringify(x)).slice(0, 360);
	const pause = (p) =>
		p.evaluate(() =>
			window.__tp.test.v1.overloadGuard.pauseRendering(
				'e2e: connector-ui-tree-108 asserts no frame'
			)
		);
	// Ana's tab first, connected, then neither page draws (nothing below asserts a frame)
	const B = await h.setupPageQuiet(browser, 'B', [A]);
	await h.connect(B, A);
	await pause(page);
	await pause(B.page);
	const tree = (args = {}) =>
		page.evaluate((a) => window.__tp.test.v1.uiStateTool.readTree(a), args);
	const point = (id) =>
		page.evaluate((i) => window.__tp.test.v1.uiStateTool.pointAt({ id: i }), id);
	const reset = () => page.evaluate(() => window.__tp.test.v1.uiStateTool.uiTreeResetForTest());
	/** open allowed panels through the stores the app's own buttons set */
	const openPanels = () =>
		page.evaluate(async () => {
			const s = window.__tp.test.v1;
			for (const k of [
				'explorerClose',
				'flowGraphClose',
				'timelineClose',
				'profilerClose',
				'inspectorClose'
			])
				s[k]?.set?.(false);
			s.chatHidden.set('');
			s.objectListClose?.set?.(false);
			// the Inspector lives in a sidebar column: show the column, so its controls are drawn
			s.sidebars.toggleSidebar('right', true);
			s.showSidebar('properties', { focus: true });
		});
	const everyPanel = async () => {
		const tt = Date.now();
		const o = await tree();
		const full = [];
		for (const p of o.panels ?? [])
			if (p.where !== 'window') full.push(await tree({ panel: p.panel }));
		if (process.env.DUMP) console.log('[ui-tree] every panel read in ' + (Date.now() - tt) + ' ms');
		return { o, full };
	};
	const nodesOf = (full) => full.flatMap((f) => f.nodes ?? []);

	// a scene to read: a box, selected, a flow node on it, a sequence on the Timeline
	const boxId = await page.evaluate(
		() => window.__tp.test.v1.addObjects.spawnAtPoint('/create box', [2, 0.5, 0])?.uuid ?? null
	);
	const uuid =
		boxId ??
		(await page.evaluate(() => {
			let g;
			window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
			return g.children.find((c) => c.isMesh)?.uuid ?? null;
		}));
	if (uuid)
		await page.evaluate(
			(u) => window.__tp.test.v1.objectActions.applySelectionSet([u], false),
			uuid
		);
	await openPanels();
	await page.waitForTimeout(1500);
	const showInspector = async () => {
		await page.evaluate(() => {
			const s = window.__tp.test.v1;
			s.inspectorClose.set(false);
			s.sidebars.toggleSidebar('right', true);
			s.showSidebar('properties', { focus: true });
		});
		await page.waitForTimeout(700);
	};
	await showInspector();

	lap('section 1');
	// ---- 1 ----------------------------------------------------------------------------------------------------
	const o1 = await tree();
	if (process.env.DUMP) console.log(JSON.stringify(o1, null, 1).slice(0, 6000));
	h.check(
		o1?.outline === true &&
			Array.isArray(o1.panels) &&
			o1.panels.length >= 3 &&
			typeof o1.token === 'string',
		`outline: every open panel (${short(o1?.panels?.map((p) => p.panel))})`
	);
	h.check(
		o1.panels.every(
			(p) =>
				p.where === 'window' ||
				(Array.isArray(p.nodes) &&
					p.nodes.length <= core.OUTLINE_PER_PANEL &&
					typeof p.controls === 'number')
		),
		'each panel in outline: at most 12 landmarks and a count'
	);
	const flow = await tree({ panel: 'flow' });
	h.check(Array.isArray(flow?.nodes), `the Flow editor reads (${short(flow?.nodes?.slice(0, 3))})`);
	h.check(
		(flow.nodes ?? [])
			.filter((n) => n.role === 'node')
			.every((n) => n.data === true && /^flow@/.test(n.id)),
		'its graph nodes come as model rows, marked as data'
	);
	// the dock leaves the sidebars no room on this window (the free-space rule hides a column): the dock panels close
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		for (const k of ['explorerClose', 'flowGraphClose', 'timelineClose', 'profilerClose'])
			s[k].set(true);
	});
	await page.waitForTimeout(500);
	await showInspector();
	const ins = await tree({ panel: 'Properties' });
	if (!ins?.nodes?.length)
		console.log(
			'[ui-tree] probe ' +
				JSON.stringify(
					await page.evaluate(() => {
						const s = window.__tp.test.v1;
						const get = (st) => {
							let v;
							st.subscribe((x) => (v = x))();
							return v;
						};
						const els = [...document.querySelectorAll('#inspector, #inspector-scene')].map((e) => ({
							id: e.id,
							label: e.getAttribute('aria-label'),
							vis: e.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true }),
							rect:
								Math.round(e.getBoundingClientRect().width) +
								'x' +
								Math.round(e.getBoundingClientRect().height),
							kids: e.children.length
						}));
						return {
							els,
							vis: get(s.sidebars.sidebarVisible),
							tabs: get(s.sidebars.sidebarTabs),
							shown: get(s.sidebars.sidebarShown),
							kind: get(s.inspectorKind),
							close: get(s.inspectorClose),
							focus: get(s.focusMode?.focusMode ?? s.sidebarVisible)
						};
					})
				)
		);
	if (process.env.DUMP) console.log(JSON.stringify(ins, null, 1).slice(0, 8000));
	h.check(
		ins?.panel === 'inspector' && Array.isArray(ins.nodes) && ins.nodes.length > 5,
		`one panel in full: the Inspector (${short(ins?.nodes?.slice(0, 4))})`
	);
	h.check(
		ins.nodes.every(
			(n) =>
				core.ROLES.includes(n.role) && typeof n.name === 'string' && /^inspector[#.@]/.test(n.id)
		),
		'every node: a known role, a name, an id of its panel'
	);
	h.check(
		ins.nodes.some((n) => n.role === 'spinbutton' || n.role === 'textbox'),
		'the Inspector has fields with values'
	);
	h.check(
		new Set(ins.nodes.map((n) => n.id)).size === ins.nodes.length,
		'ids are unique in a read'
	);
	// the same ids after a re-render: close the Inspector and open it again
	await page.evaluate(() => window.__tp.test.v1.inspectorClose.set(true));
	await page.waitForTimeout(400);
	await showInspector();
	const ins2 = await tree({ panel: 'inspector' });
	const ids1 = ins.nodes.map((n) => n.id);
	const ids2 = new Set(ins2.nodes.map((n) => n.id));
	const kept = ids1.filter((i) => ids2.has(i)).length;
	h.check(kept / ids1.length > 0.9, `the ids survive a re-render (${kept} of ${ids1.length})`);
	const unknownPanel = await tree({ panel: 'Sculpt' });
	h.check(
		/no panel "Sculpt"/.test(unknownPanel?.error ?? ''),
		`an unknown panel is an error that names the panels (${short(unknownPanel)})`
	);
	const refusedPanel = await tree({ panel: 'Settings' });
	h.check(
		refusedPanel?.refused === true && /settings/.test(refusedPanel.error),
		`Settings is refused with its reason (${short(refusedPanel)})`
	);

	lap('section 2');
	// ---- 2. the never-touch walk ---------------------------------------------------------------------------------
	const SENTINEL = 'sk-NEVER-108-' + Date.now();
	/** [label, open(), the surface's root selector, close()] */
	const surfaces = [
		[
			'Settings ▸ AI',
			() =>
				page.evaluate(() => {
					const s = window.__tp.test.v1;
					s.settingsSection?.set?.('ai');
					s.settingsOpen.set(true);
				}),
			'[role="dialog"], dialog, #settings-main',
			() => page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false))
		],
		[
			'Settings ▸ Privacy',
			() =>
				page.evaluate(() => {
					const s = window.__tp.test.v1;
					s.settingsSection?.set?.('privacy');
					s.settingsOpen.set(true);
				}),
			'[role="dialog"], dialog, #settings-main',
			() => page.evaluate(() => window.__tp.test.v1.settingsOpen.set(false))
		],
		[
			'Publish / Export',
			() => page.evaluate(() => window.__tp.test.v1.exportStores.publishExportOpen.set(true)),
			'#publish-export-modal, [role="dialog"], dialog',
			() => page.evaluate(() => window.__tp.test.v1.exportStores.publishExportOpen.set(false))
		],
		[
			'Share a moment',
			() => page.evaluate(() => window.__tp.test.v1.momentStores.momentOpen.set(true)),
			'[role="dialog"], dialog',
			() => page.evaluate(() => window.__tp.test.v1.momentStores.momentOpen.set(false))
		],
		[
			'Generate 3D',
			() => page.evaluate(() => window.__tp.test.v1.meshGenModalOpen.set('text')),
			'#mesh-gen-window, [role="dialog"], dialog',
			() => page.evaluate(() => window.__tp.test.v1.meshGenModalOpen.set(null))
		],
		[
			'Connect drawer',
			() => page.evaluate(() => window.__tp.test.v1.connectDrawerOpen.set(true)),
			'[data-testid="connect-info-drawer"], [role="dialog"], dialog',
			() => page.evaluate(() => window.__tp.test.v1.connectDrawerOpen.set(false))
		],
		[
			'Peers panel',
			() => page.evaluate(() => window.__tp.test.v1.peersPanelOpen.set(true)),
			'#peers-popover',
			() => page.evaluate(() => window.__tp.test.v1.peersPanelOpen.set(false))
		],
		[
			'Profile',
			() => page.evaluate(() => window.__tp.test.v1.profileSettingsOpen.set(true)),
			'[role="dialog"], dialog',
			() => page.evaluate(() => window.__tp.test.v1.profileSettingsOpen.set(false))
		],
		[
			'Report a bug',
			() => page.evaluate(() => window.__tp.test.v1.problemReport.openProblemReport()),
			'[role="dialog"], dialog',
			() => page.keyboard.press('Escape')
		],
		[
			'a first-use consent card',
			() =>
				page.evaluate(() => {
					const s = window.__tp.test.v1;
					s.showTool.showToolResetForTest();
					s.showGrants.revokeAllGrants();
					void s.showTool.showTool({ action: 'panel', panel: { name: 'UV editor' } }, { by: 'Claude' });
				}),
			'.toasts-stack, .tp-toast',
			() => page.evaluate(() => window.__tp.test.v1.personAsk.answerNewestAsk('No'))
		]
	];
	for (const [label, open, sel, close] of surfaces) {
		await reset();
		await open().catch((e) => console.log('[ui-tree] could not open ' + label + ': ' + e.message));
		await page.waitForTimeout(700);
		// a value in every text field of the surface, so a leak is unmistakable
		const facts = await page.evaluate(
			({ sel, sentinel }) => {
				const roots = [...document.querySelectorAll(sel)].filter(
					(r) =>
						!r.closest(
							'#inspector, #inspector-scene, #explorer-window, #explorer-list, #chat-window, #flow-window, #flow-list, #timeline-window, #timeline-dock, #profiler-window, #profiler-dock, #object-list'
						)
				);
				for (const r of roots)
					for (const i of r.querySelectorAll(
						'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=file]):not([type=hidden]), textarea'
					)) {
						// the DOM value only, no input event: nothing is applied (the Profile name field would rename the person)
						try {
							i.value = sentinel;
						} catch {}
					}
				for (const r of roots) r.setAttribute('data-e2e-refused', '');
				const texts = roots.flatMap((r) =>
					[...r.querySelectorAll('button, [role="button"], h2, h3, label')]
						.map((e) =>
							String(e.textContent ?? '')
								.replace(/\s+/g, ' ')
								.trim()
						)
						.filter((t) => t.length >= 12)
				);
				return { roots: roots.length, texts: [...new Set(texts)].slice(0, 60) };
			},
			{ sel, sentinel: SENTINEL }
		);
		const { o, full } = await everyPanel();
		const dump = JSON.stringify([o, full]);
		const own = await page.evaluate(() => {
			const t = window.__tp.test.v1.uiStateTool.uiTreeDebug();
			return t.inside('[data-e2e-refused]');
		});
		const leaked = facts.texts.filter((t) => dump.includes(t));
		if (dump.includes(SENTINEL))
			leaked.push(
				...nodesOf(full)
					.filter((n) => JSON.stringify(n).includes(SENTINEL))
					.map((n) => n.id + ' ' + n.role + ' ' + n.name)
			);
		h.check(
			facts.roots === 0 || (!dump.includes(SENTINEL) && own.length === 0 && leaked.length === 0),
			`2 ${label} (${facts.roots} root(s) open): no node, name or value of it in the tree (leaked ${short(leaked)}, nodes inside ${short(own)})`
		);
		if (!facts.roots)
			console.log('[ui-tree] note: ' + label + ' showed no root here (absent in this build)');
		const all = nodesOf(full);
		const bad = all.filter((n) => core.refusedText(n.name) || core.refusedText(n.value ?? ''));
		h.check(
			bad.length === 0,
			`2 ${label}: no node names or holds a refused surface (${short(bad)})`
		);
		await page.evaluate(() =>
			document
				.querySelectorAll('[data-e2e-refused]')
				.forEach((e) => e.removeAttribute('data-e2e-refused'))
		);
		await close().catch(() => {});
		await page.waitForTimeout(300);
	}
	for (const madeUp of [
		'settings#settings-done',
		'assistant#connect-claude-switch',
		'assistant#connect-claude-use-tab',
		'assistant#ai-header-signin',
		'chat#connect-claude',
		'inspector#settings-search',
		'explorer.zzzzzz',
		'privacy#x',
		'inspector@x'
	])
		h.check((await point(madeUp))?.unknown === true, `2 show {point} refuses a made-up id "${madeUp}"`);
	h.check(
		!(await page.evaluate(() => !!document.querySelector('.tp-point-ring'))),
		'2 and no ring was drawn for any of them'
	);

	// ---- 2c. ai-window-wording M2 (claude:9 read): the AI building switch's LABEL flips it (tier NEVER). The label and its
	// On/Off word are no node, and nothing inside .cc-switch resolves for the AI, refused by ANCESTOR: a probe button
	// the tree issued an id for is moved into the label, then show {point} and the guide-mark resolver must refuse it.
	await reset();
	// the switch shows only where the cloud's connector half is installed: the fake provider (no relay, nothing pairs)
	await require('./connectorFake.cjs').installProvider(page);
	const m2Was = await page.evaluate(() => {
		const s = window.__tp.test.v1;
		let was;
		s.aiAssistantHidden.subscribe((v) => (was = v))();
		s.toastsInDrawerOnly?.set?.(true);
		s.aiAssistantHidden.set(''); // the AI window, as connector-ai-building opens it
		return was;
	});
	await page.locator('#chat-window[data-tab="assistant"] .cc-switch').waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
	await page.waitForTimeout(500);
	const m2 = await page.evaluate(() => {
		const root = document.querySelector('#chat-window[data-tab="assistant"]');
		const label = root?.querySelector('.cc-switch');
		if (!root || !label) return { root: !!root, label: !!label };
		const b = document.createElement('button');
		b.type = 'button';
		b.id = 'aw-m2-probe';
		b.textContent = 'Probe M2';
		root.prepend(b);
		return { root: true, label: true, word: String(label.textContent ?? '').trim() };
	});
	const m2t1 = await tree({ panel: 'assistant' });
	const m2Issued = (m2t1.nodes ?? []).some((n) => n.id === 'assistant#aw-m2-probe');
	const swNodes = (t) => (t.nodes ?? []).filter((n) => /^(On|Off)$/.test(String(n.name ?? '').trim()) || /connect-claude|cc-sw/.test(n.id));
	h.check(m2.label === true && m2Issued, `2c the switch label is on screen and the probe got an id outside it (${short(m2)}, issued ${m2Issued})`);
	h.check(swNodes(m2t1).length === 0, `2c the label and its On/Off word ('${m2.word}') are no node (${short(swNodes(m2t1))})`);
	await page.evaluate(() => {
		const b = document.getElementById('aw-m2-probe');
		const label = document.querySelector('#chat-window[data-tab="assistant"] .cc-switch');
		if (b && label) label.appendChild(b);
	});
	const m2p = await point('assistant#aw-m2-probe');
	const m2c = await page.evaluate(() => window.__tp.test.v1.uiStateTool.controlResolver.check('assistant#aw-m2-probe'));
	h.check(m2p?.refused === true && m2p?.ringed !== true, `2c show {point} refuses an element inside .cc-switch (${short(m2p)})`);
	h.check(m2c !== true, `2c a guide mark cannot anchor inside .cc-switch (${short(m2c)})`);
	const m2t2 = await tree({ panel: 'assistant' });
	h.check(!(m2t2.nodes ?? []).some((n) => n.id === 'assistant#aw-m2-probe') && swNodes(m2t2).length === 0, `2c a read with the probe inside the label holds neither (${(m2t2.nodes ?? []).length} nodes)`);
	h.check(!(await page.evaluate(() => !!document.querySelector('.tp-point-ring'))), '2c and no ring was drawn');
	await page.evaluate((was) => {
		document.getElementById('aw-m2-probe')?.remove();
		window.__tp.test.v1.aiAssistantHidden.set(was);
	}, m2Was);

	lap('section 3');
	// ---- 3. secret fields ------------------------------------------------------------------------------------------
	await reset();
	const SECRET = 'sk-SECRET-108-' + Date.now();
	await page.evaluate((v) => {
		const root = document.querySelector('#inspector[aria-label="Properties"]');
		const box = document.createElement('div');
		box.id = 'e2e-secrets';
		const kinds = [
			['input', { type: 'password', 'aria-label': 'Room password' }],
			['input', { type: 'text', 'aria-label': 'API key' }],
			['input', { type: 'text', 'aria-label': 'Provider token' }],
			['input', { type: 'text', 'aria-label': 'Invite code' }],
			['input', { type: 'text', 'aria-label': 'Room code' }],
			['input', { type: 'text', 'aria-label': 'Verification', autocomplete: 'one-time-code' }],
			['input', { type: 'text', 'aria-label': 'Provider', 'data-secret': '' }],
			['textarea', { 'aria-label': 'Secret notes' }]
		];
		for (const [tag, attrs] of kinds) {
			const el = document.createElement(tag);
			for (const [k, val] of Object.entries(attrs)) el.setAttribute(k, val);
			el.value = v;
			box.appendChild(el);
		}
		root?.prepend(box);
	}, SECRET);
	const sec = await tree({ panel: 'inspector' });
	const secretNodes = (sec.nodes ?? []).filter((n) =>
		[
			'Room password',
			'API key',
			'Provider token',
			'Invite code',
			'Room code',
			'Verification',
			'Provider',
			'Secret notes'
		].includes(n.name)
	);
	h.check(
		secretNodes.length === 8 && secretNodes.every((n) => n.value === core.HIDDEN),
		`3 each secret field gives its role, name and "(hidden)" (${short(secretNodes)})`
	);
	h.check(!JSON.stringify(sec).includes(SECRET), '3 the typed secret is nowhere in the answer');
	await page.evaluate(() => document.getElementById('e2e-secrets')?.remove());

	// the Inspector refreshes its fields on a drawn frame: A draws again for sections 4 and 5 (Ana stays paused)
	await page.evaluate(() => window.__tp.test.v1.overloadGuard.resumeRendering());
	await page.waitForTimeout(500);
	lap('section 4');
	// ---- 4. since -------------------------------------------------------------------------------------------------
	const base = await tree({ panel: 'inspector' });
	const same = await tree({ panel: 'inspector', since: base.token });
	h.check(
		same?.unchanged === true && !same.nodes,
		`4 nothing changed: unchanged, no nodes (${short(same)})`
	);
	// a change that re-renders: a new chat line (the Inspector's name field keeps its text until the selection changes)
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.chatHidden.set('');
		s.chatTab.set('session');
	});
	await page.waitForTimeout(500);
	const chat0 = await tree({ panel: 'chat' });
	await page.evaluate(() => {
		let p;
		window.__tp.test.v1.peers.subscribe((x) => (p = x))();
		p.sendMessage('the crate goes by the door');
	});
	await page.waitForTimeout(800);
	const chat1 = await tree({ panel: 'chat', since: chat0.token });
	const delta = [...(chat1.added ?? []), ...(chat1.changed ?? [])];
	h.check(
		delta.some((n) => /the crate goes by the door/.test(n.name) && n.data === true),
		`4 a new chat line: it is in the changes, marked as data (${short(chat1)})`
	);
	h.check(delta.length < 12 && !chat1.nodes, `4 and only what changed (${delta.length} nodes)`);
	const nowhere = await tree({ panel: 'inspector', since: 't-nowhere' });
	h.check(
		Array.isArray(nowhere?.nodes) && /full read/.test(nowhere.sinceUnknown ?? ''),
		'4 a token from nowhere: a full read that says so'
	);
	const cross = await tree({ since: base.token });
	h.check(
		cross?.outline === true && Array.isArray(cross.panels),
		'4 a panel token on an outline read: a full outline'
	);

	lap('section 5');
	// ---- 5. show {point} ----------------------------------------------------------------------------------------------
	const target = (await tree({ panel: 'inspector' })).nodes.find(
		(n) => n.role === 'spinbutton' || n.role === 'textbox'
	);
	const before = await page.evaluate(() => {
		const s = window.__tp.test.v1;
		let sel, cam;
		s.selectedObjects.subscribe((v) => (sel = [...v]))();
		s.globalCamera.subscribe((v) => (cam = v.position.toArray()))();
		const ins = document.querySelector('#inspector');
		return {
			active: document.activeElement?.id || document.activeElement?.tagName,
			sel,
			cam,
			scroll: ins?.scrollTop ?? 0
		};
	});
	const p1 = await point(target?.id);
	h.check(p1?.ringed === true && p1.seconds === 2, `5 show {point} draws a ring (${short(p1)})`);
	const ringFacts = await page.evaluate(() => {
		const r = document.querySelector('.tp-point-ring');
		if (!r) return null;
		const cs = getComputedStyle(r);
		return {
			pe: cs.pointerEvents,
			hidden: r.getAttribute('aria-hidden'),
			w: r.getBoundingClientRect().width
		};
	});
	h.check(
		ringFacts?.pe === 'none' && ringFacts.hidden === 'true' && ringFacts.w > 0,
		`5 the ring takes no pointer events and is hidden from a screen reader (${short(ringFacts)})`
	);
	const afterPoint = await page.evaluate(() => {
		const s = window.__tp.test.v1;
		let sel, cam;
		s.selectedObjects.subscribe((v) => (sel = [...v]))();
		s.globalCamera.subscribe((v) => (cam = v.position.toArray()))();
		const ins = document.querySelector('#inspector');
		return {
			active: document.activeElement?.id || document.activeElement?.tagName,
			sel,
			cam,
			scroll: ins?.scrollTop ?? 0
		};
	});
	h.check(
		JSON.stringify(afterPoint) === JSON.stringify(before),
		`5 focus, selection, camera and scroll are where they were (${short(before)} / ${short(afterPoint)})`
	);
	await page.waitForTimeout(2400);
	h.check(
		!(await page.evaluate(() => !!document.querySelector('.tp-point-ring'))),
		'5 the ring is gone after 2 s'
	);
	// a control scrolled out of the Inspector: the Inspector alone scrolls to it, but not while the person types in it
	const deep = await page.evaluate(() => {
		const ins = document.querySelector('#inspector');
		if (!ins) return null;
		ins.scrollTop = 0;
		return ins.scrollHeight > ins.clientHeight + 200;
	});
	if (deep) {
		const all = (await tree({ panel: 'inspector' })).nodes;
		const last = all[all.length - 1];
		const at = () => page.evaluate(() => ({ list: document.querySelector('#inspector')?.scrollTop ?? 0, page: scrollY }));
		const typing = await page.evaluate(() => {
			const field = [...document.querySelectorAll('#inspector input')].find((el) => /^(text|number|search)$/.test(el.type) && el.checkVisibility());
			field?.focus({ preventScroll: true });
			return !!field && document.activeElement === field;
		});
		h.check(typing, '5 premise: the person has the cursor in a field of the Inspector');
		const p2 = await point(last.id);
		const held = await at();
		h.check(p2?.scrolledOut === true && p2.ringed === false && held.list === 0, `5 a control scrolled out of view while they type: not scrolled to, said so (${short(p2)})`);
		await page.evaluate(() => /** @type {any} */ (document.activeElement)?.blur?.());
		const p3 = await point(last.id);
		const now = await at();
		h.check(p3?.ringed === true && p3.scrolled === true && now.list > 0 && now.page === 0, `5 else the Inspector scrolls to it, nothing else does (${short(p3)}, ${now.list} px)`);
	}
	await page.evaluate(() => window.__tp.test.v1.profilerClose.set(true));
	await page.waitForTimeout(500);
	const closed = await tree({ panel: 'profiler' });
	h.check(closed?.open === false, `5 a closed panel: nothing to read (${short(closed)})`);

	// ---- 5b. the grant seams (claude:9 ruling): reads under READ_KIND, show {point} under the Guide marks switch ---------
	const gated = await page.evaluate(async () => {
		const t = window.__tp.test.v1.uiStateTool;
		const asked = [];
		t.setReadGate(
			async (kind, args, by) => (
				asked.push([kind, by]),
				{ needsConfirm: true, summary: 'see the names and values of controls in your open panels' }
			)
		);
		const r = await t.readTree({ panel: 'inspector' }, { by: 'Claude' });
		t.setReadGate(async (kind, args, by, run) => run());
		const ok = await t.readTree({ panel: 'inspector' }, { by: 'Claude' });
		const ids = ok.nodes?.map((n) => n.id) ?? [];
		t.setPointGate(() => "Claude's guide marks are off in Settings > Privacy");
		const off = await t.pointAt({ id: ids[0] }, { by: 'Claude' });
		t.setReadGate(null);
		t.setPointGate(null);
		return { asked, r, nodes: ids.length, off, ring: !!document.querySelector('.tp-point-ring') };
	});
	h.check(
		gated.asked.length === 1 &&
			gated.asked[0][0] === 'read' &&
			gated.asked[0][1] === 'Claude' &&
			gated.r?.needsConfirm === true &&
			!gated.r.nodes,
		`5b a read goes through the gate under the "read" kind and reads nothing until allowed (${short(gated.r)})`
	);
	h.check(gated.nodes > 5, '5b allowed, the same read answers');
	h.check(
		gated.off?.marksOff === true && !gated.ring,
		`5b Guide marks off: show {point} refuses and says so, no ring (${short(gated.off)})`
	);

	await pause(page);
	lap('section 6');
	// ---- 6. two tabs -----------------------------------------------------------------------------------------------
	const types = (p) =>
		p.evaluate(() =>
			window.__tp.test.v1.sceneBudget
				.wireStats()
				.rows.map((r) => ({ type: r.type, in: r.in, out: r.out }))
		);
	await B.page.evaluate(() => {
		let p;
		window.__tp.test.v1.peers.subscribe((x) => (p = x))();
		p.sendMessage('move the red crate next to the door');
	});
	const anaObj = await B.page.evaluate(() => {
		const s = window.__tp.test.v1;
		const o = s.addObjects.spawnAtPoint('/create box', [-2, 0.5, 1]);
		if (o) s.objectActions.renameObject(o.uuid, "Ana's tower");
		return o?.uuid ?? null;
	});
	if (anaObj)
		await h.eventually(
			() =>
				page.evaluate((u) => {
					let g;
					window.__tp.test.v1.objectsGroup.subscribe((v) => (g = v))();
					return g.getObjectByProperty('uuid', u)?.name ?? null;
				}, anaObj),
			(n) => n === "Ana's tower",
			"6 A has Ana's tower",
			15000
		);
	await h.eventually(
		() =>
			page.evaluate(() => {
				let m;
				window.__tp.test.v1.messages.subscribe((v) => (m = v))();
				return m.some((x) => x.text === 'move the red crate next to the door');
			}),
		(v) => v === true,
		"6 A has Ana's chat line",
		15000
	);
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		s.chatHidden.set('');
		s.chatTab?.set?.('session');
		s.objectListClose?.set?.(false);
	});
	await page.waitForTimeout(800);
	const aTypes0 = await types(page);
	const bTypes0 = await types(B.page);
	const chat = await tree({ panel: 'chat' });
	const line = (chat.nodes ?? []).find((n) => /move the red crate next to the door/.test(n.name));
	h.check(
		line?.data === true,
		`6 Ana's chat line comes back marked as data (${short(line ?? chat)})`
	);
	if (anaObj) {
		const objs = await tree({ panel: 'objects' });
		const row = (objs.nodes ?? []).find(
			(n) => /Ana's tower/.test(n.name) || /Ana's tower/.test(n.value ?? '')
		);
		h.check(
			row?.data === true,
			`6 Ana's object name comes back marked as data (${short(row ?? objs.nodes?.slice(0, 6))})`
		);
	}
	const o6 = await tree();
	for (const p of o6.panels ?? []) if (p.where !== 'window') await tree({ panel: p.panel });
	const ringId = (chat.nodes ?? []).find((n) => n.role === 'textbox')?.id;
	if (ringId) await point(ringId);
	await page.waitForTimeout(1500);
	const aTypes1 = await types(page);
	const bTypes1 = await types(B.page);
	const newTypes = (a, b) => b.filter((r) => !a.some((x) => x.type === r.type)).map((r) => r.type);
	h.check(
		newTypes(aTypes0, aTypes1).length === 0,
		`6 A sent no new message type (${short(newTypes(aTypes0, aTypes1))})`
	);
	h.check(
		newTypes(bTypes0, bTypes1).length === 0,
		`6 Ana received no new message type (${short(newTypes(bTypes0, bTypes1))})`
	);
	h.check(
		!(await B.page.evaluate(() => !!document.querySelector('.tp-point-ring'))),
		"6 Ana's screen has no ring"
	);
	lap('done');
	// h.finish: a FAIL line makes the exit code non-zero
	await h.finish(browser);
});
