#!/usr/bin/env node
// THE INTEGRATORS' BATTERY ON A DESK, AGAINST A BASELINE OF THE LAST RELEASE.
//
// battery.cjs runs tests/e2e/battery.json in shards on GitHub runners. This is the same list run the
// way an integrator runs it before a release: one half at a time on an e2e slot, against a dev server
// the slot started, with the suites a public runner skips (the self-hosted signaling box, the
// production hostname mapped here, the modules repo's flights). What it adds over a plain loop:
//
//  - EVERY RED RUNS ONCE MORE, AT THE END OF THE HALF, not straight after. A red that came from the
//    moment (a sibling's build filling the box, a cold vite pre-bundle) meets a different moment the
//    second time. Green then = flaky: logged with its checks, never handed to the integrator.
//  - EVERY FAILED CHECK GETS A FINGERPRINT (suite + the FAIL line with numbers, JSON and paths taken
//    out), so "the same red as on the release" is a set lookup, not an A/B run.
//  - A BASELINE per release tag: the battery once on the tag right after the release (`baseline`).
//    `diff` sorts a run's reds into pre-existing (every check red in both runs is red on the tag too),
//    flaky (no check red twice) and NEW — the only ones that need the integrator.
//  - ONE SUMMARY LINE at the end (stdout, and <out>/<name>.done), so a lane that started this in the
//    background is woken by the exit, not by polling.
//
//   node scripts/ci/battery-desk.cjs run --half A [--of 2] [--out dir] [--name u1A] [--root tree] [--no-retry]
//   node scripts/ci/battery-desk.cjs run --only a,b,MOD:untangle ...
//   node scripts/ci/battery-desk.cjs queue --workers 4 --port 5600 --out dir --name u1 [--resume] [--slot prefix] [--local-workers M]
//   node scripts/ci/battery-desk.cjs queue ... --split pc,mac [--mac-workers N] [--no-split-sync] [--dry-run --list-pins]   # SPLIT, below
//   node scripts/ci/battery-desk.cjs hosts <out>/<name>.json [--host mac]  # a split run's reds + flakes with the host that ran each
//   node scripts/ci/battery-desk.cjs run|queue ... --dry-run | --no-host-skip   # the host skip list (below)
//   node scripts/ci/battery-desk.cjs queue ... --no-built; APP_URL=<built> ... run --built-only   # the built-app pass (below)
//   (a suite that exits clean having passed nothing and printed a SKIP line is `skip`, never green: see skipOf)
//   (inside --built-only such a skip is RED, rc 1, with a `built-skip:` line of its own: see builtSkipsRed)
//   node scripts/ci/battery-desk.cjs baseline save <tag> <out-dir>...      # record a tag's runs
//   node scripts/ci/battery-desk.cjs diff [--baseline tag|file] <out-dir>...  # exit 1 when anything is NEW
//   node scripts/ci/battery-desk.cjs flakes [--days 30]                    # flake rate per suite
//   node scripts/ci/battery-desk.cjs coverage                              # every e2e file listed or excluded
//   node scripts/ci/battery-desk.cjs import u1A.txt --logs e2e/ [--retry r2.txt]  # an old battery.sh run, for diff
//
// THE QUEUE (`queue`). Fixed halves finish when their slowest half does: one slot idles while the other works
// through hours of suites, and a lost slot loses its whole half. In a queue run one process here holds the list,
// longest suite first, and N workers -- each on its own slot, its own tree and its own dev server, any kind of
// slot on any machine -- pull the next suite over HTTP and send each result back the moment it ends. So:
//  - no slot idles while a suite waits, and the long suites never pile up at the end;
//  - nothing is lost with a slot: its one running suite goes back in the list, a new worker takes the slot's
//    place, and every finished suite is already here;
//  - --resume after an interrupted run skips what was already green FOR THE SAME TREE (a hash of its files);
//  - <name>.json / .txt / .done / logs/ are what `run` writes, so `diff` and `baseline save` read it unchanged.
//    An interrupted run writes <name>.partial instead of <name>.json, so `diff` can never read half a battery.
// --slot is the command prefix that books a slot, with {dir} and {port} (default below; '' = no booking, one
// local worker per process). Retries run once the list is empty, on another worker than the first attempt's.
// Suites in desk.local (they need this machine's own GPU: real WebGPU, a measured frame rate) only go to workers on
// this machine's own slots: --local-workers M (default 1 when the run has any, 0 = they run like the others) with
// --local-slot (default below). Such a worker gives its slot back when its suites are done.
// On pc and remote slots a queue run renders on the machine's GPU (E2E_GPU_ALL, default on here), except desk.software.
//
// HOST SKIP (107b-mac-desk). tests/e2e/battery-host-skip.json lists, per host platform (process.platform: `darwin`;
// `wsl` = a Linux under Windows, whose browsers all render through Direct3D: hostPlatform()),
// the suites that are red on that kind of host for a reason that is the host's (WebGPU on Metal, a dev-server desk
// with no built app), each with its one-line why. `run` and `queue` on such a host do not run them, and say so: the
// line `host-skip (darwin): N suites: …` in the summary and in `diff`, and state `host-skip` in <name>.json. A name
// the list holds that the battery does not fails the run (no stale entries). --no-host-skip runs everything;
// --dry-run prints what would run and the host-skip line, and runs nothing. A platform with no key (linux: every
// Deck desk) picks exactly what it picked before. A skipped suite is still owed a green on a cover run of the same
// union on a host that does not skip it (a Deck for the wsl list): a host skip is never a release gate change by itself.
// BATTERY_HOST_PLATFORM=darwin reads another platform's list (a dry run on a Deck, the unit tests).
// HOST ONLY (mac-safari): the file's `hostOnly` list is the other direction, suites that run ONLY on the platforms
// they name ({ suite, platforms, why }: safari-smoke and safari-links need Safari, so darwin). On any other host
// they are not run and say so the same way: `host-only (linux): N suites: …` beside the host-skip line, state
// host-skip in <name>.json, never NEW in `diff`; --no-host-skip runs them too (they then SKIP themselves).
//
// TIERS (battery-tiers, owner decision 2026-10-26: tier 1 -> release -> tier 2):
//   E2E_COVERAGE=1 node scripts/ci/battery-desk.cjs run --half A ...       # + <out>/coverage/<suite>.json per suite
//   node scripts/ci/battery-desk.cjs map build <out-A> <out-B>             # -> tests/e2e/coverage-map.json (committed)
//   node scripts/ci/battery-desk.cjs tiers --base v1.44.0 [--also a,b]     # tier 1 / tier 2 counts + suite-minutes
//   node scripts/ci/battery-desk.cjs run --tier 1 --base v1.44.0 --half A  # gates the release; --tier 2 after the tag
//   node scripts/ci/battery-desk.cjs record --version 1.45.0 --base v1.44.0 --tier1 dA,dB  # $BATTERY_STATE/releases.jsonl
//   node scripts/ci/battery-desk.cjs record --check                        # the next union's gate: tier 2 classified?
//
// State (baselines, the outcome log) lives in $BATTERY_STATE, default ~/.local/state/theprototype/battery.
// The environment a suite reads (APP_URL, MODULES_REPO, the *_TPSCENE paths, PEER_CONFIG_SELF) is the
// caller's: source the integrator's env file first, exactly as for the old battery.sh.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { remoteOnlyHost, onGpuSlot, remoteOnlyPrefix, REFUSED } = require('./battery-host.cjs');
const { load, assign, counts, ciEnvError } = require('./battery.cjs');

const ROOT = path.resolve(__dirname, '..', '..');
const STATE = process.env.BATTERY_STATE || path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), '.local', 'state'), 'theprototype', 'battery');

/**
 * @typedef {Omit<import('./battery.cjs').Battery, 'desk'> & { modules?: Record<string, number>, desk?: { 'prod-host'?: string[], 'peer-self'?: string[], gpu?: string[], software?: string[], local?: string[], built?: string[], 'built-serve'?: string[], 'built-also'?: string[], 'no-browser'?: string[], production?: string[], 'compat-previous'?: string, compat?: Record<string, Record<string, string|boolean>>, evidence?: Record<string, Record<string, string>> },
 *   exclude?: Record<string, string[]> }} DeskBattery
 * @typedef {{ rc: number|null, secs: number, pass: number, fail: number, last: string, fps: string[], skip?: string, skipSaid?: string, tiers?: string[], notRun?: { what: string, tier: string }[], notRunRed?: { what: string, tier: string }[] }} Attempt
 * @typedef {{ name: string, status: 'pass'|'flaky'|'red'|'gone'|'host-skip'|'skip', first: Attempt, retry?: Attempt, fps: string[], builtSkip?: string, host?: string, retryHost?: string }} DeskResult
 * @typedef {{ suite: string, why: string, only?: string[] }} HostSkip
 * @typedef {{ name: string, root: string, commit: string, sha?: string|null, dirty?: boolean, tree?: string, desk?: string, slot: string, started: string, secs: number, results: DeskResult[], hostSkip?: { platform: string, suites: HostSkip[] }, builtLeft?: string[], compatLeft?: string[], sectionsNotRun?: number, pass?: string, split?: { hosts: Record<string, number>, pinned: Record<string, string[]> } }} DeskRun
 * `commit` is for reading (git describe, or BATTERY_COMMIT); `sha` + `dirty` + `tree` are what runs are merged by (runKey)
 * @typedef {{ tag: string, commit: string, sha?: string|null, dirty?: boolean, tree?: string|null, desks?: string[], made: string, runs: string[], suites: Record<string, { status: string, fps: string[], notRun?: number }> }} Baseline
 */

// ---------------------------------------------------------------- fingerprints

/**
 * One failed check as a stable key: the line a suite printed for it, without what changes from run to
 * run — numbers (ms, px, counts, line:col), JSON details, absolute paths, colour codes. "dock resize
 * widens (320 → 440)" and "(318 → 437)" are the same check failing; "the Cut button could not be
 * clicked" and "the Cut button is disabled" are not.
 * @param {string} line
 */
