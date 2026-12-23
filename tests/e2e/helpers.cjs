// Shared helpers for the e2e suite. Tests are plain node scripts (no runner
// framework) driving two/three real browser contexts through the public
// PeerJS cloud — see README.md for the recipe and gotchas.

const { chromium, webkit } = require('playwright');

const URL = process.env.APP_URL || 'https://theprototype.app:5173/';
/** 49 J2: a cloud plugin URL loaded into every page (a dev server run as a cloud build) */
const CLOUD_PLUGIN = process.env.E2E_CLOUD_PLUGIN || '';

// Optional: seed the peer-server Settings for every test context. Needed when
// the app is served from a hostname the peerHandler treats as LOCAL DEV
// (anything not ending .io/.app — e.g. https://localhost:5175 in a worktree
// lane): default mode then targets a local :9001 signaling server that
// usually isn't running. Example:
//   PEER_CONFIG={"mode":"custom","custom":{"host":"peerjs.theprototype.app","port":443,"path":"/peerjs","secure":true}}
const PEER_CONFIG = process.env.PEER_CONFIG || '';

let failures = 0;

// E2E_COVERAGE=1 (battery-tiers): which APP SOURCE FILES this suite made the browser execute, so a release
// can pick its tier-1 suites by what they cover instead of by their names. Every page setupPage opens runs
// Chromium's precise JS coverage; when its context or the browser closes, the entries are folded into
// { 'src/lib/x.js': <functions that ran>, 'npm:three': … } — a dev-server URL becomes its repo path, a
// pre-bundled dependency one bucket per package — and the process writes that ONCE, at exit, to
// $E2E_COVERAGE_OUT/<suite>.json (default test-results/coverage). A count rather than a yes/no, because
// nearly every suite boots the same app: `battery-desk.cjs map build` subtracts the boot floor per file.
// Meaningful only against a dev server; a built app's hashed chunks map to nothing and are skipped.
const COVERAGE = process.env.E2E_COVERAGE === '1';
/** @type {Map<string, number>} */
const coverageFiles = new Map();
/** @type {Set<any>} */
const coveragePages = new Set();
let coveragePagesSeen = 0;

/** a dev-server script URL as a repo path or dependency bucket; null for vite internals / foreign scripts @param {string} url */
function coverageKey(url) {
	let p;
	try {
		p = decodeURIComponent(new globalThis.URL(url).pathname);
	} catch {
		return null;
	}
	const dep = /\/node_modules\/\.vite\/deps\/([^/]+?)\.js$/.exec(p);
	// optimizer chunks (chunk-XXXX.js) hold code split out of several packages: no single owner, no bucket
	// vite flattens an id: `/` -> `_`, `.` -> `__` (three/examples/jsm/x.js -> three_examples_jsm_x__js, @threlte/core -> @threlte_core)
	// the bundler's shared chunks (client-Cqw3l5wU.js, three.module-CVnfGTZf.js) name no installed package: no bucket either
	if (dep) {
		if (dep[1].startsWith('chunk-')) return null;
		const pkg = (/^(@[^_]+_[^_]+|[^_]+)/.exec(dep[1].replace(/__/g, '.'))?.[1] ?? dep[1]).replace('_', '/');
		return require('fs').existsSync(require('path').resolve(__dirname, '../../node_modules', pkg, 'package.json')) ? 'npm:' + pkg : null;
	}
	const nm = /\/node_modules\/((?:@[^/]+\/)?[^/.][^/]*)\//.exec(p);
	if (nm) return 'npm:' + nm[1];
	// the served tree's own sources: /src/… or /@fs/<this tree>/src/… (never a sibling checkout's src/)
	const tree = require('path').resolve(__dirname, '../..');
	const src = /^\/src\/.+/.test(p) ? p.slice(1) : p.startsWith('/@fs' + tree + '/src/') ? p.slice(('/@fs' + tree + '/').length) : null;
	return src;
}

/** @param {any} page */
async function collectCoverage(page) {
	if (!coveragePages.delete(page)) return;
	const entries = await page.coverage.stopJSCoverage().catch(() => []);
	for (const e of entries) {
		const key = coverageKey(e.url);
		if (!key) continue;
		// a function ran when its first (whole-function) range counted; the script's own top level is one of them
		const ran = (e.functions || []).filter((/** @type {any} */ f) => f.ranges?.[0]?.count > 0).length;
		if (ran) coverageFiles.set(key, Math.max(coverageFiles.get(key) || 0, ran));
	}
}

/** wrap `owner.close` so a context / browser closed by the suite itself still hands its pages' coverage in @param {any} owner @param {() => any[]} pages */
function collectBeforeClose(owner, pages) {
	if (owner.__coverageWrapped) return;
	owner.__coverageWrapped = true;
	const close = owner.close.bind(owner);
	owner.close = async (/** @type {any[]} */ ...args) => {
		for (const page of pages()) await collectCoverage(page);
		return close(...args);
	};
}

if (COVERAGE) {
	process.on('exit', () => {
		const fs = require('fs');
		const path = require('path');
		const suite = path.basename(process.argv[1] || 'unknown').replace(/\.test\.cjs$|\.cjs$/, '');
		const dir = process.env.E2E_COVERAGE_OUT || path.resolve(__dirname, '../../test-results/coverage');
		try {
			fs.mkdirSync(dir, { recursive: true });
			const files = Object.fromEntries([...coverageFiles].sort(([a], [b]) => (a < b ? -1 : 1)));
			// pages: how many were opened, uncollected: how many closed without handing coverage in (a crash)
			fs.writeFileSync(path.join(dir, suite + '.json'), JSON.stringify({ suite, url: URL, pages: coveragePagesSeen, uncollected: coveragePages.size, files }) + '\n');
		} catch (e) {
			console.log('[coverage] not written: ' + /** @type {Error} */ (e).message);
		}
	});
}

/** @param {boolean} ok @param {string} label */
/** A row. `detail` (the measured value) is printed on a FAIL only, so a PASS label stays the same text run to run.
 * @param {any} ok @param {string} label @param {any} [detail] */
function check(ok, label, detail) {
	console.log((ok ? 'PASS ' : 'FAIL ') + label + (!ok && detail !== undefined && detail !== '' ? ' :: ' + String(detail).slice(0, 400) : ''));
	if (!ok) failures++;
}

// TOASTS (mac-toast-strict-sweep): every toast's words are ALSO written into the sr-only live
// regions #a11y-live-polite / #a11y-live-assertive (e3edaee5), and they STAY there after the
// toast is gone. A page-wide getByText / 'text=' on toast copy therefore matches two elements:
// isVisible() throws (strict mode) and a `.catch(() => false)` reads "not shown"; `.first()`
// or a count() reads the 1x1 sr-only copy as "shown" even when no toast rendered. Ask the
// toast itself. scripts/check-e2e.cjs flags the unscoped form.
/** the toast card(s) carrying `text` (string or RegExp), never the live-region copy
 * @param {import('playwright').Page} page @param {string|RegExp} text */
function toast(page, text) {
	return page.locator('.tp-toast', { hasText: text });
}
/** is a toast carrying `text` on screen now? (false, never a throw, when it is not)
 * @param {import('playwright').Page} page @param {string|RegExp} text */
async function toastShown(page, text) {
	return toast(page, text).first().isVisible().catch(() => false);
}

/** Outside Play a Travel node asks first ("The game wants to go to ..."): press Go on that card, as a person would
 * (a real pointer press on the button). `scene` narrows it to one scene's card.
 * @param {import('playwright').Page} page @param {string} [scene] @param {number} [ms] */
async function travelGo(page, scene = '', ms = 15000) {
	const card = toast(page, scene ? 'The game wants to go to "' + scene + '".' : 'The game wants to go to "').first();
	await card.waitFor({ state: 'visible', timeout: ms });
	await card.locator('button', { hasText: /^Go$/ }).click();
}

// Headless Chromium renders WebGL through SwiftShader by default, which makes the
// viewport the frame-rate bottleneck (measured: ~4.5 fps at 1280x720 with the AO
// pass on). These flags hand ANGLE the real GPU when there is one — ANGLE falls
// back to SwiftShader on its own where there isn't, so they are safe everywhere.
// Only worth passing when a test actually cares about frame rate (net-stress).
//
// THE ANGLE BACKEND IS PER PLATFORM. `d3d11` exists only on Windows; on Linux it
// silently falls back to SwiftShader, which is the starved-loop failure above in
// disguise. MEASURED 2026-09-03 on a Linux box with an AMD GPU, same page, same
// 660Hz voice: d3d11 -> SwiftShader, 2 audio samples per 600 ms, 6 rAF/s; vulkan ->
// the real GPU, 37 samples per 600 ms, 61 rAF/s. An 80 ms note is invisible to the
// first and obvious to the second.
const ANGLE_BACKEND = process.platform === 'win32' ? 'd3d11' : process.platform === 'darwin' ? 'metal' : 'vulkan';
const GPU_ARGS = [
	'--use-gl=angle',
	'--use-angle=' + ANGLE_BACKEND,
	...(ANGLE_BACKEND === 'vulkan' ? ['--enable-features=Vulkan'] : []),
	'--enable-gpu',
	'--ignore-gpu-blocklist'
];

// WEBGPU_ARGS: what a WebGPU suite asks for so that its adapter is THIS machine's GPU, also on a slot that hands it
// no GPU_ARGS (a desk.local worker). On Linux that is the Vulkan feature (what the cinematic suites always passed).
// On macOS headless Chromium has the GPU switched off: without --enable-gpu, WebGPU answers with the SwiftShader
// fallback adapter (vendor google, architecture swiftshader, isFallbackAdapter true), which the app does not offer
// the Cinematic view on; a suite that forces it through there (debugCinematicSoftware) draws on a software adapter
// no Mac user has. MEASURED 2026-11-30 on a Mac Studio (M5 Ultra), headless, the suites' flags: alone -> swiftshader;
// + --enable-gpu -> apple metal-3; + --ignore-gpu-blocklist alone -> swiftshader (mac-cinematic-metal).
const WEBGPU_ARGS = ['--enable-unsafe-webgpu', '--enable-features=Vulkan', ...(process.platform === 'darwin' ? ['--enable-gpu'] : [])];

/**
 * The premise of a WebGPU suite: the adapter it draws on is a HARDWARE one. Prints the adapter and checks
 * isFallbackAdapter is false and neither vendor nor architecture is SwiftShader, so a run can never fall back to the
 * software adapter silently (the Mac did, v1.86.0..v1.88.0: no --enable-gpu, see WEBGPU_ARGS). Not checked, only
 * printed, where software is the known environment: the GitHub runner (BATTERY_CI=1, these suites are optional there)
 * or a run that asks for it (E2E_SOFTWARE_WEBGPU=1, e.g. a GPU-less Linux box with debugCinematicSoftware).
 * @param {any} page @returns {Promise<boolean>} true = hardware
 */
async function webgpuPremise(page) {
	const a = await page.evaluate(async () => {
		const ad = await navigator.gpu?.requestAdapter();
		if (!ad) return null;
		const i = /** @type {any} */ (ad).info || {};
		return { vendor: String(i.vendor || ''), architecture: String(i.architecture || ''), fallback: !!(i.isFallbackAdapter ?? /** @type {any} */ (ad).isFallbackAdapter) };
	});
	const name = a ? `${a.vendor || '?'} ${a.architecture}`.trim() : 'none';
	const hw = !!a && !a.fallback && !/swiftshader/i.test(`${a.vendor} ${a.architecture}`);
	const allowed = BATTERY_CI ? 'BATTERY_CI, the GitHub runner' : process.env.E2E_SOFTWARE_WEBGPU === '1' ? 'E2E_SOFTWARE_WEBGPU=1' : '';
	if (!hw && allowed) console.log(`  adapter: ${name} (software fallback, allowed: ${allowed})`);
	// a software adapter is the SLOT's missing GPU, not an app failure (sweep-2: cinematic-view 24/1 on the PC GPU
	// slot, whose WebGPU is SwiftShader, read as a red check): rc 2 with the adapter named, like a missing navigator.gpu
	else if (!hw) fixtureMissing(`a hardware WebGPU adapter (this slot gives ${name}, isFallbackAdapter ${a ? a.fallback : 'n/a'}): a desk.gpu suite, run it on a slot whose WebGPU is the machine's GPU (Mac --enable-gpu, Deck GPU slot)`);
	else check(true, `premise: WebGPU draws on a hardware adapter, not a software one (adapter: ${name})`);
	return hw;
}

// Headless Chromium HAS no audio device, but WebAudio still runs against a null
// sink and an AnalyserNode still sees the samples — measured: a 0.5-amplitude
// 440Hz sine reads peak RMS 0.355 against a theoretical 0.5/sqrt(2) = 0.3536, and
// an OfflineAudioContext render of a unit sine reads 0.7071 against 1/sqrt(2).
// So audio IS measurable here; what is NOT is whether it sounds good.
//
// The autoplay flag is what keeps the context out of 'suspended' without a real
// gesture. Pass these for any suite that asserts on sound.
//
// GPU_ARGS IS PART OF IT, and not optionally. An AnalyserNode only reports the
// instant you read it, so the metrics loop has to sample often — and on a
// SwiftShader page the 3D render starves the main thread badly enough that the
// loop barely runs. MEASURED on the same ping chime: 2 samples per 500ms reading
// peak 0.0051 without the GPU args, 30 samples reading 0.1303 with them. The low
// number is not quieter audio, it is the loop missing the attack and catching only
// the decay tail — so a threshold tuned on one is meaningless on the other. Folded
// in here rather than documented, because this is exactly the mistake a caller
// makes silently. (Same family as the GPU_ARGS rate-assertion rule in the e2e skill.)
const AUDIO_ARGS = ['--autoplay-policy=no-user-gesture-required', ...GPU_ARGS];

// showhide-v8 ($lib/deviceClass): an unfolded foldable counts as a PHONE only when the browser says "mobile". Chromium
// reports navigator.userAgentData.mobile from Playwright's isMobile ONLY when a userAgent override is set, so an N6
// context without one reads as a TABLET (viewport handles on, no Panels button). The real N6 runs Chrome with a phone
// UA (this one); use it with { hasTouch: true, isMobile: true } to emulate the unfolded phone.
const N6_UA = 'Mozilla/5.0 (Linux; Android 15; PLK110) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

/**
 * Run a press gesture (`act`) on one element and say whether it ARRIVED: which of pointerdown /
 * pointerup / click reached the element, what sat under its centre first, and whether it was still
 * in the document. 48 G1: the intermittent deployed-build reds (J12's ✓, the image editor's phone
 * Apply crop) were presses that never became a click, and a check three lines later could only say
 * "nothing happened". Logs one line when no click reached the element; returns the record.
 * @param {any} page @param {any} loc a Playwright locator @param {() => Promise<any>} act @param {number} [settleMs]
 */
