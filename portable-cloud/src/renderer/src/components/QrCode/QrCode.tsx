/**
 * Pure-TypeScript QR Code SVG generator (ISO/IEC 18004, Byte mode, ECC Level M, Versions 1-10).
 * Zero external dependencies.
 */

interface QrProps {
  value: string
  size?: number
  className?: string
}

// Capacity in bytes for ECC Level M, Byte mode, Versions 1..10
const VERSION_CAPACITIES_M = [0, 14, 26, 42, 62, 84, 106, 122, 152, 180, 213]

// Total codewords & ECC codewords per block for Level M, Versions 1..10
const EC_SPEC_M: Array<{ totalData: number; ecPerBlock: number; blocks: number[] }> = [
  { totalData: 0, ecPerBlock: 0, blocks: [] },
  { totalData: 16, ecPerBlock: 10, blocks: [16] },
  { totalData: 28, ecPerBlock: 16, blocks: [28] },
  { totalData: 44, ecPerBlock: 26, blocks: [44] },
  { totalData: 64, ecPerBlock: 18, blocks: [32, 32] },
  { totalData: 86, ecPerBlock: 24, blocks: [43, 43] },
  { totalData: 108, ecPerBlock: 16, blocks: [27, 27, 27, 27] },
  { totalData: 124, ecPerBlock: 18, blocks: [31, 31, 31, 31] },
  { totalData: 154, ecPerBlock: 22, blocks: [38, 38, 39, 39] },
  { totalData: 182, ecPerBlock: 22, blocks: [36, 36, 36, 37, 37] },
  { totalData: 216, ecPerBlock: 26, blocks: [43, 43, 43, 43, 44] }
]

const ALIGNMENT_POSITIONS: number[][] = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50]
]

// Version information bit sequences (18-bit BCH(18,6)) for versions 7..10
const VERSION_INFO_BITS: Record<number, number> = {
  7: 0x07c94,
  8: 0x085bc,
  9: 0x09a99,
  10: 0x0a4d3
}

// Format information strings for ECC Level M (00) + Masks 0..7 after XOR 0x5412
const FORMAT_INFO_M = [0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0]

// GF(256) lookup tables for polynomial 0x11d
const GF_EXP = new Uint8Array(512)
const GF_LOG = new Uint8Array(256)
;(function initGf(): void {
  let x = 1
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x
    GF_LOG[x] = i
    x <<= 1
    if (x & 0x100) x ^= 0x11d
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255]
  }
})()

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0
  return GF_EXP[GF_LOG[a] + GF_LOG[b]]
}

function getGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1])
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1)
    const root = GF_EXP[i]
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j]
      next[j + 1] ^= gfMul(poly[j], root)
    }
    poly = next
  }
  return poly
}

function rsRemainder(data: Uint8Array, ecCount: number): Uint8Array {
  const gen = getGeneratorPoly(ecCount)
  const buf = new Uint8Array(data.length + ecCount)
  buf.set(data, 0)
  for (let i = 0; i < data.length; i++) {
    const coef = buf[i]
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        buf[i + j] ^= gfMul(gen[j], coef)
      }
    }
  }
  return buf.subarray(data.length)
}

