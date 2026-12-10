// What the portal adds to the routes of the console: the overview of the
// repositories and the drift queue of all of them. The console alone does
// not serve these routes, and the source then answers null.
import type { NextStep } from '@compadr/format'
import { csrfHeaders } from './csrf.ts'
import type { DriftLevel } from './drift/signals.ts'
import type { DraftState } from './drafts.ts'

export const PORTAL_API = '/api/portal'

/** One repository of the portal, at its followed reference. */
export interface RepositoryOverview {
  /** Identifier of the report of the followed reference. */
  reportId: string
  name: string
  ref: string
  commit: string
  generatedAt: string
  decisions: {
    total: number
    inForce: number
    proposed: number
    /** Decisions with the status accepted, when the server gives the count. */
    accepted?: number
  }
  signals: Record<DriftLevel, number>
  /**
   * The decisions by state, when the server gives them. A decision counts
   * once, in the state of its most severe signal, as the list of decisions
   * shows it.
   */
  decisionStates?: Record<DriftLevel | 'inSync', number>
  /** Zones of code with a strong or partial coverage, or null without zones. */
  zones: { total: number; covered: number } | null
  /**
   * Last scheduled check of the reference, or null before the first one. A
   * check computes a new report only when the commit of the reference changed.
   */
  refreshedAt: string | null
  /** Why the last scheduled check failed, or null. */
  refreshError: string | null
  /** The next steps of the repository, when the server gives them. */
  steps?: NextStep[]
}

export interface PortalOverview {
  repositories: RepositoryOverview[]
  /** Repositories whose report could not be read. */
  problems: { reportId: string; message: string }[]
  /** Seconds between two scheduled checks, or 0 when none runs. */
  refreshIntervalSeconds: number
  /**
   * Repositories that the hosted service does not serve because of a quota.
   * The portal lists them for its administrators only.
   */
  unserved?: UnservedRepository[]
}

/** Why the hosted service does not serve a repository. */
export type UnservedReason = 'repositories' | 'size' | 'unknown-size'

/** A repository that the hosted service does not serve, for an administrator. */
export interface UnservedRepository {
  /** `owner/name` of the repository on GitHub. */
  github: string
  reason: UnservedReason
  /**
   * The quota: a number of repositories for `repositories`, kilobytes per
   * repository for `size` and `unknown-size`.
   */
  quota: number
  /** Size of the repository in kilobytes, when GitHub gave it. */
  kilobytes?: number
}

/** One signal of the drift queue. */
export interface QueueRow {
  reportId: string
  repository: string
  signalId: string
  level: DriftLevel
  title: string
  target: string
  note: string | null
  decision: number
  /**
   * Label of the decision, such as `ADR-0012` or `2020-09-24`. A server that
   * leaves it out lets the console label the number.
   */
  decisionLabel?: string
  decisionTitle: string | null
  area: string | null
  /** Date the drift relates to, or null. */
  citedAt: string | null
}

export interface DriftQueue {
  rows: QueueRow[]
}

export type Role = 'reader' | 'editor' | 'admin'

/** The person who uses the page. */
export interface Me {
  login: string
  name: string
  role: Role
  /** Whether the portal signs people in, and can sign them out. */
  signsIn: boolean
}

export interface Person {
  login: string
  name: string
  lastSeenAt: string
  seat: boolean
  /** Whether the seat gives the right to edit within the license. */
  active: boolean
  admin: boolean
}

export interface People {
  people: Person[]
  /** People who may edit: the seats and the administrators. */
  editors: number
  /** Editors that the license allows, administrators included. */
  limit: number
}

export type Verdict = 'approve' | 'request-changes' | 'comment'

/** The review of a draft, as the portal serves it. */
export interface DraftReview {
  draft: DraftState
  /** Commit at the tip of the draft, which a review names. */
  tip: string
  /** The commit whose patch this is, or null for the whole draft. */
  commit: string | null
  files: string[]
  patch: string
  truncated: boolean
  reviews: {
    login: string
    verdict: Verdict
    body: string
    tip: string
    at: string
  }[]
  comments: {
    login: string
    path: string
    line: number | null
    body: string
    tip: string
    at: string
  }[]
  publications: {
    login: string
    tip: string
    pullRequest: string | null
    pushedTo: string
    at: string
  }[]
  rule: {
    required: number
    approvedBy: string[]
    changesRequestedBy: string[]
    publishable: boolean
    reason: string | null
  }
}