function normalise(line) {
	return line
		.replace(/\x1b\[[0-9;]*m/g, '')
		.replace(/^\s*(✗|FAIL|not ok)\s*:?\s*/, '')
		.replace(/\{.*\}/g, '{…}')
		.replace(/(?:\/[\w.@+-]+)+\/([\w.@+-]+)/g, '$1')
		.replace(/0x[0-9a-f]+/gi, '#')
		.replace(/\d+(?:\.\d+)?/g, '#')
		.replace(/\s+/g, ' ')
		.trim()
		.slice(0, 200);
}

/** a suite's own failed-check line (helpers.cjs `check` prints `FAIL <label>`), never a word inside a PASS label */
const FAIL_LINE = /^\s*(?:✗|FAIL\b|not ok\b)/m;

/**
 * 107b-int-2 (claude:9 ruling, 29 Nov: test trust): an attempt is GREEN only when it exited 0 AND printed no FAIL
 * line. A suite that ends in a bare browser.close() exits 0 after a failed check; counting rc alone called 54 such
 * suites green whatever they printed. @param {{rc: number|null, fail?: number}} a
 */
function attemptOk(a) {
	return a.rc === 0 && !((a.fail ?? 0) > 0);
}

/** a suite's own SKIP line (`SKIP: no build ...`, `SKIP 6: ...`) */
const SKIP_LINE = /^\s*SKIP\b.*$/m;
/** what a SKIP line says when the suite wanted the built app (serve-build, the export manifest, build/) */
const BUILT_SKIP = /built app|serve-build|npm run build|export-manifest|\bno build\b/i;

/**
 * mac-built-app-2: an attempt that exited clean, PASSED NO CHECK and printed a SKIP line proved nothing. It is
 * status `skip`, never `pass`: the six built-only suites "passed" every dev-server desk that way. The reason is
 * `needs a built app` for a desk.built / desk.built-serve suite or a SKIP line that names the build, else the
 * suite's own words. A suite that skipped one section and passed others is not a skip. Pure.
 * @param {DeskBattery} b @param {string} name @param {string} log @param {{rc: number|null, pass: number, fail?: number}} a
 * @returns {string|undefined}
 */
function skipOf(b, name, log, a) {
	if (!attemptOk(a) || a.pass > 0) return undefined;
	const said = skipSaid(log);
	if (said === undefined) return undefined;
	const built = (b.desk?.built ?? []).includes(name) || (b.desk?.['built-serve'] ?? []).includes(name) || BUILT_SKIP.test(said);
	return built ? 'needs a built app' : said || 'skipped';
}

/** a log's first SKIP line in the suite's own words (`SKIP:` taken off), '' for a bare SKIP, undefined for none @param {string} log */
function skipSaid(log) {
	const m = SKIP_LINE.exec(log.replace(/\x1b\[[0-9;]*m/g, ''));
	return m ? m[0].trim().replace(/^SKIP\b[\s:]*/, '').slice(0, 100) : undefined;
}

/** a first attempt's status: red, skip (it ran and proved nothing) or pass @param {Attempt} a @returns {'pass'|'skip'|'red'} */
function statusOf(a) {
	return !attemptOk(a) ? 'red' : a.skip ? 'skip' : 'pass';
}

/** the line a run's summary and `diff` print for the suites that skipped @param {{ name: string, why: string }[]} list */
function skipLine(list) {
	return `skip: ${list.length} suites ran and proved nothing (each printed SKIP; not green)${list.length ? `: ${list.map((s) => `${s.name} SKIP (${s.why})`).join(', ')}` : ''}`;
}

/** a settled result's SKIP reason (the retry's, when the retry is what settled it) @param {DeskResult} r */
function skipWhy(r) {
	return (r.retry ?? r.first).skip || r.first.skip || 'skipped';
}

/**
 * mac-built-app-3 (claude:9 ruling on mac-built-app-2 QUESTIONS 2): inside the built-app pass (`--built-only`) a
 * SKIP is RED. The pass exists to prove exactly those suites against the built app, so one that ran and proved
 * nothing there means the built app was not right, and it must stop a release (the run's rc is 1). The result keeps
 * its reason (`builtSkip`) and gets one fingerprint, `<suite> :: SKIP inside the built-app pass (<why>)`, so `diff`
 * reports it NEW against a baseline that held it green. Applied once a result is settled (after the retry phase, so
 * a skip is not retried: the built app is either right or it is not). Outside --built-only nothing changes: a skip
 * stays a count. The reason is the suite's OWN SKIP words when it printed any (`skipSaid`): a desk.built suite's
 * skip reads `needs a built app` elsewhere, but here the build is served, so that label would hide the real cause
 * (export-crazygames, say, skips without the sibling scenes checkout). Mutates and returns the results that turned
 * red. @param {Iterable<DeskResult>} results
 */
function builtSkipsRed(results) {
	const red = [];
	for (const r of results) {
		if (r.status !== 'skip') continue;
		const why = (r.retry ?? r.first).skipSaid || skipWhy(r);
		r.status = 'red';
		r.builtSkip = why;
		r.fps = [`${r.name} :: SKIP inside the built-app pass (${normalise(why)})`];
		red.push(r);
	}
	return red;
}

/** the line a --built-only run prints for the suites that skipped in it (red) @param {{ name: string, why: string }[]} list */
function builtSkipLine(list) {
	return `built-skip: ${list.length} suites SKIPPED inside the built-app pass -- RED, the built pass exists to prove them${list.length ? `: ${list.map((s) => `${s.name} SKIP (${s.why})`).join(', ')}` : ''}`;
}

/**
 * The fingerprints of one suite's log: one per FAIL line, the SCRIPT FAILED message, a timeout, and —
 * when a red log names none of those (a crash before the first check) — its last line.
 * @param {string} suite @param {string} log @param {number|null} rc
 * @returns {string[]}
 */
function fingerprints(suite, log, rc) {
	if (rc === 0 && !FAIL_LINE.test(log)) return [];
	const out = new Set();
	for (const l of log.split('\n')) {
		if (/^\s*(?:✗|FAIL\b|not ok\b)/.test(l)) out.add(`${suite} :: ${normalise(l)}`);
		else if (/^\s*SCRIPT FAILED/.test(l)) out.add(`${suite} :: ${normalise(l)}`);
	}
	if (/\[battery\] TIMEOUT/.test(log)) out.add(`${suite} :: TIMEOUT`);
	if (!out.size) out.add(`${suite} :: rc=${rc} ${normalise((log.split('\n').filter((l) => l.trim()).pop() || '').slice(0, 200))}`);
	return [...out].sort();
}

// ---------------------------------------------------------------- the run

/** the desk set: every listed suite (skip is about public runners) and the modules flights @param {DeskBattery} b */
function deskEntries(b) {
	return /** @type {[string, number][]} */ ([...Object.entries(b.suites), ...Object.entries(b.modules || {}).map(([m, s]) => [`MOD:${m}`, s])]);
}

/**
 * The platform whose host-skip list applies: this machine's, unless BATTERY_HOST_PLATFORM names another. A Linux
 * that runs under Windows (WSL: the kernel release says microsoft) is its own platform, `wsl`: such a desk has no
 * GPU slot of its own, every browser it books renders through Direct3D on the Windows side, so the suites that need
 * the machine's own GPU path (desk.local) or frames recorded on Linux/Vulkan are red there for the host's reason.
 * @param {NodeJS.ProcessEnv} [env] @param {string} [platform] @param {string} [release]
 */
function hostPlatform(env = process.env, platform = process.platform, release = os.release()) {
	if (env.BATTERY_HOST_PLATFORM) return env.BATTERY_HOST_PLATFORM;
	return platform === 'linux' && /microsoft/i.test(release) ? 'wsl' : platform;
}

/**
 * The running host's entries of a battery-host-skip.json, checked against the desk set. A name the battery does
 * not hold is a stale entry and throws (the run fails before it starts); so does an entry with no `why`. A
 * platform with no key has no entries. The `hostOnly` list adds, on a host whose platform it does not name, each
 * of its suites as an entry with `only` = the platforms it runs on (an entry with no platforms throws too). Pure.
 * @param {DeskBattery} b @param {Record<string, any>|null} list @param {string} platform @returns {HostSkip[]}
 */
function hostSkips(b, list, platform) {
	const entries = list?.[platform] ?? [];
	if (!Array.isArray(entries)) throw new Error(`battery-host-skip.json: "${platform}" is not a list of { suite, why }`);
	const known = new Set(deskEntries(b).map(([n]) => n));
	const stale = entries.filter((e) => !known.has(e?.suite)).map((e) => e?.suite);
	if (stale.length) throw new Error(`battery-host-skip.json (${platform}): not in battery.json, remove: ${stale.join(' ')}`);
	const bare = entries.filter((e) => typeof e.why !== 'string' || !e.why.trim()).map((e) => e.suite);
	if (bare.length) throw new Error(`battery-host-skip.json (${platform}): an entry needs its why: ${bare.join(' ')}`);
	const only = list?.hostOnly ?? [];
	if (!Array.isArray(only)) throw new Error('battery-host-skip.json: "hostOnly" is not a list of { suite, platforms, why }');
	const staleOnly = only.filter((e) => !known.has(e?.suite)).map((e) => e?.suite);
	if (staleOnly.length) throw new Error(`battery-host-skip.json (hostOnly): not in battery.json, remove: ${staleOnly.join(' ')}`);
	const bad = only.filter((e) => typeof e.why !== 'string' || !e.why.trim() || !Array.isArray(e.platforms) || !e.platforms.length || !e.platforms.every((/** @type {unknown} */ x) => typeof x === 'string' && x)).map((e) => e.suite);
	if (bad.length) throw new Error(`battery-host-skip.json (hostOnly): an entry needs its platforms and its why: ${bad.join(' ')}`);
	const listed = new Set(entries.map((e) => e.suite));
	const elsewhere = only.filter((e) => !e.platforms.includes(platform) && !listed.has(e.suite)).map((e) => ({ suite: e.suite, why: e.why, only: [...e.platforms] }));
	return [...entries, ...elsewhere];
}

/** battery-host-skip.json beside the battery file (--host-skip names another); none = no skips @param {string[]} argv */
function loadHostSkip(argv) {
	const bat = opt(argv, '--battery');
	const file = opt(argv, '--host-skip') || path.join(bat ? path.dirname(path.resolve(bat)) : path.join(ROOT, 'tests', 'e2e'), 'battery-host-skip.json');
	return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
}

/** the one line a run, its summary and `diff` print for its host skips @param {string} platform @param {string[]} names */
function hostSkipLine(platform, names) {
	return `host-skip (${platform}): ${names.length} suites${names.length ? `: ${names.join(' ')} -- not run on this host; each is owed a green on a cover run of the same union on a host that runs it` : ''}`;
}

/** the line for the hostOnly suites a run left out on this host, printed beside the host-skip line @param {string} platform @param {string[]} names */
function hostOnlyLine(platform, names) {
	return `host-only (${platform}): ${names.length} suites${names.length ? `: ${names.join(' ')} -- run only on the platforms battery-host-skip.json's hostOnly names; each is owed a green on such a host` : ''}`;
}

/**
 * Every line a run, its summary and a dry run print for what this host leaves out: the host-skip line (always
 * when `always`, else only when it has suites) and the host-only line when there is one.
 * @param {string} platform @param {HostSkip[]} skipped @param {boolean} [always] @returns {string[]}
 */
function hostLines(platform, skipped, always = false) {
	const skip = skipped.filter((s) => !s.only).map((s) => s.suite);
	const only = skipped.filter((s) => s.only).map((s) => s.suite);
	return [...(always || skip.length ? [hostSkipLine(platform, skip)] : []), ...(only.length ? [hostOnlyLine(platform, only)] : [])];
}

/** a host-skipped (or host-only) suite's row in <name>.json: never ran, no fingerprints @param {HostSkip} s @param {string} platform @returns {DeskResult} */
function hostSkipResult(s, platform) {
	const last = s.only ? `host-only (${s.only.join(', ')}; this host ${platform}): ${s.why}` : `host-skip (${platform}): ${s.why}`;
	return { name: s.suite, status: 'host-skip', first: { rc: null, secs: 0, pass: 0, fail: 0, last, fps: [] }, fps: [] };
}

/** @param {DeskBattery} b @param {string} half @param {number} of @param {string[]} [subset] split only these (a tier) */
function half(b, half, of, subset) {
	const i = half.toUpperCase().charCodeAt(0) - 65;
	const entries = subset ? deskEntries(b).filter(([n]) => subset.includes(n)) : deskEntries(b);
	// the desk runs every suite the same way: `optional` is a GitHub-runner property, so it is not a set here — and
	// neither is `ci.optionalTags` (a desk.gpu suite is GPU-only on GitHub, and gates here where the GPU is real)
	const shards = assign(/** @type {any} */ ({ ...b, skip: {}, optional: {}, ci: { ...b.ci, optionalTags: {} }, suites: Object.fromEntries(entries) }), of);
	if (!(i >= 0 && i < of)) throw new Error(`--half ${half}: there are ${of} halves (A..${String.fromCharCode(64 + of)})`);
	return shards[i].suites;
}

/**
 * the dev server answers. `vite --host localhost` may listen on ::1 only while node resolves localhost
 * to 127.0.0.1, so both loopbacks are asked (battery.cjs's reachable, with the request's own host header).
 * @param {string} url @returns {Promise<boolean>}
 */
async function reachable(url) {
	const u = new URL(url);
	/** @param {string} host @returns {Promise<boolean>} */
	const ask = (host) =>
		new Promise((resolve) => {
			const req = require('https').get({ host, port: u.port, path: u.pathname, headers: { host: u.host }, servername: u.hostname, rejectUnauthorized: false, timeout: 300000 }, (res) => {
				res.resume();
				res.on('end', () => resolve((res.statusCode || 0) < 500));
			});
			req.on('timeout', () => req.destroy());
			req.on('error', () => resolve(false));
		});
	if (u.hostname !== 'localhost') return ask(u.hostname);
	return (await ask('::1')) || (await ask('127.0.0.1'));
}

/**
 * The suite running now. It has its own process group (a timeout kills its browser with it), so a signal to
 * this process does not reach it: a worker stopped by its slot passes the signal on, or the suite and its
 * browser would run on with the slot already given to someone else.
 * @type {import('child_process').ChildProcess | null}
 */
let running = null;

/** @type {{ urls: Record<string, string>, dirOf: (tag: string) => string, previous: string } | null} set by run --compat */
let compatServed = null;
/** @type {Record<string, Record<string, string>>|null} the EVIDENCE_* flags of a `run --evidence` pass, per suite */
let evidenceFlags = null;

/**
 * desk.evidence as a pass (claude:9 S2 on #814): each entry's tag-valued keys become the old builds to serve (the
 * compat machinery), its EVIDENCE_* keys the flags its rows read; `row` / `tag` are words. Pure.
 * @param {DeskBattery} b @returns {{ spec: Record<string, Record<string, string>>, flags: Record<string, Record<string, string>> }}
 */
function evidencePlan(b) {
	/** @type {Record<string, Record<string, string>>} */ const spec = {};
	/** @type {Record<string, Record<string, string>>} */ const flags = {};
	for (const [n, e] of Object.entries(b.desk?.evidence ?? {})) {
		spec[n] = Object.fromEntries(Object.entries(e).filter(([k, v]) => k !== 'row' && k !== 'tag' && /^(?:v\d+\.\d+\.\d+|previous)(?::dir)?$/.test(String(v))));
		flags[n] = Object.fromEntries(Object.entries(e).filter(([k]) => /^EVIDENCE_/.test(k)));
	}
	return { spec, flags };
}

/**
 * THE COMPAT PASS's env for one suite (claude:9 ruling B on #771): desk.compat maps a suite to { VAR: spec } where spec
 * is `previous` (the newest tag before the tree: BATTERY_PREVIOUS_RELEASE or `git describe`) or `previous:dir` (that
 * build's directory instead of its URL). `also: true` = the suite runs in the dev pass too (only a section needs the
 * old build). Builds live in COMPAT_BUILDS_DIR/<tag>/build (default $MAC_DESK_CACHE/release, the cache
 * scripts/ci/mac-desk/built.sh --release-only fills; each host sets its own). Pure.
 * @param {DeskBattery} b @param {string} name @param {Record<string, string>} urls tag -> served URL @param {(tag: string) => string} dirOf @param {string} previous
 * @returns {Record<string, string>}
 */
function compatEnv(b, name, urls, dirOf, previous) {
	/** @type {Record<string, string>} */
	const env = {};
	for (const [k, spec] of Object.entries(b.desk?.compat?.[name] ?? {})) {
		if (k === 'also') continue;
		const [ref, form] = String(spec).split(':');
		const tag = ref === 'previous' ? previous : ref;
		env[k] = form === 'dir' ? dirOf(tag) : urls[tag];
	}
	return env;
}

/** the tags a compat pass serves for these suites @param {DeskBattery} b @param {string[]} names @param {string} previous */
function compatTags(b, names, previous) {
	const tags = names.flatMap((n) => Object.entries(b.desk?.compat?.[n] ?? {}).filter(([k]) => k !== 'also').map(([, spec]) => String(spec).split(':')[0]));
	return [...new Set(tags.map((t) => (t === 'previous' ? previous : t)))];
}

/**
 * run --compat: serve every old build the picked suites name (scripts/serve-build.cjs, one port each from
 * BATTERY_COMPAT_PORT, default 7680, on BATTERY_COMPAT_HOST, default localhost) and set compatServed + BATTERY_TIER.
 * A build that is not in COMPAT_BUILDS_DIR refuses the pass (exit 2, it names the tag and how to make it): the pass
 * never runs a compat suite without its old side. The servers stop with this process.
 * @param {DeskBattery} b @param {string[]} names @param {string} root
 */
async function serveCompat(b, names, root) {
	process.env.BATTERY_TIER = 'compat';
	// 2.0: a 1.x tab cannot link to a 2.0 tab (protocol 2), so `previous` is the 2.0 line's branch (desk.compat-previous)
	// until v2.0.0 is tagged; BATTERY_PREVIOUS_RELEASE still wins
	const previous = process.env.BATTERY_PREVIOUS_RELEASE || b.desk?.['compat-previous'] || previousRelease(root);
	const dirRoot = process.env.COMPAT_BUILDS_DIR || path.join(process.env.MAC_DESK_CACHE || path.join(require('os').homedir(), '.cache', 'theprototype', 'mac-desk'), 'release');
	const dirOf = (/** @type {string} */ tag) => path.join(dirRoot, tag, 'build');
	const tags = compatTags(b, names, previous);
	const gone = tags.filter((t) => !fs.existsSync(path.join(dirOf(t), 'index.html')));
	if (gone.length)
		throw new Error(`--compat: FIXTURE MISSING old build(s) ${gone.map((t) => dirOf(t)).join(' ')}: build each with scripts/ci/mac-desk/built.sh <tree> <port> --release-only --release-tag <tag> -- true (or point COMPAT_BUILDS_DIR at this host's cache)`);
	const host = process.env.BATTERY_COMPAT_HOST || 'localhost';
	let port = Number(process.env.BATTERY_COMPAT_PORT || 7680);
	/** @type {Record<string, string>} */
	const urls = {};
	for (const tag of tags) {
		const p = port++;
		const kid = spawn('node', [path.join(root, 'scripts', 'serve-build.cjs'), '--port', String(p), '--dir', dirOf(tag)], { cwd: root, stdio: 'ignore', detached: true });
		process.on('exit', () => {
			try {
				process.kill(-(kid.pid || 0), 'SIGTERM');
			} catch {}
		});
		urls[tag] = `https://${host}:${p}/`;
		const until = Date.now() + 30000;
		while (!(await reachable(`https://localhost:${p}/`)) && Date.now() < until) await new Promise((r) => setTimeout(r, 300));
		console.log(`[battery] compat: ${tag} from ${dirOf(tag)} on ${urls[tag]}`);
	}
	compatServed = { urls, dirOf, previous };
}

/** the newest release before the tree: its last tag, or the one before when the tree IS a tag @param {string} root */
function previousRelease(root) {
	const git = (/** @type {string[]} */ a) => require('child_process').execFileSync('git', ['-C', root, ...a], { encoding: 'utf8' }).trim();
	try {
		const exact = (() => {
			try {
				return git(['describe', '--tags', '--exact-match', 'HEAD']);
			} catch {
				return '';
			}
		})();
		return git(['describe', '--tags', '--abbrev=0', exact ? 'HEAD^' : 'HEAD']);
	} catch {
		throw new Error('--compat: no git here to find the previous release; set BATTERY_PREVIOUS_RELEASE=vX.Y.Z');
	}
}

/**
 * The tiers one attempt runs in (mac-skip-is-red-sweep-2, claude:9 ruling 1 Dec): E2E_TIER for h.sectionNotRun, which
 * prints `SECTION NOT RUN` for a section of ANOTHER tier and goes red (rc 2) for a section of this one. BATTERY_TIER is
 * the pass (`built` under --built-only, `compat` under --compat, `production` for the post-deploy checks); `gpu` is a
 * desk.gpu suite on a GPU slot; `deck-local` is a desk.local suite on a Linux desk's own slot
 * (a home under /home, never a GitHub job; a Mac has none). Pure.
 * @param {DeskBattery} b @param {string} name @param {NodeJS.ProcessEnv} env @param {string} [home]
 * @returns {string[]}
 */
function runTiersOf(b, name, env, home = require('os').homedir()) {
	const out = (env.BATTERY_TIER || '').split(',').filter(Boolean);
	// S5 (claude:9 on #814): no pass tier = the dev-server pass, the tier of a section only a dev server can make
	if (!out.length) out.push('dev');
	if (b.desk?.gpu?.includes(name) && env.PW_GPU_ALL !== '0') out.push('gpu');
	if (b.desk?.local?.includes(name) && !env.E2E_PC && !env.E2E_REMOTE && !onGpuSlot(env) && !env.GITHUB_ACTIONS && /^\/home\//.test(home)) out.push('deck-local');
	return [...new Set(out)];
}

/**
 * One suite, the way battery.sh ran it: node in the tree, the caller's environment, the per-suite
 * cases the list names (desk.prod-host: APP_URL on the production hostname, which /etc/hosts maps
 * here; desk.peer-self: the self-hosted signaling box; desk.software: stays on software GL where
 * a slot gives other suites the GPU; MOD:x: the modules repo's runner, GPU ones with E2E_GPU=1).
 * @param {DeskBattery} b @param {string} name @param {string} root @param {string} logFile
 * @returns {Promise<Attempt>}
 */
function attempt(b, name, root, logFile) {
	const env = { ...process.env };
	let cmd = ['node', path.join(root, 'tests', 'e2e', `${name}.test.cjs`)];
	let cwd = root;
	let limit = 1500;
	if (name.startsWith('MOD:')) {
		const m = name.slice(4);
		cwd = process.env.MOD_REPO || process.env.MODULES_REPO || '';
		cmd = ['node', 'tests/run.cjs', m];
		if (b.desk?.gpu?.includes(name)) env.E2E_GPU = '1';
		else limit = 1200;
	} else if (b.desk?.['prod-host']?.includes(name)) env.APP_URL = (env.APP_URL || '').replace('localhost', 'theprototype.app');
	else if (b.desk?.['peer-self']?.includes(name)) env.PEER_CONFIG = env.PEER_CONFIG_SELF || '';
	if (b.desk?.software?.includes(name)) env.PW_GPU_ALL = '0';
	// the compat pass: the old builds it serves (COMPAT_SERVED, set by run --compat) on the env names desk.compat gives
	if (compatServed) Object.assign(env, compatEnv(evidenceFlags ? { ...b, desk: { ...b.desk, compat: evidencePlan(b).spec } } : b, name, compatServed.urls, compatServed.dirOf, compatServed.previous));
	if (evidenceFlags?.[name]) Object.assign(env, evidenceFlags[name]);
	// MOD:x U2 reads fakeXR.cjs from core: the tree under test is core (it was a fixed path, #771 table row 17)
	if (name.startsWith('MOD:')) env.CORE_DIR ||= root;
	// desk.built-serve: the suite serves build/ itself on APP_URL's port, so it gets a port of its own
	if (b.desk?.['built-serve']?.includes(name) && process.env.BATTERY_SERVE_PORT) env.APP_URL = servePortUrl(env.APP_URL || 'https://localhost/', process.env.BATTERY_SERVE_PORT);
	const tiers = runTiersOf(b, name, env);
	env.E2E_TIER = tiers.join(',');
	const fd = fs.openSync(logFile, 'w');
	const t0 = Date.now();
	return new Promise((resolve) => {
		const child = spawn(cmd[0], cmd.slice(1), { cwd: cwd || root, env, stdio: ['ignore', fd, fd], detached: true });
		running = child;
		let timedOut = false;
		const timer = setTimeout(() => {
			timedOut = true;
			try {
				process.kill(-(child.pid || 0), 'SIGKILL');
			} catch {}
		}, limit * 1000);
		const done = (/** @type {number|null} */ code) => {
			clearTimeout(timer);
			running = null;
			fs.closeSync(fd);
			if (timedOut) fs.appendFileSync(logFile, `\n[battery] TIMEOUT after ${limit}s\n`);
			const text = fs.readFileSync(logFile, 'utf8');
			const rc = timedOut ? null : code;
			const c = counts(text);
			const skip = skipOf(b, name, text, { rc, ...c });
			// the suite's own words beside the reason: inside the built-app pass `needs a built app` says nothing (builtSkipsRed)
			const said = skip ? skipSaid(text) : undefined;
			resolve({ rc, secs: Math.round((Date.now() - t0) / 1000), ...c, ...(tiers.length ? { tiers } : {}), fps: fingerprints(name, text, rc), ...(skip ? { skip } : {}), ...(said && said !== skip ? { skipSaid: said } : {}) });
		};
		child.on('exit', done);
		child.on('error', () => done(127));
	});
}

/** battery.sh's summary line, so the integrators' greps and `battery.cjs refresh --summary` still read it @param {string} name @param {Attempt} a */
function line(name, a) {
	return `${name} rc=${a.rc} pass~${a.pass} fail~${a.fail}${a.notRun?.length ? ` sections-not-run~${a.notRun.length}` : ''} ${a.secs}s :: ${a.skip ? `SKIP (${a.skip})` : a.last.slice(0, 140)}`;
}

/** APP_URL with its port replaced (desk.built-serve) @param {string} url @param {string} port */
function servePortUrl(url, port) {
	const u = new URL(url);
	u.port = port;
	return u.toString();
}

/** @param {string} root git describe of the tree, or BATTERY_COMMIT: a name to READ, never a key (identityOf) */
function commitOf(root) {
	// a snapshot (rsync of a checkout, no .git) says what it is through the environment
	if (process.env.BATTERY_COMMIT) return process.env.BATTERY_COMMIT;
	try {
		return require('child_process').execFileSync('git', ['-C', root, 'describe', '--tags', '--always', '--dirty'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
	} catch {
		return '?';
	}
}

/**
 * WHAT A RUN WAS A RUN OF (mac-built-app-4). `git describe` is a name, not a key: a dirty tree and a clean one
 * read the same without --dirty, a lightweight tag names two commits after a retag, and BATTERY_COMMIT is whatever
 * label the caller passed. So a run records the FULL sha of HEAD and a dirty flag beside it (and treeId, by its
 * caller), and `diff` / `baseline save` merge runs only when all three agree (oneTree).
 * Dirty = a tracked file of the tree's own differs from HEAD: the same files treeId hashes, so a change under
 * test-results/ (tracked, and removed in built.sh's clone) or a generated static file is not dirt. Untracked files
 * are not dirt either; treeId sees them. The sha is read only when <root> is a checkout of its own: a snapshot dir
 * inside some other repo must not borrow that repo's HEAD. A snapshot (no .git) names its sha in BATTERY_SHA (and
 * BATTERY_DIRTY=1 if it is not the commit's files); without one the run has no key and proves no skip.
 * @param {string} root @returns {{ commit: string, sha: string|null, dirty: boolean }}
 */
function identityOf(root) {
	const cp = require('child_process');
	const git = (/** @type {string[]} */ args) => cp.execFileSync('git', ['--no-optional-locks', '-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
	/** @type {string|null} */
	let sha = null;
	let dirty = false;
	let own = false;
	try {
		own = fs.realpathSync(git(['rev-parse', '--show-toplevel']).trim()) === fs.realpathSync(root);
	} catch {
		own = false;
	}
	if (own) {
		try {
			sha = git(['rev-parse', '--verify', 'HEAD']).trim();
			dirty = ownChanges(git(['status', '--porcelain=v1', '-z', '--untracked-files=no'])).length > 0;
		} catch {
			sha = null;
		}
	} else if (/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(process.env.BATTERY_SHA || '')) {
		sha = /** @type {string} */ (process.env.BATTERY_SHA);
		dirty = process.env.BATTERY_DIRTY === '1';
	}
	if (sha && !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(sha)) sha = null;
	let commit = process.env.BATTERY_COMMIT || '';
	if (!commit && own) {
		try {
			commit = git(['describe', '--tags', '--always']).trim() + (dirty ? '-dirty' : '');
		} catch {
			commit = '';
		}
	}
	return { commit: commit || '?', sha, dirty };
}

/** the paths of `git status --porcelain=v1 -z` that are the tree's own (what treeId hashes) @param {string} z */
function ownChanges(z) {
	const e = z.split('\0');
	/** @type {string[]} */
	const out = [];
	for (let i = 0; i < e.length; i++) {
		if (!e[i]) continue;
		const xy = e[i].slice(0, 2);
		const paths = [e[i].slice(3)];
		if (/[RC]/.test(xy)) paths.push(e[++i] || '');
		for (const p of paths) if (p && !GENERATED.has(p) && !p.split('/').some((s) => NOT_THE_TREE.has(s))) out.push(p);
	}
	return [...new Set(out)];
}

/** @param {object} row */
function logOutcome(row) {
	try {
		fs.mkdirSync(STATE, { recursive: true });
		fs.appendFileSync(path.join(STATE, 'outcomes.jsonl'), JSON.stringify(row) + '\n');
	} catch {}
}

/** @param {string[]} argv @param {string} flag */
function opt(argv, flag) {
	const i = argv.indexOf(flag);
	return i >= 0 ? argv[i + 1] : undefined;
}

/**
 * The suites a command line names: --only, --list, or the tier/whole battery (`split` takes a half of it), minus
 * the running host's skip list (unless --no-host-skip). `skipped` = the host-skip entries the selection held, in
 * the selection's order; `names` never holds one of them.
 * @param {DeskBattery} b @param {string[]} argv @param {((subset?: string[]) => string[])|null} split
 * @param {{ list?: Record<string, HostSkip[]>|null, platform?: string }} [host] the skip file and platform (default: read them)
 * @returns {{ names: string[], sel: any, skipped: HostSkip[], platform: string, leftBuilt: string[], leftCompat: string[] }}
 */
function pickSuites(b, argv, split, host = {}) {
	const platform = host.platform ?? hostPlatform();
	const entries = hostSkips(b, host.list !== undefined ? host.list : loadHostSkip(argv), platform);
	const { names: picked, sel } = pickAll(b, argv, split);
	const { names: all, leftBuilt, leftCompat = [] } = builtPick(b, argv, picked);
	if (argv.includes('--no-host-skip') || !entries.length) return { names: all, sel, skipped: [], platform, leftBuilt, leftCompat };
	const why = new Map(entries.map((e) => [e.suite, e]));
	return { names: all.filter((n) => !why.has(n)), sel, skipped: /** @type {HostSkip[]} */ (all.filter((n) => why.has(n)).map((n) => why.get(n))), platform, leftBuilt, leftCompat };
}

/**
 * THE BUILT-APP PASS (mac-built-app). `desk.built` (battery.json) names the suites that need the BUILT app
 * (scripts/serve-build.cjs: the export manifest, the build's chunks, its CSP, a release build beside it); on a dev
 * server they are red or only SKIP. A desk that serves one runs them apart from the dev-server workers:
 * `--no-built` leaves them out of this run (and says so: `built: N suites left to the built pass ...`), and
 * `--built-only` runs only them, with APP_URL on the built server, in a tree that has build/ and .svelte-kit/output
 * (scripts/ci/mac-desk/built.sh does both). Neither flag = --no-built (claude:9 ruling A on #771, 1 Dec): a desk run
 * never runs a desk.built suite on a dev server, where it could only skip or go red for the server's sake.
 * THE COMPAT PASS (mac-skip-is-red-sweep-2, ruling B): `desk.compat` maps a suite to the old builds it needs
 * ({ OLD_APP_URL: 'previous' | 'vX.Y.Z' }); `--compat` runs only those (compatPlan serves the builds and sets the env),
 * and every other run leaves them out and says so (`compat: N suites left to the compat pass ...`). Pure.
 * @param {DeskBattery} b @param {string[]} argv @param {string[]} names @returns {{ names: string[], leftBuilt: string[], leftCompat?: string[] }}
 */
function builtPick(b, argv, names) {
	const only = argv.includes('--built-only');
	const none = argv.includes('--no-built');
	const compat = argv.includes('--compat');
	if (only && none) throw new Error('--built-only and --no-built: one run is either the built-app pass or the rest, not both');
	if (compat && (only || none)) throw new Error('--compat and --built-only / --no-built: one run is one pass');
	// S2 (claude:9 on #814): the production proof is a pass of its own: only desk.production, against the live site, E2E_TIER=production
	const prod = argv.includes('--production');
	if (prod && (only || none || compat)) throw new Error('--production and --built-only / --no-built / --compat: one run is one pass');
	if (prod) return { names: names.filter((n) => (b.desk?.production ?? []).includes(n)), leftBuilt: [] };
	// S2: the evidence rows (desk.evidence), by hand at each minor int: `battery-desk.cjs evidence` = run --evidence
	const ev = argv.includes('--evidence');
	if (ev && (only || none || compat || prod)) throw new Error('--evidence and another pass flag: one run is one pass');
	if (ev) return { names: names.filter((n) => Object.hasOwn(b.desk?.evidence ?? {}, n)), leftBuilt: [] };
	const known = new Set(deskEntries(b).map(([n]) => n));
	// desk.built-serve (stale-deploy-swap) needs the build too, and serves it itself on a port of its own
	const built = new Set([...(b.desk?.built ?? []), ...(b.desk?.['built-serve'] ?? [])]);
	const old = new Set(Object.keys(b.desk?.compat ?? {}));
	const stale = [...built, ...old, ...(b.desk?.['built-also'] ?? [])].filter((n) => !known.has(n));
	if (stale.length) throw new Error(`battery.json desk.built / desk.built-serve / desk.built-also / desk.compat: not a desk suite, remove: ${stale.join(' ')}`);
	const both = [...built].filter((n) => old.has(n));
	if (both.length) throw new Error(`battery.json: ${both.join(' ')} in desk.built AND desk.compat: one pass each`);
	const serves = names.filter((n) => (b.desk?.['built-serve'] ?? []).includes(n));
	if (only && serves.length && !process.env.BATTERY_SERVE_PORT)
		throw new Error(`--built-only: ${serves.join(' ')} serves the build itself on APP_URL's port; set BATTERY_SERVE_PORT to a free port of its own (scripts/ci/mac-desk/built.sh sets <port>+2)`);
	if (only) return { names: names.filter((n) => built.has(n) || (b.desk?.['built-also'] ?? []).includes(n)), leftBuilt: [] };
	if (compat) return { names: names.filter((n) => old.has(n)), leftBuilt: [] };
	// desk['built-also'] / desk.compat[x].also: only a section needs the build or the old build, so the suite runs in the
	// dev pass too (its section prints SECTION NOT RUN there and runs in the pass of its tier)
	const builtAlso = new Set(b.desk?.['built-also'] ?? []);
	const compatOnly = new Set([...old].filter((n) => !b.desk?.compat?.[n]?.also));
	const leftCompat = names.filter((n) => old.has(n));
	return { names: names.filter((n) => !built.has(n) && !compatOnly.has(n)), leftBuilt: names.filter((n) => built.has(n) || builtAlso.has(n)), ...(leftCompat.length ? { leftCompat } : {}) };
}

/**
 * Every section a run left to another tier (h.sectionNotRun), from the attempt that settled each suite: the battery
 * record's `sections not run: N` and the input of `sections` (every section ran in at least one tier). Pure.
 * @param {DeskResult[]} results @returns {{ suite: string, what: string, tier: string }[]}
 */
function notRunOf(results) {
	return results.flatMap((r) => ((r.retry ?? r.first)?.notRun ?? []).map((x) => ({ suite: r.name, ...x })));
}

/**
 * THE INT'S GATE LINE (claude:9 ruling 1 Dec): every section a run left to another tier must have RUN in a run of
 * that tier: an attempt of the same suite whose tiers include it, that neither left the section again nor went red on
 * it (`FAIL SECTION NOT RUN ... this run IS <tier>`). Pure: `runs` are the <name>.json records of every pass of the int.
 * @param {DeskRun[]} runs @returns {{ line: string, missing: { suite: string, what: string, tier: string }[] }}
 */
function sectionsRan(runs) {
	const attempts = runs.flatMap((r) => r.results.flatMap((x) => [x.first, x.retry].filter(Boolean).map((a) => ({ suite: x.name, a: /** @type {Attempt} */ (a) }))));
	const owed = new Map();
	for (const s of notRunOf(runs.flatMap((r) => r.results))) owed.set(`${s.suite}\t${s.tier}\t${s.what}`, s);
	const missing = [...owed.values()].filter((s) => !attempts.some(({ suite, a }) =>
		suite === s.suite && (a.tiers ?? []).includes(s.tier) && a.rc !== null && ![...(a.notRun ?? []), ...(a.notRunRed ?? [])].some((x) => x.what === s.what)));
	const line = missing.length
		? `sections: ${missing.length} of ${owed.size} did NOT run in any tier: ${missing.map((s) => `${s.suite}: ${s.what} (runs in ${s.tier})`).join('; ')}`
		: `sections: every section ran in at least one tier (${owed.size} left to another tier, each ran there)`;
	return { line, missing };
}

/** the pass a run is (S1 closing gate): `built` (--built-only), `compat` (--compat), `production` (--production), else `dev` @param {string[]} argv */
function passOf(argv) {
	return argv.includes('--built-only') ? 'built' : argv.includes('--compat') ? 'compat' : argv.includes('--production') ? 'production' : argv.includes('--evidence') ? 'evidence' : 'dev';
}

/**
 * THE CLOSING GATE (claude:9 S1 on #814, 2 Dec): a not-run section is rc 0 + `sections not run: N` in a pass that is
 * not its tier, which is only acceptable because THIS gate always runs: every `run` / `queue` summary computes it over
 * the release's runs (every record of the same commit in its --out dir) and BATTERY-DONE carries its line.
 *  - every owed section ran in a run of its tier: `sections: all ran in a tier` (green);
 *  - a section is owed to a pass that has not run into this --out yet (built / compat that a record left to it, or the
 *    production proof after deploy): `sections: OPEN ...`, not red here; the closing pass (the one that pays it) is;
 *  - a section owed to a tier no pending pass pays (gpu, deck-local, or a built / compat / production pass that ran
 *    and did not run it): RED, the pass exits 1. A suite line `ALL PASS; sections not run: N` is never quoted as green
 *    without this line. Pure.
 * @param {DeskRun[]} runs @returns {{ line: string, red: boolean, open: boolean }}
 */
function sectionsGate(runs) {
	const { missing } = sectionsRan(runs);
	const owed = notRunOf(runs.flatMap((r) => r.results)).length;
	if (!missing.length) return { line: `sections: all ran in a tier (${owed} left to another tier, each ran there; ${runs.length} run(s))`, red: false, open: false };
	const passes = new Set(runs.map((r) => r.pass ?? 'dev'));
	const due = new Set(['production']);
	for (const r of runs) {
		if (r.builtLeft?.length) due.add('built');
		if (r.compatLeft?.length) due.add('compat');
	}
	const pending = [...due].filter((t) => !passes.has(t));
	const waits = missing.filter((s) => pending.includes(s.tier));
	const reds = missing.filter((s) => !pending.includes(s.tier));
	const list = (/** @type {typeof missing} */ l) => l.map((s) => `${s.suite}: ${s.what} (runs in ${s.tier})`).join('; ');
	if (reds.length) return { line: `sections: RED, ${reds.length} ran in NO tier: ${list(reds)}${waits.length ? `; ${waits.length} more owed to the ${[...new Set(waits.map((s) => s.tier))].join(' / ')} pass` : ''}`, red: true, open: false };
	return { line: `sections: OPEN, ${waits.length} owed to the ${[...new Set(waits.map((s) => s.tier))].join(' / ')} pass, not run into this --out yet (the pass that pays them closes the gate): ${list(waits)}`, red: false, open: true };
}

/** the release's runs a summary's gate reads: every record in `out` of the same commit (and tree sha when both have one) @param {string} out @param {DeskRun} rec */
function gateRuns(out, rec) {
	const others = fs.existsSync(out) ? readRuns([out]).filter((r) => r.name !== rec.name && r.commit === rec.commit && (!r.sha || !rec.sha || r.sha === rec.sha)) : [];
	return [...others, rec];
}

/** the one line a run prints for the suites it leaves to the compat pass @param {string[]} names */
function compatLine(names) {
	return `compat: ${names.length} suites left to the compat pass (run --compat): ${names.join(' ')}`;
}

/** the one line a --no-built run and its summary print @param {string[]} names */
function builtLine(names) {
	return `built: ${names.length} suites left to the built-app pass${names.length ? ` (run --built-only): ${names.join(' ')}` : ''}`;
}

/** @param {DeskBattery} b @param {string[]} argv @param {((subset?: string[]) => string[])|null} split */
function pickAll(b, argv, split) {
	const only = opt(argv, '--only');
	const list = opt(argv, '--list');
	// --tier 1|2 --base <previous tag>: the tier's suites (battery-tiers), from git here or from a `tiers --save` file
	// (--selection: a snapshot or a pc slot has no .git); --half splits the tier the way it splits the battery
	const tier = opt(argv, '--tier');
	const selFile = opt(argv, '--selection');
	const sel = tier ? (selFile ? JSON.parse(fs.readFileSync(selFile, 'utf8')) : tiersOf(argv)) : null;
	const tierNames = sel ? /** @type {Pick[]} */ (tier === '2' ? sel.tier2 : sel.tier1).map((p) => p.name) : null;
	const names = only
		? only.split(',')
		: list
			? fs.readFileSync(list, 'utf8').split(/\s+/).filter(Boolean)
			: split
				? split(tierNames || undefined)
				: tierNames || deskEntries(b).map(([n]) => n);
	return { names, sel };
}

/**
 * --dry-run: what a run of this command line would run, and the host-skip line, on stdout; nothing is run or
 * written. @param {string} cmd @param {string[]} names @param {HostSkip[]} skipped @param {string} platform
 * @param {string[]} [leftBuilt] the built suites a --no-built run leaves to the built-app pass
 */
function dryRun(cmd, names, skipped, platform, leftBuilt = []) {
	console.log(`DRY-RUN ${cmd}: ${names.length} suites would run${names.length ? `: ${names.join(' ')}` : ''}`);
	for (const l of hostLines(platform, skipped, true)) console.log(l);
	for (const s of skipped) console.log(`    ${s.suite}: ${s.only ? `(only on ${s.only.join(', ')}) ` : ''}${s.why}`);
	if (leftBuilt.length) console.log(builtLine(leftBuilt));
	process.exit(0);
}

/** @param {string[]} argv */
async function run(argv) {
	const b = /** @type {DeskBattery} */ (load(opt(argv, '--battery')));
	const root = path.resolve(opt(argv, '--root') || ROOT);
	const of = Number(opt(argv, '--of') || 2);
	const h = opt(argv, '--half');
	const tier = opt(argv, '--tier');
	const { names, sel, skipped, platform, leftBuilt, leftCompat } = pickSuites(b, argv, h ? (subset) => half(b, h, of, subset) : null);
	if (argv.includes('--dry-run')) return dryRun('run', names, skipped, platform, leftBuilt);
	if (remoteOnlyHost() && !onGpuSlot() && names.some((n) => !b.desk?.['no-browser']?.includes(n))) {
		console.log(REFUSED);
		process.exit(97);
	}
	// the pass is the run's tier (h.sectionNotRun): a section of THIS tier that cannot run is red here, rc 2
	if (argv.includes('--built-only')) process.env.BATTERY_TIER = 'built';
	if (argv.includes('--production')) process.env.BATTERY_TIER = 'production';
	if (argv.includes('--compat')) await serveCompat(b, names, root);
	if (argv.includes('--evidence')) {
		const { spec, flags } = evidencePlan(b);
		await serveCompat({ ...b, desk: { ...b.desk, compat: spec } }, names, root);
		process.env.BATTERY_TIER = 'evidence';
		evidenceFlags = flags;
	}
	const name = opt(argv, '--name') || `${tier ? `t${tier}` : h ? 'half' : 'run'}${h ? h.toUpperCase() : ''}`;
	const out = path.resolve(opt(argv, '--out') || process.env.BATTERY_OUT || path.join(root, 'test-results', 'battery'));
	if (sel) {
		fs.mkdirSync(out, { recursive: true });
		fs.writeFileSync(path.join(out, `${name}.tiers.json`), JSON.stringify(sel, null, 1));
	}
	const retry = !argv.includes('--no-retry');
	const url = process.env.APP_URL || '';
	fs.mkdirSync(path.join(out, 'logs'), { recursive: true });
	// E2E_COVERAGE=1: every suite writes the app files it ran to <out>/coverage/<suite>.json (helpers.cjs), the input of `map build`
	if (process.env.E2E_COVERAGE === '1') process.env.E2E_COVERAGE_OUT ||= path.join(out, 'coverage');
	const sumFile = path.join(out, `${name}.txt`);
	const slot = process.env.E2E_SLOT_PC ? `pc:${process.env.E2E_SLOT_PC}` : process.env.E2E_SLOT_REMOTE ? 'remote' : process.env.E2E_SLOT ? 'local' : 'none';
	const { commit, sha, dirty } = identityOf(root);
	const tree = treeId(root);
	const desk = deskId(root);
	const started = new Date().toISOString();
	const t0 = Date.now();
	fs.writeFileSync(sumFile, `snapshot: ${commit} ${keyText(sha, dirty, tree, desk)} root=${root} url=${url} slot=${slot} suites=${names.length}\n`);
	const say = (/** @type {string} */ s) => {
		console.log(s);
		fs.appendFileSync(sumFile, s + '\n');
	};
	/** @type {Map<string, DeskResult>} */
	const results = new Map();
	for (const l of hostLines(platform, skipped)) say(l);
	if (leftBuilt.length) say(builtLine(leftBuilt));
	if (leftCompat.length) say(compatLine(leftCompat));
	// the dev server's first SSR + client graph is the slow load; one warm-up so the first suite does not pay it
	if (url) await reachable(url);
	for (const n of names) {
		if (!n.startsWith('MOD:') && !fs.existsSync(path.join(root, 'tests', 'e2e', `${n}.test.cjs`))) {
			const a = { rc: null, secs: 0, pass: 0, fail: 0, last: 'no such suite in this tree', fps: [] };
			results.set(n, { name: n, status: 'gone', first: a, fps: [] });
			say(`${n} rc=gone :: no such suite in this tree`);
			continue;
		}
		// a dead dev server turns every later suite red for the wrong reason: wait for it, say so
		if (url && !n.startsWith('MOD:') && !(await reachable(url))) say(`[battery] dev server unreachable before ${n}`);
		const a = await attempt(b, n, root, path.join(out, 'logs', `${n.replace(':', '-')}.log`));
		results.set(n, { name: n, status: statusOf(a), first: a, fps: a.fps });
		say(line(n, a));
		for (const f of a.fps) fs.appendFileSync(sumFile, `    ${f.split(' :: ')[1]}\n`);
	}
	const reds = [...results.values()].filter((r) => r.status === 'red');
	if (retry && reds.length) {
		say(`[battery] retry: ${reds.length} red suite(s) once more, at the end of the half`);
		for (const r of reds) {
			const a = await attempt(b, r.name, root, path.join(out, 'logs', `${r.name.replace(':', '-')}.retry.log`));
			r.retry = a;
			if (attemptOk(a)) {
				r.status = a.skip ? 'skip' : 'flaky';
				r.fps = [];
			} else {
				// a check red in BOTH runs is the real one; checks red once are the moment's
				const both = r.first.fps.filter((f) => a.fps.includes(f));
				r.fps = both.length ? both : a.fps;
			}
			say(`retry ${line(r.name, a)}${attemptOk(a) ? (a.skip ? ' -> SKIP' : ' -> FLAKY') : ''}`);
		}
	}
	const builtSkips = argv.includes('--built-only') ? builtSkipsRed(results.values()) : [];
	for (const r of results.values()) {
		logOutcome({ t: started, commit, slot, suite: r.name, status: r.status, first: r.first.fps, retry: r.retry?.fps });
	}
	// a host-skipped suite never ran: a row in <name>.json, none in the outcome log (it is no evidence of flakiness)
	for (const s of skipped) results.set(s.suite, hostSkipResult(s, platform));
	/** @type {DeskRun} */
	const rec = { name, root, commit, sha, dirty, tree, desk, slot, started, secs: Math.round((Date.now() - t0) / 1000), results: [...results.values()], ...(skipped.length ? { hostSkip: { platform, suites: skipped } } : {}), ...(leftBuilt.length ? { builtLeft: leftBuilt } : {}), ...(leftCompat.length ? { compatLeft: leftCompat } : {}), sectionsNotRun: notRunOf([...results.values()]).length, pass: passOf(argv) };
	fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(rec, null, 1));
	const all = [...results.values()];
	const n = (/** @type {string} */ s) => all.filter((r) => r.status === s).length;
	const redNames = all.filter((r) => r.status === 'red').map((r) => r.name);
	// a tier run says at once what is NEW against the base tag's baseline (tier 2 runs detached: this line is its report)
	const blFile = sel ? path.join(STATE, 'baselines', `${sel.base}.json`) : '';
	const fresh = blFile && fs.existsSync(blFile) ? classify(JSON.parse(fs.readFileSync(blFile, 'utf8')), [rec]).fresh.map((f) => f.name) : null;
	const vs = sel ? ` · tier ${tier} vs ${sel.base}: ${fresh ? `${fresh.length} NEW${fresh.length ? ` (${fresh.join(' ')})` : ''}` : 'no baseline saved here'}` : '';
	const nOnly = skipped.filter((s) => s.only).length;
	const hs = `${skipped.length - nOnly ? `, ${skipped.length - nOnly} host-skip` : ''}${nOnly ? `, ${nOnly} host-only` : ''}`;
	const skips = all.filter((r) => r.status === 'skip');
	const sk = skips.length ? `, ${skips.length} skip (${skips.map((r) => r.name).join(' ')})` : '';
	const snr = notRunOf(all).length;
	const gate = sectionsGate(gateRuns(out, rec));
	const summary = `BATTERY-DONE ${name} @${commit} ${slot}: ${all.length} suites, ${n('pass')} green, ${n('flaky')} flaky, ${redNames.length} red${redNames.length ? ` (${redNames.join(' ')})` : ''}, ${n('gone')} gone${hs}${sk}${snr ? `, sections not run: ${snr}` : ''}, ${Math.round(rec.secs / 60)} min${vs} -> ${path.join(out, name + '.json')} · ${gate.line}`;
	for (const l of hostLines(platform, skipped)) say(l);
	if (leftBuilt.length) say(builtLine(leftBuilt));
	if (leftCompat.length) say(compatLine(leftCompat));
	if (skips.length) say(skipLine(skips.map((r) => ({ name: r.name, why: skipWhy(r) }))));
	if (builtSkips.length) say(builtSkipLine(builtSkips.map((r) => ({ name: r.name, why: r.builtSkip || 'skipped' }))));
	say(gate.line);
	say(summary);
	fs.writeFileSync(path.join(out, `${name}.done`), summary + '\n');
	process.exit(redNames.length || gate.red ? 1 : 0);
}

// ---------------------------------------------------------------- the queue

/**
 * What the list says at any moment. No clock, no I/O: `queue` drives it, and the tests drive it directly.
 * A suite's worker lost mid-suite: back in the list, front first (it already waited its turn); lost twice it
 * counts as red, because a suite that takes its worker down every time must not take them all.
 * @param {string[]} names longest first
 * @param {Map<string, DeskResult>} [done] green results of an interrupted run
 * @param {boolean} [retry] a red gets its second attempt
 * @param {Set<string>} [here] suites only this machine's own workers may run (desk.local)
 */
/**
 * @param {string[]} names @param {Map<string, DeskResult>} [done] @param {boolean} [retry] @param {Set<string>} [here]
 * @param {{ of: (worker: string) => string, pinned: Set<string>, pinHost?: string }} [split] the split run (--split): which host each
 *   worker is on, and the suites only `pinHost` (default 'pc') may run. Without it nothing below changes.
 */
function makeQueue(names, done = new Map(), retry = true, here = new Set(), split) {
	const pinHost = split?.pinHost || 'pc';
	const hostOf = (/** @type {string} */ w) => (split ? split.of(w) : '');
	/** @param {string} n @param {string} w the worker may run it: a pinned suite only on the pinned host */
	const allowed = (n, w) => !split || !split.pinned.has(n) || hostOf(w) === pinHost;
	/** @type {Map<string, string>} the host a red's first attempt ran on: its retry runs there too, while that host has a worker */
	const firstHost = new Map();
	const todo = names.filter((n) => !done.has(n));
	const results = new Map(done);
	/** @type {Map<string, { name: string, kind: 'first'|'retry', since: number }>} */
	const busy = new Map();
	/** @type {Map<string, number>} */
	const lost = new Map();
	/** @type {string[]} reds waiting for their second attempt */
	const again = [];
	/** @type {Map<string, string>} */
	const firstOn = new Map();
	/** @type {Set<string>} */
	const alive = new Set();
	/** @type {Set<string>} workers on this machine's own slots */
	const ownWorkers = new Set();
	/** @param {string} name @param {string} worker */
	const take = (name, worker, /** @type {'first'|'retry'} */ kind, /** @type {number} */ now) => {
		busy.set(worker, { name, kind, since: now });
		return { name, kind };
	};
	return {
		results,
		busy,
		/** @param {string} w */ hello(w) {
			alive.add(w);
		},
		/** @param {string} worker @param {number} [now] @param {boolean} [own] on this machine's own slot @returns {{ name: string, kind: 'first'|'retry' } | { wait: true } | { done: true }} */
		claim(worker, now = 0, own = false) {
			alive.add(worker);
			if (own) ownWorkers.add(worker);
			const mine = (/** @type {string} */ n) => here.has(n) === own && allowed(n, worker);
			// a worker asking again has nothing running: what it held is not coming back
			if (busy.has(worker)) this.gone(worker);
			alive.add(worker);
			// split: the pinned host takes its pinned suites first (nobody else can), then helps with the rest
			const pinnedFirst = split && hostOf(worker) === pinHost ? todo.findIndex((n) => mine(n) && split.pinned.has(n)) : -1;
			const at = pinnedFirst >= 0 ? pinnedFirst : todo.findIndex(mine);
			if (at >= 0) return take(todo.splice(at, 1)[0], worker, 'first', now);
			// retries only once no first attempt is left to run, and on another worker than the first attempt's
			// while there is one: a red from one server or one slot should meet a different one.
			// split: on the SAME host as the first attempt while that host has a worker, so a red's flaky/red verdict
			// (and its A/B later) belongs to one machine
			const hostAlive = (/** @type {string} */ h) => [...alive].some((w) => hostOf(w) === h && ownWorkers.has(w) === own);
			const sameHost = (/** @type {string} */ n) => !split || !firstHost.has(n) || firstHost.get(n) === hostOf(worker) || !hostAlive(/** @type {string} */ (firstHost.get(n)));
			const others = [...alive].some((w) => w !== worker && ownWorkers.has(w) === own && (!split || hostOf(w) === hostOf(worker)));
			const i = again.findIndex((n) => mine(n) && sameHost(n) && (!others || firstOn.get(n) !== worker));
			if (i >= 0) return take(again.splice(i, 1)[0], worker, 'retry', now);
			// nothing left that this worker may run: it gives its slot back, whatever the other kind still has to do
			return !todo.some(mine) && !again.some((n) => mine(n) && sameHost(n)) && ![...busy.values()].some((v) => mine(v.name)) ? { done: true } : { wait: true };
		},
		/** @param {string} worker @param {string} name @param {'first'|'retry'} kind @param {Attempt} a */
		report(worker, name, kind, a) {
			if (busy.get(worker)?.name === name) busy.delete(worker);
			const had = results.get(name);
			if (kind === 'first') {
				if (had) return null; // a late answer for a suite already run elsewhere
				/** @type {DeskResult} */
				const r = { name, status: statusOf(a), first: a, fps: a.fps, ...(split ? { host: hostOf(worker) } : {}) };
				results.set(name, r);
				if (r.status === 'red' && retry) {
					firstOn.set(name, worker);
					if (split) firstHost.set(name, hostOf(worker));
					again.push(name);
				}
				return r;
			}
			if (!had || had.retry) return null;
			had.retry = a;
			if (split) had.retryHost = hostOf(worker);
			if (attemptOk(a)) {
				had.status = a.skip ? 'skip' : 'flaky';
				had.fps = [];
			} else {
				const both = had.first.fps.filter((f) => a.fps.includes(f));
				had.fps = both.length ? both : a.fps;
			}
			return had;
		},
		/** a worker is gone: what it held goes back @param {string} worker */
		gone(worker) {
			alive.delete(worker);
			const b = busy.get(worker);
			if (!b) return null;
			busy.delete(worker);
			const times = (lost.get(b.name) || 0) + 1;
			lost.set(b.name, times);
			if (times >= 2) {
				const a = { rc: null, secs: 0, pass: 0, fail: 0, last: 'its worker was lost twice', fps: [`${b.name} :: worker lost`] };
				if (b.kind === 'retry') this.report(worker, b.name, 'retry', a);
				else {
					// not run a third time, not even as a retry
					results.delete(b.name);
					results.set(b.name, { name: b.name, status: 'red', first: a, fps: a.fps });
				}
				return { name: b.name, requeued: false };
			}
			if (b.kind === 'first') todo.unshift(b.name);
			else again.unshift(b.name);
			return { name: b.name, requeued: true };
		},
		/** every suite is settled @returns {boolean} */
		finished() {
			return !todo.length && !again.length && !busy.size;
		},
		left() {
			return todo.length + again.length + busy.size;
		}
	};
}

/** names longest first, by the times in the list; an unknown suite counts as a long one @param {DeskBattery} b @param {string[]} names */
function longestFirst(b, names) {
	/** @type {Record<string, number>} */
	const secs = Object.fromEntries(deskEntries(b));
	return [...names].sort((x, y) => (secs[y] ?? 300) - (secs[x] ?? 300) || (x < y ? -1 : 1));
}

// what is not the tree's own: installs, builds, outputs, this tool's markers. .git is not there in a snapshot or a mirror.
// .mac-built-from: built.sh's marker in its build clone, the one file a fresh clone has that its tree does not
const NOT_THE_TREE = new Set(['node_modules', '.git', '.svelte-kit', 'build', 'test-results', 'coverage', '.vite', '.muxtopus-mirror', '.snap', '.mac-built-from']);

// written by the dev server's own start, so a tree that has served differs from one that has not
// (.txt too: vite.config.ts writes all three, .gitignore lists all three; mac-built-app-4 measured a served tree and its
// build clone differing only by it, so every dev-queue + built-pass diff refused)
const GENERATED = new Set(['static/version.json', 'static/third-party-notices.html', 'static/third-party-notices.json', 'static/third-party-notices.txt']);

// DESK SETUP (mac-built-app-5): the per-machine files every desk makes for itself, untracked: `.env` and the dev
// certs (certs/localhost.*; certs/req.cnf is tracked, so it stays code). They are not the code a run proves, so they
// are out of treeId (the code key: full sha + a clean tracked tree) and hashed apart as the run's `desk` (deskId).
// Two runs that differ only in desk MERGE, with one NOTE line: a Deck run may prove a Mac skip of the same sha.
const isDeskFile = (/** @type {string} */ r) => r === '.env' || /^certs\/localhost\.[^/]+$/.test(r);

/** A hash of a tree's files, the same in a checkout, a snapshot and a mirror of either. Desk setup is not in it. @param {string} root */
function treeId(root) {
	return walkHash(root, (r) => !isDeskFile(r));
}

/** A hash of a tree's desk setup (.env, certs/localhost.*), `none` when it has none. @param {string} root */
function deskId(root) {
	let any = false;
	const id = walkHash(root, (r) => isDeskFile(r) && (any = true));
	return any ? id : 'none';
}

/** what built.sh rebuilds on: the code AND the desk (.env is read into the build) @param {string} root */
function buildId(root) {
	return `${treeId(root)}-${deskId(root)}`;
}

/** @param {string} root @param {(rel: string) => boolean} keep */
function walkHash(root, keep) {
	const hash = require('crypto').createHash('sha256');
	/** @param {string} dir @param {string} rel */
	const walk = (dir, rel) => {
		for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((x, y) => (x.name < y.name ? -1 : 1))) {
			if (NOT_THE_TREE.has(e.name)) continue;
			const r = rel ? `${rel}/${e.name}` : e.name;
			const full = path.join(dir, e.name);
			if (GENERATED.has(r)) continue;
			if (e.isDirectory()) walk(full, r);
			else if (e.isFile() && keep(r)) hash.update(r + '\0').update(fs.readFileSync(full)).update('\0');
		}
	};
	walk(root, '');
	return hash.digest('hex').slice(0, 16);
}

/** A worker's own copy of the tree: hard links (no disk, under a minute), minus outputs and vite's cache.
 * tests/fixtures is COPIED: suites write committed files there (sprite2d-flat) and a hard link would change it for every worker. @param {string} from @param {string} to */
function linkTree(from, to) {
	fs.rmSync(to, { recursive: true, force: true });
	const written = path.join(from, 'tests', 'fixtures') + path.sep;
	/** @param {string} a @param {string} b @param {boolean} top */
	const walk = (a, b, top) => {
		fs.mkdirSync(b, { recursive: true });
		for (const e of fs.readdirSync(a, { withFileTypes: true })) {
			if ((top && ['.svelte-kit', 'test-results', '.git'].includes(e.name)) || e.name === '.vite') continue;
			const x = path.join(a, e.name);
			const y = path.join(b, e.name);
			if (e.isDirectory()) walk(x, y, false);
			else if (e.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(x), y);
			else if (e.isFile()) x.startsWith(written) ? fs.copyFileSync(x, y) : fs.linkSync(x, y);
		}
	};
	walk(from, to, true);
}

/** The finished, green part of an interrupted run on this tree (and desk setup: a changed .env is another run). @param {string} file @param {string} tree @param {string} [desk] @returns {{ green: Map<string, DeskResult>, other: string|null }} */
function resumeFrom(file, tree, desk) {
	/** @type {Map<string, DeskResult>} */
	const all = new Map();
	const rows = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
	let other = null;
	for (const l of rows) {
		let r;
		try {
			r = JSON.parse(l);
		} catch {
			continue; // the line the interruption cut short
		}
		if (r.tree !== tree || (desk !== undefined && r.desk !== desk)) {
			other = r.tree === tree ? `${r.tree}, desk ${r.desk || 'unrecorded'}` : r.tree;
			continue;
		}
		if (r.kind === 'first') all.set(r.name, { name: r.name, status: statusOf(r.attempt), first: r.attempt, fps: r.attempt.fps });
		else {
			const had = all.get(r.name);
			if (had) {
				had.retry = r.attempt;
				if (attemptOk(r.attempt)) {
					had.status = 'flaky';
					had.fps = [];
				}
			}
		}
	}
	return { green: new Map([...all].filter(([, r]) => r.status === 'pass' || r.status === 'flaky')), other };
}

/** the address the workers reach this machine on (BATTERY_QUEUE_HOST beats it) */
function ownAddress() {
	if (process.env.BATTERY_QUEUE_HOST) return process.env.BATTERY_QUEUE_HOST;
	for (const list of Object.values(os.networkInterfaces())) for (const i of list || []) if (i.family === 'IPv4' && !i.internal && !/^(172\.1[6-9]|172\.2\d|172\.3[01])\./.test(i.address)) return i.address;
	return '127.0.0.1';
}

const DEFAULT_SLOT = 'e2e-slot --pc-first 1800 --wait 36000 --dev {dir} {port} --';
const DEFAULT_LOCAL_SLOT = 'e2e-slot --local --wait 36000 --dev {dir} {port} --';
const RESPAWNS = 3;
const RESPAWN_S = Number(process.env.BATTERY_QUEUE_RESPAWN_S || 30);
const LEASE_MS = 1700 * 1000; // past the longest suite limit: a worker this quiet is not coming back

/**
 * Which slot each worker of a queue run books. Pure. On a remote-only host (battery-host.cjs) every browser worker
 * queues for a GPU slot and a worker on this host's own slot exists only for desk.local suites with no browser.
 * @param {DeskBattery} b @param {string[]} names @param {string[]} argv @param {NodeJS.ProcessEnv} [env] @param {string} [release]
 */
function slotPlan(b, names, argv, env = process.env, release) {
	const remoteOnly = remoteOnlyHost(env, release);
	const asked = opt(argv, '--slot') ?? env.BATTERY_SLOT_CMD ?? DEFAULT_SLOT;
	const slotCmd = remoteOnly ? remoteOnlyPrefix(asked) : asked;
	const noBrowser = b.desk?.['no-browser'] ?? [];
	const ownSuites = new Set(names.filter((n) => b.desk?.local?.includes(n) && (!remoteOnly || noBrowser.includes(n))));
	const wanted = Number(opt(argv, '--local-workers') ?? (ownSuites.size ? 1 : 0));
	const ownWorkers = !slotCmd.trim() || (remoteOnly && !ownSuites.size) ? 0 : wanted;
	const ownSlot = opt(argv, '--local-slot') ?? env.BATTERY_LOCAL_SLOT_CMD ?? DEFAULT_LOCAL_SLOT;
	return { remoteOnly, slotCmd, ownSuites, ownWorkers, ownSlot, dropped: ownWorkers ? 0 : remoteOnly ? wanted : 0 };
}

/** one line per worker: what it books @param {ReturnType<typeof slotPlan>} p @param {number} nWorkers @param {number} firstPort */
function slotLines(p, nWorkers, firstPort) {
	const lines = [`slots: ${p.remoteOnly ? 'remote-only host: browser workers wait for a remote or pc slot, never a local one' : 'any slot'}`];
	for (let i = 1; i <= nWorkers + p.ownWorkers; i++) {
		const own = i > nWorkers;
		const cmd = (own ? p.ownSlot : p.slotCmd).replace('{dir}', `<tree w${i}>`).replace('{port}', String(firstPort + i - 1));
		const books = own ? (p.remoteOnly ? 'local (desk.no-browser suites)' : 'local (desk.local suites)') : p.remoteOnly ? 'remote or pc' : /(^|\s)--(local|exclusive)(\s|$)/.test(cmd) ? 'local' : !cmd ? 'none' : 'any';
		lines.push(`  w${i} books ${books}: ${cmd || '(no booking)'}`);
	}
	return lines;
}

// ---------------------------------------------------------------- the split run (--split pc,mac)
//
// SPLIT (battery-split, owner 2026-12-20). `queue --split pc,mac` runs ONE queue on this machine (the pc host: its
// workers book the slots they always did) and adds --mac-workers N workers on a Mac. The Mac workers run in a Mac
// tree of the same commit, mirrored there with scripts/ci/mac-desk/split-sync.sh before the first worker starts, with
// the environment of this run (paths rewritten to the Mac's mirror of them) and mac-desk's env and preload over it.
// Each reaches this queue through an ssh reverse tunnel, so nothing on the Mac listens on the network.
// Every suite in splitPins() runs on the pc host only; the rest go to whichever worker asks first, and pc workers take
// their pinned suites first. A red's retry runs on the host of its first attempt (while that host has a worker), and
// each result row carries `host`, so a red's A/B runs on the machine that ran it (`battery-desk hosts <out>/<name>.json`).
// One <name>.json/.txt/.done as always. Without --split nothing here runs and the queue is what it was.
// The Mac is named by local config, never by the repo: BATTERY_SPLIT_MAC_HOST (an ssh host alias, required),
// BATTERY_SPLIT_MAC_DIR (the mirror, relative to the Mac's HOME; default .cache/theprototype-split),
// BATTERY_SPLIT_MAC_WORKERS (default 6; --mac-workers wins), BATTERY_SPLIT_MAC_PORT (first dev-server port there, default 7600;
// worker k's tunnel is that port + 50 + k).

/** what pins a suite to the pc host, by name or by its file (pure apart from reading the suite files) */
const SPLIT_WEBGPU = /navigator\.gpu|requestAdapter|webgpu/i;
const SPLIT_PERF_NAME = /(^|[-_])(perf|budget|\d*fps|pace|frame-?time|draw-?calls)([-_]|$)/i;
const SPLIT_PERF_SRC = /perf[-_ ]?budget|budgetMs|PERF_BUDGET|perfBudget/;

/**
 * The suites a split run keeps on the pc host (its GPU), each with why. CONSERVATIVE: a suite goes to the Mac only
 * when nothing below holds for it.
 *  - gpu: battery.json desk.gpu (needs a real GPU); local: desk.local (this machine's own GPU, a measured frame rate)
 *  - webgpu: its file names WebGPU (Metal's WebGPU is not the pc host's D3D12 one)
 *  - perf: a perf budget, a frame rate or a pace by name or in its file (timings on a Mac running burst lanes are not the release's)
 *  - visual: not renderer-neutral (battery.json rendererNeutral, gpu-neutral-suites.cjs): it reads pixels, which differ by GPU
 *  - host-skip:darwin: battery-host-skip.json says a Mac cannot run it
 * @param {DeskBattery} b @param {string[]} names @param {string} root @param {Record<string, any>|null} [hostSkipList]
 * @returns {Map<string, string[]>}
 */
function splitPins(b, names, root, hostSkipList = null) {
	const darwin = new Set(hostSkips(b, hostSkipList, 'darwin').filter((e) => !e.only).map((e) => e.suite));
	const neutral = /** @type {Record<string, boolean>} */ (/** @type {any} */ (b).rendererNeutral || {});
	/** @type {Map<string, string[]>} */
	const pins = new Map();
	for (const n of names) {
		const why = [];
		if (b.desk?.gpu?.includes(n)) why.push('gpu');
		if (b.desk?.local?.includes(n)) why.push('local');
		let src = '';
		if (!n.startsWith('MOD:')) {
			try {
				src = fs.readFileSync(path.join(root, 'tests', 'e2e', `${n}.test.cjs`), 'utf8');
			} catch {}
		}
		if (SPLIT_WEBGPU.test(src)) why.push('webgpu');
		if (SPLIT_PERF_NAME.test(n) || SPLIT_PERF_SRC.test(src)) why.push('perf');
		if (!neutral[n]) why.push('visual');
		if (darwin.has(n)) why.push('host-skip:darwin');
		if (why.length) pins.set(n, why);
	}
	return pins;
}

/**
 * The split settings, or null without --split. Throws on a split it cannot run (only `pc,mac` exists, the Mac host unset).
 * @param {string[]} argv @param {NodeJS.ProcessEnv} [env]
 */
function splitPlan(argv, env = process.env) {
	const asked = opt(argv, '--split') ?? env.BATTERY_SPLIT;
	if (!asked) return null;
	if (asked.split(',').map((s) => s.trim()).sort().join(',') !== 'mac,pc') throw new Error(`--split ${asked}: the one split is pc,mac`);
	const host = env.BATTERY_SPLIT_MAC_HOST || '';
	if (!host) throw new Error('--split pc,mac needs BATTERY_SPLIT_MAC_HOST (the ssh host alias of the Mac, from local config)');
	const workers = Number(opt(argv, '--mac-workers') ?? env.BATTERY_SPLIT_MAC_WORKERS ?? 6);
	if (!Number.isInteger(workers) || workers < 1) throw new Error(`--mac-workers ${workers}: a whole number from 1`);
	const dir = env.BATTERY_SPLIT_MAC_DIR || '.cache/theprototype-split';
	if (path.isAbsolute(dir) || dir.split('/').includes('..')) throw new Error('BATTERY_SPLIT_MAC_DIR is relative to the Mac\'s HOME, without ..');
	return { host, workers, dir, port: Number(env.BATTERY_SPLIT_MAC_PORT || 7600), sync: !argv.includes('--no-split-sync') };
}

/** per-host counts of a split run's results @param {DeskResult[]} results */
function splitCounts(results) {
	/** @type {Record<string, { suites: number, red: number, flaky: number, secs: number }>} */
	const by = {};
	for (const r of results) {
		if (!r.host) continue;
		const h = (by[r.host] ||= { suites: 0, red: 0, flaky: 0, secs: 0 });
		h.suites++;
		if (r.status === 'red') h.red++;
		if (r.status === 'flaky') h.flaky++;
		h.secs += (r.first?.secs || 0) + (r.retry?.secs || 0);
	}
	return by;
}

/** `hosts <run.json>...`: every red and flaky row with the host that ran it, for the A/B on that machine @param {string[]} argv */
function hostsCmd(argv) {
	const want = opt(argv, '--host');
	const files = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--host');
	for (const f of files) {
		/** @type {DeskRun} */
		const run = JSON.parse(fs.readFileSync(f, 'utf8'));
		for (const r of run.results) {
			if (r.status !== 'red' && r.status !== 'flaky') continue;
			const h = r.host || 'pc';
			if (want && h !== want) continue;
			console.log(`${r.name}\t${h}\t${r.status}${r.retryHost && r.retryHost !== h ? `\tretry on ${r.retryHost}` : ''}`);
		}
	}
}

/** @param {string[]} argv */
async function queueCmd(argv) {
	const b = /** @type {DeskBattery} */ (load(opt(argv, '--battery')));
	const root = path.resolve(opt(argv, '--root') || ROOT);
	const nWorkers = Number(opt(argv, '--workers') || 2);
	const firstPort = Number(opt(argv, '--port') || 5600);
	const tier = opt(argv, '--tier');
	if (argv.includes('--compat')) throw new Error('--compat is a run, not a queue: the old builds it serves answer on this machine only (run --compat)');
	if (argv.includes('--built-only')) process.env.BATTERY_TIER = 'built';
	if (argv.includes('--production')) throw new Error('--production is a run, not a queue: a handful of suites against the live site (run --production)');
	const { names: picked, sel, skipped, platform, leftBuilt, leftCompat } = pickSuites(b, argv, null);
	const plan = slotPlan(b, picked, argv);
	const { remoteOnly, slotCmd, ownSuites, ownWorkers, ownSlot } = plan;
	const split = splitPlan(argv);
	const pins = split ? splitPins(b, picked, root, loadHostSkip(argv)) : new Map();
	if (argv.includes('--dry-run')) {
		for (const l of slotLines(plan, nWorkers, firstPort)) console.log(l);
		if (split) {
			const secs = Object.fromEntries(deskEntries(b));
			const sum = (/** @type {string[]} */ l) => Math.round(l.reduce((t, n) => t + (secs[n] ?? 300), 0) / 60);
			const free = picked.filter((n) => !pins.has(n));
			console.log(`split pc,mac: ${split.workers} mac worker(s) on ${split.host}:${split.port}.. (tree ~/${split.dir}/<name>/tree); pc only: ${pins.size} suites (~${sum([...pins.keys()])} suite-min), either host: ${free.length} (~${sum(free)} suite-min)`);
			/** @type {Record<string, number>} */
			const by = {};
			for (const w of pins.values()) for (const k of w) by[k] = (by[k] || 0) + 1;
			console.log(`  pinned to pc by: ${Object.entries(by).map(([k, v]) => `${k} ${v}`).join(', ')}`);
			if (argv.includes('--list-pins')) for (const [n, w] of pins) console.log(`  pc-only ${n}: ${w.join(',')}`);
		}
		return dryRun('queue', longestFirst(b, picked), skipped, platform, leftBuilt);
	}
	const name = opt(argv, '--name') || (tier ? `t${tier}` : 'queue');
	const out = path.resolve(opt(argv, '--out') || process.env.BATTERY_OUT || path.join(root, 'test-results', 'battery'));
	fs.mkdirSync(path.join(out, 'logs'), { recursive: true });
	if (sel) fs.writeFileSync(path.join(out, `${name}.tiers.json`), JSON.stringify(sel, null, 1));
	const retry = !argv.includes('--no-retry');
	// a suite's coverage file is written where the suite runs, which here is another tree and maybe another machine
	if (process.env.E2E_COVERAGE === '1') throw new Error('E2E_COVERAGE=1 needs `run`: a queue run cannot collect the files');
	// by run name: two runs of one tree must not share (or remove) each other's worker trees
	const workerTree = (/** @type {number} */ i) => `${root}-${name}-w${i}`;
	const tree = treeId(root);
	const desk = deskId(root);
	const journal = path.join(out, `${name}.journal.jsonl`);
	const sumFile = path.join(out, `${name}.txt`);
	const { commit, sha, dirty } = identityOf(root);
	const started = new Date().toISOString();
	const t0 = Date.now();
	const resuming = argv.includes('--resume');
	const { green, other } = resuming ? resumeFrom(journal, tree, desk) : { green: new Map(), other: null };
	if (!resuming) fs.writeFileSync(journal, '');
	fs.writeFileSync(sumFile, `snapshot: ${commit} ${keyText(sha, dirty, tree, desk)} root=${root} slot=queue workers=${nWorkers} suites=${picked.length}\n`, { flag: resuming ? 'a' : 'w' });
	const say = (/** @type {string} */ s) => {
		console.log(s);
		fs.appendFileSync(sumFile, s + '\n');
	};
	if (other) say(`[battery] the journal also holds a run of another tree (${other}): not skipping its suites`);
	if (resuming) say(`[battery] resume: ${green.size} suite(s) already green on tree ${tree}`);
	for (const l of hostLines(platform, skipped)) say(l);
	if (leftBuilt.length) say(builtLine(leftBuilt));
	if (leftCompat.length) say(compatLine(leftCompat));

	// suites with no file here settle at once, as `run` does
	const absent = picked.filter((n) => !n.startsWith('MOD:') && !fs.existsSync(path.join(root, 'tests', 'e2e', `${n}.test.cjs`)));
	for (const n of absent) {
		green.set(n, { name: n, status: 'gone', first: { rc: null, secs: 0, pass: 0, fail: 0, last: 'no such suite in this tree', fps: [] }, fps: [] });
		say(`${n} rc=gone :: no such suite in this tree`);
	}
	if (remoteOnly) say(`[battery] remote-only host: ${nWorkers} worker(s) wait for a remote or pc slot${plan.dropped ? `; ${plan.dropped} local worker(s) not started` : ''}`);
	const macBase = split ? `${split.dir}/${name}` : '';
	if (split && !/^[\w.-]+$/.test(name)) throw new Error(`--split: the run name '${name}' names a folder on the Mac: letters, digits, . _ - only`);
	if (split) {
		const pinFile = path.join(out, `${name}.split.json`);
		fs.writeFileSync(pinFile, JSON.stringify({ host: 'mac', workers: split.workers, pcOnly: Object.fromEntries(pins) }, null, 1));
		say(`[battery] split pc,mac: ${split.workers} mac worker(s); ${pins.size} of ${picked.length} suites pc only (${pinFile})`);
		if (split.sync) {
			say(`[battery] split: mirroring the tree and its inputs to the Mac (~/${macBase})`);
			const r = require('child_process').spawnSync('bash', [path.join(ROOT, 'scripts', 'ci', 'mac-desk', 'split-sync.sh'), root, split.host, macBase, commit], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
			fs.writeFileSync(path.join(out, `${name}.split-sync.log`), (r.stdout || '') + (r.stderr || ''));
			if (r.status !== 0) throw new Error(`split-sync.sh rc=${r.status}: see ${path.join(out, `${name}.split-sync.log`)} (the pc-only queue runs without --split)`);
		}
	}
	const macWorker = (/** @type {string} */ w) => /^m\d+$/.test(w);
	const q = makeQueue(longestFirst(b, picked), green, retry, ownWorkers ? ownSuites : new Set(), split ? { of: (w) => (macWorker(w) ? 'mac' : 'pc'), pinned: new Set(pins.keys()) } : undefined);
	const token = require('crypto').randomBytes(12).toString('hex');
	/** @type {Record<string, string>} worker -> what its slot is */
	const slots = {};
	/** @type {Record<string, {first?: string, retry?: string}>} which slot ran each suite's attempts (outcomes.jsonl) */
	const ranOn = {};
	/** @type {Map<string, number>} */
	const lastHeard = new Map();
	let stop = /** @type {(() => void) | null} */ (null);
	const ended = new Promise((/** @type {(v?: unknown) => void} */ resolve) => (stop = resolve));
	const settle = () => {
		if (q.finished()) stop?.();
	};
	const http = require('http');
	const server = http.createServer((req, res) => {
		/** @type {Buffer[]} */
		const chunks = [];
		req.on('data', (c) => chunks.push(c));
		req.on('end', () => {
			const send = (/** @type {unknown} */ o, code = 200) => {
				res.writeHead(code, { 'content-type': 'application/json' });
				res.end(JSON.stringify(o));
			};
			if (!(req.url || '').startsWith(`/${token}/`)) return send({ error: 'no' }, 403);
			let m;
			try {
				m = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
			} catch {
				return send({ error: 'bad json' }, 400);
			}
			const what = (req.url || '').slice(token.length + 2);
			lastHeard.set(m.worker, Date.now());
			if (what === 'hello') {
				q.hello(m.worker);
				slots[m.worker] = m.slot;
				say(`[battery] worker ${m.worker} on ${m.slot}${m.tree === tree ? '' : ` — ITS TREE DIFFERS (${m.tree}, this run is ${tree})`}`);
				return send({ tree });
			}
			if (what === 'claim') {
				const c = q.claim(m.worker, Date.now(), !!m.own);
				settle();
				return send(c);
			}
			if (what === 'report') {
				if (!picked.includes(m.name)) return send({ error: 'not on the list' }, 400);
				const kind = m.kind === 'retry' ? 'retry' : 'first';
				/** @type {Attempt} */
				const a = m.attempt;
				fs.writeFileSync(path.join(out, 'logs', `${m.name.replace(':', '-')}${kind === 'retry' ? '.retry' : ''}.log`), m.log || '');
				const r = q.report(m.worker, m.name, kind, a);
				if (r) {
					fs.appendFileSync(journal, JSON.stringify({ t: new Date().toISOString(), tree, desk, commit, name: m.name, kind, worker: m.worker, slot: slots[m.worker], attempt: a }) + '\n');
					(ranOn[m.name] ||= {})[kind] = slots[m.worker] || `worker-${m.worker}`;
					const on = split ? ` [${macWorker(m.worker) ? 'mac' : 'pc'}]` : '';
					if (kind === 'retry') say(`retry ${line(m.name, a)}${attemptOk(a) ? (a.skip ? ' -> SKIP' : ' -> FLAKY') : ''}${on}`);
					else {
						say(line(m.name, a) + on);
						for (const f of a.fps) fs.appendFileSync(sumFile, `    ${f.split(' :: ')[1]}\n`);
					}
				}
				settle();
				return send({ ok: true });
			}
			return send({ error: 'what' }, 404);
		});
	});
	server.requestTimeout = 0;
	await new Promise((resolve) => server.listen(Number(opt(argv, '--queue-port') || 0), '0.0.0.0', () => resolve(undefined)));
	const addr = /** @type {import('net').AddressInfo} */ (server.address());
	const base = `http://${ownAddress()}:${addr.port}/${token}`;

	/** @type {Map<number, import('child_process').ChildProcess>} */
	const kids = new Map();
	let finishing = false;
	let respawning = 0;
	/** @param {number} i @param {number} tries */
	const start = (i, tries) => {
		if (split && i > nWorkers + ownWorkers) return startMac(i - nWorkers - ownWorkers, i, tries);
		const dir = workerTree(i);
		const port = firstPort + i - 1;
		const worker = `w${i}`;
		const log = fs.openSync(path.join(out, `${name}.worker-${i}.log`), 'a');
		const own = i > nWorkers;
		const prefix = (own ? ownSlot : slotCmd).split(/\s+/).filter(Boolean).map((t) => t.replace('{dir}', dir).replace('{port}', String(port)));
		const cmd = [...prefix, 'node', path.join(dir, 'scripts', 'ci', 'battery-desk.cjs'), 'queue-worker', '--queue', base, '--id', worker, '--root', dir, ...(own ? ['--own'] : []), ...(remoteOnly && !own ? ['--remote-only'] : [])];
		/** @type {NodeJS.ProcessEnv} */
		const env = { ...process.env, APP_URL: (process.env.APP_URL || '').replace(/:\d+\//, `:${port}/`), BATTERY_COMMIT: commit };
		if (own) Object.assign(env, { E2E_PC: '', E2E_REMOTE: '' });
		// the queue knows desk.software, so it asks for the GPU on pc and remote slots (E2E_GPU_ALL=off in the caller's environment says no)
		else env.E2E_GPU_ALL = process.env.E2E_GPU_ALL || 'on';
		const kid = spawn(cmd[0], cmd.slice(1), { cwd: dir, env, stdio: ['ignore', log, log], detached: true });
		kids.set(i, kid);
		const gone = (/** @type {number|null} */ code) => {
			fs.closeSync(log);
			kids.delete(i);
			if (finishing) return;
			const back = q.gone(worker);
			if (back) say(`[battery] worker ${worker} gone (rc=${code}) while running ${back.name}: ${back.requeued ? 'back in the list' : 'lost twice, counted red'}`);
			settle();
			if (q.finished()) return;
			if (code === 0) {
				// told it was done: the other kind of worker still has suites, this one has none to run
				if (!kids.size && !respawning) stop?.();
				return;
			}
			if (tries < RESPAWNS) {
				say(`[battery] worker ${worker} ended rc=${code} with ${q.left()} suite(s) left: a new one in ${RESPAWN_S} s`);
				respawning++;
				setTimeout(() => {
					respawning--;
					if (!finishing) start(i, tries + 1);
				}, RESPAWN_S * 1000);
			} else {
				say(`[battery] worker ${worker} ended rc=${code}, ${RESPAWNS} times over: not starting it again`);
				if (!kids.size && !respawning) stop?.();
			}
		};
		kid.on('exit', gone);
		kid.on('error', () => gone(127));
	};
	/** a Mac worker: ssh with a reverse tunnel to this queue, split-worker.sh there (its stdin is its lifeline) @param {number} k @param {number} i @param {number} tries */
	const startMac = (k, i, tries) => {
		if (!split) return;
		const worker = `m${k}`;
		const tport = split.port + 50 + k;
		const log = fs.openSync(path.join(out, `${name}.worker-${worker}.log`), 'a');
		const cmd = ['ssh', '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=6', '-R', `127.0.0.1:${tport}:127.0.0.1:${addr.port}`, split.host, 'bash', `${macBase}/tree/scripts/ci/mac-desk/split-worker.sh`, macBase, worker, String(split.port + k - 1), `http://127.0.0.1:${tport}/${token}`, String(split.workers), commit];
		const kid = spawn(cmd[0], cmd.slice(1), { cwd: root, stdio: ['pipe', log, log], detached: true });
		kids.set(i, kid);
		const gone = (/** @type {number|null} */ code) => {
			fs.closeSync(log);
			kids.delete(i);
			if (finishing) return;
			const back = q.gone(worker);
			if (back) say(`[battery] worker ${worker} gone (rc=${code}) while running ${back.name}: ${back.requeued ? 'back in the list' : 'lost twice, counted red'}`);
			settle();
			if (q.finished()) return;
			if (code === 0) {
				if (!kids.size && !respawning) stop?.();
				return;
			}
			if (tries < RESPAWNS) {
				say(`[battery] worker ${worker} (mac) ended rc=${code} with ${q.left()} suite(s) left: a new one in ${RESPAWN_S} s`);
				respawning++;
				setTimeout(() => {
					respawning--;
					if (!finishing) startMac(k, i, tries + 1);
				}, RESPAWN_S * 1000);
			} else {
				say(`[battery] worker ${worker} (mac) ended rc=${code}, ${RESPAWNS} times over: the pc workers take its suites`);
				if (!kids.size && !respawning) stop?.();
			}
		};
		kid.on('exit', gone);
		kid.on('error', () => gone(127));
	};
	const lease = setInterval(() => {
		for (const [w, b2] of q.busy) {
			if (Date.now() - (lastHeard.get(w) || b2.since) > LEASE_MS) {
				const back = q.gone(w);
				if (back) say(`[battery] worker ${w} silent for ${LEASE_MS / 60000} min on ${back.name}: back in the list`);
				settle();
			}
		}
	}, 30000);
	const stopAll = () => {
		for (const k of kids.values()) {
			try {
				process.kill(-(k.pid || 0), 'SIGTERM');
			} catch {}
		}
	};
	for (const sig of /** @type {NodeJS.Signals[]} */ (['SIGINT', 'SIGTERM', 'SIGHUP'])) {
		process.on(sig, () => {
			finishing = true;
			stopAll();
			process.exit(130);
		});
	}
	if (!q.finished()) {
		for (let i = 1; i <= nWorkers + ownWorkers; i++) {
			linkTree(root, workerTree(i));
			start(i, 0);
		}
		if (split) for (let k = 1; k <= split.workers; k++) start(nWorkers + ownWorkers + k, 0);
		await ended;
	}
	finishing = true;
	clearInterval(lease);
	stopAll();
	server.close();
	// a pc slot copies its files back as it ends: the trees go only after that (not forever: a stuck ssh must not hold the summary)
	for (let i = 0; kids.size && i < 240; i++) await new Promise((res) => setTimeout(res, 500));

	const ran = longestFirst(b, picked).map((n) => q.results.get(n)).filter((r) => !!r);
	const complete = q.finished();
	const builtSkips = argv.includes('--built-only') ? builtSkipsRed(ran) : [];
	// 107b-int-2 (card 141.7958): each row names the slot (so the machine) that ran the attempt, not just 'queue'
	if (complete)
		for (const r of ran)
			logOutcome({ t: started, commit, slot: ranOn[r.name]?.first ?? 'queue', ...(ranOn[r.name]?.retry ? { retrySlot: ranOn[r.name].retry } : {}), host: require('os').hostname(), suite: r.name, status: r.status, first: r.first.fps, retry: r.retry?.fps });
	// a host-skipped suite never ran: a row in <name>.json, none in the outcome log
	const all = [...ran, ...skipped.map((s) => hostSkipResult(s, platform))];
	const slotList = [...new Set(Object.values(slots))].join(',') || '-';
	/** @type {DeskRun} */
	const rec = { name, root, commit, sha, dirty, tree, desk, slot: `queue:${slotList}`, started, secs: Math.round((Date.now() - t0) / 1000), results: all, ...(skipped.length ? { hostSkip: { platform, suites: skipped } } : {}), ...(leftBuilt.length ? { builtLeft: leftBuilt } : {}), ...(leftCompat.length ? { compatLeft: leftCompat } : {}), sectionsNotRun: notRunOf(all).length, pass: passOf(argv), ...(split ? { split: { hosts: Object.fromEntries(Object.entries(splitCounts(ran)).map(([h, c]) => [h, c.suites])), pinned: { pc: [...pins.keys()] } } } : {}) };
	if (!argv.includes('--keep-trees')) for (let i = 1; i <= nWorkers + ownWorkers; i++) fs.rmSync(workerTree(i), { recursive: true, force: true });
	// the Mac workers' trees: their own exit trap does not run when the tunnel's ssh is stopped under them (measured on the first split run)
	if (split && !argv.includes('--keep-trees')) require('child_process').spawnSync('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=20', split.host, `rm -rf ${macBase}/w-m*`], { stdio: 'ignore', timeout: 300000 });
	if (!complete) fs.writeFileSync(path.join(out, `${name}.partial`), JSON.stringify(rec, null, 1));
	else {
		fs.rmSync(path.join(out, `${name}.partial`), { force: true });
		fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(rec, null, 1));
	}
	const n = (/** @type {string} */ s) => all.filter((r) => r.status === s).length;
	const reds = all.filter((r) => r.status === 'red').map((r) => r.name);
	const blFile = sel ? path.join(STATE, 'baselines', `${sel.base}.json`) : '';
	const fresh = complete && blFile && fs.existsSync(blFile) ? classify(JSON.parse(fs.readFileSync(blFile, 'utf8')), [rec]).fresh.map((f) => f.name) : null;
	const vs = sel ? ` · tier ${tier} vs ${sel.base}: ${fresh ? `${fresh.length} NEW${fresh.length ? ` (${fresh.join(' ')})` : ''}` : 'no baseline saved here'}` : '';
	const head = complete ? 'BATTERY-DONE' : `BATTERY-INCOMPLETE (${q.left()} left; the same command with --resume goes on)`;
	const nOnly = skipped.filter((s) => s.only).length;
	const hs = `${skipped.length - nOnly ? `, ${skipped.length - nOnly} host-skip` : ''}${nOnly ? `, ${nOnly} host-only` : ''}`;
	const skips = all.filter((r) => r.status === 'skip');
	const sk = skips.length ? `, ${skips.length} skip (${skips.map((r) => r.name).join(' ')})` : '';
	const snr = rec.sectionsNotRun ?? 0;
	const gate = sectionsGate(gateRuns(out, rec));
	const sc = split ? splitCounts(ran) : {};
	const splitText = split ? ` · split: ${Object.entries(sc).map(([h, c]) => `${h} ${c.suites} (${c.red} red, ${c.flaky} flaky, ${Math.round(c.secs / 60)} suite-min)`).join(', ')}` : '';
	const summary = `${head} ${name} @${commit} queue x${nWorkers}${split ? `+${split.workers} mac` : ''} (${slotList}): ${all.length} suites, ${n('pass')} green, ${n('flaky')} flaky, ${reds.length} red${reds.length ? ` (${reds.join(' ')})` : ''}, ${n('gone')} gone${hs}${sk}${snr ? `, sections not run: ${snr}` : ''}, ${Math.round(rec.secs / 60)} min${vs} -> ${path.join(out, `${name}.${complete ? 'json' : 'partial'}`)}${splitText} · ${gate.line}`;
	for (const l of hostLines(platform, skipped)) say(l);
	if (leftBuilt.length) say(builtLine(leftBuilt));
	if (leftCompat.length) say(compatLine(leftCompat));
	if (skips.length) say(skipLine(skips.map((r) => ({ name: r.name, why: skipWhy(r) }))));
	if (builtSkips.length) say(builtSkipLine(builtSkips.map((r) => ({ name: r.name, why: r.builtSkip || 'skipped' }))));
	say(gate.line);
	say(summary);
	fs.writeFileSync(path.join(out, `${name}.done`), summary + '\n');
	process.exit(!complete ? 2 : reds.length || gate.red ? 1 : 0);
}

/** One worker, on its slot: asks for a suite, runs it, sends the result and the log back. @param {string[]} argv */
async function queueWorker(argv) {
	const b = /** @type {DeskBattery} */ (load(opt(argv, '--battery')));
	const base = opt(argv, '--queue') || '';
	const worker = opt(argv, '--id') || `w${process.pid}`;
	const own = argv.includes('--own');
	const root = path.resolve(opt(argv, '--root') || ROOT);
	const url = process.env.APP_URL || '';
	// the machine as well: a whole-run slot on another host reads as `local` from inside (its own slot lock there)
	const kind = process.env.E2E_SLOT_PC ? `pc:${process.env.E2E_SLOT_PC}` : process.env.E2E_SLOT_REMOTE ? 'remote' : process.env.E2E_SLOT ? 'local' : 'none';
	const slot = `${kind}@${os.hostname()}`;
	// the queue host's rule, asked again where the browser would start: a wrapper or an old e2e-slot may not keep it
	if (argv.includes('--remote-only') && !onGpuSlot()) {
		console.log(`${REFUSED} (worker ${worker} on ${slot})`);
		process.exit(97);
	}
	const logs = path.join(root, 'test-results', 'queue-worker');
	fs.mkdirSync(logs, { recursive: true });
	for (const sig of /** @type {NodeJS.Signals[]} */ (['SIGTERM', 'SIGINT', 'SIGHUP'])) {
		process.on(sig, () => {
			try {
				if (running) process.kill(-(running.pid || 0), 'SIGKILL');
			} catch {}
			process.exit(143);
		});
	}
	/** a POST that survives a blip of the network: the list is on another machine @param {string} what @param {object} body */
	const post = async (what, body) => {
		for (let i = 0; ; i++) {
			try {
				const r = await fetch(`${base}/${what}`, { method: 'POST', body: JSON.stringify({ worker, ...body }) });
				return await r.json();
			} catch (e) {
				if (i >= 40) throw e;
				await new Promise((res) => setTimeout(res, 15000));
			}
		}
	};
	await post('hello', { slot, tree: treeId(root) });
	if (url) await reachable(url); // the first SSR + client graph is the slow load: not on the first suite's clock
	for (;;) {
		// BEFORE asking: a dead server is this worker's trouble, and a suite it had claimed would be charged with it
		if (url && !(await reachable(url))) {
			console.error(`[battery] worker ${worker}: dev server unreachable`);
			process.exit(4);
		}
		const c = await post('claim', { own });
		if (c.done) process.exit(0);
		if (c.wait) {
			await new Promise((res) => setTimeout(res, 5000));
			continue;
		}
		const n = c.name;
		const logFile = path.join(logs, `${n.replace(':', '-')}${c.kind === 'retry' ? '.retry' : ''}.log`);
		const a = await attempt(b, n, root, logFile);
		await post('report', { name: n, kind: c.kind, attempt: a, log: fs.readFileSync(logFile, 'utf8') });
	}
}

// ---------------------------------------------------------------- baselines and the diff

/** @param {string[]} dirs @returns {DeskRun[]} */
function readRuns(dirs) {
	/** @type {DeskRun[]} */
	const runs = [];
	for (const d of dirs) {
		const st = fs.statSync(d);
		const files = st.isDirectory() ? fs.readdirSync(d).filter((f) => f.endsWith('.json')).map((f) => path.join(d, f)) : [d];
		for (const f of files) {
			const j = JSON.parse(fs.readFileSync(f, 'utf8'));
			if (Array.isArray(j.results) && j.started) runs.push(j);
		}
	}
	return runs;
}

/** the key in a summary's first line, and the desk beside it @param {string|null|undefined} sha @param {boolean|undefined} dirty @param {string|undefined} tree @param {string} [desk] */
function keyText(sha, dirty, tree, desk) {
	return `sha=${sha || 'none'}${dirty ? ' dirty' : ''} tree=${tree || 'none'}${desk ? ` desk=${desk}` : ''}`;
}

/** what runs are merged by: the full sha, dirty or not, and the tree (never the desk); null when the run recorded no sha or tree @param {DeskRun} r */
function runKey(r) {
	return r.sha && r.tree ? `${r.sha}${r.dirty ? '+dirty' : ''} ${r.tree}` : null;
}

/** @param {DeskRun} r */
function runLabel(r) {
	return `${r.name} @${r.commit || '?'} (${r.sha && r.tree ? `sha ${r.sha}${r.dirty ? ' DIRTY' : ''}, tree ${r.tree}` : 'no commit sha or tree recorded'})`;
}

/**
 * The runs `diff` and `baseline save` merge must be runs of ONE commit and ONE tree (mac-built-app-4): before, a skip
 * was "proved" by any run handed in, of any tree. Every run's key (runKey) must be the same, or it REFUSES (throws)
 * with a line naming the first run and the first that differs. A run with no key (no sha or tree: an older desk tool,
 * an import, a snapshot without BATTERY_SHA) beside a keyed one refuses too, as nothing says they are one tree.
 * Runs that agree merge, and a skip in one may be proved by another only when they carry a key and are not dirty:
 * a dirty tree is files no commit names, so what it proved holds for no release.
 * The desk setup (`desk`: .env, certs/localhost.*) is not in the key (mac-built-app-5): runs that differ only there
 * merge, and `note` is the one line that says so (`desk setup differs: <a> vs <b>`); a run that recorded no desk
 * reads `unrecorded`.
 * @param {DeskRun[]} runs @returns {{ proves: boolean, why: string, note: string }}
 */
function oneTree(runs) {
	if (!runs.length) return { proves: false, why: 'no runs', note: '' };
	const k = runKey(runs[0]);
	const other = runs.find((r) => runKey(r) !== k);
	if (other) throw new Error(`refused: these runs are not of one commit and tree, so none may stand in for another: ${runLabel(runs[0])} vs ${runLabel(other)}`);
	const deskOf = (/** @type {DeskRun} */ r) => r.desk || 'unrecorded';
	const odd = runs.find((r) => deskOf(r) !== deskOf(runs[0]));
	const note = odd ? `desk setup differs: ${runs[0].name} desk ${deskOf(runs[0])} vs ${odd.name} desk ${deskOf(odd)} (.env / certs/localhost.*, not the code: merged)` : '';
	if (!k) return { proves: false, why: `these runs record no commit sha and tree (an older desk tool, an import, or a snapshot run without BATTERY_SHA): nothing says they are one tree`, note };
	if (runs[0].dirty) return { proves: false, why: `these runs are of a DIRTY tree (sha ${runs[0].sha} plus uncommitted changes): it proves nothing for a commit`, note };
	return { proves: true, why: '', note };
}

/** @param {string} tag @param {string[]} dirs */
function baselineSave(tag, dirs) {
	const runs = readRuns(dirs);
	if (!runs.length) throw new Error(`no desk runs (<name>.json) in ${dirs.join(' ')}`);
	const { proves, why, note } = oneTree(runs);
	/** @type {Baseline} */
	const bl = { tag, commit: runs[0].commit, sha: runs[0].sha || null, dirty: !!runs[0].dirty, tree: runs[0].tree || null, desks: [...new Set(runs.map((r) => r.desk || 'unrecorded'))], made: new Date().toISOString(), runs: runs.map((r) => `${r.name} ${r.slot} ${r.started}`), suites: {} };
	for (const r of runs) {
		for (const s of r.results) {
			const had = bl.suites[s.name];
			// a skip never overwrites what another run of the same set proved (a dev-run skip beside the built
			// pass's green: mac-built-app-3), whichever run is read last -- but only in a set that may prove a skip
			// (oneTree); in any other set the skip stands, whichever run is read last (mac-built-app-4)
			if (s.status === 'skip' && had && had.status !== 'skip' && proves) continue;
			if (had && had.status === 'skip' && s.status !== 'skip' && !proves) continue;
			// a baseline remembers EVERY check it saw red, on either attempt: a flaky check on the tag is
			// a known one on the union too
			const fps = [...new Set([...s.first.fps, ...(s.retry?.fps || [])])].sort();
			// 20-test-tidy (TEST-26): how many sections this suite left to another tier, so `diff` can compare the count
			const notRun = ((s.retry ?? s.first)?.notRun ?? []).length;
			bl.suites[s.name] = { status: s.status, fps, ...(notRun ? { notRun } : {}) };
		}
	}
	const dir = path.join(STATE, 'baselines');
	fs.mkdirSync(dir, { recursive: true });
	const file = path.join(dir, `${tag}.json`);
	fs.writeFileSync(file, JSON.stringify(bl, null, 1));
	const by = (/** @type {string} */ s) => Object.values(bl.suites).filter((v) => v.status === s).length;
	const hs = by('host-skip') ? `, ${by('host-skip')} host-skip` : '';
	const sk = by('skip') ? `, ${by('skip')} skip` : '';
	console.log(`baseline ${tag} @${bl.commit}: ${Object.keys(bl.suites).length} suites (${by('pass')} green, ${by('flaky')} flaky, ${by('red')} red, ${by('gone')} gone${hs}${sk}) -> ${file}`);
	if (note) console.log(`  NOTE ${note}`);
	if (!proves && runs.length > 1) console.log(`  no skip proved by another run: ${why}`);
}

/** the newest saved baseline, by file time, when the caller names none */
function latestBaseline() {
	const dir = path.join(STATE, 'baselines');
	const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')) : [];
	files.sort((x, y) => fs.statSync(path.join(dir, y)).mtimeMs - fs.statSync(path.join(dir, x)).mtimeMs);
	return files[0] ? path.join(dir, files[0]) : '';
}

/**
 * @param {Baseline} bl @param {DeskRun[]} runs
 * A skip whose suite RAN (pass, flaky or red) in another of these runs is not a skip of the set: that run proved it,
 * or failed it (mac-built-app-3: a dev queue's skip beside the built-app pass's green). It goes to `proved`, not
 * `skip`, so the merged skip count is what the release rule reads (RELEASING.md: 0, or each one named).
 * Only runs of one commit and tree are merged at all (oneTree throws otherwise), and only clean keyed ones prove a
 * skip: in any other set every skip is counted, and `noProof` says why (mac-built-app-4).
 * @returns {{ green: string[], flaky: string[], known: string[], fresh: { name: string, fps: string[], why: string }[], gone: string[], hostSkip: { platform: string, suites: string[], only?: boolean }[], skip: { name: string, why: string }[], proved: string[], noProof: string, note: string }}
 */
function classify(bl, runs) {
	const { proves, why, note } = oneTree(runs);
	/** @type {ReturnType<typeof classify>} */
	const out = { green: [], flaky: [], known: [], fresh: [], gone: [], hostSkip: [], skip: [], proved: [], noProof: proves || runs.length < 2 ? '' : why, note };
	const ranSomewhere = new Set(proves ? runs.flatMap((r) => r.results.filter((x) => x.status === 'pass' || x.status === 'flaky' || x.status === 'red').map((x) => x.name)) : []);
	for (const r of runs) {
		for (const s of r.results) {
			if (s.status === 'pass') out.green.push(s.name);
			else if (s.status === 'flaky') out.flaky.push(s.name);
			else if (s.status === 'gone') out.gone.push(s.name);
			// ran and proved nothing: neither green nor NEW, a count of its own (mac-built-app-2)
			else if (s.status === 'skip') {
				if (ranSomewhere.has(s.name)) out.proved.includes(s.name) || out.proved.push(s.name);
				else if (!out.skip.some((x) => x.name === s.name)) out.skip.push({ name: s.name, why: skipWhy(s) });
			}
			else if (s.status === 'host-skip') {
				// never ran here: neither green nor red, and never NEW (the line in `diff` says so instead)
				const platform = r.hostSkip?.platform || '?';
				const only = /^host-only\b/.test(s.first?.last ?? '');
				const g = out.hostSkip.find((x) => x.platform === platform && !!x.only === only) || out.hostSkip[out.hostSkip.push({ platform, suites: [], ...(only ? { only: true } : {}) }) - 1];
				if (!g.suites.includes(s.name)) g.suites.push(s.name);
			} else {
				const base = bl.suites[s.name];
				const unknown = s.fps.filter((f) => !base?.fps.includes(f));
				if (!unknown.length) out.known.push(s.name);
				else out.fresh.push({ name: s.name, fps: unknown, why: !base ? 'not in the baseline' : base.status === 'pass' ? 'green on the baseline' : base.status === 'host-skip' ? 'host-skipped on the baseline (it never ran there)' : base.status === 'skip' ? 'a SKIP on the baseline (it proved nothing there)' : 'a check the baseline did not fail' });
			}
		}
	}
	return out;
}

/**
 * The HOLES of a set of runs against a baseline (20-test-tidy, TEST-26): a suite that stopped on FIXTURE MISSING ran
 * no check, and a SECTION NOT RUN is a part of a suite this run did not make. `classify` files a fixture that is
 * missing on both sides under "pre-existing", which reads as "the same checks are red"; no check ran at all. So the
 * count is said on a line of its own, beside the baseline's, and it gates one way: MORE suites without their fixture
 * than the baseline is red (rc 1). Sections are counted and compared, not gated here: sectionsGate already demands
 * that each one ran in a tier, and a lane may add one. A baseline saved before 1.98 holds no section counts. Pure.
 * @param {Baseline} bl @param {DeskRun[]} runs
 * @returns {{ fixture: string[], baseFixture: string[], newFixture: string[], sections: number, baseSections: number|null, line: string, red: boolean }}
 */
function holesOf(bl, runs) {
	// helpers.fixtureMissing prints `FIXTURE MISSING <what>` then `1 FAILURES (the suite ran no check: ...)` and exits 2;
	// the fingerprint of such a run is its last line (fingerprints), so both wordings are read
	const missing = (/** @type {string[]} */ fps) => fps.some((f) => /\bFIXTURE MISSING\b|the suite ran no check: nothing was proved/.test(f));
	const fixture = [...new Set(runs.flatMap((r) => r.results.filter((s) => missing([...(s.first?.fps ?? []), ...(s.retry?.fps ?? [])]) && !attemptOk(s.retry ?? s.first)).map((s) => s.name)))].sort();
	const baseFixture = Object.keys(bl.suites).filter((n) => missing(bl.suites[n].fps ?? [])).sort();
	const newFixture = fixture.filter((n) => !baseFixture.includes(n));
	const sections = notRunOf(runs.flatMap((r) => r.results)).length;
	const recorded = Object.values(bl.suites).some((s) => typeof s.notRun === 'number');
	const baseSections = recorded ? Object.values(bl.suites).reduce((n, s) => n + (s.notRun ?? 0), 0) : null;
	const red = fixture.length > baseFixture.length;
	const line =
		`holes: ${fixture.length} suite(s) FIXTURE MISSING (baseline ${baseFixture.length})${fixture.length ? `: ${fixture.join(' ')}` : ''}` +
		`${newFixture.length ? `; not missing on the baseline: ${newFixture.join(' ')}` : ''}` +
		`; ${sections} section(s) not run (baseline ${baseSections === null ? 'not recorded' : baseSections})` +
		`${red ? ' -- RED: more suites ran no check than on the baseline' : ''}`;
	return { fixture, baseFixture, newFixture, sections, baseSections, line, red };
}

/** @param {string[]} argv */
function diff(argv) {
	const named = opt(argv, '--baseline');
	const file = !named ? latestBaseline() : named.endsWith('.json') ? named : path.join(STATE, 'baselines', `${named}.json`);
	if (!file || !fs.existsSync(file)) throw new Error(`no baseline ${named || '(none saved)'} — run the battery on the release tag and \`baseline save\` it`);
	const dirs = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--baseline');
	/** @type {Baseline} */
	const bl = JSON.parse(fs.readFileSync(file, 'utf8'));
	const runs = readRuns(dirs);
	const c = classify(bl, runs);
	console.log(`vs baseline ${bl.tag} @${bl.commit}: ${c.green.length} green, ${c.flaky.length} flaky (green on the retry), ${c.known.length} pre-existing, ${c.fresh.length} NEW, ${c.gone.length} gone, ${c.skip.length} skip`);
	if (c.note) console.log(`  NOTE ${c.note}`);
	if (c.skip.length) console.log(`  ${skipLine(c.skip)}`);
	if (c.proved.length) console.log(`  skip proved by another run: ${c.proved.length} suites skipped in one of these runs and ran in another (counted there, not as a skip): ${c.proved.join(' ')}`);
	if (c.noProof) console.log(`  no skip proved by another run: ${c.noProof}`);
	// a --no-built run whose built-app pass is not among these runs: those suites were never run, say so
	const ran = new Set(runs.flatMap((r) => r.results.map((x) => x.name)));
	const unrun = [...new Set(runs.flatMap((r) => r.builtLeft ?? []))].filter((n) => !ran.has(n));
	if (unrun.length) console.log(`  ${builtLine(unrun)} -- NOT in these runs: give diff the built-app pass's out dir too`);
	if (c.flaky.length) console.log(`  flaky: ${c.flaky.join(' ')}`);
	if (c.known.length) console.log(`  pre-existing (same checks red on ${bl.tag}; no A/B needed): ${c.known.join(' ')}`);
	for (const g of c.hostSkip) console.log(`  ${g.only ? hostOnlyLine(g.platform, g.suites) : hostSkipLine(g.platform, g.suites)}`);
	for (const f of c.fresh) {
		console.log(`  NEW ${f.name} — ${f.why}`);
		for (const fp of f.fps) console.log(`      ${fp.split(' :: ')[1]}`);
	}
	const holes = holesOf(bl, runs);
	if (holes.fixture.length || holes.baseFixture.length || holes.sections || holes.baseSections) console.log(`  ${holes.line}`);
	process.exit(c.fresh.length || holes.red ? 1 : 0);
}

/** @param {string[]} argv */
function flakes(argv) {
	const days = Number(opt(argv, '--days') || 30);
	const since = Date.now() - days * 86400e3;
	const file = path.join(STATE, 'outcomes.jsonl');
	/** @type {Record<string, { runs: number, flaky: number, red: number }>} */
	const per = {};
	const rows = fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean) : [];
	for (const l of rows) {
		const r = JSON.parse(l);
		if (Date.parse(r.t) < since || r.status === 'gone' || r.status === 'skip') continue;
		const p = (per[r.suite] ||= { runs: 0, flaky: 0, red: 0 });
		p.runs++;
		if (r.status === 'flaky') p.flaky++;
		if (r.status === 'red') p.red++;
	}
	const list = Object.entries(per).filter(([, p]) => p.flaky).sort((x, y) => y[1].flaky / y[1].runs - x[1].flaky / x[1].runs || (x[0] < y[0] ? -1 : 1));
	const runs = Object.values(per).reduce((t, p) => t + p.runs, 0);
	const flaky = Object.values(per).reduce((t, p) => t + p.flaky, 0);
	console.log(`last ${days} days: ${runs} suite runs, ${flaky} flaky (${runs ? ((100 * flaky) / runs).toFixed(1) : 0} %), ${list.length} suites ever flaky`);
	for (const [n, p] of list) console.log(`  ${((100 * p.flaky) / p.runs).toFixed(0).padStart(3)} %  ${n}  (${p.flaky} of ${p.runs} runs flaky, ${p.red} red twice)`);
}

// ---------------------------------------------------------------- import (an old battery.sh run)

/**
 * A run of the integrators' old battery.sh (its summary lines + one <suite>.log each) as a desk run, so it can
 * be diffed against a baseline. battery.sh never retried, so a red stays red unless `--retry <summary>` names a
 * later rerun of the same suites (green there = flaky; red there = the checks red in both).
 * @param {string[]} argv
 */
function importRun(argv) {
	const logs = path.resolve(opt(argv, '--logs') || '.');
	const retryFile = opt(argv, '--retry');
	const summary = argv.filter((a, i) => !a.startsWith('--') && !['--logs', '--retry', '--name', '--out'].includes(argv[i - 1]))[0];
	if (!summary) throw new Error('import: name the summary file');
	const name = opt(argv, '--name') || path.basename(summary, '.txt');
	/** @param {string} file @param {string} dir */
	const parse = (file, dir) => {
		/** @type {Map<string, Attempt>} */
		const m = new Map();
		// battery.sh writes the run's own FAIL / SCRIPT FAILED lines indented under its row: those are the evidence.
		// A <suite>.log is read only when the row has none AND the log is not newer than the summary -- a later
		// rerun into the same folder overwrites the log (MEASURED: 51-int's r2-r7 rewrote half its u1 logs).
		const lines = fs.readFileSync(file, 'utf8').split('\n');
		const when = fs.statSync(file).mtimeMs;
		lines.forEach((l, i) => {
			const r = /^(\S+) rc=(\S+) pass~(\d+) fail~(\d+) (\d+)s :: ?(.*)$/.exec(l);
			if (!r) return;
			const rc = r[2] === 'gone' ? null : Number(r[2]);
			/** @type {string[]} */
			const under = [];
			for (let j = i + 1; j < lines.length && /^\s{4}\S/.test(lines[j]); j++) under.push(lines[j].trim());
			const logFile = path.join(dir, `${r[1].startsWith('MOD:') ? 'mod-' + r[1].slice(4) : r[1]}.log`);
			const fresh = fs.existsSync(logFile) && fs.statSync(logFile).mtimeMs <= when + 60000;
			const log = under.length ? under.join('\n') : fresh ? fs.readFileSync(logFile, 'utf8') : r[6];
			m.set(r[1], { rc, secs: Number(r[5]), pass: Number(r[3]), fail: Number(r[4]), last: r[6], fps: fingerprints(r[1], log, rc) });
		});
		return m;
	};
	const first = parse(summary, logs);
	const again = retryFile ? parse(retryFile, path.resolve(opt(argv, '--retry-logs') || path.dirname(retryFile))) : new Map();
	/** @type {DeskResult[]} */
	const results = [];
	for (const [n, a] of first) {
		const r = again.get(n);
		if (attemptOk(a)) results.push({ name: n, status: statusOf(a), first: a, fps: [] });
		else if (r && attemptOk(r)) results.push({ name: n, status: 'flaky', first: a, retry: r, fps: [] });
		else {
			const both = r ? a.fps.filter((f) => r.fps.includes(f)) : a.fps;
			results.push({ name: n, status: 'red', first: a, retry: r, fps: both.length ? both : r ? r.fps : a.fps });
		}
	}
	const out = path.resolve(opt(argv, '--out') || path.dirname(summary));
	/** @type {DeskRun} */
	const rec = { name, root: '', commit: (fs.readFileSync(summary, 'utf8').split('\n')[0] || '').replace(/^snapshot: /, ''), slot: 'imported', started: fs.statSync(summary).mtime.toISOString(), secs: 0, results };
	fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(rec, null, 1));
	console.log(`imported ${results.length} suites (${results.filter((r) => r.status === 'red').length} red, ${results.filter((r) => r.status === 'flaky').length} flaky) -> ${path.join(out, name + '.json')}`);
}

// ---------------------------------------------------------------- coverage

/**
 * Every tests/e2e/*.test.cjs is in the battery or excluded with a reason, and nothing listed is
 * missing. A suite nobody listed is a suite no release ever runs — the reason this check exists.
 * @param {DeskBattery} b @param {string[]} files suite names on disk
 */
function coverage(b, files) {
	const excluded = new Set(Object.values(b.exclude || {}).flat());
	const listed = new Set([...Object.keys(b.suites), ...excluded]);
	return {
		unlisted: files.filter((f) => !listed.has(f)),
		missing: [...listed].filter((n) => !files.includes(n)),
		both: Object.keys(b.suites).filter((n) => excluded.has(n))
	};
}

function e2eFiles(root = ROOT) {
	return fs
		.readdirSync(path.join(root, 'tests', 'e2e'))
		.filter((f) => f.endsWith('.test.cjs'))
		.map((f) => f.slice(0, -'.test.cjs'.length))
		.sort();
}

// ---------------------------------------------------------------- the coverage map (battery-tiers)

/**
 * WHICH SUITES RUN WHICH APP FILES. A run with E2E_COVERAGE=1 leaves <out>/coverage/<suite>.json: every app
 * file (src/… path, or npm:<package>) the suite's pages executed, with how many of its functions ran.
 * Nearly every suite boots the whole app, so "executed" alone maps App.svelte and three hundred stores to
 * every suite. The map keeps, per suite, only the files it ran MORE of than the FLOOR — the count the
 * quietest tenth of suites (`--floor-pct`, default 10) reached for that file, 0 when they never loaded it.
 * A file only some suites load (a lazy window, a module) has floor 0, so loading it is using it; a file every
 * suite boots counts for the suites that ran past its boot work. A change to a boot-only path breaks every
 * suite, which the tier-1 always-set sees.
 * HEAVY: a file more than HEAVY_K * 2 suites run past the floor (objectMenu.js, DockTabs.svelte) is shared, and
 * a change to it pulls all of them only under the tier-1 cap — so the map also names its HEAVIEST users: the
 * suites at or above the HEAVY_K-th largest count (ties included), or only those strictly above it when the
 * ties alone would pass HEAVY_K * 2 (a saturated count says nothing). Those come along whatever the cap.
 * @typedef {{ suite: string, files: Record<string, number>, pages?: number, uncollected?: number }} CoverageRecord
 * @typedef {{ comment: string, made: string, commit: string, floor_pct: number, records: number,
 *   floor: Record<string, number>, suites: Record<string, string[]>, heavy?: Record<string, string[]> }} CoverageMap
 */

const MAP_FILE = path.join(ROOT, 'tests', 'e2e', 'coverage-map.json');
const HEAVY_K = 8;
const MAP_COMMENT =
	'battery-tiers: suite -> the app files (src/ paths, npm:<package>) it executes beyond the boot floor (floor = per file, the function count the quietest floor_pct % of suites reached). Read by `battery-desk.cjs tiers` to pick tier 1 by coverage. REGENERATE after a release whose union added suites or moved files (every few releases, or when `tiers` reports many unmapped suites): both halves with E2E_COVERAGE=1 on pc slots (RELEASING.md / lanes rules, the battery section), then `node scripts/ci/battery-desk.cjs map build <out-A> <out-B>`; `--merge` adds suites from a focused run to the committed map without rebuilding the floor.';

/** every coverage record under the given run folders (a folder, its coverage/ subfolder, or one file) @param {string[]} dirs @returns {CoverageRecord[]} */
function readCoverage(dirs) {
	/** @type {CoverageRecord[]} */
	const out = [];
	for (const d of dirs) {
		const sub = path.join(d, 'coverage');
		const dir = fs.existsSync(sub) ? sub : d;
		const files = fs.statSync(dir).isDirectory() ? fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => path.join(dir, f)) : [dir];
		for (const f of files) {
			try {
				const j = JSON.parse(fs.readFileSync(f, 'utf8'));
				if (j && typeof j.suite === 'string' && j.files && typeof j.files === 'object') out.push(j);
			} catch {}
		}
	}
	return out;
}

/** a src/ path, or npm:<a package installed here> — not a bundler chunk an older record still names (npm:client-Cqw3l5wU) @param {string} f */
function isFileKey(f) {
	return !f.startsWith('npm:') || fs.existsSync(path.join(ROOT, 'node_modules', f.slice(4), 'package.json'));
}

/**
 * @param {CoverageRecord[]} records @param {{ floorPct?: number, base?: CoverageMap|null, commit?: string }} [o]
 * @returns {CoverageMap}
 */
function buildMap(records, o = {}) {
	const floorPct = o.floorPct ?? o.base?.floor_pct ?? 10;
	/** @type {Map<string, Record<string, number>>} the same suite in several runs (a retry, two halves): the larger count */
	const per = new Map();
	for (const r of records) {
		const m = per.get(r.suite) || {};
		for (const [f, n] of Object.entries(r.files)) if (isFileKey(f)) m[f] = Math.max(m[f] || 0, n);
		per.set(r.suite, m);
	}
	// a record with no app file at all (a node-only suite, a page that crashed before the app) is no evidence
	const withFiles = [...per].filter(([, m]) => Object.keys(m).length);
	/** @type {Record<string, number>} */
	let floor = {};
	if (o.base) floor = { ...o.base.floor };
	else {
		const all = new Set(withFiles.flatMap(([, m]) => Object.keys(m)));
		const k = Math.floor((withFiles.length * floorPct) / 100);
		for (const f of all) {
			const counts = withFiles.map(([, m]) => m[f] || 0).sort((x, y) => x - y);
			if (counts[k]) floor[f] = counts[k];
		}
	}
	/** @type {Record<string, string[]>} */
	const suites = { ...(o.base?.suites || {}) };
	for (const [s, m] of withFiles) suites[s] = Object.keys(m).filter((f) => m[f] > (floor[f] || 0)).sort();
	/** @type {Record<string, string[]>} a merge has no counts for the committed suites: it keeps the committed heavy users */
	const heavy = { ...(o.base?.heavy || {}) };
	if (!o.base) {
		/** @type {Map<string, [string, number][]>} */
		const over = new Map();
		for (const [s, m] of withFiles) for (const f of suites[s]) over.set(f, [...(over.get(f) || []), [s, m[f]]]);
		for (const [f, l] of over) {
			if (l.length <= HEAVY_K * 2) continue;
			const kth = l.map(([, n]) => n).sort((x, y) => y - x)[HEAVY_K - 1];
			const atLeast = l.filter(([, n]) => n >= kth);
			const top = (atLeast.length <= HEAVY_K * 2 ? atLeast : l.filter(([, n]) => n > kth)).map(([s]) => s).sort();
			if (top.length) heavy[f] = top;
		}
	}
	const sorted = (/** @type {Record<string, any>} */ obj) => Object.fromEntries(Object.entries(obj).sort(([x], [y]) => (x < y ? -1 : 1)));
	return { comment: MAP_COMMENT, made: new Date().toISOString().slice(0, 10), commit: o.commit || o.base?.commit || '?', floor_pct: floorPct, records: Object.keys(suites).length, floor: sorted(floor), suites: sorted(suites), heavy: sorted(heavy) };
}

/**
 * On disk the suites name files by their index in one `files` table (a suite runs ~150 files past the floor:
 * spelled out, the map is ~2 MB); one file and one suite per line, so a regenerated map still diffs line by line.
 * @param {CoverageMap} m
 */
function formatMap(m) {
	const { suites, floor, heavy = {}, ...head } = m;
	const files = [...new Set(Object.values(suites).flat())].sort();
	const at = new Map(files.map((f, i) => [f, i]));
	const lines = Object.entries(suites).map(([s, fs]) => `\t\t${JSON.stringify(s)}: ${JSON.stringify(fs.map((f) => at.get(f)))}`);
	const heavyLines = Object.entries(heavy).map(([f, l]) => `\t\t${JSON.stringify(f)}: ${JSON.stringify(l)}`);
	return `{\n${Object.entries(head)
		.map(([k, v]) => `\t${JSON.stringify(k)}: ${JSON.stringify(v)},`)
		.join('\n')}\n\t"floor": ${JSON.stringify(floor)},\n\t"files": [\n${files.map((f) => `\t\t${JSON.stringify(f)}`).join(',\n')}\n\t],\n\t"suites": {\n${lines.join(',\n')}\n\t},\n\t"heavy": {\n${heavyLines.join(',\n')}\n\t}\n}\n`;
}

/** the committed text with each suite's file indices spelled back out @param {string} text @returns {CoverageMap} */
function parseMap(text) {
	const { files, ...m } = JSON.parse(text);
	if (files) m.suites = Object.fromEntries(Object.entries(m.suites).map(([s, ix]) => [s, /** @type {number[]} */ (ix).map((i) => files[i])]));
	return m;
}

/** @param {string} [file] @returns {CoverageMap|null} */
function loadMap(file = MAP_FILE) {
	return fs.existsSync(file) ? parseMap(fs.readFileSync(file, 'utf8')) : null;
}

/** @param {string[]} argv */
function mapCmd(argv) {
	if (argv[0] !== 'build') throw new Error('map build [--merge] [--floor-pct N] [--out file] <run-dir>...');
	const rest = argv.slice(1);
	const dirs = rest.filter((a, i) => !a.startsWith('--') && !['--floor-pct', '--out', '--commit'].includes(rest[i - 1]));
	const out = path.resolve(opt(rest, '--out') || MAP_FILE);
	const records = readCoverage(dirs);
	if (!records.length) throw new Error(`no coverage records (<suite>.json from an E2E_COVERAGE=1 run) in ${dirs.join(' ')}`);
	const base = rest.includes('--merge') ? loadMap(out) : null;
	const fp = opt(rest, '--floor-pct');
	const m = buildMap(records, { floorPct: fp ? Number(fp) : undefined, base, commit: opt(rest, '--commit') || commitOf(ROOT) });
	const text = formatMap(m);
	fs.writeFileSync(out, text);
	const empty = records.filter((r) => !Object.keys(r.files).length).map((r) => r.suite);
	const partial = records.filter((r) => r.uncollected).map((r) => r.suite);
	console.log(`map: ${records.length} records -> ${Object.keys(m.suites).length} suites, ${Object.keys(m.floor).length} boot-floor files, ${(text.length / 1024).toFixed(0)} KB -> ${out}`);
	if (empty.length) console.log(`  no app files (stay unmapped -> tier 1): ${empty.join(' ')}`);
	if (partial.length) console.log(`  a page closed without handing coverage in (partial): ${partial.join(' ')}`);
}

// ---------------------------------------------------------------- tiers (battery-tiers)

/**
 * TIER 1 GATES THE RELEASE, TIER 2 RUNS AFTER THE TAG. Tier 1 is picked by what changed and what covers it:
 *  (a) every suite whose map entry holds a changed file (src/, or npm:<package> when the lockfile moved it);
 *  (b) every suite added or changed in tests/e2e, and every suite that requires a changed shared .cjs there;
 *  (c) battery.json `tier1_always` (CI smoke, the network/two-peer core, join/save/edit/play) + `--also`
 *      (the release's focused union suites);
 *  (d) every desk suite with no map entry (new since the map, a modules flight, a node-only suite);
 *  (e) a SHARED file — named in battery.json `tier1_always_files`, or run past the floor by more than
 *      `tier1_shared_suites` mapped suites (default 16 = HEAVY_K * 2, the line above which the map names heavy users) (App.svelte, the stores, the editor shell, helpers.cjs) — pulls its suites in only
 *      while tier 1 stays under `tier1_cap` of the desk suite-minutes, smallest first; one that would cross
 *      the cap is reported and left to the always-set and tier 2 — except its HEAVY users (the map's
 *      `heavy`), which come along whatever the cap.
 * Tier 2 = everything else. Pure: the caller hands it the diff.
 * @typedef {{ src: string[], added: string[], changedSuites: string[], support: string[], packages: string[], other: string[] }} Change
 * @typedef {{ name: string, secs: number, why: string[] }} Pick
 * @typedef {{ tier1: Pick[], tier2: Pick[], shared: { file: string, suites: number, taken: boolean }[], uncovered: string[], bootOnly: string[], other: string[],
 *   cap: number, secs: { tier1: number, tier2: number } }} Tiers
 */

/** @param {string} file @param {string[]} patterns exact paths, or prefixes ending in `/` */
function matchesAny(file, patterns) {
	return patterns.some((p) => (p.endsWith('/') ? file.startsWith(p) : file === p));
}

/**
 * @param {DeskBattery & { tier1_always?: string[], tier1_always_files?: string[], tier1_cap?: number, tier1_shared_suites?: number }} b
 * @param {CoverageMap|null} map @param {Change} change @param {{ also?: string[], requires?: Record<string, string[]> }} [o]
 * @returns {Tiers}
 */
function selectTiers(b, map, change, o = {}) {
	const entries = deskEntries(b);
	const names = new Set(entries.map(([n]) => n));
	const secsOf = Object.fromEntries(entries);
	const total = entries.reduce((t, [, s]) => t + s, 0);
	const cap = b.tier1_cap ?? 0.3;
	const sharedSuites = b.tier1_shared_suites ?? HEAVY_K * 2;
	/** @type {Map<string, string[]>} */
	const why = new Map();
	const add = (/** @type {string} */ n, /** @type {string} */ reason) => {
		if (!names.has(n)) return;
		const w = why.get(n) || [];
		if (!w.includes(reason)) w.push(reason);
		why.set(n, w);
	};
	const mapped = map ? Object.keys(map.suites).filter((s) => names.has(s)) : [];
	/** @type {Map<string, string[]>} file -> the suites that cover it */
	const users = new Map();
	for (const s of mapped) for (const f of /** @type {CoverageMap} */ (map).suites[s]) users.set(f, [...(users.get(f) || []), s]);
	const alwaysFiles = b.tier1_always_files || [];
	const isShared = (/** @type {string} */ f) => matchesAny(f, alwaysFiles) || (users.get(f) || []).length > sharedSuites;
	// (b) the suites themselves, and what requires a changed support file
	for (const n of change.added) add(n, 'added');
	for (const n of change.changedSuites) add(n, 'changed');
	/** @type {{ file: string, list: string[] }[]} */
	const shared = [];
	for (const f of change.support) {
		const list = Object.entries(o.requires || {})
			.filter(([, req]) => req.includes(f))
			.map(([s]) => s)
			.filter((s) => names.has(s));
		if (matchesAny(f, alwaysFiles) || list.length > sharedSuites) shared.push({ file: f, list });
		else for (const s of list) add(s, `requires ${path.basename(f)}`);
	}
	// (c) the always-set, (d) no map entry
	for (const n of [...(b.tier1_always || []), ...(o.also || [])]) add(n, 'always');
	for (const [n] of entries) if (!map || !(n in map.suites)) add(n, 'unmapped');
	// (a) covered files; (e) shared ones wait
	/** @type {string[]} */
	const uncovered = [];
	/** @type {string[]} */
	const bootOnly = [];
	for (const f of [...change.src, ...change.packages]) {
		const list = users.get(f) || [];
		if (!list.length) (map && map.floor[f] ? bootOnly : uncovered).push(f);
		else if (isShared(f)) {
			for (const s of map?.heavy?.[f] || []) add(s, `heavy ${f}`);
			shared.push({ file: f, list });
		} else for (const s of list) add(s, `covers ${f}`);
	}
	const secs = () => [...why.keys()].reduce((t, n) => t + (secsOf[n] || 0), 0);
	shared.sort((x, y) => x.list.length - y.list.length || (x.file < y.file ? -1 : 1));
	/** @type {Tiers['shared']} */
	const sharedOut = [];
	for (const s of shared) {
		const extra = s.list.filter((n) => !why.has(n)).reduce((t, n) => t + (secsOf[n] || 0), 0);
		const taken = (secs() + extra) / (total || 1) <= cap;
		if (taken) for (const n of s.list) add(n, `shared ${s.file}`);
		sharedOut.push({ file: s.file, suites: s.list.length, taken });
	}
	const tier1 = entries.filter(([n]) => why.has(n)).map(([name, s]) => ({ name, secs: s, why: /** @type {string[]} */ (why.get(name)) }));
	const tier2 = entries.filter(([n]) => !why.has(n)).map(([name, s]) => ({ name, secs: s, why: [] }));
	const sum = (/** @type {Pick[]} */ l) => l.reduce((t, p) => t + p.secs, 0);
	return { tier1, tier2, shared: sharedOut, uncovered, bootOnly, other: change.other, cap, secs: { tier1: sum(tier1), tier2: sum(tier2) } };
}

/** @param {string} dir @param {string[]} args */
function git(dir, args) {
	return require('child_process').execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 });
}

/** the top-level packages whose locked version differs between two lockfiles @param {string} a @param {string} b */
function lockChanges(a, b) {
	const pk = (/** @type {string} */ t) => {
		try {
			return JSON.parse(t).packages || {};
		} catch {
			return {};
		}
	};
	const x = pk(a);
	const y = pk(b);
	/** @type {Set<string>} */
	const out = new Set();
	for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) {
		const m = /^node_modules\/((?:@[^/]+\/)?[^/]+)$/.exec(k);
		if (m && x[k]?.version !== y[k]?.version) out.add('npm:' + m[1]);
	}
	return [...out].sort();
}

