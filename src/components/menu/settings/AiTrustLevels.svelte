<script>
	// ai-trust-toast: Settings ▸ AI, one row per AI app (connected now or holding a level): Ask / Allow everything / Bypass,
	// for this session, 1 hour or permanently, with the time left. Only the person's press here (and the ask toast's
	// "Allow everything") sets a level. A consent surface: data-tree-skip, so no AI reads or presses it.
	import { onDestroy } from 'svelte';
	import Section from '../../ui/Section.svelte';
	import SettingRow from '../../ui/SettingRow.svelte';
	import Segmented from '../../ui/Segmented.svelte';
	import Toggle from '../../ui/Toggle.svelte';
	import { connectorState } from '$lib/connector/connectorStore.js';
	import { trustLevels, setTrustLevel, trustBadgeShown, setTrustBadgeShown, namedTrustApp } from '$lib/ai/trustLevel.js';
	import { TRUST_WORDS, secondsLeft } from '$lib/ai/trustLevelCore.js';

	const LEVEL_OPTIONS = ['ask', 'all', 'bypass'].map((v) => ({ value: v, label: TRUST_WORDS.levels[/** @type {'ask'|'all'|'bypass'} */ (v)], title: TRUST_WORDS.levelSub[/** @type {'ask'|'all'|'bypass'} */ (v)] }));
	const DURATION_OPTIONS = ['session', 'hour', 'always'].map((v) => ({ value: v, label: TRUST_WORDS.durations[/** @type {'session'|'hour'|'always'} */ (v)] }));

	/** the clock the time left reads (ticks while the card is open) */
	let now = $state(Date.now());
	const tick = setInterval(() => (now = Date.now()), 15000);
	onDestroy(() => clearInterval(tick));

	/** the apps to list: every named app connected now, and every app holding a level */
	const apps = $derived.by(() => {
		const names = new Set();
		for (const c of $connectorState.connections ?? []) if (c?.app && namedTrustApp(c.app)) names.add(c.app);
		if ($connectorState.phase === 'connected' && namedTrustApp($connectorState.who)) names.add($connectorState.who);
		for (const r of $trustLevels) if (namedTrustApp(r.app)) names.add(r.app);
		return [...names].sort();
	});
	/** @param {string} app */
	const rowOf = (app) => $trustLevels.find((r) => r.app === app);
	/** the duration each row shows (a held level's own, else what the person picked, else this session) @type {Record<string, string>} */
	let picked = $state({});
	/** @param {string} app */
	function durationOf(app) {
		const r = rowOf(app);
		if (r) return r.until === -1 ? 'session' : r.until === 0 ? 'always' : 'hour';
		return picked[app] ?? 'session';
	}
	/** @param {string} app */
	function leftWords(app) {
		const r = rowOf(app);
		if (!r) return 'Asks before each new kind of action.';
		const left = secondsLeft(r.until, now);
		const when = r.until === -1 ? 'until this tab closes' : left === null ? 'permanently' : Math.max(1, Math.ceil(left / 60)) + ' min left';
		return TRUST_WORDS.levelSub[r.level] + ' ' + TRUST_WORDS.durations[durationOf(app) === 'always' ? 'always' : durationOf(app) === 'hour' ? 'hour' : 'session'] + ', ' + when + '.';
	}
	/** @param {string} app @param {string} level */
	const setLevel = (app, level) => setTrustLevel(app, level, durationOf(app));
	/** @param {string} app @param {string} d */
	function setDuration(app, d) {
		picked = { ...picked, [app]: d };
		const r = rowOf(app);
		if (r) setTrustLevel(app, r.level, d);
	}
	/** @param {string} app */
	const slug = (app) => app.toLowerCase().replace(/[^a-z0-9]+/g, '-');
</script>

<div data-tree-skip>
	<Section variant="card" label="How much AI apps may do without asking" badge="This device">
		{#if !apps.length}
			<p class="ai-card-desc" id="ai-trust-none">Connect an AI app to choose how much it may do without asking.</p>
		{/if}
		{#each apps as app (app)}
			<SettingRow id={'row-ai-trust-' + slug(app)} label={app} description={leftWords(app)}>
				<div class="ai-trust-controls" data-ai-trust-app={app}>
					<Segmented id={'ai-trust-level-' + slug(app)} label={app + ' level'} options={LEVEL_OPTIONS} value={rowOf(app)?.level ?? 'ask'} onchange={(v) => setLevel(app, v)} />
					<Segmented id={'ai-trust-duration-' + slug(app)} label={app + ' for how long'} options={DURATION_OPTIONS} value={durationOf(app)} onchange={(v) => setDuration(app, v)} />
				</div>
			</SettingRow>
		{/each}
		<SettingRow id="row-ai-trust-destructive" label="Allow everything still asks before" description={TRUST_WORDS.destructive.join(', ') + '. Bypass asks before none of these.'} />
		<SettingRow id="row-ai-trust-always" label="Every level asks before" description={TRUST_WORDS.alwaysAsk.join(', ') + '. Sign-in, account, settings, consent and payment stay out of reach at every level.'} />
		<SettingRow id="row-ai-trust-badge" label={TRUST_WORDS.badgeSwitch} description="A badge on the bar names each AI app on Bypass. Click it to come back here.">
			<Toggle id="ai-trust-badge" label={TRUST_WORDS.badgeSwitch} checked={$trustBadgeShown} onchange={(on) => setTrustBadgeShown(on)} />
		</SettingRow>
	</Section>
</div>