function encodeBitsToCodewords(bytes: Uint8Array, version: number): Uint8Array {
  const spec = EC_SPEC_M[version]
  const bits: number[] = []
  const pushBits = (val: number, count: number): void => {
    for (let i = count - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1)
    }
  }

  // Byte mode indicator (0100)
  pushBits(0b0100, 4)
  // Character count indicator (8 bits for versions 1..9, 16 bits for >= 10)
  pushBits(bytes.length, version >= 10 ? 16 : 8)
  for (const b of bytes) {
    pushBits(b, 8)
  }

  const maxBits = spec.totalData * 8
  const terminatorLen = Math.min(4, maxBits - bits.length)
  pushBits(0, terminatorLen)

  while (bits.length % 8 !== 0) bits.push(0)

  const data = new Uint8Array(spec.totalData)
  for (let i = 0; i < bits.length / 8; i++) {
    let val = 0
    for (let b = 0; b < 8; b++) {
      val = (val << 1) | bits[i * 8 + b]
    }
    data[i] = val
  }

  const pads = [0xec, 0x11]
  for (let i = bits.length / 8, p = 0; i < spec.totalData; i++, p++) {
    data[i] = pads[p % 2]
  }

  // Split into RS blocks & interleave
  const dataBlocks: Uint8Array[] = []
  const ecBlocks: Uint8Array[] = []
  let offset = 0
  for (const blockLen of spec.blocks) {
    const block = data.subarray(offset, offset + blockLen)
    offset += blockLen
    dataBlocks.push(block)
    ecBlocks.push(rsRemainder(block, spec.ecPerBlock))
  }

  const maxDataLen = Math.max(...spec.blocks)
  const out: number[] = []
  for (let col = 0; col < maxDataLen; col++) {
    for (const block of dataBlocks) {
      if (col < block.length) out.push(block[col])
    }
  }
  for (let col = 0; col < spec.ecPerBlock; col++) {
    for (const ec of ecBlocks) {
      out.push(ec[col])
    }
  }
  return new Uint8Array(out)
}

export function generateQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text)
  let version = 1
  while (version <= 10 && bytes.length > VERSION_CAPACITIES_M[version]) {
    version++
  }
  if (version > 10) {
    throw new Error('Value exceeds supported QR capacity')
  }

  const size = version * 4 + 17
  const modules: Array<Array<boolean | null>> = Array.from({ length: size }, () =>
    Array<boolean | null>(size).fill(null)
  )
  const reserved: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false))

  const setFixed = (r: number, c: number, dark: boolean): void => {
    if (r < 0 || r >= size || c < 0 || c >= size) return
    modules[r][c] = dark
    reserved[r][c] = true
  }

  const placeFinder = (top: number, left: number): void => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = top + r
        const cc = left + c
        if (rr < 0 || rr >= size || cc < 0 || cc >= size) continue
        const inBorder = r === -1 || r === 7 || c === -1 || c === 7
        const dark =
          !inBorder &&
          (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4))
        setFixed(rr, cc, dark)
      }
    }
  }

  placeFinder(0, 0)
  placeFinder(0, size - 7)
  placeFinder(size - 7, 0)

  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0
    if (!reserved[6][i]) setFixed(6, i, dark)
    if (!reserved[i][6]) setFixed(i, 6, dark)
  }

  // Alignment patterns
  const align = ALIGNMENT_POSITIONS[version]
  for (const ar of align) {
    for (const ac of align) {
      if (reserved[ar][ac]) continue
      for (let r = -2; r <= 2; r++) {
        for (let c = -2; c <= 2; c++) {
          const dark = Math.abs(r) === 2 || Math.abs(c) === 2 || (r === 0 && c === 0)
          setFixed(ar + r, ac + c, dark)
        }
      }
    }
  }

  // Reserve format info + dark module
  setFixed(4 * version + 9, 8, true)
  for (let i = 0; i < 9; i++) {
    if (!reserved[8][i]) reserved[8][i] = true
    if (!reserved[i][8]) reserved[i][8] = true
  }
  for (let i = 0; i < 8; i++) {
    reserved[8][size - 1 - i] = true
    reserved[size - 1 - i][8] = true
  }

  if (version >= 7) {
    const vBits = VERSION_INFO_BITS[version]
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1
      const a = Math.floor(i / 3)
      const b = size - 11 + (i % 3)
      setFixed(a, b, bit)
      setFixed(b, a, bit)
    }
  }

  // Place data codewords in zig-zag
  const codewords = encodeBitsToCodewords(bytes, version)
  const bitStream: boolean[] = []
  for (const cw of codewords) {
    for (let b = 7; b >= 0; b--) {
      bitStream.push(((cw >>> b) & 1) === 1)
    }
  }

  let bitIdx = 0
  let up = true
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let step = 0; step < size; step++) {
      const r = up ? size - 1 - step : step
      for (let dc = 0; dc < 2; dc++) {
        const c = right - dc
        if (!reserved[r][c]) {
          modules[r][c] = bitIdx < bitStream.length ? bitStream[bitIdx++] : false
        }
      }
    }
    up = !up
  }

  const maskFns = [
    (r: number, c: number) => (r + c) % 2 === 0,
    (r: number) => r % 2 === 0,
    (_r: number, c: number) => c % 3 === 0,
    (r: number, c: number) => (r + c) % 3 === 0,
    (r: number, c: number) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r: number, c: number) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r: number, c: number) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r: number, c: number) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
  ]

  const applyFormat = (grid: boolean[][], maskIdx: number): void => {
    const f = FORMAT_INFO_M[maskIdx]
    for (let i = 0; i < 15; i++) {
      const bit = ((f >>> i) & 1) === 1
      if (i < 6) grid[i][8] = bit
      else if (i < 8) grid[i + 1][8] = bit
      else grid[size - 15 + i][8] = bit

      if (i < 8) grid[8][size - 1 - i] = bit
      else if (i < 9) grid[8][15 - i] = bit
      else grid[8][15 - i - 1] = bit
    }
  }

  let bestScore = Infinity
  let bestGrid: boolean[][] = []

  for (let m = 0; m < 8; m++) {
    const grid = modules.map((row, r) =>
      row.map((val, c) => {
        const dark = Boolean(val)
        return reserved[r][c] ? dark : maskFns[m](r, c) ? !dark : dark
      })
    )
    applyFormat(grid, m)

    let score = 0
    for (let r = 0; r < size; r++) {
      let runLen = 1
      for (let c = 1; c < size; c++) {
        if (grid[r][c] === grid[r][c - 1]) {
          runLen++
          if (runLen === 5) score += 3
          else if (runLen > 5) score += 1
        } else {
          runLen = 1
        }
      }
    }
    for (let c = 0; c < size; c++) {
      let runLen = 1
      for (let r = 1; r < size; r++) {
        if (grid[r][c] === grid[r - 1][c]) {
          runLen++
          if (runLen === 5) score += 3
          else if (runLen > 5) score += 1
        } else {
          runLen = 1
        }
      }
    }
    if (score < bestScore) {
      bestScore = score
      bestGrid = grid
    }
  }

  return bestGrid
}

