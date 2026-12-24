# Hypotheses

Every entry is UNVERIFIED. Each gives the test that would settle it. All of them need the real server.

## The server honours the start number of a list

**24 December 2026. No confirmations.** The library loses the number (see the [facts](knowledge.md#the-library)), and since `f0c9ad8` `src/AdfToStorageFormat.ts` writes a plain `<ol>`. Before that it wrote `<ol start="N">` when it was given the number, which never happened. Against it: the person who asked Atlassian for this in [CONFSERVER-46419](https://jira.atlassian.com/browse/CONFSERVER-46419) wrote that the tag honours no attributes, and the request was closed as Won't Do in 2018.

**Test.** Save a page with `<ol start="4"><li>x</li></ol>` in storage format, through the source editor or REST. If the page shows 4, two changes are needed: pass the number on in `completePage` (`src/parsedPage.ts`), and write it in the `orderedList` case of `src/AdfToStorageFormat.ts`. If it shows 1, or the attribute is gone when the page is read back, keep the gap that the README describes.

## The server keeps tables and headings inside a list item

**24 December 2026. No confirmations.** Since `1f5d621` such blocks are written inside `<li>`. The simulated server accepts any storage format, and Atlassian's documentation says nothing about such blocks in a list item.

**Test.** Publish a note with a table and a heading in a list item. The page must show both in the item, and still do so after an edit in the Confluence editor.

## The code macro shows an error for a language that it does not know

**24 December 2026. No confirmations.** The converter passes on every language name except `mermaid`. The [documentation of the macro for 9.2](https://confluence.atlassian.com/conf92/code-block-macro-1477576170.html) lists display names, not the values to store, and does not say what an unknown one does. Three names that the corpus sends are not on the list in that form: `text` (10 blocks, listed as PlainText), `cpp` (2, listed as C++) and `gherkin` (1, not listed at all).

**Test.** Save a code macro with the language `nosuchlanguage`. Do the same with `text` and `cpp`. If a page shows an error in place of the code, pass on only the names that work.
