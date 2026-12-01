<script>
	// 111 deform-ui — Inspector > Deform: bend any object (a shape, a group, an imported or animated model) with a
	// lattice of control points, without editing its mesh. Points per axis 2-5, presets with amount and axis, the
	// control points on the gizmo (Edit points), Reset, Apply, and the FORMS list (save, rename, delete, blend to a
	// form over seconds with an easing). Every button is the same replicated, undoable write the AI's
	// `edit_shape {action: 'deform' | 'form'}` takes (latticeActions.js). Loaded lazily by the Inspector.
	import Section from '../../ui/Section.svelte';
	import PropRow from '../../ui/PropRow.svelte';
	import DragRow from '../../ui/DragRow.svelte';
	import Segmented from '../../ui/Segmented.svelte';
	import Chips from '../../ui/Chips.svelte';
	import Toggle from '../../ui/Toggle.svelte';
	import ThemedSelect from '../../ui/ThemedSelect.svelte';
	import UiButton from '../../ui/Button.svelte';
	import { sceneRevision } from '../../../stores/sceneStore';
	import { peers } from '../../../stores/appStore';
	import { normalizeLattice, latticeIsNewer, LATTICE_NEWER_NOTE, LATTICE_MIN, LATTICE_MAX, REST_FORM, FORMS_MAX, formName } from '$lib/lattice/latticeCore.js';
	import { LATTICE_EASES, latticeSkipped } from '$lib/lattice/latticeRuntime.js';
	import {
		addLattice,
		removeLattice,
		presetLattice,
		resetLattice,
		applyLattice,
		saveLatticeForm,
		renameLatticeForm,
		deleteLatticeForm,
		applyLatticeForm,
		latticeRefusal,
		latticeOlderPeers,
		latticeLeftOut
	} from '$lib/lattice/latticeActions.js';
	import { latticeEditing, startLatticeEdit, stopLatticeEdit } from '$lib/lattice/latticeEdit.js';

	/** @type {{ object: any }} */
	let { object } = $props();

	const uuid = $derived(object?.uuid ?? '');
	const raw = $derived.by(() => {
		void $sceneRevision;
		return object?.userData?.lattice ?? null;
	});
	const newer = $derived(!!raw && latticeIsNewer(raw));
	const lat = $derived(raw && !newer ? normalizeLattice(raw) : null);
	/** what a lattice would leave out, or why it cannot go on at all */
	const parts = $derived.by(() => {
		void $sceneRevision;
		return object ? latticeSkipped(object) : { deformable: 0, skipped: [], sentence: '' };
	});
	const leftOut = $derived.by(() => {
		void $sceneRevision;
		return lat ? latticeLeftOut(uuid) : '';
	});
	const older = $derived.by(() => {
		void $peers;
		void $sceneRevision;
		return lat ? latticeOlderPeers().length : 0;
	});
	const editing = $derived($latticeEditing?.uuid === uuid ? $latticeEditing : null);
	const forms = $derived(lat ? [REST_FORM, ...Object.keys(lat.forms ?? {})] : []);
	const moved = $derived(!!lat && lat.p.some((/** @type {number} */ v) => v !== 0));
	/** the form the object is in now ('' = hand-shaped) */
	const current = $derived(lat ? lat.form ?? (moved ? '' : REST_FORM) : '');

	const AXES = /** @type {const} */ (['x', 'y', 'z']);
	const PRESETS = [
		{ value: 'squash', label: 'Squash', title: 'Flatten along the axis and bulge out the sides (keeps the volume; the low face stays put)' },
		{ value: 'stretch', label: 'Stretch', title: 'Lengthen along the axis and thin the sides (keeps the volume; the low face stays put)' },
		{ value: 'bend', label: 'Bend', title: 'Curve it along the axis (amount 1 = a quarter turn)' },
		{ value: 'twist', label: 'Twist', title: 'Turn the top against the bottom about the axis (amount 1 = a quarter turn)' },
		{ value: 'taper', label: 'Taper', title: 'Narrow it toward the top of the axis (a negative amount widens it)' },
		{ value: 'skew', label: 'Skew', title: 'Lean it: the top slides sideways while the bottom stays' }
	];

	// this person's choices for the next preset / blend (local: nothing here is stored until a button writes it)
	let preset = $state('');
	let amount = $state(0.3);
	let axis = $state(/** @type {'x' | 'y' | 'z'} */ ('y'));
	let seconds = $state(0.4);
	let ease = $state('inout');
	let newName = $state('');
	let renaming = $state('');
	let renameText = $state('');
	let note = $state('');

	// another object: the lit chip, the note and a half-typed name were about the one before (amount, axis, seconds
	// and easing are this person's choices and stay)
	let shownFor = '';
	$effect.pre(() => {
		if (uuid === shownFor) return;
		shownFor = uuid;
		preset = '';
		note = '';
		renaming = '';
		newName = '';
	});

	/** @param {string} [why] */
	const say = (why) => (note = why ?? latticeRefusal(uuid));

	function start() {
		note = '';
		if (!addLattice(uuid, { n: [3, 3, 3] })) say();
	}
	/** @param {number} i @param {number} v */
	function setCount(i, v) {
		if (!lat) return;
		const n = [...lat.n];
		n[i] = Math.min(LATTICE_MAX, Math.max(LATTICE_MIN, Math.round(v)));
		if (n.join() === lat.n.join()) return;
		const reopen = !!editing;
		if (!addLattice(uuid, { n })) say();
		if (reopen) startLatticeEdit(uuid); // the cage is rebuilt for the new counts anyway; keep it open
	}
	/** @param {string} which */
	function shape(which) {
		preset = which;
		note = '';
		if (!presetLattice(uuid, which, amount, axis)) say();
	}
	/** a new amount or axis re-shapes with the preset last pressed */
	function reshape() {
		if (preset && lat) presetLattice(uuid, preset, amount, axis);
	}
	function toggleEdit() {
		if (editing) stopLatticeEdit();
		else if (!startLatticeEdit(uuid)) say('This object has no lattice to edit.');
	}
	async function apply() {
		note = '';
		stopLatticeEdit();
		const r = await applyLattice(uuid);
		if (!r.ok) say(r.why);
	}
	function save() {
		const nm = formName(newName);
		if (!nm) return say('A form needs a short name (letters, digits, spaces); "rest" is taken by the undeformed shape.');
		if (!(lat?.forms?.[nm]) && forms.length - 1 >= FORMS_MAX) return say('An object keeps at most ' + FORMS_MAX + ' forms: delete one first.');
		note = '';
		if (saveLatticeForm(uuid, nm)) newName = '';
		else say();
	}
	/** @param {string} name */
	function beginRename(name) {
		renaming = name;
		renameText = name;
	}
	function commitRename() {
		const from = renaming;
		renaming = '';
		if (!from || formName(renameText) === from) return;
		note = '';
		if (!renameLatticeForm(uuid, from, renameText, { quiet: true })) say();
	}
	/** @param {string} name */
	function blend(name) {
		note = '';
		applyLatticeForm(uuid, name, seconds, ease);
	}
