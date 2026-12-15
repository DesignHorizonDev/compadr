import {
  DriftReportSchema,
  inventorySummary,
  REPORT_SCHEMA_VERSION,
  type AnchorProposal,
  type DriftReport,
} from '@compadr/format'
import { anchorProposals, anchorSignals, symbolIndex } from './anchors.ts'
import {
  computeFeatures,
  featureProblems,
  findReplacedRules,
  type CodeOfRepository,
} from './features.ts'
import { packageFolders, packageName, ROOT } from './features-from-code.ts'
import { withAudit } from './feature-audit.ts'
import { withPathFiles } from './feature-paths.ts'
import type { DecisionMemory } from './generated.ts'
import { inventoryOf } from './inventory.ts'
import { readCorpus, type Corpus } from './read-corpus.ts'
import { computeFamilies } from './relations.ts'
import { Repository, toTimestamp } from './repository.ts'
import { staleRecords } from './rules.ts'
import { computeSignals } from './signals.ts'
import { SymbolReader, type LocateWasm } from './symbols.ts'
import { computeZones } from './zones.ts'

export interface DriftReportOptions {
  /** Git reference to analyse. */
  ref?: string
  /**
   * Folder of the decision records in the repository. Without it, the
   * compadr.yml at the root and the usual folders give it.
   */
  adrDir?: string
  /** Name shown in the report. Defaults to the last folder of the root of the repository. */
  name?: string
  /** Version of the tool that produces the report. */
  generatorVersion: string
  /** Date of the report. Defaults to now. */
  now?: Date
  /**
   * Where the tree-sitter `.wasm` files are. Defaults to the installed
   * packages; a bundled command line passes its own folder.
   */
  locateWasm?: LocateWasm
}

/**
 * The files and the packages of a repository without a record, from which
 * the engine proposes features. A repository with records needs neither.
 */
async function codeOfRepository(
  repo: Repository,
  corpus: Corpus
): Promise<CodeOfRepository | undefined> {
  if (corpus.decisions.length > 0 || corpus.glossary.features.length > 0) {
    return undefined
  }
  const packages = await Promise.all(
    packageFolders(repo.files).map(async dir => {
      const prefix = dir === ROOT ? '' : `${dir}/`
      const named = ['package.json', 'go.mod']
        .map(file => `${prefix}${file}`)
        .find(file => repo.files.has(file))
      return {
        dir,
        name:
          named === undefined
            ? null
            : packageName(await repo.read(named), named),
      }
    })
  )
  return { files: repo.files, packages }
}

function lastFolder(path: string): string {
  const trimmed = path.replace(/\/+$/, '')
  return trimmed.slice(trimmed.lastIndexOf('/') + 1)
}

/**
 * Reads the repository at `path` and returns its drift report. The report is
 * checked against the published schema before it is returned.
 */
export async function createDriftReport(
  path: string,
  options: DriftReportOptions
): Promise<DriftReport> {
  const repo = await Repository.open(path, options.ref ?? 'HEAD')
  const corpus = await readCorpus(repo, options.adrDir)
  const now = options.now ?? new Date()
  // The grammars load only when a reference names a symbol or cites lines.
  const index = corpus.references.some(
    reference =>
      reference.kind === 'path' &&
      (reference.anchor !== null || reference.lines !== null)
  )
    ? symbolIndex(repo, await SymbolReader.load(options.locateWasm))
    : null
  const [signals, anchors, proposals] = await Promise.all([
    computeSignals(repo, corpus),
    index ? anchorSignals(repo, corpus, index) : [],
    index
      ? anchorProposals(repo, corpus, index)
      : new Map<string, AnchorProposal>(),
  ])
  const report: DriftReport = {
    schemaVersion: REPORT_SCHEMA_VERSION,
    generator: { name: 'compadr', version: options.generatorVersion },
    repository: {
      name: options.name ?? lastFolder(repo.path),
      ref: repo.ref,
      commit: repo.commit,
      adrDir: corpus.adrDir,
    },
    generatedAt: toTimestamp(Math.floor(now.getTime() / 1000)),
    decisions: corpus.decisions,
    references: corpus.references.map(reference =>
      reference.kind === 'path'
        ? { ...reference, proposal: proposals.get(reference.id) ?? null }
        : reference
    ),
    citations: corpus.citations,
    signals: [...signals, ...anchors],
    families: computeFamilies(corpus.decisions),
    features: await withAudit(
      withPathFiles(
        computeFeatures(
          corpus,
          path => repo.files.has(path),
          await codeOfRepository(repo, corpus)
        ),
        corpus,
        repo.files
      ),
      repo,
      corpus.adrDir,
      now
    ),
    featureProblems: featureProblems(corpus),
    replacedRules: findReplacedRules(corpus),
    rulePolicy: corpus.config.rulePolicy,
    configProblems: corpus.config.problems,
    assist: corpus.config.assist,
    decisionsFolder: corpus.decisionsFolder,
  }
  report.features = report.features?.map(feature =>
    feature.rules === undefined
      ? feature
      : {
          ...feature,
          staleRecords: staleRecords(
            report,
            feature.main,
            feature.rules,
            corpus.records
          ),
        }
  )
  report.zones = computeZones(report, repo.files)
  // Without a record, the documents of the repository may hold its
  // decisions: the report says how many, and `compadr inventory` lists them.
  if (corpus.decisions.length === 0) {
    report.inventory = inventorySummary(
      await inventoryOf(repo, {
        adrDir: corpus.adrDir,
        name: report.repository.name,
        generatorVersion: options.generatorVersion,
        now: options.now,
      })
    )
  }
  return DriftReportSchema.parse(report)
}

