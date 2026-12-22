import type { AppOptions } from "tui"

type Input = NonNullable<AppOptions["input"]>
type Output = NonNullable<AppOptions["output"]>

/** Where keys come from and frames go, when that is not Node's own: see src/windows-console.ts. */
export const own: { input: Input | null; output: Output | null } = { input: null, output: null }
