function evaluateInWorker(data) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("./plugin-worker.mjs", import.meta.url), { type: "module" });
    const timer = setTimeout(() => finish({ error: "Plugin timed out." }), 3000);
    function finish(result) {
      clearTimeout(timer);
      worker.terminate();
      if (result.error) reject(new Error(result.error));
      else resolve(result);
    }
    worker.onmessage = ({ data }) => finish(data);
    worker.onerror = () => finish({ error: "Plugin worker unavailable." });
    worker.postMessage(data);
  });
}

export function evaluatePlugin(source, request, responseText) {
  if (location.protocol === "moz-extension:") return evaluateInWorker({ source, request, responseText });
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    const channel = new MessageChannel();
    const timer = setTimeout(() => finish({ error: "Plugin timed out or sandbox unavailable." }), 3000);
    function finish(result) {
      clearTimeout(timer);
      channel.port1.close();
      frame.remove();
      if (result.error) reject(new Error(result.error));
      else resolve(result);
    }
    channel.port1.onmessage = ({ data }) => finish(data);
    frame.hidden = true;
    frame.src = "plugin-sandbox.html";
    frame.onload = () => {
      // Sandbox pages have an opaque origin. Only the transferred port can reply.
      frame.contentWindow.postMessage({ source, request, responseText }, "*", [channel.port2]);
    };
    document.body.append(frame);
  });
}

function httpsUrl(value, base) {
  const url = new URL(value, base);
  if (url.protocol !== "https:" || url.username || url.password) throw new Error("Expected HTTPS.");
  url.hash = "";
  return url;
}

export function validateGrants(downloads) {
  if (!Array.isArray(downloads) || downloads.some((origin) =>
    origin !== "*" && (typeof origin !== "string" || httpsUrl(origin).origin !== origin))) {
    throw new Error("Declare exact HTTPS origins without trailing slashes or *.");
  }
  return new Set(downloads);
}

export async function saveLinks(links, request, grants, folder, seen, signal, save) {
  if (!Array.isArray(links) || links.length > 10) throw new Error("Download limit exceeded.");
  const urls = links.map((link) => {
    if (typeof link !== "string" || !link.trim()) throw new Error("Invalid link.");
    const url = httpsUrl(link, request.url);
    if (url.origin !== new URL(request.url).origin && !grants.has("*") && !grants.has(url.origin)) {
      throw new Error("Origin not approved.");
    }
    return url;
  });
  for (const url of urls) {
    signal.throwIfAborted();
    if (seen.has(url.href)) continue;
    seen.add(url.href);
    try {
      const response = await fetch(url, {
        credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
        signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
      });
      if (!response.ok) throw new Error("Download failed.");
      const blob = await response.blob();
      signal.throwIfAborted();
      const file = url.pathname.split("/").pop().replace(/[^a-zA-Z0-9._-]/g, "_").slice(-120);
      await save(`${folder}/plugins/file-${file || "download.bin"}`, blob);
    } catch (error) {
      seen.delete(url.href);
      throw error;
    }
  }
}

export const example = `export default {
  name: "Document links",
  permissions: { downloads: ["https://cdn.example.com"] },
  trigger(request) {
    return request.url.endsWith("/api/documents")
      && request.mimeType.includes("json");
  },
  async execute(request, api) {
    const { documents } = JSON.parse(request.responseText);
    for (const document of documents) {
      await api.download(document.url);
    }
    return documents.map(document => document.title);
  }
};`;

const pluginPrefix = "web-live-tracker.plugin.v1.";

