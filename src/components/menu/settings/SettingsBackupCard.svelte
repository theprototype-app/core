<script module>
	import { loadPart } from '$lib/chunkReload.js';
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
	// (App.svelte drops a backup older than 7 days on boot; undoImport checks the date again)
	let hasBackup = $state(safeStorage.getItem('settings:importBackup') !== null);

	/** @param {'export'|'import'} which */
	async function show(which) {
		if (loading) return;
		loading = true;
		try {
			if (!Dialog) Dialog = (await loadPart(() => import('./SettingsBackupDialog.svelte'))).default;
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
		<SettingRow id="settings-undo-import-row" label="Undo import" description="Puts back the settings you had before the last import. Kept on this device for 7 days.">
			<Button id="settings-undo-import-btn" size="sm" onclick={undo}>Undo import</Button>
		</SettingRow>
	{/if}
</Section>

{#if Dialog && mode}
	<Dialog bind:open {mode} />
{/if}

<style>
	:global(.settings-backup-dialog .sx) { display: flex; flex-direction: column; gap: 10px; font-size: 13px; }
	:global(.settings-backup-dialog .sx p) { margin: 0; }
	:global(.settings-backup-dialog .sx-muted) { opacity: 0.7; font-size: 12px; }
	:global(.settings-backup-dialog .sx-row) { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
	:global(.settings-backup-dialog .sx-label) { font-weight: 600; }
	:global(.settings-backup-dialog .sx-consent), :global(.settings-backup-dialog .sx-mode) { border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; display: flex; flex-direction: column; gap: 8px; }
	:global(.settings-backup-dialog .sx-consent legend), :global(.settings-backup-dialog .sx-mode legend) { padding: 0 4px; font-weight: 600; }
	:global(.settings-backup-dialog .sx-choice) { display: flex; gap: 8px; align-items: flex-start; cursor: pointer; }
	:global(.settings-backup-dialog .sx-choice input) { margin-top: 3px; }
	:global(.settings-backup-dialog .sx-pw) { display: flex; flex-direction: column; gap: 6px; padding-left: 22px; }
	:global(.settings-backup-dialog .sx input[type='password']) { width: 100%; box-sizing: border-box; padding: 6px 8px; border-radius: 6px; border: 1px solid var(--border-input); background: transparent; color: inherit; font-size: 16px; }
	:global(.settings-backup-dialog .sx-danger) { color: var(--danger); font-weight: 600; }
	:global(.settings-backup-dialog .sx-warn) { color: var(--warn-text); }
	:global(.settings-backup-dialog .sx-notes) { margin: 0; padding-left: 18px; font-size: 12px; opacity: 0.85; }
	:global(.settings-backup-dialog .sx-sections) { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
	:global(.settings-backup-dialog .sx-sec-head) { display: flex; align-items: center; gap: 8px; cursor: pointer; font-weight: 600; }
	:global(.settings-backup-dialog .sx-sec) { display: flex; flex-direction: column; gap: 2px; }
	:global(.settings-backup-dialog .sx-sec-meta) { font-size: 12px; opacity: 0.7; padding-left: 26px; }
	:global(.settings-backup-dialog .sx-file) { display: flex; flex-direction: column; gap: 4px; }
	:global(.settings-backup-dialog .sx-actions) { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; margin-top: 4px; }
	@media (max-width: 640px) {
		:global(.settings-backup-dialog .sx-actions) { justify-content: stretch; }
		:global(.settings-backup-dialog .sx-actions button) { flex: 1 1 auto; min-height: 44px; }
		:global(.settings-backup-dialog .sx-choice) { min-height: 44px; }
	}
</style>
