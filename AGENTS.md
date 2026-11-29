# PCDE App repository workflow

- Editable frontend is `web/`. `dist/pages/` and `dist/server/` are generated outputs.
- The user requested a local commit for every completed logical change. Test the relevant change, then commit it with a descriptive message. Do not leave completed edits uncommitted.
- Keep changes and commits local by default. Push to `origin/main` (`Unicoursium/InE_SC`) only when the user explicitly asks to sync that delivery to GitHub. The software team's repository is `upstream`.
- Never force-push. Do not commit real measurements, screenshots of private data, databases, `.venv`, API keys, tokens or generated bundles.
- `npm test` and `npm run build` verify GitHub Pages. `npm run build:worker` verifies the optional Cloudflare backend.
- Pages itself is static: it serves files only. Accounts, AI and clinic search come from the Cloudflare Worker named in `scripts/pages-backend.json`; without that file Pages has no backend. Do not claim Pages runs Python or server code. Do not embed credentials in browser source or in that file.
- `npm run build:cloud` + `npx wrangler@4 deploy` updates the Cloudflare backend. Secrets go in with `wrangler secret put`, never into the repository.
- Hardware readings must remain distinguishable from simulated data. Missing/expired readings are not zero or a health diagnosis.
