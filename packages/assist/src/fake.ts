// A client that answers without any service or model, for the tests and for
// trying the commands. Its suggestions are built from the request alone and
// always pass the guard, unless a test gives its own answer.
import { assistInputHash, parseUnifiedDiff } from '@compadr/engine'
import {
  ASSIST_SCHEMA_VERSION,
  EXTRACT_HEAD_ANCHOR,
  EXTRACT_MIN_SECTION_CHARS,
  type AssistEstimate,
  type AssistRequest,
  type AssistSuggestion,
  type ExtractRequest,
} from '@compadr/format'
import type { AssistClient, AssistEstimateClient } from './client.ts'

/** The content of a suggestion, without its kind, version, status or provenance. */
export type FakeAnswer = (
  request: AssistRequest
) => Record<string, unknown> | undefined

export interface FakeAssistClientOptions {
  /** Replaces the content that the client builds, for a test. */
  answer?: FakeAnswer
  /** Date of the suggestions (default: now). */
  now?: () => Date
}

/** First line of a text that a quote can copy: no heading, no blank, at least 12 characters. */
function quotable(text: string): string {
  for (const line of text.split('\n')) {
    const clean = line.replace(/^\s*(?:[-*>]|\d+\.)\s*/, '').trim()
    if (clean.startsWith('#') || clean.length < 12) continue
    // Cut at a word, inside the line, so that the quote stays word for word.
    return clean.length <= 80
      ? clean
      : clean.slice(0, clean.lastIndexOf(' ', 80))
  }
  return ''
}

function content(request: AssistRequest): Record<string, unknown> {
  switch (request.kind) {
    case 'check': {
      const sent = new Map(request.decisions.map(d => [d.number, d]))
      const findings = request.signals
        .filter(signal => sent.has(signal.decision))
        .map(signal => ({
          decision: signal.decision,
          verdict: 'at-risk',
          quote: quotable(sent.get(signal.decision)!.text),
          evidence: { path: signal.path, text: '' },
          explanation: `The change touches what decision ${signal.decision} cites (${signal.type}).`,
        }))
        .filter(finding => finding.quote !== '')
      return { findings }
    }
    case 'consolidate':
      return {
        rules: request.records
          .map(record => ({
            rule: `Rule of decision ${record.number}.`,
            sources: [record.number],
            quote: quotable(record.text),
          }))
          .filter(rule => rule.quote !== ''),
        replaced: [],
        conflicts: [],
      }
    case 'plain':
      return {
        summary: `Decision ${request.record.number}: ${quotable(request.record.text) || 'no text'}.`,
      }
    case 'draft':
      return {
        notNeeded: null,
        title: `Decision ${request.nextNumber}`,
        rule: 'To be completed by the author.',
        amends: [],
        supersedes: [],
        context: 'To be completed by the author.',
        decision: [],
        consequences: 'To be completed by the author.',
        codeRefs: parseUnifiedDiff(request.diff).map(file => file.path),
      }
    case 'accept': {
      const quote = quotable(request.record.text)
      const first = request.code[0]
      const line = first?.text.split('\n').find(l => l.trim() !== '')
      return {
        recommendation: request.code.length > 0 ? 'accept' : 'keep-proposed',
        explanation: `The code cites decision ${request.record.number} in ${request.code.length} excerpt(s).`,
        points:
          quote === ''
            ? []
            : [
                {
                  quote,
                  evidence:
                    first === undefined || line === undefined
                      ? null
                      : { path: first.path, text: line },
                  finding: 'The code applies this point.',
                },
              ],
        amendments: [],
      }
    }
    case 'extract':
      return extracted(request)
  }
}

/** Whether a section of a request has a text of its own, as the engine counts it. */
function hasText(section: ExtractRequest['sections'][number]): boolean {
  if (section.anchor === EXTRACT_HEAD_ANCHOR) return false
  const body =
    section.title === null
      ? section.text
      : section.text.split('\n').slice(1).join('\n')
  return body.trim().length >= EXTRACT_MIN_SECTION_CHARS
}

/**
 * One decision for each section that has a text of its own and a line that
 * a quote can copy. The feature is the name of the document, so that every
 * request of a document proposes the same one. The other sections are
 * skipped, with a reason.
 */
function extracted(request: ExtractRequest): Record<string, unknown> {
  const feature =
    request.document.path
      .split('/')
      .at(-1)!
      .replace(/\.[^.]+$/, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'document'
  const decisions: Record<string, unknown>[] = []
  const skipped: { section: string; reason: string }[] = []
  for (const section of request.sections) {
    const quote = hasText(section)
      ? quotable(section.text.split('\n').slice(1).join('\n'))
      : ''
    if (quote === '') {
      skipped.push({
        section: section.anchor,
        reason: 'The section has no text that states a rule.',
      })
      continue
    }
    decisions.push({
      title:
        section.title?.replace(/^(?:§\s*)?\d+(?:\.\d+)*\.?\s*/, '').trim() ||
        `Decision of section ${section.anchor}`,
      rule: quote,
      section: section.anchor,
      quote,
      sourceStatus: request.document.status,
      feature,
      relations: [],
      decision: quote,
    })
  }
  return {
    documentKind: request.document.class,
    decisions,
    skipped,
    leftOut: [],
  }
}

/** A client that builds its suggestions from the request, without a model. */
export function fakeAssistClient(
  options: FakeAssistClientOptions = {}
): AssistClient {
  const now = options.now ?? (() => new Date())
  return {
    suggest(request) {
      const body = options.answer?.(request) ?? content(request)
      return Promise.resolve({
        kind: request.kind,
        schemaVersion: ASSIST_SCHEMA_VERSION,
        status: 'suggested',
        provenance: {
          model: 'fake',
          promptVersion: 'fake-1',
          inputHash: assistInputHash(request),
          createdAt: now().toISOString(),
        },
        ...body,
      } as AssistSuggestion)
    },
  }
}

export interface FakeAssistEstimatesOptions {
  /** Credits of each request (default: 1). */
  credits?: number
  /** Credits of each request at most; absent by default, as an older service. */
  maxCredits?: number
  /** Credits left for the month (default: null, no cap). */
  remaining?: number | null
  /** Whether the credits left cover each request; absent by default. */
  sufficient?: boolean
}

/** A client that gives the same estimate for every request, without a service. */
export function fakeAssistEstimates(
  options: FakeAssistEstimatesOptions = {}
): AssistEstimateClient {
  return {
    estimate(request) {
      const estimate: AssistEstimate = {
        kind: request.kind,
        credits: options.credits ?? 1,
        replay: false,
        remaining: options.remaining ?? null,
        ...(options.sufficient === undefined
          ? {}
          : { sufficient: options.sufficient }),
        ...(options.maxCredits === undefined
          ? {}
          : { maxCredits: options.maxCredits }),
      }
      return Promise.resolve(estimate)
    },
  }
}
