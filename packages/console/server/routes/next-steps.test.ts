import type { IncomingMessage, ServerResponse } from 'node:http'
import { parseNextSteps, type DriftReport } from '@compadr/format'
import { describe, expect, it } from 'vitest'
import { fetchNextSteps, nextStepsUrl } from '../../src/overview/next-steps.ts'
import { makeDecision, makeReport } from '../../src/testing/report.ts'
import { serveNextSteps } from './next-steps.ts'

const reports = new Map<string, DriftReport>([
  ['shop/main', makeReport({ name: 'shop', adrDir: 'architecture/decisions' })],
  [
    'billing',
    makeReport({}, { decisions: [makeDecision(1, { status: 'proposed' })] }),
  ],
])

async function answer(path: string, method = 'GET') {
  const headers: Record<string, string> = {}
  let body = ''
  const response = {
    statusCode: 0,
    setHeader: (name: string, value: string) => {
      headers[name] = value
    },
    end: (text: string) => {
      body = text
    },
  }
  const warnings: string[] = []
  await serveNextSteps(
    {
      get: id => {
        if (id === 'broken') throw new Error('the folder cannot be read')
        return reports.get(id)
      },
    },
    path,
    { method } as IncomingMessage,
    response as unknown as ServerResponse,
    message => warnings.push(message)
  )
  return {
    status: response.statusCode,
    headers,
    body: JSON.parse(body) as unknown,
    warnings,
  }
}

describe('GET /api/next-steps/:id', () => {
  it('gives the steps of a report, with the folder of its records', async () => {
    const { status, body } = await answer(nextStepsUrl('shop/main'))
    expect(status).toBe(200)
    const list = parseNextSteps(body)
    expect(list.repository).toMatchObject({
      name: 'shop',
      decisionsDir: 'architecture/decisions',
    })
    expect(list.steps.map(step => step.kind)).toEqual(['write-first-decision'])
  })

  it('gives the acceptance of a decision when none is accepted', async () => {
    const { body } = await answer(nextStepsUrl('billing'))
    expect(parseNextSteps(body).steps[0]).toMatchObject({
      kind: 'accept-decision',
      target: { kind: 'decision', number: 1 },
    })
  })

  it('answers 404 for an unknown or malformed report', async () => {
    for (const path of [
      nextStepsUrl('nope'),
      '/api/next-steps/%E0%A4%A',
      '/api/next-steps/',
    ]) {
      expect((await answer(path)).status).toBe(404)
    }
  })

  it('answers 405 to a method other than GET or HEAD', async () => {
    const { status, headers } = await answer(nextStepsUrl('billing'), 'POST')
    expect(status).toBe(405)
    expect(headers.allow).toBe('GET, HEAD')
  })

  it('answers 500 without the reason when the report cannot be read', async () => {
    const { status, body, warnings } = await answer(nextStepsUrl('broken'))
    expect(status).toBe(500)
    expect(body).toEqual({
      error: 'The console could not answer: its output tells why',
    })
    expect(warnings).toEqual(['the folder cannot be read'])
  })
})

describe('fetchNextSteps', () => {
  it('reads the list, and gives null for an unknown report', async () => {
    const { body } = await answer(nextStepsUrl('billing'))
    const fetch: typeof globalThis.fetch = url =>
      Promise.resolve(
        (url as string).endsWith('billing')
          ? new Response(JSON.stringify(body), { status: 200 })
          : new Response('{}', { status: 404 })
      )
    expect((await fetchNextSteps('billing', fetch))?.steps).toHaveLength(1)
    expect(await fetchNextSteps('nope', fetch)).toBeNull()
  })

  it('fails on another status', async () => {
    const fetch = () => Promise.resolve(new Response('', { status: 500 }))
    await expect(
      fetchNextSteps('billing', fetch as typeof globalThis.fetch)
    ).rejects.toThrow('The steps cannot be read (500)')
  })
})