export function downloadQrPng(value: string, filename = 'portable-cloud-qr.png', size = 512): void {
  const matrix = generateQrMatrix(value)
  const dim = matrix.length
  const quiet = 4
  const totalModules = dim + quiet * 2
  const scale = Math.max(4, Math.floor(size / totalModules))
  const canvasSize = totalModules * scale

  const canvas = document.createElement('canvas')
  canvas.width = canvasSize
  canvas.height = canvasSize
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvasSize, canvasSize)
  ctx.fillStyle = '#111111'
  for (let r = 0; r < dim; r++) {
    for (let c = 0; c < dim; c++) {
      if (matrix[r][c]) {
        ctx.fillRect((c + quiet) * scale, (r + quiet) * scale, scale, scale)
      }
    }
  }

  canvas.toBlob((blob) => {
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
    window.setTimeout(() => URL.revokeObjectURL(url), 4000)
  }, 'image/png')
}

function QrCode({ value, size = 180, className }: QrProps): JSX.Element {
  const matrix = generateQrMatrix(value)
  const dim = matrix.length
  const quiet = 2
  const viewSize = dim + quiet * 2

  const paths: string[] = []
  for (let r = 0; r < dim; r++) {
    for (let c = 0; c < dim; c++) {
      if (matrix[r][c]) {
        paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`)
      }
    }
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${viewSize} ${viewSize}`}
      className={className}
      role="img"
      aria-label="QR Code for sharing link"
      style={{ background: '#ffffff', borderRadius: 8 }}
    >
      <rect x={0} y={0} width={viewSize} height={viewSize} fill="#ffffff" />
      <path d={paths.join('')} fill="#111111" />
    </svg>
  )
}

export default QrCode
