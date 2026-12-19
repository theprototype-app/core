<script>
	// section-cut: the PLAY slider: one range per section cut its author left open to players
	// (userData.sectionCut.visitors, default on). A slide moves the cut along its own arrow on THIS screen
	// only (sectionSlides: never saved, never sent), in editor Play and on a shared / embedded play page.
	// Mounted lazily (App + PlayApp) only while such a cut exists in Play. No scoped style (build file count).
	import { sectionCutRows, sectionSlides, setSectionSlide, sectionSlideReach } from '$lib/sectionCuts';
	import { clampSlide } from '$lib/sectionCutCore.js';

	const rows = $derived($sectionCutRows.filter((r) => r.on && r.visitors));
	// the reach is measured once per mount (the scene's size; a slide never needs to go past it)
	const reach = sectionSlideReach();
	const step = reach > 50 ? 0.5 : 0.05;
</script>

{#if rows.length}
	<div
		class="hud-glass fixed right-3 top-1/2 z-(--z-hud) flex w-56 -translate-y-1/2 flex-col gap-2 rounded-lg p-2 text-xs"
		role="group"
		aria-label="Section cuts"
		data-testid="section-cut-slider"
	>
		{#each rows as row (row.uuid)}
			{@const value = clampSlide($sectionSlides[row.uuid] ?? 0, reach)}
			<label class="flex flex-col gap-1">
				<span class="flex justify-between"><span class="truncate">{row.name}</span><span class="tabular-nums text-text-muted">{value.toFixed(2)} m</span></span>
				<input
					type="range"
					min={-reach /* kit-ok: Play HUD slider (own readout row, double-click resets to 0; the kit Slider's fixed width and haptics do not fit the HUD) */}
					max={reach}
					{step}
					{value}
					data-uuid={row.uuid}
					aria-label={'Slide ' + row.name}
					oninput={(e) => setSectionSlide(row.uuid, clampSlide(Number(e.currentTarget.value), reach))}
					ondblclick={() => setSectionSlide(row.uuid, 0)}
				/>
			</label>
		{/each}
	</div>
{/if}
