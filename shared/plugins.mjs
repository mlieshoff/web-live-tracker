export function evaluatePlugin(source, request, responseText) {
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
