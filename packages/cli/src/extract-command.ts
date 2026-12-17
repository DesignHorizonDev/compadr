// `compadr assist extract`: the decisions that a document holds, proposed by
// the assist service and written into a local draft as records with the
// status proposed. The requests of a document leave one after the other.
// The records of a request are committed to the draft as soon as its answer
// passed the guard, so a failure keeps the records of the earlier requests.
import { createInterface } from 'node:readline'
import type { Readable } from 'node:stream'
import {
  draftExtractedDecisions,
  recordLanguage,
  verifySuggestion,
  withProposedFeatures,
  type ExtractedRecord,
  type ExtractSource,
} from '@compadr/engine'
import {
  AssistServiceError,
  keepAccepted,
  type AssistClient,
} from '@compadr/assist'
import type {
  AssistEstimate,
  DriftReport,
  ExtractRequest,
  ExtractSuggestion,
} from '@compadr/format'
import { shellArgument } from './first-steps.ts'
import type { Correction } from './publish.ts'
import { terminalText } from './terminal.ts'

export interface ExtractOutput {
  out: (line: string) => void
  err: (line: string) => void
}

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`

const credits = (count: number) => plural(count, 'AI credit')

/**
 * The line that the message of a commit carries to say which request of
 * which document its records answer. The command reads it back to send no
 * request twice into one draft.
 */
const MARKER = 'Extract-Source:'
const MARKER_LINE = /^Extract-Source: (.+) (\d+)\/(\d+)$/m

export function extractMarker(
  document: string,
  part: ExtractRequest['part']
): string {
  return `${MARKER} ${document} ${part.index}/${part.of}`
}

/**
 * The ranks of the requests of `document` whose records the commits of a
 * draft hold already, from the bodies of their messages.
 */
export function extractedParts(
  bodies: readonly string[],
  document: string
): number[] {
  const parts = new Set<number>()
  for (const body of bodies) {
    const match = MARKER_LINE.exec(body)
    if (match !== null && match[1] === document) parts.add(Number(match[2]))
  }
  return [...parts].sort((a, b) => a - b)
}

/** The cost of the requests of a document, from the estimate of each one. */
export interface ExtractEstimate {
  /** Probable cost of the requests; null when the service gives no estimate. */
  credits: number | null
  /**
   * Cost of the requests at most; null when the estimate of a request
   * leaves it out.
   */
  maxCredits: number | null
  /**
   * Credits left for the month: a number, null without a cap, and undefined
   * when the service gives no estimate.
   */
  remaining: number | null | undefined
  /**
   * Whether the service says, for one request at least, that the credits
   * left do not cover a call that uses credits.
   */
  insufficient: boolean
}

/**
 * Adds up the estimates of the requests of a document. The credits left are
 * the lowest value that an estimate gives.
 */
export function extractEstimate(
  estimates: readonly (AssistEstimate | null)[]
): ExtractEstimate {
  const known = estimates.filter(
    (estimate): estimate is AssistEstimate => estimate !== null
  )
  if (known.length === 0 || known.length < estimates.length) {
    return {
      credits: null,
      maxCredits: null,
      remaining: undefined,
      insufficient: false,
    }
  }
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0)
  const limits = known
    .map(estimate => estimate.remaining)
    .filter((remaining): remaining is number => remaining !== null)
  return {
    credits: sum(known.map(estimate => estimate.credits)),
    maxCredits: known.every(estimate => estimate.maxCredits !== undefined)
      ? sum(known.map(estimate => estimate.maxCredits!))
      : null,
    remaining: limits.length === 0 ? null : Math.min(...limits),
    // An answer already kept uses no credit, whatever the credits left.
    insufficient: known.some(
      estimate => estimate.sufficient === false && !estimate.replay
    ),
  }
}

/** What a person reads before the requests leave. */
export function estimateLines(
  document: string,
  requests: readonly ExtractRequest[],
  estimate: ExtractEstimate
): string[] {
  const sections = requests.reduce((sum, r) => sum + r.sections.length, 0)
  const lines = [
    `${document}: ${plural(requests.length, 'request')} to send, ${plural(sections, 'section')}.`,
  ]
  if (estimate.credits === null) {
    lines.push('The assist service gives no estimate: the cost is not known.')
    return lines
  }
  lines.push(`Estimated cost: ${credits(estimate.credits)}.`)
  if (estimate.maxCredits !== null) {
    lines.push(`Cost at most: ${credits(estimate.maxCredits)}.`)
  }
  lines.push(
    estimate.remaining === null || estimate.remaining === undefined
      ? 'Credits left: no cap.'
      : `Credits left: ${estimate.remaining}.`
  )
  return lines
}

/**
 * Why the requests do not leave, or null. When every estimate gives a cost
 * at most, the sum of these costs must fit in the credits left. Otherwise
 * the command compares no credits, as for the other kinds: it holds the
 * requests back only when the service says that the credits left do not
 * cover a call, and the service decides when a call arrives.
 */
export function beyondCredits(estimate: ExtractEstimate): string | null {
  const { remaining } = estimate
  if (estimate.maxCredits !== null) {
    return typeof remaining === 'number' && estimate.maxCredits > remaining
      ? `the cost at most (${credits(estimate.maxCredits)}) exceeds the credits left (${remaining})`
      : null
  }
  return estimate.insufficient
    ? 'the assist service says that the credits left do not cover a request'
    : null
}

/** Asks a question on the terminal and reads one line: `y` or `yes` agrees. */
export async function askYes(
  input: Readable,
  out: (line: string) => void,
  question: string
): Promise<boolean> {
  out(`${question} [y/N]`)
  const rl = createInterface({ input, terminal: false })
  try {
    const next = await rl[Symbol.asyncIterator]().next()
    return next.done !== true && /^(?:y|yes)$/i.test(next.value.trim())
  } finally {
    rl.close()
  }
}

const TEXTS = {
  en: {
    title: (count: number, document: string) =>
      `docs(adr): propose ${plural(count, 'decision')} of ${document}`,
    body: (
      document: string,
      part: ExtractRequest['part'],
      model: string,
      prompt: string
    ) =>
      `The assist service read ${document} (request ${part.index} of ${part.of}; ${model}, ${prompt}) and proposed these records. Each record stays proposed: a person reviews it, writes its context and its consequences, and accepts the decision later.`,
  },
  fr: {
    title: (count: number, document: string) =>
      `docs(adr): proposer ${plural(count, 'décision')} de ${document}`,
    body: (
      document: string,
      part: ExtractRequest['part'],
      model: string,
      prompt: string
    ) =>
      `Le service d'assistance a lu ${document} (demande ${part.index} sur ${part.of} ; ${model}, ${prompt}) et a proposé ces ADR. Chaque ADR reste proposé : une personne le relit, écrit son contexte et ses conséquences, puis accepte la décision plus tard.`,
  },
}

