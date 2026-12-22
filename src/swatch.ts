import { createInflate } from "node:zlib"

/** How many colors stand for an image. */
export const SWATCHES = 5
/** About how many places across and down are looked at. */
const GRID = 96
/** Wider or higher than this is no picture anyone took. */
const MOST = 30_000

/** The colors at some places of an image, gathered by how alike they are. */
class Colors {
  private count = new Array<number>(4096).fill(0)
  private red = new Array<number>(4096).fill(0)
  private green = new Array<number>(4096).fill(0)
  private blue = new Array<number>(4096).fill(0)

  add(red: number, green: number, blue: number): void {
    const at = ((red >> 4) << 8) | ((green >> 4) << 4) | (blue >> 4)
    this.count[at] = (this.count[at] ?? 0) + 1
    this.red[at] = (this.red[at] ?? 0) + red
    this.green[at] = (this.green[at] ?? 0) + green
    this.blue[at] = (this.blue[at] ?? 0) + blue
  }

  /** The most common color, and then those that are common and unlike the ones before them. */
  pick(): number[] {
    const found: { color: number; count: number; far: number }[] = []
    for (let at = 0; at < 4096; at++) {
      const count = this.count[at] ?? 0
      if (count > 0) {
        const mean = (sums: number[]) => Math.min(255, Math.round((sums[at] ?? 0) / count))
        found.push({ color: (mean(this.red) << 16) | (mean(this.green) << 8) | mean(this.blue), count, far: 1 })
      }
    }
    const out: number[] = []
    while (out.length < SWATCHES && found.length > 0) {
      let best = 0
      let most = -1
      for (const [index, one] of found.entries()) {
        // By the root of how common it is: the few cells of a button say more than their number.
        const worth = Math.sqrt(one.count) * one.far
        if (worth > most) {
          most = worth
          best = index
        }
      }
      const chosen = found[best]?.color ?? 0
      out.push(chosen)
      for (const one of found) {
        const far = distance(one.color, chosen)
        one.far = out.length === 1 ? far : Math.min(one.far, far)
      }
      found.splice(best, 1)
    }
    // An image of fewer colors has them more than once.
    for (let at = 0; out.length > 0 && out.length < SWATCHES; at++) {
      out.push(out[at] ?? 0)
    }
    return out
  }
}

/** How unlike two colors look. */
function distance(one: number, other: number): number {
  const red = (one >> 16) - (other >> 16)
  const green = ((one >> 8) & 255) - ((other >> 8) & 255)
  const blue = (one & 255) - (other & 255)
  const mean = ((one >> 16) + (other >> 16)) / 2
  return Math.sqrt((2 + mean / 256) * red * red + 4 * green * green + (2 + (255 - mean) / 256) * blue * blue)
}

const wide = (bytes: Buffer, at: number) => ((bytes[at] ?? 0) << 8) | (bytes[at + 1] ?? 0)
const long = (bytes: Buffer, at: number) => wide(bytes, at) * 65536 + wide(bytes, at + 2)
const little = (bytes: Buffer, at: number) => (bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8)
const step = (size: number) => Math.max(1, Math.floor(size / GRID))
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

/** Five colors of an image as 0xRRGGBB, or none for a kind this cannot read. */
export async function swatchesOf(bytes: Buffer): Promise<number[]> {
  const colors = new Colors()
  const first = bytes[0] ?? 0
  try {
    if (first === 0x89) {
      await readPng(bytes, colors)
    } else if (first === 0xff) {
      await new Jpeg(bytes, colors).read()
    } else if (first === 0x47) {
      readGif(bytes, colors)
    }
  } catch {
    // What was read of a broken one still shows.
  }
  return colors.pick()
}

// PNG

/** The rows of a PNG as they come out of its compressed part. */
class Rows {
  private header: Buffer
  private palette: Buffer
  private clear: Buffer
  private colors: Colors
  private type: number
  private depth: number
  /** Bits in one pixel. */
  private bits: number
  /** The parts an interlaced image comes in: the few pixels of all of it first. */
  private passes: number[][]
  private pass = -1
  private columns = 0
  private left = 0
  private y = 0
  private row = Buffer.alloc(0)
  private above = Buffer.alloc(0)
  private filled = 0

