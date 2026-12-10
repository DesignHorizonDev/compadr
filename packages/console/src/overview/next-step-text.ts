// The text of the next steps in the Overview, written from the kind and the
// data of each step. The command line writes its own text from the same list
// (`packages/cli/src/first-steps.ts`).
import {
  NEXT_STEP_KINDS,
  type NextStep,
  type NextStepList,
} from '@compadr/format'
import { formatDate, type DriftLevel } from '../drift/signals.ts'
import type { Tone } from '../ui/index.ts'
import type { ViewId } from '../views.ts'

/** The view that a step opens, and the decision that it shows, if any. */
export interface StepAction {
  view: ViewId
  label: string
  decision?: number
  /** The tab of the Drift view that the step opens. */
  level?: DriftLevel
}

export interface StepText {
  /** The sentence of the step, without the name of its repository. */
  text: string
  /**
   * What the step gives besides its sentence, under it after the name of
   * the repository, such as the decision that it opens.
   */
  context?: string
  /** Null when the step has no view to open, such as a report in computation. */
  action: StepAction | null
  /**
   * The sentence that the server wrote for a blocking step, in
   * `data.message`. The page shows it as it is, under the text.
   */
  detail?: string
  /** True for the step that a template in a draft can close. */
  firstRecord?: true
  /**
   * The documents that look like decisions, and their citations in the code,
   * for the step that names them before a first record.
   */
  candidates?: { documents: number; citations: number }
  /** How the step is done, as the server gives it. */
  method?: NextStep['method']
  /** The kind of the step, on a pill before its text. */
  pill: { tone: Tone; symbol?: string; label: string }
  /**
   * True when the report cannot give the other steps: the report is in
   * computation, its last computation failed, or the server does not read
   * the repository.
   */
  blocking: boolean
  /** The place of the step in the list of every repository, the first first. */
  rank: number
}

const numbers = new Intl.NumberFormat('en-US')

function plural(count: number, noun: string): string {
  return `${numbers.format(count)} ${noun}${count === 1 ? '' : 's'}`
}

/** The label of a decision, such as "ADR-0007". */
function decisionName(number: number): string {
  return `ADR-${String(number).padStart(4, '0')}`
}

/** The number of proposed decisions that the second line of a step names. */
export const NAMED_DECISIONS = 3

/** The text of a date of the step data, or undefined when it does not read. */
function dateOf(value: unknown): string | undefined {
  if (typeof value !== 'string' || Number.isNaN(Date.parse(value))) {
    return undefined
  }
  return formatDate(value)
}

/**
 * The numbers of the proposed decisions in the step data, or undefined when
 * the field is missing or does not read, so that the step falls back on the
 * decision of its target.
 */
function proposedNumbers(value: unknown): number[] | undefined {
  if (typeof value !== 'string' || !/^\d+(,\d+)*$/.test(value)) {
    return undefined
  }
  return value.split(',').map(Number)
}

/** At most NAMED_DECISIONS decisions by name, then an ellipsis. */
function decisionNames(numbers: readonly number[]): string {
  const named = numbers.slice(0, NAMED_DECISIONS).map(decisionName).join(', ')
  return numbers.length > NAMED_DECISIONS ? `${named}, …` : named
}

/**
 * How many of the proposed decisions that the steps list the draft accepts
 * already: 0 without a draft, or when no step lists proposed decisions.
 */
export function proposedInDraft(
  list: NextStepList,
  draft: DraftAcceptance | undefined
): number {
  if (draft === undefined) return 0
  const listed = new Set(
    list.steps.flatMap(
      step => proposedNumbers(step.data.proposedDecisions) ?? []
    )
  )
  return [...listed].filter(n => draft.decisions.has(n)).length
}

/** The decisions that a draft of the repository accepts already. */
export interface DraftAcceptance {
  name: string
  decisions: ReadonlySet<number>
  /** Every record of the draft, whatever its status. */
  records?: ReadonlySet<number>
}

/** The coverage of a zone, in words. */
const COVERAGE_WORDS: Record<string, string> = {
  none: 'no decision',
  thin: 'thin coverage',
  'folder-only': 'cited as a folder only',
}

/** Adds the sentence of the server, when the step carries one. */
function withDetail(step: NextStep, text: StepText): StepText {
  const message = step.data.message
  return typeof message === 'string' && message.trim() !== ''
    ? { ...text, detail: message.trim() }
    : text
}

