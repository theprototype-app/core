// SPIKE mac-deform-lattice: PROOF 6. The two requests THROUGH THE AGENT PACKAGE, once each, with a model deciding the
// calls: a fresh `claude -p` whose only MCP server is tools/agent (`cli.js mcp <link>`, the published bridge: it joins
// the host's session as a peer and lists the host app's own tools). The host page approves it, as a person would.
//   1. "make the ball bounce and squash when it lands"
//   2. "give the blob three forms and cycle them"
// Scored from the HOST's scene afterwards; every tool call the model made is written beside the logs.
// It costs model tokens: run once (AGENT_MODEL, default sonnet; AGENT_MAX_TURNS, default 30).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { h, OUT, watchConsole, primitive, frames, shot, lookFrom } = require('./lattice-lib.cjs');

const root = path.resolve(__dirname, '../..');
const MODEL = process.env.AGENT_MODEL || 'sonnet';
const MAX_TURNS = String(process.env.AGENT_MAX_TURNS || 30);
const ONLY = (process.env.ONLY || '').split(',').filter(Boolean);
const SYSTEM =
	'You are Claude, working for a person in their open theprototype.app scene through the theprototype MCP server (a live 3D editor; you are a peer in their session). ' +
	'The bridge is ALREADY dialing their session and the person will approve it: never call connect. Call status every few seconds until it says joined: true (starting can take a minute); the scene tools appear only then. ' +
	'Do what the person asks with the tools, check your result with a screenshot, then answer in one or two short sentences. ' +
	'The person is not available for questions: where something is unclear choose the sensible option and build it.';

