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

export function createPluginEditor(save, evaluate = evaluatePlugin) {
  const enabled = new Set();
  const add = document.querySelector("#add-plugin");
  add.addEventListener("click", () => {
    const row = document.createElement("section");
    const editor = document.createElement("textarea");
    editor.value = example;
    editor.rows = 14;
    editor.spellcheck = false;
    editor.setAttribute("aria-label", "Plugin JavaScript");
    const toggle = document.createElement("button");
    const remove = document.createElement("button");
    const output = document.createElement("pre");
    toggle.type = remove.type = "button";
    toggle.textContent = "Review permissions";
    remove.textContent = "Delete";
    row.append(editor, toggle, remove, output);
    document.querySelector("#plugin-list").append(row);
    let plugin;
    let approvedSource;
    let approvedGrants;

    function disable() {
      if (plugin) {
        enabled.delete(plugin);
        plugin.controller.abort();
        plugin = undefined;
      }
      editor.readOnly = false;
      toggle.disabled = false;
      toggle.textContent = "Review permissions";
      output.textContent = "Disabled";
    }

    editor.oninput = disable;
    remove.onclick = () => {
      disable();
      row.remove();
    };
    toggle.onclick = async () => {
      if (enabled.has(plugin)) {
        disable();
        return;
      }
      if (!plugin) {
        const source = editor.value;
        const controller = new AbortController();
        const draft = { source, controller, output };
        plugin = draft;
        toggle.disabled = true;
        try {
          const info = await evaluate(source);
          if (controller.signal.aborted) return;
          draft.grants = validateGrants(info.downloads);
          draft.name = info.name;
          toggle.disabled = false;
          if (source !== approvedSource || [...draft.grants].some((origin) => !approvedGrants.has(origin))) {
            const extra = draft.grants.has("*") ? "ALL HTTPS sites" : [...draft.grants].join(", ");
            output.textContent = `${info.name}\nRead captured URLs and matching bodies. Automatic HTTPS downloads to each request’s origin${extra ? " and " + extra : ""}.`;
            toggle.textContent = "Approve and enable";
            return;
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          disable();
          output.textContent = error.message.startsWith("Plugin sandbox") ? error.message :
            "Check syntax, name, trigger, execute and HTTPS origin permissions.";
          return;
        }
      }
      approvedSource = plugin.source;
      approvedGrants = plugin.grants;
      enabled.add(plugin);
      editor.readOnly = true;
      toggle.textContent = "Disable";
      output.textContent = `${plugin.name} enabled`;
    };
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
