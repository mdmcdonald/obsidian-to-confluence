# Facts

Each fact gives the date it was confirmed and where it shows. "The library" is `@markdown-confluence/lib` 5.5.2. "The main corpus" is the private set of 3,369 notes that the plugin is mainly for. It has almost no images.

## The library

- **2026-12-24** (`8a5b13f`) `mergeTextNodes` loses the node that follows two text nodes with equal marks. An image or a line break is lost that way, without an error. Nothing may split a text node before the library publishes it. A link that the plugin turns into text makes such neighbours too, so `joinTexts` in `src/parsedPage.ts` joins them first (`01a0197`).
- **2026-12-24** (`8a5b13f`) `Publisher.publish` converts notes itself. Whatever the plugin does after the conversion is skipped on that route, so `StructuredPublisher` takes its place.
- **2026-12-24** (`src/publishState.ts`) It removes every label that it is not given. Labels to keep must be read first and passed in. It reads the labels itself after it has written the page, so it is given the ones that were read before. Otherwise it would remove one that a person adds in between.
- **2026-12-24** `Publisher.publishFile` refuses a page that another account was the last to edit, and does not send a page whose converted form is the same as the one on the server.
- **2026-12-24** (`8a5b13f`) For an invalid property such as `connie-content-type`, `convertMDtoADF` returns an `Error` as the value of a property. It does not throw. The plugin takes the two properties that can do this out of the note first.
- **2026-12-24** `ensureAllFilesExistInConfluence` looks up or makes all pages of a batch at once, and one failure ends the batch. It also takes over any page below the parent page that has the right title, whoever it belongs to. A page with that title elsewhere in the space is an error. `src/StructuredPublisher.ts` therefore finds and makes the pages itself, and does not call this function.
- **2026-12-24** Its code mark excludes links, colours and all font styles, so bold text ends at a code span. It also replaces `[ ]` and `[x]` in the code of a list item. Code spans therefore go through it as marks.
- **2026-12-24** It parses each body cell of a table as Markdown of its own. In `|x|1)|` or `|x|+|`, without spaces and with another row below, the cell makes it loop for ever. `#`, `***` or three backticks without spaces lose their text. `protectCells` in `src/nestedBlocks.ts` puts an invisible character in front.
- **2026-12-24** (`1f5d621`) It drops a whole list item or quote that holds a table, a heading or a rule, without an error. Its table plugin sets `lineMax` to 1, so every line after a table becomes a paragraph of its own. `src/nestedBlocks.ts` and `src/quoteBlocks.ts` take such blocks out first.
- **2026-12-24** (`c217c05`) Its table plugin, `markdown-it-table`, also takes a header with fewer cells than the line under it. `markdown-it` itself does not. The two also differ in how they divide a row with backticks or a no-break space. `libraryTable` in `src/markdownBlocks.ts` therefore asks the plugin's own rule where a table starts, and does not imitate it.
- **2026-12-24** (`src/sentinels.ts`) It loops for ever on an image in a callout that has text or another image after it. Images therefore go through it as marks.
- **2026-12-24** It collects the images of a page before any plugin's `load` runs. An image that a processing plugin adds later is never uploaded.
- **2026-12-24** It reads the start of a numbered list from `order`, but `markdown-it` calls it `start`. Every list therefore starts at 1. In a larger set of 3,904 notes that affects 624 of 2,885 lists, in 41 notes.
- **2026-12-24** (`b6a8551`) It looks for addresses after it has read the formatting, so the one in `~~https://example.com/a~~` counts. An address goes on across `|`, `*`, private-use characters and most other signs, and ends at a control character. `ADDRESS_END` in `src/sentinels.ts` is one.
- **2026-12-24** (`package-lock.json`) Its parser is `markdown-it` 12.3.2. It does not declare that dependency and gets it through `@atlaskit/editor-common`. The dependency tree also holds versions 13.0.2, 14.1.0 and 14.4.0, so an `npm install` can move the library to another one unless `package.json` pins it.
- **2026-12-24** (`3ce1af0`) It sets no `alt` and no `__fileName` on an image, and no link whose address starts with `wikilinks:` reaches the converter. The converter does not look for them.
- **2026-12-24** (`89dbb25`) It brings in Atlassian's client for feature flags, which holds the addresses of Atlassian's services and is never set up. `esbuild.shared.mjs` puts an empty stand-in in its place.

## The main corpus

Measured on 24 December 2026 with the corpus check and a script over the properties.

- **2026-12-24** Two publishes take about 30 seconds and 0.8 GB on a Mac with 8 GB. Three side by side take about a minute. While the Mac was swapping, the same three took more than five.
- **2026-12-24** The results of a publish used to hold the converted form of every page, about half a gigabyte (`70a17f7`).
- **2026-12-24** Of the first headings, 2,390 repeat the title as it is, about 800 in another form, 40 have an identifier that the title does not have, and 129 say something else.
- **2026-12-24** Every value of `subject` is the id of another note. The vocabulary lists tags only, so it used to remove the labels made from `type` on 2,927 pages.
- **2026-12-24** Its exclusion list leaves out a folder of scripts, and 18 of its published notes have 37 links to them. Its content specification counts on the plugin to attach these. So an exclusion pattern stops a page, and not a file that a published note links to (`src/linkResolver.ts`).

