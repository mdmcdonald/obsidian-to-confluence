# obsidian-to-confluence

An Obsidian plugin (`confluence-integration` in `manifest.json`) that publishes a vault folder to Confluence Data Center 9.2 as a page tree. Atlassian Cloud is not a supported target. This is a fork of `aaronsb/obsidian-to-confluence`, and it wraps the abandoned, Cloud-first `@markdown-confluence/lib` 5.5.2.

The Data Center-native Python successor, `md2conf`, lives in a separate repository (see the Development section of `README.md`). This repository holds only the legacy Obsidian plugin, so do not add Python code here.

## Build and check

- Install with `npm ci --ignore-scripts`.
- Before you commit, all of these must pass: `npm test`, `npm run lint`, `npm run prettier-check`, `npm run typecheck` and `npm run build`.
- `npm test` bundles `tests/*.test.ts` into `dist-tests/` (`esbuild.test.mjs`) and runs them with `node --test`. The bundle replaces `obsidian` with `tests/support/obsidianStub.ts`.
- `npm run check:corpus -- <folder>` publishes a folder of real notes to the simulated Data Center twice, and fails when a note fails or the second publish changes anything. Run it before and after a change to what a page looks like, with `--save` and then `--compare`, and account for every difference. Real notes and their settings stay outside this repository, which is public.
- `npm run build` type-checks `src/` and `tests/`, and bundles `src/main.ts` into `main.js`. `main.js` is committed: rebuild and commit it whenever `src/` changes. `npm run dev` rebuilds on every change.
- Format with `npm run fmt` (Prettier: tabs, 120 columns). ESLint covers `src/` and `tests/`; Prettier also covers the `*.mjs` build scripts.

## Structure

- `src/main.ts`: the plugin entry point, with the commands. `src/dryRun.ts` is the check of links and titles: what it looks at and its report.
- `src/publishRun.ts`: one publish, from the choice of notes to the clean-up after deleted ones. `src/publishState.ts` holds the rules for its records: which note owns a page, which pages have lost their note, and which labels are the plugin's.
- `src/settings.ts`: `ObsidianPluginSettings`, its defaults and the migration of stored settings. `src/librarySettings.ts` makes what the library needs from them.
- `src/adaptors/obsidian.ts`: `ObsidianAdaptor`, which knows what the vault says: which notes are published, their text and properties, and the files they use.
- `src/publishSet.ts`: `PublishSet`, the notes of one publish or check. It works out what depends on all of them together, turns each into the page that the library publishes, and collects the diagnostics.
- `src/publishIndex.ts`: the title of every note and folder page, worked out from the whole publish set. `src/linkResolver.ts` decides where each link goes and names the files to attach, `src/propertyLists.ts` reads the two settings that list properties, `src/metadataPanel.ts` makes the metadata panel and `src/taxonomyLabels.ts` the labels from them, and `src/publishHash.ts` decides whether a note has changed.
- `src/StructuredPublisher.ts`: publishes one batch and keeps the page tree, which `src/folderTree.ts` builds with a page for every folder. `src/pagePreflight.ts` decides which page every note is written to and makes the missing ones, so that one bad page cannot fail its batch and no note takes over a page that is not its own. `src/reparent.ts` plans the moves of pages that are not under their folder, `src/rootLanding.ts` decides whether the parent page may be written, and `src/orphanPages.ts` reports or trashes the pages of deleted notes.
- `src/DataCenterClient.ts`: the Data Center HTTP client, with retries from `src/retry.ts` and errors from `src/httpError.ts`. `src/dataCenterRequest.ts` and `src/dataCenterResponse.ts` translate between Data Center and the Cloud shapes the library uses, and `src/connection.ts` checks the address and the token. `src/AdfToStorageFormat.ts` converts the library's ADF into storage format.
- `src/obsidianPreprocess.ts`: the order of the passes that turn Obsidian syntax into Markdown the library reads correctly. The passes are in `src/comments.ts`, `src/quoteBlocks.ts` (quotes and callouts), `src/maths.ts`, `src/linkSyntax.ts` (links and embeds) and `src/nestedBlocks.ts` (tables, and headings and rules in lists).
- `src/sentinels.ts`: how those passes tell `src/AdfToStorageFormat.ts` about links, images, code spans, maths and quotes, as marks in the text that the library lets through. `src/parsedPage.ts` completes the page after the library has parsed it, and `src/missingText.ts` finds text that the library lost.
- `src/markdownBlocks.ts`: the block structure of a note, read with the same parser as the library, and Obsidian's own rule for a formula between two `$$`. `src/maskedMarkdown.ts` takes the code out of a note, so that no pass changes it.
- `src/ConfluenceSettingTab.ts` and `src/CompletedModal.tsx`: the user interface.
- `src/MermaidPngRenderer.ts` draws Mermaid diagrams on a canvas, with the Mermaid that comes with Obsidian, and `src/mermaidSvg.ts` prepares their SVG for that.
- `src/diagnostics.ts` has every kind of problem that is reported to the author. `src/paths.ts`, `src/text.ts`, `src/plainText.ts`, `src/collections.ts` and `src/breather.ts` are small helpers.
- Modules without an `obsidian` import, such as `titleResolution.ts`, `publishFilter.ts` and `dryRun.ts`, hold the logic that `tests/` covers.

