// @ts-nocheck
// voice-hf-vr-phones: hands-free is not offered on iPhone / iPad (brief section 7: Safari moves a page with an open
// microphone to play-and-record; the reply was not measured audible). appleTouchDevice() decides it.
import { describe, it, expect, afterEach, vi } from 'vitest';
import { appleTouchDevice } from '../../src/lib/deviceClass.js';

const as = (userAgent, maxTouchPoints = 0) =>
	vi.stubGlobal('navigator', { userAgent, maxTouchPoints });

describe('appleTouchDevice', () => {
	afterEach(() => vi.unstubAllGlobals());
	it('is an iPhone, an iPod and an iPad (also the iPad that says Macintosh, by its touch points)', () => {
		as(
			'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
			5
		);
		expect(appleTouchDevice()).toBe(true);
		as('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15', 5);
		expect(appleTouchDevice()).toBe(true);
		as(
			'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
			5
		);
		expect(appleTouchDevice()).toBe(true);
		as('Mozilla/5.0 (iPod touch; CPU iPhone OS 15_0 like Mac OS X)', 5);
		expect(appleTouchDevice()).toBe(true);
	});
	it('is not a Mac, an Android phone, a Quest or a desktop', () => {
		as(
			'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
			0
		);
		expect(appleTouchDevice()).toBe(false);
		as(
			'Mozilla/5.0 (Linux; Android 15; PKH110) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36',
			5
		);
		expect(appleTouchDevice()).toBe(false);
		as(
			'Mozilla/5.0 (X11; Linux x86_64; Quest 3) AppleWebKit/537.36 (KHTML, like Gecko) OculusBrowser/38.0 Chrome/134.0 VR Safari/537.36',
			10
		);
		expect(appleTouchDevice()).toBe(false);
		as(
			'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36',
			0
		);
		expect(appleTouchDevice()).toBe(false);
	});
});