async function watchPress(page, loc, act, settleMs = Number(process.env.WATCH_SETTLE_MS ?? 600)) {
	const el = await loc.elementHandle();
	await page.evaluate((el) => {
		const r = el.getBoundingClientRect();
		const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
		const name = (n) => (!n ? 'nothing' : n === el || el.contains(n) ? 'target' : n.id || String(n.className || '').slice(0, 40) || n.tagName);
		const log = [];
		const t0 = performance.now();
		// `!` = defaultPrevented by the time it got here (a capture-phase eater runs before this listener)
		const on = (e) => log.push(`${e.type}:${name(e.target)}${e.defaultPrevented ? '!' : ''}${el.isConnected ? '' : ':detached'}@${Math.round(performance.now() - t0)}`);
		const types = ['pointerdown', 'pointerup', 'click', 'touchstart', 'touchend', 'touchcancel'];
		for (const t of types) window.addEventListener(t, on, true);
		// touch defaultPrevented is only final after the target's own handlers: read it again on the way out
		const late = (e) => e.defaultPrevented && log.push(`${e.type}-prevented-in-bubble`);
		for (const t of ['touchstart', 'touchend']) window.addEventListener(t, late, false);
		window.__watchPress = { hit: name(hit), log, off: () => { types.forEach((t) => window.removeEventListener(t, on, true)); ['touchstart', 'touchend'].forEach((t) => window.removeEventListener(t, late, false)); } };
	}, el);
	await act();
	// a TOUCH tap's click comes after the tap gesture resolves (Chromium may hold it for a double-tap), so
	// keep listening a moment before reading
	await page.waitForTimeout(settleMs);
	const rec = await page.evaluate(() => {
		const w = window.__watchPress;
		w?.off();
		return w ? { hit: w.hit, log: w.log, reached: w.log.some((l) => /^click:target(@|:)/.test(l)), eaten: w.log.some((l) => l.startsWith('click:target!')) } : null;
	});
	if (rec && !rec.reached) console.log(`  (watchPress) no live click reached the element${rec.eaten ? ' (a click arrived already defaultPrevented — eaten in capture)' : ''}: under its centre ${rec.hit}; events ${rec.log.join(' ') || 'none'}`);
	return rec;
}

// The host's Approve on a connection request. A CLOUD build (every Pages deploy: the cloud plugin
// publishes `rolesInfo`) asks for a ROLE instead — "View only" / "Editor access" / "Reject" — and
// draws NO button named "Approve"; "Editor access" is the plain build's Approve. 48 G1: invite-link-live
// (L2) and net-peer-id (L2b) were red on every deployed build since 1.34 for exactly this — the request
// reached the host, and the suite waited for a label the cloud card never renders.
const APPROVE_LABEL = /^(Approve|Editor access)$/;
/** @param {any} scope a page or a locator (one request card) */
function approveButton(scope) {
	return scope.getByRole('button', { name: APPROVE_LABEL }).first();
}

// ARMED BUTTONS (src/lib/askArm.js): the buttons of a question another party can time (an AI app's question, a join
// request, a peer's offer) answer only after they have been in view for a moment, and only to a REAL press. The app
// marks them: data-armed="wait", then "ready". A page-script `el.click()`, a dispatched click and a forced click on
// such a button do nothing in the app, and setupPage turns one into a page error that finish() prints as a FAIL row
// naming the button. Press them with these.
/** Press an armed button for real once it is ready. Also fine for a plain button. A pointer press first; when the
 * pointer cannot reach it (a card that never settles for Playwright's probe, the render-paused overlay of a headless
 * tab over it), the keyboard: focus and Enter, which is a real press too. @param {any} locator the button
 * @param {{timeout?: number}} [opts] @returns {Promise<boolean>} false when it was not there, never became ready, or took no press */
async function pressArmed(locator, { timeout = 15000 } = {}) {
	const b = locator.first();
	const page = b.page();
	const end = Date.now() + timeout;
	let keys = false;
	/** the distinct states on the way, each with when (s) it was first seen @type {string[]} */
	const trail = [];
	const t0 = Date.now();
	let snapped = false;
	const seen = (/** @type {string} */ w) => {
		if (trail[trail.length - 1]?.replace(/^\S+ /, '') !== w && trail.length < 14) trail.push(((Date.now() - t0) / 1000).toFixed(1) + 's ' + w);
	};
	for (;;) {
		const left = end - Date.now();
		if (left <= 0) {
			console.log('[pressArmed] no press on ' + b + ': ' + trail.join(' -> ')); // a red row's reasons, in the log
			return false;
		}
		try {
			await b.waitFor({ state: 'visible', timeout: left });
			if ((await b.getAttribute('data-armed', { timeout: 1000 })) === 'wait' || (await b.isDisabled({ timeout: 1000 }))) {
				seen(
					'waiting: ' +
						(await b
							.evaluate((/** @type {any} */ n) => {
								const r = n.getBoundingClientRect();
								return n.dataset.armed + (n.disabled ? ' off' : '') + ' at y ' + Math.round(r.top / 20) * 20 + ' of ' + innerHeight + (document.visibilityState === 'visible' ? '' : ', hidden tab');
							}, null, { timeout: 1000 })
							.catch(() => '?'))
				);
				await sleep(100);
				continue;
			}
			// THIS button, not whatever the locator finds after the press (another card's button with the same label)
			const el = await b.elementHandle({ timeout: 1000 });
			await el.evaluate((/** @type {any} */ n) => {
				n.__armPress = 0;
				n.__armTook = null;
				n.addEventListener('click', (/** @type {any} */ e) => (n.__armPress = e.isTrusted ? 1 : -1), { once: true, capture: true });
				// judged right after the app's own handler (it runs at the root, before window): a refused press has set
				// the button waiting again by then. Later the card's leaving slide does the same to a button that answered
				window.addEventListener('click', () => (n.__armTook = n.dataset.armed !== 'wait'), { once: true });
			});
			let note = '';
			if (keys) {
				await el.focus();
				note = (await el.evaluate((/** @type {any} */ n) => document.activeElement === n)) ? 'it had the focus' : 'it did not take the focus';
				await page.keyboard.press('Enter');
			} else
				await el.click({ timeout: Math.min(3000, Math.max(500, end - Date.now())) }).catch((/** @type {any} */ e) => {
					const lines = String(e?.message ?? e).split('\n');
					note = (lines.find((l) => /intercepts pointer events|not stable|not visible|not enabled|outside of the viewport|detached/.test(l)) ?? lines[0]).trim().slice(0, 200);
				});
			await sleep(60);
			// taken = a real press reached the button, and the button is gone or still ready. A press on a button that
			// slid just before it (a row above came or went) is not taken: the button waits again where it now is.
			const got = await el.evaluate((/** @type {any} */ n) => ({ press: n.__armPress, taken: n.__armTook ?? (!n.isConnected || n.dataset.armed !== 'wait') })).catch(() => ({ press: 1, taken: true }));
			if (got.press === 1 && got.taken) return true;
			seen(got.press !== 1 ? 'the ' + (keys ? 'key' : 'pointer') + ' press did not reach it (' + got.press + '; ' + note + ')' : 'the app refused the press (the button had moved)');
			if (got.press !== 1) keys = !keys;
		} catch (e) {
			seen('not visible, or gone: ' + String(/** @type {any} */ (e)?.message ?? e).split('\n')[0].replace(/\d+ms/, 'Nms').slice(0, 120));
			if (!snapped) {
				snapped = true;
				// what the page shows at the first miss: each card's words and buttons (state, y)
				const shot = await page
					.evaluate(() => [...document.querySelectorAll('.tp-toast')].map((t) => String(t.textContent).trim().replace(/\s+/g, ' ').slice(0, 50) + ' [' + [...t.querySelectorAll('button')].map((x) => String(x.textContent).trim().slice(0, 14) + ':' + (x.dataset.armed ?? '-') + (x.disabled ? ':off' : '') + ':' + Math.round(x.getBoundingClientRect().top)).join('|') + ']').join(' ;; ') + ' (h ' + innerHeight + ', ' + document.visibilityState + ')')
					.catch((/** @type {any} */ x) => 'no page answer: ' + String(x?.message ?? x).slice(0, 60));
				trail.push('page: ' + shot);
			}
			await sleep(100);
		}
	}
}
/** The button with exactly this label (string) or matching it (RegExp), in the newest toast carrying `toast` when given,
 * else the last such button on the page (toast, bell list, drawer, dialog). @param {any} page @param {string|RegExp} label
 * @param {{toast?: string|RegExp, within?: string}} [opts] `within`: a selector the button must match */
