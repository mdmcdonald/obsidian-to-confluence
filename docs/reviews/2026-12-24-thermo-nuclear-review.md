# Thermo-nuclear review of the whole codebase — 2026-12-24

Two skills were used throughout the codebase: `thermo-nuclear-code-quality-review` (is the structure sound?) and `simplify` (reuse, maintainability, abstraction, efficiency). The findings were then carried out.

**Was the whole codebase reviewed?** All of `src/`, `tests/` and the build scripts were read in full, by several reviewers each. From the third round on, only the corrections and the code around them were read. The specifications and the July audit were read in the second round only, against the code. `package-lock.json` was checked against `package.json`, and `main.js` against a fresh build. Nothing was run in a real Obsidian or on a real Data Center.

**Verdict:** approved. Every finding is dealt with, rejected with a reason, or listed under "Not done". The largest file in `src/` has 504 lines. The largest file, `tests/pipeline.test.ts`, has 1,143 lines, one test per rule of the page content.

## 1. Reviewed state

| Round | Question | State | Agents |
|---|---|---|---|
| First | Structure, reuse, maintainability, abstraction, efficiency | `main` at `8fbe398`, complete files | 10 reviewers and 5 sceptics |
| Second | Did the clean-up change what the plugin does, and what was wrong before? | `2a67bd9` against `8fbe398` | 5 reviewers and 5 sceptics |
| Third | Are the corrections of the second round right, and can they be simpler? | The corrections against `0c5c3d0`, not yet committed | 5 reviewers |
| Fourth | The same for those of the third round | `1405f91` and the corrections after it | 4 reviewers and 3 sceptics |
| Fifth | The same for those of the fourth round | The corrections against `1405f91`, not yet committed | 4 reviewers and 3 sceptics |
| Sixth | The same for those of the fifth round | As above | 3 reviewers and 3 sceptics |
| Seventh | Regressions in those of the sixth round only | As above | 2 reviewers |
| Eighth | The same for those of the seventh round | As above | 2 reviewers |
| Ninth | The same for those of the eighth round | As above | 2 reviewers |
| Tenth | The same for those of the ninth round | As above, committed as `2df9c77` meanwhile | 1 reviewer |

Where the table names sceptics, each finding was given to one, who tried to refute it and tried most of the remedies in a copy. The exceptions are the fourth area of the fourth and of the fifth round (6 and 10 findings on clarity). Every accepted finding was checked again before it was carried out.

**Lenses:** structure, abstraction, types and interfaces, reuse, efficiency, tests; from the second round on also correctness, stored data, failures of the server, privacy of notes that are held back, and documents. The look of the screens had no review.

## 2. Read in full

- First round: 113 of 126 tracked files by at least one reviewer, and every file in `src/` by at least six.
- Second round: each area in both states. Safety: everything between a command and a request. Content: everything between a note and storage format. Shell: settings, commands, filter, client, windows and build. Structure: all of `src/`, the test support and all documents. Tests: every test, statement by statement, against its earlier form.
- Of the library: `Publisher`, `TreeConfluence`, `AdfProcessing`, `MdToADF`, `ConniePageConfig`, `FolderFile`, `Attachments` and `ImageUploaderPlugin`.

## 3. Scanned only

- `CHANGELOG.md`: the section on page content was run with 35 small notes, the others were compared with the code and the names of the tests.
- `package-lock.json` and `main.js`: by comparison, as above.
- `.claude/settings.json`, `.gitignore`, `.prettierrc.json`, `CLAUDE.md` and `LICENSE`.

## 4. Not reached

- A real Data Center and a real Obsidian: the order of Obsidian's events, how it stores a property of type text, and Confluence's own check of storage format.
- Drawing diagrams on the canvas, and the look of the windows and the settings page.
- Windows and mobile.
- Two failures of the server in one publish at every pair of places. Random runs cover some.

## 5. Findings and status

### First round

115 findings, 80 after equal ones were merged: 75 carried out, 4 rejected, and 1 left for the owner at first. "Bug fixed" marks a change of behaviour. Everything else keeps it.

#### Publishing

