// The deterministic half of an assist request: which decisions a model reads
// and how much of the change it sees, chosen from the drift report alone; and
// the guard that checks a suggestion against the request it answers.
import { createHash } from 'node:crypto'
import {
  ASSIST_SCHEMA_VERSION,
  compactDecisionsForFile,
  excludedFromAssist,
  isInForce,
  isOutOfForce,
  isRetired,
  normalizeRepositoryPath,
  quoteAppearsIn,
  type AcceptRequest,
  type AssistCodeExcerpt,
  type AssistDecision,
  type AssistRecord,
  type AssistRequest,
  type AssistSuggestion,
  type CheckRequest,
  type ConsolidateRequest,
  type DecisionStatus,
  type DraftRequest,
  type DriftReport,
  type PlainRequest,
} from '@compadr/format'
import { checkChange, parseUnifiedDiff } from './change.ts'
import { renderMemoryCard, type DecisionMemory } from './generated.ts'
import { closeDecisions, nextRecord, proposalOfDraft } from './propose.ts'
import { citedDecisions, declarationLine, isCode } from './read-corpus.ts'
import { maskSecrets, maskSecretsInDiff, secretFile } from './secrets.ts'

/** Decisions of a check request, at most. */
export const ASSIST_MAX_DECISIONS = 8
/** Characters of the Decision section of each decision (about 3 400 tokens). */
export const ASSIST_MAX_DECISION_CHARS = 12_000
/** Characters of the diff of a request (about 43 000 tokens). */
export const ASSIST_MAX_DIFF_CHARS = 150_000

export interface AssistBudget {
  maxDecisions?: number
  maxDecisionChars?: number
  maxDiffChars?: number
}

// What a model gains nothing from reading: documentation, translation
// catalogues, lock files and generated code. A GraphQL schema stays, since it
// is often written by hand. Files that hold secrets by their nature (`.env`,
// keys, certificates) never leave either.
const LOCK_FILES = /(?:^|\/)(?:[^/]+\.lock|package-lock\.json|pnpm-lock\.yaml)$/
const GENERATED =
  /(?:^|\/)(?:gql|generated|__generated__)\/|\.generated\.[^/]+$/
const CATALOGUES = /\.po$/

/** Whether a changed file is left out of the diff that a model reads. */
export function leftOutOfAssistDiff(path: string): boolean {
  return (
    !isCode(path) ||
    CATALOGUES.test(path) ||
    LOCK_FILES.test(path) ||
    GENERATED.test(path) ||
    secretFile(path)
  )
}

const FILE_START = /(?=^diff --git )/m
const HEADER_PATH = /^diff --git "?a\/.+?"? "?b\/(.+?)"?$/m
const FIRST_HUNK = /^@@ /m

export interface AssistDiff {
  diff: string
  /** Files that the budget left out. */
  omittedFiles: string[]
}

/**
 * The diff that a model reads: without the files it gains nothing from, with
 * only the header of a deleted file, with its secrets masked, and within the
 * budget. A file that does
 * not fit is left out whole and named in `omittedFiles`.
 */
export function assistDiff(
  diff: string,
  maxChars = ASSIST_MAX_DIFF_CHARS
): AssistDiff {
  const kept: string[] = []
  const omittedFiles: string[] = []
  let size = 0
  for (const part of diff.replace(/\r\n/g, '\n').split(FILE_START)) {
    const match = HEADER_PATH.exec(part)
    if (match === null) continue
    const path = normalizeRepositoryPath(match[1]!)
    if (leftOutOfAssistDiff(path)) continue
    let text = part
    if (/^deleted file mode /m.test(part)) {
      const hunk = FIRST_HUNK.exec(part)
      if (hunk) text = part.slice(0, hunk.index)
    }
    text = maskSecretsInDiff(text)
    if (size + text.length > maxChars) {
      omittedFiles.push(path)
      continue
    }
    kept.push(text)
    size += text.length
  }
  return { diff: kept.join(''), omittedFiles }
}

function repositoryOf(report: Pick<DriftReport, 'repository'>) {
  const { name, commit, adrDir } = report.repository
  return { name, commit, adrDir }
}

