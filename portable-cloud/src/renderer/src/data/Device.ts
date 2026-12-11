export interface Device {
  id: string
  name: string
  type: 'usb' | 'ssd' | 'hdd'
  status: 'online' | 'offline'
  capacity: string
  used: string
  freeCapacity?: string
  usedPercent: number
  rootPath?: string
  serial?: string
  filesystem?: string
  lastScannedAt?: string
  files?: import('./FileItem').FileItem[]
  filesLoaded?: boolean
  removable?: boolean
  customFolder?: boolean
  health?: string
  source?: 'local' | 'remote'
  peerId?: string
  remoteRoomId?: string
  remoteDeviceId?: string
}
