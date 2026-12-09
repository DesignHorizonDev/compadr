// The next steps of a repository: what a person can do now, computed from its
// drift report. The overview of the console and `compadr next --json` read the
// same list, and each one writes its own text from the kind and the data of a
// step.
//
// The kind of a step is an open string: a reader ignores a kind that it does
// not know, and so does it with a target of an unknown kind. `parseNextSteps`
// keeps the steps that it can read and drops the others.
import { z } from 'zod'

export const NEXT_STEPS_SCHEMA_VERSION = 1

/**
 * The kinds of step that this version knows. Some come from the engine, some
 * from the server that serves the list, and some are reserved for later
 * versions.
 */
export const NEXT_STEP_KINDS = {
  /** The server computes the report of the repository. */
  reportPending: 'report-pending',
  /** The last computation of the report failed. */
  reportFailed: 'report-failed',
  /** The server does not read the repository, for the reason in `data.reason`. */
  repositoryUnserved: 'repository-unserved',
  /**
   * The folder of the records holds no record, and documents of the
   * repository look like they hold decisions, as the inventory finds them.
   */
  candidateDocuments: 'candidate-documents',
  /** The folder of the decision records holds no record. */
  writeFirstDecision: 'write-first-decision',
  /** Decisions are proposed, and none is accepted. */
  acceptDecision: 'accept-decision',
  /** Signals say that decisions no longer match the code. */
  fixBroken: 'fix-broken',
  /**
   * Signals ask for a review, such as cited code that changed after its
   * citation or an anchor that names more than one symbol.
   */
  reviewSignals: 'review-signals',
  /** Proposed decisions wait for acceptance, next to accepted ones. */
  acceptProposed: 'accept-proposed',
  /** Fewer than half of the zones of the code are covered. */
  readCoverage: 'read-coverage',
  /**
   * Reserved: the command line will propose to run `compadr check` in CI
   * once the first record exists. The engine does not compute it.
   */
  addCheckToCi: 'add-check-to-ci',
  /** Reserved: the features of the repository wait for a declaration. */
  declareFeatures: 'declare-features',
} as const

export type KnownNextStepKind =
  (typeof NEXT_STEP_KINDS)[keyof typeof NEXT_STEP_KINDS]

export const NEXT_STEP_METHODS = ['automatic', 'ai'] as const

const kebab = z.string().regex(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/)

export const NextStepTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('repository') }),
  z.object({ kind: z.literal('decision'), number: z.int().min(0).max(9999) }),
  z.object({
    kind: z.literal('zone'),
    path: z.string().describe('Path of the zone, as the report names it'),
  }),
  z.object({
    kind: z.literal('document-section'),
    path: z.string().describe('Path of the document in the repository'),
    section: z.string().nullable().describe('Heading of the section, if any'),
  }),
  z.object({ kind: z.literal('feature'), name: z.string() }),
])

export const NextStepSchema = z.object({
  kind: kebab.describe(
    'Kind of the step. A reader ignores a kind that it does not know'
  ),
  target: NextStepTargetSchema.describe('What the step acts on'),
  method: z
    .enum(NEXT_STEP_METHODS)
    .describe('automatic: Compadr or a person does it without AI'),
  cost: z
    .int()
    .min(0)
    .optional()
    .describe('Highest cost of the step in AI credits, for the method ai'),
  verification: kebab.describe(
    'Condition that closes the step on a later report, such as no-broken-signal'
  ),
  data: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean()]))
    .describe('Values that a reader puts in its text, such as counts'),
})

export const NextStepListSchema = z
  .object({
    schemaVersion: z.literal(NEXT_STEPS_SCHEMA_VERSION),
    repository: z.object({
      name: z.string(),
      ref: z.string(),
      commit: z.string(),
      decisionsDir: z
        .string()
        .describe('Folder where Compadr reads the decision records'),
    }),
    steps: z
      .array(NextStepSchema)
      .describe('Steps of the repository, the first one to take first'),
  })
  .meta({
    title: 'Compadr next steps',
    description:
      'What a person can do now in one repository, computed from its drift report.',
  })

export type NextStepTarget = z.infer<typeof NextStepTargetSchema>
export type NextStep = z.infer<typeof NextStepSchema>
export type NextStepMethod = (typeof NEXT_STEP_METHODS)[number]
export type NextStepList = z.infer<typeof NextStepListSchema>

/**
 * Reads a list of next steps. A step whose shape this version cannot read,
 * such as a target of a later kind, is left out instead of failing the list.
 * Throws when the envelope itself is not a list of steps.
 */
export function parseNextSteps(value: unknown): NextStepList {
  const envelope = NextStepListSchema.extend({
    steps: z.array(z.unknown()),
  }).parse(value)
  const steps: NextStep[] = []
  for (const step of envelope.steps) {
    const parsed = NextStepSchema.safeParse(step)
    if (parsed.success) steps.push(parsed.data)
  }
  return { ...envelope, steps }
}

/** Whether this version knows the kind of a step. */
export function isKnownNextStepKind(kind: string): kind is KnownNextStepKind {
  return (Object.values(NEXT_STEP_KINDS) as string[]).includes(kind)
}

/** JSON Schema of the list of next steps, as published in `schema/`. */
export function nextStepsJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(NextStepListSchema, { target: 'draft-2020-12' })
}
