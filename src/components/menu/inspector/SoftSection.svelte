<script>
	// Inspector, Cloth and Rope: userData.cloth / userData.rope of a mesh (softbody/softProps.setSoft: replicated, one
	// undo step a change). A lazy section; the maths and the runtime come with softbody/index.js.
	import Section from '../../ui/Section.svelte';
	import SliderRow from '../../ui/SliderRow.svelte';
	import Chips from '../../ui/Chips.svelte';
	import UiButton from '../../ui/Button.svelte';
	import ThemedSelect from '../../ui/ThemedSelect.svelte';
	import InsToggle from './InsToggle.svelte';
	import { objectsGroup, sceneRevision } from '../../../stores/sceneStore';
	import { setSoft, clothOf, ropeOf, FABRICS, softNotes, placeEnd, fastenTo, ropePull, pickPins, pickingPins, TEAR_PRESETS } from '$lib/softbody/index.js';

	/** @type {{object: any}} */
	let { object } = $props();
	const cloth = $derived($sceneRevision >= 0 ? clothOf(object?.userData?.cloth) : null);
	const rope = $derived($sceneRevision >= 0 ? ropeOf(object?.userData?.rope) : null);
	const why = $derived($softNotes[object?.uuid]);
	const picking = $derived($pickingPins === object?.uuid);

	const title = (/** @type {string} */ k) => k[0].toUpperCase() + k.slice(1);
	const fabrics = Object.keys(FABRICS).map((k) => ({ value: k, label: title(k), id: 'cloth-fabric-' + k }));
	const PINS = [
		{ value: 'top', name: 'Top edge' },
		{ value: 'bottom', name: 'Bottom edge' },
		{ value: 'left', name: 'Left edge' },
		{ value: 'right', name: 'Right edge' },
		{ value: 'topcorners', name: 'Two top corners' },
		{ value: 'corners', name: 'All corners' },
		{ value: 'points', name: 'Picked points' },
		{ value: 'none', name: 'Nothing (it falls)' }
	];
	const STYLES = [
		{ value: 'rope', label: 'Rope', id: 'rope-style-rope' },
		{ value: 'cable', label: 'Cable', id: 'rope-style-cable' },
		{ value: 'chain', label: 'Chain', id: 'rope-style-chain' }
	];
	const WHY = {
		big: 'This mesh has too many points to be cloth here. Simplify it, or start from a plane.',
		fell: 'It fell away. Pin it, or put something under it.',
		budget: 'Too much cloth at once for this device: the far ones hold still.',
		broke: 'It keeps blowing apart. Try less wind, more weight, or a bigger mesh.',
		end: 'The thing it was tied to is gone. Pick another.'
	};
	const others = $derived.by(() => {
		void $sceneRevision;
		return /** @type {any[]} */ ($objectsGroup?.children ?? []).filter((o) => o !== object && !o.isLight).map((o) => ({ value: o.uuid, name: o.name || 'Object' }));
	});
	const bones = $derived.by(() => {
		const target = cloth?.to && $objectsGroup?.getObjectByProperty('uuid', cloth.to.uuid);
		/** @type {{value: string, name: string}[]} */
		const list = [];
		target?.traverse((/** @type {any} */ o) => o.isBone && o.name && list.length < 200 && list.push({ value: o.name, name: o.name }));
		return list.length ? [{ value: '', name: 'The object itself' }, ...list] : [];
	});
	const tear = $derived(cloth?.tear ?? null);
	const TEARS = [
		{ value: 'no', label: 'No', id: 'tear-no' },
		...Object.keys(TEAR_PRESETS).map((k) => ({ value: k, label: title(k), id: 'tear-' + k }))
	];
	const SEAM_NAMES = [
		{ value: 'none', name: 'None' },
		{ value: 'down', name: 'Down the middle' },
		{ value: 'across', name: 'Across the middle' },
		{ value: 'strips', name: 'In strips' }
	];
	const tearKind = $derived(!tear ? 'no' : (Object.entries(TEAR_PRESETS).find(([, p]) => Object.entries(p).every(([k, v]) => /** @type {any} */ (tear)[k] === v))?.[0] ?? ''));
	const setTear = (/** @type {any} */ patch) => setCloth({ tear: patch && { ...tear, ...patch } });
	const setCloth = (/** @type {any} */ patch) => setSoft(object.uuid, 'cloth', patch);
	const setRope = (/** @type {any} */ patch) => setSoft(object.uuid, 'rope', patch);
	/** a fabric brings its own numbers; where it hangs stays @param {string} fabric */
	const pickFabric = (fabric) => setCloth({ fabric, .../** @type {any} */ (FABRICS)[fabric] });
	const fit = () => {
		const s = ropePull($objectsGroup, object);
		if (s && s.span > 0.05) setRope({ length: Math.round(s.span * 108) / 100 });
	};
	const endValue = (/** @type {any} */ e) => (!e ? 'loose' : (e.uuid ?? 'here'));