| Findings | What | Status |
|---|---|---|
| publish-1, architecture-3 | Return the notes that cannot be converted as values from buildPageTree, in place of an exception that restarts the batch | Done, `314e31f` |
| publish-2 | One type for a written page and one for a refused note | Done, `314e31f` |
| publish-3, architecture-2, maintainability-16 | Build the library's page nodes directly, without a fake client, a fake adaptor and a copied tree | Done, `b819bdf` |
| architecture-8 | A mention in the root landing note becomes a dead link on the parent page | Bug fixed, `a75a739` |
| publish-5 | A move that Confluence refuses is never tried again for an unchanged landing note | Bug fixed, `28105c8` |
| publish-6 | The number of skipped notes includes notes that were published or failed after all | Bug fixed, `2288fcb` |
| publish-7, architecture-5, maintainability-3, abstraction-3 | Give the results of a publish a type of their own, and take the error that prevented one out of it | Done, `d301a8d` |
| reuse-12, maintainability-8, abstraction-11 | StructuredPublisher.parentIdOf(path) in place of the same look-up written twice | Done, `b819bdf` |
| publish-8, architecture-4, reuse-3, maintainability-1, abstraction-1, abstraction-7 | Folders as plain paths, and one map of folder titles from computeFolderTitles to buildTree | Done, `d62234f` |
| publish-9 | Leave the notes that wait for a title to PublishRun alone | Rejected, see below |
| architecture-9 | With one published note, the root is the note itself and not its folder | Bug fixed, `b9bdd27` |
| maintainability-2 | The rule for the parent page in isUnchanged has a wrong reason and no test | Done, `2288fcb` |
| maintainability-12 | Correct four comments on the records and statuses | Done, `61073b1` |
| abstraction-13 | Move the limit on removals to handleOrphanPages, its only user | Done, `3be75fb` |
| publish-4 | Put the publish records and their server check into one class | Done, `61073b1`, Bug fixed, `8da4083` |
| efficiency-3, efficiency-4 | A label that someone adds while the plugin writes a page is removed, and the labels are read twice for it | Bug fixed, `83ffacc` |
| efficiency-5 | The recorded hash is not that of the text that was published | Bug fixed, `2288fcb` |
| efficiency-2 | Check once per batch, and not after every move, whether Confluence carries moves out | Done, `d6e7962` |
| efficiency-1 | The hash pass and the check hold the thread, so Obsidian freezes and a stop is not noticed | Done, `2a67bd9` |
| efficiency-7 | Record a batch at once, so that recordPublished does not go through all records for each note | Rejected, see below |

#### Notes, titles and the check

| Findings | What | Status |
|---|---|---|
| notes-1 | Key folders by their vault path, and let PublishIndex answer isLanding, titleOfFolder and root | Done, `d62234f` |
| notes-2, architecture-1 | Split ObsidianAdaptor at its lifetime: the vault, and the publish set of one run | Done, `24772f6` |
| notes-3 | The check treats the root landing note as an ordinary page, and so reports links and renames that a publish does not have | Bug fixed, `f7653ea` |
| notes-4 | The check does not mention notes that Obsidian has not indexed | Bug fixed, `c3d4ac5` |
| notes-5 | holdBack decides what to report by the folder alone, so excluded notes are reported and opted-in ones outside the folder are not | Bug fixed, `1b4431e` |
| notes-7, maintainability-5 | Build the check report from sections and tables instead of seven hand-kept lists of lines | Done, `2d7c0ec` |
| notes-8, maintainability-7, abstraction-6 | Move the attachment name rule into LinkResolver, next to the map that it changes, as one rule | Done, `487ad4f` |
| notes-9 | Let the compiler ask what becomes of the page when a publish status is added | Done, `9e8f87b` |
| notes-10, reuse-7, maintainability-9, abstraction-5 | readBinary finds the image and leaves the reading to readAttachment | Done, `487ad4f` |
| notes-11, efficiency-8 | Keep the diagnostics of a run in a map by their JSON | Done, `487ad4f` |
| reuse-2 | minAppVersion says 1.5.0, but getFrontMatterInfo came with 1.5.7 | Settled in the fifth round, see below |
| reuse-5, maintainability-15 | One helper in paths.ts for the folders around a path | Done, `d62234f` |
| reuse-6 | A groupBy helper in place of the hand-written get-or-create loops | Done, `d62234f` |
| reuse-10, abstraction-14 | One rule for shortening titles, one for shortening messages, and two exports fewer | Done, `9a819f2` |
| maintainability-6 | Compile a glob with one replace over its tokens | Done, `9e8f87b` |
| maintainability-13 | checkNotes takes the settings from the adaptor | Done, `2d7c0ec` |
| abstraction-8 | titleOfFolderWithoutLanding returns the folder page that its callers want | Done, `d62234f` |
| abstraction-9 | Count the labels where the report is made | Done, `2d7c0ec` |
| abstraction-10 | PublishIndex itself says why there is no root landing note | Done, `d62234f` |
| abstraction-12 | parseExcludeFile chooses its own format from the file name | Done, `9e8f87b` |

#### Settings, commands, client and build

