# @compadr/format

The decision record format of [Compadr](https://compadr.io): the `compadr:` fields of a record, the ADR dialects that Compadr reads (adr-tools, MADR, Log4brains), and the JSON schemas of its reports.

```bash
npm install @compadr/format
```

```ts
import { readFileSync } from 'node:fs'
import { parseAdr } from '@compadr/format'

const path = 'docs/adr/0001-record-architecture-decisions.md'
const record = parseAdr(path, readFileSync(path, 'utf8'))
```

`parseAdr` returns the title, the status, the date, the relations and the `compadr:` fields of the record, or `null` when the file is not a record.

A record named by its date (`20200924-use-markdown.md`, as Log4brains writes it) carries no number. `parseAdr` reads it only when `options.number` gives its rank in its folder, and `options.names` gives the ranks of the other dated records, so that a link to their file counts as a citation. The record then carries its name (the file name without `.md`) in `name`.

The status comes from the frontmatter, a `Status:` line of the header or a `## Status` section. A table gives the status too: the reading takes the second cell of a row whose first cell is "Status" (`| Status | Approved |`), in a table of the header or in a table that opens the `## Status` section. The header row of a table, which a rule (`|---|---|`) follows, is not a status. The header stops at the first second-level heading. When that heading is a subtitle, or the title of a record without a first-level title, and a status line follows it in the first 30 lines, the header goes on to the next second-level heading. When the `## Status` section holds a dated list of states (`- 2024-09-09: Accepted`), the latest state gives the status. "Approved", "Merged" and "Decided" on its own count as accepted, and "Pending" counts as proposed. A word that gives the progress of the work is read too: "Implemented", "Partially implemented" and "Implementing" count as accepted, "In review" and "On hold" as proposed, "Withdrawn", "Abandoned" and "Declined" as rejected, and "Reverted" as deprecated. These words give the status only when the text holds no status word: "Implemented. Superseded by ADR-0013" is superseded. "Implementable", "Deferred" and "Not implemented" give no status. A sentence such as "Decided to wait" gives no status. Under `## Status`, a sentence that refuses the decision gives rejected when no status word comes before it in the first paragraph: "The team decided not to move forward with this change", "We decided against this option".

The JSON schemas are part of the package:

| Schema | Content |
|---|---|
| `@compadr/format/drift-report.schema.json` | Drift report of `compadr drift` |
| `@compadr/format/semantic-findings.schema.json` | Findings of the semantic check |
| `@compadr/format/assist-request.schema.json` | Request to the assist service |
| `@compadr/format/assist-suggestion.schema.json` | Suggestion of the assist service |
| `@compadr/format/next-steps.schema.json` | Next steps of a repository, computed from its drift report |
| `@compadr/format/inventory.schema.json` | Inventory of the documents of a repository, each one in a class |

The [documentation](https://compadr.io/docs/) describes the fields and the reports. Questions and bugs go to the [issues](https://github.com/DesignHorizonDev/compadr/issues) or to contact@compadr.io.

## License

The format is under the Apache License 2.0 (`LICENSE`, `NOTICE`).
