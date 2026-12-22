import { own } from "./console.ts"
import { trusted } from "./mouse.ts"

// native/console.c, bound by native/console.json.
declare function consoleRaw(on: boolean): number
declare function consoleRead(to: Uint8Array): number
declare function consoleResized(): boolean
declare function consolePointer(): number
declare function consoleBackground(): number
declare function consoleZone(to: Uint8Array): number

/** Turns the alternate screen on: the first thing tui writes. */
const ALTERNATE = "\x1b[?1049h"

/** How tui asks the terminal for its background, which the tints are made from. */
const ASK = "\x1b]11;?\x1b\\"

/** How often to look for the background when the terminal does not say, and how many times. */
const LOOK_MS = 250
const LOOKS = 60

/** Often enough that typing feels immediate. */
const EVERY_MS = 8

/** The Windows console, for scriptc, whose own standard input cannot be used there: see native/console.c. */
class Console {
  readonly isTTY = true
  private readonly bytes = new Uint8Array(65_536)
  private data: ((chunk: Uint8Array) => void) | null = null
  private resize: (() => void) | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  /** Whether the terminal said what its background is. */
  private answered = false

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

  /**
   * Finds the background where the terminal's answer does not come: the console that Windows has keeps
   * both the question and the answer to itself, up to at least Windows 11.
   */
  look(): void {
    let last = 0
    let left = LOOKS
    const timer = setInterval(() => {
      const color = this.answered ? 0 : consoleBackground()
      if (color !== 0 && color === last) {
        const hex = color.toString(16).slice(1)
        this.data?.(new TextEncoder().encode(`\x1b]11;rgb:${hex.slice(0, 2)}/${hex.slice(2, 4)}/${hex.slice(4)}\x1b\\`))
        this.answered = true
      }
      // Seen twice, it is not a window that is still opening.
      last = color
      if (this.answered || --left === 0) {
        clearInterval(timer)
      }
    }, LOOK_MS)
  }

  private poll(): void {
    const length = consoleRead(this.bytes)
    if (length > 0) {
      this.answered ||= new TextDecoder().decode(this.bytes.subarray(0, length)).includes("]11;rgb")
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
    if (bytes === ASK && !trusted()) {
      console.look()
    }
  },
  on: (_event, listener) => console.onResize(listener),
  off: () => console.onResize(null),
}
own.pointer = () => consolePointer()
own.zone = () => {
  const name = new Uint8Array(128)
  return new TextDecoder().decode(name.slice(0, consoleZone(name)))
}
