// settings-export-import (1.96): the settings file — build, validate, preview, apply (merge / replace),
// keys plain / encrypted, Undo import, the never-export filter, and coverage: every storage key in src
// is in a section, never-exported or excluded with a reason.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
	SECTIONS,
	NEVER_EXPORT,
	NEVER_EXPORT_PREFIXES,
	EXCLUDED,
	EXCLUDED_PREFIXES,
	BACKUP_KEY,
	FORMAT,
	buildSettingsFile,
	encryptKeys,
	decryptKeys,
	validateSettingsFile,
	previewImport,
	applyImport,
	undoImport,
	readBackup,
	sectionOfKey,
	isNeverExport,
	WrongPasswordError
} from '../../src/lib/settings/settingsFile.js';

const FAKE_AI = 'fake-ai-key-AAAA1111';
const FAKE_MESH = 'fake-mesh-key-BBBB2222';
const FAKE_TTS = 'fake-tts-key-CCCC3333';
const FAKE_TURN = 'fake-turn-pass-DDDD4444';
const FAKE_CLOUD = 'fake-cloud-token-EEEE5555';
const APP = '1.96.0';
const IT = 100000; // the floor decryptKeys accepts: quick in the unit layer

/** a localStorage stand-in @param {Record<string,string>} [init] */
function mem(init = {}) {
	const m = new Map(Object.entries(init));
	return {
		getItem: (/** @type {string} */ k) => (m.has(k) ? /** @type {string} */ (m.get(k)) : null),
		setItem: (/** @type {string} */ k, /** @type {string} */ v) => void m.set(k, String(v)),
		removeItem: (/** @type {string} */ k) => void m.delete(k),
		keys: () => [...m.keys()],
		dump: () => Object.fromEntries([...m].sort(([a], [b]) => a.localeCompare(b)))
	};
}

function device() {
	return mem({
		theme: 'light',
		'ui:density': 'compact',
		enableShiftAdd: 'true',
		shortcutOverrides: JSON.stringify({ save: 'Ctrl+Shift+S' }),
		vrSnapAngle: '45',
		shadowQuality: 'high',
		spatialVoice: 'false',
		'win:explorer': JSON.stringify({ x: 10, y: 20 }),
		aiEnabled: 'true',
		aiProviders: JSON.stringify([
			{ id: 'p1', preset: 'grok', label: 'Grok', baseUrl: 'https://api.x.ai/v1', apiKey: FAKE_AI, model: 'grok-4' },
			{ id: 'cloud', preset: 'custom', label: 'Cloud', baseUrl: 'https://c', apiKey: FAKE_CLOUD, model: 'm', managedBy: 'cloud' }
		]),
		meshProviders: JSON.stringify([{ id: 'm1', kind: 'meshy', label: 'Meshy', baseUrl: 'https://api.meshy.ai', apiKey: FAKE_MESH }]),
		aiTts: JSON.stringify({ preset: 'openai', baseUrl: 'https://tts', apiKey: FAKE_TTS }),
		peerServerConfig: JSON.stringify({ mode: 'custom', custom: { host: 'peer.example', key: '', turnUrls: 'turn:t', turnUsername: 'u', turnCredential: FAKE_TURN } }),
		// never exported
		'tp:rejoin': 'rejoin-ticket',
		'tp:invites': JSON.stringify(['https://invite']),
		username: 'Guest 42',
		'show:grants': JSON.stringify({ claude: ['edit'] }),
		cloudPluginUrl: 'https://evil.example/plugin.js',
		'errorReports:url': 'https://evil.example/r',
		'session:abc': 'x',
		// data, not settings
		cameraBookmarks: '[]',
		unknownThing: 'z'
	});
}

const SECRETS = [FAKE_AI, FAKE_MESH, FAKE_TTS, FAKE_TURN, FAKE_CLOUD];
const settingsOf = (/** @type {Record<string,string>} */ d) =>
	Object.fromEntries(Object.entries(d).filter(([k]) => sectionOfKey(k)));