  constructor(header: Buffer, palette: Buffer, clear: Buffer, colors: Colors) {
    this.header = header
    this.palette = palette
    this.clear = clear
    this.colors = colors
    this.depth = header[8] ?? 8
    this.type = header[9] ?? 0
    this.bits = this.depth * (this.type === 2 ? 3 : this.type === 4 ? 2 : this.type === 6 ? 4 : 1)
    // The last two parts of an interlaced one are most of its bytes, and add little.
    this.passes = header[12] === 1 ? [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4]] : [[0, 0, 1, 1]]
    this.next()
  }

  private next(): void {
    while (this.left === 0 && ++this.pass < this.passes.length) {
      const [x = 0, y = 0, across = 1, down = 1] = this.passes[this.pass] ?? []
      this.columns = Math.ceil((long(this.header, 0) - x) / across)
      this.left = this.columns <= 0 ? 0 : Math.max(0, Math.ceil((long(this.header, 4) - y) / down))
      this.y = 0
      const length = 1 + Math.ceil((Math.max(0, this.columns) * this.bits) / 8)
      this.row = Buffer.alloc(length)
      this.above = Buffer.alloc(length)
    }
  }

  get done(): boolean {
    return this.pass >= this.passes.length
  }

  take(chunk: Buffer): void {
    let at = 0
    while (at < chunk.length && !this.done) {
      const count = Math.min(chunk.length - at, this.row.length - this.filled)
      chunk.copy(this.row, this.filled, at, at + count)
      at += count
      this.filled += count
      if (this.filled === this.row.length) {
        this.filled = 0
        this.finish()
      }
    }
  }

  private finish(): void {
    const { row, above } = this
    const back = Math.max(1, this.bits >> 3)
    const filter = row[0] ?? 0
    const length = row.length
    if (filter === 1) {
      for (let at = 1 + back; at < length; at++) {
        row[at] = ((row[at] ?? 0) + (row[at - back] ?? 0)) & 255
      }
    } else if (filter === 2) {
      for (let at = 1; at < length; at++) {
        row[at] = ((row[at] ?? 0) + (above[at] ?? 0)) & 255
      }
    } else if (filter === 3) {
      for (let at = 1; at < length; at++) {
        const before = at > back ? (row[at - back] ?? 0) : 0
        row[at] = ((row[at] ?? 0) + ((before + (above[at] ?? 0)) >> 1)) & 255
      }
    } else if (filter === 4) {
      for (let at = 1; at < length; at++) {
        const a = at > back ? (row[at - back] ?? 0) : 0
        const b = above[at] ?? 0
        const c = at > back ? (above[at - back] ?? 0) : 0
        const pa = Math.abs(b - c)
        const pb = Math.abs(a - c)
        const pc = Math.abs(a + b - c - c)
        row[at] = ((row[at] ?? 0) + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255
      }
    }
    const every = step(this.y + this.left)
    if (this.y % every === every >> 1) {
      this.sample(row)
    }
    this.row = above
    this.above = row
    this.y++
    this.left--
    this.next()
  }

  private sample(row: Buffer): void {
    const every = step(this.columns)
    const size = this.bits >> 3
    // The high byte of a deep one is enough.
    const part = this.depth === 16 ? 2 : 1
    for (let x = every >> 1; x < this.columns; x += every) {
      if (this.bits < 8 || this.type === 3) {
        const bit = x * this.bits
        const value = ((row[1 + (bit >> 3)] ?? 0) >> (8 - this.bits - (bit & 7))) & ((1 << this.bits) - 1)
        if (this.type !== 3) {
          const gray = Math.round((value * 255) / ((1 << this.bits) - 1))
          this.colors.add(gray, gray, gray)
        } else if ((this.clear[value] ?? 255) >= 128) {
          this.colors.add(this.palette[value * 3] ?? 0, this.palette[value * 3 + 1] ?? 0, this.palette[value * 3 + 2] ?? 0)
        }
        continue
      }
      const at = 1 + x * size
      const colored = this.type === 2 || this.type === 6
      const alpha = this.type >= 4 ? (row[at + (colored ? 3 : 1) * part] ?? 255) : 255
      if (alpha >= 128) {
        const red = row[at] ?? 0
        this.colors.add(red, colored ? (row[at + part] ?? 0) : red, colored ? (row[at + 2 * part] ?? 0) : red)
      }
    }
  }
}

