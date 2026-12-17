import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs'
import { homedir, hostname } from 'node:os'
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from 'node:path'
import type { Readable } from 'node:stream'
import { parseArgs } from 'node:util'
import {
  ASSIST_KINDS,
  AnchorEditError,
  decisionsForFile,
  FeatureGlossaryError,
  FrontmatterEditError,
  normalizeRepositoryPath,
  type DriftReport,
} from '@compadr/format'
import { formatCoverage } from './coverage-command.ts'
import { formatInventory } from './inventory-command.ts'
import {
  firstStepLine,
  nextStepLines,
  noDecisionLines,
  shellArgument,
} from './first-steps.ts'
import {
  buildInitCorrection,
  InitCommandError,
  initNextLines,
} from './init-command.ts'
import { formatFileDecisions } from './decisions-command.ts'
import { buildRulesCorrection, RulesCommandError } from './rules-command.ts'
import {
  buildProposeCorrection,
  ProposeCommandError,
} from './propose-command.ts'
import {
  buildAcceptRequest,
  buildCheckRequest,
  buildConsolidateRequest,
  buildDraftRequest,
  buildExtractRequests,
  buildPlainRequest,
  checkChange,
  checkNotices,
  checkReport,
  changeBetween,
  createDriftReport,
  createInventory,
  decisionLabels,
  nextStepList,
  AgentsExcerptError,
  generatedFilePaths,
  generatedFileProblems,
  newProblems,
  ExtractRefusedError,
  GitCommandFailedError,
  nextRecord,
  parseUnifiedDiff,
  readExtractSource,
  Repository,
  runGit,
  type LocateWasm,
} from '@compadr/engine'
import { ABOUT } from '@compadr/engine/about'
import { serveStdio } from '@compadr/mcp'
import {
  AssistServiceError,
  httpAssistClientFactory,
  httpAssistEstimatesFactory,
  runAssist,
  semanticCheck,
  semanticFindings,
  withoutExcluded,
  type AssistClientFactory,
  type AssistEstimateClientFactory,
  type SemanticCheck,
} from '@compadr/assist'
import packageJson from '../package.json' with { type: 'json' }
import { AnchorCommandError, buildCorrection } from './anchor-command.ts'
import {
  buildCheckedCorrection,
  CheckedCommandError,
} from './checked-command.ts'
import {
  agentsFile,
  buildAgentsCorrection,
  buildIndexCorrection,
  buildMapCorrection,
  GeneratedFileUpToDateError,
} from './generated-command.ts'
import {
  CHECK_FORMATS,
  changeProblems,
  formatSemanticCheck,
  semanticComment,
  formatChangeCheck,
  formatCheck,
  type CheckFormat,
} from './check-command.ts'
import {
  CONSOLE_PROGRAM,
  launchProgram,
  ProgramNotFoundError,
  type ProgramLauncher,
} from './console-command.ts'
import {
  buildFeatureCorrection,
  FeaturesCommandError,
  formatFeaturePlan,
  parseFeaturePlan,
} from './features-command.ts'
import { DraftError, DraftStore, type Draft } from './draft.ts'
import {
  askYes,
  beyondCredits,
  estimateLines,
  extractedParts,
  extractEstimate,
  sendExtractRequests,
} from './extract-command.ts'
import {
  aboutLines,
  canOpenBrowser,
  isOn,
  openUrl,
  PORTAL_HINT,
  PORTAL_URL,
  showsPortalHint,
  TRIAL_URL,
  type UrlOpener,
} from './portal-command.ts'
import { authLogin, authLogout, authStatus } from './auth-command.ts'
import {
  askChoice,
  commandOf,
  mcpGuideLines,
  menuChoices,
  staticMenuLines,
} from './start-menu.ts'
import {
  assistAccess,
  assistTargetOf,
  checkedRepository,
  type AssistAccess,
} from './assist-connection.ts'
import { creditsCommand, type UsageClientFactory } from './credits-command.ts'
import {
  checkedPortal,
  namedPortal,
  ConnectionError,
  isBrowsableAddress,
  selectedHost,
} from './connection.ts'
import {
  ServiceAnswerError,
  ServiceUnreachableError,
} from './hosted-service.ts'
import {
  hostEntryOf,
  HostsFileError,
  portalEntryOf,
  hostsFilePath,
  readHostsFile,
  selectPortal,
} from './hosts.ts'
import {
  checkNow,
  defaultCacheDir as updateCacheDir,
  fetchLatestVersion,
  type LatestVersionFetcher,
} from './update-check.ts'
import {
  discardDraft,
  DRAFT_SUBCOMMANDS,
  listDrafts,
  publishDraft,
  showDraft,
  type DraftSubcommand,
} from './draft-command.ts'
import {
  publish,
  PublishError,
  runCommand,
  type CommandRunner,
  type Correction,
} from './publish.ts'

export interface Output {
  out: (line: string) => void
  err: (line: string) => void
}

export interface MainOptions {
  /** Where the tree-sitter `.wasm` files are, when they are not installed. */
  locateWasm?: LocateWasm
  /** Runs git and gh for `compadr anchor`. Tests replace it. */
  run?: CommandRunner
  /** Starts the console program for `compadr console`. Tests replace it. */
  launch?: ProgramLauncher
  /** Reads the standard input for `compadr check --diff -`. Tests replace it. */
  readStdin?: () => Promise<string>
  /** Environment of `compadr assist` and `check --semantic`. Tests replace it. */
  env?: Record<string, string | undefined>
  /** Day of a validation, YYYY-MM-DD, for `compadr rules`. Tests replace it. */
  today?: () => string
  /** Builds the client of `compadr assist` and `check --semantic`. Tests give a fake client. */
  assistClient?: AssistClientFactory
  /** Builds the client of the estimates of `compadr assist extract`. Tests give a fake client. */
  estimateClient?: AssistEstimateClientFactory
  /** Builds the client of `compadr credits`. Tests give a fake client. */
  usageClient?: UsageClientFactory
  /** Opens an address in the browser for `compadr portal`. Tests replace it. */
  openUrl?: UrlOpener
  /** Whether the standard output and error are a terminal. Tests replace it. */
  interactive?: () => boolean
  /**
   * Standard input of the menu of `compadr` without a command, and of the
   * confirmation of `compadr assist extract`. Tests replace it.
   */
  stdin?: Readable & { isTTY?: boolean }
  /** Platform that decides how to open a browser. Tests replace it. */
  platform?: NodeJS.Platform
  /** Asks the npm registry for the latest version, for `compadr update`. Tests replace it. */
  fetchLatest?: LatestVersionFetcher
  /** Current time in milliseconds, for `compadr update` and `compadr auth`. Tests replace it. */
  now?: () => number
  /**
   * Sends the requests of `compadr auth` and of the OIDC exchange in GitHub
   * Actions. Tests give a fake service.
   */
  fetch?: typeof globalThis.fetch
  /** Path of hosts.json, for `compadr auth`, `portal` and the AI. Tests replace it. */
  hostsFile?: string
  /** Waits between two requests of `compadr auth login`. Tests replace it. */
  sleep?: (ms: number) => Promise<void>
  /** Short name of this machine, for `compadr auth login`. Tests replace it. */
  machine?: () => string
}

const USAGE = `Usage: compadr <command> [options]

Commands:
  next <repository>    Show the next steps of a repository
  init <repository>    Write the first decision record, on a new branch
  drift <repository>   Write the drift report of a repository as JSON
  check <repository>   Fail when the decisions have a certain problem
  index <repository>   Write the index of the decisions in force, on a new branch
  map <repository>     Write the memory card for coding agents, on a new branch
  agents <repository>  Write the excerpt for coding agents, on a new branch
  anchor <repository>  Anchor references on symbols, on a new branch
  mark-checked <repository>
                       Record that references were checked, on a new branch
  features <repository>
                       Plan the features, then write them on a new branch
  rules <repository>   Validate the rules in force that the assist service
                       consolidated for a feature
  draft <command> <repository> [name]
                       List, show, publish or discard the local drafts
  decisions <repository> <file>
                       List the decisions that apply to a file
  coverage <repository>
                       Show the zones of the code that the decisions reach
  inventory <repository>
                       List the documents outside the decision records, by
                       class, with their citations in the code
  mcp <repository>     Serve the decisions to coding agents over MCP (stdio)
  console <repository>...
                       Serve the console on the decisions of repositories
  assist <kind> <repository>
                       Ask an assist service for a suggestion, and check it
  credits              Show the AI credits of the month, or set their cap
  portal               Open the hosted portal of your team in the browser,
                       or show what it adds with --about
  auth <command>       Connect the command line to a hosted portal (login,
                       logout, status)
  update               Check whether a newer version is published on npm

Options:
  -h, --help     Show this help
  -v, --version  Show the version number`

const NEXT_USAGE = `Usage: compadr next <repository> [options]

Reads the repository at one git reference, without writing to it, and shows
what a person can do now: write a first record, accept a decision, fix the
broken signals, review the others, or read the coverage. The console shows
the same steps.

Options:
  --ref <ref>        Git reference to analyse (default: HEAD)
  --adr-dir <dir>    Folder of the decision records (default: decisions.dir
                     of compadr.yml, else the first usual folder that
                     holds a record, else docs/adr)
  --json             Write the steps as JSON, as the schema
                     @compadr/format/next-steps.schema.json describes them
  -h, --help         Show this help`

const INIT_USAGE = `Usage: compadr init <repository> [options]

Writes the first decision record of a repository whose folder holds none.
By default the record is a template with the status proposed, which cites the
largest folder of code that no decision reaches: a person fills it in, then
accepts the decision. With --classic, the record is the first record of
adr-tools, which accepts to keep decision records. The change is committed on
a new branch of a temporary clone: the working copy of the repository is
never written. Without --push or --draft, the command shows the change and
keeps nothing.

Options:
  --classic          Write the first record of adr-tools instead of the
                     template
  --ref <ref>        Git reference to start from (default: HEAD)
  --adr-dir <dir>    Folder of the decision records (default: decisions.dir
                     of compadr.yml, else the first usual folder that
                     holds a record, else docs/adr)
  --branch <name>    Name of the new branch
  --title <text>     Commit message and pull request title
  --body <text>      Rest of the commit message and pull request body
  --draft <name>     Add the change to a local draft instead of a new
                     branch: see compadr draft
  --cache-dir <dir>  Folder of the drafts (default: $XDG_CACHE_HOME/compadr
                     or ~/.cache/compadr)
  --push             Push the branch to the origin remote
  --open-pr          Push the branch and open a pull request with gh
  --base <branch>    Branch the pull request targets (default: from --ref)
  --github <o/name>  GitHub repository, when origin does not name one
  -h, --help         Show this help`

const DRIFT_USAGE = `Usage: compadr drift <repository> [options]

Reads the repository at one git reference, without writing to it, and writes
its drift report as JSON. When the folder holds no decision record, the
report is written all the same, and the command says how to write a first
one.

Options:
  --ref <ref>        Git reference to analyse (default: HEAD)
  --adr-dir <dir>    Folder of the decision records (default: decisions.dir
                     of compadr.yml, else the first usual folder that
                     holds a record, else docs/adr)
  --name <name>      Name shown in the report (default: folder name)
  --out <file>       File to write, outside the repository (default: stdout)
  --draft <name>     Analyse the tip of a local draft instead of --ref
  --cache-dir <dir>  Folder of the drafts (default: $XDG_CACHE_HOME/compadr
                     or ~/.cache/compadr)
  -h, --help         Show this help`

const DRAFT_USAGE = `Usage: compadr draft <command> <repository> [name] [options]

A draft gathers corrections of the decision records before a single pull
request. Each correction command adds a commit to it with --draft <name>:
init, index, agents, anchor, mark-checked and features --plan. The first one
creates the draft at --ref; the next ones read the records at the tip of the
draft, so that each correction sees the previous ones. The draft is a branch
of a clone that Compadr keeps in its cache folder: the analysed repository
is never written.

Commands:
  list <repository>          List the drafts of the repository
  show <repository> <name>   Show the commits of a draft, its changed files,
                             and the drift signals it resolves or adds
  publish <repository> <name>
                             Push the draft to the origin remote, and open
                             a pull request with --open-pr
  discard <repository> <name>
                             Delete the draft

Options:
  --cache-dir <dir>  Folder of the drafts (default: $XDG_CACHE_HOME/compadr
                     or ~/.cache/compadr)
  --adr-dir <dir>    Folder of the decision records, for show
                     (default: decisions.dir of compadr.yml, else the first
                     usual folder that holds a record, else docs/adr)
  --branch <name>    Branch to push, for publish (default: compadr/<name>)
  --title <text>     Pull request title, for publish (default: the subject of
                     a single commit, or a count of the corrections)
  --body <text>      Pull request body, for publish
  --open-pr          Open a pull request with gh after the push
  --base <branch>    Branch the pull request targets (default: the branch of
                     the --ref that created the draft)
  --github <o/name>  GitHub repository, when origin does not name one
  -h, --help         Show this help

Example:
  compadr mark-checked . --reference 0023:src/pool.ts:1 --draft review
  compadr index . --draft review
  compadr draft show . review
  compadr draft publish . review --open-pr`

