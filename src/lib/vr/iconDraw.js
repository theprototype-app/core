// boot-diet-2111: THE DRAWING HALF OF vr/icons.js, without the icon list. The marker over an agent (agentPresence.js) is
// on every page's start and draws ONE icon; importing icons.js for it put the headset's whole list (iconData.js, ~6 KB gz)
// on every player's start. The list now comes with the VR panels. Keep this file free of imports.

/** @typedef {[string, Record<string, string>][]} IconNodes one icon's elements, as iconData.js lists them */

/** the agent marker's icon: the same elements as iconData's 'bot' (tests/unit/vrIconDraw.test.js) @type {IconNodes} */
export const BOT_ICON = [["path",{"d":"M12 8V4H8"}],["rect",{"width":"16","height":"12","x":"4","y":"8","rx":"2"}],["path",{"d":"M2 14h2"}],["path",{"d":"M20 14h2"}],["path",{"d":"M15 13v2"}],["path",{"d":"M9 13v2"}]];

/**
 * Draw one icon's elements on a 2D context in a 24-unit lucide box.
 * @param {CanvasRenderingContext2D} ctx @param {IconNodes | undefined} nodes
 */
export function drawIconNodes(ctx, nodes) {
	if (!nodes) return false;
	for (const [tag, a] of nodes) {
		const n = (/** @type {string} */ k) => Number(a[k] ?? 0);
		if (tag === 'path') {
			ctx.stroke(new Path2D(a.d));
			continue;
		}
		ctx.beginPath();
		if (tag === 'circle') ctx.arc(n('cx'), n('cy'), n('r'), 0, Math.PI * 2);
		else if (tag === 'ellipse') ctx.ellipse(n('cx'), n('cy'), n('rx'), n('ry'), 0, 0, Math.PI * 2);
		else if (tag === 'line') {
			ctx.moveTo(n('x1'), n('y1'));
			ctx.lineTo(n('x2'), n('y2'));
		} else if (tag === 'polyline' || tag === 'polygon') {
			const pts = String(a.points ?? '')
				.trim()
				.split(/[\s,]+/)
				.map(Number);
			for (let i = 0; i + 1 < pts.length; i += 2) (i ? ctx.lineTo : ctx.moveTo).call(ctx, pts[i], pts[i + 1]);
			if (tag === 'polygon') ctx.closePath();
		} else if (tag === 'rect') {
			const r = Math.min(n('rx') || n('ry'), n('width') / 2, n('height') / 2);
			if (r > 0 && ctx.roundRect) ctx.roundRect(n('x'), n('y'), n('width'), n('height'), r);
			else ctx.rect(n('x'), n('y'), n('width'), n('height'));
		}
		ctx.stroke();
	}
	return true;
}
