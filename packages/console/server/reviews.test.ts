// @vitest-environment node
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { readDecisionMemory } from '@compadr/engine'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  ghCommandEnvironment,
  listOpenPullRequests,
  openPullRequests,
  pullRequestReader,
  type PullRequestListing,
} from './pull-requests.ts'
import { ReportCache } from '@compadr/mcp'
import { repositoryIds, repositoryReports } from './repository-reports.ts'
import {
  baseBehind,
  branchesOf,
  changesCode,
  commitDates,
  featuresHolding,
  findReviews,
  proposedRecords,
} from './reviews.ts'

// Each test reads branches of a repository with git.
vi.setConfig({ testTimeout: 20_000 })

const record = (number: number, title: string, status: string) =>
  `# ADR ${String(number).padStart(4, '0')} — ${title}\n\n- **Status:** ${status}\n\nSee \`src/mail.ts\`.\n`

let fixture: FixtureRepo
let main: string

function commitOn(branch: string, from: string, files: Record<string, string>) {
  fixture.git('checkout', '-q', '-b', branch, from)
  for (const [file, content] of Object.entries(files)) {
    writeFileSync(join(fixture.path, file), content)
    fixture.git('add', '--', file)
  }
  fixture.git('commit', '-q', '-m', branch)
  fixture.git('checkout', '-q', 'main')
}

beforeAll(() => {
  fixture = createFixtureRepo([
    {
      date: '2026-01-10T09:00:00Z',
      files: {
        'docs/adr/0001-mail.md': record(1, 'Mail sender', 'Accepted'),
        'docs/adr/0002-reply.md': record(2, 'Reply address', 'Proposed'),
        'src/mail.ts': 'export {}\n',
      },
    },
    {
      date: '2026-02-10T09:00:00Z',
      files: { 'docs/adr/0004-later.md': record(4, 'Later', 'Accepted') },
    },
  ])
  fixture.git('config', 'user.name', 'Compadr')
  fixture.git('config', 'user.email', 'fixture@example.com')
  main = fixture.git('rev-parse', 'HEAD').trim()
  commitOn('feat/reply-to', 'main', {
    'docs/adr/0003-reply-to.md': record(
      3,
      'Reply-to of team mails',
      'Proposed'
    ),
  })
  commitOn('docs/reword', 'main', {
    'docs/adr/0002-reply.md': `${record(2, 'Reply address', 'Proposed')}More.\n`,
  })
  commitOn('fix/code', 'main', { 'src/mail.ts': 'export const a = 1\n' })
  // A branch behind main proposes nothing of its own.
  fixture.git('branch', 'old', 'main~1')
})

afterAll(() => fixture.remove())

describe('branchesOf', () => {
  it('keeps one remote branch per name, the one of origin first', async () => {
    fixture.git('update-ref', 'refs/remotes/fork/feat/x', main)
    fixture.git('update-ref', 'refs/remotes/origin/feat/x', main)
    fixture.git('update-ref', 'refs/remotes/origin/feat/reply-to', main)
    try {
      const branches = await branchesOf(fixture.path)
      expect(branches.filter(b => b.name === 'feat/x').map(b => b.ref)).toEqual(
        ['refs/remotes/origin/feat/x']
      )
      expect(
        branches.filter(b => b.name === 'feat/reply-to').map(b => b.ref)
      ).toEqual(['refs/heads/feat/reply-to'])
    } finally {
      for (const ref of [
        'refs/remotes/fork/feat/x',
        'refs/remotes/origin/feat/x',
        'refs/remotes/origin/feat/reply-to',
      ]) {
        fixture.git('update-ref', '-d', ref)
      }
    }
  })
})

