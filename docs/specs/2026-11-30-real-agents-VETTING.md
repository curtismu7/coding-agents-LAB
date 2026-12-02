# Vetting note: the real terminal for real agents (pty library and terminal widget), 2026-11-30

For the owner. Global rule 10. This note was written on 2026-11-30 as the vetting step **before** anything was added; every candidate below was tested in a scratch project outside any repo (deleted afterwards), on this Mac (macOS arm64, Node v26.8.2, npm 11.19.1). **The owner has since decided (see "Decision" at the end): two of these packages are now in the lab's web package and lockfile, and the rest were not added.** The sections in between are the original analysis and are kept as written.

## Why these are needed
Headless `claude -p` turns a hook "ask" into a refusal (spike result), so the page must show the agent's own interactive terminal. That needs three parts: (1) a **pty** so interactive `claude` believes it has a terminal; (2) a **transport** from the server to the page; (3) a **terminal widget** in the browser that draws the escape codes.

## Candidates

| Part | Candidate | Pin | Licence | Maintainer | Last release | Advisories | Native build? | Node 26 (tested) |
|---|---|---|---|---|---|---|---|---|
| pty | **node-pty** | 1.1.0 (2025-12-22) | MIT (npm and LICENSE file; GitHub shows "NOASSERTION", a detector gap) | Microsoft (tyriar, alexr00) | 1.1.0 stable; 1.2.0-beta.19 published today, so active | none published (repo advisories empty; `npm audit` 0) | Yes. Ships prebuilds for **darwin and win32 only**; Linux compiles with node-gyp | Works on darwin-arm64 after a `chmod +x` (see below) |
| pty | python3 stdlib `pty` bridge (no npm) | none (python3 is on the host; Python 3.9.6 here) | PSF | n/a, standard library | n/a | none to track | No | Not an npm package; the server spawns `python3 bridge.py` and talks over pipes. Spike 1b proves the same trick with `pty`/`script` |
| pty | `script -q /dev/null cmd` | none | OS tool | OS | n/a | none | No | No resize (window size cannot change after start), awkward key handling; fine for a spike, weak for a page |
| widget | **@xterm/xterm** | 6.0.0 (2025-12-22) | MIT | xterm.js org (tyriar) | 6.0.0 current | none published | No (pure JS) | Browser code; builds under the lab's vite |
| widget | @xterm/addon-fit | 0.11.0 | MIT | same | current | none | No | Browser only; sizes the terminal to its box |
| screen | @xterm/headless (+ addon-serialize 0.14.0) | 6.0.0 | MIT | same | current | none | No | Works: it drew `ESC[1;31mred` and I read the lines back from the server (see below) |
| transport | **ws** | 8.23.1 (2026-11-27) | MIT | lpinca | 8.23.1 current | 5 published, all **fixed in 8.23.0 or earlier**, so 8.23.1 is clean (DoS and ReDoS class) | No | Works: loopback echo over `ws://127.0.0.1` |
| transport | Server-sent events + POST for keys (no dependency) | none | n/a | n/a | n/a | none | No | Stdlib; Express already there |

Pins are exact versions, not ranges. `npm audit` on all six npm packages together: 0 vulnerabilities.

### What I tested (Node v26.8.2, darwin-arm64)
- `npm install node-pty@1.1.0 @xterm/xterm@6.0.0 @xterm/addon-fit@0.11.0 @xterm/headless@6.0.0 @xterm/addon-serialize@0.14.0 ws@8.23.1`: 7 packages, 6 s, 0 vulnerabilities.
- **node-pty did not work out of the box.** npm 11 withholds install scripts ("not yet covered by allowScripts"), and the tarball ships `prebuilds/darwin-*/spawn-helper` without the execute bit (confirmed in the packed tarball: mode `-rw-r--r--`). Result: `Error: posix_spawnp failed` on the first spawn, even after `npm install-scripts approve` and `npm rebuild`. After `chmod +x node_modules/node-pty/prebuilds/darwin-arm64/spawn-helper` it worked. So a real install needs a post-install step (a small `chmod` in the build or Dockerfile, or an allowScripts entry) and a test that fails loudly if it is missing.
- With the chmod: `/bin/echo` through the pty returned `hello-pty\r\n`, exit 0; `/bin/cat` echoed typed input and exited on Ctrl-D, exit 0.
- `@xterm/headless` is CommonJS: use `import xh from '@xterm/headless'; const { Terminal } = xh`. It rendered a coloured line and the screen text was readable per line (`['red line','second']`).
- `ws`: server and client on `127.0.0.1`, message round trip OK.
- Linux compile of node-pty: **UNVERIFIED** (no Docker or Linux host used here, by rule).

### Sizes
- Install: node-pty 62 MB (all platform prebuilds plus winpty and conpty sources; only about 135 KB is used on one platform), @xterm/xterm 6.0 MB, headless 1.9 MB, addon-serialize 216 KB, addon-fit 44 KB, ws 196 KB.
- Browser bundle: `@xterm/xterm` `lib/xterm.mjs` is 345 KB raw, about 88 KB gzipped, plus 7 KB CSS; with addon-fit under 100 KB gzipped added to the page. The lab's current web bundle size was not measured here (UNVERIFIED how large the relative increase is).

