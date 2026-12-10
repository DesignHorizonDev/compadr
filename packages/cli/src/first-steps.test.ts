import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import { parseNextSteps, type DriftReport } from '@compadr/format'
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'
import { nextStepLines, shellArgument } from './first-steps.ts'
import { main } from './main.ts'

async function run(...argv: string[]) {
  const out: string[] = []
  const err: string[] = []
  const code = await main(
    argv,
    { out: line => out.push(line), err: line => err.push(line) },
    { today: () => '2026-12-08' }
  )
  return { code, out: out.join('\n'), err }
}

const RECORD = `# 1. Keep the jobs in a queue

Date: 2026-03-02

## Status

Accepted

## Decision

The queue lives in \`src/jobs/queue.ts\`.
`

// Each test runs git several times on a fixture repository. Under the load of
// the whole suite, a test can take more than the default 5 seconds.
vi.setConfig({ testTimeout: 20_000 })

let empty: FixtureRepo
let filled: FixtureRepo
let cacheDir: string

beforeAll(() => {
  empty = createFixtureRepo([
    {
      date: '2026-03-02T09:00:00Z',
      files: {
        'docs/adr/notes.txt': 'To do: write the records.\n',
        'src/jobs/queue.ts': 'export const queue = []\n',
        'src/jobs/worker.ts': 'export function work() {}\n',
        'src/web/page.ts': 'export const page = 1\n',
      },
    },
  ])
  filled = createFixtureRepo([
    {
      date: '2026-03-02T09:00:00Z',
      files: {
        'decisions/0001-queue.md': RECORD,
        'decisions/0002-retry.md':
          '# 2. Retry the jobs\n\n## Status\n\nProposed\n',
        'src/jobs/queue.ts': 'export const queue = []\n',
      },
    },
  ])
  for (const repo of [empty, filled]) {
    repo.git('config', 'user.name', 'Init Author')
    repo.git('config', 'user.email', 'init@example.com')
  }
  cacheDir = mkdtempSync(join(tmpdir(), 'compadr-cache-'))
})

afterAll(() => {
  empty.remove()
  filled.remove()
  rmSync(cacheDir, { recursive: true, force: true })
})

let status: string
beforeEach(() => {
  status = empty.git('status', '--porcelain', '--ignored')
})

describe('compadr next', () => {
  it('asks for a first record, and says where Compadr looked', async () => {
    const { code, out, err } = await run('next', empty.path)
    expect(code).toBe(0)
    expect(out).toBe(
      `Next steps of ${empty.path.slice(empty.path.lastIndexOf('/') + 1)}:\n1. No decision record in docs/adr.`
    )
    expect(err).toEqual([
      '◇ Compadr read docs/adr (the default folder, since no usual folder holds a record). A record is a Markdown file named by its number (NNNN-title.md) or by its date (YYYYMMDD-title.md).',
      '◇ 1 other file of docs/adr is not named like a record, and Compadr did not read it.',
      '◇ If the records are in another folder, set decisions.dir in compadr.yml at the root of the repository, or pass --adr-dir.',
      `◇ To write a first record in a local draft, run: compadr init ${empty.path} --draft first`,
    ])
  })

  it('lists the numbers of the proposed decisions, and names the view where a person accepts them', async () => {
    const { code, out } = await run('next', filled.path)
    expect(code).toBe(0)
    expect(out).toBe(
      `Next steps of ${filled.path.slice(filled.path.lastIndexOf('/') + 1)}:\n1. 1 proposed decision that waits for acceptance: ADR 0002. A person accepts it in the Decisions view of compadr console.`
    )
  })

  it('writes the steps as JSON', async () => {
    const { code, out, err } = await run('next', filled.path, '--json')
    expect(code).toBe(0)
    expect(err).toEqual([])
    const list = parseNextSteps(JSON.parse(out))
    expect(list.repository.decisionsDir).toBe('decisions')
    expect(list.steps.map(step => step.kind)).toEqual(['accept-proposed'])
  })

  it('needs one repository', async () => {
    const { code, err } = await run('next')
    expect(code).toBe(2)
    expect(err[0]).toBe('compadr next: next needs exactly one repository')
  })
})

describe('compadr check without a record', () => {
  it('fails, and says what to do', async () => {
    const { code, err } = await run('check', empty.path)
    expect(code).toBe(1)
    expect(err[0]).toBe('compadr check: no decision record in docs/adr at HEAD')
    expect(err.at(-1)).toBe(
      `◇ To write a first record in a local draft, run: compadr init ${empty.path} --draft first`
    )
  })
})

describe('the other commands without a record', () => {
  it('fails a command that writes records, and says what to do', async () => {
    const { code, err } = await run(
      'anchor',
      empty.path,
      '--reference',
      'src/jobs/queue.ts'
    )
    expect(code).toBe(1)
    expect(err[0]).toBe(
      'compadr anchor: no decision record in docs/adr at HEAD'
    )
    expect(err.at(-1)).toContain('compadr init')
    expect(empty.git('status', '--porcelain', '--ignored')).toBe(status)
  })

  it('goes on with a command that only reads, and says what to do', async () => {
    const { code, err } = await run('coverage', empty.path)
    expect(code).toBe(0)
    expect(err[0]).toBe(
      'compadr coverage: no decision record in docs/adr at HEAD'
    )
    expect(err.at(-1)).toContain('compadr init')
  })
})

