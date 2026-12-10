<h1 align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="packages/tokens/assets/logo-dark.svg">
    <img alt="Compadr" src="packages/tokens/assets/logo-light.svg" width="320">
  </picture>
</h1>

<p align="center">Know what was decided, and whether the code still follows it.</p>

Compadr links each architecture decision record (ADR) to the code it governs, reports when the code moves away from it, and gives your coding agents the decisions in force before they write. The git repository stays the source of truth.

- **Drift you can trust.** Compadr dates each reference to the code. Only certain problems fail the check: a cited path that is gone, or a superseded decision that the code still cites.
- **A check on each pull request.** With `--base`, a pull request fails on what it adds, and not on the history it starts from.
- **A memory for your agents.** A local MCP server gives an agent the decisions that apply to a file, each with a one-sentence rule.
- **One page per feature.** The local console groups the decisions by feature and shows the rules in force after a chain of amendments. A person declares the features that Compadr proposes, or corrects them, in a local draft.
- **A start without records.** For a repository without a decision record, Compadr lists the documents that look like decisions and the code that cites them, proposes features from the packages and the zones of the code, and writes a first record in a local draft.

Compadr reads adr-tools, MADR and Log4brains records as they are, including the records named by their date.

## Install

```bash
npm install --save-dev @compadr/cli
npx compadr --help
```

The command line needs Node 24 and git.

## First steps

```bash
# Choose where to start, from the folder of the repository
npx compadr

# Open the local console on this repository
npx compadr console .

# List the documents that look like decisions
npx compadr inventory .

# Report what no longer holds
npx compadr drift . --out /tmp/drift.json

# Fail a pull request on the problems that it adds
npx compadr check . --base origin/main

# Give the decisions to Claude Code
claude mcp add compadr -- npx compadr mcp .
```

A command can name any folder inside the repository: Compadr then reads the whole repository.

The [documentation](https://compadr.io/docs/) covers the check in CI, the anchored references, the features, the MCP server and the console. The [reference](docs/reference.md) describes every command and file.

## Compadr never writes to your working copy

The engine only reads the repository that it analyses. A command that corrects a record works in a temporary clone, commits on a new branch and pushes it only when you ask for it.

In the free mode, Compadr runs entirely on your machine. Nothing leaves it until you connect the command line to a Pro portal with `compadr auth login`, and then only when you run a command that asks the portal for something. Connecting opens the link to the portal and sends nothing from your repositories.

Three exchanges stay outside this rule:

- When you push a draft, the command line pushes its branch to the git remote of the repository.
- The daily update check asks the npm registry for the latest version of `@compadr/cli` and sends no data of the repository. `COMPADR_NO_UPDATE_CHECK=1` turns it off, and it never runs in CI. The [reference](docs/reference.md#update-check) describes it.
- The AI option, set with `COMPADR_ASSIST_URL` and `COMPADR_ASSIST_TOKEN`, sends its requests to the service that these variables name, for example a self-hosted portal.

The [reference](docs/reference.md#hosted-portal) describes what each command sends to the portal.

## Local and hosted

| | Local console | Hosted portal |
|---|---|---|
| Start | `npx compadr console` | `npx compadr portal` |
| What it is | The local console runs on your machine and reads the repositories that you name. | The hosted portal is a paid hosted product. It shows the decisions of a team in the browser. |
| What it does | It computes the drift of each repository when a page asks for it. It lists the decisions, the drift signals, the links to repair, the files and the coverage of the code. It gathers the corrections of the pages in a local draft. It gives the command that publishes the draft as one pull request. It asks an AI service for a suggestion only when `COMPADR_ASSIST_URL` names one. | It shows the repositories of a team on one overview. It shares each draft with the team, which reviews the draft before its pull request. People sign in with GitHub, and each person has a role. Its GitHub App computes a new report at each push. It includes credits for the assist service. Readers open the decisions in the browser, without any install. |

`npx compadr portal --about` prints the same comparison in the terminal, and the console shows it on its page "Local and hosted". The [pricing page](https://compadr.io/pricing/) describes the hosted portal.

## Packages

| Package | Role | License |
|---|---|---|
| [`@compadr/format`](packages/format) | Decision record format: `compadr:` fields, supported ADR dialects, JSON schemas of the reports | Apache-2.0 |
| [`@compadr/engine`](packages/engine) | Deterministic, read-only drift engine | FSL-1.1-ALv2 |
| [`@compadr/cli`](packages/cli) | `compadr` command line | FSL-1.1-ALv2 |
| [`@compadr/mcp`](packages/mcp) | Local MCP server for coding agents | FSL-1.1-ALv2 |
| [`@compadr/assist`](packages/assist) | Client of the assist service of the AI option | FSL-1.1-ALv2 |
| [`@compadr/tokens`](packages/tokens) | Design tokens of the console: colors, fonts, radii, logo and favicon | FCL-1.0-ALv2 |
| [`@compadr/console`](packages/console) | Local web console of the drift reports | FCL-1.0-ALv2 |

npm publishes `@compadr/cli`, `@compadr/console` and `@compadr/format`. The command line and the console bundle the other packages.

The team portal and the hosted service are commercial products, and their code is not in this repository. The [pricing page](https://compadr.io/pricing/) describes them. `npx compadr portal` opens the page that finds the portal of your team, and `npx compadr portal --trial` opens the page that starts the trial of Pro. The command line sends nothing over the network for these commands.

## Licenses

The format is under the Apache License 2.0. The engine, the command line, the MCP server and the assist client are under the Functional Source License (FSL-1.1-ALv2). The console and its design tokens are under the Fair Core License (FCL-1.0-ALv2). Under the FSL and the FCL, each version becomes available under the Apache License 2.0 two years after its release.

[LICENSING.md](LICENSING.md) explains what each license allows. [TRADEMARK.md](TRADEMARK.md) covers the name and the logo.

## Contributing

Questions and bugs go to the [issues](https://github.com/DesignHorizonDev/compadr/issues). [CONTRIBUTING.md](CONTRIBUTING.md) describes how to build the repository and how to propose a change. [SECURITY.md](SECURITY.md) describes how to report a vulnerability.
