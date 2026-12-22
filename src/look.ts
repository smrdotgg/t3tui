import { defaultTheme, type Frame, mergeStyles, type StyleInput, type Theme } from "tui"

/** The terminal's own palette, with one accent, so the app follows its light or dark theme. */
export const theme: Theme = {
  ...defaultTheme,
  primary: { fg: 5, bold: true },
  heading: { bold: true },
  code: { fg: 6 },
  link: { fg: 4, underline: true },
  highlight: { inverse: true },
  active: { fg: 5, bold: true },
  focusBorder: { fg: 5 },
  // Fields sit in boxes of their own, so they need no tint.
  surface: {},
}

export const SPINNER = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"]
export const SPIN_MS = 100

/** The style ids a frame draws with. Read again each frame: a style table can start over. */
export interface Look {
  frame: Frame
  plain: number
  dim: number
  faint: number
  bold: number
  accent: number
  accentBold: number
  good: number
  bad: number
  warn: number
  code: number
  italic: number
  /** The background of what is raised, or -1 on a terminal that shows no tint. */
  raised: number
  raisedDim: number
  raisedBold: number
  raisedAccent: number
  /** A chosen row. */
  chosen: number
  chosenDim: number
  /** Selected text in the composer. */
  selected: number
}

export function lookOf(frame: Frame): Look {
  // Has tui ask the terminal for its background, which the tint is made from.
  frame.surfaceUsed = true
  const style = (input: StyleInput) => frame.styles.style(input)
  const tint = frame.tint
  const raised = tint ?? {}
  const chosen: StyleInput = tint ?? { inverse: true }
  return {
    frame,
    plain: style({}),
    dim: style({ dim: true }),
    faint: style({ fg: 8 }),
    bold: style({ bold: true }),
    accent: style({ fg: 5 }),
    accentBold: style({ fg: 5, bold: true }),
    good: style({ fg: 2 }),
    bad: style({ fg: 1 }),
    warn: style({ fg: 3 }),
    code: style({ fg: 6 }),
    italic: style({ dim: true, italic: true }),
    raised: tint === null ? -1 : style(raised),
    raisedDim: style(mergeStyles(raised, { dim: true })),
    raisedBold: style(mergeStyles(raised, { bold: true })),
    raisedAccent: style(mergeStyles(raised, { fg: 5, bold: true })),
    chosen: style(mergeStyles(chosen, { bold: true })),
    chosenDim: style(tint === null ? chosen : mergeStyles(chosen, { dim: true })),
    selected: style({ inverse: true }),
  }
}
