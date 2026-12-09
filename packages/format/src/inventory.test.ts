import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  INVENTORY_SCHEMA_VERSION,
  InventorySchema,
  inventoryJsonSchema,
  type Inventory,
} from './inventory.ts'

const inventory: Inventory = {
  schemaVersion: INVENTORY_SCHEMA_VERSION,
  generator: { name: 'compadr', version: '0.0.0' },
  repository: {
    name: 'example',
    ref: 'HEAD',
    commit: 'a1b2c3d',
    decisionsDir: 'docs/adr',
  },
  generatedAt: '2026-12-09T10:00:00Z',
  documents: [
    {
      path: 'docs/design/storage.md',
      title: 'RFC 3: Storage',
      class: 'probable-decision',
      marks: ['no-status'],
      status: null,
      shortNames: ['RFC 3'],
      rules: [],
      copyOf: null,
      lines: 120,
      bytes: 4096,
      excludedFromAssist: false,
      citations: {
        count: 5,
        files: 2,
        sections: [{ section: '4.2', count: 3 }],
        zones: ['server/storage'],
      },
    },
  ],
  releaseNotes: 4,
  citingFiles: 2,
  brokenCitations: [
    {
      file: 'server/storage/index.ts',
      line: 12,
      cited: 'RFC 3 §9',
      document: 'docs/design/storage.md',
      reason: 'missing-section',
    },
  ],
}

describe('inventory', () => {
  it('reads an inventory', () => {
    expect(InventorySchema.parse(inventory)).toEqual(inventory)
  })

  it('refuses a class that it does not know', () => {
    const document = { ...inventory.documents[0]!, class: 'possible-decision' }
    expect(
      InventorySchema.safeParse({ ...inventory, documents: [document] }).success
    ).toBe(false)
  })

  it('matches the JSON Schema published in schema/', () => {
    const published: unknown = JSON.parse(
      readFileSync(
        new URL('../schema/inventory.schema.json', import.meta.url),
        'utf8'
      )
    )
    expect(published).toEqual(inventoryJsonSchema())
  })
})
