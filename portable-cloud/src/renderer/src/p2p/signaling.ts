import { SignalingMessage } from './types'
import { getWebSocketSignalingUrl } from './config'

export type SignalingEventHandler = (msg: SignalingMessage) => void

export class SignalingClient {
  private ws: WebSocket | null = null
  private pingInterval: number | null = null
  private handlers: Set<SignalingEventHandler> = new Set()
  private isExplicitlyClosed = false

  public myPeerId: string | null = null
  public role: 'host' | 'viewer' | null = null

  constructor(
    private httpSignalingUrl: string,
    private roomId: string,
    private token: string,
    private expiresAt: number,
    private keyCommitment: string,
    private peerRole: 'host' | 'viewer',
    private neverExpire = false
  ) {}

  public connect(): Promise<void> {
    this.isExplicitlyClosed = false
    const wsUrl = getWebSocketSignalingUrl(this.httpSignalingUrl, this.roomId, this.token, this.expiresAt, this.keyCommitment, this.peerRole, this.neverExpire)

    return new Promise((resolve, reject) => {
      let resolved = false
      const timeout = window.setTimeout(() => {
        if (!resolved) {
          resolved = true
          reject(new Error('Signaling connection timed out. Check your Cloudflare Worker URL in Settings.'))
          this.close()
        }
      }, 10000)

      try {
        this.ws = new WebSocket(wsUrl)
      } catch (err) {
        window.clearTimeout(timeout)
        return reject(err)
      }

      this.ws.onopen = () => {
        // Start ping heartbeat every 15s to keep WebSocket connection alive
        this.pingInterval = window.setInterval(() => {
          this.send({ t: 'ping' })
        }, 15000)
      }

      this.ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data) as SignalingMessage
          if (msg.t === 'welcome') {
            this.myPeerId = msg.id
            this.role = msg.role
            if (!resolved) {
              resolved = true
              window.clearTimeout(timeout)
              resolve()
            }
          }
          this.notifyHandlers(msg)
        } catch {
          // ignore parse error
        }
      }

      this.ws.onerror = () => {
        if (!resolved) {
          resolved = true
          window.clearTimeout(timeout)
          reject(new Error('Failed to connect to Cloudflare signaling service'))
        }
      }

      this.ws.onclose = (event) => {
        this.stopPing()
        if (!resolved) {
          resolved = true
          window.clearTimeout(timeout)
          reject(new Error(event.reason || 'Signaling room rejected or closed'))
          return
        }
        if (!this.isExplicitlyClosed) {
          // Notify disconnection
          this.notifyHandlers({ t: 'close', code: event.code, reason: event.reason })
        }
      }
    })
  }

  public send(msg: SignalingMessage): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg))
    }
  }

  public onMessage(handler: SignalingEventHandler): () => void {
    this.handlers.add(handler)
    return () => this.handlers.delete(handler)
  }

  private notifyHandlers(msg: SignalingMessage): void {
    for (const handler of this.handlers) {
      try {
        handler(msg)
      } catch (err) {
        console.error('Signaling handler error:', err)
      }
    }
  }

  private stopPing(): void {
    if (this.pingInterval !== null) {
      clearInterval(this.pingInterval)
      this.pingInterval = null
    }
  }

  public close(): void {
    this.isExplicitlyClosed = true
    this.stopPing()
    if (this.ws) {
      try {
        this.send({ t: 'close' })
        this.ws.close()
      } catch {
        // ignore
      }
      this.ws = null
    }
  }
}
