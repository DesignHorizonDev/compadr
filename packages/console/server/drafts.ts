// The local drafts of each repository that the console serves. The actions
// of correction of the pages add their commit to one of them, through the
// draft store of the command line: the analysed repository is never
// written, and nothing leaves the machine. `compadr draft publish`
// publishes a draft. A repository may hold several named drafts; the pages
// fill the default one unless a request names another.
import {
  buildAcceptCorrection,
  buildCheckedCorrection,
  buildCorrection,
  buildInitCorrection,
  buildRulesCorrection,
  buildFeatureCorrection,
  checkDraftName,
  DraftStore,
  runCommand,
  type CommandRunner,
  type CommitAuthor,
  type Draft,
  type FollowedRecommendation,
  type InitStart,
} from '@compadr/cli/drafts'
import {
  createDriftReport,
  readDecisionRecords,
  runGit,
  type DecisionRecords,
  type LocateWasm,
} from '@compadr/engine'
import type { DriftReport } from '@compadr/format'
import { basename } from 'node:path'
import type {
  AcceptDecisionRequest,
  AnchorRequest,
  CheckRequest,
  DraftState,
  InitDraftRequest,
  ValidateRulesRequest,
  FeatureRequest,
} from '../src/drafts.ts'

export interface DraftRepository {
  /** Identifier of the report of the repository. */
  id: string
  repository: string
  /** The reference that the server follows. */
  ref: string
  adrDir?: string
  /** The commit of the reference, read at each call. */
  commit: () => Promise<string>
}

/**
 * The person who adds a commit, when the server knows who signed in: the
 * author of the commit, and the name recorded with a check.
 */
export interface DraftActor extends CommitAuthor {
  login: string
}

export interface DraftOptions {
  /** Name of the default draft of each repository. */
  name: string
  /** Folder of the drafts, as for `compadr --draft`. */
  cacheDir: string
  generatorVersion: string
  locateWasm?: LocateWasm
  run?: CommandRunner
  /** Computes the report of a tip; `createDriftReport` by default. Tests delay it. */
  createReport?: typeof createDriftReport
  /** The date of an acceptance or a validation; now by default. Tests fix it. */
  now?: () => Date
  /**
   * The rules that the assist service consolidated along the chain of a
   * decision of a repository, by the identifier of its report: the output of
   * `compadr assist consolidate`, read by the server and never taken from a
   * request. Undefined when there is none.
   */
  consolidation?: (repositoryId: string, decision: number) => unknown
}

/** A request that the draft cannot take: an unknown reference, for one. */
export class DraftRequestError extends Error {}

