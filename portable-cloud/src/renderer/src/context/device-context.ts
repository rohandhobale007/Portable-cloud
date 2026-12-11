import { createContext } from 'react'
import { Device } from '../data/Device'

export interface DeviceContextType {
  devices: Device[]
  activeDevice: Device | null
  setActiveDevice: (device: Device | null) => void
  hasOnlineDevices: boolean
  onlineDevices: Device[]
  offlineDevices: Device[]
  refreshDevices: () => Promise<void>
  addStorageFolder: () => Promise<boolean>
  removeStorageFolder: (rootPath: string) => Promise<void>
  isScanning: boolean
  scanError: string | null
  isLoadingFiles: boolean
}

export const DeviceContext = createContext<DeviceContextType | undefined>(undefined)
