# Compadr reference

This page describes each command of the command line, the console, the MCP server and the files that Compadr reads and writes. The [README](../README.md) gives the installation and the first steps.

The examples run the command line built from a clone of this repository (`node packages/cli/dist/cli.js`). With the package installed from npm, `npx compadr` runs the same commands.

## Drift report

`compadr drift` reads a repository at one git reference, without writing to it, and writes its drift report as JSON. The report follows the schema in [`packages/format/schema/drift-report.schema.json`](../packages/format/schema/drift-report.schema.json).

```bash
yarn build
node packages/cli/dist/cli.js drift ../my-repo --ref main --adr-dir docs/adr --out /tmp/drift.json
```

| Option | Role | Default |
|---|---|---|
| `--ref` | Git reference to analyse | `HEAD` |
| `--adr-dir` | Folder of the decision records | See [Folder of the records](#folder-of-the-records) |
| `--name` | Name shown in the report | Name of the root folder of the repository |
| `--out` | File to write, outside the analysed repository | Standard output |

A command can name any folder inside the repository. Compadr then reads the whole repository from its root, as if the command named the root. `--adr-dir`, `compadr.yml` and the file paths of the commands and of the report are relative to the root. The reports, the console and the requests to the assist service name the repository after its root folder, unless `--name` gives another name.

The command exits with 1 when git fails, and with 2 on a usage error. When the folder holds no decision record, the command writes the report all the same and exits with 0. It then prints on the standard error where Compadr looked, how to name another folder, and how to write a first record with `compadr init`. The other commands that read an empty folder print the same lines, except `compadr assist draft`, which can draft the first record. `compadr check`, the other kinds of `compadr assist` and the commands that write or check records (`index`, `map`, `agents`, `anchor`, `mark-checked`, `rules`, `features --plan`) then exit with 1. `compadr coverage`, `compadr decisions`, `compadr next` and `compadr features` without `--plan` go on and exit with 0.

## Next steps

`compadr next` shows what a person can do now in a repository, the first step first. The console server gives the same steps on `GET /api/next-steps/<id>`, for the report `<id>`.

```bash
node packages/cli/dist/cli.js next ../my-repo
node packages/cli/dist/cli.js next ../my-repo --json
```

| Step | When |
|---|---|
| `candidate-documents` | The folder holds no record, and the inventory finds documents that look like decisions. This step then comes first |
| `write-first-decision` | The folder holds no record. This step is then the last one |
| `accept-decision` | Decisions are proposed, and none is accepted. The coverage stays at zero until then |
| `fix-broken` | Signals say that decisions no longer match the code |
| `review-signals` | Signals ask a person for a review |
| `accept-proposed` | Proposed decisions wait for acceptance, next to accepted ones |
| `read-coverage` | Fewer than half of the zones of the code are covered |

The Overview of the console shows the most useful step of every repository in a banner, with the only primary button of the page. The other steps are folded under it, and grouped by repository when the console reads several. The card of each repository gives its own next step as a link.

The output of `compadr next` names the repository once, on its first line. Each following line names the command, or the view of `compadr console`, where a person acts on its step. The line of `accept-proposed` lists the numbers of the proposed decisions: the first five, then a count of the others.

`--json` writes the list as the schema [`next-steps.schema.json`](../packages/format/schema/next-steps.schema.json) describes it. Each step has a kind, a target, a method (`automatic` or `ai`), the condition that closes it and the values of its text. A reader ignores a kind that it does not know. The command exits with 0, whatever the steps.

The values of a step (`data`) are strings, numbers or booleans. A reader ignores a value that it does not know, and some values are optional: the engine leaves out a value that does not exist.

| Step | Value | Meaning |
|---|---|---|
| `candidate-documents` | `probableDecisions`, `drafts` | Number of probable decisions and of drafts in the inventory |
| `candidate-documents` | `citations`, `citingFiles` | Citations of these documents in the code, and code files that cite them |
| `write-first-decision` | `decisionsDir`, `decisionsDirSource`, `ignoredFiles` | Folder where Compadr looked for the records, where that folder comes from (`option`, `config`, `detected` or `default`), and number of its files not named like a record. The last two are optional |
| `accept-decision`, `accept-proposed` | `proposed` | Number of proposed decisions |
| `accept-decision`, `accept-proposed` | `proposedDecisions` | Numbers of all the proposed decisions in ascending order, separated by a comma without a space (`"35,41,43"`). The list is complete, however long: a reader shortens it for display |
| `fix-broken` | `broken` | Number of broken signals |
| `review-signals` | `review` | Number of signals to review |
| `fix-broken`, `review-signals` | `oldestCitedAt` | Optional. Oldest date of citation (UTC) among the signals of the step that concern a reference of a record. It is left out when no such signal has a date, for instance when the code cites a superseded or unknown decision |
| `read-coverage` | `covered`, `zones` | Number of covered zones, and number of zones |
| `read-coverage` | `largestUncoveredZone`, `largestUncoveredZoneFiles`, `largestUncoveredZoneCoverage` | Optional, together. Path, number of code files and coverage (`thin`, `folder-only` or `none`) of the uncovered zone with the most files, the first path on a tie. They are left out when no uncovered zone holds a file |

## First record

`compadr init` writes the first decision record of a repository whose folder holds none. It works like the other correction commands: the change is committed on a new branch of a temporary clone, or added to a local draft with `--draft`, and the working copy is never written.

```bash
node packages/cli/dist/cli.js init ../my-repo --draft first
node packages/cli/dist/cli.js init ../my-repo --classic --push
```

By default the record is `0001-first-decision.md`, a template with the status proposed. It cites the largest folder of code that no decision reaches. A person fills in its sections, then changes its status to accepted. With `--draft`, the record stays in the local draft until `compadr draft publish` pushes it, on the branch `compadr/<name>` by default: a person fills it in on that branch. With `--classic`, the record is `0001-record-architecture-decisions.md`, the first record of adr-tools, with the status accepted. The command refuses a folder that already holds a record, at the tip of the draft too. It then proposes to run `compadr check` in CI.

## Folder of the records

Compadr finds the folder of the decision records in this order:

1. The folder that the command names with `--adr-dir`, or that the server of the console or of the portal names.
2. The key `decisions.dir` of the `compadr.yml` at the root of the repository.
3. The first of these folders that holds a record: `docs/adr`, `docs/adrs`, `docs/decisions`, `docs/architecture/decisions`, `doc/adr`, `doc/decisions`, `architecture/decisions`, `adr`, `adrs`, `decisions`.
4. `docs/adr`.

```yaml
# compadr.yml, at the root of the repository
decisions:
  dir: architecture/records
```

The settings file is `compadr.yml` at the root of the repository, or else `compadr.yml` in the folder of the records. When both exist, the file at the root applies, and the other one is not read. Only the file at the root can set `decisions.dir`.

A record is a Markdown file named by its number or by its date (see [Names of the records](#names-of-the-records)). Compadr reads only those files in the folder. The report lists the other files of the folder under `decisionsFolder.ignored`, without reading them: the first 50 by name, and their count. `README.md`, `compadr.yml`, `features.yml`, `INDEX.md` and `MAP.md` are not listed, since Compadr reads or writes them. `decisionsFolder.source` says where the folder comes from (`option`, `config`, `detected` or `default`), and `decisionsFolder.configFile` names the `compadr.yml` that was read.

### Names of the records

Compadr reads two conventions of file names.

| Convention | Examples | Number of the decision |
|---|---|---|
| Numbered | `0012-use-postgres.md`, `012-use-postgres.md`, `00012-use-postgres.md`, `ADR-0012-use-postgres.md`, `adr_012_use_postgres.md`, `0012_use_postgres.md`, `0012.md` | The number of the file name, from 0 to 9999 |
| Dated (Log4brains) | `20200924-use-markdown.md`, `2020-09-24-use-markdown.md` | The rank of the record in its folder |

A dated record receives as its number its rank in the order of the dates, then of the names, from 1. In a folder that also holds numbered records, the dated records take the ranks after the highest number. The report gives the name of a dated record (its file name without `.md`) in the optional field `name` of its decision. A numbered record has no `name`.

The messages of the command line, `INDEX.md` and `MAP.md` label a dated record by the date of its name (`2020-09-24`), and a pull request names it by its name. The keys of `compadr check` keep its number.

The code and the other records cite a dated record by its name, as Log4brains writes it: `// @adr 20200927-avoid-default-exports`, or a link to its file in a `Superseded by` or `Amends` line. `ADR-0005` does not cite a dated record, since nobody writes its rank.

The rank of a dated record can change. A record added later with an older date, or a second record of the same day whose name comes first, moves the ranks of the records after it. A numbered record added to a folder that holds dated records moves the rank of every dated record, since the dated records follow the highest number. The numbers of the report, the addresses of the console (`/decisions/5`) and the decisions that the local draft keeps by number then name other records.

In a folder that holds dated records, `compadr assist draft --draft <name>`, the MCP tool `propose_decision` and the button "Suggest a record from this change" of the Reviews view name the next record by the date of the day (`20261210-title.md`, or `2026-12-10-title.md` when the latest dated record writes the date so). That record comes last, and the other ranks stay the same. Its title carries no number, and it links the records that it amends or supersedes by their file.

## Inventory of the documents

`compadr inventory` lists the documents of a repository outside its decision records. A repository without records often writes its decisions in other documents, such as design notes or RFCs, and its code cites them. The command computes the inventory without AI, sends nothing, and reads the repository through `git ls-tree`, `git show` and `git grep` only.

```bash
node packages/cli/dist/cli.js inventory ../my-repo
node packages/cli/dist/cli.js inventory ../my-repo --json
```

The inventory reads the `.md`, `.mdx`, `.markdown`, `.rst` and `.adoc` files, outside the records and outside `node_modules`, `vendor`, `third_party` and `.yarn`. Release notes and changelog fragments (`CHANGELOG`, `changelog.d/`, `.changeset/` and the like) are counted and not listed.

The status of a document is read in its head only: the key `status` of a YAML front matter, or a line `Status:` in its first 30 lines. The inventory keeps the first sentence of the status, as written.

Each document gets one class, tried in this order:

| Class | Documents |
|---|---|
| `working-rules` | `CONTRIBUTING`, `CODE_OF_CONDUCT`, `SECURITY`, `AGENTS.md` and the like, at the root or in `docs/`, and the documents of a folder whose name starts with a dot at the root, such as `.github/` |
| `guide` | A path that names a guide, a tutorial, a how-to or a runbook. A template, and an input or an expected output of a test next to a specification (`test.md`, `test2.md`, `test1.expected.md`) |
| `draft` | A file name with `draft` or `wip`, or a status that is not decided yet, such as proposed, exploration, idea or review |
| `probable-decision` | A decided or superseded status, with numbered headings, named rules such as `**R6a**`, or many words of decision. A document of a design folder (`rfcs/`, `design/`, `proposals/`, `specs/`, `decisions/`, `keps/`), except the README or the index of the folder itself. A document without a status that has both the structure and the words of a decision, on 60 lines or more, and at least 3 words per hundred lines that weigh a choice (decision, decided, we will, we chose, rationale, motivation, alternatives, options considered, trade-off, consequences, supersedes, amendment, authoritative, proposal, and their French equivalents). A set of instructions for coding agents uses "must" and numbered steps, but weighs no choice, and stays a guide |
| `guide` | Every other document |

Three marks complete the class. `copy` marks a document with the same text as another one, and `copyOf` names the original: a document under `docs/` first, then the shortest path. `superseded` marks a status that says that the document was replaced, deprecated or rejected. `no-status` marks a probable decision that writes no status.

The inventory counts the citations of each document in the code, outside the documentation files and the third-party code. The code cites a document by a short name of its title ("RFC 12", "Appendix H"), by its file name, by its path, or by a rule that it defines. Generic file names such as `README.md` do not count. A number of section after the name is kept ("Appendix H §9", "RFC 12 section 2"). `citations.zones` lists the zones of the code that cite the document most, as the drift report names its zones.

A citation is broken in two cases. Its path names a folder of the repository but no file of it. Or its section names no numbered heading of the cited document. The inventory does not report a path in a test file, a path whose folder does not exist (scripts often build such paths), a path to a release note, or a short name that matches no document.

`--all` lists the guides and the working rules, which the text counts otherwise. `--json` writes the inventory as the schema [`inventory.schema.json`](../packages/format/schema/inventory.schema.json) describes it. The command exits with 0, whatever the inventory. The engine gives the same inventory with `createInventory(path, options)`.

When the folder of the records holds no record, the drift report carries a summary of the inventory in its optional field `inventory`: the number of documents, of probable decisions and of drafts, the citations of the probable decisions and drafts, the code files that cite them, and the broken citations. A report whose folder holds records has no such field. The commands that print where Compadr looked for the records then add one line, such as "3 documents of the repository look like they hold decisions, and 12 code files cite them 40 times", with the command that lists them.

## Console

`compadr console` serves the console on the decisions of one or more repositories. It runs `compadr-console`, the program of `@compadr/console`: the console is under the FCL, so the command line never imports it.

The Overview opens on a band that adds up the decisions of every repository by state, from the same `decisionStates`. Its title gives the number of decisions that the code departs from, which are the broken ones and those to review. A repository without a record adds no count, and the band names it. A server that leaves `decisionStates` out of a repository gets a general title without counts. A folded list under the band explains the terms of the page.

A repository without a record has no decision to drift from. In place of its drift by decision, the Overview lists the decision numbers that its code cites, the most cited first, with the number of code files that cite each one. The first records can take these numbers.

When the server of the console keeps a draft, the step of a repository without a record becomes "Write the first record of <repository>". The step offers its starting points: the three most cited documents that look like decisions, the two decision numbers that the code cites most without a record, and an empty record from the template. Its primary button writes the record from the chosen start in the draft, then opens the draft. The step of the documents that look like decisions joins this step, which links to them. When the server refuses the chosen start, the step shows the reason and asks for another start. Once the draft holds the first record, the step and the card of the repository open the draft instead, since the server writes the first record only in a folder without records.

The Overview gives each repository a card. The card shows a bar of its decisions by state, from `decisionStates` in each repository of the overview: `{ "broken", "review", "order", "inSync" }`. A decision counts once, in the state of its most severe signal, as the list of decisions shows it. The local console computes these counts from the report of the followed reference. A server that leaves the field out gets a bar of its signals by level instead, without an in-sync part.

The server gives the inventory of the documents of a repository on `GET /api/inventory/<id>`, for the report `<id>`, as [`inventory.schema.json`](../packages/format/schema/inventory.schema.json) describes it. It computes the inventory at the commit of the report, once per commit. It answers 404 with `No such report` for an unknown report, and with `No inventory for this report` for a report without a repository, such as a local draft.

The Documents page lists that inventory. Its cards show the documents that look like decisions first, then the guides, the working rules and the broken citations. A row opens the detail of a document: its status, its marks, its short names, its rules and its citations. Without decision records, the main action is "Write a first decision", and the page names the probable decision that the code cites most as the document to read first. With decision records, the main action is "Open Decisions".

The console opens on the Overview, on a portal as on a local console. Its sidebar lists the views in the order of the work on a repository: the Overview, then Understand (Decisions, Feature map, Documents, Files, Coverage), Fix (Drift, Links to repair, Reviews) and Publish (Draft changes). An entry shows a count when it has one: the decisions of the report, its broken signals, its proposed decisions and the commits of the draft. A repository without a decision record shows the count of the draft only. The guide of the MCP server is a link at the bottom of the sidebar.

The views Account, People, Integrations and AI credits belong to the hosted portal. A local console leaves them out of its sidebar, and their address shows a page that says so.

```bash
yarn build
node packages/console/dist/server/console.js ../my-repo ../other-repo --ref main
```

The server reads each repository at its reference, without writing to it, and listens on `127.0.0.1:4180` by default. It computes a drift report again only when the commit of the reference changes. It keeps the reports of the last commits in the same folder as `compadr mcp` (`--cache-dir`, `--no-cache`), so a new server or a new MCP server answers at once on a commit already analysed. The server answers only requests addressed to `localhost`, to an IP address or to the `--host` name, so that a page of another site cannot read the decisions through a domain name of its own. The API also refuses a request that the browser names as coming from another site, and its answers are never kept in a cache.

With `--host` on an address other than this machine, the console creates a random token at start and prints its address with the token (`http://<host>:<port>/?token=…`). The first visit keeps the token in a cookie of the site, and every request without it gets 401. The console warns at start in that case.

`GET /api/reviews` lists the branches that propose decisions: each local or remote-tracking branch that adds or changes a record with the status "proposed", compared with the commit where it leaves the followed reference. With the GitHub CLI (`gh`), each branch carries its open pull request. Its `changes` list the branches that propose no record, and `changesCode` says whether a branch changes a file outside the folder of the records that is not Markdown or text. A branch with an open pull request also carries `features`: the identifiers of the declared features whose paths hold a file that the branch changes, read from the files that the comparison of the branch already lists, or with one `git diff` for a branch that proposes records. `GET /api/reviews?repository=<id>` reads the repository with this identifier alone, and the page of a feature asks for the reviews of its repository this way; another identifier gives empty lists. The report of a branch is served on the report routes, and is computed when the console first asks for it.

Its `bases` list, one entry per repository, says how far the commit that the console reads is behind the remote-tracking branch of its reference: `{ "baseReportId", "ref", "upstream", "behind" }`, such as `develop`, `origin/develop` and a number of commits. The server reads the repository as it is, with `git rev-parse` and `git log`, and fetches nothing. It counts at most 1,000 commits; beyond that, `behind` is 1,000 and `limited` is `true`. A reference without a remote branch to follow, such as a tag or a branch with no upstream, has no entry. When the reference is behind, the Reviews view says so above the list: the branches are compared with the commit that the console reads, so they can show changes that the remote branch already holds. The console runs no git command for this.

The Reviews view lists those proposed decisions. The review of one shows its feature and the decision it would be a detail of, then the decisions it may overlap: a relation it declares, a file that both records cite, or a term between backticks that both use. A term that more than six decisions use is left out. The review asks the three questions that justify a record (hard to reverse, surprising, the result of a trade-off). When none holds, it proposes a code note instead. The decision itself is taken on the pull request: the view gives the `gh` commands to accept, request changes or reject with a reason, and never runs them.

| Option | Role | Default |
|---|---|---|
| `--ref` | Git reference to follow | `HEAD` |
| `--adr-dir` | Folder of the decision records | See [Folder of the records](#folder-of-the-records) |
| `--port`, `--host` | Address to listen on; another address than this machine asks for the token of the printed address | `4180`, `127.0.0.1` |
| `--cache-dir` | Folder of the reports on disk, outside the repositories | `$XDG_CACHE_HOME/compadr` or `~/.cache/compadr` |
| `--no-cache` | Keep the reports in memory only | |
| `--no-github` | Do not ask `gh` for the pull requests of the branches under review | |
| `--draft` | Name of the local draft that the actions of correction fill | `console` |
| `--no-draft` | Give the commands of the corrections instead of filling a draft | |

The actions of correction of the pages add their commit to a local draft of each repository, as `--draft` does on the command line (see [Drafts](#drafts)). "Mark as checked" on the selected links of a decision, "Accept the decision" on a proposed decision that the code applies, and the anchor proposed for a link add their commit to the draft. The Draft changes view lists the commits of the draft and gives the command that publishes it as one pull request, `compadr draft publish`: the console never publishes. The report of the draft joins the list of reports, next to the report of the followed reference, so that the console shows the signals that the draft resolves. The page of a decision reads that report too: when the draft already accepts the decision or checks its links, the page names the draft instead of offering the step again. The drafts stay in the cache folder, even with `--no-cache`.

`POST /api/drafts/<id>/init` writes the first record of a repository in its draft, with `{ "kind": "template" }` or `{ "kind": "classic" }`. A template can take a `start`. With `{ "document": "<path>" }`, the record copies a text document of the repository (Markdown, AsciiDoc, reStructuredText or plain text, outside the folder of the records) under its Context. A Markdown document gives its first heading of level 1 as the title of the record, and loses its front matter. Its other headings, underlined or not, go two levels down, and its fenced blocks stay as they are. Another document keeps its text as it is, in a fenced block, and the record takes its title from the name of the file. With `{ "number": <n> }`, the record takes a decision number that the code cites without a record, and lists the code files that cite it. The server reads the document at the tip of the draft, writes only in the draft, and asks no service.

`POST /api/drafts/<id>/features` declares a feature that Compadr proposes, or corrects a declared one, with `{ "feature", "label", "description", "paths", "main" }`. Only the entry of the feature in `features.yml` changes: the label, the description (an empty one removes it), the paths (an empty list removes them) and the main decision, which must be a decision of the feature or `null`. Its other keys, such as `decisions` and `rules`, stay. No record changes. The page of a declared feature offers this correction as "Edit the feature", and the page of a feature proposed from the code as "Declare in the draft".

`GET /api/drafts/<id>` gives the state of a draft. Each entry of its `commits` carries `commit`, `subject`, `author` (the name of the author, as git recorded it) and `authorEmail` (the email address of the author, as git recorded it, `%ae`). A person can change name between two commits, while the address stays the same: a server that compares the author of a commit with the person who approves the draft reads `authorEmail`. The `drafts` list keeps the names of the authors in `authors`.

The server writes only in its clone of the drafts, never in the repositories, and nothing leaves the machine. A request that writes (every `POST /api/drafts/<id>/…`) must carry the JSON type and the origin of the console: a page of another site cannot fill a draft. With `--host` on an address that other machines reach, a request also needs the token of the console: a program on the network without it cannot read the reports or fill the drafts. With `--no-draft`, the routes of the drafts answer 404 and the pages give the commands of the command line, as before.

`GET /api/capabilities` describes what the person can do on the pages. The answer is not cached (`cache-control: no-store`). It carries:

| Field | Value |
|---|---|
| `version` | `1`. A page ignores a field that it does not know. |
| `mode` | `"local"` for `compadr-console`, `"portal"` for a server in front of the console |
| `role` | The role of the person (`"reader"`, `"editor"` or `"admin"`), or `null` on a local console |
| `actions` | The actions that the pages offer as buttons: `draft:checks`, `draft:anchors`, `draft:accepts`, `draft:rules`, `draft:init`, `draft:features`, `draft:publish`, `assist:plain`, `assist:draft`, `assist:recommend` |
| `commands` | The kinds of commands of the command line that the pages show: `draft`, `anchor`, `mark-checked`, `assist`, `pull-request`, `drift` |
| `maxCost` | The highest cost of a call of each kind of assist request, when the server gives one; empty otherwise |
| `optionalViews` | Optional. The optional views that the server serves, such as `documents`. Without the field, the server serves every view |
| `hints` | Optional. `false` when `COMPADR_NO_HINTS` hides the mentions of the hosted portal. Without the field, a local console shows them |

`compadr-console` answers `mode: "local"` and `role: null`. Its `actions` hold the `draft:*` corrections, `draft:init` included, when it keeps drafts (never `draft:publish`: the draft is published by a command), `assist:plain` and `assist:draft` when it asks the assist service. Its `commands` hold every kind, and `maxCost` is empty. A page hides a command whose kind is absent, with the text that introduces it. A server without the route keeps every command. A page that `optionalViews` does not name stays out of the sidebar, its address shows "Page not found", and the Overview leaves out the step that opens it. `compadr-console` does not send the field.

The console reads its reports on `GET /api/reports` (the list) and `GET /api/reports/<id>`. For development, the Vite server serves the same routes from a folder of saved reports:

```bash
COMPADR_REPORTS_DIR=/tmp/reports yarn workspace @compadr/console dev
```

`GET /api/reports/<id>/decision-files/<n>` gives the whole file of decision `<n>`, as git holds it at the commit of report `<id>`: `{ "path", "commit", "text" }`. `compadr console` serves it for the report of a repository and for the report of a branch. It answers 404 for a draft, an unknown report or an unknown decision. The development server reads no repository, so it answers 404.

`GET /api/reports/<id>/decision-search?q=<text>` gives the numbers of the decisions whose whole file holds `<text>`, as git holds it at the commit of report `<id>`: `{ "decisions": [<n>, …] }`. The search takes the text literally and ignores case. The text has 1 to 200 characters, or the route answers 400. `compadr console` serves the route for the report of a repository and for the report of a branch, and answers 404 for a draft or an unknown report. The search in the Decisions view uses it besides its own search on numbers, titles and features. Without the route, the view keeps its own search.

When `compadr console` starts on a terminal, it prints one line on the standard error about the hosted portal: `Share these decisions with your team in a hosted portal: npx compadr portal`. No other command prints it. The line does not appear when the `CI` variable is set to a value other than empty, `0` or `false`, when the standard output or error is not a terminal, with `--json` or `--format json`, or with `--help` and `--version`. `COMPADR_NO_HINTS=1` turns it off.

A local console shows two mentions of the hosted portal, each in one sentence with a link to the page "Local and hosted". Reviews shows the first one when no branch proposes a decision: on a hosted portal, the GitHub App reads each push, and the page also lists the decisions that the pull requests of the team propose. The page of a decision shows the second one when the console asks no assist service: reading a record in plain language needs a service named with `COMPADR_ASSIST_URL`, or the credits of a hosted portal. A mention sends no request. A console of a portal shows neither.

`COMPADR_NO_HINTS=1` also hides these mentions: the server of the console reads the variable and answers `hints: false` in its capabilities. The value follows the rule of `CI`: any value other than empty, `0` or `false` hides them. The line "Local console" of the sidebar and the page "Local and hosted" stay, since they name the mode. `compadr portal --about` stays too.

### Command line connections and CI tokens in the console

The console shows two more panels when a portal that serves the routes below hosts it. The console alone, and a portal that answers 404 or a page on these routes, show neither panel. Each write carries the CSRF token of the session, as the other writes of the console do.

| Route | Who | Answer |
|---|---|---|
| `GET /api/portal/cli-connections` | Any person signed in | `{ "connections": [{ "id", "machine", "createdAt", "lastUsedAt", "expiresAt", "login" }] }`: the connections of the person, or every connection of the portal for an administrator, with `login` |
| `DELETE /api/portal/cli-connections/<id>` | The person of the connection, or an administrator | The connections, as `GET` gives them |
| `GET /api/portal/ci-tokens` | An administrator | `{ "tokens": [{ "id", "name", "repositories", "createdBy", "createdAt", "expiresAt", "lastUsedAt", "revokedAt" }], "repositories": ["owner/name"] }`, where `repositories` lists the repositories that the portal serves |
| `POST /api/portal/ci-tokens` | An administrator | Takes `{ "name", "repositories": ["owner/name"], "expiresInDays" }`, with 365 days at most, and gives the tokens as `GET` does, with the new token in `token` |
| `DELETE /api/portal/ci-tokens/<id>` | An administrator | The tokens, as `GET` gives them |

The Account view lists the command line connections: the machine, the last use and the expiry, with a Revoke button that asks for a confirmation. A connection whose token has expired shows "Expired" instead of the button. An administrator also sees the login and every connection of the portal. The Integrations view, for an administrator, lists the CI tokens and creates them for some of the repositories that the portal serves. It shows a new token once, as the line `COMPADR_TOKEN=…` to save as a secret of the CI, and never again. No answer of these routes carries a token, except the answer of its creation. The console leaves out an entry whose identifier or dates do not read.

### Publication rules in the console

The People view shows the rules of publication when a portal that serves the routes below hosts it. The console alone, and a portal that answers 404 or a page on `GET`, show no section. Each write carries the token of the session.

| Route | Who | Answer |
|---|---|---|
| `GET /api/portal/publication-rules` | Any person signed in | `{ "editors", "defaultApprovals", "repositories": [{ "repository", "approvals", "source", "setBy", "setAt" }] }`, where `source` is `setting`, `configuration` or `default` |
| `PUT /api/portal/publication-rules/<repository>` | An administrator | Takes `{ "approvals" }` and gives the rules, as `GET` does |
| `DELETE /api/portal/publication-rules/<repository>` | An administrator | Removes the setting of an administrator and gives the rules, as `GET` does |

The section lists each repository with its approvals and where the number comes from, as the portal gives them. An administrator sets the number of a repository, or removes the setting. The console checks only that the number is a whole number of zero or more; the portal answers any other refusal, and the section shows its message.

## Start menu

`compadr` without a command shows a menu for the current folder when the standard input, output and error are a terminal. In a folder without decision records, the menu lists these choices, in this order:

| Choice | Command |
|---|---|
| 1. Show the next steps of this folder | `compadr next .` |
| 2. Open the console on this folder | `compadr console .` |
| 3. List the documents that look like decisions | `compadr inventory .` |
| 4. Write the first decision record | `compadr init .` |
| 5. Run the check of the CI | `compadr check .` |
| 6. Connect a coding agent to the decisions | `compadr mcp .`, explained without starting the server |
| 7. Read what the hosted portal adds | `compadr portal --about` |
| 8. Quit | |

When the folder holds decision records, the choice "Show the zones of the code that the decisions reach" (`compadr coverage .`) replaces choices 3 and 4. The other choices keep their order, and Quit becomes choice 7.

Before the choices, the menu prints the first step that `compadr next .` gives, when the current folder is a repository that Compadr reads. A person answers with a number, or with `q` to quit. The menu asks again after an answer that is not a choice, and quits when the input ends.

After a choice, the command line prints the equivalent command after `$ `, then runs it as if a person had typed it. The chosen command keeps its own questions, its own exit code and its own read-only guarantee. The menu adds nothing to it and removes nothing from it.

The choice of the coding agent does not start the MCP server, since a coding agent starts it and writes to its standard input. The menu prints the command to declare in the settings of the agent, with the absolute path of the current folder, and the address of [MCP server for coding agents](#mcp-server-for-coding-agents). It then exits with 0.

Without a terminal, or when the `CI` variable is set to a value other than empty, `0` or `false`, `compadr` asks nothing and does not read the repository. It prints the commands of a folder without records as static text, one per line, and exits with 0. `compadr --help` lists every command.

## Hosted portal

The hosted portal shares the decisions of a repository with its team. It is a commercial product of the hosted service, and its code is not in this repository.

`compadr portal` prints the address of a portal and opens it in the browser. When `compadr auth login` connected the command line to a portal, the command opens that portal: the default portal of the host, or the one that `--portal <slug>` names. Otherwise it opens the page that finds the portal of a team, `https://app.compadr.io/portal`, where a person signs in with GitHub. `compadr portal --trial` opens `https://app.compadr.io/` instead, which starts the 30-day trial of Pro.

`compadr portal --about` prints what the local console does and what the hosted portal adds: the name, the command, the sentence and the facts of each mode, then the links. The console shows the same text on its page "Local and hosted". The option opens no browser and sends no request. It does not go with `--trial` or `--portal`.

The command only prints the address when the standard output or error is not a terminal, when the `CI` variable is set to a value other than empty, `0` or `false`, over SSH, or on Linux without a display. It opens the browser with `open` on macOS, `explorer.exe` on Windows and `xdg-open` on Linux.

The command line sends nothing over the network for `compadr portal` or for the line of `compadr console`. It reads the address of the portal in `hosts.json`, or prints a fixed address, and asks the operating system to open it. Only the browser contacts the hosted service, when a person opens the page. When `hosts.json` cannot be read, `compadr portal` says so and opens the page that finds a portal.

### Connecting the command line

`compadr auth` connects the command line to a portal of the hosted service. No other command contacts the routes below or suggests a connection: without `compadr auth login`, the command line behaves as in the free mode.

| Command | Role | What it sends |
|---|---|---|
| `compadr auth login` | Shows a code, opens the page where a person confirms it, then saves a token for the chosen portal | The short name of the machine, then the code of the device until the person confirms it |
| `compadr auth status` | Asks the service whether it accepts the token, then prints the portal, the login, the plan, the seat, the expiry of the token and the source of the token | The token |
| `compadr auth logout` | Revokes the token with the service, then removes the portal from `hosts.json` | The token |

Each command takes `--portal <slug>` to use another portal than the default one, and `--host <url>` to use another host than `https://app.compadr.io` or `COMPADR_HOST`. Without `--portal`, the variable `COMPADR_PORTAL` names the portal; `--portal` comes first. The address of a host starts with `https://`, or `http://` on `localhost`. A redirect is refused, so the token only reaches the host it was given for. No command sends a file, a path or a record of a repository.

`compadr auth login` follows the device flow of RFC 8628. It prints the code and the address of the page, and opens the page in the browser under the same conditions as `compadr portal`. In CI, over SSH or without a display, it only prints them. It then asks the service for the token at the interval that the service gives, adds 5 seconds to the interval when the service answers `slow_down`, and stops when the code expires or the person refuses it. When the service does not answer, or answers 429 or a 5xx status, the command asks again at the next interval, or after `Retry-After` when it is longer, until the code expires. It stops after three answers in a row that the contract does not allow. The command never prints the token. The person chooses the portal on the page. With `--portal`, the command expects that portal, and says so when the service gives the token for another one, which it then saves under the portal of the service. A new login on a portal replaces the token of that portal, and the last portal connected becomes the default one.

`compadr auth status` exits with 0 when the service accepts the token, and with 1 otherwise. When a refusal carries a text, the command prints that text and infers nothing else. When the service does not answer, the command prints what `hosts.json` holds about the portal, says that nothing was checked, and exits with 1. `--json` writes the same result as JSON, without the token.

`compadr auth logout` removes the portal from `hosts.json` even when the service does not answer. The command then says that the token stays valid until a person revokes it in the portal.

### The file hosts.json

The tokens live in `$XDG_CONFIG_HOME/compadr/hosts.json` (`~/.config/compadr/hosts.json` by default), or in `%APPDATA%\compadr\hosts.json` on Windows. The command line creates the folder with mode 700 and the file with mode 600. It writes a new file next to the old one, then renames it, so that a reader never sees half a file. On Linux and macOS, it refuses to read a file that the group or the other accounts can read, and gives the `chmod 600` command that fixes it.

The file keeps, for each host and each portal, the token, the login, the address of the portal, the date of the connection and the expiry of the token. It also keeps the default portal of each host. A token belongs to one portal.

### Read order of the address and the token

The order below defines where a command finds the address of the service and its token. `compadr assist`, `compadr check --semantic`, `compadr credits` and the MCP server read it from step 1. The console still reads `COMPADR_ASSIST_URL` and `COMPADR_ASSIST_TOKEN` only.

1. `COMPADR_ASSIST_URL` and `COMPADR_ASSIST_TOKEN`, for the assist requests, as described in [Assist contract](#assist-contract). These variables serve a self-hosted portal and local tests, and come before everything else.
2. `COMPADR_TOKEN`, a token of a person or of a CI, with the host `https://app.compadr.io`, or `COMPADR_HOST` for another host.
3. GitHub Actions OIDC: in a job that may ask GitHub for an OIDC token, the portal of `--portal` or `COMPADR_PORTAL`, as [The command line in GitHub Actions](#the-command-line-in-github-actions) describes. Without a named portal, this step does not apply.
4. `hosts.json`: the default portal of the host, or the portal of `--portal` or `COMPADR_PORTAL`.

| Variable | Role |
|---|---|
| `COMPADR_ASSIST_URL`, `COMPADR_ASSIST_TOKEN` | Address and token of an assist service, for the assist requests |
| `COMPADR_TOKEN` | Token of a person or of a CI |
| `COMPADR_HOST` | Host of the service (default: `https://app.compadr.io`) |
| `COMPADR_PORTAL` | Portal of the commands when `--portal` is absent: the portal of the OIDC exchange, and the portal read in `hosts.json` |

`compadr auth status` names the source it uses, and says when the assist variables are set. It checks the connection to a portal, so it reads the order from step 2. A token that holds a space, a line break or a character outside ASCII is refused before any request, and the message names its source without quoting it. A name given to `--portal` or `COMPADR_PORTAL` must be the name of a portal (letters, digits, `.`, `_` and `-`). An invalid `--portal` stops the command before any step. `COMPADR_PORTAL` is read only by steps 3 and 4, so an invalid value does not stop the assist variables or `COMPADR_TOKEN`.

### The AI and the credits through the connection

When the order gives `COMPADR_TOKEN`, GitHub Actions OIDC or `hosts.json`, the commands of the AI send their requests to the host of the connection, on the routes of the [assist contract](#assist-contract). The connection alone sends nothing: a command contacts the host only when a person or an agent asks for the AI, and a request of the AI leaves only under the settings of `compadr.yml` (`assist.semantic`, `assist.exclude`).

| Command | What it sends |
|---|---|
| `compadr assist <kind>` | The token, the repository as `owner/name`, and the request that the assist contract describes |
| `compadr check --semantic` | The token, the repository, and the check request |
| `check_change_against_decisions` with `"semantic": true`, and `propose_decision` with `"assist": true`, in the MCP server | The token, the repository, and the check or draft request |
| `compadr credits` | The token only |
| `compadr credits cap <n>` | The token and the new cap |

- The token goes in the header `Authorization: Bearer`, and the repository in the header `Compadr-Repository: owner/name`. The repository comes from `--repository`, or from the `origin` remote when it names a repository of `github.com` (`https://github.com/owner/name`, `git@github.com:owner/name` or `ssh://git@github.com/owner/name`, with or without `.git`). With a remote on another host, or without `origin`, the command sends nothing and asks for `--repository owner/name`. The command checks the form of the name before any request: an owner of 1 to 39 letters, digits or hyphens that does not start with a hyphen, then a name of 1 to 100 letters, digits, dots, hyphens or underscores.
- `--portal <slug>`, or `COMPADR_PORTAL`, uses another connected portal than the default one. `compadr mcp` takes `--portal` and `--repository` too, and looks for the service at each request of an agent.
- With GitHub Actions OIDC, the repository is the repository of the short token, which the service gives with it. A `--repository` that names another repository stops the request before it leaves.
- `COMPADR_ASSIST_URL` and `COMPADR_ASSIST_TOKEN` still come first. The requests then go to that service as before, without the repository header. When only one of the two variables is set, every command of the AI sends nothing and says so, `compadr credits` and `compadr credits cap` included: `compadr assist` and `compadr credits` exit with a code other than 0, and the semantic check is skipped.
- A refusal of the service is JSON that holds a reason in `error` and a text for the person in `message`. The command prints the reason, then the text, and infers nothing else. After the reason `token`, it adds `Run compadr auth login`. The command never prints the token.

| Status | Reason | The service answers it when |
|---|---|---|
| 400 | `repository` | The request of the AI names no repository, or names it in another form than `owner/name` |
| 401 | `token` | The token does not exist, has expired or was revoked |
| 403 | `portal-unavailable`, `plan`, `membership` | As for the routes of the connection, below |
| 403 | `seat` | The person does not hold an editor seat, which the AI needs |
| 403 | `repository` | The portal does not serve the repository, or the person cannot read it |
| 403 | `admin` | A person who does not administer the portal reads or sets the credits |
| 413 | `too-large` | The request is larger than the service takes |
| 502 | `assist-unreachable` | The service cannot reach the assist service |
| 503 | `assist-unavailable` | The assist service is not available for the portal |
| 504 | `timeout` | The assist service did not answer in time |

- `compadr check --semantic` and the MCP tools read a refusal with the status 400, 401 or 403 as they read the cap of the credits: the semantic check is skipped, with the reason, and the exit code stays that of the deterministic check. With `--comment`, the comment of the pull request says that the check did not run. `compadr assist` prints the refusal and exits with 1. The answers 402 and 429 of the assist service come unchanged, as the [semantic check](#semantic-check) describes them.
- `compadr credits` shows the AI credits of the month: the credits used, the volume included each month, the prepaid packs when the service counts them, the cap and what is left. `--json` writes the answer of the service as JSON. `compadr credits cap <n>` sets the cap of the month to `n` credits, and `compadr credits cap none` removes the cap that an administrator set. Through the hosted service, only the administrators of the portal read and set the credits. The service answers 403 with the reason `admin` to the other members, or `seat` when a person without an editor seat sets the cap. The command then names `compadr auth status`, which shows the credits left to every member. `compadr credits` exits with 0 when the service answers, and with 1 otherwise. With `COMPADR_ASSIST_URL` and `COMPADR_ASSIST_TOKEN`, it reads the credits of the token of that service, as the console does.

### Routes of the service

| Route | Request | Answer |
|---|---|---|
| `POST /v1/cli/device` | `{ "machine": "<short name>" }` | `device_code`, `user_code`, `verification_uri`, `verification_uri_complete`, `expires_in`, `interval` |
| `POST /v1/cli/token` | `{ "device_code": "…" }` | 400 with `error` set to `authorization_pending`, `slow_down`, `expired_token` or `access_denied`, then 200 with `token`, `portal`, `portal_url`, `login`, `expires_at` |
| `GET /v1/cli/whoami` | The token in `Authorization: Bearer` | 200 with `portal`, `portal_url`, `login`, `plan`, `seat`, `expires_at`, and other fields that the command prints as they come |
| `DELETE /v1/cli/token` | The token in `Authorization: Bearer` | 204 |
| `POST /v1/cli/oidc` | `{ "token": "<OIDC token of GitHub Actions>", "portal": "<slug>" }` | 200 with `token`, `token_type`, `portal`, `portal_url`, `repository`, `expires_at` |

A token of a person starts with `cmpd_u_`, a token of a CI starts with `cmpd_ci_`, and the short token of an OIDC exchange starts with `cmpd_oidc_`. The service checks each request that carries a token, and the command line keeps no result of these checks. A refusal carries a `reason` and a `message`:

| Status | Reason | The service answers it when |
|---|---|---|
| 401 | `token` | The token does not exist, has expired or was revoked |
| 403 | `portal-unavailable` | The portal is not available |
| 403 | `plan` | The plan of the portal does not give the use |
| 403 | `membership` | The person can no longer sign in to the portal |
| 403 | `seat` | The use needs an editor seat that the person does not hold |
| 403 | `repository` | The portal does not serve the repository, or the person cannot read it |
| 429 | | The token or the portal sent too many requests; `Retry-After` gives the wait |

### The command line in GitHub Actions

A workflow of GitHub Actions can reach a portal without a secret. GitHub gives each job an OIDC token that names the repository of the workflow, and the command line exchanges it with the service for a short token of the portal. The exchange runs only when all of the following hold:

- `--portal` or `COMPADR_PORTAL` names the portal;
- the job has the permission `id-token: write`, so GitHub sets `ACTIONS_ID_TOKEN_REQUEST_URL` and `ACTIONS_ID_TOKEN_REQUEST_TOKEN`;
- neither the assist variables nor `COMPADR_TOKEN` are set, since they come first in the [read order](#read-order-of-the-address-and-the-token).

Without a named portal, the command line never asks GitHub for an OIDC token and sends nothing to the service. The exchange happens when a command needs the token: `compadr check --semantic` when `compadr.yml` allows it, `compadr assist`, `compadr credits`, `compadr auth status` and each assist request of the MCP server.

1. The command asks GitHub for an OIDC token whose audience is the host of the connection without a final slash (`https://app.compadr.io`, or `COMPADR_HOST`). It asks just before the exchange, because the service takes only a recent token.
2. It sends that token and the name of the portal to `POST /v1/cli/oidc`.
3. The service checks the token and gives a short token that starts with `cmpd_oidc_`. The short token is valid for one hour, for the portal and the repository of the workflow only.
4. The command sends its requests with the short token, as with `COMPADR_TOKEN`, and the repository that the service gave.

The short token stays in the memory of the command. The command line never writes it to a file and never prints it, nor the OIDC token of GitHub. Each command makes its own exchange.

```yaml
name: Decisions
on:
  pull_request:
permissions:
  contents: read
  id-token: write
  pull-requests: write
jobs:
  compadr:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@<sha>
        with:
          fetch-depth: 0
      - uses: actions/setup-node@<sha>
        with:
          node-version: 24
      - run: npm install --global @compadr/cli
      - run: >-
          compadr check . --base origin/${{ github.base_ref }} --format github
          --semantic --comment "$RUNNER_TEMP/compadr-comment.md"
        env:
          COMPADR_PORTAL: <slug of the portal>
      - if: always()
        run: |
          if [ -f "$RUNNER_TEMP/compadr-comment.md" ]; then
            gh pr comment ${{ github.event.pull_request.number }} \
              --body-file "$RUNNER_TEMP/compadr-comment.md" --edit-last --create-if-none
          fi
        env:
          GH_TOKEN: ${{ github.token }}
```

The workflow installs `@compadr/cli` before it runs `compadr`. The npm package `compadr` does not contain the command line: on a runner without `@compadr/cli`, `npx compadr` downloads that package, which prints where the command line is and exits with 1.

The repository must be one that the portal serves, under the account of the portal. The AI also needs `assist.semantic: true` in `compadr.yml`, as the [semantic check](#semantic-check) describes.

GitHub gives no OIDC token to a job without the permission `id-token: write`, nor to a workflow that a pull request from a fork starts. With a named portal and no OIDC token, `compadr check` runs the deterministic check as usual. The semantic check is skipped, and the reason names the missing permission. When the exchange fails, the semantic check is also skipped with the reason, and the exit code stays that of the deterministic check. `compadr assist`, `compadr credits` and `compadr auth status` print the reason and exit with 1.

A refusal of the exchange is JSON that holds a reason in `error` and a text in `message`. The command prints the reason and the text, and never the token.

| Status | Reason | The service answers it when |
|---|---|---|
| 400 | `oidc-invalid` | The body of the request does not have the expected form |
| 401 | `oidc-invalid` | The signature, the issuer, the audience or the dates of the OIDC token are not valid, or the token is too old |
| 403 | `repository` | The portal does not exist, the repository belongs to another account, or the portal does not serve it |
| 403 | `portal-unavailable` | The portal is not available |
| 403 | `plan` | The plan of the portal does not give the use |
| 429 | `rate` | Too many exchanges were asked; `Retry-After` gives the wait |
| 503 | `oidc-unavailable`, `repository` | The service cannot check the token or the repository at the moment: the command says to try again later |

The short token is a token of a CI, not of a person. `compadr auth status` shows the portal, the repository, the role `ci` and the expiry, without a login. The service answers 403 with the reason `admin` when a CI reads or sets the credits, so `compadr credits` and `compadr credits cap` print that refusal and exit with 1. `compadr auth logout` has nothing to revoke in CI: the short token expires after one hour.

## Check in CI

`compadr check` reads a repository at one git reference, without writing to it, and exits with 1 when its decisions have a certain problem. Probable drift never fails the check: it goes to the review queue of the console.

| Problem | Rule |
|---|---|
| A broken drift signal: cited path or anchored symbol gone, line beyond the end of the file, superseded or unknown decision cited, status that differs from the index | Signal type |
| A status that Compadr cannot read | `status-unknown` |
| A superseded decision that names no successor | `superseded-without-successor` |
| A successor that the ADR folder does not hold | `successor-missing` |
| A decision outside every feature, when the repository declares features | `decision-without-feature` |
| A feature declaration that the engine leaves out | `feature-declaration` |
| A decision in force without `compadr.rule`, under the policy `required` | `rule-missing` |
| A setting of `compadr.yml` that cannot be read | `config-invalid` |

The check also prints notices, which never fail it: a decision in force without a rule that stands alone (`rule-missing`, under the policy `preferred`), a declared rule too short to stand alone (`rule-weak`), a record of more than 400 lines (`record-too-long`), a Decision section of more than 12 000 characters (`decision-text-too-long`), validated rules in force whose chain changed (`consolidated-rule-stale`), a proposed decision that files of the code already cite (`proposed-applied`), and what the reading of the folder and of `compadr.yml` left aside, such as a second `compadr.yml` (`config-note`). A person may have forgotten to accept such a decision: the console lists them under "Proposed but applied" on the Decisions page. The notices on length show whatever the rule policy. With `--base`, only the new notices appear. Each notice line says `warning`, and `--format github` writes the notices as warning annotations.

With `--base`, only the problems that the base reference does not have fail the check. A pull request then fails on what it adds, and not on the history it starts from. The comparison leaves line numbers out, so a line added above a reference does not make its problem new.

```yaml
- uses: actions/checkout@<sha> # fetch-depth: 0 gives the base reference
  with:
    fetch-depth: 0
- uses: actions/setup-node@<sha>
  with:
    node-version: 24
- run: npm install --global @compadr/cli
- run: compadr check . --base origin/${{ github.base_ref }} --format github
```

The workflow installs `@compadr/cli` before it runs `compadr`. The npm package `compadr` does not contain the command line: on a runner without `@compadr/cli`, `npx compadr` downloads that package, which prints where the command line is and exits with 1.

`--format github` writes each problem as an annotation on the file and line of the pull request. The command exits with 2 on a usage error.

With `--diff`, the command checks a change before it is committed. It reads a unified diff against `--ref`, from a file or from the standard input, and fails when the change removes or moves a path that a decision cites, or cites a superseded or unknown decision. Cited lines that the change modifies appear as blocks to review and do not fail the check. The problems that the repository already has do not count.

```bash
git diff HEAD | npx compadr check . --diff -
```

An empty diff checks nothing, and the command says so. A diff in which the command reads no file stops it with exit 2, so that a failed `git diff` does not pass as a clean change.

## Generated files

`compadr index` writes `INDEX.md` in the ADR folder: the decisions in force, by feature, with the main decision first. `compadr map` writes `MAP.md` in the ADR folder: the memory card that a coding agent reads once per session. `compadr agents` writes an excerpt in `AGENTS.md`, or in `CLAUDE.md` when only that file exists (`--file` names another). The excerpt tells coding agents where the decisions are, to read the memory card once per session, how to read the decisions of a file, and which decision leads each feature. It sits between `<!-- compadr:start -->` and `<!-- compadr:end -->`, and a new run replaces it.

The memory card gives the features with their main decision and its rule (120 characters at most), the zones of the code with three linked files or more, their coverage and their decisions, and the titles of the other decisions in force. It lists the decisions of a zone by number and leaves out dates, signals and weights, so that it changes with the records and the links rather than with each commit. The MCP tool `memory` gives the same card without the file.

The files follow the language of the records (English or French). The commands write on a new branch of a temporary clone, like `compadr anchor`, with the same options (`--push`, `--open-pr`, `--branch`, `--title`, `--body`).

`compadr check` fails with `generated-file-stale` when an index or a memory card that starts with the marker of its command, or an excerpt between the markers, no longer matches the records.

## Anchored references

A decision record that cites `services/billing.ts:116` breaks as soon as the line moves. An anchored reference names the symbol that holds the code instead. The record keeps a fingerprint of that symbol in its frontmatter:

```markdown
---
compadr:
  anchors:
    "services/billing.ts#BillingService.charge":
      fingerprint: sha256:3f2a9c0b7d1e4a65
---

The retry loop lives in `services/billing.ts#BillingService.charge`.
```

The fingerprint is computed in three steps:

1. Each run of white space in the symbol text becomes one space, and the ends are trimmed.
2. The engine computes the SHA-256 of that text.
3. The fingerprint is `sha256:` followed by the first 16 hexadecimal digits of the hash.

A symbol is an ASCII identifier, or several joined by dots (`BillingService.charge`). Private class members (`#field`) and non-ASCII names cannot be anchored.

An optional `lines` entry (`{ count, fingerprint }`) tracks the cited lines inside a large symbol. `count` is the number of consecutive lines. `fingerprint` is the fingerprint of those lines joined by line breaks. The engine looks for them anywhere in the symbol.

The drift report gives each anchor problem a level:

| Problem | Level |
|---|---|
| The symbol no longer exists | Broken |
| Several symbols bear the name | To review |
| The symbol changed since its fingerprint | To review |
| The tracked lines are no longer in the symbol | To review |
| The engine cannot check the anchor | Info |

For each reference that cites a line, the drift report proposes an anchor in its `proposal` field. The engine finds the innermost declaration that held the first cited line when the record cited it. That declaration must exist once at the analysed commit, where the engine computes its fingerprint. The proposal also tracks the cited lines when they are found unchanged, and once, in the symbol.

The engine finds that commit with `git blame` on the record. It is the last commit that changed the line of the reference: when the line was reworded after the citation, the cited line numbers may point elsewhere at that commit.

The engine reads the declarations of TypeScript, TSX and JavaScript files with tree-sitter. A getter and a setter of the same property form one symbol. A static member that shares the name of an instance member is named `Class.static.member`.

## Anchoring references on a branch

`compadr anchor` replaces references that cite line numbers by the anchors that the drift report proposes:

```bash
node packages/cli/dist/cli.js anchor ../my-repo --ref origin/main --reference 0037:services/billing.ts:116:1
```

A reference is named by its decision, the text it cites and the rank of that citation in the record. The identifier stays the same when other lines of the record change.

The command works in a temporary clone of the repository and never writes to its working copy. It proceeds in four steps:

1. It computes the drift report at `--ref` and reads the proposal of each `--reference`.
2. It rewrites the records: each reference becomes `path#Symbol`, and its fingerprint goes into `compadr.anchors`.
3. It commits the change on a new branch of the clone and prints the commit.
4. With `--push`, it pushes the branch to the `origin` remote. With `--open-pr`, it also opens a pull request with `gh`.

Without `--push` or `--open-pr`, nothing leaves the temporary clone, which is then removed. `--with-lines` also tracks the cited lines, when the proposal found them. The command never forces a push.

The commit takes the `user.name` and `user.email` of the analysed repository, so that its own git rules apply. The pull request targets `--base`, or the branch of `--ref`: the current branch for `HEAD`, `main` for `origin/main`. A tag or a commit names no branch, so the command then asks for `--base` before it pushes anything.

The console lists these proposals in its Links to repair view, and in the detail of each reference signal. It shows the entry that the record receives and the `compadr anchor` command that opens the pull request. For a symbol of more than 40 lines, it offers to track the cited lines as well.

## Checked references

A signal of a cited line or file starts from the date the line of the record was written. When a person checks that the reference still holds, the record keeps the date of the commit they checked, and the signals of that reference start from it instead. A later change of the code raises the signal again.

```markdown
---
compadr:
  checked:
    "services/billing.ts:116": 2026-11-04T09:12:00Z
    "services/billing.ts:140":
      at: 2026-11-04T09:12:00Z
      by: Ana Martin
---
```

The key is the reference as the record cites it. The value is a UTC date and time, or a map of that date (`at`) and the person who checked (`by`). An entry without such a date is left out. `compadr mark-checked <repository> --reference <id>` writes the entries for the references named by their identifier in the report, with the date of the commit at `--ref`, on a new branch like `compadr anchor` (`--push`, `--open-pr`). It names the person given by `--by`, or else the `user.name` of the git configuration of the repository. The report gives this date as `checkedAt` on the reference, and gives each decision the last commits of its record (`history`).

## Records that agents read

A coding agent reads the memory card once, the decisions of the files it changes, and then the records that matter, by their outline first. A record serves it best in this form:

- **One rule, declared.** `compadr.rule` says in one sentence what the decision requires. The agent reads it in every answer and decides from it whether to open the record.
- **One rule per subsection.** Each `###` subsection of the Decision section holds one rule, with a heading that states it ("Every AI call goes through the provider port") rather than a topic ("Providers"). `get_decision` with `sections` then gives the agent the rule it needs and nothing else.
- **The code it applies to, between backticks.** A path, a path with lines, `path#Symbol`, or a symbol that one file declares. Each citation links the decision to a file, so that `decisions_for_file` finds it. A symbol or an anchor ages better than a line number.
- **Short.** The Decision section stays under 12 000 characters, about 3 400 tokens, and the record under 400 lines. An inventory of files and lines, an audit or a plan of pull requests belongs elsewhere: in the pull requests, a note of the code, or a document that the record cites.
- **One feature.** `compadr.feature` names it, and `compadr.parent` the main decision that a detail decision completes. A decision that covers several features is better split.
- **Superseded, not edited.** A change of principle is a new record that supersedes the old one. A clarification is a detail decision with a parent.

`compadr check` checks two points of this form only: the length of the record and of its Decision section, and the declared rule (under the policy `preferred`). It gives a notice, never a failure. The other points are advice. `propose_decision` drafts the Decision section in this form.

## Rule of a decision

The rule of a decision says what it requires, in one sentence. An agent reads the rules before it opens the records, so that it opens only the ones that concern its change.

```markdown
---
compadr:
  rule: Every AI call goes through the provider port, never through an SDK.
---
```

A record declares its rule in `compadr.rule`. Without it, the rule is the first sentence of the Decision section, when that sentence can stand alone. A sentence shorter than 30 characters, one that ends with a colon, or one about the record itself ("This ADR replaces…") cannot. A sentence that opens a list ("Four pieces: storage, …") keeps the part before the colon. A decision whose subsections are a list of topics then has no rule: the headings of its subsections tell where to read instead. The report gives each decision its `rule`, with its source (`declared` or `first-sentence`), or null.

The team chooses how much the rules count in `compadr.yml` (see [Folder of the records](#folder-of-the-records)):

```yaml
rules:
  policy: preferred # derived, preferred or required
```

| Policy | `compadr check` |
|---|---|
| `derived` | Says nothing: the first sentence is enough. |
| `preferred` (default) | Gives a notice for each decision in force without a rule that stands alone. The check does not fail. |
| `required` | Fails on each decision in force without `compadr.rule`. With `--base`, only the records that a pull request adds or changes count. |

The file is optional. A setting that cannot be read keeps its default and fails the check (`config-invalid`), and the report lists it in `configProblems`.

## Who decided and who checked

The report names people with the source of each name:

- `checkedBy` on a checked reference: the `by` of its entry (`declared`), or else the author of the commit that wrote the entry, read with `git blame` (`commit`). `git blame` gives the last commit that changed the line: a later edit of the entry, such as a new indentation, moves the attribution to its author. `mark-checked` always writes `by` for that reason.
- `attribution` on a decision: the deciders that the record names (`declared`), or else the author of the commit that added the record (`commit`). Compadr reads `decision-makers` in the frontmatter (MADR), and a `Deciders:` line of the header (MADR 2, Log4brains). It separates the names on commas and semicolons only, since "and" can belong to the name of a team. adr-tools records name no one.
- `author` on each commit of `history`.

A name read in git also gives its `commit`. The console server goes one step further with the GitHub CLI (`gh`). When that commit came through a merged pull request, the server replaces the commit author with the people who approved the pull request, or else with the person who merged it (`pull-request`). The attribution then carries the number, title and link of the pull request, and the role of the people (`approved` or `merged`). The names are GitHub logins. A declared name always comes first. Without `gh`, without a GitHub remote or with `--no-github`, the console keeps the commit author. The engine, the CLI and the MCP server never call `gh`: their reports keep the `commit` source.

In the console, the Decisions view opens on four cards that count every decision, those in force, the proposed ones and those with drift. A click on a card shows those decisions only. A card lists the proposed decisions that the code already cites, each with a "Review" button. The search of the table covers the number, the title, the feature and the text of each decision. The page of a decision has four tabs. The Decision tab shows the text of the decision beside its facts and a summary of its code links, and the whole file of the record when the server serves it. The Code links tab lists the links in a table that opens on the links to check. You select the links to review or to reorder that you checked, and the page adds them to the draft or gives the `compadr mark-checked` command that records them on a pull request. The Cited by tab lists the files that cite the decision. The History tab lists the commits of the record with their author and the checks of its references with the person who checked, the most recent first. A banner above the tabs names the next step: accept a proposed decision that the code applies, repair the broken links, check the links whose cited lines changed, or open the decision that replaces this one. The page names who decided, with a link to the pull request when the names come from one.

## Features

A feature groups a main decision and the detail decisions that refine it. Each record declares its feature in its frontmatter, and a detail decision names the main decision of its feature:

```markdown
---
compadr:
  feature: billing
  parent: 3
---
```

The glossary of the repository, `features.yml` in the ADR folder, gives each feature its label and its main decision:

```yaml
billing:
  label: Billing and invoices
  main: 3
```

A feature identifier is made of lowercase ASCII words joined by hyphens. The glossary may name features that no record declares yet.

An entry can also describe the feature, name the paths of its code, and list its decisions without a change to their records:

```yaml
billing:
  label: Billing and invoices
  main: 3
  description: Sends the invoices of the month and records their payment.
  paths: [src/billing/, src/invoice.ts]
  decisions: [3, 7, 20250301-tax-rules]
```

- `description` is a text. The report copies it into the feature.
- `paths` lists files, folders or globs of the repository, relative to its root. A path that starts with `/` or holds `..` is left out. In a glob, `*` matches inside a folder name and `**` matches any number of folders.
- `main` gives the main decision by its number, or by the name of its record as `decisions` does. A record named by its date is given by its file name.
- `decisions` lists the decisions of the feature, besides those whose record names the feature. An item is a decision number, or the name of a record: its file name, with or without its folder and `.md`. A record named by its date has no number of its own (its number is its rank in the folder), so the entry names it by its file name, as a citation does.

A decision listed in `decisions` joins the feature, unless the engine leaves it out with a problem:

- the number or the name matches no record of the folder;
- the number is the rank of a record named by its date;
- the record names another feature in its `compadr.feature`, which comes first;
- an earlier entry of the glossary already lists the decision.

The first two cases also apply to `main`: the feature then has no main decision from the glossary, except for an unknown number, which the report keeps as written. A glossary that gives `main: 3` for a record named by its date gets a problem, and the entry writes the file name of that record instead (`main: 20250301-tax-rules`). The released versions up to 0.6.0 do not read the records named by their date, so no glossary written for them is in this case.

For a feature with paths, `pathFiles` gives the files of code that the paths cover (the source files that a proposal from the code counts, listed below):

- `paths` gives each path with the number of files it matches. A path that matches no file gives 0.
- `cited` counts the files under the paths that are linked to a decision of the feature, in either direction: the record of the decision cites the file or a folder that holds it, or the file cites the decision in its code (a comment such as `ADR-0035`). These are the links that the grouping of the features counts.
- `uncited` counts the other files. For a declared feature, `uncitedFiles` lists the first 20 of them in path order. A proposed feature has no decision yet, so its uncited files are all the files of its paths, and the report does not list them.

The paths only count files: a path that matches no file, or a file that no decision cites, gives no drift signal.

For a declared feature with paths, `audit` gives what the repository holds for the code under the paths. The engine computes it from the tracked files and from three kinds of git commands for all the features (one `git grep`, one `git show` and one `git log`), without any service. The `git grep` holds the paths of every feature, and the engine splits it into several commands when the paths exceed 200 000 bytes (20 000 on Windows):

- `tests` counts the test files under the paths and lists the first 20 in path order. A test file is a file of code that its name marks as a test, or that a folder `test`, `tests`, `__tests__` or `e2e` holds. A name marks a test when it has `.test.` or `.spec.` before its extension (`invoice.test.ts`), when it ends with `_test` before its extension (`invoice_test.go`, in any language), when it ends with `_spec.rb`, or when it is `test_*.py` (`test_invoice.py`). A file of code in a folder of tests counts as a test file, even a helper such as `tests/conftest.py`. The data and the fixtures of the tests are not counted: a file that is not code, and a file in a folder of fixtures or of test data.
- `documents.under` counts the documents under the paths (Markdown, reStructuredText, AsciiDoc) and lists the first 20.
- `documents.naming` counts the documents outside the paths whose text names a path of the feature, and lists the first 20 with the number of lines that name one, the most lines first. The records of the ADR folder are not counted. A path is named as a whole: `src/billing` is named by `src/billing/invoice.ts`, and neither by `app/src/billing` nor by `src/billing-old`.
- `documents.searched` is `false` when no path of the feature can be searched in the documents. A path with a wildcard is not searched, except a final `/**`, and neither is a path of a single folder such as `src`.
- `owners` gives the owners that the `CODEOWNERS` file gives to the source files under the paths, the files that `pathFiles` counts: the path of the file, the number of owners, the first 20 owners with their number of files, and the number of files without owner (`unowned`). The engine reads the first file among `.github/CODEOWNERS`, `CODEOWNERS`, `docs/CODEOWNERS` and `.gitlab/CODEOWNERS`. The last rule that matches a file gives its owners, and a file with two owners counts for both. The engine reads the patterns as GitHub documents them: a pattern with a `/` before its end starts at the root, another pattern matches a name at any depth, a pattern that names a folder matches every file under it, `**` matches any number of folders, and `dir/*` matches the files of one level only. The engine does not read a section header, a negated pattern (`!`), a pattern with a character range (`[a-z]`), or a pattern that `\#` starts. A repository without this file has no `owners`.
- `authors` gives the authors of the commits that changed a file under the paths during the 12 months before the report: the first day of the period (`since`), the number of commits, the number of people, and the 3 authors with the most commits (`top`). The engine reads the author name of each commit, after `.mailmap`. It leaves out the merges and the accounts whose name is the name of an automated account (a name that ends with `[bot]`, `dependabot`, `renovate`, `github-actions`). The report holds names only, and no address.
- `partialHistory` is `true` on a clone that holds a part of the history only (`git clone --depth`, the default of several CI services). The count of the authors would be wrong: the report then has no `authors`.

The audit counts files and commits. It does not run the tests and does not say what they cover. A test kept outside the paths is not counted: a feature whose tests live in another folder names that folder in its `paths`, which leaves the counts of `pathFiles` unchanged, since a test file is not a source file. A document that names a path is not checked against the code. An author is not an owner: a person who commits under two names counts twice, and a commit merged by squash carries the name that the code host gives it. The audit gives no drift signal. A feature without paths and a proposed feature have no `audit`.

The drift report lists the features in its `features` field. When a record or the glossary declares a feature, the report holds the declared features (`source: declared`). Otherwise the engine proposes a first grouping (`source: proposed`):

1. Two decisions are linked by their relations (an amendment, a replacement, a declared link), and by the code files that both cite. The files of a decision are those that its record cites, outside the ADR folder, and the code files that cite it. A file that more than a tenth of the decisions cite says little and is left out. Two decisions whose files overlap by less than a tenth (Jaccard index) are not linked by their files.
2. The engine groups the linked decisions with the Louvain method, which gathers the decisions more linked to each other than to the rest.
3. The main decision of a group is the one that the most decisions of the group change, then the most linked one, then the oldest one.

A decision linked to no other stays out of the features. The proposal is a starting point: edit it as a plan, as the next section explains.

A repository without a record has no relation and no cited file to group. The engine then proposes features from its code:

1. Each folder with a package manifest (`package.json`, `go.mod`, `pyproject.toml` or `Cargo.toml`) gives a feature, when it holds source files. A package inside another one owns its files. The package of the root owns the source files at the root only, and needs five of them, as a zone does: the root of a workspace often holds a few configuration files only.
2. The source files outside every package are grouped by zone, as the coverage groups them (see [Coverage of the code](#coverage-of-the-code)). A zone of five source files or more gives a feature. A smaller zone joins the nearest zone above it, if there is one, so that `vfs` keeps the files of `vfs/errorfs`.

The source files are the files of code (TypeScript, JavaScript, Vue, Svelte, Python, Go, Rust, Java, Kotlin, Swift, Ruby, PHP, C#, Scala, Elixir, Dart). The engine leaves out the folders of tests, fixtures, examples, documentation, dependencies and builds, and the folders of test helpers and benchmarks (`testutil`, `testutils`, `testdata`, `bench`, `benchmarks`). A folder of tools or scripts stays, since it can be the product. A test file is not counted: the engine reads it from its name, which has `.test.` or `.spec.` before its extension (`invoice.test.ts`), ends with `_test` before its extension in any language (`invoice_test.go`, `parser_test.ts`), ends with `_spec.rb`, or is `test_*.py` (`test_invoice.py`, and a helper such as `test_utils.py`). A story file (`.stories.`) is not counted either.

The proposed features come by number of source files, the largest first. Each one lists no decision. Its `basis` gives what it groups: the kind (`package` or `zone`), the folder, the name of the package in its `package.json` or its `go.mod`, and the number of source files.

- The identifier comes from the path of the folder without its generic parts (`src`, `lib`, `app`, `packages`): `sstable/block` gives `sstable-block`, and `packages/billing` gives `billing`. The package of the root takes the last part of its name.
- The label is the name of the package, or the path of the folder for a zone and a package without a name. A Go module is labelled by the last part of its path, without its major version: `github.com/acme/pebble/v2` gives `pebble`. `basis` keeps the full name.
- `paths` covers the source files of the feature and no other, so that a source file belongs to one proposal only. A feature that holds every source file of its folder has `<folder>/**` (`packages/billing/**`). Otherwise `paths` lists the files of the folder itself (`sstable/*`) and the subfolders that hold only its files: a zone with proposed zones below it, the package of the root (`*`), and a package with packages inside it.

The proposal asks no service and changes nothing in the repository. `compadr features` lists these features as comments after the plan, since the plan holds features with a main decision only. A person declares them in the console instead, as the paragraphs below describe: the declaration writes the entry of the feature in `features.yml`, with its label and its paths.

The console shows the features in its Feature map view, as a table: one row per feature, with its source, its number of decisions, its drift and the files of its paths. The declared features come first. The map shows the first 10 proposals, and "N more proposals" shows the others. On a console that keeps a draft, a person selects proposals from the code and declares them with "Declare N in the draft": each declaration adds one commit to the draft. A row opens the page of the feature. The page reads the rules in force in order: the main decision first, then its details in number order. Each decision shows its relations, the rules it replaces, and the subsections of its `Decision` section. It also names the newer decisions of other features that change it, so that a chain of amendments stays complete from its main decision. A rule that a later decision replaces is struck through where the engine found it, followed by the number of that decision. The console renders the Markdown of the records as text: it runs no HTML and opens no link of a record.

The page of a declared feature shows its `audit` in a card "Audit", with one row for the tests, one for the documents and one for the people. The owners are counted on the source files, as the card "Paths" counts them. A fourth row lists the open pull requests that change a file under the paths of the feature, from the `features` of the branches of `GET /api/reviews`: it is not in the report. When the server could not read the pull requests, the row says so, and a local console adds that it reads them with the GitHub CLI. A server that gives no `features` leaves the row out. A count of zero is a result. A reading that could not be made says why instead of a count: the repository has no `CODEOWNERS` file, or the history of the clone is partial. A feature without paths has no audit: the card asks for the paths, and "Add paths" opens the correction of the feature on its paths when the console keeps a draft. The card computes nothing: it reads the report.

Each feature has its own address in the console: `/features/<id>` for a declared feature, and `/features/proposed/<id>` for a proposal. The page of a declared feature shows its decisions, its rules in force, its description, its paths with the number of files of each path, and its facts. A banner names the next step when a code link of its decisions is broken or to review. Its button opens the Drift view on the signals of this feature only (`/drift?feature=<id>`, or `?feature=proposed/<id>` for a proposal). On a console that keeps a draft, "Edit the feature" opens a form that corrects the label, the description, the paths and the main decision of the entry, as one commit in the draft. The page of a proposal from the code explains its grouping and offers "Declare in the draft". Once the draft declares the proposal, the page says so and offers "Open the draft" instead. The repository changes only when a person publishes the draft.

`featureProblems` lists the declarations that the engine left out, with the reason: an invalid identifier, a glossary entry that is not a map, a main decision that the folder does not hold, an item of `paths` or `decisions` that the glossary cannot read, or a decision that an entry lists and that stays out of its feature.

The drift report also carries what a feature page needs to show the rules in force:

- `text.relations` holds the header items of a record that link it to older decisions (“Amends ADR 0003”).
- `text.sections` holds the subsections of its `Decision` section, in order.
- `replacedRules` lists the rules of older decisions that a record quotes as replaced, as in “Replaces its rule « a refund always covers the whole invoice »”. A quote of fewer than four words names a term, not a rule, and is left out.

The engine looks for each quoted rule in the decisions named before the quote. The search ignores case, emphasis, punctuation and text in parentheses. An ellipsis (`[…]`) splits a quote into parts that must appear in order. A rule found once gets its `target` decision. When the rule sits in the `Decision` section of the target, its `location` gives the section and the offsets.

## Writing features on a branch

`compadr features` writes the features of a repository as a YAML plan. The plan holds the declared features, or the grouping that the engine proposes when the repository declares none. The title of each decision follows its number as a comment.

```bash
node packages/cli/dist/cli.js features ../my-repo --ref origin/main --out /tmp/features.yml
```

Edit the identifiers, labels, main decisions and details of the plan, then write it on a branch:

```bash
node packages/cli/dist/cli.js features ../my-repo --ref origin/main --plan /tmp/features.yml --open-pr
```

The command checks the plan before it writes anything. It lists every problem: an invalid identifier, a decision missing from the folder, a decision in two features, or a feature without a main decision. Each record of a feature then receives `compadr.feature`, and each detail decision receives `compadr.parent`. `features.yml` receives the labels and the main decisions. A record left out of the plan does not change.

The branch, the push and the pull request follow the rules of `compadr anchor`. Both commands accept `--body` to replace the generated body of the commit and the pull request.

## Drafts

A draft gathers several corrections of the decision records before a single pull request. Each correction command adds its commit to a draft with `--draft <name>`: `index`, `agents`, `anchor`, `mark-checked` and `features --plan`.

```bash
node packages/cli/dist/cli.js mark-checked ../my-repo --reference 0023:src/pool.ts:1 --draft review
node packages/cli/dist/cli.js index ../my-repo --draft review
node packages/cli/dist/cli.js draft show ../my-repo review
node packages/cli/dist/cli.js draft publish ../my-repo review --open-pr
```

The first command creates the draft at `--ref`. The next ones read the records at the tip of the draft, so that each correction sees the previous ones, and refuse `--ref`. `mark-checked` dates the checks with the commit the draft starts from, since the commits of a draft change records only.

A draft is a branch of a clone that Compadr keeps in its cache folder (`$XDG_CACHE_HOME/compadr/drafts`, or `~/.cache/compadr/drafts`, or `--cache-dir`), one clone per repository. The working copy of the analysed repository is never written, and nothing leaves the machine before `compadr draft publish`.

- `compadr draft list <repository>` lists the drafts, with their number of commits and their starting commit.
- `compadr draft show <repository> <name>` lists the commits and the changed files of a draft. It also compares the drift reports of its start and of its tip, and lists the signals that the draft resolves (`-`) or adds (`+`).
- `compadr draft publish <repository> <name>` pushes the draft to the `origin` remote on `compadr/<name>` (or `--branch`). With `--open-pr`, it also opens one pull request with `gh`, on the branch of the `--ref` that created the draft (or `--base`). The push is never forced. The draft stays after its publication: a new commit added to it and published again goes to the same branch.
- `compadr draft discard <repository> <name>` deletes the draft.

`compadr drift <repository> --draft <name>` writes the drift report of the tip of a draft.

## Decisions of a file

`compadr decisions` lists the decisions that apply to a file of a repository:

```bash
node packages/cli/dist/cli.js decisions ../my-repo src/billing/charge.ts --ref origin/main
```

A decision applies to a file when its record cites the file or one of its folders, when its record cites a symbol that the file alone declares, or when the file cites the decision. The answer keeps the source of each link.

A record cites a symbol by its name between backticks: `chargeCustomer`, `InvoiceLine`, `RETRY_LIMIT`. The engine looks for its declaration at the start of a line of code (`function`, `class`, `interface`, `type`, `enum`, `const`, `let`, `var`, a Prisma `model`, `def`, `func`, `fn`, `struct`, `trait`, with `export`, `default`, `async` and the like before them). It leaves out indented lines, where a local variable often bears the name of a field, documents, third-party code and generated code (`*.graphql`, `gql/`, `generated/`, `__generated__/`, `*.generated.*`). The report gives the declarations of each symbol reference in `declaredIn`. A symbol declared in one file links the decision to that file (`record-cites-symbol`, weight 2, `read: "lines"`). A name declared in several files is ambiguous and links none. The search is one `git grep` that runs with the other searches of the report.

- **In force.** These are the accepted decisions. A superseded decision leads to the decisions that replace it, with its links.
- **Context, not binding.** These are the proposed decisions, and those whose status is unknown.
- **No longer in force.** These are the rejected and deprecated decisions, and the superseded ones without a known successor.

In each group, the decisions linked to the file itself come before those that reach it through a cited folder only. Then come the decisions linked in both directions, then those with the most links.

`--json` writes the answer as JSON. The command reads a path of the repository, or an absolute path inside its working copy, and exits with 1 when the path is not in the repository at `--ref`. The format package exports the same answer as `decisionsForFile`.

The console shows the same answer in its Files view. The view lists the paths that a record or a citation links to a decision, with a search. A path opens the decisions of the file, and a decision opens its page in the Decisions view. That page shows the status, the feature and the relations of the decision, then three parts:

- the text of its `Decision` section, where a rule that a later decision replaces is struck through;
- the code links of the record, each with the date of its citation and its drift state;
- the files that cite the decision.

## Coverage of the code

`compadr coverage` shows the zones of the code and how much the decisions in force reach them. It tells a team where the decisions cover the code most and least. Covering everything is not the aim: a zone without decision is information, and the command always exits with 0.

```bash
node packages/cli/dist/cli.js coverage ../my-repo --ref origin/main
```

A zone is a folder of code files; Markdown and text files do not count. It starts at the second folder of the path that is not generic (`src`, `lib`, `app` and `packages` are), as `codeArea` names it. When two subfolders or more of that folder hold linked files, each subfolder becomes a zone, and the files directly in the folder form a zone of their own (`own`).

A file is linked when the record of a decision in force cites it, or when it cites the decision. The weight of a link is the weight of `decisions_for_file`. A folder that a record cites marks the zone that holds its files (`folderCited`), without linking each file: a folder cited above the zones says nothing about them in particular.

| Coverage | Zone |
|---|---|
| `strong` | Half of its files are linked or more, and one of them is linked both ways |
| `partial` | 15 % of its files are linked or more |
| `thin` | Fewer files are linked |
| `folder-only` | Only a cited folder reaches it |
| `none` | No decision in force reaches it |

The report gives the zones in `zones`, by path, with their files, linked files, files linked both ways, weight and decisions. The decisions of a zone come the heaviest first. `--json` writes the zones.

The Coverage view of the console lists the zones under decisions, then those without, the largest first. A zone opens its decisions, the heaviest first, and its linked files; a file opens its decisions in the Files view. A report computed before the zones existed says so.

## MCP server for coding agents

`compadr mcp` serves the decisions of a repository to coding agents, as a local MCP server on the standard input and output. For Claude Code:

```bash
claude mcp add compadr -- node /path/to/compadr/packages/cli/dist/cli.js mcp /path/to/repository
```

| Tool | Answer |
|---|---|
| `memory` | The memory card of `compadr map`, in Markdown: features, zones of the code under decisions, decisions in force |
| `decisions_for_file` | The decisions that apply to a file: in force, context, out of force. Each decision in force gives its rule, a weight and what to read next. `detail: "full"` gives every link, as `compadr decisions` does |
| `check_change_against_decisions` | For a unified diff against the commit of the server: the decisions in force that the changed files fall under, with their rule, and the signals that the change raises (a cited path removed or renamed, cited lines modified, a superseded or unknown decision cited in the added code) |
| `decisions_for_symbol` | For a symbol that a record cites: the decisions whose record cites it, with their rule, the files that declare it, and the decisions in force of its file when one file alone declares it |
| `get_decision` | The status, feature, relations, rule, outline and decision text of a record, the rules it replaces, its code links with their drift, and the files that cite it |
| `search_decisions` | A full-text search over the titles, relations and decision texts, with an optional status |
| `propose_decision` | A draft record with the status `proposed`, written like the latest record of the repository, with its rule in `compadr.rule`. With `"assist": true` and a diff, the assist service drafts it. With `parent`, the record gets a line that amends that decision. When the decision is rejected, superseded or deprecated, the tool keeps the line and adds a note with the status: a person checks the line before the draft is published |

The answers are compact, because an agent pays for every token it reads. They are JSON without indentation.

- **`decisions_for_file`** gives, for each decision in force, its number, title, rule (100 characters at most), `weight` and `read`. The weight adds up the links between the decision and the file: the record cites the file (1), lines of it (2) or an anchored symbol (3), and the file cites the record (2). Both directions together add 2. A broken reference counts nothing, one to review counts half, and a cited folder counts nothing. `read` says what to do next: `rule` when the rule says enough, `lines` when the record cites lines or a symbol of the file and the link is not broken, `record` when the record and the file cite each other or the record cites the file three times or more. An agent opens a record only for `lines` or `record`.
- **`get_decision`** groups the code links by cited path, with their count, whether they name lines and their worst drift, and lists the cited symbols by name. It counts the files that cite the record. `sections: "none"` gives the rule and the outline of the Decision section without its text, and `sections: [2, 7]` gives the subsections of those indexes in the outline only. The text before the first subsection, when there is one, has index 1 and no heading. Both leave the code links out unless `codeLinks` asks for them. `codeLinks: "full"` and `citedBy: "lines"` give the answer of earlier versions.

The server only reads. `check_change_against_decisions` reads the diff that the agent passes and does not run `git diff` itself. With `"semantic": true`, it also sends the change to the assist service, under the settings of the [semantic check](#semantic-check). The server finds the service in the [read order](#read-order-of-the-address-and-the-token) of the command line, with the `--portal` and `--repository` of `compadr mcp`, as [the AI through the connection](#the-ai-and-the-credits-through-the-connection) describes. Its line signals hold when the diff starts from the commit that every answer gives. `propose_decision` returns a path and a content: the agent writes the record in its own branch and opens a pull request. With `"assist": true` and the diff of the change, the assist service writes the title, the rule, the sections and the relations of the record, under the same settings as the semantic check: nothing is sent unless `compadr.yml` sets `assist.semantic`, and the files that `assist.exclude` names never leave. The agent passes only `feature` and `parent` then. The answer names the model and what the guard says of the draft, or gives `notNeeded` without a record when the change only applies a decision in force. An agent proposes a decision; a person accepts it.

The server computes the drift report when it starts, so the first call of an agent does not wait for it. Each call reads the commit of `--ref` and computes the report again only when that commit changed, so it answers at once while the code does not move.

The server keeps the reports of the last five commits of each repository on disk, in `$XDG_CACHE_HOME/compadr` or `~/.cache/compadr`. A new server reads the report of a commit already analysed instead of computing it again. `--cache-dir <dir>` chooses another folder outside the repository, and `--no-cache` keeps the reports in memory only.

The server uses the official MCP SDK (`@modelcontextprotocol/sdk`). The command line bundles its server and stdio modules only.

## Assist contract

An assist service can review a change, consolidate a chain of amendments, write a record in plain language, draft a record, recommend what to do with a proposed decision that the code cites, or propose the decisions that a document holds. The service is not part of this repository. This section describes the contract between Compadr and the service, and the command that sends a request.

- `@compadr/format` defines a request and a suggestion for each of the six kinds. The JSON Schemas are in [`packages/format/schema/assist-request.schema.json`](../packages/format/schema/assist-request.schema.json) and [`packages/format/schema/assist-suggestion.schema.json`](../packages/format/schema/assist-suggestion.schema.json). The status of a suggestion is always `suggested`: a person decides.
- `@compadr/engine` builds each request from the drift report, without any model. A check request holds the memory card, the signals of the change, and at most 8 decisions in force that the changed files fall under. The decisions that a signal names come first, then the decisions in force that the diff cites in a line it adds or keeps (`// keeps the cap (ADR 0004)`), then those with the heaviest links to the changed files. A decision that the diff cites is sent even when the report links it to none of the changed files. Each Decision section is cut at 12 000 characters.
- The diff of a request leaves out documentation, translation catalogues, lock files, generated code (`gql/`, `generated/`, `__generated__/`, `*.generated.*`) and the content of deleted files. A GraphQL schema stays. The diff stays under 150 000 characters, and a file that does not fit is named in `omittedFiles`.
- Files that hold secrets by their nature never leave: `.env` and its variants (but not `.env.example`, `.env.sample` or `.env.template`), keys and certificates (`*.pem`, `*.key`, `*.p12`, `*.pfx`), `*.tfvars`, `*.tfstate`, SSH keys, `.npmrc`, `.netrc` and `credentials.json`.
- `@compadr/engine` masks the secrets of every text it sends: the diff, the decisions, the records, the memory card and the excerpts of code. A token with the prefix of its provider (the tokens of the hosted service included: `cmpd_u_`, `cmpd_ci_` and `cmpd_oidc_`), a private key, the password of a URL and a literal assigned to a name such as `password` or `apiKey` become `[masked:<type>]`. The name is read word by word, so `authToken` and `DB_PASSWORD` are masked, and `tokenizer` is not. A value without quotes, as in a shell script or a YAML file, is not masked: such files are better listed in `assist.exclude`. The name of the variable and the line stay, so the model still sees that a secret is written in the code. The masking is deterministic, so the guard checks the quotes against the masked text. The patterns carry a version (`SECRET_MASK_VERSION`).
- A consolidate request holds the whole records of the amendment chain: the decision, the older ones it amends and the newer ones that amend it. A link counts whichever record declares it: “Amends ADR-0008” in 0034, or “Amended by ADR-0034” in 0008. The nearest records come first and, at the same distance, those that replace a rule. At most 8 records and 120 000 characters are sent, and the others are named in `omittedRecords`.
- An accept request holds a proposed decision and the lines of the code around each of its citations: 10 lines before and 30 after. The files that cite it most come first. The code that the record cites follows, in the order of the record and with the same window: the cited lines, the declaration of a cited symbol, or the first lines of a file cited whole. An anchored path (`path#Symbol`) whose symbol no line of the file declares gives the first lines of the file, as a file cited whole. A folder gives no excerpt. At most 12 files and 60 000 characters are sent, and the others are named in `omittedFiles`. Documentation, lock files, generated code and the paths of `assist.exclude` in `compadr.yml` never leave.
- An extract request holds one part of a document of the [inventory](#inventory-of-the-documents), for a repository that writes its decisions in design notes and not in records. `readExtractSource` cuts a Markdown document into sections: each numbered heading (`## 4.2 Retries`, `## §4`) opens a section whose anchor is its number, a subheading numbered from 1 again takes the number of the numbered heading that holds it first (`### 1.` under `## 3.` is section `3.1`), a second heading with the same number takes a suffix (`3-1`) so that no two sections share an anchor, the text before the first one is the section `_head`, and a heading without a number stays in the section above it. A document without a numbered heading, or in another syntax, is the single section `_document`. `buildExtractRequests` sends at most 12 sections with a text of their own per request, which means at least 60 characters under the heading. A longer document goes in several requests of equal size, in its order, and each request gives its rank in `part` and names in `otherSections` the sections that it does not send. A section that only holds a heading goes with its first subsection. The sections of a request stay under 60 000 characters: a section is never cut, and a section longer than that is left out and named in `oversizedSections`. `citations` lists, for each section that is sent, the code files that cite it and how often, without any line of code. A citation of a named rule goes to the section that defines the rule, and a citation that names no section goes to the entry whose `section` is null. `inventory` lists the other documents that may hold decisions, and `knownFeatures` the feature identifiers to reuse: `withProposedFeatures` adds those of the earlier answers before the next request of the document is sent. `assist.exclude` applies as it does to the other kinds: `readExtractSource` refuses a document that it names with an `ExtractRefusedError` whose `reason` is `excluded-from-assist`, a document that it names is not listed in `inventory`, and a file that it names appears nowhere, neither in `citations` nor in the count of the citations. A citing file that holds secrets by its nature, such as `.env` or a key, is left out the same way.
- An extract suggestion holds at most 30 decisions, each with a title, a rule in one sentence, the anchor of its section, a quote of that section, the status of the source as written, a feature and its relations. A relation amends or supersedes exactly one target: a `section` of the document, a `document` of the inventory, or an `other` document named as free text. The suggestion also gives the class of the document as the service reads it, the sections without a decision in `skipped`, and the decisions beyond 30 in `leftOut`. An extracted decision becomes a record with the status `proposed`, whatever the status of its source. `filesCitingSection` gives the files that cite the section of a decision, with those of a parent section that only holds a heading and without the files that `assist.exclude` names: the service reads no code, so a person shares these files out among the decisions of a section.
- `verifySuggestion` checks a suggestion against its request and the report, without any model. Every decision that a finding names must exist and be in force, which means accepted. A drafted record may amend or replace a proposed decision, or one without a known status, and never a rejected, superseded or deprecated one. Such a line is left out of the draft, and the guard gives the reason: `Decision 7 is rejected: a new record cannot amend it.` Every quote must appear word for word in the text that was sent, in parts of at least 12 characters, and every path of a finding must be a file of the change. A record may replace a rule of its own, when a later section of it amends an earlier one. A replacement by a record that is not accepted, such as a proposed one, gets a notice. Each point of a recommendation quotes the record, and each line of its evidence must be a whole line of an excerpt that was sent. A recommendation to amend the record without the changes to make gets a notice. An extracted decision is refused when its section was not sent, when its quote is not in that section, or when one of its relations names no target, several targets, a section that the document does not hold or a document outside the inventory that was sent. An error rejects the item, and a notice keeps it for the reviewer.

`compadr assist <kind> <repository>` builds a request from the drift report and sends it. `compadr assist extract <repository> <document>` reads a document instead, and is described after the other kinds:

```sh
compadr assist check path/to/repo --diff change.diff
git diff | compadr assist draft path/to/repo --diff -
compadr assist draft path/to/repo --base main --draft review
compadr assist consolidate path/to/repo --decision 37
compadr assist plain path/to/repo --decision 11 --request
compadr assist accept path/to/repo --decision 53
compadr assist extract path/to/repo docs/design/sync.md --draft sync
```

- `check` and `draft` read a unified diff against `--ref`, from a file or from the standard input, or the change from where `--ref` leaves `--base`, as a pull request shows it. The files of `assist.exclude` leave the change before the request is built; when no file is left, nothing is sent. `consolidate`, `plain` and `accept` read the decision of `--decision`. `accept` reads a proposed decision only, and recommends to accept it, to amend it then accept it, to keep it proposed or to withdraw it. A person decides. The page of a proposed decision in the console shows the recommendation that `--out` wrote as `<repository>.accept-<n>.json` in the folder of `--findings-dir` (or next to the report, for the development server), on the optional route `GET /api/reports/:id/recommendations/:n`. When the service recommends to accept it, the button "Accept as recommended" adds a commit to the local draft: the status of the record becomes accepted, with the date of the day, and the message names the recommendation. A person reviews the draft and publishes it as a pull request.
- `compadr-console` started with `COMPADR_ASSIST_URL` and `COMPADR_ASSIST_TOKEN` gives the page of each decision the button "Read in plain language". The page asks for no cost when it shows the decision. A click opens a dialog that says what the call does and that the text of the record leaves the machine. The dialog then reads the cost, and the server sends the record to the service only when the person confirms. Cancel, the Escape key and a click outside the dialog start no call. It keeps each version by the service and the text of the record, in `<cache-dir>/plain/`, so a record that does not change is never sent twice. To ask for a new version after an update of the service, delete that folder. It never sends a record that `assist.exclude` names. The routes are `GET /api/assist`, and `GET` or `POST /api/assist/:id/plain/:n`. A console without the service answers 404 on them and shows no button.
- With the same settings and a local draft, the Reviews page of `compadr-console` lists the branches that change the code without proposing a record, each with the button "Suggest a record from this change". The branches that a dependency update tool opened (`dependabot/` or `renovate/`) are folded in their own group. The branches that change only records or documentation are set aside, without the button. The page asks for no cost when it loads. A click opens a dialog that says what the call does and what leaves the machine. The dialog then reads the cost, and the call starts only when the person confirms it. Cancel, the Escape key and a click outside the dialog start no call. After the confirmation, the page first reads the report of the branch, then asks for the draft, and a line names the step that runs: the server reuses that report for the draft. The server sends the change of the branch since it left the followed reference, without the files that `assist.exclude` names, only when a person confirms. The suggested record, with the status `proposed`, goes into a new local draft `propose-<branch>` that starts at the tip of the branch, so its pull request goes into the branch. The server keeps the outcome for the commit of the branch in `<cache-dir>/draft-decision/`, until a person discards the draft. While that draft exists, the page shows it instead of the button, and nothing is sent, even after a new commit on the branch. The routes are `GET` or `POST /api/assist/:id/draft`, where `:id` is the report of the branch.
- A server in front of the console can tell what a new version or a new draft would cost, without asking the service. It gives `consolePlain` and `consoleDraftDecision` an `estimate` function, which receives the request that the action would send. The route is `POST /api/assist/estimate/:kind`, for `plain` with the body `{ "report": "<id>", "decision": n }`, and for `draft` with the body `{ "report": "<id>" }`. It answers `{ "kind", "credits", "replay", "remaining" }`, which the pages show as the server gives them. For a new version or a new draft, the dialog of the confirmation shows the cost, and the credits left when `remaining` is a number, and says that the call uses no credit when the answer would come from a result already kept. When `sufficient` is `false`, the dialog holds the confirmation back, unless `replay` is `true`: an answer already kept uses no credit. When the cost cannot be read, the dialog says so and still offers the call, and the service refuses a call beyond the credits left. Without an estimate for the call, the dialog says that the server gives no cost and still offers the call; on `compadr-console`, it names `COMPADR_ASSIST_URL`. The route answers 404 without an estimate for the kind (`compadr-console` gives none), 400 for a body that names no report, 403 and 409 as the action would, and 503 when the estimate cannot be read. A 403 that carries `excluded: true` (the record, or every file of the change, stays on the machine) and, for a draft, a 409 (a draft of the branch waits for review) block the call: the dialog shows the message of the server without a confirmation, and the page keeps its button under that message.
- The estimate may carry an optional `sufficient`, a boolean that says whether the credits left cover the call. The server in front of the console computes it; the console relays it and compares no credits. Without the field, the pages hold nothing back, and the service decides when the call arrives.
- `GET /api/assist` answers `{ "plain", "draft", "estimates" }`. `estimates` says whether the estimate route answers for one kind at least; it is `false` for `compadr-console`. A page asks no estimate when `estimates` is `false`, and reads the 404 of the estimate route as a call without a cost: an older server gives no `estimates`, and a server may give the cost of one kind only.
- When the service refuses a new version or a new draft, the route of the action answers with the status of the refusal instead of 502: 402 past the cap of the month, and 429 when the request may be sent again later. The body is `{ "error", "refusal", "retryAfter" }`. `refusal` is `cap`, `rate` (the requests of a minute), `failures` (the failures of a day) or `provider` (the provider of the model is saturated). `retryAfter`, in seconds, is present only when the service gives a wait, and the answer then carries the `Retry-After` header too. `error` is the message of the service. A failure of the service stays a 502 with `{ "error" }`.
- `draft --draft <name>` writes the record that the service suggests into a local draft, with the status `proposed`: the title, the rule in `compadr.rule`, one line per decision it amends or replaces, and the sections Context, Decision (one subsection per rule) and Consequences, written like the latest record of the draft. A person reviews the draft with `compadr draft show`, then publishes it with `compadr draft publish`. When the service says that the change only applies a decision in force, the command says why and writes nothing. The guard adds the notice `close-decision` when the title and the rule of the record share most of their words with a decision that it does not name: a person may amend that decision instead. The decision is in force, proposed or without a known status. A rejected, superseded or deprecated decision gives no notice. The MCP tool `propose_decision` returns a record written the same way, and drafts it with the service under the option `assist`. A second run on the same draft reads the records that the first one wrote there.
- `--request` writes the request as JSON and sends nothing. The request never depends on a model, so it can be read before anything leaves the machine. For `extract`, it writes the list of the requests of the document and needs no draft.
- The address of the service comes from `--url`, then from the [read order](#read-order-of-the-address-and-the-token): `COMPADR_ASSIST_URL`, then `COMPADR_TOKEN`, then GitHub Actions OIDC, then `hosts.json`. `--url` and `COMPADR_ASSIST_URL` take their token from `COMPADR_ASSIST_TOKEN` only. Through `COMPADR_TOKEN`, GitHub Actions OIDC or `hosts.json`, the request also names the repository, as [the AI through the connection](#the-ai-and-the-credits-through-the-connection) describes. The address starts with `https://`, or with `http://` for a service on `localhost`, `127.0.0.1` or `[::1]`. Without any service, the command says that nothing was sent and exits with 0.
- The command posts the request to `<url>/v1/assist/<kind>`, reads the suggestion against its schema and runs the guard. It writes the suggestion without the rejected items, with every problem that the guard found. It exits with 1 when the service fails or when the guard rejects the whole suggestion.
- `extract --draft <name>` asks the service for the decisions that a document holds, and writes them into a local draft. The document is named by its path in the repository, as [`compadr inventory`](#inventory-of-the-documents) lists it. The command refuses a document that the inventory does not list and a document that `assist.exclude` names, says why, and sends nothing. It names the sections that are too long for a request, which are not sent. A draft that exists gives the commit at which the document is read and the records that the new ones follow.
- Before anything leaves, `extract` asks the service for the estimate of each request, on `POST <url>/v1/assist/extract/estimate`. The route receives the request and calls no model. It answers `{ "kind", "credits", "replay", "remaining" }`, with two optional fields: `sufficient`, and `maxCredits`, the credits that the call costs at most. `AssistEstimateSchema` of `@compadr/format` describes the answer. The command shows the number of requests and of sections, the estimated cost, the cost at most when every estimate gives `maxCredits`, and the credits left, which are the lowest `remaining` of the estimates. It then waits for `y` on the terminal. `--yes` sends the requests without the question. Without a terminal and without `--yes`, the command sends nothing and exits with 1. When every estimate gives `maxCredits`, the command sends nothing, with or without `--yes`, if the sum of these costs exceeds the credits left. When an estimate gives no `maxCredits`, the command compares no credits, as for the other kinds: it sends nothing only if an estimate carries `sufficient: false` without `replay: true`, and the service refuses a call beyond the credits left. A service without the estimate route answers 404: the command then says that the cost is not known, and still asks.
- The requests of a document leave one after the other, and each request after the first one names the features that the earlier answers proposed. After each answer, the guard runs, and the decisions that it accepts become records in one commit of the draft. When a request fails, or when the guard rejects a whole answer, the command stops and exits with 1. The draft keeps the records of the earlier requests, and the command names the sections that no answer covers and the `--from <n>` that sends the remaining requests. The message of each commit ends with a line `Extract-Source: <document> <rank>/<requests>`. The command reads these lines back and refuses to send again a request whose records the draft holds: it asks for `--from`, or for another draft. A request whose answer gave no record leaves no commit, so `--from` is the way to skip it.
- The last lines of `extract` count the records written, with their paths and sections, the proposals that the guard refused, with the reason for each, the sections without a decision, with the reason that the service gives, the decisions that the service left out beyond the most of one answer, and the sections too long to send.
- A record of `extract` has the status `proposed`, whatever the status of its source, and is written like the latest record of the draft: its title line, its status line and its sections. Without a record to follow, it uses MADR, in the language of the source document. The numbers follow the last record of the draft. The record declares `compadr.feature` and `compadr.rule`. Its Decision section holds what is decided, then the line `Source:` with a link to the section of origin (the path of the document and the fragment of its heading), then the line `Source status:` with the status as the source writes it, or `not stated`. The relations that the source states follow as a list of sentences: a relation names a section of the same document, a document of the inventory or a document outside it, and is not a link between records. The list `Files that cite the source section:` closes the section, with the files that `filesCitingSection` gives, between backticks: the drift report counts them as code references of the record. The sections Context and Consequences hold the placeholder of a new record: a person writes them during the review. A text of the answer cannot change the layout of the record: the fields of one line lose their line breaks, and in the text of the decision a line that would open a heading, a front matter, a rule or a code block, and the opening of an HTML comment, take a backslash and read as text (`plainMarkdown`). `draftExtractedDecisions` of `@compadr/engine` writes these records without any model.
- `@compadr/assist` holds the HTTP clients of the suggestions and of the estimates, and fake clients that answer without a model, for the tests. For an extract request, the fake client proposes one decision for each section that has a text of its own.
- Outcome signal. When the assist service records outcomes, the server of the console tells it what became of a suggestion, without any of its text. An outcome names the suggestion by the hash of its request (`provenance.inputHash`), its kind, an optional item such as `finding:2`, and `shown`, `followed` or `dismissed`. It goes to `POST <url>/v1/outcome`, with the same address and token as the requests. `compadr-console` sends `shown` when a person reads a new plain version or gets a new draft. A server that publishes the drafts itself also sends `followed` when a person publishes a drafted record, and `dismissed` when the draft disappears without a publication. The console of the command line sends `shown` only: its drafts are published by `compadr draft publish`, so it cannot tell a draft published and then discarded from a draft set aside. A failure to send an outcome never stops a page. A service that records no outcome answers 404, and the client takes it as nothing to do.
- The usage that the service gives may hold `outcomes`, the setting of the signal for the account. The page of the AI credits then shows the box "Send the outcome of each suggestion", which an administrator clears to turn the signal off (`PUT <url>/v1/usage/outcomes`). A service that records no outcome gives no setting, and the page shows no box.
- The usage that the service gives may also hold `packBalance`, the credits that the prepaid packs of the account hold now. The page of the AI credits then shows this balance. Each call takes its credits from the included volume of the month first, then from the packs, up to the cap. A service that counts no packs gives no balance, and the page says nothing about packs.
- The `cap` of the usage is the cap in force, and it already counts the packs. Without a cap set by an administrator, a portal with 50 credits included and a pack of 100 has a cap of 150 credits. The page of the AI credits, the Account view and the sidebar all count the credits used against this cap, as "12 of 150".
- For an administrator, the usage may also hold `byLogin`, the credits of the month by GitHub login: a list of `{ "login": string | null, "credits": number }`, the largest first. The line with `login: null` comes last and holds the calls that named no person, such as those of a CI token or of the pages of the portal. The page of the AI credits then shows the table "By person", where this line reads "No GitHub account (CI tokens and portal pages)". A service that does not count by login gives no list, and the page shows no table. `compadr credits --json` keeps the list in its answer. The console and the command leave out an entry whose login is not a GitHub login (letters, digits, hyphens and underscores) or whose count is not a whole number.

## Rules in force

A feature can keep the rules in force of its main decision, consolidated along its amendments by the assist service and validated by a person. They live in `features.yml`, under the feature:

```yaml
billing:
  label: Billing
  main: 1
  rules:
    decision: 1
    validated: 2026-11-16
    model: compadr-assist-1
    promptVersion: consolidate-2
    chain: # the fingerprint of each record of the chain, as it was read
      - decision: 1
        hash: sha256:0123456789abcdef
    rules:
      - rule: An invoice is sent on the day of the order.
        sources: [2]
        quote: An invoice is sent on the day of the order.
    replaced: []
    conflicts: []
```

`model` names what wrote the rules, as the service states it. The assist service of Compadr signs with its version, such as `compadr-assist-1`: [compadr.io](https://compadr.io/docs/assist-versions/) lists the models and the instructions that each version is built on. `promptVersion` names the instructions of this kind of request.

```bash
compadr assist consolidate . --decision 1 --out /tmp/rules.json
compadr rules . --feature billing --suggestion /tmp/rules.json --draft console
```

- `compadr rules` takes the output of `compadr assist consolidate` for the main decision, made on the same reference: a request names its commit. The suggestion passes the guard again, and only the rules it keeps are written.
- The command writes `features.yml` on a new branch of a temporary clone, or adds the change to a local draft. Without `--push` or `--draft`, it shows the change and keeps nothing.
- The drift report gives the rules of each feature and `staleRecords`: the records of the chain that changed, joined or left it since the validation. `compadr check` then prints the notice `consolidated-rule-stale`, which never fails the check.
- The page of a declared feature in the console shows the validated rules, and says when they are stale. Until a person validates current rules, it also shows the consolidation that `compadr assist consolidate --decision <main> --out` wrote as `<repository>.consolidate-<main>.json` in the folder of `--findings-dir` (or next to the report, for the development server), on the optional route `GET /api/reports/:id/consolidations/:n`. The button "Validate these rules" adds the commit of `compadr rules` to the local draft. The server reads the consolidation from the folder, never from the request, and refuses one made on another commit. A person reviews the draft and publishes it as a pull request.

## Semantic check

`compadr check --semantic` asks the assist service whether a change breaks a decision in force, after the deterministic check. Nothing leaves the repository unless its `compadr.yml` turns the option on:

```yaml
assist:
  semantic: true # off by default
  exclude: # never sent: a file, or a folder and everything under it
    - config/secrets
```

- The change is the diff of `--diff`, or the commits since `--base`, as the pull request shows them. The files of `assist.exclude` leave the diff before the request is built, so their decisions are not sent either. A setting of `assist` that cannot be read keeps the option off. An entry of `assist.exclude` is a path, not a pattern: an entry with `*` or `?` keeps the option off, and `compadr check` names it among the problems of `compadr.yml`. Brackets and braces stay part of the path, as in `app/[id]`.
- The service and its token come from the [read order](#read-order-of-the-address-and-the-token): `COMPADR_ASSIST_URL` with `COMPADR_ASSIST_TOKEN`, then `COMPADR_TOKEN`, then GitHub Actions OIDC, then `hosts.json`. Through `COMPADR_TOKEN`, GitHub Actions OIDC or `hosts.json`, the request also names the repository, and `--portal`, `COMPADR_PORTAL` and `--repository` apply, as [the AI through the connection](#the-ai-and-the-credits-through-the-connection) describes. Without the option or a service, the command sends nothing and says why.
- Each finding that the guard keeps is a notice (`semantic-violated` or `semantic-at-risk`) on the line of the change, with the rule it quotes and the explanation of the model. A notice never fails the check: the exit code stays that of the deterministic check, even when the service fails.
- When the customer has used the AI credits of its month, up to its cap, the service answers 402 and calls no model. `check --semantic` then says that the semantic check was skipped and why, and keeps the exit code of the deterministic check. With `--comment`, the comment of the pull request says that the check did not run. The console, `compadr assist` and the MCP tools give the same reason.
- The service may also answer 429 and call no model: when a customer sends more requests in a minute than it takes, and when the service refuses new requests until the next day. `check --semantic` then says that the semantic check was skipped, with the wait that the service gives (`Retry-After`), and keeps the exit code of the deterministic check. With `--comment`, the comment says that the check did not run. A 429 without these details comes from the provider of the model or from a proxy: the semantic check failed, and the result of `compadr check` stands.
- `--comment <file>` writes the findings as the Markdown of a pull request comment, when something was sent. The text of the model goes in without HTML and without mentions.

```yaml
permissions:
  contents: read
  pull-requests: write
steps:
  - uses: actions/checkout@<sha>
    with:
      fetch-depth: 0
  - uses: actions/setup-node@<sha>
    with:
      node-version: 24
  - run: npm install --global @compadr/cli
  - run: >-
      compadr check . --base origin/${{ github.base_ref }} --format github
      --semantic --comment "$RUNNER_TEMP/compadr-comment.md"
    env:
      COMPADR_ASSIST_URL: ${{ vars.COMPADR_ASSIST_URL }}
      COMPADR_ASSIST_TOKEN: ${{ secrets.COMPADR_ASSIST_TOKEN }}
  - if: always()
    run: |
      if [ -f "$RUNNER_TEMP/compadr-comment.md" ]; then
        gh pr comment ${{ github.event.pull_request.number }} \
          --body-file "$RUNNER_TEMP/compadr-comment.md" --edit-last --create-if-none
      fi
    env:
      GH_TOKEN: ${{ github.token }}
```

With the hosted portal, the job needs no secret: it names the portal with `COMPADR_PORTAL` and takes the permission `id-token: write`, as [The command line in GitHub Actions](#the-command-line-in-github-actions) shows.

Each run of `--semantic` on a new diff is one operation of the AI option, counted in the AI credits of the organization. The workflow above asks the service at each push to the pull request. To ask once for each pull request, keep the deterministic check on every push and run the semantic step only when the pull request opens for review:

```yaml
on:
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review]
steps:
  - run: npm install --global @compadr/cli
  - run: compadr check . --base origin/${{ github.base_ref }} --format github
  - if: >-
      github.event.action == 'ready_for_review' ||
      (github.event.action == 'opened' && !github.event.pull_request.draft)
    run: >-
      compadr check . --base origin/${{ github.base_ref }} --format github
      --semantic --comment "$RUNNER_TEMP/compadr-comment.md"
    env:
      COMPADR_ASSIST_URL: ${{ vars.COMPADR_ASSIST_URL }}
      COMPADR_ASSIST_TOKEN: ${{ secrets.COMPADR_ASSIST_TOKEN }}
```

The steps that check out the repository, set up Node and post the comment stay as above. With this variant, a commit pushed after the pull request opened for review gets the deterministic check only. To ask the service about the last commit, pass the pull request back to draft, then to ready for review.

`--findings <file>` writes the findings as JSON, when the service answered. The JSON Schema is in [`packages/format/schema/semantic-findings.schema.json`](../packages/format/schema/semantic-findings.schema.json). The Drift page of the console shows them under the signals, as "Suggested by a model", with the quoted rule, the place in the change and the explanation. The console reads them on the optional route `GET /api/reports/:id/findings`. The development server reads `<id>.findings.json` next to the report `<id>.json`, and `compadr console` reads the files of `--findings-dir`, named after each repository. When the findings are for another commit than the report, the page says so.

```bash
npx compadr check . --base origin/main --semantic --findings reports/shop.findings.json
npx compadr console ../shop --findings-dir reports
```

A pull request from a fork gets no secret, so its check runs without the semantic part. `check_change_against_decisions` of the MCP server takes the same option: with `"semantic": true`, its answer holds what the service says, under the same settings.

## Update check

On a terminal, the command line checks once a day whether a newer version of `@compadr/cli` is published on npm. When one exists, it prints one line on the standard error after the command: `Compadr <latest> is available (installed: <current>)`, followed by the command that installs it.

The check sends one request, `GET https://registry.npmjs.org/@compadr%2fcli/latest`. The request carries no data of the repository, no path and no identifier. It runs while the command runs. After the command, the command line waits for the answer at most 1.5 seconds from its start, and the exit code stays that of the command. The answer and its time go to `update-check.json` in the cache folder (`$XDG_CACHE_HOME/compadr` or `~/.cache/compadr`). A day later, the next run asks again. When the registry does not answer, the command line keeps the last answer, prints nothing more, and also waits a day before the next request.

The check never runs in these cases:

- the `CI` variable is set to a value other than empty, `0` or `false`;
- the standard output or error is not a terminal;
- the arguments ask for a JSON output (`--json` or `--format json`);
- the command is `compadr mcp` or `compadr console`, which serve a protocol or a long-lived program, or `compadr portal`, which makes no request;
- `COMPADR_NO_UPDATE_CHECK=1` or `NO_UPDATE_NOTIFIER=1` is set.

`compadr update` asks the registry at once, whatever the time of the last answer and the environment. It prints the latest version and the commands that install it, for a project and for a global install. It installs nothing: the command line does not know whether it runs from a project, from a global install or from npx. It exits with 1 when the registry does not answer.

## Read-only guarantee

The engine never writes to the repository it analyses. It runs only the git subcommands listed in `packages/engine/src/git.ts` (`blame`, `diff`, `grep`, `log`, `ls-tree`, `merge-base`, `rev-parse`, `show`) and refuses the options that can write a file or start a program. `git diff` runs only with `--no-ext-diff` and `--no-textconv`.

The command line and the console server write the corrections in their own clones only: a temporary clone for a new branch, or the clone of the drafts under the cache folder. In the analysed repository it runs `git clone`, `git fetch`, `git rev-parse` and `git config --get`, which change nothing there.

A git command of Compadr receives only a list of variables of its process: the paths of its programs, its home and configuration folders, its locale, a proxy and the certificates of a private authority (`GIT_INHERITED_VARIABLES`). A git command that pushes a branch also receives the address of the SSH agent (`SSH_AUTH_SOCK`, `PUSH_INHERITED_VARIABLES`). The GitHub CLI (`gh`), which the command line runs for `--open-pr` and the console server runs to name the pull requests, receives the same list plus its token (`GH_TOKEN`, `GITHUB_TOKEN`, `GH_ENTERPRISE_TOKEN`, `GITHUB_ENTERPRISE_TOKEN`), its host (`GH_HOST`), its folders (`GH_CONFIG_DIR`, `XDG_DATA_HOME`, `XDG_STATE_HOME`, `XDG_CACHE_HOME`) and the D-Bus address that reaches the Linux keyring (`DBUS_SESSION_BUS_ADDRESS`) (`GH_INHERITED_VARIABLES`). The other variables of the process, such as the secrets of a server, stay out. `GH_REPO` stays out too, so gh reads the repository from its folder.
