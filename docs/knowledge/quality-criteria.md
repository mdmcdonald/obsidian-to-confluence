# Quality criteria

Check these before you call a substantial change complete, and name the ones you checked. When one catches a fault, add a dated line that starts with `Triggered`. When a fault gets past one, add a line that starts with `Escaped`.

## Someone else has tried to break it

A person or an agent that did not write a change to what a publish writes, moves or deletes has tried to break it against the simulated Data Center.

- Escaped 2026-12-24 (`4838a99`, `6b9cbae`, `448d717`, `46387c0`): the tidy-up made 15 faults of its own, and only its reviewers found them.
- Triggered 2026-12-24 (`9fce9a3`): pages made by hand lost their text to a folder with their title, and a blog post as landing note stopped its whole folder. The 507 tests, the corpus and 39 mutations had shown nothing.

## Every difference in the main corpus is explained

The pages of the main corpus have been compared before and after a change to the pages, with `npm run check:corpus`, and each kind of difference has a reason that the change intended.

- Escaped 2026-12-24 (`d444c68`): a change lost images and line breaks, and wrote hexadecimal code into pages. The tests had passed.
- Triggered 2026-12-24 (`9fce9a3`): while that commit was made, a change that kept excluded files from being attached would have taken 37 scripts off 18 pages, against the intention of the corpus. It was withdrawn.

## A second publish sends nothing

A second publish of the main corpus skips every note. `npm run check:corpus` fails otherwise.

- Escaped 2026-12-24 (`911073f`): until then, every note was sent again on every run.

## Every new rule has a test that fails without it

Each new rule has been taken out of the code once, and a test noticed.

- Escaped 2026-12-24 (`ffe2332`): six rules had no such test.
- Triggered 2026-12-24 (`a331059`): two of 39 rules had none, one because its test put the notes in the wrong order.
