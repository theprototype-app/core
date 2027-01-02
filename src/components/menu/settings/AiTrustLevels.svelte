<script>
	// ai-trust-toast: Settings ▸ AI ▸ PERMISSIONS (owner change 19 Dec), the page's first section. By default ONE level for
	// every AI (Ask / Allow everything / Bypass; this session, 1 hour or permanently) with one folded Safety (master
	// "Bypass everything" + rows). "Set per connected app" (default off) shows a row per AI instead: Your Assistant (no
	// credits row), then each connected app, each with its own level and Safety. The badge switch lives here only.
	// Only the person's press here (and the ask toast's "Allow everything") sets a level. A consent surface:
	// data-tree-skip, so no AI reads or presses it. No <style> (build files): menu.css .ai-trust-safety.
	import { onDestroy } from 'svelte';
	import Section from '../../ui/Section.svelte';
	import SettingRow from '../../ui/SettingRow.svelte';
	import Segmented from '../../ui/Segmented.svelte';
	import Toggle from '../../ui/Toggle.svelte';
	import Button from '../../ui/Button.svelte';
	import { connectorState } from '$lib/connector/connectorStore.js';
	import {
		trustLevels,
		setTrustLevel,
		trustBadgeShown,
		setTrustBadgeShown,
		namedTrustApp,
		trustSafety,
		setTrustSafety,
		assistantTrust,
		setAssistantLevel,
		setAssistantSafety,
		globalTrust,
		trustSafetyFold,
		setGlobalLevel,
		setGlobalSafety,
		setPerApp,
		askInEveryTab
	} from '$lib/ai/trustLevel.js';
	import { TRUST_WORDS, SAFETY_ROWS, ASSISTANT_SAFETY_ROWS, secondsLeft } from '$lib/ai/trustLevelCore.js';

	/** @typedef {'ask' | 'all' | 'bypass'} Level */
	/** @typedef {'removing' | 'credits' | 'pictures'} Row */
	/** @typedef {{key: string, name: string, level: Level, until: number, off: string[], rows: readonly Row[], duration: string,
	 *   setLevel: (l: string) => void, setDuration: (d: string) => void, setRow: (row: string, asks: boolean) => void}} Ai */

	const LEVEL_OPTIONS = ['ask', 'all', 'bypass'].map((v) => ({ value: v, label: TRUST_WORDS.levels[/** @type {Level} */ (v)], title: TRUST_WORDS.levelSub[/** @type {Level} */ (v)] }));
	// Bypass only: 1 hour (the default) / Until reload / Permanent; Allow everything lasts until the tab closes
	const DURATION_OPTIONS = ['hour', 'session', 'always'].map((v) => ({ value: v, label: TRUST_WORDS.durations[/** @type {'session'|'hour'|'always'} */ (v)] }));

	/** the clock the time left reads (ticks while the card is open) */
	let now = $state(Date.now());
	const tick = setInterval(() => (now = Date.now()), 15000);
	onDestroy(() => clearInterval(tick));

	/** "Ask in every tab" was pressed a moment ago: the button says so (this tab may have been at Ask already) */
	let asked = $state(false);
	/** @type {ReturnType<typeof setTimeout> | undefined} */
	let askedTimer;
	onDestroy(() => clearTimeout(askedTimer));
	function askEverywhere() {
		askInEveryTab();
		asked = true;
		clearTimeout(askedTimer);
		askedTimer = setTimeout(() => (asked = false), 4000);
	}

	/** the duration a row shows when it holds no level: what the person picked last, else this session @type {Record<string, string>} */
	let picked = $state({});
	/** @param {string} key @param {number} until @param {Level} level */
	const durationOf = (key, until, level) => (level !== 'bypass' ? (picked[key] ?? 'hour') : until === -1 ? 'session' : until === 0 ? 'always' : 'hour');
	/** @param {Ai} ai */
	function wordsOf(ai) {
		if (ai.level === 'ask') return TRUST_WORDS.levelSub.ask;
		if (ai.level === 'all') return TRUST_WORDS.levelSub.all + ' Until you close this tab.';
		const left = secondsLeft(ai.until, now);
		const when = ai.until === -1 ? 'until this tab closes' : left === null ? 'permanently' : Math.max(1, Math.ceil(left / 60)) + ' min left';
		return TRUST_WORDS.levelSub[ai.level] + ' ' + TRUST_WORDS.durations[/** @type {'session'|'hour'|'always'} */ (ai.duration)] + ', ' + when + '.';
	}
	/** @param {string} app */
	const slug = (app) => app.toLowerCase().replace(/[^a-z0-9]+/g, '-');

	/** the named apps to list: every one connected now, and every one holding a level or Safety rows */
	const apps = $derived.by(() => {
		const names = new Set();
		for (const c of $connectorState.connections ?? []) if (c?.app && namedTrustApp(c.app)) names.add(c.app);
		if ($connectorState.phase === 'connected' && namedTrustApp($connectorState.who)) names.add($connectorState.who);
		for (const r of $trustLevels) if (namedTrustApp(r.app)) names.add(r.app);
		for (const app of Object.keys($trustSafety)) if (namedTrustApp(app)) names.add(app);
		return /** @type {string[]} */ ([...names].sort());
	});

	/** the one level for every AI @type {Ai} */
	const everyAi = $derived.by(() => {
		const g = $globalTrust;
		return {
			key: 'all',
			name: TRUST_WORDS.permissions.everyAi,
			level: g.level,
			until: g.until,
			off: g.off,
			rows: SAFETY_ROWS,
			duration: durationOf('all', g.until, g.level),
			setLevel: (l) => setGlobalLevel(l, durationOf('all', g.until, g.level)),
			setDuration: (d) => {
				picked = { ...picked, all: d };
				if (g.level !== 'ask') setGlobalLevel(g.level, d);
			},
			setRow: setGlobalSafety
		};
	});

	/** "Set per connected app": Your Assistant, then each app @type {Ai[]} */
	const perAi = $derived.by(() => {
		const a = $assistantTrust;
		/** @type {Ai[]} */
		const out = [
			{
				key: 'assistant',
				name: TRUST_WORDS.permissions.assistantRow,
				level: a.level,
				until: a.until,
				off: a.off,
				rows: ASSISTANT_SAFETY_ROWS,
				duration: durationOf('assistant', a.until, a.level),
				setLevel: (l) => setAssistantLevel(l, durationOf('assistant', a.until, a.level)),
				setDuration: (d) => {
					picked = { ...picked, assistant: d };
					if (a.level !== 'ask') setAssistantLevel(a.level, d);
				},
				setRow: setAssistantSafety
			}
		];
		for (const app of apps) {
			const r = $trustLevels.find((x) => x.app === app);
			const level = /** @type {Level} */ (r?.level ?? 'ask');
			const until = r?.until ?? -1;
			const key = slug(app);
			out.push({
				key,
				name: app,
				level,
				until,
				off: $trustSafety[app] ?? [],
				rows: SAFETY_ROWS,
				duration: durationOf(key, until, level),
				setLevel: (l) => setTrustLevel(app, l, durationOf(key, until, level)),
				setDuration: (d) => {
					picked = { ...picked, [key]: d };
					if (level !== 'ask') setTrustLevel(app, level, d);
				},
				setRow: (row, asks) => setTrustSafety(app, row, asks)
			});
		}
		return out;
	});

	const shown = $derived($globalTrust.perApp ? perAi : [everyAi]);
