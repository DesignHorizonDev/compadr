import type { DraftState, InitDraftRequest } from '../drafts.ts'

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
