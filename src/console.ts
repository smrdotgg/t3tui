import type { AppOptions } from "tui"

type Input = NonNullable<AppOptions["input"]>
type Output = NonNullable<AppOptions["output"]>

/** What the native Windows build does in its own way, and nothing anywhere else: see src/windows-console.ts. */
export const own: { input: Input | null; output: Output | null; zone: (() => string) | null } = { input: null, output: null, zone: null }
