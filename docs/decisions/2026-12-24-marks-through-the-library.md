# Send what the library cannot read through it as marks in the text

## Decision

Links, images, code spans, maths, quotes and callouts travel through `@markdown-confluence/lib` as marks in the text (`src/sentinels.ts`). Tables, headings and rules inside list items travel as a code block with a language of its own. `src/parsedPage.ts` and `src/AdfToStorageFormat.ts` turn them into their final form.

`markdown-it` is a runtime dependency, pinned to the exact version that the library uses, so that `src/markdownBlocks.ts` sees the same blocks in a note as the library does.

## Context

The library is abandoned and written for Confluence Cloud. Its parser drops or damages text without an error: text after a table, tables and headings in lists, images, and bold text around links and code. On the corpus of 855 notes this lost content on many pages. The repository must not modify the library.

## Alternatives considered

- **Patch the library or keep a fork of it.** Each fault could be fixed where it is.
- **Replace the parser** and write storage format from our own reading of the Markdown.
- **More regular expressions before the library**, as the code had before.

## Reasoning

- A fork of the library means owning its Atlaskit dependencies as well.
- A new parser is what `md2conf` is. Writing a second one here would duplicate it.
- Regular expressions cannot tell code and quotes from other text. Reading the blocks with the library's own parser can.
- No Markdown rule touches the digits of a mark, so it survives formatting, tables and lists. The one exception is an address right before it, which takes in what follows. `ADDRESS_END` separates the two (`b6a8551`).

## Trade-offs accepted

- Two more steps on the way of every page, and one more pinned dependency.
- A mark that nothing decodes would show as hexadecimal digits on the page. `src/missingText.ts` and the tests in `tests/support/pipeline.ts` guard against that.
- `markdown-it` cannot be upgraded on its own.

## Supersedes

Nothing.
