import { test } from "node:test";
import assert from "node:assert/strict";

import {
	baseName,
	commonFolderOf,
	foldersAbove,
	isPathInFolder,
	parentOf,
	relativeTo,
	resolveRelativePath,
	splitPath,
	vaultPath,
} from "../src/paths";

test("a path is read part by part, whatever slashes it has", () => {
	assert.deepEqual(splitPath("/a//b/"), ["a", "b"]);
	assert.deepEqual([baseName("a/b.md"), parentOf("a/b/c.md"), parentOf("a.md"), baseName("")], ["b.md", "a/b", "", ""]);
	assert.equal(vaultPath(" \\Docs\\Radar/ "), "Docs/Radar");
	assert.equal(vaultPath("Cafe\u0301\u00a0A\u202fB"), "Caf\u00e9 A B", "accents and spaces as Obsidian writes them");
});

test("the folders around a path are listed from the outside in", () => {
	assert.deepEqual(foldersAbove("a/b/c.md"), ["a", "a/b"]);
	assert.deepEqual(foldersAbove("/a//b/"), ["a"]);
	assert.deepEqual([foldersAbove("a.md"), foldersAbove("")], [[], []]);
});

test("the common folder ends at the first part that differs", () => {
	assert.equal(commonFolderOf(["a/b/c.md", "a/b/d.md"]), "a/b");
	assert.equal(commonFolderOf(["a/b/c.md", "a/x/d.md", "a/b/e.md"]), "a");
	assert.equal(commonFolderOf(["a/c.md", "b/d.md"]), "");
	assert.equal(commonFolderOf([]), "");
	assert.equal(commonFolderOf(["only/one/file.md"]), "only/one");
	assert.equal(commonFolderOf(["a/b/c.md", "a/b.md"]), "a");
});

test("a path loses what it shares with the base", () => {
	assert.equal(relativeTo("a/b", "a/b/c/d.md"), "c/d.md");
	assert.equal(relativeTo("", "a/b.md"), "a/b.md");
	assert.equal(relativeTo("a/b", "a/x.md"), "x.md");
	assert.equal(relativeTo("a/b.md", "a/b.md"), "");
});

test("a folder holds only what is in it, and an empty one is the vault", () => {
	assert.equal(isPathInFolder("Docs/page.md", "Docs"), true);
	assert.equal(isPathInFolder("Docs/sub/page.md", "Docs/"), true);
	assert.equal(isPathInFolder("Docs-old/page.md", "Docs"), false);
	assert.equal(isPathInFolder("anything/page.md", ""), true);
	assert.equal(isPathInFolder("anything/page.md", "/"), true);
});

test("a relative link starts at the folder of its file, and stays in the vault", () => {
	assert.equal(resolveRelativePath("a/b/c.md", "../d/./e.md"), "a/d/e.md");
	assert.equal(resolveRelativePath("a/b.md", "../../../x.md"), "x.md");
});