function armedButton(page, label, { toast: text, within = 'button' } = {}) {
	const name = label instanceof RegExp ? label : new RegExp('^\\s*' + String(label).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$');
	const scope = text === undefined ? page : page.locator('.tp-toast', { hasText: text }).filter({ has: page.locator(within, { hasText: name }) }).last();
	return scope.locator(within, { hasText: name }).last();
}
/** pressArmed(armedButton(...)) @param {any} page @param {string|RegExp} label @param {{toast?: string|RegExp, within?: string, timeout?: number}} [opts] */
const pressArmedLabel = (page, label, opts = {}) => pressArmed(armedButton(page, label, opts), opts);
/** setupPage's tripwire: a press an armed button cannot take is a page error (see ARMED BUTTONS) */
const ARMED_TRIPWIRE = () => {
	const say = (/** @type {any} */ b, /** @type {string} */ how) =>
		setTimeout(() => {
			throw new Error('E2E armed button "' + String(b.textContent ?? '').trim().slice(0, 40) + '" got a ' + how + ': it answers only a real press, use h.pressArmed');
		});
	const click = HTMLElement.prototype.click;
	HTMLElement.prototype.click = function () {
		// an enabled one is reported by the listener below; a waiting one is disabled and would fire nothing
		if (this.dataset?.armed && /** @type {any} */ (this).disabled) say(this, 'page-script click while it waits');
		return click.call(this);
	};
	document.addEventListener(
		'click',
		(e) => {
			const b = /** @type {any} */ (e.target)?.closest?.('[data-armed]');
			if (b && !e.isTrusted) say(b, 'click from page script');
		},
		true
	);
};
const ARMED_PRESS_ERROR = /^E2E armed button /;

/** @param {any=} options e.g. {args: ['--use-fake-device-for-media-stream']} */
function launch(options = {}) {
	// background pages must keep full-rate rAF — synced-clock phase checks
	// (module-sdk wave) read stale frames on a throttled renderer otherwise
	const noThrottle = [
		'--disable-background-timer-throttling',
		'--disable-renderer-backgrounding',
		'--disable-backgrounding-occluded-windows'
	];
	const { args = [], ...rest } = options;
	// E2E_BROWSER=webkit (lane webkit-smoke): the same suite on Playwright's WebKit, the closest stand-in for iOS
	// Safari. The Chromium switches mean nothing there and WebKit refuses unknown ones, so none are passed.
	if (process.env.E2E_BROWSER === 'webkit') return webkit.launch({ headless: true, ...rest });
	return chromium.launch({ headless: true, args: launchArgs([...noThrottle, ...args], process.env.E2E_CHROMIUM_EXTRA_ARGS), ...rest });
}

/** 107b-int-1: E2E_CHROMIUM_EXTRA_ARGS = space-separated switches a HOST adds to every launch (the Mac's
 * --disable-features=WebRtcHideLocalIpsWithMdns: two headless pages there only meet over host candidates). It is a
 * host setting, set in that machine's lane env: never in app code, never in a suite. Chromium keeps only the LAST
 * --disable-features, so every one (the suite's and the host's) is folded into one switch.
 * @param {string[]} args @param {string=} extra @returns {string[]} */
function launchArgs(args, extra) {
	const all = [...args, ...String(extra ?? '').split(/\s+/).filter(Boolean)];
	const KEY = '--disable-features=';
	const off = [...new Set(all.filter((a) => a.startsWith(KEY)).flatMap((a) => a.slice(KEY.length).split(',')).filter(Boolean))];
	const rest = all.filter((a) => !a.startsWith(KEY));
	return off.length ? [...rest, KEY + off.join(',')] : rest;
}

/**
 * Fresh context + page with debug stores enabled, waits for hydration.
 * `options.context` is spread into newContext (viewport, hasTouch, …);
 * `options.storage` seeds extra localStorage keys BEFORE the app boots, for
 * prefs that must be in place at module-eval time (e.g. `viewMode`).
 * @returns {{ctx: any, page: any, id: string}}
 */
async function setupPage(browser, name, options = {}) {
	// E2E_BLOCK_SW=1: a deployed (PROD) build registers /sw.js, and page.route() never sees a request a service
	// worker forwards — suites that mock a server by route (vr-ai-panel, vr-ai-voice) need it blocked there (36-int-124)
	// E2E_BROWSER=webkit: the same, always. Playwright's WebKit does not route a request the page's service worker
	// re-issues, so a route.fulfill'd cross-origin fetch (cdn.example.test) reaches the real network, fails DNS, and the
	// page sees "FetchEvent.respondWith received an error: Load failed" (the app reports it as CORS); Chromium routes it (lane webkit-cors-check)
	const sw = process.env.E2E_BLOCK_SW === '1' || process.env.E2E_BROWSER === 'webkit' ? { serviceWorkers: /** @type {'block'} */ ('block') } : {};
	const ctx = await browser.newContext({ ignoreHTTPSErrors: true, ...sw, ...(options.context ?? {}) });
	// CI only: the slow-runner allowance (see CI_DEFAULT_TIMEOUT_MS) — an explicit timeout in a suite still wins
	if (BATTERY_CI) ctx.setDefaultTimeout(CI_DEFAULT_TIMEOUT_MS);
	await ctx.addInitScript(ARMED_TRIPWIRE);
	await ctx.addInitScript((peerConfig) => {
		localStorage.setItem('debugStores', 'true');
		// 20-release-findings: a report made by a test is filed as env dev (errorReports.js TEST_RUN_KEY), so triage drops it
		localStorage.setItem('tp.testRun', 'true');
		localStorage.setItem('hasSeenDisclaimer', 'true');
		// RW: a fresh profile is a "first visit", which opens the welcome overlay over
		// the whole UI. The whats-new suite clears this flag to test that path.
		// (With it set and no lastSeenVersion, startWhatsNew marks the version seen
		// silently — so no update badge/toast appears either.)
		localStorage.setItem('hasSeenWelcome', 'true');
		if (peerConfig) localStorage.setItem('peerServerConfig', peerConfig);
		// 103 H7: the suites written before the gizmo styles drag three's own handles (style A); the
		// app's default is B, all in one, on every device (it was Auto: B with a mouse, C on touch), so a
		// suite that wants another seeds its own `gizmoStyle` through options.storage (which runs after this
		// and wins), and one that wants the true default removes the key (gizmo-touch-default)
		if (localStorage.getItem('gizmoStyle') === null) localStorage.setItem('gizmoStyle', 'A');
	}, PEER_CONFIG);
	// E2E_NO_PERF_OFFER=1: a deployed PREVIEW build offers perf reports in a sticky toast that covers clicks and
	// lands in golden frames — answer it up front for proofs against a preview (36-int-125)
	if (process.env.E2E_NO_PERF_OFFER === '1') await ctx.addInitScript(() => localStorage.setItem('perfReports:offered', 'no'));
	// ci-speed: the LEAN DRAW (see LEAN_DRAW) — GitHub battery only, and a suite listed in battery.json `ci.fullDraw` draws
	// in full. Seeded only where the key is absent, so a suite or the app that changes one of these prefs keeps its
	// change across a reload, and a suite's own `options.storage` (installed below) still wins.
	if (LEAN_DRAW)
		await ctx.addInitScript((lean) => {
			for (const [k, v] of Object.entries(lean)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v);
		}, LEAN_DRAW_STORAGE);
	// E2E_NO_ERROR_REPORTS=1 (48-int): a deployed build sends REAL anonymous error reports (48 O1), and a proof's
	// deliberate page errors on theprototype.pages.dev would count as production — the release's error-spike check
	// (O2's auto-rollback) must not read them. Proofs against Pages builds switch reporting off (a suite's own choice wins)
	if (process.env.E2E_NO_ERROR_REPORTS === '1')
		await ctx.addInitScript(() => localStorage.getItem('errorReports:send') ?? localStorage.setItem('errorReports:send', 'false'));
	// plan 99 K7: a tool that would offer an official module (the boolean: Mesh booleans) asks nothing on a test page
	// and goes on with what is loaded; a suite about the offer itself passes options.officialOffers
	if (!options.officialOffers)
		await ctx.addInitScript(() => localStorage.getItem('tp:officialModulesAuto') ?? localStorage.setItem('tp:officialModulesAuto', 'never'));
	// options.audio installs the destination TAP before any app code runs, so
	// everything the app plays can be measured. Opt-in on purpose: it inserts a
	// gain node in front of ctx.destination, and `spatial-voice` asserts on the
	// exact shape of its panner chains.
	if (options.audio) await ctx.addInitScript(AUDIO_TAP_SOURCE);
	// options.init = fn or [fn, arg]: a listener the suite needs from the FIRST frame (44 L5's ResizeObserver
	// guard) — installed before the first navigation, so no extra reload (reloads are scarce on 1.32+)
	if (options.init) await ctx.addInitScript(...(Array.isArray(options.init) ? options.init : [options.init]));
	// E2E_CLOUD_PLUGIN=<url> (49 J2): load a cloud plugin into a DEV server, so a suite runs against a
	// cloud build's roles/rooms with the lane's code (production's https://theprototype.pages.dev/
	// cloud-plugin.js is CORS-open). setupPage then also waits for the plugin's capability gate.
	if (CLOUD_PLUGIN) await ctx.addInitScript((url) => localStorage.setItem('cloudPluginUrl', url), CLOUD_PLUGIN);
	// caller overrides last, so a test can replace any of the defaults above
	if (options.storage) {
		await ctx.addInitScript((extra) => {
			for (const [k, v] of Object.entries(extra)) localStorage.setItem(k, String(v));
			// an agent page as the agent package makes it (tools/agent browserEngine agentStorage): its own profile
			// shares what it adds. A suite's own value wins, and it is set once so a later change in the page stays.
			if (extra.agentApi === '1' && !('shared:shareNewFiles' in extra) && localStorage.getItem('shared:shareNewFiles') === null) localStorage.setItem('shared:shareNewFiles', 'always');
		}, options.storage);
	}
	// options.route = [url, handler]: a ctx.route installed before the first navigation (56-union: a fake agent page
	// replaces a module the app would load — dev servers only, a PROD service worker hides routes)
	if (options.route) await ctx.route(options.route[0], options.route[1]);
	const page = await ctx.newPage();
	if (BATTERY_CI) wrapSlowWaits(page);
	if (PAUSE_IDLE) trackIdlePage(page, name);
	if (COVERAGE) {
		// resetOnNavigation off: a suite's reloads (freshReload, a hash change) keep counting into one record
		await page.coverage.startJSCoverage({ resetOnNavigation: false });
		coveragePages.add(page);
		coveragePagesSeen++;
		collectBeforeClose(ctx, () => [...coveragePages].filter((p) => p.context() === ctx));
		collectBeforeClose(browser, () => [...coveragePages]);
	}
	// E2E_CPU_THROTTLE=<rate> (scatter-sync): CDP CPU throttling on every page, so a suite can be run the way
	// GitHub's runners run it (2-4 slow vCPUs, SwiftShader) on a fast box — `4` = four times slower main threads
	const throttle = Number(process.env.E2E_CPU_THROTTLE || 0);
	if (throttle > 1) await (await ctx.newCDPSession(page)).send('Emulation.setCPUThrottlingRate', { rate: throttle });
	// E2E_LONGTASKS=<ms> (scatter-sync): print every main-thread task longer than that, with when it ran —
	// a Playwright click that "waits for scheduled navigations" for 30 s is a page that did not yield
	const longMs = Number(process.env.E2E_LONGTASKS || 0);
	if (longMs > 0) {
		await page.addInitScript((ms) => {
			try {
				new PerformanceObserver((list) => {
					for (const e of list.getEntries()) if (e.duration >= ms) console.warn(`[longtask] ${Math.round(e.duration)} ms at ${new Date(performance.timeOrigin + e.startTime).toISOString().slice(11, 23)}`);
				}).observe({ type: 'longtask', buffered: true });
			} catch {}
		}, longMs);
		page.on('console', (m) => m.text().startsWith('[longtask]') && console.log(`[${name}] ${m.text()}`));
	}
	// Page errors were LOGGED and nothing more, so a suite could sail past a
	// component that had crashed on mount: a duplicate each-key threw inside the
	// Animation window, the pane stopped opening for real users, and every check
	// that read a store still passed. They are collected now — `finish` fails the
	// run on anything that looks like a svelte/render crash, and `pageErrors(peer)`
	// lets a suite assert on them directly.
	/** @type {string[]} */
	page.__errors = [];
	/** @type {string[]} */
	page.__externalErrors = [];
	page.on('pageerror', (err) => {
		// 48 G1 (R40's phone "Failed to fetch"): troika-three-text resolves the glyphs of every label that
		// names no font (none in the app does) by fetching font data from cdn.jsdelivr.net/gh/lojjic/
		// unicode-font-resolver AT RUN TIME, and a failed fetch surfaces as an uncaught page error.
		// Proven by aborting only that CDN (lanes-30/after-48/48-tests/font-cdn-probe.cjs). That is a third-
		// party NETWORK fact, not an app crash: it is filed apart (h.externalErrors) and named, so "no page
		// errors" stops being a coin flip on the CDN. The product follow-up (self-host the font data) is recorded.
		if (/Failed to fetch/.test(err.message ?? '') && /getFontsForString/.test(err.stack ?? '')) {
			page.__externalErrors.push('troika font CDN unreachable: ' + err.message);
			console.log(`[${name} external] troika font CDN fetch failed (unicode-font-resolver): ${err.message}`);
			return;
		}
		page.__errors.push(err.message ?? String(err));
		console.log(`[${name} pageerror] ` + err.stack);
	});
	// 30 P0: every console message, from BEFORE the first navigation — a warning printed on
	// the first frame (three's shadow-map deprecation) is invisible to a listener attached
	// after boot. `{type, text}`; `console-hygiene` reads it.
	/** @type {{type: string, text: string}[]} */
	page.__console = [];
	page.on('console', (message) => page.__console.push({ type: message.type(), text: message.text() }));
	// 27-D: `options.hash` loads the app WITH a hash (`{ hash: '#safe' }`). It has to be
	// on the initial navigation, not set afterwards: safe mode is read once during
	// onMount, so a hash assigned to a live page arrives long after the decision.
	// Absent means an unchanged URL, so every existing caller is untouched.
	// options.url (fix-late-joiners): a page of ANOTHER build (a release next to the branch: the wire both ways) (105-slots: the release before this one, for a two-tree run)
	const bootStart = Date.now();
	await page.goto((options.url ?? URL) + (options.hash ?? ''), { waitUntil: 'domcontentloaded', timeout: Math.max(60000, BOOT_CAP_MS) });
	await page.waitForTimeout(4000);
	// 43-tests: a THIRD page in one browser boots in ~50 s on a loaded e2e box (two pages already
	// rendering software GL starve it: logs/p1-probe6.log — no error, no crash, just slow), so the
	// old 30 s cap killed every three-peer suite (invite-link-live, script-nodes) at `setupPage(C)`.
	// This waits for the same state; it only stops calling a slow boot a dead one. The options are
	// the THIRD argument: passed second (as this line did) they are the page-function's `arg`, and
	// Playwright's default 30 s applied whatever the number said.
	// freshreload-wait: the same boot wait as freshReload (waitForBoot), at least the 90 s above
	await waitForBoot(page, name + ' setup', { since: bootStart, atLeast: Math.max(90000, options.atLeast ?? 0) });
	if (CLOUD_PLUGIN)
		await page
			.waitForFunction(() => window.__tp.test.v1.cloudHooks?.hasCapabilityProvider?.(), null, { timeout: 30000 })
			.catch(() => console.log(`[${name}] E2E_CLOUD_PLUGIN set, but no plugin registered within 30 s`));
	const id = await page.evaluate(
		() => new Promise((r) => window.__tp.test.v1.peers.subscribe((p) => r(p?.peer?.id))())
	);
	console.log(name + ' id: ' + id);
	// CI: the frame rate this page draws at, read by battery.cjs (SLOW RUNNER under SLOW_RUNNER_FPS)
	if (BATTERY_CI) {
		const fps = await measureFps(page);
		console.log(`[helpers] fps ${name}: ${fps ?? 'unmeasured'}${fps !== null && fps < SLOW_RUNNER_FPS ? ` (SLOW RUNNER, under ${SLOW_RUNNER_FPS} fps)` : ''} ${LEAN_DRAW ? '[lean draw]' : '[full draw]'}`);
	}
	return { ctx, page, id };
}

/**
 * `setupPage` for a LATE page while `others` are already up. Every page in one headless browser
 * renders software GL continuously, so on a loaded e2e box a third page's boot was starved past
 * 90 s by the two already drawing (43-tests: script-nodes, invite-link-live). The others' DRAWING
 * is paused through the app's own overload-guard pause (`overloadGuard.pauseRendering` — what the
 * app does itself when frames freeze) for the length of the boot, and resumed after: their
 * sessions, sockets and stores keep running, only the frames stop. Use it only where the suite
 * does not assert on what those pages draw during the boot.
 * @param {any} browser @param {string} name @param {any[]} others @param {any=} options
 */
async function setupPageQuiet(browser, name, others, options = {}) {
	// ci-speed: under PAUSE_IDLE the others are already paused while the new page boots (it is the page being driven)
	if (PAUSE_IDLE) return setupPage(browser, name, options);
	for (const peer of others) await peer.page.evaluate(() => window.__tp.test.v1.overloadGuard.pauseRendering('e2e: another page boots'));
	try {
		return await setupPage(browser, name, options);
	} finally {
		for (const peer of others) await peer.page.evaluate(() => window.__tp.test.v1.overloadGuard.resumeRendering()).catch(() => {});
	}
}

/**
 * uir-people (Connect B, "Invite-first pill"): the idle pill leads with Invite + Join…, and the dial field
 * ("Enter peer ID to connect") shows only after Join…. Bring it up — after the squeezed dot when the pill is
 * compact (44 M14) — and return its locator. Safe to call when it is already showing.
 * @param {any} page
 */
async function openDial(page) {
	const field = page.locator('input[placeholder="Enter peer ID to connect"]');
	const squeezedDot = page.locator('#connect-squeeze-dot');
	const join = page.locator('#connect-join');
	// Join… is drawn only while the pill is idle, and a peer that has just lost its last conn takes a few
	// seconds to get there (colocation-phone U: the headset dials again after the phone left) — the old
	// always-there field simply waited, so poll for either (30 s, the old fill's own timeout)
	for (const until = Date.now() + 30000; Date.now() < until; await page.waitForTimeout(250)) {
		if (await field.isVisible().catch(() => false)) return field;
		if (await squeezedDot.isVisible().catch(() => false)) await squeezedDot.click().catch(() => {});
		if (await join.isVisible().catch(() => false)) {
			await join.click().catch(() => {});
			await field.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
		}
	}
	return field;
}

/** Connect `from` to `to` (approve on `to`), then let the mesh settle. */
async function connect(from, to, settleMs = 9000) {
	// test-health-1: dial the id the page holds NOW. setupPage reads it before the signaling link
	// has opened, and a page whose first id the server reports as taken re-rolls it
	// (peerHandler 'unavailable-id') — behaviours dialled the stale id and waited 30 s for an
	// Approve card that could never come. Wait (bounded) for both links, then re-read both ids.
	for (const peer of [from, to]) {
		const live = await peer.page
			.waitForFunction(
				() => {
					/** @type {any} */ let p;
					window.__tp.test.v1.peers.subscribe((v) => (p = v))();
					return p?.peer?.open && p.peer.id ? p.peer.id : false;
				},
				null,
				{ timeout: 20000 }
			)
			.then((r) => r.jsonValue())
			.catch(() => null);
		if (live && live !== peer.id) {
			console.log(`[helpers] ${peer.id} is ${live} now (the id was re-rolled)`);
			peer.id = live;
		}
	}
	// 44 M14: on a narrow window (net-stress's 800 px) the floating pill is SQUEEZED to its status dot,
	// and the dial input shows only after a tap on it — press it first when it is what is there
	// …and on the Invite-first pill (uir-people) the field shows after Join…
	await step(from, 'fill the peer id', async () => (await openDial(from.page)).fill(to.id));
	// PATIENT: a GitHub runner (SwiftShader, two or three rendering pages) keeps the dialler's main thread in native
	// render/GL work, so Playwright's input waits 16-31 s for it to be taken (measured by the #643 CPU profile:
	// ~97% `(program)`, green tries 16-18 s, red ones crossed the 30 s default with the click still queued).
	// Every actionability check still runs; only the wait is longer, and only on CI (CONNECT_CLICK_MS: the
	// slow-runner allowance). A slow one is LOGGED, so the margin left is visible in every battery log
	// (grep "[helpers] slow click").
	const slow = (what, t0) => {
		const s = (Date.now() - t0) / 1000;
		if (s > 5) console.log(`[helpers] slow click: ${what} took ${s.toFixed(1)} s (limit ${CONNECT_CLICK_MS / 1000} s)`);
	};
	const tConnect = Date.now();
	await step(from, 'press Connect', () =>
		from.page.getByRole('button', { name: 'Connect', exact: true }).click({ timeout: CONNECT_CLICK_MS })
	);
	slow('press Connect', tConnect);
	// R22 round 33 REMOVED the dial-time ask (round 31's "Save & connect / Connect anyway /
	// Cancel"), and with it the block that used to answer it here. A dialer holding work in
	// an UNNAMED scene now dials immediately; the question is put at the HOST's APPROVAL
	// instead, as a blocking modal (#confirm-dialog-save / -dismiss / -cancel).
	//
	// That modal is deliberately NOT answered here: which of its three endings a suite wants
	// is a per-suite decision (connect-decision drives all three by hand), and a suite that
	// wants the OLD classic share-or-stash merge instead parks the setting that restores it —
	// `h.setupPage(browser, 'X', { storage: { 'connect:mergeOnConnect': 'true' } })`.
	// a cloud build (Pages deploys) asks the host for a ROLE instead — "View only" / "Editor access" /
	// "Reject" (cloudHooks roles); "Editor access" is the plain build's Approve
	const tApprove = Date.now();
	await step(to, 'approve the request', () => approveButton(to.page).click({ timeout: CONNECT_CLICK_MS }));
	slow('approve the request', tApprove);
	await from.page.waitForTimeout(settleMs);
	// scatter-sync: the settle is a MINIMUM now — on a slow runner (GitHub, SwiftShader) the approval
	// dial-back took 15 s to open, so a suite's first edit raced a conn that was still negotiating.
	// Wait (bounded, never failing here) until BOTH ends hold an open conn to the other.
	const openTo = (page, id) =>
		page.evaluate((peerId) => new Promise((r) => window.__tp.test.v1.peers.subscribe((p) => r(!!p?.connections?.[peerId]?.open))()), id).catch(() => false);
	const until = Date.now() + 45000;
	while (Date.now() < until && !((await openTo(from.page, to.id)) && (await openTo(to.page, from.id)))) await from.page.waitForTimeout(250);
	// 2.3.2 (#1189): the host's FIRST guest brings a kept toast "<G> joined. Turn this into a project so only its files
	// are shared?" that covers the bottom of the UI. Answer Not now (today's sharing, the same as no answer) unless the
	// suite tests the question itself (set `keepProjectAsk = true` on the host's page object: session-project suites)
	if (!to.keepProjectAsk) {
		const notNow = to.page.locator('.tp-toast', { hasText: 'Turn this into a project' }).locator('button', { hasText: 'Not now' }).first();
		for (const t = Date.now() + 3000; Date.now() < t; await to.page.waitForTimeout(250))
			if (await notNow.isVisible().catch(() => false)) {
				await notNow.click({ timeout: 5000 }).catch(() => {});
				break;
			}
	}
}

/**
 * Run one connect action and, if it fails, say WHY before rethrowing.
 *
 * A bare `locator.click: Timeout` here is the least informative failure in the
 * suite: every two-peer test funnels through this helper, so a page that crashed
 * on mount (or a dev server serving a stale half-transformed module — the
 * documented long-lived-server trap) surfaces as "prefabs is red" with nothing
 * pointing at the cause. This does NOT swallow anything: the original error is
 * rethrown unchanged, with the page's collected errors and whether the connect
 * chrome rendered at all attached to it.
 */
async function step(peer, what, run) {
	try {
		return await run();
	} catch (error) {
		let chrome = 'unreadable';
		try {
			chrome = JSON.stringify(
				await peer.page.evaluate(() => ({
					input: !!document.querySelector('input[placeholder="Enter peer ID to connect"]'),
					buttons: [...document.querySelectorAll('button')]
						.map((b) => (b.textContent || '').trim())
						.filter(Boolean)
						.slice(0, 20),
					booted: !!window.__tp?.test.v1
				}))
			);
		} catch {}
		const errors = peer.page.__errors?.length ? peer.page.__errors.join(' | ') : 'none';
		error.message = `connect: could not ${what} on ${peer.id}\n  page errors: ${errors}\n  chrome: ${chrome}\n${error.message}`;
		throw error;
	}
}

/**
 * scatter-sync: the timeout for a REAL click in a suite that renders two heavy pages. Every actionability check
 * still runs; only the wait is longer, because each input event waits for a frame ack and one frame took several
 * seconds on a slow GitHub runner (SwiftShader, two pages) — 30 s clicks timed out there with no task hung.
 */
const PATIENT_CLICK_MS = Number(process.env.E2E_CLICK_MS || 90000);

/**
 * SLOW-RUNNER ALLOWANCE (deps-2026-11, #644): GitHub's runners (2-4 vCPUs, SwiftShader, two or three pages
 * rendering) drew at ~1.5 fps on 2026-11-23, and every 30 s Playwright default and 10 s `eventually` in the battery
 * became a coin flip — Connect first, then whatever click or premise came next. CI ONLY: `BATTERY_CI=1` is set by
 * .github/workflows/battery.yml and nowhere else, so a local / desk / pc battery (the ints' release gates) keeps
 * today's limits. The allowance can not hide a real slowdown:
 *   - every page logs its measured fps at setup (`[helpers] fps`), and battery.cjs flags a suite whose slowest page
 *     drew under SLOW_RUNNER_FPS as "SLOW RUNNER x fps" in the summary, green or red;
 *   - every wait that USED the extra time (longer than its local limit) logs `[helpers] slow wait: … took x s
 *     (local limit y s, CI limit z s)`, so the margin is in every log (grep "[helpers] slow").
 * The numbers live here and nowhere else.
 */
const BATTERY_CI = process.env.BATTERY_CI === '1';

// ci-speed (claude:9's rule): BATTERY_CI must never reach a local / desk / pc / release run — the battery runners refuse
// it (scripts/ci/battery.cjs ciEnvError) and so does every suite loading this file, so a single suite run by hand with
// it set cannot gate on the CI-only allowance and lean draw either
{
	const ciError = require('../../scripts/ci/battery.cjs').ciEnvError(process.env);
	if (ciError) throw new Error('tests/e2e/helpers.cjs: ' + ciError);
}
/** Playwright's default action / wait / navigation timeout on a CI page (locally Playwright's own 30 s). */
const CI_DEFAULT_TIMEOUT_MS = 90000;
// freshreload-wait: the boot cap of setupPage / freshReload / waitForBoot (see waitForBoot)
const REMOTE_SLOT = !!(process.env.E2E_SLOT_REMOTE || process.env.PW_REMOTE_WS);
const BOOT_CAP_MS = Number(process.env.E2E_BOOT_CAP_MS) || Math.max(REMOTE_SLOT ? 120000 : 30000, BATTERY_CI ? CI_DEFAULT_TIMEOUT_MS : 0);
const LOCAL_DEFAULT_TIMEOUT_MS = 30000;
/** `eventually`'s timeout multiplier on CI. */
const CI_WAIT_SCALE = 3;
/** Under this measured frame rate a suite's result is flagged SLOW RUNNER. */
const SLOW_RUNNER_FPS = 5;
/** Connect / Approve in `connect()`: patient on CI, Playwright's default locally (as before #644). */
const CONNECT_CLICK_MS = BATTERY_CI ? CI_DEFAULT_TIMEOUT_MS : LOCAL_DEFAULT_TIMEOUT_MS;

/**
 * THE LEAN DRAW (ci-speed, card ci-pause-idle-pages): on a GitHub runner every page renders WebGL through SwiftShader on
 * 2-4 shared vCPUs, and the default desktop page (the AO view mode's full-screen N8AO pass + shadow maps at 1280x720)
 * drew at 1.7 fps p50 across 480 battery pages (run 45305773171; 381 of them under SLOW_RUNNER_FPS). Most suites assert
 * stores, the DOM and the wire, not pixels, so on CI a page draws less through the app's OWN user-facing switches (no
 * test-only app code): the device Quality preset "Low" (the governor's level 8: shadows, AO, the scene look and its
 * heavy passes off, resolution 50% — the CSS layout and devicePixelRatio stay 1280x720 @ 1) plus the shadowQuality and
 * view-mode prefs (shadows off, plain Shaded). Measured locally (SwiftShader, CPU x4, two pages): 2.5 -> 52 fps.
 * A suite that tests pixels, an effect, the resolution or layout at size draws in full: it is listed in battery.json
 * `ci.fullDraw` WITH ITS REASON, and battery.cjs hands it E2E_FULL_DRAW=1. Local, desk, pc and release runs never set
 * BATTERY_CI (battery.cjs ciEnvError refuses it), so they always draw in full.
 */
const FULL_DRAW = process.env.E2E_FULL_DRAW === '1';
const LEAN_DRAW = BATTERY_CI && !FULL_DRAW;
/** @type {Record<string, string>} */
const LEAN_DRAW_STORAGE = { 'quality:preset': 'low', shadowQuality: 'off', viewMode: 'shaded' };

/** @param {string} what @param {number} t0 @param {number} localMs @param {number} ciMs */
function logSlowWait(what, t0, localMs, ciMs) {
	const ms = Date.now() - t0;
	if (ms > localMs) console.log(`[helpers] slow wait: ${what} took ${(ms / 1000).toFixed(1)} s (local limit ${localMs / 1000} s, CI limit ${ciMs / 1000} s)`);
}

/** a suite's EXPLICIT short timeout, on CI only: CI_WAIT_SCALE times it, capped at CI_DEFAULT_TIMEOUT_MS (never below
 * `ms`); locally `ms` unchanged. Applied one call site at a time, where a CI run showed that wait (deps-2026-11: no sweep).
 * @param {number} ms */
const ciTimeout = (ms) => (BATTERY_CI ? Math.max(ms, Math.min(ms * CI_WAIT_SCALE, CI_DEFAULT_TIMEOUT_MS)) : ms);

/**
 * Run one wait under `ciTimeout(ms)` and LOG it when it used the extra time (`[helpers] slow wait`), like every
 * other CI allowance — e.g. `await h.ciWait('item visible', 5000, (timeout) => loc.waitFor({ state: 'visible', timeout }))`.
 * @template T @param {string} label @param {number} ms @param {(timeout: number) => Promise<T>} wait @returns {Promise<T>}
 */
async function ciWait(label, ms, wait) {
	const t0 = Date.now();
	const result = await wait(ciTimeout(ms));
	if (BATTERY_CI) logSlowWait(label, t0, ms, ciTimeout(ms));
	return result;
}

/**
 * PAUSE THE PAGES A STEP IS NOT DRIVING (ci-speed, card ci-pause-idle-pages). A multi-page suite on a GitHub runner has
 * two or three pages rendering SwiftShader on the same few vCPUs, so the page a step drives gets a fraction of them. On
 * CI only, for a suite listed in battery.json `ci.pauseIdle` (battery.cjs hands it E2E_PAUSE_IDLE=1), FOCUS FOLLOWS THE
 * DRIVER: every Playwright call that reaches a page (a frame or locator action, evaluate, waitFor*, a keyboard or mouse
 * event, a screenshot) first makes sure THAT page renders — resumed and one fresh frame drawn if it was paused — and
 * pauses any other page that nothing has touched for PAUSE_IDLE_MS and that has no call in flight. The pause is the
 * app's own overload-guard pause (what setupPageQuiet already used for a booting page): the page's session, sockets,
 * stores, flow and physics keep running, only its frames stop. Nothing a suite asserts on is skipped — a read of a
 * paused page resumes it first — and every transition is counted in the `[helpers] pause-idle` line at the end.
 */
const PAUSE_IDLE = BATTERY_CI && process.env.E2E_PAUSE_IDLE === '1';
/** a page untouched for this long (and with nothing in flight) stops drawing */
const PAUSE_IDLE_MS = 4000;
/** @type {Map<any, {name: string, paused: boolean, lastUsed: number, inflight: number, closed: boolean, pauses: number, resumes: number}>} */
const idlePages = new Map();
/** @type {Promise<any>} transitions run one at a time, so two calls racing on two pages cannot pause what the other resumes */
let idleChain = Promise.resolve();
/** the unwrapped Frame#evaluate, so a transition never re-enters the focus wrappers */
/** @type {any} */
let rawEvaluate = null;

/** @param {any} page @param {string} name */
function trackIdlePage(page, name) {
	wrapForFocus(page);
	idlePages.set(page, { name, paused: false, lastUsed: Date.now(), inflight: 0, closed: false, pauses: 0, resumes: 0 });
	page.on('close', () => {
		const st = idlePages.get(page);
		if (st) st.closed = true;
	});
}

/** @param {any} page @param {string} what */
function guardCall(page, what) {
	return rawEvaluate
		.call(page.mainFrame(), (/** @type {string} */ w) => {
			const g = window.__tp?.test?.v1?.overloadGuard;
			if (!g) return false;
			if (w === 'pause') g.pauseRendering('e2e: idle page (CI pause-idle)');
			else {
				g.resumeRendering();
				// one fresh frame before the caller reads or clicks anything that the render loop keeps current
				return new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))));
			}
			return true;
		}, what)
		.catch(() => false);
}

