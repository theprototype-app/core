// The bridge's launch on a machine without Chromium: no browser anywhere, so launchChromium downloads
// Playwright's headless shell (~100 MB, network) and then starts it. Not in `npm test` (network, slow).
// Run: PLAYWRIGHT_BROWSERS_PATH=<an EMPTY dir> node test/install-shell.mjs [--headed]
//      --headed: the full Chromium (~170 MB) and a headed launch, which needs a display
//      (without it, a fresh dir is made under the OS temp dir and removed at the end)
// A system Chrome / Edge answers before the download is reached: the run then FAILs on the download rows.
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let pass = 0;
let fail = 0;
const check = (name, cond) => {
	if (cond) {
		pass++;
		console.log('PASS ' + name);
	} else {
		fail++;
		console.log('FAIL ' + name);
	}
};

const headed = process.argv.includes('--headed');
const want = headed ? 'chromium-' : 'chromium_headless_shell-';
const own = !process.env.PLAYWRIGHT_BROWSERS_PATH;
const dir = process.env.PLAYWRIGHT_BROWSERS_PATH || mkdtempSync(join(tmpdir(), 'tp-install-shell-'));
// set before playwright-core is imported: it reads the browsers path when it loads
process.env.PLAYWRIGHT_BROWSERS_PATH = dir;
delete process.env.TP_AGENT_BROWSER;

check('browsers dir starts empty (' + dir + ')', readdirSync(dir).length === 0);

const { launchChromium } = await import('../src/browserEngine.js');

/** @type {string[]} */
const logs = [];
const log = (m) => {
	logs.push(m);
	console.error('[launch] ' + m);
};

let browser = null;
let err = null;
const t0 = Date.now();
try {
	browser = await launchChromium({ headless: !headed, log });
} catch (e) {
	err = e;
	console.log('launch error: ' + String((e && e.message) || e).split('\n')[0]);
}
console.log('launch took ' + Math.round((Date.now() - t0) / 1000) + ' s');

check('launch did not throw', !err);
check('the download path ran (no Chromium was found)', logs.some((m) => (headed ? /downloading Playwright's Chromium for --headed/ : /downloading Playwright's headless shell/).test(m)));
check((headed ? 'Chromium' : 'the headless shell') + ' installed', logs.includes('browser installed'));
const after = readdirSync(dir);
check('it landed in the browsers dir (' + after.join(', ') + ')', after.some((n) => n.startsWith(want)));

if (browser) {
	const version = browser.version();
	check('the engine started: browser version ' + version, /^\d+\./.test(version));
	const page = await browser.newPage();
	await page.setContent('<p id="x">ok</p>');
	check('a page renders and evaluates', (await page.evaluate(() => document.getElementById('x')?.textContent)) === 'ok');
	await browser.close();
}

// the second start finds the shell it downloaded: no download, even with install off
let again = null;
try {
	again = await launchChromium({ headless: !headed, install: false });
} catch (e) {
	console.log('second launch error: ' + String((e && e.message) || e).split('\n')[0]);
}
check('a second launch finds the download without installing', !!again);
if (again) await again.close();

if (own) rmSync(dir, { recursive: true, force: true });
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
