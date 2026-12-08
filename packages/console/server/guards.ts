// The checks that every request of the console passes: the headers of the
// answer, the host, the site that sends the request, and the token of a
// console open to the network.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { isIP } from 'node:net'

/**
 * The headers of every answer. The console reads its reports from the same
 * origin only, and the fonts and the logo are files of the build. The
 * styles come from the stylesheet of the build: React sets the `style`
 * properties of its elements through the CSSOM, which the policy allows.
 * `formTargets` names the other addresses where a form of the pages posts,
 * such as GitHub for the manifest of an app.
 */
export function securityHeaders(
  formTargets: readonly string[] = []
): Record<string, string> {
  const forms = ["'self'", ...formTargets.map(url => new URL(url).origin)]
  return {
    'content-security-policy': `default-src 'self'; img-src 'self' data:; style-src 'self'; object-src 'none'; base-uri 'none'; form-action ${forms.join(' ')}; frame-ancestors 'none'`,
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'permissions-policy':
      'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    'cross-origin-opener-policy': 'same-origin',
    'cross-origin-embedder-policy': 'require-corp',
    'cross-origin-resource-policy': 'same-origin',
  }
}

export const SECURITY_HEADERS = securityHeaders()

/**
 * Whether the server answers a request with this `Host` header. The server
 * refuses every domain name other than localhost and the address it listens
 * on: a page of another site could otherwise point such a name at the server
 * (DNS rebinding) and read the decisions of the repositories.
 */
export function allowedHost(host: string | undefined, listen: string): boolean {
  if (host === undefined) return false
  let name: string
  try {
    name = new URL(`http://${host}`).hostname
  } catch {
    return false
  }
  const bare = name.replace(/^\[(.*)\]$/, '$1').toLowerCase()
  return (
    isIP(bare) !== 0 ||
    bare === 'localhost' ||
    bare.endsWith('.localhost') ||
    bare === listen.replace(/^\[(.*)\]$/, '$1').toLowerCase()
  )
}

/**
 * Whether a request that writes comes from a page of the console. A page of
 * another site can send a POST to a local server: it cannot set the JSON
 * type without a preflight that the server never answers, and the browser
 * names its origin.
 */
export function sameOrigin(request: IncomingMessage): boolean {
  const type = request.headers['content-type'] ?? ''
  if (!/^application\/json\s*(?:;|$)/i.test(type)) return false
  const site = request.headers['sec-fetch-site']
  if (site !== undefined && site !== 'same-origin') return false
  const origin = request.headers.origin
  if (origin === undefined) return false
  try {
    return new URL(origin).host === request.headers.host
  } catch {
    return false
  }
}

/**
 * Whether a request of the API may come from a page of the console. A page
 * of another site can still make the browser send a GET, such as the source
 * of an image, and each one makes the console read git: the browser names
 * the site of such a request, and the server refuses it. A request without
 * these headers comes from a program, which the Host check already limits.
 */
export function fromThisSite(request: IncomingMessage): boolean {
  const site = request.headers['sec-fetch-site']
  if (site === 'cross-site' || site === 'same-site') return false
  const origin = request.headers.origin
  if (origin === undefined) return true
  try {
    return new URL(origin).host === request.headers.host
  } catch {
    return false
  }
}

/**
 * Name of the cookie that carries the token of a console open to the
 * network. A cookie is shared by every port of a host: the name holds the
 * port, so that two consoles of one machine keep their own token.
 */
export function tokenCookie(port: number | undefined): string {
  return `compadr-console-token-${port ?? 0}`
}

function sameSecret(given: string, token: string): boolean {
  const a = Buffer.from(given)
  const b = Buffer.from(token)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Requires the token of the console on every request. The address that the
 * console prints holds it once (`?token=`): the server then keeps it in a
 * cookie that only this site sends, and leads to the same page without it.
 */
export function withToken(
  token: string,
  handle: (request: IncomingMessage, response: ServerResponse) => void
): (request: IncomingMessage, response: ServerResponse) => void {
  return (request, response) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      response.setHeader(name, value)
    }
    const name = tokenCookie(request.socket.localPort)
    const url = new URL(request.url ?? '/', 'http://localhost')
    const given = url.searchParams.get('token')
    if (given !== null && sameSecret(given, token)) {
      url.searchParams.delete('token')
      response.statusCode = 303
      response.setHeader(
        'set-cookie',
        `${name}=${token}; HttpOnly; SameSite=Strict; Path=/`
      )
      response.setHeader('location', `${url.pathname}${url.search}`)
      response.end()
      return
    }
    // Any cookie of that name may hold the token.
    const held = (request.headers.cookie ?? '')
      .split(';')
      .map(part => part.trim())
      .filter(part => part.startsWith(`${name}=`))
      .some(part => sameSecret(part.slice(name.length + 1), token))
    if (!held) {
      response.statusCode = 401
      response.setHeader('content-type', 'text/plain; charset=utf-8')
      response.end(
        'Open the address that compadr-console printed: it holds the token of the console'
      )
      return
    }
    handle(request, response)
  }
}
