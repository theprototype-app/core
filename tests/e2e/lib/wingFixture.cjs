// A WING FOR THE FOX (foxFixture.cjs), as an agent would write it: one thin open sheet a side, a fan about the wrist whose
// edge dips between the finger tips. The fox looks along +z, x is its side. Points in metres, in the fox's own space.
const WING = { wingRoot: [0.04, 0.4, 0.02], wingWrist: [0.2, 0.68, 0.1], wingTip: [0.62, 0.84, -0.32], finger1: [0.52, 0.58, -0.46], finger2: [0.34, 0.44, -0.4] };

/** @param {1 | -1} sx which side @returns {{name: string, vertices: number[][], faces: number[][], color: string}} */
function wingPart(sx) {
	const W = WING, w = W.wingWrist, N = 6, V = [], F = [];
	const dip = (a, b) => a.map((v, k) => w[k] + ((v + b[k]) / 2 - w[k]) * 0.7);
	const edge = [W.wingTip, dip(W.wingTip, W.finger1), W.finger1, dip(W.finger1, W.finger2), W.finger2, dip(W.finger2, W.wingRoot), W.wingRoot];
	for (let e = 0; e + 1 < edge.length; e++) {
		const at = (i, j) => w.map((x, k) => (k === 0 ? sx : 1) * Math.round((x + ((edge[e][k] - x) * i + (edge[e + 1][k] - x) * j) / N) * 1000) / 1000);
		for (let i = 0; i < N; i++) for (let j = 0; i + j < N; j++) {
			const b = V.length;
			V.push(at(i, j), at(i + 1, j), at(i, j + 1));
			F.push([b, b + 1, b + 2], [b, b + 2, b + 1]); // both faces: a sheet is seen from above and below
			if (i + j + 1 < N) { V.push(at(i + 1, j + 1)); F.push([b + 1, b + 3, b + 2], [b + 1, b + 2, b + 3]); }
		}
	}
	return { name: sx > 0 ? 'wing-right' : 'wing-left', vertices: V, faces: F, color: '#7a3b2e' };
}

module.exports = { WING, wingPart };