/** which tests/e2e support files (.cjs and fixtures) each suite reaches, through require('./x') chains and by name @param {string} root */
function suiteRequires(root) {
	const dir = path.join(root, 'tests', 'e2e');
	const files = fs.readdirSync(dir).filter((f) => /\.c?js$/.test(f));
	/** @type {Record<string, string[]>} direct */
	const direct = {};
	for (const f of files) {
		const t = fs.readFileSync(path.join(dir, f), 'utf8');
		direct[f] = [...t.matchAll(/require\(\s*['"]\.\/([^'"]+?)(?:\.cjs)?['"]\s*\)/g)].map((m) => (m[1].endsWith('.js') ? m[1] : m[1] + '.cjs'));
	}
	/** @type {Record<string, string[]>} */
	const out = {};
	for (const f of files.filter((x) => x.endsWith('.test.cjs'))) {
		const seen = new Set();
		const stack = [f];
		while (stack.length) {
			const cur = /** @type {string} */ (stack.pop());
			for (const d of direct[cur] || []) if (!seen.has(d)) seen.add(d), stack.push(d);
		}
		out[f.slice(0, -'.test.cjs'.length)] = [...seen].map((d) => `tests/e2e/${d}`);
	}
	return out;
}

/**
 * the diff between two refs, sorted for selectTiers. A suite file required by another suite (lock-settings-b
 * runs lock-settings.test.cjs) is also a support file of that one.
 * @param {string} gitDir @param {string} base @param {string} head @returns {Change}
 */
