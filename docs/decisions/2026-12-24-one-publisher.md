# One publisher for both settings of "Preserve folder structure"

## Decision

`StructuredPublisher` publishes every page. When "Preserve folder structure" is off, `buildFlatTree` (`src/folderTree.ts`) puts every note directly under the parent page and makes no folder pages. The library's `Publisher.publish` is not used.

## Context

With the setting off, notes went through `Publisher.publish`. That route converts notes itself, so nothing the plugin does after the conversion reached the page. It also made folder pages for each batch, which contradicts the setting. In the corpus, two of those silently replaced notes of the same title.

## Alternatives considered

- **Keep both routes** and repeat each correction in the second one.
- **Remove the setting** and always publish the folder structure.

## Reasoning

- Two routes had already come to give different pages for the same note, and no test had noticed (`1f5d621`, fixed in `8a5b13f`).
- The setting is documented and people may rely on it, so it stays. One route with two trees is the smaller change.

## Trade-offs accepted

- Someone who published with the setting off finds notes moved directly under the parent page. The folder pages that the library made stay in Confluence and must be deleted by hand.

## Supersedes

Nothing.
