import { FileItem } from './FileItem'

export interface RemoteDevice {
  id: string
  remoteDeviceId: string
  name: string
  type: 'usb' | 'ssd' | 'hdd'
  status: 'online' | 'offline'
  capacity: string
  used: string
  usedPercent: number
  rootPath?: string
  files?: FileItem[]
  filesLoaded?: boolean
  source: 'remote'
  peerId: string
}
