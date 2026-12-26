import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// The unit layer: every tests/unit/**/*.test.js, in node (no browser, no jsdom). It started (27-I) as modules that
// import nothing; today it holds three kinds of test, and all three belong here as long as a run needs no page:
//   - pure logic: a module and its leaf imports (three.js maths included; about 210 files import three)
//   - app modules through `$lib`, with the stores they write to (svelte/store runs in node; a rune file or a `$app`
//     import does not load here: test what it calls, or drive it in tests/e2e)
//   - source lints: about 100 files read repo files as text and pin a shape (a table row, a call site, a CSS rule).
//     These fail on a file move or a rename for a reason that is not a bug; tests/unit/TEXT-LINTS.md lists them by the
//     path they name (node scripts/unit-text-lints.cjs [path ...]). Look a path up before moving it.
// What keeps it a required, fast CI job: no test here opens a browser, a socket or a timer it waits on for real.
export default defineConfig({
	// 34 R6: `$lib` resolves as it does in the app, so a suite may import the module SDK and
	// the registries its members write to (tests/unit/moduleLifecycle.test.js)
	resolve: {
		alias: {
			$lib: fileURLToPath(new URL('./src/lib', import.meta.url)),
			// no node build: the rule tests read the app's own menus, which reach it
			'@threlte/xr': fileURLToPath(new URL('./tests/unit/rules/xrStub.js', import.meta.url))
		}
	},
	test: {
		include: ['tests/unit/**/*.test.js'],
		// node, not jsdom: a test that needs a DOM belongs in tests/e2e
		environment: 'node',
		// heavy geometry and save-corpus rows take 1 to 16 s when a battery runs beside: the 5 s default went red there
		testTimeout: 30000
	}
});