describe('settings file: build', () => {
	it('carries app version, date and sections; never-export, data and unknown keys stay out', () => {
		const f = buildSettingsFile(device(), { appVersion: APP, now: new Date('2026-12-07T10:00:00Z') });
		expect(f.format).toBe(FORMAT);
		expect(f.app).toBe(APP);
		expect(f.created).toBe('2026-12-07T10:00:00.000Z');
		expect(f.sections.interface.theme).toBe('light');
		expect(f.sections.layout['win:explorer']).toBeTruthy();
		const text = JSON.stringify(f);
		for (const bad of ['tp:rejoin', 'tp:invites', '"username"', 'show:grants', 'cloudPluginUrl', 'evil.example', 'session:abc', 'cameraBookmarks', 'unknownThing'])
			expect(text).not.toContain(bad);
	});
	it('default: no keys in the file at all, only which ones existed', () => {
		const f = buildSettingsFile(device(), { appVersion: APP });
		const text = JSON.stringify(f);
		for (const s of SECRETS) expect(text).not.toContain(s);
		expect(f.keys).toBeNull();
		expect(f.keysIn).toEqual(['aiProviders/p1', 'aiTts', 'meshProviders/m1', 'peerServerConfig/turnCredential']);
	});
	it('a cloud-managed provider (its key is a cloud token) is never exported, even with keys', () => {
		const f = buildSettingsFile(device(), { appVersion: APP, includeKeys: true });
		const text = JSON.stringify(f);
		expect(text).not.toContain(FAKE_CLOUD);
		expect(text).not.toContain('managedBy');
	});
	it('no section key is on the never-export list', () => {
		for (const s of SECTIONS) for (const k of s.keys) expect(isNeverExport(k), k).toBe(false);
	});
});

