// The owners that a CODEOWNERS file gives to the files of a repository. The
// engine reads the file as the code hosts do: each rule is a pattern and its
// owners, and the last rule that matches a file gives its owners.

/** Where a CODEOWNERS file can be, in the order in which the hosts look. */
export const CODEOWNERS_FILES = [
  '.github/CODEOWNERS',
  'CODEOWNERS',
  'docs/CODEOWNERS',
  '.gitlab/CODEOWNERS',
]

/** The CODEOWNERS file of the repository, or null. */
export function codeownersFile(files: ReadonlySet<string>): string | null {
  return CODEOWNERS_FILES.find(file => files.has(file)) ?? null
}

interface OwnerRule {
  matches: (file: string) => boolean
  owners: string[]
}

/**
 * Whether a file matches a pattern of CODEOWNERS. A pattern that starts with
 * `/`, or that holds a `/` before its end, starts at the root. Another
 * pattern matches a name at any depth. A pattern that ends with `/` matches
 * the files of a folder, and a pattern that names a folder matches its files
 * too. `*` matches inside a name and `**` matches any number of folders.
 */
export function ownerPatternMatcher(
  pattern: string
): (file: string) => boolean {
  let path = pattern
  const anchored = path.startsWith('/') || path.slice(0, -1).includes('/')
  path = path.replace(/^\//, '')
  const folder = path.endsWith('/')
  if (folder) path = path.slice(0, -1)
  let source = ''
  for (let i = 0; i < path.length; i++) {
    const char = path[i]!
    if (char === '*' && path[i + 1] === '*') {
      const slashAfter = path[i + 2] === '/'
      source += slashAfter ? '(?:[^/]+/)*' : '.*'
      i += slashAfter ? 2 : 1
    } else if (char === '*') {
      source += '[^/]*'
    } else if (char === '?') {
      source += '[^/]'
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    }
  }
  const regex = new RegExp(
    `^${anchored ? '' : '(?:.*/)?'}${source}${folder ? '/.*' : '(?:/.*)?'}$`
  )
  return file => regex.test(file)
}

/** The pattern and the owners of a line, split on the spaces that no `\` escapes. */
function fields(line: string): string[] {
  const found: string[] = []
  let current = ''
  for (let i = 0; i < line.length; i++) {
    const char = line[i]!
    if (char === '\\' && line[i + 1] === ' ') {
      current += ' '
      i++
    } else if (char === ' ' || char === '\t') {
      if (current !== '') found.push(current)
      current = ''
    } else if (char === '#' && current === '') {
      break // The rest of the line is a comment.
    } else {
      current += char
    }
  }
  if (current !== '') found.push(current)
  return found
}

/**
 * Reads a CODEOWNERS file. The function gives the owners of a file: an
 * empty list when no rule matches it, or when the last rule that matches it
 * names no owner. A section header of GitLab (`[Docs]`) and a negated
 * pattern (`!`), which GitHub does not read, are left out.
 */
export function parseCodeowners(text: string): (file: string) => string[] {
  const rules: OwnerRule[] = []
  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (line === '' || /^[#![]|^\^\[/.test(line)) continue
    const [pattern, ...owners] = fields(line)
    if (pattern === undefined) continue
    rules.push({ matches: ownerPatternMatcher(pattern), owners })
  }
  return file => {
    for (let i = rules.length - 1; i >= 0; i--) {
      if (rules[i]!.matches(file)) return rules[i]!.owners
    }
    return []
  }
}
