<script>
	// 103 H7 — Settings ▸ Controls ▸ Gizmo: which transform gizmo this device draws (All in one by default
	// on every device; the Puck, Separate tools and Box are options), how big its handles are, and per style
	// which handle kinds show. It sat under Scene until lane mac-gizmo-orientations. LOCAL prefs
	// ($lib/gizmo/gizmoPrefs): a peer never sees which style anyone uses, and a drag does the same in all.
	import Section from '../../ui/Section.svelte';
	import SettingRow from '../../ui/SettingRow.svelte';
	import Segmented from '../../ui/Segmented.svelte';
	import ThemedSelect from '../../ui/ThemedSelect.svelte';
	import { gizmoStyle, gizmoSize, gizmoHoldOpens, activeGizmoStyle, gizmoChips, setGizmoChips } from '$lib/gizmo/gizmoPrefs';
	import { gizmoHide, setKindShown, STYLE_KINDS } from '$lib/gizmo/gizmoHide';

	const STYLES = [
		{ value: 'B', label: 'All in one', title: 'Arrows, plane squares, rings, resize cubes and a centre knob together (default)' },
		{ value: 'C', label: 'Puck', title: 'A ground disc to slide, a lift arrow, a turn ring and a resize knob; pick an axis on the pill under it' },
		{ value: 'A', label: 'Separate', title: 'One tool at a time: Move, Rotate or Resize (the classic gizmo)' },
		{ value: 'D', label: 'Box', title: 'A box at the object’s size: corners resize, face arrows push one side, an arc turns it' }
	];
	const CHIPS = [
		{ value: 'off', label: 'Off' },
		{ value: 'compact', label: 'Compact' },
		{ value: 'open', label: 'Always open' }
	];
	const HOLDS = [
		{ value: 'gizmo', label: 'Gizmo menu' },
		{ value: 'object', label: 'Object menu' }
	];
	const SIZES = [
		{ value: 'S', label: 'Small' },
		{ value: 'M', label: 'Medium' },
		{ value: 'L', label: 'Large' }
	];
	/** @type {Record<string, string>} */
	const KIND_LABEL = {
		arrows: 'Move arrows',
		planes: 'Plane squares',
		rings: 'Turn rings',
		cubes: 'Resize cubes',
		knob: 'Centre knob',
		disc: 'Ground disc',
		lift: 'Lift arrow',
		ring: 'Turn ring',
		corners: 'Corner knobs',
		faces: 'Face arrows',
		arc: 'Turn arc'
	};
	/** the style whose handles "show only" lists: the one in force (Auto resolved), A has none */
	const listed = $derived($activeGizmoStyle);
	const kinds = $derived(/** @type {Record<string, string[]>} */ (STYLE_KINDS)[listed] ?? []);
	const hidden = $derived(new Set($gizmoHide[listed] ?? []));
	const NAMES = { A: 'Separate tools', B: 'All in one', C: 'Puck', D: 'Box' };
</script>

<Section variant="card" label="Gizmo" badge="This device">
	<SettingRow id="row-gizmo-style" label="Gizmo style" description="The handles you drag to move, turn and resize. All in one shows every handle together; the Puck is a thumb-sized set for one hand (pick an axis on the pill under it). Repeat a tool's key or its toolbar button to step that tool's handles, all in one, hidden." wide>
		<ThemedSelect id="gizmo-style" items={STYLES.map((o) => ({ value: o.value, name: o.label, title: o.title }))} bind:value={$gizmoStyle} />
	</SettingRow>
	<SettingRow id="row-gizmo-size" label="Handle size" description="How big the gizmo draws on screen.">
		<Segmented id="gizmo-size" label="Handle size" options={SIZES} value={$gizmoSize} onchange={(v) => gizmoSize.set(String(v))} />
	</SettingRow>
	<SettingRow id="row-gizmo-hold" label="Hold on gizmo centre opens" description="What a long press on the middle of the gizmo opens: the gizmo menu (orientation, lock, style, resets) or the object's own right-click menu. The gizmo menu's first row, Object, holds the object menu either way." wide>
		<Segmented id="gizmo-hold" label="Hold on gizmo centre opens" options={HOLDS} value={$gizmoHoldOpens} onchange={(v) => gizmoHoldOpens.set(String(v))} />
	</SettingRow>
	<!-- 1.92 C7 (owner 2-3 Dec): the chips under the gizmo, per style and kept for this device -->
	<SettingRow id="row-gizmo-chips" label={'Show axis and orientation chips (' + (/** @type {any} */ (NAMES)[listed] ?? listed) + ')'} description="Compact: one pill that shows the orientation and the axis lock; tap it for the full row. Styles with axis handles start Off (the handles are the locks); the Puck starts Compact." wide>
		<Segmented id="gizmo-chips" label="Show axis and orientation chips" options={CHIPS} value={$gizmoChips} onchange={(v) => setGizmoChips(String(v), listed)} />
	</SettingRow>
	{#if kinds.length}
		<SettingRow id="row-gizmo-show" label={'Show (' + (/** @type {any} */ (NAMES)[listed] ?? listed) + ')'} description="Switch off the handle kinds you never use. The toolbar buttons still filter by tool." wide>
			<div class="gizmo-kinds" role="group" aria-label="Handles to show">
				{#each kinds as kind (kind)}
					<label class="gizmo-kind">
						<input
							type="checkbox"
							class="tp-check"
							data-gizmo-kind={kind}
							checked={!hidden.has(kind)}
							onchange={(e) => setKindShown(listed, kind, e.currentTarget.checked)}
						/>
						<span>{KIND_LABEL[kind] ?? kind}</span>
					</label>
				{/each}
			</div>
		</SettingRow>
	{/if}
</Section>

<style>
	.gizmo-kinds {
		display: flex;
		flex-wrap: wrap;
		gap: 6px 14px;
	}
	.gizmo-kind {
		display: inline-flex;
		align-items: center;
		gap: 6px;
		min-height: 28px;
		font-size: var(--fs-body, 13px);
		color: var(--text);
		cursor: pointer;
	}
</style>
