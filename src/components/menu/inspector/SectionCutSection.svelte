<script>
	// section-cut — the Inspector's SECTION CUT section: On, Flip side, and whether visitors may slide it in
	// Play. Every write is setSectionCutFor (one props undo step + the objectparams message). Move and turn
	// the cut with the gizmo like any object.
	import Section from '../../ui/Section.svelte';
	import InsToggle from './InsToggle.svelte';
	import { sceneRevision } from '../../../stores/sceneStore';
	import { sectionCutSpec, setSectionCutFor } from '$lib/sectionCuts';

	/** @type {{object: any}} */
	let { object } = $props();

	// userData is not reactive: re-read on every scene change (the setter pokes)
	const spec = $derived.by(() => {
		$sceneRevision;
		return sectionCutSpec(object);
	});
	/** @param {Partial<import('$lib/sectionCutCore.js').SectionCutSpec>} patch */
	const set = (patch) => object && setSectionCutFor(object.uuid, patch);
</script>

<Section variant="panel" label="Section cut" aliases={['Clipping plane', 'Cut', 'Cross section']}>
	<p class="px-1 text-xs text-text-muted">Cuts the scene along this plane. The arrow points at the side you keep. Move and turn it with the gizmo.</p>
	<InsToggle id="section-cut-on" checked={spec.on} onchange={(e) => set({ on: e.target.checked })}>On</InsToggle>
	<InsToggle id="section-cut-flip" checked={spec.flip} onchange={(e) => set({ flip: e.target.checked })}>Flip side (keep the other half)</InsToggle>
	<InsToggle id="section-cut-visitors" checked={spec.visitors} onchange={(e) => set({ visitors: e.target.checked })}>Players can slide it in Play</InsToggle>
</Section>
