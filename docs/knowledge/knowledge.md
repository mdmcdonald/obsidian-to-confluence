# Facts

Each fact gives the date it was confirmed and where it shows. "The library" is `@markdown-confluence/lib` 5.5.2. "The corpus" is a private set of 855 notes, almost without images, that is converted and published to a simulated Data Center.

## The library

- **2026-12-24** (`8a5b13f`) `mergeTextNodes` loses the node that follows two text nodes with equal marks. An image or a line break is lost that way, without an error. Nothing may split a text node before the library publishes it.
- **2026-12-24** (`8a5b13f`) `Publisher.publish` converts notes itself. Whatever `ObsidianAdaptor` does after the conversion is skipped on that route, so `StructuredPublisher` serves both settings of "Preserve folder structure".
- **2026-12-24** (`src/publishState.ts`) It removes every label that it is not given. Labels to keep must be read first and passed in.
- **2026-12-24** (`8a5b13f`) For an invalid `connie-content-type` or `connie-blog-post-date`, `convertMDtoADF` returns an `Error` as the value of a property. It does not throw.
- **2026-12-24** It checks `connie-blog-post-date` and then never uses it. No request contains the date of a blog post.
- **2026-12-24** `ensureAllFilesExistInConfluence` looks up or makes all pages of a batch at once, and one failure ends the batch. It also takes over any page below the parent page that has the right title, whoever it belongs to. A page with that title elsewhere in the space is an error. `src/StructuredPublisher.ts` therefore finds and makes the pages itself, and gives the library only pages that it has fetched.
- **2026-12-24** Its code mark excludes links, colours and all font styles, so bold text ends at a code span. It also replaces `[ ]` and `[x]` in the code of a list item. Code spans therefore go through it as marks.
- **2026-12-24** It parses each body cell of a table as Markdown of its own. In `|x|1)|` or `|x|+|`, without spaces and with another row below, the cell makes it loop for ever. `#`, `***` or three backticks without spaces lose their text. `protectCells` in `src/nestedBlocks.ts` puts an invisible character in front.
- **2026-12-24** (`1f5d621`) It drops a whole list item or quote that holds a table, a heading or a rule, without an error. Its table plugin sets `lineMax` to 1, so every line after a table becomes a paragraph of its own. `src/nestedBlocks.ts` and `src/quoteBlocks.ts` take such blocks out first.
- **2026-12-24** (`src/sentinels.ts`) It loops for ever on an image in a callout that has text or another image after it. Images therefore go through it as marks.
- **2026-12-24** It collects the images of a page before any plugin's `load` runs. An image that a processing plugin adds later is never uploaded.
- **2026-12-24** It reads the start of a numbered list from `order`, but `markdown-it` calls it `start`. Every list therefore starts at 1. In the corpus that affects 9 of 572 lists, in 6 notes. In the 3,904 notes of the whole folder that the corpus is part of, it affects 624 of 2,885 lists, in 41 notes.
- **2026-12-24** (`b6a8551`) It looks for addresses after it has read the formatting, so the one in `~~https://example.com/a~~` counts. An address goes on across `|`, `*`, private-use characters and most other signs, and ends at a control character. `ADDRESS_END` in `src/sentinels.ts` is one.
- **2026-12-24** (`package-lock.json`) Its parser is `markdown-it` 12.3.2. It does not declare that dependency and gets it through `@atlaskit/editor-common`. The dependency tree also holds versions 13.0.2, 14.1.0 and 14.4.0, so an `npm install` can move the library to another one unless `package.json` pins it.

## Obsidian

Read from the code of the desktop app, version 1.12.7. None of it is documented by Obsidian, so check it again after a major update.

- **2026-12-24** (`src/comments.ts`) The reading view and the editor find comments by different rules. In the reading view, a `%%` in the middle of a line needs its partner on the same line. A line that starts with `%%` and has no other `%` starts a block, which ends at the next `%%`, even in code, or else with the list item, the quote or the note. In the editor, every `%%` switches the comment on or off, also across blank lines.
- **2026-12-24** (`src/maths.ts`) A `$$` at the start of a line opens a block that can hold blank lines and ends at a line that ends in `$$`. In the middle of a line, `$$...$$` stays within its paragraph.
- **2026-12-24** `vault.read` removes a byte order mark itself.

## Data Center

- **2026-06-03** (`7df0c40`, `9e33df7`) The owner's server ignores `ancestors` when a page is created and when it is updated. `PUT /rest/api/content/{id}/move/append/{targetId}` is the only thing that nests pages there. The commits show that `ancestors` is ignored. That the move works was seen in the owner's publish after `9e33df7`, and is recorded only in the owner's notes.
- **2026-02-11** (`49760f1`) The owner's server answers 405 to a `PUT` on `/child/attachment`. `POST` creates an attachment, and `POST .../{attachmentId}/data` replaces one.
- **2026-05-29** (`5f4b111`) It also answers 405 to the archive endpoint. `DELETE /rest/api/content/{id}` moves a page to the trash.
- **2026-12-24** Atlassian documents only plain `<ol><li>` in storage format, and closed the request to honour the `start` attribute as Won't Do ([CONFSERVER-46419](https://jira.atlassian.com/browse/CONFSERVER-46419), [storage format](https://confluence.atlassian.com/doc/confluence-storage-format-790796544.html)).
- **2026-12-24** Confluence refuses a page whose title differs only in case from another in the space. The error in [CONFSERVER-28867](https://jira.atlassian.com/browse/CONFSERVER-28867) shows it; no documentation states it. That a lookup by title was case-sensitive was reported as a bug and fixed in 6.7.1 ([CONFSERVER-54813](https://jira.atlassian.com/browse/CONFSERVER-54813)). `titleKey` in `src/titleResolution.ts` therefore ignores case.
- **2026-12-24** Nothing in this repository has been tested on a real 9.2 server since the changes of December 2026. The tests use the simulated server in `tests/support/`.

## Tools

- **2026-12-24** With the `git` of macOS (2.50.1), `git grep -E` with `\b` matches nothing and reports no error. Plain `grep` works.
