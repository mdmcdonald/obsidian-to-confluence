# Rules

Apply these by default. If you override one, say which and why.

## Do not guess about the owner's server

Model a doubt about the server in `tests/support/`, or give the owner a small test to run. Do not ship a change that rests on an assumption about it.

**High confidence. Last applied 24 December 2026.** The folder fixes of 3 June 2026 rested on a wrong diagnosis, removed the whole page tree and were reverted (`7a7aaa8`). In December the start number of lists was left alone for this reason ([hypothesis](hypotheses.md#the-server-honours-the-start-number-of-a-list)).

## Count what is not a word

When a change must not alter pages, compare images, line breaks, links, tables and headings as well as the words, in every publishing mode. A comparison of the words alone passes when an image is gone.

**High confidence. Last applied 24 December 2026.** `1f5d621` lost images and line breaks after a link, and published hexadecimal code when "Preserve folder structure" was off. The tests, a fuzz run and a comparison of 855 pages had all passed. `8a5b13f` fixed both.

## Pass a mark through the library instead of a new node

Hand the library plain text with the marks of `src/sentinels.ts`, and turn them into their final form in `src/parsedPage.ts` or `src/AdfToStorageFormat.ts`. Do not put two text nodes side by side before the library has published the page.

**High confidence. Last applied 24 December 2026.** See the [decision](../decisions/2026-12-24-marks-through-the-library.md).

## Look in the history before you delete code that seems unused

Read `git log -S` for the code and the commits around it. Quirks of the server look like dead code from here.

**High confidence. Last applied 24 December 2026.** The July 2026 audit proposed to remove the move route, which is the only thing that nests pages on the owner's server (`7df0c40`, `9e33df7`).