function changeOf(gitDir, base, head) {
	const lines = git(gitDir, ['diff', '--name-status', '-M', `${base}..${head}`]).split('\n').filter(Boolean);
	/** @type {Change} */
	const c = { src: [], added: [], changedSuites: [], support: [], packages: [], other: [] };
	for (const l of lines) {
		const [st, ...paths] = l.split('\t');
		const p = paths[paths.length - 1];
		const suite = /^tests\/e2e\/([^/]+)\.test\.cjs$/.exec(p);
		if (st === 'D' && !p.startsWith('src/')) continue;
		if (p.startsWith('src/')) {
			c.src.push(p);
			// a rename: the map may still know the file by its old name
			if (st.startsWith('R') && paths[0].startsWith('src/')) c.src.push(paths[0]);
		} else if (suite) (st === 'A' || st.startsWith('C') ? c.added : c.changedSuites).push(suite[1]);
		if (suite || p.startsWith('tests/e2e/')) {
			if (p.startsWith('tests/e2e/') && !/\.(json|md)$/.test(p) && st !== 'A') c.support.push(p);
		} else if (p === 'package-lock.json') c.packages = lockChanges(gitShow(gitDir, base, p), gitShow(gitDir, head, p));
		else if (!p.startsWith('src/')) c.other.push(p);
	}
	return c;
}

