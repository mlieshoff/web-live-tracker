import { interpret } from "./plugin-interpreter.mjs";

self.onmessage = async ({ data }) => {
  try {
    const response = await fetch(new URL("./vendor/quickjs-wasi/quickjs.wasm", import.meta.url));
    self.postMessage(await interpret(await response.arrayBuffer(), data));
  } catch {
    self.postMessage({ error: "Check plugin code, permissions and response format." });
  }
};
