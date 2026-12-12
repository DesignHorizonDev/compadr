import { createContext, useContext, useState } from 'react'
import { count } from '../format.ts'
import {
  DRAFT_ACTIONS,
  type AcceptDecisionRequest,
  type AnchorRequest,
  type CheckRequest,
  type DraftActionName,
  type DraftSource,
  type DraftState,
  type FeatureRequest,
  type InitDraftRequest,
  type ValidateRulesRequest,
} from '../drafts.ts'

/** The draft of the report on screen, and the actions that fill it. */
export interface DraftContextValue {
  /** The draft, null when the server keeps none, undefined while loading. */
  draft: DraftState | null | undefined
  check: (request: CheckRequest) => Promise<DraftState>
  anchor: (request: AnchorRequest) => Promise<DraftState>
  accept: (request: AcceptDecisionRequest) => Promise<DraftState>
  validateRules: (request: ValidateRulesRequest) => Promise<DraftState>
  /** Declares or corrects a feature in features.yml. */
  feature: (request: FeatureRequest) => Promise<DraftState>
  /**
   * Writes the first record of the repository of report `reportId`, which
   * need not be the report on screen, into the selected draft.
   */
  init: (reportId: string, request: InitDraftRequest) => Promise<DraftState>
  /**
   * The actions of correction that the pages offer: the `draft:*` actions of
   * the capabilities of the server, or every action on a server without
   * them. None when the console has no draft source.
   */
  actions: ReadonlySet<DraftActionName>
  /** Shows a report, such as the report of the draft. */
  showReport: (id: string) => void
  /** Makes the actions fill another draft of the repository, by name. */
  selectDraft: (name: string) => void
  /**
   * Reads the default draft of the repository of report `reportId`, which
   * need not be the report on screen, with the list of its drafts. Absent
   * when the console keeps no draft.
   */
  read?: (reportId: string) => Promise<DraftState | null>
}

const NO_DRAFT: DraftContextValue = {
  draft: null,
  check: () => Promise.reject(new Error('The console keeps no draft')),
  anchor: () => Promise.reject(new Error('The console keeps no draft')),
  accept: () => Promise.reject(new Error('The console keeps no draft')),
  validateRules: () => Promise.reject(new Error('The console keeps no draft')),
  feature: () => Promise.reject(new Error('The console keeps no draft')),
  init: () => Promise.reject(new Error('The console keeps no draft')),
  actions: new Set(),
  showReport: () => {},
  selectDraft: () => {},
}

/** Every action of correction, for a server that keeps drafts. */
const EVERY_ACTION: ReadonlySet<DraftActionName> = new Set(
  Object.keys(DRAFT_ACTIONS) as DraftActionName[]
)

/**
 * The actions of the context that name their repository, rather than act on
 * the report on screen, and the actions that the server accepts. `changed`
 * records the new state of the draft.
 */
export function repositoryDraftActions(
  drafts: DraftSource | undefined,
  draftName: string | undefined,
  changed: (reportId: string) => (state: DraftState) => DraftState,
  /** The actions that the server accepts, when it says so. */
  accepted: ReadonlySet<DraftActionName> = EVERY_ACTION
): Pick<DraftContextValue, 'init' | 'actions' | 'read'> {
  if (drafts === undefined) {
    return { init: NO_DRAFT.init, actions: NO_DRAFT.actions }
  }
  return {
    // The draft of the repository, whose list names every other draft.
    read: reportId => drafts.get(reportId),
    init: (reportId, request) =>
      drafts
        .init(reportId, { ...request, draft: draftName })
        .then(changed(reportId)),
    actions: accepted,
  }
}

export const DraftContext = createContext<DraftContextValue>(NO_DRAFT)

export function useDraft(): DraftContextValue {
  return useContext(DraftContext)
}

/**
 * A button that adds a correction to the draft, then says how many commits
 * the draft holds, or why the server refused it.
 */
export function AddToDraftButton({
  label,
  add,
  onAdded,
  primary = false,
  disabled = false,
}: {
  label: string
  add: () => Promise<DraftState>
  onAdded?: (draft: DraftState) => void
  /** The main action of a banner. */
  primary?: boolean
  /** Whether the change cannot be sent as it stands. */
  disabled?: boolean
}) {
  const [status, setStatus] = useState<
    | { state: 'idle' }
    | { state: 'adding' }
    | { state: 'added'; draft: DraftState }
    | { state: 'failed'; message: string }
  >({ state: 'idle' })
  return (
    <>
      <button
        type="button"
        className={primary ? 'ui-button ui-button-primary' : 'close'}
        disabled={disabled || status.state === 'adding'}
        onClick={() => {
          setStatus({ state: 'adding' })
          add().then(
            draft => {
              setStatus({ state: 'added', draft })
              onAdded?.(draft)
            },
            (error: unknown) =>
              setStatus({
                state: 'failed',
                message: error instanceof Error ? error.message : String(error),
              })
          )
        }}
      >
        {status.state === 'adding' ? 'Adding…' : label}
      </button>
      {status.state === 'added' && (
        <p className="hint" role="status">
          Added to the draft <code>{status.draft.name}</code>, which now holds{' '}
          {count(status.draft.commits.length, 'commit')}.
        </p>
      )}
      {status.state === 'failed' && (
        <p className="hint" role="alert">
          The draft refused the change: {status.message}
        </p>
      )}
    </>
  )
}
