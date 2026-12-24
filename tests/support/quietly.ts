/** Run something with what it prints kept in `log`, instead of between the results of the tests. */
export async function quietly<T>(run: () => Promise<T>, log: string[] = []): Promise<T> {
	const { log: print, warn, error } = console;
	const record = (...args: unknown[]) => void log.push(args.map(String).join(" "));
	Object.assign(console, { log: record, warn: record, error: record });
	try {
		return await run();
	} finally {
		Object.assign(console, { log: print, warn, error });
	}
}
