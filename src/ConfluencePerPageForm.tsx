import { Modal, type App } from "obsidian";
import { createRoot, type Root } from "react-dom/client";
import React, { useState } from "react";
import { ConfluencePageConfig } from "@markdown-confluence/lib";
import {
	fieldErrors,
	PAGE_SETTING_NAMES,
	valuesToWrite,
	type FieldValue,
	type PageField,
	type PageFields,
	type PageSettingName,
} from "./pageSettings";

type PageValues = ReturnType<typeof valuesToWrite>;

export interface PageSettingsFormProps {
	initialFields: PageFields;
	/** Closes the form when it is successful. */
	onSubmit(values: PageValues): void;
}

interface InputProps {
	name: PageSettingName;
	value: FieldValue;
	onChange(value: FieldValue): void;
}

const FieldInput: React.FC<InputProps> = ({ name, value, onChange }) => {
	const config = ConfluencePageConfig.conniePerPageConfig[name];
	if (typeof value === "boolean") {
		return <input type="checkbox" id={name} checked={value} onChange={(e) => onChange(e.target.checked)} />;
	}
	if (Array.isArray(value)) {
		return (
			<>
				{value.map((item, index) => (
					<input
						key={index}
						type="text"
						id={index === 0 ? name : undefined}
						value={item}
						onChange={(e) => onChange(value.map((other, at) => (at === index ? e.target.value : other)))}
					/>
				))}
				<button type="button" aria-label={`Add to ${config.key}`} onClick={() => onChange([...value, ""])}>
					+
				</button>
			</>
		);
	}
	if ("selectOptions" in config) {
		return (
			<select id={name} value={value} onChange={(e) => onChange(e.target.value)}>
				{config.selectOptions.map((option) => (
					<option key={option}>{option}</option>
				))}
			</select>
		);
	}
	return <input type="text" id={name} value={value} onChange={(e) => onChange(e.target.value)} />;
};

interface RowProps {
	name: PageSettingName;
	field: PageField;
	onChange(field: PageField): void;
}

const FieldRow: React.FC<RowProps> = ({ name, field, onChange }) => {
	const { key } = ConfluencePageConfig.conniePerPageConfig[name];
	const errors = fieldErrors(name, field);
	return (
		<>
			<tr>
				<td>
					<label htmlFor={name}>{key}</label>
				</td>
				<td>
					<FieldInput name={name} value={field.value} onChange={(value) => onChange({ value, isSet: true })} />
				</td>
				<td>
					<input
						type="checkbox"
						id={`${name}-isSet`}
						aria-label={`Update ${key}`}
						checked={field.isSet}
						onChange={(e) => onChange({ ...field, isSet: e.target.checked })}
					/>
				</td>
			</tr>
			{errors.length > 0 && (
				<tr>
					<td colSpan={3} style={{ color: "var(--text-error)" }}>
						{errors.join(" ")}
					</td>
				</tr>
			)}
		</>
	);
};

export const PageSettingsForm: React.FC<PageSettingsFormProps> = ({ initialFields, onSubmit }) => {
	const [fields, setFields] = useState(initialFields);
	const isValid = PAGE_SETTING_NAMES.every((name) => fieldErrors(name, fields[name]).length === 0);
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				if (isValid) onSubmit(valuesToWrite(fields));
			}}
		>
			<h1>Update Confluence Page Settings</h1>
			<p>The ticked properties are written into the note. An empty text removes the property.</p>
			<table>
				<thead>
					<tr>
						<th>Property</th>
						<th>Value</th>
						<th>Update</th>
					</tr>
				</thead>
				<tbody>
					{PAGE_SETTING_NAMES.map((name) => (
						<FieldRow
							key={name}
							name={name}
							field={fields[name]}
							onChange={(field) => setFields((previous) => ({ ...previous, [name]: field }))}
						/>
					))}
				</tbody>
			</table>
			<button type="submit" disabled={!isValid}>
				Submit
			</button>
		</form>
	);
};

export class ConfluencePerPageForm extends Modal {
	private root: Root | undefined;

	/** @param save writes the values into the note, and says whether that worked. */
	constructor(
		app: App,
		private readonly initialFields: PageFields,
		readonly save: (values: PageValues) => Promise<boolean>,
	) {
		super(app);
	}

	override onOpen() {
		this.root = createRoot(this.contentEl);
		this.root.render(
			<PageSettingsForm
				initialFields={this.initialFields}
				onSubmit={async (values) => {
					if (await this.save(values)) this.close();
				}}
			/>,
		);
	}

	override onClose() {
		this.root?.unmount();
		this.contentEl.empty();
	}
}