/** The GitHub App of a portal, for an administrator. */
export interface GitHubAppState {
  /** The organization or user whose installation the portal reads. */
  organization: string
  /**
   * Whether the service that runs the portal holds the app. Its
   * administrators then choose the repositories in the settings of the
   * installation on GitHub, not in portal.yml.
   */
  managed?: boolean
  registered: boolean
  slug: string | null
  htmlUrl: string | null
  installUrl: string | null
  installation: {
    id: number
    account: string
    /** The page of the installation in the settings of GitHub. */
    settingsUrl?: string | null
  } | null
  /** Why the installation could not be read, or null. */
  problem: string | null
  repositories: {
    id: string
    github: string
    served: boolean
    error: string | null
  }[]
}

/** The license of a portal, as the people of the team see it. */
export interface LicenseInfo {
  mode: 'licensed' | 'free'
  reason: string | null
  limits: { repositories: number | null; editors: number }
  license: {
    id: string
    licensee: string
    plan: string
    expiresAt: string
    /** Whether the hosted service signed it as a trial. */
    trial?: boolean
  } | null
  /** Repositories that wait for a license. */
  unlicensedRepositories: string[]
}

/** The AI credits of the month, as the assist service counts them, in UTC. */
export interface UsageInfo {
  /** YYYY-MM. */
  month: string
  /** Credits included each month, from the license. */
  included: number
  /** The cap in force. */
  cap: number
  /**
   * Whether an administrator set the cap; otherwise it is the included volume,
   * and the credits of the packs where the service counts packs.
   */
  capSet: boolean
  used: number
  byKind: Record<string, number>
  byRepository: Record<string, number>
  /**
   * Whether the assist service records the outcomes of the suggestions of
   * the customer. Absent when the service records none.
   */
  outcomes?: boolean
  /**
   * Credits that the prepaid packs of the customer hold now. Absent when the
   * assist service counts no packs.
   */
  packBalance?: number
  /**
   * The credits of the month by GitHub login, the largest first, for the
   * administrators. The line with `login: null` holds the calls that named
   * no person, such as those of a CI token. Absent when the service does not
   * count by login. The console reads it with `readByLogin`.
   */
  byLogin?: LoginCredits[]
}

/** The credits that the calls of one person used, or of no person. */
export interface LoginCredits {
  login: string | null
  credits: number
}

/** Where the number of approvals of a repository comes from. */
export type PublicationRuleSource = 'setting' | 'configuration' | 'default'

/** The approvals that a repository requires before a draft is published. */
export interface RepositoryRule {
  repository: string
  approvals: number
  source: PublicationRuleSource
  /** Who set the number, and when, for a setting of an administrator. */
  setBy: string | null
  setAt: string | null
}

/**
 * The rules of publication of a portal: the approvals of each repository,
 * and the number of editors and of approvals that the default gives.
 */
export interface PublicationRules {
  editors: number
  defaultApprovals: number
  repositories: RepositoryRule[]
}

/** The invitations of a customer of the hosted service, for its administrators. */
export interface InvitationsInfo {
  /** Invitations that the customer can send in all. */
  allowance: number
  /** Invitations that the customer can still send. */
  remaining: number
  /** ISO date from which the customer can invite. */
  invitesFrom: string
  /** The page where an invited account signs up. */
  signUpUrl: string
  /** The invitations sent, the most recent first. */
  invitations: {
    account: string
    email: string | null
    invitedBy: string | null
    invitedAt: string
    expiresAt: string
    usedAt: string | null
    status: 'open' | 'used' | 'expired' | 'revoked'
  }[]
}

/**
 * The plan of the account that runs the portal, as the service that hosts
 * the portal names it. A portal that no service hosts has no such route.
 */
