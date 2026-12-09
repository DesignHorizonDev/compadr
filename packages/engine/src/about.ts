// What the local console does and what the hosted portal adds, as facts.
// The console shows them on its page "Local and hosted", and the command
// line will print them. The file imports nothing, so that the pages of the
// console bundle it without the rest of the engine.

/** One way to run Compadr, and what it does. */
export interface Mode {
  id: 'local' | 'hosted'
  /** The name of the mode. */
  name: string
  /** The command that starts or opens the mode. */
  command: string
  /** What the mode is, in one sentence. */
  summary: string
  /** What the mode does, one fact per item. */
  features: readonly string[]
}

/** A link of the page, to the site or to a command. */
export interface AboutLink {
  label: string
  /** An address of the site, or a command of the command line. */
  target: string
  kind: 'url' | 'command'
}

export interface About {
  title: string
  modes: readonly [Mode, Mode]
  links: readonly AboutLink[]
}

export const ABOUT: About = {
  title: 'Local and hosted',
  modes: [
    {
      id: 'local',
      name: 'Local console',
      command: 'npx compadr console',
      summary:
        'The local console runs on your machine and reads the repositories that you name.',
      features: [
        'It computes the drift of each repository when a page asks for it.',
        'It lists the decisions, the drift signals, the links to repair, the files and the coverage of the code.',
        'It gathers the corrections of the pages in a local draft.',
        'The command line publishes a draft as one pull request.',
        'It asks an AI service for a suggestion only when COMPADR_ASSIST_URL names one.',
      ],
    },
    {
      id: 'hosted',
      name: 'Hosted portal',
      command: 'npx compadr portal',
      summary:
        'The hosted portal is a commercial product of the hosted service. It shows the decisions of a team in the browser.',
      features: [
        'It shows the repositories of a team on one overview.',
        'It shares each draft with the team, which reviews the draft before its pull request.',
        'People sign in with GitHub, and each person has a role.',
        'Its GitHub App computes a new report at each push.',
        'It gives AI credits to the assist service.',
        'Readers open the decisions in the browser, without any install.',
      ],
    },
  ],
  links: [
    {
      label: 'Pricing of the hosted portal',
      target: 'https://compadr.io/pricing/',
      kind: 'url',
    },
    {
      label: 'Open the portal of your team',
      target: 'npx compadr portal',
      kind: 'command',
    },
  ],
}
