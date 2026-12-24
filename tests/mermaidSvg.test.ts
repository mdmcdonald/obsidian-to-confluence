import { test } from "node:test";
import assert from "node:assert/strict";

import { replaceForeignObjects, sizeSvg, stripBackgroundStyles } from "../src/mermaidSvg";

/** What stands in an SVG in place of a label of Mermaid's with this HTML. */
function labelOf(html: string): string {
	const label = `<foreignObject x="10" y="10" width="20" height="20">${html}</foreignObject>`;
	return replaceForeignObjects(`<svg>${label}</svg>`).slice("<svg>".length, -"</svg>".length);
}
/** The lines of that label, as they are in the SVG. */
const linesOf = (html: string) => [...labelOf(html).matchAll(/>([^<]*)<\/(?:text|tspan)>/g)].map(([, line]) => line);

test("a label becomes a text in the middle of its box", () => {
	assert.match(
		labelOf(`<div xmlns="http://www.w3.org/1999/xhtml"><span>Solo</span></div>`),
		/^<text x="20" y="20" [^>]*>Solo<\/text>$/,
	);
	assert.equal(replaceForeignObjects("<svg><text>hi</text></svg>"), "<svg><text>hi</text></svg>");
});

test("a label of several lines gets one tspan for each", () => {
	assert.match(labelOf("Top<br/>Bottom"), /<tspan x="20" y="12">Top<\/tspan><tspan x="20" y="28">Bottom<\/tspan>/);
	assert.deepEqual(linesOf("a<br>b<br />c<BR/>d"), ["a", "b", "c", "d"]);
	assert.deepEqual(linesOf("<p>Line1</p><div>Line2</div>Line3"), ["Line1", "Line2", "Line3"]);
	assert.deepEqual(linesOf("<div></div>"), [""]);
});

test("the characters of a label are escaped once, however Mermaid wrote them", () => {
	assert.deepEqual(linesOf("R &amp; D"), ["R &amp; D"]);
	assert.deepEqual(linesOf("a &lt;b&gt; c<br>R &amp; D"), ["a &lt;b&gt; c", "R &amp; D"]);
	assert.deepEqual(linesOf("&amp;lt;"), ["&amp;lt;"], "the text is &lt;");
	assert.deepEqual(linesOf("&#39;q&#39; &#x27;r&#x27;"), ["'q' 'r'"]);
});

test("the background is taken out of a diagram's styles, and the rest stays", () => {
	assert.equal(
		stripBackgroundStyles('<svg style="max-width: 9px; background: white;">'),
		'<svg style="max-width: 9px">',
	);
});

test("an SVG gets its size in pixels on its own tag only", () => {
	const { svg, width, height } = sizeSvg(
		`<svg width="100%" style="max-width: 50px;" viewBox="0 0 50.5 20"><rect width="5" height="5"/></svg>`,
		2,
	);
	assert.deepEqual([width, height], [101, 40]);
	assert.match(svg, /<svg viewBox="0 0 50\.5 20" width="101" height="40"><rect width="5" height="5"\/>/);
	assert.equal(sizeSvg("<svg></svg>", 1).width, 800);
});

test("a no-break space is written as XML knows it, or the image would not load", () => {
	const { svg } = sizeSvg('<svg viewBox="0 0 1 1"><text>10&nbsp;kHz&nbsp;&amp;nbsp;</text></svg>', 1);
	assert.match(svg, /<text>10&#160;kHz&#160;&amp;nbsp;<\/text>/);
});
