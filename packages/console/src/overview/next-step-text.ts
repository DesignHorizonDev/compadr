// The text of the next steps in the Overview, written from the kind and the
// data of each step. The command line writes its own text from the same list
// (`packages/cli/src/first-steps.ts`).
import {
  NEXT_STEP_KINDS,
  type NextStep,
  type NextStepList,
} from '@compadr/format'
import type { Tone } from '../ui/index.ts'
import type { ViewId } from '../views.ts'

/** The view that a step opens, and the decision that it shows, if any. */
export interface StepAction {
  view: ViewId
  label: string
  decision?: number
}

export interface StepText {
  text: string
  /** Null when the step has no view to open, such as a report in computation. */
  action: StepAction | null
  /**
   * The sentence that the server wrote for a blocking step, in
   * `data.message`. The page shows it as it is, under the text.
   */
  detail?: string
  /** True for the step that a template in a draft can close. */
  firstRecord?: true
  /** The state of a blocking step, on a pill before its text. */
  pill?: { tone: Tone; label: string }
  /**
   * True when the report cannot give the other steps: the report is in
   * computation, its last computation failed, or the server does not read
   * the repository.
   */
  blocking: boolean
}

const numbers = new Intl.NumberFormat('en-US')

function plural(count: number, noun: string): string {
  return `${numbers.format(count)} ${noun}${count === 1 ? '' : 's'}`
}

/** The label of a decision, such as "ADR 0007". */
function decisionName(number: number): string {
  return `ADR ${String(number).padStart(4, '0')}`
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
  list: NextStepList
): StepText | null {
  const name = list.repository.name
  const count = (key: string) => Number(step.data[key] ?? 0)
  const decision =
    step.target.kind === 'decision' ? step.target.number : undefined
  switch (step.kind) {
    case NEXT_STEP_KINDS.reportPending:
      return {
        text: `Compadr is computing the report of ${name}. The steps appear once the report is ready.`,
        action: null,
        blocking: true,
        pill: { tone: 'review', label: 'Computing' },
      }
    case NEXT_STEP_KINDS.reportFailed:
      return withDetail(step, {
        text: `The last computation of the report of ${name} failed.`,
        action: null,
        blocking: true,
        pill: { tone: 'broken', label: 'Failed' },
      })
    case NEXT_STEP_KINDS.repositoryUnserved:
      return withDetail(step, {
        text: `The server does not read ${name}, so Compadr gives no step for it.`,
        action: null,
        blocking: true,
        pill: { tone: 'info', label: 'Not read' },
      })
    case NEXT_STEP_KINDS.writeFirstDecision: {
      const named = step.data.decisionsDir ?? list.repository.decisionsDir
      const dir =
        typeof named === 'string' && named !== ''
          ? named
          : 'the folder of the records'
      const ignored = count('ignoredFiles')
      return {
        text:
          `${name} has no decision record in ${dir}. Write a first record in this folder, or create one from a template.` +
          (ignored > 0
            ? ` ${plural(ignored, 'other file')} of the folder ${ignored === 1 ? 'is' : 'are'} not named like a record (NNNN-title.md).`
            : ''),
        action: { view: 'decisions', label: 'Open Decisions' },
        blocking: false,
        firstRecord: true,
      }
    }
    case NEXT_STEP_KINDS.acceptDecision:
      return {
        text: `${name} has ${plural(count('proposed'), 'proposed decision')} and none accepted. The coverage stays at zero until a decision is accepted.`,
        action: {
          view: 'decisions',
          label:
            decision === undefined
              ? 'Open Decisions'
              : `Open ${decisionName(decision)}`,
          decision,
        },
        blocking: false,
      }
    case NEXT_STEP_KINDS.fixBroken:
      return {
        text: `${name} has ${plural(count('broken'), 'broken signal')}. Each one marks a decision that no longer matches the code.`,
        action: { view: 'drift', label: 'Open Drift' },
        blocking: false,
      }
    case NEXT_STEP_KINDS.reviewSignals:
      return {
        text: `${name} has ${plural(count('review'), 'signal')} to review. A person checks that the cited code still follows its decision.`,
        action: { view: 'drift', label: 'Open Drift' },
        blocking: false,
      }
    case NEXT_STEP_KINDS.acceptProposed:
      return {
        text: `${name} has ${plural(count('proposed'), 'proposed decision')} that ${count('proposed') === 1 ? 'waits' : 'wait'} for acceptance.`,
        action: {
          view: 'decisions',
          label:
            decision === undefined
              ? 'Open Decisions'
              : `Open ${decisionName(decision)}`,
          decision,
        },
        blocking: false,
      }
    case NEXT_STEP_KINDS.readCoverage:
      return {
        text: `${numbers.format(count('covered'))} of ${plural(count('zones'), 'zone')} of ${name} ${count('zones') === 1 ? 'is' : 'are'} covered. The Coverage view lists the zones without a decision.`,
        action: { view: 'coverage', label: 'Open Coverage' },
        blocking: false,
      }
    default:
      return null
  }
}

/** The texts of the steps that this version knows, the first one first. */
export function nextStepTexts(list: NextStepList): StepText[] {
  const texts = list.steps
    .map(step => nextStepText(step, list))
    .filter((text): text is StepText => text !== null)
  // A blocking step hides the others, which come from an older report.
  const blocking = texts.filter(text => text.blocking)
  return blocking.length > 0 ? blocking : texts
}

/** The sentence of a repository without a step. */
export function noStepText(name: string): string {
  return `${name} has no broken signal and no signal to review.`
}
