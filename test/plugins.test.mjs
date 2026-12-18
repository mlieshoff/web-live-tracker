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
  const storage = pluginStorage();
  let downloads = [];
  const { add, rows, run } = openEditor(t, storage, async () => ({ name: "test", downloads }));
  add();
  const { editor, toggle, output } = rows[0];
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

function pluginStorage() {
  const values = new Map();
  return {
    get length() { return values.size; },
    key: (index) => [...values.keys()][index],
    getItem: (key) => values.get(key),
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
}

function openEditor(t, storage, evaluate) {
  const add = new EventTarget();
  const rows = [];
  const error = {};
  const list = {
    append(row) {
      const [actions, editor, output] = row.children;
      const [title, toggle, edit, remove] = actions.children;
      rows.push({ title, toggle, edit, remove, editor, output });
    },
  };
  globalThis.document = {
    querySelector: (id) => ({ "#add-plugin": add, "#plugin-list": list, "#plugin-storage-error": error })[id],
    createElement: () => ({ setAttribute() {}, append(...children) { this.children = children; }, remove() {} }),
  };
  t.after(() => { delete globalThis.document; });
  const run = createPluginEditor(null, evaluate, storage);
  return { rows, error, run, add: () => add.dispatchEvent(new Event("click")) };
}

test("multiple saved plugins restore independent approvals and enabled states without storing results", async (t) => {
  const storage = pluginStorage();
  const executed = [];
  const done = Promise.withResolvers();
  const evaluate = async (source, request) => {
    if (!request) return { name: source, downloads: [] };
    executed.push(source);
    done.resolve();
    return { output: "private result", links: [] };
  };
  const first = openEditor(t, storage, evaluate);
  for (const name of ["Alpha", "Beta"]) {
    first.add();
    const { editor, toggle } = first.rows.at(-1);
    editor.value = name;
    editor.oninput();
    await toggle.onclick();
    await toggle.onclick();
  }
  await first.rows[1].toggle.onclick();
  const restored = openEditor(t, storage, evaluate);
  const alpha = restored.rows.find((row) => row.title.textContent === "Alpha");
  const beta = restored.rows.find((row) => row.title.textContent === "Beta");
  assert.equal(alpha.toggle.textContent, "Disable");
  assert.equal(beta.toggle.textContent, "Enable");
  assert.equal(alpha.editor.hidden, true);
  alpha.edit.onclick();
  assert.equal(alpha.editor.hidden, false);
  restored.run({ metadata: request, response: { data: "private response" } }, "test", new Set());
  await done.promise;
  assert.deepEqual(executed, ["Alpha"]);
  assert.doesNotMatch(storage.getItem(storage.key(0)), /private/);
  await alpha.toggle.onclick();
  alpha.editor.value = "Changed";
  alpha.editor.oninput();
  beta.remove.onclick();
  const final = openEditor(t, storage, evaluate);
  assert.equal(final.rows.length, 1);
  assert.equal(final.rows[0].editor.value, "Changed");
  assert.equal(final.rows[0].toggle.textContent, "Review permissions");
});

test("corrupt records are preserved and storage failures are reported", (t) => {
  const storage = pluginStorage();
  storage.setItem("web-live-tracker.plugin.v1.invalid", "{");
  storage.setItem = () => { throw new Error("Quota exceeded"); };
  const panel = openEditor(t, storage);
  assert.match(panel.error.textContent, /could not be loaded/);
  assert.equal(panel.rows.length, 0);
  panel.add();
  assert.match(panel.error.textContent, /could not be saved/);
  assert.equal(storage.length, 1);
});
