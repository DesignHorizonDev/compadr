# @compadr/cli

`compadr` keeps architecture decision records (ADRs) true to the code. It reads a git repository at one reference and never writes to it: the commands that change records write on a new branch of a temporary clone.

```bash
npm install --save-dev @compadr/cli
npx compadr --help
```

The [documentation](https://compadr.io/docs/) covers the check in CI, the anchored references, the features, the MCP server and the console. Questions and bugs go to the [issues](https://github.com/DesignHorizonDev/compadr/issues) or to contact@compadr.io.

| Command | Role |
|---|---|
| `compadr check <repository>` | Exits with 1 when the decisions have a certain problem. With `--base`, only the problems that the base does not have count. With `--diff`, only the problems of a change count. Notices on the rules of the decisions (`compadr.rule`, `compadr.yml`) and on the length of the records never fail it. |
| `compadr drift <repository>` | Writes the drift report of the repository as JSON. |
| `compadr decisions <repository> <file>` | Lists the decisions that apply to a file. |
| `compadr coverage <repository>` | Shows the zones of the code and how much the decisions in force reach them. |
| `compadr mcp <repository>` | Serves the decisions to coding agents over MCP (stdio). |
| `compadr index <repository>` | Writes the index of the decisions in force, on a new branch. |
| `compadr map <repository>` | Writes the memory card for coding agents, on a new branch. |
| `compadr agents <repository>` | Writes the excerpt for coding agents in `AGENTS.md`, on a new branch. |
| `compadr anchor <repository>` | Anchors references on symbols, on a new branch. |
| `compadr mark-checked <repository>` | Records that references were checked against the code, on a new branch. |
| `compadr features <repository>` | Plans the features, then writes them on a new branch. |
| `compadr draft <command> <repository>` | Lists, shows, publishes or discards the local drafts that the commands above fill with `--draft <name>`. |
| `compadr console <repository>...` | Runs `compadr-console`, from `@compadr/console`, when it is installed. |
| `compadr portal` | Prints the address of the hosted portal and opens it in the browser: the portal connected with `compadr auth login`, or the page that finds the portal of a team. With `--trial`, it opens the page that starts the trial of Pro. It sends nothing over the network. |
| `compadr auth login` | Connects the command line to a hosted portal: the command shows a code to confirm in the browser, then saves a token in `hosts.json`. It sends the short name of the machine. |
| `compadr auth status` | Asks the portal whether it accepts the token, and prints the portal, the login, the plan, the seat and the expiry. It sends the token. |
| `compadr auth logout` | Revokes the token with the portal, then removes it from `hosts.json`. It sends the token. |
| `compadr update` | Checks whether a newer version is published on npm, and prints the command that installs it. |

Only the `compadr auth` commands contact the hosted portal, and only when you run them. On a terminal and outside CI, the command line also checks once a day for a newer version on the npm registry. The request carries no data of the repository. `COMPADR_NO_UPDATE_CHECK=1` turns it off.

Each command explains its options with `--help`. The command line needs Node 24 and git.

## In GitHub Actions

```yaml
- uses: actions/checkout@<sha>
  with:
    fetch-depth: 0
- uses: actions/setup-node@<sha>
  with:
    node-version: 24
- run: npm install --global @compadr/cli
- run: compadr check . --base origin/${{ github.base_ref }} --format github
```

The workflow installs `@compadr/cli` before it runs `compadr`. The npm package `compadr` does not contain the command line: on a runner without `@compadr/cli`, `npx compadr` downloads that package, which prints where the command line is and exits with 1.

## License

The command line is under the Functional Source License, Version 1.1, ALv2 Future License (`LICENSE.md`). Each version becomes available under the Apache License 2.0 two years after its release. `THIRD_PARTY_NOTICES.md` gives the license of each package that the bundle includes.
