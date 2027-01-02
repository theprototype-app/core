// Level tap: 20 ms RMS frames in dBFS, stamped with the AudioContext clock (seconds, frame start).
// Same shape as core's recording/sceneAudioTap.worklet.js: one input, a silent output.
class LevelTap extends AudioWorkletProcessor {
	constructor() {
		super();
		this.n = Math.round(sampleRate * 0.02);
		this.acc = 0;
		this.cnt = 0;
		this.t0 = 0;
	}
	process(inputs) {
		const ch = inputs[0] && inputs[0][0];
		if (!ch) return true;
		for (let i = 0; i < ch.length; i++) {
			if (this.cnt === 0) this.t0 = currentTime + i / sampleRate;
			this.acc += ch[i] * ch[i];
			if (++this.cnt === this.n) {
				const rms = Math.sqrt(this.acc / this.n);
				this.port.postMessage({ t: this.t0, db: rms > 0 ? Math.max(-120, 20 * Math.log10(rms)) : -120 });
				this.acc = 0;
				this.cnt = 0;
			}
		}
		return true;
	}
}
registerProcessor('level-tap', LevelTap);
