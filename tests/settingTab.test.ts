import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_SETTINGS, type ObsidianPluginSettings } from "../src/settings";
import type { Plugin as StubPlugin, Setting } from "./support/obsidianStub";
import { shown, startPlugin } from "./support/pluginHarness";

async function openSettings(settings: Partial<ObsidianPluginSettings> = {}) {
	const { plugin } = await startPlugin({}, settings);
	(plugin as unknown as StubPlugin).settingTab?.display();
	const setting = (name: string): Setting => {
		const found = shown.settings.find((candidate) => candidate.name === name);
		assert.ok(found, `no setting is called "${name}"`);
		return found;
	};
	return { plugin, setting };
}

test("every setting can be changed in the settings tab", async () => {
	const changed = new Set<string>();
	const { plugin } = await openSettings();
	plugin.saveSettings = async () => {};
	plugin.settings = new Proxy(plugin.settings, {
		set: (target, key, value) => {
			changed.add(String(key));
			return Reflect.set(target, key, value);
		},
	});
	for (const { control } of [...shown.settings]) await control.change(control.value);
	// The plugin keeps this one itself.
	const expected = Object.keys(DEFAULT_SETTINGS).filter((key) => key !== "publishedPages");
	assert.deepEqual(
		expected.filter((key) => !changed.has(key)),
		[],
	);
});

test("every choice has the stored value among its options", async () => {
	await openSettings();
	for (const { name, control } of shown.settings) {
		if (control.options) assert.ok(String(control.value) in control.options, name);
	}
});

test("the limit on removed pages is shown only while pages go to the trash", async () => {
	const { setting } = await openSettings();
	const limit = setting("Max pages to remove per publish");
	assert.equal(limit.isShown, false);
	for (const [action, isShown] of [
		["trash", true],
		["report", false],
	]) {
		await setting("When a note is deleted").control.change(action);
		assert.equal(limit.isShown, isShown, String(action));
	}
	const opened = await openSettings({ onDeletedNote: "trash" });
	assert.equal(opened.setting("Max pages to remove per publish").isShown, true);
});

test("a number that is not valid is not saved, and the tab says which one is in force", async () => {
	const { plugin, setting } = await openSettings();
	const batchSize = setting("Batch size");
	for (const typed of ["", "0", "101", "5x", "-3", "1.5"]) {
		await batchSize.control.change(typed);
		assert.equal(plugin.settings.batchSize, 20, typed);
		assert.match(batchSize.problem, /from 1 to 100\. The plugin still uses 20\./);
	}
	await batchSize.control.change(" 50 ");
	assert.deepEqual([plugin.settings.batchSize, batchSize.problem], [50, ""]);
});

test("a list has one entry for each line", async () => {
	const { plugin, setting } = await openSettings({ labelProperties: ["tags", "type: type-"] });
	const { control } = setting("Properties used as labels");
	assert.equal(control.value, "tags\ntype: type-");
	await control.change("tags\narea");
	assert.deepEqual(plugin.settings.labelProperties, ["tags", "area"]);
});

test("the page has 18 rows for a new vault", async () => {
	await openSettings();
	assert.equal(shown.settings.filter(({ isHeading, isShown }) => !isHeading && isShown).length, 18);
	assert.equal(shown.settings.filter(({ isHeading }) => isHeading).length, 6);
});
