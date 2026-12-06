// moment-capture-controls — THE LOGO IN A MOMENT'S FILE: the game export badge's mark (export/badgeLogo.js,
// the same artwork MadeWithBadge draws), bottom-right, drawn into each frame before it is encoded.
// 'small' = the mark in a round pill (the default), 'big' = the mark and the scene's share link name
// (momentCore.momentLogoLabel; the address people can type when the scene has none).
// Where it goes is momentCore.momentLogoLayout (pure, unit-tested); this half only paints. Loaded LAZILY
// by momentExport.js, and only when there is a logo to draw.
import {
	BADGE_LOGO_BOX,
	BADGE_LOGO_ACCENT,
	BADGE_LOGO_BODY,
	BADGE_LOGO_LEG,
	BADGE_LOGO_TRIANGLE
} from '../export/badgeLogo.js';
import { momentLogoLayout, MOMENT_LOGO_LABEL } from './momentCore.js';

const FONT = (/** @type {number} */ px) =>
	`600 ${px}px system-ui, -apple-system, "Segoe UI", sans-serif`;

/**
 * A painter for one output size: call it with the frame's 2D context after the frame is drawn.
 * @param {number} w @param {number} h @param {string} mode 'small' | 'big' @param {string} [label] the Big label's words
 * @returns {null | ((ctx: CanvasRenderingContext2D) => void)}
 */
export function momentLogoStamp(w, h, mode, label = MOMENT_LOGO_LABEL) {
	const probe = document.createElement('canvas').getContext('2d');
	const layout = momentLogoLayout(
		w,
		h,
		mode,
		(px) => {
			if (!probe) return px * 0.6 * [...label].length;
			probe.font = FONT(px);
			return probe.measureText(label).width;
		},
		label
	);
	if (!layout) return null;
	const body = new Path2D(BADGE_LOGO_BODY);
	const leg = new Path2D(BADGE_LOGO_LEG);
	const triangle = new Path2D(BADGE_LOGO_TRIANGLE);
	const { pill, mark, text } = layout;
	return (ctx) => {
		ctx.save();
		// the pill: dark and mostly opaque, so the mark reads on any game (and survives a GIF's palette)
		ctx.fillStyle = 'rgba(18, 18, 22, 0.72)';
		ctx.beginPath();
		ctx.roundRect(pill.x, pill.y, pill.w, pill.h, pill.r);
		ctx.fill();
		ctx.translate(mark.x, mark.y);
		ctx.scale(mark.size / BADGE_LOGO_BOX, mark.size / BADGE_LOGO_BOX);
		ctx.fillStyle = '#ffffff';
		ctx.fill(body);
		ctx.fillStyle = BADGE_LOGO_ACCENT;
		ctx.fill(leg);
		ctx.fill(triangle);
		ctx.restore();
		if (text) {
			ctx.save();
			ctx.font = FONT(text.font);
			ctx.textBaseline = 'middle';
			ctx.fillStyle = '#ffffff';
			ctx.fillText(label, text.x, text.y + 1, text.max);
			ctx.restore();
		}
	};
}
