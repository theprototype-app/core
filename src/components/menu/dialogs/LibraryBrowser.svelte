<script>
	// 116: the community library inside Templates > Community: kit cards for one kind, and the LISTING VIEW of
	// one kit. Presentation only; what a row may show is decided in $lib/community/libraryBrowse.js (every field
	// is plain capped text, pictures are https or absent) and the readme is built as DOM nodes by
	// libraryReadme.js (never an HTML string; there is no {@html} in this file).
	//
	// Nothing here adds a kit. The buttons hand two ids (the listing and the version number) to the install
	// path, which fetches and checks the bytes itself and shows its own card; the person's press there decides.
	import { untrack } from 'svelte';
	import Icon from '../../ui/Icon.svelte';
	import { LIBRARY_SORTS, REPORT_REASONS, REPORT_TEXT_MAX, searchLibrary, readListing, reportKit, kitActions, insideWords } from '$lib/community/libraryBrowse.js';
	import { parseReadme, renderReadme } from '$lib/community/libraryReadme.js';

	/** @type {{provider: any, kind: string, q?: string, item?: string, quiet?: boolean}} */
	let { provider, kind, q = '', item = $bindable(''), quiet = false } = $props();

	// a11y: a kit card's press opens its listing with the focus inside it (the card is gone), and Back gives the focus
	// to that card again (the grid may be a fresh instance that loads first, so the lookup waits a few frames)
	let fromKit = '';
	/** @param {string} sel */
	function focusSoon(sel) {
		let n = 0;
		const go = () => {
			const el = document.querySelector(sel);
			if (el instanceof HTMLElement) el.focus();
			else if (++n < 120) requestAnimationFrame(go);
		};
		requestAnimationFrame(go);
	}
	/** @param {string} id */
	function openKit(id) {
		fromKit = id;
		item = id;
		focusSoon('#kit-back');
	}
	function goBack() {
		const back = fromKit;
		fromKit = '';
		item = '';
		if (back) focusSoon(`#library-browser [data-kit="${CSS.escape(back)}"]`);
	}

	// the install path (its own file, its own card). Present = Add works; a build without it can only read.
	const INSTALL = import.meta.glob('../../../lib/community/communityInstall.js');

	// ---- the cards ----
	let sort = $state(LIBRARY_SORTS[0].id);
	/** @type {any[]} */
	let rows = $state([]);
	let more = $state(false);
	let page = $state(1);
	/** 'loading' | 'ready' | 'error' */
	let phase = $state('loading');
	let busy = $state(false);
	let turn = 0;
	let asked = $state('');

	/** @param {number} nextPage */
	async function fetchPage(nextPage) {
		const mine = ++turn;
		busy = true;
		const answer = await searchLibrary(provider, { q, kind, sort, page: nextPage });
		if (mine !== turn) return;
		busy = false;
		if (answer.error && nextPage === 1) {
			rows = [];
			phase = 'error';
			return;
		}
		const seen = new Set(nextPage === 1 ? [] : rows.map((r) => r.id));
		rows = nextPage === 1 ? answer.items : [...rows, ...answer.items.filter((/** @type {any} */ r) => !seen.has(r.id))];
		more = answer.more;
		page = nextPage;
		asked = q;
		phase = 'ready';
	}
	// a new kind, sort or provider asks at once; typing waits 300 ms (the Community tab's pace)
	$effect(() => {
		void provider;
		void kind;
		void sort;
		untrack(() => {
			phase = 'loading';
			void fetchPage(1);
		});
	});
	let firstQuery = true;
	$effect(() => {
		void q;
		if (firstQuery) {
			firstQuery = false;
			return;
		}
		const t = setTimeout(() => untrack(() => void fetchPage(1)), 300);
		return () => clearTimeout(t);
	});

	// ---- one listing ----
	/** @type {any} */
	let listing = $state(null);
	/** @type {any[]} */
	let versions = $state([]);
	/** 'loading' | 'ready' | 'missing' | 'error' */
	let listingPhase = $state('loading');
	let note = $state('');
	let adding = $state(false);
	let reportOpen = $state(false);
	let reason = $state('');
	let reportText = $state('');
	let reportNote = $state('');
	let reportSent = $state(false);
	let listingTurn = 0;

	async function readItem() {
		const mine = ++listingTurn;
		const id = item;
		listingPhase = 'loading';
		note = '';
		adding = false;
		reportSending = false;
		reportOpen = false;
		reason = '';
		reportText = '';
		reportNote = '';
		reportSent = false;
		const answer = await readListing(provider, id);
		if (mine !== listingTurn) return;
		listing = answer.listing;
		versions = answer.versions;
		listingPhase = answer.error ? 'error' : answer.listing ? 'ready' : 'missing';
	}
	$effect(() => {
		void provider;
		if (item) untrack(() => void readItem());
		else
			untrack(() => {
				// leaving a listing ends its turn: a late answer to its Add or report is dropped
				listingTurn++;
				listing = null;
				adding = false;
				reportSending = false;
			});
	});

	/** the version Add would take: the newest that was not withdrawn */
	const latest = $derived(versions.find((v) => !v.yanked) ?? null);
	const shown = $derived(latest ?? versions[0] ?? null);
	const inside = $derived(shown ? insideWords(shown.contents) : '');
	const canReport = $derived(typeof provider?.report === 'function');

	/** @param {string} as 'scene' | 'mine' | 'open' */
	async function add(as) {
		if (adding || !listing || !latest || listing.hold) return;
		// what the person pressed on, fixed NOW: nothing read after an await may change what is asked for
		const mine = listingTurn;
		const ask = { item: listing.id, version: latest.version, versionId: latest.id, as };
		if (!kitActions(listing.kind).some((a) => a.as === as)) return;
		const load = Object.values(INSTALL)[0];
		if (!load) {
			note = 'Adding kits is not available in this build.';
			return;
		}
		adding = true;
		note = '';
		let words = '';
		try {
			/** @type {any} */
			const path = await load();
			// ids only: the install path reads the record and the bytes itself, and asks the person
			const answer = await path.requestKitInstall(ask);
			const result = answer?.result;
			if (result === 'added') words = as === 'mine' ? 'Added to My nodes.' : as === 'open' ? 'Opened.' : 'Added to the scene.';
			else if (result === 'busy') words = 'Another question is open. Answer it first.';
			else if (result !== 'declined') words = typeof answer?.text === 'string' && answer.text ? answer.text.slice(0, 200) : 'This kit was not added.';
		} catch (e) {
			console.warn('kit install failed:', e);
			words = 'This kit was not added.';
		}
		// the answer belongs to the listing it was asked on; another listing on screen is not told about it
		if (mine !== listingTurn) return;
		adding = false;
		note = words;
	}

	let reportSending = $state(false);
	async function sendReport() {
		if (reportSent || reportSending || !listing) return;
		const mine = listingTurn;
		reportSending = true;
		const answer = await reportKit(provider, listing.id, reason, reportText);
		if (mine !== listingTurn) return;
		reportSending = false;
		reportNote = answer.text;
		reportSent = answer.ok;
	}

	/** The readme as DOM nodes (createElement + textContent), rebuilt when the text changes.
	 * @param {HTMLElement} node @param {string} text */
	function readme(node, text) {
		const draw = (/** @type {string} */ t) => node.replaceChildren(renderReadme(parseReadme(t), node.ownerDocument));
		draw(text);
		return { update: draw };
	}
	/** a picture that does not load hides itself @param {Event} e */
	const hidePicture = (e) => /** @type {HTMLElement} */ (e.currentTarget).setAttribute('hidden', '');
	const KIND_WORD = /** @type {Record<string, string>} */ ({ node: 'Node', system: 'System', scene: 'Scene' });
