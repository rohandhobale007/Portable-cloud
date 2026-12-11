import {
  createContext,
  useContext,
  useState,
  useMemo,
  useEffect,
  useCallback,
  useRef,
  ReactNode,
  type ReactElement
} from 'react'
import { RemoteDevice } from '../data/Device'
import { FileItem } from '../data/FileItem'
import { useP2P } from './P2PContext'

interface DeviceContextType {
  devices: RemoteDevice[]
  activeDevice: RemoteDevice | null
  setActiveDevice: (device: RemoteDevice | null) => void
  getFolderPath: (deviceId: string) => string[]
  setFolderPath: (deviceId: string, folders: string[]) => void
  isLoadingFiles: boolean
  fileError: string | null
  reloadActiveDevice: () => Promise<void>
}

const DeviceContext = createContext<DeviceContextType | undefined>(undefined)

export function DeviceProvider({ children }: { children: ReactNode }): ReactElement {
  const { remoteDevices, dataChannelReady, browseRemoteDirectory } = useP2P()
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null)
  const [filesByDevice, setFilesByDevice] = useState<Record<string, FileItem[]>>({})
  const [foldersByDevice, setFoldersByDevice] = useState<Record<string, string[]>>({})
  const [isLoadingFiles, setIsLoadingFiles] = useState(false)
  const [fileError, setFileError] = useState<string | null>(null)
  const inFlightRef = useRef(new Set<string>())

  const devices = useMemo(() => {
    return remoteDevices.map((d) => {
      const files = filesByDevice[d.id]
      return files ? { ...d, files, filesLoaded: true } : d
    })
  }, [remoteDevices, filesByDevice])

  const activeDevice = useMemo(() => {
    if (devices.length === 0) return null
    if (!activeDeviceId) return devices[0]
    return devices.find((d) => d.id === activeDeviceId) || devices[0]
  }, [devices, activeDeviceId])

  const loadDeviceFiles = useCallback(
    async (device: RemoteDevice, force = false): Promise<void> => {
      if (!dataChannelReady) return
      if (!force && filesByDevice[device.id]) return
      if (inFlightRef.current.has(device.id)) return

      inFlightRef.current.add(device.id)
      setIsLoadingFiles(true)
      setFileError(null)

      try {
        const files = await browseRemoteDirectory(device, device.rootPath ?? '/')
        setFilesByDevice((prev) => ({ ...prev, [device.id]: files }))
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to load remote files'
        setFileError(msg)
      } finally {
        inFlightRef.current.delete(device.id)
        setIsLoadingFiles(false)
      }
    },
    [dataChannelReady, filesByDevice, browseRemoteDirectory]
  )

  // Clear cached directory trees and navigation state when fully disconnected
  useEffect(() => {
    if (remoteDevices.length === 0) {
      setFilesByDevice({})
      setFoldersByDevice({})
      setActiveDeviceId(null)
      setFileError(null)
    }
  }, [remoteDevices.length])

  // Clear transient fileError once DataChannel becomes ready again
  useEffect(() => {
    if (dataChannelReady) {
      setFileError(null)
    }
  }, [dataChannelReady])

  // Auto-load active device once DataChannel is open
  useEffect(() => {
    if (activeDevice && dataChannelReady && !filesByDevice[activeDevice.id] && !fileError) {
      void loadDeviceFiles(activeDevice)
    }
  }, [activeDevice, dataChannelReady, filesByDevice, fileError, loadDeviceFiles])

  const setActiveDevice = useCallback(
    (device: RemoteDevice | null): void => {
      setActiveDeviceId(device ? device.id : null)
      if (device && dataChannelReady) {
        void loadDeviceFiles(device)
      }
    },
    [dataChannelReady, loadDeviceFiles]
  )

  const reloadActiveDevice = useCallback(async (): Promise<void> => {
    if (activeDevice) {
      await loadDeviceFiles(activeDevice, true)
    }
  }, [activeDevice, loadDeviceFiles])

  const getFolderPath = useCallback(
    (deviceId: string): string[] => foldersByDevice[deviceId] ?? [],
    [foldersByDevice]
  )

  const setFolderPath = useCallback((deviceId: string, folders: string[]): void => {
    setFoldersByDevice((prev) => ({ ...prev, [deviceId]: folders }))
  }, [])

  return (
    <DeviceContext.Provider
      value={{
        devices,
        activeDevice,
        setActiveDevice,
        getFolderPath,
        setFolderPath,
        isLoadingFiles,
        fileError,
        reloadActiveDevice
      }}
    >
      {children}
    </DeviceContext.Provider>
  )
}

export function useDevices(): DeviceContextType {
  const ctx = useContext(DeviceContext)
  if (!ctx) {
    throw new Error('useDevices must be used within a DeviceProvider')
  }
  return ctx
}
