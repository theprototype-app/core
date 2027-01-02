// EDIT-15: every storage flag a test page can switch, in ONE table. A flag is a localStorage key
// the app reads; none is dead by call graph, so this table lists them and deletes nothing.
// tests/unit/debugFlags.test.js fails when a `debug*` key is read elsewhere without a row here.
import { safeStorage } from './safeStorage';

/** @type {readonly {key: string, what: string}[]} */
export const DEBUG_FLAGS = Object.freeze([
	{ key: 'debugStores', what: 'master switch: installs the debug hooks and puts the page "under test"' },
	{ key: 'debugPanelPrefetch', what: "'off' skips the idle panel prefetch" },
	{ key: 'debugLazyPanels', what: "'cold' keeps lazy panels unloaded until first use" },
	{ key: 'debugFirstUse', what: "'cold' runs the first-use path" },
	{ key: 'debugSeqCold', what: "'cold' leaves the sequence file unloaded" },
	{ key: 'debugWireProto', what: 'forces the wire protocol version (needs debugStores)' },
	{ key: 'debugFeaturesOff', what: 'comma list of wire features to switch off' },
	{ key: 'debugNoGenPrune', what: "'1' stops render generations from being pruned" },
	{ key: 'debugCinematicSoftware', what: "'1' pretends the adapter is software" },
	{ key: 'debugCinematicNoWater', what: "'1' turns the cinematic water off" },
	{ key: 'debugCinematicNoHairLines', what: "'1' draws long hair as strips in the Cinematic view, not as thin lines" },
	{ key: 'funnelUnderTest', what: "'true' lets the onboarding funnel report under debugStores" },
	{ key: 'playStatsUnderTest', what: "'true' lets play stats report under debugStores" },
	{ key: 'toursUnderTest', what: "'true' lets tours and the first-win quest start by themselves under debugStores" },
	{ key: 'cc0Proxy', what: 'dev override: the CC0 fetch proxy URL' },
	{ key: 'cloudPluginUrl', what: 'dev override: the cloud plugin URL' },
	{ key: 'peerServerConfig', what: 'dev override: the peer server settings (also the first-run marker)' }
]);

/** may this page do `flagKey`'s thing by itself? yes unless debugStores marks it under test, then only when the suite sets the flag to 'true' @param {string} flagKey */
export function allowedUnderTest(flagKey) {
	if (!safeStorage.getItem('debugStores')) return true;
	return safeStorage.getItem(flagKey) === 'true';
}
