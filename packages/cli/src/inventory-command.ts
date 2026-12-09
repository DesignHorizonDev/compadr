// `compadr inventory`: the documents of a repository outside its decision
// records, by class, with their citations in the code, as text.
import type {
  BrokenCitation,
  DocumentClass,
  Inventory,
  InventoryDocument,
} from '@compadr/format'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

const HEADINGS: Record<DocumentClass, string> = {
  'probable-decision': 'Probable decisions',
  draft: 'Drafts',
  guide: 'Guides',
  'working-rules': 'Working rules',
}

/** The classes listed one document per line without --all. */
const LISTED: readonly DocumentClass[] = ['probable-decision', 'draft']

/** Most sections named on the line of a document. */
const SHOWN_SECTIONS = 4

/** The notes of a document after its path: status, marks, citations. */
function documentLine(document: InventoryDocument): string {
  const notes: string[] = []
  if (document.status !== null) notes.push(`status: ${document.status}`)
  if (document.marks.includes('no-status')) notes.push('no status')
  if (document.marks.includes('superseded')) notes.push('superseded')
  if (document.copyOf !== null) notes.push(`copy of ${document.copyOf}`)
  const { count, files, sections, zones } = document.citations
  if (count > 0) {
    const shown = sections.slice(0, SHOWN_SECTIONS).map(s => `§${s.section}`)
    const more = sections.length - shown.length
    notes.push(
      `cited ${count} ${count === 1 ? 'time' : 'times'} in ${plural(files, 'code file')}` +
        (zones.length > 0 ? ` (${zones.join(', ')})` : '') +
        (shown.length > 0
          ? `, sections ${shown.join(' ')}${more > 0 ? ` +${more}` : ''}`
          : '')
    )
  }
  if (document.excludedFromAssist) notes.push('excluded from assist')
  return `  ${document.path}${notes.length > 0 ? `  (${notes.join('; ')})` : ''}`
}

function brokenLine(citation: BrokenCitation): string {
  const reason =
    citation.reason === 'missing-document'
      ? 'no file of the repository has this path'
      : `${citation.document ?? 'the document'} has no heading with this number`
  return `  ${citation.file}:${citation.line}  ${citation.cited}: ${reason}`
}

/**
 * Lines of the answer: a summary, the probable decisions and the drafts one
 * per line, the other classes as counts unless `all` lists them, then the
 * broken citations.
 */
export function formatInventory(
  inventory: Inventory,
  options: { all?: boolean } = {}
): string[] {
  const { name, commit, decisionsDir } = inventory.repository
  const byClass = (documentClass: DocumentClass) =>
    inventory.documents.filter(d => d.class === documentClass)
  const lines = [
    `Documents of ${name} outside ${decisionsDir} (commit ${commit.slice(0, 8)}): ${inventory.documents.length}, and ${plural(inventory.releaseNotes, 'release note')} counted apart.`,
  ]
  for (const documentClass of Object.keys(HEADINGS) as DocumentClass[]) {
    const documents = byClass(documentClass)
    if (documents.length === 0) continue
    lines.push('', `${HEADINGS[documentClass]} (${documents.length})`)
    if (options.all || LISTED.includes(documentClass)) {
      lines.push(...documents.map(documentLine))
    } else {
      lines.push('  compadr inventory --all lists them.')
    }
  }
  if (inventory.brokenCitations.length > 0) {
    lines.push(
      '',
      `Broken citations (${inventory.brokenCitations.length})`,
      ...inventory.brokenCitations.map(brokenLine)
    )
  }
  if (byClass('probable-decision').length + byClass('draft').length === 0) {
    lines.push(
      '',
      'No document looks like it holds decisions. To write a first record, run compadr init.'
    )
  }
  return lines
}
