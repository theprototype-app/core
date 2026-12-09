<script>
	// 36-export (U4) — THE PUBLISH / EXPORT MODAL: one burger item, three tabs.
	//   Publish  — the cloud plugin's flow, mounted into the tab (cloudApi `mountPublish`); the
	//              OSS app has none and says where publishing lives instead
	//   Export   — core's own: a self-contained static game (itch.io / static host / embed)
	//   Community gallery — 36-share: a pull-request submission to the community-gallery repo
	//   Settings — the export defaults (ExportSettingsSection, also in Settings ▸ Export)
	// Non-modal like every app dialog (the chrome above --z-modal stays clickable).
	// 38 R7: the shared ModalDialog (WindowChrome size="modal") with the kit Tabs in the strip
	// under the header — ids `publish-export-tab-<id>` are the Tabs' own (idPrefix).
	import { untrack } from 'svelte';
	import ModalDialog from '../../ui/ModalDialog.svelte';
	import Tabs from '../../ui/Tabs.svelte';
	import { publishExportOpen, publishExportTab, publishSlot, publishDraft, publishPressHold, publishGuard } from '$lib/export/exportStores.js';
	import { hidePanels, restorePanels } from '../../../stores/appStore.js';
	import CloudSlot from '../../CloudSlot.svelte';
	import ExportPanel from '../ExportPanel.svelte';
	import ExportSettingsSection from '../settings/ExportSettingsSection.svelte';
	import EmbedSettingsSection from '../settings/EmbedSettingsSection.svelte';
	import GallerySubmitPanel from '../GallerySubmitPanel.svelte';
	import LicenceWarnings from '../LicenceWarnings.svelte';
	import PublishCheck from '../PublishCheck.svelte';
	import Icon from '../../ui/Icon.svelte';
	import { dismissTip, tipShown, TIP_PUBLISH, PUBLISH_GUIDE_URL } from '$lib/tips.js';

	const TABS = [
		{ id: 'publish', label: 'Publish' },
		{ id: 'export', label: 'Export' },
		{ id: 'gallery', label: 'Community gallery' },
		{ id: 'settings', label: 'Settings' }
	];

	// 63: the first-use hint shows on the first open only: once it has been seen, closing the dialog retires it
	const showTip = tipShown(TIP_PUBLISH);
	let tipSeen = false;
	$effect(() => {
		if ($showTip && $publishExportOpen && ($publishExportTab === 'publish' || $publishExportTab === 'export')) tipSeen = true;
	});

	// App mounts this only while the modal is open (lazy, the Profiler idiom): hide the editor
	// panels for its life and put them back when it goes
	$effect(() => {
		untrack(() => hidePanels());
		return () =>
			untrack(() => {
				restorePanels();
				if (tipSeen) dismissTip(TIP_PUBLISH);
			});
	});
	$effect(() => {
		if (!$publishExportOpen && tipSeen) untrack(() => dismissTip(TIP_PUBLISH));
	});

	// 102b-publish-2 (claude:9): NO ACCIDENTAL PRESS around the plugin's Publish tab. After an app's open / fill
	// (publishPressHold) no button there takes a press or keeps the focus for 1.5 s; while an app's draft is in the
	// form, Enter in a one-line field never submits. Core's guard holds for any plugin; the cloud plugin also
	// disables its own Publish / Update button for the same time
	/** @type {HTMLDivElement | undefined} */
	let slotEl = $state();
	/** @param {Event} e */
	function guard(e) {
		const t = /** @type {HTMLElement | null} */ (e.target instanceof HTMLElement ? e.target : null);
		if (!t || !slotEl) return;
		const btn = t.closest('button, [role="button"], input[type="submit"], input[type="button"]');
		const verdict = publishGuard(
			{ type: e.type, key: /** @type {KeyboardEvent} */ (e).key, tag: t.tagName, inputType: /** @type {HTMLInputElement} */ (t).type, isButton: !!btn && slotEl.contains(btn), bubble: e.eventPhase === Event.BUBBLING_PHASE },
			{ held: Date.now() < $publishPressHold, appDraft: !!$publishDraft }
		);
		if (verdict === 'block') {
			e.preventDefault();
			e.stopPropagation();
		} else if (verdict === 'refocus') {
			/** @type {HTMLElement} */ (btn).blur();
			slotEl.focus({ preventScroll: true });
		}
	}
	// a hold that starts while a button there already holds the focus moves it off
	$effect(() => {
		const until = $publishPressHold;
		if (!until || !slotEl) return;
		const off = () => {
			const a = document.activeElement;
			if (a instanceof HTMLElement && slotEl?.contains(a) && a.closest('button, [role="button"], input[type="submit"]')) {
				a.blur();
				slotEl.focus({ preventScroll: true });
			}
		};
		off();
		const t = setTimeout(off, 0);
		return () => clearTimeout(t);
	});
