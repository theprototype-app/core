<script>
	// settings-export-import (1.96) — the Export / Import dialog of Settings ▸ Account ▸ Your settings. Loaded on the
	// first press of Export… or Import… (SettingsBackupCard), with the file format it drives.
	// EXPORT: one .json file (app version, date, sections). Keys only when "Include keys" is on, and then the person
	// picks how: protected with a password (recommended, the default) or plain text (red warning).
	// IMPORT: pick a file → a preview per section (counts, provider names, keys yes/no — never a value) with a tick per
	// section (this device's own rows start unticked), Merge or Replace, the password when the keys are locked → the
	// settings are written, a backup kept for Undo import, and the page reloads.
	import ModalDialog from '../../ui/ModalDialog.svelte';
	import Button from '../../ui/Button.svelte';
	import Toggle from '../../ui/Toggle.svelte';
	import Checkbox from '../../ui/Checkbox.svelte';
	import { safeStorage } from '$lib/safeStorage';
	import { APP_VERSION } from '$lib/version.js';
	import { showToast } from '../../../stores/appStore.js';
	import {
		buildSettingsFile,
		encryptKeys,
		decryptKeys,
		validateSettingsFile,
		previewImport,
		settingsFileName,
		WrongPasswordError,
		MAX_FILE_BYTES
	} from '$lib/settings/settingsFile.js';
	import { importAndReload } from '$lib/settings/settingsImportNotice.js';

	/** @type {{open?: boolean, mode: 'export'|'import'}} */
	let { open = $bindable(false), mode } = $props();

	// ---------- export ----------
	const keysHere = $derived(open && mode === 'export' ? buildSettingsFile(safeStorage, { appVersion: APP_VERSION }).keysIn.length : 0);
	let includeKeys = $state(false);
	/** @type {'password'|'plain'} */
	let keyLock = $state('password');
	let pw = $state('');
	let pw2 = $state('');
	let busy = $state(false);
	let exportError = $state('');
	const pwProblem = $derived(
		!includeKeys || keyLock !== 'password' ? '' : pw.length < 8 ? 'Use at least 8 characters.' : pw !== pw2 ? 'The two passwords differ.' : ''
	);

	/** @param {string} text @param {string} name */
	function download(text, name) {
		const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
		const a = document.createElement('a');
		a.href = url;
		a.download = name;
		document.body.appendChild(a);
		a.click();
		a.remove();
		setTimeout(() => URL.revokeObjectURL(url), 30000);
	}

	async function doExport() {
		if (busy || pwProblem) return;
		busy = true;
		exportError = '';
		try {
			let file = buildSettingsFile(safeStorage, { appVersion: APP_VERSION, includeKeys });
			if (includeKeys && keyLock === 'password') file = await encryptKeys(file, pw);
			download(JSON.stringify(file, null, '\t'), settingsFileName());
			pw = pw2 = '';
			open = false;
			showToast(includeKeys ? (keyLock === 'password' ? 'Settings exported, keys protected with your password.' : 'Settings exported with your keys in plain text. Keep the file private.') : 'Settings exported (without keys).');
		} catch (e) {
			exportError = 'Could not export: ' + String(/** @type {any} */ (e)?.message || e);
		} finally {
			busy = false;
		}
	}

	// ---------- import ----------
	/** @type {any} */
	let checked = $state(null); // validateSettingsFile's result
	let fileName = $state('');
	let importError = $state('');
	/** @type {Record<string, boolean>} */
	let ticks = $state({});
	/** @type {'merge'|'replace'} */
	let importMode = $state('merge');
	let importKeys = $state(true);
	let ipw = $state('');
	/** @type {any[]} */
	let preview = $state([]);

	/** @param {Event} e */
	async function pick(e) {
		const input = /** @type {HTMLInputElement} */ (e.currentTarget);
		const f = input.files?.[0];
		importError = '';
		checked = null;
		preview = [];
		if (!f) return;
		if (f.size > MAX_FILE_BYTES) {
			importError = 'The file is too big to be a settings file.';
			return;
		}
		fileName = f.name;
		const v = validateSettingsFile(await f.text(), { appVersion: APP_VERSION });
		if (!v.ok) {
			importError = v.error || 'Could not read the file.';
			return;
		}
		checked = v;
		preview = previewImport(v.file, safeStorage);
		ticks = Object.fromEntries(preview.map((p) => [p.id, p.defaultOn]));
		importKeys = !!(v.encrypted || v.plainKeys);
	}

	const anyTicked = $derived(Object.values(ticks).some(Boolean));
	const hasKeys = $derived(!!checked && (checked.encrypted || checked.plainKeys));

	async function doImport() {
		if (busy || !checked || !anyTicked) return;
		busy = true;
		importError = '';
		try {
			let secrets = null;
			if (hasKeys && importKeys) secrets = await decryptKeys(checked.file, ipw); // a wrong password throws HERE: nothing written
			importAndReload(checked.file, {
				sections: Object.keys(ticks).filter((id) => ticks[id]),
				mode: importMode,
				secrets,
				name: fileName
			});
		} catch (e) {
			importError = e instanceof WrongPasswordError ? e.message : 'Could not import: ' + String(/** @type {any} */ (e)?.message || e);
			busy = false;
		}
	}

	$effect(() => {
		if (!open) {
			pw = pw2 = ipw = '';
			exportError = importError = '';
			checked = null;
			preview = [];
			includeKeys = false;
			keyLock = 'password';
		}
	});