const CHECK_USAGE = `Usage: compadr check <repository> [options]

Reads the repository at one git reference, without writing to it, and exits
with code 1 when its decisions have a certain problem: a broken drift signal
(a cited path or symbol that no longer exists, a superseded or unknown
decision cited by the code, a status that differs from the index), a status
that Compadr cannot read, a superseded decision that names no valid
successor, or, when the repository declares features, a decision that
belongs to none. Probable drift never fails the check.

The rule policy of compadr.yml, in the folder of the records, decides how
the rule of a decision (compadr.rule) counts. With "preferred", the default,
a decision in force without a rule that stands alone gets a notice, which
does not fail the check. With "required", a decision in force without
compadr.rule fails it. With "derived", nothing is said. A compadr.yml that
cannot be read fails the check.

With --base, only the problems that the base reference does not have count:
a pull request fails on what it adds, not on the history it starts from.

With --diff, the command checks a change before it is committed: a unified
diff against --ref, read from a file or from the standard input (-). It fails
when the change removes or moves a path that a decision cites, or cites a
superseded or unknown decision. Cited lines that the change modifies are
only to review. The problems that the repository already has do not count.

With --semantic, the command also asks the assist service whether the change
(--diff, or the commits since --base) breaks a decision in force. It sends
nothing unless assist.semantic is true in compadr.yml, and never the paths
of assist.exclude. The service and its token come from $COMPADR_ASSIST_URL
with $COMPADR_ASSIST_TOKEN, then $COMPADR_TOKEN, then the OIDC token of
GitHub Actions for the portal of --portal or $COMPADR_PORTAL, then the
portal that \`compadr auth login\` connected (see compadr auth --help).
Through the hosted service, the request also names the repository as
owner/name, from --repository or the origin remote. Each finding is a notice that cites the
rule: it never fails the check, and the exit code stays that of the
deterministic check, also when the service refuses the request. With
--comment, the command also writes the findings as the Markdown of a pull
request comment, when something was sent or the service refused it. With
--findings, it writes them as JSON for the console, when the service
answered: name the file <report>.findings.json next to the reports.

Options:
  --ref <ref>        Git reference to check (default: HEAD)
  --base <ref>       Git reference whose problems do not count
  --diff <file>      Unified diff against --ref to check, or - for the
                     standard input
  --semantic         Also ask the assist service, when compadr.yml allows it
  --comment <file>   With --semantic: write the pull request comment there,
                     outside the repository
  --findings <file>  With --semantic: write the findings as JSON there, for
                     the console, outside the repository
  --portal <slug>    With --semantic: portal to use instead of the default one
                     (default: $COMPADR_PORTAL)
  --repository <owner/name>
                     With --semantic: repository that the hosted service
                     reads (default: from the origin remote on github.com)
  --adr-dir <dir>    Folder of the decision records (default: decisions.dir
                     of compadr.yml, else the first usual folder that
                     holds a record, else docs/adr)
  --format <format>  text, or github for annotations in GitHub Actions
                     (default: text)
  -h, --help         Show this help

Example, as a step of a GitHub Actions job (fetch-depth: 0):
  npx compadr check . --base origin/\${{ github.base_ref }} --format github

Example, on the changes of the working tree:
  git diff HEAD | npx compadr check . --diff -

Example, with the semantic check in a pull request:
  npx compadr check . --base origin/\${{ github.base_ref }} --format github \\
    --semantic --comment "$RUNNER_TEMP/compadr-comment.md"

In GitHub Actions, a job with the permission id-token: write and
COMPADR_PORTAL set needs no secret: the command exchanges the OIDC token of
the job for a short token of the portal. Without the permission, or in a
pull request from a fork, the semantic check is skipped and says why.`

const INDEX_USAGE = `Usage: compadr index <repository> [options]

Writes INDEX.md in the folder of the decision records: the decisions in
force, by feature, in the language of the records. The change is committed on
a new branch of a temporary clone: the working copy of the repository is
never written. Without --push, the command shows the change and keeps
nothing. compadr check fails when the index no longer matches the records.

Options:
  --ref <ref>        Git reference to start from (default: HEAD)
  --adr-dir <dir>    Folder of the decision records (default: decisions.dir
                     of compadr.yml, else the first usual folder that
                     holds a record, else docs/adr)
  --branch <name>    Name of the new branch
  --title <text>     Commit message and pull request title
  --body <text>      Rest of the commit message and pull request body
  --draft <name>     Add the change to a local draft instead of a new
                     branch: see compadr draft
  --cache-dir <dir>  Folder of the drafts (default: $XDG_CACHE_HOME/compadr
                     or ~/.cache/compadr)
  --push             Push the branch to the origin remote
  --open-pr          Push the branch and open a pull request with gh
  --base <branch>    Branch the pull request targets (default: from --ref)
  --github <o/name>  GitHub repository, when origin does not name one
  -h, --help         Show this help`

const MAP_USAGE = `Usage: compadr map <repository> [options]

Writes MAP.md in the folder of the decision records: the memory card that a
coding agent reads once per session. It gives the features with the rule of
their main decision, the zones of the code with three linked files or more
and their decisions, and the other decisions in force, in the language of the
records. The change is committed on a new branch of a temporary clone: the
working copy of the repository is never written. Without --push, the command
shows the change and keeps nothing. compadr check fails when the card no
longer matches the records and the code.

Options:
  --ref <ref>        Git reference to start from (default: HEAD)
  --adr-dir <dir>    Folder of the decision records (default: decisions.dir
                     of compadr.yml, else the first usual folder that
                     holds a record, else docs/adr)
  --branch <name>    Name of the new branch
  --title <text>     Commit message and pull request title
  --body <text>      Rest of the commit message and pull request body
  --draft <name>     Add the change to a local draft instead of a new
                     branch: see compadr draft
  --cache-dir <dir>  Folder of the drafts (default: $XDG_CACHE_HOME/compadr
                     or ~/.cache/compadr)
  --push             Push the branch to the origin remote
  --open-pr          Push the branch and open a pull request with gh
  --base <branch>    Branch the pull request targets (default: from --ref)
  --github <o/name>  GitHub repository, when origin does not name one
  -h, --help         Show this help`

const AGENTS_USAGE = `Usage: compadr agents <repository> [options]

Writes the Compadr excerpt in the instructions of coding agents: where the
decisions are, how to read those of a file, and the features with their main
decision. The excerpt sits between two markers and replaces the previous one.
The change is committed on a new branch of a temporary clone. Without --push,
the command shows the change and keeps nothing. compadr check fails when the
excerpt no longer matches the records.

Options:
  --file <path>      File that receives the excerpt (default: AGENTS.md, or
                     CLAUDE.md when only that one exists)
  --ref <ref>        Git reference to start from (default: HEAD)
  --adr-dir <dir>    Folder of the decision records (default: decisions.dir
                     of compadr.yml, else the first usual folder that
                     holds a record, else docs/adr)
  --branch <name>    Name of the new branch
  --title <text>     Commit message and pull request title
  --body <text>      Rest of the commit message and pull request body
  --draft <name>     Add the change to a local draft instead of a new
                     branch: see compadr draft
  --cache-dir <dir>  Folder of the drafts (default: $XDG_CACHE_HOME/compadr
                     or ~/.cache/compadr)
  --push             Push the branch to the origin remote
  --open-pr          Push the branch and open a pull request with gh
  --base <branch>    Branch the pull request targets (default: from --ref)
  --github <o/name>  GitHub repository, when origin does not name one
  -h, --help         Show this help`

const ANCHOR_USAGE = `Usage: compadr anchor <repository> --reference <id> [options]

Replaces references that cite line numbers by the anchors that the drift
report proposes (path#Symbol), and records their fingerprints. The change is
committed on a new branch of a temporary clone: the working copy of the
repository is never written. Without --push, the command shows the change
and keeps nothing.

Options:
  --reference <id>   Reference to anchor, as in the report (repeatable)
  --ref <ref>        Git reference to start from (default: HEAD)
  --adr-dir <dir>    Folder of the decision records (default: decisions.dir
                     of compadr.yml, else the first usual folder that
                     holds a record, else docs/adr)
  --with-lines       Also track the cited lines, when they were found
  --branch <name>    Name of the new branch
  --title <text>     Commit message and pull request title
  --body <text>      Rest of the commit message and pull request body
  --draft <name>     Add the change to a local draft instead of a new
                     branch: see compadr draft
  --cache-dir <dir>  Folder of the drafts (default: $XDG_CACHE_HOME/compadr
                     or ~/.cache/compadr)
  --push             Push the branch to the origin remote
  --open-pr          Push the branch and open a pull request with gh
  --base <branch>    Branch the pull request targets (default: from --ref)
  --github <o/name>  GitHub repository, when origin does not name one
  -h, --help         Show this help`

const MARK_CHECKED_USAGE = `Usage: compadr mark-checked <repository> --reference <id> [options]

Records that a person checked references of the decision records against the
code at --ref. Each record receives, in compadr.checked, the date of that
commit for each reference, and the name of the person who checked: the drift
signals of the reference start from that date, until the code changes again.
The change is committed on a new branch of a
temporary clone: the working copy of the repository is never written.
Without --push, the command shows the change and keeps nothing.

Options:
  --reference <id>   Reference checked, as in the report (repeatable)
  --by <name>        Person who checked (default: git config user.name)
  --ref <ref>        Git reference that was checked (default: HEAD)
  --adr-dir <dir>    Folder of the decision records (default: decisions.dir
                     of compadr.yml, else the first usual folder that
                     holds a record, else docs/adr)
  --branch <name>    Name of the new branch
  --title <text>     Commit message and pull request title
  --body <text>      Rest of the commit message and pull request body
  --draft <name>     Add the change to a local draft instead of a new
                     branch: see compadr draft
  --cache-dir <dir>  Folder of the drafts (default: $XDG_CACHE_HOME/compadr
                     or ~/.cache/compadr)
  --push             Push the branch to the origin remote
  --open-pr          Push the branch and open a pull request with gh
  --base <branch>    Branch the pull request targets (default: from --ref)
  --github <o/name>  GitHub repository, when origin does not name one
  -h, --help         Show this help`

const FEATURES_USAGE = `Usage: compadr features <repository> [options]

Without --plan, writes the features of the repository as a YAML plan: the
features it declares, or a grouping that Compadr proposes. Edit the plan,
then pass it with --plan: each record of a feature receives compadr.feature
and compadr.parent, and features.yml in the ADR folder receives the labels.
The change is committed on a new branch of a temporary clone: the working
copy of the repository is never written. Without --push, the command shows
the change and keeps nothing.

Options:
  --ref <ref>        Git reference to start from (default: HEAD)
  --adr-dir <dir>    Folder of the decision records (default: decisions.dir
                     of compadr.yml, else the first usual folder that
                     holds a record, else docs/adr)
  --out <file>       File for the plan, outside the repository (default: stdout)
  --plan <file>      Plan to write on a new branch
  --branch <name>    Name of the new branch
  --title <text>     Commit message and pull request title
  --body <text>      Rest of the commit message and pull request body
  --draft <name>     Add the change to a local draft instead of a new
                     branch: see compadr draft
  --cache-dir <dir>  Folder of the drafts (default: $XDG_CACHE_HOME/compadr
                     or ~/.cache/compadr)
  --push             Push the branch to the origin remote
  --open-pr          Push the branch and open a pull request with gh
  --base <branch>    Branch the pull request targets (default: from --ref)
  --github <o/name>  GitHub repository, when origin does not name one
  -h, --help         Show this help`

const RULES_USAGE = `Usage: compadr rules <repository> --feature <id> --suggestion <file> [options]

Validates the rules in force of a feature. The rules come from the
suggestion that compadr assist consolidate wrote for its main decision.
A request names its commit, so the suggestion must come from the same
reference. The suggestion passes the guard again. The rules then go into
features.yml, under the feature, with the fingerprint of each record of
the chain. compadr check gives a notice when one of these records changes.
The change is committed on a new branch of a temporary clone, or added to
a local draft. Without --push or --draft, the command shows the change and
keeps nothing.

Options:
  --feature <id>     Feature whose rules to validate
  --suggestion <file>
                     Output of compadr assist consolidate --decision <main>
  --ref <ref>        Git reference to start from (default: HEAD)
  --adr-dir <dir>    Folder of the decision records (default: decisions.dir
                     of compadr.yml, else the first usual folder that
                     holds a record, else docs/adr)
  --branch <name>    Name of the new branch
  --title <text>     Commit message and pull request title
  --body <text>      Rest of the commit message and pull request body
  --draft <name>     Add the change to a local draft instead of a new
                     branch: see compadr draft
  --cache-dir <dir>  Folder of the drafts (default: $XDG_CACHE_HOME/compadr
                     or ~/.cache/compadr)
  --push             Push the branch to the origin remote
  --open-pr          Push the branch and open a pull request with gh
  --base <branch>    Branch the pull request targets (default: from --ref)
  --github <o/name>  GitHub repository, when origin does not name one
  -h, --help         Show this help

Example:
  compadr assist consolidate . --decision 34 --out /tmp/rules.json
  compadr rules . --feature atelier --suggestion /tmp/rules.json --draft console`