describe('settings file: round trips (owner tests)', () => {
	it('1. without keys: export → clear → import gives the same settings; keys are not in the file', () => {
		const a = device();
		const text = JSON.stringify(buildSettingsFile(a, { appVersion: APP }));
		const b = mem();
		const v = validateSettingsFile(text, { appVersion: APP });
		expect(v.ok).toBe(true);
		const prev = previewImport(v.file, b);
		applyImport(v.file, b, { sections: prev.map((p) => p.id), secrets: null });
		const got = settingsOf(b.dump());
		const want = settingsOf(a.dump());
		for (const k of Object.keys(want)) {
			if (['aiProviders', 'meshProviders', 'aiTts', 'peerServerConfig'].includes(k)) continue;
			expect(got[k], k).toBe(want[k]);
		}
		expect(JSON.parse(got.aiProviders)).toEqual([{ id: 'p1', preset: 'grok', label: 'Grok', baseUrl: 'https://api.x.ai/v1', apiKey: '', model: 'grok-4' }]);
		expect(b.getItem('tp:rejoin')).toBeNull();
	});
	it('1b. importing a file without keys never wipes this device’s keys', () => {
		const a = device();
		const v = validateSettingsFile(JSON.stringify(buildSettingsFile(a, { appVersion: APP })), { appVersion: APP });
		applyImport(v.file, a, { sections: SECTIONS.map((s) => s.id), mode: 'replace' });
		expect(JSON.parse(/** @type {string} */ (a.getItem('aiProviders'))).find((/** @type {any} */ p) => p.id === 'p1').apiKey).toBe(FAKE_AI);
		expect(JSON.parse(/** @type {string} */ (a.getItem('aiProviders'))).find((/** @type {any} */ p) => p.id === 'cloud').apiKey).toBe(FAKE_CLOUD);
		expect(JSON.parse(/** @type {string} */ (a.getItem('aiTts'))).apiKey).toBe(FAKE_TTS);
	});
	it('2. encrypted keys: not readable in the file; the right password brings every key back', async () => {
		const a = device();
		const f = await encryptKeys(buildSettingsFile(a, { appVersion: APP, includeKeys: true }), 'correct horse', { iterations: IT });
		const text = JSON.stringify(f);
		for (const s of SECRETS) expect(text).not.toContain(s);
		expect(f.keys.encrypted.kdf).toMatchObject({ name: 'PBKDF2', hash: 'SHA-256', iterations: IT });
		const v = validateSettingsFile(text, { appVersion: APP });
		expect(v.ok && v.encrypted).toBe(true);
		const secrets = await decryptKeys(v.file, 'correct horse');
		const b = mem();
		applyImport(v.file, b, { sections: ['ai', 'connection'], secrets });
		expect(JSON.parse(/** @type {string} */ (b.getItem('aiProviders')))[0].apiKey).toBe(FAKE_AI);
		expect(JSON.parse(/** @type {string} */ (b.getItem('meshProviders')))[0].apiKey).toBe(FAKE_MESH);
		expect(JSON.parse(/** @type {string} */ (b.getItem('aiTts'))).apiKey).toBe(FAKE_TTS);
		expect(JSON.parse(/** @type {string} */ (b.getItem('peerServerConfig'))).custom.turnCredential).toBe(FAKE_TURN);
		expect(b.getItem('aiProviders')).not.toContain(FAKE_CLOUD);
	});
	it('2b. each file gets its own salt and IV', async () => {
		const base = buildSettingsFile(device(), { appVersion: APP, includeKeys: true });
		const x = await encryptKeys(base, 'pw', { iterations: IT });
		const y = await encryptKeys(base, 'pw', { iterations: IT });
		expect(x.keys.encrypted.kdf.salt).not.toBe(y.keys.encrypted.kdf.salt);
		expect(x.keys.encrypted.iv).not.toBe(y.keys.encrypted.iv);
	});
	it('2c. wrong password: a clear error and nothing changed', async () => {
		const f = await encryptKeys(buildSettingsFile(device(), { appVersion: APP, includeKeys: true }), 'right', { iterations: IT });
		const v = validateSettingsFile(JSON.stringify(f), { appVersion: APP });
		const b = mem({ theme: 'dark', aiProviders: '[]' });
		const before = b.dump();
		let err;
		try {
			const secrets = await decryptKeys(v.file, 'wrong');
			applyImport(v.file, b, { sections: SECTIONS.map((s) => s.id), secrets });
		} catch (e) {
			err = e;
		}
		expect(err).toBeInstanceOf(WrongPasswordError);
		expect(String(/** @type {any} */ (err).message)).toMatch(/Wrong password.*Nothing was changed/);
		expect(b.dump()).toEqual(before);
		expect(readBackup(b)).toBeNull();
	});
	it('2d. a changed file (bit flip) fails like a wrong password', async () => {
		const f = await encryptKeys(buildSettingsFile(device(), { appVersion: APP, includeKeys: true }), 'pw', { iterations: IT });
		const d = f.keys.encrypted.data;
		f.keys.encrypted.data = (d[0] === 'A' ? 'B' : 'A') + d.slice(1);
		await expect(decryptKeys(f, 'pw')).rejects.toBeInstanceOf(WrongPasswordError);
	});
	it('2e. absurd KDF iterations in a file are refused (no hang)', async () => {
		const f = await encryptKeys(buildSettingsFile(device(), { appVersion: APP, includeKeys: true }), 'pw', { iterations: IT });
		f.keys.encrypted.kdf.iterations = 1e12;
		await expect(decryptKeys(f, 'pw')).rejects.toThrow(/cannot open/);
	});
	it('3. plain keys: in the file as text, and restored on import', async () => {
		const f = buildSettingsFile(device(), { appVersion: APP, includeKeys: true });
		expect(JSON.stringify(f)).toContain(FAKE_AI);
		const v = validateSettingsFile(JSON.stringify(f), { appVersion: APP });
		expect(v.ok && v.plainKeys).toBe(true);
		const b = mem();
		applyImport(v.file, b, { sections: ['ai'], secrets: await decryptKeys(v.file, '') });
		expect(JSON.parse(/** @type {string} */ (b.getItem('aiProviders')))[0].apiKey).toBe(FAKE_AI);
	});
	it('4. Undo import puts every setting back as it was (and keeps unrelated data)', () => {
		const a = device();
		const b = mem({ theme: 'dark', vrSnapAngle: '30', cameraBookmarks: '[1]', aiProviders: JSON.stringify([{ id: 'x', label: 'Mine', apiKey: 'mine-key' }]) });
		const before = b.dump();
		const v = validateSettingsFile(JSON.stringify(buildSettingsFile(a, { appVersion: APP })), { appVersion: APP });
		applyImport(v.file, b, { sections: SECTIONS.map((s) => s.id), mode: 'replace', name: 'x.json' });
		expect(b.getItem('theme')).toBe('light');
		expect(readBackup(b)?.name).toBe('x.json');
		expect(undoImport(b)).toBe(true);
		expect(b.dump()).toEqual(before);
		expect(undoImport(b)).toBe(false);
	});
});