/** The Decision section and the amendment sections of a record, secrets masked. */
function decisionParts(
  report: DriftReport,
  number: number
): { decision: string; amendments: string } | null {
  const decision = report.decisions.find(d => d.number === number)
  if (decision?.text === undefined) return null
  return {
    decision: maskSecrets(
      decision.text.sections
        .map(section =>
          section.heading === null
            ? section.markdown
            : `### ${section.heading}\n${section.markdown}`
        )
        .join('\n\n')
    ),
    amendments: maskSecrets(
      (decision.text.amendments ?? [])
        .map(section => `## ${section.heading ?? ''}\n${section.markdown}`)
        .join('\n\n')
    ),
  }
}

const joinParts = (...parts: string[]) =>
  parts.filter(part => part !== '').join('\n\n')

/**
 * The Decision section of a record, then its amendment sections, as the
 * report keeps them, secrets masked. A dated amendment often holds the rule
 * that a change breaks.
 */
export function decisionText(
  report: DriftReport,
  number: number
): string | null {
  const parts = decisionParts(report, number)
  return parts === null ? null : joinParts(parts.decision, parts.amendments)
}

/**
 * The text of a decision within a budget of characters. An amendment is
 * newer than the Decision section and may change it, so a cut never takes
 * it whole: the amendments keep at least half of the budget, or all they
 * need, and the Decision section is cut first.
 */
function fitDecisionText(
  parts: { decision: string; amendments: string },
  maxChars: number
): { text: string; truncated: boolean } {
  const whole = joinParts(parts.decision, parts.amendments)
  if (whole.length <= maxChars) return { text: whole, truncated: false }
  if (parts.amendments === '' || parts.decision === '') {
    return { text: whole.slice(0, maxChars), truncated: true }
  }
  const separator = 2
  const forAmendments = Math.min(
    parts.amendments.length,
    Math.max(
      Math.floor(maxChars / 2),
      maxChars - parts.decision.length - separator
    )
  )
  const forDecision = Math.max(0, maxChars - forAmendments - separator)
  return {
    text: joinParts(
      parts.decision.slice(0, forDecision),
      parts.amendments.slice(0, forAmendments)
    ).slice(0, maxChars),
    truncated: true,
  }
}

/**
 * Decisions that the diff a model reads cites in the lines it keeps or adds
 * ("// keeps the cap (ADR 0004)"), in order of appearance, with the files
 * that cite each one. A removed line no longer binds the code.
 */
function citedInDiff(diff: string): Map<number, string[]> {
  const cited = new Map<number, string[]>()
  for (const part of diff.split(FILE_START)) {
    const header = HEADER_PATH.exec(part)
    const hunk = FIRST_HUNK.exec(part)
    if (header === null || hunk === null) continue
    const path = normalizeRepositoryPath(header[1]!)
    for (const line of part.slice(hunk.index).split('\n')) {
      if (!line.startsWith('+') && !line.startsWith(' ')) continue
      for (const number of citedDecisions(line.slice(1))) {
        const files = cited.get(number) ?? []
        if (!files.includes(path)) files.push(path)
        cited.set(number, files)
      }
    }
  }
  return cited
}

/**
 * What a model needs to say whether a change breaks a decision. The decisions
 * are those in force that the changed files fall under: first those that a
 * signal of the change names, then those in force that the diff cites, then
 * the heaviest links to the changed files.
 */