</script>

<ModalDialog bind:open title={mode === 'export' ? 'Export settings' : 'Import settings'} width="sm" desktopWidth="560px" class="settings-backup-dialog">
	{#if mode === 'export'}
		<div class="sx" id="sx-export">
			<p>One .json file with every setting of this app on this device: the app version, the date, and each section.</p>
			<p class="sx-muted">Never in the file: your sign-in, invite links, session or guest ids, connected AI apps and their permissions, privacy answers.</p>
			<div class="sx-row">
				<Toggle id="sx-include-keys" bind:checked={includeKeys} disabled={!keysHere} label="Include keys" />
				<span class="sx-label">Include keys</span>
				<span class="sx-muted">{keysHere ? `${keysHere} key${keysHere === 1 ? '' : 's'} on this device (AI, 3D, voice, connection)` : 'No keys saved on this device'}</span>
			</div>
			{#if includeKeys}
				<fieldset class="sx-consent" id="sx-keys-consent">
					<legend>How should the keys be stored in the file?</legend>
					<label class="sx-choice">
						<input type="radio" id="sx-keys-password" name="sx-keylock" value="password" bind:group={keyLock} />
						<span><b>Protect with a password</b> (recommended). The keys are encrypted; the password is not stored anywhere — without it they cannot be read.</span>
					</label>
					{#if keyLock === 'password'}
						<div class="sx-pw">
							<input id="sx-password" type="password" autocomplete="new-password" placeholder="Password (8 characters or more)" bind:value={pw} />
							<input id="sx-password2" type="password" autocomplete="new-password" placeholder="Repeat the password" bind:value={pw2} />
							{#if pwProblem && (pw || pw2)}<span class="sx-muted" id="sx-password-problem">{pwProblem}</span>{/if}
						</div>
					{/if}
					<label class="sx-choice">
						<input type="radio" id="sx-keys-plain" name="sx-keylock" value="plain" bind:group={keyLock} />
						<span><b>Plain text</b></span>
					</label>
					{#if keyLock === 'plain'}
						<p class="sx-danger" id="sx-plain-warning" role="alert">Anyone with this file can use your keys and spend your credits.</p>
					{/if}
				</fieldset>
			{/if}
			{#if exportError}<p class="sx-danger" role="alert">{exportError}</p>{/if}
			<div class="sx-actions">
				<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
				<Button id="sx-export-go" variant={includeKeys && keyLock === 'plain' ? 'danger' : 'primary'} disabled={busy || !!pwProblem} onclick={doExport}>
					{includeKeys ? (keyLock === 'plain' ? 'Export with plain keys' : 'Export with protected keys') : 'Export'}
				</Button>
			</div>
		</div>
	{:else}
		<div class="sx" id="sx-import">
			<label class="sx-file">
				<span>Settings file (.json)</span>
				<input id="sx-import-file" type="file" accept=".json,application/json" onchange={pick} />
			</label>
			{#if checked}
				<p class="sx-muted" id="sx-import-from">From {checked.file.app ? 'version ' + checked.file.app : 'an unknown version'}{checked.file.created ? ', ' + checked.file.created.slice(0, 10) : ''}.</p>
				{#if checked.newer}<p class="sx-warn" id="sx-import-newer">This file was made by a newer version of the app. Settings this version does not know are skipped.</p>{/if}
				{#if checked.notes.length}
					<ul class="sx-notes" id="sx-import-notes">{#each checked.notes as n}<li>{n}</li>{/each}</ul>
				{/if}
				<ul class="sx-sections" id="sx-import-sections">
					{#each preview as p (p.id)}
						<li class="sx-sec" data-section={p.id}>
							<label class="sx-sec-head"><Checkbox id={'sx-sec-' + p.id} bind:checked={ticks[p.id]} label={p.label} /><span>{p.label}</span></label>
							<span class="sx-sec-meta">
								{p.count} setting{p.count === 1 ? '' : 's'}, {p.changes} would change{#if p.device} · this device only, off by default{/if}{#if p.providers.length} · {p.providers.join(', ')}{/if}{#if p.keys} · keys: {hasKeys ? 'yes' : 'not in file'}{/if}
							</span>
						</li>
					{/each}
				</ul>
				<fieldset class="sx-mode" id="sx-import-mode">
					<legend>How</legend>
					<label class="sx-choice"><input type="radio" id="sx-mode-merge" name="sx-mode" value="merge" bind:group={importMode} /><span><b>Merge</b>: change what the file has, keep the rest.</span></label>
					<label class="sx-choice"><input type="radio" id="sx-mode-replace" name="sx-mode" value="replace" bind:group={importMode} /><span><b>Replace</b>: in each ticked part, settings the file lacks go back to their defaults.</span></label>
				</fieldset>
				{#if hasKeys}
					<div class="sx-row">
						<Toggle id="sx-import-keys" bind:checked={importKeys} label="Import the keys" />
						<span class="sx-label">Import the keys</span>
						<span class="sx-muted">{checked.encrypted ? 'protected with a password' : 'stored as plain text in this file'}</span>
					</div>
					{#if importKeys && checked.encrypted}
						<input id="sx-import-password" type="password" autocomplete="current-password" placeholder="The file’s password" bind:value={ipw} />
					{/if}
				{/if}
				<p class="sx-muted">Your current settings are kept first: Undo import puts them back in one click.</p>
			{/if}
			{#if importError}<p class="sx-danger" id="sx-import-error" role="alert">{importError}</p>{/if}
			<div class="sx-actions">
				<Button variant="ghost" onclick={() => (open = false)}>Cancel</Button>
				<Button id="sx-import-go" variant="primary" disabled={busy || !checked || !anyTicked || (hasKeys && importKeys && checked?.encrypted && !ipw)} onclick={doImport}>Import and reload</Button>
			</div>
		</div>
	{/if}
</ModalDialog>

<style>
	.sx { display: flex; flex-direction: column; gap: 10px; font-size: 13px; }
	.sx p { margin: 0; }
	.sx-muted { opacity: 0.7; font-size: 12px; }
	.sx-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
	.sx-label { font-weight: 600; }
	.sx-consent, .sx-mode { border: 1px solid var(--border); border-radius: 8px; padding: 8px 10px; display: flex; flex-direction: column; gap: 8px; }
	.sx-consent legend, .sx-mode legend { padding: 0 4px; font-weight: 600; }
	.sx-choice { display: flex; gap: 8px; align-items: flex-start; cursor: pointer; }
	.sx-choice input { margin-top: 3px; }
	.sx-pw { display: flex; flex-direction: column; gap: 6px; padding-left: 22px; }
	.sx input[type='password'] { width: 100%; box-sizing: border-box; padding: 6px 8px; border-radius: 6px; border: 1px solid var(--border-input); background: transparent; color: inherit; font-size: 16px; }
	.sx-danger { color: var(--danger); font-weight: 600; }
	.sx-warn { color: var(--warn-text); }
	.sx-notes { margin: 0; padding-left: 18px; font-size: 12px; opacity: 0.85; }
	.sx-sections { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
	.sx-sec-head { display: flex; align-items: center; gap: 8px; cursor: pointer; font-weight: 600; }
	.sx-sec { display: flex; flex-direction: column; gap: 2px; }
	.sx-sec-meta { font-size: 12px; opacity: 0.7; padding-left: 26px; }
	.sx-file { display: flex; flex-direction: column; gap: 4px; }
	.sx-actions { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; margin-top: 4px; }
	@media (max-width: 640px) {
		.sx-actions { justify-content: stretch; }
		.sx-actions :global(button) { flex: 1 1 auto; min-height: 44px; }
		.sx-choice { min-height: 44px; }
	}
</style>