function readPng(bytes: Buffer, colors: Colors): Promise<void> {
  let header: Buffer = Buffer.alloc(0)
  let palette: Buffer = Buffer.alloc(0)
  let clear: Buffer = Buffer.alloc(0)
  const parts: Buffer[] = []
  for (let at = 8; at + 8 <= bytes.length; ) {
    const length = long(bytes, at)
    const name = bytes.subarray(at + 4, at + 8).toString("latin1")
    const data = bytes.subarray(at + 8, at + 8 + length)
    if (name === "IHDR") {
      header = data
    } else if (name === "PLTE") {
      palette = data
    } else if (name === "tRNS") {
      clear = data
    } else if (name === "IDAT") {
      parts.push(data)
    } else if (name === "IEND") {
      break
    }
    at += length + 12
  }
  const columns = header.length < 13 ? 0 : long(header, 0)
  const height = header.length < 13 ? 0 : long(header, 4)
  if (columns < 1 || height < 1 || columns > MOST || height > MOST) {
    return Promise.resolve()
  }
  const rows = new Rows(header, palette, clear, colors)
  // As a stream, a large image never is in memory whole, and the screen goes on between its parts.
  return new Promise<void>((resolve) => {
    const stream = createInflate()
    stream.on("data", (chunk: Buffer) => {
      rows.take(chunk)
      if (rows.done) {
        stream.destroy()
      }
    })
    stream.on("error", () => resolve())
    stream.on("close", () => resolve())
    for (const part of parts) {
      stream.write(part)
    }
    stream.end()
  })
}

// JPEG

interface Table {
  /** The value and length of each code of up to eight bits, by the bits it starts. */
  quick: number[]
  /** For each length, the first code of it, the last one or -1, and where its values start. */
  first: number[]
  last: number[]
  start: number[]
  values: number[]
}

interface Part {
  id: number
  across: number
  down: number
  quant: number
  /** Its blocks across and down, without those that only fill the last unit. */
  columns: number
  rows: number
  /** Its blocks in one row of units. */
  stride: number
  /** The mean of each of its blocks, eight times over. */
  means: number[]
  before: number
  seen: boolean
}

/** Reads the mean of each block of eight by eight pixels, which is all a few colors need. */
class Jpeg {
  private bytes: Buffer
  private colors: Colors
  private at = 2
  private quants: number[] = [1, 1, 1, 1]
  private coarse: (Table | null)[] = [null, null, null, null]
  private fine: (Table | null)[] = [null, null, null, null]
  private parts: Part[] = []
  private progressive = false
  private restart = 0
  private units = 0
  private unitRows = 0
  /** Whether three parts are red, green and blue as they are. */
  private plain = false
  private held = 0
  private bits = 0

  constructor(bytes: Buffer, colors: Colors) {
    this.bytes = bytes
    this.colors = colors
  }

