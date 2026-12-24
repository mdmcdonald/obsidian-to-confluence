import type { ChartData, MermaidRenderer } from "@markdown-confluence/lib";
import { loadMermaid, type Plugin } from "obsidian";
import SparkMD5 from "spark-md5";
import { replaceForeignObjects, sizeSvg, stripBackgroundStyles, type SizedSvg } from "./mermaidSvg";
import { errorText } from "./text";

/** The part of Mermaid that is used here. Its version is that of the reader's Obsidian. */
interface Mermaid {
	mermaidAPI: { getSiteConfig(): { themeVariables?: { fontFamily?: string } } };
	initialize(settings: object): void;
	render(id: string, source: string): Promise<{ svg: string }>;
}

/** How many times its own size a diagram is drawn, so that it is sharp on every screen. */
const SCALE = 2;

/** Part of the name of a cached image. Change it when the same diagram would now be drawn differently. */
const CACHE_VERSION = "high-v2";

function cacheFolder(plugin: Plugin): string {
	return `${plugin.manifest.dir}/mermaid-cache`;
}

/** Remove every cached image. Returns how many there were. */
export async function clearDiagramCache(plugin: Plugin): Promise<number> {
	const { adapter } = plugin.app.vault;
	const folder = cacheFolder(plugin);
	if (!(await adapter.exists(folder))) return 0;
	const { files } = await adapter.list(folder);
	for (const file of files) await adapter.remove(file);
	return files.length;
}

export interface DiagramFailure {
	reason: string;
	/** Mermaid could not read the diagram, so trying again without an edit has no use. */
	isInSource: boolean;
}

/** Draws diagrams as PNG images, with the Mermaid that comes with Obsidian. */
export class MermaidPngRenderer implements MermaidRenderer {
	/** The source of each diagram that could not be drawn. Its page shows the source instead. */
	readonly failures = new Map<string, DiagramFailure>();
	private previous: Promise<unknown> = Promise.resolve();

	constructor(private readonly plugin: Plugin) {}

	/** Pages are published at the same time, but Mermaid's settings are shared, so this takes one page after another. */
	captureMermaidCharts(charts: ChartData[]): Promise<Map<string, Buffer>> {
		const images = this.previous.then(() => this.capture(charts));
		this.previous = images.catch(() => {});
		return images;
	}

	private async capture(charts: ChartData[]): Promise<Map<string, Buffer>> {
		const images = new Map<string, Buffer>();
		const missing: ChartData[] = [];
		for (const chart of charts) {
			const cached = await this.readCache(chart.data);
			if (cached) images.set(chart.name, cached);
			else missing.push(chart);
		}
		if (missing.length === 0) return images;

		const mermaid = (await loadMermaid()) as Mermaid;
		const restoreSettings = replaceSettings(mermaid);
		try {
			for (const { name, data } of missing) {
				const image = await this.draw(mermaid, data);
				if (!image) continue;
				images.set(name, image);
				await this.writeCache(data, image);
			}
		} finally {
			restoreSettings();
		}
		return images;
	}

	private async draw(mermaid: Mermaid, source: string): Promise<Buffer | undefined> {
		let isInSource = true;
		try {
			const id = `confluence-${Date.now()}-${Math.random().toString(36).slice(2)}`;
			const { svg } = await mermaid.render(id, source);
			isInSource = false;
			return await rasterise(sizeSvg(stripBackgroundStyles(replaceForeignObjects(svg)), SCALE));
		} catch (error) {
			console.error("[Confluence] Could not draw a Mermaid diagram:", error);
			this.failures.set(source, { reason: errorText(error), isInSource });
			return undefined;
		}
	}

	private cachePath(source: string): string {
		return `${cacheFolder(this.plugin)}/${SparkMD5.hash(source)}-${CACHE_VERSION}.png`;
	}

	private async readCache(source: string): Promise<Buffer | undefined> {
		const { adapter } = this.plugin.app.vault;
		const path = this.cachePath(source);
		try {
			return (await adapter.exists(path)) ? Buffer.from(await adapter.readBinary(path)) : undefined;
		} catch (error) {
			console.warn(`[Confluence] Could not read ${path}:`, error);
			return undefined;
		}
	}

	private async writeCache(source: string, image: Buffer): Promise<void> {
		const { adapter } = this.plugin.app.vault;
		const path = this.cachePath(source);
		try {
			const folder = cacheFolder(this.plugin);
			if (!(await adapter.exists(folder))) await adapter.mkdir(folder);
			const { buffer, byteOffset, byteLength } = image;
			await adapter.writeBinary(path, buffer.slice(byteOffset, byteOffset + byteLength) as ArrayBuffer);
		} catch (error) {
			console.warn(`[Confluence] Could not write ${path}:`, error);
		}
	}
}

/**
 * Give Mermaid the settings for a publish. Obsidian draws its own previews with the
 * same Mermaid, so its settings have to come back afterwards.
 *
 * @returns puts Obsidian's settings back.
 */
function replaceSettings(mermaid: Mermaid): () => void {
	const saved = mermaid.mermaidAPI.getSiteConfig();
	mermaid.initialize({
		startOnLoad: false,
		theme: "default",
		themeVariables: { background: "transparent" },
		flowchart: { htmlLabels: false },
		// Otherwise a diagram with an error leaves a picture of a bomb in the window.
		suppressErrorRendering: true,
	});
	return () => {
		// Mermaid works the other variables out from the theme. To set them would give
		// a diagram that chooses another theme the colours of this one.
		const themeVariables = { fontFamily: saved.themeVariables?.fontFamily };
		mermaid.initialize({ ...saved, themeVariables });
	};
}

const LOAD_TIMEOUT_MS = 10_000;

/**
 * Draw an SVG on a white canvas. The SVG is loaded from a data URL, because the canvas
 * cannot be read after it has shown anything from another origin. `createImageBitmap`
 * is no alternative: Chromium does not decode SVG in it.
 */
async function rasterise({ svg, width, height }: SizedSvg): Promise<Buffer> {
	const image = await new Promise<HTMLImageElement>((resolve, reject) => {
		const element = new Image();
		const timeout = setTimeout(() => reject(new Error("The image took too long to load.")), LOAD_TIMEOUT_MS);
		element.onload = () => {
			clearTimeout(timeout);
			resolve(element);
		};
		element.onerror = () => {
			clearTimeout(timeout);
			reject(new Error("The image could not be loaded."));
		};
		element.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
	});
	const canvas = document.createElement("canvas");
	canvas.width = width;
	canvas.height = height;
	const context = canvas.getContext("2d");
	if (!context) throw new Error("There is no canvas to draw on.");
	context.fillStyle = "#ffffff";
	context.fillRect(0, 0, width, height);
	context.drawImage(image, 0, 0, width, height);
	const png = Buffer.from(canvas.toDataURL("image/png").split(",")[1] ?? "", "base64");
	// A canvas that is too large gives an empty image.
	if (png.length === 0) throw new Error(`The image is too large (${width} by ${height} pixels).`);
	return png;
}