</script>

<div data-tree-skip id="ai-permissions">
	<Section variant="card" label={TRUST_WORDS.permissions.title} badge="This device">
		<p class="ai-card-desc" id="ai-permissions-desc">{TRUST_WORDS.permissions.sub}</p>
		<SettingRow id="row-ai-trust-per-app" label={TRUST_WORDS.permissions.perApp} description={TRUST_WORDS.permissions.perAppSub}>
			<Toggle id="ai-trust-per-app" label={TRUST_WORDS.permissions.perApp} checked={$globalTrust.perApp} onchange={(on) => setPerApp(on)} />
		</SettingRow>
		{#each shown as ai (ai.key)}
			{@const master = ai.rows.every((r) => ai.off.includes(r))}
			<SettingRow id={'row-ai-trust-' + ai.key} label={ai.name} description={wordsOf(ai)}>
				<div class="ai-trust-controls" data-ai-trust-app={ai.name}>
					<Segmented id={'ai-trust-level-' + ai.key} label={ai.name + ' level'} options={LEVEL_OPTIONS} value={ai.level} onchange={(v) => ai.setLevel(v)} />
					{#if ai.level === 'bypass'}<Segmented id={'ai-trust-duration-' + ai.key} label={ai.name + ' for how long'} options={DURATION_OPTIONS} value={ai.duration} onchange={(v) => ai.setDuration(v)} />{/if}
				</div>
			</SettingRow>
			<details class="ai-trust-safety" id={'ai-trust-safety-' + ai.key} open={$trustSafetyFold}>
				<summary id={'ai-trust-safety-' + ai.key + '-summary'}>{TRUST_WORDS.safety.title}: {TRUST_WORDS.safety.summary}</summary>
				<SettingRow id={'row-ai-trust-safety-' + ai.key + '-all'} label={TRUST_WORDS.safety.master} description={TRUST_WORDS.safety.masterSub}>
					<Toggle id={'ai-trust-safety-' + ai.key + '-all'} label={ai.name + ': ' + TRUST_WORDS.safety.master} checked={master} onchange={(on) => ai.setRow('all', !on)} />
				</SettingRow>
				{#each ai.rows as row (row)}
					<SettingRow id={'row-ai-trust-safety-' + ai.key + '-' + row} label={TRUST_WORDS.safety.rows[row]} description={TRUST_WORDS.safety.rowSub[row]}>
						<Toggle id={'ai-trust-safety-' + ai.key + '-' + row} label={ai.name + ': ' + TRUST_WORDS.safety.rows[row]} checked={!ai.off.includes(row)} onchange={(on) => ai.setRow(row, on)} />
					</SettingRow>
				{/each}
			</details>
		{/each}
		{#if $globalTrust.perApp && !apps.length}
			<p class="ai-card-desc" id="ai-trust-none">Connect an AI app to choose how much it may do without asking.</p>
		{/if}
		<SettingRow id="row-ai-trust-ask-all" label="Back to Ask everywhere" description="Every AI asks again, in every open tab of this browser. A level for this session or 1 hour shows only in the tab where you chose it. Safety stays as it is.">
			<Button id="ai-trust-ask-all" size="sm" variant="outline" onclick={askEverywhere}>{asked ? 'Every tab asks' : 'Ask in every tab'}</Button>
		</SettingRow>
		<SettingRow id="row-ai-trust-always" label="Never at any level" description="Sign-in, account, settings, consent and payment stay out of reach at every level." />
		<SettingRow id="row-ai-trust-badge" label={TRUST_WORDS.badgeSwitch} description="A badge on the bar names each AI on Bypass. Click it to come back here.">
			<Toggle id="ai-trust-badge" label={TRUST_WORDS.badgeSwitch} checked={$trustBadgeShown} onchange={(on) => setTrustBadgeShown(on)} />
		</SettingRow>
	</Section>
</div>
