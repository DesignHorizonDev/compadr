import type { Inventory } from '@compadr/format'
import { useEffect, useState } from 'react'
import { decisionLabel } from '../drift/signals.ts'
import { fetchInventory } from '../documents/inventory.ts'
import { ActionBanner, Button } from '../ui/index.ts'
import type { FirstRecordAction, FirstRecordStart } from './first-record.ts'
import type { StepAction, StepText } from './next-step-text.ts'

const numbers = new Intl.NumberFormat('en-US')

/** The documents and the cited numbers that the step offers at most. */
const MAX_DOCUMENTS = 3
const MAX_NUMBERS = 2

/** A decision number that the code cites without a record. */
export interface CitedNumber {
  decision: number
  citations: number
}

/** One start that the person can choose. */
interface StartOption {
  key: string
  start: FirstRecordStart | undefined
  label: string
}

function times(count: number): string {
  return count === 1 ? 'once' : `${numbers.format(count)} times`
}

/** The documents of an inventory that look like decisions, the most cited first. */
function candidateDocuments(inventory: Inventory | null): StartOption[] {
  return (inventory?.documents ?? [])
    .filter(d => d.class === 'probable-decision' || d.class === 'draft')
    .sort(
      (a, b) =>
        b.citations.count - a.citations.count || a.path.localeCompare(b.path)
    )
    .slice(0, MAX_DOCUMENTS)
    .map(d => ({
      key: `document:${d.path}`,
      start: { document: d.path },
      label:
        d.citations.count > 0
          ? `${d.path}, cited ${times(d.citations.count)}`
          : d.path,
    }))
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The step of a repository without a record, as the banner of the Overview:
 * the person chooses where the record starts, and the primary button writes
 * it in the draft. The step reads the inventory of the repository for its
 * documents, and asks no service.
 */
export function FirstRecordStep({
  reportId,
  repository,
  step,
  cited,
  kicker,
  action,
  onAction,
  primary = true,
  named = false,
  loadInventory = fetchInventory,
}: {
  reportId: string
  repository: string
  step: StepText
  /** The numbers that the code of the repository cites without a record. */
  cited: readonly CitedNumber[]
  kicker: string
  action: FirstRecordAction
  onAction: (action: StepAction) => void
  /** The next step of the page, whose button is primary. */
  primary?: boolean
  /**
   * Several repositories show this step: the button and the list name the
   * repository, so that a screen reader tells them apart.
   */
  named?: boolean
  loadInventory?: (reportId: string) => Promise<Inventory | null>
}) {
  const [inventory, setInventory] = useState<Inventory | null>(null)
  const [chosen, setChosen] = useState<string | undefined>(undefined)
  const [state, setState] = useState<
    | { state: 'idle' }
    | { state: 'writing' }
    | { state: 'failed'; message: string }
  >({ state: 'idle' })

  useEffect(() => {
    let active = true
    // Without its inventory, the step offers the numbers and the template.
    loadInventory(reportId).then(
      found => active && setInventory(found),
      () => {}
    )
    return () => {
      active = false
    }
  }, [reportId, loadInventory])

  const options: StartOption[] = [
    ...candidateDocuments(inventory),
    ...[...cited]
      .sort((a, b) => b.citations - a.citations || a.decision - b.decision)
      .slice(0, MAX_NUMBERS)
      .map(c => ({
        key: `number:${c.decision}`,
        start: { number: c.decision },
        label: `${decisionLabel(c.decision)}, cited ${times(c.citations)} by the code without a record`,
      })),
    {
      key: 'template',
      start: undefined,
      label: 'An empty record from the template',
    },
  ]
  const selected = options.find(o => o.key === chosen) ?? options[0]!
  const candidates = step.candidates

  return (
    <ActionBanner
      tone="info"
      kicker={kicker}
      title={
        <>
          <span className="visually-hidden">{step.pill.label}:</span> Write the
          first record of {repository}
        </>
      }
      fine="The record goes to the draft. The repository changes only when a person publishes the draft."
      actions={
        <div className="first-record-actions">
          <Button
            size="small"
            variant={primary ? 'primary' : 'secondary'}
            disabled={state.state === 'writing'}
            aria-label={
              named && state.state !== 'writing'
                ? `Write the first record of ${repository}`
                : undefined
            }
            onClick={() => {
              setState({ state: 'writing' })
              action.init(reportId, selected.start).then(
                () => {
                  setState({ state: 'idle' })
                  onAction({ view: 'draft', label: 'Open the draft' })
                },
                (error: unknown) =>
                  setState({ state: 'failed', message: errorMessage(error) })
              )
            }}
          >
            {state.state === 'writing'
              ? 'Writing the record…'
              : 'Write the first record'}
          </Button>
          {candidates && candidates.documents > 0 && (
            <button
              type="button"
              className="repository-next-link"
              onClick={() =>
                onAction({ view: 'documents', label: 'Open Documents' })
              }
            >
              See the {numbers.format(candidates.documents)}{' '}
              {candidates.documents === 1 ? 'document' : 'documents'}
            </button>
          )}
          {step.action && (
            <button
              type="button"
              className="repository-next-link"
              onClick={() => onAction(step.action!)}
            >
              {step.action.label}
            </button>
          )}
        </div>
      }
    >
      <p>
        {candidates && candidates.documents > 0
          ? `${numbers.format(candidates.documents)} ${candidates.documents === 1 ? 'document of this repository looks like it holds' : 'documents of this repository look like they hold'} decisions${candidates.citations > 0 ? `, and the code cites ${candidates.documents === 1 ? 'it' : 'them'} ${times(candidates.citations)}` : ''}. The record can start from one of them.`
          : step.text}
      </p>
      <label className="first-record-start">
        <span>Start from</span>
        <select
          className="select"
          aria-label={
            named ? `Start the record of ${repository} from` : undefined
          }
          value={selected.key}
          onChange={event => setChosen(event.target.value)}
        >
          {options.map(option => (
            <option key={option.key} value={option.key}>
              {option.label}
            </option>
          ))}
        </select>
      </label>
      {state.state === 'failed' && (
        <p role="alert">
          The record cannot be written: {state.message}
          {selected.start !== undefined &&
            `${state.message.endsWith('.') ? '' : '.'} Choose another start, or an empty record from the template.`}
        </p>
      )}
    </ActionBanner>
  )
}
