import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  INVENTORY_SCHEMA_VERSION,
  type DriftReport,
  type Inventory,
} from '@compadr/format'
import { describe, expect, it } from 'vitest'
import { fetchInventory, inventoryUrl } from '../../src/documents/inventory.ts'
import { makeReport } from '../../src/testing/report.ts'
import { serveInventory } from './inventory.ts'

const inventory: Inventory = {
  schemaVersion: INVENTORY_SCHEMA_VERSION,
  generator: { name: 'compadr', version: '0.0.0' },
  repository: {
    name: 'shop',
    ref: 'main',
    commit: 'abc1234',
    decisionsDir: 'docs/decisions',
  },
  generatedAt: '2026-12-09T10:00:00.000Z',
  documents: [],
  releaseNotes: 0,
  citingFiles: 0,
  brokenCitations: [],
}

const reports = new Map<string, DriftReport>([
  ['shop/main', makeReport({ name: 'shop' })],
  ['folder', makeReport({ name: 'folder' })],
])

async function answer(
  path: string,
  method = 'GET',
  folder: Partial<{
    inventory: (id: string) => Promise<Inventory | undefined>
  }> = {
    inventory: id =>
      id === 'broken'
        ? Promise.reject(new Error('git failed'))
        : Promise.resolve(id === 'shop/main' ? inventory : undefined),
  }
) {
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
  await serveInventory(
    {
      get: id =>
        id === 'broken' ? makeReport({ name: 'broken' }) : reports.get(id),
      ...folder,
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

describe('GET /api/inventory/:id', () => {
  it('gives the inventory of a report', async () => {
    const { status, body } = await answer(inventoryUrl('shop/main'))
    expect(status).toBe(200)
    expect(body).toEqual(inventory)
  })

  it('answers 404 for an unknown report and for a report without inventory', async () => {
    expect((await answer(inventoryUrl('nope'))).body).toEqual({
      error: 'No such report',
    })
    expect((await answer('/api/inventory/%E0')).status).toBe(404)
    expect((await answer('/api/inventory/')).status).toBe(404)
    const without = await answer(inventoryUrl('folder'))
    expect(without.status).toBe(404)
    expect(without.body).toEqual({ error: 'No inventory for this report' })
    const noMethod = await answer(inventoryUrl('shop/main'), 'GET', {})
    expect(noMethod.body).toEqual({ error: 'No inventory for this report' })
  })

  it('refuses another method', async () => {
    const { status, headers } = await answer(inventoryUrl('shop/main'), 'POST')
    expect(status).toBe(405)
    expect(headers.allow).toBe('GET, HEAD')
  })

  it('keeps the message of a fault in the output of the server', async () => {
    const { status, body, warnings } = await answer(inventoryUrl('broken'))
    expect(status).toBe(500)
    expect(JSON.stringify(body)).not.toContain('git failed')
    expect(warnings).toEqual(['git failed'])
  })
})

describe('fetchInventory', () => {
  const reply = (status: number, body: unknown) => () =>
    Promise.resolve(new Response(JSON.stringify(body), { status }))

  it('reads the inventory, or null on 404', async () => {
    expect(await fetchInventory('shop', reply(200, inventory))).toEqual(
      inventory
    )
    expect(await fetchInventory('shop', reply(404, {}))).toBeNull()
  })

  it('throws on a fault and on a body outside the schema', async () => {
    await expect(fetchInventory('shop', reply(500, {}))).rejects.toThrow(
      '(500)'
    )
    await expect(
      fetchInventory('shop', reply(200, { schemaVersion: 9 }))
    ).rejects.toThrow('schema')
  })
})
