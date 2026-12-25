<script>
	// 102 M7 — Inspector ▸ Constraints, for one selected object: its constraint stack (look at,
	// copy transform / parent, limit rotation, two-bone IK, chain IK; 65: walk on legs). Add, reorder (the stack runs
	// top to bottom), mute, weight (keyable on the Timeline), target / pole pickers, and a status
	// line from the last frame. LAZY: Inspector loads it with {#await import()}, so the editor's
	// boot graph only carries the runtime. Every write goes through rig/constraintEdit.js.
	import Section from '../../ui/Section.svelte';
	import UiButton from '../../ui/Button.svelte';
	import SliderRow from '../../ui/SliderRow.svelte';
	import ThemedSelect from '../../ui/ThemedSelect.svelte';
	import Checkbox from '../../ui/Checkbox.svelte';
	import { sceneRevision, objectsGroup } from '../../../stores/sceneStore';
	import { AXES } from '$lib/rig/constraintCore.js';
	import { lastResults, walkStatusFor, servoStatus } from '$lib/rig/constraintRuntime.js';
	import { SERVO_DEFAULTS, SERVO_EASES } from '$lib/rig/servoCore.js';
	import {
		constraintsOf,
		addConstraint,
		updateConstraint,
		removeConstraint,
		moveConstraint,
		setParentOffset,
		beginConstraintGesture,
		endConstraintGesture,
		makeItWalk
	} from '$lib/rig/constraintEdit.js';
	import { followsOf } from '$lib/rig/halfMark.js';
	import { selectObject } from '$lib/objectActions';
	import { showToast } from '../../../stores/appStore';

	/** @type {{ object: any }} */
	let { object } = $props();

	const KIND_LABEL = /** @type {Record<string, string>} */ ({
		lookat: 'Look at',
		copy: 'Copy transform',
		limit: 'Limit rotation',
		ik2: 'Two-bone IK',
		ikchain: 'Chain IK',
		walk: 'Walk on legs',
		servo: 'Servo', // 65-servo
		stroke: 'Stroke stop',
		follow: 'Damped follow', // 96 R6
		spring: 'Spring chain'
	});
	// 65: the walk's stepping modes, in words
	const WALK_MODES = [
		{ value: 'distance', name: 'By distance (steps with the speed)' },
		{ value: 'clock', name: 'Same feet for everyone' }
	];
	const ADD_ITEMS = [
		{ value: 'walk', name: 'Walk on legs (finds the legs)' },
		{ value: 'lookat', name: 'Look at' },
		{ value: 'copy', name: 'Copy transform' },
		{ value: 'parent', name: 'Parent (follow with offset)' },
		{ value: 'limit', name: 'Limit rotation' },
		{ value: 'ik2', name: 'Two-bone IK (arm, leg)' },
		{ value: 'ikchain', name: 'Chain IK (tail, tentacle)' },
		{ value: 'servo', name: 'Servo (turn or slide to a target)' },
		{ value: 'stroke', name: 'Stroke stop (a piston between two parts)' },
		{ value: 'follow', name: 'Damped follow (ears after a head)' },
		{ value: 'spring', name: 'Spring chain (a tail that swings)' }
	];
	const AXIS_ITEMS = AXES.map((a) => ({ value: a, name: a.toUpperCase() }));
	// 65-servo
	const SERVO_MODE_ITEMS = [
		{ value: 'angle', name: 'Turn to an angle' },
		{ value: 'length', name: 'Slide to a length' }
	];
	const SERVO_AXIS_ITEMS = ['x', 'y', 'z'].map((a) => ({ value: a, name: a.toUpperCase() }));
	const SERVO_EASE_ITEMS = SERVO_EASES.map((e) => ({ value: e, name: e[0].toUpperCase() + e.slice(1) }));
	/** a servo value in its unit @param {any} c @param {number} v */
	const servoUnit = (c, v) => (c.mode === 'length' ? v.toFixed(2) + ' m' : Math.round(v) + ' deg');

	const list = $derived.by(() => {
		void $sceneRevision;
		return object ? constraintsOf(object.uuid) : [];
	});

	/** status lines refresh a few times a second (the runtime writes them every frame) */
	let tick = $state(0);
	$effect(() => {
		const t = setInterval(() => (tick = (tick + 1) % 1e6), 400);
		return () => clearInterval(t);
	});

	/** named nodes inside an object (bones first) for the bone pickers @param {any} o */
	function bonesOf(o) {
		/** @type {{value: string, name: string}[]} */
		const bones = [];
		/** @type {{value: string, name: string}[]} */
		const parts = [];
		const seen = new Set();
		o?.traverse?.((/** @type {any} */ n) => {
			if (n === o || !n.name || seen.has(n.name) || n.userData?.isHelper || followsOf(n)) return;
			seen.add(n.name);
			if (n.isBone) bones.push({ value: n.name, name: n.name });
			else parts.push({ value: n.name, name: 'Part: ' + n.name });
		});
		return [...bones, ...parts].slice(0, 400);
	}
	const ownerBones = $derived.by(() => {
		void $sceneRevision;
		return [{ value: '', name: 'This object' }, ...bonesOf(object)];
	});
	/** every object a constraint may target: the scene's objects (not this one), by name */
	const targets = $derived.by(() => {
		void $sceneRevision;
		/** @type {{value: string, name: string}[]} */
		const out = [];
		/** @type {any} */ (/** @type {any} */ ($objectsGroup))?.traverse?.((/** @type {any} */ n) => {
			if (n === $objectsGroup || n.uuid === object?.uuid || !n.parent || n.isBone) return;
			if (n.parent !== $objectsGroup && !n.parent?.userData?.isGroupObject && n.parent?.type !== 'Group') return;
			if (n.userData?.isHelper || n.userData?.transient) return;
			out.push({ value: n.uuid, name: n.name || n.type });
		});
		out.sort((a, b) => a.name.localeCompare(b.name));
		return [{ value: '', name: 'No target' }, ...out.slice(0, 500)];
	});
	/** @param {string} uuid */
	function objectByUuid(uuid) {
		return uuid ? /** @type {any} */ ($objectsGroup)?.getObjectByProperty?.('uuid', uuid) : null;
	}

	/** 65: "Make it walk" (the Add item, and Find the legs again) @param {{reset?: boolean}} [opts] */
	function walkHere(opts = {}) {
		const res = makeItWalk(object.uuid, opts);
		if ('error' in res) showToast(res.error.charAt(0).toUpperCase() + res.error.slice(1));
		else showToast('Walks on ' + res.legs.length + ' legs' + (res.hull ? ', riding on ' + res.hull : '') + (res.added ? ' (' + res.added + ' leg IK added)' : ''));
	}

	/** the Add select's value (cleared after each pick) @type {string | undefined} */
	let addValue = $state(undefined);

	/** @param {string} kind */
	function add(kind) {
		if (!object || !kind) return;
		if (kind === 'walk') return walkHere();
		const made = addConstraint(object.uuid, kind === 'parent' ? 'copy' : kind, kind === 'parent' ? { parent: true, scale: true } : {});
		if (!made) showToast('An object takes at most 16 constraints');
	}

	/** the weight scrub: one undo entry per drag (closed after a short pause) */
	/** @type {ReturnType<typeof setTimeout> | null} */
	let gestureTimer = null;
	/** @param {string} id @param {number} w */
	function scrubWeight(id, w) {
		beginConstraintGesture(object.uuid);
		updateConstraint(object.uuid, id, { weight: w });
		if (gestureTimer) clearTimeout(gestureTimer);
		const uuid = object.uuid;
		gestureTimer = setTimeout(() => endConstraintGesture(uuid), 400);
	}

	/** 65-servo: a servo's target / a stroke's limits scrub like the weight: one undo entry per drag
	 * @param {string} id @param {Record<string, any>} patch */
	function scrub(id, patch) {
		beginConstraintGesture(object.uuid);
		updateConstraint(object.uuid, id, patch);
		if (gestureTimer) clearTimeout(gestureTimer);
		const uuid = object.uuid;
		gestureTimer = setTimeout(() => endConstraintGesture(uuid), 400);
	}

	/** 65-servo: a stroke's piston length right now (m), null without both ends @param {any} c */
	function strokeNow(c) {
		void tick;
		const r = lastResults.get(object.uuid + '|' + c.id);
		return r && typeof r.length === 'number' ? r.length : null;
	}

	/** @param {any} c */
	async function keyWeight(c) {
		const { keyConstraintWeight } = await import('$lib/rig/constraintKeys.js');
		const done = keyConstraintWeight(object.uuid, c.id, c.weight, { objectName: object.name, label: 'Weight: ' + (c.name || KIND_LABEL[c.kind]) });
		if (done) showToast('Keyed the weight (' + Math.round(c.weight * 100) + ' %) at ' + done.t.toFixed(2) + ' s on the Timeline');
	}

	/** an IK entry a walk drives (its foot) @param {any} c */
	function walkFoot(c) {
		if (c.kind !== 'ik2' && c.kind !== 'ikchain') return false;
		const w = list.find((x) => x.kind === 'walk');
		return !!w && w.legs.some((/** @type {any} */ l) => l.foot === c.bone);
	}

	/** @param {any} c */
	function status(c) {
		void tick;
		if (c.mute) return 'Muted';
		if (c.kind === 'walk') {
			const why = walkStatusFor(object.uuid);
			if (why === 'no legs') return 'No legs yet: Find the legs';
			if (why.startsWith('missing')) return 'Some legs are missing (' + why.slice(15) + '): Find the legs again';
			if (why) return why.charAt(0).toUpperCase() + why.slice(1);
			const r = lastResults.get(object.uuid + '|' + c.id);
			return r?.reason === 'off' ? 'Off: the legs rest' : r ? 'Walking' : '';
		}
		const r = lastResults.get(object.uuid + '|' + c.id);
		if (!r) return '';
		if (!r.ok && r.reason === 'no target' && walkFoot(c)) return 'A foot of the walk (at rest while the walk is off)';
		if (!r.ok)
			return r.reason === 'off'
				? 'Weight 0'
				: r.reason === 'no target'
					? c.kind === 'stroke'
						? 'Pick both ends of the piston'
						: 'Pick a target'
					: r.reason === 'chain too short'
						? 'Not enough parents above this node'
						: r.reason === 'rest outside stroke'
							? 'Its rest pose is outside the stroke: widen min / max'
							: (r.reason ?? '');
		if (c.kind === 'servo') {
			const st = servoStatus(object.uuid, c.id);
			if (!st) return '';
			if (st.held !== null) return 'Held by the stroke stop at ' + servoUnit(c, st.held) + ' (sent to ' + servoUnit(c, st.goal) + ')';
			return st.moving ? 'At ' + servoUnit(c, st.value) + ', moving to ' + servoUnit(c, st.goal) + (st.flow ? ' (a flow node)' : '') : 'At ' + servoUnit(c, st.value);
		}
		if (c.kind === 'stroke') return (r.stopped ? 'Holding at the stop: ' : 'Piston ') + (r.length ?? 0).toFixed(2) + ' m';
		if (r.miss !== undefined && r.miss > 0.005) return 'Out of reach by ' + r.miss.toFixed(2) + ' m';
		return c.kind === 'limit' ? 'Active' : c.kind === 'spring' ? 'Swinging on springs' : c.kind === 'follow' ? 'Following' : 'On target';
	}
