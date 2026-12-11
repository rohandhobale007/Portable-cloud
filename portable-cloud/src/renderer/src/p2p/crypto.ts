// Web Crypto API (AES-256-GCM + SHA-256) implementation per guidelines.md Section 9

export async function generateCryptoKey(): Promise<{ key: CryptoKey; rawKeyHex: string }> {
  const rawKey = window.crypto.getRandomValues(new Uint8Array(32))
  const key = await window.crypto.subtle.importKey(
    'raw',
    rawKey,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  )
  const rawKeyHex = Array.from(rawKey)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
  return { key, rawKeyHex }
}

export async function importKeyFromHex(rawKeyHex: string): Promise<CryptoKey> {
  const bytes = new Uint8Array(
    rawKeyHex.match(/../g)?.map((h) => parseInt(h, 16)) || []
  )
  return window.crypto.subtle.importKey(
    'raw',
    bytes,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  )
}

export function generateNoncePrefix(): Uint8Array {
  return window.crypto.getRandomValues(new Uint8Array(4))
}

export function buildNonce(noncePrefix: Uint8Array, reqId: number, seq: number): Uint8Array {
  const nonce = new Uint8Array(12)
  nonce.set(noncePrefix, 0)
  const view = new DataView(nonce.buffer)
  view.setUint32(4, reqId, false) // Big-endian
  view.setUint32(8, seq, false)   // Big-endian
  return nonce
}

export async function encryptChunk(
  key: CryptoKey,
  noncePrefix: Uint8Array,
  reqId: number,
  seq: number,
  plaintext: Uint8Array
): Promise<Uint8Array> {
  const nonce = buildNonce(noncePrefix, reqId, seq)
  const aad = new Uint8Array(4)
  new DataView(aad.buffer).setUint32(0, seq, false)

  const ciphertextBuffer = await window.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: nonce as any,
      additionalData: aad as any,
      tagLength: 128
    },
    key,
    plaintext as any
  )

  // Package frame: [4 bytes reqId][4 bytes seq][ciphertext + 16-byte GCM tag]
  const framed = new Uint8Array(8 + ciphertextBuffer.byteLength)
  const view = new DataView(framed.buffer)
  view.setUint32(0, reqId, false)
  view.setUint32(4, seq, false)
  framed.set(new Uint8Array(ciphertextBuffer), 8)
  return framed
}

export async function decryptChunk(
  key: CryptoKey,
  noncePrefix: Uint8Array,
  framedChunk: Uint8Array
): Promise<{ reqId: number; seq: number; plaintext: Uint8Array }> {
  if (framedChunk.byteLength < 8 + 16) {
    throw new Error('Framed chunk is too short')
  }

  const view = new DataView(framedChunk.buffer, framedChunk.byteOffset, 8)
  const reqId = view.getUint32(0, false)
  const seq = view.getUint32(4, false)

  const ciphertext = framedChunk.subarray(8)
  const nonce = buildNonce(noncePrefix, reqId, seq)
  const aad = new Uint8Array(4)
  new DataView(aad.buffer).setUint32(0, seq, false)

  const decryptedBuffer = await window.crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: nonce as any,
      additionalData: aad as any,
      tagLength: 128
    },
    key,
    ciphertext as any
  )

  return {
    reqId,
    seq,
    plaintext: new Uint8Array(decryptedBuffer)
  }
}

export async function calculateSha256(data: Uint8Array): Promise<string> {
  const hashBuf = await window.crypto.subtle.digest('SHA-256', data as any)
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function hexToBytes(hex: string): Uint8Array {
  if (!/^[0-9a-f]+$/i.test(hex) || hex.length % 2 !== 0) {
    throw new Error('Invalid hex string')
  }
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}

export async function encryptAuthProof(
  key: CryptoKey,
  payloadJson: string
): Promise<{ iv: string; ciphertext: string }> {
  const iv = window.crypto.getRandomValues(new Uint8Array(12))
  const plaintext = new TextEncoder().encode(payloadJson)
  const encrypted = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as any, tagLength: 128 },
    key,
    plaintext as any
  )
  return {
    iv: bytesToHex(iv),
    ciphertext: bytesToHex(new Uint8Array(encrypted))
  }
}