const DECISIONS_USAGE = `Usage: compadr decisions <repository> <file> [options]

Lists the decisions that apply to a file: those whose record cites the file
or one of its folders, and those that the file cites. A superseded decision
leads to the decisions that replace it. The file is a path in the
repository, or an absolute path inside its working copy.

Options:
  --ref <ref>        Git reference to analyse (default: HEAD)
  --adr-dir <dir>    Folder of the decision records (default: decisions.dir
                     of compadr.yml, else the first usual folder that
                     holds a record, else docs/adr)
  --json             Write the answer as JSON
  -h, --help         Show this help`

const MCP_USAGE = `Usage: compadr mcp <repository> [options]

Serves the decisions of a repository to coding agents, as a local MCP server
on the standard input and output. The tools are decisions_for_file,
check_change_against_decisions, get_decision, search_decisions and
propose_decision. The server only reads:
propose_decision returns a record that the agent writes in its own branch.
The drift report is computed when the server starts, then again only when
the commit of --ref changes. The reports of the last commits stay on disk, so
that a new server answers at once on a commit already analysed.

The semantic option of check_change_against_decisions and the assist option
of propose_decision send the change to the assist service, when compadr.yml
allows it. The service and its token come from $COMPADR_ASSIST_URL with
$COMPADR_ASSIST_TOKEN, then $COMPADR_TOKEN, then the OIDC token of GitHub
Actions for the portal of --portal or $COMPADR_PORTAL, then the portal that
\`compadr auth login\` connected. Through the hosted service, the request
also names the repository as owner/name.

Options:
  --ref <ref>        Git reference to follow (default: HEAD)
  --adr-dir <dir>    Folder of the decision records (default: decisions.dir
                     of compadr.yml, else the first usual folder that
                     holds a record, else docs/adr)
  --cache-dir <dir>  Folder of the reports on disk, outside the repository
                     (default: $XDG_CACHE_HOME/compadr or ~/.cache/compadr)
  --no-cache         Keep the reports in memory only
  --portal <slug>    Portal of the assist requests, instead of the default
                     one (default: $COMPADR_PORTAL)
  --repository <owner/name>
                     Repository that the hosted service reads (default:
                     from the origin remote on github.com)
  -h, --help         Show this help

Example, for Claude Code:
  claude mcp add compadr -- compadr mcp /path/to/repository`

const COVERAGE_USAGE = `Usage: compadr coverage <repository> [options]

Shows the zones of the code and how much the decisions in force reach them.
A zone is a folder of code files. A file is linked when the record of a
decision in force cites it, or when it cites the decision. A folder cited by a
record marks its zone without linking its files. Each zone is "strong" (half
of its files linked or more, one of them both ways), "partial" (15 % or
more), "thin", "folder-only" (only a cited folder) or "none". A zone without
decision is information, not a problem: the command always exits with 0.

Options:
  --ref <ref>        Git reference to analyse (default: HEAD)
  --adr-dir <dir>    Folder of the decision records (default: decisions.dir
                     of compadr.yml, else the first usual folder that
                     holds a record, else docs/adr)
  --json             Write the zones as JSON
  -h, --help         Show this help`

const INVENTORY_USAGE = `Usage: compadr inventory <repository> [options]

Lists the documents of a repository outside its decision records, without
AI and without writing to the repository. Each document gets one class:
"probable decision", "draft", "guide" or "working rules". The command reads
the status written in the head of each document, and counts the citations of
each document in the code: by a short name of its title, its file name, its
path or a rule that it defines. A citation is broken when its path names no
file, or when its section names no numbered heading of the document. The
command always exits with 0.

Options:
  --ref <ref>        Git reference to analyse (default: HEAD)
  --adr-dir <dir>    Folder of the decision records (default: decisions.dir
                     of compadr.yml, else the first usual folder that
                     holds a record, else docs/adr)
  --all              List the guides and the working rules too
  --json             Write the inventory as JSON, as the schema
                     @compadr/format/inventory.schema.json describes it
  -h, --help         Show this help`

const ASSIST_USAGE = `Usage: compadr assist <kind> <repository> [options]
       compadr assist extract <repository> <document> --draft <name> [options]

Kinds:
  check        Whether a change breaks a decision in force
  consolidate  The rules in force along the amendments of a decision
  plain        A decision in plain language
  draft        A draft record for a change
  accept       Whether to accept a proposed decision that the code cites
  extract      The decisions that a document of the inventory holds

Builds the request from the drift report, without any model. With --request,
writes it and sends nothing. Otherwise, sends it to the assist service, checks
the suggestion with the guard, and writes what the guard accepts, with the
problems it found. A suggestion is never a decision: a person reviews it.

With --draft, draft writes the suggested record into a local draft instead,
with the status proposed: review it with compadr draft show, then publish it
with compadr draft publish. When the change only applies a decision in force,
the command says so and writes nothing.

extract reads a document that compadr inventory lists, by its path in the
repository, and sends it in one or several requests. It first shows the
number of requests, their estimated cost, their cost at most when the service
gives it, and the credits left, then waits for a confirmation. It sends
nothing when the cost at most exceeds the credits left. The requests leave one after
the other. After each answer, the records of the decisions that the guard
accepts go into the draft of --draft, with the status proposed. When a
request fails, the draft keeps the records of the earlier requests, and the
command gives the --from that sends the remaining requests.

Options:
  --ref <ref>          Git reference to analyse (default: HEAD)
  --adr-dir <dir>      Folder of the decision records (default: decisions.dir
                       of compadr.yml, else the first usual folder that
                       holds a record, else docs/adr)
  --diff <file>        check, draft: unified diff against --ref, or - for the
                       standard input
  --base <ref>         check, draft: the change from where --ref leaves <ref>
                       to --ref, as a pull request shows it
  --decision <number>  consolidate, plain, accept: number of the decision
  --draft <name>       draft: add the record to this local draft, created at
                       --ref when it does not exist (see compadr draft)
  --cache-dir <dir>    Folder of the drafts (default: $XDG_CACHE_HOME/compadr
                       or ~/.cache/compadr)
  --request            Write the request as JSON and send nothing; extract
                       writes the list of its requests
  --yes                extract: send the requests without a confirmation
  --from <n>           extract: start at the request of rank n, after a
                       request that failed
  --url <url>          Address of the assist service, with the token of
                       $COMPADR_ASSIST_TOKEN (default: the order below)
  --portal <slug>      Portal to use instead of the default one (default:
                       $COMPADR_PORTAL)
  --repository <owner/name>
                       Repository that the hosted service reads (default:
                       from the origin remote on github.com)
  --out <file>         File to write, outside the repository (default: stdout,
                       or nothing with --draft)
  -h, --help           Show this help

Without --url, the service and its token come from $COMPADR_ASSIST_URL with
$COMPADR_ASSIST_TOKEN, then $COMPADR_TOKEN, then the OIDC token of GitHub
Actions for the portal of --portal or $COMPADR_PORTAL, then the portal that
\`compadr auth login\` connected. Through the hosted service, the request also
names the repository as owner/name. Without any service, the command says
that nothing was sent and exits with 0.

Examples:
  compadr assist draft . --base main --draft review
  compadr assist check . --base main --out /tmp/findings.json
  compadr assist extract . docs/design/sync.md --draft sync`

const PORTAL_USAGE = `Usage: compadr portal [options]

Opens the hosted portal of your team, and prints its address. When
\`compadr auth login\` connected this machine to a portal, the command opens
that portal (the default one, or the one named by --portal). Otherwise it
opens the page of the hosted service that finds the portal of your team,
with a sign-in through GitHub. Without an interactive terminal or a
browser, the command only prints the address.

The command line sends nothing over the network for this command: it reads
the address in hosts.json, then asks the operating system to open it.

Options:
  --portal <slug>  Open this connected portal instead of the default one
                   (default: $COMPADR_PORTAL)
  --trial          Open the page that starts the 30-day trial of Pro instead
  --about          Print what the local console does and what the hosted
                   portal adds, without opening the browser
  -h, --help       Show this help`

const AUTH_USAGE = `Usage: compadr auth <command> [options]

Connects the command line to a hosted portal. These are the only commands
that contact the portal for the connection, and only when you run them.

Commands:
  login    Confirm a code in the browser, then save a token for the portal
  logout   Revoke the token with the service, then remove it from this machine
  status   Ask the service whether it accepts the token, and show the portal,
           the login, the plan, the seat and the expiry

Options:
  --portal <slug>  Portal to use instead of the default one (default:
                   $COMPADR_PORTAL)
  --host <url>     Address of the service (default: $COMPADR_HOST or
                   https://app.compadr.io)
  --json           status: write the result as JSON
  -h, --help       Show this help

What each command sends:
  login    the short name of this machine, then the code of the device
  status   the token, in the Authorization header; with GitHub Actions
           OIDC, first the OIDC token of the job and the name of the portal
  logout   the token, in the Authorization header

The token is saved in $XDG_CONFIG_HOME/compadr/hosts.json
(~/.config/compadr/hosts.json, %APPDATA%\\compadr\\hosts.json on Windows), with
mode 600. The address and the token are read in this order:
COMPADR_ASSIST_URL with COMPADR_ASSIST_TOKEN (for the assist requests),
then COMPADR_TOKEN with COMPADR_HOST or https://app.compadr.io, then the
OIDC token of GitHub Actions, then hosts.json. \`compadr auth status\` names
the source it uses.

In GitHub Actions, when --portal or COMPADR_PORTAL names a portal and the job
has the permission id-token: write, the commands ask GitHub for an OIDC
token whose audience is the host, and exchange it with the service for a
short token of that portal and of the repository of the workflow. The short
token stays in memory for the command: it is never saved or printed.
status then makes the exchange and shows the portal, the repository and the
expiry. Without a named portal, the command line never asks for the OIDC
token.

status exits with 0 when the service accepts the token, and with 1
otherwise, offline included.`

const CREDITS_USAGE = `Usage: compadr credits [cap <n|none>] [options]

Shows the AI credits of the month: the credits used, the included volume,
the prepaid packs, the cap and what is left. With cap, sets the cap of the
month to <n> credits, or removes the cap that an administrator set with
none. The command sends the token only, and no data of a repository.

The service and its token come from $COMPADR_ASSIST_URL with
$COMPADR_ASSIST_TOKEN, then $COMPADR_TOKEN, then the OIDC token of GitHub
Actions for the portal of --portal or $COMPADR_PORTAL, then the portal that
\`compadr auth login\` connected. Through the hosted service, only the
administrators of the portal read and set the credits of the portal: the
other members see the credits left with \`compadr auth status\`. A token of
a CI, OIDC included, is not an administrator: the service refuses it.

Options:
  --portal <slug>  Portal to use instead of the default one (default:
                   $COMPADR_PORTAL)
  --json           Write the answer of the service as JSON
  -h, --help       Show this help

The command exits with 0 when the service answers, and with 1 otherwise.`

const UPDATE_USAGE = `Usage: compadr update [options]

Asks the npm registry now for the latest version of @compadr/cli, and prints
the command that installs it when it is newer. The command installs nothing.

Outside CI and on a terminal, the other commands also check once a day and
print one line when a newer version exists. COMPADR_NO_UPDATE_CHECK=1 or
NO_UPDATE_NOTIFIER=1 turns off that daily check. The request is a GET of
https://registry.npmjs.org/@compadr%2fcli/latest and carries no data of the repository.

Options:
  -h, --help  Show this help`

const USAGES: Record<string, string> = {
  next: NEXT_USAGE,
  init: INIT_USAGE,
  credits: CREDITS_USAGE,
  portal: PORTAL_USAGE,
  auth: AUTH_USAGE,
  update: UPDATE_USAGE,
  assist: ASSIST_USAGE,
  coverage: COVERAGE_USAGE,
  inventory: INVENTORY_USAGE,
  mcp: MCP_USAGE,
  decisions: DECISIONS_USAGE,
  drift: DRIFT_USAGE,
  check: CHECK_USAGE,
  index: INDEX_USAGE,
  map: MAP_USAGE,
  agents: AGENTS_USAGE,
  anchor: ANCHOR_USAGE,
  'mark-checked': MARK_CHECKED_USAGE,
  features: FEATURES_USAGE,
  rules: RULES_USAGE,
  draft: DRAFT_USAGE,
}

class UsageError extends Error {}

/** Real path of the folder that will hold `file`, or of its nearest parent. */
function realFolder(file: string): string {
  let folder = dirname(resolve(file))
  while (!existsSync(folder)) folder = dirname(folder)
  return realpathSync(folder)
}

function isSymbolicLink(file: string): boolean {
  try {
    return lstatSync(file).isSymbolicLink()
  } catch {
    return false
  }
}

function isInside(folder: string, root: string): boolean {
  const path = relative(root, folder)
  return (
    path === '' ||
    (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path))
  )
}

/**
 * The engine never writes to the repository it analyses, and neither does
 * the command line. A link would let the write land anywhere, even when it is
 * broken, so --out cannot be one.
 */
