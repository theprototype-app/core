<script module>
	import { keyText } from '$lib/keyLabel.js'; // mac-shortcut-labels: Cmd / Option on a Mac
	/** 104 C2: what the settings search matches beyond the row names */
	export const keywords = ['claude', 'assistant', 'ai', 'show', 'move my view', 'camera', 'panels', 'select', 'open code', 'connector', 'privacy', 'permission', 'revoke', 'granted', 'undo', 'redo', 'sky', 'light', 'post effects', 'bake', 'look preset', 'this session', 'play', 'press', 'game buttons', 'read', 'controls', 'values', 'guide marks', 'point', 'ring', 'arrows', 'give tasks', 'reference image', 'picture'];
</script>

<script>
	// 104 C2 + 107 — Settings ▸ Privacy ▸ Assistant on your screen: what `show` may do here without asking. Permissions
	// are kept per app (showGrants.js). The three switches are Claude's "Always" on THIS DEVICE (off asks again next
	// time); every other grant, any app's and any "This time", is a row of its own with Revoke. All off by default.
	import Section from '../../ui/Section.svelte';
	import SettingRow from '../../ui/SettingRow.svelte';
	import Toggle from '../../ui/Toggle.svelte';
	import Button from '../../ui/Button.svelte';
	// plan 116: the apps that may search the community library on this page (no Always exists)
	import { libraryGrantRows, revokeLibraryGrant } from '../../../lib/connector/connectorStore.js';
	// the grants module loads when this page is shown, not with the editor (this component is in a boot chunk)
	/** @type {typeof import('$lib/ai/showGrants.js') | null} */
	let G = $state(null);
	let version = $state(0);
	// 110 reference-revoke: the kept picture answers (Yes per reference, Always for my references), per app
	/** @type {typeof import('$lib/ai/referenceAsk.js') | null} */
	let R = $state(null);
	let refVersion = $state(0);
	$effect(() => {
		let off = () => {};
		let offRef = () => {};
		let gone = false;
		import('$lib/ai/showGrants.js').then((m) => {
			if (gone) return;
			G = m;
			off = m.grantsVersion.subscribe((v) => (version = v));
		});
		import('$lib/ai/referenceAsk.js').then((m) => {
			if (gone) return;
			R = m;
			offRef = m.referenceGrantsVersion.subscribe((v) => (refVersion = v));
		});
		return () => {
			gone = true;
			off();
			offRef();
		};
	});
	/** the kept picture answers, one row an app, re-read when they change */
	const refGrants = $derived.by(() => {
		void refVersion;
		return R ? R.referenceGrants() : [];
	});
	/** Revoke all: the screen grants AND the picture answers */
	let revoked = $state(false);
	/** @type {ReturnType<typeof setTimeout> | undefined} */
	let revokedTimer;
	$effect(() => () => clearTimeout(revokedTimer));
	async function revokeAll() {
		const [g, r] = await Promise.all([G ?? import('$lib/ai/showGrants.js'), R ?? import('$lib/ai/referenceAsk.js')]);
		g.revokeAllGrants();
		r.revokeReferenceGrants();
		revokeLibraryGrant();
		revoked = true; // the list here may have been empty already: the button says it was done
		clearTimeout(revokedTimer);
		revokedTimer = setTimeout(() => (revoked = false), 4000);
		// settings-map-114: what the host let invited agents do without asking ends too (the trust book, host's tab)
		import('$lib/agent/confirmGate').then((m) => m.trustRevokeAll()).catch(() => {});
	}

	/** the app the three switches stand for (showGrants.OLD_GRANTS_APP) */
	const APP = 'Claude';
	const ROWS = [
		{ kind: 'panel', label: 'Open and close my panels', desc: 'The Explorer, Objects, Inspector, Flow editor, Code, Timeline, Assets, Preview and Chat; show a file in the Explorer or a node in the Flow editor, and select objects (the view does not move).' },
		{ kind: 'camera', label: 'Move my view', desc: 'Frame objects, go to a spot or look through a scene camera. Never in a VR headset, never while you drag or type.' },
		{ kind: 'code', label: 'Open code for me', desc: 'Open a file or a node’s code at a line and select it. It never changes the text.' },
		// 107b H1
		{ kind: 'undo', label: 'Press my Undo and Redo', desc: keyText('Undo or redo your own steps for you, in order, as Ctrl+Z and Ctrl+Y do. Never a step out of order, and never over a change someone else made since.') },
		// 107b P1
		{ kind: 'play', label: 'Start and stop Play for me', desc: 'Play on this screen only, never in VR or AR; stopping puts your editor view back. Never in a headset, never while you drag or type.' },
		{ kind: 'press', label: 'Press game buttons for me', desc: 'Press a HUD button, set a slider or toggle, or click an object as a player while you play. A press counts for everyone in the session, as if you pressed it.' },
		// 108 U1
		{ kind: 'read', label: 'See the controls in my open panels', desc: 'Their names, states and values, to tell you what you can press and where. Secret fields stay hidden; sign-in, account, Settings, consent, publishing, connected apps and payment are never read.' },
		// 108 A1
		{ kind: 'assistant', label: 'Give tasks to my Assistant', desc: 'Give tasks to your Assistant. It uses your own AI provider and may cost you credits. It may use only what the app itself may do here, and while a task runs a line on your screen names the app and the task, with Stop.' },
		// 110 (110-settings-ask): show {preference} and set_quality ask it, on ONE question (showTool.gatePrefsKind)
		{ kind: 'prefs', label: 'Change this device’s preferences', desc: 'Quality, controls, gizmo style and size, and a few layout rows, one at a time, each shown on your screen with Back. Never privacy, safety, sign-in, account, AI keys, connection or sharing, and never anyone else’s device.' },
		// plan 99 K7 (showTool.gateOfficialModule)
		{ kind: 'modules', label: 'Load official modules', desc: 'Modules published by ThePrototype and checked against this app version. Other modules always ask.' }
	];
	// 107b G1: the scene-wide look changes that ask on every call until you allow them (This session / Always)
	const LOOK_ROWS = [
		{ kind: 'sky', label: 'Change the sky', desc: 'The sky, background, fog and exposure of the whole scene.' },
		{ kind: 'light', label: 'Change the scene lights', desc: 'The sun, the ambient light and the environment lights.' },
		{ kind: 'post', label: 'Change the post effects', desc: 'The look stack of the whole scene (bloom, grading, and the rest).' },
		{ kind: 'bake', label: 'Bake the lighting', desc: 'Bake light into the scene, and clear a bake.' },
		{ kind: 'preset', label: 'Apply a look preset', desc: 'Sky, light and post effects together, as one step.' }
	];
	/** every grant, re-read whenever one changes (the version is the dependency) */
	const grants = $derived.by(() => {
		void version;
		const g = G;
		if (!g) return { claude: /** @type {Record<string, boolean>} */ ({}), list: /** @type {any[]} */ ([]) };
		return { claude: Object.fromEntries([...ROWS, ...LOOK_ROWS].map((r) => [r.kind, g.alwaysAllowed(r.kind, APP) || g.heldByAll(r.kind, APP)])), list: g.showGrants() };
	});
	const allow = $derived(grants.claude);
	/** 108: the Guide marks switches, one per app (on by default; not a grant, so Revoke all leaves them) */
	const marks = $derived.by(() => {
		void version;
		return G ? G.marksApps() : [{ app: APP, on: true }];
	});
	/** @param {string} app @param {boolean} on */
	async function setMarks(app, on) {
		const g = G ?? (await import('$lib/ai/showGrants.js'));
		g.setMarksEnabled(app, on);
	}
	/** every grant the switches do not show: another app's, and any "This time" */
	// Claude's Always for a kind with a switch above is that switch; every other grant (114: Claude's "allow everything"
	// too, which has no switch) is a row with Revoke
	const others = $derived(grants.list.filter((g) => g.answer !== 'no' && !(g.answer === 'always' && g.app === APP && [...ROWS, ...LOOK_ROWS].some((r) => r.kind === g.kind))));
	const anyGranted = $derived(grants.list.some((g) => g.answer !== 'no') || refGrants.length > 0 || $libraryGrantRows.length > 0);
	/** an app name as an id part @param {string} app */
	const slug = (app) => String(app || 'assistant').toLowerCase().replace(/[^a-z0-9]+/g, '-');
	/** @param {string} kind @param {boolean} on */
	async function set(kind, on) {
		const g = G ?? (await import('$lib/ai/showGrants.js'));
		if (on) g.setAlways(kind, true, APP);
		else g.revokeGrant(kind, APP);
	}
