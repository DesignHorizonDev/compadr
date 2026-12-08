import { createHash } from 'node:crypto'
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  driftReportJsonSchema,
  DriftReportSchema,
  REPORT_SCHEMA_VERSION,
  type DriftReport,
} from '@compadr/format'
import { createDriftReport, runGit, type LocateWasm } from '@compadr/engine'

export interface ReportOptions {
  /** Path of the repository. */
  repository: string
  /** Git reference to analyse. */
  ref: string
  adrDir?: string
  generatorVersion: string
  locateWasm?: LocateWasm
  /**
   * Folder that keeps the reports on disk, one file per commit, so that a
   * new server answers at once on a commit already analysed. Without it, the
   * reports stay in memory.
   */
  cacheDir?: string
}

/** Reports kept on disk for each reference of a repository. */
export const KEPT_REPORTS = 5

// A temporary file older than this belongs to a server that stopped.
const HOUR = 60 * 60 * 1000
// A report that no reference lists stays this long: another server may have
// written it while this one wrote the list of the references.
const UNLISTED = 10 * 60 * 1000
// The files of another key (another version of Compadr or another ADR
// folder) stay a day, while a server of that version may still run.
const DAY = 24 * HOUR
// The references of a folder are checked against the repository once a
// minute at most: a page of 30 branches writes 30 reports at once.
const CHECK_EVERY = 60 * 1000

const hash = (value: string) =>
  createHash('sha256').update(value).digest('hex').slice(0, 16)

const SCHEMA_DIGEST = hash(JSON.stringify(driftReportJsonSchema()))

// The commits of the reports kept for each reference, most recent first.
type ReferenceList = Record<string, string[]>

/** The commits of a reference with `commit` first, KEPT_REPORTS at most. */
const listed = (commits: string[] | undefined, commit: string) =>
  [commit, ...(commits ?? []).filter(other => other !== commit)].slice(
    0,
    KEPT_REPORTS
  )

// The lock of the list: 100 attempts 20 ms apart, and a lock older than
// 30 seconds belongs to a server that stopped.
const LOCK_ATTEMPTS = 100
const LOCK_WAIT = 20
const STALE_LOCK = 30 * 1000

// The time of the last check of the references, by folder.
const checked = new Map<string, number>()

/**
 * The reports of one repository on disk. A file name depends on the commit,
 * the ADR folder, the generator version and the schema version: a new
 * version of Compadr never reads a report of an older one. A file that cannot
 * be read or does not match the schema counts as missing.
 *
 * A list next to the reports, `<key>.refs`, keeps the commits of the last
 * reports of each reference. The reports of the branches under review thus
 * never push out the reports of the reference that the server follows, and
 * the reports of a branch that no longer exists go.
 */
class DiskReports {
  readonly #folder: string
  readonly #key: string