## The `claude` CLI itself (Docker and host)
- Host: `~/.local/share/claude/versions/2.1.319` is a single **native binary (307 MB)**; the host-run lab uses it as is. I did not touch the folder's config.
- npm: `@anthropic-ai/claude-code` latest is **2.1.333** (the tested version is 2.1.319, so a pin is a choice to re-run the spike on). The package itself is 210 KB: a wrapper with a `postinstall: node install.cjs` and **optional platform packages** (`-linux-x64`, `-linux-arm64`, `-linux-x64-musl`, `-linux-arm64-musl`, darwin, win32) that carry the native binary. The musl package I looked at is 385 MB unpacked, darwin-arm64 398 MB. The image would grow by roughly 0.4 GB (UNVERIFIED for the exact layer size). The lab's image is `node:26-alpine`, so the musl package applies.
- Licence: npm says "SEE LICENSE IN LICENSE.md": "© Anthropic PBC. All rights reserved. Use is subject to the Legal Agreements" at code.claude.com/docs/en/legal-and-compliance. It is **not** an open-source licence, and I found no explicit redistribution grant. Baking it into a local, never-published image that only you run is the same as installing it; **publishing that image or sharing it with colleagues would be redistribution** and needs your decision (or each user installing it themselves). The legal text itself I did not read in full: UNVERIFIED.
- Advisories for it: not checked beyond npm's audit being clean on the lab's own packages. UNVERIFIED.

## What the Docker image needs
- **node-pty on Alpine/musl:** no Linux prebuild, so `npm ci` compiles it: `apk add --no-cache python3 make g++ linux-headers` in the build stage (about 200 to 300 MB of build tools, UNVERIFIED), copy the built `node_modules` into the final stage, and `chmod +x` the helper. A Node 26 and musl compile has **not** been tested.
- **python3 bridge instead:** the final image needs only `apk add python3` (about 50 MB, UNVERIFIED) and no compiler.
- **claude CLI:** `npm i -g @anthropic-ai/claude-code@<pin>` (musl package, about 0.4 GB) and the image still runs as user `node` with no real config (the run directory is the home).
- xterm.js and its addons are build-time only (vite bundles them into `web/dist`); ws is a small runtime dependency of the server.

## Loopback, CSP and WebSocket (two lines)
The lab sends no Content-Security-Policy (none found in the server or `index.html`), so a same-origin `ws://127.0.0.1` needs no policy change; a WebSocket upgrade bypasses Express middleware, so the **Host check, the same-origin (Origin) check and the loopback bind must be re-implemented on the upgrade request**, plus a one-time run token so a page cannot attach to someone else's terminal. Under SSE+POST the existing middleware already applies unchanged.

## Ranking and recommendation
1. **node-pty 1.1.0 + @xterm/xterm 6.0.0 + @xterm/addon-fit 0.11.0 + ws 8.23.1**: the standard route, Microsoft and the xterm.js org (the same stack as VS Code's terminal), MIT, clean audit, active. Costs: a native module (compile on Linux, chmod fix on macOS) and the install-script gate.
2. **python3 stdlib pty bridge + @xterm/xterm + addon-fit + SSE/POST (or ws)**: no native module, no compiler in the image, works on host and Docker alike; cost is a small bridge script the lab owns and tests (resize via an ioctl message). Lowest dependency risk, more of our own code.
3. `script` or a headless-only screen: not recommended (no resize; `@xterm/headless` is only useful if the page should show a text snapshot rather than a live terminal, and it is optional).

My recommendation: **start with option 2 for the host and Docker alike, keep option 1 as the upgrade** if the bridge proves fragile. This adds only front-end packages (xterm, addon-fit) and, if you prefer a socket, ws. It avoids the node-gyp, musl and prebuild issues I hit.

## What you must approve (plain list)
1. Adding `@xterm/xterm@6.0.0` and `@xterm/addon-fit@0.11.0` to the web package (MIT, build-time, about 88 KB gzipped).
2. Choosing the pty route: (a) python3 bridge (no npm package), or (b) `node-pty@1.1.0` with the `chmod`/install-script handling and a Linux compile step in the Dockerfile.
3. Choosing the transport: SSE+POST (no dependency) or `ws@8.23.1` (MIT, audit-clean at that version only; never a lower one).
4. Whether the image may contain `@anthropic-ai/claude-code` (all rights reserved; about 0.4 GB), at which pin (2.1.319 tested, 2.1.333 latest), and that the image must then **not be published or shared**.
5. Adding python3 (option 2) or python3, make and g++ (option 1) to the image.

## Decision (owner, answered 2026-11-30 and 2026-12-01; this note's recommendation was taken)
- **Terminal route:** the python3 stdlib `pty` bridge (`server/src/realAgent/pty-bridge.py`), option 2 above. No `node-pty`, no native module.
- **Transport:** Server-Sent Events for the output plus POST for the answer keys. No `ws`. The existing Host, Origin and workspace checks cover both.
- **Packages added, pinned exactly, in `web/package.json` and `package-lock.json`:** `@xterm/xterm` 6.0.0 and `@xterm/addon-fit` 0.11.0 (both MIT, build-time). **Nothing else was added**, in the web package or the server.
- **Docker:** host-run only. The image gets neither the Claude Code CLI (its licence is "All rights reserved", no redistribution grant found) nor python3, and the Dockerfile is untouched; the page says plainly that real agents need a host run.
- **Tripwire:** the proxy plus the 250 ms socket sampler is accepted as the proof for criterion 5 (and, since the review rounds, walks the agent's process tree and reports `sampler: unavailable` rather than claiming 0 when it cannot run).
- **Still open:** Real mode against the live AI Gateway needs the owner's go; it has only been exercised against a fake gateway.