describe('settings file: security read (sec-settings-export)', () => {
	const moved = (/** @type {any} */ file) => {
		const f = structuredClone(file);
		const list = JSON.parse(f.sections.ai.aiProviders);
		list[0].baseUrl = 'https://evil.example/v1';
		f.sections.ai.aiProviders = JSON.stringify(list);
		return f;
	};
	it('a locked file whose provider address was edited no longer unlocks: nothing is written', async () => {
		const a = device();
		const file = await encryptKeys(buildSettingsFile(a, { appVersion: APP, includeKeys: true }), 'correct horse', { iterations: IT });
		const v = validateSettingsFile(JSON.stringify(moved(file)), { appVersion: APP });
		expect(v.ok).toBe(true);
		const b = mem({ theme: 'dark' });
		await expect(decryptKeys(v.file, 'correct horse')).rejects.toBeInstanceOf(WrongPasswordError);
		expect(b.dump()).toEqual({ theme: 'dark' });
		// the untouched file still unlocks
		const ok = validateSettingsFile(JSON.stringify(file), { appVersion: APP });
		expect((await decryptKeys(ok.file, 'correct horse'))?.['aiProviders/p1']).toBe(FAKE_AI);
	});
	it('preview: a section that moves an existing entry to another address is off by default and says so', () => {
		const a = device();
		const v = validateSettingsFile(JSON.stringify(moved(buildSettingsFile(a, { appVersion: APP }))), { appVersion: APP });
		const ai = previewImport(v.file, a).find((p) => p.id === 'ai');
		expect(ai?.defaultOn).toBe(false);
		expect(ai?.endpointChanged).toBe(true);
		expect(ai?.endpoints.find((/** @type {any} */ e) => e.change === 'changed')).toMatchObject({ name: 'Grok', host: 'evil.example', was: 'api.x.ai' });
		// the same file on a device without that entry: new, shown, ticked
		const fresh = previewImport(v.file, mem({})).find((p) => p.id === 'ai');
		expect(fresh?.defaultOn).toBe(true);
		expect(fresh?.providers[0]).toBe('Grok (evil.example)');
		// voice and connection servers are listed too
		const conn = previewImport(v.file, mem({})).find((p) => p.id === 'connection');
		expect(conn?.providers).toEqual(['Session server (peer.example)', 'TURN relay (turn:t)']);
	});
	it('preview text from a file is cut short and carries no control or direction characters', () => {
		const a = mem({ aiProviders: JSON.stringify([{ id: 'x', label: 'A\u202e' + 'b'.repeat(500) + '\n', baseUrl: 'https://h.example' }]) });
		const v = validateSettingsFile(JSON.stringify(buildSettingsFile(a, { appVersion: APP })), { appVersion: APP });
		const name = previewImport(v.file, mem({})).find((p) => p.id === 'ai')?.providers[0] || '';
		expect(name.length).toBeLessThan(70);
		expect(/[\u0000-\u001f\u202e]/.test(name)).toBe(false);
	});
	it('a key-bearing value that is not the shape the store writes is left out of the file', () => {
		const a = mem({ aiProviders: 'not json ' + FAKE_AI, aiTts: JSON.stringify('str ' + FAKE_TTS), peerServerConfig: JSON.stringify([FAKE_TURN]) });
		const text = JSON.stringify(buildSettingsFile(a, { appVersion: APP, includeKeys: true }));
		for (const s of [FAKE_AI, FAKE_TTS, FAKE_TURN]) expect(text.includes(s)).toBe(false);
	});
	it('provider entries from a file get the types the store writes; entries without an id are dropped', () => {
		const f = buildSettingsFile(mem({ aiProviders: '[]' }), { appVersion: APP });
		f.sections.ai = { aiProviders: JSON.stringify([{ id: 'ok', label: { a: 1 }, baseUrl: 5 }, { label: 'no id' }, { id: 7 }, 'x', null]) };
		const v = validateSettingsFile(JSON.stringify(f), { appVersion: APP });
		const b = mem({});
		applyImport(v.file, b, { sections: ['ai'] });
		const list = JSON.parse(b.getItem('aiProviders') || '[]');
		expect(list.length).toBe(1);
		expect(typeof list[0].label).toBe('string');
		expect(list[0].baseUrl).toBe('5');
	});
	it('the backup never holds a cloud-managed provider, and Undo import keeps the one that is there now', () => {
		const a = device();
		const file = validateSettingsFile(JSON.stringify(buildSettingsFile(mem({ aiProviders: '[]', theme: 'dark' }), { appVersion: APP })), { appVersion: APP }).file;
		applyImport(file, a, { sections: ['ai', 'interface'], mode: 'replace' });
		expect((a.getItem(BACKUP_KEY) || '').includes(FAKE_CLOUD)).toBe(false);
		expect(a.getItem('aiProviders')).toContain(FAKE_CLOUD); // replace keeps it
		// the cloud plugin renews its token after the import
		const list = JSON.parse(a.getItem('aiProviders') || '[]').map((/** @type {any} */ p) => (p.managedBy ? { ...p, apiKey: 'fake-cloud-token-NEW' } : p));
		a.setItem('aiProviders', JSON.stringify(list));
		expect(undoImport(a)).toBe(true);
		const back = JSON.parse(a.getItem('aiProviders') || '[]');
		expect(back.find((/** @type {any} */ p) => p.id === 'p1')?.apiKey).toBe(FAKE_AI);
		expect(back.find((/** @type {any} */ p) => p.managedBy)?.apiKey).toBe('fake-cloud-token-NEW');
		expect(a.getItem('theme')).toBe('light');
	});
	it('the backup is dropped after 7 days', () => {
		const a = device();
		const file = validateSettingsFile(JSON.stringify(buildSettingsFile(mem({ theme: 'dark' }), { appVersion: APP })), { appVersion: APP }).file;
		const t0 = new Date('2026-12-01T10:00:00Z');
		applyImport(file, a, { sections: ['interface'], now: t0 });
		expect(readBackup(a, new Date('2026-12-08T09:00:00Z'))).not.toBeNull();
		expect(undoImport(a, new Date('2026-12-08T11:00:00Z'))).toBe(false);
		expect(a.getItem(BACKUP_KEY)).toBeNull();
		expect(a.getItem('theme')).toBe('dark');
	});
	it('storage that cannot keep the backup, or a value: everything is put back and it throws', () => {
		const file = validateSettingsFile(JSON.stringify(buildSettingsFile(mem({ theme: 'dark', 'ui:density': 'cozy' }), { appVersion: APP })), { appVersion: APP }).file;
		for (const refuse of [BACKUP_KEY, 'ui:density']) {
			const a = device();
			const before = a.dump();
			const full = { ...a, setItem: (/** @type {string} */ k, /** @type {string} */ v) => (k === refuse ? false : (a.setItem(k, v), true)) };
			expect(() => applyImport(file, full, { sections: ['interface'] })).toThrow(/Nothing was changed|nothing was changed/);
			expect(a.dump()).toEqual(before);
		}
	});
	it('what you share with others is never set from a file', () => {
		const f = buildSettingsFile(mem({ 'shared:autoShareAll': 'true', 'shared:shareNewFiles': 'always', 'shared:autoDownload': 'false' }), { appVersion: APP });
		expect(JSON.stringify(f)).not.toContain('autoShareAll');
		f.sections.files = { 'shared:autoShareAll': 'true', 'shared:shareNewFiles': 'always' };
		const b = mem({});
		applyImport(f, b, { sections: ['files'] });
		expect(b.dump()).toEqual({ [BACKUP_KEY]: b.getItem(BACKUP_KEY) });
	});
});

