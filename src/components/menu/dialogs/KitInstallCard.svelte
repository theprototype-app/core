<script lang="ts">
	// Plan 116: THE COMMUNITY INSTALL CARD. Its own component on purpose: never askPerson, so no trust level, no
	// "Allow everything", no grant, no voice answer and no AI tool can answer it. A press counts only when the browser
	// says the person made it (isTrusted) and the card has been on screen for 600 ms (communityInstall.answerKitCard
	// checks both again). It never takes keyboard focus by itself, sits above the HUD, modals and popups
	// (--z-consent, check:zindex), and shows one card at a time. Every word comes from installCore.cardModel.
	import { kitCard, answerKitCard, drainArrivals } from '$lib/community/communityInstall.js';
	import { communityArrivals, openLibraryBrowser } from '../../../stores/appStore';
	import Button from '../../ui/Button.svelte';
	import { minimalScroll } from '$lib/ui/minimalScroll.js';

	const card = $derived($kitCard);
	let armed = $state(false);
	let showCode = $state(false);

	$effect(() => {
		const c = card;
		armed = false;
		showCode = false;
		if (!c) return;
		const t = setTimeout(() => (armed = true), Math.max(0, c.armAt - performance.now()) + 20);
		return () => clearTimeout(t);
	});

	$effect(() => {
		if ($communityArrivals.length) drainArrivals();
	});

	/** hidden characters in code are shown, never acted on @param {string} text */
	const visible = (text: string) =>
		text.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, (c) => '[U+' + c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0') + ']');

	/** direct listeners (panel chrome stops delegated ones); the event itself goes to the answer check
	 * @param {'add' | 'notnow'} choice */
	function answer(choice: 'add' | 'notnow') {
		return (node: HTMLElement) => {
			const on = (e: Event) => {
				const c = $kitCard;
				if (c) answerKitCard(c.id, choice, e);
			};
			node.addEventListener('click', on);
			return () => node.removeEventListener('click', on);
		};
	}
	function onKey(e: KeyboardEvent) {
		const c = $kitCard;
		if (c && e.key === 'Escape' && armed) answerKitCard(c.id, 'notnow', e);
	}
</script>

<svelte:window onkeydown={onKey} />

{#if card}
	<div class="kit-card" use:minimalScroll role="alertdialog" aria-labelledby="kit-card-ask" data-kit-card={card.id}>
		{#if card.model.proposed}
			<p class="kit-proposed" data-kit-proposed>{card.model.proposed}</p>
		{/if}
		<h2 id="kit-card-ask" class="kit-ask">
			{card.model.ask.before}<span class="kit-name" data-kit-name>{card.model.name}</span>{card.model.ask.after}
		</h2>
		<p data-kit-byline>{card.model.byline}</p>
		<p data-kit-inside>{card.model.inside}</p>
		{#if card.model.changed}<p>{card.model.changed}</p>{/if}
		<p data-kit-sandbox>{card.model.sandbox}</p>
		{#if showCode}
			<div class="kit-code" use:minimalScroll data-kit-code>
				{#each card.code as f (f.file)}
					<div class="kit-code-file">{f.file}</div>
					<pre>{visible(f.text)}</pre>
				{:else}
					<p>This kit holds no code.</p>
				{/each}
			</div>
		{/if}
		<div class="kit-buttons">
			<Button variant="ghost" data-kit-view-code onclick={() => (showCode = !showCode)}>{showCode ? 'Hide code' : 'View code'}</Button>
			<Button variant="ghost" data-kit-view-listing onclick={() => openLibraryBrowser({ item: card.item })}>View listing</Button>
			<Button variant="primary" data-kit-answer="add" disabled={!armed} {@attach answer('add')}>Add</Button>
			<Button variant="secondary" data-kit-answer="notnow" disabled={!armed} {@attach answer('notnow')}>Not now</Button>
		</div>
	</div>
{/if}

<style>
	.kit-card {
		position: fixed;
		left: 50%;
		top: 50%;
		translate: -50% -50%;
		z-index: var(--z-consent);
		width: min(440px, calc(100vw - 24px));
		max-height: calc(100dvh - 24px);
		overflow: auto;
		padding: 16px;
		border-radius: 12px;
		background: var(--surface-1);
		color: var(--text);
		border: 1px solid var(--border);
		box-shadow: var(--shadow-window);
		line-height: 1.4;
	}
	.kit-card p {
		margin: 0 0 8px;
	}
	.kit-proposed {
		font-weight: 600;
	}
	.kit-ask {
		margin: 0 0 8px;
		font-weight: 600;
	}
	.kit-name {
		display: inline-block;
		margin: 0 4px;
		padding: 0 6px;
		border: 1px solid var(--border);
		border-radius: 4px;
		font-family: ui-monospace, monospace;
		font-weight: 400;
		unicode-bidi: isolate;
		overflow-wrap: anywhere;
	}
	.kit-code {
		max-height: 240px;
		overflow: auto;
		margin: 0 0 8px;
		font-family: ui-monospace, monospace;
	}
	.kit-code pre {
		margin: 0 0 8px;
		white-space: pre-wrap;
		overflow-wrap: anywhere;
		unicode-bidi: plaintext;
	}
	.kit-code-file {
		font-weight: 600;
	}
	.kit-buttons {
		display: flex;
		flex-wrap: wrap;
		gap: 8px;
		justify-content: flex-end;
	}
</style>
