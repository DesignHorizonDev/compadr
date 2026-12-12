// Where the console finds the decisions to review. The console server
// answers `GET /api/reviews` with the branches that add or change a record
// with the status "proposed", compared with the reference it follows, and
// with the branches that change the code without proposing a record. The
// report of each branch is a report like the others, on the report routes.

export const REVIEWS_API = '/api/reviews'
/** The parameter of REVIEWS_API that names one repository. */
export const REVIEWS_REPOSITORY = 'repository'

/** A record that a branch adds or changes, with the status "proposed". */
export interface ProposedRecord {
  number: number
  /** Name of a record named by its date: its file name without `.md`. */
  name?: string
  title: string
  /** Path of the record in the repository. */
  file: string
  change: 'added' | 'changed'
}

/** The open pull request of a branch, when GitHub gives one. */
export interface PullRequestLink {
  number: number
  title: string
  url: string
  draft: boolean
}

export interface ReviewSummary {
  /** Identifier of the report of the branch, on the report routes. */
  reportId: string
  /** Identifier of the report of the reference the server follows. */
  baseReportId: string
  branch: string
  commit: string
  pullRequest: PullRequestLink | null
  proposed: ProposedRecord[]
  /**
   * When the head commit of the branch was committed (ISO 8601, with its
   * offset), or null when the server could not read it. An older server
   * leaves it out.
   */
  lastCommitAt?: string | null
  /**
   * Set when the server could not read the pull requests of the repository
   * of the branch. The pull request is then the one of the previous reading,
   * or null.
   */
  pullRequestUnreadable?: true
  /**
   * The declared features whose paths hold a file that the branch changes,
   * by identifier. Set for a branch with an open pull request only. An
   * older server leaves it out.
   */
  features?: string[]
}

/** A branch ahead of the reference that proposes no record. */
export interface BranchChange {
  /** Identifier of the report of the branch, on the report routes. */
  reportId: string
  /** Identifier of the report of the reference the server follows. */
  baseReportId: string
  branch: string
  commit: string
  pullRequest: PullRequestLink | null
  /**
   * Whether the branch changes a file of code, beyond the records and the
   * documentation. Absent from an older server: the page then counts it as
   * a change of the code.
   */
  changesCode?: boolean
  /**
   * When the head commit of the branch was committed (ISO 8601, with its
   * offset), or null when the server could not read it. An older server
   * leaves it out.
   */
  lastCommitAt?: string | null
  /**
   * Set when the server could not read the pull requests of the repository
   * of the branch. The pull request is then the one of the previous reading,
   * or null.
   */
  pullRequestUnreadable?: true
  /**
   * The declared features whose paths hold a file that the branch changes,
   * by identifier. Set for a branch with an open pull request only. An
   * older server leaves it out.
   */
  features?: string[]
}

/**
 * How far the commit that the console reads is behind the remote-tracking
 * branch of its reference, as the repository holds it: the server fetches
 * nothing. A reference without a remote branch to follow has no entry.
 */
export interface ReviewBase {
  /** The report of the followed reference. */
  baseReportId: string
  /** The followed reference, such as `develop`. */
  ref: string
  /** Its remote-tracking branch, such as `origin/develop`. */
  upstream: string
  /** The commits of the remote branch that the console does not read. */
  behind: number
  /** True when the remote branch has more commits than the server counts. */
  limited?: true
}

export interface ReviewList {
  reviews: ReviewSummary[]
  /** Absent from a server older than the drafting of decisions. */
  changes?: BranchChange[]
  /** Absent from a server older than this count. */
  bases?: ReviewBase[]
}

/** A list of reviews with the lists that an older server leaves out. */
export type ReviewLists = Required<Omit<ReviewList, 'bases'>> &
  Pick<ReviewList, 'bases'>

/** The entries of `bases` that read, the others left out. */
function readBases(value: unknown): ReviewBase[] {
  if (!Array.isArray(value)) return []
  return value.filter(
    (base): base is ReviewBase =>
      typeof base === 'object' &&
      base !== null &&
      typeof (base as ReviewBase).baseReportId === 'string' &&
      typeof (base as ReviewBase).ref === 'string' &&
      typeof (base as ReviewBase).upstream === 'string' &&
      Number.isInteger((base as ReviewBase).behind) &&
      (base as ReviewBase).behind >= 0
  )
}

export interface ReviewSource {
  /**
   * The reviews, or null when the server does not serve them. With the
   * identifier of a repository, the server may read that repository alone;
   * a server that does not know the parameter answers every repository.
   */
  list(repository?: string): Promise<ReviewLists | null>
}

/** Reads the reviews over HTTP. The development server has none (404). */
export function httpReviewSource(
  fetch: typeof globalThis.fetch = globalThis.fetch.bind(globalThis)
): ReviewSource {
  return {
    async list(repository) {
      const response = await fetch(
        repository === undefined
          ? REVIEWS_API
          : `${REVIEWS_API}?${new URLSearchParams({ [REVIEWS_REPOSITORY]: repository })}`,
        { headers: { accept: 'application/json' } }
      )
      if (response.status === 404) return null
      if (!response.ok) {
        throw new Error(`${REVIEWS_API} answered ${response.status}`)
      }
      const list = (await response.json()) as ReviewList
      return {
        reviews: list.reviews,
        changes: list.changes ?? [],
        bases: readBases(list.bases),
      }
    },
  }
}