export function buildCheckRequest(
  report: DriftReport,
  diff: string,
  budget: AssistBudget = {}
): CheckRequest {
  const maxDecisions = budget.maxDecisions ?? ASSIST_MAX_DECISIONS
  const maxChars = budget.maxDecisionChars ?? ASSIST_MAX_DECISION_CHARS
  const files = parseUnifiedDiff(diff)
  const change = checkChange(report, files)

  const weights = new Map<number, number>()
  for (const file of files) {
    if (file.status === 'deleted' || leftOutOfAssistDiff(file.path)) continue
    for (const entry of compactDecisionsForFile(report, file.path).inForce) {
      weights.set(
        entry.decision,
        (weights.get(entry.decision) ?? 0) + entry.weight
      )
    }
  }
  const linked = new Map(change.inForce.map(entry => [entry.decision, entry]))
  // `sort` keeps the order of `checkChange` between equal weights.
  const byWeight = [...linked.keys()].sort(
    (a, b) => (weights.get(b) ?? 0) - (weights.get(a) ?? 0)
  )
  const signalled = change.signals
    .map(signal => signal.decision)
    .filter(number => linked.has(number))
  // A decision that the diff cites binds the change, even when the report
  // links it to none of its files yet.
  const sent = assistDiff(diff, budget.maxDiffChars)
  const byNumber = new Map(report.decisions.map(d => [d.number, d]))
  const cited: number[] = []
  for (const [number, citing] of citedInDiff(sent.diff)) {
    const decision = byNumber.get(number)
    if (decision === undefined || !isInForce(decision.status)) continue
    cited.push(number)
    if (!linked.has(number)) {
      const rule = decision.rule?.text
      linked.set(number, {
        decision: number,
        title: decision.title,
        ...(rule === undefined ? {} : { rule }),
        status: decision.status,
        scope: 'file',
        replaces: [],
        files: citing,
      })
    }
  }
  const chosen = [...new Set([...signalled, ...cited, ...byWeight])].slice(
    0,
    maxDecisions
  )
  const decisions: AssistDecision[] = chosen.map(number => {
    const entry = linked.get(number)!
    const { text, truncated } = fitDecisionText(
      decisionParts(report, number) ?? { decision: '', amendments: '' },
      maxChars
    )
    return {
      number,
      title: entry.title,
      status: entry.status,
      ...(entry.rule === undefined ? {} : { rule: maskSecrets(entry.rule) }),
      files: entry.files,
      weight: weights.get(number) ?? 0,
      text,
      truncated,
    }
  })
  return {
    kind: 'check',
    schemaVersion: ASSIST_SCHEMA_VERSION,
    repository: repositoryOf(report),
    memoryCard: maskSecrets(renderMemoryCard(report)),
    decisions,
    signals: change.signals.map(({ type, level, decision, path }) => ({
      type,
      level,
      decision,
      path,
    })),
    ...sent,
  }
}

/**
 * The chain that a consolidated rule reads, with the distance of each record
 * to the decision: the decision, the older ones it amends, and the newer ones
 * that amend it, each followed further in the same direction. A sibling
 * (another decision amended by an ancestor) stays out. A link counts on
 * either side: "Amends ADR-0008" in 0034, or "Amended by ADR-0034" in 0008.
 */
function chainDistances(
  report: DriftReport,
  number: number
): Map<number, number> {
  const byNumber = new Map(report.decisions.map(d => [d.number, d]))
  const distances = new Map<number, number>()
  if (!byNumber.has(number)) return distances
  distances.set(number, 0)
  const newer = new Map<number, Set<number>>()
  const older = new Map<number, Set<number>>()
  const link = (from: number, to: number) => {
    if (from <= to) return
    newer.set(to, (newer.get(to) ?? new Set()).add(from))
    older.set(from, (older.get(from) ?? new Set()).add(to))
  }
  for (const decision of report.decisions) {
    for (const n of decision.amends) link(decision.number, n)
    for (const n of decision.amendedBy) link(n, decision.number)
  }
  const follow = (next: (n: number) => number[]) => {
    let level = [number]
    const seen = new Set([number])
    for (let distance = 1; level.length > 0; distance++) {
      const following: number[] = []
      for (const n of level) {
        for (const m of next(n)) {
          if (seen.has(m) || !byNumber.has(m)) continue
          seen.add(m)
          following.push(m)
          distances.set(m, Math.min(distances.get(m) ?? distance, distance))
        }
      }
      level = following
    }
  }
  follow(n => [...(older.get(n) ?? [])])
  follow(n => [...(newer.get(n) ?? [])])
  return distances
}

/** Every decision of the amendment chain of a decision, by number. */
export function amendmentChain(report: DriftReport, number: number): number[] {
  return [...chainDistances(report, number).keys()].sort((a, b) => a - b)
}

