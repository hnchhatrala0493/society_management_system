# MyEgate – System Workflow Documentation

How the MyEgate platform works today (Admin Portal, Resident App, Guard App and their three backends), traced from the source code at repository commit `6d18374`. Version 1.0, generated 2026-12-09.

| File | What it is |
|---|---|
| `MyEgate_Complete_System_Workflow.pdf` | The full document (A4 portrait, 58 pages): executive summary, architecture, society set-up, guard and resident onboarding, society switching, roles, daily operations, ten flowcharts, API and database reference, troubleshooting, implemented-vs-missing audit, assumptions and glossary. |
| `MyEgate_Complete_System_Workflow.md` | The same content as Markdown, with the diagrams as Mermaid. |
| `MyEgate_System_Flow_Diagrams.md` | Mermaid source of the ten flowcharts plus the structure, database and architecture diagrams. |
| `MyEgate_Role_Permission_Matrix.pdf` | Role overview, Admin Portal permission matrix, approval rights, Resident/Guard API permission matrix and role assignment rules (A4 landscape, 13 pages). The matrices are generated from `web/backend/src/role-catalog.ts` and `backend/src/access/catalog.ts`. |

Companion: `docs/api-documentation/` (every endpoint with request and response fields and test evidence).

## Regenerating

The generator only reads the repository and writes inside this folder. It needs Node.js 22.18 or later (it loads the two TypeScript role catalogues with Node's built-in type stripping) and Chrome or Edge for printing.

```sh
DOC_DATE=2026-12-09 node docs/system-workflow/tools/build.cjs          # Markdown files + tools/build/*.html
node docs/system-workflow/tools/print-pdf.cjs workflow                 # MyEgate_Complete_System_Workflow.pdf
node docs/system-workflow/tools/print-pdf.cjs role-matrix              # MyEgate_Role_Permission_Matrix.pdf
```

- `tools/content/*.md`: the written content (sections 1–16). Edit these, not the generated files.
- `tools/diagrams.cjs`: the flowchart definitions, the SVG swimlane renderer and the Mermaid generator (`node tools/diagrams.cjs <dir>` writes an HTML preview).
- `tools/build.cjs`: Markdown to HTML conversion, cover and contents, role matrix.
- `tools/print-pdf.cjs`: headless-Chrome printer (two passes so the contents page numbers are exact). It was adapted from `docs/api-documentation/tools/print-pdf.cjs`, which is unchanged.
- `tools/build/`: intermediate print sources. They are recreated by `build.cjs` and can be deleted.

Without `DOC_DATE` the current date is used. The commit shown on the cover is read from `git rev-parse --short HEAD`.
