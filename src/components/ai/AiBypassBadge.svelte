<script lang="ts">
	// AI TRUST LEVEL: the badge while a connected AI app or the in-app Assistant is on Bypass ("<App>: bypass",
	// "Assistant: bypass"); a press opens Settings ▸ AI.
	// Two ways to hide it, both kept: the Settings ▸ AI switch (trustBadgeShown) and Edit positions / Customize (the
	// `bypass` toolbar cluster's `hidden`, styled in hud.css). The stored cluster record is read HERE before the first
	// frame, so a badge hidden in Edit positions never flashes on a reload before Controls' layout pass runs.
	// Hidden is only the badge: Bypass stays listed in Settings ▸ AI and in the question toast. No <style> (build files).
	import { trustLevels, trustBadgeShown, assistantTrust, globalTrust } from '$lib/ai/trustLevel.js';
	import { TRUST_WORDS } from '$lib/ai/trustLevelCore.js';
	import { openTrustSettings } from '$lib/ai/trustToast.js';
	import { safeStorage } from '$lib/safeStorage';

	function storedHidden() {
		try {
			return JSON.parse(safeStorage.getItem('controlsLayout') ?? 'null')?.clusters?.bypass?.hidden === true;
		} catch {
			return false;
		}
	}
	// the first frame's answer; Controls' layout pass owns the root class from then on
	if (typeof document !== 'undefined' && storedHidden()) document.documentElement.classList.add('cl-bypass-hidden');

	const apps = $derived($trustLevels.filter((r) => r.level === 'bypass').map((r) => r.app));
	// owner 19 Dec: the in-app Assistant on Bypass is its own entry ("Assistant: bypass"), same switch, same cluster
	// owner change 19 Dec: one level for every AI (the default) = one entry, "Every AI: bypass"
	const entries = $derived(
		!$globalTrust.perApp
			? $globalTrust.level === 'bypass'
				? [TRUST_WORDS.badge(TRUST_WORDS.permissions.everyAi)]
				: []
			: [...(apps.length ? [TRUST_WORDS.badge(apps.join(', '))] : []), ...($assistantTrust.level === 'bypass' ? [TRUST_WORDS.badge(TRUST_WORDS.assistant.name)] : [])]
	);
	const label = $derived(entries.join(' · '));
</script>

{#if entries.length && $trustBadgeShown}
	<button type="button" id="ai-bypass-badge" class="tp-ui ai-bypass-badge" data-tree-skip title={TRUST_WORDS.badgeTip} aria-label={label + '. ' + TRUST_WORDS.badgeTip} onclick={openTrustSettings}>{label}</button>
{/if}
