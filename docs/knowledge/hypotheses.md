# Hypotheses

Every entry is UNVERIFIED. Each gives the test that would settle it. All of them need the real server.

## The server honours the start number of a list

**24 December 2026. No confirmations.** `src/AdfToStorageFormat.ts` already writes `<ol start="N">` when it is given the number, but the library loses the number first.

**Test.** Save a page with `<ol start="4"><li>x</li></ol>` in storage format, through the source editor or REST. If the page shows 4, pass the number on in `completePage` (`src/parsedPage.ts`). If it shows 1, or the attribute is gone when the page is read back, keep the gap that the README describes.

## The server keeps tables and headings inside a list item

**24 December 2026. No confirmations.** Since `1f5d621` such blocks are written inside `<li>`. The simulated server accepts any storage format.

**Test.** Publish a note with a table and a heading in a list item. The page must show both in the item, and still do so after an edit in the Confluence editor.

## The server treats titles that differ only in case as the same

**24 December 2026. No confirmations.** `src/publishIndex.ts` compares titles with regard to case, so "Radar" and "radar" both keep their plain title. If the server takes them for one title, the second page fails or is refused. No two titles in the corpus differ only in case.

**Test.** Create the pages "Title test" and "title test" in one space. If the second is refused, compare titles without regard to case in `resolveDuplicates`.

## The code macro shows an error for a language that it does not know

**24 December 2026. No confirmations.** The converter passes on every language name except `mermaid`. In the corpus, `gherkin` is the only name that Confluence may not know, in one block.

**Test.** Save a code macro with the language `nosuchlanguage`. If the page shows an error in place of the code, pass on only the names that the macro documents.
