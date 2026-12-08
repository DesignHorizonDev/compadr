// The built pages of the console. Every path without an extension is a page
// of the application.
import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, normalize, sep } from 'node:path'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json',
}

/**
 * The file of `pages` that a path names, or null when the path leaves the
 * folder. Every path without an extension is a page of the application.
 */
export function pageFile(pages: string, path: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(path)
  } catch {
    return null
  }
  if (decoded.includes('\0')) return null
  if (extname(decoded) === '') return join(pages, 'index.html')
  const file = normalize(join(pages, decoded))
  return file.startsWith(pages.endsWith(sep) ? pages : `${pages}${sep}`)
    ? file
    : null
}

export async function servePage(
  pages: string,
  request: IncomingMessage,
  response: ServerResponse
): Promise<void> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    response.statusCode = 405
    response.setHeader('allow', 'GET, HEAD')
    response.end()
    return
  }
  const path = new URL(request.url ?? '/', 'http://localhost').pathname
  const file = pageFile(pages, path)
  let body: Buffer
  try {
    if (file === null) throw new Error('outside the pages')
    body = await readFile(file)
  } catch {
    response.statusCode = 404
    response.setHeader('content-type', 'text/plain; charset=utf-8')
    response.end('Not found')
    return
  }
  response.statusCode = 200
  response.setHeader(
    'content-type',
    TYPES[extname(file)] ?? 'application/octet-stream'
  )
  // Vite names each asset after its content: it never changes.
  if (path.startsWith('/assets/')) {
    response.setHeader('cache-control', 'public, max-age=31536000, immutable')
  }
  response.end(request.method === 'HEAD' ? undefined : body)
}
