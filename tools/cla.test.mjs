import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  checkAgain,
  hasSigned,
  isExempt,
  isSignature,
  isStaleWrite,
  requestComment,
  run,
  SENTENCE,
} from './cla.mjs'

/** A fake of the part of Octokit that tools/cla.mjs uses. */
function fakeGithub({
  signatures,
  branch = true,
  prAuthor,
  runs = [],
  later = [],
  refuse = false,
}) {
  const calls = []
  let file =
    signatures === undefined
      ? undefined
      : { text: JSON.stringify(signatures), sha: 's1' }
  const notFound = () => Object.assign(new Error('Not Found'), { status: 404 })
  const github = {
    calls,
    file: () => file,
    rest: {
      repos: {
        getContent: async () => {
          calls.push(['read'])
          if (file === undefined) throw notFound()
          return {
            data: {
              content: Buffer.from(file.text).toString('base64'),
              sha: file.sha,
            },
          }
        },
        createOrUpdateFileContents: async params => {
          calls.push(['write', params.branch, params.sha])
          file = {
            text: Buffer.from(params.content, 'base64').toString('utf8'),
            sha: 's2',
          }
        },
      },
      actions: {
        listWorkflowRuns: async params => {
          calls.push([
            'runs',
            params.workflow_id,
            params.event,
            params.head_sha,
          ])
          return { data: { workflow_runs: runs } }
        },
        getWorkflowRun: async params => {
          calls.push(['run', params.run_id])
          return { data: later.shift() }
        },
        reRunWorkflow: async params => {
          calls.push(['rerun', params.run_id])
          if (refuse)
            throw Object.assign(new Error('Forbidden'), { status: 403 })
        },
      },
      pulls: {
        get: async () => ({
          data: { number: 7, user: prAuthor, head: { sha: 'head' } },
        }),
      },
      git: {
        getRef: async () => {
          if (!branch) throw notFound()
          return { data: {} }
        },
        createTree: async () => {
          calls.push(['tree'])
          return { data: { sha: 't' } }
        },
        createCommit: async params => {
          calls.push(['commit', params.parents.length])
          return { data: { sha: 'c' } }
        },
        createRef: async params => {
          calls.push(['ref', params.ref])
          branch = true
        },
      },
    },
  }
  return github
}

const repo = { owner: 'o', repo: 'r' }

/** A fake of the part of @actions/core that tools/cla.mjs uses. */
function fakeCore() {
  const core = { failed: undefined, summaryText: '', logs: [] }
  core.info = text => core.logs.push(text)
  core.notice = text => core.logs.push(`notice: ${text}`)
  core.warning = text => core.logs.push(`warning: ${text}`)
  core.setFailed = text => {
    core.failed = text
  }
  core.summary = {
    addRaw: text => {
      core.summaryText += text
      return core.summary
    },
    write: async () => core.summary,
  }
  return core
}
const outsider = { id: 42, login: 'ada', type: 'User' }

describe('the rules of the agreement', () => {
  it('exempts bots and the people of the organization', () => {
    assert.equal(isExempt({ type: 'Bot' }, 'NONE', false), true)
    assert.equal(isExempt({ type: 'User' }, 'MEMBER', false), true)
    assert.equal(isExempt({ type: 'User' }, 'OWNER', false), true)
    assert.equal(isExempt({ type: 'User' }, 'CONTRIBUTOR', false), false)
    // An outside collaborator is not covered by a contract of ours.
    assert.equal(isExempt({ type: 'User' }, 'COLLABORATOR', false), false)
    // A private member of the organization reads CONTRIBUTOR in the event,
    // but pushes the branch of the pull request to this repository.
    assert.equal(isExempt({ type: 'User' }, 'CONTRIBUTOR', true), true)
    assert.equal(
      isExempt({ type: 'User' }, 'FIRST_TIME_CONTRIBUTOR', false),
      false
    )
  })

  it('takes the exact sentence only, spaces around it aside', () => {
    assert.equal(isSignature(SENTENCE), true)
    assert.equal(isSignature(`  ${SENTENCE}\n`), true)
    assert.equal(isSignature(SENTENCE.toLowerCase()), false)
    assert.equal(isSignature(`${SENTENCE} Thanks!`), false)
    assert.equal(isSignature(undefined), false)
  })

  it('finds a signature by the numeric id, which survives a rename', () => {
    const signatures = [{ id: 42, login: 'old-name' }]
    assert.equal(hasSigned(signatures, outsider), true)
    assert.equal(hasSigned(signatures, { id: 43, login: 'old-name' }), false)
  })

  it('retries a stale write only, and not another refusal', () => {
    assert.equal(isStaleWrite({ status: 409, message: 'Conflict' }), true)
    assert.equal(
      isStaleWrite({ status: 422, message: "sha wasn't supplied." }),
      true
    )
    assert.equal(
      isStaleWrite({ status: 422, message: 'Invalid request: content' }),
      false
    )
    assert.equal(isStaleWrite({ status: 500, message: 'sha' }), false)
  })

  it('tells how to sign, with the sentence and the link to the agreement', () => {
    const text = requestComment('ada')
    assert.match(text, /@ada/)
    assert.ok(text.includes(SENTENCE))
    assert.match(text, /CLA\.md/)
  })
})

describe('the workflow', () => {
  const workflow = async () => {
    const { readFile } = await import('node:fs/promises')
    return readFile(
      new URL('../.github/workflows/cla.yml', import.meta.url),
      'utf8'
    )
  }

  it('filters the comments on the sentence of tools/cla.mjs', async () => {
    assert.ok(
      (await workflow()).includes(
        `contains(github.event.comment.body, '${SENTENCE}')`
      )
    )
  })

  it('names the check that main requires, and never uses pull_request_target', async () => {
    const text = await workflow()
    assert.match(text, /^ {4}name: cla$/m)
    assert.doesNotMatch(text, /^\s+pull_request_target:/m)
  })
})

