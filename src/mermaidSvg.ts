/**
 * Pure string transforms for sanitising mermaid SVG before rasterisation.
 * Kept free of mermaid and obsidian, so that they can be unit-tested.
 */
import { decodeEntities } from "./plainText";

function escapeXmlText(text: string): string {
	return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/**
 * The lines of text in the HTML of a label: `Line1<br/>R &amp; D` gives ["Line1", "R & D"].
 * The entities are decoded, because escapeXmlText writes them again for XML.
 */
function extractLabelLines(inner: string): string[] {
	const withBreaks = inner
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<\/(?:div|p)>/gi, "\n")
		.replace(/<[^>]+>/g, "");
	const decoded = decodeEntities(withBreaks);
	const lines = decoded
		.split("\n")
		.map((l) => l.replace(/\s+/g, " ").trim())
		.filter((l) => l.length > 0);
	return lines.length > 0 ? lines : [""];
}

function getAttr(attrs: string, name: string): string | undefined {
	const m = attrs.match(new RegExp(`\\b${name}="([^"]*)"`));
	return m ? m[1] : undefined;
}

/**
 * Replace every <foreignObject> in the SVG with a native SVG <text> at the
 * same centre. An `<img>` refuses an SVG with a foreignObject in it, and mermaid
 * uses it for HTML labels in most non-flowchart diagram types (sequence, class,
 * state, ER, gantt, ...).
 *
 * This works on the text, because the attempt to pass the SVG through the DOM and
 * XMLSerializer (b1f8021) was reverted the same day (50775b6). The styling inside a label is
 * lost. Its text stays, with the line breaks and with entities such as &amp;.
 */
export function replaceForeignObjects(svg: string): string {
	return svg.replace(
		/<foreignObject\b([^>]*)>([\s\S]*?)<\/foreignObject>/gi,
		(_match, attrs: string, inner: string) => {
			const x = parseFloat(getAttr(attrs, "x") || "0");
			const y = parseFloat(getAttr(attrs, "y") || "0");
			const width = parseFloat(getAttr(attrs, "width") || "0");
			const height = parseFloat(getAttr(attrs, "height") || "0");
			const cx = x + width / 2;
			const cy = y + height / 2;

			// Split into visual lines honouring <br> and block boundaries, with
			// HTML entities decoded (so "&amp;" → "&", "<br/>" → a line break).
			const lines = extractLabelLines(inner);

			const baseAttrs = `text-anchor="middle" font-family="sans-serif" font-size="14"`;
			if (lines.length === 1) {
				return `<text x="${cx}" y="${cy}" dominant-baseline="central" ${baseAttrs}>${escapeXmlText(lines[0])}</text>`;
			}
			const lineHeight = 16;
			const startY = cy - (lineHeight * (lines.length - 1)) / 2;
			const tspans = lines
				.map((line, i) => `<tspan x="${cx}" y="${startY + i * lineHeight}">${escapeXmlText(line)}</tspan>`)
				.join("");
			return `<text ${baseAttrs}>${tspans}</text>`;
		},
	);
}

/**
 * Drop the `background:` that Mermaid puts into the style of an element. Some
 * renderers reject an SVG that has one.
 */
export function stripBackgroundStyles(svg: string): string {
	return svg.replace(/style="([^"]*)"/gi, (_m, style: string) => {
		const cleaned = style
			.split(";")
			.map((s) => s.trim())
			.filter((s) => s.length > 0 && !/^background\s*:/i.test(s))
			.join("; ");
		return `style="${cleaned}"`;
	});
}

/** An SVG that says how large it is, in pixels. */
export interface SizedSvg {
	svg: string;
	width: number;
	height: number;
}

/**
 * Give an SVG its size in pixels, `scale` times that of its view box. Mermaid gives it
 * in per cent, which means nothing to an image outside a page.
 */
export function sizeSvg(svg: string, scale: number): SizedSvg {
	const [, , boxWidth = 0, boxHeight = 0] = (/viewBox="([^"]+)"/.exec(svg)?.[1] ?? "").split(/[\s,]+/).map(Number);
	const isKnown = boxWidth > 0 && boxHeight > 0;
	const width = Math.ceil((isKnown ? boxWidth : 800) * scale);
	const height = Math.ceil((isKnown ? boxHeight : 600) * scale);
	const sized = svg.replace(/^<svg\b[^>]*/, (tag) => {
		const others = tag.replace(/\s(?:width|height|style)="[^"]*"/g, "");
		return `${others} width="${width}" height="${height}"`;
	});
	// Mermaid gives its SVG as HTML, and this is the one entity in it that XML does not know.
	const xml = sized.replaceAll("&nbsp;", "&#160;");
	return { svg: `<?xml version="1.0" encoding="UTF-8"?>\n${xml}`, width, height };
}
