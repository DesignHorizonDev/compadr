// The search of fixed texts in a commit. `git grep -F` with one `-e` per
// text looks ahead in each file for the next match of each text apart. In a
// large file where some texts match many lines and other texts match none,
// each matching line makes git read the rest of the file once per absent
// text: the time grows with the number of texts times the number of
// matching lines. Parentheses around the same patterns make git read each
// line once per text, whatever the lines that match. The patterns stay
// fixed texts, so the rows are the same.
//
// `runGit` adds `--no-color` to each search, which removes a second cost of
// the older versions of git on the lines that hold a text many times.
//
// One extended expression that joins the escaped texts is faster with the
// regular expressions of glibc, and many times slower with those of macOS
// once it holds hundreds of texts: the engine does not use it.
import { forEachGitLine } from './git.ts'

/**
 * The most bytes of the patterns of one command. Windows limits a command
 * line to 32 767 characters; Linux and macOS accept far more.
 */
export const MAX_PATTERN_BYTES = process.platform === 'win32' ? 20_000 : 200_000

/** The bytes that one pattern adds to a command line besides its text. */
const PATTERN_OVERHEAD = 8

/** The searches of one call that run at the same time. */
const CONCURRENT_SEARCHES = 4

/**
 * `texts` without duplicates, in groups that each fit one command. A text
 * larger than the limit gets a group of its own.
 */
export function textGroups(
  texts: readonly string[],
  maxBytes = MAX_PATTERN_BYTES
): string[][] {
  const groups: string[][] = []
  let current: string[] = []
  let bytes = 0
  for (const text of new Set(texts)) {
    const size = Buffer.byteLength(text) + PATTERN_OVERHEAD
    if (current.length > 0 && bytes + size > maxBytes) {
      groups.push(current)
      current = []
      bytes = 0
    }
    current.push(text)
    bytes += size
  }
  if (current.length > 0) groups.push(current)
  return groups
}

/**
 * Hands to `onRow` each line of `commit` that holds one of `texts`, as
 * `git grep -n -z -I` writes it: `<commit>:<file>\0<line>\0<content>`.
 * `pathspec` limits the files. With a single group of texts, the rows are
 * those of `git grep -F` with one `-e` per text, in the same order. With
 * several groups, a line that holds texts of two groups comes twice, and
 * the rows of the searches mix: the caller reads them by file and by line.
 */
export async function forEachLineWithText(
  repoPath: string,
  commit: string,
  texts: readonly string[],
  pathspec: readonly string[],
  onRow: (row: string) => void
): Promise<void> {
  const groups = textGroups(texts)
  let next = 0
  const worker = async () => {
    while (next < groups.length) {
      const group = groups[next++]!
      await forEachGitLine(
        repoPath,
        'grep',
        [
          '-n',
          '-z',
          '-I',
          '-F',
          '(',
          ...group.flatMap(text => ['-e', text]),
          ')',
          commit,
          '--',
          ...pathspec,
        ],
        onRow,
        // git grep exits with 1 when nothing matches.
        { okExitCodes: [1] }
      )
    }
  }
  await Promise.all(Array.from({ length: CONCURRENT_SEARCHES }, worker))
}
