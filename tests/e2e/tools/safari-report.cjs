// safari-report (mac-safari): what real Safari refuses or does differently, measured, for the lane's cards.
// Not a suite (it gates nothing): it writes <out>/safari-report.json and one screenshot per card.
//
//   node tests/e2e/tools/safari-report.cjs [out-dir]      (APP_URL = the dev server; darwin; one Safari at a time)
//
// Cards: WebGPU (the adapter Safari gives, and the app's own Cinematic verdict) · audio start (the context's state
// before and after a native click) · clipboard (a write without a gesture, and one inside a native click's handler,
// checked against the system pasteboard; the pasteboard's text is put back afterwards) · storage (what persists across
// two WebDriver sessions, the quota Safari reports, persist()). A PRIVATE window cannot be opened by safaridriver
// (no capability for it), so that card says so instead of guessing. A gesture row needs WebDriver's native input
// (report.input): on a locked Mac console it does not arrive, and the row says so rather than reading as Safari's refusal.
// Never wakes the display (the Mac may sit on a TV): screenshots of an asleep display come back black.
const safari = require('../lib/safari.cjs');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const APP = process.env.APP_URL || 'https://theprototype.app:5173/';
const OUT = path.resolve(
	process.argv[2] || path.join(__dirname, '../../../test-results/safari-report')
);
const pause = (/** @type {any} */ s, /** @type {number} */ ms) =>
	s.evalAsync((m) => new Promise((r) => setTimeout(r, m)), ms);