describe('findReviews', () => {
  it('lists the branches ahead of the base, with the records they propose', async () => {
    const found = await findReviews(fixture.path, 'docs/adr', main)
    expect(
      found.map(({ branch, proposed }) => [
        branch.name,
        proposed.map(p => [p.number, p.title, p.change]),
      ])
    ).toEqual([
      ['docs/reword', [[2, 'Reply address', 'changed']]],
      ['feat/reply-to', [[3, 'Reply-to of team mails', 'added']]],
      // A branch that changes the code only proposes nothing.
      ['fix/code', []],
    ])
    // Each branch names the commit where it leaves the base.
    for (const { from } of found) expect(from).toMatch(/^[0-9a-f]{40}$/)
    // Only a branch that proposes nothing says whether it changes the code.
    expect(found.map(review => review.changesCode)).toEqual([
      undefined,
      undefined,
      true,
    ])
  })

  it('gives the committer date of the head commit of each branch', async () => {
    const found = await findReviews(fixture.path, 'docs/adr', main)
    for (const { branch, lastCommitAt } of found) {
      expect(lastCommitAt).toBe(
        fixture.git('log', '-1', '--format=%cI', branch.commit).trim()
      )
    }
  })

  it('reads the dates of many commits with one git command', async () => {
    const tip = (branch: string) => fixture.git('rev-parse', branch).trim()
    const dates = await commitDates(fixture.path, [
      tip('fix/code'),
      tip('main~1'),
      tip('fix/code'),
    ])
    expect([...dates.keys()].sort()).toEqual(
      [tip('fix/code'), tip('main~1')].sort()
    )
    expect(dates.get(tip('main~1'))).toMatch(
      /^2026-01-10T09:00:00(Z|[+-]\d\d:\d\d)$/
    )
    // A commit that git cannot read leaves every date out.
    expect((await commitDates(fixture.path, ['f'.repeat(40)])).size).toBe(0)
    expect((await commitDates(fixture.path, [])).size).toBe(0)
  })

  it('tells a change of the code from a change of the records', async () => {
    const tip = (branch: string) => fixture.git('rev-parse', branch).trim()
    expect(
      await changesCode(fixture.path, 'docs/adr', main, tip('fix/code'))
    ).toBe(true)
    expect(
      await changesCode(fixture.path, 'docs/adr', main, tip('docs/reword'))
    ).toBe(false)
    // A record in another folder is a document, not code.
    expect(
      await changesCode(fixture.path, 'decisions', tip('main~1'), main)
    ).toBe(false)
  })

  it('counts a file of code that a branch moves into a document', async () => {
    const moved = createFixtureRepo([
      {
        date: '2026-01-10T09:00:00Z',
        files: {
          'docs/adr/0001-mail.md': record(1, 'Mail sender', 'Accepted'),
          'src/tool.ts': 'export const tool = 1\n',
          'src/notes.ts': 'export const notes = 1\n',
          'README.md': '# App\n',
        },
      },
    ])
    try {
      const move = (branch: string, from: string, to: string) => {
        moved.git('checkout', '-q', '-b', branch, 'main')
        moved.git('mv', from, to)
        moved.git(
          '-c',
          'user.name=Compadr',
          '-c',
          'user.email=fixture@example.com',
          '-c',
          'commit.gpgsign=false',
          'commit',
          '-q',
          '-m',
          branch
        )
        moved.git('checkout', '-q', 'main')
        return moved.git('rev-parse', branch).trim()
      }
      const base = moved.git('rev-parse', 'main').trim()
      // The file leaves the code: its old path is a file of code.
      const intoRecords = move('move/tool', 'src/tool.ts', 'docs/adr/tool.ts')
      const intoMarkdown = move('move/notes', 'src/notes.ts', 'src/notes.md')
      const document = move('move/readme', 'README.md', 'docs/README.md')
      expect(await changesCode(moved.path, 'docs/adr', base, intoRecords)).toBe(
        true
      )
      expect(
        await changesCode(moved.path, 'docs/adr', base, intoMarkdown)
      ).toBe(true)
      // A document moved to another place changes no code.
      expect(await changesCode(moved.path, 'docs/adr', base, document)).toBe(
        false
      )
    } finally {
      moved.remove()
    }
  })

  it('names the local branches without refs/heads', async () => {
    const names = (await branchesOf(fixture.path)).map(b => b.name).sort()
    expect(names).toEqual([
      'docs/reword',
      'feat/reply-to',
      'fix/code',
      'main',
      'old',
    ])
  })
})

