# Changelog

## Unreleased

## [6.0.0](https://github.com/mdmcdonald/obsidian-to-confluence/releases/tag/6.0.0) (2026-12-28)

### After you update

* **If you signed in with a username and password**, make a Personal Access Token in your Confluence
  profile and enter it in the settings. The plugin removes the stored password the next time it
  saves its settings.
* **Look through the settings.** There are 18 rows instead of 44. Your choices are carried over, but
  some mean something else now, as described below.
* **Run "Check Confluence links and titles"** before you publish.
* **The first publish writes every page once more**, because the pages themselves change. After that,
  unchanged notes really are skipped.

### Settings

* Settings that only had one sensible value are gone. The plugin always works as it did by default:
  * Titles that several notes share get a short code, and unchanged notes are skipped.
  * Mermaid diagrams are drawn at twice their size.
  * A failed request is sent again up to 3 times, and an answer may take a minute.
  * There is no pause between batches, and no limit on the labels of a page.
  * The report of the check is `_confluence-check.md`.
* Every folder is a page. If "Preserve folder structure" was off, the next publish makes a page for
  every folder and moves the notes below it. "Publish the root landing note into the parent page" is
  turned off then, because it had no effect before.
* A page that you made by hand keeps its text when a folder without a landing note has its title.
  The notes of the folder go below it, and the results say so. Before, its text was replaced by a
  page tree.
* The page of a folder has the title of its landing note, if it has one, or the name of the folder
  when that title would only be the file name. Before, that was a choice, and the default was the
  name of the folder. The setting that gave folders another title is gone:
  put a README or index note in the folder, with the title you want. If the folder has no such note,
  its old page stays behind, empty: delete it in Confluence.
* The setting for a list of child pages on folder pages is gone. A folder without a landing note has
  a page tree, as before.
* "Remove a first heading that repeats the title" is a switch. The heading goes when it says no more
  than the title, whatever the case, an emoji in front, or a colon or dash between words. One with
  an identifier that the title does not have stays, and so does one with a link or an image in it.
  The choice "Always" is gone, because it also removed other headings.
* "Attach linked files" is a switch that takes the place of three settings. It applies to every
  linked file that is not a note, also when an exclusion pattern matches the file. A vault that
  linked to the files at another address shows only the text of these links.
* "Max pages to remove per publish" is only shown when pages of deleted notes go to the trash.
* A new vault takes titles from the `title` property, or else the first heading or the file name, and
  leaves out a first heading that repeats the title.
* "Clear the cache of Mermaid diagrams" and "Forget what has been published to Confluence" are
  commands. They were buttons in the settings.
* Refuse a number that is not valid, and say which value is in force. Before, a half-typed
  number was saved.

### Properties of a note

* "Properties in the metadata panel" is a list. It can show any property, under any name, and list
  the notes that name this one in a property of theirs. It starts with the properties that the panel
  had, or empty if "Metadata panel" was off.
* Every value in the panel can be a link: a `[[wikilink]]`, a web address, or the file name or `id`
  of another published note. So `subject` links to the page on that subject, if there is one.
* Without `[[ ]]`, a value has to name exactly one published note. Properties such as `parent` and
  `related` also accepted `Note#Heading`, `Note|text` and a name that several notes share. These are
  text now, so put the brackets around them.
* The panel only removes hyphens from ids such as `topic:machine-learning` and from terms such as
  `in-progress`. Before, `REQ-012` was shown as "REQ 012", and the start of a value such as
  `Radar: an overview` was left out.
* "Properties used as labels" is a list too, with any properties and the text in front of their
  labels. It takes the place of eight switches and a field with JSON.
* The vocabulary file limits the labels from `tags` only. Before, a vocabulary without the types of
  notes removed all labels made from `type` without a word. If you get labels that you do not want,
  take their property out of the list.
* A note with several values under `type` gets a label for each. Before, they were joined into one,
  such as `concept-hub`. A note with both `type` and `document_type` gets labels from both.
* A label that a person added in Confluence stays theirs when the note gives it as well. Before, it
  went as soon as the note no longer gave it. It still does when the plugin has no record of the
  page, for example after "Forget what has been published to Confluence".
* Ignore an empty item in a list. It became the label `null`, and was shown as "null" in the panel.
* Read the vocabulary file with Obsidian's own YAML parser. Before, the terms of a list in square
  brackets were lost when it went on over several lines. A file that is missing, is not valid YAML or
  lists no terms is reported, and labels are then not filtered.

### Removed

* Signing in with a username and password.
* The command "Update Confluence Page Settings" and its window. Edit the properties of the note in
  Obsidian instead. They work as before.
* Blog posts. A note with `connie-content-type: blogpost` is reported and not published, and links
  to it become text. To publish it as a page, remove `connie-content-type` and `connie-page-id` from
  it. Its blog post stays in Confluence, also in "trash" mode. `connie-blog-post-date` has no effect
  any more.
* `adf` code blocks, which put Confluence Cloud's page format into a page. They are shown as code.
* Atlassian's client for feature flags. It was never set up and never connected to anything, but the
  plugin file held the addresses of Atlassian's services.

### New since 5.8.0

* Folder pages: the folder hierarchy becomes nested pages, with the README or index note as the title
  and text of its folder's page. The top one can be written into the parent page.
* Titles from the `title` property, the first heading or the file name, and a short code for notes
  that share a title.
* Exclusion patterns, typed into the settings or kept in a file in the vault.
* Links: `[[wikilinks]]`, links to headings and to folders, and links to other files, which can
  be attached to the page.
* "Check Confluence links and titles", which reports problems without publishing.
* Skip unchanged notes, publish in batches, and send a request again after a rate limit or a
  gateway error.
* List, or move to the trash, the pages of deleted notes, up to a limit.
* A metadata panel and labels from any property of a note, and a vocabulary for tags. Labels that
  people add in Confluence are kept.
* Highlights, callouts as Confluence macros, LaTeX as Appfire macros or as code, and simple
  inline HTML. Obsidian comments are left out.
* A status bar item, and a button that tests the connection.

### Pages of deleted notes