/** Records of a consolidate request, at most. */
export const ASSIST_MAX_RECORDS = 8
/** Characters of the records of a consolidate request (about 34 000 tokens). */
export const ASSIST_MAX_RECORD_CHARS = 120_000

/** Reads a record of the analysed commit, by its path in the repository. */
export type ReadRecord = (file: string) => Promise<string>

async function recordOf(
  report: DriftReport,
  number: number,
  read: ReadRecord
): Promise<AssistRecord> {
  const decision = report.decisions.find(d => d.number === number)
  if (decision === undefined) {
    throw new Error(`Decision ${number} is not in the report.`)
  }
  return {
    number,
    file: decision.file,
    text: maskSecrets(await read(decision.file)),
  }
}

/**
 * The whole records of the amendment chain of a decision, within a budget.
 * The nearest records come first and, at the same distance, those that
 * replace a rule; a record that does not fit is named in `omittedRecords`.
 */
export async function buildConsolidateRequest(
  report: DriftReport,
  number: number,
  read: ReadRecord,
  budget: { maxRecords?: number; maxChars?: number } = {}
): Promise<ConsolidateRequest> {
  const maxRecords = budget.maxRecords ?? ASSIST_MAX_RECORDS
  const maxChars = budget.maxChars ?? ASSIST_MAX_RECORD_CHARS
  const distances = chainDistances(report, number)
  if (distances.size === 0) {
    throw new Error(`Decision ${number} is not in the report.`)
  }
  const replacing = new Set(
    (report.replacedRules ?? []).map(rule => rule.decision)
  )
  const order = [...distances.keys()].sort(
    (a, b) =>
      distances.get(a)! - distances.get(b)! ||
      Number(!replacing.has(a)) - Number(!replacing.has(b)) ||
      a - b
  )
  const records: AssistRecord[] = []
  const omittedRecords: number[] = []
  let size = 0
  for (const n of order) {
    const record = await recordOf(report, n, read)
    const fits =
      n === number ||
      (records.length < maxRecords && size + record.text.length <= maxChars)
    if (fits) {
      records.push(record)
      size += record.text.length
    } else {
      omittedRecords.push(n)
    }
  }
  return {
    kind: 'consolidate',
    schemaVersion: ASSIST_SCHEMA_VERSION,
    repository: repositoryOf(report),
    decision: number,
    records: records.sort((a, b) => a.number - b.number),
    omittedRecords: omittedRecords.sort((a, b) => a - b),
  }
}

/** One whole record, for a version in plain language. */
export async function buildPlainRequest(
  report: DriftReport,
  number: number,
  read: ReadRecord
): Promise<PlainRequest> {
  return {
    kind: 'plain',
    schemaVersion: ASSIST_SCHEMA_VERSION,
    repository: repositoryOf(report),
    record: await recordOf(report, number, read),
  }
}

/** Files of the code in an accept request, at most. */
export const ASSIST_MAX_ACCEPT_FILES = 12
/** Characters of the excerpts of an accept request (about 17 000 tokens). */
export const ASSIST_MAX_EXCERPT_CHARS = 60_000
/** Lines kept before and after each citation of the decision. */
const EXCERPT_BEFORE = 10
const EXCERPT_AFTER = 30

/** Lines of a file to show: a span, kept with the lines around it. */
interface Span {
  from: number
  to: number
}

/**
 * The windows of lines around the spans of a file, merged when they touch.
 * Each span keeps 10 lines before it and 30 after, as a citation does.
 */
function excerptsOf(path: string, text: string, spans: Span[]) {
  const all = text.split('\n')
  const windows: [number, number][] = []
  for (const span of [...spans].sort((a, b) => a.from - b.from)) {
    const from = Math.max(1, span.from - EXCERPT_BEFORE)
    const to = Math.min(all.length, span.to + EXCERPT_AFTER)
    const last = windows.at(-1)
    if (last !== undefined && from <= last[1] + 1)
      last[1] = Math.max(last[1], to)
    else windows.push([from, to])
  }
  return windows.map(([from, to]) => ({
    path,
    startLine: from,
    text: maskSecrets(all.slice(from - 1, to).join('\n')),
  }))
}