</script>

{#if item}
	<section id="kit-listing" class="lib-listing" data-item={item} data-phase={listingPhase} aria-label={listing?.title || 'Kit'}>
		<button id="kit-back" class="lib-btn" onclick={goBack}><Icon name="chevron-left" size={16} aria-hidden="true" /> Back</button>
		{#if listingPhase === 'loading'}
			<p class="lib-faint" role="status">Loading…</p>
		{:else if listingPhase === 'error'}
			<p id="kit-error" class="lib-faint" role="status">Couldn't reach the community library. Check your connection.</p>
			<button id="kit-retry" class="lib-btn" onclick={readItem}><Icon name="refresh-cw" size={16} aria-hidden="true" /> Retry</button>
		{:else if !listing}
			<p id="kit-missing" class="lib-faint" role="status">This kit is not in the community library.</p>
		{:else}
			<header class="lib-head">
				<h3 id="kit-title" class="lib-title">{listing.title}</h3>
				<p id="kit-by" class="lib-meta">
					{KIND_WORD[listing.kind]}{#if listing.handle}&nbsp;by @{listing.handle}{/if}{#if listing.joined}&nbsp;(joined {listing.joined}){/if}{#if shown}, version {shown.version}{/if}{#if shown?.license}, licence {shown.license}{/if}
					{#if listing.official}<span id="kit-official" class="lib-tag">Official</span>{/if}
				</p>
				{#if listing.summary}<p id="kit-summary" class="lib-summary">{listing.summary}</p>{/if}
				{#if listing.tags.length}
					<p class="lib-tags">{#each listing.tags as tag, i (i)}<span class="lib-tag">{tag}</span>{/each}</p>
				{/if}
			</header>
			{#if listing.shots.length}
				<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
				<div id="kit-shots" class="lib-shots tp-noscrollbar overflow-x-auto" role="region" aria-label="Pictures" tabindex="0">
					{#each listing.shots as shot, i (i)}
						<img src={shot} alt="" loading="lazy" referrerpolicy="no-referrer" onerror={hidePicture} />
					{/each}
				</div>
				<p class="lib-faint">Pictures supplied by the author.</p>
			{/if}
			<p id="kit-trust" class="lib-meta">From the community library: nobody has checked it. Adding it always asks you first, and its code runs in the sandbox.</p>
			{#if listing.hold}
				<p id="kit-hold" class="lib-notice">This kit is under review. It can be read, not added.</p>
			{:else if !latest}
				<p id="kit-hold" class="lib-notice">This kit has no version that can be added.</p>
			{/if}
			<div class="lib-actions">
				{#each kitActions(listing.kind) as action, index (action.as)}
					<button class="lib-btn" class:lib-btn-main={index === 0} data-kit-add={action.as} disabled={adding || listing.hold || !latest} onclick={() => add(action.as)}>{action.label}</button>
				{/each}
				{#if canReport}
					<button id="kit-report" class="lib-btn lib-btn-quiet" aria-expanded={reportOpen} onclick={() => (reportOpen = !reportOpen)}><Icon name="flag" size={16} aria-hidden="true" /> Report</button>
				{/if}
			</div>
			{#if note}<p id="kit-note" class="lib-notice" role="status">{note}</p>{/if}
			{#if reportOpen}
				<div id="kit-report-form" class="lib-report" role="group" aria-label="Report this kit">
					<div class="lib-reasons">
						{#each REPORT_REASONS as r (r.id)}
							<button class="lib-chip" class:active={reason === r.id} data-reason={r.id} aria-pressed={reason === r.id} disabled={reportSent} onclick={() => (reason = r.id)}>{r.label}</button>
						{/each}
					</div>
					<textarea id="kit-report-text" class="lib-text" rows="2" maxlength={REPORT_TEXT_MAX} placeholder="What is wrong? (optional)" aria-label="What is wrong? (optional)" disabled={reportSent} bind:value={reportText}></textarea>
					<div class="lib-actions">
						<button id="kit-report-send" class="lib-btn" disabled={!reason || reportSent || reportSending} onclick={sendReport}>Send report</button>
						{#if reportNote}<span id="kit-report-note" class="lib-faint" role="status">{reportNote}</span>{/if}
					</div>
				</div>
			{/if}
			{#if shown}
				<h4 class="lib-sub">Inside</h4>
				<p id="kit-inside" class="lib-meta">{inside || 'Nothing listed.'}</p>
				{#if shown.contents.needs.length}
					<p id="kit-needs" class="lib-meta">Needs {shown.contents.needs.length === 1 ? 'the module' : 'the modules'}: {shown.contents.needs.map((/** @type {any} */ m) => m.id + (m.version ? ' ' + m.version : '')).join(', ')}. You are asked before a module is loaded.</p>
				{/if}
			{/if}
			<h4 class="lib-sub">Versions</h4>
			{#if versions.length}
				<ul id="kit-versions" class="lib-versions">
					{#each versions as v, i (i)}
						<li data-version={v.version}>
							<span class="lib-version">{v.version}</span>
							{#if v.day}<span class="lib-faint">{v.day}</span>{/if}
							{#if v.yanked}<span class="lib-tag">Withdrawn</span>{/if}
							{#if v.changes}<span class="lib-changes">{v.changes}</span>{/if}
						</li>
					{/each}
				</ul>
			{:else}
				<p class="lib-faint">No versions yet.</p>
			{/if}
			{#if shown?.readme}
				<h4 class="lib-sub">Readme</h4>
				<p class="lib-faint">Written by the author.</p>
				<div id="kit-readme" class="lib-readme" use:readme={shown.readme}></div>
			{/if}
		{/if}
	</section>
{:else if !(quiet && phase === 'ready' && !rows.length) && !(quiet && phase !== 'ready')}
	<section id="library-browser" data-kind={kind} data-phase={phase}>
		{#if quiet}<h3 class="lib-sub">Scene kits</h3>{/if}
		<div id="library-sorts" class="lib-reasons" role="group" aria-label="Sort kits">
			{#each LIBRARY_SORTS as s (s.id)}
				<button class="lib-chip" class:active={sort === s.id} data-sort={s.id} aria-pressed={sort === s.id} onclick={() => (sort = s.id)}>{s.label}</button>
			{/each}
			{#if busy && phase === 'ready'}<span id="library-searching" class="lib-faint" aria-live="polite">Searching…</span>{/if}
		</div>
		{#if phase === 'loading'}
			<p class="lib-faint">Loading…</p>
		{:else if phase === 'error'}
			<div id="library-error" class="lib-empty">
				<p>Couldn't reach the community library. Check your connection.</p>
				<button id="library-retry" class="lib-btn" onclick={() => fetchPage(1)}><Icon name="refresh-cw" size={16} aria-hidden="true" /> Retry</button>
			</div>
		{:else if !rows.length}
			<p id="library-empty" class="lib-empty">{asked ? `No kits match “${asked}”.` : 'No kits here yet.'}</p>
		{:else}
			<div class="lib-grid">
				{#each rows as row, i (i)}
					<button class="lib-card" data-kit={row.id} onclick={() => openKit(row.id)}>
						<span class="lib-thumb">
							{#if row.thumb}<img src={row.thumb} alt="" loading="lazy" referrerpolicy="no-referrer" onerror={hidePicture} />{/if}
						</span>
						<span class="lib-card-title">{row.title}</span>
						{#if row.summary}<span class="lib-card-summary">{row.summary}</span>{/if}
						<span class="lib-faint">
							{#if row.handle}@{row.handle}{/if}{#if row.version}&nbsp;{row.version}{/if}{#if row.license}&nbsp;· {row.license}{/if}
							{#if row.official}<span class="lib-tag">Official</span>{/if}
						</span>
					</button>
				{/each}
			</div>
			{#if more}
				<button id="library-more" class="lib-btn lib-more" disabled={busy} onclick={() => fetchPage(page + 1)}>More</button>
			{/if}
		{/if}
	</section>
{/if}

<style>
	.lib-listing {
		display: flex;
		flex-direction: column;
		gap: 8px;
		align-items: flex-start;
	}
	.lib-title {
		margin: 0;
		font-size: var(--fs-panel-title);
		color: var(--text);
		overflow-wrap: anywhere;
	}
	.lib-head {
		display: flex;
		flex-direction: column;
		gap: 4px;
	}
	.lib-meta,
	.lib-summary,
	.lib-faint,
	.lib-notice {
		margin: 0;
		font-size: var(--fs-desc);
		overflow-wrap: anywhere;
	}
	.lib-summary {
		color: var(--text);
	}
	.lib-meta {
		color: var(--text-2);
	}
	.lib-faint {
		color: var(--text-faint);
	}
	.lib-notice {
		padding: 6px 10px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-input);
		color: var(--text);
	}
	.lib-sub {
		margin: 8px 0 0;
		font-size: var(--fs-desc);
		font-weight: 600;
		color: var(--text);
	}
	.lib-tags,
	.lib-reasons,
	.lib-actions {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 6px;
		margin: 0;
	}
	.lib-reasons {
		margin-bottom: 8px;
	}
	.lib-tag {
		padding: 0 6px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-pill);
		font-size: var(--fs-desc);
		color: var(--text-2);
	}
	.lib-shots {
		display: flex;
		gap: 8px;
		max-width: 100%;
	}
	.lib-shots img {
		height: 140px;
		border-radius: var(--radius-input);
		border: 1px solid var(--border);
	}
	.lib-btn,
	.lib-chip {
		display: inline-flex;
		align-items: center;
		gap: 4px;
		height: var(--control-h-sm);
		padding: 0 10px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-input);
		background: transparent;
		color: var(--text);
		font: inherit;
		font-size: var(--fs-desc);
		cursor: pointer;
	}
	.lib-chip {
		padding: 0 12px;
		border-radius: var(--radius-pill);
		color: var(--text-2);
	}
	.lib-btn:hover:not(:disabled),
	.lib-chip:hover:not(:disabled) {
		background: var(--surface-hover);
	}
	.lib-btn:disabled,
	.lib-chip:disabled {
		opacity: 0.5;
		cursor: default;
	}
	.lib-btn-main,
	.lib-chip.active {
		border-color: var(--accent);
		background: var(--accent-soft);
		color: var(--accent-soft-text);
	}
	.lib-btn-quiet {
		border-color: transparent;
		color: var(--text-2);
	}
	.lib-more {
		margin-top: 12px;
	}
	.lib-report {
		display: flex;
		flex-direction: column;
		gap: 6px;
		width: 100%;
		padding: 8px;
		border: 1px solid var(--border);
		border-radius: var(--radius-input);
	}
	.lib-text {
		width: 100%;
		padding: 6px 8px;
		border: 1px solid var(--border-strong);
		border-radius: var(--radius-input);
		background: transparent;
		color: var(--text);
		font: inherit;
		font-size: var(--fs-desc);
		resize: vertical;
	}
	.lib-versions {
		margin: 0;
		padding: 0;
		list-style: none;
		font-size: var(--fs-desc);
		color: var(--text-2);
	}
	.lib-versions li {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		padding: 2px 0;
	}
	.lib-version {
		font-family: var(--font-ui-mono);
		color: var(--text);
	}
	.lib-changes {
		flex-basis: 100%;
		white-space: pre-line;
		overflow-wrap: anywhere;
	}
	.lib-readme {
		width: 100%;
		padding: 8px 12px;
		border: 1px solid var(--border);
		border-radius: var(--radius-input);
		font-size: var(--fs-desc);
		color: var(--text);
		overflow-wrap: anywhere;
	}
	.lib-readme :global(pre) {
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		padding: 6px 8px;
		border-radius: var(--radius-input);
		background: var(--surface-hover);
	}
	.lib-readme :global(a) {
		color: var(--accent-text);
		text-decoration: underline;
	}
	.lib-readme :global(ul),
	.lib-readme :global(ol) {
		padding-left: 20px;
		list-style: revert;
	}
	.lib-readme :global(p),
	.lib-readme :global(h3),
	.lib-readme :global(h4),
	.lib-readme :global(h5) {
		margin: 6px 0;
	}
	.lib-readme :global(h3),
	.lib-readme :global(h4),
	.lib-readme :global(h5) {
		font-weight: 600;
	}
	.lib-grid {
		display: grid;
		grid-template-columns: repeat(2, minmax(0, 1fr));
		gap: 12px;
	}
	.lib-shots:focus-visible {
		outline: 2px solid var(--accent);
		outline-offset: 2px;
	}
	/* a touch screen wider than the phone breakpoint (Find N6 unfolded, a tablet) still needs 44 px targets:
	   --control-h-sm is 44 only under 640 px width */
	@media (pointer: coarse) {
		.lib-btn,
		.lib-chip {
			height: 44px;
		}
	}
	@media (min-width: 768px) {
		.lib-grid {
			grid-template-columns: repeat(3, minmax(0, 1fr));
		}
	}
	.lib-card {
		display: flex;
		flex-direction: column;
		gap: 4px;
		padding: 0 0 8px;
		border: 1px solid var(--border);
		border-radius: var(--radius-card);
		background: transparent;
		color: var(--text);
		font: inherit;
		text-align: left;
		cursor: pointer;
		overflow: hidden;
	}
	.lib-card:hover,
	.lib-card:focus-visible {
		border-color: var(--accent);
	}
	.lib-card > :not(.lib-thumb) {
		padding: 0 8px;
	}
	.lib-thumb {
		display: block;
		aspect-ratio: 16 / 9;
		background: var(--surface-hover);
	}
	.lib-thumb img {
		width: 100%;
		height: 100%;
		object-fit: cover;
	}
	.lib-card-title {
		font-size: var(--fs-desc);
		font-weight: 600;
		overflow-wrap: anywhere;
	}
	.lib-card-summary {
		font-size: var(--fs-desc);
		color: var(--text-2);
		display: -webkit-box;
		-webkit-line-clamp: 2;
		line-clamp: 2;
		-webkit-box-orient: vertical;
		overflow: hidden;
	}
	.lib-empty {
		display: flex;
		flex-direction: column;
		align-items: center;
		gap: 8px;
		margin: 0;
		padding: 24px;
		border: 1px dashed var(--border-strong);
		border-radius: var(--radius-card);
		font-size: var(--fs-desc);
		color: var(--text-2);
		text-align: center;
	}
</style>
