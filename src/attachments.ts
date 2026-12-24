/**
 * The files that a page links to and that are attached to it (F4c), such as a script, a
 * schema or a CSV. The link then becomes `<ac:link><ri:attachment .../></ac:link>`.
 * Images are not here: the library uploads them, under names of its own.
 *
 * Attachment names are unique within a page, so two files with one name have to be told
 * apart, in the same way every time.
 */
import { shortHash } from "./text";

/** One file to upload as an attachment of one page. */
export interface AttachmentRequest {
	/** Vault path of the source file. */
	vaultPath: string;
	/** Name the attachment is stored (and referenced) under on the page. */
	filename: string;
}

/**
 * Decide the attachment name a vault file gets on a given page.
 *
 * The plain basename is used wherever it is free, because that is the name the
 * reader sees in the Attachments list. When two distinct vault files on the
 * same page share a basename, the later one gets a stable path-derived prefix
 * so the link never silently points at the wrong file.
 *
 * `claimed` maps filename → vaultPath and is mutated, so a caller can walk a
 * page's links in order and get stable, collision-free names.
 */
export function attachmentNameFor(vaultPath: string, claimed: Map<string, string>): string {
	const base = vaultPath.split("/").pop() || vaultPath;
	const existing = claimed.get(base);
	if (existing === undefined) {
		claimed.set(base, vaultPath);
		return base;
	}
	if (existing === vaultPath) return base;

	const prefixed = `${shortHash(vaultPath)}-${base}`;
	const prefixedOwner = claimed.get(prefixed);
	if (prefixedOwner === undefined) {
		claimed.set(prefixed, vaultPath);
		return prefixed;
	}
	// Same path already claimed the prefixed form; otherwise (a genuine hash
	// collision) keep extending deterministically.
	if (prefixedOwner === vaultPath) return prefixed;
	let candidate = prefixed;
	while (claimed.has(candidate) && claimed.get(candidate) !== vaultPath) candidate = `_${candidate}`;
	claimed.set(candidate, vaultPath);
	return candidate;
}