| Findings | What | Status |
|---|---|---|
| notes-6, shell-11 | The enable and disable commands go on using the old exclusion list after the file is edited | Bug fixed, `933b642` |
| shell-1 | Move the attachment replacement out of sendRequest into an Attachments class on the client | Done, `594a5d4` |
| shell-2, abstraction-2 | Reduce retry.ts to one loop, and let the client say whether a request may be repeated | Done, `594a5d4` |
| shell-6 | Let toDataCenterRequest return a finished request | Done, `594a5d4` |
| shell-3 | Remove the devDependency mermaid, which serves one erased type | Done, `6e5d6c6` |
| shell-4 | Show a publish that broke off as an Error, not as an empty UploadResults with errorMessage | Done, `d301a8d` |
| shell-5, abstraction-4 | Delete LibrarySettingsLoader and the loader parameter | Done, `b819bdf` |
| shell-7 | Cut the esbuild configuration down to what has an effect | Done, `6e5d6c6` |
| shell-8, architecture-6 | Keep the publish history apart from the settings in memory, and flat in data.json | Done, `c45e81c` |
| maintainability-4 | Derive the types of the three choice settings from the list that checks stored values | Done, `be7c55c` |
| shell-9 | One TypeScript configuration instead of two | Done, `6e5d6c6` |
| shell-10 | Remove reportPath from the result of runDryRun | Done, `f1fbf15` |
| shell-12 | Correct the reason that the ESLint configuration gives for allowing any | Done, `6e5d6c6` |
| conversion-8, architecture-10 | hypotheses.md says that the converter writes the start number of a list, and it no longer does | Done, `0c5c3d0` |

#### Page content

| Findings | What | Status |
|---|---|---|
| conversion-3 | A quote leaves its list item when the item's marker stands alone on its line | Bug fixed, `cb31df5` |
| reuse-1 | A no-break space in a sequence, pie, Gantt or ER diagram makes it undrawable | Bug fixed, `ac63996` |
| conversion-4 | Markdown links and wikilinks read `#heading` and `#^block` by different rules | Bug fixed, `f253761` |
| conversion-2, architecture-7, reuse-9, maintainability-14 | One type for a page node, in parsedPage.ts, and no `any` in the converter | Done, `3ce1af0` |
| conversion-5, maintainability-10 | Remove the unreachable branches of the converter: `__fileName`, `alt`, `wikilinks:` and PageContext | Done, `3ce1af0` |
| reuse-4 | One writer for the macros of the storage format | Done, `3ce1af0` |
| efficiency-6 | Look for the dollar sign before reading a note's blocks for maths | Done, `3ce1af0` |
| conversion-7, reuse-8 | Decode the entities in diagram labels with markdown-it's decoder | Done, `3ce1af0` |
| conversion-6, reuse-11 | Keep `lineBefore` and the start-of-line pattern in markdownBlocks.ts | Done, `3ce1af0` |
| maintainability-11 | Rename MermaidElectronPNGRenderer, which does not use Electron | Done, `6e5d6c6` |
| conversion-1 | Send quotes and callouts through the library as nested blocks | Rejected, see below |

#### Tests

| Findings | What | Status |
|---|---|---|
| tests-2 | The test for disabling the plugin never reaches a batch, so the stop between batches is untested | Done, `2b627be` |
| tests-1 | Test folder titles through PublishIndex, and drop the tests that rebuild it by hand | Done, `2b627be` |
| tests-6 | Remove eight tests that repeat others, and replace the one that hides an untested rule | Done, `2b627be` |
| tests-5 | Test the guard on page ids before a page is trashed | Done, `2b627be` |
| tests-3 | Test the retry rules through runWithRetry only, and stop exporting seven internal names | Done, `594a5d4` |
| tests-8 | Two harness helpers for what a publish reported: problemsOf and failedPaths | Done, `2b627be` |
| tests-9 | Take `basename` out of NoteSource, so that no test has to make it from the path | Done, `2b627be` |
| tests-10 | Simulate a page deleted in Confluence with MockDataCenter.trash everywhere | Done, `2b627be` |
| tests-7 | State both results of the test about a deleted note's name without a condition | Done, `2b627be` |
| tests-4 | Test Mermaid labels through replaceForeignObjects, next to the test of sizeSvg | Done, `2b627be` |
| tests-14 | Test that a pattern does not match a longer name, not how its regular expression looks | Done, `2b627be` |
| tests-12 | Remove test support that nothing reads, and capture the console in one place | Done, `2b627be` |
| tests-13 | Say once why the test vaults hold Docs/z.md | Done, `2b627be` |
| tests-15 | Put the tests of the vocabulary file in taxonomyLabels.test.ts, two of them as one | Done, `2b627be` |
| tests-11 | A harness method for changing to another server | Rejected, see below |

**Rejected**

- **publish-9.** The two ways of publishing notes that wait for a title overlap, but they are not the same. Without the first, the order of requests changed in 108 of 20,962 publishes, and the progress text counted notes as failed that were published a moment later. It would save three lines.
- **efficiency-7.** The cost is 1.9 seconds for 3,400 notes, spread over a run that sends several requests for each. The remedy adds code to the part that decides which pages may be removed.
- **conversion-1.** It would reverse [the decision on marks](../decisions/2026-12-24-marks-through-the-library.md). A prototype lost reference links and task boxes, and saved 16 lines.
- **tests-11.** A method in place of two clear lines that stand in two tests.

