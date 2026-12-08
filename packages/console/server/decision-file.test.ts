import type { IncomingMessage, ServerResponse } from 'node:http'
import { mkdtempSync, rmSync } from 'node:fs'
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

beforeAll(() => {
  fixture = createFixtureRepo([
    {
      date: '2026-01-10T09:00:00Z',
      files: { 'docs/adr/0001-pool.md': RECORD },
    },
    {
      date: '2026-01-11T09:00:00Z',
      files: { 'src/pool.ts': 'export const workers = 4\n' },
    },
  ])
  cacheDir = mkdtempSync(join(tmpdir(), 'compadr-cache-'))
  id = repositoryIds([fixture.path])[0]!
})

afterAll(() => {
  fixture.remove()
  rmSync(cacheDir, { recursive: true, force: true })
})

const reportsOf = () =>
  repositoryReports([
    {
      repository: fixture.path,
      ref: 'HEAD',
      generatorVersion: '0.0.0',
      cacheDir,
    },
  ])

async function get(url: string) {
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
    reportsOf(),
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

  it('answers 404 for an unknown decision or report', async () => {
    expect(
      (await get(`/${encodeURIComponent(id)}/decision-files/2`)).status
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
