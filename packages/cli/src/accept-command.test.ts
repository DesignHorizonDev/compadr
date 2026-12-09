import { createDriftReport, readDecisionRecords } from '@compadr/engine'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import type { DriftReport } from '@compadr/format'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { buildAcceptCorrection, type AcceptRequest } from './accept-command.ts'

// Each test runs git on fixture repositories. Under the load of the whole
// suite, a test can take more than the default 5 seconds.
vi.setConfig({ testTimeout: 20_000 })

let fixture: FixtureRepo
let report: DriftReport

beforeAll(async () => {
  fixture = createFixtureRepo([
    {
      date: '2026-01-10T09:00:00Z',
      files: {
        'docs/adr/0001-pool.md':
          '# ADR 0001 — Le pool de la base\n\n- **Statut** : acceptée\n\n## Décision\n\nUn pool.\n',
        'docs/adr/0002-relances.md':
          '# ADR 0002 — Les relances des tâches\n\n- **Statut** : proposée\n\n## Décision\n\nTrois relances.\n',
        'src/relances.ts': '// ADR-0002\nexport const relances = 3\n',
      },
    },
  ])
  report = await createDriftReport(fixture.path, { generatorVersion: '0.0.0' })
})
afterAll(() => fixture.remove())

const read = (file: string) =>
  Promise.resolve(fixture.git('show', `HEAD:${file}`))

describe('buildAcceptCorrection', () => {
  it('accepts a proposed decision in the language of the records', async () => {
    const correction = await buildAcceptCorrection(
      fixture.path,
      report,
      {
        decision: 2,
        date: '2026-11-17',
        recommendation: {
          recommendation: 'accept',
          model: 'compadr-assist-1',
          promptVersion: 'accept-1',
        },
      },
      read
    )
    expect(correction.title).toBe("docs(adr): accepter l'ADR 0002")
    expect(correction.branch).toMatch(/^compadr\/accept-0002-[0-9a-f]{8}$/)
    expect(correction.body).toBe(
      `Une personne accepte l'ADR 0002, proposé jusqu'au commit ${report.repository.commit.slice(0, 8)}. 1 fichier du code le citait déjà. Le service d'assistance l'a recommandé (compadr-assist-1, accept-1).`
    )
    expect([...correction.files.keys()]).toEqual(['docs/adr/0002-relances.md'])
    expect(correction.files.get('docs/adr/0002-relances.md')).toContain(
      '- **Statut** : acceptée (2026-11-17)'
    )
  })

  it('refuses a decision that is not proposed, or another recommendation', async () => {
    await expect(
      buildAcceptCorrection(
        fixture.path,
        report,
        { decision: 1, date: '2026-11-17' },
        read
      )
    ).rejects.toThrow('ADR 0001 is accepted, not proposed')
    await expect(
      buildAcceptCorrection(
        fixture.path,
        report,
        { decision: 9, date: '2026-11-17' },
        read
      )
    ).rejects.toThrow('no decision 9')
    await expect(
      buildAcceptCorrection(
        fixture.path,
        report,
        {
          decision: 2,
          date: '2026-11-17',
          recommendation: {
            recommendation: 'keep-proposed',
            model: 'm',
            promptVersion: 'p',
          },
        },
        read
      )
    ).rejects.toThrow('the recommendation is keep-proposed, not accept')
  })
})

describe('buildAcceptCorrection on the records alone', () => {
  let english: FixtureRepo
  beforeAll(() => {
    english = createFixtureRepo([
      {
        date: '2026-01-10T09:00:00Z',
        files: {
          'docs/adr/0001-queue.md':
            '# 1. Keep the jobs in a queue\n\n## Status\n\nAccepted\n\n## Decision\n\nThe queue lives in `src/queue.ts`.\n',
          'docs/adr/0002-retry.md':
            '# 2. Retry the jobs\n\n## Status\n\nProposed\n\n## Decision\n\nThree retries.\n',
          'docs/adr/0003-cron.md':
            '# 3. Run the jobs with cron\n\n## Status\n\nSuperseded by [ADR 0004](0004-queue-workers.md)\n',
          'docs/adr/0004-queue-workers.md':
            '# 4. Run the jobs with workers\n\n## Status\n\nAccepted\n\nSupersedes [ADR 0003](0003-cron.md)\n',
          'docs/adr/0005-timeouts.md':
            '# 5. Time out the jobs\n\n## Status\n\nProposed\n',
          'src/queue.ts': '// ADR-0002\nexport const queue = []\n',
          'src/worker.ts':
            '// See ADR 0002 and ADR 0004.\nexport function work() {}\n',
        },
      },
    ])
  })
  afterAll(() => english.remove())

  /** The correction, or the message of its refusal. */
  const outcome = (
    repo: FixtureRepo,
    records: Parameters<typeof buildAcceptCorrection>[1],
    request: AcceptRequest
  ) =>
    buildAcceptCorrection(repo.path, records, request, file =>
      Promise.resolve(repo.git('show', `HEAD:${file}`))
    ).then(
      correction => ({ correction }),
      (error: Error) => ({ refused: error.message })
    )

  it('gives the same correction and the same refusals as the drift report', async () => {
    const requests: [FixtureRepo, AcceptRequest][] = [
      // Accepted: a proposed decision that the code cites, then one that it does not.
      [english, { decision: 2, date: '2026-11-17' }],
      [english, { decision: 5, date: '2026-11-17' }],
      [fixture, { decision: 2, date: '2026-11-17' }],
      // Refused: already accepted, superseded, no record, a date that is not one.
      [english, { decision: 1, date: '2026-11-17' }],
      [english, { decision: 3, date: '2026-11-17' }],
      [english, { decision: 9, date: '2026-11-17' }],
      [english, { decision: 2, date: '17/11/2026' }],
    ]
    // One report and one read of the records for each repository.
    const reads = new Map<
      FixtureRepo,
      Promise<[DriftReport, Parameters<typeof buildAcceptCorrection>[1]]>
    >()
    const outcomes = []
    for (const [repo, request] of requests) {
      let both = reads.get(repo)
      if (both === undefined) {
        both = Promise.all([
          createDriftReport(repo.path, { generatorVersion: '0.0.0' }),
          readDecisionRecords(repo.path),
        ])
        reads.set(repo, both)
      }
      const [full, records] = await both
      expect(records).toEqual({
        repository: full.repository,
        decisions: full.decisions,
        citations: full.citations,
      })
      const fromReport = await outcome(repo, full, request)
      expect(await outcome(repo, records, request)).toEqual(fromReport)
      outcomes.push(fromReport)
    }
    expect(
      outcomes.map(o => ('refused' in o ? o.refused : 'accepted'))
    ).toEqual([
      'accepted',
      'accepted',
      'accepted',
      'ADR 0001 is accepted, not proposed',
      'ADR 0003 is superseded, not proposed',
      'no decision 9 in the report',
      'ADR 0002: 17/11/2026 is not a date',
    ])
  })
})