  constructor(options: ReportOptions & { cacheDir: string }) {
    let repository = options.repository
    try {
      repository = realpathSync(repository)
    } catch {
      // The commit check reports a missing repository.
    }
    this.#folder = join(options.cacheDir, hash(repository))
    this.#key = hash(
      [
        options.adrDir ?? '',
        options.generatorVersion,
        REPORT_SCHEMA_VERSION,
        // A new optional field leaves the version as it is: the schema
        // itself tells apart a report written before the field.
        SCHEMA_DIGEST,
      ].join('\n')
    )
  }

  #file(commit: string): string {
    return join(this.#folder, `${commit}-${this.#key}.json`)
  }

  get #list(): string {
    return join(this.#folder, `${this.#key}.refs`)
  }

  read(commit: string): DriftReport | null {
    try {
      const report = DriftReportSchema.parse(
        JSON.parse(readFileSync(this.#file(commit), 'utf8'))
      )
      return report.repository.commit === commit ? report : null
    } catch {
      return null
    }
  }

  #references(): ReferenceList {
    try {
      const list: unknown = JSON.parse(readFileSync(this.#list, 'utf8'))
      if (typeof list !== 'object' || list === null) return {}
      return Object.fromEntries(
        Object.entries(list).filter(
          (entry): entry is [string, string[]] =>
            Array.isArray(entry[1]) &&
            entry[1].every(commit => typeof commit === 'string')
        )
      )
    } catch {
      return {}
    }
  }

  // A server that stops halfway leaves a temporary file, never a broken
  // file.
  #replace(file: string, content: string): void {
    const partial = `${file}.${process.pid}.tmp`
    writeFileSync(partial, content)
    renameSync(partial, file)
  }

  /**
   * Changes the list of the references under a lock: two servers or two
   * threads that write reports of the same repository do not overwrite
   * each other's entries. Returns the list written, or null when the lock
   * stays taken (the list then waits for the next report).
   */
  async #withList(
    change: (references: ReferenceList) => void
  ): Promise<ReferenceList | null> {
    mkdirSync(this.#folder, { recursive: true })
    const lock = `${this.#list}.lock`
    let held = false
    for (let attempt = 0; attempt < LOCK_ATTEMPTS && !held; attempt++) {
      try {
        writeFileSync(lock, String(process.pid), { flag: 'wx' })
        held = true
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        // A lock left by a server that stopped while it held it.
        try {
          if (Date.now() - statSync(lock).mtimeMs > STALE_LOCK) {
            rmSync(lock, { force: true })
            continue
          }
        } catch {
          continue
        }
        await sleep(LOCK_WAIT)
      }
    }
    if (!held) return null
    try {
      const references = this.#references()
      change(references)
      this.#replace(this.#list, JSON.stringify(references))
      return references
    } finally {
      rmSync(lock, { force: true })
    }
  }

  /**
   * Lists a report that a reference read from the disk: the report may
   * have been written for another reference, and must stay while this one
   * uses it.
   */
  async remember(commit: string, ref: string): Promise<void> {
    try {
      await this.#withList(references => {
        references[ref] = listed(references[ref], commit)
      })
    } catch {
      // The disk only saves time: the report is computed again if it goes.
    }
  }

  /**
   * Writes the report of a reference, then keeps the last reports of each
   * reference only. `exists` tells whether a reference is still in the
   * repository: the reports of a reference that no longer exists go.
   */
  async write(
    report: DriftReport,
    ref: string,
    exists: (ref: string) => Promise<boolean>
  ): Promise<void> {
    try {
      mkdirSync(this.#folder, { recursive: true })
      const commit = report.repository.commit
      this.#replace(this.#file(commit), JSON.stringify(report))
      // The references that the repository no longer has, checked before
      // the lock: the lock is held only while the list changes.
      const gone = new Set<string>()
      const now = Date.now()
      if (now - (checked.get(this.#folder) ?? 0) >= CHECK_EVERY) {
        checked.set(this.#folder, now)
        for (const other of Object.keys(this.#references())) {
          if (other !== ref && !(await exists(other))) gone.add(other)
        }
      }
      const references = await this.#withList(list => {
        list[ref] = listed(list[ref], commit)
        for (const other of gone) delete list[other]
      })
      if (references !== null) {
        this.#prune(new Set(Object.values(references).flat()))
      }
    } catch {
      // The disk only saves time: a server that cannot write keeps serving.
    }
  }

  #prune(listed: Set<string>): void {
    const now = Date.now()
    const suffix = `-${this.#key}.json`
    for (const name of readdirSync(this.#folder)) {
      const path = join(this.#folder, name)
      const age = now - statSync(path).mtimeMs
      const old =
        // A temporary file left by a server that stopped halfway.
        name.endsWith('.tmp')
          ? age > HOUR
          : name.endsWith(suffix)
            ? !listed.has(name.slice(0, -suffix.length)) && age > UNLISTED
            : // A report or a list of another key.
              (name.endsWith('.json') || name.endsWith('.refs')) &&
              name !== `${this.#key}.refs` &&
              age > DAY
      if (old) rmSync(path, { force: true })
    }
  }
}

/**
 * The drift report of the reference, computed once per commit. Each call
 * reads the commit of the reference, which takes a few milliseconds, and
 * computes the report again only when the commit changed. With a cache
 * folder, a report already on disk replaces the computation.
 */
export class ReportCache {
  readonly #options: ReportOptions
  readonly #disk: DiskReports | null
  #current: { commit: string; report: Promise<DriftReport> } | null = null

  constructor(options: ReportOptions) {
    this.#options = options
    this.#disk =
      options.cacheDir === undefined
        ? null
        : new DiskReports({ ...options, cacheDir: options.cacheDir })
  }

  async commit(): Promise<string> {
    const { repository, ref } = this.#options
    return (
      await runGit(repository, 'rev-parse', [
        '--verify',
        '--end-of-options',
        `${ref}^{commit}`,
      ])
    ).trim()
  }

  async get(): Promise<DriftReport> {
    const commit = await this.commit()
    if (this.#current?.commit !== commit) {
      const report = this.#compute(commit).then(report => ({
        ...report,
        // The report names the reference the server follows, not its commit.
        repository: { ...report.repository, ref: this.#options.ref },
      }))
      this.#current = { commit, report }
      // A failed computation is not kept: the next call tries again.
      report.catch(() => {
        if (this.#current?.report === report) this.#current = null
      })
    }
    return this.#current.report
  }

  async #compute(commit: string): Promise<DriftReport> {
    const saved = this.#disk?.read(commit)
    if (saved) {
      await this.#disk?.remember(commit, this.#options.ref)
      return saved
    }
    const { repository, adrDir, generatorVersion, locateWasm } = this.#options
    const report = await createDriftReport(repository, {
      ref: commit,
      adrDir,
      generatorVersion,
      locateWasm,
    })
    await this.#disk?.write(report, this.#options.ref, ref => this.#exists(ref))
    return report
  }

  async #exists(ref: string): Promise<boolean> {
    try {
      const commit = await runGit(
        this.#options.repository,
        'rev-parse',
        ['--verify', '--quiet', '--end-of-options', `${ref}^{commit}`],
        { okExitCodes: [1] }
      )
      return commit.trim() !== ''
    } catch {
      // A repository that cannot be read keeps its reports.
      return true
    }
  }

  /** Reads a file of the repository at a commit. */
  async read(commit: string, path: string): Promise<string> {
    return runGit(this.#options.repository, 'show', [`${commit}:${path}`])
  }
}
