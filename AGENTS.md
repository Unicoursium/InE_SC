# PCDE App repository workflow

- Editable frontend is `web/`. `dist/pages/` and `dist/server/` are generated outputs.
- The user requested a local commit for every completed logical change. Test the relevant change, then commit it with a descriptive message. Do not leave completed edits uncommitted.
- Keep changes and commits local by default. Push to `origin/main` (`Unicoursium/InE_SC`) only when the user explicitly asks to sync that delivery to GitHub. The software team's repository is `upstream`.
- Never force-push. Do not commit real measurements, screenshots of private data, databases, `.venv`, API keys, tokens or generated bundles.
- `npm test` and `npm run build` verify GitHub Pages. `npm run build:worker` verifies the optional Cloudflare backend.
- Pages is static. Do not claim that it runs Python, accounts, AI or cloud APIs. Do not embed credentials in browser source.
- Hardware readings must remain distinguishable from simulated data. Missing/expired readings are not zero or a health diagnosis.
