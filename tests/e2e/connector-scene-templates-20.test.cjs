// 2.0 TEMP-02 — `scene {action: "templates"}` and `scene {action: "open", template}` through a real connector tab,
// named as the agent package's connector listing names them (tools/agent/catalog.json), against the fake relay.
// The scenes CDN is mocked (the '/theprototype-app/scenes@' path guard of templates-modal); the template bytes are
// the app's own bundled Level Blockout.
//   0. the agent package lists it: action "templates", field "template", the listed tool under 6,000 B
//   1. templates: a read (a look-only grant gets it): every built-in row with slug / kind / title, a game's modules
//   2. a wrong slug is refused with the near names; template with id is refused; a look-only grant cannot open
//   3. open {template}: filed in the Library as a new scene under the title and opened; list_scene sees its objects
//      and the fresh template does not read as unsaved (its file is older than today's writer: the counterfactual
//      for the re-stamp is the next open, which would otherwise ask the person)
//   4. again: the next free name; name: the new scene's name; a taken name is refused and nothing is made
//   5. unsaved + nothing said: the person is asked; Cancel = nothing opened AND no scene filed (the counterfactual)
//   6. unsaved: "save": no dialog, saved through the normal save, opened
//   7. the template's file cannot be fetched: refused, nothing filed, the scene on screen stays
// Run: APP_URL='https://localhost:8350/' node tests/e2e/connector-scene-templates-20.test.cjs
const fs = require('fs');
const path = require('path');
const h = require('./helpers.cjs');
const { installProvider, fakeRelay, connectorPhase } = require('./connectorFake.cjs');

const agentDir = path.join(__dirname, '../../tools/agent');
const LISTED_MAX_BYTES = 6000;

