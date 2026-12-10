// How the messages and the pull requests of the command line name a record.

const pad = (n: number) => String(n).padStart(4, '0')

/**
 * The name of a record in a sentence: `ADR 0012` (`l'ADR 0012` in French)
 * for a numbered record, and the file name without `.md`
 * (`20200924-use-markdown`) for a record named by its date, whose number is
 * a rank that nobody writes.
 */
export function recordName(
  record: { number: number; name?: string },
  french = false
): string {
  if (record.name !== undefined) return record.name
  return french ? `l'ADR ${pad(record.number)}` : `ADR ${pad(record.number)}`
}
