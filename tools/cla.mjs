// Collects the signatures of the contributor license agreement (CLA.md) in
// pull requests. Run by .github/workflows/cla.yml, from the default branch.
//
// - On a pull request (event pull_request, with a token that only reads),
//   the job `cla` passes when its author is exempt or has signed. Otherwise
//   it fails, and its summary says how to sign. The job itself is the check
//   that the branch main requires: it writes no status and no comment, so it
//   works the same for a pull request from a fork.
// - A comment of the author of the pull request that is exactly SENTENCE
//   (event issue_comment) records the signature, then runs the job `cla` of
//   the pull request again, which then passes.
//
// GitHub restricts pull_request_target on public repositories by default
// since December 2026, and that trigger gives a token that writes to code
// that a pull request may influence: this workflow does not use it.
//
// The signatures live in signatures.json on the branch cla-signatures, which
// holds nothing else. The contents API refuses a write on a stale file, so two
// signatures at the same time cannot overwrite each other.

export const SENTENCE = 'I have read the CLA of Compadr and I accept it.'
export const BRANCH = 'cla-signatures'
export const FILE = 'signatures.json'
export const CONTEXT = 'cla'
const AGREEMENT = 'https://github.com/DesignHorizonDev/compadr/blob/main/CLA.md'
// The workflow whose job `cla` a signature runs again.
const WORKFLOW = 'cla.yml'

/**
 * Whether an author needs no signature: a bot, or a person of the
 * organization, whose work is covered by their contract.
 *
 * The event of a pull request hides a private membership of the
 * organization: its author_association then reads CONTRIBUTOR. A pull
 * request whose branch lives in this repository comes from a person with the
 * write permission, which the organization grants only to people under its
 * contracts.
 */
export function isExempt(user, association, sameRepository) {
  return (
    user.type === 'Bot' ||
    ['OWNER', 'MEMBER'].includes(association) ||
    sameRepository === true
  )
}

/** Whether a comment is the sentence that signs the agreement. */
export function isSignature(body) {
  return typeof body === 'string' && body.trim() === SENTENCE
}

/** Whether the list of signatures holds the account, by its numeric id. */
export function hasSigned(signatures, user) {
  return signatures.some(signature => signature.id === user.id)
}

/** The summary of a failed job `cla`, which tells the author how to sign. */
export function requestComment(login) {
  return [
    `Thank you for your contribution, @${login}.`,
    '',
    `Before we can merge it, please read the [contributor license agreement](${AGREEMENT}). You keep the copyright of your contribution. If you accept the agreement, post a comment in this pull request with exactly this sentence:`,
    '',
    '```text',
    SENTENCE,
    '```',
    '',
    'The signature covers all your later contributions, and this check then passes.',
  ].join('\n')
}

async function readSignatures(github, repo) {
  try {
    const { data } = await github.rest.repos.getContent({
      ...repo,
      path: FILE,
      ref: BRANCH,
    })
    const text = Buffer.from(data.content, 'base64').toString('utf8')
    return { signatures: JSON.parse(text), sha: data.sha }
  } catch (error) {
    if (error.status === 404) return { signatures: [], sha: undefined }
    throw error
  }
}

/** Creates the branch with an empty commit, without the code of the repository. */
async function ensureBranch(github, repo) {
  try {
    await github.rest.git.getRef({ ...repo, ref: `heads/${BRANCH}` })
    return
  } catch (error) {
    if (error.status !== 404) throw error
  }
  const { data: tree } = await github.rest.git.createTree({
    ...repo,
    tree: [
      {
        path: 'README.md',
        mode: '100644',
        type: 'blob',
        content:
          'Signatures of the contributor license agreement of Compadr, written by tools/cla.mjs.\n',
      },
    ],
  })
  const { data: commit } = await github.rest.git.createCommit({
    ...repo,
    message: 'chore(cla): start the signatures',
    tree: tree.sha,
    parents: [],
  })
  await github.rest.git.createRef({
    ...repo,
    ref: `refs/heads/${BRANCH}`,
    sha: commit.sha,
  })
}

/**
 * Whether a refused write comes from a file that changed since it was read:
 * 409, or 422 when the API names the sha. Another 422 is a real error.
 */
export function isStaleWrite(error) {
  if (error.status === 409) return true
  return error.status === 422 && /\bsha\b/i.test(String(error.message))
}