export interface AccountInfo {
  /** The name of the plan, such as "Pro", "Pro trial" or "Free". */
  plan: string
  /** The date when the plan ends, ISO, or null. */
  endsAt: string | null
  /** The date when the plan renews, ISO, or null. */
  renewsAt: string | null
  /**
   * Pages of the service for the account, such as its billing. The console
   * shows only the paths of the portal itself.
   */
  links: { label: string; href: string }[]
}

/**
 * A connection of the command line to the portal: a token that a person
 * received with `compadr auth login`. The portal never gives the token
 * itself, nor anything that derives from it.
 */
export interface CliConnection {
  id: string
  /** The person who connected, given to an administrator only. */
  login?: string | null
  /** The short name of the machine that the command line sent, or null. */
  machine: string | null
  createdAt: string
  lastUsedAt: string | null
  expiresAt: string | null
}

/**
 * The connections of the command line that the person sees: their own, or
 * every connection of the portal for an administrator.
 */
export interface CliConnectionsInfo {
  connections: CliConnection[]
}

/** A token that a CI uses on some repositories of the portal. */
export interface CiToken {
  id: string
  name: string
  /** `owner/name` of each repository that the token may name. */
  repositories: string[]
  /** The administrator who created the token, or null. */
  createdBy: string | null
  createdAt: string
  expiresAt: string
  lastUsedAt: string | null
  revokedAt: string | null
}

/** The CI tokens of the portal, for an administrator. */
export interface CiTokensInfo {
  tokens: CiToken[]
  /** `owner/name` of the repositories that the portal serves. */
  repositories: string[]
}

/** What an administrator gives to create a CI token. */
export interface CiTokenRequest {
  name: string
  repositories: string[]
  /** Days before the token expires, from 1 to 365. */
  expiresInDays: number
}

/** The CI tokens after a creation, with the new token, given only once. */
export interface CreatedCiToken extends CiTokensInfo {
  token: string
}

export const SIGN_OUT_PATH = '/auth/logout'
/** The page after a sign-out, which does not sign in again. */
export const SIGNED_OUT_PATH = '/auth/signed-out'

export interface PortalSource {
  /** The overview, or null when the server is not a portal. */
  overview(): Promise<PortalOverview | null>
  queue(): Promise<DriftQueue>
  me(): Promise<Me | null>
  people(): Promise<People>
  /** Gives (true) or takes back (false) the editor seat of a person. */
  setSeat(login: string, seat: boolean): Promise<People>
  signOut(): Promise<void>
  /** The review of a draft, or of one of its commits. */
  draftReview(
    repository: string,
    draft: string,
    commit?: string
  ): Promise<DraftReview>
  reviewDraft(
    repository: string,
    draft: string,
    review: { tip: string; verdict: Verdict; body: string }
  ): Promise<DraftReview>
  commentDraft(
    repository: string,
    draft: string,
    comment: { tip: string; path: string; line: number | null; body: string }
  ): Promise<DraftReview>
  publishDraft(
    repository: string,
    draft: string,
    tip: string
  ): Promise<DraftReview>
  /** The license of the portal, or null when the server is not a portal. */
  license(): Promise<LicenseInfo | null>
  /** The GitHub App, or null when the portal reads no repository through one. */
  githubApp(): Promise<GitHubAppState | null>
  /** Starts the registration: where to post the manifest, and the manifest. */
  startGithubApp(): Promise<{ action: string; manifest: string }>
  /** The AI credits of the month, or null when the portal asks no service. */
  usage(): Promise<UsageInfo | null>
  /** Sets the cap of the AI credits; null removes the cap that an administrator set. */
  setUsageCap(cap: number | null): Promise<UsageInfo>
  /** Turns the outcome signal of the customer on or off. */
  setUsageOutcomes(on: boolean): Promise<UsageInfo>
  /**
   * The invitations of the customer, or null when no hosted service runs
   * the portal.
   */
  invitations(): Promise<InvitationsInfo | null>
  /** Invites a GitHub account, with an optional address to write to. */
  invite(account: string, email: string | null): Promise<InvitationsInfo>
  /**
   * The plan of the account, or null when no hosted service runs the
   * portal.
   */
  account(): Promise<AccountInfo | null>
  /**
   * The connections of the command line, or null when the portal does not
   * serve them.
   */
  cliConnections(): Promise<CliConnectionsInfo | null>
  /** Revokes a connection of the command line. */
  revokeCliConnection(id: string): Promise<CliConnectionsInfo>
  /** The CI tokens, or null when the portal does not serve them. */
  ciTokens(): Promise<CiTokensInfo | null>
  /** Creates a CI token; the answer holds the token, and only this one does. */
  createCiToken(request: CiTokenRequest): Promise<CreatedCiToken>
  /** Revokes a CI token. */
  revokeCiToken(id: string): Promise<CiTokensInfo>
  /** The rules of publication, or null when the portal does not serve them. */
  publicationRules(): Promise<PublicationRules | null>
  /** Sets the approvals of a repository; an administrator only. */
  setPublicationRule(
    repository: string,
    approvals: number
  ): Promise<PublicationRules>
  /** Removes the setting of a repository; an administrator only. */
  removePublicationRule(repository: string): Promise<PublicationRules>
}