/** @param {string} dir @param {string} ref @param {string} file */
function gitShow(dir, ref, file) {
	try {
		return git(dir, ['show', `${ref}:${file}`]);
	} catch {
		return '';
	}
}

/** @param {string[]} argv */
function tiersOf(argv) {
	const b = /** @type {any} */ (load(opt(argv, '--battery')));
	const root = path.resolve(opt(argv, '--root') || ROOT);
	const base = opt(argv, '--base');
	if (!base) throw new Error('tiers: --base <previous release tag>');
	const head = opt(argv, '--head') || 'HEAD';
	const gitDir = path.resolve(opt(argv, '--git') || process.env.BATTERY_GIT || root);
	const map = loadMap(opt(argv, '--map') || path.join(root, 'tests', 'e2e', 'coverage-map.json'));
	const also = (opt(argv, '--also') || '').split(',').filter(Boolean);
	const change = changeOf(gitDir, base, head);
	const t = selectTiers(b, map, change, { also, requires: suiteRequires(root) });
	return { base, head: git(gitDir, ['rev-parse', '--short', head]).trim(), made: new Date().toISOString(), map: map ? `${map.commit} ${map.made}` : 'none', change, ...t };
}

/** @param {Tiers & { base: string, head: string }} t */
function tiersSummary(t) {
	const n = t.tier1.length + t.tier2.length;
	const min = (/** @type {number} */ s) => Math.round(s / 60);
	const reasons = { covers: 0, heavy: 0, added: 0, changed: 0, requires: 0, always: 0, unmapped: 0, shared: 0 };
	for (const p of t.tier1) {
		const k = /** @type {keyof typeof reasons} */ (p.why[0].split(' ')[0]);
		if (k in reasons) reasons[k]++;
	}
	return `TIERS ${t.base}..${t.head}: tier 1 = ${t.tier1.length}/${n} suites (${Math.round((100 * t.tier1.length) / (n || 1))} %), ${min(t.secs.tier1)} suite-min (${Math.round((100 * t.secs.tier1) / (t.secs.tier1 + t.secs.tier2 || 1))} %); tier 2 = ${t.tier2.length} suites, ${min(t.secs.tier2)} suite-min (battery.json seconds) · tier 1 by ${Object.entries(reasons)
		.filter(([, v]) => v)
		.map(([k, v]) => `${k} ${v}`)
		.join(', ')}`;
}

