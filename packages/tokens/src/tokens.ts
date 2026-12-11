// Design tokens of the console. The brand colors come from the Figma
// collection used by the logo; the neutrals and the state colors come from
// the console mock-up. `css/tokens.css` is generated from this file: run
// `yarn workspace @compadr/tokens css` after a change.

/** Brand colors. Each one is also a color of the logo. */
export const brand = {
  ink: '#0E1726',
  vermilion: '#E14B2D',
  cobalt: '#2B4ACB',
  ochre: '#D9A21B',
  paper: '#F6F4EF',
} as const

/**
 * Colors of the controls that ask the assist service, used with ink, cobalt
 * and vermilion. `sky` is a halo on ink and a part of the border; `mist`
 * and `ember` draw the icon on ink and its halos; `edge` is the middle of
 * the border on a light surface.
 */
export const assist = {
  sky: '#8FB4FF',
  mist: '#B9CFFF',
  ember: '#FFC4B5',
  edge: '#4A66D6',
} as const

/** Neutral colors of the console: backgrounds, borders and text. */
export const neutral = {
  canvas: '#F5F6F8',
  surface: '#FFFFFF',
  surfaceSubtle: '#FAFBFC',
  selected: '#EEF1FB',
  border: '#E4E7EC',
  borderSubtle: '#F0F2F5',
  borderStrong: '#D0D5DD',
  text: '#101828',
  textSecondary: '#344054',
  textTertiary: '#475467',
  // 4.5:1 on the surfaces and the canvas, not on `selected`: a selected item
  // uses `text`, `textSecondary` or cobalt.
  textMuted: '#667085',
  // Below 4.5:1 on a white surface: placeholders and decorative labels only.
  textFaint: '#98A2B3',
} as const

export interface StateColors {
  /** Icons, bars and borders. */
  solid: string
  /** Background of a badge. */
  background: string
  /** Text on `background`. */
  text: string
}

/**
 * Colors of the drift states. They are system colors, distinct from the
 * brand: the red of `broken` is not the vermilion of the logo. The keys
 * follow the signal levels of the drift report, plus `inSync`.
 */
export const states = {
  inSync: { solid: '#1F7A4D', background: '#E3F1EA', text: '#1F6B4A' },
  review: { solid: '#B7791F', background: '#FBF1D8', text: '#8A5A0E' },
  broken: { solid: '#C2342A', background: '#FBE4DE', text: '#A8321C' },
  order: { solid: brand.cobalt, background: '#EEF1FB', text: brand.cobalt },
  info: { solid: '#667085', background: '#F0F2F5', text: '#475467' },
} as const satisfies Record<string, StateColors>

/**
 * Font stacks. The console loads Geist and Geist Mono as variable fonts,
 * whose family names end with "Variable".
 */
export const fonts = {
  sans: "'Geist Variable', 'Geist', ui-sans-serif, system-ui, sans-serif",
  mono: "'Geist Mono Variable', 'Geist Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
} as const

/** A style of the type scale: its size and its line height, in pixels. */
export interface TypeStyle {
  size: number
  line: number
}

/**
 * The type scale of the console. Every text of a page takes one of these
 * styles: the page sets body, and a rule names the style of its role.
 * Code takes the line height of the text around it.
 */
export const typeScale = {
  title: { size: 22, line: 28 },
  heading: { size: 16, line: 24 },
  subheading: { size: 14, line: 20 },
  body: { size: 13, line: 20 },
  small: { size: 12, line: 18 },
  label: { size: 11, line: 16 },
  code: { size: 12, line: 18 },
} as const satisfies Record<string, TypeStyle>

/** Corner radii, in pixels. */
export const radii = {
  sm: 5,
  md: 8,
  lg: 10,
  xl: 12,
  full: 999,
} as const

function kebab(name: string): string {
  return name.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`)
}

/** CSS custom properties of every token, in a stable order. */
export function cssVariables(): [string, string][] {
  return [
    ...Object.entries(brand).map(([name, value]): [string, string] => [
      `--compadr-${kebab(name)}`,
      value,
    ]),
    ...Object.entries(neutral).map(([name, value]): [string, string] => [
      `--compadr-${kebab(name)}`,
      value,
    ]),
    ...Object.entries(assist).map(([name, value]): [string, string] => [
      `--compadr-assist-${kebab(name)}`,
      value,
    ]),
    ...Object.entries(states).flatMap(([name, colors]): [string, string][] => {
      const prefix = `--compadr-state-${kebab(name)}`
      return [
        [prefix, colors.solid],
        [`${prefix}-bg`, colors.background],
        [`${prefix}-text`, colors.text],
      ]
    }),
    ...Object.entries(fonts).map(([name, value]): [string, string] => [
      `--compadr-font-${name}`,
      value,
    ]),
    ...Object.entries(typeScale).flatMap(
      ([name, style]): [string, string][] => [
        [`--compadr-type-${name}-size`, `${style.size}px`],
        [`--compadr-type-${name}-line`, `${style.line}px`],
      ]
    ),
    ...Object.entries(radii).map(([name, value]): [string, string] => [
      `--compadr-radius-${name}`,
      `${value}px`,
    ]),
  ]
}

/** Content of `css/tokens.css`. */
export function tokensCss(): string {
  const lines = cssVariables().map(([name, value]) => `  ${name}: ${value};`)
  return `/* Generated from packages/tokens/src/tokens.ts. Do not edit. */\n:root {\n${lines.join('\n')}\n}\n`
}
