# Fewer settings, any properties: specification

**Status:** approved and carried out on 24 December 2026, in commits `3edd1be` to `d44adef`. It carries out the [scope audit](reviews/2026-12-24-scope-audit.md).
**Changes to the older specification:** [navigation-publishing-spec.md](navigation-publishing-spec.md) describes several settings that this document removes. Where the two differ, this one holds.

## 1. Purpose

The plugin publishes Markdown notes with YAML properties to Confluence Data Center 9.2. It is mainly for one corpus, called "the main corpus" here. It has to work for any other notes as well, and it will never connect to Confluence Cloud.

After this change:

- the settings page has 18 rows instead of 44;
- the metadata panel and the labels can use any property;
- nothing is left in the plugin that only makes sense for Confluence Cloud, except the translation that the library needs.

**Not part of this:** replacing the library, removing React, and any change that rests on a guess about how the real server behaves.

## 2. The settings

### 2.1 What the settings page shows

| Section | Setting | Key | Default for a new vault |
|---|---|---|---|
| Connection | Confluence base URL | `confluenceBaseUrl` | empty |
| | Personal Access Token | `accessToken` | empty |
| | Test connection | (button) | |
| | Confluence parent page ID | `confluenceParentId` | empty |
| What is published | Folder to publish | `folderToPublish` | empty: the whole vault |
| | Exclusion patterns | `excludeGlobs` | none |
| | Exclusion list file | `excludeListFile` | none |
| | When a note is deleted | `onDeletedNote` | do nothing |
| | Max pages to remove per publish | `maxDeletePerPublish` | 25 |
| Titles and first page | Page title source | `titleSource` | `title` property, or else the first heading or the file name |
| | Remove a first heading that repeats the title | `removeRepeatedHeading` | on |
| | Publish the root landing note into the parent page | `publishRootLanding` | off |
| Page content | Properties in the metadata panel | `panelProperties` | the list in 3.2 |
| | Attach linked files | `attachLinkedFiles` | off |
| | LaTeX rendering | `latexRendering` | Appfire macros |
| Labels | Properties used as labels | `labelProperties` | `tags` |
| | Tag vocabulary file | `labelAllowlistFile` | none |
| Publishing | Batch size | `batchSize` | 20 |
| | Debug logging | `debugLogging` | off |

"Max pages to remove per publish" is only shown while "When a note is deleted" is set to the trash. Without it the page has 18 rows.

The settings are the plugin's own type. They no longer extend the library's. What the library needs is made from them in one place, `src/librarySettings.ts`.

### 2.2 What is fixed now

| Was a setting | Now always |
|---|---|
| Skip unchanged notes | on. "Force republish all" still sends everything |
| Deduplicate page titles | on |
| Preserve folder structure | on |
| Folder page title source | the title of the landing note, or else the folder name |
| Mermaid diagram quality | high (2 times) |
| Report of the link and title check | `_confluence-check.md` |
| File extensions | every linked file that is not a note |
| Maximum labels per page | no maximum |
| Delay between batches | none. The plugin waits when Confluence asks for it |
| Request retries, backoff, timeout | 3 retries, 1 second doubling, 60 seconds |

### 2.3 What is gone

- Signing in with a username and password. Data Center 9.2 has Personal Access Tokens, which can be withdrawn one by one.
- The list of child pages on folder pages. A folder without a landing note has a page tree already.
- Folder display names. A landing note gives a folder its title.
- Links to files at another address.

### 2.4 Settings that are already stored

Obsidian stores every setting, also the ones nobody changed. So a vault that has used the plugin keeps its choices, and gets a new default only for a setting that is new.

| Stored | Becomes |
|---|---|
| `consumeFirstHeading` | `removeRepeatedHeading`: off for `never`, on for `when-matching` and `always` |
| `showMetadataPanel: false` | an empty `panelProperties` |
| `showMetadataPanel: true` | the default `panelProperties` |
| `assetLinkMode` | `attachLinkedFiles`: on for `attach`, off for the other two |
| `labelSources`, `mapTaxonomyToLabels`, `labelPrefixes` | `labelProperties`, one line for each property that became labels, with its prefix. `type` gives two lines, because `document_type` stood in for it |
| `publishRootLanding: true` with `preserveFolderStructure: false` | off. It had no effect without folder pages, and must not start to replace the parent page |
| `firstHeadingPageTitle`, from before "Page title source" | On: `titleSource: "first-heading"` and `removeRepeatedHeading` on, as before. Off: `titleSource: "filename"` and `removeRepeatedHeading` off, as before |
| A choice that no longer exists, such as `archive` for deleted notes | the default |
| Anything else that is not in 2.1 | dropped |