async function checkOutFile(repository: string, out: string): Promise<void> {
  if (isSymbolicLink(out)) {
    throw new UsageError(`--out ${out} is a symbolic link`)
  }
  const root = (
    await runGit(repository, 'rev-parse', ['--show-toplevel'])
  ).trim()
  if (isInside(realFolder(out), realpathSync(root))) {
    throw new UsageError(`--out ${out} is inside the analysed repository`)
  }
}

/**
 * The name of the repository that holds `path`: the last folder of its top
 * level, as the engine names it. A path in a subfolder then gives the name of
 * the repository, not the name of the subfolder.
 */
async function repositoryName(path: string): Promise<string> {
  const bare =
    (await runGit(path, 'rev-parse', ['--is-bare-repository'])).trim() ===
    'true'
  if (bare) return basename(path)
  return basename((await runGit(path, 'rev-parse', ['--show-toplevel'])).trim())
}

async function drift(
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      ref: { type: 'string' },
      'adr-dir': { type: 'string' },
      name: { type: 'string' },
      out: { type: 'string' },
      draft: { type: 'string' },
      'cache-dir': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    output.out(DRIFT_USAGE)
    return 0
  }
  if (positionals.length !== 1) {
    throw new UsageError('drift needs exactly one repository')
  }
  const repository = resolve(positionals[0]!)
  if (values.out !== undefined) await checkOutFile(repository, values.out)
  let read = { repository, ref: values.ref }
  if (values.draft !== undefined) {
    if (values.ref !== undefined) {
      throw new UsageError('--draft analyses the tip of the draft: drop --ref')
    }
    const store = await draftStore(repository, values['cache-dir'], options)
    const draft = await store.get(values.draft)
    if (draft === null) throw new DraftError(`no draft ${values.draft}`)
    read = { repository: store.clone, ref: draft.branch }
  }
  const report = await createDriftReport(read.repository, {
    ref: read.ref,
    adrDir: values['adr-dir'],
    name:
      values.name ??
      (values.draft === undefined
        ? undefined
        : await repositoryName(repository)),
    generatorVersion: packageJson.version,
    locateWasm: options.locateWasm,
  })
  if (report.decisions.length === 0) {
    output.err(
      `compadr drift: no decision record in ${report.repository.adrDir} at ${report.repository.ref}`
    )
    for (const line of noDecisionLines(report, positionals[0]!)) {
      output.err(line)
    }
  }
  const json = `${JSON.stringify(report, null, 2)}\n`
  if (values.out === undefined) {
    output.out(json.trimEnd())
    return 0
  }
  try {
    writeFileSync(values.out, json)
  } catch (error) {
    output.err(
      `compadr drift: cannot write ${values.out}: ${(error as Error).message}`
    )
    return 1
  }
  const broken = report.signals.filter(s => s.level === 'broken').length
  output.err(
    `✔ ${values.out}: ${report.decisions.length} decisions, ${report.signals.length} signals (${broken} broken), commit ${report.repository.commit.slice(0, 8)}`
  )
  return 0
}

async function check(
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      ref: { type: 'string' },
      base: { type: 'string' },
      diff: { type: 'string' },
      semantic: { type: 'boolean' },
      comment: { type: 'string' },
      findings: { type: 'string' },
      portal: { type: 'string' },
      repository: { type: 'string' },
      'adr-dir': { type: 'string' },
      format: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    output.out(CHECK_USAGE)
    return 0
  }
  for (const option of [
    'comment',
    'findings',
    'portal',
    'repository',
  ] as const) {
    if (values[option] !== undefined && !values.semantic) {
      throw new UsageError(`--${option} needs --semantic`)
    }
  }
  if (
    values.semantic &&
    values.diff === undefined &&
    values.base === undefined
  ) {
    throw new UsageError('--semantic needs the change: --diff or --base')
  }
  if (positionals.length !== 1) {
    throw new UsageError('check needs exactly one repository')
  }
  if (values.diff !== undefined && values.base !== undefined) {
    throw new UsageError('--diff and --base cannot be used together')
  }
  const format = values.format ?? 'text'
  if (!(CHECK_FORMATS as readonly string[]).includes(format)) {
    throw new UsageError(`--format ${format} is not one of text, github`)
  }
  const connectionOptions = checkedConnectionOptions(values)
  const repository = resolve(positionals[0]!)
  for (const file of [values.comment, values.findings]) {
    if (file !== undefined) await checkOutFile(repository, file)
  }
  const ref = values.ref ?? 'HEAD'
  for (const [option, value] of [
    ['--ref', ref],
    ['--base', values.base],
  ] as const) {
    if (
      value !== undefined &&
      !(await refExists(repository, `${value}^{commit}`))
    ) {
      throw new UsageError(
        `${option} ${value} is not a commit of ${repository}`
      )
    }
  }
  const report = (at: string) =>
    createDriftReport(repository, {
      ref: at,
      adrDir: values['adr-dir'],
      generatorVersion: packageJson.version,
      locateWasm: options.locateWasm,
    })
  const head = await report(ref)
  if (head.decisions.length === 0) {
    output.err(
      `compadr check: no decision record in ${head.repository.adrDir} at ${ref}`
    )
    for (const line of noDecisionLines(head, positionals[0]!)) output.err(line)
    return 1
  }
  if (values.diff !== undefined) {
    const text = await readDiff(values.diff, options)
    // An empty diff is a change with nothing to check. A diff that reads as
    // no file is an error: passing would hide a failed `git diff`.
    if (text.trim() === '') {
      output.err('compadr check: the diff is empty, nothing was checked')
      return 0
    }
    const files = parseUnifiedDiff(text)
    if (files.length === 0) {
      throw new UsageError(
        `--diff ${values.diff} holds no file of a unified diff`
      )
    }
    const checked = changeProblems(head, checkChange(head, files))
    for (const line of formatChangeCheck(checked, {
      format: format as CheckFormat,
      files: files.length,
    })) {
      output.out(line)
    }
    if (values.semantic) {
      await semanticStep(head, text, format as CheckFormat, null)
    }
    return checked.problems.length === 0 ? 0 : 1
  }
  const problemsOf = async (report: DriftReport) => {
    const files = new Map<string, string>()
    for (const path of generatedFilePaths(report)) {
      const content = await fileAt(repository, report.repository.commit, path)
      if (content !== null) files.set(path, content)
    }
    return [...checkReport(report), ...generatedFileProblems(report, files)]
  }
  const all = await problemsOf(head)
  let problems = all
  let notices = checkNotices(head)
  let baseCommit: string | null = null
  if (values.base !== undefined) {
    const commit = (
      await runGit(repository, 'rev-parse', [
        '--verify',
        '--end-of-options',
        `${values.base}^{commit}`,
      ])
    ).trim()
    baseCommit = commit
    // A base on the same commit has the same problems: no second report.
    if (commit === head.repository.commit) {
      problems = []
      notices = []
    } else {
      const base = await report(values.base)
      problems = newProblems(all, await problemsOf(base))
      notices = newProblems(notices, checkNotices(base))
    }
  }
  for (const line of formatCheck(problems, {
    format: format as CheckFormat,
    total: all.length,
    base: values.base ?? null,
    notices,
  })) {
    output.out(line)
  }
  if (values.semantic && baseCommit !== null) {
    // Without the option, the change is not even read.
    const change =
      head.assist?.semantic === true
        ? await changeBetween(repository, baseCommit, head.repository.commit)
        : ''
    await semanticStep(head, change, format as CheckFormat, baseCommit)
  }
  return problems.length === 0 ? 0 : 1

  /**
   * Asks the assist service, prints its findings as notices, and writes the
   * comment. Whatever happens, the exit code stays that of the check.
   */
  async function semanticStep(
    report: DriftReport,
    change: string,
    checkFormat: CheckFormat,
    base: string | null
  ): Promise<void> {
    // The service is looked for only when compadr.yml allows a request.
    const target =
      report.assist?.semantic === true
        ? assistTargetOf(
            await assistAccessOf(repository, connectionOptions, options)
          )
        : {}
    const result: SemanticCheck = await semanticCheck(report, change, {
      ...target,
      client: options.assistClient,
    })
    const label = decisionLabels(
      report.decisions,
      n => `ADR ${String(n).padStart(4, '0')}`
    )
    for (const line of formatSemanticCheck(result, checkFormat, label)) {
      if (line.startsWith('◇')) output.err(line)
      else output.out(line)
    }
    // A file that cannot be built or written is said, and the exit code
    // stays that of the check.
    const files: [string | undefined, () => string | null][] = [
      [values.comment, () => semanticComment(result, label)],
      [values.findings, () => jsonText(semanticFindings(result, report, base))],
    ]
    for (const [file, build] of files) {
      if (file === undefined) continue
      try {
        const text = build()
        if (text !== null) writeFileSync(file, text)
      } catch (error) {
        output.err(
          `compadr check: cannot write ${file}: ${(error as Error).message}`
        )
      }
    }
  }
}

const jsonText = (value: unknown) =>
  value === null ? null : `${JSON.stringify(value, null, 2)}\n`

/** The diff of `compadr check --diff`: a file, or the standard input. */
async function readDiff(source: string, options: MainOptions): Promise<string> {
  if (source === '-') return (options.readStdin ?? readStandardInput)()
  try {
    return readFileSync(source, 'utf8')
  } catch (error) {
    throw new UsageError(
      `--diff ${source} cannot be read: ${(error as Error).message}`
    )
  }
}

async function readStandardInput(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf8')
}

/** Content of a file at a commit, or null when the commit has no such file. */
async function fileAt(
  repository: string,
  commit: string,
  path: string
): Promise<string | null> {
  return (await refExists(repository, `${commit}:${path}`))
    ? runGit(repository, 'show', [`${commit}:${path}`])
    : null
}

async function refExists(repository: string, ref: string): Promise<boolean> {
  const output = await runGit(
    repository,
    'rev-parse',
    ['--verify', '--quiet', '--end-of-options', ref],
    { okExitCodes: [1] }
  )
  return output.trim() !== ''
}

/**
 * Branch that a pull request built from `ref` targets: the current branch for
 * HEAD, `x` for `origin/x`, or the local branch `ref`. A tag or a commit names
 * no branch.
 */
async function baseBranch(repository: string, ref: string): Promise<string> {
  if (ref === 'HEAD') {
    const branch = (
      await runGit(repository, 'rev-parse', ['--abbrev-ref', 'HEAD'])
    ).trim()
    if (branch === 'HEAD') {
      throw new UsageError('HEAD is detached: pass --base <branch>')
    }
    return branch
  }
  const remote = /^(?:refs\/remotes\/)?origin\/(.+)$/.exec(ref)?.[1]
  if (
    remote !== undefined &&
    (await refExists(repository, `refs/remotes/origin/${remote}`))
  ) {
    return remote
  }
  const local = ref.replace(/^refs\/heads\//, '')
  if (await refExists(repository, `refs/heads/${local}`)) return local
  throw new UsageError(`${ref} is not a branch: pass --base <branch>`)
}

/**
 * Prints why a repository without a decision record stops the command, and
 * what to do, when the report holds no record. A command that writes or
 * checks records then fails; a command that only reads goes on.
 * @returns whether the report holds no record.
 */
function reportNoDecision(
  command: string,
  report: DriftReport,
  repository: string,
  output: Output
): boolean {
  if (report.decisions.length > 0) return false
  output.err(
    `compadr ${command}: no decision record in ${report.repository.adrDir} at ${report.repository.ref}`
  )
  for (const line of noDecisionLines(report, repository)) output.err(line)
  return true
}

async function anchor(
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      reference: { type: 'string', multiple: true },
      'with-lines': { type: 'boolean' },
      ...PUBLISH_OPTIONS,
    },
  })
  if (values.help) {
    output.out(ANCHOR_USAGE)
    return 0
  }
  if (positionals.length !== 1) {
    throw new UsageError('anchor needs exactly one repository')
  }
  if (!values.reference || values.reference.length === 0) {
    throw new UsageError('anchor needs at least one --reference')
  }
  const repository = resolve(positionals[0]!)
  const target = await correctionTarget(repository, values, output, options)
  const report = await target.report()
  if (reportNoDecision('anchor', report, positionals[0]!, output)) return 1
  const correction = await buildCorrection(
    repository,
    report,
    {
      references: values.reference,
      withLines: values['with-lines'] ?? false,
      branch: values.branch,
      title: values.title,
      body: values.body,
    },
    file =>
      runGit(target.repository, 'show', [`${report.repository.commit}:${file}`])
  )
  return target.publish(correction)
}

/** `git config user.name` in the repository, or undefined when unset. */
async function userName(
  repository: string,
  options: MainOptions
): Promise<string | undefined> {
  try {
    const run = options.run ?? runCommand
    const name = (
      await run('git', ['config', '--get', 'user.name'], repository)
    ).trim()
    return name === '' ? undefined : name
  } catch {
    // git exits with 1 when the name is not set.
    return undefined
  }
}

