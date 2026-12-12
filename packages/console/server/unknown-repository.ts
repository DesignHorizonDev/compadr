/** The problem that names a repository identifier that the server lacks. */
export function unknownRepository(id: string): string {
  return `${id}: no repository with this identifier`
}