describe('the reviews of the console server', () => {
  it('names the pull request and serves the report of a branch', async () => {
    const reports = repositoryReports(
      [{ repository: fixture.path, ref: 'main', generatorVersion: '0.0.0' }],
      {
        pullRequests: () =>
          Promise.resolve([
            {
              number: 12,
              title: 'Reply-to of team mails',
              url: 'https://github.com/o/r/pull/12',
              draft: false,
              branch: 'feat/reply-to',
            },
          ]),
      }
    )
    const { reviews, problems } = await reports.reviews()
    expect(problems).toEqual([])
    const review = reviews.find(r => r.branch === 'feat/reply-to')!
    expect(review.reportId).toMatch(/^.+--feat-reply-to$/)
    expect(review.baseReportId).not.toBe(review.reportId)
    expect(review.pullRequest).toEqual({
      number: 12,
      title: 'Reply-to of team mails',
      url: 'https://github.com/o/r/pull/12',
      draft: false,
    })
    // The list gives the date of the head commit, with its offset.
    const dated = review as { lastCommitAt?: string | null }
    expect(dated.lastCommitAt).toMatch(
      /^\d{4}-\d\d-\d\dT[\d:]+([+-]\d\d:\d\d|Z)$/
    )
    const report = await reports.get(review.reportId)
    expect(report?.repository.ref).toBe('refs/heads/feat/reply-to')
    expect(report?.decisions.map(d => d.number)).toEqual([1, 2, 3, 4])
    // A branch that changes the code only is listed apart, with its source.
    const { changes } = await reports.reviews()
    expect(changes.map(c => [c.branch, c.changesCode])).toEqual([
      ['fix/code', true],
    ])
    const source = await reports.branchSource(changes[0]!.reportId)
    expect(source).toMatchObject({
      branch: 'fix/code',
      commit: changes[0]!.commit,
    })
    expect(await reports.branchSource(review.baseReportId)).toBeUndefined()
    // The list of reports keeps the followed reference only.
    const { reports: listed, repositories } = await reports.list()
    expect(listed.map(r => r.repository.ref)).toEqual(['main'])
    expect(repositories).toEqual([review.baseReportId])
  })

  it('gives the branch of a draft estimate without computing its report', async () => {
    const read: string[] = []
    let release = () => {}
    const held = new Promise<void>(go => (release = go))
    const reports = repositoryReports(
      [{ repository: fixture.path, ref: 'main', generatorVersion: '0.0.0' }],
      {
        // A host reads the memory its own way; this one waits and counts.
        decisionMemory: async (repository, { commit, adrDir }) => {
          read.push(commit)
          await held
          return readDecisionMemory(repository, { ref: commit, adrDir })
        },
      }
    )
    // The source finds the branch before any list of reviews, as a page
    // opened on the report of a branch does.
    const id = `${repositoryIds([fixture.path])[0]!}--fix-code`
    const [first, second] = [
      reports.draftEstimateSource(id),
      reports.draftEstimateSource(id),
    ]
    // The read starts after git gives the commit of the branch, which can
    // take more than the default second on a loaded machine.
    await vi.waitFor(() => expect(read).toHaveLength(1), { timeout: 10_000 })
    release()
    const source = (await first)!
    // Two calls for the same commit share one read.
    expect(await second).toEqual(source)
    expect(read).toEqual([source.commit])
    const full = (await reports.branchSource(id))!
    expect({ ...source, report: null }).toEqual({ ...full, report: null })
    expect(source.report.repository).toEqual(full.report.repository)
    expect(source.report.decisions).toEqual(full.report.decisions)
    expect(source.report.assist).toEqual(full.report.assist)
    expect(source.report).not.toHaveProperty('signals')
    // A read that ended is not kept: the next call reads again.
    await reports.draftEstimateSource(id)
    expect(read).toHaveLength(2)
    // The report of the repository and an unknown report have no branch.
    const [base] = repositoryIds([fixture.path])
    expect(await reports.draftEstimateSource(base!)).toBeUndefined()
    expect(await reports.draftEstimateSource(`${base!}--none`)).toBeUndefined()
    expect(read).toHaveLength(2)
  })

  it('marks the branches when gh fails, and keeps the previous pull requests', async () => {
    const listed = {
      number: 12,
      title: 'Reply-to of team mails',
      url: 'https://github.com/o/r/pull/12',
      draft: false,
      branch: 'feat/reply-to',
    }
    const answers: PullRequestListing[] = [
      { ok: false, problem: 'gh could not list the open pull requests' },
      { ok: true, pullRequests: [listed] },
      { ok: false, problem: 'gh could not list the open pull requests' },
      { ok: true, pullRequests: [] },
    ]
    const reports = repositoryReports(
      [{ repository: fixture.path, ref: 'main', generatorVersion: '0.0.0' }],
      { pullRequests: () => Promise.resolve(answers.shift()!) }
    )
    const rows = async () => {
      const { reviews, changes, problems } = await reports.reviews()
      return { rows: [...reviews, ...changes], problems }
    }

    // A first failure has no previous reading: no pull request.
    const first = await rows()
    // The reader of the pull requests writes the reason, not the list.
    expect(first.problems).toEqual([])
    expect(first.rows.length).toBeGreaterThan(0)
    for (const row of first.rows) {
      expect(row.pullRequest).toBeNull()
      expect(row.pullRequestUnreadable).toBe(true)
    }

    // A reading that succeeds leaves the field out.
    const read = await rows()
    expect(read.problems).toEqual([])
    for (const row of read.rows) {
      expect(row.pullRequestUnreadable).toBeUndefined()
    }

    // A later failure keeps the pull request of the previous reading.
    const again = await rows()
    const reply = again.rows.find(row => row.branch === 'feat/reply-to')!
    expect(reply.pullRequest?.number).toBe(12)
    expect(reply.pullRequestUnreadable).toBe(true)

    // A reading with no pull request replaces the previous list.
    const empty = await rows()
    for (const row of empty.rows) {
      expect(row.pullRequest).toBeNull()
      expect(row.pullRequestUnreadable).toBeUndefined()
    }
  })

  it('finds the report of a branch before the list of reviews', async () => {
    const first = repositoryReports([
      { repository: fixture.path, ref: 'main', generatorVersion: '0.0.0' },
    ])
    const { reviews } = await first.reviews()
    const id = reviews.find(r => r.branch === 'feat/reply-to')!.reportId
    const fresh = repositoryReports([
      { repository: fixture.path, ref: 'main', generatorVersion: '0.0.0' },
    ])
    expect((await fresh.get(id))?.repository.ref).toBe(
      'refs/heads/feat/reply-to'
    )
    expect(await fresh.get('no-such-report')).toBeUndefined()
  })

  it('looks for an unknown branch report once, without gh', async () => {
    let asked = 0
    const reports = repositoryReports(
      [{ repository: fixture.path, ref: 'main', generatorVersion: '0.0.0' }],
      {
        pullRequests: () => {
          asked++
          return Promise.resolve([])
        },
      }
    )
    const { reviews } = await reports.reviews()
    const prefix = reviews[0]!.reportId.split('--')[0]!
    asked = 0
    expect(await reports.get(`${prefix}--gone`)).toBeUndefined()
    expect(await reports.get(`${prefix}--gone`)).toBeUndefined()
    expect(asked).toBe(0)
  })
})

