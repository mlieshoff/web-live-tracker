import assert from "node:assert/strict";
import test from "node:test";
import { createPluginEditor, example, saveLinks, validateGrants } from "../shared/plugins.mjs";

const request = { url: "https://example.org/api/items" };

test("only exact HTTPS origins or explicit wildcard grants are accepted", () => {
  for (const grant of ["http://example.org", "https://example.org/x", "https://user@example.org", "*.org"]) {
    assert.throws(() => validateGrants([grant]));
  }
  assert.deepEqual([...validateGrants(["*"])], ["*"]);
});

test("unapproved links fail before any network request", async ({ mock }) => {
  const network = mock.method(globalThis, "fetch", () => assert.fail());
  for (const link of ["file:///path", "http://example.org", "https://example.org.evil.test", "https://user@example.org"]) {
    await assert.rejects(saveLinks(["/ok", link], request, new Set()));
  }
  await assert.rejects(saveLinks(Array(11).fill("/a"), request, new Set()));
  assert.equal(network.mock.callCount(), 0);
});

test("automatic downloads omit credentials, refuse redirects and deduplicate within a capture", async ({ mock }) => {
  const files = [];
  mock.method(globalThis, "fetch", async (url, options) => {
    assert.equal(options.credentials, "omit");
    assert.equal(options.redirect, "error");
    return new Response(url.href);
  });
  const args = [request, validateGrants(["https://cdn.test"]), "research", new Set(),
    new AbortController().signal, (path) => files.push(path)];
  await saveLinks(["/one.pdf", "https://cdn.test/two.pdf"], ...args);
  await saveLinks(["/one.pdf#page"], ...args);
  assert.deepEqual(files, ["research/plugins/file-one.pdf", "research/plugins/file-two.pdf"]);
});

test("the bundled example matches document JSON and queues its file links", async () => {
  const { default: plugin } = await import(`data:text/javascript,${encodeURIComponent(example)}`);
  assert.equal(plugin.trigger(request), false);
  assert.equal(plugin.trigger({ url: "https://example.org/api/documents", mimeType: "application/json" }), true);
  const links = [];
  const responseText = JSON.stringify({ documents: [{ title: "Guide", url: "/guide.pdf" }] });
  assert.deepEqual(await plugin.execute({ responseText }, { download: (url) => links.push(url) }), ["Guide"]);
  assert.deepEqual(links, ["/guide.pdf"]);
  await assert.rejects(plugin.execute({ responseText: "{" }, {}), SyntaxError);
});

test("approval is reused only while source and permissions stay within the grant", async (t) => {
  const add = new EventTarget();
  let controls;
  globalThis.document = {
    querySelector: (id) => id === "#add-plugin" ? add : { append() {} },
    createElement: () => ({ setAttribute() {}, append(...children) { controls = children; } }),
  };
  t.after(() => { delete globalThis.document; });
  let downloads = [];
  const run = createPluginEditor(null, async () => ({ name: "test", downloads }));
  add.dispatchEvent(new Event("click"));
  const [editor, toggle, , output] = controls;
  await toggle.onclick();
  assert.equal(toggle.textContent, "Approve and enable");
  await toggle.onclick();
  assert.equal(editor.readOnly, true);
  await toggle.onclick();
  await toggle.onclick();
  assert.equal(output.textContent, "test enabled");
  await toggle.onclick();
  downloads = ["*"];
  await toggle.onclick();
  assert.match(output.textContent, /ALL HTTPS/);
  assert.equal(toggle.textContent, "Approve and enable");
  editor.value += " ";
  editor.oninput();
  await toggle.onclick();
  assert.equal(toggle.textContent, "Approve and enable");
  assert.equal(typeof run, "function");
});