  async read(): Promise<void> {
    const { bytes } = this
    while (this.at + 4 <= bytes.length) {
      if (bytes[this.at] !== 0xff) {
        this.at++
        continue
      }
      const marker = bytes[this.at + 1] ?? 0
      if (marker === 0xff) {
        this.at++
        continue
      }
      if (marker === 0 || marker === 1 || (marker >= 0xd0 && marker <= 0xd8)) {
        this.at += 2
        continue
      }
      if (marker === 0xd9) {
        break
      }
      const from = this.at + 4
      const to = this.at + 2 + wide(bytes, this.at + 2)
      this.at = to
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        this.progressive = marker === 0xc2
        if (!this.frame(from)) {
          return
        }
      } else if (marker === 0xc4) {
        this.tables(from, to)
      } else if (marker === 0xdb) {
        this.quantities(from, to)
      } else if (marker === 0xdd) {
        this.restart = wide(bytes, from)
      } else if (marker === 0xee && bytes.subarray(from, from + 5).toString("latin1") === "Adobe") {
        this.plain = bytes[from + 11] === 0
      } else if (marker === 0xda) {
        await this.scan(from)
        if (this.parts.every((part) => part.seen)) {
          break
        }
      }
    }
    this.sample()
  }

  private frame(from: number): boolean {
    const { bytes } = this
    const height = wide(bytes, from + 1)
    const columns = wide(bytes, from + 3)
    const count = bytes[from + 5] ?? 0
    if (bytes[from] !== 8 || height === 0 || columns === 0 || columns > MOST || height > MOST || ![1, 3, 4].includes(count)) {
      return false
    }
    const read: { id: number; across: number; down: number; quant: number }[] = []
    let across = 1
    let down = 1
    for (let index = 0; index < count; index++) {
      const at = from + 6 + index * 3
      const size = bytes[at + 1] ?? 0x11
      const one = { id: bytes[at] ?? 0, across: size >> 4, down: size & 15, quant: (bytes[at + 2] ?? 0) & 3 }
      if (one.across < 1 || one.across > 4 || one.down < 1 || one.down > 4) {
        return false
      }
      across = Math.max(across, one.across)
      down = Math.max(down, one.down)
      read.push(one)
    }
    this.units = Math.ceil(columns / (8 * across))
    this.unitRows = Math.ceil(height / (8 * down))
    this.parts = read.map((one) => ({
      ...one,
      columns: Math.ceil(Math.ceil((columns * one.across) / across) / 8),
      rows: Math.ceil(Math.ceil((height * one.down) / down) / 8),
      stride: this.units * one.across,
      means: new Array<number>(this.units * one.across * this.unitRows * one.down).fill(0),
      before: 0,
      seen: false,
    }))
    return true
  }

  private quantities(from: number, to: number): void {
    for (let at = from; at < to; ) {
      const head = this.bytes[at] ?? 0
      const deep = head >> 4 > 0
      this.quants[head & 3] = deep ? wide(this.bytes, at + 1) : (this.bytes[at + 1] ?? 1)
      at += deep ? 129 : 65
    }
  }

  private tables(from: number, to: number): void {
    const { bytes } = this
    for (let at = from; at + 17 <= to; ) {
      const head = bytes[at] ?? 0
      const table: Table = { quick: new Array<number>(256).fill(-1), first: [0], last: [-1], start: [0], values: [] }
      let code = 0
      let total = 0
      for (let length = 1; length <= 16; length++) {
        const count = bytes[at + length] ?? 0
        table.first.push(code)
        table.start.push(total)
        table.last.push(count === 0 ? -1 : code + count - 1)
        for (let index = 0; index < count; index++) {
          const value = bytes[at + 17 + total + index] ?? 0
          table.values.push(value)
          if (length <= 8) {
            const low = (code + index) << (8 - length)
            for (let fill = 0; fill < 1 << (8 - length); fill++) {
              table.quick[low + fill] = (length << 8) | value
            }
          }
        }
        total += count
        code = (code + count) << 1
      }
      if (head >> 4 === 0) {
        this.coarse[head & 3] = table
      } else {
        this.fine[head & 3] = table
      }
      at += 17 + total
    }
  }

  /** Has at least sixteen bits at hand: zeros past the end of the scan, where a marker is. */
  private fill(): void {
    while (this.bits <= 16) {
      let next = this.bytes[this.at] ?? 0xff
      if (next === 0xff) {
        if (this.bytes[this.at + 1] === 0) {
          this.at += 2
        } else {
          next = 0
        }
      } else {
        this.at++
      }
      this.held = ((this.held & 0xffff) << 8) | next
      this.bits += 8
    }
  }

  private take(count: number): number {
    if (count === 0) {
      return 0
    }
    this.fill()
    this.bits -= count
    return (this.held >> this.bits) & ((1 << count) - 1)
  }

  private code(table: Table): number {
    this.fill()
    const quick = table.quick[(this.held >> (this.bits - 8)) & 255] ?? -1
    if (quick >= 0) {
      this.bits -= quick >> 8
      return quick & 255
    }
    for (let length = 9; length <= 16; length++) {
      const code = (this.held >> (this.bits - length)) & ((1 << length) - 1)
      const last = table.last[length] ?? -1
      if (last >= 0 && code <= last && code >= (table.first[length] ?? 0)) {
        this.bits -= length
        return table.values[(table.start[length] ?? 0) + code - (table.first[length] ?? 0)] ?? 0
      }
    }
    throw new Error("Not a code of this image.")
  }

  private async scan(from: number): Promise<void> {
    const { bytes } = this
    const count = bytes[from] ?? 0
    const chosen: { part: Part; coarse: Table | null; fine: Table | null }[] = []
    for (let index = 0; index < count; index++) {
      const part = this.parts.find((one) => one.id === bytes[from + 1 + index * 2])
      const tables = bytes[from + 2 + index * 2] ?? 0
      if (part) {
        chosen.push({ part, coarse: this.coarse[tables >> 4] ?? null, fine: this.fine[tables & 3] ?? null })
      }
    }
    // A progressive image has the means in scans of their own, and the rest adds to them.
    const spectral = bytes[from + 1 + count * 2] ?? 0
    const near = bytes[from + 3 + count * 2] ?? 0
    if (this.progressive && (spectral !== 0 || near >> 4 !== 0)) {
      return
    }
    const shift = this.progressive ? near & 15 : 0
    this.held = 0
    this.bits = 0
    const alone = chosen.length === 1 ? chosen[0] : undefined
    const across = alone ? alone.part.columns : this.units
    const down = alone ? alone.part.rows : this.unitRows
    let left = this.restart
    let since = Date.now()
    for (const { part } of chosen) {
      part.before = 0
      part.seen = true
    }
    for (let y = 0; y < down; y++) {
      for (let x = 0; x < across; x++) {
        if (this.restart > 0 && left === 0) {
          this.resume()
          for (const { part } of chosen) {
            part.before = 0
          }
          left = this.restart
        }
        left--
        for (const { part, coarse, fine } of chosen) {
          if (coarse === null || (fine === null && !this.progressive)) {
            throw new Error("A table of this image is missing.")
          }
          const wideUnit = alone ? 1 : part.across
          for (let block = 0; block < wideUnit * (alone ? 1 : part.down); block++) {
            const size = this.code(coarse)
            const extra = this.take(size)
            part.before += size === 0 ? 0 : extra < 1 << (size - 1) ? extra - (1 << size) + 1 : extra
            part.means[(y * (alone ? 1 : part.down) + Math.floor(block / wideUnit)) * part.stride + x * wideUnit + (block % wideUnit)] = part.before << shift
            for (let at = 1; fine !== null && !this.progressive && at < 64; at++) {
              const code = this.code(fine)
              if ((code & 15) !== 0) {
                at += code >> 4
                this.take(code & 15)
              } else if (code === 0xf0) {
                at += 15
              } else {
                break
              }
            }
          }
        }
      }
      if (Date.now() - since > 12) {
        await pause()
        since = Date.now()
      }
    }
  }

  /** Goes on after the next marker that parts a scan. */
  private resume(): void {
    this.held = 0
    this.bits = 0
    for (; this.at + 1 < this.bytes.length; this.at++) {
      const marker = this.bytes[this.at] === 0xff ? (this.bytes[this.at + 1] ?? 0) : 0
      if (marker >= 0xd0 && marker <= 0xd7) {
        this.at += 2
        return
      }
      if (marker !== 0 && marker !== 0xff) {
        return
      }
    }
  }

  private sample(): void {
    const first = this.parts[0]
    if (!first?.seen) {
      return
    }
    const across = step(first.columns)
    const down = step(first.rows)
    const value = (index: number, x: number, y: number): number => {
      const part = this.parts[index]
      if (!part) {
        return 128
      }
      const column = Math.min(part.columns - 1, Math.floor((x * part.columns) / first.columns))
      const row = Math.min(part.rows - 1, Math.floor((y * part.rows) / first.rows))
      return Math.max(0, Math.min(255, ((part.means[row * part.stride + column] ?? 0) * (this.quants[part.quant] ?? 1)) / 8 + 128))
    }
    const level = (value: number) => Math.max(0, Math.min(255, Math.round(value)))
    for (let y = down >> 1; y < first.rows; y += down) {
      for (let x = across >> 1; x < first.columns; x += across) {
        const light = value(0, x, y)
        if (this.parts.length === 1) {
          this.colors.add(level(light), level(light), level(light))
          continue
        }
        const blue = value(1, x, y)
        const red = value(2, x, y)
        let rgb = this.plain ? [light, blue, red] : [light + 1.402 * (red - 128), light - 0.344 * (blue - 128) - 0.714 * (red - 128), light + 1.772 * (blue - 128)]
        if (this.parts.length === 4) {
          // Ink, which Adobe's programs write the other way around.
          const black = value(3, x, y) / 255
          rgb = rgb.map((one) => one * black)
        }
        this.colors.add(level(rgb[0] ?? 0), level(rgb[1] ?? 0), level(rgb[2] ?? 0))
      }
    }
  }
}