/** The text of one step, or null for a kind that this version does not know. */
export function nextStepText(
  step: NextStep,
  list: NextStepList,
  draft?: DraftAcceptance
): StepText | null {
  const count = (key: string) => Number(step.data[key] ?? 0)
  const listed = proposedNumbers(step.data.proposedDecisions)
  // The proposed decisions that the draft of the repository accepts already.
  // The step then counts and opens the others. When the draft accepts them
  // all, the step asks for the review and the publication of the draft.
  const inDraft = listed?.filter(n => draft?.decisions.has(n)) ?? []
  const waiting =
    listed !== undefined && inDraft.length > 0 && inDraft.length < listed.length
      ? listed.filter(n => !draft!.decisions.has(n))
      : undefined
  const decision =
    waiting?.[0] ??
    (step.target.kind === 'decision' ? step.target.number : undefined)
  const proposedAction: StepAction = {
    view: 'decisions',
    label:
      decision === undefined
        ? 'Open Decisions'
        : `Open ${decisionName(decision)}`,
    decision,
  }
  const proposedPill = { tone: 'order' as const, label: 'Proposed' }
  const allInDraft =
    draft !== undefined &&
    listed !== undefined &&
    listed.length > 0 &&
    inDraft.length === listed.length
  const inDraftStep: StepText | undefined = allInDraft
    ? {
        text:
          listed.length === 1
            ? `The draft ${draft.name} accepts the proposed decision.`
            : `The draft ${draft.name} accepts the ${listed.length} proposed decisions.`,
        context:
          listed.length === 1
            ? `${decisionName(listed[0]!)}\u00a0· a person reviews the draft, then publishes it to accept this decision`
            : `${decisionNames(listed)}\u00a0· a person reviews the draft, then publishes it to accept these decisions`,
        action: { view: 'draft', label: 'Open the draft' },
        blocking: false,
        pill: { tone: 'info', label: 'In the draft' },
        rank: 3,
      }
    : undefined
  // The first record that the draft holds, for a repository without a record.
  const firstInDraft: StepText | undefined =
    draft?.records !== undefined && draft.records.size > 0
      ? {
          text: `The draft ${draft.name} holds the first record, ${decisionName(Math.min(...draft.records))}. A person fills in its sections, then publishes the draft.`,
          action: { view: 'draft', label: 'Open the draft' },
          blocking: false,
          pill: { tone: 'info', label: 'In the draft' },
          rank: 4,
        }
      : undefined
  // The decisions that a step on proposed decisions names under its text.
  const proposedContext =
    waiting !== undefined
      ? `${decisionNames(waiting)}\u00a0· ${inDraft.length} accepted in the draft ${draft!.name}`
      : listed !== undefined
        ? decisionNames(listed)
        : decision === undefined
          ? undefined
          : decisionName(decision)
  // The decisions that wait for acceptance outside the draft.
  const proposed = waiting?.length ?? count('proposed')
  const oldest = dateOf(step.data.oldestCitedAt)
  const oldestContext =
    oldest === undefined ? {} : { context: `oldest citation ${oldest}` }
  switch (step.kind) {
    case NEXT_STEP_KINDS.reportPending:
      return {
        text: 'Compadr is computing the report. The steps appear once the report is ready.',
        action: null,
        blocking: true,
        pill: { tone: 'review', label: 'Computing' },
        rank: 0,
      }
    case NEXT_STEP_KINDS.reportFailed:
      return withDetail(step, {
        text: 'The last computation of the report failed.',
        action: null,
        blocking: true,
        pill: { tone: 'broken', symbol: '✗', label: 'Failed' },
        rank: 0,
      })
    case NEXT_STEP_KINDS.repositoryUnserved:
      return withDetail(step, {
        text: 'The server does not read this repository, so Compadr gives no step for it.',
        action: null,
        blocking: true,
        pill: { tone: 'info', label: 'Not read' },
        rank: 0,
      })
    case NEXT_STEP_KINDS.candidateDocuments: {
      // The step of the first record names the record of the draft.
      if (firstInDraft) return null
      const documents = count('probableDecisions') + count('drafts')
      const citations = count('citations')
      const files = count('citingFiles')
      const one = documents === 1
      return {
        text:
          `${plural(documents, 'document')} of the repository ${one ? 'looks' : 'look'} like ${one ? 'it holds' : 'they hold'} decisions` +
          (citations > 0
            ? `, and ${plural(files, 'code file')} ${files === 1 ? 'cites' : 'cite'} ${one ? 'it' : 'them'} ${plural(citations, 'time')}.`
            : '.') +
          ` A first record can start from ${one ? 'it' : 'them'}.`,
        action: { view: 'documents', label: 'Open Documents' },
        candidates: { documents, citations },
        blocking: false,
        pill: { tone: 'info', label: 'Documents' },
        // The server gives this step before the first record.
        rank: 4,
      }
    }
    case NEXT_STEP_KINDS.writeFirstDecision: {
      if (firstInDraft) return firstInDraft
      const named = step.data.decisionsDir ?? list.repository.decisionsDir
      const dir =
        typeof named === 'string' && named !== ''
          ? named
          : 'the folder of the records'
      const ignored = count('ignoredFiles')
      return {
        text:
          `This repository has no decision record in ${dir}. Write a first record in this folder, or create one from a template.` +
          (ignored > 0
            ? ` ${plural(ignored, 'other file')} of the folder ${ignored === 1 ? 'is' : 'are'} not named like a record (NNNN-title.md or YYYYMMDD-title.md).`
            : ''),
        action: { view: 'decisions', label: 'See how to start' },
        blocking: false,
        firstRecord: true,
        pill: { tone: 'info', label: 'New' },
        rank: 4,
      }
    }
    case NEXT_STEP_KINDS.acceptDecision:
      if (inDraftStep) return inDraftStep
      return {
        text:
          waiting !== undefined
            ? `${plural(proposed, 'proposed decision')} ${proposed === 1 ? 'waits' : 'wait'} for acceptance. The coverage stays at zero until a decision is accepted.`
            : `${plural(proposed, 'decision')} ${proposed === 1 ? 'is' : 'are'} proposed and none is accepted. The coverage stays at zero until a decision is accepted.`,
        ...(proposedContext === undefined ? {} : { context: proposedContext }),
        action: proposedAction,
        blocking: false,
        pill: proposedPill,
        rank: 3,
      }
    case NEXT_STEP_KINDS.fixBroken:
      return {
        text: `${plural(count('broken'), 'broken signal')} ${count('broken') === 1 ? 'marks a decision' : 'mark decisions'} that no longer ${count('broken') === 1 ? 'matches' : 'match'} the code.`,
        ...oldestContext,
        action: { view: 'drift', label: 'Open Drift', level: 'broken' },
        blocking: false,
        pill: { tone: 'broken', symbol: '✗', label: 'Broken' },
        rank: 1,
      }
    case NEXT_STEP_KINDS.reviewSignals:
      return {
        text: `${plural(count('review'), 'signal')} ${count('review') === 1 ? 'asks' : 'ask'} for a review. A person checks that the cited code still follows its decision.`,
        ...oldestContext,
        action: { view: 'drift', label: 'Review the signals', level: 'review' },
        blocking: false,
        pill: { tone: 'review', symbol: '⚠', label: 'To review' },
        rank: 2,
      }
    case NEXT_STEP_KINDS.acceptProposed:
      if (inDraftStep) return inDraftStep
      return {
        text: `${plural(proposed, 'proposed decision')} ${proposed === 1 ? 'waits' : 'wait'} for acceptance.`,
        ...(proposedContext === undefined ? {} : { context: proposedContext }),
        action: proposedAction,
        blocking: false,
        pill: proposedPill,
        rank: 3,
      }
    case NEXT_STEP_KINDS.readCoverage: {
      const zones = count('zones')
      const uncovered = Math.max(0, zones - count('covered'))
      const largest = step.data.largestUncoveredZone
      const files = step.data.largestUncoveredZoneFiles
      const coverage =
        COVERAGE_WORDS[String(step.data.largestUncoveredZoneCoverage)]
      const covered = `${numbers.format(count('covered'))} of ${plural(zones, 'zone')} covered`
      return {
        text:
          uncovered === 0
            ? `Each of the ${plural(zones, 'zone')} of the code has a decision.`
            : `${plural(uncovered, 'zone')} of the code ${uncovered === 1 ? 'has' : 'have'} no decision.`,
        context:
          typeof largest === 'string' && typeof files === 'number'
            ? `${covered}\u00a0· largest: ${largest} (${plural(files, 'file')}${coverage ? `, ${coverage}` : ''})`
            : covered,
        action: { view: 'coverage', label: 'Open Coverage' },
        blocking: false,
        pill: { tone: 'info', label: 'Coverage' },
        rank: 5,
      }
    }
    default:
      return null
  }
}