export function createPluginEditor(save, evaluate = evaluatePlugin, storage = globalThis.localStorage) {
  const enabled = new Set();
  const rows = new Map();
  const list = document.querySelector("#plugin-list");
  const error = document.querySelector("#plugin-storage-error");

  function showCount() {
    const count = document.querySelector("#plugin-count");
    if (count) count.textContent = rows.size ? `(${enabled.size} of ${rows.size} enabled)` : "";
  }

  function persist(key, record) {
    try {
      if (record) storage.setItem(key, JSON.stringify(record));
      else storage.removeItem(key);
      error.textContent = "";
      return true;
    } catch {
      error.textContent = "Plugin changes could not be saved. Check browser storage before closing this panel.";
      return false;
    }
  }

  function addRow(key, record, editing = false) {
    const row = document.createElement("li");
    const actions = document.createElement("div");
    actions.className = "plugin-actions";
    const title = document.createElement("strong");
    const editor = document.createElement("textarea");
    editor.value = record.source;
    editor.rows = 14;
    editor.spellcheck = false;
    editor.setAttribute("aria-label", "Plugin JavaScript");
    const toggle = document.createElement("button");
    const edit = document.createElement("button");
    const remove = document.createElement("button");
    const output = document.createElement("pre");
    toggle.type = edit.type = remove.type = "button";
    remove.textContent = "Delete";
    actions.append(title, toggle, edit, remove);
    row.append(actions, editor, output);
    list.append(row);
    let plugin;

    function showEditor(open) {
      editor.hidden = !open;
      edit.textContent = open ? "Hide code" : "Show code";
    }

    function disable() {
      if (plugin) {
        enabled.delete(plugin);
        plugin.controller.abort();
        plugin = undefined;
      }
      record.enabled = false;
      title.textContent = record.name;
      editor.readOnly = false;
      toggle.disabled = false;
      toggle.textContent = record.downloads ? "Enable" : "Review permissions";
      output.textContent = "Disabled";
      showCount();
    }

    function enable(grants) {
      plugin = { source: record.source, grants, output, controller: new AbortController() };
      record.enabled = true;
      enabled.add(plugin);
      showCount();
      editor.readOnly = true;
      toggle.textContent = "Disable";
      output.textContent = `${record.name} enabled`;
    }

    function dispose() {
      disable();
      rows.delete(key);
      showCount();
      row.remove();
    }

    rows.set(key, dispose);
    showEditor(editing);
    if (record.enabled) {
      title.textContent = record.name;
      enable(validateGrants(record.downloads));
    } else {
      disable();
    }
    edit.onclick = () => showEditor(editor.hidden);
    editor.oninput = () => {
      record.source = editor.value;
      record.downloads = null;
      disable();
      persist(key, record);
    };
    remove.onclick = () => {
      if (persist(key, null)) dispose();
    };
    toggle.onclick = async () => {
      if (enabled.has(plugin)) {
        disable();
        persist(key, record);
        return;
      }
      if (!plugin) {
        const controller = new AbortController();
        const draft = { controller };
        plugin = draft;
        toggle.disabled = true;
        try {
          const info = await evaluate(record.source);
          if (controller.signal.aborted) return;
          draft.grants = validateGrants(info.downloads);
          record.name = info.name;
          title.textContent = info.name;
          toggle.disabled = false;
          if (!record.downloads || [...draft.grants].some((origin) => !record.downloads.includes(origin))) {
            record.downloads = null;
            persist(key, record);
            const extra = draft.grants.has("*") ? "ALL HTTPS sites" : [...draft.grants].join(", ");
            output.textContent = `${info.name}\nRead captured URLs and matching bodies. Automatic HTTPS downloads to each request’s origin${extra ? " and " + extra : ""}.`;
            toggle.textContent = "Approve and enable";
            return;
          }
        } catch {
          if (controller.signal.aborted) return;
          disable();
          output.textContent = "Check syntax, name, trigger, execute and HTTPS origin permissions.";
          return;
        }
      }
      record.downloads = [...plugin.grants];
      enable(plugin.grants);
      persist(key, record);
    };
  }

  function restore(key, value) {
    rows.get(key)?.();
    if (value === null) return;
    try {
      const record = JSON.parse(value);
      if (typeof record.name !== "string" || typeof record.source !== "string" ||
          typeof record.enabled !== "boolean" || (record.enabled && !record.downloads)) {
        throw new Error("Invalid plugin");
      }
      if (record.downloads !== null) validateGrants(record.downloads);
      addRow(key, record);
    } catch {
      error.textContent = "A stored plugin could not be loaded. Its saved data was left unchanged.";
    }
  }

  try {
    const keys = [];
    for (let index = 0; index < storage.length; index += 1) {
      const key = storage.key(index);
      if (key?.startsWith(pluginPrefix)) keys.push(key);
    }
    for (const key of keys.sort()) restore(key, storage.getItem(key));
  } catch {
    error.textContent = "Plugin storage unavailable.";
  }

  globalThis.addEventListener?.("storage", ({ key, newValue, storageArea }) => {
    if (storageArea !== storage) return;
    if (key === null) {
      for (const dispose of rows.values()) dispose();
    } else if (key.startsWith(pluginPrefix)) {
      restore(key, newValue);
    }
  });

  document.querySelector("#add-plugin").addEventListener("click", () => {
    const key = pluginPrefix + Date.now() + "." + crypto.randomUUID();
    const record = { name: `Plugin ${rows.size + 1}`, source: example, downloads: null, enabled: false };
    addRow(key, record, true);
    persist(key, record);
  });

  return (exchange, folder, seen) => {
    const { url, method, status, mediaType } = exchange.metadata;
    const request = { url, method, status, mimeType: mediaType ?? "", filename: url.split("/").pop() };
    for (const plugin of enabled) {
      const { source, controller, grants, output } = plugin;
      const { signal } = controller;
      plugin.queue = (plugin.queue ?? Promise.resolve()).then(async () => {
        if (signal.aborted) return;
        const body = exchange.response.data;
        const text = body instanceof Uint8Array ? new TextDecoder().decode(body) : body;
        const result = await evaluate(source, request, text);
        if (signal.aborted || result.skipped) return;
        const logs = Array.isArray(result.logs)
          ? result.logs.slice(0, 20).filter((line) => typeof line === "string").map((line) => line.slice(0, 1024))
          : [];
        for (const line of logs) console.log("[Web Live Tracker plugin]", line);
        output.textContent = [...logs, result.output].join("\n");
        await saveLinks(result.links, request, grants, folder, seen, signal, save);
      }).catch(() => {
        if (!signal.aborted) output.textContent = "Plugin failed. Check response, permissions, timeout or CORS.";
      });
    }
  };
}