</script>

<ModalDialog
	title="Publish / Export"
	bind:open={$publishExportOpen}
	onkeydown={(/** @type {KeyboardEvent} */ e) => {
		if (e.key === 'Escape') publishExportOpen.set(false);
	}}
	width="md"
	id="publish-export-modal"
	data-tab={$publishExportTab}
>
	{#snippet bar()}
		<Tabs
			tabs={TABS}
			idPrefix="publish-export"
			label="Publish or export"
			value={$publishExportTab}
			onchange={(/** @type {string} */ id) => publishExportTab.set(id)}
		/>
	{/snippet}
	<!-- the tabs mount only while open, so a plugin's Publish flow starts fresh on every open -->
	{#if $publishExportOpen}
		{#if $showTip && ($publishExportTab === 'publish' || $publishExportTab === 'export')}
			<!-- 63: in the flow above the tab (never over its buttons); retires when this dialog closes -->
			<div id="publish-first-use" class="pe-tip" role="note">
				<p>
					<strong>Publish</strong> gives the scene a play link here, with a short check of what a visitor would trip over first (it never stops you).
					<strong>Export</strong> makes a zip that plays offline on itch.io, CrazyGames or any web host.
					<a href={PUBLISH_GUIDE_URL} target="_blank" rel="noopener" onclick={() => dismissTip(TIP_PUBLISH)}>Step by step: Publish your game</a>
				</p>
				<button type="button" class="ui-button-quiet" id="publish-first-use-close" aria-label="Close the tip" title="Close the tip" onclick={() => dismissTip(TIP_PUBLISH)}
					><Icon name="x" size={16} aria-hidden="true" /></button
				>
			</div>
		{/if}
		{#if $publishExportTab === 'publish'}
			<div id="publish-tab" role="tabpanel" aria-labelledby="publish-export-tab-publish">
				<!-- 57 M7: what the scene's licences ask, above the publish flow (warn, never block) -->
				<LicenceWarnings where="publish" id="licence-warnings-publish" />
				{#if $publishSlot}
					<!-- 63-publish: what a visitor would hit, with a fix each (warns, never blocks) -->
					<PublishCheck />
					<!-- svelte-ignore a11y_no_static_element_interactions -->
					<div
						id="publish-slot-guard"
						tabindex="-1"
						class="pe-guard"
						bind:this={slotEl}
						onclickcapture={guard}
						onpointerdowncapture={guard}
						onmousedowncapture={guard}
						onkeydowncapture={guard}
						onfocusincapture={guard}
						onkeydown={guard}
					>
						<CloudSlot mount={$publishSlot} />
					</div>
				{:else}
					<div id="publish-oss" class="pe-oss">
						<p>Publishing — a share link that opens straight into Play, likes, comments and contests — lives on the hosted app at <a href="https://theprototype.app" target="_blank" rel="noopener">theprototype.app</a>.</p>
						<p>The <button type="button" class="pe-link" onclick={() => publishExportTab.set('export')}>Export</button> tab works everywhere: it turns this scene into a zip you can put on itch.io or any static host.</p>
					</div>
				{/if}
			</div>
		{:else if $publishExportTab === 'export'}
			<div role="tabpanel" aria-labelledby="publish-export-tab-export"><LicenceWarnings where="export" id="licence-warnings-export" /><ExportPanel /></div>
		{:else if $publishExportTab === 'gallery'}
			<div role="tabpanel" aria-labelledby="publish-export-tab-gallery"><LicenceWarnings where="publish" id="licence-warnings-gallery" /><GallerySubmitPanel /></div>
		{:else}
			<div role="tabpanel" aria-labelledby="publish-export-tab-settings"><ExportSettingsSection /><EmbedSettingsSection /></div>
		{/if}
	{/if}
</ModalDialog>

<style>
	.pe-guard:focus {
		outline: none;
	}
	.pe-tip {
		display: flex;
		align-items: flex-start;
		gap: var(--space-2);
		margin-bottom: var(--space-3, 12px);
		padding: var(--space-2);
		border: 1px solid var(--border);
		border-radius: var(--radius-md);
		background: var(--surface-2);
		font-size: var(--fs-desc);
		line-height: 1.5;
		color: var(--text-2);
	}
	.pe-tip p {
		flex: 1 1 auto;
		margin: 0;
	}
	.pe-tip a {
		color: var(--accent-text);
		text-decoration: underline;
	}
	.pe-oss {
		display: flex;
		flex-direction: column;
		gap: var(--space-2);
		font-size: var(--fs-body);
		line-height: 1.5;
		color: var(--text-2);
	}
	.pe-oss p {
		margin: 0;
	}
	.pe-oss a,
	.pe-link {
		padding: 0;
		border: 0;
		background: none;
		font: inherit;
		color: var(--accent-text);
		text-decoration: underline;
		cursor: pointer;
	}
</style>
