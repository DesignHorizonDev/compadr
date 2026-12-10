import { useState } from 'react'
import type { DraftState, InitDraftRequest } from '../drafts.ts'
import { Button } from '../ui/index.ts'

/**
 * The action that writes the first record of a repository in its draft, when
 * the server accepts it.
 */
export interface FirstRecordAction {
  /**
   * Writes a template with the status proposed in the draft of a report,
   * from a document or a cited number when the person chose one.
   */
  init: (reportId: string, start?: FirstRecordStart) => Promise<DraftState>
}

/** Where a first record starts, as the server of the drafts reads it. */
export type FirstRecordStart = NonNullable<InitDraftRequest['start']>

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The button of the step "write a first record". It writes the template in
 * the draft, then opens the draft. A refusal of the server shows its text.
 */
export function FirstRecordButton({
  reportId,
  action,
  variant = 'primary',
  onWritten,
}: {
  reportId: string
  action: FirstRecordAction
  /** Primary when the step is the next step of the page. */
  variant?: 'primary' | 'secondary'
  /** Opens the draft that holds the record. */
  onWritten: () => void
}) {
  const [state, setState] = useState<
    | { state: 'idle' }
    | { state: 'writing' }
    | { state: 'failed'; message: string }
  >({ state: 'idle' })
  return (
    <>
      <Button
        size="small"
        variant={variant}
        disabled={state.state === 'writing'}
        onClick={() => {
          setState({ state: 'writing' })
          action.init(reportId).then(
            () => {
              setState({ state: 'idle' })
              onWritten()
            },
            (error: unknown) =>
              setState({ state: 'failed', message: errorMessage(error) })
          )
        }}
      >
        {state.state === 'writing'
          ? 'Writing the record…'
          : 'Write a first record from a template'}
      </Button>
      {state.state === 'failed' && (
        <p role="alert">The record cannot be written: {state.message}</p>
      )}
    </>
  )
}
