// What the person can do on the page, as the server describes it.
// `GET /api/capabilities` answers with `Capabilities`. The console serves it,
// and so does a portal in front of the console. A server without the route
// gets the defaults: every kind of local command shows, as before the route.

import { DRAFT_ACTIONS, type DraftActionName } from './drafts.ts'

export const CAPABILITIES_API = '/api/capabilities'

/** The actions that the pages offer, by name. */
export const ACTIONS = [
  'draft:checks',
  'draft:anchors',
  'draft:accepts',
  'draft:rules',
  'draft:init',
  'draft:features',
  'draft:publish',
  'assist:plain',
  'assist:draft',
  'assist:recommend',
] as const
export type Action = (typeof ACTIONS)[number]

/** The kinds of local commands that a page can show. */
export const COMMAND_KINDS = [
  /** `compadr draft publish` and `compadr draft discard`. */
  'draft',
  /** `compadr anchor`. */
  'anchor',
  /** `compadr check`, to mark links as checked. */
  'mark-checked',
  /** `compadr assist accept` and `compadr assist consolidate`. */
  'assist',
  /** The commands that open or settle a pull request from a clone. */
  'pull-request',
  /** `compadr drift --out`. */
  'drift',
] as const
export type CommandKind = (typeof COMMAND_KINDS)[number]

export type AssistKind = 'plain' | 'draft' | 'recommend' | 'consolidate'

export interface Capabilities {
  /** The version of the contract. The pages ignore an unknown field. */
  version: 1
  /** `local`: the console on a workstation. `portal`: a portal. */
  mode: 'local' | 'portal'
  /** The role of the person on a portal; null on a local console. */
  role: 'reader' | 'editor' | 'admin' | null
  /** The actions that the pages offer. An absent action has no button. */
  actions: Action[]
  /** The kinds of local commands that the pages show. */
  commands: CommandKind[]
  /** The highest cost of a call of each kind, in credits, when billed. */
  maxCost: Partial<Record<AssistKind, number>>
  /**
   * The optional views that the server serves, such as `documents`. Absent,
   * the server serves every optional view.
   */
  optionalViews?: string[]
  /**
   * False when the person hides the mentions of the hosted portal
   * (`COMPADR_NO_HINTS`). Absent, a local console shows them.
   */
  hints?: false
}

/**
 * The actions of correction that the capabilities offer, by the name of
 * their route: `draft:checks` gives `checks`. `draft:publish` is no action
 * of correction.
 */
export function draftActionsOf(
  capabilities: Pick<Capabilities, 'actions'>
): Set<DraftActionName> {
  const names = new Set<DraftActionName>()
  for (const action of capabilities.actions) {
    const name = action.slice('draft:'.length)
    if (action.startsWith('draft:') && Object.hasOwn(DRAFT_ACTIONS, name)) {
      names.add(name as DraftActionName)
    }
  }
  return names
}

export interface CapabilitySource {
  /** The capabilities of the server, or null when it does not serve them. */
  read(): Promise<Capabilities | null>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** The known names of `value`, in order; unknown names are ignored. */
function known<T extends string>(
  value: unknown,
  names: readonly T[]
): T[] | undefined {
  if (!Array.isArray(value)) return undefined
  return names.filter(name => value.includes(name))
}

/** The capabilities in a body, or null when the body is not version 1. */
export function capabilitiesOf(body: unknown): Capabilities | null {
  if (!isRecord(body) || body.version !== 1) return null
  const mode = body.mode
  if (mode !== 'local' && mode !== 'portal') return null
  const role =
    body.role === 'reader' || body.role === 'editor' || body.role === 'admin'
      ? body.role
      : null
  const actions = known(body.actions, ACTIONS)
  const commands = known(body.commands, COMMAND_KINDS)
  if (actions === undefined || commands === undefined) return null
  const maxCost: Capabilities['maxCost'] = {}
  if (isRecord(body.maxCost)) {
    for (const kind of [
      'plain',
      'draft',
      'recommend',
      'consolidate',
    ] as const) {
      const cost = body.maxCost[kind]
      if (typeof cost === 'number' && Number.isFinite(cost) && cost >= 0) {
        maxCost[kind] = cost
      }
    }
  }
  const capabilities: Capabilities = {
    version: 1,
    mode,
    role,
    actions,
    commands,
    maxCost,
  }
  if (body.hints === false) capabilities.hints = false
  if (Array.isArray(body.optionalViews)) {
    capabilities.optionalViews = body.optionalViews.filter(
      (view): view is string => typeof view === 'string'
    )
  }
  return capabilities
}

export function httpCapabilitySource(
  fetch: typeof globalThis.fetch = globalThis.fetch.bind(globalThis)
): CapabilitySource {
  return {
    async read() {
      const response = await fetch(CAPABILITIES_API, {
        headers: { accept: 'application/json' },
      })
      // A server older than the route answers 404, or its page.
      if (!response.ok) return null
      if (
        !(response.headers.get('content-type') ?? '').includes(
          'application/json'
        )
      ) {
        return null
      }
      return capabilitiesOf(await response.json())
    },
  }
}
