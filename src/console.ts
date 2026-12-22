import type { AppOptions } from "tui"

type Input = NonNullable<AppOptions["input"]>
type Output = NonNullable<AppOptions["output"]>

interface Own {
  input: Input | null
  output: Output | null
  zone: (() => string) | null
  /** Where the mouse is in the window t3tui runs in, whatever the terminal says: x + y * 65536, or 0 elsewhere. */
  pointer: (() => number) | null
}

/** What the native Windows build does in its own way, and nothing anywhere else: see src/windows-console.ts. */
export const own: Own = { input: null, output: null, zone: null, pointer: null }
