// Loaded into the screenshot copy of the app: every network request fails, so the copy shows the last data it
// fetched and can never change anything on a workspace server, a cloud drive or a model provider.
const refuse = async (input) => {
  throw new TypeError(`offline for screenshots: ${String(input?.url ?? input)}`);
};
globalThis.fetch = refuse;
