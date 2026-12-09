<script>
	// 102b-embed (row 11) — PUBLISH ▸ SETTINGS ▸ EMBED: who may talk to an embedded copy of this
	// scene (the allow-list of parent pages) and what it may touch (public events and stored
	// values). Saved with the scene (embedSettings.js). No list of pages = the embed only reports,
	// as it always did. The AI may PREPARE origins (pendingOrigins); only Confirm here applies them.
	// No <style>: global classes only (the build-file ceiling).
	import Icon from '../../ui/Icon.svelte';
	import SettingRow from '../../ui/SettingRow.svelte';
	import {
		embedSettings,
		pendingOrigins,
		pendingSource,
		allowOrigins,
		setEmbedSettings,
		cleanEmbedOrigin,
		confirmPendingOrigins,
		EMBED_ORIGINS_MAX
	} from '$lib/embedSettings.js';

	let originDraft = $state('');
	let originError = $state('');

	function addOrigin() {
		const o = cleanEmbedOrigin(originDraft);
		if (!o) {
			originError = 'Write a whole web address with no path, like https://shop.example';
			return;
		}
		if ($embedSettings.origins.length >= EMBED_ORIGINS_MAX) {
			originError = `At most ${EMBED_ORIGINS_MAX} pages.`;
			return;
		}
		allowOrigins([...$embedSettings.origins, o]);
		originDraft = '';
		originError = '';
	}
	/** @param {string} o */
	function removeOrigin(o) {
		allowOrigins($embedSettings.origins.filter((x) => x !== o));
	}
	/** @param {string} text */
	const names = (text) => text.split(',').map((s) => s.trim()).filter(Boolean);
</script>

<div id="embed-settings-section" class="contents" data-keywords="embed page api postmessage origin website events values">
	<SettingRow id="row-embed-origins" label="Pages that may talk to the embed" description="Web pages (exact addresses) that may set this scene's public values and fire its public events. None = the embed only reports, as before." stack>
		<div style="display:flex;flex-direction:column;gap:4px">
			{#each $embedSettings.origins as o (o)}
				<div style="display:flex;align-items:center;gap:6px" data-embed-origin={o}>
					<code>{o}</code>
					<button type="button" class="ui-button-quiet" title={`Remove ${o}`} aria-label={`Remove ${o}`} onclick={() => removeOrigin(o)}><Icon name="x" size={16} /></button>
				</div>
			{/each}
			<div style="display:flex;gap:6px">
				<input id="embed-origin-input" class="tp-field" type="text" placeholder="https://shop.example" title="A page address: https, no path (http only for localhost)" aria-label="Page address to allow" bind:value={originDraft} onkeydown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addOrigin(); } }} />
				<button id="embed-origin-add" type="button" class="ui-button-quiet" title="Allow this page (Enter)" aria-label="Allow this page" onclick={addOrigin}><Icon name="plus" size={16} /></button>
			</div>
			{#if originError}<p role="alert" id="embed-origin-error">{originError}</p>{/if}
			{#if $pendingOrigins.length}
				<div id="embed-pending" role="group" aria-label={$pendingSource === 'file' ? 'Pages this scene came with' : 'Pages your AI prepared'}>
					<p>{$pendingSource === 'file' ? 'This scene came with' : 'Your AI prepared'} {$pendingOrigins.length === 1 ? 'this page' : 'these pages'}: {$pendingOrigins.join(', ')}. They can talk to the embed only after you confirm.</p>
					<button id="embed-pending-confirm" type="button" class="ui-button-quiet" title="Use these pages as the list" onclick={confirmPendingOrigins}><Icon name="check" size={16} /> Confirm</button>
					<button id="embed-pending-discard" type="button" class="ui-button-quiet" title="Discard these pages" onclick={() => pendingOrigins.set([])}><Icon name="x" size={16} /> Discard</button>
				</div>
			{/if}
		</div>
	</SettingRow>
	<SettingRow id="row-embed-events" label="Public events" description="Event names a page may fire (On Page Event) and hear (Send to Page). Separate with commas." labelFor="embed-events" wide>
		<input id="embed-events" class="tp-field" type="text" placeholder="buy, open-door" title="Event names, comma separated" value={$embedSettings.events.join(', ')} onchange={(e) => setEmbedSettings({ events: names(e.currentTarget.value) })} />
	</SettingRow>
	<SettingRow id="row-embed-values" label="Public values" description="Stored values (Store Value keys) a page may set and hear when they change. Separate with commas." labelFor="embed-values" wide>
		<input id="embed-values" class="tp-field" type="text" placeholder="colour, size" title="Store Value keys, comma separated" value={$embedSettings.values.join(', ')} onchange={(e) => setEmbedSettings({ values: names(e.currentTarget.value) })} />
	</SettingRow>
</div>