/** @param {string[]} argv */
function tiersCmd(argv) {
	const t = tiersOf(argv);
	const save = opt(argv, '--save');
	if (save) fs.writeFileSync(path.resolve(save), JSON.stringify(t, null, 1));
	const list = opt(argv, '--list-out');
	if (list) fs.writeFileSync(path.resolve(list), (opt(argv, '--tier') === '2' ? t.tier2 : t.tier1).map((p) => p.name).join('\n') + '\n');
	console.log(tiersSummary(t));
	const c = t.change;
	console.log(`  diff: ${c.src.length} src files, ${c.added.length} suites added, ${c.changedSuites.length} changed, ${c.support.length} support files, ${c.packages.length} packages, ${c.other.length} other paths`);
	for (const s of t.shared) console.log(`  shared ${s.file}: ${s.suites} suites ${s.taken ? 'pulled in' : `LEFT TO TIER 2 (would pass the ${Math.round(t.cap * 100)} % cap)`}`);
	if (t.bootOnly.length) console.log(`  boot-only (every suite runs it the same way; the always-set covers a break): ${t.bootOnly.join(' ')}`);
	if (t.uncovered.length) console.log(`  executed by no mapped suite: ${t.uncovered.join(' ')}`);
	if (argv.includes('--verbose')) for (const p of t.tier1) console.log(`  T1 ${p.name} (${p.secs}s) ${p.why.join('; ')}`);
}