/** The commit that adds the records of one request to a draft. */
export function buildExtractCorrection(
  repository: string,
  report: DriftReport,
  request: ExtractRequest,
  suggestion: ExtractSuggestion,
  records: readonly ExtractedRecord[]
): Correction {
  const texts = TEXTS[recordLanguage(report)]
  const document = request.document.path
  const commit = report.repository.commit
  return {
    repository,
    commit,
    branch: `compadr/extract-${commit.slice(0, 8)}-${request.part.index}`,
    title: texts.title(records.length, document),
    body: [
      texts.body(
        document,
        request.part,
        suggestion.provenance.model,
        suggestion.provenance.promptVersion
      ),
      '',
      extractMarker(document, request.part),
    ].join('\n'),
    files: new Map(records.map(record => [record.path, record.content])),
  }
}

export interface ExtractRun {
  /** The analysed repository, as the person typed it. */
  repositoryArgument: string
  /** Folder of the analysed repository. */
  repository: string
  draft: string
  source: ExtractSource
  /** The report of the records that the draft, or the reference, holds. */
  report: DriftReport
  /** Every request of the document, in its order. */
  requests: readonly ExtractRequest[]
  /** Rank of the first request to send, from 1. */
  from: number
  /** Sections longer than a request, which no request sends. */
  oversizedSections: readonly string[]
  /** The latest record of the draft, which the new records follow. */
  latest: string | null
  today: string
  client: AssistClient
  /** Commits a correction to the draft. */
  commit: (correction: Correction) => Promise<void>
}

interface Refused {
  title: string
  section: string
  message: string
}

/**
 * Sends the requests of a document from `run.from`, one after the other.
 * After each answer, the guard runs and the records of the decisions that
 * it accepts are committed to the draft. A request that fails stops the
 * run: the draft keeps the records of the earlier requests, and the command
 * names the sections that no answer covers and how to send them. The exit
 * code is 0 when every request got an answer, and 1 otherwise.
 */