async function markChecked(
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      reference: { type: 'string', multiple: true },
      by: { type: 'string' },
      ...PUBLISH_OPTIONS,
    },
  })
  if (values.help) {
    output.out(MARK_CHECKED_USAGE)
    return 0
  }
  if (positionals.length !== 1) {
    throw new UsageError('mark-checked needs exactly one repository')
  }
  if (!values.reference || values.reference.length === 0) {
    throw new UsageError('mark-checked needs at least one --reference')
  }
  const repository = resolve(positionals[0]!)
  const target = await correctionTarget(repository, values, output, options)
  const report = await target.report()
  if (reportNoDecision('mark-checked', report, positionals[0]!, output)) {
    return 1
  }
  const commit = report.repository.commit
  // The date of the commit that was checked, as git blame dates the code. In
  // a draft, the code is that of its start: its commits change records only.
  const seconds = (
    await runGit(target.repository, 'log', [
      '-1',
      '--format=%ct',
      target.codeCommit ?? commit,
    ])
  ).trim()
  const correction = await buildCheckedCorrection(
    repository,
    report,
    {
      references: values.reference,
      at: `${new Date(Number(seconds) * 1000).toISOString().slice(0, 19)}Z`,
      by: values.by?.trim() || (await userName(repository, options)),
      branch: values.branch,
      title: values.title,
      body: values.body,
    },
    file => runGit(target.repository, 'show', [`${commit}:${file}`])
  )
  return target.publish(correction)
}

interface PublishValues {
  ref?: string
  push?: boolean
  'open-pr'?: boolean
  branch?: string
  base?: string
  github?: string
  draft?: string
  'cache-dir'?: string
}

/** The drafts of a repository, under the cache folder. */
async function draftStore(
  repository: string,
  cacheDirOption: string | undefined,
  options: MainOptions
): Promise<DraftStore> {
  const cacheDir = resolve(cacheDirOption ?? defaultCacheDir())
  const root = (
    await runGit(repository, 'rev-parse', ['--show-toplevel'])
  ).trim()
  // The drafts never land in the repository that Compadr analyses.
  if (isInside(realFolder(join(cacheDir, 'drafts', 'x')), realpathSync(root))) {
    throw new UsageError(
      `--cache-dir ${cacheDir} is inside the analysed repository`
    )
  }
  return DraftStore.open(repository, cacheDir, options.run)
}

/** Where a correction reads the records, and where its commit goes. */
interface CorrectionTarget {
  /** The analysed repository, or the clone that holds the draft. */
  repository: string
  /** The report of the records that the correction changes. */
  report: () => Promise<DriftReport>
  /** In a draft, the commit whose code the draft keeps. */
  codeCommit: string | null
  /** Commits the correction, and returns the exit code. */
  publish: (correction: Correction) => Promise<number>
  /** In a draft, commits the correction without printing its diff. */
  add?: (correction: Correction) => Promise<void>
}

async function correctionTarget(
  repository: string,
  values: PublishValues & { 'adr-dir'?: string },
  output: Output,
  options: MainOptions,
  /** False when the command will not commit, so needs no pull request base. */
  commits = true,
  /** The store of the drafts, when the command has opened it already. */
  opened?: DraftStore
): Promise<CorrectionTarget> {
  const ref = values.ref ?? 'HEAD'
  const reportName = await repositoryName(repository)
  const report = (at: string, ref: string) => () =>
    createDriftReport(at, {
      ref,
      adrDir: values['adr-dir'],
      name: reportName,
      generatorVersion: packageJson.version,
      locateWasm: options.locateWasm,
    })
  if (values.draft === undefined) {
    if (values['cache-dir'] !== undefined) {
      throw new UsageError('--cache-dir goes with --draft')
    }
    const openPullRequest = values['open-pr'] ?? false
    // The base only serves the pull request, and is checked before any push.
    const base =
      commits && openPullRequest
        ? (values.base ?? (await baseBranch(repository, ref)))
        : null
    return {
      repository,
      report: report(repository, ref),
      codeCommit: null,
      publish: correction =>
        publishCorrection(correction, values, base, output, options),
    }
  }
  for (const option of [
    'push',
    'open-pr',
    'branch',
    'base',
    'github',
  ] as const) {
    if (values[option] !== undefined) {
      throw new UsageError(
        `--${option} does not go with --draft: publish the draft with compadr draft publish`
      )
    }
  }
  const name = values.draft
  const store =
    opened ?? (await draftStore(repository, values['cache-dir'], options))
  const { draft, created } = await store.open(name, async () => {
    const commit = (
      await runGit(
        repository,
        'rev-parse',
        ['--verify', '--quiet', '--end-of-options', `${ref}^{commit}`],
        { okExitCodes: [1] }
      )
    ).trim()
    if (commit === '') throw new UsageError(`${ref} is not a commit`)
    // A draft from a tag or a commit has no base yet: publish asks for one.
    const branch = await baseBranch(repository, ref).catch(() => null)
    return { commit, baseBranch: branch }
  })
  if (!created && values.ref !== undefined) {
    throw new UsageError(
      `draft ${name} already starts at ${draft.base.slice(0, 8)}: --ref only applies to a new draft`
    )
  }
  return {
    repository: store.clone,
    report: report(store.clone, draft.branch),
    codeCommit: draft.base,
    add: async correction => {
      await store.add(draft, correction)
    },
    publish: async correction => {
      output.out((await store.add(draft, correction)).trimEnd())
      const count = (await store.commits(draft)).length
      const draftArguments = `${shellArgument(repository)} ${shellArgument(name)}`
      output.err(
        `✔ draft ${name}: ${count} ${count === 1 ? 'commit' : 'commits'}. Run compadr draft show ${draftArguments} to review it, then compadr draft publish ${draftArguments} to push it.`
      )
      return 0
    },
  }
}

async function publishCorrection(
  correction: Correction,
  values: PublishValues,
  base: string | null,
  output: Output,
  options: MainOptions
): Promise<number> {
  const openPullRequest = values['open-pr'] ?? false
  const result = await publish(
    correction,
    {
      push: values.push ?? false,
      openPullRequest,
      base: base ?? '',
      github: values.github,
    },
    options.run
  )
  output.out(result.diff.trimEnd())
  if (result.pullRequest) {
    output.err(`✔ pull request ${result.pullRequest}`)
  } else if (result.pushedTo) {
    output.err(`✔ branch ${correction.branch} pushed to ${result.pushedTo}`)
  } else {
    output.err(
      `Nothing was pushed. Run again with --push or --open-pr to publish ${correction.branch}.`
    )
  }
  return 0
}

const PUBLISH_OPTIONS = {
  ref: { type: 'string' },
  'adr-dir': { type: 'string' },
  branch: { type: 'string' },
  title: { type: 'string' },
  body: { type: 'string' },
  push: { type: 'boolean' },
  'open-pr': { type: 'boolean' },
  base: { type: 'string' },
  github: { type: 'string' },
  draft: { type: 'string' },
  'cache-dir': { type: 'string' },
  help: { type: 'boolean', short: 'h' },
} as const

/** `compadr inventory`: the documents outside the decision records. */
async function inventory(
  args: readonly string[],
  output: Output
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      ref: { type: 'string' },
      'adr-dir': { type: 'string' },
      all: { type: 'boolean' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    output.out(INVENTORY_USAGE)
    return 0
  }
  if (positionals.length !== 1) {
    throw new UsageError('inventory needs exactly one repository')
  }
  const result = await createInventory(resolve(positionals[0]!), {
    ref: values.ref,
    adrDir: values['adr-dir'],
    generatorVersion: packageJson.version,
  })
  if (values.json) {
    output.out(JSON.stringify(result, null, 2))
    return 0
  }
  for (const line of formatInventory(result, { all: values.all })) {
    output.out(line)
  }
  return 0
}

/** `compadr next`: the next steps of a repository. */
async function next(
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      ref: { type: 'string' },
      'adr-dir': { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    output.out(NEXT_USAGE)
    return 0
  }
  if (positionals.length !== 1) {
    throw new UsageError('next needs exactly one repository')
  }
  const repository = resolve(positionals[0]!)
  const report = await createDriftReport(repository, {
    ref: values.ref,
    adrDir: values['adr-dir'],
    generatorVersion: packageJson.version,
    locateWasm: options.locateWasm,
  })
  const list = nextStepList(report)
  if (values.json) {
    output.out(JSON.stringify(list, null, 2))
    return 0
  }
  for (const line of nextStepLines(list, report)) output.out(line)
  if (report.decisions.length === 0) {
    for (const line of noDecisionLines(report, positionals[0]!, {
      inventory: false,
    })) {
      output.err(line)
    }
  }
  return 0
}

/** `compadr init`: the first decision record of a repository. */
async function init(
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: { ...PUBLISH_OPTIONS, classic: { type: 'boolean' } },
  })
  if (values.help) {
    output.out(INIT_USAGE)
    return 0
  }
  if (positionals.length !== 1) {
    throw new UsageError('init needs exactly one repository')
  }
  const repository = resolve(positionals[0]!)
  const target = await correctionTarget(repository, values, output, options)
  const report = await target.report()
  const kind = values.classic ? 'classic' : 'template'
  const correction = buildInitCorrection(repository, report, {
    kind,
    today: (options.today ?? (() => new Date().toISOString().slice(0, 10)))(),
    branch: values.branch,
    title: values.title,
    body: values.body,
  })
  const code = await target.publish(correction)
  if (code === 0) {
    for (const line of initNextLines(kind, values.draft)) output.err(line)
  }
  return code
}

/** `compadr index` and `compadr agents`. */
async function generated(
  command: 'index' | 'map' | 'agents',
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      ...PUBLISH_OPTIONS,
      ...(command === 'agents' ? { file: { type: 'string' } } : {}),
    },
  })
  if (values.help) {
    output.out(USAGES[command]!)
    return 0
  }
  if (positionals.length !== 1) {
    throw new UsageError(`${command} needs exactly one repository`)
  }
  const repository = resolve(positionals[0]!)
  const target = await correctionTarget(repository, values, output, options)
  const report = await target.report()
  if (reportNoDecision(command, report, positionals[0]!, output)) return 1
  const commit = report.repository.commit
  const request = {
    branch: values.branch,
    title: values.title,
    body: values.body,
  }
  try {
    let correction: Correction
    if (command === 'index' || command === 'map') {
      const build =
        command === 'index' ? buildIndexCorrection : buildMapCorrection
      const file = `${report.repository.adrDir}/${command === 'index' ? 'INDEX.md' : 'MAP.md'}`
      correction = build(
        repository,
        report,
        await fileAt(target.repository, commit, file),
        request
      )
    } else {
      const named = (values as { file?: string }).file
      const existing = new Map<string, string>()
      for (const file of [
        'AGENTS.md',
        'CLAUDE.md',
        ...(named ? [named] : []),
      ]) {
        const content = await fileAt(target.repository, commit, file)
        if (content !== null) existing.set(file, content)
      }
      const file = agentsFile(named, f => existing.has(f))
      correction = buildAgentsCorrection(
        repository,
        report,
        file,
        existing.get(file) ?? null,
        request
      )
    }
    return await target.publish(correction)
  } catch (error) {
    if (!(error instanceof GeneratedFileUpToDateError)) throw error
    output.err(`✔ ${error.message} at ${commit.slice(0, 8)}`)
    return 0
  }
}

async function features(
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      out: { type: 'string' },
      plan: { type: 'string' },
      ...PUBLISH_OPTIONS,
    },
  })
  if (values.help) {
    output.out(FEATURES_USAGE)
    return 0
  }
  if (positionals.length !== 1) {
    throw new UsageError('features needs exactly one repository')
  }
  const repository = resolve(positionals[0]!)
  if (values.plan === undefined) {
    if (values.out !== undefined) await checkOutFile(repository, values.out)
  } else if (values.out !== undefined) {
    throw new UsageError('--out writes a plan: it does not go with --plan')
  }
  let planText: string | null = null
  if (values.plan !== undefined) {
    try {
      planText = readFileSync(values.plan, 'utf8')
    } catch (error) {
      output.err(
        `compadr features: cannot read ${values.plan}: ${(error as Error).message}`
      )
      return 1
    }
  }
  if (planText === null && values.draft !== undefined) {
    throw new UsageError(
      '--draft goes with --plan: the plan alone writes nothing'
    )
  }
  const target = await correctionTarget(
    repository,
    values,
    output,
    options,
    planText !== null
  )
  const report = await target.report()
  if (reportNoDecision('features', report, positionals[0]!, output)) {
    if (planText !== null) return 1
  }

  if (planText === null) {
    const plan = formatFeaturePlan(report)
    if (values.out === undefined) {
      output.out(plan.trimEnd())
      return 0
    }
    try {
      writeFileSync(values.out, plan)
    } catch (error) {
      output.err(
        `compadr features: cannot write ${values.out}: ${(error as Error).message}`
      )
      return 1
    }
    output.err(
      `✔ ${values.out}: ${report.features?.length ?? 0} features, commit ${report.repository.commit.slice(0, 8)}`
    )
    return 0
  }

  const commit = report.repository.commit
  const correction = await buildFeatureCorrection(
    repository,
    report,
    parseFeaturePlan(planText, report),
    { branch: values.branch, title: values.title, body: values.body },
    async file =>
      (await refExists(target.repository, `${commit}:${file}`))
        ? runGit(target.repository, 'show', [`${commit}:${file}`])
        : null
  )
  return target.publish(correction)
}

