import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import {
  AssistServiceError,
  fakeAssistClient,
  fakeAssistEstimates,
  type FakeAnswer,
  type FakeAssistEstimatesOptions,
} from '@compadr/assist'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import {
  AssistRequestSchema,
  type AssistRequest,
  type ExtractRequest,
} from '@compadr/format'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { DraftStore } from './draft.ts'
import {
  beyondCredits,
  extractedParts,
  extractEstimate,
  extractMarker,
} from './extract-command.ts'
import { main } from './main.ts'

// A fictitious repository that writes its decisions in design notes, and
// has no decision record yet.
const SYNC = `# Sync design

Status: Approved on 2026-03-02

## 1. Purpose

Short.

## 2. Queue

### 2.1 Order of the writes

The client must queue every write while it is offline, and it sends them in
the order of their creation.

### 2.2 Retries

A failed write is sent again three times at most, then the client shows it
to the person who wrote it.
`

/** A note of 14 sections with a text of their own: two requests of 7. */
const STORAGE = `# Storage design

Status: Draft

${Array.from(
  { length: 14 },
  (_, i) =>
    `## ${i + 1}. Bucket ${i + 1}\n\nThe service must keep bucket ${i + 1} in its own region, and it never copies it elsewhere.\n`
).join('\n')}`

/** A note whose second section is longer than a request holds. */
const ARCHIVE = `# Archive design

## 1. Retention

The service must keep every archive for seven years, then it deletes the archive.

## 2. Log

