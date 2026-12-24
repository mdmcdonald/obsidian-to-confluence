# Notes are always published in the folder tree

## Decision

Every folder of the publish set is a page, and every note is below the page of its folder. There is no setting to turn that off. `StructuredPublisher` publishes every page, and the library's `Publisher.publish` is not used.

## Context

"Preserve folder structure" had an off position, which put every note directly under the parent page. The owner publishes the main corpus with folders, and asked for a settings page without what the plugin does not need.

The off position used to go through `Publisher.publish`. That route converts notes itself, so nothing the plugin does after the conversion reached the page. Earlier on the same day one publisher took over both positions, and the setting stayed, because people might rely on it.

## Alternatives considered

- **Keep the setting, with one publisher and two trees.** This was the earlier decision.
- **Keep both routes** and repeat each correction in the second one.

## Reasoning

- The structure of the publish set was optional in every module that asks about titles, links or parents, only for this setting. Each of them had a second answer to write and to test.
- Two positions had already come to give different pages for the same note, and no test had noticed (`1f5d621`, fixed in `8a5b13f`).
- The earlier reason to keep it was a guess about other people. No other user is known.

## Trade-offs accepted

- A vault that was published with the setting off gets a page for every folder, and its notes move below them. The change log says so.
- A folder of hundreds of notes that someone wants flat has to be flat in the vault.

## Supersedes

`docs/decisions/2026-12-24-one-publisher.md`
