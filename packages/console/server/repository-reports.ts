// Serves the drift reports of git repositories on the routes of
// src/reports.ts. Each repository gives one report, computed at its
// reference by the report cache of the MCP server: the report is computed
// again only when the commit of the reference changes, and a report already
// on disk replaces the computation. The branches that propose decisions get
// a report of their own, computed when the console asks for it.
import {
  createInventory,
  readDecisionMemory,
  runGit,
  type DecisionMemory,
} from '@compadr/engine'
import {
  COMPADR_CONFIG,
  parseCompadrConfig,
  type DriftReport,
  type Inventory,
} from '@compadr/format'
import { ReportCache, type ReportOptions } from '@compadr/mcp'
import type { ReportFolder } from '../dev/reports-api.ts'
import {
  summarize,
  type DecisionFile,
  type ReportList,
} from '../src/reports.ts'
import type {
  BranchChange,
  ReviewBase,
  ReviewLists,
  ReviewSummary,
} from '../src/reviews.ts'
import { attributeToPullRequests, type CommitLookup } from './attribution.ts'
import {
  consoleDrafts,
  type ConsoleDrafts,
  type DraftOptions,
} from './drafts.ts'
import type { ConsoleReports } from './http.ts'
import type { RecordSource } from './plain.ts'
import type { OpenPullRequest, PullRequestListing } from './pull-requests.ts'
import { baseBehind, featuresChangedBy, findReviews } from './reviews.ts'
import { unknownRepository } from './unknown-repository.ts'

function lastFolder(path: string): string {
  const trimmed = path.replace(/\/+$/, '')
  return trimmed.slice(trimmed.lastIndexOf('/') + 1)
}

/**
 * Identifiers of the repositories: the folder name, then `-2`, `-3` when
 * two repositories share it. An identifier keeps to the characters of the
 * report routes.
 */

/**
 * The text of the settings file of a branch, or '' when the branch has
 * none: it then has the default settings, as its report would. A read that
 * fails throws, so that the branch shows its error and not the defaults.
 */
async function settingsAt(
  repository: string,
  commit: string,
  file: string
): Promise<string> {
  const listed = await runGit(repository, 'ls-tree', [
    '--name-only',
    '--end-of-options',
    commit,
    '--',
    file,
  ])
  if (listed.trim() === '') return ''
  return runGit(repository, 'show', [`${commit}:${file}`])
}

export function repositoryIds(repositories: readonly string[]): string[] {
  const taken = new Set<string>()
  return repositories.map(repository => {
    const name =
      lastFolder(repository).replace(/[^A-Za-z0-9._-]/g, '-') || 'repository'
    const base = /^[A-Za-z0-9]/.test(name) ? name : `r${name}`
    let id = base
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
    taken.add(id)
    return id
  })
}

/** A branch under review, as the drafting of a decision reads it. */
export interface BranchSource {
  /** Identifier of the report of the repository. */
  repositoryId: string
  repository: string
  adrDir?: string
  /** Name of the branch, as a pull request names it. */
  branch: string
  commit: string
  /** The commit where the branch leaves the reference. */
  from: string
  /** The report of the branch, at `commit`. */
  report: DriftReport
}

/**
 * A branch under review without its report: what the outcome kept for its
 * change needs. The name and the ADR folder come from the report of the
 * repository, and the settings of the assist service from `compadr.yml` at
 * the commit of the branch, as its report would give them.
 */
export type KeptDraftSource = Omit<BranchSource, 'report'> & {
  report: Pick<DriftReport, 'repository' | 'assist'>
}

/**
 * A branch under review with the memory of its decisions in place of its
 * report: what the estimate of a draft reads. The request built from it is
 * the request built from the report of the branch.
 */
export type DraftEstimateSource = Omit<BranchSource, 'report'> & {
  report: DecisionMemory
}

/**
 * Reads the memory of the decisions of `repository` at `commit`, as
 * `readDecisionMemory` does.
 */
export type DecisionMemoryReader = (
  repository: string,
  options: { commit: string; adrDir?: string }
) => Promise<DecisionMemory>