async function record(github, repo, signature) {
  await ensureBranch(github, repo)
  let stale
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { signatures, sha } = await readSignatures(github, repo)
    if (signatures.some(s => s.id === signature.id)) return
    const next = [...signatures, signature]
    try {
      await github.rest.repos.createOrUpdateFileContents({
        ...repo,
        path: FILE,
        branch: BRANCH,
        message: `chore(cla): signature of ${signature.login}`,
        content: Buffer.from(`${JSON.stringify(next, null, 2)}\n`).toString(
          'base64'
        ),
        ...(sha === undefined ? {} : { sha }),
      })
      return
    } catch (error) {
      // Another signature was written in between: read again and retry.
      if (!isStaleWrite(error)) throw error
      stale = error
    }
  }
  throw stale
}

// How long the job sign waits for a run of the job cla that is still going.
const WAIT_MS = 180_000
const POLL_MS = 10_000

/**
 * Runs again the last job `cla` of a commit, once its author has signed.
 *
 * A run still queued or in progress may have read the signatures before the
 * new one: the job waits for its end, then runs it again. A run that waits
 * for the approval of a maintainer (a first contribution from a fork) reads
 * the signatures once approved, so it needs nothing. A refusal of the API
 * never fails the job: the signature is recorded, and the summary says how
 * to run the check again.
 */
export async function checkAgain(github, repo, sha, core, wait = WAIT_MS) {
  const { data } = await github.rest.actions.listWorkflowRuns({
    ...repo,
    workflow_id: WORKFLOW,
    event: 'pull_request',
    head_sha: sha,
    per_page: 1,
  })
  let last = data.workflow_runs[0]
  if (last === undefined) return 'none'
  const until = Date.now() + wait
  while (
    ['queued', 'in_progress'].includes(last.status) &&
    Date.now() < until
  ) {
    await new Promise(resolve => setTimeout(resolve, Math.min(POLL_MS, wait)))
    ;({ data: last } = await github.rest.actions.getWorkflowRun({
      ...repo,
      run_id: last.id,
    }))
  }
  if (last.status !== 'completed') {
    core.notice(
      `The run ${last.id} of the check cla is ${last.status}: it reads the signatures once it starts.`
    )
    return 'pending'
  }
  try {
    await github.rest.actions.reRunWorkflow({ ...repo, run_id: last.id })
    return 'rerun'
  } catch (error) {
    core.warning(
      `The signature is recorded, but the check cla could not run again (${error.status ?? error.message}). Push a commit, or ask a maintainer to run it again.`
    )
    return 'refused'
  }
}

/** The job `cla` of a pull request: passes, or fails with how to sign. */
export async function check({ github, context, core }) {
  const repo = context.repo
  const pr = context.payload.pull_request
  const sameRepository =
    pr.head.repo?.full_name === `${repo.owner}/${repo.repo}`
  if (isExempt(pr.user, pr.author_association, sameRepository)) {
    core.info(`${pr.user.login} needs no signature.`)
    return true
  }
  const { signatures } = await readSignatures(github, repo)
  if (hasSigned(signatures, pr.user)) {
    core.info(`${pr.user.login} signed the contributor license agreement.`)
    return true
  }
  await core.summary.addRaw(requestComment(pr.user.login)).write()
  core.setFailed(
    `${pr.user.login} has not signed the contributor license agreement: see the summary of this run.`
  )
  return false
}

/** Records the signature of a comment, then runs the job `cla` again. */
export async function sign({ github, context, core }) {
  const repo = context.repo
  const event = context.payload
  if (!event.issue.pull_request || !isSignature(event.comment.body)) return
  const { data: pr } = await github.rest.pulls.get({
    ...repo,
    pull_number: event.issue.number,
  })
  // Only the author of the pull request signs for it.
  if (event.comment.user.id !== pr.user.id) return
  await record(github, repo, {
    login: pr.user.login,
    id: pr.user.id,
    date: event.comment.created_at,
    version: '1.0',
    pullRequest: pr.number,
    comment: event.comment.html_url,
  })
  await checkAgain(github, repo, pr.head.sha, core)
}

/** Entry point of the workflow, through actions/github-script. */
export async function run({ github, context, core }) {
  if (context.eventName === 'pull_request') {
    return check({ github, context, core })
  }
  if (context.eventName === 'issue_comment') {
    return sign({ github, context, core })
  }
}