describe('shellArgument', () => {
  it('keeps a plain path, and quotes one with a space or a quote', () => {
    expect(shellArgument('../my-repo')).toBe('../my-repo')
    expect(shellArgument('/tmp/my repo')).toBe(`'/tmp/my repo'`)
    expect(shellArgument("it's")).toBe(`'it'\\''s'`)
  })
})

describe('compadr init', () => {
  it('shows a template that cites the largest folder without decision', async () => {
    const { code, out, err } = await run('init', empty.path)
    expect(code).toBe(0)
    expect(out).toContain('docs(adr): propose a first decision record')
    expect(out).toContain('docs/adr/0001-first-decision.md')
    expect(out).toContain('+# 1. First decision about `src/jobs`')
    expect(out).toContain('+Proposed')
    expect(err).toContain(
      '◇ Then run compadr check in CI, so that a pull request fails when it breaks a decision in force.'
    )
    expect(empty.git('status', '--porcelain', '--ignored')).toBe(status)
  })

  it('writes the first record of adr-tools with --classic, in a draft', async () => {
    const { code, err } = await run(
      'init',
      empty.path,
      '--classic',
      '--draft',
      'first',
      '--cache-dir',
      cacheDir
    )
    expect(code).toBe(0)
    expect(err.join('\n')).toContain('✔ draft first: 1 commit.')
    const drift = await run(
      'drift',
      empty.path,
      '--draft',
      'first',
      '--cache-dir',
      cacheDir
    )
    const report = JSON.parse(drift.out) as {
      decisions: { file: string; status: string }[]
    }
    expect(report.decisions).toMatchObject([
      {
        file: 'docs/adr/0001-record-architecture-decisions.md',
        status: 'accepted',
      },
    ])
    expect(empty.git('status', '--porcelain', '--ignored')).toBe(status)
  })

  it('refuses a folder that already holds a record, at the tip of the draft', async () => {
    const first = await run(
      'init',
      empty.path,
      '--draft',
      'again',
      '--cache-dir',
      cacheDir
    )
    expect(first.code).toBe(0)
    const draft = `${shellArgument(empty.path)} again`
    expect(first.err).toEqual([
      `✔ draft again: 1 commit. Run compadr draft show ${draft} to review it, then compadr draft publish ${draft} to push it.`,
      '◇ Next: once the draft is published, fill in the sections of the record on the branch of the draft (compadr/again by default), then change its status to Accepted. The coverage stays at zero until a decision is accepted.',
      '◇ Then run compadr check in CI, so that a pull request fails when it breaks a decision in force.',
    ])
    const again = await run(
      'init',
      empty.path,
      '--draft',
      'again',
      '--cache-dir',
      cacheDir
    )
    expect(again.code).toBe(1)
    expect(again.err).toEqual([
      'compadr init: docs/adr already holds 1 decision record, and Compadr writes the first record only in a folder without records',
    ])
    const filledRun = await run('init', filled.path)
    expect(filledRun.code).toBe(1)
    expect(filledRun.err[0]).toBe(
      'compadr init: decisions already holds 2 decision records, and Compadr writes the first record only in a folder without records'
    )
  })
})

