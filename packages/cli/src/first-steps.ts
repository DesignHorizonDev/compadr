// What the command line prints when a repository holds no decision record,
// and the text of the next steps of `compadr next`. Each line stands alone,
// so that a later line can join the list without rewriting the others.
import {
  NEXT_STEP_KINDS,
  type DriftReport,
  type NextStep,
  type NextStepList,
} from '@compadr/format'

const pad = (n: number) => String(n).padStart(4, '0')
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** Where the folder comes from, as a clause of a sentence. */
function folderOrigin(report: DriftReport): string {
  switch (report.decisionsFolder?.source) {
    case 'option':
      return 'as --adr-dir asks'
    case 'config':
      return `as decisions.dir of ${report.decisionsFolder.configFile} asks`
    case 'detected':
      return 'the first usual folder that holds a record'
    default:
      return 'the default folder, since no usual folder holds a record'
  }
}

/** `value` as one argument of a POSIX shell, quoted when it needs to be. */
export function shellArgument(value: string): string {
  return /^[\w./:@%+=-]+$/.test(value)
    ? value
    : `'${value.replace(/'/g, `'\\''`)}'`
}

/**
 * The lines after "no decision record": where Compadr looked, how to name
 * another folder, and how to write a first record.
 */
export function noDecisionLines(
  report: DriftReport,
  repository: string,
  options: {
    /** False for `compadr next`, whose step of documents says the same. */
    inventory?: boolean
  } = {}
): string[] {
  const dir = report.repository.adrDir
  const lines = [
    `◇ Compadr read ${dir} (${folderOrigin(report)}). A record is a Markdown file named by its number (NNNN-title.md) or by its date (YYYYMMDD-title.md).`,
  ]
  const ignored = report.decisionsFolder?.ignored.count ?? 0
  if (ignored > 0) {
    lines.push(
      `◇ ${plural(ignored, 'other file')} of ${dir} ${ignored === 1 ? 'is' : 'are'} not named like a record, and Compadr did not read ${ignored === 1 ? 'it' : 'them'}.`
    )
  }
  const inventory = report.inventory
  const candidates =
    inventory === undefined ? 0 : inventory.probableDecisions + inventory.drafts
  if (
    options.inventory !== false &&
    inventory !== undefined &&
    candidates > 0
  ) {
    const cited =
      inventory.citations === 0
        ? ''
        : `, and ${plural(inventory.citingFiles, 'code file')} cite${inventory.citingFiles === 1 ? 's' : ''} ${candidates === 1 ? 'it' : 'them'} ${inventory.citations} ${inventory.citations === 1 ? 'time' : 'times'}`
    lines.push(
      `◇ ${plural(candidates, 'document')} of the repository ${candidates === 1 ? 'looks' : 'look'} like ${candidates === 1 ? 'it holds' : 'they hold'} decisions${cited}. To list ${candidates === 1 ? 'it' : 'them'}, run: compadr inventory ${shellArgument(repository)}${report.decisionsFolder?.source === 'option' ? ` --adr-dir ${shellArgument(dir)}` : ''}`
    )
  }
  lines.push(
    '◇ If the records are in another folder, set decisions.dir in compadr.yml at the root of the repository, or pass --adr-dir.',
    `◇ To write a first record in a local draft, run: compadr init ${shellArgument(repository)} --draft first`
  )
  return lines
}

/** Most numbers of proposed decisions that a step lists before a count of the rest. */
export const LISTED_PROPOSED = 5

/** "ADR 0035, 0036 and 0041", or the first ones and a count of the rest. */
function proposedList(numbers: readonly number[], total: number): string {
  const listed = numbers.slice(0, LISTED_PROPOSED).map(pad)
  const rest = total - listed.length
  if (rest > 0) return `ADR ${listed.join(', ')} and ${rest} more`
  if (listed.length === 1) return `ADR ${listed[0]!}`
  return `ADR ${listed.slice(0, -1).join(', ')} and ${listed.at(-1)!}`
}

/**
 * The text of one step, or null for a kind that this version does not know.
 * The numbers of the proposed decisions, read from the report, replace the
 * first one that the step targets.
 */
export function stepLine(
  step: NextStep,
  list: NextStepList,
  proposed?: readonly number[]
): string | null {
  const count = (key: string) => Number(step.data[key] ?? 0)
  const decision =
    step.target.kind === 'decision' ? `ADR ${pad(step.target.number)}` : null
  switch (step.kind) {
    case NEXT_STEP_KINDS.candidateDocuments: {
      const candidates = count('probableDecisions') + count('drafts')
      const one = candidates === 1
      const cited =
        count('citations') === 0
          ? ''
          : `, and ${plural(count('citingFiles'), 'code file')} cite${count('citingFiles') === 1 ? 's' : ''} ${one ? 'it' : 'them'} ${count('citations')} ${count('citations') === 1 ? 'time' : 'times'}`
      return `${plural(candidates, 'document')} of the repository ${one ? 'looks' : 'look'} like ${one ? 'it holds' : 'they hold'} decisions${cited}. compadr inventory lists ${one ? 'it' : 'them'}.`
    }
    case NEXT_STEP_KINDS.writeFirstDecision:
      return `The repository has no decision record in ${String(step.data.decisionsDir ?? list.repository.decisionsDir)}.`
    case NEXT_STEP_KINDS.acceptDecision:
      return `The repository has ${plural(count('proposed'), 'proposed decision')} and none accepted. The coverage stays at zero until a decision is accepted: start with ${decision}.`
    case NEXT_STEP_KINDS.fixBroken:
      return `The repository has ${plural(count('broken'), 'broken signal')}. Each one marks a decision that no longer matches the code: run compadr check.`
    case NEXT_STEP_KINDS.reviewSignals:
      return `The repository has ${plural(count('review'), 'signal')} to review. In the Drift view of compadr console, a person checks that the cited code still follows its decision. The command compadr mark-checked then records the check.`
    case NEXT_STEP_KINDS.acceptProposed:
      return `The repository has ${plural(count('proposed'), 'proposed decision')} that wait${count('proposed') === 1 ? 's' : ''} for acceptance${proposed === undefined ? `, from ${decision}` : `: ${proposedList(proposed, count('proposed'))}`}. A person accepts ${count('proposed') === 1 ? 'it' : 'them'} in the Decisions view of compadr console.`
    case NEXT_STEP_KINDS.readCoverage:
      // The verb agrees with the number of covered zones, its subject:
      // "1 of 34 zones is covered", "3 of 34 zones are covered". A single
      // zone reads as one whole, covered or not: "0 of 1 zone is covered".
      return `${count('covered')} of ${plural(count('zones'), 'zone')} ${count('covered') === 1 || count('zones') === 1 ? 'is' : 'are'} covered. compadr coverage lists the zones without a decision.`
    case NEXT_STEP_KINDS.addCheckToCi:
      return `Run compadr check in the CI of the repository, so that a pull request fails when it breaks a decision.`
    default:
      return null
  }
}

const SUBJECT = 'The repository has '

/**
 * A step under the title that names the repository: the line leaves out the
 * subject that the title gives (`1 broken signal.`, not `The repository has
 * 1 broken signal.`).
 */
function underTitle(line: string): string {
  if (!line.startsWith(SUBJECT)) return line
  const rest = line.slice(SUBJECT.length)
  return rest[0]!.toUpperCase() + rest.slice(1)
}

/**
 * The first step of a repository as a sentence that stands alone, as the
 * start menu shows it, or the line that says there is none.
 */
export function firstStepLine(
  list: NextStepList,
  report?: DriftReport
): string {
  const proposed = report?.decisions
    .filter(d => d.status === 'proposed')
    .map(d => d.number)
    .sort((a, b) => a - b)
  for (const step of list.steps) {
    const line = stepLine(step, list, proposed)
    if (line !== null) return line
  }
  return nextStepLines(list, report)[0]!
}

/**
 * The lines of `compadr next`: the name of the repository, then one line per
 * step that this version knows. With the report, the step of the proposed
 * decisions lists their numbers.
 */
export function nextStepLines(
  list: NextStepList,
  report?: DriftReport
): string[] {
  const proposed = report?.decisions
    .filter(d => d.status === 'proposed')
    .map(d => d.number)
    .sort((a, b) => a - b)
  const lines = list.steps
    .map(step => stepLine(step, list, proposed))
    .filter((line): line is string => line !== null)
    .map(underTitle)
  if (lines.length === 0) {
    return [
      `${list.repository.name} has no broken signal and no signal to review.`,
    ]
  }
  return [
    `Next steps of ${list.repository.name}:`,
    ...lines.map((line, i) => `${i + 1}. ${line}`),
  ]
}