export async function sendExtractRequests(
  run: ExtractRun,
  output: ExtractOutput
): Promise<number> {
  const out = (line: string) => output.out(terminalText(line))
  const err = (line: string) => output.err(terminalText(line))
  const document = run.source.document.path
  const total = run.requests.length
  const written: ExtractedRecord[] = []
  const refused: Refused[] = []
  const skipped: ExtractSuggestion['skipped'] = []
  const leftOut: ExtractSuggestion['leftOut'] = []
  // The answers of this run. A resumed run starts without them: its requests
  // already list the features that the records of the draft declare, since
  // the caller reads the known features from the draft.
  const earlier: ExtractSuggestion[] = []
  const notes = new Set<string>()
  let failure: { index: number; reason: string } | null = null

  for (let index = run.from; index <= total; index++) {
    const request = withProposedFeatures(run.requests[index - 1]!, earlier)
    let suggestion
    try {
      suggestion = await run.client.suggest(request)
    } catch (error) {
      if (!(error instanceof AssistServiceError)) throw error
      failure = { index, reason: error.message }
      break
    }
    const verdict = verifySuggestion(request, suggestion, run.report)
    const kept = keepAccepted(suggestion, verdict)
    if (
      suggestion.kind !== 'extract' ||
      kept.suggestion === null ||
      kept.suggestion.kind !== 'extract'
    ) {
      failure = {
        index,
        reason: `the guard rejected the whole answer (${verdict.problems[0]?.message ?? ''})`,
      }
      break
    }
    for (const problem of verdict.problems) {
      const item = /^decisions\[(\d+)\]$/.exec(problem.item)
      const decision =
        item === null ? undefined : suggestion.decisions[Number(item[1])]
      if (problem.level !== 'error' || decision === undefined) continue
      refused.push({
        title: decision.title,
        section: decision.section,
        message: problem.message,
      })
    }
    const records = draftExtractedDecisions(
      run.report,
      run.source,
      kept.suggestion.decisions,
      run.latest,
      run.today,
      written
    )
    if (records.length > 0) {
      await run.commit(
        buildExtractCorrection(
          run.repository,
          run.report,
          request,
          kept.suggestion,
          records
        )
      )
      written.push(...records)
      for (const record of records) {
        for (const note of record.notes) notes.add(note)
      }
    }
    earlier.push(kept.suggestion)
    skipped.push(...kept.suggestion.skipped)
    leftOut.push(...kept.suggestion.leftOut)
    err(
      `✔ request ${index} of ${total}: ${plural(records.length, 'record')} written to draft ${run.draft}`
    )
  }

  for (const note of notes) err(`◇ ${note}`)
  if (written.length > 0) {
    err(
      '◇ The numbers of the records follow the last record of the draft: a pull request still open may use them.'
    )
  }
  out(`${document}: ${plural(written.length, 'record')} written.`)
  for (const record of written) {
    out(`  ${record.path} (section ${record.section})`)
  }
  out(`Proposals refused by the guard: ${refused.length}.`)
  for (const item of refused) {
    out(`  "${item.title}" (section ${item.section}): ${item.message}`)
  }
  out(`Sections without a decision: ${skipped.length}.`)
  for (const item of skipped) out(`  ${item.section}: ${item.reason}`)
  out(`Decisions left out by the service: ${leftOut.length}.`)
  for (const item of leftOut) {
    out(`  "${item.title}" (section ${item.section})`)
  }
  if (run.oversizedSections.length > 0) {
    out(
      `Sections too long to send: ${run.oversizedSections.length} (${run.oversizedSections.join(', ')}).`
    )
  }

  const draftArguments = `${shellArgument(run.repositoryArgument)} ${shellArgument(run.draft)}`
  if (failure !== null) {
    const unread = run.requests
      .slice(failure.index - 1)
      .flatMap(request => request.sections.map(section => section.anchor))
    err(
      `compadr assist: request ${failure.index} of ${total} failed: ${failure.reason}`
    )
    err(
      `The draft keeps the ${plural(written.length, 'record')} of the earlier requests. Sections that no answer covers: ${unread.join(', ')}.`
    )
    err(
      `Send the remaining requests with: compadr assist extract ${shellArgument(run.repositoryArgument)} ${shellArgument(document)} --draft ${shellArgument(run.draft)} --from ${failure.index}`
    )
    return 1
  }
  if (written.length > 0) {
    err(
      `The records stay proposed: a person accepts each decision later. Run compadr draft show ${draftArguments} to review them, then compadr draft publish ${draftArguments} to push them.`
    )
  }
  return 0
}