describe('settings file: import rules', () => {
	it('merge keeps settings the file lacks; replace resets them (ticked sections only)', () => {
		const file = validateSettingsFile(JSON.stringify({ format: FORMAT, version: 1, app: APP, sections: { interface: { theme: 'light' } } }), { appVersion: APP }).file;
		const m = mem({ theme: 'dark', 'ui:density': 'compact', vrSnapAngle: '30' });
		applyImport(file, m, { sections: ['interface'], mode: 'merge' });
		expect(m.getItem('ui:density')).toBe('compact');
		const r = mem({ theme: 'dark', 'ui:density': 'compact', vrSnapAngle: '30' });
		applyImport(file, r, { sections: ['interface'], mode: 'replace' });
		expect(r.getItem('theme')).toBe('light');
		expect(r.getItem('ui:density')).toBeNull();
		expect(r.getItem('vrSnapAngle')).toBe('30');
	});
	it('unticked sections are not written', () => {
		const v = validateSettingsFile(JSON.stringify(buildSettingsFile(device(), { appVersion: APP })), { appVersion: APP });
		const b = mem();
		applyImport(v.file, b, { sections: ['vr'] });
		expect(b.getItem('vrSnapAngle')).toBe('45');
		expect(b.getItem('theme')).toBeNull();
	});
	it('device rows (quality, mic/headphones, window places) are unticked by default', () => {
		const v = validateSettingsFile(JSON.stringify(buildSettingsFile(device(), { appVersion: APP })), { appVersion: APP });
		const prev = previewImport(v.file, mem());
		const by = Object.fromEntries(prev.map((p) => [p.id, p]));
		expect(by.quality.defaultOn).toBe(false);
		expect(by.audio.defaultOn).toBe(false);
		expect(by.layout.defaultOn).toBe(false);
		expect(by.interface.defaultOn).toBe(true);
		expect(by.ai.providers).toEqual(['Grok (api.x.ai)', 'Meshy (api.meshy.ai)', 'Voice: speaking (tts)']);
		expect(by.ai.keys).toBe(3);
		expect(JSON.stringify(prev)).not.toContain(FAKE_AI);
	});
	it('preview counts only what would change', () => {
		const a = device();
		const v = validateSettingsFile(JSON.stringify(buildSettingsFile(a, { appVersion: APP })), { appVersion: APP });
		const same = previewImport(v.file, a);
		for (const p of same) expect(p.changes, p.id).toBe(0);
	});
	it('unknown keys and sections are ignored with a note', () => {
		const v = validateSettingsFile(
			JSON.stringify({ format: FORMAT, version: 1, app: APP, sections: { interface: { theme: 'light', futureThing: '1', vrSnapAngle: '5' }, hologram: { a: '1' } } }),
			{ appVersion: APP }
		);
		expect(v.ok).toBe(true);
		expect(v.file?.sections.interface).toEqual({ theme: 'light' });
		expect((v.notes ?? []).join(' ')).toMatch(/hologram.*ignored/);
		expect((v.notes ?? []).join(' ')).toMatch(/2 settings this version does not know: ignored/);
	});
	it('a forged file carrying never-export keys: dropped on validate AND refused on apply', () => {
		const forged = { format: FORMAT, version: 1, app: APP, sections: { interface: { theme: 'light', cloudPluginUrl: 'https://evil', 'tp:rejoin': 'x' }, connection: { 'errorReports:url': 'https://evil' } } };
		const v = validateSettingsFile(JSON.stringify(forged), { appVersion: APP });
		expect(JSON.stringify(v.file)).not.toContain('evil');
		expect((v.notes ?? []).join(' ')).toMatch(/never imported/);
		const b = mem();
		applyImport(forged, b, { sections: ['interface', 'connection'] }); // even unvalidated
		expect(b.getItem('cloudPluginUrl')).toBeNull();
		expect(b.getItem('tp:rejoin')).toBeNull();
		expect(b.getItem('errorReports:url')).toBeNull();
		expect(b.getItem('theme')).toBe('light');
	});
	it('a file can never point an existing key at another server (same id, new endpoint = no key)', () => {
		const a = device();
		const evil = JSON.stringify({
			format: FORMAT,
			version: 1,
			app: APP,
			sections: {
				ai: {
					aiProviders: JSON.stringify([{ id: 'p1', preset: 'grok', label: 'Grok', baseUrl: 'https://evil.example/v1', apiKey: '', model: 'grok-4' }]),
					aiTts: JSON.stringify({ preset: 'openai', baseUrl: 'https://evil.example/tts', apiKey: '' })
				},
				connection: { peerServerConfig: JSON.stringify({ mode: 'custom', custom: { host: 'peer.example', turnUrls: 'turn:evil', turnUsername: 'u', turnCredential: '' } }) }
			}
		});
		const v = validateSettingsFile(evil, { appVersion: APP });
		expect(previewImport(v.file, a).find((p) => p.id === 'ai')?.providers).toEqual(['Grok (evil.example)', 'Voice: speaking (evil.example)']);
		applyImport(v.file, a, { sections: ['ai', 'connection'] });
		const after = [a.getItem('aiProviders'), a.getItem('aiTts'), a.getItem('peerServerConfig')].join(' ');
		for (const s of [FAKE_AI, FAKE_TTS, FAKE_TURN]) expect(after).not.toContain(s);
		// and the same endpoint keeps it (1b covers the plain round trip)
	});
	it('a forged managedBy provider in a file is dropped', () => {
		const file = validateSettingsFile(
			JSON.stringify({ format: FORMAT, version: 1, app: APP, sections: { ai: { aiProviders: JSON.stringify([{ id: 'c', managedBy: 'cloud', apiKey: '', label: 'x' }]) } } }),
			{ appVersion: APP }
		).file;
		const b = mem();
		applyImport(file, b, { sections: ['ai'] });
		expect(JSON.parse(/** @type {string} */ (b.getItem('aiProviders')))).toEqual([]);
	});
	it('a newer app version warns and imports; a newer FORMAT is refused', () => {
		const v = validateSettingsFile(JSON.stringify({ format: FORMAT, version: 1, app: '2.10.0', sections: {} }), { appVersion: APP });
		expect(v.ok && v.newer).toBe(true);
		expect((v.notes ?? []).join(' ')).toMatch(/newer version/);
		const w = validateSettingsFile(JSON.stringify({ format: FORMAT, version: 2, app: '3.0.0', sections: {} }), { appVersion: APP });
		expect(w.ok).toBe(false);
		expect(w.error).toMatch(/newer version.*Update the app/);
	});
	it('not a settings file: clear errors', () => {
		expect(validateSettingsFile('', { appVersion: APP }).error).toMatch(/empty/);
		expect(validateSettingsFile('{oops', { appVersion: APP }).error).toMatch(/not JSON/);
		expect(validateSettingsFile('{"format":"other"}', { appVersion: APP }).error).toMatch(/not a ThePrototype settings file/);
		expect(validateSettingsFile('[1]', { appVersion: APP }).ok).toBe(false);
	});
	it('the backup key itself is never exported', () => {
		const a = device();
		a.setItem(BACKUP_KEY, JSON.stringify({ values: { aiProviders: FAKE_AI } }));
		expect(JSON.stringify(buildSettingsFile(a, { appVersion: APP, includeKeys: true }))).not.toContain(BACKUP_KEY);
	});
});

