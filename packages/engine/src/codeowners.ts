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

// Whether a file matches a pattern of CODEOWNERS, as GitHub documents the
// patterns:
//
// - A pattern that starts with `/`, or that holds a `/` before its end,
//   starts at the root. Another pattern matches a name at any depth.
// - A pattern that ends with `/` matches every file under a folder.
// - A pattern that names a file or a folder matches the file, and every
//   file under the folder. `*` and `?` match inside a name:
//   `/blocks/loki*` matches the files under `blocks/loki-promtail`.
// - A pattern whose last name is `*` matches the files of one level only:
//   `docs/*` matches `docs/a.md`, and not `docs/guide/a.md`. This is the
//   one case where GitHub differs from a `.gitignore` file.
// - `**` matches any number of folders: `/src/**` matches every file under
//   `src`, and `a/**/b` matches `a/b` and `a/x/y/b`.
export function ownerPatternMatcher(
  pattern: string
): (file: string) => boolean {
  let path = pattern
  const anchored = path.startsWith('/') || path.slice(0, -1).includes('/')
  path = path.replace(/^\//, '')
  const folder = path.endsWith('/')
  if (folder) path = path.slice(0, -1)
  // A last name `*` names the files of one level, not what a folder holds.
  const lastName = path.slice(path.lastIndexOf('/') + 1)
  const namesFolderToo = lastName !== '*' && lastName !== '**'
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
  const under = folder ? '/.*' : namesFolderToo ? '(?:/.*)?' : ''
  const regex = new RegExp(`^${anchored ? '' : '(?:.*/)?'}${source}${under}$`)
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
 * Whether GitHub does not read a pattern: a negated pattern (`!`), a
 * pattern with a character range (`[a-z]`), and a pattern that a `\`
 * escapes to start with `#`. A section header of GitLab (`[Docs]`,
 * `^[Docs]`) is one of them.
 */
function unsupported(pattern: string): boolean {
  return /^!|^\\#|[[\]]/.test(pattern)
}

/**
 * Reads a CODEOWNERS file. The function gives the owners of a file: an
 * empty list when no rule matches it, or when the last rule that matches it
 * names no owner. The lines that GitHub does not read are left out, so the
 * rules before them keep their files.
 */
export function parseCodeowners(text: string): (file: string) => string[] {
  const rules: OwnerRule[] = []
  for (const raw of text.split('\n')) {
    const [pattern, ...owners] = fields(raw.trim())
    if (pattern === undefined || unsupported(pattern)) continue
    rules.push({ matches: ownerPatternMatcher(pattern), owners })
  }
  return file => {
    for (let i = rules.length - 1; i >= 0; i--) {
      if (rules[i]!.matches(file)) return rules[i]!.owners
    }
    return []
  }
}
