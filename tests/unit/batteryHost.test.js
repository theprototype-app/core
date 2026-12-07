// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { createRequire } from 'module';
import { execFileSync, spawnSync } from 'child_process';
import path from 'path';

const require = createRequire(import.meta.url);
const {
	remoteOnlyHost,
	onGpuSlot,
	remoteOnlyPrefix
} = require('../../scripts/ci/battery-host.cjs');
const { slotPlan, slotLines, runTiersOf } = require('../../scripts/ci/battery-desk.cjs');

const WSL = '6.6.0.0-microsoft-standard-WSL2';
const LINUX = '6.8.0-generic';
const DESK = path.resolve(__dirname, '../../scripts/ci/battery-desk.cjs');
const b = /** @type {any} */ ({ desk: { local: ['gpu-a', 'node-b'], 'no-browser': ['node-b'] } });

describe('which hosts run browsers on GPU slots only', () => {
	it('is WSL by itself, and either way when the environment says', () => {
		expect(remoteOnlyHost({}, WSL)).toBe(true);
		expect(remoteOnlyHost({}, LINUX)).toBe(false);
		expect(remoteOnlyHost({ BATTERY_REMOTE_ONLY: '0' }, WSL)).toBe(false);
		expect(remoteOnlyHost({ BATTERY_REMOTE_ONLY: '1' }, LINUX)).toBe(true);
	});
	it('knows a GPU slot from the host’s own', () => {
		expect(onGpuSlot({ E2E_SLOT: 'A' })).toBe(false);
		expect(onGpuSlot({ E2E_SLOT_REMOTE: '192.0.2.10:39001' })).toBe(true);
		expect(onGpuSlot({ E2E_SLOT_PC: 'box:1' })).toBe(true);
		expect(onGpuSlot({ PW_PC_GPU: 'd3d12' })).toBe(true);
	});
	it('adds --remote-only to e2e-slot, and refuses a prefix that books this host', () => {
		expect(remoteOnlyPrefix('env X=1 e2e-slot --wait 9 --dev {dir} {port} -- wrap.sh')).toBe(
			'env X=1 e2e-slot --remote-only --wait 9 --dev {dir} {port} -- wrap.sh'
		);
		expect(remoteOnlyPrefix('e2e-slot --remote-only --')).toBe('e2e-slot --remote-only --');
		expect(remoteOnlyPrefix('my-slot.sh {dir}')).toBe('my-slot.sh {dir}');
		expect(() => remoteOnlyPrefix('e2e-slot --local --wait 9 --')).toThrow(/--local/);
		expect(() => remoteOnlyPrefix('e2e-slot --exclusive --')).toThrow(/--exclusive/);
		expect(() => remoteOnlyPrefix('')).toThrow(/books no slot/);
	});
});

describe('the queue’s slot plan', () => {
	it('elsewhere: any slot, and a local worker for desk.local suites', () => {
		const p = slotPlan(b, ['gpu-a', 'x'], [], {}, LINUX);
		expect(p.ownWorkers).toBe(1);
		expect(p.slotCmd).not.toContain('--remote-only');
	});
	it('remote-only: no local worker for a browser suite, even when asked for', () => {
		const p = slotPlan(b, ['gpu-a', 'x'], ['--local-workers', '2'], {}, WSL);
		expect(p.ownWorkers).toBe(0);
		expect(p.dropped).toBe(2);
		const lines = slotLines(p, 8, 5600);
		expect(
			lines.filter((l) => / books remote or pc: e2e-slot --remote-only /.test(l))
		).toHaveLength(8);
		expect(lines.some((l) => / books local/.test(l))).toBe(false);
	});
	it('remote-only: a desk.no-browser suite keeps its local worker', () => {
		const p = slotPlan(b, ['gpu-a', 'node-b'], [], {}, WSL);
		expect([...p.ownSuites]).toEqual(['node-b']);
		expect(slotLines(p, 1, 5600).at(-1)).toMatch(/w2 books local \(desk\.no-browser suites\)/);
	});
	it('a remote slot is never the deck-local tier', () => {
		const t = /** @type {any} */ ({ desk: { local: ['s'] } });
		expect(runTiersOf(t, 's', {}, '/home/deck')).toContain('deck-local');
		expect(runTiersOf(t, 's', { E2E_SLOT_REMOTE: '192.0.2.10:39001' }, '/home/deck')).not.toContain(
			'deck-local'
		);
	});
});

describe('no browser starts off a GPU slot', () => {
	const env = {
		...process.env,
		BATTERY_REMOTE_ONLY: '1',
		E2E_SLOT_REMOTE: '',
		E2E_SLOT_PC: '',
		PW_PC_GPU: ''
	};
	it('queue --dry-run prints each worker’s slot', () => {
		const out = execFileSync('node', [DESK, 'queue', '--dry-run', '--workers', '3'], {
			env,
			encoding: 'utf8'
		});
		expect(out.match(/books remote or pc/g)).toHaveLength(3);
		expect(out).not.toMatch(/books local/);
	});
	it('a worker told --remote-only on a local slot exits 97 before it claims', () => {
		const r = spawnSync(
			'node',
			[DESK, 'queue-worker', '--remote-only', '--queue', 'http://127.0.0.1:1/x', '--id', 'w1'],
			{ env: { ...env, E2E_SLOT: 'A' }, encoding: 'utf8', timeout: 20000 }
		);
		expect(r.status).toBe(97);
		expect(r.stdout).toContain('LOCAL-SLOT-REFUSED');
	});
});
