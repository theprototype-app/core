<script lang="ts" module>
	// 41 G9: the customise panel's presets / Custom / Surprise me on the debug hook, published with the chunk that
	// carries them (a debugHooks.js import() of them split a shared file of its own -- editor-boot-room)
	import * as characterLooks from '$lib/avatars/characterLooks';
	import { registerDebugHook } from '$lib/debugHookRegistry.js';
	registerDebugHook('characterLooks', characterLooks);
</script>

<script lang="ts">
	// editor-boot-room: four windows the editor shows only when asked (Sessions, Templates, Customize Character,
	// Generate a 3D model) load as ONE lazy chunk on the first open of any of them ($lib/lazyPanels key
	// `menuModals`), then stay mounted, closed or open, exactly as Menu.svelte's static imports kept them. Each one
	// opens and closes on its own store, so mounting after the store turned on runs the same open path.
	// Menu.svelte mounts this twice, where the static ones sat: `outside` = beside the mesh jobs card (Generate stays
	// up in Play), `chrome` = inside the editor chrome block (hidden while playing).
	import SessionsManager from '../SessionsManager.svelte';
	import TemplatesModal from './TemplatesModal.svelte';
	import CharacterPanel from '../CharacterPanel.svelte'; // 36-avatars: the customise side panel
	import MeshGenWindow from '../MeshGenWindow.svelte';

	let { part }: { part: 'outside' | 'chrome' } = $props();
</script>

{#if part === 'outside'}
	<MeshGenWindow />
{:else}
	<SessionsManager />
	<TemplatesModal />
	<CharacterPanel />
{/if}