/** What the record of a decision cites in one file. */
type CitedCode = { lines: Span } | { symbol: string } | { head: true }

/**
 * The code that the record of a decision cites, by file, in the order of the
 * record: cited lines, the declaration of a symbol, or the start of a whole
 * file. A folder, a path that matches several files and a symbol declared in
 * several files give nothing.
 */
async function codeOfRecord(
  report: DriftReport,
  number: number,
  isFile: (path: string) => Promise<boolean>
): Promise<Map<string, CitedCode[]>> {
  const cited = new Map<string, CitedCode[]>()
  const add = (path: string, code: CitedCode) =>
    cited.set(path, [...(cited.get(path) ?? []), code])
  for (const reference of report.references) {
    if (reference.decision !== number) continue
    if (reference.kind === 'symbol') {
      const [only, ...others] = reference.declaredIn ?? []
      if (only !== undefined && others.length === 0) {
        add(only.file, { lines: { from: only.line, to: only.line } })
      }
      continue
    }
    if (reference.resolvedPaths.length !== 1) continue
    const path = reference.resolvedPaths[0]!
    if (reference.lines !== null) {
      add(path, {
        lines: { from: reference.lines.start, to: reference.lines.end },
      })
    } else if (reference.anchor !== null) {
      add(path, { symbol: reference.anchor.symbol })
    } else if (await isFile(path)) {
      add(path, { head: true })
    }
  }
  return cited
}

/**
 * The span of what a record cites in a file. An anchored symbol gives its
 * declaration, or the class that holds a method. When no line of the file
 * declares it, the record still cites the file: its start is sent, as for a
 * file cited whole.
 */
function spanOf(code: CitedCode, text: string): Span {
  if ('lines' in code) return code.lines
  if ('symbol' in code) {
    // `Pool.acquire`: the method, or else the class that holds it.
    for (const name of code.symbol.split('.').reverse()) {
      const line = declarationLine(text, name)
      if (line !== null) return { from: line, to: line }
    }
  }
  return { from: 1, to: 1 }
}

/**
 * A proposed decision and the code around it, for a recommendation: the
 * lines around each citation of the decision in the code, the files that cite
 * it most first, then the code that its record cites, in the order of the
 * record. Everything fits within a budget. Files that compadr.yml keeps from
 * the service never leave, nor do documentation, lock files and generated
 * code. `isFile` tells a file from a folder among the paths that the record
 * cites; without it, a path cited whole gives no excerpt.
 */
export async function buildAcceptRequest(
  report: DriftReport,
  number: number,
  read: ReadRecord,
  budget: { maxFiles?: number; maxChars?: number } = {},
  isFile: (path: string) => Promise<boolean> = () => Promise.resolve(false)
): Promise<AcceptRequest> {
  const maxFiles = budget.maxFiles ?? ASSIST_MAX_ACCEPT_FILES
  const maxChars = budget.maxChars ?? ASSIST_MAX_EXCERPT_CHARS
  const settings = report.assist ?? { semantic: false, exclude: [] }
  const sendable = (path: string) =>
    !leftOutOfAssistDiff(path) && !excludedFromAssist(settings, path)
  const cited = new Map<string, number[]>()
  for (const citation of report.citations) {
    if (citation.decision !== number || !citation.inCode) continue
    const path = normalizeRepositoryPath(citation.file)
    if (!sendable(path)) continue
    cited.set(path, [...(cited.get(path) ?? []), citation.line])
  }
  const fromRecord = new Map(
    [...(await codeOfRecord(report, number, isFile))].filter(([path]) =>
      sendable(path)
    )
  )
  const order = [
    ...[...cited.keys()].sort(
      (a, b) =>
        cited.get(b)!.length - cited.get(a)!.length || a.localeCompare(b)
    ),
    ...[...fromRecord.keys()].filter(path => !cited.has(path)),
  ]
  const code: AssistCodeExcerpt[] = []
  const omittedFiles: string[] = []
  let size = 0
  for (const path of order) {
    const text = await read(path)
    const spans = [
      ...(cited.get(path) ?? []).map(line => ({ from: line, to: line })),
      ...(fromRecord.get(path) ?? []).map(entry => spanOf(entry, text)),
    ]
    const excerpts = excerptsOf(path, text, spans)
    const length = excerpts.reduce((sum, e) => sum + e.text.length, 0)
    const files = new Set(code.map(e => e.path)).size
    if (files < maxFiles && size + length <= maxChars) {
      code.push(...excerpts)
      size += length
    } else {
      omittedFiles.push(path)
    }
  }
  return {
    kind: 'accept',
    schemaVersion: ASSIST_SCHEMA_VERSION,
    repository: repositoryOf(report),
    record: await recordOf(report, number, read),
    code,
    omittedFiles: omittedFiles.sort(),
  }
}

