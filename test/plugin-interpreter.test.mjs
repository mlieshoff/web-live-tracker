import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { interpret } from "../shared/plugin-interpreter.mjs";
import { example } from "../shared/plugins.mjs";

const wasm = await WebAssembly.compile(readFileSync(new URL("../shared/vendor/quickjs-wasi/quickjs.wasm", import.meta.url)));
const request = { url: "https://example.org/api/documents", mimeType: "application/json" };

test("Firefox evaluates the example permissions, trigger and asynchronous downloads", async () => {
  assert.deepEqual(await interpret(wasm, { source: example }), {
    name: "Document links", downloads: ["https://cdn.example.com"],
  });
  const responseText = JSON.stringify({ documents: [{ title: "Guide", url: "/guide.pdf" }] });
  const result = await interpret(wasm, { source: example, request, responseText });
  assert.deepEqual(result.links, ["/guide.pdf"]);
  assert.deepEqual(JSON.parse(result.output), ["Guide"]);
});

test("Firefox skips nonmatches and isolates malformed responses", async () => {
  const input = { source: example, request, responseText: "{" };
  assert.deepEqual(await interpret(wasm, { ...input, request: { url: "https://example.org/" } }), { skipped: true });
  await assert.rejects(interpret(wasm, input));
  assert.deepEqual(await interpret(wasm, { source: example, request }), { error: "Response text unavailable." });
});

test("Firefox plugins cannot access extension globals, network APIs or host modules", async () => {
  const source = `export default {
    name: "Isolation", trigger() { return true; },
    execute() { return [typeof browser, typeof chrome, typeof fetch, typeof document]; }
  };`;
  const result = await interpret(wasm, { source, request, responseText: "" });
  assert.deepEqual(JSON.parse(result.output), Array(4).fill("undefined"));
  await assert.rejects(interpret(wasm, { source: 'import "external";' + source }));
});