* In "trash" mode, no longer trash:
  * folder pages that have no landing note, including the ones the same publish created;
  * a folder's page when its landing note is deleted but the folder is still published;
  * the configured parent page, when the root landing note is deleted, renamed or excluded;
  * the page of a moved note whose publish failed, which Obsidian has not indexed yet, or whose
    properties are not valid YAML;
  * the page of a note that is moved before a publish, and once more while it runs, or that has a
    slip in its properties when it is moved;
  * the page of a deleted note, when a folder with the same title has taken it over.
* When you delete a note and give its name to another one, treat the page of the first as that
  of a deleted note. Before, it stayed in Confluence and nothing mentioned it.
* Stop tracking a page that is already missing from Confluence, instead of failing to trash
  it or reporting it on every publish.
* Keep track of a page that is made or written while its note is moved or deleted, and of a new page
  that Confluence did not take in full. Before, it stayed in Confluence and nothing mentioned it, and its
  labels counted as labels that people had added.
* When a landing note is deleted or left out, its text goes from the page of its folder, even if a
  publish before that failed or the note had a slip in its properties. The text could stay there for
  good. The parent page is an exception (see the known limitations), and the results say so.
* Try again to trash the page of a landing note after Confluence refused or the limit stopped it, and go
  on reporting it, as with any other note. Before, that happened only when a note of its folder was published.
* Say in the results when the removal limit stopped a clean-up, and which setting raises it.
* Work out which notes to publish from the current exclusion list, not the one read by the
  previous publish.
* Let a new note take over the page of a deleted note with the same title.

### Which notes are published

* Stop writing `connie-publish: true` into every published note. It turned each note into a
  permanent opt-in, so an exclusion pattern added later, or a narrower "Folder to publish",
  had no effect on it. Notes that already carry the key keep it, because it cannot be told
  apart from your own: "Check Confluence links and titles" lists the ones a pattern would
  otherwise exclude.
* A note that is outside "Folder to publish" and has no `connie-publish: true` is no longer
  published. Its page is left alone, not reported or trashed.