export async function decryptAuthProof(
  key: CryptoKey,
  ivHex: string,
  ciphertextHex: string
): Promise<string> {
  const iv = hexToBytes(ivHex)
  if (iv.byteLength !== 12) throw new Error('Invalid auth IV')
  const ciphertext = hexToBytes(ciphertextHex)
  if (ciphertext.byteLength < 16 || ciphertext.byteLength > 2048) {
    throw new Error('Invalid auth ciphertext')
  }
  const decrypted = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as any, tagLength: 128 },
    key,
    ciphertext as any
  )
  return new TextDecoder().decode(decrypted)
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
])

export class IncrementalSha256 {
  private state = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
  ])
  private buffer = new Uint8Array(64)
  private bufferLen = 0
  private totalBytes = 0
  private w = new Uint32Array(64)

  public update(chunk: Uint8Array): void {
    let offset = 0
    this.totalBytes += chunk.length
    if (this.bufferLen > 0) {
      const take = Math.min(64 - this.bufferLen, chunk.length)
      this.buffer.set(chunk.subarray(0, take), this.bufferLen)
      this.bufferLen += take
      offset += take
      if (this.bufferLen === 64) {
        this.compress(this.buffer, 0)
        this.bufferLen = 0
      }
    }
    while (offset + 64 <= chunk.length) {
      this.compress(chunk, offset)
      offset += 64
    }
    if (offset < chunk.length) {
      this.buffer.set(chunk.subarray(offset), 0)
      this.bufferLen = chunk.length - offset
    }
  }

  public digestHex(): string {
    const bitLen = BigInt(this.totalBytes) * 8n
    this.buffer[this.bufferLen++] = 0x80
    if (this.bufferLen > 56) {
      this.buffer.fill(0, this.bufferLen, 64)
      this.compress(this.buffer, 0)
      this.bufferLen = 0
    }
    this.buffer.fill(0, this.bufferLen, 56)
    const view = new DataView(this.buffer.buffer)
    view.setBigUint64(56, bitLen, false)
    this.compress(this.buffer, 0)

    let hex = ''
    for (let i = 0; i < 8; i++) {
      hex += this.state[i].toString(16).padStart(8, '0')
    }
    return hex
  }

  private compress(block: Uint8Array, offset: number): void {
    const w = this.w
    for (let i = 0; i < 16; i++) {
      const p = offset + i * 4
      w[i] = ((block[p] << 24) | (block[p + 1] << 16) | (block[p + 2] << 8) | block[p + 3]) >>> 0
    }
    for (let i = 16; i < 64; i++) {
      const s0 = (rotR(w[i - 15], 7) ^ rotR(w[i - 15], 18) ^ (w[i - 15] >>> 3)) >>> 0
      const s1 = (rotR(w[i - 2], 17) ^ rotR(w[i - 2], 19) ^ (w[i - 2] >>> 10)) >>> 0
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0
    }

    let [a, b, c, d, e, f, g, h] = this.state
    for (let i = 0; i < 64; i++) {
      const S1 = (rotR(e, 6) ^ rotR(e, 11) ^ rotR(e, 25)) >>> 0
      const ch = ((e & f) ^ (~e & g)) >>> 0
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0
      const S0 = (rotR(a, 2) ^ rotR(a, 13) ^ rotR(a, 22)) >>> 0
      const maj = ((a & b) ^ (a & c) ^ (b & c)) >>> 0
      const temp2 = (S0 + maj) >>> 0

      h = g
      g = f
      f = e
      e = (d + temp1) >>> 0
      d = c
      c = b
      b = a
      a = (temp1 + temp2) >>> 0
    }

    this.state[0] = (this.state[0] + a) >>> 0
    this.state[1] = (this.state[1] + b) >>> 0
    this.state[2] = (this.state[2] + c) >>> 0
    this.state[3] = (this.state[3] + d) >>> 0
    this.state[4] = (this.state[4] + e) >>> 0
    this.state[5] = (this.state[5] + f) >>> 0
    this.state[6] = (this.state[6] + g) >>> 0
    this.state[7] = (this.state[7] + h) >>> 0
  }
}

