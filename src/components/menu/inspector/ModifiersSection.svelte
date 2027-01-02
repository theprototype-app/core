<script>
	// modifier-stack (1.96): Inspector > Modifiers for a selected mesh: Mirror, Bevel and Solidify as a stored stack
	// (userData.modifiers), drawn live over the mesh on every device and made real geometry by Apply. A lazy chunk:
	// the stack core (subdivView / meshOps/modifiers.js) loads with it. No scoped style (the build file ceiling).
	import Section from '../../ui/Section.svelte';
	import UiButton from '../../ui/Button.svelte';
	import InsToggle from './InsToggle.svelte';
	import { sceneRevision } from '../../../stores/sceneStore';
	import { showToast } from '../../../stores/appStore';
	import { modifiersOf, setModifiers, applyModifiers, loadSubdivView, subdivDisplay, MODIFIERS_MAX } from '$lib/subdivProp';

	/** @type {{ object: any }} */
	let { object } = $props();

	/** @type {any} */
	let view = $state(null);
	void loadSubdivView().then((v) => (view = v));

	/** @type {any[]} */
	const stack = $derived.by(() => {
		void $sceneRevision;
		return view ? view.normalizeStack(modifiersOf(object) ?? []) : [];
	});
	const info = $derived($subdivDisplay[object.uuid]?.mods ?? null);

	/** @type {Record<string, string>} */
	const NAMES = { mirror: 'Mirror', bevel: 'Bevel', solidify: 'Solidify' };
	/** number rows per type: [key, label, min, max, step, title] @type {Record<string, any[][]>} */
	const NUMBERS = {
		mirror: [['merge', 'Merge', 0, 1, 0.001, 'Weld vertices this close to the mirror plane onto it (0 = only exact)']],
		bevel: [
			['width', 'Width', 0.0001, 10, 0.01, 'Distance from the edge to the new edges, in metres'],
			['segments', 'Segments', 1, 6, 1, 'Quads across the bevel: more = rounder']
		],
		solidify: [
			['thickness', 'Thickness', -10, 10, 0.01, 'Wall thickness in metres'],
			['offset', 'Offset', -1, 1, 0.1, '-1 = grow inward, 1 = outward, 0 = centred on the surface']
		]
	};

	/** @param {any[]} next */
	const write = (next) => setModifiers(object.uuid, view.normalizeStack(next));
	/** @param {number} i @param {any} patch */
	const patch = (i, patch) => write(stack.map((m, j) => (j === i ? { ...m, ...patch } : m)));
	/** @param {string} type */
	const add = (type) => write([...stack, { type }]);
	/** @param {number} i @param {number} d */
	function move(i, d) {
		const next = stack.slice();
		const [m] = next.splice(i, 1);
		next.splice(i + d, 0, m);
		write(next);
	}
	/** @param {number | null} i */
	async function apply(i) {
		const r = await applyModifiers(object.uuid, i);
		if (!r.ok) showToast(r.error);
	}
</script>

