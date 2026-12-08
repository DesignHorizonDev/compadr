import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import type { PublicationRules } from '../portal.ts'
import { fakePortal } from '../testing/portal.ts'
import { PublicationRulesPanel } from './PublicationRulesPanel.tsx'

afterEach(cleanup)

const RULES: PublicationRules = {
  editors: 3,
  defaultApprovals: 1,
  repositories: [
    {
      repository: 'acme/api',
      approvals: 2,
      source: 'setting',
      setBy: 'ana',
      setAt: '2026-12-01T10:00:00Z',
    },
    {
      repository: 'acme/web',
      approvals: 0,
      source: 'configuration',
      setBy: null,
      setAt: null,
    },
    {
      repository: 'acme/docs',
      approvals: 1,
      source: 'default',
      setBy: null,
      setAt: null,
    },
  ],
}

const rows = () =>
  within(screen.getByRole('table', { name: 'Approvals by repository' }))
    .getAllByRole('row')
    .slice(1)

describe('the rules of publication', () => {
  it('shows each rule as the portal serves it, without a change to a reader', async () => {
    render(
      <PublicationRulesPanel
        portal={fakePortal({ publicationRules: () => Promise.resolve(RULES) })}
        admin={false}
      />
    )
    expect(
      await screen.findByText(/Your organization has 3 editors/)
    ).toBeTruthy()
    expect(
      screen.getByText(
        /Without another rule, a repository requires 1 approval\./
      )
    ).toBeTruthy()
    expect(
      rows().map(row =>
        within(row)
          .getAllByRole('cell')
          .map(cell => cell.textContent)
      )
    ).toEqual([
      ['acme/api', '2', 'Set by ana on Dec 1, 2026'],
      ['acme/web', '0', 'Configuration of the portal'],
      ['acme/docs', '1', 'Default'],
    ])
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('lets an administrator set and remove the approvals of a repository', async () => {
    const calls: string[] = []
    const user = userEvent.setup()
    render(
      <PublicationRulesPanel
        portal={fakePortal({
          publicationRules: () => Promise.resolve(RULES),
          setPublicationRule: (repository, approvals) => {
            calls.push(`set ${repository} ${approvals}`)
            return Promise.resolve({
              ...RULES,
              repositories: RULES.repositories.map(rule =>
                rule.repository === repository
                  ? {
                      ...rule,
                      approvals,
                      source: 'setting' as const,
                      setBy: 'boss',
                      setAt: '2026-12-08T10:00:00Z',
                    }
                  : rule
              ),
            })
          },
          removePublicationRule: repository => {
            calls.push(`remove ${repository}`)
            return Promise.reject(new Error('The journal cannot be written'))
          },
        })}
        admin
      />
    )
    const field = await screen.findByLabelText('Approvals of acme/docs')
    await user.clear(field)
    await user.type(field, '3')
    await user.click(within(rows()[2]!).getByRole('button', { name: 'Set' }))
    expect(await screen.findByText('Set by boss on Dec 8, 2026')).toBeTruthy()
    // Only a setting of an administrator can be removed.
    expect(
      within(rows()[1]!).queryByRole('button', { name: 'Remove the setting' })
    ).toBeNull()
    await user.click(
      within(rows()[0]!).getByRole('button', { name: 'Remove the setting' })
    )
    expect((await screen.findByRole('alert')).textContent).toBe(
      'The journal cannot be written'
    )
    expect(calls).toEqual(['set acme/docs 3', 'remove acme/api'])
  })

  it('starts the field from the rule that the portal serves after a change', async () => {
    const user = userEvent.setup()
    render(
      <PublicationRulesPanel
        portal={fakePortal({
          publicationRules: () => Promise.resolve(RULES),
          removePublicationRule: repository =>
            Promise.resolve({
              ...RULES,
              repositories: RULES.repositories.map(rule =>
                rule.repository === repository
                  ? {
                      ...rule,
                      approvals: 1,
                      source: 'default' as const,
                      setBy: null,
                      setAt: null,
                    }
                  : rule
              ),
            }),
        })}
        admin
      />
    )
    await screen.findByLabelText('Approvals of acme/api')
    await user.click(
      within(rows()[0]!).getByRole('button', { name: 'Remove the setting' })
    )
    expect(await within(rows()[0]!).findByText('Default')).toBeTruthy()
    const field = screen.getByLabelText<HTMLInputElement>(
      'Approvals of acme/api'
    )
    expect(field.value).toBe('1')
    expect(
      within(rows()[0]!)
        .getByRole('button', { name: 'Set' })
        .hasAttribute('disabled')
    ).toBe(true)
  })

  it('shows nothing when the portal does not serve the rules', async () => {
    const { container } = render(
      <PublicationRulesPanel portal={fakePortal()} admin />
    )
    await Promise.resolve()
    expect(container.textContent).toBe('')
  })
})
