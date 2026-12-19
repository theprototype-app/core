<script>
	// ai-trust-toast: Settings ▸ AI, one row per AI app (connected now or holding a level): Ask / Allow everything / Bypass,
	// for this session, 1 hour or permanently, with the time left. Only the person's press here (and the ask toast's
	// "Allow everything") sets a level. A consent surface: data-tree-skip, so no AI reads or presses it.
	// Owner 19 Dec: each app row has a folded Safety section (asks that stay on above the level; master "Bypass
	// everything"), and `assistant` renders the in-app Assistant's ONE level instead (Settings ▸ AI ▸ AI inside the app),
	// with the same durations and Safety without the credits row.
	import { onDestroy } from 'svelte';
	import Section from '../../ui/Section.svelte';
	import SettingRow from '../../ui/SettingRow.svelte';
	import Segmented from '../../ui/Segmented.svelte';
	import Toggle from '../../ui/Toggle.svelte';
	import { connectorState } from '$lib/connector/connectorStore.js';
	import { trustLevels, setTrustLevel, trustBadgeShown, setTrustBadgeShown, namedTrustApp, trustSafety, setTrustSafety, assistantTrust, setAssistantLevel, setAssistantSafety } from '$lib/ai/trustLevel.js';
	import { TRUST_WORDS, SAFETY_ROWS, ASSISTANT_SAFETY_ROWS, secondsLeft } from '$lib/ai/trustLevelCore.js';

	/** @type {{assistant?: boolean}} */
	let { assistant = false } = $props();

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
	/** @param {{level: 'all' | 'bypass', until: number} | undefined} r @param {string} d */
	function wordsOf(r, d) {
		if (!r) return 'Asks before each new kind of action.';
		const left = secondsLeft(r.until, now);
		const when = r.until === -1 ? 'until this tab closes' : left === null ? 'permanently' : Math.max(1, Math.ceil(left / 60)) + ' min left';
		return TRUST_WORDS.levelSub[r.level] + ' ' + TRUST_WORDS.durations[d === 'always' ? 'always' : d === 'hour' ? 'hour' : 'session'] + ', ' + when + '.';
	}
	/** @param {string} app */
	const leftWords = (app) => wordsOf(rowOf(app), durationOf(app));

	// ---- the Assistant (one level, not per provider or model)
	let assistantPicked = $state('session');
	const assistantRow = $derived($assistantTrust.level === 'ask' ? undefined : { level: /** @type {'all' | 'bypass'} */ ($assistantTrust.level), until: $assistantTrust.until });
	const assistantDuration = $derived(assistantRow ? (assistantRow.until === -1 ? 'session' : assistantRow.until === 0 ? 'always' : 'hour') : assistantPicked);
	/** @param {string} d */
	function setAssistantDuration(d) {
		assistantPicked = d;
		if ($assistantTrust.level !== 'ask') setAssistantLevel($assistantTrust.level, d);
	}
	/** the rows' on/off: true = the row asks @param {string[]} off @param {readonly string[]} rows */
	const rowsOf = (off, rows) => rows.map((r) => ({ row: r, asks: !off.includes(r) }));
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

{#snippet safety(/** @type {string} */ key, /** @type {string} */ name, /** @type {string[]} */ off, /** @type {readonly string[]} */ rows, /** @type {(row: string, asks: boolean) => void} */ set)}
	{@const list = rowsOf(off, rows)}
	{@const master = list.every((x) => !x.asks)}
	<details class="ai-trust-safety" id={'ai-trust-safety-' + key} data-tree-skip>
		<summary id={'ai-trust-safety-' + key + '-summary'}>{TRUST_WORDS.safety.title}: {TRUST_WORDS.safety.summary}</summary>
		<SettingRow id={'row-ai-trust-safety-' + key + '-all'} label={TRUST_WORDS.safety.master} description={TRUST_WORDS.safety.masterSub}>
			<Toggle id={'ai-trust-safety-' + key + '-all'} label={name + ': ' + TRUST_WORDS.safety.master} checked={master} onchange={(on) => set('all', !on)} />
		</SettingRow>
		{#each list as x (x.row)}
			<SettingRow id={'row-ai-trust-safety-' + key + '-' + x.row} label={TRUST_WORDS.safety.rows[/** @type {'removing'|'credits'|'pictures'} */ (x.row)]} description={TRUST_WORDS.safety.rowSub[/** @type {'removing'|'credits'|'pictures'} */ (x.row)]}>
				<Toggle id={'ai-trust-safety-' + key + '-' + x.row} label={name + ': ' + TRUST_WORDS.safety.rows[/** @type {'removing'|'credits'|'pictures'} */ (x.row)]} checked={x.asks} onchange={(on) => set(x.row, on)} />
			</SettingRow>
		{/each}
	</details>
{/snippet}

{#if assistant}
<div data-tree-skip>
	<Section variant="card" label={TRUST_WORDS.assistant.title} badge="This device">
		<SettingRow id="row-ai-trust-assistant" label={TRUST_WORDS.assistant.name} description={wordsOf(assistantRow, assistantDuration) + ' ' + TRUST_WORDS.assistant.sub}>
			<div class="ai-trust-controls" data-ai-trust-app="assistant">
				<Segmented id="ai-trust-level-assistant" label="Assistant level" options={LEVEL_OPTIONS} value={$assistantTrust.level} onchange={(v) => setAssistantLevel(v, assistantDuration)} />
				<Segmented id="ai-trust-duration-assistant" label="Assistant for how long" options={DURATION_OPTIONS} value={assistantDuration} onchange={setAssistantDuration} />
			</div>
		</SettingRow>
		{@render safety('assistant', 'Assistant', $assistantTrust.off, ASSISTANT_SAFETY_ROWS, setAssistantSafety)}
	</Section>
</div>
{/if}
{:else}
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
			{@render safety(slug(app), app, $trustSafety[app] ?? [], SAFETY_ROWS, (row, asks) => setTrustSafety(app, row, asks))}
		{/each}
		<SettingRow id="row-ai-trust-always" label="Never at any level" description="Sign-in, account, settings, consent and payment stay out of reach at every level." />
		<SettingRow id="row-ai-trust-badge" label={TRUST_WORDS.badgeSwitch} description="A badge on the bar names each AI app on Bypass. Click it to come back here.">
			<Toggle id="ai-trust-badge" label={TRUST_WORDS.badgeSwitch} checked={$trustBadgeShown} onchange={(on) => setTrustBadgeShown(on)} />
		</SettingRow>
	</Section>
</div>
{/if}