function rotR(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits))
}

export async function generateEcdhKeyPair(): Promise<CryptoKeyPair> {
  return window.crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits'])
}

export async function exportPublicKeyJwk(publicKey: CryptoKey): Promise<JsonWebKey> {
  return window.crypto.subtle.exportKey('jwk', publicKey)
}

export async function deriveKeyWrapKey(
  privateKey: CryptoKey,
  peerPubJwk: JsonWebKey,
  contextInfo: string
): Promise<CryptoKey> {
  const peerPub = await window.crypto.subtle.importKey(
    'jwk',
    peerPubJwk,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  )
  const sharedBits = await window.crypto.subtle.deriveBits(
    { name: 'ECDH', public: peerPub },
    privateKey,
    256
  )
  const hkdfKey = await window.crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey'])
  const enc = new TextEncoder()
  return window.crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: enc.encode('PortableCloud-ECDH-Wrap-v1'),
      info: enc.encode(contextInfo)
    },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

export async function wrapRoomKeyHex(
  wrappingKey: CryptoKey,
  roomKeyHex: string,
  aadText: string
): Promise<{ iv: string; wrappedKey: string }> {
  const iv = window.crypto.getRandomValues(new Uint8Array(12))
  const enc = new TextEncoder()
  const ciphertext = await window.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(aadText), tagLength: 128 },
    wrappingKey,
    enc.encode(roomKeyHex)
  )
  return { iv: bytesToHex(iv), wrappedKey: bytesToHex(new Uint8Array(ciphertext)) }
}

export async function wrapRoomKeyHexWithBytes(
  wrapKeyBytes: Uint8Array,
  roomKeyHex: string,
  aadText: string
): Promise<{ iv: string; wrappedKey: string }> {
  const key = await window.crypto.subtle.importKey(
    'raw',
    wrapKeyBytes as any,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  )
  return wrapRoomKeyHex(key, roomKeyHex, aadText)
}

export async function unwrapRoomKeyHex(
  wrappingKey: CryptoKey,
  ivHex: string,
  wrappedKeyHex: string,
  aadText: string
): Promise<string> {
  const iv = hexToBytes(ivHex)
  if (iv.byteLength !== 12) throw new Error('Invalid key-wrap IV')
  const ciphertext = hexToBytes(wrappedKeyHex)
  const plain = await window.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as any, additionalData: new TextEncoder().encode(aadText), tagLength: 128 },
    wrappingKey,
    ciphertext as any
  )
  const keyHex = new TextDecoder().decode(plain)
  if (!/^[0-9a-f]{64}$/i.test(keyHex)) throw new Error('Unwrapped key format is invalid')
  return keyHex.toLowerCase()
}

export async function createRoomProof(key: CryptoKey, nonceHex: string): Promise<string> {
  const nonce = new Uint8Array(nonceHex.match(/../g)!.map((value) => parseInt(value, 16)))
  const aad = new TextEncoder().encode('PortableCloud-room-auth-v1')
  const proof = new Uint8Array(await window.crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad, tagLength: 128 }, key, new Uint8Array()))
  return Array.from(proof, (value) => value.toString(16).padStart(2, '0')).join('')
}

export async function verifyRoomProof(key: CryptoKey, nonceHex: string, proofHex: string): Promise<boolean> {
  try {
    const nonce = new Uint8Array(nonceHex.match(/../g)!.map((value) => parseInt(value, 16)))
    const proof = new Uint8Array(proofHex.match(/../g)!.map((value) => parseInt(value, 16)))
    const aad = new TextEncoder().encode('PortableCloud-room-auth-v1')
    const plain = await window.crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce, additionalData: aad, tagLength: 128 }, key, proof)
    return plain.byteLength === 0
  } catch { return false }
}