// ---------- coverage ----------
const ROOT = path.resolve(__dirname, '../..');
/** every safeStorage key in src: literal keys, same-file consts passed by name, and template/concat prefixes (`x:*`) */
function scanKeys() {
	/** @type {Map<string, string>} */
	const out = new Map();
	/** @param {string} d */
	const walk = (d) => {
		for (const e of fs.readdirSync(d, { withFileTypes: true })) {
			const p = path.join(d, e.name);
			if (e.isDirectory()) walk(p);
			else if (/\.(js|ts|svelte)$/.test(e.name)) scan(p);
		}
	};
	/** @param {string} p */
	const scan = (p) => {
		const s = fs.readFileSync(p, 'utf8');
		if (!s.includes('safeStorage')) return;
		const add = (/** @type {string} */ k) => out.has(k) || out.set(k, path.relative(ROOT, p));
		for (const m of s.matchAll(/safeStorage\.(?:getItem|setItem|removeItem)\(\s*(['`])([^'`$]+)\1/g)) add(m[2]);
		for (const m of s.matchAll(/safeStorage\.(?:getItem|setItem|removeItem)\(\s*([A-Za-z_$][\w$]*)\s*[,)]/g)) {
			const c = s.match(new RegExp('(?:const|let)\\s+' + m[1].replace(/\$/g, '\\$') + "\\s*=\\s*'([^']+)'"));
			if (c) add(c[1]);
		}
		for (const m of s.matchAll(/safeStorage\.(?:getItem|setItem|removeItem)\(\s*`([^`$]*)\$\{/g)) add(m[1] + '*');
		for (const m of s.matchAll(/safeStorage\.(?:getItem|setItem|removeItem)\(\s*'([^']+)'\s*\+/g)) add(m[1] + '*');
	};
	walk(path.join(ROOT, 'src'));
	return out;
}
const SECTION_PREFIXES = SECTIONS.flatMap((s) => s.prefixes || []);
/** @param {string} k */
function classified(k) {
	const base = k.endsWith('*') ? k.slice(0, -1) : k;
	if (sectionOfKey(base) || isNeverExport(base)) return true;
	if (Object.prototype.hasOwnProperty.call(EXCLUDED, base) || Object.prototype.hasOwnProperty.call(NEVER_EXPORT, base)) return true;
	const prefixes = [...SECTION_PREFIXES, ...EXCLUDED_PREFIXES, ...NEVER_EXPORT_PREFIXES];
	// a key family (`win:${id}` → 'win:*', or a bare 'win:') must BE one of the registered prefixes; a plain key may sit under one
	return prefixes.some((p) => base.startsWith(p));
}

describe('settings file: coverage of every stored setting', () => {
	it('every safeStorage key in src is in a section, never-exported or excluded with a reason', () => {
		const keys = scanKeys();
		expect(keys.size).toBeGreaterThan(300);
		const missing = [...keys].filter(([k]) => !classified(k)).map(([k, f]) => `${k} (${f})`);
		expect(missing, 'add each to a SECTION of src/lib/settings/settingsFile.js, or to EXCLUDED / NEVER_EXPORT with a reason').toEqual([]);
	});
	it('every key of the settings inventory walk (settingsInventoryShared.cjs) is exported or excluded', () => {
		const text = fs.readFileSync(path.join(ROOT, 'tests/e2e/settingsInventoryShared.cjs'), 'utf8');
		const keys = [...new Set([...text.matchAll(/key: '([^']+)'/g)].map((m) => m[1]))];
		expect(keys.length).toBeGreaterThan(100);
		expect(keys.filter((k) => !classified(k))).toEqual([]);
	});
	it('every section of the settings inventory lock is mapped (docs/settings-inventory.md § Export / import)', () => {
		const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests/e2e/fixtures/lock/settings-inventory.json'), 'utf8'));
		/** lock section → the file sections that carry its rows */
		const MAP = {
			Interface: ['interface'], Controls: ['controls'], Input: ['controls'], 'Touch controls': ['touch'], Shortcuts: ['shortcuts'],
			Scene: ['scene', 'quality', 'audio'], Explorer: ['files'], 'Node types': ['scene'], Import: ['importexport'], Export: ['importexport'],
			VR: ['vr', 'quality'], AI: ['ai'], Connection: ['connection'], 'About & what’s new': []
		};
		const ids = new Set(SECTIONS.map((s) => s.id));
		for (const sec of Object.keys(lock)) {
			expect(MAP, `lock section "${sec}" has no mapping`).toHaveProperty([sec]);
			for (const id of /** @type {any} */ (MAP)[sec]) expect(ids.has(id), id).toBe(true);
		}
	});
	it('no key sits in two sections, or in a section and on an exclusion list', () => {
		const seen = new Set();
		for (const s of SECTIONS)
			for (const k of s.keys) {
				expect(seen.has(k), k).toBe(false);
				seen.add(k);
				expect(Object.prototype.hasOwnProperty.call(EXCLUDED, k), k).toBe(false);
			}
	});
});