**Left for the owner at first, settled since**

- **reuse-2.** `minAppVersion` in `manifest.json` says 1.5.0, but `getFrontMatterInfo` came with Obsidian 1.5.7. The correction of publish-1 in the fifth round does without that function (`2df9c77`). Nothing else in `src/` needs a version after 1.5.0, by the `@since` notes in Obsidian's published API.

### Second round

45 findings: 7 on safety, 5 on content, 7 on settings and commands, 12 on structure and documents, 14 on tests. 42 were confirmed, 1 is intended (content-3) and 2 were refuted (shell-6, shell-7).

"Regression" means that the first round's clean-up caused it. "Older" means that `8fbe398` did it too.

| Finding | What | Kind | Status |
|---|---|---|---|
| safety-1 | A note edited while the page of its folder is made was recorded with a text that was never sent | Regression | `d5c30a4` |
| safety-2 | "Move to the trash" took the page of a note that was moved before and during a publish | Older | `ddd84d6` |
| safety-3 | When the note at the top could not be read, the page tree started further down, and the parent page could lose its text | Older | `85b5aad` |
| safety-4 | A folder kept a page that says "not published yet" when its new landing note was deleted during the publish | Regression | `e9c0b8b` |
| safety-5 | The page of a note that goes during the publish was recorded nowhere | Older | `e9c0b8b` |
| safety-6 | A note that cannot be written to gets a second page when its title changes | Older | Known limitation, in `CHANGELOG.md` |
| content-1 | An image, line break or address after a link that Confluence does not allow was lost | Regression on the parent page, older elsewhere | `01a0197` |
| content-2 | A table whose header has a cell too few could stop Obsidian from responding | Older | `c217c05` |
| content-3 | `#` in the file name of a Markdown link has to be written `%23` | Intended | Documented, `fec1cb0` |
| content-4 | A quote left its list item when a tab follows the marker | Older | `4de9670` |
| content-5 | A link in indented code after a formula showed a mark | Older | `4e5def3` |
| shell-1, shell-2 | The check went on after the plugin was turned off, and reported notes that had gone meanwhile as faults | Regression | `3d04e81` |
| shell-3 | A YAML exclusion list that could not be read in full was cut off without a word | Older | `511f575` |
| shell-4 | `connie-publish: "false"` as text published the note | Older | `a7db072` |
| shell-5 | The exclusion list was not read again when its file was renamed or deleted | Older | `0739dd1` |
| shell-6 | Patterns stored as text in `data.json` | Refuted | No version of the plugin stored them so |
| shell-7 | Patterns that match nothing are not reported | Refuted | It would be a new feature |
| structure-1 to -5, -7, -8 | Seven statements in the documents that the code contradicts | Documents | `fec1cb0` |
| structure-6 | A fact named the wrong module | Documents | `0c5c3d0` |
| structure-9 to -12 | One type defined four times, a filter that nothing reaches, unused stand-ins, a comment | Structure | `ecf4662` |
| safety-7, tests-1 to -3 | Four rules that lost their test in the clean-up | Tests | `69b81e8`, `afe23ca` |
| tests-4 to -14 | Rules that never had a test, and a simulated server that answered with more than it was asked for | Tests | `afe23ca` |

One more regression was found with planted faults before the second round, and fixed in `c5ce025`: a folder whose landing note is deleted during a publish.

### Third round

33 findings on the corrections, before any of them was committed: 10 on publishing, 9 on content, 8 on lists and documents, 6 on structure and clarity. Three were found twice. "In the correction" means that it never reached `main`.