/** The texts of the steps that this version knows, the first one first. */
export function nextStepTexts(
  list: NextStepList,
  draft?: DraftAcceptance,
  served: (view: ViewId) => boolean = () => true
): StepText[] {
  // A step that opens a view that the server does not serve stays out.
  const texts = list.steps.flatMap(step => {
    const text = nextStepText(step, list, draft)
    return text === null || (text.action !== null && !served(text.action.view))
      ? []
      : [{ ...text, method: step.method }]
  })
  // A blocking step hides the others, which come from an older report.
  const blocking = texts.filter(text => text.blocking)
  return blocking.length > 0 ? blocking : texts
}

/**
 * The steps with the documents that look like decisions folded into the step
 * of the first record: that step offers them as its starting points, and
 * links to them.
 */
export function foldFirstRecord(texts: readonly StepText[]): StepText[] {
  const record = texts.find(text => text.firstRecord)
  const documents = texts.find(text => text.candidates !== undefined)
  if (record === undefined || documents === undefined) return [...texts]
  return texts
    .filter(text => text !== documents)
    .map(text =>
      text === record
        ? {
            ...text,
            candidates: documents.candidates,
            rank: Math.min(text.rank, documents.rank),
          }
        : text
    )
}

/** The step of a repository that needs nothing. */
export function noStepText(): StepText {
  return {
    text: 'No broken signal and no signal to review.',
    action: null,
    blocking: false,
    pill: { tone: 'in-sync', symbol: '✓', label: 'In sync' },
    rank: 6,
  }
}
