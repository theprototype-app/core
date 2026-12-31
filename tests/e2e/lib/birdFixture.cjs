// @ts-nocheck
// A small bird for the skeleton suites: the same shape the guess is measured on in tests/unit/guessBird.test.js.
/** a bird with its wings held out, one mesh of closed tubes and thin sheets (x forward, standing on 0) */
function birdMesh() {
	const V = [], F = [];
	const tubeTo = (a, b, ra, rb = ra, rings = 14, around = 12) => {
		const at = V.length, d = b.map((v, k) => v - a[k]), l = Math.hypot(...d), n = d.map((v) => v / l), t = Math.abs(n[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
		const u0 = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]], ul = Math.hypot(...u0), u = u0.map((v) => v / ul), w = [n[1] * u[2] - n[2] * u[1], n[2] * u[0] - n[0] * u[2], n[0] * u[1] - n[1] * u[0]];
		for (let i = 0; i < rings; i++) for (let k = 0; k < around; k++) { const q = i / (rings - 1), a2 = (k / around) * Math.PI * 2, R = (ra + (rb - ra) * q) * Math.max(0.05, Math.sqrt(Math.max(0, 1 - (2 * q - 1) ** 8))); V.push([0, 1, 2].map((e) => a[e] + d[e] * q + (u[e] * Math.cos(a2) + w[e] * Math.sin(a2)) * R)); }
		for (let i = 0; i + 1 < rings; i++) for (let k = 0; k < around; k++) { const x = at + i * around + k, y = at + i * around + ((k + 1) % around); F.push([x, y, x + around], [y, y + around, x + around]); }
	};
	const sheet = (lead, trail, thick = 0.008) => {
		const at = V.length;
		for (const dy of [thick / 2, -thick / 2]) for (let i = 0; i < lead.length; i++) V.push([lead[i][0], lead[i][1] + dy, lead[i][2]], [trail[i][0], trail[i][1] + dy, trail[i][2]]);
		for (let l = 0; l < 2; l++) for (let i = 0; i + 1 < lead.length; i++) { const a = at + l * lead.length * 2 + i * 2; F.push([a, a + 1, a + 2], [a + 1, a + 3, a + 2]); }
	};
	const flip = (q) => [q[0], q[1], -q[2]];
	tubeTo([-0.16, 0.25, 0], [0.13, 0.27, 0], 0.085);
	tubeTo([0.09, 0.28, 0], [0.2, 0.36, 0], 0.035, 0.03);
	tubeTo([0.17, 0.36, 0], [0.26, 0.36, 0], 0.05);
	tubeTo([0.24, 0.36, 0], [0.32, 0.35, 0], 0.016, 0.005);
	sheet([[-0.14, 0.25, 0.03], [-0.38, 0.22, 0.06]], [[-0.14, 0.25, -0.03], [-0.38, 0.22, -0.06]]);
	for (const m of [(q) => q, flip]) {
		tubeTo(m([-0.03, 0.24, 0.04]), m([0.02, 0.19, 0.04]), 0.04, 0.03);
		tubeTo(m([0.02, 0.19, 0.04]), m([-0.035, 0.11, 0.04]), 0.028, 0.012);
		tubeTo(m([-0.035, 0.11, 0.04]), m([0, 0.02, 0.04]), 0.011, 0.011);
		tubeTo(m([-0.012, 0.012, 0.04]), m([0.065, 0.01, 0.04]), 0.011, 0.008);
		sheet([[0.08, 0.3, 0.05], [0.11, 0.3, 0.2], [0.14, 0.3, 0.38], [0.09, 0.3, 0.55], [0, 0.3, 0.7]].map(m), [[-0.1, 0.3, 0.05], [-0.09, 0.3, 0.2], [-0.07, 0.3, 0.38], [-0.05, 0.3, 0.55], [-0.03, 0.3, 0.7]].map(m));
	}
	return { vertices: V, faces: F };
}

module.exports = { birdMesh };