<Section variant="panel" label="Modifiers" aliases={['Mirror', 'Bevel', 'Solidify', 'Thickness', 'Symmetry', 'Modifier stack']}>
	<div id="modifiers-section" class="flex flex-col gap-2 text-xs">
		<div class="ui-row flex-wrap items-center gap-1" role="group" aria-label="Add a modifier">
			<span class="w-20 shrink-0 text-text-muted">Add</span>
			{#each Object.entries(NAMES) as [type, name] (type)}
				<button id={`modifier-add-${type}`} class="ui-chip" disabled={!view || stack.length >= MODIFIERS_MAX} title={`Add a ${name} modifier to the end of the stack`} onclick={() => add(type)}>{name}</button>
			{/each}
		</div>
		{#each stack as m, i (i + m.type)}
			<div id={`modifier-${i}`} data-type={m.type} class="flex flex-col gap-1 rounded-sm bg-surface-inset px-2 py-1">
				<div class="ui-row items-center gap-1">
					<span class="min-w-0 flex-1 font-medium">{i + 1}. {NAMES[m.type]}</span>
					<button id={`modifier-${i}-up`} class="ui-button-quiet shrink-0" disabled={i === 0} aria-label={`Move ${NAMES[m.type]} up`} title="Earlier in the stack" onclick={() => move(i, -1)}>Up</button>
					<button id={`modifier-${i}-down`} class="ui-button-quiet shrink-0" disabled={i === stack.length - 1} aria-label={`Move ${NAMES[m.type]} down`} title="Later in the stack" onclick={() => move(i, 1)}>Down</button>
					<button id={`modifier-${i}-apply`} class="ui-button-quiet shrink-0" aria-label={`Apply ${NAMES[m.type]}`} title="Make this modifier real geometry and take it off the stack (one undo step)" onclick={() => apply(i)}>Apply</button>
					<button id={`modifier-${i}-remove`} class="ui-button-quiet shrink-0" aria-label={`Remove ${NAMES[m.type]}`} title="Take this modifier off the stack" onclick={() => write(stack.filter((_, j) => j !== i))}>Remove</button>
				</div>
				<InsToggle id={`modifier-${i}-on`} checked={!m.off} onchange={(/** @type {any} */ e) => patch(i, { off: !e.target.checked })}>Show</InsToggle>
				{#if m.type === 'mirror'}
					<div class="ui-row items-center gap-1" role="group" aria-label="Mirror axes">
						<span class="w-20 shrink-0 text-text-muted">Axis</span>
						{#each ['x', 'y', 'z'] as a (a)}
							<button
								id={`modifier-${i}-axis-${a}`}
								class={'ui-chip ' + (m.axis.includes(a) ? 'ins-chip-on' : '')}
								aria-pressed={m.axis.includes(a)}
								title={`Mirror across the object's own ${a.toUpperCase()} plane`}
								onclick={() => {
									const next = m.axis.includes(a) ? m.axis.replace(a, '') : m.axis + a;
									if (next) patch(i, { axis: next });
								}}>{a.toUpperCase()}</button
							>
						{/each}
					</div>
					<InsToggle id={`modifier-${i}-clip`} checked={m.clip} title="Cut away what lies on the far side of the plane before mirroring" onchange={(/** @type {any} */ e) => patch(i, { clip: !!e.target.checked })}>Clip</InsToggle>
				{/if}
				{#each NUMBERS[m.type] as [key, label, min, max, step, title] (key)}
					<label class="ui-row items-center gap-2" {title}>
						<span class="w-20 shrink-0 text-text-muted">{label}</span>
						<input
							id={`modifier-${i}-${key}`}
							class="ui-input min-w-0 flex-1 px-1 py-0.5 text-xs"
							type="number"
							{min}
							{max}
							{step}
							value={m[key]}
							onchange={(/** @type {any} */ e) => {
								if (e.target.value !== '' && Number.isFinite(Number(e.target.value))) patch(i, { [key]: Number(e.target.value) });
							}}
						/>
					</label>
				{/each}
				{#if m.type === 'bevel'}
					<label class="ui-row items-center gap-2" title="Which edges are bevelled">
						<span class="w-20 shrink-0 text-text-muted">Limit</span>
						<select id={`modifier-${i}-limit`} class="ui-input min-w-0 flex-1" value={m.limit} onchange={(/** @type {any} */ e) => patch(i, { limit: e.target.value })}>
							<option value="angle">Angle</option>
							<option value="marks">Sharp or creased edges</option>
							<option value="none">Every edge</option>
						</select>
					</label>
					{#if m.limit === 'angle'}
						<label class="ui-row items-center gap-2" title="Bevel edges whose faces meet at this angle or more, in degrees">
							<span class="w-20 shrink-0 text-text-muted">Angle</span>
							<input
								id={`modifier-${i}-angle`}
								class="ui-input min-w-0 flex-1 px-1 py-0.5 text-xs"
								type="number"
								min="1"
								max="180"
								step="1"
								value={m.angle}
								onchange={(/** @type {any} */ e) => {
									if (e.target.value !== '' && Number.isFinite(Number(e.target.value))) patch(i, { angle: Number(e.target.value) });
								}}
							/>
						</label>
					{/if}
				{/if}
				{#if m.type === 'solidify'}
					<InsToggle id={`modifier-${i}-even`} checked={m.even} title="Keep the walls the same thickness where faces meet at an angle" onchange={(/** @type {any} */ e) => patch(i, { even: !!e.target.checked })}>Even thickness</InsToggle>
				{/if}
			</div>
		{/each}
		{#if stack.length}
			{#if info}
				<p id="modifiers-info" class="text-[length:var(--fs-badge)] text-text-muted">
					{info.triangles.toLocaleString('en-US')} triangles{#each info.notes as note (note)}<span class="text-warn-text"> · {note}</span>{/each}
				</p>
			{/if}
			{#if stack.length > 1}
				<UiButton id="modifiers-apply-all" size="sm" variant="outline" title="Make the whole stack real geometry (one undo step)" onclick={() => apply(null)}>Apply all</UiButton>
			{/if}
		{/if}
	</div>
</Section>