/** Make `page` the one being driven: it renders; other pages idle past PAUSE_IDLE_MS stop. @param {any} page */
function focusPage(page) {
	const st = idlePages.get(page);
	if (!st || st.closed) return Promise.resolve();
	st.lastUsed = Date.now();
	const run = idleChain.then(async () => {
		if (st.paused) {
			st.paused = false;
			st.resumes++;
			await guardCall(page, 'resume');
		}
		const now = Date.now();
		for (const [other, o] of idlePages) {
			if (other === page || o.closed || o.paused || o.inflight > 0 || now - o.lastUsed < PAUSE_IDLE_MS) continue;
			if (await guardCall(other, 'pause')) {
				o.paused = true;
				o.pauses++;
			}
		}
	});
	idleChain = run.catch(() => {});
	return run;
}

let focusWrapped = false;
/** Patch, once, every Playwright client method that reaches a page so it focuses that page first. @param {any} page */
function wrapForFocus(page) {
	if (focusWrapped) return;
	focusWrapped = true;
	const frameProto = Object.getPrototypeOf(page.mainFrame());
	rawEvaluate = frameProto.evaluate;
	const loc = page.locator('body');
	/** @param {any} proto @param {string[]} methods @param {(self: any) => any} pageOf */
	const wrap = (proto, methods, pageOf) => {
		for (const m of methods) {
			const orig = proto[m];
			if (typeof orig !== 'function') continue;
			proto[m] = async function (/** @type {any[]} */ ...args) {
				let target = null;
				try {
					target = pageOf(this);
				} catch {}
				const st = target ? idlePages.get(target) : null;
				if (!st) return orig.apply(this, args);
				await focusPage(target);
				st.inflight++;
				try {
					const result = await orig.apply(this, args);
					for (const h of Array.isArray(result) ? result : [result]) if (h?._elementChannel) wrapHandles(h);
					return result;
				} finally {
					st.inflight--;
					st.lastUsed = Date.now();
				}
			};
		}
	};
	// an ElementHandle's prototype is reachable only from a live handle: wrapped the first time a wrapped call returns one
	let handlesWrapped = false;
	/** @param {any} h */
	const wrapHandles = (h) => {
		if (handlesWrapped) return;
		handlesWrapped = true;
		wrap(Object.getPrototypeOf(h), ['getAttribute', 'inputValue', 'textContent', 'innerText', 'innerHTML', 'isChecked', 'isDisabled', 'isEditable', 'isEnabled', 'isHidden', 'isVisible', 'dispatchEvent', 'scrollIntoViewIfNeeded', 'hover', 'click', 'dblclick', 'tap', 'selectOption', 'fill', 'selectText', 'setInputFiles', 'focus', 'type', 'press', 'check', 'uncheck', 'setChecked', 'boundingBox', 'screenshot', '$', '$$', '$eval', '$$eval', 'waitForElementState', 'waitForSelector', 'evaluate', 'evaluateHandle'], (x) => x._frame?.page());
	};
	// async methods only (a sync one — locator(), name(), page() — must stay sync); waitForTimeout is idle on purpose
	wrap(frameProto, ['goto', 'waitForNavigation', 'waitForLoadState', 'waitForURL', 'evaluateHandle', 'evaluate', '$', 'waitForSelector', 'dispatchEvent', '$eval', '$$eval', '$$', '_queryCount', 'content', 'setContent', 'addScriptTag', 'addStyleTag', 'click', 'dblclick', 'dragAndDrop', 'tap', 'fill', 'focus', 'textContent', 'innerText', 'innerHTML', 'getAttribute', 'inputValue', 'isChecked', 'isDisabled', 'isEditable', 'isEnabled', 'isHidden', 'isVisible', 'hover', 'selectOption', 'setInputFiles', 'type', 'press', 'check', 'uncheck', 'setChecked', 'waitForFunction', 'title'], (f) => f.page());
	wrap(Object.getPrototypeOf(loc), ['boundingBox', 'check', 'click', 'dblclick', 'dispatchEvent', 'dragTo', 'evaluate', 'evaluateAll', 'evaluateHandle', 'fill', 'clear', 'focus', 'blur', 'count', 'getAttribute', 'hover', 'innerHTML', 'innerText', 'inputValue', 'isChecked', 'isDisabled', 'isEditable', 'isEnabled', 'isHidden', 'isVisible', 'press', 'screenshot', 'ariaSnapshot', 'scrollIntoViewIfNeeded', 'selectOption', 'selectText', 'setChecked', 'setInputFiles', 'tap', 'textContent', 'type', 'pressSequentially', 'uncheck', 'all', 'allInnerTexts', 'allTextContents', 'waitFor', 'elementHandle', 'elementHandles'], (l) => l.page());
	wrap(Object.getPrototypeOf(page.keyboard), ['down', 'up', 'insertText', 'type', 'press'], (k) => k._page);
	wrap(Object.getPrototypeOf(page.mouse), ['move', 'down', 'up', 'click', 'dblclick', 'wheel'], (k) => k._page);
	wrap(Object.getPrototypeOf(page), ['screenshot', 'reload', 'bringToFront', 'goBack', 'goForward'], (p) => p);
}

