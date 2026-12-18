// Only the disposable worker evaluates user code. Its blob inherits the sandbox CSP.
async function run({ data: { source, request }, ports: [port] }) {
  const send = port.postMessage.bind(port);
  try {
    const plugin = await import(source);
    const { name, permissions, trigger, execute } = plugin.default;
    if (typeof name !== "string" || !name.trim() ||
        typeof trigger !== "function" || typeof execute !== "function") {
      throw new Error();
    }
    if (!request) {
      send({ name, downloads: permissions?.downloads ?? [] });
      return;
    }
    if (!await trigger(request)) {
      send({ skipped: true });
      return;
    }
    port.onmessage = async ({ data: responseText }) => {
      if (typeof responseText !== "string") {
        send({ error: "Response text unavailable." });
        return;
      }
      try {
        const links = [];
        const value = await execute({ ...request, responseText }, {
          download(url) {
            if (links.length >= 10 || typeof url !== "string") throw new Error();
            links.push(url);
          },
        });
        send({ links, output: JSON.stringify(value ?? null, null, 2).slice(0, 8192) });
      } catch {
        send({ error: "Execution failed. Check response format and download limits." });
      }
    };
    send({ matched: true });
  } catch {
    send({ error: "Check module syntax, name, trigger and execute." });
  }
}

window.onmessage = ({ source, data, ports: [reply] }) => {
  if (source !== parent || !reply) return;
  if (self.origin !== "null") {
    reply.postMessage({ error: "Plugin sandbox unavailable. Firefox requires version 154 or later." });
    return;
  }
  const script = URL.createObjectURL(new Blob([data.source], { type: "text/javascript" }));
  const bootstrap = URL.createObjectURL(new Blob(["onmessage = ", run.toString()], { type: "text/javascript" }));
  const worker = new Worker(bootstrap);
  worker.onerror = () => {
    worker.terminate();
    reply.postMessage({ error: "Plugin worker unavailable." });
  };
  const channel = new MessageChannel();
  channel.port1.onmessage = ({ data: result }) => {
    if (result.matched) {
      channel.port1.postMessage(data.responseText);
      return;
    }
    worker.terminate();
    reply.postMessage(result);
  };
  worker.postMessage({ source: script, request: data.request }, [channel.port2]);
};
