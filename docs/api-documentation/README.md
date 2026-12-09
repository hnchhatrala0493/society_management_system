# API documentation and integration audit

| File | What it is |
|---|---|
| `MyEgate_Complete_API_Documentation.pdf` | The audit as a PDF (A4 landscape, contents with page numbers, bookmarks, running header and footer). |
| `MyEgate_Complete_API_Documentation.md` | The same content as Markdown. |
| `api-inventory.json` | Machine-readable inventory: one entry per endpoint with contract, client usage, test evidence and statuses. |
| `tools/` | The scripts that produce all three. `build/` holds intermediate files and is not committed. |

## Regenerate

Run these from the repository root. Each backend must be built first (`npm run build` in `backend`, `guard-app/backend` and `web/backend`).

```bash
NODE_PATH=backend/node_modules node docs/api-documentation/tools/extract-specs.cjs   # OpenAPI + Express route tables, no database needed
node docs/api-documentation/tools/scan-clients.cjs                                   # client calls: app/src, guard-app/src, web/src, landingPage
node docs/api-documentation/tools/scan-tests.cjs                                     # HTTP requests made by the backend test suites
node docs/api-documentation/tools/build-inventory.cjs <test-results-dir>             # joins everything -> api-inventory.json
node docs/api-documentation/tools/render-docs.cjs                                    # -> .md and build/api-doc.html
node docs/api-documentation/tools/print-pdf.cjs                                      # -> .pdf (needs Chrome or Edge)
```

`<test-results-dir>` holds the results of one test run: Jest `--json --outputFile=<name>.json` files and node:test
`--test-reporter=junit --test-reporter-destination=<name>.xml` files of the three backends. Only test names and outcomes
are read. Without it, every endpoint is reported as NOT VERIFIED.

The statuses and the evidence behind them are explained in section 2 of the document.