/** the per-page transition counts, printed by finish() (and read by a reviewer of a CI log) */
function pauseIdleSummary() {
	if (!PAUSE_IDLE || !idlePages.size) return;
	console.log(`[helpers] pause-idle: ${[...idlePages.values()].map((o) => `${o.name} paused ${o.pauses}x resumed ${o.resumes}x`).join(', ')}`);
}

let slowWaitsWrapped = false;
/**
 * CI: time every frame-level action and wait that runs on Playwright's DEFAULT timeout (page.click, locator.click —
 * a locator delegates to its frame — getAttribute, waitForSelector, …) and log the ones that needed more than the
 * local 30 s. One patch of the Frame prototype, so every page of every context is covered.
 * @param {any} page
 */
function wrapSlowWaits(page) {
	if (slowWaitsWrapped) return;
	slowWaitsWrapped = true;
	const proto = Object.getPrototypeOf(page.mainFrame());
	const methods = ['click', 'dblclick', 'tap', 'fill', 'press', 'type', 'hover', 'focus', 'check', 'uncheck', 'selectOption', 'setInputFiles', 'dragAndDrop', 'dispatchEvent', 'getAttribute', 'textContent', 'innerText', 'innerHTML', 'inputValue', 'waitForSelector', 'waitForFunction'];
	for (const m of methods) {
		const orig = proto[m];
		if (typeof orig !== 'function') continue;
		proto[m] = async function (/** @type {any[]} */ ...args) {
			// waitForFunction(fn, arg, options): its 2nd argument is the page function's, not options
			const options = m === 'waitForFunction' ? args[2] : [...args].reverse().find((a) => a && typeof a === 'object' && !Array.isArray(a));
			if (options?.timeout !== undefined) return orig.apply(this, args);
			const t0 = Date.now();
			const result = await orig.apply(this, args);
			const target = typeof args[0] === 'string' ? args[0].slice(0, 80) : m === 'waitForFunction' ? '(function)' : '';
			logSlowWait(`${m}(${target})`, t0, LOCAL_DEFAULT_TIMEOUT_MS, CI_DEFAULT_TIMEOUT_MS);
			return result;
		};
	}
}

/**
 * Frames the page drew in ~2 s (requestAnimationFrame), capped at 6 s of wall time so a starved page still answers.
 * @param {any} page @returns {Promise<number|null>}
 */
async function measureFps(page) {
	return page
		.evaluate(
			() =>
				new Promise((resolve) => {
					let n = 0;
					const t0 = performance.now();
					const done = () => resolve(Math.round(((n * 1000) / (performance.now() - t0)) * 10) / 10);
					const cap = setTimeout(done, 6000);
					const tick = () => {
						n++;
						if (performance.now() - t0 < 2000) requestAnimationFrame(tick);
						else (clearTimeout(cap), done());
					};
					requestAnimationFrame(tick);
				})
		)
		.catch(() => null);
}

/** Poll `fn` until `predicate` holds; records a PASS/FAIL check. */
async function eventually(fn, predicate, label, timeout = 10000) {
	const start = Date.now();
	// CI: CI_WAIT_SCALE times the suite's own limit, and a pass that needed the extra time says so
	const limit = BATTERY_CI ? timeout * CI_WAIT_SCALE : timeout;
	let last;
	while (Date.now() - start < limit) {
		last = await fn();
		if (predicate(last)) {
			if (BATTERY_CI) logSlowWait(`eventually "${String(label).slice(0, 80)}"`, start, timeout, limit);
			return check(true, label);
		}
		await new Promise((r) => setTimeout(r, 400));
	}
	console.log('  last: ' + JSON.stringify(last));
	check(false, label);
}

/**
 * scatter-sync: WAIT FOR `to` TO HAVE DISPATCHED EVERYTHING `from` HAS SENT IT SO FAR — a real event, not a
 * guess at how long a slow runner takes. `from` sends a clock ping (an ordinary one: the app folds it into
 * its clock estimate like any other), and `to` answers it from its message loop, so the pong means every
 * earlier message on that ordered conn has been through `to`'s dispatcher (an async applier's module
 * import resolves in the microtasks before the next message). Returns false after `timeout`.
 * @param {{page: any, id: string}} from @param {{page: any, id: string}} to
 */
async function caughtUp(from, to, timeout = 120000) {
	const ok = await from.page
		.evaluate(
			([peerId, ms]) =>
				new Promise((resolve) => {
					let p;
					window.__tp.test.v1.peers.subscribe((v) => (p = v))();
					const t0 = Date.now() + Math.random() / 1000;
					const conns = new Set([p.connections?.[peerId], ...((p.peer?._connections?.get?.(peerId)) ?? p.peer?.connections?.[peerId] ?? [])].filter(Boolean));
					const off = () => conns.forEach((c) => c.off?.('data', on));
					const on = (/** @type {any} */ d) => {
						if (d?.type === 'clockpong' && d.t0 === t0) {
							off();
							resolve(true);
						}
					};
					conns.forEach((c) => c.on('data', on));
					const conn = p.connections?.[peerId];
					if (!conn?.open) return (off(), resolve(false));
					conn.send({ type: 'clockping', sender: p.peer.id, t0 });
					setTimeout(() => (off(), resolve(false)), ms);
				}),
			[to.id, timeout]
		)
		.catch(() => false);
	if (!ok) console.log(`  (${to.id} did not answer ${from.id}'s wire barrier within ${Math.round(timeout / 1000)} s)`);
	return ok;
}

/** `eventually`, measured from the moment `to` has caught up with `from`'s wire (see caughtUp). */
async function eventuallyAfter(from, to, fn, predicate, label, timeout = 10000) {
	await caughtUp(from, to);
	return eventually(fn, predicate, label, timeout);
}

/**
 * Screen pixel of a world point on that page's camera.
 *
 * W9: measured against the CANVAS, not the window, and offset by where the canvas
 * sits — the bottom dock RESIZES the viewport now, so with a panel open the two
 * differ by the dock's height and every click aimed by this helper would miss by
 * that much. Identical to the old arithmetic whenever the canvas fills the window,
 * which is every suite that never opens the dock.
 * @param {number[]} world
 */
