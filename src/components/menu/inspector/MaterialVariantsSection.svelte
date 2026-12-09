<script>
	// 102b-embed row 16: Inspector > VARIANTS — an object's (or a group's) saved material looks. A chip
	// switches (ONE undo step for every mesh), the field + Save keeps what it wears now under a name
	// (Enter saves; an existing name is overwritten), the x on a chip removes that variant (the materials
	// it wears stay). A flow switches with Set Variant; the web page around an embed through a public
	// event wired to Set Variant. Runtime: materialVariants.js; data + check: materialVariantsCore.js.
	// No <style> (build file ceiling): global classes and inline layout only.
	import Section from '../../ui/Section.svelte';
	import Icon from '../../ui/Icon.svelte';
	import { sceneRevision, objectsGroup } from '../../../stores/sceneStore';
	import { variantsOf, saveVariant, switchVariant, removeVariant } from '$lib/materialVariants.js';
	import { meshesUnder, VARIANT_NAME_MAX } from '$lib/materialVariantsCore.js';

	/** @type {{ object: any }} */
	let { object } = $props();

	let bump = $state(0);
	let draft = $state('');
	const meshCount = $derived.by(() => {
		$sceneRevision;
		return object && !object.isLight ? meshesUnder(object).length : 0;
	});
	const variants = $derived.by(() => {
		$objectsGroup;
		$sceneRevision;
		bump;
		return variantsOf(object);
	});

	function save() {
		const name = saveVariant(object.uuid, draft);
		if (name) draft = '';
		bump++;
	}
	/** @param {string} name */
	function pick(name) {
		switchVariant(object.uuid, name);
		bump++;
	}
	/** @param {string} name */
	function drop(name) {
		removeVariant(object.uuid, name);
		bump++;
	}
</script>

{#if meshCount}
	<Section variant="panel" label="Variants" aliases={['material variants', 'looks', 'colours', 'configurator']}>
		<div id="variants-section" style="display:flex;flex-direction:column;gap:6px" data-keywords="variant variants look looks colour color configurator khr_materials_variants">
			{#if variants?.looks?.length}
				<div id="variants-chips" role="group" aria-label="Saved variants" style="display:flex;flex-wrap:wrap;gap:4px">
					{#each variants.looks as look (look.name)}
						<span style="display:inline-flex;align-items:center;gap:2px" data-variant={look.name}>
							<button
								type="button"
								class="ui-button-quiet"
								aria-pressed={variants.active === look.name}
								title={`Switch to "${look.name}"${meshCount > 1 ? ` (${meshCount} meshes)` : ''}`}
								onclick={() => pick(look.name)}>{#if variants.active === look.name}<Icon name="check" size={16} />{/if}{look.name}</button
							>
							<button type="button" class="ui-button-quiet" title={`Remove the variant "${look.name}" (the look it wears stays)`} aria-label={`Remove ${look.name}`} onclick={() => drop(look.name)}><Icon name="x" size={16} /></button>
						</span>
					{/each}
				</div>
			{:else}
				<p class="text-[length:var(--fs-badge)] text-text-muted" id="variants-empty">No variants yet. Set up a look, then save it here; do it again for each colour.</p>
			{/if}
			<div style="display:flex;gap:6px">
				<input
					id="variants-name"
					class="tp-field"
					type="text"
					maxlength={VARIANT_NAME_MAX}
					placeholder="Red"
					title="A name for the look this object wears now (Enter saves)"
					aria-label="Variant name"
					bind:value={draft}
					onkeydown={(e) => {
						if (e.key === 'Enter') {
							e.preventDefault();
							save();
						}
					}}
				/>
				<button id="variants-save" type="button" class="ui-button-quiet" title="Save the current look as a variant (Enter)" aria-label="Save the current look as a variant" onclick={save}><Icon name="plus" size={16} /> Save</button>
			</div>
		</div>
	</Section>
{/if}