## Obsidian

Read from the code of the desktop app, version 1.12.7. None of it is documented by Obsidian, so check it again after a major update.

- **2026-12-24** (`src/comments.ts`) The reading view and the editor find comments by different rules. In the reading view, a `%%` in the middle of a line needs its partner on the same line. A line that starts with `%%` and has no other `%` starts a block, which ends at the next `%%`, even in code, or else with the list item, the quote or the note. In the editor, every `%%` switches the comment on or off, also across blank lines.
- **2026-12-25** (`085c4f4`) A line that starts with `$$` and has no other `$$` opens a block of maths. It ends at the first line that ends in `$$`, and nothing in it is a list, a quote or code. What follows starts anew. Anywhere else, `$$...$$` stays within its paragraph. `mathsBlock` in `src/markdownBlocks.ts` is that rule, inside the parser that the library uses. The plugin differs in one point: a formula does not go on across the start of a code block.
- **2026-12-25** (`2df9c77`) The metadata cache gives the frontmatter of a note only when it is a list of names and values. `processFrontMatter` replaces any other block, such as `connie-publish:false` without the space, with an empty one, and the author's line is lost. The cache can also be older than the text that `cachedRead` returns, so a publish reads the properties from the text (`readToPublish` in `src/adaptors/obsidian.ts`). Its index ends the block at the first `---` after a line break, whatever follows, but `getFrontMatterInfo` wants nothing else on that line. A space after the dashes hid a `connie-publish: false` that way, so the plugin has its own reader, `frontmatterBlock` in `src/text.ts`. `processFrontMatter` does not find such a block either, and puts a second one above it. So `writeProperty` takes those spaces away first.
- **2026-12-26** (`2df9c77`) `getFrontMatterInfo` ends the block at the first line of three dashes, so two such lines in a row are an empty block, and the text below them belongs to the note. `processFrontMatter` replaces the whole block when it is no list of names and values, also when it is plain text between two rules. `writeProperty` reads the block first, and fails before anything is overwritten.
- **2026-12-26** (`582d032`) Obsidian writes every path in NFC, and with an ordinary space in place of U+00A0 and U+202F (`normalizePath`). A pattern or folder that someone types can have either, so it goes through `asInVault` in `src/paths.ts`.
- **2026-12-25** (`582d032`) `parseYaml` is the package `yaml`, version 2. It joins lines that belong to no key, and it reads a lone carriage return as part of a text. Version 1 differs, so the tests use version 2 as well.
- **2026-12-24** `vault.read` removes a byte order mark itself. `vault.process` and `processFrontMatter` do not, and then find no properties at the top (2026-12-26, `2df9c77`).
- **2026-12-24** (`2a67bd9`) `vault.cachedRead` answers from memory when it can. Awaiting such an answer does not let Obsidian draw or react, so a loop over all notes needs the pauses of `src/breather.ts`.
- **2026-12-24** (`1f51721`) The error of `parseYaml` has several lines: the message, the line of the note, and a pointer to the place in it.
- **2026-12-24** (`ac63996`) Its Mermaid returns SVG that was written as HTML, so it can hold `&nbsp;`, which an image read as XML does not know. `src/mermaidSvg.ts` replaces it.

## Data Center

- **2026-06-03** (`7df0c40`, `9e33df7`) The owner's server ignores `ancestors` when a page is created and when it is updated. `PUT /rest/api/content/{id}/move/append/{targetId}` is the only thing that nests pages there. The commits show that `ancestors` is ignored. That the move works was seen in the owner's publish after `9e33df7`, and is recorded only in the owner's notes.
- **2026-02-11** (`49760f1`) The owner's server answers 405 to a `PUT` on `/child/attachment`. `POST` creates an attachment, and `POST .../{attachmentId}/data` replaces one.
- **2026-05-29** (`5f4b111`) It also answers 405 to the archive endpoint. `DELETE /rest/api/content/{id}` moves a page to the trash.
- **2026-12-24** Atlassian documents only plain `<ol><li>` in storage format, and closed the request to honour the `start` attribute as Won't Do ([CONFSERVER-46419](https://jira.atlassian.com/browse/CONFSERVER-46419), [storage format](https://confluence.atlassian.com/doc/confluence-storage-format-790796544.html)).
- **2026-12-24** Confluence refuses a page whose title differs only in case from another in the space. The error in [CONFSERVER-28867](https://jira.atlassian.com/browse/CONFSERVER-28867) shows it; no documentation states it. That a lookup by title was case-sensitive was reported as a bug and fixed in 6.7.1 ([CONFSERVER-54813](https://jira.atlassian.com/browse/CONFSERVER-54813)). `titleKey` in `src/titleResolution.ts` therefore ignores case.
- **2026-12-24** Nothing in this repository has been tested on a real 9.2 server since the changes of December 2026. The tests use the simulated server in `tests/support/`.

## Tools

- **2026-12-24** With the `git` of macOS (2.50.1), `git grep -E` with `\b` matches nothing and reports no error. Plain `grep` works.