/** one `claude -p` run against the bridge; resolves with what it called and said */
function runAgent(say, link, stem) {
	const cfg = stem + '.mcp.json';
	// the bridge gets the lane's Playwright preload (this Mac's WebRTC switch) and the e2e Chromium; claude itself does not
	const bridgeEnv = { NODE_OPTIONS: process.env.NODE_OPTIONS || '', E2E_CHROMIUM_EXTRA_ARGS: process.env.E2E_CHROMIUM_EXTRA_ARGS || '', TP_AGENT_BROWSER: require('playwright').chromium.executablePath() };
	fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { theprototype: { command: process.execPath, args: [path.join(root, 'tools/agent/src/cli.js'), 'mcp', link, '--no-install'], env: bridgeEnv } } }));
	const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'lattice-agent-')); // outside any repo: no CLAUDE.md is loaded
	const args = ['-p', say, '--model', MODEL, '--mcp-config', cfg, '--strict-mcp-config', '--allowedTools', 'mcp__theprototype', '--tools', '', '--setting-sources', 'project', '--disable-slash-commands', '--no-session-persistence', '--system-prompt', SYSTEM, '--max-turns', MAX_TURNS, '--output-format', 'stream-json', '--verbose'];
	const env = { ...process.env };
	delete env.NODE_OPTIONS;
	const t0 = Date.now();
	return new Promise((done) => {
		const child = spawn('claude', args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
		let out = '', err = '';
		child.stdout.on('data', (d) => (out += d));
		child.stderr.on('data', (d) => (err += d));
		const kill = setTimeout(() => child.kill('SIGTERM'), 15 * 60 * 1000);
		child.on('close', (code) => {
			clearTimeout(kill);
			const calls = [];
			let result = null;
			for (const line of out.split('\n')) {
				let j = null;
				try {
					j = JSON.parse(line);
				} catch {
					continue;
				}
				if (j.type === 'assistant') for (const c of j.message?.content ?? []) if (c.type === 'tool_use') calls.push({ tool: String(c.name).replace(/^mcp__theprototype__/, ''), args: c.input });
				if (j.type === 'user')
					for (const c of j.message?.content ?? [])
						if (c.type === 'tool_result' && calls.length) {
							const text = Array.isArray(c.content) ? c.content.map((x) => (x.type === 'text' ? x.text : '[' + x.type + ']')).join(' ') : String(c.content ?? '');
							const last = calls[calls.length - 1];
							last.answer = text.slice(0, 400);
							if (c.is_error || /^\s*\{?"?error/i.test(text)) last.refused = true;
						}
				if (j.type === 'result') result = j;
			}
			fs.writeFileSync(stem + '.calls.json', JSON.stringify({ say, model: MODEL, code, seconds: Math.round((Date.now() - t0) / 1000), turns: result?.num_turns ?? null, cost: result?.total_cost_usd ?? null, usage: result?.usage ?? null, answer: result?.result ?? null, calls }, null, 1));
			if (code !== 0 || !result) fs.writeFileSync(stem + '.stderr.txt', err.slice(-4000) + '\n--- stdout tail ---\n' + out.slice(-2000));
			done({ code, calls, result, seconds: Math.round((Date.now() - t0) / 1000) });
		});
	});
}

h.run(async () => {
	const browser = await h.launch({ args: h.GPU_ARGS });
	const A = await h.setupPage(browser, 'host', { context: { viewport: { width: 1280, height: 720 } } });
	const page = A.page;
	const bad = [];
	watchConsole(page, bad);
	const link = h.URL.replace(/\/+$/, '') + '/#' + A.id;
	await page.evaluate(() => {
		const s = window.__tp.test.v1;
		const read = (store) => {
			let v;
			store.subscribe((x) => (v = x))();
			return v;
		};
		window.__lx = {
			read,
			byName: (n) => read(s.objectsGroup).children.find((c) => c.name === n) ?? null,
			block: (n) => JSON.parse(JSON.stringify(window.__lx.byName(n)?.userData?.lattice ?? null)),
			clips: (n) => {
				const o = window.__lx.byName(n);
				const set = o ? s.animationPreview.getAnimSet(o.uuid) : null;
				return set ? Object.values(JSON.parse(JSON.stringify(set.clips))) : [];
			},
			pose: (n) => Array.from(s.latticeRuntime.latticePoseOf(window.__lx.byName(n)) ?? [], (v) => Math.round(v * 1e3) / 1e3)
		};
	});
	// the person's scene: a ball resting on the ground, and a blob beside it
	await primitive(page, { primitive: 'Sphere', name: 'Ball', position: [-2, 1, 0] });
	await primitive(page, { primitive: 'Sphere', name: 'Blob', position: [2.5, 1, 0], scale: [0.8, 0.8, 0.8] });
	await page.evaluate(() => window.__tp.test.v1.objectActions.applySelectionSet([]));
	await lookFrom(page, [0, 3.5, 10], [0, 2, 0]);

	const run = async (id, say) => {
		const stem = path.join(OUT, 'logs', 'agent-' + id);
		fs.mkdirSync(path.dirname(stem), { recursive: true });
		const going = runAgent(say, link, stem);
		// the agent's page dials in: the host gets the ordinary approval card
		const approved = await h.approveButton(page).click({ timeout: 240000 }).then(() => true, (e) => String(e.message).slice(0, 200));
		console.log('INFO ' + id + ': host approval ' + JSON.stringify(approved));
		const r = await going;
		const names = r.calls.map((c) => c.tool + (c.refused ? '(refused)' : ''));
		console.log(`INFO ${id}: claude -p rc ${r.code}, ${r.seconds} s, ${r.result?.num_turns ?? '?'} turns, cost $${r.result?.total_cost_usd?.toFixed?.(3) ?? '?'}; calls: ${names.join(' > ')}`);
		console.log(`INFO ${id}: it said: ${JSON.stringify(String(r.result?.result ?? '').slice(0, 400))}`);
		return r;
	};

	if (!ONLY.length || ONLY.includes('bounce')) {
		const r = await run('bounce', 'make the ball bounce and squash when it lands');
		h.check(r.code === 0 && r.calls.length > 0, 'bounce 1. the model ran through the agent package and made tool calls (' + r.calls.length + ')');
		await frames(page, 30);
		const block = await page.evaluate(() => window.__lx.block('Ball'));
		const clips = await page.evaluate(() => window.__lx.clips('Ball'));
		const chans = clips.flatMap((c) => c.tracks.map((t) => t.channel));
		console.log('INFO bounce: Ball lattice ' + JSON.stringify(block?.n ?? null) + ', forms ' + JSON.stringify(Object.keys(block?.forms ?? {})) + ', clip channels ' + JSON.stringify(chans));
		h.check(!!block, 'bounce 2. the ball has a lattice now');
		h.check(chans.some((c) => c === 'pos.y') && chans.some((c) => c.startsWith('lat.')), 'bounce 3. ONE clip of the Animation panel holds the motion AND the deformation: ' + chans.join(', '));
		// does it squash where it is lowest? sample the clip the model wrote
		const sampled = await page.evaluate(async () => {
			const s = window.__tp.test.v1;
			const o = window.__lx.byName('Ball');
			const set = s.animationPreview.getAnimSet(o.uuid);
			const clip = set?.clips[set.active];
			if (!clip) return null;
			s.animationPreview.pause(o.uuid);
			const out = [];
			for (let i = 0; i <= 40; i++) {
				const t = (clip.duration * i) / 40;
				s.animationPreview.scrub(o.uuid, t);
				await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
				const pose = window.__lx.pose('Ball');
				out.push({ t: Math.round(t * 1000) / 1000, y: Math.round(o.position.y * 1000) / 1000, deform: Math.round(Math.max(...pose.map(Math.abs)) * 1000) / 1000, topY: pose[7 * 3 + 1] ?? 0 });
			}
			return { duration: clip.duration, loop: clip.loop, out };
		});
		if (sampled) {
			const lowest = sampled.out.reduce((a, b) => (b.y < a.y ? b : a));
			const highest = sampled.out.reduce((a, b) => (b.y > a.y ? b : a));
			console.log(`INFO bounce: clip ${sampled.duration} s ${sampled.loop}; lowest y ${lowest.y} at t ${lowest.t} (deform ${lowest.deform}, top point y offset ${lowest.topY}); highest y ${highest.y} at t ${highest.t} (deform ${highest.deform})`);
			h.check(highest.y - lowest.y > 0.5, `bounce 4. it bounces: y travels ${(highest.y - lowest.y).toFixed(2)} m`);
			h.check(lowest.deform > 0.05 && lowest.topY < -0.05, `bounce 5. and it is SQUASHED where it lands (top point ${lowest.topY} m down at the lowest frame), not at the top (deform ${highest.deform})`);
			await page.evaluate((t) => window.__tp.test.v1.animationPreview.scrub(window.__lx.byName('Ball').uuid, t), lowest.t);
			await frames(page, 4);
			await shot(page, 'agent-bounce-landing');
			await page.evaluate((t) => window.__tp.test.v1.animationPreview.scrub(window.__lx.byName('Ball').uuid, t), highest.t);
			await frames(page, 4);
			await shot(page, 'agent-bounce-top');
		} else h.check(false, 'bounce 4. no clip to sample');
		h.check(r.calls.some((c) => /screenshot|take_photo/.test(c.tool)), 'bounce 6. the model looked at its own result (a screenshot call)');
	}

	if (!ONLY.length || ONLY.includes('forms')) {
		const r = await run('forms', 'give the blob three forms and cycle them');
		h.check(r.code === 0 && r.calls.length > 0, 'forms 1. the model ran through the agent package and made tool calls (' + r.calls.length + ')');
		await frames(page, 30);
		const block = await page.evaluate(() => window.__lx.block('Blob'));
		const clips = await page.evaluate(() => window.__lx.clips('Blob'));
		const forms = Object.keys(block?.forms ?? {});
		const formTracks = [...new Set(clips.flatMap((c) => c.tracks.map((t) => t.channel)).filter((c) => c.startsWith('lat.form.')))];
		console.log('INFO forms: Blob lattice ' + JSON.stringify(block?.n ?? null) + ', forms ' + JSON.stringify(forms) + ', keyed form tracks ' + JSON.stringify(formTracks) + ', clips ' + JSON.stringify(clips.map((c) => [c.name, c.duration, c.loop])));
		h.check(forms.length >= 3, 'forms 2. the blob keeps three named forms (beside rest): ' + forms.join(', '));
		h.check(formTracks.length >= 3 || (formTracks.length >= 2 && forms.length >= 3), 'forms 3. a clip cycles them (form weight tracks: ' + formTracks.join(', ') + ')');
		const distinct = await page.evaluate(async () => {
			const s = window.__tp.test.v1;
			const o = window.__lx.byName('Blob');
			const set = s.animationPreview.getAnimSet(o.uuid);
			const clip = set?.clips[set.active];
			if (!clip) return 0;
			s.animationPreview.pause(o.uuid);
			const seen = new Set();
			for (let i = 0; i < 24; i++) {
				s.animationPreview.scrub(o.uuid, (clip.duration * i) / 24);
				await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
				seen.add(window.__lx.pose('Blob').map((v) => Math.round(v * 20)).join());
			}
			return seen.size;
		});
		h.check(distinct >= 6, `forms 4. played, the blob really changes shape over the clip (${distinct} distinct shapes in 24 samples)`);
		await lookFrom(page, [2.5, 3, 7], [2.5, 1, 0]);
		for (const k of [0, 0.33, 0.66]) {
			await page.evaluate((k) => {
				const s = window.__tp.test.v1;
				const o = window.__lx.byName('Blob');
				const set = s.animationPreview.getAnimSet(o.uuid);
				const clip = set?.clips[set.active];
				if (clip) s.animationPreview.scrub(o.uuid, clip.duration * k);
			}, k);
			await frames(page, 4);
			await shot(page, 'agent-forms-' + String(k).replace('.', '_'));
		}
	}

	h.check(bad.length === 0, 'no shader error in the host console' + (bad.length ? ': ' + bad[0] : ''));
	const errs = h.pageErrors(A);
	h.check(errs.length === 0, 'no page error on the host' + (errs.length ? ': ' + String(errs[0]).slice(0, 300) : ''));
	await h.finish(browser);
});