| Finding | What | Kind | Status |
|---|---|---|---|
| P1 | A slip in the properties of a private note moved the page tree | In the correction | `85b5aad` |
| P2 | The page of a note with a slip in its properties went to the trash when the note was moved during the publish | Older | `ddd84d6` |
| P3, P4 | The text of a withdrawn landing note stayed in Confluence after a failed request, or after a slip in its properties | Older | `1cc32aa` |
| P5, P6 | A note that its author withdraws during the publish was published when its properties had a slip, or when it was the landing note of a folder | Older | `cd786ce` |
| P7, lists-7 | A slip in a note that is opted in from outside the folder moved the tree. The results said that there is no README, when there is one that cannot be read | Older, in the correction | `85b5aad` |
| P8 | A note that takes the name of a renamed note during the publish also takes its page | Older | Not done, see below |
| P9 | The former page of a note that becomes the root landing note stays | Older | Not done, see below |
| P10, structure-2 | The page tree got its root from the caller, and a wrong one made it loop | Structure | `85b5aad` |
| content-1, clarity-1 | Tables that only the library knows switched the parser off for the rest of a long note | In the correction | `c217c05` |
| content-2, -6, -9 | The plugin had its own copy of the library's rule for tables, which differed in backticks, tabs and spaces. It now asks the library's rule | In the correction, older | `c217c05` |
| content-3 | Tabs in a quote in a list lost their width | In the correction | `4de9670` |
| content-4, -5, -8 | Two unrelated `$$`, a backtick in a formula, and an indented `$$` changed what counts as code | In the correction, older | `4e5def3` |
| content-7 | A lone carriage return stopped a note with code | Older | `1405f91` |
| lists-1 to -6 | The plugin's own reader of YAML lists lost patterns with a slip in them, or refused valid files. Obsidian's parser reads them now | In the correction, older | `511f575` |
| lists-8 | A sentence on title suffixes | Documents | `fec1cb0` |
| structure-1 | Looking for maths copied the note once for each code span | Efficiency | `4e5def3` |
| structure-3, clarity-2 | A batch decided twice whether a note has gone | Structure | `e9c0b8b` |
| clarity-3 | A helper for tests that three other tests wrote out by hand | Tests | `1324062` |

**Not done**

- **P8.** The plugin cannot tell this from a note whose text was replaced. It needs two renames in the seconds of one publish.
- **P9.** The page stays under the parent page with its old text, because the note now fills the parent page. Whether it should go is a rule that the specification does not have.

### Fourth round

40 findings on the corrections, now in their own commits on a local branch state (`1405f91`): 12 on publishing, 12 on exclusion lists, 10 on content, 6 on structure and tests. A sceptic confirmed all 34 of the first three areas. The sceptic for the last area broke off; three of its findings are the same as confirmed ones, and the other three were checked by hand. None of these states had reached `main`.

| Finding | What | Kind | Status |
|---|---|---|---|
| publish-1, quality-1 | The text of a withdrawn landing note could still stay, because an empty hash had two meanings | In the correction | `2df9c77` |
| publish-2 | The page of a new note that Confluence did not take in full was recorded nowhere | Older | `2df9c77` |
| publish-3 | With two landing notes at the top, a slip in the first let the second replace the text of the parent page | In the correction | `2df9c77` |
| publish-4, -5 | Notes in deeper folders did not follow when a folder above got another page. Notes stayed below the page of a landing note that had gone to another folder | Older | `2df9c77` |
| publish-6 | The advice for a title that is taken by a note that is not published did not help | Older | `2df9c77` |
| publish-7 | A slip in one note changes the titles that are made unique | Older | Better message, known limitation |
| publish-8 | A note with only `connie-publish:false`, without the space, was published, and its block replaced | Older | `2df9c77` |
| publish-9, -10 | The parent page keeps the text of a withdrawn landing note, and a note that moves there leaves its former page | Older | The results say so, known limitations |
| publish-11, lists-12, content-9, quality-4 | Rules without a test that fails without them | Tests | `085c4f4`, `582d032`, `2df9c77` |
| publish-12 | A note that is withdrawn between the look at its properties and the reading of its text was published | Older | `2df9c77` |
| lists-1, -2, -3, -6, -8 | Lists that a person would write were read as one useless pattern, so private notes were published: a single line under `exclude:`, commas, aliases, a lone carriage return, bullets in a text file | Older, in the correction | `582d032` |
| lists-4, -5, -10 | Good lists were refused, or refused with a message of the parser that does not say to use quotes | In the correction | `582d032` |
| lists-7, -9 | Quotes and backslashes in the settings box and in a text file | Older | `582d032`: refused with a message |
| lists-11 | The README named the wrong part of a folder's title | Documents | `582d032` |
| content-1, -3, -4, -5, -6, -7, -10, quality-3 | Where a formula starts and ends was worked out from the text, apart from the parser. Prices with `$$` in lists and tables became formulas, and a comment between them was published | In the correction, older | `085c4f4`: a block rule in the parser |
| content-2, -8, quality-2 | A table with a short header took in the block below it | In the correction, older | `085c4f4`: the library's own rule |
| quality-5, -6 | Two expressions that were written down twice | Structure | `085c4f4`, `2df9c77` |

### Fifth round

37 findings on the corrections of the fourth round, before they were committed: 7 on content, 11 on exclusion lists, 9 on publishing, 10 on clarity and documents. A sceptic confirmed all 27 of the first three areas. Three findings were found twice.

