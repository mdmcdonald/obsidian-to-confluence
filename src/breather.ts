/**
 * Lets Obsidian draw and answer during a loop over every note. An `await` on something
 * that is ready, such as a note in Obsidian's cache, does not do that.
 *
 * @returns call it once per note. It waits only when `ms` have passed since the last pause.
 */
export function breather(ms = 50): () => Promise<void> {
	let last = Date.now();
	return async () => {
		if (Date.now() - last < ms) return;
		// Not a timer: Chromium holds those back while the window is hidden.
		await new Promise<void>((resolve) => {
			const { port1, port2 } = new MessageChannel();
			port1.onmessage = () => {
				port1.close();
				resolve();
			};
			port2.postMessage(undefined);
		});
		last = Date.now();
	};
}