async function rules(
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      feature: { type: 'string' },
      suggestion: { type: 'string' },
      ...PUBLISH_OPTIONS,
    },
  })
  if (values.help) {
    output.out(RULES_USAGE)
    return 0
  }
  if (positionals.length !== 1) {
    throw new UsageError('rules needs exactly one repository')
  }
  if (values.feature === undefined || values.suggestion === undefined) {
    throw new UsageError('rules needs --feature and --suggestion')
  }
  let json: unknown
  try {
    json = JSON.parse(readFileSync(values.suggestion, 'utf8'))
  } catch (error) {
    output.err(
      `compadr rules: cannot read ${values.suggestion}: ${(error as Error).message}`
    )
    return 1
  }
  const repository = resolve(positionals[0]!)
  const target = await correctionTarget(repository, values, output, options)
  const report = await target.report()
  if (reportNoDecision('rules', report, positionals[0]!, output)) return 1
  const commit = report.repository.commit
  const show = (file: string) =>
    runGit(target.repository, 'show', [`${commit}:${file}`])
  const correction = await buildRulesCorrection(
    repository,
    report,
    values.feature,
    json,
    { branch: values.branch, title: values.title, body: values.body },
    show,
    async file =>
      (await refExists(target.repository, `${commit}:${file}`))
        ? show(file)
        : null,
    (options.today ?? (() => new Date().toISOString().slice(0, 10)))()
  )
  return target.publish(correction)
}

async function coverage(
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      ref: { type: 'string' },
      'adr-dir': { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    output.out(COVERAGE_USAGE)
    return 0
  }
  if (positionals.length !== 1) {
    throw new UsageError('coverage needs exactly one repository')
  }
  const report = await createDriftReport(resolve(positionals[0]!), {
    ref: values.ref,
    adrDir: values['adr-dir'],
    generatorVersion: packageJson.version,
    locateWasm: options.locateWasm,
  })
  reportNoDecision('coverage', report, positionals[0]!, output)
  const { name, ref, commit } = report.repository
  if (values.json) {
    output.out(
      JSON.stringify(
        { repository: { name, ref, commit }, zones: report.zones ?? [] },
        null,
        2
      )
    )
  } else {
    for (const line of formatCoverage(report)) output.out(line)
  }
  return 0
}

async function decisions(
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      ref: { type: 'string' },
      'adr-dir': { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    output.out(DECISIONS_USAGE)
    return 0
  }
  if (positionals.length !== 2) {
    throw new UsageError('decisions needs a repository and a file')
  }
  const repository = resolve(positionals[0]!)
  let file = positionals[1]!
  if (isAbsolute(file)) {
    const root = realpathSync(
      (await runGit(repository, 'rev-parse', ['--show-toplevel'])).trim()
    )
    const inside = relative(root, realFolder(file))
    if (!isInside(realFolder(file), root)) {
      throw new UsageError(`${file} is outside the repository`)
    }
    file = [inside, file.slice(file.lastIndexOf(sep) + 1)]
      .filter(part => part !== '')
      .join('/')
  }
  const path = normalizeRepositoryPath(file)
  const report = await createDriftReport(repository, {
    ref: values.ref,
    adrDir: values['adr-dir'],
    generatorVersion: packageJson.version,
    locateWasm: options.locateWasm,
  })
  const { commit, ref } = report.repository
  if (path === '' || !(await refExists(repository, `${commit}:${path}`))) {
    output.err(
      `compadr decisions: ${path || file} is not in the repository at ${ref}`
    )
    return 1
  }
  reportNoDecision('decisions', report, positionals[0]!, output)
  const answer = decisionsForFile(report, path)
  if (values.json) {
    output.out(
      JSON.stringify(
        {
          repository: { name: report.repository.name, ref, commit },
          ...answer,
        },
        null,
        2
      )
    )
  } else {
    output.out(formatFileDecisions(report, answer))
  }
  return 0
}

function defaultCacheDir(): string {
  // The XDG specification ignores a relative path.
  const xdg = process.env.XDG_CACHE_HOME
  const base = xdg && isAbsolute(xdg) ? xdg : join(homedir(), '.cache')
  const folder = join(base, 'compadr')
  // The cache holds reports and clones of the repositories: the other
  // accounts of the machine do not read it.
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  chmodSync(folder, 0o700)
  return folder
}

async function mcp(
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      ref: { type: 'string' },
      'adr-dir': { type: 'string' },
      'cache-dir': { type: 'string' },
      'no-cache': { type: 'boolean' },
      portal: { type: 'string' },
      repository: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    output.out(MCP_USAGE)
    return 0
  }
  if (positionals.length !== 1) {
    throw new UsageError('mcp needs exactly one repository')
  }
  const connectionOptions = checkedConnectionOptions(values)
  const repository = resolve(positionals[0]!)
  // The standard output carries the protocol: the checks write to stderr.
  // A server that starts on a missing reference would fail on every call.
  const root = (
    await runGit(repository, 'rev-parse', ['--show-toplevel'])
  ).trim()
  if (values['no-cache'] && values['cache-dir'] !== undefined) {
    throw new UsageError('--no-cache does not go with --cache-dir')
  }
  const cacheDir = values['no-cache']
    ? undefined
    : resolve(values['cache-dir'] ?? defaultCacheDir())
  // The reports never land in the repository that the server reads.
  if (
    cacheDir !== undefined &&
    isInside(realFolder(join(cacheDir, 'report.json')), realpathSync(root))
  ) {
    throw new UsageError(
      `--cache-dir ${cacheDir} is inside the analysed repository`
    )
  }
  const ref = values.ref ?? 'HEAD'
  if (!(await refExists(repository, `${ref}^{commit}`))) {
    output.err(`compadr mcp: ${ref} is not a commit of ${repository}`)
    return 1
  }
  await serveStdio({
    repository,
    ref,
    adrDir: values['adr-dir'],
    cacheDir,
    generatorVersion: packageJson.version,
    locateWasm: options.locateWasm,
    // Looked for at each request: a login or a logout while the server
    // runs takes effect on the next one.
    assistTarget: async () =>
      assistTargetOf(
        await assistAccessOf(repository, connectionOptions, options)
      ),
    ...(options.assistClient === undefined
      ? {}
      : { assistClient: options.assistClient }),
  })
  output.err(`compadr mcp: serving ${repository} on stdio`)
  return 0
}

async function consoleCommand(
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const env = options.env ?? process.env
  const hint = showsPortalHint(args, env, isInteractive(options))
  try {
    // The line appears once the console has started, never on a failed run.
    return await (options.launch ?? launchProgram)(
      CONSOLE_PROGRAM,
      args,
      () => {
        if (hint) output.err(PORTAL_HINT)
      }
    )
  } catch (error) {
    if (!(error instanceof ProgramNotFoundError)) throw error
    output.err(
      `compadr console: ${CONSOLE_PROGRAM} is not installed: install @compadr/console next to @compadr/cli`
    )
    return 1
  }
}

function isInteractive(options: MainOptions): boolean {
  return options.interactive
    ? options.interactive()
    : Boolean(process.stdout.isTTY && process.stderr.isTTY)
}

async function portal(
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    allowPositionals: false,
    strict: true,
    options: {
      portal: { type: 'string' },
      trial: { type: 'boolean' },
      about: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    output.out(PORTAL_USAGE)
    return 0
  }
  if (values.about) {
    if (values.trial || values.portal !== undefined) {
      throw new UsageError('--about does not go with --trial or --portal')
    }
    for (const line of aboutLines(ABOUT)) output.out(line)
    return 0
  }
  if (values.trial && values.portal !== undefined) {
    throw new UsageError('--trial does not go with --portal')
  }
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const url = values.trial
    ? TRIAL_URL
    : knownPortalUrl(env, platform, values.portal, output, options)
  output.out(url)
  if (!canOpenBrowser(env, platform, isInteractive(options))) return 0
  if (await (options.openUrl ?? openUrl)(url)) {
    output.err('compadr portal: opened in your browser')
  }
  return 0
}

/**
 * The address of the portal that hosts.json keeps, or the page that finds
 * the portal of a team. Only the file is read: nothing goes over the
 * network. A file that cannot be read gives the page, with a warning,
 * unless --portal or COMPADR_PORTAL named a portal.
 */
function knownPortalUrl(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform,
  portal: string | undefined,
  output: Output,
  options: MainOptions
): string {
  const file = options.hostsFile ?? hostsFilePath(env, platform)
  const named = namedPortal(env, portal)
  let address: string | undefined
  try {
    const host = selectedHost(env)
    const entry = hostEntryOf(readHostsFile(file, platform), host)
    const slug = selectPortal(entry, named)
    address = portalEntryOf(entry, slug)?.portal_url
  } catch (error) {
    if (
      named !== undefined ||
      !(error instanceof HostsFileError || error instanceof ConnectionError)
    ) {
      throw error
    }
    output.err(`compadr portal: ${error.message}`)
    return PORTAL_URL
  }
  if (named !== undefined && address === undefined) {
    throw new ConnectionError(
      `the portal ${named} is not connected: run compadr auth login --portal ${named}`
    )
  }
  if (address === undefined) return PORTAL_URL
  if (!isBrowsableAddress(address)) {
    throw new HostsFileError(
      `the address of the portal in ${file} does not start with https://`
    )
  }
  return address
}

const AUTH_COMMANDS = ['login', 'logout', 'status'] as const

async function auth(
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      portal: { type: 'string' },
      host: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    output.out(AUTH_USAGE)
    return 0
  }
  const [command, ...extra] = positionals
  if (!AUTH_COMMANDS.includes(command as (typeof AUTH_COMMANDS)[number])) {
    throw new UsageError(
      command === undefined
        ? 'auth needs a command: login, logout or status'
        : `${command} is not an auth command`
    )
  }
  if (extra.length > 0) throw new UsageError(`unexpected ${extra[0]}`)
  if (values.json && command !== 'status') {
    throw new UsageError('--json goes with auth status only')
  }
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const context = {
    env,
    file: options.hostsFile ?? hostsFilePath(env, platform),
    platform,
    fetch: options.fetch,
    canOpenBrowser: canOpenBrowser(env, platform, isInteractive(options)),
    openUrl: options.openUrl ?? openUrl,
    sleep:
      options.sleep ??
      ((ms: number) => new Promise<void>(done => setTimeout(done, ms))),
    now: options.now ?? Date.now,
    machine: (options.machine ?? shortHostname)(),
    out: output.out,
    err: output.err,
  }
  const target = { portal: values.portal, host: values.host }
  if (command === 'login') return authLogin(context, target)
  if (command === 'logout') return authLogout(context, target)
  return authStatus(context, { ...target, json: values.json ?? false })
}

/** The name of this machine without its domain, at most 64 characters. */
function shortHostname(): string {
  return hostname().split('.')[0]!.slice(0, 64)
}

async function update(
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const { values } = parseArgs({
    args: [...args],
    allowPositionals: false,
    strict: true,
    options: { help: { type: 'boolean', short: 'h' } },
  })
  if (values.help) {
    output.out(UPDATE_USAGE)
    return 0
  }
  return checkNow({
    current: packageJson.version,
    cacheDir: updateCacheDir(options.env ?? process.env),
    now: options.now ?? Date.now,
    fetchLatest: options.fetchLatest ?? fetchLatestVersion,
    out: output.out,
    err: output.err,
  })
}

async function draftCommand(
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      'cache-dir': { type: 'string' },
      'adr-dir': { type: 'string' },
      branch: { type: 'string' },
      title: { type: 'string' },
      body: { type: 'string' },
      'open-pr': { type: 'boolean' },
      base: { type: 'string' },
      github: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    output.out(DRAFT_USAGE)
    return 0
  }
  const [command, path, name, ...extra] = positionals
  if (!DRAFT_SUBCOMMANDS.includes(command as DraftSubcommand)) {
    throw new UsageError(
      command === undefined
        ? 'draft needs a command'
        : `${command} is not a draft command`
    )
  }
  const subcommand = command as DraftSubcommand
  if (path === undefined) {
    throw new UsageError(`draft ${subcommand} needs a repository`)
  }
  if (subcommand === 'list' ? name !== undefined : name === undefined) {
    throw new UsageError(
      subcommand === 'list'
        ? 'draft list takes no draft name'
        : `draft ${subcommand} needs a draft name`
    )
  }
  if (extra.length > 0) throw new UsageError(`unexpected ${extra[0]}`)
  const store = await draftStore(resolve(path), values['cache-dir'], options)
  if (subcommand === 'list') return listDrafts(store, output)
  if (subcommand === 'show') {
    return showDraft(
      store,
      name!,
      {
        adrDir: values['adr-dir'],
        generatorVersion: packageJson.version,
        locateWasm: options.locateWasm,
      },
      output
    )
  }
  if (subcommand === 'discard') return discardDraft(store, name!, output)
  return publishDraft(
    store,
    name!,
    {
      branch: values.branch,
      title: values.title,
      body: values.body,
      openPullRequest: values['open-pr'] ?? false,
      base: values.base,
      github: values.github,
    },
    output
  )
}

