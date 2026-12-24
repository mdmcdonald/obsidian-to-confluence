# Scope audit: what the plugin does not need

24 December 2026, at `d6cd696`. This was a proposal. The owner approved it the same day, with sign-in by token only, and [the specification](../settings-and-properties-spec.md) says how. It was carried out the same day, in commits `3edd1be` to `d44adef`: the settings page has 18 rows, and `main.js` is 1,827 KB.

Corrected on the same day: mentions do not only come from `adf` blocks. `[Ann](mention:userkey)` makes one too, and it works in Data Center, so mentions stay.

The owner has set the scope:

- The plugin will never connect to Confluence Cloud.
- It is mainly for one corpus, called "the main corpus" here: 3,369 notes.
- It should also work for any other Markdown notes with YAML properties.

Three things were checked: what in the code exists only for Cloud, what the main corpus uses, and what is fixed to that corpus and so gets in the way of others.

## Summary

| | Now | Proposed |
|---|---|---|
| Rows on the settings page | 44 | 18 |
| Size of `main.js` | 1,935 KB | about 1,790 KB |
| Properties the metadata panel can show | 20 fixed names | any |
| Properties that can become labels | 6 fixed names | any |

## 1. Only there for Cloud

| What | Evidence | Proposal |
|---|---|---|
| `adf` code blocks, which put Cloud's own page format into a note. Only they can produce a status, a task list, a panel, an emoji, underlining and coloured text in `src/AdfToStorageFormat.ts` | No note in the main corpus has one, and the README does not mention them | Remove, and show such a block as code |
| Atlassian's feature-flag client. The library brings it in | Loaded with the network blocked, the plugin makes no attempt to connect. But the bundle holds the addresses of `statsigapi.net`, `xp.atlassian.com` and others, which a security scan would find | Put an empty stand-in into the build. 138 KB less |
| Settings taken over from the library: an API token, a content root and its own switch for titles | `atlassianApiToken` and `contentRoot` are not used in `src/` | Stop extending the library's settings. Build what it needs in `publishRun.ts` |
| The default folder "Confluence Pages", and the change of the old choice `archive` | Both come from the original plugin | Remove. The folder becomes empty by default, which means the whole vault |

These look like Cloud, but have to stay as long as the library does: `src/dataCenterRequest.ts`, `src/dataCenterResponse.ts` and the page format between the parser and the converter. The library speaks only Cloud's language, and they are the translation. Replacing it is what `md2conf` is for.

React is there for two windows. One of them goes (section 2). Writing the results window without it would save another 140 KB, but changes nothing for the user, so it is not part of this proposal.

## 2. Features that nobody needs

| Feature | Evidence | Proposal |
|---|---|---|
| The window "Update Confluence Page Settings" (227 lines) | Obsidian edits properties itself since 1.4, and the plugin needs 1.5 | Remove |
| Blog posts | Not used. The date has no effect, and a wrong one stops the note | Remove. Report a note that asks for one |
| "Preserve folder structure" off | The main corpus needs the tree. This mode caused the worst fault of the tidy-up (`8a5b13f`), and every change has to be checked in it | Remove. Done: [the new decision](../decisions/2026-12-24-always-the-folder-tree.md) takes the place of the one that kept it |
| List of child pages on folder pages, with four choices | Folders without a landing note have a page tree already | Remove |
| Folder display names, as JSON | Only 5 of 227 folders have no landing note to take a title from | Remove. A landing note does the same |
| Links to files at another address | Attaching the file covers it | Remove, with the address setting |

## 3. The settings page

**Keep (14):** base URL, token, connection test, parent page, folder to publish, exclusion patterns, exclusion list file, what to do when a note is deleted, page title source, root landing note, maths, label vocabulary file, batch size and debug logging. "Max pages to remove" appears only when the trash is chosen.

**Make simpler (4):**

- "Remove the first heading": a switch. On, it removes a heading that repeats the title, which holds for 3,223 of 3,352 notes. In the other 129 the heading says something more, such as an identifier.
- "Links to other files": a switch, to attach the file or to show the text.
- "Metadata panel": the list of properties to show. An empty list means no panel.
- "Properties used as labels": one list, such as `tags` and `type: type-`, where the second part is the prefix. It takes the place of a switch, six more switches and a JSON field.

**Fix at a good value (11):** skip unchanged notes (on), deduplicate titles (on), folder titles (from the landing note), diagram quality (high), report path, file extensions (every file that is not a note), labels per page (no maximum), delay between batches (none), retries (3), backoff (1 second) and timeout (60 seconds). Without deduplication, notes are left out. Waiting is governed by what Confluence asks for.

**Turn into commands (2):** clearing the diagram cache and resetting the publish record.

**Ask first (1):** username and password. A token does the same and can be withdrawn on its own. If the server allows tokens, three rows become one.

## 4. Fixed to one corpus

- `src/metadataPanel.ts` lists 20 properties by name. Three of them, `has-part`, `replaces` and `external_interfaces`, are not even in the main corpus. A note from anywhere else shows only what happens to have the same names.
- `src/taxonomyLabels.ts` allows six properties by name, and treats `document_type` as `type`.
- `src/titleResolution.ts` knows the shape of one corpus's identifiers.
- The panel shows ids and terms as readable text, so `SE-001` becomes `SE 001`.

Proposal: lists in the settings instead of names in the code. A value that is a link is shown as a link, whatever its property is called. The present names become the default, so the main corpus keeps its pages.

## 5. What stays although the main corpus does not use it

Ordinary Markdown and Obsidian syntax: images, `==highlights==`, `%%comments%%`, folding callouts, embedded notes, footnotes as text and task lists. Other notes will have them.

## 6. The main corpus today

Published to the simulated server, with diagrams left as text. The second publish skipped every note in both runs.

| Settings | Published | Failed | Renamed |
|---|---|---|---|
| Defaults | 3,369 | 0 | 7 |
| As the [specification](../navigation-publishing-spec.md) prescribes | 3,073 | 0 | 0 |

Two things came out of this:

- **The vocabulary removes every type label.** The specification turns note types into labels, and limits labels to a vocabulary file. That file lists tags only. With both settings, all 3,213 type labels in the corpus would be dropped. Only the check of links and titles would say so. The simulated run did not show it, because the test stand-in for Obsidian cannot read that file. It was found by running `derivePageLabels` with a real YAML parser. Proposal: the vocabulary applies to tags only.
- **The defaults suit nobody.** They keep the behaviour from before each setting existed: file names as titles, and folder pages with codes in their names. Proposal: by default, the title is the `title` property, else the first heading, else the file name.

## 7. Order of work

1. Cloud leftovers and the build stand-in. No page changes.
2. Settings: fix, simplify and regroup. Old stored choices are carried over where they still exist.
3. Unused features, one commit for each.
4. Property lists for the panel and the labels, with the vocabulary for tags only, and the new defaults.

After each step the corpus is published before and after, and every difference is explained.