describe('the reviews of one repository', () => {
  const twice = () =>
    repositoryReports(
      [
        { repository: fixture.path, ref: 'main', generatorVersion: '0.0.0' },
        { repository: fixture.path, ref: 'main', generatorVersion: '0.0.0' },
      ],
      {
        ids: ['one', 'two'],
        pullRequests: () =>
          Promise.resolve([
            {
              number: 12,
              title: 'Reply-to of team mails',
              url: 'https://github.com/o/r/pull/12',
              draft: false,
              branch: 'feat/reply-to',
            },
          ]),
      }
    )

  it('lists the branches of every repository without an identifier', async () => {
    const { reviews, problems } = await twice().reviews()
    expect(problems).toEqual([])
    expect(new Set(reviews.map(r => r.baseReportId))).toEqual(
      new Set(['one', 'two'])
    )
  })

  it('lists the branches of one repository, and keeps those of the others', async () => {
    const reports = twice()
    const one = await reports.reviews('one')
    expect(one.problems).toEqual([])
    expect(new Set(one.reviews.map(r => r.baseReportId))).toEqual(
      new Set(['one'])
    )
    expect(
      one.reviews.find(r => r.branch === 'feat/reply-to')?.pullRequest?.number
    ).toBe(12)
    const branch = one.changes[0]!.reportId
    const two = await reports.reviews('two')
    expect(new Set(two.changes.map(r => r.baseReportId))).toEqual(
      new Set(['two'])
    )
    // The list of the second repository leaves the branches of the first.
    expect(await reports.branchSource(branch)).toMatchObject({
      branch: 'fix/code',
    })
  })

  it('names an unknown repository as a problem', async () => {
    expect(await twice().reviews('three')).toEqual({
      reviews: [],
      changes: [],
      problems: ['three: no repository with this identifier'],
    })
  })
})

