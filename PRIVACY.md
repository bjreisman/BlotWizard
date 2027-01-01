# Privacy & Security

BlotWizard runs locally on your computer. Western blot scans, experiment metadata, and exported figures are never uploaded to a BlotWizard server, and the application includes no analytics, telemetry, or tracking cookies.

Because BlotWizard can run in several modes (hosted web app, local server, desktop app, or optional AI agent integration), this page describes the data flow and security boundaries for each.

## 1. Web App (`https://benjaminreisman.com/BlotWizard/`)

When you open the hosted web app:

- **Client-side processing:** All file decoding (LI-COR `.zip`, Bio-Rad `.scn`/`.mscn`, TIFF, PNG, Excel), rendering, densitometry, PDF/SVG generation, and `.bwz.zip` bundling execute locally inside your browser tab.
- **No outbound data requests:** The application makes no external API, analytics, or crash-reporting requests. The `Liberation Sans` fonts used for figure rendering and PDF export are self-hosted from the same origin (`./fonts/`).
- **Minimal browser storage:** BlotWizard writes only local UI preferences to `localStorage`: `blotwizard_theme` (`"light"` or `"dark"`) and `blotwizard_preferences_v1` (your saved figure style defaults, default/custom MW ladders, and remembered dropdown options, all resettable from **Defaults → Reset to Factory Defaults**). Raw scans and project state stay in memory for your session and are written to disk only when you explicitly save or export.
- **Static hosting note:** The web app is served as static HTML, JS, and CSS files via GitHub Pages. Standard web server, CDN, or DNS access logs for loading those static site assets are governed by GitHub Pages, while your blot files, filenames, labels, and metadata are never transmitted over the network.

## 2. Local Mode (`Launch BlotWizard.command` or `npm run dev`)

Running BlotWizard locally starts a Vite development server on `localhost` so the browser UI can use native macOS file/folder pickers, write workspace folders directly to disk, and reveal saved files in Finder.

The local workspace bridge (`vite-plugin-local-workspace.ts`) enforces the following local boundaries:

- **Loopback only:** `/api/local/*` endpoints reject any non-loopback network connection (`127.0.0.1` / `::1` only).
- **Same-origin and token authentication:** Every request must pass `Host`, `Origin`, and `Sec-Fetch-Site` same-origin checks and present a random per-session 256-bit token (`x-bwz-local-token`) injected into the page by the local server. POST endpoints also require `application/json`.
- **Explicit directory allowlists:** Writes and Finder reveals are restricted to directories you choose through native pickers (or the folder of a `.bwz.zip` session you opened). Path traversal and symlink reads are blocked.
- **Safe overwrite and crash recovery:** Local saves check for existing outputs before overwriting and use an atomic write-ahead journal (`atomicWorkspaceWriter.ts`) with SHA-256 verification so interrupted writes can roll back.

## 3. Desktop App (Electron)

The optional Electron wrapper (`electron/main.cjs`) loads the local production build from disk (`dist/index.html`) with renderer isolation enabled:

- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`

## 4. Optional AI Agent / MCP Mode

BlotWizard includes an optional headless CLI and local MCP server (`dist-agent/blotwizard-mcp.mjs`) for AI agents (Claude Code, Codex, Claude Desktop, and Antigravity).

- **Local execution:** All image decoding, leveling, quantification, and file exports run locally on your machine over stdio.
- **What leaves your machine in AI agent mode:** To inspect scans and verify figures visually, MCP tools return rendered PNG previews and project metadata JSON to your AI host application. That host application sends those images and metadata to whichever LLM provider you have configured (for example, Anthropic, OpenAI, or Google).

> **Recommendation for unpublished, proprietary, or clinical/patient-linked data:**
> - Use the browser web app, local GUI, or headless CLI (without an external LLM) when data must remain strictly on your machine.
> - Use AI agent / MCP mode only if sending rendered blot previews and metadata to your chosen AI provider is permitted by your lab and institutional policies (or when connected to an approved local or enterprise model).
> - Avoid including patient identifiers or PHI in scan filenames, lane labels, or experiment metadata.

## 5. Verifying These Claims Yourself

BlotWizard is open source under the MIT License:

1. **In your browser:** Open Developer Tools > **Network** while loading scans, quantifying bands, and exporting PDFs. After the initial page and bundled font files load, you should see no outbound network requests.
2. **In the source code:** Search all network and storage calls directly in the repository:
   ```bash
   rg "fetch\(|XMLHttpRequest|WebSocket|localStorage|sessionStorage|indexedDB" src/ electron/ index.html
   ```

If you discover a security or privacy issue, please report it via [GitHub Issues](https://github.com/bjreisman/BlotWizard/issues) (or contact the creator directly for sensitive reports).