</script>

<div class="contents" data-keywords={keywords.join(' ')}>
	<Section variant="card" label="Assistant on your screen" badge="This device">
		{#each ROWS as row (row.kind)}
			<SettingRow id={'row-show-allow-' + row.kind} label={row.label} keywords="assistant claude show permission">
				{#snippet desc()}{row.desc} On: Claude does this without asking. Off: it asks first (Always / This time / No). Each app is asked for itself.{/snippet}
				<Toggle id={'show-allow-' + row.kind} label={row.label} checked={!!allow[row.kind]} onchange={(/** @type {boolean} */ next) => set(row.kind, next)} />
			</SettingRow>
		{/each}
	</Section>
	<Section variant="card" label="Assistant and the scene's look" badge="This device">
		{#each LOOK_ROWS as row (row.kind)}
			<SettingRow id={'row-look-allow-' + row.kind} label={row.label} keywords="assistant claude look permission sky light post bake preset">
				{#snippet desc()}{row.desc} On: Claude does this without asking. Off: it asks on your screen each time (Allow / This session / Always / Deny). Guests' assistants always ask the host.{/snippet}
				<Toggle id={'look-allow-' + row.kind} label={row.label} checked={!!allow[row.kind]} onchange={(/** @type {boolean} */ next) => set(row.kind, next)} />
			</SettingRow>
		{/each}
	</Section>
	<Section variant="card" label="Guide marks" badge="This device">
		{#each marks as m (m.app)}
			<SettingRow id={'row-guide-marks-' + slug(m.app)} label={'Guide marks from ' + m.app} keywords="assistant claude guide marks point ring arrows numbers labels">
				{#snippet desc()}Arrows, rings, numbers and short labels {m.app} draws on your screen to show you where things are. Only you see them, they take no clicks, and Clear or Esc takes them away. Off: {m.app} cannot draw them.{/snippet}
				<Toggle id={'guide-marks-' + slug(m.app)} label={'Guide marks from ' + m.app} checked={m.on} onchange={(/** @type {boolean} */ next) => setMarks(m.app, next)} />
			</SettingRow>
		{/each}
	</Section>
	<Section variant="card" label="What you allowed" badge="Revoke">
		{#if !others.length && !anyGranted && !refGrants.length && !$libraryGrantRows.length}
			<SettingRow id="row-grants-none" label="Nothing yet" keywords="assistant claude permission granted">
				{#snippet desc()}When you answer Always, This time or This session on a question, or Yes to showing an AI app a reference image, it is listed here with Revoke.{/snippet}
			</SettingRow>
		{/if}
		{#each others as g (g.kind + '\n' + g.app + '\n' + g.answer)}
			<!-- 114: the "allow everything" grant says Q1's words (showCore.ALLOW_ALL_WORDS) -->
			<SettingRow id={'row-show-grant-' + g.kind + '-' + slug(g.app)} label={g.kind === 'all' ? G?.ALLOW_ALL_WORDS.settingsRow(g.app || 'The assistant') : (g.app || 'The assistant') + ' may ' + g.what} keywords="assistant claude permission granted revoke">
				{#snippet desc()}{g.kind === 'all' ? (g.answer === 'always' ? G?.ALLOW_ALL_WORDS.settingsAlways : G?.ALLOW_ALL_WORDS.settingsSession) : g.answer === 'always' ? 'Always, on this device.' : g.guest ? 'For this session (you allowed it on their question). Ends when they leave or this page reloads.' : 'Until this page reloads (you answered This time or This session).'}{/snippet}
				<Button id={'show-grant-revoke-' + g.kind + '-' + slug(g.app)} size="sm" variant="outline" onclick={() => G?.revokeGrant(g.kind, g.app)}>Revoke</Button>
			</SettingRow>
		{/each}
		{#each refGrants as r (r.app)}
			<SettingRow id={'privacy-reference-grant-' + slug(R?.grantAppName(r.app) ?? r.app)} label={(R?.grantAppName(r.app) ?? r.app) + ' may see your reference images'} keywords="assistant claude reference image picture underlay permission granted revoke">
				{#snippet desc()}{r.always ? 'Always for your references, on this device.' : r.references.length + (r.references.length === 1 ? ' reference image' : ' reference images') + ' you said Yes to, on this device.'} Revoke: it asks again next time.{/snippet}
				<Button id={'privacy-reference-revoke-' + slug(R?.grantAppName(r.app) ?? r.app)} size="sm" variant="outline" onclick={() => R?.revokeReferenceGrants(r.app)}>Revoke</Button>
			</SettingRow>
		{/each}
		{#each $libraryGrantRows as l (l.key)}
			<SettingRow id={'row-library-grant-' + slug(l.app)} label={l.label} keywords="assistant claude community library kits search permission granted revoke">
				{#snippet desc()}{l.desc}{/snippet}
				<Button id={'library-grant-revoke-' + slug(l.app)} size="sm" variant="outline" onclick={() => revokeLibraryGrant(l.key)}>Revoke</Button>
			</SettingRow>
		{/each}
		<!-- always here: an answer for this session is listed only in the tab where it was given -->
		<SettingRow id="row-show-revoke-all" label="Take back everything" keywords="assistant claude permission revoke all">
			{#snippet desc()}Every app asks again the next time it wants to change your screen or see a reference image, in every open tab of this browser. An answer for this session is listed only in the tab where you gave it.{/snippet}
			<Button id="show-grant-revoke-all" size="sm" variant="outline" onclick={revokeAll}>{revoked ? 'All taken back' : 'Revoke all'}</Button>
		</SettingRow>
	</Section>
</div>

<style>
	.contents {
		display: contents;
	}
</style>