/**
 * A change and the decisions in force, for a draft record. The request reads
 * the memory of the decisions only: the one of `readDecisionMemory` gives the
 * same request as the drift report of the same commit.
 */
export function buildDraftRequest(
  report: DecisionMemory,
  diff: string,
  budget: AssistBudget = {},
  today: string = new Date().toISOString().slice(0, 10)
): DraftRequest {
  // The number of the record that the suggestion would add, as
  // `draftDecision` writes it: in a folder of records named by their date,
  // the rank of a record of the day.
  const next = nextRecord(report, 'decision', today)
  return {
    kind: 'draft',
    schemaVersion: ASSIST_SCHEMA_VERSION,
    repository: repositoryOf(report),
    memoryCard: maskSecrets(renderMemoryCard(report)),
    nextNumber: next.number,
    ...assistDiff(diff, budget.maxDiffChars),
  }
}

/** SHA-256 of a request, as Compadr sends it: the suggestion carries it back. */
export function assistInputHash(request: AssistRequest): string {
  return createHash('sha256').update(JSON.stringify(request)).digest('hex')
}

export type AssistProblemCode =
  | 'kind-mismatch'
  | 'input-hash-mismatch'
  | 'unknown-decision'
  | 'decision-not-in-force'
  | 'quote-not-found'
  | 'quote-unverified'
  | 'evidence-outside-change'
  | 'record-outside-chain'
  | 'record-not-accepted'
  | 'code-ref-outside-change'
  | 'evidence-not-sent'
  | 'amendments-missing'
  | 'close-decision'
  | 'section-not-sent'
  | 'relation-target'

export interface AssistProblem {
  /** `error` rejects the item; `notice` keeps it, for the reviewer to weigh. */
  level: 'error' | 'notice'
  code: AssistProblemCode
  /** The item of the suggestion, such as `findings[2]`; empty for the whole. */
  item: string
  message: string
}

export interface AssistVerdict {
  /** False when the suggestion as a whole does not answer the request. */
  ok: boolean
  problems: AssistProblem[]
}

/** Paths of the files of a diff, after the change. */
function diffFiles(diff: string): Set<string> {
  return new Set(parseUnifiedDiff(diff).map(file => file.path))
}

/**
 * Checks a suggestion against the request it answers and the report the
 * request was built from. Every number must name a decision of the report,
 * every quote must appear in the text that was sent, and every path of the
 * change must be one of its files. An extracted decision must name a section
 * that was sent, and each of its relations exactly one known target. The
 * guard never calls a model.
 */