describe('run', () => {
  const pullRequest = (user, association, headRepository = 'someone/r') => ({
    eventName: 'pull_request',
    repo,
    payload: {
      pull_request: {
        number: 7,
        user,
        author_association: association,
        head: { sha: 'head', repo: { full_name: headRepository } },
      },
    },
  })

  it('passes a member without reading the signatures', async () => {
    const github = fakeGithub({})
    const core = fakeCore()
    await run({ github, context: pullRequest(outsider, 'MEMBER'), core })
    assert.deepEqual(github.calls, [])
    assert.equal(core.failed, undefined)
  })

  it('passes a pull request whose branch lives in this repository', async () => {
    const github = fakeGithub({})
    const core = fakeCore()
    await run({
      github,
      context: pullRequest(outsider, 'CONTRIBUTOR', 'o/r'),
      core,
    })
    assert.deepEqual(github.calls, [])
    assert.equal(core.failed, undefined)
  })

  it('fails an outsider who has not signed, and says how to sign', async () => {
    const github = fakeGithub({ signatures: [] })
    const core = fakeCore()
    await run({ github, context: pullRequest(outsider, 'CONTRIBUTOR'), core })
    assert.deepEqual(github.calls, [['read']])
    assert.match(core.failed, /ada has not signed/)
    assert.ok(core.summaryText.includes(SENTENCE))
  })

  it('passes an outsider who has signed', async () => {
    const github = fakeGithub({ signatures: [{ id: 42 }] })
    const core = fakeCore()
    await run({ github, context: pullRequest(outsider, 'CONTRIBUTOR'), core })
    assert.deepEqual(github.calls, [['read']])
    assert.equal(core.failed, undefined)
  })

  const comment = (user, body) => ({
    eventName: 'issue_comment',
    repo,
    payload: {
      issue: { number: 7, pull_request: {} },
      comment: {
        user,
        body,
        created_at: '2026-11-21T10:00:00Z',
        html_url: 'https://example.test/c',
      },
    },
  })

  it('records the signature of the author, then runs the check again', async () => {
    const github = fakeGithub({
      branch: false,
      prAuthor: outsider,
      runs: [{ id: 501, status: 'completed' }],
    })
    await run({
      github,
      context: comment(outsider, SENTENCE),
      core: fakeCore(),
    })
    assert.deepEqual(github.calls, [
      ['tree'],
      ['commit', 0],
      ['ref', 'refs/heads/cla-signatures'],
      ['read'],
      ['write', 'cla-signatures', undefined],
      ['runs', 'cla.yml', 'pull_request', 'head'],
      ['rerun', 501],
    ])
    assert.deepEqual(JSON.parse(github.file().text), [
      {
        login: 'ada',
        id: 42,
        date: '2026-11-21T10:00:00Z',
        version: '1.0',
        pullRequest: 7,
        comment: 'https://example.test/c',
      },
    ])
  })

  it('records the signature even when no check has run yet', async () => {
    const github = fakeGithub({ signatures: [], prAuthor: outsider })
    await run({
      github,
      context: comment(outsider, SENTENCE),
      core: fakeCore(),
    })
    assert.deepEqual(github.calls.at(-1), [
      'runs',
      'cla.yml',
      'pull_request',
      'head',
    ])
  })

  it('ignores the sentence posted by someone else than the author', async () => {
    const github = fakeGithub({ signatures: [], prAuthor: outsider })
    await run({
      github,
      context: comment({ id: 99, login: 'eve', type: 'User' }, SENTENCE),
      core: fakeCore(),
    })
    assert.deepEqual(github.calls, [])
  })

  it('ignores another comment and a comment on an issue', async () => {
    const github = fakeGithub({ signatures: [], prAuthor: outsider })
    await run({ github, context: comment(outsider, 'LGTM'), core: fakeCore() })
    const onIssue = comment(outsider, SENTENCE)
    delete onIssue.payload.issue.pull_request
    await run({ github, context: onIssue, core: fakeCore() })
    assert.deepEqual(github.calls, [])
  })
})

describe('checkAgain', () => {
  it('waits for a run in progress, then runs it again', async () => {
    const github = fakeGithub({
      runs: [{ id: 7, status: 'in_progress' }],
      later: [{ id: 7, status: 'completed' }],
    })
    const core = fakeCore()
    assert.equal(await checkAgain(github, repo, 'head', core, 1), 'rerun')
    assert.deepEqual(github.calls.slice(1), [
      ['run', 7],
      ['rerun', 7],
    ])
  })

  it('leaves a run that waits for an approval, which reads the signature later', async () => {
    const github = fakeGithub({ runs: [{ id: 8, status: 'waiting' }] })
    const core = fakeCore()
    assert.equal(await checkAgain(github, repo, 'head', core, 1), 'pending')
    assert.equal(
      github.calls.some(call => call[0] === 'rerun'),
      false
    )
    assert.match(core.logs.join(), /notice: The run 8/)
  })

  it('keeps the job green when the API refuses to run the check again', async () => {
    const github = fakeGithub({
      runs: [{ id: 9, status: 'completed' }],
      refuse: true,
    })
    const core = fakeCore()
    assert.equal(await checkAgain(github, repo, 'head', core, 1), 'refused')
    assert.match(core.logs.join(), /warning: The signature is recorded/)
    assert.equal(core.failed, undefined)
  })
})