function projectPoint(page, world) {
	return page.evaluate(
		(world) =>
			new Promise((resolve) => {
				window.__tp.test.v1.globalScene.subscribe((scene) => {
					window.__tp.test.v1.globalCamera.subscribe((camera) => {
						window.__tp.test.v1.globalRenderer.subscribe((renderer) => {
							const rect = renderer?.domElement?.getBoundingClientRect?.();
							const box =
								rect && rect.width > 0 && rect.height > 0
									? rect
									: { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
							const v = scene.position.clone().set(world[0], world[1], world[2]).project(camera);
							resolve({
								x: box.left + (v.x * 0.5 + 0.5) * box.width,
								y: box.top + (-v.y * 0.5 + 0.5) * box.height
							});
						})();
					})();
				})();
			}),
		world
	);
}

/**
 * Reload a page and wait for the debug hook to republish.
 *
 * WHY: the `debugStores` hook reaches singletons via dynamic `import()`. On a dev
 * server churned by HMR, that can bind a SECOND module instance, so a value set
 * through `window.__tp.test.v1.<mod>` may NOT be the same store a component reads via
 * its static import — the component renders stale (this bit the AI prompt-pill
 * check). A fresh navigation rebuilds one consistent module graph. Store state that
 * persists to localStorage (provider configs, toggles) survives the reload, so seed
 * it first, then `freshReload`, then assert component-rendered UI. Session-only
 * stores must be set AFTER the reload.
 */
async function freshReload(peer, options = {}) {
	const since = Date.now();
	const cap = Math.max(options.atLeast ?? 0, BOOT_CAP_MS);
	// the reload's own DOMContentLoaded waits for the dev server's module graph too, so it shares the boot cap
	const reload = () => peer.page.reload({ waitUntil: 'domcontentloaded', timeout: cap });
	try {
		await reload();
	} catch (e) {
		// phone-polish Android Back: closing a menu/sheet spends its history marker with history.back(), and a reload
		// issued before that popstate lands is aborted by it (net::ERR_ABORTED) — settle, then reload once more
		if (!/ERR_ABORTED|frame was detached/.test(String(e?.message ?? e))) throw e;
		await peer.page.waitForTimeout(500);
		await reload();
	}
	return waitForBoot(peer.page, options.label ?? 'reload', { since, atLeast: cap, ready: options.ready });
}

/**
 * freshreload-wait (6 Dec): a dev-server boot through a remote 4090 slot took 22-59 s on 1.92.1 and 1.92.2 (over
 * 30 s in 4 of 10 reloads), so a fixed 30 s wait made every reload suite a coin flip there. The cap is now per
 * slot kind: BOOT_CAP_MS is 120 s on a remote slot (e2e-slot sets E2E_SLOT_REMOTE), the 30 s it always was locally,
 * and never below the CI default in the battery; E2E_BOOT_CAP_MS overrides it. The wait is for the STATE (the
 * debug hook republished), polled every 250 ms, so a fast boot returns at once; every boot logs its time
 * (`[helpers] boot <label>: x s`, grep "[helpers] boot") so the margin is in every log. A miss throws Playwright's
 * TimeoutError with the cap and the slot kind in front of its message.
 * `atLeast` is a suite's own floor (a three-page suite that boots slowly everywhere): it lengthens the cap, never
 * shortens it. `ready` replaces the default marker (a suite that also needs e.g. `flowRuntime`); `since` is when the
 * navigation started, for the logged time and the cap. freshReload takes the same `atLeast` / `ready` and a `label`.
 * @param {any} page @param {string} label
 * @param {{since?: number, atLeast?: number, ready?: () => any}} [options]
 * @returns {Promise<number>} the boot time in ms
 */
async function waitForBoot(page, label, { since = Date.now(), atLeast = 0, ready } = {}) {
	const cap = Math.max(atLeast, BOOT_CAP_MS);
	const marker = ready ?? (() => window.__tp?.test.v1 && !!window.__tp.test.v1.moduleSDK);
	const left = Math.max(5000, cap - (Date.now() - since));
	try {
		await page.waitForFunction(marker, null, { timeout: left, polling: 250 });
	} catch (e) {
		if (e && typeof e === 'object' && /Timeout/.test(String(e.message)))
			e.message = `boot ${label}: no debug hook after ${((Date.now() - since) / 1000).toFixed(1)} s (cap ${cap / 1000} s, ${REMOTE_SLOT ? 'remote' : 'local'} slot): ` + e.message;
		throw e;
	}
	const ms = Date.now() - since;
	console.log(`[helpers] boot ${label}: ${(ms / 1000).toFixed(1)} s (cap ${cap / 1000} s, ${REMOTE_SLOT ? 'remote' : 'local'})`);
	return ms;
}

/**
 * 41 G16 made "Restore previous session?" a TRUE modal (SessionPrompts.svelte): after a
 * reload of a page that autosaved objects, every click lands on its backdrop until it is
 * answered, so a suite that reloads and then clicks timed out at 30 s on the restore
 * dialog. This answers it — `'dismiss'` (the default: the snapshot stays in storage) or
 * `'restore'` — and waits for the modal to be GONE, not for a fixed time.
 *
 * Deterministic both ways: with no autosave snapshot in IndexedDB no offer can come, so
 * it returns false at once; with one it waits for the offer (`autosave.restoreAvailable`),
 * presses the real button and waits for the store to clear. A snapshot that never turns
 * into an offer (auto-restore on, or the world already holds objects) returns false
 * after `timeout`.
 * @param {any} peer @param {'dismiss'|'restore'} [choice] @param {number} [timeout]
 * @returns {Promise<boolean>} whether a restore question was answered
 */
async function answerRestore(peer, choice = 'dismiss', timeout = 10000) {
	const page = peer.page;
	const snapshot = await page.evaluate(
		() =>
			new Promise((resolve) => {
				try {
					const open = indexedDB.open('theprototype');
					open.onerror = () => resolve(false);
					open.onsuccess = () => {
						const db = open.result;
						if (!db.objectStoreNames.contains('snapshots')) return db.close(), resolve(false);
						const get = db.transaction('snapshots', 'readonly').objectStore('snapshots').get('latest');
						get.onsuccess = () => {
							const v = get.result;
							db.close();
							// the app's own rule (autosave.js checkRestore): 2.0 writes `graphs` only; an older snapshot holds top-level `nodes`
							resolve(!!v && (!!v.scene || !!v.nodes?.length || Object.values(v.graphs ?? {}).some((g) => g?.nodes?.length)));
						};
						get.onerror = () => (db.close(), resolve(false));
					};
				} catch {
					resolve(false);
				}
			})
	);
	if (!snapshot) return false;
	const offered = await page
		.waitForFunction(
			async () => {
				const m = window.__tp?.test.v1?.autosave;
				if (!m?.restoreAvailable) return false;
				let v;
				m.restoreAvailable.subscribe((x) => (v = x))();
				return !!v;
			},
			null,
			{ timeout, polling: 200 }
		)
		.then(() => true)
		.catch(() => false);
	if (!offered) return false;
	const sel = choice === 'restore' ? '#restore-session-restore' : '#restore-session-dismiss';
	// a freshly reloaded page can be too busy booting to answer a Playwright click within 10 s
	// (102-int-2: decals §8 and mesh-paint, loaded Deck) -> fall back to a DOM click, which
	// queues behind the boot instead of timing out
	await page
		.locator(sel)
		.click({ timeout: 10000 })
		.catch(() => page.evaluate((s) => /** @type {HTMLElement} */ (document.querySelector(s))?.click(), sel));
	// a restore of a heavy autosave (painted maps, splats) takes 10-30 s under load
	await page.waitForFunction(
		() => {
			// guarded: since 99 K4 the debug facade appears only once the lazy mesh operators load, so a freshly
			// reloaded page can answer this before window.__tp exists (99-int: panel-windows counted the throw as a page error)
			const m = window.__tp?.test?.v1?.autosave;
			if (!m?.restoreAvailable) return false;
			let v;
			m.restoreAvailable.subscribe((x) => (v = x))();
			return !v && !document.querySelector('#restore-session-modal[open]');
		},
		null,
		{ timeout: 60000, polling: 100 }
	);
	return true;
}

/** Everything the page threw, for a suite that wants to assert on it.
 * @param {any} peer @returns {string[]} */
function pageErrors(peer) {
	return peer?.page?.__errors ?? [];
}
/** third-party network failures the page reported (see the pageerror handler) @param {any} peer */
function externalErrors(peer) {
	return peer?.page?.__externalErrors ?? [];
}

// ---- reading real composited PIXELS ---------------------------------------
//
// The only way this repo has to observe what the renderer actually PUT ON SCREEN
// (post-processing, outlines, AO) is: screenshot in node -> push the PNG back
// INTO the page -> decode it on a 2D canvas -> read getImageData. The detour
// exists because node here has no PNG decoder and the page has a real one.
//
// The comparison itself runs IN THE PAGE and only the metrics cross the CDP
// bridge: a 1280x720 frame is 3.7M numbers, which is not something to serialise
// once, let alone per assertion.

/** The in-page decoder, injected as source into every pixel evaluate. */
const DECODE_FN = `async (b64) => {
	const img = new Image();
	await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = 'data:image/png;base64,' + b64; });
	const canvas = document.createElement('canvas');
	canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
	const ctx = canvas.getContext('2d', { willReadFrequently: true });
	ctx.drawImage(img, 0, 0);
	return ctx.getImageData(0, 0, canvas.width, canvas.height);
}`;

/**
 * Screenshot the WebGL canvas, or an explicit sub-rect of the page.
 *
 * With no clip it derives the rect from the RENDERER's own `domElement` rather
 * than a `canvas` locator: `<DungeonMinimap />` renders a hidden canvas BEFORE
 * threlte's in App.svelte, so `locator('canvas').first()` waits 30s on an
 * invisible element (the same trap as never `waitForSelector('canvas')`).
 *
 * Pass a clip for any COLOUR measurement: DOM chrome (Connect bar, HUD, windows)
 * is composited over the canvas and lands in an element screenshot too, so a
 * "how many pixels are not X" metric has to look at a chrome-free region.
 * @param {any} peer @param {any} [clip] {x, y, width, height}
 */
async function grabFrame(peer, clip) {
	const rect =
		clip ??
		(await peer.page.evaluate(
			() =>
				new Promise((resolve) => {
					window.__tp.test.v1.globalRenderer.subscribe((renderer) => {
						const element = renderer?.domElement;
						if (!element) return resolve(null);
						const box = element.getBoundingClientRect();
						resolve({ x: box.x, y: box.y, width: box.width, height: box.height });
					})();
				})
		));
	return rect ? peer.page.screenshot({ clip: rect }) : peer.page.screenshot();
}

/** A chrome-free square of the viewport centred on a world point, for colour
 * metrics. @param {any} peer @param {number[]} world @param {number} [size] */
async function centeredClip(peer, world, size = 360) {
	const point = await projectPoint(peer.page, world);
	const view = await peer.page.viewportSize();
	const half = size / 2;
	// A point BEHIND the active camera projects to a non-finite value, and NaN survives
	// a Math.min/max clamp — Playwright then rejects the clip as "empty or outside the
	// resulting image", which reads as a broken feature. Fall back to the viewport
	// centre, which is canvas in every layout this helper is used in.
	if (!Number.isFinite(point?.x) || !Number.isFinite(point?.y))
		return { x: Math.round(view.width / 2 - half), y: Math.round(view.height / 2 - half), width: size, height: size };
	return {
		x: Math.max(0, Math.min(view.width - size, Math.round(point.x - half))),
		y: Math.max(0, Math.min(view.height - size, Math.round(point.y - half))),
		width: size,
		height: size
	};
}

/**
 * How much two frames differ.
 *
 * `changed` — the PIXEL COUNT over `threshold` — is the metric to assert on, not
 * `mean`: a mean is blind to a thin edge (a one-pixel outline over a 1280x720
 * frame moves the mean by ~0.1 and is the whole point of the check). Keep `mean`
 * and `max` for the opposite case, a small contact band with a large delta,
 * where the count alone reads as failure.
 *
 * @param {any} page @param {Buffer} before @param {Buffer} after @param {number} [threshold]
 * @returns {Promise<{changed: number, total: number, fraction: number, mean: number, max: number, width: number, height: number, error?: string}>}
 */
async function frameDelta(page, before, after, threshold = 6, skipTop = 0) {
	return page.evaluate(
		async ({ a, b, threshold, skipTop, decodeSource }) => {
			const decode = eval(decodeSource);
			const A = await decode(a);
			const B = await decode(b);
			if (A.width !== B.width || A.height !== B.height)
				return { error: 'size mismatch ' + A.width + 'x' + A.height + ' vs ' + B.width + 'x' + B.height };
			let changed = 0;
			let sum = 0;
			let max = 0;
			// skipTop: rows left out of the comparison (chrome a reference image captured over the canvas)
			for (let i = skipTop * A.width * 4; i < A.data.length; i += 4) {
				const delta =
					Math.abs(A.data[i] - B.data[i]) +
					Math.abs(A.data[i + 1] - B.data[i + 1]) +
					Math.abs(A.data[i + 2] - B.data[i + 2]);
				if (delta > threshold) changed++;
				sum += delta;
				if (delta > max) max = delta;
			}
			const total = A.data.length / 4 - skipTop * A.width;
			return {
				changed,
				total,
				fraction: changed / total,
				mean: sum / total,
				max,
				width: A.width,
				height: A.height
			};
		},
		{ a: before.toString('base64'), b: after.toString('base64'), threshold, skipTop, decodeSource: DECODE_FN }
	);
}

/**
 * How many pixels of a frame are NOT within `tolerance` of `rgb`.
 *
 * Written as the negative on purpose: it is how "the outline survived a
 * full-frame effect" is measured. A flat-fill effect makes every scene pixel one
 * colour, so anything left over is what was composited AFTER it — zero means the
 * effect ran last and painted over the outline.
 *
 * @param {any} page @param {Buffer} frame @param {number[]} rgb @param {number} [tolerance]
 * @returns {Promise<{off: number, total: number, fraction: number}>}
 */
async function framePixelsOffColor(page, frame, rgb, tolerance = 24) {
	return page.evaluate(
		async ({ a, rgb, tolerance, decodeSource }) => {
			const decode = eval(decodeSource);
			const image = await decode(a);
			let off = 0;
			for (let i = 0; i < image.data.length; i += 4) {
				if (
					Math.abs(image.data[i] - rgb[0]) > tolerance ||
					Math.abs(image.data[i + 1] - rgb[1]) > tolerance ||
					Math.abs(image.data[i + 2] - rgb[2]) > tolerance
				)
					off++;
			}
			const total = image.data.length / 4;
			return { off, total, fraction: off / total };
		},
		{ a: frame.toString('base64'), rgb, tolerance, decodeSource: DECODE_FN }
	);
}

/** A RENDER crash is never acceptable, whatever the checks said: a component that
 * threw on mount is not there for the user at all. Anything else (a network hiccup,
 * a module's own console noise) still only prints. */
const FATAL_ERROR = /each_key_duplicate|effect_update_depth_exceeded|store\.set is not a function|is not a function.*svelte|Cannot read properties of undefined \(reading 'call'\)|derived_references_self|state_unsafe_mutation/;

/**
 * Close ONE peer's context early (a suite done with it, freeing the box for the pages still to
 * boot) WITHOUT losing what `finish` would have checked: its render-crash errors are asserted here.
 * @param {any} peer
 */
async function closePeer(peer) {
	const fatal = (peer.page.__errors ?? []).filter((/** @type {string} */ m) => FATAL_ERROR.test(m) || ARMED_PRESS_ERROR.test(m));
	for (const message of fatal) check(false, 'the page threw a render error: ' + message.split('\n')[0]);
	await peer.ctx.close();
}

/** The tiers a skipped section may name (h.sectionNotRun), and what puts a run in each: battery-desk sets E2E_TIER
 * per attempt (scripts/ci/battery-desk.cjs runTiersOf). */
const SECTION_TIERS = {
	built: 'the built-app pass: battery-desk run --built-only (desk.built), APP_URL = npm run build served by serve-build',
	compat: 'the compat pass: battery-desk run --compat (desk.compat), cached old builds under COMPAT_BUILDS_DIR on OLD_APP_URL',
	production: 'the post-deploy checks: BATTERY_TIER=production against the live site, the suites battery.json desk.production lists',
	gpu: "desk.gpu: a slot that renders on the machine's own GPU",
	'deck-local': "desk.local on a Deck: the Deck's own local slot (E2E_PC and E2E_REMOTE empty)",
	dev: 'the dev-server pass: battery-desk run / queue with no pass flag (a section that needs the dev server: /src, /node_modules)',
};
/** the tiers THIS run is in (battery-desk sets E2E_TIER; none = an ordinary dev-server run) */
const RUN_TIERS = (process.env.E2E_TIER || '').split(',').map((x) => x.trim()).filter(Boolean);
let sectionsNotRun = 0;
let tierRed = false;

/**
 * FIXTURE MISSING (mac-skip-is-red-sweep, claude:9 ruling 1 Dec): a suite whose fixture, build or env is not
 * there has proved nothing, so it is RED, never `SKIP ... ALL PASS` rc 0 (scene-load passed every battery that
 * way without opening its castle). Prints `FIXTURE MISSING <what>` and exits 2 (1 = a check failed, 2 = the
 * suite could not run). Playwright kills a launched browser when the process exits. scripts/check-e2e.cjs
 * flags a SKIP line followed by a clean return / exit(0) before any check, so a new one cannot land.
 * @param {string} what the fixture or env var, and where it was looked for
 * @returns {never} */
function fixtureMissing(what) {
	console.log('FIXTURE MISSING ' + what);
	console.log('1 FAILURES (the suite ran no check: nothing was proved)');
	process.exit(2);
}

/**
 * SECTION NOT RUN (claude:9 ruling 1 Dec, one helper for every section skip; first written by
 * test-health-sprite-pace-2, final meaning by mac-skip-is-red-sweep-2). A section a run cannot make is legal ONLY
 * when another TIER runs it with the env it needs: the run is told its own tiers by battery-desk (E2E_TIER, a
 * comma list, see SECTION_TIERS), so
 *  - the section's tier is ANOTHER tier: `SECTION NOT RUN <what> (runs in <tier>)`, counted in the summary line's
 *    `sections not run: N`, not a failure and never a PASS;
 *  - this run IS that tier: the same call is red, `FAIL SECTION NOT RUN ...`, and the suite exits 2 (the tier's env
 *    or fixture is missing, the FIXTURE MISSING code);
 *  - a tier that is not in SECTION_TIERS: red (rc 1). A section no tier runs is red until it has one or is deleted.
 * TWO_PEER and CORE_DIR are not tiers: the battery snapshot sets them (missing = h.fixtureMissing).
 * check:e2e (rule section-skip) takes only this form for a skipped section.
 * @param {string} what the section, in words @param {string} tier a SECTION_TIERS key @param {string} [why] the measurement or the missing env
 */
/**
 * EVIDENCE ONLY (claude:9 S2 on #814): a row kept as lane evidence against a fixed old tag (battery.json desk.evidence)
 * that this run did not make. Not a check, not a skip of the gate: the gate has no such row. The rows run by hand at
 * each MINOR int: `node scripts/ci/battery-desk.cjs evidence` (it serves each entry's tag and sets its EVIDENCE_* flag).
 * @param {string} row the row, in words */
function evidenceOnly(row) {
	console.log(`EVIDENCE ONLY ${row} (not run here: node scripts/ci/battery-desk.cjs evidence, by hand at each minor int)`);
}

function sectionNotRun(what, tier, why = '') {
	const said = why ? ` -- ${why}` : '';
	if (!Object.hasOwn(SECTION_TIERS, tier)) {
		console.log(`FAIL SECTION NOT RUN ${what} (runs in ${tier}: not a tier; tiers: ${Object.keys(SECTION_TIERS).join(' ')})${said}`);
		failures++;
		return;
	}
	if (RUN_TIERS.includes(tier)) {
		console.log(`FAIL SECTION NOT RUN ${what} (runs in ${tier}, and this run IS ${tier}: what it needs is missing)${said}`);
		failures++;
		tierRed = true;
		return;
	}
	console.log(`SECTION NOT RUN ${what} (runs in ${tier})${said}`);
	sectionsNotRun++;
}

/**
 * Is the served app the build beside this tree? A suite that reads chunk names from the LOCAL manifest proves nothing
 * (or passes vacuously) against another build: a PC slot's own, a preview, the live site. Compares _app/version.json.
 * @returns {Promise<boolean>} */
async function servedIsLocalBuild(root, url = URL) {
	const fs = require('fs');
	const path = require('path');
	root ??= path.resolve(__dirname, '../..');
	const file = path.join(root, 'build/_app/version.json');
	if (!fs.existsSync(file)) return false;
	const local = JSON.parse(fs.readFileSync(file, 'utf8')).version;
	const get = url.startsWith('https') ? require('https') : require('http');
	return new Promise((resolve) => {
		get.get(new (require('url').URL)('_app/version.json', url), { rejectUnauthorized: false }, (res) => {
			let body = '';
			res.on('data', (d) => (body += d));
			res.on('end', () => {
				try {
					resolve(JSON.parse(body).version === local);
				} catch {
					resolve(false);
				}
			});
		}).on('error', () => resolve(false));
	});
}

/** Close up and exit with the right code. */
async function finish(browser) {
	// collect before the browser goes away
	/** @type {string[]} */
	const fatal = [];
	for (const ctx of browser.contexts?.() ?? []) {
		for (const page of ctx.pages?.() ?? []) {
			for (const message of page.__errors ?? []) {
				if (FATAL_ERROR.test(message) || ARMED_PRESS_ERROR.test(message)) fatal.push(message);
			}
		}
	}
	pauseIdleSummary();
	await browser.close();
	for (const message of fatal) check(false, 'the page threw a render error: ' + message.split('\n')[0]);
	const notRun = sectionsNotRun ? `; sections not run: ${sectionsNotRun}` : '';
	console.log((failures === 0 ? 'ALL PASS' : failures + ' FAILURES') + notRun);
	process.exit(failures === 0 ? 0 : tierRed ? 2 : 1);
}

/**
 * End ONE section of a family suite (TEST-13): the render-error check finish() makes, then the section's pages
 * are closed so the next section starts on a fresh page of the SAME browser (one launch per family, not per old suite).
 * @param {any} browser @param {string} [name] the old suite's name, printed in the failure label
 */
async function finishSection(browser, name = '') {
	const tag = name ? ` (${name})` : '';
	for (const ctx of browser.contexts?.() ?? []) {
		for (const page of ctx.pages?.() ?? []) {
			for (const message of page.__errors ?? []) {
				if (FATAL_ERROR.test(message) || ARMED_PRESS_ERROR.test(message)) check(false, 'the page threw a render error: ' + message.split('\n')[0] + tag);
			}
		}
		await ctx.close().catch(() => {});
	}
}

// fix-e2e-exit-codes (claude:9 ruling 29 Nov 2026 (d)): ~50 suites ended with a bare browser.close(), so a
// failed check exited 0 and a runner that trusted the exit code counted the suite green. BACKSTOP: whatever
// way the process leaves (the event loop draining after the body returns, or a process.exit(0)), a failed
// check turns exit code 0 into 1. finish() stays THE way to end a suite (it also asserts the pages' render
// errors); scripts/check-e2e-exit.cjs refuses a suite that skips it.
process.on('exit', (code) => {
	if (failures > 0 && code === 0) {
		console.log(failures + ' FAILURES (the suite left without h.finish: exit code 1)');
		process.exitCode = tierRed ? 2 : 1;
	}
});

/** Wrap a test body so crashes exit non-zero (and a failed check, by the exit backstop above). */
// 17-A: modules that moved OUT of core (dungeon, piano, car, ...) install from
// the sibling theprototype.app-modules checkout's packed zip. Returns false when
// that checkout has no zips, so a suite can SKIP instead of failing on a fresh
// clone (run "npm run pack -- --all" there to build them).
// B8: the sibling modules checkout is `theprototype.app-modules` on some machines and
// plain `modules` on others, and a LANE worktree sits beside both — probe, first hit
// wins, and the historical name stays the fallback so the skip message names a path.
// MODULES_REPO (env) wins: an integrator points every suite at its union checkout's zips
const MODULES_REPO =
	((process.env.MODULES_REPO ? require('path').resolve(process.env.MODULES_REPO) : null) ??
		[
			require('path').resolve(__dirname, '../../../theprototype.app-modules'),
			require('path').resolve(__dirname, '../../../modules')
		].find((p) => require('fs').existsSync(p)) ??
		require('path').resolve(__dirname, '../../../theprototype.app-modules')) + '/';
// 59 T3: the bundled skies live in the PACKS repo's hdri/ now and the app fetches them from the
// ref-pinned jsDelivr mirror. Until a packs tag carries them (and for offline runs), a suite serves
// them from a sibling packs checkout: SKIES_DIR (env) wins, then ../packs/hdri, then a packs lane
// worktree's. `routeSkies` is OPT-IN (a route disables the context's HTTP cache — never global):
// it counts every sky request, can BLOCK them all (the CDN-down case) and passes through to the
// real CDN when no local copy exists (E2E_SKIES_CDN=1 forces that: the post-tag proof).
const SKIES_DIR = (() => {
	const path = require('path');
	const fs = require('fs');
	if (process.env.SKIES_DIR) return path.resolve(process.env.SKIES_DIR);
	const root = path.resolve(__dirname, '../../..');
	const lanes = fs.existsSync(root) ? fs.readdirSync(root).filter((d) => /^packs-lane-(72|59)-/.test(d)).sort().reverse() : [];
	return [path.join(root, 'packs/hdri'), ...lanes.map((d) => path.join(root, d, 'hdri'))].find((d) => fs.existsSync(path.join(d, 'meadow_2_1k.hdr'))) ?? null;
})();
/**
 * @param {any} target a page or a browser context
 * @param {{block?: boolean}} [opts]
 * @returns {Promise<{hits: string[], count: () => number, dir: string | null}>}
 */
async function routeSkies(target, opts = {}) {
	const fs = require('fs');
	const path = require('path');
	/** @type {string[]} */
	const hits = [];
	await target.route(/\/hdri\/[^/?#]+\.(hdr|jpg)(\?.*)?$/, async (/** @type {any} */ route) => {
		const url = route.request().url();
		// the app's own origin (a custom upload is never fetched by URL; an export's copy is) passes
		if (url.startsWith(URL)) return route.continue();
		hits.push(url);
		if (opts.block) return route.abort('internetdisconnected');
		const file = SKIES_DIR && !process.env.E2E_SKIES_CDN ? path.join(SKIES_DIR, path.basename(new globalThis.URL(url).pathname)) : null;
		if (file && fs.existsSync(file)) return route.fulfill({ status: 200, body: fs.readFileSync(file), headers: { 'content-type': 'application/octet-stream', 'access-control-allow-origin': '*' } });
		return route.continue();
	});
	return { hits, count: () => hits.length, dir: SKIES_DIR };
}
function moduleZipPath(id) {
	return MODULES_REPO + id + '.zip';
}
async function installModule(peer, id) {
	const fs = require('fs');
	const zip = moduleZipPath(id);
	if (!fs.existsSync(zip)) return false;
	await peer.page.evaluate(() => window.__tp.test.v1.modulesOpen.set(true));
	await peer.page.waitForTimeout(400);
	await peer.page.getByRole('tab', { name: /^User/ }).click();
	await peer.page.waitForTimeout(200);
	await peer.page.locator('#install-module-zip').setInputFiles({
		name: id + '.zip',
		mimeType: 'application/zip',
		buffer: fs.readFileSync(zip)
	});
	await eventually(
		() => peer.page.evaluate(() => window.__tp.test.v1.moduleSDK.loadedModules.map((m) => m.id)),
		(ids) => ids.includes(id),
		id + ' module installed for the suite',
		20000
	);
	await peer.page.evaluate(() => window.__tp.test.v1.modulesOpen.set(false));
	await peer.page.waitForTimeout(300);
	return true;
}

// 31 K3: in a GAME, Escape opens the shared pause menu instead of leaving Play — leave through
// its Back to editor (a scene that is not a game, or a core without the shell: Escape leaves).
// A host must be OUT of Play to approve a joiner (the documented gotcha), so every late-joiner
// section steps out through here and asserts it did.
async function leavePlay(peer) {
	const page = peer.page ?? peer;
	const locked = () => page.evaluate(() => { let v; window.__tp.test.v1.isLocked.subscribe((x) => (v = x))(); return v; });
	if ((await locked()) !== true) return true;
	await page.keyboard.press('Escape');
	const back = page.locator('#game-shell-menu [data-shell-item="editor"]');
	if (await back.waitFor({ state: 'visible', timeout: 2500 }).then(() => true, () => false)) await back.click();
	for (let i = 0; i < 20 && (await locked()) === true; i++) await page.waitForTimeout(150);
	if ((await locked()) === true) await page.evaluate(() => window.__tp.test.v1.gameKit?.gameShell?.leaveToEditor?.());
	for (let i = 0; i < 20 && (await locked()) === true; i++) await page.waitForTimeout(150);
	await page.waitForTimeout(300);
	return (await locked()) !== true;
}

function run(body) {
	body().catch((error) => {
		console.error('SCRIPT FAILED:', error.message);
		// which line of which suite/helper threw — a Playwright timeout message alone does not say
		const at = String(error?.stack ?? '').split('\n').filter((l) => /\.cjs:\d+/.test(l)).slice(0, 4);
		if (at.length) console.error(at.join('\n'));
		process.exit(1);
	});
}

// R3a: the 7-node collectible CHAIN as a TEST FIXTURE. The recipe that used to build it
// (gameRecipes.makeCollectible) moved to the collectible module, but the chain's
// SEMANTICS — latch/once perRound, visibility whilePlaying, the respawn delay, perPlayer
// pulses — are core primitives these suites still cover, so the builder lives here now:
// the same nodes, the same handle-qualified edge ids, one replicated `flownodes` undo
// entry per batch (a group is one batch). Returns makeCollectible's old shape plus
// `chains: [{uuid, ids: {click, latch, gate, vis, selector, once, count, back?}}]` so a
// suite can read latch state directly (collectibleCountsFor moved out with the recipe).
async function makeCollectibleChains(peer, uuids, opts = {}) {
	return peer.page.evaluate(
		({ uuids, opts }) => {
			const s = window.__tp?.test.v1;
			const variable = String(opts.variable ?? 'gems').trim() || 'gems';
			const respawn = Math.max(0, Number(opts.respawn) || 0);
			const perPlayer = !!opts.perPlayer;
			const graphId = s.SCENE_GRAPH;
			const g = (() => {
				let v;
				s.flowGraphs.subscribe((x) => (v = x))();
				return v[graphId] ?? { nodes: [], edges: [] };
			})();
			const uuid4 = () => crypto.randomUUID();
			const spec = (t) => s.nodeCatalog.findNodeSpec(t);
			const makeNode = (type, x, y, data) => ({
				id: uuid4(),
				type,
				position: { x, y },
				data: { label: spec(type)?.label ?? type, type, ...(spec(type)?.defaults ?? {}), ...(data ?? {}) },
				class: 'w-[150px]'
			});
			const makeEdge = (source, target, handle) => ({
				id: 'e-' + source.id + '-' + target.id + (handle ? '.' + handle : ''),
				source: source.id,
				target: target.id,
				...(handle ? { targetHandle: handle } : {})
			});
			// already driven by a hide/show chain? (the recipe's own skip test)
			const already = (id) => {
				const sel = g.nodes.filter((n) => n.type === 'objectselector' && String(n.data?.selected ?? '') === id).map((n) => n.id);
				if (!sel.length) return false;
				return g.edges.some((e) => sel.includes(e.target) && g.nodes.find((n) => n.id === e.source)?.type === 'visibility');
			};
			let group;
			s.objectsGroup.subscribe((x) => (group = x))();
			let peerConn;
			s.peers.subscribe((x) => (peerConn = x))();
			const COL = 210, BRANCH_Y = 92, RESPAWN_Y = 184;
			const baseY = g.nodes.reduce((m, n) => Math.max(m, Number(n.position?.y) || 0), 0) + (g.nodes.length ? 190 : 40);
			const rowHeight = respawn > 0 ? RESPAWN_Y + 96 : 190;
			const targets = (Array.isArray(uuids) ? uuids : [uuids]).filter(Boolean);
			const batches = targets.map((id) => {
				const object = group?.getObjectByProperty('uuid', id);
				if (!object) return [id];
				if (object.type !== 'Group') return [id];
				const out = [];
				object.traverse((c) => { if (c !== object && c.isMesh) out.push(c.uuid); });
				return out;
			});
			const built = [], skipped = [], chains = [];
			let row = 0, entries = 0;
			for (const batch of batches) {
				const created = [], createdEdges = [];
				for (const id of batch) {
					if (!group?.getObjectByProperty('uuid', id) || already(id)) { skipped.push(id); continue; }
					const y = baseY + row * rowHeight;
					row++;
					const click = makeNode('onclick', 60, y, perPlayer ? { perPlayer: true } : undefined);
					const latch = makeNode('latch', 60 + COL, y, { perRound: true });
					const gate = makeNode('gate', 60 + COL * 2, y, { op: 'not' });
					const vis = makeNode('visibility', 60 + COL * 3, y, { whilePlaying: true });
					const selector = makeNode('objectselector', 60 + COL * 4, y, { selected: id });
					const once = makeNode('once', 60 + COL, y + BRANCH_Y, { perRound: true });
					const count = makeNode('setvariable', 60 + COL * 2, y + BRANCH_Y, {
						name: variable, op: 'add', value: 1, ...(perPlayer ? { scope: 'player' } : {})
					});
					const nodes = [click, latch, gate, vis, selector, once, count];
					const edges = [
						makeEdge(click, latch, 'set'),
						makeEdge(latch, gate, 'a'),
						makeEdge(gate, vis, 'on'),
						makeEdge(vis, selector),
						makeEdge(click, once, 'trigger'),
						makeEdge(once, count, 'trigger')
					];
					const ids = { click: click.id, latch: latch.id, gate: gate.id, vis: vis.id, selector: selector.id, once: once.id, count: count.id };
					if (respawn > 0) {
						const back = makeNode('delay', 60 + COL * 3, y + RESPAWN_Y, { seconds: respawn });
						nodes.push(back);
						edges.push(makeEdge(click, back, 'trigger'), makeEdge(back, latch, 'reset'), makeEdge(back, once, 'rearm'));
						ids.back = back.id;
					}
					created.push(...nodes);
					createdEdges.push(...edges);
					built.push(id);
					chains.push({ uuid: id, ids });
				}
				if (!created.length) continue;
				for (const node of created) {
					s.nodesHandler.createFlowNode(node, graphId);
					if (peerConn) peerConn.send({ type: 'nodecreate', node: s.nodesHandler.serializeNode(node), graphId });
				}
				for (const edge of createdEdges) {
					s.nodesHandler.createFlowEdge(edge, graphId);
					if (peerConn) peerConn.send({ type: 'edgecreate', edge: s.nodesHandler.serializeEdge(edge), graphId });
				}
				s.flowGraphsCtl.recordFlowNodesEntry({
					op: 'create',
					graphId,
					nodes: created.map(s.nodesHandler.serializeNode),
					edges: createdEdges.map(s.nodesHandler.serializeEdge)
				});
				entries++;
			}
			return { built, skipped, variable, respawn, perPlayer, entries, chains };
		},
		{ uuids, opts }
	);
}


// ---- audio verification -------------------------------------------------------
//
// The audio analogue of the pixel four. Same discipline: the samples never cross
// the CDP bridge, only the metrics — a 2s window at 48kHz is 96k floats per read.
//
// WHY A TAP AND NOT A DIRECT READ: today every source in the app connects straight
// to `ctx.destination` (soundRuntime, sceneMusic, pingAudio, voiceChat all do), so
// there is no one node to observe. Patching `AudioNode.prototype.connect` at INIT
// time — before any app code runs — routes anything bound for the destination
// through our own gain + analyser first. It keeps working unchanged once a master
// bus exists, because the master itself connects to the destination.

// An init script given a STRING is evaluated as SOURCE, so a bare function
// expression is created and discarded — it has to be an IIFE to actually run.
const AUDIO_TAP_SOURCE =
	'(' +
	function () {
	const rawConnect = AudioNode.prototype.connect;
	const rawDisconnect = AudioNode.prototype.disconnect;
	/** @type {Map<any, any>} */
	const taps = new Map();
	function tapFor(context) {
		let tap = taps.get(context);
		if (!tap) {
			const analyser = context.createAnalyser();
			analyser.fftSize = 2048;
			analyser.smoothingTimeConstant = 0;
			const bus = context.createGain();
			rawConnect.call(bus, analyser);
			rawConnect.call(analyser, context.destination);
			tap = { analyser, bus, context };
			taps.set(context, tap);
		}
		return tap;
	}
	AudioNode.prototype.connect = function (target, ...rest) {
		// only DIVERT a connection whose target is the raw destination, and never
		// the tap's own two nodes (that would be a feedback loop)
		// NEVER tap an OfflineAudioContext. renderOffline makes one per call, and a
		// rendered analyser LINGERS holding its result — measured: after three offline
		// renders the live read returned 5 contexts and reported the 440Hz render at
		// peak 0.708 instead of the 880Hz tone actually playing. An offline render is
		// measured from its returned buffer; it has no business in the live tap.
		const offline = typeof OfflineAudioContext !== 'undefined' && target?.context instanceof OfflineAudioContext;
		if (target instanceof AudioDestinationNode && target.context && !offline) {
			const tap = tapFor(target.context);
			if (this !== tap.analyser && this !== tap.bus) return rawConnect.call(this, tap.bus, ...rest);
		}
		return rawConnect.call(this, target, ...rest);
	};
	AudioNode.prototype.disconnect = function (target, ...rest) {
		if (target instanceof AudioDestinationNode && target.context) {
			const tap = taps.get(target.context);
			if (tap && this !== tap.analyser && this !== tap.bus)
				return rawDisconnect.call(this, tap.bus, ...rest);
		}
		return rawDisconnect.apply(this, arguments.length ? [target, ...rest] : []);
	};
	window.__audioTap = {
		/** how many AudioContexts have been tapped — see the note on audioMetrics */
		contexts: () => taps.size,
		/** every tapped context's analyser, paired with its context */
		all: () => [...taps.values()].map((t) => ({ analyser: t.analyser, context: t.context })),
		analyser: () => [...taps.values()][0]?.analyser ?? null,
		context: () => [...taps.values()][0]?.context ?? null
	};
}.toString() +
	')();';

/**
 * Sample the destination tap for `ms` and report what was heard.
 *
 * An AnalyserNode reports only the instant you read it, so a one-shot read of a
 * decaying note is a lottery — this samples repeatedly and reports the PEAK as
 * well as the mean. Assert on `peak` for "did this make a sound", on `silent`
 * for "did it stop", and on `centroid` for "did the timbre move" (a filter sweep
 * or a distortion changes the centroid while the RMS may not move at all).
 *
 * `centroid` is the magnitude-weighted mean frequency in Hz, taken at the loudest
 * sample — reading it at a quiet moment measures the noise floor's shape (on this
 * box that reads ~11988Hz, which is the tell that nothing was playing).
 *
 * EVERY tapped AudioContext is sampled and the loudest wins, because a module is
 * free to make its OWN context and most of them do — untangle, sabers,
 * door-keypad, dungeon-realms and piano each call `new AudioContext()` rather than
 * going through the app's shared one. Reading only the first tapped context made a
 * module's audio measure as SILENCE, which is the worst possible failure: a suite
 * asserting "the game makes a sound" fails inexplicably, and one asserting "it is
 * quiet" passes while lying. `contexts` is reported so a suite can assert on how
 * many were in play.
 *
 * @param {any} peer @param {number} [ms] @param {number} [floor] RMS counted as silence
 * @returns {Promise<{peak:number,mean:number,centroid:number,samples:number,contexts:number,silent:boolean,error?:string}>}
 */
async function audioMetrics(peer, ms = 600, floor = 0.001) {
	return peer.page.evaluate(
		async ({ ms, floor }) => {
			const tap = window.__audioTap;
			if (!tap) return { error: 'no audio tap — pass {audio:true} to setupPage', peak: 0, mean: 0, centroid: 0, samples: 0, contexts: 0, silent: true };
			const tapped = tap.all();
			if (!tapped.length)
				return { error: 'nothing has connected to any destination yet', peak: 0, mean: 0, centroid: 0, samples: 0, contexts: 0, silent: true };
			const scratch = tapped.map((t) => ({
				analyser: t.analyser,
				context: t.context,
				time: new Float32Array(t.analyser.fftSize),
				freq: new Float32Array(t.analyser.frequencyBinCount)
			}));
			let peak = 0;
			let sum = 0;
			let count = 0;
			/** the frequency frame of whichever context was loudest, and its bin width */
			let loudest = null;
			let loudestBinHz = 0;
			const deadline = performance.now() + ms;
			while (performance.now() < deadline) {
				await new Promise((r) => setTimeout(r, 16));
				// the LOUDEST context this tick. A module playing into its OWN context must
				// not be averaged away by the app's silent one — and taking a max rather
				// than a sum keeps a single-context reading byte-identical to before.
				let tickPeak = 0;
				let tickWinner = null;
				for (const entry of scratch) {
					entry.analyser.getFloatTimeDomainData(entry.time);
					let square = 0;
					for (let i = 0; i < entry.time.length; i++) square += entry.time[i] * entry.time[i];
					const rms = Math.sqrt(square / entry.time.length);
					if (rms > tickPeak) {
						tickPeak = rms;
						tickWinner = entry;
					}
				}
				sum += tickPeak;
				count++;
				if (tickPeak > peak && tickWinner) {
					peak = tickPeak;
					tickWinner.analyser.getFloatFrequencyData(tickWinner.freq);
					loudest = tickWinner.freq.slice();
					loudestBinHz = tickWinner.context.sampleRate / tickWinner.analyser.fftSize;
				}
			}
			// magnitude-weighted mean frequency at the loudest moment. getFloatFrequencyData
			// is dB, so convert back to linear before weighting or quiet bins dominate.
			let weighted = 0;
			let total = 0;
			if (loudest) {
				for (let i = 0; i < loudest.length; i++) {
					const magnitude = Math.pow(10, loudest[i] / 20);
					weighted += magnitude * i * loudestBinHz;
					total += magnitude;
				}
			}
			return {
				peak,
				mean: count ? sum / count : 0,
				centroid: total ? weighted / total : 0,
				samples: count,
				contexts: tapped.length,
				// a read that sampled NOTHING is a broken harness, never silence — the
				// vacuous-premise trap, caught by this suite passing with no tap installed
				silent: count > 0 && peak < floor
			};
		},
		{ ms, floor }
	);
}

/**
 * Render a graph deterministically in an OfflineAudioContext and report its
 * envelope — the audio twin of a pixel screenshot, and the only way to compare
 * two peers sample-for-sample without depending on when either one was sampled.
 *
 * `build` is stringified and run IN the page with `(ctx) => void`; connect your
 * sources to `ctx.destination`. Returns per-slice RMS so a caller can compare
 * SHAPE (an attack, a loop boundary, a gate) rather than one number.
 *
 * @param {any} peer @param {(ctx:any)=>void} build
 * @param {{seconds?:number, slices?:number, rate?:number}} [opts]
 * @returns {Promise<{rms:number, peak:number, slices:number[], rate:number}>}
 */
async function renderOffline(peer, build, opts = {}) {
	const { seconds = 1, slices = 16, rate = 44100 } = opts;
	return peer.page.evaluate(
		async ({ source, seconds, slices, rate }) => {
			const context = new OfflineAudioContext(1, Math.round(rate * seconds), rate);
			// eslint-disable-next-line no-eval
			(0, eval)('(' + source + ')')(context);
			const rendered = await context.startRendering();
			const data = rendered.getChannelData(0);
			let square = 0;
			let peak = 0;
			for (let i = 0; i < data.length; i++) {
				square += data[i] * data[i];
				const magnitude = Math.abs(data[i]);
				if (magnitude > peak) peak = magnitude;
			}
			const per = Math.floor(data.length / slices);
			const envelope = [];
			for (let s = 0; s < slices; s++) {
				let slice = 0;
				for (let i = s * per; i < (s + 1) * per; i++) slice += data[i] * data[i];
				envelope.push(Math.sqrt(slice / per));
			}
			return { rms: Math.sqrt(square / data.length), peak, slices: envelope, rate };
		},
		{ source: build.toString(), seconds, slices, rate }
	);
}

/**
 * How far apart two envelopes are — the audio twin of `frameDelta`.
 *
 * Two peers running the same deterministic pattern must agree; `maxDelta` is the
 * number to assert on, because a mean hides one slice being wrong (the same
 * reason `frameDelta` counts changed pixels instead of averaging them).
 *
 * @param {number[]} a @param {number[]} b
 * @returns {{maxDelta:number, meanDelta:number, worstSlice:number}}
 */
function envelopeDelta(a, b) {
	let maxDelta = 0;
	let sum = 0;
	let worstSlice = -1;
	const n = Math.min(a.length, b.length);
	for (let i = 0; i < n; i++) {
		const delta = Math.abs(a[i] - b[i]);
		sum += delta;
		if (delta > maxDelta) {
			maxDelta = delta;
			worstSlice = i;
		}
	}
	return { maxDelta, meanDelta: n ? sum / n : 0, worstSlice };
}

/**
 * showhide-v8: a WindowShell's side-panel tabs exist only while the panel is OPEN; closed, the panel is behind its
 * edge handle. Open the panel through the handle when needed, then press the mode's tab.
 * @param {any} page @param {string} scope a selector containing the shell ('' = the first shell on the page)
 * @param {string} mode @param {{tap?: boolean}} [o]
 */
async function openWsMode(page, scope, mode, o = {}) {
	const pre = scope ? scope + ' ' : '';
	const tab = page.locator(`${pre}.ws-panel-head [data-ws-mode="${mode}"]`).first();
	if (!(await tab.isVisible().catch(() => false))) {
		const handle = page.locator(`${pre}.ws-root > [data-ws-secondary-toggle]`).first();
		await (o.tap ? handle.tap() : handle.click());
		await page.waitForTimeout(300);
	}
	if ((await tab.getAttribute('aria-selected').catch(() => null)) !== 'true') await (o.tap ? tab.tap() : tab.click());
}

/**
 * 101 F5: the TEST FACADE from the runner side — `h.t(page)` reaches `window.__tp.test.v1` (the
 * versioned, read-only name space the app publishes beside `__stores` when `debugStores` is on).
 * Inside page code use `window.__tp.test.v1.<hook>` directly; from Node:
 *   await h.t(page).ready()                       // the facade is installed
 *   await h.t(page).run((t, a) => t.history.undoStack, arg)   // fn(t, arg) in the page
 *   await h.t(page).get('isLocked')               // a svelte store's value (or a plain value)
 *   await h.t(page).call('history.undo')          // call a facade function by path
 * A path is dot-separated from the facade root.
 * @param {any} page
 */
function t(page) {
	return {
		/** wait until the facade answers @param {number} [timeout] */
		ready: (timeout = 90000) => page.waitForFunction(() => !!(/** @type {any} */ (window).__tp?.test?.v1), null, { timeout }),
		/** run `fn(t, arg)` in the page with the facade as `t` (`arg` JSON-serialisable; a string
		 * evaluate, so the page's CSP never sees an eval) @param {(t: any, arg?: any) => any} fn @param {any} [arg] */
		run: (fn, arg) => page.evaluate(`(${fn.toString()})(window.__tp.test.v1, ${arg === undefined ? 'undefined' : JSON.stringify(arg)})`),
		/** the value at `path` — a svelte store is read once (subscribe + unsubscribe) @param {string} path */
		get: (path) =>
			page.evaluate((p) => {
				let v = /** @type {any} */ (window).__tp.test.v1;
				for (const k of p.split('.')) v = v?.[k];
				if (v && typeof v.subscribe === 'function') {
					let out;
					v.subscribe((/** @type {any} */ x) => (out = x))();
					return out;
				}
				return v;
			}, path),
		/** call the function at `path` with `args` (awaited in the page) @param {string} path @param {...any} args */
		call: (path, ...args) =>
			page.evaluate(
				async ([p, a]) => {
					const keys = p.split('.');
					let owner = /** @type {any} */ (window).__tp.test.v1;
					for (const k of keys.slice(0, -1)) owner = owner?.[k];
					return await owner[keys[keys.length - 1]](...a);
				},
				[path, args]
			)
	};
}

/**
 * 80a-fix4-ui O2: press a side-pane handle (PaneHandle) the way a person can. A CLOSED pane's handle is drawn and is
 * clicked; an OPEN pane's handle is hidden, and its menu lives on the open pane's top band (right-click there): a
 * left press picks "Hide ..." from that menu (what pressing the handle did), a right press leaves the menu open.
 * @param {any} page @param {string} sel the handle (the first match) @param {{ button?: 'left'|'right' }=} opts
 */
async function paneHandleClick(page, sel, opts = {}) {
	const button = opts.button || 'left';
	const st = await page.locator(sel).first().evaluate((/** @type {HTMLElement} */ el) => {
		const r = el.getBoundingClientRect();
		const drawn = r.width > 0 && getComputedStyle(el).visibility !== 'hidden';
		const key = el.dataset.phKey;
		const pane = key ? document.querySelector(`[data-ph-pane="${key}"]`) : null;
		const p = pane?.getBoundingClientRect();
		return { drawn, band: p && p.width > 0 ? { x: p.x + p.width / 2, y: p.y + 10 } : null };
	});
	if (st.drawn || !st.band) return page.locator(sel).first().click({ button });
	await page.mouse.click(st.band.x, st.band.y, { button: 'right' });
	if (button === 'right') return;
	await page.locator('[role=menu] [role=menuitem]', { hasText: /^\s*Hide\b/ }).first().click();
}

/** wait `ms` in the runner (20-test-tidy: 33 suites carried this line as `sleep` or `nap`) @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** run `fn` in the page (20-test-tidy: 34 suites carried this line as `S`) @param {any} page @param {any} fn @param {any} [arg] */
const pageEval = (page, fn, arg) => page.evaluate(fn, arg);

/**
 * List a stand-in OFFICIAL module on a test page, so a suite's fake gallery module passes the app's
 * official-module check (src/lib/moduleIntegrity.js). Works on the dev server only: a built app
 * trusts its own table alone, so a suite on a build installs real modules.
 * `files` = what the suite's route serves for the module folder, manifest.json included
 * (name -> string | Buffer), byte for byte. Call it again when the served files change.
 * Lists on the page now and on every later load of it. Given a browser CONTEXT instead, lists on
 * every page it opens from then on.
 * @param {import('playwright').Page | import('playwright').BrowserContext} page
 * @param {string} id
 * @param {Record<string, string | Uint8Array>} files
 * @param {{path?: string}} [opts] the folder in the modules repo (default `modules/<id>`)
 */
/**
 * Whether the page's app is a dev server, where h.listOfficialModule's stand-in listing counts. A built app
 * (serve-build, preview, the live site) hashes its modules into chunks and trusts its own table alone, so a
 * section that installs a stand-in official module is not run there: h.sectionNotRun(what, 'dev', why).
 * @param {import('playwright').Page} page
 * @returns {Promise<boolean>}
 */
async function devOfficialListing(page) {
	return page.evaluate(async () => {
		try {
			const r = await fetch('/src/lib/moduleIntegrity.js', { cache: 'no-store' });
			return r.ok && /javascript/.test(r.headers.get('content-type') || '');
		} catch {
			return false;
		}
	});
}

async function listOfficialModule(page, id, files, opts = {}) {
	const { moduleDigest } = require('../../scripts/module-integrity.cjs');
	const { manifest, sha256 } = moduleDigest((/** @type {string} */ name) => {
		if (files[name] == null) throw new Error('listOfficialModule: ' + id + ' has no ' + name);
		return Buffer.from(/** @type {any} */ (files[name]));
	});
	const entry = { name: String(manifest.name), version: String(manifest.version), path: opts.path ?? 'modules/' + id, sha256 };
	const set = (/** @type {[string, any]} */ [key, value]) => {
		const w = /** @type {any} */ (window);
		w.__TP_DEV_OFFICIAL__ = { ...(w.__TP_DEV_OFFICIAL__ ?? {}), [key]: value };
	};
	await page.addInitScript(set, [id, entry]);
	if (typeof (/** @type {any} */ (page).evaluate) === 'function') await /** @type {any} */ (page).evaluate(set, [id, entry]);
	return entry;
}

module.exports = { pressArmed, armedButton, pressArmedLabel, servedIsLocalBuild, finishSection, t, sleep, pageEval, URL, toast, toastShown, travelGo, paneHandleClick, coverageKey, openDial, GPU_ARGS, WEBGPU_ARGS, webgpuPremise, N6_UA, PATIENT_CLICK_MS, BATTERY_CI, LEAN_DRAW, SLOW_RUNNER_FPS, ciTimeout, ciWait, APPROVE_LABEL, approveButton, watchPress, check, launch, setupPage, setupPageQuiet, connect, leavePlay, eventually, caughtUp, eventuallyAfter, projectPoint, freshReload, waitForBoot, BOOT_CAP_MS, answerRestore, closePeer, finish, run, installModule, moduleZipPath, listOfficialModule, devOfficialListing, makeCollectibleChains, pageErrors, externalErrors, grabFrame, centeredClip, frameDelta, framePixelsOffColor, AUDIO_ARGS, audioMetrics, renderOffline, envelopeDelta, routeSkies, SKIES_DIR, openWsMode, fixtureMissing, sectionNotRun, evidenceOnly, SECTION_TIERS, RUN_TIERS };
