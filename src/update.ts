import { REPO, VERSION } from "./version.ts"

/** Whether version `a` came after `b`. */
export function isNewer(a: string, b: string): boolean {
  const left = a.split(".").map(Number)
  const right = b.split(".").map(Number)
  for (let index = 0; index < 3; index++) {
    const by = (left[index] ?? 0) - (right[index] ?? 0)
    if (by !== 0) {
      return by > 0
    }
  }
  return false
}

/** The version in the address that GitHub sends the newest release's to, or "". */
export function versionIn(address: string): string {
  return /\/tag\/v(\d+\.\d+\.\d+)$/.exec(address)?.[1] ?? ""
}

/** Whether there is anything to update to. True as well when GitHub does not say: the installer then says why. */
export async function hasUpdate(): Promise<boolean> {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), 10_000)
  try {
    const response = await fetch(`https://github.com/${REPO}/releases/latest`, { signal: abort.signal })
    const newest = versionIn(response.url)
    return newest === "" || isNewer(newest, VERSION)
  } catch {
    return true
  } finally {
    clearTimeout(timer)
  }
}
