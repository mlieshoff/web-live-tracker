import { EvalFlags, QuickJS } from "./vendor/quickjs-wasi/index.js";

// Only JSON values cross the VM boundary. No browser APIs or host callbacks are exposed.
export async function interpret(wasm, { source, request, responseText }) {
  const vm = await QuickJS.create({
    wasm,
    memoryLimit: 64 * 1024 * 1024,
    moduleLoader: {
      load(name) {
        if (name !== "plugin") throw new Error("Imports are unavailable.");
        return source;
      },
    },
  });
  async function evaluate(code) {
    const promise = vm.evalCode(code, "entry", EvalFlags.TYPE_MODULE);
    vm.executePendingJobs();
    const result = await vm.resolvePromise(promise);
    if (result.error) {
      result.error.dispose();
      throw new Error("Plugin execution failed.");
    }
    result.value.dispose();
    promise.dispose();
    return vm.evalCode("globalThis.result").consume((value) => JSON.parse(value.toString()));
  }

  try {
    // Collect only explicit guest messages, without exposing the host console.
    vm.evalCode(`
      const messages = [];
      globalThis.console = {
        log(...args) {
          if (messages.length >= 20) return;
          const line = args.map(value => {
            if (typeof value === "string") return value;
            try {
              return JSON.stringify(value) ?? String(value);
            } catch {
              return "[unserializable]";
            }
          }).join(" ");
          messages.push(line.slice(0, 1024));
        }
      };
    `).dispose();
    const decision = await evaluate(`
      import plugin from "plugin";
      const { name, trigger, execute, permissions } = plugin;
      if (typeof name !== "string" || !name.trim() ||
          typeof trigger !== "function" || typeof execute !== "function") throw new Error();
      const request = ${JSON.stringify(request)};
      globalThis.result = JSON.stringify(request
        ? { matched: Boolean(await trigger(request)) }
        : { name, downloads: permissions?.downloads ?? [] });
    `);
    if (!request) return decision;
    if (!decision.matched) return { skipped: true };
    if (typeof responseText !== "string") return { error: "Response text unavailable." };
    return await evaluate(`
      import plugin from "plugin";
      const links = [];
      const value = await plugin.execute(${JSON.stringify({ ...request, responseText })}, {
        download(url) {
          if (links.length >= 10 || typeof url !== "string") throw new Error();
          links.push(url);
        }
      });
      globalThis.result = JSON.stringify({ links, logs: messages, output: JSON.stringify(value ?? null, null, 2).slice(0, 8192) });
    `);
  } finally {
    vm.dispose();
  }
}
