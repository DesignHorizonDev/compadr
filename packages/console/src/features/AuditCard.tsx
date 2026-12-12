// The audit of a declared feature: what the repository holds for the code
// under its paths. The card reads the `audit` of the report and computes
// nothing. A count of zero is a result, and a reading that could not be
// made says why: the two never look alike.
import { Fragment, useContext, useState, type ReactNode } from 'react'
import type { Feature, FeatureAudit } from '@compadr/format'
import { formatDate } from '../drift/signals.ts'
import { count } from '../format.ts'
import { safeHref } from '../links.ts'
import { LocalConsoleContext } from '../local-console.ts'
import { Button, Card, EmptyState } from '../ui/index.ts'

const DESCRIPTION =
  'What the repository holds for the code under the paths of this feature. Automatic.'

/** An open pull request that changes the code of a feature. */
export interface AuditPull {
  number: number
  title: string
  url: string
  draft: boolean
  branch: string
  /** When the head commit of the branch was committed, when the server says. */
  lastCommitAt?: string | null
}

/**
 * The open pull requests of the code of a feature: still read, not read
 * (the server could not list them), or read.
 */
export type AuditPulls =
  | { state: 'loading' }
  | { state: 'unread' }
  | { state: 'ready'; pulls: AuditPull[] }

export interface AuditCardProps {
  feature: Feature
  /** Absent on a page that reads no pull request: the row then stays out. */
  pulls?: AuditPulls
  onOpenReviews?: () => void
  /** Opens the correction of the feature on its paths. Absent on a page that cannot correct. */
  onEditPaths?: () => void
}

/**
 * The card "Audit" of the page of a declared feature, or nothing: a
 * proposal has no audit, and neither has a report written before the
 * audit existed.
 */
export function AuditCard({
  feature,
  pulls,
  onOpenReviews,
  onEditPaths,
}: AuditCardProps) {
  if (feature.source !== 'declared') return null
  if ((feature.paths ?? []).length === 0) {
    return (
      <Card title="Audit" description={DESCRIPTION}>
        <EmptyState
          title="The audit needs the paths of this feature"
          action={
            onEditPaths !== undefined && (
              <Button variant="primary" onClick={onEditPaths}>
                Add paths
              </Button>
            )
          }
        >
          <p>
            The audit reads the tests, the documents
            {pulls === undefined
              ? ' and the people'
              : ', the people and the open pull requests'}{' '}
            of the code under the paths of a feature. The glossary gives no path
            for this feature.
          </p>
          {onEditPaths === undefined && (
            <p>
              A person who can edit the draft adds them with "Edit the feature".
            </p>
          )}
        </EmptyState>
      </Card>
    )
  }
  const audit = feature.audit
  if (audit === undefined) return null
  if (matchesNoFile(feature, audit)) {
    return (
      <Card title="Audit" description={DESCRIPTION}>
        <EmptyState title="The paths of this feature match no file">
          <p>
            The audit has nothing to read. Check the paths in the card "Paths".
          </p>
        </EmptyState>
      </Card>
    )
  }
  const people =
    audit.owners !== undefined ||
    audit.authors !== undefined ||
    audit.partialHistory === true
  return (
    <Card title="Audit" description={DESCRIPTION}>
      <ul className="feature-audit">
        <Row label="Tests">
          <Tests tests={audit.tests} onEditPaths={onEditPaths} />
        </Row>
        <Row label="Documents">
          <Documents documents={audit.documents} />
        </Row>
        {people && (
          <Row label="People">
            <Owners owners={audit.owners} />
            <Authors
              authors={audit.authors}
              partial={audit.partialHistory === true}
            />
          </Row>
        )}
        {pulls !== undefined && (
          <Row label="Open pull requests">
            <Pulls pulls={pulls} onOpenReviews={onOpenReviews} />
          </Row>
        )}
      </ul>
    </Card>
  )
}

/** Whether no tracked file is under the paths, as far as the report tells. */
function matchesNoFile(feature: Feature, audit: FeatureAudit): boolean {
  const sources = feature.pathFiles
  return (
    sources !== undefined &&
    sources.cited + sources.uncited === 0 &&
    audit.tests.files === 0 &&
    audit.documents.under.files === 0 &&
    (audit.owners === undefined ||
      audit.owners.count + audit.owners.unowned === 0)
  )
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <li className="feature-audit-row">
      <h3 className="feature-audit-label">{label}</h3>
      <div className="feature-audit-body">{children}</div>
    </li>
  )
}