h.run(async () => {
	const catalog = require(path.join(agentDir, 'catalog.json'));
	const tpsceneBytes = fs.readFileSync(path.join(__dirname, '../../static/templates/level-blockout/scene.tpscene'));
	const browser = await h.launch();
	const A = await h.setupPage(browser, 'A');
	const page = A.page;

	let sceneFetches = 0;
	await page.route('**/cdn.jsdelivr.net/**', (route) => {
		const url = route.request().url();
		if (!url.includes('/theprototype-app/scenes@')) return route.continue();
		if (url.endsWith('/index.json'))
			return route.fulfill({
				json: {
					version: 2,
					templates: [
						{ slug: 'mock-blockout', title: 'Mock Blockout', description: 'Greybox floor and blocks', scene: 'templates/mock-blockout/scene.tpscene', tags: ['greybox'], bytes: 3279 },
						{ slug: 'mock-broken', title: 'Mock Broken', description: 'Its file is missing', scene: 'templates/mock-broken/scene.tpscene' }
					],
					examples: [{ slug: 'mock-example', title: 'Mock Example', description: 'A showcase scene', scene: 'examples/mock-example/scene.tpscene' }],
					games: [{ slug: 'mock-crawl', title: 'Mock Crawl', description: 'A co-op dungeon crawl', scene: 'games/mock-crawl/scene.tpscene', modules: [{ id: 'mock-realms', version: '1.1.0' }] }]
				}
			});
		if (url.includes('mock-blockout/scene.tpscene')) {
			sceneFetches++;
			return route.fulfill({ body: tpsceneBytes, contentType: 'application/zip' });
		}
		if (url.endsWith('.tpscene')) return route.fulfill({ status: 404, body: 'not found' });
		return route.continue();
	});

	await page.evaluate(() => window.__tp.test.v1.aiAssistantHidden.set(''));
	const relay = await fakeRelay(page);
	await installProvider(page);
	await page.locator('#connect-claude-switch').click();
	await h.eventually(() => connectorPhase(A), (p) => p === 'connected', 'connected', 15000);
	let seq = 0;
	/** a call as the agent package's connector listing names it */
	const call = async (tool, args = {}, scope = 'edit', timeout = 60000) => {
		if (!catalog.connector.tools.some((t) => t.name === tool)) return { type: 'error', error: { message: 'not in the connector listing: ' + tool } };
		const id = 't' + ++seq;
		relay.call(id, tool, args, scope);
		return relay.answer(id, timeout);
	};
	const short = (x) => String(JSON.stringify(x)).slice(0, 300);
	const errOf = (r) => String(r?.error?.message ?? r?.result?.error ?? '');
	const press = async (label) => {
		const btn = page.locator('button', { hasText: new RegExp('^\\s*' + label + '\\s*$') }).last();
		if (await btn.isVisible().catch(() => false)) {
			await btn.click();
			return 'clicked';
		}
		return (await page.evaluate((l) => window.__tp.test.v1.personAsk.answerNewestAsk(l), label)) ? 'hook' : 'none';
	};
	const sceneNames = async () => ((await call('scene', { action: 'list' }, 'read'))?.result?.scenes ?? []).map((s) => s.name);
	const current = async () => (await call('scene', { action: 'list' }, 'read'))?.result?.current ?? {};
	const resetPace = () => page.evaluate(() => window.__tp.test.v1.sceneTool.sceneToolResetForTest());
	const toasts = () => page.evaluate(() => { let t = []; window.__tp.test.v1.toastStore.subscribe((v) => (t = v))(); return t.map((e) => (typeof e === 'string' ? e : e.text)); });

	// ---- 0 ----------------------------------------------------------------------------------------------------
	for (const [where, list] of [['tools', catalog.tools], ['connector.tools', catalog.connector.tools]]) {
		const t = list.find((x) => x.name === 'scene');
		const schema = t?.inputSchema ?? {};
		h.check(schema.properties?.action?.enum?.includes('templates'), `agent package ${where}: scene lists the action "templates"`);
		h.check(schema.properties?.template?.type === 'string', `agent package ${where}: scene takes the field "template"`);
		h.check(/open \{template: slug\}/.test(t?.description ?? ''), `agent package ${where}: the listed text says how a template opens`);
		const bytes = Buffer.byteLength(JSON.stringify(t ?? {}));
		h.check(bytes > 0 && bytes < LISTED_MAX_BYTES, `agent package ${where}: scene is listed in ${bytes} B (< ${LISTED_MAX_BYTES})`);
	}
	const hello = relay.frames.find((x) => x.f.type === 'hello')?.f;
	h.check(hello?.tools?.includes('scene'), 'the connector tab advertises scene');

	// ---- 1 ----------------------------------------------------------------------------------------------------
	const tl = await call('scene', { action: 'templates' }, 'read');
	const rows = tl?.result?.templates ?? [];
	h.check(tl?.type === 'result' && !tl.result?.needsConfirm && tl.result?.total === 4, `templates is a read, nobody is asked: 4 rows (${short(tl)})`);
	h.check(JSON.stringify(rows.map((r) => r.slug + ':' + r.kind)) === JSON.stringify(['mock-blockout:template', 'mock-broken:template', 'mock-example:example', 'mock-crawl:game']), `rows carry slug and kind in the window's tab order (${short(rows.map((r) => r.slug + ':' + r.kind))})`);
	h.check(rows[0]?.title === 'Mock Blockout' && rows[0]?.description === 'Greybox floor and blocks' && rows[0]?.tags?.[0] === 'greybox', `a row has title, description and tags (${short(rows[0])})`);
	h.check(JSON.stringify(rows[3]?.modules) === '["mock-realms"]' && rows[0]?.modules === undefined, `a game names its modules, a plain template has none (${short(rows[3])})`);
	h.check(!/sceneUrl|cdn\.jsdelivr/.test(JSON.stringify(tl?.result ?? {})), 'no file address in the answer');
	h.check(/action: "open", template: slug/.test(tl?.result?.note ?? ''), 'the answer says how to open one');

	// ---- 2 ----------------------------------------------------------------------------------------------------
	await page.evaluate(async () => {
		await window.__tp.test.v1.levels.saveSceneAsLevel('Island', null);
	});
	const before = await sceneNames();
	const wrong = await call('scene', { action: 'open', template: 'blockout' });
	h.check(/no built-in template "blockout": did you mean mock-blockout\?/.test(errOf(wrong)), `a wrong slug names the near one (${short(wrong)})`);
	const none = await call('scene', { action: 'open', template: 'zzz' });
	h.check(/scene \{action: "templates"\} lists them/.test(errOf(none)), `an unknown slug points at templates (${short(none)})`);
	const both = await call('scene', { action: 'open', template: 'mock-blockout', id: 'x1' });
	h.check(/not both/.test(errOf(both)), `template with id is refused (${short(both)})`);
	const ro = await call('scene', { action: 'open', template: 'mock-blockout' }, 'read');
	h.check(ro?.type === 'error' && ro.error?.code === 'refused', `a look-only grant cannot open a template (${short(ro)})`);
	h.check(sceneFetches === 0 && JSON.stringify(await sceneNames()) === JSON.stringify(before), 'none of those fetched or filed anything');

	// ---- 3 ----------------------------------------------------------------------------------------------------
	h.check((await current()).unsaved === false, 'Island is saved: nothing to ask');
	const o1 = await call('scene', { action: 'open', template: 'mock-blockout' });
	h.check(o1?.result?.opened === 'Mock Blockout' && o1.result.created === 'Mock Blockout' && o1.result.template === 'mock-blockout' && o1.result.kind === 'template' && !o1.result.needsConfirm, `open {template}: opened as a new scene under the title, no dialog (${short(o1)})`);
	h.check(/list_scene/.test(o1?.result?.note ?? ''), 'the answer says to call list_scene again');
	const c1 = await current();
	h.check(c1.name === 'Mock Blockout' && c1.unsaved === false, `the open scene is Mock Blockout, saved (${short(c1)})`);
	const names1 = await sceneNames();
	h.check(names1.includes('Mock Blockout') && names1.includes('Island'), `the Library has both scenes (${short(names1)})`);
	const lsc = await call('list_scene', {}, 'read');
	const objects = (JSON.stringify(lsc?.result ?? {}).match(/"uuid"/g) ?? []).length;
	h.check(lsc?.type === 'result' && objects > 0, `list_scene sees the template's objects: ${objects} (${short(lsc).slice(0, 120)})`);
	h.check((await toasts()).some((t) => /^Claude opened Mock Blockout\./.test(t)), 'the person sees "Claude opened Mock Blockout." with Back');
	h.check((await call('status', {}, 'read'))?.type === 'result', 'the connector survives the switch');

	// ---- 4 ----------------------------------------------------------------------------------------------------
	await resetPace();
	const o2 = await call('scene', { action: 'open', template: 'Mock Blockout' });
	h.check(o2?.result?.opened && o2.result.created !== 'Mock Blockout' && /^Mock Blockout/.test(o2.result.created ?? ''), `again (by title): the next free name (${short(o2)})`);
	h.check((await sceneNames()).includes('Mock Blockout'), 'the first copy is still in the Library');
	const o3 = await call('scene', { action: 'open', template: 'mock-blockout', name: 'Harbour start' });
	h.check(o3?.result?.created === 'Harbour start' && o3.result.opened === 'Harbour start', `name: the new scene's name (${short(o3)})`);
	const n4 = (await sceneNames()).length;
	const taken = await call('scene', { action: 'open', template: 'mock-blockout', name: 'Island' });
	h.check(/already a scene called "Island"/.test(errOf(taken)) && (await sceneNames()).length === n4, `a taken name is refused, nothing made (${short(taken)})`);

	// ---- 5 ----------------------------------------------------------------------------------------------------
	await resetPace();
	await call('create_objects', { objects: [{ kind: 'primitive', primitive: 'Sphere', name: 'Unsaved ball', position: [0, 1, 0] }] });
	h.check((await current()).unsaved === true, 'Harbour start has unsaved changes now');
	const fetched5 = sceneFetches;
	const q = await call('scene', { action: 'open', template: 'mock-blockout', name: 'Never made' });
	h.check(q?.result?.needsConfirm === true && /Save and open \/ Open without saving \/ Cancel/.test(q.result.note ?? ''), `unsaved, nothing said: the person is asked (${short(q)})`);
	const prompt = await page.evaluate(() => document.body.innerText);
	h.check(/Claude wants to open the template "Mock Blockout" as a new scene "Never made"\. "Harbour start" has unsaved changes\./.test(prompt), 'the question names the template, the new scene and the unsaved one');
	await press('Cancel');
	const qb = await call('scene', { action: 'open', template: 'mock-blockout', name: 'Never made', confirmId: q?.result?.confirmId, wait: 10 });
	h.check(qb?.result?.cancelled === true, `Cancel: cancelled (${short(qb)})`);
	h.check((await current()).name === 'Harbour start' && !(await sceneNames()).includes('Never made') && sceneFetches === fetched5, 'Cancel: still in Harbour start, no scene filed, nothing fetched');

	// ---- 6 ----------------------------------------------------------------------------------------------------
	await resetPace();
	const s6 = await call('scene', { action: 'open', template: 'mock-blockout', name: 'After save', unsaved: 'save' });
	h.check(s6?.result?.opened === 'After save' && s6.result.saved === 'Harbour start' && !s6.result.needsConfirm, `unsaved: "save": saved and opened, no dialog (${short(s6)})`);
	h.check((await toasts()).some((t) => /^Claude saved Harbour start and opened After save\./.test(t)), 'the person sees what was saved and opened');
	const bad = await call('scene', { action: 'open', template: 'mock-blockout', unsaved: 'maybe' });
	h.check(/unsaved/.test(errOf(bad)) && /"save"/.test(errOf(bad)) && /"discard"/.test(errOf(bad)), `a wrong unsaved value is refused (${short(bad)})`);

	// ---- 7 ----------------------------------------------------------------------------------------------------
	await resetPace();
	const n7 = await sceneNames();
	const broken = await call('scene', { action: 'open', template: 'mock-broken' });
	h.check(/"mock-broken" could not be fetched/.test(errOf(broken)) && /nothing changed/.test(errOf(broken)), `a template whose file is missing is refused (${short(broken)})`);
	h.check((await current()).name === 'After save' && JSON.stringify(await sceneNames()) === JSON.stringify(n7), 'still in After save, nothing filed');

	await h.finish(browser);
});