/** Runs the command line and returns the exit code. */
export async function main(
  argv: readonly string[],
  output: Output,
  options: MainOptions = {}
): Promise<number> {
  const [first, ...rest] = argv
  if (first === undefined) return startMenu(output, options)
  if (first === '-h' || first === '--help') {
    output.out(USAGE)
    return 0
  }
  if (first === '-v' || first === '--version') {
    output.out(packageJson.version)
    return 0
  }
  try {
    if (first === 'next') return await next(rest, output, options)
    if (first === 'init') return await init(rest, output, options)
    if (first === 'drift') return await drift(rest, output, options)
    if (first === 'check') return await check(rest, output, options)
    if (first === 'index' || first === 'map' || first === 'agents') {
      return await generated(first, rest, output, options)
    }
    if (first === 'anchor') return await anchor(rest, output, options)
    if (first === 'mark-checked') {
      return await markChecked(rest, output, options)
    }
    if (first === 'features') return await features(rest, output, options)
    if (first === 'rules') return await rules(rest, output, options)
    if (first === 'decisions') return await decisions(rest, output, options)
    if (first === 'coverage') return await coverage(rest, output, options)
    if (first === 'inventory') return await inventory(rest, output)
    if (first === 'mcp') return await mcp(rest, output, options)
    if (first === 'console') return await consoleCommand(rest, output, options)
    if (first === 'draft') return await draftCommand(rest, output, options)
    if (first === 'assist') return await assist(rest, output, options)
    if (first === 'credits') return await credits(rest, output, options)
    if (first === 'portal') return await portal(rest, output, options)
    if (first === 'auth') return await auth(rest, output, options)
    if (first === 'update') return await update(rest, output, options)
  } catch (error) {
    if (error instanceof UsageError || isParseArgsError(error)) {
      output.err(`compadr ${first}: ${(error as Error).message}`)
      output.err(USAGES[first]!)
      return 2
    }
    if (
      error instanceof GitCommandFailedError ||
      error instanceof AnchorCommandError ||
      error instanceof PublishError ||
      error instanceof AnchorEditError ||
      error instanceof FeaturesCommandError ||
      error instanceof RulesCommandError ||
      error instanceof FeatureGlossaryError ||
      error instanceof FrontmatterEditError ||
      error instanceof CheckedCommandError ||
      error instanceof InitCommandError ||
      error instanceof AgentsExcerptError ||
      error instanceof DraftError ||
      error instanceof AssistServiceError ||
      error instanceof HostsFileError ||
      error instanceof ConnectionError ||
      error instanceof ServiceUnreachableError ||
      error instanceof ServiceAnswerError
    ) {
      output.err(`compadr ${first}: ${error.message}`)
      return 1
    }
    throw error
  }
  output.err(`compadr: unknown command or option "${first}"`)
  output.err(USAGE)
  return 2
}

/**
 * `compadr` without a command: a menu on a terminal, the same choices as
 * static text elsewhere. The chosen command runs through `main`, as if a
 * person had typed it.
 */
async function startMenu(
  output: Output,
  options: MainOptions
): Promise<number> {
  const stdin = options.stdin ?? process.stdin
  const env = options.env ?? process.env
  if (stdin.isTTY !== true || !isInteractive(options) || isOn(env.CI)) {
    for (const line of staticMenuLines()) output.out(line)
    return 0
  }
  const folder = await readFolder(options)
  const choices = menuChoices(folder.hasRecords)
  const choice = await askChoice(
    { input: stdin, out: output.out, err: output.err },
    folder.nextStep,
    choices
  )
  if (choice === 'quit') return 0
  if (choice.explainsOnly) {
    for (const line of mcpGuideLines(resolve('.'))) output.out(line)
    return 0
  }
  output.out(`$ ${commandOf(choice)}`)
  return main(choice.argv, output, options)
}

/**
 * The first line of `compadr next .`, and whether the current folder holds
 * decision records. The step is null when the folder is not a repository
 * that Compadr reads.
 */
async function readFolder(
  options: MainOptions
): Promise<{ nextStep: string | null; hasRecords: boolean }> {
  try {
    const report = await createDriftReport(resolve('.'), {
      generatorVersion: packageJson.version,
      locateWasm: options.locateWasm,
    })
    return {
      nextStep: firstStepLine(nextStepList(report), report),
      hasRecords: report.decisions.length > 0,
    }
  } catch {
    return { nextStep: null, hasRecords: false }
  }
}

async function assist(
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      ref: { type: 'string' },
      'adr-dir': { type: 'string' },
      diff: { type: 'string' },
      base: { type: 'string' },
      decision: { type: 'string' },
      draft: { type: 'string' },
      'cache-dir': { type: 'string' },
      request: { type: 'boolean' },
      yes: { type: 'boolean' },
      from: { type: 'string' },
      url: { type: 'string' },
      portal: { type: 'string' },
      repository: { type: 'string' },
      out: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    output.out(ASSIST_USAGE)
    return 0
  }
  if (
    values.url !== undefined &&
    (values.portal ?? values.repository) !== undefined
  ) {
    throw new UsageError(
      '--url names the service directly: it goes without --portal and --repository'
    )
  }
  const connectionOptions = checkedConnectionOptions(values)
  const [kind, target, ...extra] = positionals
  const kinds: readonly string[] = ASSIST_KINDS
  if (kind === undefined || !kinds.includes(kind)) {
    throw new UsageError(
      `assist needs a kind: ${kinds.join(', ')}${kind === undefined ? '' : ` (not ${kind})`}`
    )
  }
  // An extraction reads a document, and sends it in several requests.
  if (kind === 'extract') {
    return assistExtract(
      values,
      positionals,
      connectionOptions,
      output,
      options
    )
  }
  if (values.yes !== undefined || values.from !== undefined) {
    throw new UsageError('--yes and --from go with assist extract')
  }
  if (target === undefined || extra.length > 0) {
    throw new UsageError('assist needs exactly one repository')
  }
  const readsChange = kind === 'check' || kind === 'draft'
  if (values.diff !== undefined && values.base !== undefined) {
    throw new UsageError('--diff and --base cannot be used together')
  }
  if (readsChange && values.diff === undefined && values.base === undefined) {
    throw new UsageError(`assist ${kind} needs the change: --diff or --base`)
  }
  if (!readsChange && (values.diff ?? values.base) !== undefined) {
    throw new UsageError(`assist ${kind} reads a decision, not a change`)
  }
  if (values.draft !== undefined && kind !== 'draft') {
    throw new UsageError('--draft goes with assist draft')
  }
  if (values.draft === undefined && values['cache-dir'] !== undefined) {
    throw new UsageError('--cache-dir goes with --draft')
  }
  if (values.draft !== undefined && values.request) {
    throw new UsageError('--request sends nothing, so it writes no draft')
  }
  let decision: number | null = null
  if (!readsChange) {
    if (values.decision === undefined || !/^\d{1,4}$/.test(values.decision)) {
      throw new UsageError(`assist ${kind} needs --decision <number>`)
    }
    decision = Number(values.decision)
  } else if (values.decision !== undefined) {
    throw new UsageError(`assist ${kind} reads a diff, not --decision`)
  }
  const repository = resolve(target)
  if (values.out !== undefined) await checkOutFile(repository, values.out)
  let ref = values.ref ?? 'HEAD'
  for (const [option, value] of [
    ['--ref', ref],
    ['--base', values.base],
  ] as const) {
    if (
      value !== undefined &&
      !(await refExists(repository, `${value}^{commit}`))
    ) {
      throw new UsageError(
        `${option} ${value} is not a commit of ${repository}`
      )
    }
  }
  let store: DraftStore | null = null
  let existing: Draft | null = null
  if (values.draft !== undefined) {
    // A draft keeps the code of the commit it started from: the change ends
    // there.
    store = await draftStore(repository, values['cache-dir'], options)
    existing = await store.get(values.draft)
    if (existing !== null && values.ref !== undefined) {
      throw new UsageError(
        `draft ${values.draft} already starts at ${existing.base.slice(0, 8)}: --ref only applies to a new draft`
      )
    }
    if (existing !== null) ref = existing.base
  }
  // The records come from the draft when it exists: the service and the
  // guard then see the records that an earlier run wrote there.
  const recordsRepository = existing === null ? repository : store!.clone
  const report = await createDriftReport(recordsRepository, {
    ref: existing === null ? ref : existing.branch,
    adrDir: values['adr-dir'],
    name: await repositoryName(repository),
    generatorVersion: packageJson.version,
    locateWasm: options.locateWasm,
  })
  // The last commit of the change, in the analysed repository.
  const head = existing?.base ?? report.repository.commit
  // A draft can be the first record of the repository: the other kinds read
  // decisions.
  if (report.decisions.length === 0 && kind !== 'draft') {
    output.err(
      `compadr assist: no decision record in ${report.repository.adrDir} at ${ref}`
    )
    for (const line of noDecisionLines(report, positionals[0]!)) {
      output.err(line)
    }
    return 1
  }
  if (decision !== null && !report.decisions.some(d => d.number === decision)) {
    throw new UsageError(`--decision ${decision} is not a decision of ${ref}`)
  }
  if (
    kind === 'accept' &&
    report.decisions.find(d => d.number === decision)!.status !== 'proposed'
  ) {
    throw new UsageError(
      `assist accept reads a proposed decision, and ${decision} is ${report.decisions.find(d => d.number === decision)!.status}`
    )
  }
  let diff = ''
  let change: { base: string | null; head: string } = { base: null, head }
  if (readsChange && values.diff !== undefined) {
    diff = await readDiff(values.diff, options)
    if (parseUnifiedDiff(diff).length === 0) {
      throw new UsageError(
        `--diff ${values.diff} holds no file of a unified diff`
      )
    }
  } else if (readsChange) {
    const base = (
      await runGit(repository, 'rev-parse', [
        '--verify',
        '--end-of-options',
        `${values.base!}^{commit}`,
      ])
    ).trim()
    change = { base, head }
    diff = await changeBetween(repository, base, head)
    if (parseUnifiedDiff(diff).length === 0) {
      output.err(
        `compadr assist: ${values.base} and ${ref} hold the same files, nothing was sent`
      )
      return 0
    }
  }
  if (readsChange) {
    // The files that compadr.yml keeps in the repository never leave it.
    const kept = withoutExcluded(diff, report)
    if (kept.excluded.length > 0) {
      output.err(
        `◇ left out of the request, as assist.exclude of compadr.yml asks: ${kept.excluded.join(', ')}`
      )
    }
    if (parseUnifiedDiff(kept.diff).length === 0) {
      output.err(
        'compadr assist: every file of the change stays in the repository, nothing was sent'
      )
      return 0
    }
    diff = kept.diff
  }
  const readRecord = (file: string) =>
    runGit(recordsRepository, 'show', [`${report.repository.commit}:${file}`])
  // A path that a record cites whole is a file, or a folder that gives no
  // excerpt.
  const isFile = (path: string) =>
    runGit(recordsRepository, 'ls-tree', [
      report.repository.commit,
      '--',
      path,
    ]).then(listing => /^\d+ blob /.test(listing))
  const request =
    kind === 'check'
      ? buildCheckRequest(report, diff)
      : kind === 'draft'
        ? buildDraftRequest(report, diff)
        : kind === 'consolidate'
          ? await buildConsolidateRequest(report, decision!, readRecord)
          : kind === 'accept'
            ? await buildAcceptRequest(
                report,
                decision!,
                readRecord,
                {},
                isFile
              )
            : await buildPlainRequest(report, decision!, readRecord)

  const write = (value: unknown): number =>
    writeAssistJson(value, values.out, values.draft !== undefined, output)
  if (values.request) return write(request)

  const access = await assistAccessFor(
    values.url,
    repository,
    connectionOptions,
    options
  )
  if (!access.ok) {
    output.err(`compadr assist: ${access.reason}, nothing was sent`)
    return access.configured ? 1 : 0
  }
  const service = access.target
  const client = (options.assistClient ?? httpAssistClientFactory)(
    service.url,
    service.token,
    ...(service.hosted === undefined ? [] : [service.hosted])
  )
  const outcome = await runAssist(client, request, report)
  const errors = outcome.problems.filter(p => p.level === 'error').length
  const notices = outcome.problems.length - errors
  output.err(
    outcome.suggestion === null
      ? `compadr assist: the guard rejected the whole suggestion (${outcome.problems[0]?.message ?? ''})`
      : `compadr assist: ${outcome.rejected} item(s) rejected by the guard, ${notices} notice(s)`
  )
  const code = write(outcome)
  if (outcome.suggestion === null) return 1
  if (outcome.suggestion.kind !== 'draft') return code
  // A draft is read by a person: the notices of the guard come first.
  for (const problem of outcome.problems) {
    output.err(`◇ ${problem.item || 'suggestion'}: ${problem.message}`)
  }
  if (values.draft === undefined) return code
  const suggestion = outcome.suggestion
  if (suggestion.notNeeded !== null) {
    output.err(
      `compadr assist: the change needs no new record, so the draft is unchanged: ${suggestion.notNeeded}`
    )
    return code
  }
  if (code !== 0) return code
  const draftTarget = await correctionTarget(
    repository,
    {
      ref: values.ref,
      'adr-dir': values['adr-dir'],
      draft: values.draft,
      'cache-dir': values['cache-dir'],
    },
    output,
    options,
    true,
    store!
  )
  // The record follows the latest record of the draft, and takes the number
  // after the last one there. A new draft starts at the commit of the report,
  // so the report already holds the records of the draft.
  const latest = [...report.decisions].sort((a, b) => b.number - a.number)[0]
  const template =
    latest === undefined
      ? null
      : await runGit(draftTarget.repository, 'show', [
          `${report.repository.commit}:${latest.file}`,
        ]).catch(() => null)
  let built
  try {
    built = buildProposeCorrection(
      repository,
      // The reader knows the draft by its name, not by its branch.
      {
        ...report,
        repository: { ...report.repository, ref: `draft ${values.draft}` },
      },
      suggestion,
      change,
      template,
      (options.today ?? (() => new Date().toISOString().slice(0, 10)))()
    )
  } catch (error) {
    if (error instanceof ProposeCommandError) {
      output.err(`compadr assist: ${error.message}`)
      return 1
    }
    throw error
  }
  for (const note of built.record.notes) output.err(`◇ ${note}`)
  return draftTarget.publish(built.correction)
}

