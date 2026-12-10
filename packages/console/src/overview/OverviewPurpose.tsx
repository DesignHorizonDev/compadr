import { LEVELS } from '../drift/signals.ts'
import type { RepositoryOverview } from '../portal.ts'
import { StatusPill, type Tone } from '../ui/index.ts'

const numbers = new Intl.NumberFormat('en-US')

function decisions(count: number): string {
  return count === 1 ? '1 decision' : `${numbers.format(count)} decisions`
}

/** The decisions of the repositories by state, or null when one lacks them. */
function states(repositories: readonly RepositoryOverview[]) {
  const sum = { broken: 0, review: 0, order: 0, inSync: 0 }
  for (const r of repositories) {
    if (!r.decisionStates) return null
    sum.broken += r.decisionStates.broken
    sum.review += r.decisionStates.review
    sum.order += r.decisionStates.order
    sum.inSync += r.decisionStates.inSync
  }
  return sum
}

/** The title of the band, from the repositories that have records. */
function title(
  repositories: readonly RepositoryOverview[],
  withRecords: readonly RepositoryOverview[],
  sum: NonNullable<ReturnType<typeof states>> | null
): string {
  if (withRecords.length === 0 || sum === null) {
    return 'Compadr shows where the code departs from its decisions'
  }
  const total = sum.broken + sum.review + sum.order + sum.inSync
  const departs = sum.broken + sum.review
  if (repositories.length === 1) {
    return departs === 0
      ? `The code matches its ${decisions(total)}`
      : `The code departs from ${numbers.format(departs)} of ${decisions(total)}`
  }
  if (departs === 0) {
    return `The code matches its ${decisions(total)} in ${numbers.format(withRecords.length)} of ${numbers.format(repositories.length)} repositories`
  }
  const departing = withRecords.filter(
    r => (r.decisionStates?.broken ?? 0) + (r.decisionStates?.review ?? 0) > 0
  ).length
  return `The code departs from ${decisions(departs)} in ${numbers.format(departing)} of ${numbers.format(repositories.length)} repositories`
}

/** A draft that holds the first record of a repository without records. */
export interface FirstRecordInDraft {
  draft: string
  /** The name of the repository. */
  repository: string
  /** The number of the record. */
  record: number
}

/**
 * The top band of the Overview: what Compadr found in the repositories, how
 * a correction reaches them, and the terms of the page in a folded list.
 */
export function OverviewPurpose({
  repositories,
  drafts,
  firstInDraft,
}: {
  repositories: readonly RepositoryOverview[]
  /** The console keeps drafts: a correction goes to a draft. */
  drafts: boolean
  /** The first records of repositories without records, in their drafts. */
  firstInDraft?: readonly FirstRecordInDraft[]
}) {
  const firsts = firstInDraft ?? []
  const withRecords = repositories.filter(r => r.decisions.total > 0)
  const withoutRecords = repositories.filter(r => r.decisions.total === 0)
  const sum = states(withRecords)
  const several = repositories.length > 1

  const pills: { tone: Tone; text: string }[] = []
  if (sum !== null && withRecords.length > 0) {
    for (const level of ['broken', 'review', 'order'] as const) {
      if (sum[level] > 0) {
        pills.push({
          tone: level,
          text: `${LEVELS[level].symbol} ${numbers.format(sum[level])} ${LEVELS[level].label.toLowerCase()}`,
        })
      }
    }
    if (sum.inSync > 0) {
      pills.push({
        tone: 'in-sync',
        text: `✓ ${numbers.format(sum.inSync)} in sync`,
      })
    }
  }
  // A repository whose first record waits in its draft has a record to
  // publish: the band names the draft instead.
  const waiting = withoutRecords.filter(
    r => !firsts.some(first => first.repository === r.name)
  )
  if (withRecords.length > 0 && waiting.length > 0) {
    pills.push({
      tone: 'info',
      text:
        waiting.length === 1
          ? `${waiting[0]!.name} has no record yet`
          : `${numbers.format(waiting.length)} repositories have no record yet`,
    })
  }
  const inDraft =
    firsts.length === 0
      ? undefined
      : firsts
          .map(
            first =>
              `The draft ${first.draft} holds the first record of ${first.repository}, ADR-${String(first.record).padStart(4, '0')}. The repository holds it once a person publishes the draft.`
          )
          .join(' ')

  return (
    <section className="overview-purpose" aria-labelledby="overview-purpose">
      <h2 id="overview-purpose">{title(repositories, withRecords, sum)}</h2>
      {pills.length > 0 && (
        <p className="overview-purpose-counts">
          {pills.map(pill => (
            <StatusPill key={pill.text} tone={pill.tone}>
              {pill.text}
            </StatusPill>
          ))}
        </p>
      )}
      {withRecords.length === 0 ? (
        <p>
          Compadr reads the decision records of a repository and compares each
          decision with the code that cites it.{' '}
          {inDraft !== undefined
            ? inDraft
            : several
              ? 'None of these repositories has a record yet.'
              : 'This repository has no record yet.'}
          {drafts &&
            firstInDraft === undefined &&
            ' Once a first record exists, each correction adds a commit to the draft, and a person publishes the draft as one pull request.'}
        </p>
      ) : (
        (drafts || inDraft !== undefined) && (
          <p>
            {inDraft !== undefined && `${inDraft} `}
            {drafts &&
              (several
                ? 'Each correction adds a commit to the draft of its repository. A person publishes each draft as one pull request.'
                : 'Each correction adds a commit to the draft. A person publishes the draft as one pull request.')}
          </p>
        )
      )}
      <details className="overview-purpose-terms">
        <summary>How Compadr reads a repository</summary>
        <ul>
          <li>
            A record is a file of the folder of the decision records. A decision
            is what the record decides. Compadr reads adr-tools, MADR and
            Log4brains records.
          </li>
          <li>
            A decision is in force when its record has the status accepted. A
            proposed decision waits for the team to accept it.
          </li>
          <li>
            A zone is a folder of code files. A zone is covered when the
            decisions in force cite enough of its files.
          </li>
          <li>
            A broken signal marks a decision that no longer matches the code,
            such as a cited path that no longer exists.
          </li>
          <li>
            A signal to review marks cited code that changed after its citation.
            A person checks that the decision still holds.
          </li>
          <li>
            The review order lists the changes that set the order of the
            reviews, without an alert.
          </li>
          {drafts && (
            <li>
              The draft holds the corrections of one repository. A person
              publishes it as one pull request.
            </li>
          )}
        </ul>
      </details>
    </section>
  )
}