## Conventions

- Do not modify `@markdown-confluence/lib`. All behaviour lives in `src/`.
- Keep `markdown-it` and `markdown-it-table` at the exact versions that `@markdown-confluence/lib` uses. Other versions see different blocks in the same note.
- Test what a page looks like through `render` in `tests/support/pipeline.ts`, which runs a note through every step up to storage format.
- Put new logic in a module under `src/` that does not import `obsidian`, and test it in `tests/<module>.test.ts` with `node:test` and `node:assert/strict`, as `tests/folderTree.test.ts` does. Keep Obsidian-dependent code thin.
- Test what a publish does to Confluence through `tests/support/pluginHarness.ts`, which runs the real plugin against an in-memory vault and the simulated Data Center, as `tests/deletedNotes.test.ts` does.
- Before you add a setting, look for a value that suits everyone. The settings page had 44 rows and has 18, which `tests/settingTab.test.ts` counts. A new setting needs a default in `DEFAULT_SETTINGS` in `src/settings.ts` that suits a new vault, a line in `carriedOver` there if a vault had another choice before, and a place in `src/ConfluenceSettingTab.ts`. If it changes pages without changing their Markdown, add it to `RENDER_SETTINGS` in `src/publishHash.ts`.
- When a change alters the rendered output, bump `PUBLISH_HASH_SCHEMA_VERSION` in `src/publishHash.ts`, so that skip-unchanged republishes the affected pages.
- Report anything the user must act on through `UploadResults` (`src/publishResults.ts`) and the completion modal, not only on the console.
- To release: set the version in `manifest.json`, `package.json` and `package-lock.json`, move the `## Unreleased` entries of `CHANGELOG.md` under the version, and run every check. Then tag that commit with the bare version, such as `6.0.0`, because Obsidian expects the tag to equal the version in the manifest. Make a GitHub release from the tag with `main.js` and `manifest.json` attached.
- This repository is public. Do not name the main corpus, its folders or its titles, or the server, in code, tests, documents or commit messages. Invent examples.
- Background: `docs/settings-and-properties-spec.md` (the settings, and how properties become a panel, links and labels), `docs/navigation-publishing-spec.md` (navigation features F1 to F13) and `docs/codebase-audit.md` (Data Center 9.2 risks).

## Knowledge layer
<!-- dotty:knowledge-layer -->
How these are used is set out in the global instructions. Paths are relative to the repository root.

| Kind | Location |
|---|---|
| Facts | `docs/knowledge/knowledge.md` |
| Hypotheses | `docs/knowledge/hypotheses.md` |
| Rules | `docs/knowledge/rules.md` |
| Quality criteria | `docs/knowledge/quality-criteria.md` |
| Decisions | `docs/decisions/YYYY-MM-DD-topic.md` |
| Glossary | `GLOSSARY.md` |
| Reviews (system reviews, thermo-nuclear ledgers, preflight records) | `docs/reviews/`; the 11 July 2026 Data Center 9.2 audit is `docs/codebase-audit.md` |
| Claude Code auto-memory | `~/dotty/claude/memory/obsidian-to-confluence/` |