// ---------------------------------------------------------------- the release record (battery-tiers)

/**
 * $BATTERY_STATE/releases.jsonl, one line per release:
 * {version, base, tier1: {suites, suite_min, wall_min, reds, new}, tier2: {…}, escapes: [{suite, check, real, severity}], date}.
 * `record` UPSERTS by version (tier 1 at release, tier 2 when it lands, escapes when the integrator classifies);
 * `record --check` is the next release's gate: the newest release's tier 2 must be recorded and every NEW
 * tier-2 red classified, and it says WIDEN TIER 1 when tier 2 found 2+ real bugs in the last 5 releases.
 * @typedef {{ suites: number, suite_min: number, wall_min: number, reds: number, new: number, new_suites?: string[] }} TierRecord
 * @typedef {{ suite: string, check: string, real: boolean|null, severity: string }} Escape
 * @typedef {{ version: string, base: string, tier1?: TierRecord, tier2?: TierRecord, escapes: Escape[], date: string }} ReleaseRecord
 */

const RELEASES = () => path.join(STATE, 'releases.jsonl');

/** @returns {ReleaseRecord[]} */
function readReleases() {
	const f = RELEASES();
	return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
}

/** a tier's numbers from its run folders (both halves), NEW against the base tag's baseline when one exists @param {string[]} dirs @param {string} base @param {Record<string, number>} secsOf */
function tierRecord(dirs, base, secsOf) {
	const runs = readRuns(dirs);
	const results = runs.flatMap((r) => r.results);
	const blFile = path.join(STATE, 'baselines', `${base}.json`);
	const fresh = fs.existsSync(blFile) ? classify(JSON.parse(fs.readFileSync(blFile, 'utf8')), runs).fresh.map((f) => f.name) : [];
	return {
		suites: results.length,
		suite_min: Math.round(results.reduce((t, r) => t + (secsOf[r.name] || 0), 0) / 60),
		wall_min: Math.round(runs.reduce((t, r) => t + r.secs, 0) / 60),
		reds: results.filter((r) => r.status === 'red').length,
		new: fresh.length,
		new_suites: fresh
	};
}

