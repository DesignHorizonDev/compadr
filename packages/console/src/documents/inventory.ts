// The inventory of the documents of a report, as the console server serves
// it:
//
// - `GET /api/inventory/:id` gives the inventory of the repository of report
//   `:id`, at the commit of the report, as
//   `@compadr/format/inventory.schema.json` describes it.
// - It answers 404 for an unknown report, and for a report whose server
//   computes no inventory, such as a folder of reports without repository.
import { InventorySchema, type Inventory } from '@compadr/format'

export const INVENTORY_API = '/api/inventory'

/** The address of the inventory of a report. */
export function inventoryUrl(reportId: string): string {
  return `${INVENTORY_API}/${encodeURIComponent(reportId)}`
}

/** Reads the inventory of a report, or null when the server has none. */
export async function fetchInventory(
  reportId: string,
  fetch: typeof globalThis.fetch = globalThis.fetch.bind(globalThis)
): Promise<Inventory | null> {
  const response = await fetch(inventoryUrl(reportId))
  if (response.status === 404) return null
  if (!response.ok) {
    throw new Error(`The inventory cannot be read (${response.status})`)
  }
  const parsed = InventorySchema.safeParse(await response.json())
  if (!parsed.success) {
    throw new Error('The inventory does not follow its schema')
  }
  return parsed.data
}