describe('openPullRequests', () => {
  it('reads the open pull requests that gh lists', async () => {
    const prs = await openPullRequests('/repo', (_repository, args) => {
      expect(args.slice(0, 3)).toEqual(['pr', 'list', '--state'])
      return Promise.resolve(
        JSON.stringify([
          {
            number: 7,
            title: 'T',
            url: 'u',
            isDraft: true,
            headRefName: 'feat/x',
          },
        ])
      )
    })
    expect(prs).toEqual([
      { number: 7, title: 'T', url: 'u', draft: true, branch: 'feat/x' },
    ])
  })

  it('gives none when gh fails', async () => {
    await expect(
      openPullRequests('/repo', () => {
        throw new Error('no gh')
      })
    ).resolves.toEqual([])
  })
})

describe('listOpenPullRequests', () => {
  it('tells a failure of gh from a repository without pull requests', async () => {
    expect(
      await listOpenPullRequests('/repo', () => Promise.resolve('[]'))
    ).toEqual({ ok: true, pullRequests: [] })
    const warned: string[] = []
    expect(
      await listOpenPullRequests(
        '/repo',
        () => Promise.reject(new Error('/usr/local/bin/gh: no gh')),
        message => warned.push(message)
      )
    ).toEqual({
      ok: false,
      problem: 'gh could not list the open pull requests',
    })
    // The page never sees a local path: the server log does.
    expect(warned).toEqual(['gh pr list failed: /usr/local/bin/gh: no gh'])
    const unreadable = await listOpenPullRequests('/repo', () =>
      Promise.resolve('not json')
    )
    expect(unreadable.ok).toBe(false)
  })

  it('writes the reason of a failure once, until it changes or a reading succeeds', async () => {
    const answers: (() => Promise<string>)[] = [
      () => Promise.reject(new Error('HTTP 401: Bad credentials')),
      () => Promise.reject(new Error('HTTP 401: Bad credentials')),
      () => Promise.reject(new Error('gh: command not found')),
      () => Promise.resolve('[]'),
      () => Promise.reject(new Error('HTTP 401: Bad credentials')),
    ]
    const warned: string[] = []
    const read = pullRequestReader(
      message => warned.push(message),
      () => answers.shift()!()
    )
    const listings = []
    for (let i = 0; i < 5; i++) listings.push(await read('/repo'))
    expect(listings.map(listing => listing.ok)).toEqual([
      false,
      false,
      false,
      true,
      false,
    ])
    expect(warned).toEqual([
      '/repo: gh pr list failed: HTTP 401: Bad credentials',
      '/repo: gh pr list failed: gh: command not found',
      '/repo: gh pr list failed: HTTP 401: Bad credentials',
    ])
    // Each repository keeps its own reason.
    answers.push(() => Promise.reject(new Error('HTTP 401: Bad credentials')))
    await read('/other')
    expect(warned).toHaveLength(4)
  })

  it('reads no pull request, without a failure, in a repository without a GitHub remote', async () => {
    // execFile rejects with the standard error of gh on the error.
    const ghFails = (stderr: string) => () =>
      Promise.reject(
        Object.assign(new Error('Command failed: gh pr list'), { stderr })
      )
    for (const stderr of [
      'none of the git remotes configured for this repository point to a known GitHub host. To tell gh about a new GitHub host, please use `gh auth login`\n',
      'no git remotes found\n',
    ]) {
      const warned: string[] = []
      expect(
        await listOpenPullRequests('/repo', ghFails(stderr), message =>
          warned.push(message)
        )
      ).toEqual({ ok: true, pullRequests: [] })
      expect(warned).toEqual([])
    }
    // Another failure of gh, such as a sign-in that expired, stays one.
    expect(
      (
        await listOpenPullRequests(
          '/repo',
          ghFails(
            'HTTP 401: Bad credentials (https://api.github.com/graphql)\n'
          )
        )
      ).ok
    ).toBe(false)
  })

  it('leaves the branches of a repository without a GitHub remote unmarked', async () => {
    const reports = repositoryReports(
      [{ repository: fixture.path, ref: 'main', generatorVersion: '0.0.0' }],
      {
        pullRequests: repository =>
          listOpenPullRequests(repository, () =>
            Promise.reject(
              Object.assign(new Error('Command failed: gh pr list'), {
                stderr: 'no git remotes found\n',
              })
            )
          ),
      }
    )
    const { reviews, changes, problems } = await reports.reviews()
    expect(problems).toEqual([])
    const rows = [...reviews, ...changes]
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row.pullRequest).toBeNull()
      expect(row.pullRequestUnreadable).toBeUndefined()
    }
  })
})