/** A list that stays folded until a person opens it. */
function Folded({
  noun,
  children,
}: {
  noun: 'files' | 'documents'
  children: ReactNode
}) {
  const [shown, setShown] = useState(false)
  return (
    <>
      <div>
        <button
          type="button"
          className="link-button"
          aria-expanded={shown}
          onClick={() => setShown(!shown)}
        >
          {shown ? `Hide the ${noun}` : `Show the ${noun}`}
        </button>
      </div>
      {shown && children}
    </>
  )
}

function Tests({
  tests,
  onEditPaths,
}: {
  tests: FeatureAudit['tests']
  onEditPaths?: () => void
}) {
  if (tests.files === 0) {
    return (
      <>
        <p className="feature-audit-result">
          <b>No test file</b> under the paths.
        </p>
        <p className="hint">
          Compadr counts the files that a name or a folder marks as tests, such
          as <code>billing.test.ts</code>, <code>billing_test.go</code> or{' '}
          <code>tests/</code>. It does not count a test kept outside the paths.
        </p>
        {onEditPaths !== undefined && (
          <div className="feature-audit-actions">
            <Button size="small" onClick={onEditPaths}>
              Edit the paths
            </Button>
          </div>
        )}
      </>
    )
  }
  return (
    <>
      <p className="feature-audit-result">
        <b>{count(tests.files, 'test file')}</b> under the paths
      </p>
      <Folded noun="files">
        <ul className="feature-audit-list">
          {tests.listed.map(file => (
            <li key={file}>
              <code>{file}</code>
            </li>
          ))}
        </ul>
        {tests.files > tests.listed.length && (
          <p className="hint">
            The report lists the first {tests.listed.length} of {tests.files}{' '}
            files.
          </p>
        )}
      </Folded>
    </>
  )
}

function Documents({ documents }: { documents: FeatureAudit['documents'] }) {
  const { under, naming, searched } = documents
  const total = under.files + naming.files
  const listed = under.listed.length + naming.listed.length
  const underCount = (
    <b>{under.files === 0 ? 'No document' : count(under.files, 'document')}</b>
  )
  return (
    <>
      {!searched ? (
        <p className="feature-audit-result">
          {underCount} under the paths{under.files === 0 ? '.' : ''}
        </p>
      ) : total === 0 ? (
        <p className="feature-audit-result">
          <b>No document</b> under the paths, and no document names a path of
          the feature.
        </p>
      ) : (
        <p className="feature-audit-result">
          {underCount} under the paths ·{' '}
          <b>
            {naming.files === 0
              ? 'No document'
              : count(naming.files, 'document')}
          </b>{' '}
          {naming.files === 1 || naming.files === 0 ? 'names' : 'name'} a path
          of the feature
        </p>
      )}
      {!searched && (
        <p className="hint">
          The paths of this feature hold a wildcard or a single folder: Compadr
          does not search the documents for them.
        </p>
      )}
      {total > 0 && (
        <Folded noun="documents">
          <ul className="feature-audit-list">
            {under.listed.map(file => (
              <li key={file}>
                <code>{file}</code>
                <span className="muted">under the paths</span>
              </li>
            ))}
            {naming.listed.map(document => (
              <li key={document.path}>
                <code>{document.path}</code>
                <span className="muted">{count(document.lines, 'line')}</span>
              </li>
            ))}
          </ul>
          {total > listed && (
            <p className="hint">
              The report lists the first {listed} of {total} documents.
            </p>
          )}
        </Folded>
      )}
    </>
  )
}