* Publish nothing when the exclusion list file is missing or cannot be read, or when a line in it or
  in **Exclusion patterns** is not one pattern. Before, the notes that it should have left out were
  published without a word. Examples are `[z-a]*`, `drafts/, old/`, `drafts/** old/**`, `"drafts/`
  without its second quote, `drafts\`, and `- drafts/` in a file that is not YAML. In a note, so are
  `* drafts/`, a link such as `[[drafts]]`, a pattern in backticks, and a list between the lines of dashes
  at its top.
* The same goes for a YAML exclusion list that is not valid YAML, or that breaks off, as at `-drafts/`
  without the space. The list is read with Obsidian's own YAML parser now. Put a pattern in quotes when
  it starts with a sign such as `[`, `@`, `%`, `&`, `|` or a backtick, and always when the list itself is in
  square brackets.
* A `#` in a quoted pattern of the list file, such as `"Team #1/"`, is read as part of the pattern. So is
  a doubled apostrophe in a YAML list.
* Accents and no-break spaces in a pattern and in "Folder to publish" match, however they were typed or
  copied.
* Two lines of dashes at the top with nothing between them are an empty block, as in Obsidian. The text
  below them, down to the next line of dashes, was missing from the page until the second publish.
* Keep a note published when its page was deleted in Confluence. Before, it was set to
  `connie-publish: false`. The page is created again.
* Leave a note out when its `connie-publish: false` is added while a publish runs, also when there is a
  slip in its properties, and also when it is the landing note of a folder. Its text was published. The
  choice and the other properties are read from the very text that is published, because Obsidian can
  still give older ones just after a change.
* Leave a note out as well when its `connie-publish: false` is in a block that starts with dashes and a
  space. Obsidian does not take that for properties, and the text below the block was published. When the
  plugin writes the page number into such a block of properties, it takes the space away. Before, the
  number went into a second block above, and from the next publish on the page had no labels and showed
  the author's properties as text. The plugin does not mend such a note: move your properties up into the
  first block, or a `connie-publish: false` among them does nothing. The same went wrong in a note with a
  byte order mark, which some Windows programs write.
* When a line in such a block starts with `#`, the plugin writes nothing into the note and reports it. The
  line can be a heading, and Obsidian would remove it as a comment.
* Hold a note back, and report it, when the block at its top is not a list of names and values, as with
  `connie-publish:false` without the space. The note was published, and the block was replaced by the page
  number.
* Leave a note out when its `connie-publish` is the text `"false"`, or `no` or `off`. Before, only
  `false` did that, and nothing said that the note was published.
* Exclusion patterns: `drafts/` now matches at any depth, `/drafts` matches only at the top
  of the publish folder, and `./` at the start is ignored. Check a list that relies on
  `drafts/` matching only at the top, because more notes may now be excluded.
* Never publish Excalidraw drawings. The old check could not match a `.excalidraw.md` file.
  Pages already made from drawings are treated like those of a deleted note.
* Say why, when a note published on its own is held back.
* Report the notes that Obsidian has not indexed yet. "Publish All" left them out without a word, and
  so did "Check Confluence links and titles".
* Report a note that cannot be read when it would have been published, wherever it is. Do not
  report one that an exclusion pattern matches, such as a template.
* Say on one line what is wrong with the properties of a note. The text around the mistake broke
  the list in the report.
* "Enable publishing" now works on a note that an exclusion pattern matches.
* "Enable publishing" and "Disable publishing" follow the exclusion list file as soon as it changes.
  Before, they went by the old patterns until a setting was changed or Obsidian started again.
* Keep comments typed into the exclusion pattern box.

### Titles, links and republishing

* Skip notes that have not changed. Before, a published note was sent again on every run,
  because publishing changed its frontmatter. Reordering frontmatter keys no longer counts
  as a change either.
* Publish a note again when its parent page, or a setting that affects its page, changes.
  The notes of a retitled folder now move with it, instead of being split between the old
  page and the new one.
* Publish a note again when its last publish failed, when you change its `connie-page-id`, or
  when an image on it has changed.
* Publish a note again when you edit it while a publish runs and then change it back. Its page
  kept the text in between. A note that is published after all, because its folder page is made
  again, does not count as unchanged.
* Send a relative link such as `../index.md` to the file it names. It could end up at any
  other page called "index".
* When several published notes share a link's file name and Obsidian's own choice is not
  published, show plain text and report it. Before, the link went to whichever came first.
* Show plain text and report it when a relative link leads nowhere. Before, it became a
  link to `#`.
* Treat `[[file.pdf]]` like a Markdown link to that file.
* Two notes with the same `connie-title` are both published, each with a suffix. Before, one
  of them failed.
* Do not add a suffix to the title that a landing note gives its folder when an ordinary note has the
  same one, or to that of a root README that is written into the parent page. A folder whose landing
  note has no title of its own still gives way to a note with its name.
* Treat titles that differ only in case, such as "Radar" and "radar", as the same. So does
  Confluence, which refused the second page.
* Shorten a folder title that would exceed 255 characters once it is made unique.
* Take titles from headings in notes with Windows line endings, and ignore `#` lines inside
  code blocks and comments. A title taken from a heading no longer shows its formatting, links
  and comments as they are written, such as `` `npm` install ``. It keeps a sign that is part of
  the text, as in `$HOME`, `+1` or `~/.zshrc`.
* Merge "First header page name" into "Page title source". An existing choice is carried over.

### Pages, folders and labels

* One page that cannot be published no longer fails the rest of its batch. This applies to
  a page deleted in Confluence (it is made again), a title that is taken, a page that Confluence
  refuses to make, a note that cannot be read or whose properties are not valid YAML (it is
  reported and left alone), a note that the page id cannot be written into, and a property with a value that Confluence cannot use, such as `connie-content-type: wiki`.
* A note never takes over another note's page:
  * a new note under the old name of a renamed one gets a page of its own;
  * a copied note that still has the original's `connie-page-id` is refused, with advice;
  * a note no longer replaces the page of a note that is held back, such as one with
    invalid properties.
* Refuse a `connie-page-id` that leads to the parent page, to a page above it, or to a page with
  another title that is outside the parent page and was not published from the vault.
* A page that someone else was the last to edit is left as it is: it is not moved, gets no
  attachments, and its id is not written into the note. This also applies to the pages of folders
  and of notes that have not changed.
* When the Confluence address changes, find or make the pages there. Page ids from the old
  server are ignored, also in notes that have moved, so unrelated pages are not overwritten or
  trashed. When only the address is new and the pages are the same, pages that someone has moved
  are found again by their number and title. What was published at one address does not count at
  another: a landing note is written there along with the first note of its folder, and a note that
  fails there is still up to date at the old one.
* Rename notes freely between two publishes: when a note takes over the title that another one
  has given up, the other is published first. The same applies to a README that gets another
  name while its folder keeps the title. Notes that swap titles are reported.
* When a landing note is moved or deleted during a publish, the other notes of its folder are published
  all the same. They failed, with a message about two pages with the same title.
* When a landing note cannot be read or converted, its folder keeps its page, its title and its
  text, and the notes below it are published. When a folder has two such notes, the second one does not
  take the place of the first meanwhile.
* When the page of a folder is deleted in Confluence, or the folder gets another landing note, the
  pages of the unchanged notes in it and in the folders below it move to the new page. They also move when
  the landing note goes to another folder after it was left out.
* When the page of a note that is not published now has the title that another note needs, say what
  helps: to mend that note, or to give its page up.
* Write each folder page and the parent page once per publish, not once per batch, and count
  each note once in the results. Publishing one note leaves its folder's landing page alone.
* When the note at the top of the publish folder cannot be read, such as a README with a slip in its
  properties, the page tree still starts there. It could start at a folder below, whose README then
  replaced the text of the parent page. The same applies to a note outside the folder that has
  `connie-publish: true`. That note is reported as well.
* Root landing page: use a note that has the name of the publish folder also when it is the only
  note.
* Root landing page: fill an empty parent page that someone else made. Do not overwrite
  a parent page that someone has edited since the last publish. Say so when there is no
  landing note where the page tree starts.
* A mention such as `[Ann](mention:key)` works on the parent page too. It was a dead link there.
* Report files that could not be attached and pages that could not be moved, and try them
  again on the next publish. Do the same for the page of a folder, also when its landing note has
  not changed.
* Leave a page where it is when its note has `connie-dont-change-parent-page: true`, unless
  it sits directly under the parent page, where new pages start.
* Do not write a page when its labels cannot be read, because labels people added would be lost.
  Keep a label that someone adds while the page is written.
  Remove a label the plugin added even if the note has moved since.
* Disabling the plugin stops a publish after the current batch.
* Stop at once, with one message, when the parent page or the account cannot be read.
* Accept stray slashes and backslashes in the folder and file settings.

Known limitations:

* The page of a folder without a landing note is not tracked. When such a folder is renamed or
  emptied, its old page stays in Confluence. If a note later needs that title, the note is
  reported until you delete or rename the page.
* When a note that has a page is written into the parent page from then on, its former page stays in
  Confluence. That is so when you turn "Publish the root landing note into the parent page" on, and when
  the page tree starts at another folder because the notes above it are gone.
* When the note in the parent page is deleted or left out, or you turn that setting off, its text stays
  there. The results say so once. Take it off in Confluence.
* While a note cannot be read, its title does not count when titles are made unique. Another note or
  folder with that title can fail or be called something else until the note is mended.
* A note that the plugin may read but not write to does not get the id of its page, which is
  reported. When its title changes, it gets another page, and the first one counts as that of a
  deleted note.

### What a page looks like

* Keep content that used to disappear without a word:
  * a quote or callout with a table, code, a heading or a rule in it;
  * a list item with a table, a heading or a rule in it;
  * the paragraph of a second image, when the first one had text next to it;
  * the text of a footnote that is a single word.
* Report text that is still missing from a page in the results and in the dry run.
* A callout with an image in it no longer stops Obsidian from responding.
* Read the text after a table like any other text. Before, every line of it became its own
  paragraph, and lists and bold text that went on in the next line were broken up.
* Do not publish HTML comments (`<!-- ... -->`). Obsidian does not show them either.
* Leave out the comments that Obsidian leaves out: also one with half a code block in it, and one
  that never ends. A `%%` without a partner at the start of a line hides the rest of its list
  item, quote or note, and is reported. A `%%` in code or maths is text.
* Callouts: use the closest Confluence macro for every Obsidian type, so that `danger` is a
  warning and `success` is a tip. Show a link in a callout's title as a link.
* Keep a quote or callout in its list item, also when the list marker has a line of its own or a tab
  after it.
* Tabs in a quote in a numbered list keep their width. A nested list in such a quote lost a level, and
  a quote in it took the whole list item off the page.
* Images: follow a width such as `![[a.png|300]]`, and keep an image inside its paragraph,
  list item or table cell. An image that is also a link is published without the link. Show an
  image that has something after its name, such as `![a](a.png#center)`.
* Links: keep bold and other formatting around them, link to headings by their text or by
  a GitHub-style slug, and show the plain text of a label with code or formatting in it.
  Links and images with the address on another line, `[text][name]`, work for notes and files too.
* Read `#Heading` and `#^block` alike in `[[Page#Heading]]` and `[text](Page.md#Heading)`. A link to a
  block leads to its page, and is reported. A wikilink to a heading that ends in `#`, such as
  `[[Languages#C#]]`, leads to that heading. In `[text](address)`, a `#` that belongs to the name
  of a file or heading is written `%23`.
* Bold, italic and struck-through text goes on after a piece of code, as in
  ``**see `x` now**``. It ended at the code.
* Leave code in a list as it is. A `[ ]` or `[x]` in it became 🔲 or ✅.
* Report a link to a heading that does not exist, an image that is not in the vault, and an
  embedded note, which is published as a link.
* Show a link as text, and report it, when its address does not work in Confluence, such as
  `obsidian://` or `file://`. Before, it became a link to `#`. A network path such as
  `//server/share` is text too.
* Keep the image, line break, web address or mention that follows such a link in its paragraph.
* Accept every form of a link's title, such as `[a](b.md (title))`.
* Publish a note in which some lines end in a carriage return alone. With code in it, it failed.
* Publish a note that has an image without an address, `![]()`, and report the image. Before, the
  whole note failed.
* Show a file name such as `README.md` as text. It became a link to a website in Moldova.
* Maths: leave amounts of money such as `$5k-$10k`, signs such as `$, $$ or $$$`, and addresses
  with a dollar sign alone. Handle maths in lists, quotes and tables, and `\$` in a formula.
* Read a formula between two `$$` as Obsidian does. One that starts at the start of a line goes on to
  the next `$$` at the end of a line, and nothing in it is a list, a quote or indented code. Nor is
  anything in one that starts within a line of text and ends with a `$$` at the start of a line or
  directly after the formula, as in `x$$`. Only a formula whose two `$$` stand alone on their lines can have
  a blank line in it. Any other stays in its paragraph, table cell or callout title, so the price `$$` in
  two list items or two rows is a price. Before, what was between them became a formula, with the hidden
  comments in it.
* What follows such a formula starts anew, as in Obsidian: a line of dashes is a rule, text with dashes
  under it is a heading, and a list can start with any number. The formula became a part of the heading,
  and `2. ...` became text, with a hidden comment below it shown as code.
* Table cells: show `> 3`, `2. Test`, `- none` and `# 1` as written, and `\|` in code and maths
  as `|`. A cell with nothing but `1)` stopped Obsidian from responding.
* Keep the first letter of a table row that does not start with a `|`.
* A table whose header has fewer cells than the line under it no longer stops Obsidian from
  responding when a list with an empty item comes after it.
* End such a table at the first line that is something else, such as a callout, a list item or a line of
  dashes, also when there is a `|` in that line.
* Keep a list item that starts with a table without a `|` at the start of its lines, when a heading or
  a rule follows in it.
* A table that starts in a list item and whose other lines are not indented is shown as text, and
  not reported as missing.
* Highlights and tags such as `<sub>` work around links, and only in pairs. A tag without
  a partner is shown as text, because Confluence refuses a page with one. So are escaped ones,
  such as `\<b>` and `\==`.
* Leave out control characters, which made Confluence refuse the whole page.

### Diagrams

* Show the source of a Mermaid diagram that cannot be drawn, and report it. Before, the page
  had an invisible image and the publish counted as a success.
* Leave Obsidian's own Mermaid previews as they were. After a publish, they had another font
  and layout until Obsidian was restarted.
* Draw sequence, pie, Gantt and entity relationship diagrams that have a no-break space in them.
* Draw every diagram again once, because the cache could still hold images from an older
  version of the plugin.

### Results and checks

* Results: show every page that has a problem. List the published pages, instead of a table that
  counted every page as updated. Do not say that there was nothing to publish when all notes
  were unchanged. Give a folder page that failed the name of its folder.
* "Check Confluence links and titles": treat the root landing note as the text of the parent page
  when the setting for that is on, as a publish does. Before, the check reported links to it and
  gave it a code in its title.
* Obsidian can be used while "Check Confluence links and titles" runs, and while a publish looks for
  the notes that have changed. In a large vault, it stood still for that long.
* "Check Confluence links and titles": report notes that cannot be converted, name the note
  that would replace the text of the parent page, and use the words of the settings.

### Connection and errors

* Say what Confluence answered, such as "HTTP 403: You may not edit this page", instead of
  raw JSON or a whole HTML page. Say so when a login page or a proxy answered instead.
* Wait as long as Confluence asks for after a rate limit, up to one minute. Before, the
  wait was never longer than the plugin's own, so the retries were used up too early.
* When an image that is already on the page has changed, apply the timeout and the retries
  to its upload, find it on pages with more than 200 attachments, and report the real reason
  when that fails.
* When a retry fails after an attempt that got no answer, say that the first one may have
  been carried out.
* "Test connection" checks the settings as a publish does, and no longer reports success
  when Confluence treats the connection as anonymous.

### Python publisher relocation

* Move the Data Center-native Python application, specification and test suite to the
  standalone [`md2conf` tool](https://github.com/mdmcdonald/theunderclass/tree/main/tools/md2conf).
  This repository continues to host the legacy Obsidian plugin.

### Data Center 9.2 audit and hardening

* Declare Confluence Data Center 9.2 LTS as the compatibility baseline.
* Validate the sign-in for Data Center, without the library's Cloud checks.
* Convert both page creation and update payloads to storage format and fail closed when
  local conversion fails.
* Use documented Data Center trash behavior; remove the unsupported page-archive path.
* Correct storage output for mentions and CDATA terminators.
* Preserve context paths, use segment-aware publishing scope, and retain relative link
  paths during resolution.
* Add regression tests and test-source type checking, restore ESLint 9 and Prettier
  quality gates, and remove duplicate result models and build-only runtime dependencies.

## [5.8.0] (2026-01-22)

### Features

* Add support for Confluence Data Center (PAT & Basic Auth)

## [5.5.2](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v5.5.1...obsidian-confluence-v5.5.2) (2023-09-24)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 5.5.1 to 5.5.2
    * @markdown-confluence/mermaid-electron-renderer bumped from 5.5.1 to 5.5.2

## [5.5.1](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v5.5.0...obsidian-confluence-v5.5.1) (2023-09-24)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 5.5.0 to 5.5.1
    * @markdown-confluence/mermaid-electron-renderer bumped from 5.5.0 to 5.5.1

## [5.5.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v5.4.0...obsidian-confluence-v5.5.0) (2023-06-29)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 5.4.0 to 5.5.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 5.4.0 to 5.5.0

## [5.4.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v5.3.0...obsidian-confluence-v5.4.0) (2023-05-12)


### Features

* Handle 404 when pageId included in YAML. Set to not publish and remove bad pageId ([33dde01](https://github.com/markdown-confluence/markdown-confluence/commit/33dde014ccc24368f065eec0a92dba3755644fc8))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 5.3.0 to 5.4.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 5.3.0 to 5.4.0

## [5.3.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v5.2.6...obsidian-confluence-v5.3.0) (2023-05-11)


### Features

* Move ImageUpload and MermaidRendering to plugins to allow for more plugins easily ([cfae670](https://github.com/markdown-confluence/markdown-confluence/commit/cfae670d3bc94c4a88d02936c94ca9c1ab47ce9e))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 5.2.6 to 5.3.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 5.2.6 to 5.3.0

## [5.2.6](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v5.2.5...obsidian-confluence-v5.2.6) (2023-05-11)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 5.2.5 to 5.2.6
    * @markdown-confluence/mermaid-electron-renderer bumped from 5.2.5 to 5.2.6

## [5.2.5](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v5.2.4...obsidian-confluence-v5.2.5) (2023-05-10)


### Bug Fixes

* Only load CSS that exists for obsidian styles ([c825559](https://github.com/markdown-confluence/markdown-confluence/commit/c825559c4c318d665996d4da0b2488666c44fcaa))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 5.2.4 to 5.2.5
    * @markdown-confluence/mermaid-electron-renderer bumped from 5.2.4 to 5.2.5

## [5.2.4](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v5.2.3...obsidian-confluence-v5.2.4) (2023-05-10)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 5.2.3 to 5.2.4
    * @markdown-confluence/mermaid-electron-renderer bumped from 5.2.3 to 5.2.4

## [5.2.3](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v5.2.2...obsidian-confluence-v5.2.3) (2023-05-10)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 5.2.2 to 5.2.3
    * @markdown-confluence/mermaid-electron-renderer bumped from 5.2.2 to 5.2.3

## [5.2.2](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v5.2.1...obsidian-confluence-v5.2.2) (2023-05-10)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 5.2.1 to 5.2.2
    * @markdown-confluence/mermaid-electron-renderer bumped from 5.2.1 to 5.2.2

## [5.2.1](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v5.2.0...obsidian-confluence-v5.2.1) (2023-05-10)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 5.2.0 to 5.2.1
    * @markdown-confluence/mermaid-electron-renderer bumped from 5.2.0 to 5.2.1

## [5.2.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v5.1.0...obsidian-confluence-v5.2.0) (2023-05-09)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 5.1.0 to 5.2.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 5.1.0 to 5.2.0

## [5.1.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v5.0.1...obsidian-confluence-v5.1.0) (2023-05-09)


### Features

* ADF To Markdown ([7257893](https://github.com/markdown-confluence/markdown-confluence/commit/725789372481baef6ba20aaf37a82dc5ca126b2e))


### Bug Fixes

* Move SettingsLoaders to own files to help with TreeShaking ([f241a11](https://github.com/markdown-confluence/markdown-confluence/commit/f241a11a3967d8a06e827ec100dca15533d38902))


### Documentation

* Update Obsidian docs to remove need for BRAT install ([9fc8fc8](https://github.com/markdown-confluence/markdown-confluence/commit/9fc8fc8236c369b53c3d5bdcc63777525f30a0c9))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 5.0.1 to 5.1.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 5.0.1 to 5.1.0

## [5.0.1](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v5.0.0...obsidian-confluence-v5.0.1) (2023-05-03)


### Documentation

* Add note about logging issues to mono repo ([19992f6](https://github.com/markdown-confluence/markdown-confluence/commit/19992f6705e0882025a1f8100b4ef42903df71e8))
* Fix docs when they are published to obsidian-integration repo ([bb5887b](https://github.com/markdown-confluence/markdown-confluence/commit/bb5887b96fcd27678c52552576defd0fda8dcf19))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 5.0.0 to 5.0.1
    * @markdown-confluence/mermaid-electron-renderer bumped from 5.0.0 to 5.0.1

## [5.0.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.9.0...obsidian-confluence-v5.0.0) (2023-05-03)


### ⚠ BREAKING CHANGES

* Remove ADFView. It adds a lot of complexity and size to Obsidian Plugin. If you need it log an issue and I will create a separate plugin for that feature.

### Features

* Apply themes from Obsidian to Mermaid ([b599336](https://github.com/markdown-confluence/markdown-confluence/commit/b5993369e03cdcc0bdbdd6c83f0b6a18dd8effaa))
* Enable and fix all strict type checks ([c16ee2d](https://github.com/markdown-confluence/markdown-confluence/commit/c16ee2d83b6e30065f8c607afda652c4c21af6b3))
* Remove ADFView. It adds a lot of complexity and size to Obsidian Plugin ([74c8436](https://github.com/markdown-confluence/markdown-confluence/commit/74c84360bf0fe2afeafd4d769f11b41a5f9d6e03))


### Bug Fixes

* frontmatterHeader adds content direct to ADF instead of Markdown now ([1230878](https://github.com/markdown-confluence/markdown-confluence/commit/12308783ae23fbb2fbcd9f39871bf4429c47e18b))
* Remove ADFView from main.ts ([a21abbd](https://github.com/markdown-confluence/markdown-confluence/commit/a21abbd28c8a63cc09989b0cf9ad7d43fc5e56ae))


### Documentation

* amended the broken readme image paths for obsidian package ([97876cf](https://github.com/markdown-confluence/markdown-confluence/commit/97876cf7c55e3ac4de89d85a70dfd4ba4e8b3f15))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.9.0 to 5.0.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.9.0 to 5.0.0

## [4.9.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.8.0...obsidian-confluence-v4.9.0) (2023-04-30)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.8.0 to 4.9.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.8.0 to 4.9.0

## [4.8.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.7.5...obsidian-confluence-v4.8.0) (2023-04-30)


### Features

* Add new setting to allow you to use the first heading as the page title. ([ec4e426](https://github.com/markdown-confluence/markdown-confluence/commit/ec4e426700d241c29f84ac25b28893f28f20a555))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.7.5 to 4.8.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.7.5 to 4.8.0

## [4.7.5](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.7.4...obsidian-confluence-v4.7.5) (2023-04-30)


### Bug Fixes

* Handle #hash links better for names that have spaces and handle internal links ([7ad345a](https://github.com/markdown-confluence/markdown-confluence/commit/7ad345af210e346517535faa7a08d801b1660ded))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.7.4 to 4.7.5
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.7.4 to 4.7.5

## [4.7.4](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.7.3...obsidian-confluence-v4.7.4) (2023-04-29)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.7.3 to 4.7.4
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.7.3 to 4.7.4

## [4.7.3](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.7.2...obsidian-confluence-v4.7.3) (2023-04-29)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.7.2 to 4.7.3
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.7.2 to 4.7.3

## [4.7.2](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.7.1...obsidian-confluence-v4.7.2) (2023-04-28)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.7.1 to 4.7.2
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.7.1 to 4.7.2

## [4.7.1](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.7.0...obsidian-confluence-v4.7.1) (2023-04-28)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.7.0 to 4.7.1
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.7.0 to 4.7.1

## [4.7.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.6.4...obsidian-confluence-v4.7.0) (2023-04-28)


### Features

* Add links to updated pages on Completed Dialog ([65c1a42](https://github.com/markdown-confluence/markdown-confluence/commit/65c1a42b7b039512d5582b055f8adfb4f25333c8))


### Bug Fixes

* fmt ([91ff4e9](https://github.com/markdown-confluence/markdown-confluence/commit/91ff4e99135b90709ab3f185873b98ce94eb7242))


### Documentation

* Update repo and org names to match new names ([404a85b](https://github.com/markdown-confluence/markdown-confluence/commit/404a85b206704873d57c233131ba4f564c4ccd86))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.6.4 to 4.7.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.6.4 to 4.7.0

## [4.6.4](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.6.3...obsidian-confluence-v4.6.4) (2023-04-28)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.6.3 to 4.6.4
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.6.3 to 4.6.4

## [4.6.3](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.6.2...obsidian-confluence-v4.6.3) (2023-04-28)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.6.2 to 4.6.3
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.6.2 to 4.6.3

## [4.6.2](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.6.1...obsidian-confluence-v4.6.2) (2023-04-28)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.6.1 to 4.6.2
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.6.1 to 4.6.2

## [4.6.1](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.6.0...obsidian-confluence-v4.6.1) (2023-04-28)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.6.0 to 4.6.1
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.6.0 to 4.6.1

## [4.6.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.5.0...obsidian-confluence-v4.6.0) (2023-04-28)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.5.0 to 4.6.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.5.0 to 4.6.0

## [4.5.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.4.0...obsidian-confluence-v4.5.0) (2023-04-28)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.4.0 to 4.5.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.4.0 to 4.5.0

## [4.4.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.3.0...obsidian-confluence-v4.4.0) (2023-04-27)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.3.0 to 4.4.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.3.0 to 4.4.0

## [4.3.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.2.8...obsidian-confluence-v4.3.0) (2023-04-27)


### Dependencies

* adf-utils for Obsidian ([3784f95](https://github.com/markdown-confluence/markdown-confluence/commit/3784f9536f642092330ca12f67fdf8047c7c88d3))
* **deps:** bump @atlaskit/editor-json-transformer from 8.8.3 to 8.8.4 ([b9a4496](https://github.com/markdown-confluence/markdown-confluence/commit/b9a4496c9963b8da44dc89a602865077fa912028))
* **deps:** bump @atlaskit/renderer from 107.3.2 to 107.3.3 ([252f911](https://github.com/markdown-confluence/markdown-confluence/commit/252f911d42bcdeee1febadfbd6e90e226416b990))
* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.2.8 to 4.3.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.2.8 to 4.3.0

## [4.2.8](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.2.7...obsidian-confluence-v4.2.8) (2023-04-26)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.2.7 to 4.2.8
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.2.7 to 4.2.8

## [4.2.7](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.2.6...obsidian-confluence-v4.2.7) (2023-04-26)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.2.6 to 4.2.7
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.2.6 to 4.2.7

## [4.2.6](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.2.5...obsidian-confluence-v4.2.6) (2023-04-26)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.2.5 to 4.2.6
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.2.5 to 4.2.6

## [4.2.5](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.2.4...obsidian-confluence-v4.2.5) (2023-04-26)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.2.4 to 4.2.5
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.2.4 to 4.2.5

## [4.2.4](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.2.3...obsidian-confluence-v4.2.4) (2023-04-26)


### Bug Fixes

* Include README for Obsidian repo and copy obsidian package source into repo to be stamped with release tag ([0ac4de3](https://github.com/markdown-confluence/markdown-confluence/commit/0ac4de3f2d37609c49dab043f47a51a83dd594f8))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.2.3 to 4.2.4
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.2.3 to 4.2.4

## [4.2.3](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.2.2...obsidian-confluence-v4.2.3) (2023-04-26)


### Bug Fixes

* Bump version ([f22975a](https://github.com/markdown-confluence/markdown-confluence/commit/f22975a0899fa895b06f6ec3be6046d7958e08d5))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.2.2 to 4.2.3
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.2.2 to 4.2.3

## [4.2.2](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.2.1...obsidian-confluence-v4.2.2) (2023-04-26)


### Bug Fixes

* Rename links to align with repo rename ([742e98c](https://github.com/markdown-confluence/markdown-confluence/commit/742e98c3b6d29caab074e7a09d744120069b2d99))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.2.1 to 4.2.2
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.2.1 to 4.2.2

## [4.2.1](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.2.0...obsidian-confluence-v4.2.1) (2023-04-26)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.2.0 to 4.2.1
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.2.0 to 4.2.1

## [4.2.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.1.1...obsidian-confluence-v4.2.0) (2023-04-26)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.1.1 to 4.2.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.1.1 to 4.2.0

## [4.1.1](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.1.0...obsidian-confluence-v4.1.1) (2023-04-26)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.1.0 to 4.1.1
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.1.0 to 4.1.1

## [4.1.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.0.4...obsidian-confluence-v4.1.0) (2023-04-26)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.0.4 to 4.1.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.0.4 to 4.1.0

## [4.0.4](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.0.3...obsidian-confluence-v4.0.4) (2023-04-26)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.0.3 to 4.0.4
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.0.3 to 4.0.4

## [4.0.3](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.0.2...obsidian-confluence-v4.0.3) (2023-04-26)


### Bug Fixes

* Update Token to support packages ([73d3b54](https://github.com/markdown-confluence/markdown-confluence/commit/73d3b544781c927cf847dfe34e839201cb5b92d2))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.0.2 to 4.0.3
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.0.2 to 4.0.3

## [4.0.2](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.0.1...obsidian-confluence-v4.0.2) (2023-04-26)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.0.1 to 4.0.2
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.0.1 to 4.0.2

## [4.0.1](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v4.0.0...obsidian-confluence-v4.0.1) (2023-04-26)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 4.0.0 to 4.0.1
    * @markdown-confluence/mermaid-electron-renderer bumped from 4.0.0 to 4.0.1

## [4.0.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v3.7.0...obsidian-confluence-v4.0.0) (2023-04-26)


### ⚠ BREAKING CHANGES

* No longer bundling the lib package to help with tree shaking and code navigation

### Features

* Initial CLI version ([85b4aff](https://github.com/markdown-confluence/markdown-confluence/commit/85b4aff13921accf6dd376e18929f3a19087757e))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 3.7.0 to 4.0.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 3.7.0 to 4.0.0

## [3.7.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v3.6.1...obsidian-confluence-v3.7.0) (2023-04-24)


### Features

* Make ADF the same as what Confluence returns. ([a223c72](https://github.com/markdown-confluence/markdown-confluence/commit/a223c72057fe154f3a47916fb97e1c92830bdf7c))
* Map Inline Comments with best effort ([b1d8db3](https://github.com/markdown-confluence/markdown-confluence/commit/b1d8db3eb1d68ebc06c614052ea41693f47842e2))


### Bug Fixes

* Add category when uploading Sarif file ([3fb888b](https://github.com/markdown-confluence/markdown-confluence/commit/3fb888b9600aea095892c50dc210779df709c240))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 3.6.1 to 3.7.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 3.6.1 to 3.7.0

## [3.6.1](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v3.6.0...obsidian-confluence-v3.6.1) (2023-04-21)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 3.6.0 to 3.6.1
    * @markdown-confluence/mermaid-electron-renderer bumped from 3.6.0 to 3.6.1

## [3.6.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v3.5.0...obsidian-confluence-v3.6.0) (2023-04-21)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 3.5.0 to 3.6.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 3.5.0 to 3.6.0

## [3.5.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v3.4.1...obsidian-confluence-v3.5.0) (2023-04-21)


### Bug Fixes

* Add missing homepage and bugs to package.json ([c920345](https://github.com/markdown-confluence/markdown-confluence/commit/c92034563ce2f8d11a40ed2c68b104807eace3be))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 3.4.1 to 3.5.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 3.4.1 to 3.5.0

## [3.4.1](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v3.4.0...obsidian-confluence-v3.4.1) (2023-04-20)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 3.4.0 to 3.4.1
    * @markdown-confluence/mermaid-electron-renderer bumped from 3.4.0 to 3.4.1

## [3.4.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v3.3.0...obsidian-confluence-v3.4.0) (2023-04-20)


### Features

* **blog:** Blog support. ([e0bdc24](https://github.com/markdown-confluence/markdown-confluence/commit/e0bdc248c9845f4a609f7d9f9c7de388ea183b12))
* Update Confluence Page Settings Command ([a7d395e](https://github.com/markdown-confluence/markdown-confluence/commit/a7d395e5a2ddc9323a683bc9c877f8878740422a))
* Write `connie-publish: true` to all files that have been published to ensure even if you move the files they still will be published. ([a7d395e](https://github.com/markdown-confluence/markdown-confluence/commit/a7d395e5a2ddc9323a683bc9c877f8878740422a))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 3.3.0 to 3.4.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 3.3.0 to 3.4.0

## [3.3.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v3.2.0...obsidian-confluence-v3.3.0) (2023-04-18)


### Features

* Update a page when you are the last modifier ([5c42d77](https://github.com/markdown-confluence/markdown-confluence/commit/5c42d7787cf4c53098759ac221a81369e033df3d))


### Bug Fixes

* npm fmt ([206269c](https://github.com/markdown-confluence/markdown-confluence/commit/206269cc887eb75659dd77673318715eb3db1457))
* Updates requested https://github.com/obsidianmd/obsidian-releases/pull/1867#issuecomment-1512710718 ([47c4bf9](https://github.com/markdown-confluence/markdown-confluence/commit/47c4bf9d6ba2efb70e2ae62d59623f13f5db9183))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 3.2.0 to 3.3.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 3.2.0 to 3.3.0

## [3.2.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v3.1.0...obsidian-confluence-v3.2.0) (2023-04-18)


### Miscellaneous Chores

* **obsidian-confluence:** Synchronize obsidian packages versions


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 3.1.0 to 3.2.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 3.1.0 to 3.2.0

## [3.1.0](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v3.0.2...obsidian-confluence-v3.1.0) (2023-04-18)


### Bug Fixes

* Bump version ([a798554](https://github.com/markdown-confluence/markdown-confluence/commit/a798554d470e880ab53f689412b0c6aeab269d2c))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 3.0.1 to 3.1.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 3.0.1 to 3.1.0

## [3.0.2](https://github.com/markdown-confluence/markdown-confluence/compare/obsidian-confluence-v3.0.0...obsidian-confluence-v3.0.2) (2023-04-18)


### Bug Fixes

* Bump obsidian version ([c42e0d2](https://github.com/markdown-confluence/markdown-confluence/commit/c42e0d2335c52a4beddcb0273e17ad287b9166ea))
* Bump version I hope ([39b93eb](https://github.com/markdown-confluence/markdown-confluence/commit/39b93eba447f2a1f706ff6e65e7e8cabea08bf75))
* noEmit for Obsidian package ([7a36a92](https://github.com/markdown-confluence/markdown-confluence/commit/7a36a924f8bd8b97b53d6bdaf8132e8f36191192))
* **ReleasePlease:** Fix to use a different name for package due to the actual obsidian package ([3f94f7e](https://github.com/markdown-confluence/markdown-confluence/commit/3f94f7e15745139f7530ae1f86b0334f7d6ff184))


### Miscellaneous Chores

* release 2.0.0 ([a9eae0c](https://github.com/markdown-confluence/markdown-confluence/commit/a9eae0cf43f20e3eb57096792c78f7215e6f2dd0))
* release 3.0.0 ([cc12c74](https://github.com/markdown-confluence/markdown-confluence/commit/cc12c74227dd7f6f0ed2d52b5120d7b727aa37a1))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 3.0.0 to 3.0.1
    * @markdown-confluence/mermaid-electron-renderer bumped from 3.0.0 to 3.0.1

## [3.0.0](https://github.com/markdown-confluence/markdown-confluence/compare/v3.0.5...3.0.0) (2023-04-18)


### Bug Fixes

* Bump obsidian version ([c42e0d2](https://github.com/markdown-confluence/markdown-confluence/commit/c42e0d2335c52a4beddcb0273e17ad287b9166ea))
* Bump version I hope ([39b93eb](https://github.com/markdown-confluence/markdown-confluence/commit/39b93eba447f2a1f706ff6e65e7e8cabea08bf75))
* noEmit for Obsidian package ([7a36a92](https://github.com/markdown-confluence/markdown-confluence/commit/7a36a924f8bd8b97b53d6bdaf8132e8f36191192))
* **ReleasePlease:** Fix to use a different name for package due to the actual obsidian package ([3f94f7e](https://github.com/markdown-confluence/markdown-confluence/commit/3f94f7e15745139f7530ae1f86b0334f7d6ff184))


### Miscellaneous Chores

* release 2.0.0 ([a9eae0c](https://github.com/markdown-confluence/markdown-confluence/commit/a9eae0cf43f20e3eb57096792c78f7215e6f2dd0))
* release 3.0.0 ([cc12c74](https://github.com/markdown-confluence/markdown-confluence/commit/cc12c74227dd7f6f0ed2d52b5120d7b727aa37a1))

## [3.0.0](https://github.com/markdown-confluence/markdown-confluence/compare/3.0.1...3.0.0) (2023-04-18)


### Bug Fixes

* Bump obsidian version ([c42e0d2](https://github.com/markdown-confluence/markdown-confluence/commit/c42e0d2335c52a4beddcb0273e17ad287b9166ea))
* Bump version I hope ([39b93eb](https://github.com/markdown-confluence/markdown-confluence/commit/39b93eba447f2a1f706ff6e65e7e8cabea08bf75))
* **ReleasePlease:** Fix to use a different name for package due to the actual obsidian package ([3f94f7e](https://github.com/markdown-confluence/markdown-confluence/commit/3f94f7e15745139f7530ae1f86b0334f7d6ff184))


### Miscellaneous Chores

* release 2.0.0 ([a9eae0c](https://github.com/markdown-confluence/markdown-confluence/commit/a9eae0cf43f20e3eb57096792c78f7215e6f2dd0))
* release 3.0.0 ([cc12c74](https://github.com/markdown-confluence/markdown-confluence/commit/cc12c74227dd7f6f0ed2d52b5120d7b727aa37a1))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 3.0.1 to 3.0.0
    * @markdown-confluence/mermaid-electron-renderer bumped from 3.0.1 to 3.0.0

## [3.0.1](https://github.com/markdown-confluence/markdown-confluence/compare/3.0.0...3.0.1) (2023-04-18)


### Bug Fixes

* Bump obsidian version ([c42e0d2](https://github.com/markdown-confluence/markdown-confluence/commit/c42e0d2335c52a4beddcb0273e17ad287b9166ea))
* Bump version I hope ([39b93eb](https://github.com/markdown-confluence/markdown-confluence/commit/39b93eba447f2a1f706ff6e65e7e8cabea08bf75))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from 3.0.0 to 3.0.1
    * @markdown-confluence/mermaid-electron-renderer bumped from 3.0.0 to 3.0.1

## [3.0.0](https://github.com/markdown-confluence/markdown-confluence/compare/2.1.1...3.0.0) (2023-04-18)


### Bug Fixes

* **ReleasePlease:** Fix to use a different name for package due to the actual obsidian package ([3f94f7e](https://github.com/markdown-confluence/markdown-confluence/commit/3f94f7e15745139f7530ae1f86b0334f7d6ff184))


### Miscellaneous Chores

* release 2.0.0 ([a9eae0c](https://github.com/markdown-confluence/markdown-confluence/commit/a9eae0cf43f20e3eb57096792c78f7215e6f2dd0))
* release 3.0.0 ([cc12c74](https://github.com/markdown-confluence/markdown-confluence/commit/cc12c74227dd7f6f0ed2d52b5120d7b727aa37a1))


### Dependencies

* The following workspace dependencies were updated
  * dependencies
    * @markdown-confluence/lib bumped from * to 3.0.0
    * @markdown-confluence/mermaid-electron-renderer bumped from * to 3.0.0