describe('the environment of gh', () => {
  it('keeps the secrets of the process out of gh', () => {
    expect(
      ghCommandEnvironment({
        PATH: '/bin',
        GH_TOKEN: 'token',
        PORTAL_SECRET: 'secret',
        GIT_TRACE: '1',
      })
    ).toEqual({
      PATH: '/bin',
      GH_TOKEN: 'token',
      GH_PROMPT_DISABLED: '1',
      NO_COLOR: '1',
    })
  })
})

describe('the reviews of records outside docs/adr', () => {
  let elsewhere: FixtureRepo
  beforeAll(() => {
    elsewhere = createFixtureRepo([
      {
        date: '2026-01-10T09:00:00Z',
        files: {
          'decisions/0001-mail.md': record(1, 'Mail sender', 'Accepted'),
          'decisions/compadr.yml': 'assist:\n  semantic: false\n',
          'compadr.yml':
            'assist:\n  semantic: true\n  exclude:\n    - src/secrets\n',
          'src/mail.ts': 'export {}\n',
        },
      },
    ])
    elsewhere.git('config', 'user.name', 'Compadr')
    elsewhere.git('config', 'user.email', 'fixture@example.com')
    for (const [branch, file, content] of [
      ['feat/reply', 'decisions/0002-reply.md', record(2, 'Reply', 'Proposed')],
      ['fix/code', 'src/mail.ts', 'export const a = 1\n'],
    ] as const) {
      elsewhere.git('checkout', '-q', '-b', branch, 'main')
      writeFileSync(join(elsewhere.path, file), content)
      elsewhere.git('add', '--', file)
      elsewhere.git('commit', '-q', '-m', branch)
      elsewhere.git('checkout', '-q', 'main')
    }
  })
  afterAll(() => elsewhere.remove())

  it('looks for the proposed records in the folder that the engine found', async () => {
    const reports = repositoryReports([
      { repository: elsewhere.path, ref: 'main', generatorVersion: '0.0.0' },
    ])
    const { reviews, changes } = await reports.reviews()
    expect(reviews.map(r => [r.branch, r.proposed.map(p => p.file)])).toEqual([
      ['feat/reply', ['decisions/0002-reply.md']],
    ])
    expect(changes.map(c => c.branch)).toEqual(['fix/code'])
  })

  it('reads the settings of a branch in the compadr.yml at the root', async () => {
    const reports = repositoryReports([
      { repository: elsewhere.path, ref: 'main', generatorVersion: '0.0.0' },
    ])
    const id = (await reports.list()).reports[0]!.id
    const sources = await reports.keptDraftSources(id)
    expect(sources).toHaveLength(1)
    const source = await sources![0]!.source()
    expect(source.report.assist).toEqual({
      semantic: true,
      exclude: ['src/secrets'],
    })
  })
})

