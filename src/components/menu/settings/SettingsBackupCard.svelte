<script module>
	import { registerSettingsKeywords } from '$lib/settingsSearch';
	const ROW_WORDS = {
		'export settings': ['backup', 'back up', 'save settings', 'download settings', 'json', 'move to another device', 'transfer', 'keys'],
		'import settings': ['restore', 'load settings', 'upload settings', 'json', 'another device', 'transfer'],
		'undo import': ['restore', 'revert', 'backup']
	};
	for (const [row, words] of Object.entries(ROW_WORDS)) registerSettingsKeywords(row, words);
</script>

<script>
	// settings-export-import (1.96) — Settings ▸ Account ▸ "Your settings": Export / Import of every setting as one
	// .json file, and Undo import. This card is tiny on purpose: the file format ($lib/settings/settingsFile.js) and
	// the dialog load on the first press, never with Settings. Not reachable by the AI (settings tier: never).
	import Section from '../../ui/Section.svelte';
	import SettingRow from '../../ui/SettingRow.svelte';
	import Button from '../../ui/Button.svelte';
	import { safeStorage } from '$lib/safeStorage';
	import { showToast } from '../../../stores/appStore.js';

	/** @type {any} */
	let Dialog = $state(null);
	/** @type {'export'|'import'|null} */
	let mode = $state(null);
	let open = $state(false);
	let loading = $state(false);
	// the same key as settingsFile.js BACKUP_KEY (read here without loading the format module)
	let hasBackup = $state(safeStorage.getItem('settings:importBackup') !== null);

	/** @param {'export'|'import'} which */
	async function show(which) {
		if (loading) return;
		loading = true;
		try {
			if (!Dialog) Dialog = (await import('./SettingsBackupDialog.svelte')).default;
			mode = which;
			open = true;
		} catch {
			showToast(`Could not load settings ${which}. Check your connection and try again.`);
		} finally {
			loading = false;
		}
	}

	async function undo() {
		try {
			const m = await import('$lib/settings/settingsImportNotice.js');
			m.undoLastImport();
		} catch {
			showToast('Could not load Undo import. Check your connection and try again.');
		}
	}
</script>

<Section variant="card" label="Your settings" badge="This device">
	<SettingRow
		id="settings-export-row"
		label="Export settings"
		description="Saves every setting to one .json file, to keep or to move to another device. Keys are left out unless you add them."
	>
		<Button id="settings-export-btn" size="sm" disabled={loading} onclick={() => show('export')}>Export…</Button>
	</SettingRow>
	<SettingRow id="settings-import-row" label="Import settings" description="Loads a settings file. You see what changes and pick the parts first.">
		<Button id="settings-import-btn" size="sm" disabled={loading} onclick={() => show('import')}>Import…</Button>
	</SettingRow>
	{#if hasBackup}
		<SettingRow id="settings-undo-import-row" label="Undo import" description="Puts back the settings you had before the last import.">
			<Button id="settings-undo-import-btn" size="sm" onclick={undo}>Undo import</Button>
		</SettingRow>
	{/if}
</Section>

{#if Dialog && mode}
	<Dialog bind:open {mode} />
{/if}