| Finding | What | Kind | Status |
|---|---|---|---|
| content-1 | An indented line right after a formula was read as code, and a list ended at a formula at the left margin. Comments were published and list items lost | In the correction | `085c4f4` |
| content-2 | A table with a line of dashes right under it became a heading | In the correction | `085c4f4` |
| content-3 | The first line of a formula was not checked for code | In the correction | `085c4f4` |
| content-4 | Tabs in a quote in a numbered list lost their width | In the correction, older | `085c4f4` |
| content-5, simplify-1 | In a note with a `$`, a link to a file with a backtick in its name was not found | In the correction | `085c4f4` |
| content-6, -7 | A line of dashes under a formula made a heading of it. A price in the title of a callout paired with one in its text | Older | `085c4f4` |
| lists-1, -7, -8, -9 | A list with a Windows path in quotes or with folded text published the notes without a word. A list in a published note was refused from the second publish on, because the plugin had written the page id into it. One pattern without a dash was refused | In the correction | `582d032` |
| lists-2, -11 | Two patterns on one line, such as `drafts/**, old/**`, and an accent typed as a separate character matched nothing | Older | `582d032` |
| lists-6, -10, simplify-2 | Messages that did not say what helps, or named the wrong setting | In the correction, older | `582d032` |
| lists-3, -4 | A pattern without `.md` names a folder, and `#` starts a comment | Intended | The README says so |
| lists-5 | A pattern that matches nothing is not reported | Older | Lines in curly quotes are refused. The rest would be a new feature |
| publish-1, -2 | A space after the dashes around the properties hid them: labels were lost, or a private note was published | In the correction, older | `2df9c77` |
| publish-3 | The page of a deleted landing note was not tried again after the first attempt | Older | `2df9c77` |
| publish-4 | The message about the parent page came on every publish, and a note on no page was not reported | In the correction, older | `2df9c77` |
| publish-7 | The blank page made for a landing note that is withdrawn in the seconds of its first publish stayed | Older | `2df9c77` |
| publish-5, -8, -9 | Needless page versions, a pinned landing page that moves after a slip, and a move that Confluence refuses each time | Older | Not done, see below |
| publish-6 | A held-back copy of a landing note keeps the first one in its place | Intended | None |
| simplify-3 to -10 | A wrong word in the report of the check, an error class in the wrong module, comments, a test that said what another one says, and two sentences in the documents | Structure, documents | `085c4f4`, `2df9c77` |

**Not done**

- **publish-5.** While a landing note is held back, or a note of a folder without a landing note is refused, some pages get new versions with the same text. The remedy that was proposed broke a recovery that works today. No text is lost or wrong.
- **publish-8.** A landing note with `connie-dont-change-parent-page: true` whose page someone has moved by hand, and that then gets a slip in its properties: its page goes back below the parent page. It takes all three together.
- **publish-9.** A pinned page that becomes the landing note of the folder it lies under. Confluence refuses the move, and the results say so on each publish until the pin is removed.

### Sixth round

16 findings on the corrections of the fifth round, before they were committed: 2 on content, 6 on lists and properties, 8 on clarity. A sceptic tried to refute each one, and tried the remedies in a copy. One finding was refuted, and five remedies were changed after that.

| Finding | What | Kind | Status |
|---|---|---|---|
| content-1 | Right after a formula, `2. ...` was text, and what is indented below it was code. A hidden comment in it was published | Older | `085c4f4`: a paragraph ends after a formula, as in Obsidian |
| content-2 | A line of dashes or equals signs, indented like code under a formula, put the plugin's internal marks on the page | In the correction | `085c4f4` |
| rules-1, -4 | In a list that is a note, patterns between the lines of dashes at the top were ignored. So were lines such as `* drafts/` and `[[drafts]]` | In the correction, older | `582d032`: refused with a message |
| rules-2 | The advice to write `?` for a special character was wrong for a backslash | In the correction | `582d032` |
| rules-3 | With a space after the dashes around the properties, the page number went into a second block. The next publish lost labels and title, and showed the properties as text | Older | `2df9c77` |
| rules-5 | The check said nothing about a note that every publish refuses | In the correction | `2df9c77` |
| rules-6 | A no-break space in a pattern matched nothing | Older | `582d032` |
| quality-1 | A YAML list with a no-break space is refused | Refuted | Obsidian has no such paths. The remedy would have published the notes, see rules-6 |
| quality-2, -4 | The simulated Obsidian took comments in the properties for headings. A rule on tabs had no test | Tests | `2df9c77`, `085c4f4` |
| quality-3, -5, -6, -8 | A wrong comment, a rule written twice, one name for two things, a loop over pairs of pairs | Structure | `582d032`, `2df9c77` |
| quality-7 | A condition that never decides | Structure | Not done. It says which text can hold a title |

With content-1 the rule in the parser got simpler than before: a formula ends its paragraph, and the special case for a line of dashes under it is gone.

### Seventh round

10 findings on the corrections of the sixth round, before they were committed: 3 on content, 7 on lists and properties. All were reproduced, and the remedies were tried in a copy.