export interface ConsoleDrafts {
  /** Whether a report identifier is the report of a draft. */
  isDraftReport(id: string): boolean
  /**
   * A draft of the repository of a report, or undefined for none: the draft
   * that `draft` names, else the draft of a draft report, else the default.
   */
  state(reportId: string, draft?: string): Promise<DraftState | undefined>
  /**
   * Whether the draft that `state` would describe exists. It reads only
   * that draft: neither the other drafts nor any commit.
   */
  exists(reportId: string, draft?: string): Promise<boolean>
  check(
    reportId: string,
    request: CheckRequest,
    actor?: DraftActor
  ): Promise<DraftState>
  anchor(
    reportId: string,
    request: AnchorRequest,
    actor?: DraftActor
  ): Promise<DraftState>
  /** Accepts a proposed decision: its status becomes accepted, today. */
  accept(
    reportId: string,
    request: AcceptDecisionRequest,
    actor?: DraftActor
  ): Promise<DraftState>
  /**
   * Validates the rules in force of a feature, as the assist service
   * consolidated them: they go into features.yml.
   */
  validateRules(
    reportId: string,
    request: ValidateRulesRequest,
    actor?: DraftActor
  ): Promise<DraftState>
  /**
   * Writes the first record of a repository whose folder of records holds
   * none, dated today.
   */
  init(
    reportId: string,
    request: InitDraftRequest,
    actor?: DraftActor
  ): Promise<DraftState>
  /** Declares or corrects a feature: only its entry of features.yml changes. */
  feature(
    reportId: string,
    request: FeatureRequest,
    actor?: DraftActor
  ): Promise<DraftState>
  /**
   * The patch of a draft and the commit of its tip, or of one of its
   * commits. Undefined when the draft does not exist.
   */
  patch(
    reportId: string,
    draft: string,
    commit?: string
  ): Promise<{ state: DraftState; tip: string; patch: string } | undefined>
  /**
   * Pushes a draft and opens one pull request, if its tip is still
   * `expectedTip`: a commit added meanwhile was not reviewed.
   */
  publish(
    reportId: string,
    draft: string,
    request: {
      expectedTip: string
      branch: string
      title: string
      body: string
      /** False when a pull request already follows the branch. */
      openPullRequest: boolean
      /**
       * Checks again, in the queue of the repository, that the publication
       * is still allowed. It throws to refuse.
       */
      confirm?: () => Promise<void>
      /** `owner/name` on GitHub, when the origin does not say it. */
      github?: string
      /** Credentials of the push, and the opening of the pull request. */
      pushEnv?: Readonly<Record<string, string>>
      createPullRequest?: Parameters<
        DraftStore['publish']
      >[1]['createPullRequest']
    }
  ): Promise<{ pushedTo: string; pullRequest: string | null }>
  /**
   * Adds a record to a new draft that starts at the tip of a branch: its
   * pull request goes into the branch, where the record is reviewed with the
   * code. A draft of that name that exists already is refused, because the
   * record it holds waits for review.
   */
  propose(
    repositoryId: string,
    request: {
      name: string
      /** The tip of the branch, where the draft starts. */
      commit: string
      /** The branch that the pull request of the draft goes into. */
      branch: string
      /**
       * The report of the branch at `commit`, when the caller has it. The
       * draft starts at that commit, so it reuses the report instead of
       * computing it again.
       */
      report?: DriftReport
    },
    correct: (
      report: DriftReport,
      read: (file: string) => Promise<string>
    ) => Promise<Parameters<DraftStore['add']>[1]>,
    actor?: DraftActor
  ): Promise<DraftState>
  /** The report of the tip of a draft, by its report identifier. */
  report(id: string): Promise<DriftReport | undefined>
  /** The reports of the drafts that exist, for the list of reports. */
  reports(): Promise<{ id: string; report: DriftReport }[]>
}

