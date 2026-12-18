import assert from "node:assert/strict";
import test from "node:test";
import { saveLinks, validateGrants } from "../shared/plugins.mjs";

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