| Finding | What | Kind | Status |
|---|---|---|---|
| content-1, -2 | While the formulas were read, a code block looked like a line of text. A formula after one in a list put the plugin's internal marks on the page, or was lost with its list item | In the correction | `085c4f4`: a code block that was taken out is still a block to the parser |
| content-3 | After a formula that opens at the end of a line of text, the next ones were read inside out, and a hidden comment was published | In the correction | `085c4f4` |
| rules-1 | In a note with a heading between two rules at its top, the page number was written in place of the heading. A landing note with `connie-publish:false` was published from the second publish on | In the correction, older | `2df9c77`: what is no properties is never written over |
| rules-2, -3 | In a list that is a note, a pattern in backticks, or after `*` and a no-break space, matched nothing without a word | Older | `582d032`: refused with a message |
| rules-4, -5 | The message about the properties of such a list was wrong for a slip in them, and `excluded: true` counted as a list. A rule between two parts of the list stopped the publish | In the correction | `582d032` |
| rules-6 | The advice for a backslash was wrong before a special character | In the correction | `582d032` |
| rules-7 | The check can name a note that is withdrawn while it runs | Older | Not done. The next check is right |

With these came one safety net: when the library takes a line for code that the plugin had read as text, the page shows the text and not the internal marks.

### Eighth round

8 findings on the corrections of the seventh round, 4 on content and 4 on properties and lists, and one more from comparing generated notes. All were reproduced.

| Finding | What | Kind | Status |
|---|---|---|---|
| content-1, -2 | Two dollar signs in a code span, or a price followed by a hidden comment, counted as the start of a formula when one stood below. What followed lost its code, or a comment was published | In the correction | `085c4f4` |
| content-3 | A line that the author starts with the private-use character U+E004 was taken for a code block | In the correction | `085c4f4` |
| content-4 | An image in text that only the library takes for code went missing without a word | In the correction | `085c4f4`: its name is shown |
| comparison | A formula that starts within a line of text and has a line such as `+ b` or `> 0` was torn apart | In the correction | `085c4f4`: such a formula is read as a whole, and both places that look for one use the same expression |
| rules-1 | Text below a block of comments at the top was deleted from the note when only the closing dashes had a space after them | In the correction | `2df9c77`: `blockAtTop` in `src/text.ts` alone decides what the block is |
| rules-2 | A block of comments between such dashes was missing from the first page and there on the second | In the correction | `2df9c77` |
| rules-3 | Links and code in a numbered exclusion list matched nothing without a word | Older | `582d032`: refused with a message |
| rules-4 | `connie-publish: false` does nothing in a block that never closes, that starts below an empty line, or that has four dashes | Older | Not done: that is no block of properties in Obsidian either. See the known limits |

While rules-1 was corrected, an older fault came to light: after two lines of dashes with nothing between them, the text down to the next line of dashes was missing from the page until the second publish. This is in `582d032`. The simulated Obsidian had the same fault. It also removed that text from the note, which the real one does not do.

### Ninth round

11 findings on the corrections of the eighth round: 7 on formulas, 4 on properties and lists. The reviewers ran every one.

| Finding | What | Kind | Status |
|---|---|---|---|
| maths-1, -2 | After a text with two dollar signs, a code block in a list counted as part of a formula when it had two dollar signs in it. So did any code block after a line that starts with them. The rest of the note became code, and hidden comments were published | In the correction | `085c4f4`: no formula goes on across the start of a code block |
| maths-3 | A comment that starts with `%%` on a line of its own, below a price, was published when it had a formula in it | Older, one form in the correction | `085c4f4` |
| maths-4 | A table without outer bars and with prices in its first column became a formula when the line above it had a price | In the correction | `085c4f4` |
| maths-5, -6 | A formula that starts within a line of text became a heading at a `=` alone on its line, and fell apart when it ended as in `\end{aligned}$$` | In the correction | `085c4f4` |
| maths-7 | A comment between two prices in one paragraph is published | Older | Not done: Obsidian also takes the two for a formula |
| top-1 | In a block that starts with dashes and a space, a line such as `# Meeting` was deleted from the note when the page number was written | In the correction | `2df9c77`: nothing is written, and the results say why |
| top-2 | In a note with a byte order mark, the page number went into a second block above the author's | Older | `2df9c77` |
| top-3 | Markdown links and quotes in an exclusion list matched nothing without a word | Older | `582d032`: refused with a message |
| top-4 | A sentence in the changelog about deleted text was wrong | In the correction | Corrected before the review ended |

The first form of the rule for headings made a long list of prices five times slower. The speed check showed it, and the rule now stops where the text stops.

### Tenth round

5 findings on the corrections of the ninth round, by one reviewer. They came after `085c4f4` had been pushed, so the fix has a commit of its own.

