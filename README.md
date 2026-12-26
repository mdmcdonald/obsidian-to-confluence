# Obsidian to Confluence Data Center

Publish an Obsidian Markdown collection as navigable Confluence Data Center pages. The
current compatibility baseline is **Confluence Data Center 9.2 LTS**; Atlassian Cloud is
not a supported target.

The plugin keeps the folder hierarchy of the notes, turns links between notes into links
between pages, uploads images and Mermaid diagrams, and publishes frontmatter as Page
Properties and labels.

> [!WARNING]
> The plugin still depends on the abandoned, Cloud-first `@markdown-confluence/lib`, and its
> tests run against a simulation of Confluence, not a real server. Try it on a page tree you can
> afford to lose. The [codebase audit](docs/codebase-audit.md) lists the remaining risks.

## Confluence support policy

- Target: Confluence Data Center 9.2.x, using Atlassian's versioned 9.2 documentation.
- Content representation: Confluence storage format for page creation and update.
- Authentication: a Data Center Personal Access Token.
- Deletion: do nothing (the default), report only, or the documented content `DELETE`
  operation, which moves a current page to the space trash.
- Page archive is not offered because it is not a documented 9.2 content operation.
- Maths uses the Appfire `mathblock` and `mathinline` macros, which need the LaTeX Math app
  from the Atlassian Marketplace. Without the app, set **LaTeX rendering** to **As code**.