export interface RepositoryReports extends ReportFolder {
  /**
   * Starts every computation, with the lookup of the pull requests, so that
   * the first page does not wait.
   */
  warm(): void
  /**
   * The branches that propose decisions, and those that change the code
   * without proposing one, in every repository. With `repositoryId`, the
   * branches of that repository only: the branches of the others stay as
   * the last list found them, so that a host can keep one list per
   * repository.
   */
  reviews(repositoryId?: string): Promise<ReviewLists & { problems: string[] }>
  /**
   * A branch of a branch report, compared with the reference, when it is
   * still ahead of it. Undefined for another report.
   */
  branchSource(id: string): Promise<BranchSource | undefined>
  /**
   * The same branch as `branchSource`, with the memory of its decisions and
   * without its report: the signals, the anchors and the audit of the
   * features are not computed. Two calls for the same commit of a branch
   * share one read while it runs. Undefined for another report.
   */
  draftEstimateSource(id: string): Promise<DraftEstimateSource | undefined>
  /**
   * The branches of the repository of report `id` that change the code
   * without proposing a record, as the last list of reviews found them,
   * without their reports. Undefined for a report that is not a repository.
   */
  keptDraftSources(
    id: string
  ): Promise<
    { reportId: string; source: () => Promise<KeptDraftSource> }[] | undefined
  >
  /** The local drafts of the repositories, unless the server has none. */
  drafts: ConsoleDrafts | null
  /**
   * A report of a repository or of one of its branches, and how to read its
   * records at its commit. Undefined for a draft or an unknown report.
   */
  recordSource(id: string): Promise<RecordSource | undefined>
  /**
   * The whole file of a decision, at the commit of the report of a
   * repository or of one of its branches. Undefined for a draft, an unknown
   * report or an unknown decision.
   */
  decisionFile(id: string, decision: number): Promise<DecisionFile | undefined>
  /**
   * The numbers of the decisions whose whole file holds `text`, literally
   * and in any case, at the commit of the report of a repository or of one
   * of its branches. Undefined for a draft or an unknown report.
   */
  searchDecisions(id: string, text: string): Promise<number[] | undefined>
  /**
   * The inventory of the documents of the repository, at the commit of the
   * report of a repository or of one of its branches. Undefined for a draft
   * or an unknown report.
   */
  inventory(id: string): Promise<Inventory | undefined>
  /** Set by the server when it can ask the assist service. */
  plain?: ConsoleReports['plain']
  hints?: ConsoleReports['hints']
  /** Set by the server when it can ask the assist service and keeps drafts. */
  draftDecision?: ConsoleReports['draftDecision']
}

/** How many files of decisions a search reads at once. */
const READS_AT_ONCE = 8

/** The files of the decisions of a report, in lower case, in its order. */
async function readDecisionTexts(
  source: RecordSource
): Promise<{ number: number; text: string }[]> {
  const decisions = source.report.decisions
  const texts: { number: number; text: string }[] = []
  for (let start = 0; start < decisions.length; start += READS_AT_ONCE) {
    const batch = decisions.slice(start, start + READS_AT_ONCE)
    const read = await Promise.all(
      batch.map(async decision => ({
        number: decision.number,
        text: (await source.read(decision.file)).toLowerCase(),
      }))
    )
    texts.push(...read)
  }
  return texts
}

/** A part of a report identifier, from a branch name. */
const idPart = (name: string) => name.replace(/[^A-Za-z0-9._-]/g, '-')