export function verifySuggestion(
  request: AssistRequest,
  suggestion: AssistSuggestion,
  report: DriftReport
): AssistVerdict {
  const problems: AssistProblem[] = []
  const error = (code: AssistProblemCode, item: string, message: string) =>
    problems.push({ level: 'error', code, item, message })
  const notice = (code: AssistProblemCode, item: string, message: string) =>
    problems.push({ level: 'notice', code, item, message })

  if (suggestion.kind !== request.kind) {
    error(
      'kind-mismatch',
      '',
      `A ${suggestion.kind} suggestion does not answer a ${request.kind} request.`
    )
    return { ok: false, problems }
  }
  if (suggestion.provenance.inputHash !== assistInputHash(request)) {
    error('input-hash-mismatch', '', 'The suggestion answers another request.')
    return { ok: false, problems }
  }
  const decisions = new Map(report.decisions.map(d => [d.number, d]))
  // A finding names a decision in force. A drafted record may also amend or
  // replace a proposed decision, such as a record that its draft holds
  // already: a rejected, superseded or deprecated decision is refused there,
  // and the message gives what the record cannot do.
  const allowed = (
    item: string,
    number: number,
    refused: (status: DecisionStatus) => boolean,
    relation?: 'amend' | 'replace'
  ): boolean => {
    const decision = decisions.get(number)
    if (decision === undefined) {
      error('unknown-decision', item, `Decision ${number} does not exist.`)
      return false
    }
    if (refused(decision.status)) {
      error(
        'decision-not-in-force',
        item,
        relation === undefined
          ? `Decision ${number} is ${decision.status}.`
          : `Decision ${number} is ${decision.status}: a new record cannot ${relation} it.`
      )
      return false
    }
    return true
  }

  if (request.kind === 'check' && suggestion.kind === 'check') {
    const sent = new Map(request.decisions.map(d => [d.number, d]))
    const files = diffFiles(request.diff)
    suggestion.findings.forEach((finding, index) => {
      const item = `findings[${index}]`
      if (!allowed(item, finding.decision, s => !isInForce(s))) return
      const decision = sent.get(finding.decision)
      // A decision without text in the report was sent with an empty text.
      if (decision === undefined || decision.text === '') {
        notice(
          'quote-unverified',
          item,
          `The text of decision ${finding.decision} was not sent: its quote cannot be checked.`
        )
      } else if (
        !quoteAppearsIn(
          finding.quote,
          `${decision.text}\n${decision.rule ?? ''}`
        )
      ) {
        error(
          'quote-not-found',
          item,
          `The quote does not appear in decision ${finding.decision}.`
        )
      }
      if (!files.has(normalizeRepositoryPath(finding.evidence.path))) {
        error(
          'evidence-outside-change',
          item,
          `${finding.evidence.path} is not a file of the change.`
        )
      }
    })
  }

  if (request.kind === 'consolidate' && suggestion.kind === 'consolidate') {
    const records = new Map(request.records.map(r => [r.number, r.text]))
    const inChain = (item: string, numbers: number[]): boolean => {
      const outside = numbers.filter(n => !records.has(n))
      if (outside.length > 0) {
        error(
          'record-outside-chain',
          item,
          `Records ${outside.join(', ')} are not in the chain.`
        )
      }
      return outside.length === 0
    }
    suggestion.rules.forEach((rule, index) => {
      const item = `rules[${index}]`
      if (!inChain(item, rule.sources)) return
      const found = rule.sources.some(n =>
        quoteAppearsIn(rule.quote, records.get(n)!)
      )
      if (!found) {
        error(
          'quote-not-found',
          item,
          `The quote does not appear in records ${rule.sources.join(', ')}.`
        )
      }
    })
    // A record can amend a section of its own, such as a dated amendment:
    // then it replaces a rule of its own.
    suggestion.replaced.forEach((point, index) => {
      const item = `replaced[${index}]`
      if (!inChain(item, [point.record, point.replacedBy])) return
      // A proposed record changes no rule until a person accepts it. A
      // superseded or deprecated record did replace the rule in its time.
      const by = decisions.get(point.replacedBy)
      if (by !== undefined && !isInForce(by.status) && !isRetired(by.status)) {
        notice(
          'record-not-accepted',
          item,
          `Record ${point.replacedBy} is ${by.status}, not accepted: the rule it replaces stays in force.`
        )
      }
    })
    suggestion.conflicts.forEach((conflict, index) =>
      inChain(`conflicts[${index}]`, conflict.records)
    )
  }

  if (request.kind === 'draft' && suggestion.kind === 'draft') {
    suggestion.amends.forEach((n, index) =>
      allowed(`amends[${index}]`, n, isOutOfForce, 'amend')
    )
    suggestion.supersedes.forEach((n, index) =>
      allowed(`supersedes[${index}]`, n, isOutOfForce, 'replace')
    )
    const files = diffFiles(request.diff)
    suggestion.codeRefs.forEach((ref, index) => {
      // A model may write the path as code, between backticks.
      const path = normalizeRepositoryPath(
        ref.replace(/`/g, '').trim().split('#')[0]!.split(':')[0]!
      )
      if (!files.has(path)) {
        notice(
          'code-ref-outside-change',
          `codeRefs[${index}]`,
          `${ref} is not a file of the change.`
        )
      }
    })
    // A record that repeats a decision in force, or a proposed one, is
    // better as an amendment. A rejected decision is not amended.
    if (suggestion.notNeeded === null) {
      for (const close of closeDecisions(report, proposalOfDraft(suggestion))) {
        notice(
          'close-decision',
          'title',
          `Decision ${close.number} (${close.title}) shares ${close.shared.join(', ')}: amend it, if the change only details it.`
        )
      }
    }
  }

  if (request.kind === 'accept' && suggestion.kind === 'accept') {
    // The lines of the excerpts of each file, trimmed: a line of evidence
    // must be one of them, whole.
    const excerptLines = new Map<string, Set<string>>()
    for (const excerpt of request.code) {
      const set = excerptLines.get(excerpt.path) ?? new Set<string>()
      for (const line of excerpt.text.split('\n')) set.add(line.trim())
      excerptLines.set(excerpt.path, set)
    }
    suggestion.points.forEach((point, index) => {
      const item = `points[${index}]`
      if (!quoteAppearsIn(point.quote, request.record.text)) {
        error(
          'quote-not-found',
          item,
          `The quote does not appear in record ${request.record.number}.`
        )
        return
      }
      if (point.evidence === null) return
      const known = excerptLines.get(
        normalizeRepositoryPath(point.evidence.path)
      )
      const lines = point.evidence.text
        .split('\n')
        .map(line => line.trim())
        .filter(line => line !== '')
      const shown =
        known !== undefined &&
        lines.length > 0 &&
        lines.every(line => known.has(line))
      if (!shown) {
        error(
          'evidence-not-sent',
          item,
          `The evidence is not in the excerpts of ${point.evidence.path} that were sent.`
        )
      }
    })
    if (
      suggestion.recommendation === 'amend-then-accept' &&
      suggestion.amendments.length === 0
    ) {
      notice(
        'amendments-missing',
        'amendments',
        'The suggestion recommends to amend the record, and says not what to change.'
      )
    }
  }

  if (request.kind === 'extract' && suggestion.kind === 'extract') {
    const sent = new Map(request.sections.map(s => [s.anchor, s.text]))
    const anchors = new Set([
      ...sent.keys(),
      ...request.otherSections.map(section => section.anchor),
    ])
    const documents = new Set(request.inventory.map(d => d.path))
    // A blank target is no target: a model may write "" for null.
    const named = (target: string | null): target is string =>
      target !== null && target.trim() !== ''
    suggestion.decisions.forEach((decision, index) => {
      const item = `decisions[${index}]`
      const text = sent.get(decision.section)
      if (text === undefined) {
        error(
          'section-not-sent',
          item,
          `Section ${decision.section} is not a section that the request sent.`
        )
        return
      }
      if (!quoteAppearsIn(decision.quote, text)) {
        error(
          'quote-not-found',
          item,
          `The quote does not appear in section ${decision.section}.`
        )
      }
      // A relation names exactly one target, which the request knows: a
      // section of the document, sent or not, or a document of the
      // inventory. A document outside the inventory is named as free text.
      decision.relations.forEach((relation, r) => {
        const targets = [
          relation.section,
          relation.document,
          relation.other,
        ].filter(named)
        if (targets.length !== 1) {
          error(
            'relation-target',
            item,
            `relations[${r}] names ${targets.length} targets: a relation names exactly one.`
          )
        } else if (named(relation.section) && !anchors.has(relation.section)) {
          error(
            'relation-target',
            item,
            `relations[${r}] names section ${relation.section}, which the document does not hold.`
          )
        } else if (
          named(relation.document) &&
          !documents.has(normalizeRepositoryPath(relation.document))
        ) {
          error(
            'relation-target',
            item,
            `relations[${r}] names ${relation.document}, which is not a document of the inventory that was sent.`
          )
        }
      })
    })
  }

  return { ok: true, problems }
}
