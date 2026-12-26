# Quality criteria

Check these before you call a substantial change complete, and name the ones you checked. When one catches a fault, add a dated line that starts with `Triggered`. When a fault gets past one, add a line that starts with `Escaped`.

## Someone else has tried to break it

A person or an agent that did not write a change to what a publish writes, moves or deletes has tried to break it against the simulated Data Center.

- Escaped 2026-12-24 (`7dbf406`, `c88c3a2`, `139056f`, `b6a8551`): the tidy-up made 15 faults of its own, and only its reviewers found them.
- Triggered 2026-12-24 (`d44adef`): pages made by hand lost their text to a folder with their title, and a blog post as landing note stopped its whole folder. The 507 tests, the corpus and 39 mutations had shown nothing.
- Triggered 2026-12-24 (`d5c30a4`, `e9c0b8b`, `3d04e81`, `01a0197`): five regressions of the clean-up of the whole code. The tests, the corpus and 4,000 random vaults had shown nothing. The same reviewers found eleven older faults.
- Triggered 2026-12-24 (`c217c05`): a correction made the parser take the rest of a note for the inside of a table, so the note lost its title. It was found before the commit. The generated notes had been too short, and nothing compared the titles.
- Triggered 2026-12-25 (`85b5aad`, `511f575`, `c217c05`, `4de9670`, `4e5def3`): the first form of these corrections had eleven faults of its own, and none was committed. Three of them imitated a rule of the library or of YAML. The final form asks the original.
- Triggered 2026-12-25 (`085c4f4`, `582d032`, `2df9c77`): a fourth look at the corrections had 40 findings, and 34 of them were confirmed by a second reviewer. The plugin worked out where a formula ends without the parser, and it published private notes for lists such as `drafts/, old/`. Both are now left to the original rule, or refused.
- Triggered 2026-12-25 (`2df9c77`): random vaults, the version before against the version after, showed that a landing note with a slip got a second page. 578 tests had not.
- Triggered 2026-12-25 (`085c4f4`, `582d032`): a fifth look, at the corrections of the fourth, found three new faults in them. An indented line after a formula put hidden comments on the page, a table with a line of dashes under it became a heading, and an exclusion list with a Windows path in quotes published private notes. None had been committed.
- Triggered 2026-12-26 (`085c4f4`, `582d032`, `2df9c77`): a sixth look found three more in the corrections of the fifth, among them patterns that were ignored without a word, and four older faults. Since every round of corrections had faults of its own, a correction needs a look by somebody else as much as the first change did.
- Triggered 2026-12-26 (`085c4f4`, `2df9c77`): the seventh and the eighth look found thirteen more in corrections that were not committed yet. The plugin's internal marks were on a page after a code block in a list, two dollar signs in a code span started a formula, and text was deleted from a note when only its closing dashes had a space after them.
- Triggered 2026-12-26 (`085c4f4`): generated notes, the last commit against the present state, showed formulas torn apart by a line such as `+ b`. Reviewers and 604 tests had not.
- Triggered 2026-12-26 (`085c4f4`, `2df9c77`): a ninth look found that the correction of those formulas took a code block in a list for a part of one, and that a heading was deleted from a note as if it were a comment. The generators that had been used until then never put a code block behind a list marker.
- Escaped 2026-12-26 (`085c4f4`, fixed in `ba9026c`): the correction was pushed before its reviewer had finished. Two dollar signs right after a word in code ended a formula further up, and a list item could go missing.

## Every difference in the main corpus is explained

The pages of the main corpus have been compared before and after a change to the pages, with `npm run check:corpus`, and each kind of difference has a reason that the change intended.

- Escaped 2026-12-24 (`8a5b13f`): a change lost images and line breaks, and wrote hexadecimal code into pages. The tests had passed.
- Triggered 2026-12-24 (`d44adef`): while that commit was made, a change that kept excluded files from being attached would have taken 37 scripts off 18 pages, against the intention of the corpus. It was withdrawn.

## A second publish sends nothing

A second publish of the main corpus skips every note. `npm run check:corpus` fails otherwise.

- Escaped 2026-12-24 (`9dc3012`): until then, every note was sent again on every run.

## Every new rule has a test that fails without it

Each new rule has been taken out of the code once, and a test noticed.

- Escaped 2026-12-24 (`17b9c9c`): six rules had no such test.
- Triggered 2026-12-24 (`8cf57b7`): two of 39 rules had none, one because its test put the notes in the wrong order.
- Escaped 2026-12-24 (`afe23ca`): the clean-up had taken the test away from three rules that kept their code. 5,506 planted faults showed it. A short cut around a rule, or a list that became a map, can leave a test that no longer fails.
