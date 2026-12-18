# Web Live Tracker

Web Live Tracker is a desktop browser extension for Chrome and Firefox. It captures requests and responses from the tab you inspect and saves available files locally, organized by research ID, date, and URL.

| Browser | Installation and usage |
| --- | --- |
| Chrome | [Chrome guide](chrome/README.md) |
| Firefox | [Firefox guide](firefox/README.md) |

Download the Chrome and Firefox ZIPs from the **Releases** section of the GitHub repository. Each release uses the version from the merged story PR as its title and tag (for example, `v0.1.1`). The release notes list the story and task titles. Both editions use the same capture code.

[Deutsch](README_DE.md)

## Updating the extension version

Update [VERSION](VERSION) and the `version` fields in both browser manifests in the same commit. Use `MAJOR.MINOR.PATCH`, with major bumps for breaking changes, minor bumps for compatible features, and patch bumps for compatible fixes.

With Node.js available, run `sh scripts/package-extension.sh chrome` or `sh scripts/package-extension.sh firefox` to build the ZIPs in `dist/`. Packaging reads the version and manifests from the current commit and rejects a mismatch in either manifest.

## User plugins

In the DevTools panel, open **Plugins → Add plugin**. Each editor starts with a working example. Edit the script, choose **Review permissions**, then **Approve and enable**. Only enable code you trust. It can read matching response bodies and send data to approved sites. Disable a script to edit it. Scripts, approvals and enabled states are saved automatically in this browser profile. Editing clears approval. Results and logs are not saved. Use Show code to expand a saved script. Firefox 151 and later use a bundled QuickJS WebAssembly interpreter in a dedicated worker. Chrome uses an isolated sandbox page.

The example matches JSON from URLs ending in `/api/documents`. Try a response like this on a server you control.

```json
{"documents":[{"title":"Guide","url":"/guide.pdf"}]}
```

The plugin displays the title list and queues the PDF under `web-live-tracker/<research ID>/<date>/plugins/`. Each script exports a default object with a name, a trigger and an execute function. The trigger receives URL (without query or fragment), filename, method, status and mimeType. The handler also receives responseText. Return JSON-compatible data for display. Only the latest result is shown, up to 8192 characters.

Each execution has three seconds and may queue up to ten links with `api.download(url)`. Downloads begin after successful execution. Relative links resolve against the captured URL. Same-origin HTTPS is included. Declare additional exact HTTPS origins in `permissions.downloads` or use `["*"]` for all HTTPS sites. Changes require review. The tracker never prompts during automatic downloads. Browser security controls still apply.

Downloads run separately from capture, omit credentials, reject redirects and require the server to allow cross-origin reads (CORS). Duplicate URLs are skipped within a capture. Keep the panel open for pending work. Disable a plugin to cancel pending requests. Files already handed to the browser may finish saving.