/** A failure that the portal answered with a status other than 2xx. */
export class AnswerError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.name = 'AnswerError'
    this.status = status
  }
}

/**
 * Whether an answer says that the server has no such route. The console
 * alone answers its page, with 200, on every path that is not one of its
 * routes, and a portal without the route answers 404. Any other status is a
 * failure of the route, even when a proxy answers it with a page.
 */
export function routeAbsent(response: Response): boolean {
  const type = response.headers.get('content-type') ?? ''
  return (
    response.status === 404 ||
    (response.ok && !type.startsWith('application/json'))
  )
}

export function httpPortalSource(
  fetch: typeof globalThis.fetch = globalThis.fetch.bind(globalThis)
): PortalSource {
  async function getJson(url: string): Promise<unknown> {
    const response = await fetch(url, {
      headers: { accept: 'application/json' },
    })
    if (routeAbsent(response)) return null
    if (!response.ok)
      throw new AnswerError(
        `${url} answered ${response.status}`,
        response.status
      )
    return response.json()
  }
  const draftPath = (repository: string, draft: string) =>
    `${PORTAL_API}/drafts/${encodeURIComponent(repository)}/${encodeURIComponent(draft)}`
  /** A request whose error answer explains itself in an `error` field. */
  async function send<T>(method: string, url: string, body?: unknown) {
    const response = await fetch(url, {
      method,
      headers: {
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        // Every request that writes repeats the token of the session.
        ...(method === 'GET' ? {} : csrfHeaders()),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    if (!response.ok) {
      const reason = await response
        .json()
        .then(answer => (answer as { error?: unknown }).error)
        .catch(() => undefined)
      throw new AnswerError(
        typeof reason === 'string'
          ? reason
          : `${url} answered ${response.status}`,
        response.status
      )
    }
    return (await response.json()) as T
  }
  /**
   * A route that only some portals have: null when the portal answers 404
   * or a page, the `error` of the answer when it fails.
   */
  async function getOptional<T>(url: string): Promise<T | null> {
    const response = await fetch(url, {
      headers: { accept: 'application/json' },
    })
    if (routeAbsent(response)) return null
    if (!response.ok) {
      const reason = await response
        .json()
        .then(body => (body as { error?: unknown }).error)
        .catch(() => undefined)
      throw new AnswerError(
        typeof reason === 'string'
          ? reason
          : `${url} answered ${response.status}`,
        response.status
      )
    }
    return (await response.json()) as T
  }
  return {
    async overview() {
      return (await getJson(`${PORTAL_API}/overview`)) as PortalOverview | null
    },
    async queue() {
      const body = (await getJson(`${PORTAL_API}/queue`)) as DriftQueue | null
      return body ?? { rows: [] }
    },
    async me() {
      return (await getJson(`${PORTAL_API}/me`)) as Me | null
    },
    async people() {
      const body = (await getJson(`${PORTAL_API}/people`)) as People | null
      return body ?? { people: [], editors: 0, limit: 0 }
    },
    async setSeat(login, seat) {
      const url = `${PORTAL_API}/seats/${encodeURIComponent(login)}`
      const response = await fetch(url, {
        method: seat ? 'PUT' : 'DELETE',
        headers: { accept: 'application/json', ...csrfHeaders() },
      })
      if (!response.ok) {
        const reason = await response
          .json()
          .then(body => (body as { error?: unknown }).error)
          .catch(() => undefined)
        throw new AnswerError(
          typeof reason === 'string'
            ? reason
            : `${url} answered ${response.status}`,
          response.status
        )
      }
      return (await response.json()) as People
    },
    async draftReview(repository, draft, commit) {
      const query =
        commit === undefined ? '' : `?commit=${encodeURIComponent(commit)}`
      return send<DraftReview>('GET', `${draftPath(repository, draft)}${query}`)
    },
    reviewDraft: (repository, draft, review) =>
      send<DraftReview>(
        'POST',
        `${draftPath(repository, draft)}/reviews`,
        review
      ),
    commentDraft: (repository, draft, comment) =>
      send<DraftReview>(
        'POST',
        `${draftPath(repository, draft)}/comments`,
        comment
      ),
    publishDraft: (repository, draft, tip) =>
      send<DraftReview>('POST', `${draftPath(repository, draft)}/publish`, {
        tip,
      }),
    async license() {
      return (await getJson(`${PORTAL_API}/license`)) as LicenseInfo | null
    },
    async githubApp() {
      return (await getJson(
        `${PORTAL_API}/github-app`
      )) as GitHubAppState | null
    },
    startGithubApp: () =>
      send<{ action: string; manifest: string }>(
        'POST',
        `${PORTAL_API}/github-app/manifest`,
        {}
      ),
    usage: () => getOptional<UsageInfo>(`${PORTAL_API}/usage`),
    setUsageCap: cap =>
      send<UsageInfo>('PUT', `${PORTAL_API}/usage/cap`, { cap }),
    setUsageOutcomes: on =>
      send<UsageInfo>('PUT', `${PORTAL_API}/usage/outcomes`, { outcomes: on }),
    invitations: () =>
      getOptional<InvitationsInfo>(`${PORTAL_API}/invitations`),
    invite: (account, email) =>
      send<InvitationsInfo>('POST', `${PORTAL_API}/invitations`, {
        account,
        email,
      }),
    account: () => getOptional<AccountInfo>(`${PORTAL_API}/account`),
    cliConnections: () =>
      getOptional<CliConnectionsInfo>(`${PORTAL_API}/cli-connections`),
    revokeCliConnection: id =>
      send<CliConnectionsInfo>(
        'DELETE',
        `${PORTAL_API}/cli-connections/${encodeURIComponent(id)}`
      ),
    ciTokens: () => getOptional<CiTokensInfo>(`${PORTAL_API}/ci-tokens`),
    createCiToken: request =>
      send<CreatedCiToken>('POST', `${PORTAL_API}/ci-tokens`, request),
    revokeCiToken: id =>
      send<CiTokensInfo>(
        'DELETE',
        `${PORTAL_API}/ci-tokens/${encodeURIComponent(id)}`
      ),
    publicationRules: () =>
      getOptional<PublicationRules>(`${PORTAL_API}/publication-rules`),
    setPublicationRule: (repository, approvals) =>
      send<PublicationRules>(
        'PUT',
        `${PORTAL_API}/publication-rules/${encodeURIComponent(repository)}`,
        { approvals }
      ),
    removePublicationRule: repository =>
      send<PublicationRules>(
        'DELETE',
        `${PORTAL_API}/publication-rules/${encodeURIComponent(repository)}`
      ),
    async signOut() {
      const response = await fetch(SIGN_OUT_PATH, {
        method: 'POST',
        headers: csrfHeaders(),
      })
      if (!response.ok) {
        throw new Error(`${SIGN_OUT_PATH} answered ${response.status}`)
      }
    },
  }
}
