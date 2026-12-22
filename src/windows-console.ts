import { own } from "./console.ts"

// native/console.c, bound by native/console.json.
declare function consoleRaw(on: boolean): number
declare function consoleRead(to: Uint8Array): number
declare function consoleResized(): boolean
declare function consolePointer(): number
declare function consoleZone(to: Uint8Array): number

/** Turns the alternate screen on: the first thing tui writes. */
const ALTERNATE = "\x1b[?1049h"

/** Often enough that typing feels immediate. */
const EVERY_MS = 8

/** The Windows console, for scriptc, whose own standard input cannot be used there: see native/console.c. */
class Console {
  readonly isTTY = true
  private readonly bytes = new Uint8Array(65_536)
  private data: ((chunk: Uint8Array) => void) | null = null
  private resize: (() => void) | null = null
  private timer: ReturnType<typeof setInterval> | null = null

  get columns(): number {
    return process.stdout.columns
  }

  get rows(): number {
    return process.stdout.rows
  }

  setRawMode(on: boolean): void {
    consoleRaw(on)
  }

  resume(): void {
    this.timer ??= setInterval(() => this.poll(), EVERY_MS)
  }

  pause(): void {
    if (this.timer !== null) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  onData(listener: ((chunk: Uint8Array) => void) | null): void {
    this.data = listener
  }

  onResize(listener: (() => void) | null): void {
    this.resize = listener
  }

  private poll(): void {
    const length = consoleRead(this.bytes)
    if (length > 0) {
      this.data?.(this.bytes.slice(0, length))
    }
    if (consoleResized()) {
      this.resize?.()
    }
  }
}

const console = new Console()
own.input = {
  isTTY: true,
  setRawMode: (on) => console.setRawMode(on),
  on: (_event, listener) => console.onData(listener),
  off: () => console.onData(null),
  resume: () => console.resume(),
  pause: () => console.pause(),
}
own.output = {
  isTTY: true,
  get columns() {
    return console.columns
  },
  get rows() {
    return console.rows
  },
  write: (bytes) => {
    // Windows passes a request for the mouse on to the terminal only from a program that reads its
    // keys as a terminal sends them, and tui asks for the mouse before it asks for the keys.
    if (typeof bytes === "string" && bytes.includes(ALTERNATE)) {
      console.setRawMode(true)
    }
    process.stdout.write(bytes)
  },
  on: (_event, listener) => console.onResize(listener),
  off: () => console.onResize(null),
}
own.pointer = () => consolePointer()
own.zone = () => {
  const name = new Uint8Array(128)
  return new TextDecoder().decode(name.slice(0, consoleZone(name)))
}