A stored username and password are not carried over. They disappear from the settings file the next time the plugin saves it. Until a token is entered, a publish stops with a message that asks for one.

`base-url` becomes "off" and not "attach", because attaching would upload files that the author chose to keep elsewhere.

## 3. Properties

### 3.1 The two lists

Both lists are typed one property per line. Text after a colon is optional. Names have to be written as in the notes. As in YAML, the colon has a space behind it, because a name such as `dc:title` can hold one too.

| List | `property` | `property: text` | `<property: text` |
|---|---|---|---|
| Metadata panel | a row with a readable form of the name, so `is-part-of` becomes "Is part of" | a row with this name | the notes that name this one in that property |
| Labels | its values as labels | its values as labels, with the text in front | not possible |

- **Same row name.** If two lines of the panel have the same row name, the first property that the note has is shown. This is for properties that stand in for each other, such as `type` and `document_type`.
- **`<property`.** A child names its parent, and the parent should list its children. `<parent: Decomposed into` does that. It works for every property.
- **Prefix.** `type: type-` turns the type `hub` into the label `type-hub`, which stays apart from the tag `hub`. Tags can have a prefix too.

Without a text, a reverse line such as `<uses` gets the row name "Linked from (Uses)". In a label, the text in front is written in lower case, and anything that a label cannot hold becomes a hyphen. A line without a property name is ignored.

### 3.2 The default panel

These are the names the panel has had until now, so the main corpus keeps its rows:

```
type
document_type: Type
id: ID
status
lifecycle_phase: Lifecycle
domain
authorship
subject
parent
specializationOf: Specialisation of
wasInfluencedBy: Influenced by
requires
references
is-part-of: Part of
has-part
conforms-to
replaces
broader
related
capabilities
external_interfaces
<parent: Decomposed into
```

### 3.3 How a value is shown

The same rules hold for every property. The first that fits is used.

1. **`[[Note]]`, `[[Note#Heading]]` or `[[Note|text]]`** is a link to that note's page, or to an attached file, as in the text of a note. The `id` of a note can stand in for its name. If it cannot be followed, its text is shown and the link is reported. A label is made from its text.
2. **An address that starts with `https://` or `http://`** is a link to it.
3. **The file name or the `id` of another published note** is a link to that note's page. Nothing is reported if there is no such note, because most values are not meant as links. A value of digits only is never looked up, so `year: 2024` does not lead to a note called `2024`. If several notes have the name or the id, it is shown as text. A link by file name shows the value, and a link by `id` shows the title of the note.
4. **Any other value** is text. Two kinds are made readable: an id with a namespace, such as `topic:machine-learning`, loses the part before the colon and its hyphens, and a term of lower-case words, such as `in-progress`, loses its hyphens. Everything else is shown as written, such as `REQ-012`, `2026-12-24` or `Read-Only Copy`.

A value never links to its own page, and a note's own `id` is never a link. Lists give one value after the other. Nested properties are left out, as before.

### 3.4 The vocabulary is for tags

The vocabulary file limits the labels that come from `tags`. Labels from other properties are not checked against it. Before, a vocabulary that listed only tags silently removed every label made from another property.

## 4. A first heading that repeats the title

With the setting on, the first heading is removed when it says nothing that the title does not say. The comparison ignores case, emoji in front, colons and dashes between words, and a remark in brackets at the end of the title. Identifiers count as text. A heading with a link or an image in it always stays, because the title has neither.

| Title | First heading | |
|---|---|---|
| `REQ-012 Check the input (draft)` | `REQ-012: Check the input` | removed |
| `Check the input` | `REQ-012: Check the input` | stays, because the title does not have the identifier |
| `Cooking` | `Cooking for beginners` | stays |

This takes the place of a pattern that knew the identifiers of one corpus. The choice "always" is gone: it also removed headings that say more than the title.