export function repositoryReports(
  options: readonly ReportOptions[],
  sources: {
    /**
     * The open pull requests of a repository, to name those of branches. A
     * listing that failed marks the branches of the repository, which keep
     * the pull requests of the previous reading.
     */
    pullRequests?: (
      repository: string
    ) => Promise<OpenPullRequest[] | PullRequestListing>
    /** The pull request of a commit, to name who approved or merged it. */
    commitPullRequest?: CommitLookup
    /** The local draft that the actions of correction fill. */
    drafts?: Omit<DraftOptions, 'generatorVersion' | 'locateWasm'>
    /**
     * The identifiers of the repositories, in the order of `options`, when
     * the caller keeps its own. They default to `repositoryIds`.
     */
    ids?: readonly string[]
    /**
     * Reads the memory of the decisions of a branch, for the estimate of a
     * draft. A host that computes outside its event loop gives its own. It
     * defaults to `readDecisionMemory` of the engine.
     */
    decisionMemory?: DecisionMemoryReader
  } = {}
): RepositoryReports {
  // The attributed copy of each report, made once per computed report. A
  // copy made while gh failed is made again on the next request.
  const attributed = new WeakMap<DriftReport, Promise<DriftReport>>()
  // The text of the files of decisions of each report, in lower case.
  const decisionTexts = new WeakMap<
    DriftReport,
    Promise<{ number: number; text: string }[]>
  >()
  // The inventory of the documents of each report, for its last commit.
  const inventories = new Map<
    string,
    { key: string; inventory: Promise<Inventory> }
  >()
  async function served(repository: string, cache: ReportCache) {
    const report = await cache.get()
    const lookup = sources.commitPullRequest
    if (lookup === undefined) return report
    let copy = attributed.get(report)
    if (copy === undefined) {
      const made = attributeToPullRequests(repository, report, lookup)
      copy = made.then(m => m.report)
      attributed.set(report, copy)
      const kept = copy
      void made.then(({ complete }) => {
        if (!complete && attributed.get(report) === kept) {
          attributed.delete(report)
        }
      })
    }
    return copy
  }
  if (sources.ids !== undefined && sources.ids.length !== options.length) {
    throw new Error('one identifier is needed for each repository')
  }
  const ids = [
    ...(sources.ids ?? repositoryIds(options.map(o => o.repository))),
  ]
  const repositories = options.map((o, i) => ({
    id: ids[i]!,
    options: o,
    cache: new ReportCache(o),
  }))
  const drafts =
    sources.drafts === undefined
      ? null
      : consoleDrafts(
          repositories.map(({ id, options: o, cache }) => ({
            id,
            repository: o.repository,
            ref: o.ref,
            adrDir: o.adrDir,
            commit: () => cache.commit(),
          })),
          {
            ...sources.drafts,
            generatorVersion: options[0]?.generatorVersion ?? '0.0.0',
            locateWasm: options[0]?.locateWasm,
          }
        )
  // The report of each branch under review, by report identifier. An
  // identifier stays the same for a branch while the server runs.
  const branchReports = new Map<string, ReportCache>()
  const branchIds = new Map<string, string>()
  // The full name of the branch of each branch report.
  const branchRefs = new Map<string, string>()
  // The reads of the memory of a branch under way, by report and commit.
  const memoryReads = new Map<string, Promise<DecisionMemory>>()
  const readMemory: DecisionMemoryReader =
    sources.decisionMemory ??
    ((repository, { commit, adrDir }) =>
      readDecisionMemory(repository, { ref: commit, adrDir }))
  // The repository of each branch report, by report identifier.
  const branchRepositories = new Map<string, string>()
  // The branch of each branch report, as the last list of reviews found it.
  const branchFound = new Map<
    string,
    {
      repository: (typeof repositories)[number]
      name: string
      commit: string
      from: string
      /** Whether the branch proposes a record. */
      proposes: boolean
    }
  >()

  function branchReportId(
    repository: (typeof repositories)[number],
    ref: string,
    name: string
  ): string {
    const key = `${repository.id}\0${ref}`
    let id = branchIds.get(key)
    if (id === undefined) {
      const base = `${repository.id}--${idPart(name)}`
      id = base
      for (
        let n = 2;
        branchReports.has(id) ||
        ids.includes(id) ||
        drafts?.isDraftReport(id) === true;
        n++
      ) {
        id = `${base}-${n}`
      }
      branchIds.set(key, id)
      branchReports.set(id, new ReportCache({ ...repository.options, ref }))
      branchRepositories.set(id, repository.options.repository)
      branchRefs.set(id, ref)
    }
    return id
  }

  // Identifiers asked for and not found since the last list of reviews: a
  // page that asks for them again does not read every branch again.
  const unknown = new Set<string>()
  // The last open pull requests that each repository listed, kept by the
  // process only: a listing that fails shows them again.
  const lastPullRequests = new Map<string, OpenPullRequest[]>()

  /** The pull requests of a repository, or the previous ones on a failure. */
  async function pullRequestsOf(
    repository: string
  ): Promise<{ list: OpenPullRequest[]; problem?: string }> {
    if (sources.pullRequests === undefined) return { list: [] }
    const listing = await sources.pullRequests(repository)
    const result = Array.isArray(listing)
      ? { ok: true as const, pullRequests: listing }
      : listing
    if (result.ok) {
      lastPullRequests.set(repository, result.pullRequests)
      return { list: result.pullRequests }
    }
    return {
      list: lastPullRequests.get(repository) ?? [],
      problem: result.problem,
    }
  }

  async function reviews(
    only?: (typeof repositories)[number],
    // A lookup of one report needs the branches, not their pull request.
    withPullRequests = only === undefined
  ): Promise<ReviewLists & { problems: string[] }> {
    unknown.clear()
    const found: ReviewSummary[] = []
    const changes: BranchChange[] = []
    const bases: ReviewBase[] = []
    const problems: string[] = []
    for (const repository of only === undefined ? repositories : [only]) {
      try {
        const { options: o } = repository
        const base = await repository.cache.commit()
        // Without a folder in the options, the report of the followed
        // reference gives the folder that the engine found.
        const adrDir =
          o.adrDir ?? (await repository.cache.get()).repository.adrDir
        // The reference of the options, as the report reads it: the count
        // needs no report, and a report that fails leaves the reviews.
        const ref = o.ref
        const [branches, pullRequestsRead, behind] = await Promise.all([
          findReviews(o.repository, adrDir, base),
          withPullRequests
            ? pullRequestsOf(o.repository)
            : Promise.resolve<{ list: OpenPullRequest[]; problem?: string }>({
                list: [],
              }),
          baseBehind(o.repository, ref, base),
        ])
        const pullRequests = pullRequestsRead.list
        const unreadablePullRequests = pullRequestsRead.problem !== undefined
        // The reader of the pull requests writes the reason of a failure
        // itself, once: the page asks again at each visit.
        if (behind !== undefined) {
          bases.push({ baseReportId: repository.id, ...behind })
        }
        // The declared features that each branch with an open pull request
        // changes: the page of a feature lists these pull requests. A report
        // that fails leaves the reviews, without the features.
        const withPullRequest = branches.filter(({ branch }) =>
          pullRequests.some(p => p.branch === branch.name)
        )
        let changed = new Map<string, string[]>()
        if (withPullRequest.length > 0) {
          try {
            changed = await featuresChangedBy(
              o.repository,
              withPullRequest,
              (await repository.cache.get()).features ?? []
            )
          } catch {
            // The branches then carry no feature, as on an older server.
          }
        }
        // The branches of the repository are replaced at once, after the
        // last wait: a request meanwhile reads the previous list. A branch
        // merged or removed since is no longer under review.
        for (const [id, known] of branchFound) {
          if (known.repository === repository) branchFound.delete(id)
        }
        for (const {
          branch,
          from,
          proposed,
          changesCode,
          lastCommitAt,
        } of branches) {
          const pr = pullRequests.find(p => p.branch === branch.name)
          const reportId = branchReportId(repository, branch.ref, branch.name)
          branchFound.set(reportId, {
            repository,
            name: branch.name,
            commit: branch.commit,
            from,
            proposes: proposed.length > 0,
          })
          const summary = {
            reportId,
            baseReportId: repository.id,
            branch: branch.name,
            commit: branch.commit,
            lastCommitAt,
            pullRequest:
              pr === undefined
                ? null
                : {
                    number: pr.number,
                    title: pr.title,
                    url: pr.url,
                    draft: pr.draft,
                  },
            ...(unreadablePullRequests
              ? { pullRequestUnreadable: true as const }
              : {}),
            ...(changed.has(branch.name)
              ? { features: changed.get(branch.name)! }
              : {}),
          }
          if (proposed.length > 0) found.push({ ...summary, proposed })
          else changes.push({ ...summary, changesCode: changesCode ?? true })
        }
      } catch (error) {
        problems.push(`${repository.id}: ${(error as Error).message}`)
      }
    }
    return { reviews: found, changes, bases, problems }
  }

  /**
   * Looks the branch of a branch report up when no list of reviews did yet:
   * only the identifier of a branch of a known repository is looked for,
   * once.
   */
  async function lookUpBranch(id: string): Promise<void> {
    const owner = repositories.find(r => id.startsWith(`${r.id}--`))
    if (!branchReports.has(id) && owner !== undefined && !unknown.has(id)) {
      await reviews(owner)
      if (!branchReports.has(id)) unknown.add(id)
    }
  }

  return {
    warm() {
      // The pull requests are looked up too, before the first page asks.
      for (const { options: o, cache } of repositories) {
        served(o.repository, cache).catch(() => {})
      }
    },
    async list() {
      const reports: ReportList['reports'] = []
      const problems: string[] = []
      const unreadable: string[] = []
      const followed: string[] = []
      for (const { id, cache } of repositories) {
        try {
          reports.push(summarize(id, await cache.get()))
          followed.push(id)
        } catch (error) {
          problems.push(`${id}: ${(error as Error).message}`)
          unreadable.push(id)
        }
      }
      // The draft of a repository follows it, under the same name.
      try {
        for (const { id, report } of (await drafts?.reports()) ?? []) {
          reports.push(summarize(id, report))
        }
      } catch (error) {
        problems.push(`drafts: ${(error as Error).message}`)
      }
      return { reports, problems, unreadable, repositories: followed }
    },
    drafts,
    reviews: repositoryId => {
      if (repositoryId === undefined) return reviews()
      const repository = repositories.find(r => r.id === repositoryId)
      return repository === undefined
        ? Promise.resolve({
            reviews: [],
            changes: [],
            problems: [unknownRepository(repositoryId)],
          })
        : reviews(repository, true)
    },
    async branchSource(id) {
      // The report first: it looks the branch up when no list did yet.
      const report = await this.get(id)
      const found = branchFound.get(id)
      if (report === undefined || found === undefined) return undefined
      // The report follows the branch: a commit pushed since the list moves
      // the change too.
      const commit = report.repository.commit
      if (commit !== found.commit) {
        await reviews(found.repository)
      }
      const now = branchFound.get(id)
      if (now === undefined || now.commit !== commit) return undefined
      return {
        repositoryId: now.repository.id,
        repository: now.repository.options.repository,
        adrDir: now.repository.options.adrDir,
        branch: now.name,
        commit,
        from: now.from,
        report,
      }
    },
    async draftEstimateSource(id) {
      if (drafts?.isDraftReport(id)) return undefined
      await lookUpBranch(id)
      const cache = branchReports.get(id)
      const found = branchFound.get(id)
      const ref = branchRefs.get(id)
      if (cache === undefined || found === undefined || ref === undefined) {
        return undefined
      }
      const { options: o } = found.repository
      // The commit of the branch now, as its report would read it.
      const commit = await cache.commit()
      const key = `${id}\0${commit}`
      let reading = memoryReads.get(key)
      if (reading === undefined) {
        reading = readMemory(o.repository, { commit, adrDir: o.adrDir })
        memoryReads.set(key, reading)
        const started = reading
        const forget = () => {
          if (memoryReads.get(key) === started) memoryReads.delete(key)
        }
        started.then(forget, forget)
      }
      const memory = await reading
      // A commit pushed since the list moves the change too.
      if (commit !== found.commit) await reviews(found.repository)
      const now = branchFound.get(id)
      if (now === undefined || now.commit !== commit) return undefined
      return {
        repositoryId: now.repository.id,
        repository: now.repository.options.repository,
        adrDir: now.repository.options.adrDir,
        branch: now.name,
        commit,
        from: now.from,
        // The memory names the reference the server follows, as the report.
        report: { ...memory, repository: { ...memory.repository, ref } },
      }
    },
    async keptDraftSources(id) {
      const repository = repositories.find(r => r.id === id)
      if (repository === undefined) return undefined
      // The report of the repository, as a page reads it: a portal that
      // computes its reports outside the event loop replaces `get`.
      const report = await this.get(id)
      if (report === undefined) return undefined
      const ofRepository = () =>
        [...branchFound].filter(([, b]) => b.repository === repository)
      // A page asks the list of reviews first; a server that restarted
      // since looks the branches up once.
      if (ofRepository().length === 0) await reviews(repository)
      const { adrDir } = report.repository
      const path = repository.options.repository
      // Each source reads compadr.yml of its branch when `keptDrafts` asks
      // for it, a few branches at a time.
      return ofRepository()
        .filter(([, b]) => !b.proposes)
        .map(([reportId, b]) => ({
          reportId,
          source: async (): Promise<KeptDraftSource> => ({
            repositoryId: repository.id,
            repository: path,
            adrDir: repository.options.adrDir,
            branch: b.name,
            commit: b.commit,
            from: b.from,
            report: {
              repository: { ...report.repository, commit: b.commit },
              // As the engine reads them: compadr.yml at the root of the
              // branch, else the one of the folder of the records.
              assist: parseCompadrConfig(
                (
                  await runGit(path, 'ls-tree', [
                    '--name-only',
                    '--end-of-options',
                    b.commit,
                    '--',
                    COMPADR_CONFIG,
                  ])
                ).trim() !== ''
                  ? await settingsAt(path, b.commit, COMPADR_CONFIG)
                  : await settingsAt(
                      path,
                      b.commit,
                      `${adrDir}/${COMPADR_CONFIG}`
                    )
              ).assist,
            },
          }),
        }))
    },
    async searchDecisions(id, text) {
      const source = await this.recordSource(id)
      if (source === undefined) return undefined
      // The files of a report do not change: they are read once per report.
      let files = decisionTexts.get(source.report)
      if (files === undefined) {
        files = readDecisionTexts(source)
        decisionTexts.set(source.report, files)
        const kept = files
        kept.catch(() => {
          if (decisionTexts.get(source.report) === kept) {
            decisionTexts.delete(source.report)
          }
        })
      }
      const wanted = text.toLowerCase()
      return (await files)
        .filter(file => file.text.includes(wanted))
        .map(file => file.number)
    },
    async decisionFile(id, decision) {
      const source = await this.recordSource(id)
      const found = source?.report.decisions.find(d => d.number === decision)
      if (source === undefined || found === undefined) return undefined
      return {
        path: found.file,
        commit: source.report.repository.commit,
        text: await source.read(found.file),
      }
    },
    async inventory(id) {
      if (drafts?.isDraftReport(id)) return undefined
      const report = await this.get(id)
      const path =
        repositories.find(r => r.id === id)?.options.repository ??
        branchRepositories.get(id)
      if (path === undefined || report === undefined) return undefined
      const { commit, adrDir, name } = report.repository
      // One inventory per report, computed once for its commit.
      const key = `${commit}\0${adrDir}`
      const known = inventories.get(id)
      if (known?.key === key) return known.inventory
      const inventory = createInventory(path, {
        ref: commit,
        adrDir,
        name,
        generatorVersion: options[0]?.generatorVersion ?? '0.0.0',
      })
      inventories.set(id, { key, inventory })
      inventory.catch(() => {
        if (inventories.get(id)?.inventory === inventory) inventories.delete(id)
      })
      return inventory
    },
    async recordSource(id) {
      if (drafts?.isDraftReport(id)) return undefined
      // The report first: it finds the branch of a branch report.
      const report = await this.get(id)
      const path =
        repositories.find(r => r.id === id)?.options.repository ??
        branchRepositories.get(id)
      if (path === undefined || report === undefined) return undefined
      const commit = report.repository.commit
      return {
        report,
        read: file => runGit(path, 'show', [`${commit}:${file}`]),
      }
    },
    async get(id) {
      if (drafts?.isDraftReport(id)) return drafts.report(id)
      const repository = repositories.find(r => r.id === id)
      if (repository !== undefined) {
        return served(repository.options.repository, repository.cache)
      }
      // A page opened on a branch report before the list of reviews.
      await lookUpBranch(id)
      const branch = branchReports.get(id)
      return branch === undefined
        ? undefined
        : served(branchRepositories.get(id)!, branch)
    },
  }
}
