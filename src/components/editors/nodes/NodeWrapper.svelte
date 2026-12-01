<script lang="ts">
	// Node card chrome (phase 69) — the single place node visuals live.
	// The category accent lands in --node-accent, which the handle CSS picks up.
	import { groupOf } from '$lib/nodeCatalog';

	export let type: string;
	export let label: string = '';
	// A6.4: an explicit accent overrides the group lookup. Today the accent derives
	// only from groupOf(type), and an UNKNOWN type has no group at all — it needs to
	// read as a warning, not as another gray module node.
	export let accent: string = '';

	/* tokens-ok-begin: node category hues are graph data — they must stay distinguishable and identical in every theme */
	const ACCENTS: Record<string, string> = {
		Input: '#38bdf8', // blue
		Scene: '#4ade80', // green
		Animation: '#fb923c', // orange
		Effects: '#c084fc', // purple
		Physics: '#f87171', // red
		Logic: '#2dd4bf', // teal
		Triggers: '#facc15', // yellow
		HUD: '#f0abfc', // A3: pink-violet, distinct from Effects' purple
		Game: '#34d399', // 21-D6: emerald — the game shell
		Character: '#fbbf24', // 21-E6: amber — the player's own movement
		Music: '#fb7185', // 23-B3's group had no accent (palette-groups red on feat/1.17): rose
		// 'Object Flow' was MISSING, so flowinput/flowoutput/objectflow fell through to
		// the module-node gray and read as third-party cards. Fixed while adding HUD.
		'Object Flow': '#818cf8', // indigo
		// 34 R2's eight kit groups had no accent and rendered module gray (palette-groups red
		// since 84919583). One lime hue for the whole family: they are one kit, told apart by name.
		'Kit: Health': '#a3e635',
		'Kit: Levels': '#a3e635',
		'Kit: Mover': '#a3e635',
		'Kit: Pickups': '#a3e635',
		'Kit: Round': '#a3e635',
		'Kit: Rules': '#a3e635',
		'Kit: Score': '#a3e635',
		'Kit: Spawner': '#a3e635'
	};
	const MODULE_ACCENT = '#94a3b8'; // a module group with no hue of its own
	const CUSTOM_ACCENT = '#e879f9'; // a user-designed custom node
	/* tokens-ok-end */
	$: group = groupOf(type);
	// module groups → gray, user-designed custom nodes → user accent
	$: resolvedAccent = accent || (group ? (ACCENTS[group] ?? MODULE_ACCENT) : CUSTOM_ACCENT);
</script>

<div
	class="node-card flex h-full flex-col rounded-lg border border-border bg-surface-2 text-text-2 shadow-lg"
	style={`--node-accent: ${resolvedAccent}; border-top: 2px solid ${resolvedAccent}`}
>
	<div
		class="flex items-center gap-1.5 rounded-t-md border-b border-border bg-app/40 px-3 py-1.5 font-mono text-xs font-semibold text-text"
	>
		<span class="h-2 w-2 shrink-0 rounded-full" style="background: var(--node-accent)"></span>
		<!-- 80a-fix4-ui D3: the title SIZES the card (up to 18rem) instead of being cut to the body's width — an
		     overflow-hidden flex item contributes no width, so "Character Controller" was cut on a narrow body -->
		<span class="max-w-[18rem] shrink-0 overflow-hidden text-ellipsis whitespace-nowrap" title={label ? label : type}>{label ? label : type}</span>
	</div>
	<div class="relative flex rounded-b-lg p-3 text-xs text-text-2">
		<slot />
	</div>
</div>

<style>
	/* selected / dragging states come from the xyflow node wrapper */
	:global(.svelte-flow__node.selected) .node-card {
		border-color: var(--node-accent);
		box-shadow: 0 0 0 1px var(--node-accent), 0 8px 18px color-mix(in srgb, var(--bg-app) 45%, transparent);
	}
	:global(.svelte-flow__node.dragging) .node-card {
		opacity: 0.85;
		box-shadow: 0 12px 24px color-mix(in srgb, var(--bg-app) 50%, transparent);
	}
</style>