/**
 * Writes what `compadr assist` answers as JSON: to the file of --out, or to
 * the standard output unless `quiet`. Returns the exit code.
 */
function writeAssistJson(
  value: unknown,
  out: string | undefined,
  quiet: boolean,
  output: Output
): number {
  const json = `${JSON.stringify(value, null, 2)}\n`
  if (out === undefined) {
    if (!quiet) output.out(json.trimEnd())
    return 0
  }
  try {
    writeFileSync(out, json)
  } catch (error) {
    output.err(
      `compadr assist: cannot write ${out}: ${(error as Error).message}`
    )
    return 1
  }
  output.err(`✔ ${out}`)
  return 0
}

/** The service of `compadr assist`: --url first, then the order of the connection. */
async function assistAccessFor(
  url: string | undefined,
  repository: string,
  connection: ConnectionOptions,
  options: MainOptions
): Promise<AssistAccess> {
  const env = options.env ?? process.env
  const directUrl = url ?? env.COMPADR_ASSIST_URL
  if (directUrl === undefined || directUrl.trim() === '') {
    return assistAccessOf(repository, connection, options)
  }
  // --url and COMPADR_ASSIST_URL come first, with the token of
  // COMPADR_ASSIST_TOKEN, as before the connection.
  const token = env.COMPADR_ASSIST_TOKEN
  if (token === undefined || token.trim() === '') {
    throw new UsageError(
      'the token of the assist service is missing: set COMPADR_ASSIST_TOKEN'
    )
  }
  return {
    ok: true,
    source: 'assist-variables',
    target: { url: directUrl, token },
  }
}

/** The options of `compadr assist` that an extraction reads. */
interface ExtractValues {
  ref?: string
  'adr-dir'?: string
  diff?: string
  base?: string
  decision?: string
  draft?: string
  'cache-dir'?: string
  request?: boolean
  yes?: boolean
  from?: string
  url?: string
  out?: string
}

/**
 * `compadr assist extract <repository> <document>`: asks the assist service
 * for the decisions that a document of the inventory holds, and writes them
 * into a local draft as proposed records. Nothing leaves before a person has
 * read the cost and confirmed, or passed --yes.
 */
async function assistExtract(
  values: ExtractValues,
  positionals: readonly string[],
  connectionOptions: ConnectionOptions,
  output: Output,
  options: MainOptions
): Promise<number> {
  const [, target, documentArgument, ...extra] = positionals
  if (
    target === undefined ||
    documentArgument === undefined ||
    extra.length > 0
  ) {
    throw new UsageError(
      'assist extract needs a repository and one document of its inventory'
    )
  }
  for (const option of ['diff', 'base', 'decision'] as const) {
    if (values[option] !== undefined) {
      throw new UsageError(`assist extract reads a document, not --${option}`)
    }
  }
  if (values.request) {
    if (values.draft !== undefined) {
      throw new UsageError('--request sends nothing, so it writes no draft')
    }
    if (values.yes !== undefined) {
      throw new UsageError('--request sends nothing, so it needs no --yes')
    }
  } else if (values.draft === undefined) {
    throw new UsageError(
      'assist extract writes its records into a local draft: add --draft <name>'
    )
  }
  if (values.draft === undefined && values['cache-dir'] !== undefined) {
    throw new UsageError('--cache-dir goes with --draft')
  }
  if (values.from !== undefined && !/^[1-9]\d{0,3}$/.test(values.from)) {
    throw new UsageError('--from needs the rank of a request, from 1')
  }
  const from = Number(values.from ?? '1')
  const repository = resolve(target)
  if (values.out !== undefined) await checkOutFile(repository, values.out)
  const ref = values.ref ?? 'HEAD'
  if (!(await refExists(repository, `${ref}^{commit}`))) {
    throw new UsageError(`--ref ${ref} is not a commit of ${repository}`)
  }
  let store: DraftStore | null = null
  let existing: Draft | null = null
  if (values.draft !== undefined) {
    store = await draftStore(repository, values['cache-dir'], options)
    existing = await store.get(values.draft)
    if (existing !== null && values.ref !== undefined) {
      throw new UsageError(
        `draft ${values.draft} already starts at ${existing.base.slice(0, 8)}: --ref only applies to a new draft`
      )
    }
  }
  // The records come from the draft when it exists, so that the new records
  // take the numbers after those that an earlier run wrote there. The
  // document is read at the commit that the draft starts from.
  const recordsRepository = existing === null ? repository : store!.clone
  const name = await repositoryName(repository)
  const report = await createDriftReport(recordsRepository, {
    ref: existing === null ? ref : existing.branch,
    adrDir: values['adr-dir'],
    name,
    generatorVersion: packageJson.version,
    locateWasm: options.locateWasm,
  })
  const document = normalizeRepositoryPath(documentArgument)
  let source
  try {
    source = await readExtractSource(
      await Repository.open(
        repository,
        existing?.base ?? report.repository.commit
      ),
      document,
      { name, adrDir: values['adr-dir'] }
    )
  } catch (error) {
    if (!(error instanceof ExtractRefusedError)) throw error
    output.err(`compadr assist: ${error.message} Nothing was sent.`)
    if (error.reason === 'not-in-inventory') {
      output.err(
        `Run compadr inventory ${shellArgument(target)} to list the documents.`
      )
    }
    return 1
  }
  const today = (
    options.today ?? (() => new Date().toISOString().slice(0, 10))
  )()
  const plan = buildExtractRequests(source, {
    nextNumber: nextRecord(report, 'decision', today).number,
    knownFeatures: (report.features ?? [])
      .filter(feature => feature.source === 'declared')
      .map(feature => feature.id),
  })
  for (const anchor of plan.oversizedSections) {
    output.err(
      `◇ section ${anchor} of ${document} is longer than a request holds: it is not sent`
    )
  }
  if (plan.requests.length === 0) {
    output.err(
      `compadr assist: no section of ${document} fits in a request, nothing was sent`
    )
    return 1
  }
  if (from > plan.requests.length) {
    throw new UsageError(
      `--from ${from}: ${document} goes in ${plan.requests.length} request(s)`
    )
  }
  const pending = plan.requests.slice(from - 1)
  if (values.request) {
    return writeAssistJson(pending, values.out, false, output)
  }
  const draftName = values.draft!
  if (existing !== null) {
    // A request whose records the draft holds already is not sent again.
    const commits = await store!.commits(existing)
    const done = extractedParts(
      await Promise.all(commits.map(({ commit }) => store!.body(commit))),
      document
    )
    const reached = done.at(-1)
    if (reached !== undefined && reached >= from) {
      output.err(
        `compadr assist: draft ${draftName} already holds the records of request ${reached} of ${document}, nothing was sent`
      )
      output.err(
        reached < plan.requests.length
          ? `Add --from ${reached + 1} to send the requests that follow, or name another draft.`
          : 'Every request of the document is in the draft: name another draft to send them again.'
      )
      return 1
    }
  }

  const access = await assistAccessFor(
    values.url,
    repository,
    connectionOptions,
    options
  )
  if (!access.ok) {
    output.err(`compadr assist: ${access.reason}, nothing was sent`)
    return access.configured ? 1 : 0
  }
  const service = access.target
  const hosted = service.hosted === undefined ? [] : [service.hosted]
  const estimator = (options.estimateClient ?? httpAssistEstimatesFactory)(
    service.url,
    service.token,
    ...hosted
  )
  const estimates = []
  try {
    for (const request of pending) {
      estimates.push(await estimator.estimate(request))
    }
  } catch (error) {
    if (!(error instanceof AssistServiceError)) throw error
    output.err(`compadr assist: ${error.message}, nothing was sent`)
    return 1
  }
  const estimate = extractEstimate(estimates)
  for (const line of estimateLines(document, pending, estimate)) {
    output.out(line)
  }
  const beyond = beyondCredits(estimate)
  if (beyond !== null) {
    output.err(`compadr assist: ${beyond}, nothing was sent`)
    return 1
  }
  if (!values.yes) {
    const stdin = options.stdin ?? process.stdin
    if (stdin.isTTY !== true || !isInteractive(options)) {
      output.err(
        'compadr assist: without a terminal, confirm the cost with --yes. Nothing was sent'
      )
      return 1
    }
    const agreed = await askYes(
      stdin,
      output.out,
      `Send ${pending.length === 1 ? 'this request' : `these ${pending.length} requests`} to the assist service?`
    )
    if (!agreed) {
      output.err('compadr assist: not confirmed, nothing was sent')
      return 0
    }
  }

  // The new records follow the latest record of the draft.
  const latest = [...report.decisions].sort((a, b) => b.number - a.number)[0]
  const template =
    latest === undefined
      ? null
      : await runGit(recordsRepository, 'show', [
          `${report.repository.commit}:${latest.file}`,
        ]).catch(() => null)
  // The draft is created by the first records, not before.
  let draftTarget: CorrectionTarget | null = null
  return sendExtractRequests(
    {
      repositoryArgument: target,
      repository,
      draft: draftName,
      source,
      report,
      requests: plan.requests,
      from,
      oversizedSections: plan.oversizedSections,
      latest: template,
      today,
      client: (options.assistClient ?? httpAssistClientFactory)(
        service.url,
        service.token,
        ...hosted
      ),
      commit: async correction => {
        draftTarget ??= await correctionTarget(
          repository,
          {
            ref: values.ref,
            'adr-dir': values['adr-dir'],
            draft: draftName,
            'cache-dir': values['cache-dir'],
          },
          output,
          options,
          true,
          store!
        )
        await draftTarget.add!(correction)
      },
    },
    output
  )
}

/** --portal and --repository of a command that asks the assist service. */
interface ConnectionOptions {
  portal?: string
  repository?: string
}

/** --portal and --repository, refused before anything is read or sent. */
function checkedConnectionOptions(values: {
  portal?: string
  repository?: string
}): ConnectionOptions {
  try {
    return {
      ...(values.portal === undefined
        ? {}
        : { portal: checkedPortal(values.portal) }),
      ...(values.repository === undefined
        ? {}
        : { repository: checkedRepository(values.repository) }),
    }
  } catch (error) {
    if (error instanceof ConnectionError) throw new UsageError(error.message)
    throw error
  }
}

/** The service of the assist requests of a command, from the order. */
function assistAccessOf(
  repository: string,
  connection: ConnectionOptions,
  options: MainOptions
): Promise<AssistAccess> {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  return assistAccess({
    env,
    file: options.hostsFile ?? hostsFilePath(env, platform),
    platform,
    ...connection,
    analysed: repository,
    run: options.run ?? runCommand,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  })
}

async function credits(
  args: readonly string[],
  output: Output,
  options: MainOptions
): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...args],
    allowPositionals: true,
    strict: true,
    options: {
      portal: { type: 'string' },
      json: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    output.out(CREDITS_USAGE)
    return 0
  }
  const [sub, value, ...extra] = positionals
  let cap: number | null | undefined
  if (sub !== undefined) {
    if (sub !== 'cap') {
      throw new UsageError(`unknown credits command: ${sub}`)
    }
    if (value === undefined || extra.length > 0) {
      throw new UsageError('credits cap needs one value: a number, or none')
    }
    if (value === 'none' || value === 'off') cap = null
    else if (/^[1-9]\d{0,8}$/.test(value)) cap = Number(value)
    else {
      throw new UsageError(
        `credits cap ${value} is not a positive whole number, or none`
      )
    }
  }
  const { portal } = checkedConnectionOptions(values)
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  return creditsCommand(
    {
      env,
      file: options.hostsFile ?? hostsFilePath(env, platform),
      platform,
      ...(options.usageClient === undefined
        ? {}
        : { client: options.usageClient }),
      ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
      out: output.out,
      err: output.err,
    },
    {
      ...(portal === undefined ? {} : { portal }),
      json: values.json === true,
      ...(cap === undefined ? {} : { cap }),
    }
  )
}

function isParseArgsError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && code.startsWith('ERR_PARSE_ARGS_')
}
