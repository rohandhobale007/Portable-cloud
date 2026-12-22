const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

function loadPeerManager(relativePath) {
  const filename = path.resolve(__dirname, relativePath)
  const source = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText
  const module = { exports: {} }
  new Function('exports', 'require', 'module', source)(module.exports, require, module)
  return module.exports.PeerManager
}

for (const [label, file] of [
  ['desktop', '../src/renderer/src/p2p/peers.ts'],
  ['mobile', '../../mobile-view/src/p2p/peers.ts']
]) {
  test(`${label}: early ICE survives the offer and restart generations are not deduplicated`, async () => {
    const connections = []
    global.RTCPeerConnection = class {
      connectionState = 'new'
      remoteDescription = null
      candidates = []
      constructor() { connections.push(this) }
      async setRemoteDescription(description) { this.remoteDescription = description }
      async addIceCandidate(candidate) { this.candidates.push(candidate) }
      async createAnswer() { return { type: 'answer', sdp: 'answer' } }
      async setLocalDescription() {}
      close() {}
    }
    global.RTCSessionDescription = class { constructor(value) { Object.assign(this, value) } }
    global.RTCIceCandidate = class { constructor(value) { Object.assign(this, value) } }
    const PeerManager = loadPeerManager(file)
    const sent = []
    const manager = new PeerManager({ send: (message) => sent.push(message) }, [], {
      onDataChannelReady() {}, onDataChannelClose() {}, onBinaryChunk() {}, onControlMessage() {}
    })
    const candidate = { candidate: 'candidate:1', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: 'first' }
    const signal = (data) => ({ t: 'signal', type: 'ice', from: 'host', data })
    await manager.handleSignal(signal(candidate))
    await manager.handleSignal({ t: 'signal', type: 'offer', from: 'host', data: { type: 'offer', sdp: 'offer' } })
    assert.equal(connections[0].candidates.length, 1)
    assert.equal(sent[0].type, 'answer')
    await manager.handleSignal(signal(candidate))
    assert.equal(connections[0].candidates.length, 1)
    await manager.handleSignal(signal({ ...candidate, usernameFragment: 'restart' }))
    assert.equal(connections[0].candidates.length, 2)
    manager.closeAll()
  })
}