/**
 * What a correction of the status of a record reads in a report: the
 * repository, the decisions and their citations in the code.
 */
export type DecisionRecords = Pick<
  DriftReport,
  'repository' | 'decisions' | 'citations'
>

const DecisionRecordsSchema = DriftReportSchema.pick({
  repository: true,
  decisions: true,
  citations: true,
})

/**
 * Reads the decision records of the repository at `path` and their
 * citations, without computing the signals. The values are those of the
 * drift report of the same commit, for a fraction of its git commands.
 */
export async function readDecisionRecords(
  path: string,
  options: Pick<DriftReportOptions, 'ref' | 'adrDir' | 'name'> = {}
): Promise<DecisionRecords> {
  const repo = await Repository.open(path, options.ref ?? 'HEAD')
  const corpus = await readCorpus(repo, options.adrDir)
  return DecisionRecordsSchema.parse({
    repository: {
      name: options.name ?? lastFolder(repo.path),
      ref: repo.ref,
      commit: repo.commit,
      adrDir: corpus.adrDir,
    },
    decisions: corpus.decisions,
    citations: corpus.citations,
  })
}

const DecisionMemorySchema = DriftReportSchema.pick({
  repository: true,
  decisions: true,
  features: true,
  zones: true,
  assist: true,
})

/**
 * Reads the memory of the decisions of the repository at `path`: what the
 * memory card and a draft request read in a drift report. The values are
 * those of the drift report of the same commit. The engine reads the records
 * and their links, and computes neither the signals, nor the anchors, nor
 * the audit of the features, nor the inventory of the documents: the zones
 * come without the weights that the signals give to their decisions, and
 * the features are the declared ones.
 */
export async function readDecisionMemory(
  path: string,
  options: Pick<DriftReportOptions, 'ref' | 'adrDir' | 'name'> = {}
): Promise<DecisionMemory> {
  const repo = await Repository.open(path, options.ref ?? 'HEAD')
  const corpus = await readCorpus(repo, options.adrDir)
  const repository = {
    name: options.name ?? lastFolder(repo.path),
    ref: repo.ref,
    commit: repo.commit,
    adrDir: corpus.adrDir,
  }
  const read = DecisionMemorySchema.parse({
    repository,
    decisions: corpus.decisions,
    // The features proposed from the code or from the citations stay out:
    // the memory card names the declared ones only.
    features: computeFeatures(corpus, file => repo.files.has(file)).filter(
      feature => feature.source === 'declared'
    ),
    zones: computeZones(
      {
        repository,
        decisions: corpus.decisions,
        references: corpus.references,
        citations: corpus.citations,
        signals: [],
      },
      repo.files
    ),
    assist: corpus.config.assist,
  })
  return {
    repository: read.repository,
    decisions: read.decisions,
    features: (read.features ?? []).map(
      ({ source, label, main, decisions }) => ({
        source,
        label,
        main,
        decisions,
      })
    ),
    zones: (read.zones ?? []).map(
      ({ path: zone, own, linkedFiles, coverage, decisions }) => ({
        path: zone,
        own,
        linkedFiles,
        coverage,
        decisions: decisions.map(({ number }) => ({ number })),
      })
    ),
    assist: read.assist,
  }
}