</script>

{#if raw || parts.deformable || parts.skipped.length}
<Section variant="panel" label="Deform">
	<div id="deform-section" class="flex flex-col gap-1">
		{#if newer}
			<p id="deform-newer" class="text-[length:var(--fs-badge)] text-text-2">{LATTICE_NEWER_NOTE}</p>
		{:else if !lat}
			{#if parts.deformable}
				<p class="text-[length:var(--fs-badge)] text-text-faint">Bend, squash or twist this object with a box of control points around it. The mesh is not edited until you apply it.</p>
				<div class="flex justify-end">
					<UiButton id="deform-start" size="sm" variant="outline" icon="grid-3x3" text="Add deform" title="Put a lattice of 3 x 3 x 3 control points around this object (one undo)" onclick={start} />
				</div>
			{:else}
				<p id="deform-refused" class="text-[length:var(--fs-badge)] text-text-faint">{parts.sentence}</p>
			{/if}
		{:else}
			{#each AXES as a, i (a)}
				<DragRow id={`deform-n-${a}`} label={`Points ${a.toUpperCase()}`} title={`Control points along ${a.toUpperCase()} (${LATTICE_MIN}-${LATTICE_MAX}; more points = finer control; the shape is kept)`} value={lat.n[i]} min={LATTICE_MIN} max={LATTICE_MAX} step={0.05} decimals={0} onchange={(v) => setCount(i, v)} />
			{/each}
			<PropRow label="Smooth" valueBox={false}>
				{#snippet control()}
					<Toggle id="deform-smooth" label="Smooth curve" title="One smooth curve through all the points (on), or straight between neighbours (off)" checked={lat.mode === 'bez'} onchange={(v) => addLattice(uuid, { mode: v ? 'bez' : 'tri' })} />
				{/snippet}
			</PropRow>
			<Chips id="deform-presets" label="Preset shape" size="sm" options={PRESETS.map((p) => ({ ...p, id: `deform-preset-${p.value}` }))} value={preset || null} onpress={(v) => shape(v)} />
			<DragRow id="deform-amount" label="Amount" title="How strong the preset is (0.3 = 30 % of the size; bend and twist: 1 = a quarter turn). A change re-shapes with the preset last pressed" value={amount} min={-2} max={2} step={0.01} decimals={2} onchange={(v) => { amount = v; reshape(); }} />
			<PropRow label="Axis" valueBox={false}>
				{#snippet control()}
					<Segmented id="deform-axis" label="Preset axis" options={AXES.map((a) => ({ value: a, label: a.toUpperCase(), title: `The preset works along ${a.toUpperCase()}` }))} value={axis} onchange={(v) => { axis = /** @type {'x' | 'y' | 'z'} */ (v); reshape(); }} />
				{/snippet}
			</PropRow>
			<div class="flex flex-wrap items-center justify-end gap-1">
				<UiButton id="deform-edit" size="sm" variant={editing ? 'primary' : 'outline'} icon="move-3d" text={editing ? 'Done' : 'Edit points'} pressed={!!editing} title="Show the control points: tap or click one to move it with the gizmo (one undo per drag)" onclick={toggleEdit} />
				<UiButton id="deform-reset" size="sm" variant="ghost" icon="rotate-ccw" text="Reset" title="Every point back to rest: the undeformed shape (forms are kept; one undo)" disabled={!moved} onclick={() => { preset = ''; resetLattice(uuid); }} />
				<UiButton id="deform-apply" size="sm" variant="outline" icon="check" text="Apply" title="Bake the shape into the mesh and take the lattice off (one undo)" onclick={apply} />
				<UiButton id="deform-remove" size="sm" variant="ghost" icon="trash-2" text="Remove" title="Take the lattice off; the mesh is as it was (one undo)" onclick={() => { stopLatticeEdit(); removeLattice(uuid); }} />
			</div>
			{#if editing}
				<p id="deform-edit-hint" class="text-[length:var(--fs-badge)] text-text-faint">{editing.index >= 0 ? `Point ${editing.index}: drag the gizmo to move it.` : 'Tap or click a dot to move that point.'}</p>
			{/if}

			<h4 class="mt-1 text-[length:var(--fs-badge)] font-semibold text-text-2">Forms</h4>
			<ul id="deform-forms" class="flex flex-col gap-0.5" aria-label="Forms">
				{#each forms as name (name)}
					<li class="flex items-center gap-1" data-form={name}>
						{#if renaming === name}
							<input
								id="deform-rename-input"
								class="ui-input min-w-0 flex-1 px-1 py-0.5 text-xs"
								aria-label={`New name for ${name}`}
								maxlength="32"
								bind:value={renameText}
								onkeydown={(e) => {
									if (e.key === 'Enter') commitRename();
									else if (e.key === 'Escape') renaming = '';
								}}
								onblur={commitRename}
							/>
						{:else}
							<UiButton size="sm" variant={current === name ? 'primary' : 'ghost'} icon="play" text={name} pressed={current === name} data-form-blend={name} title={`Blend to "${name}" over ${seconds} s (${ease})`} onclick={() => blend(name)} />
							<span class="flex-1"></span>
						{/if}
						{#if name !== REST_FORM && renaming !== name}
							<UiButton size="sm" variant="icon" icon="pencil" label={`Rename ${name}`} data-form-rename={name} title="Rename this form (timeline keys that use the old name stop moving it)" onclick={() => beginRename(name)} />
							<UiButton size="sm" variant="icon" icon="trash-2" label={`Delete ${name}`} data-form-delete={name} title="Delete this form (one undo)" onclick={() => deleteLatticeForm(uuid, name)} />
						{/if}
					</li>
				{/each}
			</ul>
			<div class="flex items-center gap-1">
				<input
					id="deform-form-name"
					class="ui-input min-w-0 flex-1 px-1 py-0.5 text-xs"
					placeholder="Name this shape"
					aria-label="Form name"
					maxlength="32"
					bind:value={newName}
					onkeydown={(e) => e.key === 'Enter' && save()}
				/>
				<UiButton id="deform-form-save" size="sm" variant="outline" icon="save" text="Save form" title="Keep the shape it has now under this name (a form of that name is replaced; one undo)" disabled={!newName.trim()} onclick={save} />
			</div>
			<DragRow id="deform-seconds" label="Blend" title="How long a blend to a form takes, in seconds (0 = at once)" value={seconds} min={0} max={60} step={0.01} decimals={2} onchange={(v) => (seconds = v)} />
			<PropRow label="Easing" valueBox={false}>
				{#snippet control()}
					<ThemedSelect id="deform-ease" class="min-w-0" title="How the blend speeds up and slows down" items={LATTICE_EASES.map((e) => ({ value: e, name: e === 'inout' ? 'in and out' : e }))} value={ease} onchange={(v) => (ease = String(v ?? 'inout'))} />
				{/snippet}
			</PropRow>

			{#if leftOut}
				<p id="deform-left-out" class="text-[length:var(--fs-badge)] text-text-faint">{leftOut}</p>
			{/if}
			{#if older}
				<p id="deform-older" class="text-[length:var(--fs-badge)] text-text-2">{older === 1 ? 'Someone in this session uses' : older + ' people in this session use'} an older version: they do not see deform changes, and Apply waits until everyone is on this version.</p>
			{/if}
			<p class="text-[length:var(--fs-badge)] text-text-faint">Physics colliders keep the undeformed shape until you apply it.</p>
		{/if}
		{#if note}
			<p id="deform-note" role="status" class="text-[length:var(--fs-badge)] text-text-2">{note}</p>
		{/if}
	</div>
</Section>
{/if}
