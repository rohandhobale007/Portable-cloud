import { FileItem } from '../data/FileItem'
import { Device } from '../data/Device'

export interface SignalingWelcomeMessage {
  t: 'welcome'
  id: string
  peers: string[]
  role: 'host' | 'viewer'
}

export interface SignalingPeerJoinedMessage {
  t: 'peer-joined'
  id: string
  role: 'host' | 'viewer'
}

export interface SignalingPeerLeftMessage {
  t: 'peer-left'
  id: string
  temporary?: boolean
}

export interface SignalingSignalMessage {
  t: 'signal'
  from?: string
  to?: string
  type: 'offer' | 'answer' | 'ice'
  data: RTCSessionDescriptionInit | RTCIceCandidateInit
}

export interface SignalingHostInfoMessage {
  t: 'host-info'
  from?: string
  devices: Device[]
}

export interface PublicHostDevice {
  id: string
  name: string
  type: Device['type']
  capacity: string
  used: string
  usedPercent: number
}

export type SignalingMessage =
  | SignalingWelcomeMessage
  | SignalingPeerJoinedMessage
  | SignalingPeerLeftMessage
  | SignalingSignalMessage
  | SignalingHostInfoMessage
  | { t: 'ready'; from?: string }
  | { t: 'kick'; to: string }
  | { t: 'ping' }
  | { t: 'pong' }
  | { t: 'close'; from?: string; code?: number; reason?: string }

// Browse Protocol Frame Types (over RTCDataChannel "browse")
export interface BrowseLsRequest {
  t: 'ls'
  reqId: number
  deviceId: string
  path: string
}

export interface BrowseLsResponse {
  t: 'ls-res'
  reqId: number
  items: FileItem[]
  error?: string
}

export interface BrowseLsPreparingResponse {
  t: 'ls-preparing'
  reqId: number
}

export interface BrowseLsResPartResponse {
  t: 'ls-res-part'
  reqId: number
  index: number
  total: number
  data: string
}

export interface BrowseFileMetaRequest {
  t: 'file-meta'
  reqId: number
  deviceId: string
  path: string
}

export interface BrowseFileMetaResponse {
  t: 'file-meta-res'
  reqId: number
  name: string
  size: number
  modified: string
  sha256?: string
  error?: string
}

export interface BrowseFileGetRequest {
  t: 'file-get'
  reqId: number
  deviceId: string
  path: string
  chunkSize?: number
  offset?: number
  length?: number
  preview?: boolean
}

export interface BrowseFileStartResponse {
  t: 'file-start'
  reqId: number
  size: number
  totalSize?: number
  offset?: number
  totalChunks: number
  chunkSize: number
  noncePrefix: string
  sha256: string
}

export interface BrowseFilePreparingResponse {
  t: 'file-preparing'
  reqId: number
}

export interface BrowseFileEndResponse {
  t: 'file-end'
  reqId: number
  sha256: string
}

export interface BrowseFileCancelRequest {
  t: 'file-cancel'
  reqId: number
}

export interface BrowseErrorResponse {
  t: 'error'
  reqId: number
  code: string
  message: string
}

export interface BrowseAuthChallenge {
  t: 'auth-challenge'
  nonce: string
  roomId: string
  peerId: string
}

export interface BrowseAuthResponse {
  t: 'auth-response'
  iv: string
  ciphertext: string
}

export interface BrowseAuthOk {
  t: 'auth-ok'
}

export interface BrowseAuthError {
  t: 'auth-error'
  message: string
}

export interface BrowseKeyRequest {
  t: 'key-req'
  pubJwk?: JsonWebKey
  x25519Pub?: string
}

export interface BrowseKeyResponse {
  t: 'key-res'
  pubJwk?: JsonWebKey
  x25519Pub?: string
  iv: string
  wrappedKey: string
}

export interface BrowseDriveRemoved {
  t: 'drive-removed'
  deviceId: string
  deviceName: string
  reason?: string
}

export interface BrowseVideoProbeRequest {
  t: 'video-probe'
  reqId: number
  deviceId: string
  path: string
}

export interface BrowseVideoProbeResponse {
  t: 'video-probe-res'
  reqId: number
  ffprobeAvailable?: boolean
  container?: string
  videoCodec?: string
  videoProfile?: string
  audioCodec?: string
  durationSec?: number
  width?: number
  height?: number
  error?: string
}

export interface BrowseVideoThumbRequest {
  t: 'video-thumb'
  reqId: number
  deviceId: string
  path: string
}

export interface BrowseVideoThumbResponse {
  t: 'video-thumb-res'
  reqId: number
  mimeType?: 'image/jpeg'
  dataBase64?: string
  error?: string
}

export interface BrowseVideoPreviewRequest {
  t: 'video-preview'
  reqId: number
  deviceId: string
  path: string
}

export interface BrowseVideoPreviewResponse {
  t: 'video-preview-res'
  reqId: number
  ffmpegAvailable?: boolean
  ready?: boolean
  previewSize?: number
  mimeType?: 'video/mp4'
  error?: string
}

export interface BrowsePhotoThumbRequest {
  t: 'photo-thumb'
  reqId: number
  deviceId: string
  path: string
  size?: 'sm' | 'md'
}

export interface BrowsePhotoThumbResponse {
  t: 'photo-thumb-res'
  reqId: number
  mimeType?: 'image/jpeg'
  dataBase64?: string
  error?: string
}

export type BrowseControlFrame =
  | BrowseLsRequest
  | BrowseLsResponse
  | BrowseLsPreparingResponse
  | BrowseLsResPartResponse
  | BrowseFileMetaRequest
  | BrowseFileMetaResponse
  | BrowseFileGetRequest
  | BrowseFilePreparingResponse
  | BrowseFileStartResponse
  | BrowseFileEndResponse
  | BrowseFileCancelRequest
  | BrowseErrorResponse
  | BrowseAuthChallenge
  | BrowseAuthResponse
  | BrowseAuthOk
  | BrowseAuthError
  | BrowseKeyRequest
  | BrowseKeyResponse
  | BrowseDriveRemoved
  | BrowseVideoProbeRequest
  | BrowseVideoProbeResponse
  | BrowseVideoThumbRequest
  | BrowseVideoThumbResponse
  | BrowseVideoPreviewRequest
  | BrowseVideoPreviewResponse
  | BrowsePhotoThumbRequest
  | BrowsePhotoThumbResponse
  | { t: 'host-info'; devices: PublicHostDevice[] }