</script>

<!-- a checkbox with its words beside it (Checkbox's own label is the accessible name only) -->
{#snippet check(/** @type {string} */ text, /** @type {boolean} */ on, /** @type {(v: boolean) => void} */ set, disabled = false, /** @type {string} */ name = text)}
	<label class="flex items-center gap-1.5" class:opacity-60={disabled}>
		<Checkbox label={name} checked={on} {disabled} onchange={set} />
		<span>{text}</span>
	</label>
{/snippet}

<!-- 65: the walk's rows (the legs are its IK entries below; speed belongs to whatever moves the body) -->
{#snippet walkRows(/** @type {any} */ c)}
	{@const hullItems = [{ value: '', name: 'None (only the legs move)' }, ...ownerBones.slice(1)]}
	<p class="text-text-muted" data-walk-legs>{c.legs.length} legs: {c.legs.map((/** @type {any} */ l) => l.foot).join(', ') || 'none yet'}</p>
	<div class="flex items-center gap-2">
		<span class="w-20 shrink-0 text-text-muted">Rides</span>
		<ThemedSelect class="min-w-0 flex-1" items={hullItems} value={c.hull} clip={false} title="The part that rises and tilts on the feet (the shell, the hips)" id={'walk-hull-' + c.id} onchange={(v) => updateConstraint(object.uuid, c.id, { hull: v })} />
	</div>
	<SliderRow label="Stride" value={c.stride} min={0.02} max={Math.max(2, c.stride * 2)} step={0.01} id={'walk-stride-' + c.id} onchange={(v) => updateConstraint(object.uuid, c.id, { stride: v })} />
	<SliderRow label="Step height" value={c.stepHeight} min={0} max={Math.max(0.5, c.stepHeight * 2)} step={0.005} decimals={3} id={'walk-height-' + c.id} onchange={(v) => updateConstraint(object.uuid, c.id, { stepHeight: v })} />
	<SliderRow label="Step time" value={c.stepTime} min={0.05} max={1.5} step={0.01} id={'walk-time-' + c.id} onchange={(v) => updateConstraint(object.uuid, c.id, { stepTime: v })} />
	<p class="text-text-faint">Speed feel: a short step time skitters, a long one stalks.</p>
	<SliderRow label="Body follow" value={c.follow} min={0} max={1} step={0.05} id={'walk-follow-' + c.id} onchange={(v) => updateConstraint(object.uuid, c.id, { follow: v })} />
	<div class="flex items-center gap-2">
		<span class="w-20 shrink-0 text-text-muted">Stepping</span>
		<ThemedSelect class="min-w-0 flex-1" items={WALK_MODES} value={c.mode} clip={false} title="By distance: a foot steps when the body has carried it a stride. Same feet for everyone: the legs take turns on the shared clock, so every computer plants the same spots (for games where a foot's contact matters)" id={'walk-mode-' + c.id} onchange={(v) => updateConstraint(object.uuid, c.id, { mode: v })} />
	</div>
	<div class="flex items-center gap-2">
		<UiButton size="sm" icon="footprints" title="Look for the legs again in the rest pose (after you add, remove or rename a leg)" data-walk-find onclick={() => walkHere()}>Find the legs again</UiButton>
	</div>
	<p class="text-text-faint">The walk moves the legs and the body's lift. What moves the body (a path, a player, physics) sets its speed and keeps it near the ground: a body under a surface stays under it.</p>
{/snippet}

<Section variant="panel" label="Constraints" aliases={['IK', 'Inverse kinematics', 'Look at', 'Constraint', 'Parent', 'Walk', 'Legs', 'Gait', 'Speed feel', 'Damped follow', 'Spring chain', 'Tail', 'Jiggle']}>
	<div id="constraints-section" class="flex flex-col gap-2 text-xs">
		{#if !list.length}
			<p class="text-text-muted">Make this object (or one of its bones) look at, follow or reach for another object, or walk on its legs. Every peer runs the same constraints.</p>
		{/if}
		{#each list as c, i (c.id)}
			<div class="flex flex-col gap-1 rounded border border-border p-1.5" data-constraint={c.id} data-constraint-kind={c.kind}>
				<div class="flex items-center gap-1">
					<b class="min-w-0 flex-1 truncate" title="Runs {i + 1} of {list.length}: the stack runs top to bottom">{i + 1}. {KIND_LABEL[c.kind] ?? 'Newer constraint'}</b>
					{#if KIND_LABEL[c.kind]}
						<UiButton variant="icon" size="sm" icon={c.mute ? 'eye-off' : 'eye'} pressed={!c.mute} title={c.mute ? 'Muted: turn this constraint back on' : 'Mute this constraint'} aria-label={c.mute ? 'Unmute' : 'Mute'} data-constraint-mute onclick={() => updateConstraint(object.uuid, c.id, { mute: !c.mute })} />
						<UiButton variant="icon" size="sm" icon="keyframe" title="Key this weight on the Timeline at the playhead" aria-label="Key weight" data-constraint-key onclick={() => keyWeight(c)} />
					{/if}
					<UiButton variant="icon" size="sm" icon="chevron-up" disabled={i === 0} title="Move up (runs earlier)" aria-label="Move up" onclick={() => moveConstraint(object.uuid, c.id, -1)} />
					<UiButton variant="icon" size="sm" icon="chevron-down" disabled={i === list.length - 1} title="Move down (runs later)" aria-label="Move down" onclick={() => moveConstraint(object.uuid, c.id, 1)} />
					<UiButton variant="icon" size="sm" icon="trash-2" title="Remove this constraint" aria-label="Remove" data-constraint-remove onclick={() => removeConstraint(object.uuid, c.id)} />
				</div>
				{#if KIND_LABEL[c.kind]}
					<SliderRow label="Weight" value={c.weight} min={0} max={1} step={0.01} id={'constraint-weight-' + c.id} onchange={(w) => scrubWeight(c.id, w)} />
					{#if c.kind === 'walk'}
						{@render walkRows(c)}
					{:else if ownerBones.length > 1}
						<label class="flex items-center gap-2" title={c.kind.startsWith('ik') || c.kind === 'spring' ? 'The tip of the chain (a hand, a foot, the end of a tail)' : 'The bone or part this constraint moves'}>
							<span class="w-20 shrink-0 text-text-muted">{c.kind.startsWith('ik') || c.kind === 'spring' ? 'Tip' : 'Moves'}</span>
							<ThemedSelect class="min-w-0 flex-1" items={ownerBones} value={c.bone} clip={false} title="Pick a bone or part" onchange={(v) => updateConstraint(object.uuid, c.id, { bone: v })} />
						</label>
					{/if}
					{#if c.kind !== 'limit' && c.kind !== 'walk' && c.kind !== 'servo' && c.kind !== 'spring' && !(walkFoot(c) && !c.target)}
						{@const tObj = objectByUuid(c.target?.uuid ?? '')}
						<div class="flex items-center gap-2">
							<span class="w-20 shrink-0 text-text-muted">{c.kind === 'stroke' ? 'Barrel end' : 'Target'}</span>
							<ThemedSelect class="min-w-0 flex-1" items={targets} value={c.target?.uuid ?? ''} clip={false} title="The object this constraint aims at, copies or reaches for" id={'constraint-target-' + c.id} onchange={(v) => updateConstraint(object.uuid, c.id, { target: v ? { uuid: v } : null })} />
							<UiButton variant="icon" size="sm" icon="crosshair" disabled={!tObj} title="Select the target (move it with the gizmo)" aria-label="Select target" onclick={() => tObj && selectObject(tObj.uuid)} />
						</div>
						{#if tObj && bonesOf(tObj).length}
							<div class="flex items-center gap-2">
								<span class="w-20 shrink-0 text-text-muted">Target bone</span>
								<ThemedSelect class="min-w-0 flex-1" items={[{ value: '', name: 'The object itself' }, ...bonesOf(tObj)]} value={c.target?.bone ?? ''} clip={false} title="Aim at a bone or part of the target" onchange={(v) => updateConstraint(object.uuid, c.id, { target: { uuid: c.target?.uuid ?? '', ...(v ? { bone: v } : {}) } })} />
							</div>
						{/if}
					{/if}
					{#if c.kind === 'lookat'}
						<div class="flex items-center gap-2">
							<span class="w-20 shrink-0 text-text-muted">Aim axis</span>
							<ThemedSelect class="min-w-0 flex-1" items={AXIS_ITEMS} value={c.aim} clip={false} title="The axis that points at the target (cameras and lights look down -Z)" onchange={(v) => updateConstraint(object.uuid, c.id, { aim: v })} />
						</div>
						<div class="flex items-center gap-2">
							<span class="w-20 shrink-0 text-text-muted">Up axis</span>
							<ThemedSelect class="min-w-0 flex-1" items={AXIS_ITEMS.filter((a) => a.value[1] !== c.aim[1])} value={c.up} clip={false} title="The axis that stays pointing up" onchange={(v) => updateConstraint(object.uuid, c.id, { up: v })} />
						</div>
					{:else if c.kind === 'copy'}
						<div class="flex flex-wrap items-center gap-2" title="Which parts of the target's transform to copy">
							<span class="w-20 shrink-0 text-text-muted">Copy</span>
							{#each ['X', 'Y', 'Z'] as ax, k (ax)}
								{@render check('Pos ' + ax, c.position[k], (v) => updateConstraint(object.uuid, c.id, { position: c.position.map((/** @type {boolean} */ p, /** @type {number} */ j) => (j === k ? v : p)) }), false, 'Position ' + ax)}
							{/each}
							{@render check('Rotation', c.rotation, (v) => updateConstraint(object.uuid, c.id, { rotation: v }))}
							{@render check('Scale', c.scale, (v) => updateConstraint(object.uuid, c.id, { scale: v }))}
						</div>
						<span title="Parent: follow from where it is now">{@render check('Keep offset', !!c.offset, (v) => setParentOffset(object.uuid, c.id, v), !c.target)}</span>
					{:else if c.kind === 'limit'}
						{#each ['X', 'Y', 'Z'] as ax, k (ax)}
							<div class="flex flex-col gap-1" title={'Clamp the local rotation about ' + ax + ' (degrees)'}>
								{@render check('Limit ' + ax, c.axes[k], (v) => updateConstraint(object.uuid, c.id, { axes: c.axes.map((/** @type {boolean} */ a, /** @type {number} */ j) => (j === k ? v : a)) }))}
								{#if c.axes[k]}
									<SliderRow label={ax + ' min'} value={c.min[k]} min={-180} max={180} step={1} decimals={0} onchange={(v) => updateConstraint(object.uuid, c.id, { min: c.min.map((/** @type {number} */ m, /** @type {number} */ j) => (j === k ? v : m)) })} />
									<SliderRow label={ax + ' max'} value={c.max[k]} min={-180} max={180} step={1} decimals={0} onchange={(v) => updateConstraint(object.uuid, c.id, { max: c.max.map((/** @type {number} */ m, /** @type {number} */ j) => (j === k ? v : m)) })} />
								{/if}
							</div>
						{/each}
					{:else if c.kind === 'ik2'}
						{@const pObj = objectByUuid(c.pole?.uuid ?? '')}
						<div class="flex items-center gap-2">
							<span class="w-20 shrink-0 text-text-muted">Pole</span>
							<ThemedSelect class="min-w-0 flex-1" items={[{ value: '', name: 'Bend as it bends now' }, ...targets.slice(1)]} value={c.pole?.uuid ?? ''} clip={false} title="Where the elbow or knee points" id={'constraint-pole-' + c.id} onchange={(v) => updateConstraint(object.uuid, c.id, { pole: v ? { uuid: v } : null })} />
							<UiButton variant="icon" size="sm" icon="crosshair" disabled={!pObj} title="Select the pole (move it with the gizmo)" aria-label="Select pole" onclick={() => pObj && selectObject(pObj.uuid)} />
						</div>
						{@render check('Tip turns with the target', c.tipRotation, (v) => updateConstraint(object.uuid, c.id, { tipRotation: v }))}
					{:else if c.kind === 'servo'}
						{@const d = SERVO_DEFAULTS[c.mode === 'length' ? 'length' : 'angle']}
						<div class="flex items-center gap-2">
							<span class="w-20 shrink-0 text-text-muted">Moves by</span>
							<ThemedSelect class="min-w-0 flex-1" items={SERVO_MODE_ITEMS} value={c.mode} clip={false} title="Turn about an axis to an angle (a joint), or slide along it to a length (a piston rod)" onchange={(v) => updateConstraint(object.uuid, c.id, { mode: v, min: SERVO_DEFAULTS[v === 'length' ? 'length' : 'angle'].min, max: SERVO_DEFAULTS[v === 'length' ? 'length' : 'angle'].max, value: 0, from: 0, speed: SERVO_DEFAULTS[v === 'length' ? 'length' : 'angle'].speed })} />
						</div>
						<div class="flex items-center gap-2">
							<span class="w-20 shrink-0 text-text-muted">Axis</span>
							<ThemedSelect class="min-w-0 flex-1" items={SERVO_AXIS_ITEMS} value={c.axis} clip={false} title="The part's own axis it turns about (or slides along)" onchange={(v) => updateConstraint(object.uuid, c.id, { axis: v })} />
						</div>
						<SliderRow label={c.mode === 'length' ? 'Target (m)' : 'Target (deg)'} value={c.value} min={c.min} max={c.max} step={c.mode === 'length' ? 0.01 : 1} decimals={c.mode === 'length' ? 2 : 0} id={'constraint-servo-value-' + c.id} onchange={(v) => scrub(c.id, { value: v })} />
						<SliderRow label={c.mode === 'length' ? 'Speed (m/s)' : 'Speed (deg/s)'} value={c.speed} min={c.mode === 'length' ? 0.01 : 1} max={c.mode === 'length' ? 5 : 720} step={c.mode === 'length' ? 0.01 : 1} decimals={c.mode === 'length' ? 2 : 0} onchange={(v) => scrub(c.id, { speed: v })} />
						<div class="flex items-center gap-2">
							<span class="w-20 shrink-0 text-text-muted">Ease</span>
							<ThemedSelect class="min-w-0 flex-1" items={SERVO_EASE_ITEMS} value={c.ease} clip={false} title="How the move starts and stops" onchange={(v) => updateConstraint(object.uuid, c.id, { ease: v })} />
						</div>
						<SliderRow label="Range min" value={c.min} min={-d.limit} max={d.limit} step={c.mode === 'length' ? 0.01 : 1} decimals={c.mode === 'length' ? 2 : 0} onchange={(v) => scrub(c.id, { min: v })} />
						<SliderRow label="Range max" value={c.max} min={-d.limit} max={d.limit} step={c.mode === 'length' ? 0.01 : 1} decimals={c.mode === 'length' ? 2 : 0} onchange={(v) => scrub(c.id, { max: v })} />
						<p class="text-text-faint">0 is the pose it was built in. A Set Joint Target node, a HUD slider through it, or this row moves it; every peer plays the same move.</p>
					{:else if c.kind === 'stroke'}
						{@const eObj = objectByUuid(c.end?.uuid ?? '')}
						{@const now = strokeNow(c)}
						<div class="flex items-center gap-2">
							<span class="w-20 shrink-0 text-text-muted">Rod end</span>
							<ThemedSelect class="min-w-0 flex-1" items={targets} value={c.end?.uuid ?? ''} clip={false} title="The other end of the piston (the rod's mount)" id={'constraint-end-' + c.id} onchange={(v) => updateConstraint(object.uuid, c.id, { end: v ? { uuid: v } : null })} />
							<UiButton variant="icon" size="sm" icon="crosshair" disabled={!eObj} title="Select the rod end" aria-label="Select rod end" onclick={() => eObj && selectObject(eObj.uuid)} />
						</div>
						<SliderRow label="Shortest (m)" value={c.min} min={0} max={5} step={0.01} decimals={2} id={'constraint-stroke-min-' + c.id} onchange={(v) => scrub(c.id, { min: v })} />
						<SliderRow label="Longest (m)" value={c.max} min={0} max={5} step={0.01} decimals={2} id={'constraint-stroke-max-' + c.id} onchange={(v) => scrub(c.id, { max: v })} />
						<div class="flex items-center gap-2">
							<UiButton variant="outline" size="sm" disabled={now === null} title="The piston's length now becomes the shortest it may get" onclick={() => now !== null && updateConstraint(object.uuid, c.id, { min: Math.round(now * 1000) / 1000 })}>Shortest = now</UiButton>
							<UiButton variant="outline" size="sm" disabled={now === null} title="The piston's length now becomes the longest it may get" onclick={() => now !== null && updateConstraint(object.uuid, c.id, { max: Math.round(now * 1000) / 1000 })}>Longest = now</UiButton>
						</div>
						<p class="text-text-faint">This object is the joint that drives the piston: it stops where the piston would get shorter or longer than this.</p>
					{:else if c.kind === 'follow'}
						<div class="flex flex-wrap items-center gap-2" title="Which parts of the target's transform it trails">
							<span class="w-20 shrink-0 text-text-muted">Follow</span>
							{#each ['X', 'Y', 'Z'] as ax, k (ax)}
								{@render check('Pos ' + ax, c.position[k], (v) => updateConstraint(object.uuid, c.id, { position: c.position.map((/** @type {boolean} */ p, /** @type {number} */ j) => (j === k ? v : p)) }), false, 'Position ' + ax)}
							{/each}
							{@render check('Rotation', c.rotation, (v) => updateConstraint(object.uuid, c.id, { rotation: v }))}
						</div>
						<span title="Follow from where it is now">{@render check('Keep offset', !!c.offset, (v) => setParentOffset(object.uuid, c.id, v), !c.target)}</span>
						<SliderRow label="Lag (s)" value={c.damp} min={0.01} max={2} step={0.01} decimals={2} id={'constraint-follow-damp-' + c.id} onchange={(v) => scrub(c.id, { damp: v })} />
						<p class="text-text-faint">It trails the target by about this long. Each screen works the lag out itself: nothing extra is sent.</p>
					{:else if c.kind === 'spring'}
						<SliderRow label="Joints" value={c.count} min={0} max={15} step={1} decimals={0} id={'constraint-spring-count-' + c.id} onchange={(v) => updateConstraint(object.uuid, c.id, { count: v })} />
						<SliderRow label="Stiffness" value={c.stiffness} min={1} max={600} step={1} decimals={0} onchange={(v) => scrub(c.id, { stiffness: v })} />
						<SliderRow label="Damping" value={c.damping} min={0} max={2} step={0.01} decimals={2} id={'constraint-spring-damping-' + c.id} onchange={(v) => scrub(c.id, { damping: v })} />
						<SliderRow label="Gravity" value={c.gravity} min={0} max={5} step={0.05} decimals={2} onchange={(v) => scrub(c.id, { gravity: v })} />
						<SliderRow label="Max swing (m)" value={c.maxOffset} min={0} max={2} step={0.01} decimals={2} onchange={(v) => scrub(c.id, { maxOffset: v })} />
						<p class="text-text-faint">The tip and the joints above it swing from how the object moves, on the Jiggle node's spring. Higher damping settles sooner.</p>
					{:else if c.kind === 'ikchain'}
						<SliderRow label="Joints" value={c.count} min={2} max={16} step={1} decimals={0} onchange={(v) => updateConstraint(object.uuid, c.id, { count: v })} />
						<SliderRow label="Iterations" value={c.iterations} min={1} max={32} step={1} decimals={0} onchange={(v) => updateConstraint(object.uuid, c.id, { iterations: v })} />
					{/if}
					{#if status(c)}<p class="text-text-muted" data-constraint-status aria-live="polite">{status(c)}</p>{/if}
				{:else}
					<p class="text-text-muted">Made with a newer version of the app: kept and shared, but this version cannot run or edit it.</p>
				{/if}
			</div>
		{/each}
		<div class="flex items-center gap-2">
			<span class="w-20 shrink-0 text-text-muted">Add</span>
			<!-- 65: bound and cleared after each pick, so the same kind can be added twice in a row (the select fires on a
			     change only, and used to keep the last pick) -->
			<ThemedSelect class="min-w-0 flex-1" id="constraints-add" items={ADD_ITEMS} bind:value={addValue} placeholder="Add a constraint" clip={false} title="Add a constraint to the bottom of the stack" onchange={(v) => {
				add(v);
				addValue = undefined;
			}} />
		</div>
	</div>
</Section>
