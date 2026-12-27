---
date: 2026-12-24
previous_review: none
commits_in_window: 157
---

# System review — 2026-12-24

Repo: obsidian-to-confluence at `00aebf0`. Days since last review: there was none, so the window is the whole history. Files inspected: `AGENTS.md`, the three files in `docs/knowledge/`, both decisions, the tidy-up review, `docs/codebase-audit.md`, `docs/navigation-publishing-spec.md` and the seven files of the auto-memory.

The layer was written on one day (`84c1061`) by the session whose work it describes. So its claims were not taken on trust: the library's behaviour was run, Obsidian's rules were read again in the app's code, and Atlassian's pages were fetched again.

## Previous open items

None. The open items of the July audit have their own status table at the top of `docs/codebase-audit.md`.

## Rules

- AMEND: Do not guess about the owner's server. `24e7962` broke it by writing tables into list items, untested, and was right to: the library dropped the whole item. The rule now states that exception. "Removed the page tree" now says "flattened", which is what `adf8fd0` describes.
- KEEP: Count what is not a word. Upheld in `d444c68`, and again in the comparisons for `46387c0`.
- AMEND: Pass a mark through the library instead of a new node. It did not say that an address takes in a mark that touches it, which was fixed in `46387c0`.
- KEEP: Look in the history before you delete code that seems unused. Upheld in the status table of the audit, which keeps the move route.

## Hypotheses

- KEEP: The server honours the start number of a list. Test at: a page saved with `<ol start="4">`. Evidence against it added from CONFSERVER-46419.
- KEEP: The server keeps tables and headings inside a list item. Test at: one published note with both.
- KEEP, reworded: The code macro shows an error for a language that it does not know. Test at: a page with `nosuchlanguage`, `text` and `cpp`. It said that `gherkin` was the only doubtful name. The documentation does not list `text` or `cpp` in that form either.

No hypothesis has a confirmation, and none can get one without the real server.

## Facts

Of 20 facts, 13 hold as written and 7 are amended, one of them because of a wrong number. Four are new.

- AMEND, wrong number: numbered lists that lose their start. It said 624 of 2,885 lists "in the corpus". That is the count for 3,904 notes. In the corpus it is 9 of 572.
- AMEND: a cell `1)` loops for ever only without spaces and with another row below. A cell `+` does so too, which was not known. The code covers both.
- AMEND: the library takes over a page with the right title only below the parent page. Elsewhere it throws (`TreeConfluence.js:138-142`).
- AMEND: the code mark does not exclude every mark, only links, colours and font styles.
- AMEND: "confirmed live" for the move route cited `2cf4b62` and `403dff0`, which only say that a test run would tell. The confirmation is in the owner's notes.
- AMEND: titles that differ in case. The two tickets show the behaviour but do not state a rule.
- AMEND: the `git grep` fault, and the introduction to Obsidian's rules, now name the version that was looked at.
- ADDED: the library drops list items and quotes that hold a table, a heading or a rule. It loops for ever on an image in a callout with something after it. The server answers 405 to two endpoints (`49760f1`, `5f4b111`). All of this was only in the private memory.

## Decisions

- HOLDS: `docs/decisions/2026-12-24-one-publisher.md`. Five test files cover the flat mode, and 2,327 notes publish in it without a failure.
- WEAKENED: `docs/decisions/2026-12-24-marks-through-the-library.md`. The reason "a mark survives whatever stands around it" is not true next to an address (`46387c0`). The decision itself stands.

## Quality criteria

`docs/knowledge/quality-criteria.md` does not exist, although `AGENTS.md` names it. The history gives four candidates:

- NEW CANDIDATE: somebody who did not write a change to what a publish writes, moves or deletes has tried to break it against the simulated server. Seen in `4838a99`, `6b9cbae`, `448d717` and `46387c0`: 15 faults that the tidy-up made itself, found only by its reviewers.
- NEW CANDIDATE: the pages of the corpus are compared before and after in all three modes, and every difference is explained. Seen in `d444c68`.
- NEW CANDIDATE: a second publish of the corpus skips every note. Seen in `911073f`: until then, every note was published on every run.
- NEW CANDIDATE: every new rule has a test that was seen to fail without it. Seen in `ffe2332`: six rules had none.

## Layer and budgets

| File | Budget | Actual | Cut |
|---|---|---|---|
| `rules.md` | 150 lines | 27 | none |
| Hypotheses | 20 | 3 | none |
| Quality criteria | 15 | 0 | none |
| `knowledge.md` | 300 lines | 41 | none |

- `GLOSSARY.md` does not exist. `AGENTS.md` sends the reader to section 1 of the navigation specification instead, which defines its terms by `isPublishable()` and `publishTitleByPath`. Neither is in `src/` any more.
- The scripts that publish and compare the corpus are in no repository. They are in the temporary folder of one session. Without them nobody can check two of the four criteria above.
- The corpus was the smaller of two folders. This review published both, 2,327 notes, in all three modes: no failure, and the second publish skipped every note.
- `retired.md` was not made, because nothing was retired.

## Memory and promotion

- PROMOTE TO GLOBAL: none. Both `feedback` memories are already there.
- DELETE (duplicate): `feedback-check-deleted-code-during-refactor`. In the global instructions ("check what deleted code did") and `rules.md`. Its example is in the comment at `src/mermaidSvg.ts:60`.
- DELETE (duplicate): `feedback-dont-blame-environment-without-proof`. In the global instructions, in the same words.
- DELETE (stale and duplicate): `reference-mdconfluence-lib-builtin-plugins`. It describes `detectCallout()`, which went in `24e7962`, and wikilinks that reach the converter, which its own last line denies. What is still true is in `knowledge.md`.
- STALE: the corpus memory counts 2,107 notes, measured in May. There are 2,327.
- TRIM: `reference-mdconfluence-publish-internals` repeats `knowledge.md`, except for the server's address, the owner's wish for short hash codes and the root of the tree, and the advice on NUL bytes.
- KEEP: `reference-confluence-dc-storage-format`. Its facts have no dates.

## Contradictions

- The rule on the server vs `24e7962`. The rule yields, and now has an exception.
- The fact on numbered lists vs the memory. The fact yields: the memory names the larger set.
- The reasoning on marks vs the fact on addresses. The decision yields.
- The specification vs the corpus memory on what the plugin is mainly for. The specification names a vault with about 2,700 pages, the memory two folders of another repository. Open: only the owner knows.

## Needs the user's decision

1. Create `quality-criteria.md` with the four candidates.
2. Put a corpus check into the repository, with the folder as an argument, so that criteria two and three can be checked. It would replace the temporary scripts.
3. Take private names out of `docs/navigation-publishing-spec.md`. This repository is public. Done: the document has had invented examples since 24 December 2026, and the history since 27 December 2026, when it was rewritten.
4. Write `GLOSSARY.md` from the present code, and point `AGENTS.md` to it alone.
5. Delete three memories, trim one and correct one, as listed above.
6. Correct one sentence in the decision on marks.
7. Say which notes the plugin is mainly for.

## Changes made

- `docs/knowledge/knowledge.md`: seven facts amended, four added.
- `docs/knowledge/rules.md`: two rules amended.
- `docs/knowledge/hypotheses.md`: evidence added to all three, and one reworded.
- `REFACTOR.md` and `docs/screenshots/` deleted at the owner's request, with the paragraph of the audit about the pictures.

## Headline

The layer is small and mostly true, but it is one day old, a third of its facts needed correcting, and the checks behind its strongest claims cannot be repeated from the repository.