## 5. Features that are removed

| Feature | What a vault that used it sees |
|---|---|
| "Preserve folder structure" off | The next publish makes a page for every folder and moves the notes below them. A page with the title of such a folder that someone made by hand keeps its text |
| Blog posts (`connie-content-type: blogpost`) | The note is not published. The results say why, and what to do: to publish it as a page, remove `connie-content-type` and `connie-page-id`. The blog post in Confluence stays, and links to the note become text |
| `connie-blog-post-date` | No effect. A wrong date no longer stops the note |
| The window "Update Confluence Page Settings" | Edit the properties in Obsidian |
| `adf` code blocks, which put Confluence Cloud's page format into a note | Shown as code |

Removing blog posts must not put a blog post in danger. The plugin only looks pages up by the type `page`. A note whose `connie-page-id` leads to a blog post is refused, as other pages that do not belong to it are.

## 6. Commands

Two buttons of the settings page become commands. Neither runs while a publish or a check does: a message says so, and the command has to be given again.

- **Clear the cache of Mermaid diagrams**, for diagrams that look wrong after an update of Obsidian.
- **Forget what has been published to Confluence**: the next publish sends every note, and pages that have already lost their note are no longer found.

## 7. The build

- `@atlaskit/feature-gate-js-client`, Atlassian's client for feature flags, is replaced by an empty stand-in. The one place that asks it for a value gets the default, which is what it gets today. The bundle no longer holds the addresses of Atlassian's flag services.
- The tests are built with the same stand-in, so that they test what is installed.

## 8. The corpus check

`npm run check:corpus -- <folder>` publishes a folder of notes to the simulated Data Center twice, with the plugin that is in `src/`. The folder is given each time, and nothing about it is stored in the repository.

| Option | Effect |
|---|---|
| `--settings <file.json>` | Settings that differ from the defaults |
| `--save <file.json>` | Keep the pages, to compare with later |
| `--compare <file.json>` | List the pages that differ from kept ones: added, gone, and changed in title, place, labels, attachments or text |

It prints the notes published, failed, renamed and skipped, and a count of each kind of problem. It fails, with an exit code other than 0, when no note is published, when one fails, or when the second publish changes anything on the server.

It reads properties with a real YAML parser. Diagrams are left as code, because there is no browser to draw them. It takes half a minute for the main corpus.

## 9. Changes to pages

Every page is written once more, because what decides whether a note has changed is different now. In the main corpus, with the settings that it is meant to be published with, the pages themselves change only where:

- a heading says more than the title, and now stays;
- a heading repeats a title that has two remarks in brackets, and now goes;
- a value was made readable that should not have been, such as a code with a hyphen in it;
- a label from a property other than `tags` was left out because the vocabulary does not list it;
- a file is linked whose extension was not in the list, and is now attached;
- a value of a relationship property such as `parent` was a link without `[[ ]]`, although it names several notes or has a heading or another text behind it. The main corpus has none.

`subject` can become a link by rule 3. It does where the notes on the subjects are published.

## 10. Acceptance

1. The settings page shows 18 rows, measured by a test.
2. A vault whose properties have other names gets a panel and labels from the two lists alone.
3. Stored settings of the old kind give the settings in 2.4. Old credentials are gone after the first save.
4. The main corpus publishes to the simulated server without a failure, and the second publish skips every note.
5. Its pages before and after differ only as section 9 says.
6. `main.js` holds none of the addresses of Atlassian's feature-flag service.
7. All checks in `AGENTS.md` pass. Each new rule has a test that fails without it.

The simulated server stands in for the real one in all of this. A publish to the real server is for the owner to do.

## 11. Order of work

Each step is one commit or a few, with its tests, its lines in the change log and the corpus compared before and after.

1. The corpus check, because all other steps use it.
2. Cloud leftovers: the stand-in, `adf` blocks, the library's settings, username and password.
3. Unused features: the settings window, blog posts, the list of child pages, folder display names, files at another address, "Preserve folder structure" off.
4. Settings: fixed values, the simpler ones, the two commands, the new page and the stored choices.
5. Properties: the two lists, links in any property, the vocabulary for tags, the heading rule and the new defaults.
6. The documents: README, `AGENTS.md`, the older specification, and a decision record in place of the one that kept the flat mode.