Official references: [9.2 release notes](https://confluence.atlassian.com/doc/confluence-9-2-release-notes-1456345480.html),
[9.2 REST content resource](https://developer.atlassian.com/server/confluence/rest/v9214/api-group-content-resource/),
[storage format](https://confluence.atlassian.com/conf92/confluence-storage-format-1477576006.html),
and [REST examples](https://developer.atlassian.com/server/confluence/confluence-rest-api-examples/).

## Installation

This fork has no releases, so install it from the repository. Do not use BRAT or the releases
of `aaronsb/obsidian-to-confluence`: they install the original plugin, which behaves
differently.

1. Copy `main.js` and `manifest.json` from this repository into
   `.obsidian/plugins/confluence-integration/` in the vault. Both are kept up to date on
   `main`, so there is nothing to build.
2. In Obsidian, open **Settings → Community plugins** and enable **Confluence Integration**.

To update, copy the two files again and restart Obsidian. Read [CHANGELOG.md](CHANGELOG.md)
first: an update can make the next publish send every page again.

## Set up the connection

Open **Settings → Community plugins → Confluence Integration**.

1. **Confluence base URL**: the full address, with the context path if there is one, such as
   `https://intranet.example.com/confluence`. Do not add `/rest/api`.
2. **Personal Access Token**: make one in Confluence, in your profile under **Personal Access
   Tokens**. The pages are published with the account that it belongs to.
3. Select **Test**. It shows the account of the token.
4. **Confluence parent page ID**: the number of the page that all notes go below.
5. **Folder to publish**: a folder in the vault, such as `Work/Documentation`. Leave it empty
   to publish the whole vault.

Obsidian stores the token as plain text in the plugin's data, inside the vault. If the vault is
synchronised, so is the token. Use an account that can edit only the space it needs, and an
HTTPS address. You can revoke a token in Confluence at any time.

## Publish

| Command | What it does |
|---|---|
| Check Confluence links and titles (dry run) | Checks every note and writes a report into the vault. Sends nothing. |
| Publish All to Confluence | Publishes every note that has changed. The cloud icon in the ribbon does the same. |
| Publish Current File to Confluence | Publishes the open note. So does a click on the plugin's text in the status bar. |
| Force republish all to Confluence (ignore unchanged) | Publishes every note, changed or not. |
| Enable or Disable publishing to Confluence | Includes the open note, or leaves it out. |
| Forget what has been published to Confluence | The next **Publish All** sends every note again. Pages of notes that are gone already stay in Confluence, and so do labels that no longer apply. |
| Clear the cache of Mermaid diagrams | Diagrams are drawn again when their notes are next published. |

A window with the results opens at the end. It lists the notes that failed, with the reason,
and links, images and diagrams that could not be published as they are.

### First publish of a large folder

1. Make an empty parent page, and use an account with no more rights than it needs.
2. Run **Check Confluence links and titles**. Correct what the report lists, and run it again.
3. Set **Folder to publish** to one subfolder, publish it, and look at links, attachments,
   labels, callouts and the hierarchy in Confluence.
4. Set the whole folder and publish. If some notes fail, publish again: only those are sent.
5. Keep **When a note is deleted** on **Do nothing** or **List the page in the results** until
   the page tree is right. Back up Confluence before you choose the trash.

There is no way to undo a publish. Confluence keeps the earlier versions of each page.

## Choose what is published

A note is published when it is in **Folder to publish** and nothing below leaves it out:

- **Exclusion patterns** and **Exclusion list file** leave notes out by path. The patterns work
  like those of `.gitignore`: `_drafts/` matches at any depth, `/archive/**` only at the top of
  the publish folder, and `!/archive/keep/**` brings notes back. Write a single note with its `.md`,
  such as `/Budget.md`. The patterns do not stop a file from being attached to a published note that
  links to it. The list file has one pattern on each line. In a note, the list starts below the
  properties. If the name of the file ends in `.yaml`, it has a list called `exclude:` instead, with
  every pattern in quotes. Nothing is published while a line cannot be read.
- `connie-publish: false` in a note leaves it out. So do `no` and `off`.
- `connie-publish: true` publishes a note, even one outside the folder or matched by a pattern.

These properties control a single note:

| Property | Effect |
|---|---|
| `connie-publish` | `true` or `false`, as above. |
| `connie-title` | The title of the page. It overrides **Page title source**. |
| `connie-page-id` | The number of the page. The plugin writes it after the first publish, so that a note which is moved or renamed keeps its page. Remove it from a copy of a note. |
| `connie-dont-change-parent-page` | `true` leaves the page where someone moved it in Confluence. |
| `tags` | The labels of the page. [Other properties](#show-the-properties-of-a-note) can give labels too. |

### Which pages can be overwritten

A note without a `connie-page-id` is written to the page below the parent page that has its title,
if there is one. This includes a page that you wrote by hand with the account that publishes.

A note with a `connie-page-id` is written to that page if the page is below the parent page, has
the title of the note, or was published from this vault before. The page is renamed and moved to
its place in the tree. With `connie-dont-change-parent-page: true` it can be any page, and it
stays where it is.

The plugin never overwrites these pages. It reports the note instead:

- a page that belongs to another note;
- a page that someone else was the last to edit, which it does not move either;
- the parent page and the pages above it. The exception is the root landing note, if you turn
  that on, and only while nobody else has edited the parent page;
- a page outside the parent page that only has the same title;
- a page with a text of its own and the title of a folder that has no landing note. The notes of the
  folder go below it;
- a blog post. The plugin publishes pages only, so it also leaves out a note with
  `connie-content-type: blogpost`.

## Shape the page tree

- Every folder becomes a page. The text of that page is the folder's landing note: its `index`
  or `README` note, or the one with the name of the folder.
- The page tree starts at the deepest folder that holds every published note, and every note that
  would be published if it could be read. One published note from outside **Folder to publish** can
  therefore put a new page above all others.
- The plugin does not keep track of the page of a folder without a landing note. When you rename
  or empty such a folder, delete its old page in Confluence yourself. Before you choose another
  parent page in the same space, move the old pages below it.
- Titles come from the `title` property, the first heading or the file name (**Page title
  source**). The page of a folder with a landing note has the title of that note, or the name of the
  folder when the note's title would only be its file name.
- Confluence shows the title above the text, so a first heading that only repeats it is left out
  (**Remove a first heading that repeats the title**). A heading that says more, or that has a link
  or an image in it, stays.
- Titles are unique in a Confluence space. Notes that share one get a short code, and folders
  that share one get the title of the folder above in front, or a short code when that is not
  enough.
- **Publish the root landing note into the parent page** writes the landing note of the folder
  where the tree starts into the parent page itself.

## Show the properties of a note

Two settings decide what happens with the properties at the top of a note. Each is a list with one
property per line, with the name as you write it in the notes.

**Properties in the metadata panel** puts a Page Properties table at the top of the page, which
Confluence's Page Properties Report can collect. Text after a colon is the name of the row:

```
status
author: Written by
source
<parent: Parts
```

- Without a text, the name is made readable: `due-date` becomes "Due date".
- `<parent: Parts` lists the notes that name this one in their `parent`. It works for any property.
- If two lines have the same row name, the first property that the note has is shown.
- A value becomes a link when it is a `[[wikilink]]`, a web address, or the file name or `id` of
  another published note. A number is never looked up. Without the brackets, a name that several
  notes share stays text, and so does `Note#Heading`.
- `topic:machine-learning` is shown as "machine learning" and `in-progress` as "in progress". Other
  values, such as `REQ-012`, are shown as you wrote them.

An empty list means no table. The list that a new vault starts with is long, but a page only shows
the properties that its note has.

**Properties used as labels** makes a label of each value, so `Machine Learning` becomes
`machine-learning`. Text after a colon goes in front: with `type: type-`, the type `hub` becomes
`type-hub`, and stays apart from the tag `hub`. Labels that people add in Confluence are kept.

**Tag vocabulary file** limits the labels that come from `tags` to the terms in a YAML file.
"Check Confluence links and titles" lists the tags that are not in it. Labels from other properties
are not checked.

## What is published, and how

| In Obsidian | In Confluence |
|---|---|
| Headings, lists, tables, quotes, code, rules, bold, italic, strike-through | The same. A numbered list always starts at 1. |
| `[[Note]]`, `[[Note#Heading]]`, `[text](note.md)`, `[text][name]` | A link to the page or its heading. A link to a note that is not published becomes plain text, and is reported. |
| `[text](https://example.com)` | The same. A link that only works on your computer, such as `obsidian://` or `file://`, becomes plain text, and is reported. |
| `![[image.png\|300]]` | An attached image, 300 pixels wide. |
| `![[Note]]` | A link to the page. The text is not embedded. |
| Callouts | An info, note, tip or warning macro. A callout that folds becomes an Expand macro. |
| Mermaid diagrams | An attached PNG image. A diagram that cannot be drawn is shown as code, and is reported. |
| `$x^2$` and `$$x^2$$` | A LaTeX macro, or code. |
| `==highlight==`, and simple tags such as `<br>`, `<sub>` and `<b>` | The same. Other HTML is shown as text. |
| Task lists | A list with 🔲 and ✅. The boxes cannot be ticked. |
| `%% comments %%` and `<!-- comments -->` | Not published. A comment that never ends hides the rest of the note, list item or quote, as in Obsidian, and is reported. |
| Footnotes | Not supported. The marks and the notes appear as text. |
| Properties at the top of the note | A Page Properties table and labels. See [Show the properties of a note](#show-the-properties-of-a-note). |
| `[text](script.py)` and links to other files | The text of the link. With **Attach linked files** on, a link to the file, which is attached to the page. |

## Development

```bash
npm ci --ignore-scripts
npm test
npm run lint
npm run prettier-check
npm run typecheck
npm run build
```

`npm run check:corpus -- <folder>` publishes a folder of your own notes to a simulated Confluence,
and can compare the pages with those of an earlier run.

`main.js` is the generated plugin bundle. It is committed on purpose, because it is what people
install. [AGENTS.md](AGENTS.md) describes the structure and the conventions.

The Data Center-native Python successor, its specification, tests and GUI integration
contract now live as the standalone
[`md2conf` tool](https://github.com/mdmcdonald/theunderclass/tree/main/tools/md2conf).
This repository remains the home of the legacy Obsidian plugin.

## Requirements

- Obsidian 1.5.0 or newer (see `manifest.json` for the authoritative minimum)
- Confluence Data Center 9.2.x
- permission to read the target tree and create/update content and attachments

## License

[Apache 2.0](LICENSE)
