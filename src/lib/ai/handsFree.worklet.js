// @ts-nocheck -- runs in AudioWorkletGlobalScope (AudioWorkletProcessor, sampleRate, registerProcessor), which the app tsconfig does not type
// voice-hf-core: the hands-free microphone tap, on the audio thread. It cuts what reaches its input (the
// hands-free clone of the microphone, never the scene mix or the voice-chat track: handsFree.js wires it) into
// 20 ms frames and posts each one. It writes nothing to its output: the microphone is never played back. All
// decisions (level, voice, turns) are made from these frames in handsFreeCore.js. Self-contained: a worklet
// module is loaded as is, with no imports.
class HandsFreeTap extends AudioWorkletProcessor {
	constructor() {
		super();
		this.size = Math.round(sampleRate * 0.02);
		this.buf = new Float32Array(this.size);
		this.fill = 0;
	}

	/** @param {Float32Array[][]} inputs */
	process(inputs) {
		const src = inputs[0] && inputs[0][0];
		const n = src ? src.length : 128;
		for (let i = 0; i < n; i++) {
			// no input (the source is not connected yet) = zeros: the core skips digital silence, and still gets its clock
			this.buf[this.fill++] = src ? src[i] : 0;
			if (this.fill === this.size) {
				const out = this.buf;
				this.port.postMessage({ rate: sampleRate, samples: out }, [out.buffer]);
				this.buf = new Float32Array(this.size);
				this.fill = 0;
			}
		}
		return true;
	}
}

registerProcessor('tp-hands-free', HandsFreeTap);