describe('a reference behind its remote branch', () => {
  let behind: FixtureRepo
  let base: string

  beforeAll(() => {
    behind = createFixtureRepo([
      {
        date: '2026-01-10T09:00:00Z',
        files: {
          'docs/adr/0001-mail.md': record(1, 'Mail sender', 'Accepted'),
        },
      },
      { date: '2026-01-11T09:00:00Z', files: { 'src/a.ts': 'export {}\n' } },
      { date: '2026-01-12T09:00:00Z', files: { 'src/b.ts': 'export {}\n' } },
    ])
    // The remote branch holds the two last commits; main does not.
    behind.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    behind.git('reset', '-q', '--hard', 'HEAD~2')
    // A remote that no test contacts: git needs its fetch refspec to map
    // the upstream branch to origin/main.
    behind.git('remote', 'add', 'origin', 'https://example.invalid/r.git')
    behind.git('config', 'branch.main.remote', 'origin')
    behind.git('config', 'branch.main.merge', 'refs/heads/main')
    behind.git('branch', 'alone', 'HEAD')
    base = behind.git('rev-parse', 'HEAD').trim()
  })

  afterAll(() => behind.remove())

  it('counts the commits of the remote branch that the base lacks, up to a limit', async () => {
    expect(await baseBehind(behind.path, 'main', base)).toEqual({
      ref: 'main',
      upstream: 'origin/main',
      behind: 2,
    })
    expect(await baseBehind(behind.path, 'main', base, 1)).toEqual({
      ref: 'main',
      upstream: 'origin/main',
      behind: 1,
      limited: true,
    })
  })

  it('gives nothing for a reference without a remote branch, without an error', async () => {
    expect(await baseBehind(behind.path, 'alone', base)).toBeUndefined()
    expect(await baseBehind(behind.path, 'v9', base)).toBeUndefined()
    expect(await baseBehind(behind.path, '--output=x', base)).toBeUndefined()
  })

  it('gives the count in the list of reviews of the console server', async () => {
    const reports = repositoryReports([
      { repository: behind.path, ref: 'main', generatorVersion: '0.0.0' },
    ])
    const { bases } = await reports.reviews()
    expect(bases).toEqual([
      expect.objectContaining({
        ref: 'main',
        upstream: 'origin/main',
        behind: 2,
      }),
    ])
    // The console follows HEAD without --ref: the count names the branch
    // that HEAD points to.
    const head = repositoryReports([
      { repository: behind.path, ref: 'HEAD', generatorVersion: '0.0.0' },
    ])
    expect((await head.reviews()).bases).toEqual([
      expect.objectContaining({
        ref: 'main',
        upstream: 'origin/main',
        behind: 2,
      }),
    ])
    const alone = repositoryReports([
      { repository: behind.path, ref: 'alone', generatorVersion: '0.0.0' },
    ])
    expect((await alone.reviews()).bases).toEqual([])
  })
})

describe('the reviews when the report of the reference fails', () => {
  it('still lists the branches and the count, without the report', async () => {
    const failing = vi
      .spyOn(ReportCache.prototype, 'get')
      .mockRejectedValue(new Error('the report failed'))
    try {
      const reports = repositoryReports([
        {
          repository: fixture.path,
          ref: 'main',
          adrDir: 'docs/adr',
          generatorVersion: '0.0.0',
        },
      ])
      const { reviews, problems, bases } = await reports.reviews()
      expect(problems).toEqual([])
      expect(reviews.map(r => r.branch)).toContain('feat/reply-to')
      // The fixture follows no remote branch.
      expect(bases).toEqual([])
      expect(failing).not.toHaveBeenCalled()
    } finally {
      failing.mockRestore()
    }
  })
})

describe('proposedRecords in a folder of records named by their date', () => {
  it('reads a dated record that a branch proposes, with its rank', async () => {
    const dated = createFixtureRepo([
      {
        date: '2026-01-10T09:00:00Z',
        files: {
          'docs/adr/20240110-pool.md':
            '# Pool the connections\n\n- Status: accepted\n',
          'docs/adr/template.md': '# Title\n\n- Status: proposed\n',
        },
      },
      {
        date: '2026-02-10T09:00:00Z',
        files: {
          'docs/adr/20240302-queue.md':
            '# Queue the jobs\n\n- Status: proposed\n',
        },
      },
    ])
    try {
      const tip = (ref: string) => dated.git('rev-parse', ref).trim()
      expect(
        await proposedRecords(
          dated.path,
          'docs/adr',
          tip('HEAD~1'),
          tip('HEAD')
        )
      ).toEqual([
        {
          number: 2,
          name: '20240302-queue',
          title: 'Queue the jobs',
          file: 'docs/adr/20240302-queue.md',
          change: 'added',
        },
      ])
    } finally {
      dated.remove()
    }
  })
})