/** The day of a date where the server runs, YYYY-MM-DD: a person accepts on their own day. */
function localDay(date: Date): string {
  const two = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`
}

// A model or a prompt version is a name: no space, no line break.
const PROVENANCE_NAME = /^[A-Za-z0-9][A-Za-z0-9._:@/-]{0,99}$/

/** The recommendation of a request, checked field by field; none when absent. */
function followedRecommendation(
  value: unknown
): FollowedRecommendation | undefined {
  if (value === undefined || value === null) return undefined
  const r = value as Record<string, unknown>
  if (
    typeof value !== 'object' ||
    r.recommendation !== 'accept' ||
    typeof r.model !== 'string' ||
    typeof r.promptVersion !== 'string' ||
    !PROVENANCE_NAME.test(r.model) ||
    !PROVENANCE_NAME.test(r.promptVersion)
  ) {
    throw new DraftRequestError(
      'recommendation must name an accept recommendation, its model and its prompt version'
    )
  }
  return {
    recommendation: 'accept',
    model: r.model,
    promptVersion: r.promptVersion,
  }
}

function strings(value: unknown, field: string): string[] {
  if (
    !Array.isArray(value) ||
    value.length === 0 ||
    !value.every(item => typeof item === 'string' && item !== '')
  ) {
    throw new DraftRequestError(`${field} must be a list of identifiers`)
  }
  return value as string[]
}

/** The start of a first template, as a request names it. */
type RequestedStart = { document: string } | { number: number }

/** The largest document that a first template copies, in characters. */
const MAX_START_DOCUMENT = 200_000

const DOCUMENT_EXTENSION = /\.(md|markdown|mdx|txt|adoc|rst)$/i

/** The start of a request, checked field by field; none when absent. */
function initStart(kind: string, value: unknown): RequestedStart | undefined {
  if (value === undefined || value === null) return undefined
  if (kind !== 'template') {
    throw new DraftRequestError('only a template takes a start')
  }
  const r = value as Record<string, unknown>
  if (typeof value === 'object' && typeof r.document === 'string') {
    const path = r.document
    const segments = path.split('/')
    if (
      path.startsWith('/') ||
      path.includes('\\') ||
      segments.some(s => s === '' || s === '.' || s === '..') ||
      !DOCUMENT_EXTENSION.test(path)
    ) {
      throw new DraftRequestError(
        'start.document must be the path of a text document of the repository'
      )
    }
    return { document: path }
  }
  if (
    typeof value === 'object' &&
    typeof r.number === 'number' &&
    Number.isInteger(r.number) &&
    r.number >= 1 &&
    r.number <= 9999
  ) {
    return { number: r.number }
  }
  throw new DraftRequestError('start must name a document or a decision number')
}

/** The start of a template, with the text of its document read at the tip. */
async function readStart(
  start: RequestedStart,
  report: DriftReport,
  read: (file: string) => Promise<string>
): Promise<InitStart> {
  if ('number' in start) return { kind: 'number', number: start.number }
  const path = start.document
  if (path.startsWith(`${report.repository.adrDir}/`)) {
    throw new DraftRequestError(
      `${path} is in the folder of the records, and a first record starts from a document outside it`
    )
  }
  let text: string
  try {
    text = await read(path)
  } catch {
    throw new DraftRequestError(`${path} is not a file of the repository`)
  }
  if (text.length > MAX_START_DOCUMENT) {
    throw new DraftRequestError(
      `${path} holds more than ${MAX_START_DOCUMENT} characters, and a first record copies a shorter document`
    )
  }
  return { kind: 'document', path, text }
}

export function consoleDrafts(
  repositories: readonly DraftRepository[],
  options: DraftOptions
): ConsoleDrafts {
  const run = options.run ?? runCommand
  const PREFIX = '--draft.'
  const reportIdOf = (repository: DraftRepository, name: string) =>
    `${repository.id}${PREFIX}${name}`
  const stores = new Map<string, Promise<DraftStore>>()
  const store = (repository: DraftRepository) => {
    let found = stores.get(repository.id)
    if (found === undefined) {
      found = DraftStore.open(repository.repository, options.cacheDir, run)
      stores.set(repository.id, found)
      found.catch(() => stores.delete(repository.id))
    }
    return found
  }
  // One write at a time in each clone, whatever the draft.
  const queues = new Map<string, Promise<unknown>>()
  function queued<T>(repository: DraftRepository, work: () => Promise<T>) {
    const previous = queues.get(repository.id) ?? Promise.resolve()
    const next = previous.then(work, work)
    queues.set(
      repository.id,
      next.catch(() => {})
    )
    return next
  }
  // The report of each tip, by commit, and the reports already computed.
  const tips = new Map<string, Promise<DriftReport>>()
  const ready = new Map<string, DriftReport>()

  /** A valid draft name, or null. */
  function validName(name: string): string | null {
    try {
      return checkDraftName(name)
    } catch {
      return null
    }
  }

  /**
   * The repository of a report, and the draft that the report names: a
   * draft report names its draft, the report of the repository none.
   */
  function owner(
    reportId: string
  ): { repository: DraftRepository; name: string | null } | undefined {
    for (const repository of repositories) {
      if (reportId === repository.id) return { repository, name: null }
      const prefix = `${repository.id}${PREFIX}`
      if (reportId.startsWith(prefix)) {
        const name = validName(reportId.slice(prefix.length))
        if (name !== null) return { repository, name }
      }
    }
    return undefined
  }

  async function tipReport(
    repository: DraftRepository,
    draft: Draft
  ): Promise<DriftReport> {
    const drafts = await store(repository)
    const tip = (
      await runGit(drafts.clone, 'rev-parse', [`${draft.branch}^{commit}`])
    ).trim()
    return reportAt(repository, draft, tip)
  }

  /** The report of a commit of the draft, computed once. */
  async function reportAt(
    repository: DraftRepository,
    draft: Draft,
    tip: string
  ): Promise<DriftReport> {
    const drafts = await store(repository)
    let report = tips.get(tip)
    if (report === undefined) {
      report = (options.createReport ?? createDriftReport)(drafts.clone, {
        ref: tip,
        adrDir: repository.adrDir,
        name: basename(repository.repository),
        generatorVersion: options.generatorVersion,
        locateWasm: options.locateWasm,
      }).then(computed => {
        const kept = {
          ...computed,
          repository: { ...computed.repository, ref: draft.branch },
        }
        ready.set(tip, kept)
        return kept
      })
      tips.set(tip, report)
      report.catch(() => tips.delete(tip))
    }
    return report
  }

  async function state(
    repository: DraftRepository,
    name: string
  ): Promise<DraftState> {
    const drafts = await store(repository)
    const all = await drafts.list()
    const summaries = []
    for (const other of all) {
      const commits = await drafts.commits(other)
      summaries.push({
        name: other.name,
        reportId: reportIdOf(repository, other.name),
        commits: commits.length,
        authors: [...new Set(commits.map(c => c.author))],
      })
    }
    const draft = all.find(d => d.name === name) ?? null
    return {
      name,
      repository: repository.repository,
      baseReportId: repository.id,
      reportId: draft === null ? null : reportIdOf(repository, name),
      base: draft?.base ?? null,
      baseBranch: draft?.baseBranch ?? null,
      commits:
        draft === null
          ? []
          : (await drafts.commits(draft)).map(
              ({ commit, subject, author, authorEmail }) => ({
                commit,
                subject,
                author,
                authorEmail,
              })
            ),
      drafts: summaries,
    }
  }

  /** The draft, created at the commit that the server follows. */
  async function open(
    repository: DraftRepository,
    name: string
  ): Promise<{ draft: Draft; created: boolean }> {
    const drafts = await store(repository)
    return drafts.open(name, async () => {
      const commit = await repository.commit()
      const branch = (
        await runGit(repository.repository, 'rev-parse', [
          '--abbrev-ref',
          repository.ref,
        ]).catch(() => 'HEAD')
      ).trim()
      return {
        commit,
        baseBranch:
          branch === 'HEAD' || branch === ''
            ? null
            : branch.replace(/^origin\//, ''),
      }
    })
  }

  /** The draft that a request names, else the one of its report, else the default. */
  function draftName(fromReport: string | null, requested: unknown): string {
    if (requested !== undefined && requested !== null && requested !== '') {
      if (typeof requested !== 'string') {
        throw new DraftRequestError('draft must be the name of a draft')
      }
      return checkDraftName(requested)
    }
    return fromReport ?? options.name
  }

  /**
   * The records of the tip of a draft and their citations: from the report
   * of the tip when the server has it, else read without the signals, which
   * costs a fraction of a report.
   */
  async function tipRecords(
    repository: DraftRepository,
    draft: Draft
  ): Promise<DecisionRecords> {
    const drafts = await store(repository)
    const tip = (
      await runGit(drafts.clone, 'rev-parse', [`${draft.branch}^{commit}`])
    ).trim()
    // A report still being computed would make the acceptance wait for the
    // signals: only a report that is ready serves.
    const known = ready.get(tip)
    if (known !== undefined) return known
    const records = await readDecisionRecords(drafts.clone, {
      ref: tip,
      adrDir: repository.adrDir,
      name: basename(repository.repository),
    })
    return {
      ...records,
      repository: { ...records.repository, ref: draft.branch },
    }
  }

  /** A correction built from what `addFrom` reads at the tip of a draft. */
  type Correct<R> = (
    repository: DraftRepository,
    draft: Draft,
    report: R,
    read: (file: string) => Promise<string>
  ) => Promise<Parameters<DraftStore['add']>[1]>

  /** Adds the correction that `correct` builds from the report of the tip. */
  function add(
    reportId: string,
    requested: unknown,
    author: CommitAuthor | undefined,
    correct: Correct<DriftReport>
  ): Promise<DraftState> {
    return addFrom(tipReport, reportId, requested, author, correct)
  }

  /**
   * Adds the correction that `correct` builds from the tip of the draft, as
   * `tipOf` reads it.
   */
  async function addFrom<R extends DecisionRecords>(
    tipOf: (repository: DraftRepository, draft: Draft) => Promise<R>,
    reportId: string,
    requested: unknown,
    author: CommitAuthor | undefined,
    correct: Correct<R>
  ): Promise<DraftState> {
    const found = owner(reportId)
    if (found === undefined) {
      throw new DraftRequestError(`no repository for the report ${reportId}`)
    }
    const { repository } = found
    const name = draftName(found.name, requested)
    return queued(repository, async () => {
      const drafts = await store(repository)
      const { draft, created } = await open(repository, name)
      try {
        const report = await tipOf(repository, draft)
        const tip = report.repository.commit
        const correction = await correct(repository, draft, report, file =>
          runGit(drafts.clone, 'show', [`${tip}:${file}`])
        )
        await drafts.add(draft, correction, author)
      } catch (error) {
        // A refused first correction leaves no empty draft behind.
        if (created) await drafts.discard(draft).catch(() => {})
        throw error
      }
      return state(repository, name)
    })
  }

  const authorOf = (actor: DraftActor | undefined): CommitAuthor | undefined =>
    actor === undefined ? undefined : { name: actor.name, email: actor.email }

  return {
    isDraftReport: id => owner(id)?.name != null,

    async state(reportId, draft) {
      const found = owner(reportId)
      return found === undefined
        ? undefined
        : state(found.repository, draftName(found.name, draft))
    },

    async exists(reportId, draft) {
      const found = owner(reportId)
      if (found === undefined) return false
      const name = draftName(found.name, draft)
      const drafts = await store(found.repository)
      // As the list of `state`, a draft that cannot be read is absent.
      return (await drafts.get(name).catch(() => null)) !== null
    },

    check: (reportId, request, actor) => {
      const references = strings(request.references, 'references')
      const by = typeof request.by === 'string' ? request.by.trim() : ''
      return add(
        reportId,
        request.draft,
        authorOf(actor),
        async (repository, draft, report, read) => {
          const drafts = await store(repository)
          // The commits of a draft change records only: the code checked is
          // the code of its start.
          const seconds = (
            await runGit(drafts.clone, 'log', [
              '-1',
              '--format=%ct',
              draft.base,
            ])
          ).trim()
          const user = (
            await run('git', [
              '-C',
              repository.repository,
              'config',
              '--get',
              'user.name',
            ]).catch(() => '')
          ).trim()
          return buildCheckedCorrection(
            repository.repository,
            report,
            {
              references,
              at: `${new Date(Number(seconds) * 1000).toISOString().slice(0, 19)}Z`,
              // A person signed in checks under their own name, whatever
              // the request says.
              by: actor?.login ?? (by || user || undefined),
            },
            read
          )
        }
      )
    },

    anchor: (reportId, request, actor) => {
      const references = strings(request.references, 'references')
      return add(
        reportId,
        request.draft,
        authorOf(actor),
        (repository, _draft, report, read) =>
          buildCorrection(
            repository.repository,
            report,
            { references, withLines: request.withLines === true },
            read
          )
      )
    },

    accept: (reportId, request, actor) => {
      if (
        typeof request.decision !== 'number' ||
        !Number.isInteger(request.decision)
      ) {
        throw new DraftRequestError('decision must be the number of a decision')
      }
      const followed = followedRecommendation(request.recommendation)
      // The acceptance reads the records and their citations, not the
      // signals.
      return addFrom(
        tipRecords,
        reportId,
        request.draft,
        authorOf(actor),
        (repository, _draft, report, read) =>
          buildAcceptCorrection(
            repository.repository,
            report,
            {
              decision: request.decision,
              date: localDay(options.now?.() ?? new Date()),
              ...(followed === undefined ? {} : { recommendation: followed }),
            },
            read
          )
      )
    },

    init: (reportId, request, actor) => {
      const kind = request.kind
      if (kind !== 'template' && kind !== 'classic') {
        throw new DraftRequestError('kind must be template or classic')
      }
      const start = initStart(kind, request.start)
      return add(
        reportId,
        request.draft,
        authorOf(actor),
        async (repository, _draft, report, read) =>
          buildInitCorrection(repository.repository, report, {
            kind,
            today: localDay(options.now?.() ?? new Date()),
            ...(start === undefined
              ? {}
              : { start: await readStart(start, report, read) }),
          })
      )
    },

    feature: (reportId, request, actor) => {
      const { feature, label, description, paths, main } = request
      if (
        typeof feature !== 'string' ||
        typeof label !== 'string' ||
        typeof description !== 'string' ||
        !Array.isArray(paths) ||
        !paths.every(path => typeof path === 'string') ||
        (main !== null && !Number.isInteger(main))
      ) {
        throw new DraftRequestError(
          'a feature needs its identifier, label, description, paths and main decision'
        )
      }
      // Once the draft holds a glossary, its report proposes no feature from
      // the code: a proposal comes from the report of the start of the draft.
      const tipOf = async (repository: DraftRepository, draft: Draft) => {
        const tip = await tipReport(repository, draft)
        if (tip.features?.some(f => f.id === feature)) return tip
        const start = await reportAt(repository, draft, draft.base)
        const proposal = start.features?.find(
          f => f.id === feature && f.source === 'proposed'
        )
        return proposal === undefined
          ? tip
          : { ...tip, features: [...(tip.features ?? []), proposal] }
      }
      return addFrom(
        tipOf,
        reportId,
        request.draft,
        authorOf(actor),
        (repository, _d, report, read) =>
          buildFeatureCorrection(repository.repository, report, request, file =>
            read(file).catch(() => null)
          )
      )
    },

    validateRules: (reportId, request, actor) => {
      const feature = request.feature
      if (typeof feature !== 'string' || feature === '') {
        throw new DraftRequestError(
          'feature must be the identifier of a feature'
        )
      }
      return add(
        reportId,
        request.draft,
        authorOf(actor),
        async (repository, _draft, report, read) => {
          // Only a declared feature with a main decision has rules to read:
          // otherwise the command says why, before any file is read.
          const found = report.features?.find(f => f.id === feature)
          const main =
            found?.source === 'declared' && found.main !== null
              ? found.main
              : null
          let suggestion: unknown
          if (main !== null) {
            try {
              suggestion = await options.consolidation?.(repository.id, main)
            } catch (error) {
              // A file of the folder that a person can fix.
              throw new DraftRequestError((error as Error).message)
            }
            if (suggestion === undefined) {
              throw new DraftRequestError(
                `no consolidation of ADR ${String(main).padStart(4, '0')} for this repository: run compadr assist consolidate --decision ${main} --out <findings-dir>/${repository.id}.consolidate-${main}.json`
              )
            }
          }
          // An unknown feature, or one without a main decision: the command
          // says why.
          return buildRulesCorrection(
            repository.repository,
            report,
            feature,
            suggestion,
            {},
            read,
            file => read(file).catch(() => null),
            localDay(options.now?.() ?? new Date())
          )
        }
      )
    },

    propose(repositoryId, request, correct, actor) {
      const repository = repositories.find(r => r.id === repositoryId)
      if (repository === undefined) {
        throw new DraftRequestError(
          `no repository for the report ${repositoryId}`
        )
      }
      const name = checkDraftName(request.name)
      return queued(repository, async () => {
        const drafts = await store(repository)
        const { draft, created } = await drafts.open(name, () =>
          Promise.resolve({
            commit: request.commit,
            baseBranch: request.branch,
          })
        )
        if (!created) {
          throw new DraftRequestError(
            `the draft ${name} exists already: review it on the Draft changes page, then publish or discard it`
          )
        }
        // The report of the branch serves this correction only. It may carry
        // what the server added for the branch, such as its pull requests, so
        // it never becomes the cached report of the tip of the draft.
        const known = request.report
        const reused =
          known !== undefined &&
          known.repository.commit === request.commit &&
          // Without a folder set, both reports find the same one at that commit.
          (repository.adrDir === undefined ||
            known.repository.adrDir === repository.adrDir)
            ? {
                ...known,
                repository: { ...known.repository, ref: draft.branch },
              }
            : undefined
        try {
          const report = reused ?? (await tipReport(repository, draft))
          const tip = report.repository.commit
          const correction = await correct(report, file =>
            runGit(drafts.clone, 'show', [`${tip}:${file}`])
          )
          await drafts.add(draft, correction, authorOf(actor))
        } catch (error) {
          // A refused record leaves no empty draft behind.
          await drafts.discard(draft).catch(() => {})
          throw error
        }
        return state(repository, name)
      })
    },

    async patch(reportId, name, commit) {
      const found = owner(reportId)
      if (found === undefined) return undefined
      const checked = checkDraftName(name)
      const drafts = await store(found.repository)
      const draft = await drafts.get(checked)
      if (draft === null) return undefined
      return {
        state: await state(found.repository, checked),
        tip: await drafts.tip(draft),
        patch: await drafts.diff(draft, commit),
      }
    },

    async publish(reportId, name, request) {
      const found = owner(reportId)
      if (found === undefined) {
        throw new DraftRequestError(`no repository for the report ${reportId}`)
      }
      const { repository } = found
      const checked = checkDraftName(name)
      return queued(repository, async () => {
        const drafts = await store(repository)
        const draft = await drafts.get(checked)
        if (draft === null) {
          throw new DraftRequestError(`no draft ${checked}`)
        }
        if ((await drafts.tip(draft)) !== request.expectedTip) {
          throw new DraftRequestError(
            `draft ${checked} changed since its review: review it again`
          )
        }
        await request.confirm?.()
        return drafts.publish(draft, {
          branch: request.branch,
          openPullRequest: request.openPullRequest,
          ...(request.github ? { github: request.github } : {}),
          ...(request.pushEnv ? { pushEnv: request.pushEnv } : {}),
          ...(request.createPullRequest
            ? { createPullRequest: request.createPullRequest }
            : {}),
          base: draft.baseBranch,
          title: request.title,
          body: request.body,
        })
      })
    },

    async report(id) {
      const found = owner(id)
      if (found?.name == null) return undefined
      const draft = await (await store(found.repository)).get(found.name)
      return draft === null ? undefined : tipReport(found.repository, draft)
    },

    async reports() {
      const found: { id: string; report: DriftReport }[] = []
      for (const repository of repositories) {
        for (const draft of await (await store(repository)).list()) {
          found.push({
            id: reportIdOf(repository, draft.name),
            report: await tipReport(repository, draft),
          })
        }
      }
      return found
    },
  }
}
