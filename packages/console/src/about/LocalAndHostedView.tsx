import { ABOUT, type AboutLink } from '@compadr/engine/about'
import { Card } from '../ui/index.ts'
import './about.css'

/**
 * What the local console does and what the hosted portal adds, from the
 * text that the command line shares. The page shows facts and two links,
 * and sends nothing.
 */
export function LocalAndHostedView({
  portalPage = false,
}: {
  /** The address named a page of the hosted portal. */
  portalPage?: boolean
}) {
  return (
    <div className="about">
      {portalPage && (
        <p className="content-note" role="status">
          This page belongs to the hosted portal. The local console does not
          show it.
        </p>
      )}
      <div className="about-modes">
        {ABOUT.modes.map(mode => (
          <Card key={mode.id} title={mode.name} description={mode.summary}>
            <ul className="about-features">
              {mode.features.map(feature => (
                <li key={feature}>{feature}</li>
              ))}
            </ul>
            <p className="about-command">
              <code>{mode.command}</code>
            </p>
          </Card>
        ))}
      </div>
      <ul className="about-links" aria-label="Links">
        {ABOUT.links.map(link => (
          <li key={link.target}>
            <LinkItem link={link} />
          </li>
        ))}
      </ul>
    </div>
  )
}

function LinkItem({ link }: { link: AboutLink }) {
  if (link.kind === 'command') {
    return (
      <>
        {link.label}: <code>{link.target}</code>
      </>
    )
  }
  return (
    <a href={link.target} target="_blank" rel="noreferrer">
      {link.label}
      <span aria-hidden="true"> ↗</span>
      <span className="visually-hidden"> (opens in a new tab)</span>
    </a>
  )
}