async function main() {
	const avail = safari.available();
	if (!avail.ok) {
		console.log(`safari-report: ${avail.why}`);
		return;
	}
	fs.mkdirSync(OUT, { recursive: true });
	const front = await safari.http1Front(APP);
	/** @type {Record<string, any>} */
	const report = { at: new Date().toISOString(), app: APP };
	let s = await safari.launch({ width: 1440, height: 900 });
	/** a card's screenshot; never fails the report (an asleep display gives a black one) @param {string} name */
	const shot = (name) =>
		s
			.screenshot(path.join(OUT, name))
			.catch((/** @type {any} */ e) => console.log(`[safari-report] ${name}: ${e.message}`));
	try {
		report.safari = {
			version: s.capabilities?.browserVersion,
			caps: Object.keys(s.capabilities ?? {}).sort()
		};
		await safari.seedApp(s, front.url);
		const booted = await safari.bootApp(s, front.url, 'report');
		report.booted = booted;
		// a gesture card needs native input; on a hidden window an Actions call never returns, so ask first
		report.input = await safari.inputArrives(s);
		report.page = await s.evalAsync(
			() =>
				new Promise((resolve) => {
					let frames = 0;
					const tick = () => {
						frames++;
						requestAnimationFrame(tick);
					};
					requestAnimationFrame(tick);
					setTimeout(
						() =>
							resolve({
								visibility: document.visibilityState,
								frames1s: frames,
								ua: navigator.userAgent
							}),
						1000
					);
				})
		);

		// ---- WebGPU
		console.log('[safari-report] WebGPU');
		report.webgpu = await s
			.evalAsync(async () => {
				const out = /** @type {Record<string, any>} */ ({ gpu: 'gpu' in navigator });
				try {
					// a hidden page (a locked console) may never settle these: each gets 10 s
					const within = (/** @type {Promise<any>} */ p, /** @type {string} */ what) =>
						Promise.race([
							p,
							new Promise((_, rej) =>
								setTimeout(() => rej(new Error(what + ': no answer in 10 s')), 10000)
							)
						]);
					const a = await within(
						/** @type {any} */ (navigator).gpu?.requestAdapter(),
						'requestAdapter'
					);
					out.adapter = !!a;
					if (a) {
						out.fallback = !!a.isFallbackAdapter || !!a.info?.isFallbackAdapter;
						out.info = a.info
							? {
									vendor: a.info.vendor,
									architecture: a.info.architecture,
									description: a.info.description
								}
							: null;
						out.features = [...a.features].sort();
						out.maxTexture2D = a.limits?.maxTextureDimension2D;
						out.maxBufferSize = a.limits?.maxBufferSize;
						const dev = await within(a.requestDevice(), 'requestDevice').catch(
							(/** @type {any} */ e) => ({ error: String(e?.message ?? e) })
						);
						out.device = dev && !dev.error ? true : dev?.error;
						dev?.destroy?.();
					}
				} catch (e) {
					out.error = String(/** @type {any} */ (e)?.message ?? e);
				}
				const c = /** @type {any} */ (window).__tp?.test?.v1?.cinematicState;
				if (c?.cinematicState) {
					/** @type {any} */ let v;
					c.cinematicState.subscribe((/** @type {any} */ x) => (v = x))();
					out.cinematic = v ? { offered: v.offered, why: v.why, on: v.on } : null;
				}
				return out;
			})
			.catch((/** @type {any} */ e) => ({ error: String(e.message).slice(0, 160) }));
		await shot('card-webgpu.png');

		// ---- audio start
		console.log('[safari-report] audio start');
		const audio = await s.eval(() => {
			const e = /** @type {any} */ (window).__tp?.test?.v1?.audioEngine;
			const ctx = e?.ensureAudioContext?.();
			return { before: ctx?.state ?? 'no engine', sampleRate: ctx?.sampleRate };
		});
		audio.click = report.input.ok
			? await s
					.clickAt(720, 450)
					.then(() => 'sent')
					.catch((/** @type {any} */ e) => 'refused: ' + String(e.message).slice(0, 100))
			: 'not sent: native input does not reach the page (report.input)';
		await pause(s, 800);
		audio.afterClick = await s.eval(
			() => /** @type {any} */ (window).__tp?.test?.v1?.audioEngine?.ensureAudioContext?.()?.state
		);
		audio.afterResume = await s.evalAsync(async () => {
			const e = /** @type {any} */ (window).__tp?.test?.v1?.audioEngine;
			e?.resumeAudio?.();
			await new Promise((r) => setTimeout(r, 500));
			return e?.ensureAudioContext?.()?.state;
		});
		report.audio = audio;
		await shot('card-audio.png');

		// ---- clipboard
		console.log('[safari-report] clipboard');
		const saved = (() => {
			try {
				return execFileSync('pbpaste', { encoding: 'utf8' });
			} catch {
				return null;
			}
		})();
		const token = 'safari-report-' + Date.now();
		const clip = /** @type {Record<string, any>} */ ({});
		clip.noGesture = await s.evalAsync(async (t) => {
			try {
				await navigator.clipboard.writeText(t + '-nogesture');
				return 'written';
			} catch (e) {
				return String(/** @type {any} */ (e)?.name ?? e);
			}
		}, token);
		clip.pasteboardAfterNoGesture = (() => {
			try {
				return execFileSync('pbpaste', { encoding: 'utf8' }) === token + '-nogesture';
			} catch {
				return null;
			}
		})();
		// a button whose click handler writes: the write runs inside a native (trusted) click
		await s.eval((t) => {
			const b = document.createElement('button');
			b.id = 'safari-report-copy';
			b.textContent = 'copy';
			b.style.cssText = 'position:fixed;left:20px;top:120px;z-index:2147483647;padding:12px';
			b.onclick = () => {
				/** @type {any} */ (window).__copy = 'pending';
				navigator.clipboard.writeText(t).then(
					() => /** @type {any} */ (window.__copy = 'written'),
					(e) => /** @type {any} */ (window.__copy = String(e?.name ?? e))
				);
			};
			document.body.appendChild(b);
		}, token);
		clip.click = report.input.ok
			? await s
					.click('#safari-report-copy')
					.then(() => 'sent')
					.catch((/** @type {any} */ e) => 'refused: ' + String(e.message).slice(0, 100))
			: 'not sent: native input does not reach the page (report.input)';
		await pause(s, 800);
		clip.inGesture = await s.eval(() => /** @type {any} */ (window).__copy ?? 'handler never ran');
		clip.pasteboardAfterGesture = (() => {
			try {
				return execFileSync('pbpaste', { encoding: 'utf8' }) === token;
			} catch {
				return null;
			}
		})();
		clip.read = await s.evalAsync(async () => {
			try {
				const t = await Promise.race([
					navigator.clipboard.readText(),
					new Promise((_, rej) =>
						setTimeout(
							() => rej(new Error('no answer in 3 s (Safari shows its Paste callout)')),
							3000
						)
					)
				]);
				return 'read ' + String(t).length + ' chars';
			} catch (e) {
				return String(
					/** @type {any} */ (e)?.name === 'Error'
						? /** @type {any} */ (e).message
						: /** @type {any} */ (e?.name ?? e)
				);
			}
		});
		report.clipboard = clip;
		await shot('card-clipboard.png');
		if (saved !== null) {
			try {
				execFileSync('pbcopy', { input: saved });
			} catch {
				/* left as it is */
			}
		}
		await s.eval(() => document.querySelector('#safari-report-copy')?.remove());

		// ---- storage
		console.log('[safari-report] storage');
		report.storage = await s.evalAsync(async () => {
			const out = /** @type {Record<string, any>} */ ({});
			try {
				const e = await navigator.storage?.estimate?.();
				out.quotaMB = e?.quota != null ? Math.round(e.quota / 1048576) : null;
				out.usageMB = e?.usage != null ? Math.round((e.usage / 1048576) * 10) / 10 : null;
			} catch (e) {
				out.estimate = String(/** @type {any} */ (e)?.message ?? e);
			}
			try {
				out.persisted = await navigator.storage?.persisted?.();
				out.persist = await navigator.storage?.persist?.();
			} catch (e) {
				out.persist = String(/** @type {any} */ (e)?.message ?? e);
			}
			localStorage.setItem('safari-report:mark', String(Date.now()));
			out.idb = await new Promise((resolve) => {
				const r = indexedDB.open('safari-report-probe');
				r.onupgradeneeded = () => r.result.createObjectStore('k');
				r.onsuccess = () => {
					const tx = r.result.transaction('k', 'readwrite');
					tx.objectStore('k').put(1, 'mark');
					tx.oncomplete = () => (r.result.close(), resolve('written'));
					tx.onerror = () => resolve('tx error');
				};
				r.onerror = () => resolve(String(r.error?.name));
			});
			return out;
		});
		await shot('card-storage.png');
		await s.quit();

		// a SECOND WebDriver session: does this origin's storage survive it?
		s = await safari.launch({ width: 1440, height: 900 });
		await s.open(front.url + 'third-party-notices.html');
		report.storage.nextSession = await s.evalAsync(async () => ({
			localStorage: localStorage.getItem('safari-report:mark') !== null,
			debugStores: localStorage.getItem('debugStores'),
			idb: await new Promise((resolve) => {
				const r = indexedDB.open('safari-report-probe');
				r.onupgradeneeded = () => resolve('empty (a new database)');
				r.onsuccess = () => {
					if (!r.result.objectStoreNames.contains('k')) return (r.result.close(), resolve('empty'));
					const g = r.result.transaction('k').objectStore('k').get('mark');
					g.onsuccess = () => (r.result.close(), resolve(g.result === 1 ? 'kept' : 'empty'));
					g.onerror = () => resolve('read error');
				};
				r.onerror = () => resolve(String(r.error?.name));
			})
		}));
		report.storage.privateWindow =
			'not drivable: safaridriver has no capability or command for a private window (W3C new window takes tab|window only); owed as a hand check on an unlocked Mac';
	} finally {
		await s.quit();
		await front.close();
	}
	fs.writeFileSync(path.join(OUT, 'safari-report.json'), JSON.stringify(report, null, 1));
	console.log(JSON.stringify(report, null, 1));
	console.log('safari-report: wrote ' + OUT);
}

main().catch((e) => {
	console.error('safari-report FAILED: ' + e.message);
	process.exit(1);
});
