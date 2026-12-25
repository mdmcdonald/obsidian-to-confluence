# Obsidian to Confluence

The plugin publishes notes from an Obsidian vault as a tree of pages in Confluence Data Center. These are the words that its code, settings and documents use for that.

## Notes

**Publish folder**:
The folder of the vault that is published, or the whole vault. The setting is called "Folder to publish".

**Publish set**:
Every note that a full publish covers, whether it has changed or not.
_Avoid_: publishable files

**Excluded note**:
A note that its author chose not to publish, by an exclusion pattern or in its own properties. Its page is treated as that of a deleted note.
_Avoid_: held-back note, filtered note

**Held-back note**:
A note that is not published now although nobody excluded it: it is outside the publish folder, it cannot be read, or its properties say that it is a blog post. It keeps the page that it has.
_Avoid_: excluded note, skipped note

**Unchanged note**:
A note in the publish set whose page would come out the same as last time, so nothing is sent for it. The results call it "skipped".

**Main corpus**:
The private collection of a few thousand notes that the plugin is mainly for, and that every change to the pages is compared on. Nothing in this repository names it.
_Avoid_: the vault

## Pages

**Parent page**:
The Confluence page, given in the settings, that all others are published below. The plugin did not make it and never removes it.
_Avoid_: root page

**Root**:
The deepest folder that holds the whole publish set, and the notes that would be in it if they could be read. The page tree starts there. It has no page of its own, because the parent page stands for it.

**Folder page**:
The page that stands for a folder, with the pages of its notes and folders below it.
_Avoid_: container page

**Landing note**:
The note that gives a folder page its title and text: the index or README note of the folder, or the one with the folder's name.
_Avoid_: landing file, index file, landing page

**Root landing note**:
The landing note of the root. It is written into the parent page if the settings allow it, and is an ordinary note otherwise.

**Plain title**:
The title that a note asks for, before anything is added to make it unique in the space.

**Short code**:
What is added to the plain titles of notes that share one, made from the path of each. Folders that share a title get the title of the folder above in front instead, and a short code only when that is not enough.
_Avoid_: hash code

**Owner**:
The one note that a page belongs to. No other note is ever published over it.

**Orphan**:
A page whose owner was deleted or is excluded now. Depending on the settings it is left alone, listed, or moved to the trash.

## Properties

**Property**:
One entry in the block at the top of a note.
_Avoid_: frontmatter field, metadata

**Metadata panel**:
The table of properties at the top of a page.

**Property list**:
A setting that names properties, one on each line, for the metadata panel or for the labels.

**Reverse property**:
An entry of the property list that shows not the note's own property, but the other notes that name this one in theirs.

**Id**:
The name that a note has in its `id` property, by which others can refer to it. The number of its Confluence page is the **page id**, which is something else.

**Vocabulary**:
The tags that may become labels.
_Avoid_: allowlist, taxonomy

**Owned label**:
A label that the plugin put on a page. It may take these away again, and never one that was on the page before, unless it has no publish record of that page.

## Publishing

**Publish record**:
What the plugin remembers of the last publish of a note: its page, what the page looked like, and the owned labels.

**Batch**:
Notes that are published at the same time. The records are saved after each.

**Check**:
A run that finds problems with links and titles, and sends nothing. Also called a dry run.

**Diagnostic**:
A problem that the author can do something about, listed in the results and in the report of the check.

**Mark**:
A piece of text that stands for a link, an image, code, maths or a quote on its way through the publishing library, which would damage the real thing.
_Avoid_: placeholder

**Simulated Data Center**:
The stand-in for Confluence that the tests and the corpus check publish to.
_Avoid_: mock server