${'The log lists one entry per archive. '.repeat(1700)}
`

const FILES = {
  'compadr.yml': 'assist:\n  exclude:\n    - docs/private\n',
  'docs/design/sync.md': SYNC,
  'docs/design/storage.md': STORAGE,
  'docs/design/archive.md': ARCHIVE,
  'docs/private/keys.md': SYNC.replace('Sync design', 'Keys design'),
  'src/queue.ts':
    '// docs/design/sync.md §2.1\n// docs/design/sync.md §2\nexport {}\n',
  'src/retry.ts': '// docs/design/sync.md §2.2\nexport {}\n',
  'src/bucket.ts': '// docs/design/storage.md §9\nexport {}\n',
}

let fixture: FixtureRepo
let head: string
let cache: string

beforeAll(() => {
  fixture = createFixtureRepo([{ date: '2026-03-02T09:00:00Z', files: FILES }])
  // The runner of the CI has no identity: the draft takes the one of the
  // analysed repository.
  fixture.git('config', 'user.name', 'Draft Author')
  fixture.git('config', 'user.email', 'draft@example.com')
  head = fixture.git('rev-parse', 'HEAD').trim()
})

beforeEach(() => {
  cache = mkdtempSync(join(tmpdir(), 'compadr-extract-'))
  return () => rmSync(cache, { recursive: true, force: true })
})

afterAll(() => fixture.remove())

interface RunOptions {
  /** Content that the fake service answers. */
  answer?: FakeAnswer
  /** The estimate of each request; null for a service that gives none. */
  estimate?: FakeAssistEstimatesOptions | null
  /** Rank of the request that the service fails to answer. */
  failAt?: number
  /** What a person types on the terminal; no terminal without it. */
  typed?: string
}

async function run(argv: string[], options: RunOptions = {}) {
  const out: string[] = []
  const err: string[] = []
  const sent: ExtractRequest[] = []
  const estimated: AssistRequest[] = []
  const stdin = Object.assign(new PassThrough(), {
    isTTY: options.typed !== undefined,
  })
  stdin.end(options.typed ?? '')
  const code = await main(
    // The drafts stay outside the repository.
    argv.includes('--draft') ? [...argv, '--cache-dir', cache] : argv,
    { out: line => out.push(line), err: line => err.push(line) },
    {
      hostsFile: join(cache, 'config', 'hosts.json'),
      env: {
        COMPADR_ASSIST_URL: 'https://assist.test',
        COMPADR_ASSIST_TOKEN: 't',
      },
      today: () => '2026-03-10',
      stdin,
      interactive: () => options.typed !== undefined,
      estimateClient: () => {
        const fake = fakeAssistEstimates(options.estimate ?? {})
        return {
          estimate: request => {
            estimated.push(request)
            return options.estimate === null
              ? Promise.resolve(null)
              : fake.estimate(request)
          },
        }
      },
      assistClient: () => {
        const fake = fakeAssistClient({
          ...(options.answer === undefined ? {} : { answer: options.answer }),
          now: () => new Date('2026-03-10T10:00:00Z'),
        })
        return {
          suggest: request => {
            if (request.kind !== 'extract') throw new Error('not an extract')
            sent.push(request)
            if (request.part.index === options.failAt) {
              return Promise.reject(
                new AssistServiceError('the assist service answered 503: busy')
              )
            }
            return fake.suggest(request)
          },
        }
      },
    }
  )
  return { code, out: out.join('\n'), err: err.join('\n'), sent, estimated }
}

/** The records of a draft, by path, and the subjects of its commits. */
async function draftOf(name: string) {
  const store = await DraftStore.open(fixture.path, cache)
  const draft = await store.get(name)
  if (draft === null) return null
  const git = (...args: string[]) =>
    execFileSync('git', ['-C', store.clone, ...args], { encoding: 'utf8' })
  const paths = git('ls-tree', '-r', '--name-only', draft.branch, 'docs/adr')
    .split('\n')
    .filter(Boolean)
  return {
    paths,
    read: (path: string) => git('show', `${draft.branch}:${path}`),
    subjects: (await store.commits(draft)).map(commit => commit.subject),
  }
}

function expectRepositoryUnchanged() {
  expect(fixture.git('rev-parse', 'HEAD').trim()).toBe(head)
  expect(fixture.git('status', '--porcelain')).toBe('')
  expect(fixture.git('branch', '--list').trim()).toBe('* main')
}

const extract = (document: string, ...rest: string[]) => [
  'assist',
  'extract',
  fixture.path,
  document,
  ...rest,
]

describe('compadr assist extract', () => {
  it('writes the decisions of a short document into a draft', async () => {
    const { code, out, err, sent, estimated } = await run(
      extract('docs/design/sync.md', '--draft', 'sync', '--yes'),
      { estimate: { credits: 2, maxCredits: 4, remaining: 30 } }
    )
    expect(code, err).toBe(0)
    expect(sent).toHaveLength(1)
    expect(estimated).toEqual(sent)
    expect(AssistRequestSchema.parse(sent[0])).toEqual(sent[0])
    expect(sent[0]!.nextNumber).toBe(1)
    expect(out).toBe(
      [
        'docs/design/sync.md: 1 request to send, 5 sections.',
        'Estimated cost: 2 AI credits.',
        'Cost at most: 4 AI credits.',
        'Credits left: 30.',
        'docs/design/sync.md: 2 records written.',
        '  docs/adr/0001-order-of-the-writes.md (section 2.1)',
        '  docs/adr/0002-retries.md (section 2.2)',
        'Proposals refused by the guard: 0.',
        'Sections without a decision: 3.',
        '  _head: The section has no text that states a rule.',
        '  1: The section has no text that states a rule.',
        '  2: The section has no text that states a rule.',
        'Decisions left out by the service: 0.',
      ].join('\n')
    )
    expect(err).toContain('✔ request 1 of 1: 2 records written to draft sync')
    expect(err).toContain('compadr draft show')
    // A note that several records share is written once.
    expect(
      err.split('The repository does not declare the feature "sync" yet.')
    ).toHaveLength(2)
    expect(err).not.toContain('The number 0001')
    const draft = (await draftOf('sync'))!
    expect(draft.paths).toEqual([
      'docs/adr/0001-order-of-the-writes.md',
      'docs/adr/0002-retries.md',
    ])
    expect(draft.subjects).toEqual([
      'docs(adr): propose 2 decisions of docs/design/sync.md',
    ])
    const record = draft.read('docs/adr/0001-order-of-the-writes.md')
    expect(record).toContain('status: proposed')
    expect(record).toContain('feature: sync')
    expect(record).toContain(
      'Source: [Sync design, 2.1 Order of the writes](../design/sync.md#21-order-of-the-writes)'
    )
    expect(record).toContain('Source status: Approved on 2026-03-02')
    expect(record).toContain('- `src/queue.ts` (2 citations)')
    expect(record).toContain('## Context\n\n_To be written._')
    expectRepositoryUnchanged()
  }, 30_000)

  it('sends a long document in two requests, one after the other', async () => {
    const { code, out, err, sent } = await run(
      extract('docs/design/storage.md', '--draft', 'storage', '--yes'),
      { estimate: { credits: 2, maxCredits: 4, remaining: 30 } }
    )
    expect(code, err).toBe(0)
    expect(sent.map(request => request.part)).toEqual([
      { index: 1, of: 2 },
      { index: 2, of: 2 },
    ])
    // The second request names the feature that the first answer proposed.
    expect(sent[0]!.knownFeatures).toEqual([])
    expect(sent[1]!.knownFeatures).toEqual(['storage'])
    expect(out).toContain(
      'docs/design/storage.md: 2 requests to send, 15 sections.'
    )
    expect(out).toContain('Estimated cost: 4 AI credits.')
    expect(out).toContain('Cost at most: 8 AI credits.')
    expect(out).toContain('docs/design/storage.md: 14 records written.')
    const draft = (await draftOf('storage'))!
    expect(draft.subjects).toHaveLength(2)
    expect(draft.paths).toHaveLength(14)
    expect(draft.paths[0]).toBe('docs/adr/0001-bucket-1.md')
    expect(draft.paths[13]).toBe('docs/adr/0014-bucket-14.md')
    expect(draft.read('docs/adr/0009-bucket-9.md')).toContain(
      '- `src/bucket.ts` (1 citation)'
    )
    expectRepositoryUnchanged()
  }, 60_000)

  it('keeps the records of the first request when the second fails, then resumes', async () => {
    const args = extract(
      'docs/design/storage.md',
      '--draft',
      'storage',
      '--yes'
    )
    const failed = await run(args, { failAt: 2 })
    expect(failed.code).toBe(1)
    expect(failed.sent).toHaveLength(2)
    expect(failed.out).toContain('docs/design/storage.md: 7 records written.')
    expect(failed.err).toContain(
      'compadr assist: request 2 of 2 failed: the assist service answered 503: busy'
    )
    expect(failed.err).toContain(
      'The draft keeps the 7 records of the earlier requests. Sections that no answer covers: 8, 9, 10, 11, 12, 13, 14.'
    )
    expect(failed.err).toContain(
      `docs/design/storage.md --draft storage --from 2`
    )
    expect((await draftOf('storage'))!.paths).toHaveLength(7)

    // The same command again would write the first records twice.
    const again = await run(args)
    expect(again.code).toBe(1)
    expect(again.sent).toEqual([])
    expect(again.estimated).toEqual([])
    expect(again.err).toContain(
      'draft storage already holds the records of request 1 of docs/design/storage.md, nothing was sent'
    )
    expect(again.err).toContain('Add --from 2')

    const resumed = await run([...args, '--from', '2'])
    expect(resumed.code, resumed.err).toBe(0)
    expect(resumed.sent.map(request => request.part.index)).toEqual([2])
    // The numbers follow the records of the draft, and its feature is known.
    expect(resumed.sent[0]!.nextNumber).toBe(8)
    expect(resumed.sent[0]!.knownFeatures).toEqual(['storage'])
    expect(resumed.out).toContain(
      'docs/design/storage.md: 1 request to send, 7 sections.'
    )
    const draft = (await draftOf('storage'))!
    expect(draft.paths).toEqual(
      Array.from(
        { length: 14 },
        (_, i) =>
          `docs/adr/${String(i + 1).padStart(4, '0')}-bucket-${i + 1}.md`
      )
    )
    expect(draft.subjects).toHaveLength(2)

    const twice = await run([...args, '--from', '2'])
    expect(twice.code).toBe(1)
    expect(twice.sent).toEqual([])
    expect(twice.err).toContain('Every request of the document is in the draft')
    expect((await draftOf('storage'))!.paths).toHaveLength(14)
    expectRepositoryUnchanged()
  }, 120_000)

  it('gives a resumed request the features that an unbroken run gives it', async () => {
    // A service that names a feature of its own for each section.
    const answer: FakeAnswer = request => {
      if (request.kind !== 'extract') return undefined
      const sections = request.sections.filter(s => s.anchor !== '_head')
      return {
        documentKind: 'draft',
        decisions: sections.map(section => ({
          title: `Bucket ${section.anchor}`,
          rule: `The service keeps bucket ${section.anchor} in its own region.`,
          section: section.anchor,
          quote: `The service must keep bucket ${section.anchor} in its own region`,
          sourceStatus: null,
          feature: `bucket-${Number(section.anchor) % 3}`,
          relations: [],
          decision: `The service keeps bucket ${section.anchor} in its own region.`,
        })),
        skipped: [],
        leftOut: [],
      }
    }
    const unbroken = await run(
      extract('docs/design/storage.md', '--draft', 'whole', '--yes'),
      { answer }
    )
    expect(unbroken.code, unbroken.err).toBe(0)
    const args = extract('docs/design/storage.md', '--draft', 'parts', '--yes')
    expect((await run(args, { answer, failAt: 2 })).code).toBe(1)
    const resumed = await run([...args, '--from', '2'], { answer })
    expect(resumed.code, resumed.err).toBe(0)
    // The records of the draft declare the features of the first answer.
    const known = (request: ExtractRequest) => [...request.knownFeatures].sort()
    expect(known(unbroken.sent[1]!)).toEqual([
      'bucket-0',
      'bucket-1',
      'bucket-2',
    ])
    expect(known(resumed.sent[0]!)).toEqual(known(unbroken.sent[1]!))
  }, 120_000)

  it('refuses a document that stays in the repository, and one outside the inventory', async () => {
    const excluded = await run(
      extract('docs/private/keys.md', '--draft', 'keys', '--yes')
    )
    expect(excluded.code).toBe(1)
    expect(excluded.err).toContain(
      'docs/private/keys.md is excluded from the assist service by assist.exclude in compadr.yml. Nothing was sent.'
    )
    const missing = await run(
      extract('./docs/design/missing.md', '--draft', 'keys', '--yes')
    )
    expect(missing.code).toBe(1)
    expect(missing.err).toContain(
      'docs/design/missing.md is not a document of the inventory. Nothing was sent.'
    )
    expect(missing.err).toContain('compadr inventory')
    for (const result of [excluded, missing]) {
      expect(result.sent).toEqual([])
      expect(result.estimated).toEqual([])
    }
    expect(await draftOf('keys')).toBeNull()
  }, 30_000)

  it('leaves out a proposal that the guard refuses, and gives the reason', async () => {
    const answer: FakeAnswer = request => {
      if (request.kind !== 'extract') return undefined
      const proposal = {
        rule: 'The client queues every write while it is offline.',
        sourceStatus: null,
        feature: 'offline-sync',
        relations: [],
        decision: 'The client queues every write while it is offline.',
      }
      return {
        documentKind: 'probable-decision',
        decisions: [
          {
            ...proposal,
            title: 'Queue the writes',
            section: '2.1',
            quote: 'The client must queue every write while it is offline',
          },
          {
            ...proposal,
            title: 'Encrypt the queue',
            section: '2.1',
            quote: 'The client must encrypt the queue on the device',
          },
          {
            ...proposal,
            title: 'Sync on another page',
            section: '7',
            quote: 'The client must queue every write while it is offline',
          },
        ],
        skipped: [{ section: '1', reason: 'The section gives the purpose.' }],
        leftOut: [{ section: '2.2', title: 'Limit of the retries' }],
      }
    }
    const { code, out, err } = await run(
      extract('docs/design/sync.md', '--draft', 'sync', '--yes'),
      { answer }
    )
    expect(code, err).toBe(0)
    expect(out).toContain(
      [
        'docs/design/sync.md: 1 record written.',
        '  docs/adr/0001-queue-the-writes.md (section 2.1)',
        'Proposals refused by the guard: 2.',
        '  "Encrypt the queue" (section 2.1): The quote does not appear in section 2.1.',
        '  "Sync on another page" (section 7): Section 7 is not a section that the request sent.',
        'Sections without a decision: 1.',
        '  1: The section gives the purpose.',
        'Decisions left out by the service: 1.',
        '  "Limit of the retries" (section 2.2)',
      ].join('\n')
    )
    const draft = (await draftOf('sync'))!
    expect(draft.paths).toEqual(['docs/adr/0001-queue-the-writes.md'])
    expect(draft.read(draft.paths[0]!)).toContain('Source status: not stated')
  }, 30_000)

  it('writes the requests with --request, and sends nothing', async () => {
    const { code, out, sent, estimated } = await run(
      extract('docs/design/storage.md', '--request')
    )
    expect(code).toBe(0)
    expect(sent).toEqual([])
    expect(estimated).toEqual([])
    const requests = (JSON.parse(out) as unknown[]).map(request =>
      AssistRequestSchema.parse(request)
    ) as ExtractRequest[]
    expect(requests.map(request => request.part)).toEqual([
      { index: 1, of: 2 },
      { index: 2, of: 2 },
    ])
    expect(JSON.stringify(requests)).not.toContain('export {}')
    expectRepositoryUnchanged()
  }, 30_000)

  it('shows no cost at most when the estimate gives none', async () => {
    const { code, out, err, sent } = await run(
      extract('docs/design/sync.md', '--draft', 'sync', '--yes'),
      { estimate: { credits: 3, remaining: 30 } }
    )
    expect(code, err).toBe(0)
    expect(sent).toHaveLength(1)
    expect(out).toContain('Estimated cost: 3 AI credits.')
    expect(out).not.toContain('Cost at most')
    expect(out).toContain('Credits left: 30.')
  }, 30_000)

  it('compares no credits without a cost at most, and follows the service', async () => {
    // The estimated cost exceeds the credits left: the service decides.
    const sent = await run(
      extract('docs/design/sync.md', '--draft', 'sync', '--yes'),
      { estimate: { credits: 9, remaining: 3 } }
    )
    expect(sent.code, sent.err).toBe(0)
    expect(sent.sent).toHaveLength(1)

    const held = await run(
      extract('docs/design/sync.md', '--draft', 'other', '--yes'),
      { estimate: { credits: 2, remaining: 1, sufficient: false } }
    )
    expect(held.code).toBe(1)
    expect(held.sent).toEqual([])
    expect(held.err).toContain(
      'compadr assist: the assist service says that the credits left do not cover a request, nothing was sent'
    )
    expect(await draftOf('other')).toBeNull()
  }, 30_000)

  it('sends nothing when the cost at most exceeds the credits left', async () => {
    const { code, out, err, sent } = await run(
      extract('docs/design/storage.md', '--draft', 'storage', '--yes'),
      { estimate: { credits: 2, maxCredits: 4, remaining: 7 } }
    )
    expect(code).toBe(1)
    expect(sent).toEqual([])
    expect(out).toContain('Cost at most: 8 AI credits.')
    expect(err).toContain(
      'compadr assist: the cost at most (8 AI credits) exceeds the credits left (7), nothing was sent'
    )
    expect(await draftOf('storage')).toBeNull()
  }, 30_000)

  it('waits for a confirmation without --yes', async () => {
    const args = extract('docs/design/sync.md', '--draft', 'sync')
    const piped = await run(args)
    expect(piped.code).toBe(1)
    expect(piped.sent).toEqual([])
    expect(piped.err).toContain('confirm the cost with --yes')

    const declined = await run(args, { typed: 'n\n' })
    expect(declined.code).toBe(0)
    expect(declined.sent).toEqual([])
    expect(declined.out).toContain(
      'Send this request to the assist service? [y/N]'
    )
    expect(declined.err).toContain('not confirmed, nothing was sent')
    expect(await draftOf('sync')).toBeNull()

    const agreed = await run(args, { typed: 'y\n' })
    expect(agreed.code, agreed.err).toBe(0)
    expect(agreed.sent).toHaveLength(1)
    expect((await draftOf('sync'))!.paths).toHaveLength(2)
  }, 60_000)

  it('says so when the service gives no estimate', async () => {
    const { code, out, err, sent } = await run(
      extract('docs/design/sync.md', '--draft', 'sync', '--yes'),
      { estimate: null }
    )
    expect(code, err).toBe(0)
    expect(sent).toHaveLength(1)
    expect(out).toContain(
      'The assist service gives no estimate: the cost is not known.'
    )
  }, 30_000)

  it('names the sections that are too long to send', async () => {
    const { code, out, err, sent } = await run(
      extract('docs/design/archive.md', '--draft', 'archive', '--yes')
    )
    expect(code, err).toBe(0)
    expect(sent[0]!.sections.map(section => section.anchor)).toEqual([
      '_head',
      '1',
    ])
    expect(err).toContain(
      '◇ section 2 of docs/design/archive.md is longer than a request holds: it is not sent'
    )
    expect(out).toContain('Sections too long to send: 1 (2).')
  }, 30_000)

  it('refuses the options that do not go together', async () => {
    const cases: [string[], string][] = [
      [
        ['assist', 'extract', fixture.path],
        'needs a repository and one document',
      ],
      [extract('docs/design/sync.md'), 'add --draft <name>'],
      [
        extract('docs/design/sync.md', '--request', '--draft', 'sync'),
        '--request sends nothing, so it writes no draft',
      ],
      [
        extract('docs/design/sync.md', '--draft', 'sync', '--decision', '1'),
        'assist extract reads a document, not --decision',
      ],
      [
        extract('docs/design/sync.md', '--draft', 'sync', '--from', '0'),
        '--from needs the rank of a request',
      ],
      [
        extract('docs/design/sync.md', '--draft', 'sync', '--from', '3'),
        '--from 3: docs/design/sync.md goes in 1 request(s)',
      ],
    ]
    for (const [argv, message] of cases) {
      const { code, err, sent } = await run(argv)
      expect(code, argv.join(' ')).toBe(2)
      expect(err).toContain(message)
      expect(sent).toEqual([])
    }
  }, 30_000)
})

describe('the estimate of an extraction', () => {
  const one = { kind: 'extract', credits: 2, replay: false, remaining: 10 }

  it('adds up the requests, and keeps the lowest credits left', () => {
    expect(
      extractEstimate([
        { ...one, maxCredits: 4 },
        { ...one, maxCredits: 5, remaining: 8 },
      ])
    ).toEqual({ credits: 4, maxCredits: 9, remaining: 8, insufficient: false })
    expect(extractEstimate([{ ...one, maxCredits: 4 }, one])).toEqual({
      credits: 4,
      maxCredits: null,
      remaining: 10,
      insufficient: false,
    })
    expect(extractEstimate([{ ...one, remaining: null }])).toEqual({
      credits: 2,
      maxCredits: null,
      remaining: null,
      insufficient: false,
    })
    expect(extractEstimate([one, null])).toEqual({
      credits: null,
      maxCredits: null,
      remaining: undefined,
      insufficient: false,
    })
    // An answer already kept uses no credit.
    expect(
      extractEstimate([
        { ...one, sufficient: false, replay: true },
        { ...one, sufficient: true },
      ]).insufficient
    ).toBe(false)
    expect(
      extractEstimate([one, { ...one, sufficient: false }]).insufficient
    ).toBe(true)
  })

  it('holds the requests back beyond the credits left', () => {
    const none = { insufficient: false }
    expect(
      beyondCredits({ ...none, credits: 4, maxCredits: 10, remaining: 10 })
    ).toBeNull()
    expect(
      beyondCredits({ ...none, credits: 4, maxCredits: 11, remaining: 10 })
    ).toContain('the cost at most')
    expect(
      beyondCredits({ ...none, credits: 99, maxCredits: 99, remaining: null })
    ).toBeNull()
    // Without a cost at most, the command compares no credits: the service
    // tells whether the credits left cover a call.
    expect(
      beyondCredits({ ...none, credits: 11, maxCredits: null, remaining: 10 })
    ).toBeNull()
    expect(
      beyondCredits({
        credits: 2,
        maxCredits: null,
        remaining: 10,
        insufficient: true,
      })
    ).toContain('do not cover a request')
    expect(
      beyondCredits({
        ...none,
        credits: null,
        maxCredits: null,
        remaining: undefined,
      })
    ).toBeNull()
  })
})

describe('the mark of an extraction in a draft', () => {
  it('reads back the requests of a document from the messages of the commits', () => {
    const body = (document: string, index: number) =>
      `A text.\n\n${extractMarker(document, { index, of: 3 })}`
    expect(
      extractedParts(
        [
          body('docs/a b.md', 2),
          body('docs/a b.md', 1),
          body('docs/other.md', 3),
          'A commit of another command.',
        ],
        'docs/a b.md'
      )
    ).toEqual([1, 2])
  })
})