function Owners({ owners }: { owners: FeatureAudit['owners'] }) {
  if (owners === undefined) {
    return (
      <p className="feature-audit-absent">
        The repository has no CODEOWNERS file.
      </p>
    )
  }
  // The owners are counted on the source files, as the card "Paths" counts
  // them: paths that hold tests or documents only give no file to own.
  if (owners.count === 0 && owners.unowned === 0) {
    return (
      <p className="feature-audit-absent">
        No source file under the paths has an owner to read in{' '}
        <code>{owners.file}</code>.
      </p>
    )
  }
  return (
    <>
      {owners.owners.length > 0 && (
        <>
          <p className="feature-audit-subtitle">
            Owners in <code>{owners.file}</code>
          </p>
          <dl className="facts feature-audit-people">
            {owners.owners.map(({ owner, files }) => (
              <Fragment key={owner}>
                <dt>
                  <code>{owner}</code>
                </dt>
                <dd>{count(files, 'file')}</dd>
              </Fragment>
            ))}
          </dl>
        </>
      )}
      {owners.count > owners.owners.length && (
        <p className="hint">
          The report lists the first {owners.owners.length} of {owners.count}{' '}
          owners.
        </p>
      )}
      {owners.unowned > 0 && (
        <p className="hint">
          {count(owners.unowned, 'file')}{' '}
          {owners.unowned === 1 ? 'has' : 'have'} no owner in{' '}
          <code>{owners.file}</code>.
        </p>
      )}
    </>
  )
}

const AUTHORS_NOTE =
  'The count reads the author name of each commit. It leaves out merges and automated accounts.'

function Authors({
  authors,
  partial,
}: {
  authors: FeatureAudit['authors']
  partial: boolean
}) {
  if (partial) {
    return (
      <p className="feature-audit-absent">
        The history of this clone is partial: the authors are not counted.
      </p>
    )
  }
  if (authors === undefined) return null
  if (authors.commits === 0) {
    return (
      <p className="feature-audit-result">
        <b>No commit</b> changed this code in the last 12 months.
      </p>
    )
  }
  if (authors.people === 1) {
    return (
      <>
        <p className="feature-audit-result">
          <b>One person</b> wrote the{' '}
          {authors.commits === 1 ? 'commit' : `${authors.commits} commits`} that
          changed this code in the last 12 months.
        </p>
        <p className="hint">{AUTHORS_NOTE}</p>
      </>
    )
  }
  return (
    <>
      <p className="feature-audit-subtitle">
        Most active in the last 12 months
      </p>
      <dl className="facts feature-audit-people">
        {authors.top.map(({ name, commits }) => (
          <Fragment key={name}>
            <dt>{name}</dt>
            <dd>{count(commits, 'commit')}</dd>
          </Fragment>
        ))}
      </dl>
      <p className="hint">
        {count(authors.commits, 'commit')} by {authors.people} people changed
        this code. {AUTHORS_NOTE}
      </p>
    </>
  )
}

function Pulls({
  pulls,
  onOpenReviews,
}: {
  pulls: AuditPulls
  onOpenReviews?: () => void
}) {
  // A portal reads the pull requests on its server, without the GitHub CLI.
  const local = useContext(LocalConsoleContext)
  const reviews = onOpenReviews !== undefined && (
    <div className="feature-audit-actions">
      <button type="button" className="link-button" onClick={onOpenReviews}>
        Open Reviews
      </button>
    </div>
  )
  if (pulls.state === 'loading') {
    return (
      <p className="feature-audit-absent" role="status">
        Reading the pull requests…
      </p>
    )
  }
  if (pulls.state === 'unread') {
    return (
      <>
        <p className="feature-audit-absent">
          The pull requests could not be read.
          {local ? ' The console reads them with the GitHub CLI.' : ''}
        </p>
        {reviews}
      </>
    )
  }
  if (pulls.pulls.length === 0) {
    return (
      <p className="feature-audit-result">
        <b>No open pull request</b> changes this code.
      </p>
    )
  }
  return (
    <>
      <p className="feature-audit-result">
        <b>{count(pulls.pulls.length, 'open pull request')}</b>{' '}
        {pulls.pulls.length === 1 ? 'changes' : 'change'} this code
      </p>
      <ul className="feature-audit-list feature-audit-pulls">
        {pulls.pulls.map(pull => (
          <li key={pull.number}>
            <a href={safeHref(pull.url)} rel="noreferrer">
              #{pull.number} {pull.title}
            </a>
            <span className="hint">
              <code>{pull.branch}</code>
              {pull.lastCommitAt
                ? ` · last commit ${formatDate(pull.lastCommitAt)}`
                : ''}
              {pull.draft ? ' · draft' : ''}
            </span>
          </li>
        ))}
      </ul>
      {reviews}
    </>
  )
}
