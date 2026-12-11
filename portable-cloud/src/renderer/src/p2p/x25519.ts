/**
 * Pure-TypeScript RFC 7748 X25519 + HMAC-SHA256 / HKDF-SHA256.
 * Works identically in HTTPS WebCrypto AND non-secure HTTP LAN contexts (where crypto.subtle is unavailable).
 */
import { IncrementalSha256 } from './crypto'

const P25519 = (1n << 255n) - 19n
const A24 = 121665n

function modP(a: bigint): bigint {
  const r = a % P25519
  return r >= 0n ? r : r + P25519
}

function invModP(z: bigint): bigint {
  let base = modP(z)
  let exp = P25519 - 2n
  let res = 1n
  while (exp > 0n) {
    if ((exp & 1n) === 1n) {
      res = (res * base) % P25519
    }
    base = (base * base) % P25519
    exp >>= 1n
  }
  return res
}

function decodeLittleEndian(bytes: Uint8Array): bigint {
  let out = 0n
  for (let i = 31; i >= 0; i--) {
    out = (out << 8n) | BigInt(bytes[i])
  }
  return out
}

function encodeLittleEndian(u: bigint): Uint8Array {
  const out = new Uint8Array(32)
  let v = modP(u)
  for (let i = 0; i < 32; i++) {
    out[i] = Number(v & 0xffn)
    v >>= 8n
  }
  return out
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

export function hexToBytes(hex: string): Uint8Array {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) {
    throw new Error('Invalid hex string')
  }
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}

export function sha256Bytes(data: Uint8Array): Uint8Array {
  const h = new IncrementalSha256()
  h.update(data)
  return hexToBytes(h.digestHex())
}

export function sha256HexSync(data: Uint8Array): string {
  const h = new IncrementalSha256()
  h.update(data)
  return h.digestHex()
}

export function hmacSha256(key: Uint8Array, message: Uint8Array): Uint8Array {
  const blockSize = 64
  const k = key.length > blockSize ? sha256Bytes(key) : key
  const oPad = new Uint8Array(blockSize)
  const iPad = new Uint8Array(blockSize)
  oPad.fill(0x5c)
  iPad.fill(0x36)
  for (let i = 0; i < k.length; i++) {
    oPad[i] ^= k[i]
    iPad[i] ^= k[i]
  }
  const innerHasher = new IncrementalSha256()
  innerHasher.update(iPad)
  innerHasher.update(message)
  const innerHash = hexToBytes(innerHasher.digestHex())

  const outerHasher = new IncrementalSha256()
  outerHasher.update(oPad)
  outerHasher.update(innerHash)
  return hexToBytes(outerHasher.digestHex())
}

export function hkdfSha256(
  ikm: Uint8Array,
  salt: Uint8Array,
  info: Uint8Array,
  length = 32
): Uint8Array {
  const prk = hmacSha256(salt.length > 0 ? salt : new Uint8Array(32), ikm)
  const n = Math.ceil(length / 32)
  const okm = new Uint8Array(n * 32)
  let prev = new Uint8Array(0)
  for (let i = 1; i <= n; i++) {
    const input = new Uint8Array(prev.length + info.length + 1)
    input.set(prev, 0)
    input.set(info, prev.length)
    input[prev.length + info.length] = i
    prev = hmacSha256(prk, input) as Uint8Array<ArrayBuffer>
    okm.set(prev, (i - 1) * 32)
  }
  return okm.subarray(0, length)
}

export function x25519(scalar: Uint8Array, uBytes: Uint8Array): Uint8Array {
  if (scalar.length !== 32 || uBytes.length !== 32) {
    throw new Error('X25519 keys must be 32 bytes')
  }
  const kBytes = new Uint8Array(scalar)
  kBytes[0] &= 248
  kBytes[31] &= 127
  kBytes[31] |= 64
  const k = decodeLittleEndian(kBytes)

  const uCopy = new Uint8Array(uBytes)
  uCopy[31] &= 127
  const x1 = decodeLittleEndian(uCopy) % P25519

  let x2 = 1n
  let z2 = 0n
  let x3 = x1
  let z3 = 1n
  let swap = 0n

  for (let t = 254n; t >= 0n; t--) {
    const kt = (k >> t) & 1n
    swap ^= kt
    if (swap === 1n) {
      ;[x2, x3] = [x3, x2]
      ;[z2, z3] = [z3, z2]
    }
    swap = kt

    const A = modP(x2 + z2)
    const AA = modP(A * A)
    const B = modP(x2 - z2)
    const BB = modP(B * B)
    const E = modP(AA - BB)
    const C = modP(x3 + z3)
    const D = modP(x3 - z3)
    const DA = modP(D * A)
    const CB = modP(C * B)

    const sum = modP(DA + CB)
    x3 = modP(sum * sum)
    const diff = modP(DA - CB)
    z3 = modP(x1 * modP(diff * diff))
    x2 = modP(AA * BB)
    z2 = modP(E * modP(AA + modP(A24 * E)))
  }

  if (swap === 1n) {
    ;[x2, x3] = [x3, x2]
    ;[z2, z3] = [z3, z2]
  }

  const shared = modP(x2 * invModP(z2))
  return encodeLittleEndian(shared)
}

export function generateX25519KeyPair(): { privateKey: Uint8Array; publicKeyHex: string } {
  const privateKey = globalThis.crypto.getRandomValues(new Uint8Array(32))
  const basePoint = new Uint8Array(32)
  basePoint[0] = 9
  const publicKey = x25519(privateKey, basePoint)
  return { privateKey, publicKeyHex: bytesToHex(publicKey) }
}

export function deriveX25519WrapKeyBytes(
  privateKey: Uint8Array,
  peerPublicHex: string,
  contextInfo: string
): Uint8Array {
  const peerPub = hexToBytes(peerPublicHex)
  const shared = x25519(privateKey, peerPub)
  // Reject all-zero small-subgroup output
  let nonZero = 0
  for (const b of shared) nonZero |= b
  if (nonZero === 0) {
    throw new Error('Invalid peer X25519 public key')
  }
  const enc = new TextEncoder()
  return hkdfSha256(shared, enc.encode('PortableCloud-X25519-Wrap-v1'), enc.encode(contextInfo), 32)
}