describe('the features that a pull request changes', () => {
  let declared: FixtureRepo
  const pullRequest = (number: number, branch: string) => ({
    number,
    title: `Pull request ${number}`,
    url: `https://github.com/o/r/pull/${number}`,
    draft: false,
    branch,
  })

  beforeAll(() => {
    declared = createFixtureRepo([
      {
        date: '2026-01-10T09:00:00Z',
        files: {
          'docs/adr/0001-billing.md': record(1, 'Billing', 'Accepted'),
          'docs/adr/features.yml': [
            'billing:',
            '  main: 1',
            '  paths:',
            '    - src/billing',
            '    - src/checkout/totals.ts',
            'search:',
            '  paths:',
            '    - src/search/**',
            'exports:',
            '  label: Exports',
            '',
          ].join('\n'),
          'src/billing/invoice.ts': 'export const a = 1\n',
          'src/checkout/totals.ts': 'export const t = 1\n',
          'src/search/index.ts': 'export const s = 1\n',
          'src/mail.ts': 'export const m = 1\n',
        },
      },
    ])
    const commitOn = (branch: string, files: Record<string, string>) => {
      declared.git('checkout', '-q', '-b', branch, 'main')
      for (const [file, content] of Object.entries(files)) {
        writeFileSync(join(declared.path, file), content)
      }
      declared.git('add', '-A')
      declared.git(
        '-c',
        'user.name=Compadr',
        '-c',
        'user.email=fixture@example.com',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '-q',
        '-m',
        branch
      )
      declared.git('checkout', '-q', 'main')
    }
    commitOn('feat/totals', {
      'src/checkout/totals.ts': 'export const t = 2\n',
      'src/search/index.ts': 'export const s = 2\n',
    })
    commitOn('fix/mail', { 'src/mail.ts': 'export const m = 2\n' })
    commitOn('fix/invoice', {
      'src/billing/invoice.ts': 'export const a = 2\n',
    })
    // A file moved out of the paths of a feature, with the same content.
    declared.git('checkout', '-q', '-b', 'move/invoice', 'main')
    mkdirSync(join(declared.path, 'src/invoicing'))
    declared.git('mv', 'src/billing/invoice.ts', 'src/invoicing/invoice.ts')
    declared.git(
      '-c',
      'user.name=Compadr',
      '-c',
      'user.email=fixture@example.com',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-q',
      '-m',
      'move/invoice'
    )
    declared.git('checkout', '-q', 'main')
  })

  afterAll(() => declared.remove())

  it('reads the declared features whose paths hold a changed file', () => {
    const features = [
      { id: 'billing', source: 'declared' as const, paths: ['src/billing'] },
      { id: 'search', source: 'declared' as const, paths: ['src/search/**'] },
      { id: 'exports', source: 'declared' as const },
      { id: 'mail', source: 'proposed' as const, paths: ['src/mail.ts'] },
    ]
    expect(
      featuresHolding(features, ['src/billing/invoice.ts', 'src/mail.ts'])
    ).toEqual(['billing'])
    expect(featuresHolding(features, ['src/billing-old/a.ts'])).toEqual([])
  })

  it('gives the features of each branch that has an open pull request', async () => {
    const reports = repositoryReports(
      [{ repository: declared.path, ref: 'main', generatorVersion: '0.0.0' }],
      {
        pullRequests: () =>
          Promise.resolve([
            pullRequest(7, 'feat/totals'),
            pullRequest(8, 'fix/mail'),
          ]),
      }
    )
    const { changes, problems } = await reports.reviews()
    expect(problems).toEqual([])
    expect(changes.map(c => [c.branch, c.features])).toEqual([
      ['feat/totals', ['billing', 'search']],
      // A branch without an open pull request carries no feature.
      ['fix/invoice', undefined],
      // A pull request that changes no declared feature has an empty list.
      ['fix/mail', []],
      ['move/invoice', undefined],
    ])
  })

  it('counts a file that a pull request moves out of the paths of a feature', async () => {
    const reports = repositoryReports(
      [{ repository: declared.path, ref: 'main', generatorVersion: '0.0.0' }],
      { pullRequests: () => Promise.resolve([pullRequest(9, 'move/invoice')]) }
    )
    const { changes } = await reports.reviews()
    // The feature loses the file: the old path counts, not only the new one.
    expect(changes.find(c => c.branch === 'move/invoice')?.features).toEqual([
      'billing',
    ])
  })

  it('leaves the features out when the pull requests are not read', async () => {
    const reports = repositoryReports(
      [{ repository: declared.path, ref: 'main', generatorVersion: '0.0.0' }],
      {
        pullRequests: () =>
          Promise.resolve({
            ok: false as const,
            problem: 'gh could not list the open pull requests',
          }),
      }
    )
    const { changes } = await reports.reviews()
    expect(changes.every(c => c.features === undefined)).toBe(true)
    expect(changes.every(c => c.pullRequestUnreadable === true)).toBe(true)
  })
})
