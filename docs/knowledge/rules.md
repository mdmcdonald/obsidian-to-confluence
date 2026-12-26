# Rules

Apply these by default. If you override one, say which and why.

## Do not guess about the owner's server

Model a doubt about the server in `tests/support/`, or give the owner a small test to run. Do not ship a change that rests on an assumption about it. There is one exception: when the page is certain to be wrong without the change, use what the storage format documents, and record the assumption in [hypotheses.md](hypotheses.md) with a test.

**High confidence. Last applied 24 December 2026.** The folder fixes of 3 June 2026 rested on a wrong diagnosis, flattened the whole page tree and were reverted (`7a7aaa8`). In December the start number of lists was left alone for this reason ([hypothesis](hypotheses.md#the-server-honours-the-start-number-of-a-list)). Tables in list items are the exception: the library dropped the whole item, so `1f5d621` writes them, and their [hypothesis](hypotheses.md#the-server-keeps-tables-and-headings-inside-a-list-item) is open.

## Count what is not a word

When a change must not alter pages, compare images, line breaks, links, tables and headings as well as the words, with every setting that changes pages. A comparison of the words alone passes when an image is gone.

**High confidence. Last applied 24 December 2026.** `1f5d621` lost images and line breaks after a link, and published hexadecimal code when "Preserve folder structure" was off. The tests, a fuzz run and a comparison of 855 pages had all passed. `8a5b13f` fixed both.

## Pass a mark through the library instead of a new node

Hand the library plain text with the marks of `src/sentinels.ts`, and turn them into their final form in `src/parsedPage.ts` or `src/AdfToStorageFormat.ts`. Do not put two text nodes side by side before the library has published the page. End an address with `ADDRESS_END` before a mark that touches it, because an address takes in what follows.

**High confidence. Last applied 24 December 2026.** See the [decision](../decisions/2026-12-24-marks-through-the-library.md). Marks next to an address got into the link until `b6a8551`.

## Ask the original, do not imitate it

When the plugin has to know how the library, YAML or Obsidian reads something, run their own code: the rule for tables of `markdown-it-table`, `parseYaml`, or a rule inside the block parser. A pattern of our own agrees in the cases that come to mind and differs in the others. Where only Obsidian's app has the code, read it there, and write down in the [facts](knowledge.md) what it does.

**High confidence. Last applied 26 December 2026.** Three imitations failed in one review, each with text lost or hidden text published: tables with a short header (`c217c05`), exclusion lists in YAML (`511f575`, `582d032`), and where a formula ends (`085c4f4`).

## Look in the history before you delete code that seems unused

Read `git log -S` for the code and the commits around it. Quirks of the server look like dead code from here.

**High confidence. Last applied 24 December 2026.** The July 2026 audit proposed to remove the move route, which is the only thing that nests pages on the owner's server (`7df0c40`, `9e33df7`).
