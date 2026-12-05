// playwright-core's CLI path: how the bridge downloads a browser on a machine without Chromium.
// v1.92.1 resolved 'playwright-core/cli.js', a subpath playwright-core's exports map does not list,
// so the bridge died at launch with ERR_PACKAGE_PATH_NOT_EXPORTED. Pure: no network.
// Run: node test/pwcli.test.mjs   (the real download: node test/install-shell.mjs)
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { installCommand, playwrightCli } from '../src/browserEngine.js';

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

const here = dirname(fileURLToPath(import.meta.url));
const pkgDir = join(here, '..');
const require = createRequire(join(pkgDir, 'package.json'));
const ours = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
const pwPkgPath = require.resolve('playwright-core/package.json');
const pwRoot = dirname(pwPkgPath);
const pw = JSON.parse(readFileSync(pwPkgPath, 'utf8'));

// --- the CLI the bridge spawns ---
let cli = '';
let threw = null;
try {
	cli = playwrightCli();
} catch (e) {
	threw = e;
}
check('playwrightCli() resolves under the installed playwright-core' + (threw ? ' (' + threw.message + ')' : ''), !threw && !!cli);
check('the installed playwright-core is the pinned one (' + pw.version + ' vs ' + ours.dependencies['playwright-core'] + ')', pw.version === ours.dependencies['playwright-core']);
check('the CLI file exists', !!cli && existsSync(cli));
check('the CLI sits inside the playwright-core package root', !!cli && !relative(pwRoot, cli).startsWith('..') && relative(pwRoot, cli).split(sep).length === 1);
check('the CLI is the package\'s declared bin', !!cli && cli === join(pwRoot, typeof pw.bin === 'string' ? pw.bin : pw.bin['playwright-core']));

// --- the trap itself: a subpath the exports map does not list ---
const exported = Object.keys(pw.exports || {});
check('./package.json is exported (how playwrightCli finds the root)', exported.includes('./package.json'));
if (!exported.includes('./cli.js')) {
	let code = '';
	try {
		require.resolve('playwright-core/cli.js');
	} catch (e) {
		code = /** @type {any} */ (e).code;
	}
	check('require.resolve(\'playwright-core/cli.js\') is refused by this playwright-core (the v1.92.1 bug): ' + code, code === 'ERR_PACKAGE_PATH_NOT_EXPORTED');
}

// no source file reaches into playwright-core through a subpath the exports map does not list
const offenders = [];
const walk = (d) => {
	for (const f of readdirSync(d, { withFileTypes: true })) {
		const p = join(d, f.name);
		if (f.isDirectory()) walk(p);
		else if (/\.(m?js|cjs)$/.test(f.name)) {
			const src = readFileSync(p, 'utf8');
			for (const m of src.matchAll(/['"`]playwright-core\/([^'"`]+)['"`]/g)) {
				if (!exported.includes('./' + m[1])) offenders.push(relative(pkgDir, p) + ': playwright-core/' + m[1]);
			}
		}
	}
};
walk(join(pkgDir, 'src'));
check('src/ names no unexported playwright-core subpath' + (offenders.length ? ' (' + offenders.join(', ') + ')' : ''), offenders.length === 0);

// --- guard for a playwright-core bump: cli.js at the root, and it still installs the headless shell ---
check('guard: playwright-core ships cli.js at its package root', existsSync(join(pwRoot, 'cli.js')));
let help = '';
try {
	help = execFileSync(process.execPath, [cli || join(pwRoot, 'cli.js'), 'install', '--help'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
} catch (e) {
	help = String(/** @type {any} */ (e).stdout || '');
}
check('guard: `cli.js install` still takes --only-shell', /--only-shell/.test(help));

// --- the hand-run command is pinned to the installed playwright-core ---
check('install hint, headless: ' + installCommand(true), installCommand(true) === 'npx -y playwright-core@' + pw.version + ' install --only-shell chromium');
check('install hint, --headed needs the full Chromium: ' + installCommand(false), installCommand(false) === 'npx -y playwright-core@' + pw.version + ' install chromium');

// --- a missing CLI is a clear error, not a stack trace ---
const fake = mkdtempSync(join(tmpdir(), 'tp-pwcli-'));
try {
	mkdirSync(join(fake, 'playwright-core'));
	writeFileSync(join(fake, 'playwright-core', 'package.json'), JSON.stringify({ name: 'playwright-core', version: '9.9.9', bin: { 'playwright-core': 'cli.js' } }));
	let msg = '';
	try {
		playwrightCli({ resolve: (id) => (id === 'playwright-core/package.json' ? join(fake, 'playwright-core', 'package.json') : '') });
	} catch (e) {
		msg = /** @type {any} */ (e).message;
	}
	check('no CLI on disk: the error names the manual install command pinned to that version', msg.includes('npx -y playwright-core@9.9.9 install --only-shell chromium'));
} finally {
	rmSync(fake, { recursive: true, force: true });
}

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
