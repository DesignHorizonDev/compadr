// The inventory of the documents of a repository: the Markdown, reStructuredText
// and AsciiDoc files outside the folder of the decision records, each one in a
// class. The inventory lets a person find the decisions that a repository
// writes in other documents, such as design notes, before any record exists.
// The engine computes it without AI, and `compadr inventory --json` prints it.
import { z } from 'zod'

export const INVENTORY_SCHEMA_VERSION = 1

/**
 * The classes of a document, in the order in which the engine tries them.
 * - `working-rules`: how people work on the repository, such as
 *   CONTRIBUTING or the instructions of a coding agent.
 * - `guide`: how to use or run the project, and every document that no
 *   other class takes.
 * - `draft`: a design document that is not decided yet.
 * - `probable-decision`: a document that looks like it records decisions.
 */
export const DOCUMENT_CLASSES = [
  'probable-decision',
  'draft',
  'guide',
  'working-rules',
] as const

export type DocumentClass = (typeof DOCUMENT_CLASSES)[number]

/**
 * What the engine notes on a document besides its class.
 * - `copy`: the same text as another document of the inventory.
 * - `superseded`: its status says that it was replaced, deprecated or
 *   rejected.
 * - `no-status`: it looks like a decision but writes no status in its head.
 */
export const DOCUMENT_MARKS = ['copy', 'superseded', 'no-status'] as const

export type DocumentMark = (typeof DOCUMENT_MARKS)[number]

/**
 * Lines at the head of a document where a status line counts. A status line
 * further down the text is not read.
 */
export const STATUS_HEAD_LINES = 30

export const InventoryDocumentSchema = z.object({
  path: z.string().describe('Path of the document in the repository'),
  title: z
    .string()
    .nullable()
    .describe('First level-one heading of the document, if any'),
  class: z.enum(DOCUMENT_CLASSES),
  marks: z.array(z.enum(DOCUMENT_MARKS)),
  status: z
    .string()
    .nullable()
    .describe(
      'First sentence of the status written in the head of the document, as written'
    ),
  shortNames: z
    .array(z.string())
    .describe(
      'Names by which other files may cite the document, taken from its title, such as "RFC 12" or "Appendix H"'
    ),
  rules: z
    .array(z.string())
    .describe('Named rules that the document defines, such as R6a'),
  copyOf: z
    .string()
    .nullable()
    .describe('Path of the document that holds the same text, for a copy'),
  lines: z.int().min(0),
  bytes: z.int().min(0),
  excludedFromAssist: z
    .boolean()
    .describe('Whether assist.exclude of compadr.yml names the document'),
})

export const InventorySchema = z
  .object({
    schemaVersion: z.literal(INVENTORY_SCHEMA_VERSION),
    generator: z.object({ name: z.string(), version: z.string() }),
    repository: z.object({
      name: z.string(),
      ref: z.string(),
      commit: z.string(),
      decisionsDir: z
        .string()
        .describe('Folder of the decision records, left out of the inventory'),
    }),
    generatedAt: z.string(),
    documents: z
      .array(InventoryDocumentSchema)
      .describe('Documents of the repository, by class and then by path'),
    releaseNotes: z
      .int()
      .min(0)
      .describe(
        'Number of release notes and changelog fragments, counted and not listed'
      ),
  })
  .meta({
    title: 'Compadr inventory',
    description:
      'The documents of a repository outside its decision records, each one in a class.',
  })

export type InventoryDocument = z.infer<typeof InventoryDocumentSchema>
export type Inventory = z.infer<typeof InventorySchema>

/** JSON Schema of the inventory, as published in `schema/`. */
export function inventoryJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(InventorySchema, { target: 'draft-2020-12' })
}