describe('nextStepLines', () => {
  const repository = {
    name: 'shop',
    ref: 'HEAD',
    commit: 'a1b2c3d',
    decisionsDir: 'docs/adr',
  }

  it('writes one numbered line per known step, and skips the others', () => {
    expect(
      nextStepLines({
        schemaVersion: 1,
        repository,
        steps: [
          {
            kind: 'fix-broken',
            target: { kind: 'repository' },
            method: 'automatic',
            verification: 'no-broken-signal',
            data: { broken: 1 },
          },
          {
            kind: 'merge-features',
            target: { kind: 'repository' },
            method: 'ai',
            verification: 'features-merged',
            data: {},
          },
          {
            kind: 'read-coverage',
            target: { kind: 'repository' },
            method: 'automatic',
            verification: 'half-zones-covered',
            data: { covered: 2, zones: 9 },
          },
        ],
      })
    ).toEqual([
      'Next steps of shop:',
      '1. 1 broken signal. Each one marks a decision that no longer matches the code: run compadr check.',
      '2. 2 of 9 zones are covered. compadr coverage lists the zones without a decision.',
    ])
  })

  const proposedStep = (proposed: number) => ({
    kind: 'accept-proposed',
    target: { kind: 'decision' as const, number: 35 },
    method: 'automatic' as const,
    verification: 'no-proposed-decision',
    data: { proposed },
  })
  const reportWith = (numbers: number[]) =>
    ({
      decisions: [
        { number: 1, status: 'accepted' },
        ...numbers.map(number => ({ number, status: 'proposed' })),
      ],
    }) as unknown as DriftReport

  it('names the view and the command of the signals to review', () => {
    expect(
      nextStepLines({
        schemaVersion: 1,
        repository,
        steps: [
          {
            kind: 'review-signals',
            target: { kind: 'repository' },
            method: 'automatic',
            verification: 'no-review-signal',
            data: { review: 14 },
          },
        ],
      })
    ).toEqual([
      'Next steps of shop:',
      '1. 14 signals to review. In the Drift view of compadr console, a person checks that the cited code still follows its decision. The command compadr mark-checked then records the check.',
    ])
  })

  it('lists the proposed decisions in order', () => {
    expect(
      nextStepLines(
        { schemaVersion: 1, repository, steps: [proposedStep(2)] },
        reportWith([36, 35])
      )
    ).toEqual([
      'Next steps of shop:',
      '1. 2 proposed decisions that wait for acceptance: ADR 0035 and 0036. A person accepts them in the Decisions view of compadr console.',
    ])
  })

  it('lists the first proposed decisions and counts the rest', () => {
    expect(
      nextStepLines(
        { schemaVersion: 1, repository, steps: [proposedStep(7)] },
        reportWith([35, 36, 37, 38, 39, 40, 41])
      )
    ).toEqual([
      'Next steps of shop:',
      '1. 7 proposed decisions that wait for acceptance: ADR 0035, 0036, 0037, 0038, 0039 and 2 more. A person accepts them in the Decisions view of compadr console.',
    ])
  })

  it('names the first proposed decision without the report', () => {
    expect(
      nextStepLines({ schemaVersion: 1, repository, steps: [proposedStep(2)] })
    ).toEqual([
      'Next steps of shop:',
      '1. 2 proposed decisions that wait for acceptance, from ADR 0035. A person accepts them in the Decisions view of compadr console.',
    ])
  })

  it('agrees the coverage line with a single zone', () => {
    expect(
      nextStepLines({
        schemaVersion: 1,
        repository,
        steps: [
          {
            kind: 'read-coverage',
            target: { kind: 'repository' },
            method: 'automatic',
            verification: 'half-zones-covered',
            data: { covered: 0, zones: 1 },
          },
        ],
      })
    ).toEqual([
      'Next steps of shop:',
      '1. 0 of 1 zone is covered. compadr coverage lists the zones without a decision.',
    ])
  })

  it('agrees the coverage line with a single covered zone', () => {
    const line = (covered: number) =>
      nextStepLines({
        schemaVersion: 1,
        repository,
        steps: [
          {
            kind: 'read-coverage',
            target: { kind: 'repository' },
            method: 'automatic',
            verification: 'half-zones-covered',
            data: { covered, zones: 34 },
          },
        ],
      })[1]
    expect(line(1)).toBe(
      '1. 1 of 34 zones is covered. compadr coverage lists the zones without a decision.'
    )
    expect(line(0)).toBe(
      '1. 0 of 34 zones are covered. compadr coverage lists the zones without a decision.'
    )
  })

  it('says when no step remains', () => {
    expect(nextStepLines({ schemaVersion: 1, repository, steps: [] })).toEqual([
      'shop has no broken signal and no signal to review.',
    ])
  })
})

describe('compadr next on documents that hold decisions', () => {
  let documented: FixtureRepo
  beforeAll(() => {
    documented = createFixtureRepo([
      {
        date: '2026-03-02T09:00:00Z',
        files: {
          'docs/appendix-h.md': [
            '# Appendix H: Sync',
            '',
            'Status: Approved',
            '',
            ...[1, 2, 3].map(n => `## ${n}. Part\n\nThe client must queue.\n`),
          ].join('\n'),
          'src/sync.ts': '// Appendix H §2\nexport {}\n',
          'src/queue.ts': '// Appendix H §3 and Appendix H §1\nexport {}\n',
        },
      },
    ])
  })
  afterAll(() => documented.remove())

  it('counts the documents that look like decisions, and names the command that lists them', async () => {
    const { code, out, err } = await run('next', documented.path)
    expect(code).toBe(0)
    const lines = out.split('\n')
    expect(lines).toContain(
      '1. 1 document of the repository looks like it holds decisions, and 2 code files cite it 3 times. compadr inventory lists it.'
    )
    expect(lines.findIndex(line => line.startsWith('2. '))).toBeGreaterThan(
      lines.findIndex(line => line.startsWith('1. '))
    )
    // The step says it: the lines after "no decision record" do not repeat it.
    expect(err.join('\n')).not.toContain('compadr inventory')
  })

  it('counts the documents in the lines of the other commands', async () => {
    const { err } = await run('coverage', documented.path)
    expect(err).toContain(
      `◇ 1 document of the repository looks like it holds decisions, and 2 code files cite it 3 times. To list it, run: compadr inventory ${documented.path}`
    )
  })
})
