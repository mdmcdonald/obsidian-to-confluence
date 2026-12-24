# Reviews of the December 2026 tidy-up

24 December 2026. Base `8904949`. The tidy-up is `778f80f` to `46387c0` on `main`.

Four reviews checked it. Each reviewer worked on an exported copy of the revision, and wrote and ran probes against the real plugin with the simulated Data Center in `tests/support/`. Every finding below was reproduced again before it was fixed.

| Review | Revision | Question |
|---|---|---|
| Safety | `c4fa206` | Can a publish harm a page, or lose track of one? |
| Content | `c4fa206`, again at `f3daead` | Does the page show what the note says? |
| Maintainability (`thermo-nuclear-code-quality-review`) | `c4fa206` | Is the structure sound? |
| Final check, safety and content | `3a5aaeb` | What did the fixes for the first three break? |

## What nobody could test

- A real Data Center or a real Obsidian. The simulated server answers as Atlassian's documentation and earlier observations say.
- Attachments and diagrams while the server fails, and pages with more than 50 attachments.
- A landing note that is a blog post.
- Real notes with images. The corpus has none, so images rest on written tests.
- Security and speed had no review of their own. Conversion time was only checked on the corpus and on one long note.

## Maintainability: scope ledger

1. **Reviewed state:** `main` at `c4fa206` against `8904949`.
2. **Read in full:** all 45 files in `src/`, four files in `tests/support/`, `tests/dcNesting.test.ts`, the build configuration, `README.md`, `AGENTS.md`, the Unreleased section of `CHANGELOG.md`, the audit and the navigation specification.
3. **Scanned only:** the other tests, and `Publisher.js` and `TreeConfluence.js` of the library.
4. **Not reached:** a real Data Center, Obsidian, the look of the screens, the rest of the library, and the statements in `CHANGELOG.md` about earlier behaviour.
5. **Findings:**

   | Finding | Status |
   |---|---|
   | A1. A changed library default made the page settings form show the wrong value | Fixed, `b24e174` |
   | A2. The tree starts at the common folder of the published notes, not at "Folder to publish" | Settings text fixed and the lost root landing reported, `b24e174`. The root itself is the owner's decision, because changing it moves existing pages |
   | A3. `buildTree` made three passes and hid its types behind `any` | Fixed, `f3daead` |
   | A4. `ObsidianAdaptor` held the state of a run | Fixed, `f3daead` |
   | A5. The converter kept its options in module variables | Fixed, `3a5aaeb` |
   | A6. `Mark` and `PageLink` were bags of optional fields | Fixed, `3a5aaeb` |
   | A7. `LinkDiagnostic` had outgrown its name | Fixed, `3a5aaeb` |
   | A8. A row in the results window never said anything | Fixed, `b24e174` |
   | A9. Small duplicates and leftovers | Fixed, `b24e174` to `3a5aaeb` |
   | B. Settings, messages and comments that did not match the code | Fixed, `b24e174`, `3a5aaeb` |
   | C. About ten wrong statements in the documents | Fixed, `b24e174` |

6. **Evidence at `c4fa206`:** 426 tests, lint, type check and formatting passed, and a fresh bundle was identical to `main.js`. No file is over 1,000 lines. The verdict was: no structural regression, approval once A1 to A4 are fixed or justified.
7. **Review again after:** a change to where the tree starts, to `buildTree`, or to what the publisher and the adaptor ask of each other.

## Safety: what is left

The safety findings were fixed in `4838a99`, and those of the final check in `448d717`. README, "Which pages can be overwritten", describes the result. These cases remain:

- **A generated folder page has no record.** When its last note goes, the page stays. After a change of parent page, a folder page under the old parent is refused, and the results say what to do.
- **Trash mode does not look at who edited a page.** A page whose note is gone goes to the trash, also when a person has edited it since the last publish.
- **A folder without a landing note takes over a page** with its title below the parent page, when the publishing account made that page by hand.
- **Three or more notes that exchange titles** in a circle need a temporary title by hand. The results name them.
- **Turning the root landing on** leaves the page that the root README had before.
- **After a change of address,** a note that was renamed between the last publish and the change gets a second page. Pages of notes deleted in that time are not tracked.
- **A note renamed while its first publish runs** leaves its first page behind. The results say so.
- **An upgrade in an unusual state.** If, before the update, both the root README was deleted and the parent page changed without a publish, trash mode removes the old parent page.

## Content: what is left

The content findings were fixed in `6b9cbae`, and those of the final check in `46387c0`. These cases remain:

- Numbered lists start at 1 ([hypothesis](../knowledge/hypotheses.md#the-server-honours-the-start-number-of-a-list)).
- `%%` in two cells of a table is a comment, so the cells between them go.
- The metadata panel shows ids as readable text: `SE-001` becomes `SE 001`.
- An image inside a link is shown without the link.
- `[[Page#Heading#Subheading]]` leads to the first heading on the page with the name of the last part.
- The second paragraph of a footnote is shown as code, because it is indented.
- A heading with block maths in it, used as a title, shows the formula as written.
- A link that does not work, with bold text in it, can be reported in two pieces.
- Text put together at random, such as a link whose text starts a code block, can still show the inside of a mark. In 330,000 random texts this happened 17 times. It happens in none of 9,126 real notes.

## Final check

Two reviewers looked at `3a5aaeb` with the question what the fixes had broken.

**Safety: 13 findings, all fixed in `448d717`.** Four of them were made by the tidy-up itself. The reviewer's generated publishes were run again on the result: 33 of 700 wrote the wrong text on the parent page before, and none after. Pages that another person had edited last were moved in 6, and none after. In the 6 cases that still count as "wrong place", the page was last edited by someone else, so it stays by rule.

**Content: 19 findings.** Five of them were made by the tidy-up itself.

| Findings | Status |
|---|---|
| 1 to 15 and 17 | Fixed in `46387c0` |
| 16, 19 | Limitations, listed above |
| 18. A byte order mark at the start of a note | Not a defect. Obsidian removes it |

The tidy-up's own regressions were on `main` for some hours of 24 December 2026, between `24e7962` and the commits named here. A copy of `main.js` from that time should be replaced.

Evidence at `46387c0`:

- 511 tests, lint, type check and formatting pass, and the committed `main.js` is a fresh build.
- The new rules were broken on purpose, 30 in the safety fixes and 49 in the content fixes, one at a time. A test notices each of them.
- The corpus gives the same pages as at `3a5aaeb`, and a second publish skips all 855 notes.
- So do 9,126 local notes, the corpus among them, when they are converted without a publish.
- 12,000 generated notes, whose right result is known, give the right page.
- 700 generated publishes with all of the reviewer's operations found nothing beyond the cases listed under Safety, and pages that a person had edited last.
- A note of 150 KB with 500 comments of several lines each converts in 0.1 seconds. With 500 single `%%` it takes 2 seconds.