</script>

{#snippet ends(/** @type {'a' | 'b'} */ side, /** @type {string} */ label)}
	<div class="ui-row items-center gap-2">
		<span class="w-20 shrink-0 text-xs text-text-muted">{label}</span>
		<ThemedSelect
			id={'rope-end-' + side}
			items={[...(side === 'b' ? [{ value: 'loose', name: 'Hangs loose' }] : []), { value: 'here', name: 'Fixed where it is' }, ...others]}
			value={endValue(rope?.[side])}
			onchange={(/** @type {any} */ v) => setRope({ [side]: placeEnd(object, side, v) })}
		/>
	</div>
	{#if rope?.[side] && !rope[side].uuid && side === 'b'}
		{#each ['X', 'Y', 'Z'] as axis, i (axis)}
			<SliderRow id={'rope-end-b-' + axis} label={'End ' + axis} min={-10} max={10} step={0.05} value={rope.b?.at[i] ?? 0} onchange={(v) => setRope({ b: { at: (rope.b?.at ?? [0, 0, 0]).map((/** @type {number} */ k, /** @type {number} */ q) => (q === i ? v : k)) } })} />
		{/each}
	{/if}
{/snippet}

{#if rope}
	<Section variant="panel" label="Rope" aliases={['cable', 'chain', 'wire', 'cord', 'string', 'winch']}>
		<Chips id="rope-style" label="Kind" options={STYLES} value={rope.style} onpress={(/** @type {string} */ style) => setRope({ style })} />
		{@render ends('a', 'Start')}
		{@render ends('b', 'End')}
		<SliderRow id="rope-length" label="Length" min={0.1} max={30} step={0.05} value={rope.length} onchange={(length) => setRope({ length })} />
		<UiButton id="rope-fit" size="sm" variant="ghost" disabled={!rope.b} title="Just longer than the way between its ends" onclick={fit}>Fit to its ends</UiButton>
		<SliderRow id="rope-radius" label="Thickness" min={0.004} max={0.2} step={0.002} decimals={3} value={rope.radius} onchange={(radius) => setRope({ radius })} />
		<InsToggle id="rope-still" checked={rope.still} onchange={(/** @type {any} */ e) => setRope({ still: e.currentTarget.checked })}>Never swings (costs nothing)</InsToggle>
		{#if rope.b}<InsToggle id="rope-load" checked={rope.load} onchange={(/** @type {any} */ e) => setRope({ load: e.currentTarget.checked })}>Holds weight while the simulation runs</InsToggle>{/if}
		{#if !rope.still}
			<SliderRow id="rope-wind" label="Catches wind" min={0} max={3} step={0.05} value={rope.wind} onchange={(wind) => setRope({ wind })} />
			<InsToggle id="rope-collide" checked={rope.collide} onchange={(/** @type {any} */ e) => setRope({ collide: e.currentTarget.checked })}>Lies on things</InsToggle>
		{/if}
		{#if why}<p id="soft-note" class="text-xs text-text-2">{/** @type {any} */ (WHY)[why]}</p>{/if}
	</Section>
{:else}
	<Section variant="panel" label="Cloth" closed={!cloth} aliases={['fabric', 'flag', 'curtain', 'cape', 'sail', 'soft', 'drape', 'pin', 'tear', 'rip', 'torn', 'cut', 'tattered', 'seam']}>
		<InsToggle id="cloth-on" checked={!!cloth} onchange={(/** @type {any} */ e) => setSoft(object.uuid, 'cloth', e.currentTarget.checked ? {} : null)}>Move as cloth</InsToggle>
		{#if cloth}
			<Chips id="cloth-fabric" label="Fabric" options={fabrics} value={cloth.fabric} onpress={pickFabric} />
			<div class="ui-row items-center gap-2">
				<span class="w-20 shrink-0 text-xs text-text-muted">Held by</span>
				<ThemedSelect id="cloth-pin" items={PINS} value={cloth.pin} onchange={(/** @type {any} */ pin) => setCloth(pin === 'points' ? { pin } : { pin, points: [] })} />
			</div>
			{#if cloth.pin === 'points'}
				<UiButton id="cloth-pick" size="sm" variant={picking ? 'primary' : 'ghost'} onclick={() => pickPins(picking ? null : object.uuid)}>{picking ? 'Done' : 'Pick points (' + cloth.points.length + ')'}</UiButton>
				{#if picking}<p class="text-xs text-text-muted">Click the cloth to hold it there; click a dot to let go.</p>{/if}
			{/if}
			<div class="ui-row items-center gap-2">
				<span class="w-20 shrink-0 text-xs text-text-muted">Fastened to</span>
				<ThemedSelect id="cloth-to" items={[{ value: '', name: 'Its own place' }, ...others]} value={cloth.to?.uuid ?? ''} onchange={(/** @type {any} */ v) => setCloth({ to: fastenTo(object, v, '') })} />
			</div>
			{#if bones.length}
				<div class="ui-row items-center gap-2">
					<span class="w-20 shrink-0 text-xs text-text-muted">Bone</span>
					<ThemedSelect id="cloth-bone" items={bones} value={cloth.to?.bone ?? ''} onchange={(/** @type {any} */ v) => setCloth({ to: fastenTo(object, cloth.to?.uuid ?? '', v) })} />
				</div>
			{/if}
			{#if ['top', 'bottom', 'left', 'right'].includes(cloth.pin)}
				<SliderRow id="cloth-gather" label="Gathered" min={0} max={0.7} step={0.05} value={cloth.gather} onchange={(gather) => setCloth({ gather })} />
			{/if}
			<SliderRow id="cloth-wind" label="Catches wind" min={0} max={3} step={0.05} value={cloth.wind} onchange={(wind) => setCloth({ wind })} />
			<SliderRow id="cloth-stiff" label="Stiffness" min={0} max={1} step={0.01} value={cloth.stiff} onchange={(stiff) => setCloth({ stiff })} />
			<SliderRow id="cloth-stretch" label="Stretch" min={0} max={1} step={0.01} value={cloth.stretch} onchange={(stretch) => setCloth({ stretch })} />
			<SliderRow id="cloth-weight" label="Weight (kg/m²)" min={0.02} max={5} step={0.01} value={cloth.weight} onchange={(weight) => setCloth({ weight })} />
			<SliderRow id="cloth-damp" label="Damping" min={0} max={1} step={0.01} value={cloth.damp} onchange={(damp) => setCloth({ damp })} />
			<Chips id="cloth-tear" label="Tears" options={TEARS} value={tearKind} onpress={(/** @type {string} */ k) => setTear(k === 'no' ? null : TEAR_PRESETS[k])} />
			{#if tear}
				<InsToggle id="tear-on" checked={tear.on} onchange={(/** @type {any} */ e) => setTear({ on: e.currentTarget.checked })}>Tears when pulled or hit too hard</InsToggle>
				{#if tear.on}
					<SliderRow id="tear-strength" label="Strength" min={0} max={1} step={0.01} value={tear.strength} onchange={(strength) => setTear({ strength })} />
					<div class="ui-row items-center gap-2">
						<span class="w-20 shrink-0 text-xs text-text-muted">Weak seam</span>
						<ThemedSelect id="tear-seam" items={tear.lines.length ? [...SEAM_NAMES, { value: 'lines', name: 'Its own lines' }] : SEAM_NAMES} value={tear.seam} onchange={(/** @type {any} */ seam) => setTear({ seam })} />
					</div>
					<div class="ui-row items-center gap-2">
						<span class="w-20 shrink-0 text-xs text-text-muted">Cut by</span>
						<ThemedSelect id="tear-blade" items={[{ value: '', name: 'Nothing' }, ...others]} value={tear.blades[0] ?? ''} onchange={(/** @type {any} */ v) => setTear({ blades: v ? [v] : [] })} />
					</div>
				{/if}
				<SliderRow id="tear-worn" label="Torn already" min={0} max={1} step={0.01} value={tear.worn} onchange={(worn) => setTear({ worn })} />
				<SliderRow id="tear-fray" label="Loose threads" min={0} max={1} step={0.01} value={tear.fray} onchange={(fray) => setTear({ fray })} />
				<p class="text-[length:var(--fs-badge)] italic text-text-muted">It tears while the game runs, in the same place for everyone. When the run stops it is whole again.</p>
			{/if}
			<SliderRow id="cloth-detail" label="Detail" min={1} max={3} step={1} decimals={0} value={cloth.detail} onchange={(detail) => setCloth({ detail })} />
			<InsToggle id="cloth-collide" checked={cloth.collide} onchange={(/** @type {any} */ e) => setCloth({ collide: e.currentTarget.checked })}>Lies on things and people</InsToggle>
			<InsToggle id="cloth-self" checked={cloth.self} onchange={(/** @type {any} */ e) => setCloth({ self: e.currentTarget.checked })}>Folds touch each other (slower)</InsToggle>
			<p class="text-[length:var(--fs-badge)] italic text-text-muted">Each person's device draws its own folds. Cloth lies on things; it does not push them.</p>
			{#if why}<p id="soft-note" class="text-xs text-text-2">{/** @type {any} */ (WHY)[why]}</p>{/if}
		{/if}
	</Section>
{/if}