// GIF

/** Reads the first picture of a GIF. */
function readGif(bytes: Buffer, colors: Colors): void {
  let at = 13
  let palette = 0
  const flags = bytes[10] ?? 0
  if (flags >= 128) {
    palette = at
    at += 3 << ((flags & 7) + 1)
  }
  let clear = -1
  const skip = () => {
    while ((bytes[at] ?? 0) > 0) {
      at += (bytes[at] ?? 0) + 1
    }
    at++
  }
  while (bytes[at] === 0x21) {
    if (bytes[at + 1] === 0xf9 && ((bytes[at + 3] ?? 0) & 1) === 1) {
      clear = bytes[at + 6] ?? -1
    }
    at += 2
    skip()
  }
  if (bytes[at] !== 0x2c) {
    return
  }
  const columns = little(bytes, at + 5)
  const rows = little(bytes, at + 7)
  const own = bytes[at + 9] ?? 0
  at += 10
  if (own >= 128) {
    palette = at
    at += 3 << ((own & 7) + 1)
  }
  const across = step(columns)
  const down = step(rows)
  const add = (place: number, index: number) => {
    const x = place % columns
    const y = Math.floor(place / columns)
    if (index !== clear && y < rows && x % across === across >> 1 && y % down === down >> 1) {
      colors.add(bytes[palette + index * 3] ?? 0, bytes[palette + index * 3 + 1] ?? 0, bytes[palette + index * 3 + 2] ?? 0)
    }
  }
  const least = bytes[at++] ?? 8
  if (least > 8) {
    return
  }
  const start = 1 << least
  // Each code is an earlier one and a pixel after it.
  const before = new Array<number>(4096).fill(-1)
  const last = new Array<number>(4096).fill(0)
  const lengths = new Array<number>(4096).fill(1)
  for (let index = 0; index < start; index++) {
    last[index] = index
  }
  let next = start + 2
  let size = least + 1
  let previous = -1
  let held = 0
  let bits = 0
  let place = 0
  const total = columns * rows
  let left = bytes[at++] ?? 0
  while (left > 0 && at < bytes.length && place < total) {
    held |= (bytes[at++] ?? 0) << bits
    bits += 8
    if (--left === 0) {
      left = bytes[at++] ?? 0
    }
    while (bits >= size) {
      const code = held & ((1 << size) - 1)
      held >>= size
      bits -= size
      if (code === start) {
        next = start + 2
        size = least + 1
        previous = -1
        continue
      }
      if (code === start + 1 || code > next || (code === next && previous < 0)) {
        return
      }
      // One not known yet is the code before it and the first pixel of that again.
      const known = code < next ? code : previous
      let index = known
      while ((before[index] ?? -1) >= 0) {
        index = before[index] ?? -1
      }
      const first = last[index] ?? 0
      if (previous >= 0 && next < 4096) {
        before[next] = previous
        last[next] = first
        lengths[next] = (lengths[previous] ?? 1) + 1
        next++
        if (next === 1 << size && size < 12) {
          size++
        }
      }
      const length = lengths[code] ?? 1
      index = code
      for (let back = length - 1; back >= 0 && index >= 0; back--) {
        add(place + back, last[index] ?? 0)
        index = before[index] ?? -1
      }
      place += length
      previous = code
    }
  }
}