/** @param {ReleaseRecord[]} rows @returns {string[]} problems; WIDEN as the last one when the escape rule fires */
function releaseCheck(rows) {
	const out = [];
	const last = rows[rows.length - 1];
	if (last) {
		if (!last.tier2) out.push(`${last.version}: tier 2 not recorded — run it on the tag (battery-desk run --tier 2) and record it before this union merges`);
		else {
			const open = (last.tier2.new_suites || []).filter((s) => !last.escapes.some((e) => e.suite === s && e.real !== null));
			if (open.length) out.push(`${last.version}: tier-2 NEW reds not classified: ${open.join(' ')} (record --version ${last.version} --escape <suite>:<real yes|no>:<serious|minor|none>:<check>)`);
		}
	}
	const real = rows.slice(-5).flatMap((r) => r.escapes.filter((e) => e.real));
	if (real.length >= 2) out.push(`WIDEN TIER 1: tier 2 found ${real.length} real bugs in the last ${Math.min(5, rows.length)} releases (${real.map((e) => e.suite).join(' ')}) — add their files to tier1_always_files or their suites to tier1_always`);
	return out;
}

/** @param {string[]} argv */
function recordCmd(argv) {
	const rows = readReleases();
	if (argv.includes('--check')) {
		const p = releaseCheck(rows);
		for (const l of p) console.log(l);
		if (!p.length) console.log(rows.length ? `${rows[rows.length - 1].version}: tier 2 recorded and classified` : 'no release recorded yet');
		process.exit(p.some((l) => !l.startsWith('WIDEN')) ? 1 : 0);
	}
	const version = opt(argv, '--version');
	if (!version) throw new Error('record --version X [--base tag] [--tier1 dir,dir] [--tier2 dir,dir] [--escape suite:real:severity:check]... | record --check');
	const b = load(opt(argv, '--battery'));
	const secsOf = Object.fromEntries(deskEntries(b));
	const i = rows.findIndex((r) => r.version === version);
	/** @type {ReleaseRecord} */
	const row = i >= 0 ? rows[i] : { version, base: '', escapes: [], date: new Date().toISOString().slice(0, 10) };
	row.base = opt(argv, '--base') || row.base;
	if (!row.base) throw new Error('record: --base <previous tag> (once per version)');
	for (const t of /** @type {const} */ (['tier1', 'tier2'])) {
		const d = opt(argv, `--${t}`);
		if (d) row[t] = tierRecord(d.split(','), row.base, secsOf);
	}
	argv.forEach((a, k) => {
		if (a !== '--escape') return;
		const [suite, real, severity, ...check] = (argv[k + 1] || '').split(':');
		const e = { suite, real: real === 'yes' ? true : real === 'no' ? false : null, severity: severity || 'none', check: check.join(':') };
		row.escapes = [...row.escapes.filter((x) => !(x.suite === e.suite && x.check === e.check)), e];
	});
	if (i >= 0) rows[i] = row;
	else rows.push(row);
	fs.mkdirSync(STATE, { recursive: true });
	fs.writeFileSync(RELEASES(), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
	console.log(JSON.stringify(row));
}

if (require.main === module) {
	const [cmd, ...argv] = process.argv.slice(2);
	// ci-speed: BATTERY_CI is GitHub-only (battery.cjs ciEnvError) — a desk / pc / release battery refuses it
	const ciError = ciEnvError(process.env);
	if (ciError) {
		console.error('battery-desk.cjs: ' + ciError);
		process.exit(2);
	}
	try {
		// async: a refusal before the first suite (a stale host-skip entry, a bad --tier) exits 2 like the others
		const refuse = (/** @type {Error} */ e) => {
			console.error(`battery-desk: ${e.message}`);
			process.exit(2);
		};
		if (cmd === 'run') run(argv).catch(refuse);
		// S2: the desk.evidence rows, by hand at each MINOR int (no gate; the rows print EVIDENCE ONLY in every other run)
		else if (cmd === 'evidence') run(['--evidence', '--name', 'evidence', ...argv]).catch(refuse);
		else if (cmd === 'queue') queueCmd(argv).catch(refuse);
		else if (cmd === 'queue-worker') queueWorker(argv);
		// split: the reds and flakes of a run with the host that ran each (an A/B runs there)
		else if (cmd === 'hosts') hostsCmd(argv);
		// split-worker.sh on the Mac: its worker tree, hard links of the mirrored tree as a pc worker's are
		else if (cmd === 'link-tree' && argv[0] && argv[1]) linkTree(path.resolve(argv[0]), path.resolve(argv[1]));
		else if (cmd === 'baseline' && argv[0] === 'save' && argv[1]) baselineSave(argv[1], argv.slice(2));
		else if (cmd === 'diff') diff(argv);
		else if (cmd === 'flakes') flakes(argv);
		else if (cmd === 'import') importRun(argv);
		else if (cmd === 'map') mapCmd(argv);
		else if (cmd === 'tiers') tiersCmd(argv);
		else if (cmd === 'record') recordCmd(argv);
		else if (cmd === 'sections') {
			// node scripts/ci/battery-desk.cjs sections <out-dir|run.json>... : the int's gate line, exit 1 when a section ran nowhere
			const files = argv.flatMap((d) => (d.endsWith('.json') ? [d] : fs.readdirSync(d).filter((f) => /^[^.]+\.json$/.test(f) && !f.includes('worker')).map((f) => path.join(d, f))));
			const runs = files.map((f) => JSON.parse(fs.readFileSync(f, 'utf8'))).filter((r) => Array.isArray(r?.results));
			// the closing check by hand: OPEN counts as red here (a pass that pays a section has not run)
			const g = sectionsGate(runs);
			console.log(g.line);
			process.exit(g.red || g.open ? 1 : 0);
		}
		else if (cmd === 'coverage') {
			const c = coverage(/** @type {DeskBattery} */ (load()), e2eFiles());
			for (const n of c.unlisted) console.log(`unlisted: ${n} — add it to tests/e2e/battery.json suites, or to exclude with a reason`);
			// listed-but-absent is information, not a failure: a feat branch carries the list of a
			// release whose suites have not merged into it yet, and both runners report them as gone
			for (const n of c.missing) console.log(`(listed, no file here: ${n})`);
			for (const n of c.both) console.log(`both: ${n} is a suite AND excluded`);
			process.exit(c.unlisted.length + c.both.length ? 1 : 0);
		} else {
			console.error('usage: battery-desk.cjs run --half A|B [--of N] [--only a,b] [--list f] [--out d] [--name n] [--root tree] [--no-retry] [--no-host-skip] [--host-skip f] [--dry-run]\n' + '       | run --tier 1|2 --base <tag> [--head ref] [--git dir | --selection tiers.json] [--also a,b] [--half A|B]\n' +
					'       | queue --workers N --port P [--only a,b] [--list f] [--tier 1|2 --base <tag>] [--out d] [--name n] [--root tree] [--resume] [--no-retry] [--no-host-skip] [--dry-run] [--slot "prefix {dir} {port} --"]\n' +
					'       | baseline save <tag> <out-dir>... | diff [--baseline tag|file] <out-dir>... | flakes [--days N] | coverage\n' +
					'       | import <battery.sh summary.txt> --logs <dir> [--retry <summary.txt> [--retry-logs dir]] [--name n] [--out dir]\n' +
					'       | map build [--merge] [--floor-pct N] <run-dir>... | tiers --base <tag> [--head ref] [--also a,b] [--save f] [--list-out f --tier 1|2] [--verbose]\n' +
					'       | record --version X --base <tag> [--tier1 d,d] [--tier2 d,d] [--escape suite:yes|no:severity:check] | record --check');
			process.exit(2);
		}
	} catch (e) {
		console.error(`battery-desk: ${/** @type {Error} */ (e).message}`);
		process.exit(2);
	}
}

module.exports = { slotPlan, slotLines, splitPins, splitPlan, splitCounts, evidencePlan, compatEnv, compatTags, runTiersOf, notRunOf, sectionsRan, sectionsGate, passOf, compatLine, identityOf, ownChanges, runKey, oneTree, deskId, buildId, keyText, skipOf, statusOf, skipLine, builtSkipsRed, builtSkipLine, servePortUrl, builtPick, builtLine, attemptOk, makeQueue, longestFirst, treeId, linkTree, resumeFrom, normalise, fingerprints, classify, holesOf, coverage, e2eFiles, deskEntries, half, pickSuites, hostPlatform, hostSkips, hostSkipLine, hostLines, hostOnlyLine, buildMap, formatMap, parseMap, selectTiers, readCoverage, changeOf, lockChanges, suiteRequires, releaseCheck };
