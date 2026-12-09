import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createFixtureRepo, type FixtureRepo } from '@compadr/engine/testing'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { handleReportRequest } from '../dev/reports-api.ts'
import { httpReportSource, REPORTS_API } from '../src/reports.ts'
import { repositoryIds, repositoryReports } from './repository-reports.ts'

vi.setConfig({ testTimeout: 20_000 })

const RECORD =
  '# ADR 0001 — Pool\n\n- **Status:** Accepted\n\n## Context\n\nThe workers wait.\n\n## Decision\n\nThe pool keeps four workers at most.\n\n## Consequences\n\nThe queue grows under load.\n'

let fixture: FixtureRepo
let cacheDir: string
let id: string
let branchCommit: string

beforeAll(() => {
  fixture = createFixtureRepo([
    {
      date: '2026-01-10T09:00:00Z',
      files: {
        'docs/adr/0001-pool.md': RECORD,
        'docs/adr/0002-queue.md':
          '# ADR 0002 — Queue\n\n- **Status:** Proposed\n\n## Decision\n\nThe queue keeps one hundred jobs.\n',
      },
    },
    {
      date: '2026-01-11T09:00:00Z',
      files: { 'src/pool.ts': 'export const workers = 4\n' },
    },
  ])
  // The runner of the CI has no identity: the draft takes the one of the
  // analysed repository.
  fixture.git('config', 'user.name', 'Draft Author')
  fixture.git('config', 'user.email', 'draft@example.com')
  fixture.git('checkout', '-q', '-b', 'feat/limit')
  writeFileSync(join(fixture.path, 'src/limit.ts'), 'export const limit = 1\n')
  fixture.git('add', '--', 'src/limit.ts')
  fixture.git('commit', '-q', '-m', 'limit')
  branchCommit = fixture.git('rev-parse', 'HEAD').trim()
  fixture.git('checkout', '-q', '-')
  cacheDir = mkdtempSync(join(tmpdir(), 'compadr-cache-'))
  id = repositoryIds([fixture.path])[0]!
})

afterAll(() => {
  fixture.remove()
  rmSync(cacheDir, { recursive: true, force: true })
})

const reportsOf = () =>
  repositoryReports(
    [
      {
        repository: fixture.path,
        ref: 'HEAD',
        generatorVersion: '0.0.0',
        cacheDir,
      },
    ],
    { drafts: { name: 'review', cacheDir } }
  )

async function get(url: string, reports = reportsOf()) {
  const result = { status: 0, body: undefined as unknown }
  const response = {
    set statusCode(status: number) {
      result.status = status
    },
    setHeader() {},
    end(body: string) {
      result.body = JSON.parse(body)
    },
  } as unknown as ServerResponse
  await handleReportRequest(
    reports,
    { method: 'GET', url } as IncomingMessage,
    response
  )
  return result
}

describe('the file of a decision', () => {
  it('serves the whole file at the commit of the report', async () => {
    const reports = reportsOf()
    const report = (await reports.get(id))!
    const { status, body } = await get(
      `/${encodeURIComponent(id)}/decision-files/1`
    )
    expect(status).toBe(200)
    expect(body).toEqual({
      path: 'docs/adr/0001-pool.md',
      commit: report.repository.commit,
      text: RECORD,
    })
  })

  it('serves the file at the commit of a branch report', async () => {
    const reports = reportsOf()
    const { changes } = await reports.reviews()
    const change = changes.find(c => c.branch === 'feat/limit')!
    const { status, body } = await get(
      `/${encodeURIComponent(change.reportId)}/decision-files/1`,
      reports
    )
    expect(status).toBe(200)
    expect(body).toEqual({
      path: 'docs/adr/0001-pool.md',
      commit: branchCommit,
      text: RECORD,
    })
  })

  it('answers 404 for the report of a draft', async () => {
    const reports = reportsOf()
    const draft = await reports.drafts!.accept(id, { decision: 2 })
    expect(draft.reportId).not.toBeNull()
    expect(reports.drafts!.isDraftReport(draft.reportId!)).toBe(true)
    const { status } = await get(
      `/${encodeURIComponent(draft.reportId!)}/decision-files/2`,
      reports
    )
    expect(status).toBe(404)
  })

  it('answers 404 for an unknown decision or report', async () => {
    expect(
      (await get(`/${encodeURIComponent(id)}/decision-files/3`)).status
    ).toBe(404)
    expect((await get('/gone/decision-files/1')).status).toBe(404)
  })

  it('reads the route from a page, and gives null without it', async () => {
    const file = { path: 'docs/adr/0001-pool.md', commit: 'c', text: RECORD }
    const asked: string[] = []
    const source = httpReportSource(url => {
      const address = url as string
      asked.push(address)
      return Promise.resolve(
        address.endsWith('/1')
          ? Response.json(file)
          : new Response('{}', { status: 404 })
      )
    })
    expect(await source.decisionFile!('app', 1)).toEqual(file)
    expect(await source.decisionFile!('app', 2)).toBeNull()
    expect(asked[0]).toBe(`${REPORTS_API}/app/decision-files/1`)
  })
})

describe('the search in the files of decisions', () => {
  it('finds a text anywhere in the file, in any case', async () => {
    const reports = reportsOf()
    // "queue" is in the consequences of 0001 and in the title of 0002.
    const queue = await get(
      `/${encodeURIComponent(id)}/decision-search?q=QUEUE`,
      reports
    )
    expect(queue).toEqual({ status: 200, body: { decisions: [1, 2] } })
    const workers = await get(
      `/${encodeURIComponent(id)}/decision-search?q=${encodeURIComponent('four workers')}`,
      reports
    )
    expect(workers.body).toEqual({ decisions: [1] })
  })

  it('takes the text literally', async () => {
    const { body } = await get(
      `/${encodeURIComponent(id)}/decision-search?q=${encodeURIComponent('w.rkers')}`
    )
    expect(body).toEqual({ decisions: [] })
  })

  it('searches at the commit of a branch report', async () => {
    const reports = reportsOf()
    const { changes } = await reports.reviews()
    const change = changes.find(c => c.branch === 'feat/limit')!
    const { status, body } = await get(
      `/${encodeURIComponent(change.reportId)}/decision-search?q=pool`,
      reports
    )
    expect(status).toBe(200)
    expect(body).toEqual({ decisions: [1] })
  })

  it('refuses an empty or a long text', async () => {
    const base = `/${encodeURIComponent(id)}/decision-search`
    expect((await get(`${base}?q=`)).status).toBe(400)
    expect((await get(base)).status).toBe(400)
    expect((await get(`${base}?q=${'a'.repeat(201)}`)).status).toBe(400)
  })

  // A draft has no record source: the search answers 404 for it, as the
  // route of the file of a decision does.
  it('answers 404 for an unknown report', async () => {
    expect((await get('/gone/decision-search?q=pool')).status).toBe(404)
  })

  it('reads the route from a page, and gives null without it', async () => {
    const asked: string[] = []
    const source = httpReportSource(url => {
      const address = url as string
      asked.push(address)
      return Promise.resolve(
        address.startsWith(`${REPORTS_API}/app/`)
          ? Response.json({ decisions: [3, 7] })
          : new Response('{}', { status: 404 })
      )
    })
    expect(await source.searchDecisions!('app', 'a b&c')).toEqual([3, 7])
    expect(await source.searchDecisions!('other', 'pool')).toBeNull()
    expect(asked[0]).toBe(`${REPORTS_API}/app/decision-search?q=a%20b%26c`)
  })
})
