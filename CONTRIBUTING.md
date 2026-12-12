# Contributing to Linker

Thank you for helping improve Linker. Keep changes focused, preserve bilingual parity (English and Korean), and ensure tests pass before opening a pull request.

## Prerequisites

- Node.js (see `engines.node` in [package.json](package.json))
- npm

## Local Setup

```bash
git clone https://github.com/mindsurf0176/linker.git
cd linker
npm ci
npm test
```

If you only need to run server, MCP, and UI tests without downloading Electron desktop binaries:

```bash
npm ci --ignore-scripts
npm test
```

## Development Conventions

- **Zero unsafe DOM HTML APIs**: Do not use `innerHTML`, `outerHTML`, `insertAdjacentHTML`, or `document.write` in `public/` or `desktop/`. Use DOM creation helpers (`document.createElement`, `textContent`, etc.).
- **Bilingual EN/KO parity**:
  - Update both English and Korean strings when changing user-facing behavior across `src/i18n.js`, `public/i18n.js`, and `desktop/i18n.cjs`.
  - Keep `README.md` / `README.ko.md` and `docs/*.md` / `docs/*.ko.md` aligned when changing commands, schemas, or UI workflows.
- **No secrets or local paths**: Never commit database files (`*.db*`), `.token` files, or machine-specific paths.

## Verification Checklist

Run these checks locally before submitting a pull request:

```bash
npm test
git diff --check
```

If you modified Electron packaging (`desktop/`), also verify syntax and shared desktop tests:

```bash
node --check desktop/main.cjs desktop/preload.cjs desktop/setup.js desktop/i18n.cjs desktop/builder.cjs
```