| Finding | What | Kind | Status |
|---|---|---|---|
| close-in-code, close-after-mark | Two dollar signs right after a word, in code or after another formula, ended a formula that began further up. A whole list item could go missing | In the correction | `ba9026c` |
| hidden-comment-published | The same in a comment, which was then published | Older, came back with the correction | `ba9026c` |
| closing-punctuation | A formula within a text that ends in a full stop or a comma fell apart at a line such as `- b` | In the correction | `ba9026c` |
| table-single-dash | A table with one dash in each cell of its second line could become a part of a formula | In the correction | `ba9026c` |

The generators had never put two dollar signs right after a word. One that does so found lost text in 1,934 of 58,000 notes before the fix, and in none after it. Nobody but the author has reviewed this last fix.

## 6. Verification

**Present state.** 613 tests, the type check, ESLint, Prettier and the build pass.

| Check | Result |
|---|---|
| The main corpus, three settings profiles, `0c5c3d0` against the present state | 3,369, 3,073 and 3,369 notes. No page differs in its place, labels, attachments or text. No note fails |
| A second publish of each | 0 requests that change something |
| The same, `8fbe398` against `0c5c3d0` | The differences of the intended corrections only |
| Random publishes with edits, moves and failures while they run | 10,000 scenarios in five modes, `1405f91` against the state after the fifth round: as good or better in every category. Blank pages left behind 135 → 72, private text published 5 → 0. 2,700 more after the sixth round and 1,200 more after the ninth: no difference |
| One failure at every place, and a stop and restart, `8fbe398` against `2a67bd9` | 1,278 of 1,278 and 144 of 144 end in the same state |
| Raw requests of the client | 55,882 the same, apart from the order of two parameters |
| Generated notes with an independent judge | 41,000 structured notes in the present state: 2 wrong pages. `1405f91` has 2,230, and none of its right pages became wrong |
| Generated notes, `1405f91` against the present state | 142,000 notes full of formulas, prices, comments and code: no page shows an internal mark. Of 30,000 with many prices, none loses a list item, 424 have a formula fewer than before and 4 show a comment more. Those that were read put a price next to an empty formula, or leave a comment open |
| Notes with every kind of block at the top | 6,720 notes, each published, changed and withdrawn in eight steps. Nothing that the author wrote is lost, except comments within the properties, which Obsidian itself removes |
| Generated exclusion lists | 270,000 lists before and after the sixth round, and 60,000 after the ninth. The only differences are the intended ones: some lists in notes are refused, and no-break spaces and a missing last line end are accepted |
| Stored settings of any shape | 20,000 random files lose nothing |
| Planted faults | 5,506 in the first state, 4,320 noticed. The rest was sorted into code without an effect and the gaps of tests-4 to -14. Of about 230 planted in the corrections, the tests notice all but a few that change nothing |
| Speed | A note with 6,000 paragraphs, code spans and a comment: 257 → 58 ms. The longest time for which Obsidian does not respond, with 1,500 notes: 1,437 → 131 ms |

**Size.** `src/` had 8,501 lines at `8fbe398` and 8,089 after the clean-up (`0c5c3d0`). With the corrections it has 8,632. `tests/pipeline.test.ts` has 1,143 lines, and stays one file: every test in it sends a short note through the same pipeline and compares the page, with the same few helpers.

**Known limits that stay**

- A slip in an exclusion list that still makes sense, such as `a/'`, looks like a real name. A pattern that matches nothing is not reported.
- A formula directly under a table, without an empty line, is shown in the last row of the table. In Obsidian it ends the table.
- `connie-publish: false` does nothing in a block that Obsidian does not take for properties: one that never closes, starts below an empty line, or has four dashes. The same goes for a block that an earlier version pushed below the page number. Such a note is published, and its page shows the line.
- When a landing note is withdrawn in a block with a space after its dashes, its heading can still become the title of its folder's page at the first publish. Its text is not published.
- A line such as `%% x %%` in a code block is left out when the code block starts a list item with a number other than 1, right under the title of a callout.
- A price such as `$$` at the end of a callout line can pair with one in the lines after the quote, when those are indented unevenly.
- `[[Page#About F# and more]]` is not found, but reported.
- When the root README becomes a blog post, the parent page keeps its text.
- A page that was deleted by hand in Confluence is made again only when its note is published.
- A note with a page of its own that becomes the landing note of a folder with a folder page is refused until one of the two pages is deleted.
- A note that is held back, below a landing note that is deleted and later replaced, can end one level too high.
- P8, P9 and publish-5, -8 and -9 of the fifth round above.

**Look again when**

- `@markdown-confluence/lib`, `markdown-it` or `markdown-it-table` gets another version. The plugin leans on their exact behaviour, see [the facts](../knowledge/knowledge.md).
- The plugin runs on the real server for the first time after this. The three things to look at are in [the hypotheses](../knowledge/hypotheses.md).
- `src/publishRun.ts` or `src/publishSet.ts` gets another duty. They hold the order in which a publish decides what may be overwritten or removed.
- A file in `src/` passes 1,000 lines.
