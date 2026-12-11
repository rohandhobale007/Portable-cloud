import { useState, ReactNode, useMemo, useEffect, useCallback, useRef } from 'react'
import { Device } from '../data/Device'
import { DeviceContext } from './device-context'
import { useP2P } from '../p2p/useP2P'

export function DeviceProvider({ children }: { children: ReactNode }): JSX.Element {
  const { remoteDevices, browseRemoteDirectory, syncAvailableLocalDrives } = useP2P()
  const [localDevices, setLocalDevices] = useState<Device[]>([])
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null)
  const [isScanning, setIsScanning] = useState(false)
  const [scanError, setScanError] = useState<string | null>(null)
  const [isLoadingFiles, setIsLoadingFiles] = useState(false)
  const scanPromise = useRef<Promise<void> | null>(null)
  const activeDeviceIdRef = useRef<string | null>(null)
  const loadedFiles = useRef(new Map<string, import('../data/FileItem').FileItem[]>())
  const fileScans = useRef(new Set<string>())

  // Merge local drives and remote P2P online drives
  const allDevices = useMemo(() => {
    return [...localDevices, ...remoteDevices]
  }, [localDevices, remoteDevices])

  // Attach cached loaded files to devices
  const devices = useMemo(() => {
    return allDevices.map((d) => {
      const cached = loadedFiles.current.get(d.id)
      return cached ? { ...d, files: cached, filesLoaded: true } : d
    })
  }, [allDevices])

  const loadDeviceFiles = useCallback(async (device: Device): Promise<void> => {
    if (loadedFiles.current.has(device.id) || fileScans.current.has(device.id)) return
    fileScans.current.add(device.id)
    if (activeDeviceIdRef.current === device.id) setIsLoadingFiles(true)
    try {
      let files: import('../data/FileItem').FileItem[] = []
      if (device.source === 'remote') {
        files = await browseRemoteDirectory(device, device.rootPath ?? '/')
      } else {
        files = await window.deviceApi.scanFiles(device.rootPath ?? device.id)
      }
      loadedFiles.current.set(device.id, files)
      setLocalDevices((prev) => prev.map((item) => item.id === device.id ? { ...item, files, filesLoaded: true } : item))
    } catch (error) {
      console.error(`Could not read files from ${device.name}`, error)
    } finally {
      fileScans.current.delete(device.id)
      if (activeDeviceIdRef.current === device.id) setIsLoadingFiles(false)
    }
  }, [browseRemoteDirectory])

  const refreshDevices = useCallback((): Promise<void> => {
    if (scanPromise.current) return scanPromise.current
    setIsScanning(true)
    setScanError(null)
    const currentScan = (async (): Promise<void> => {
      try {
        const scanDevices = window.deviceApi?.scanDevices
        if (typeof scanDevices !== 'function') {
          throw new Error('The desktop preload bridge is unavailable. Restart the application after reinstalling it.')
        }
        const result = await scanDevices()
        const found = result as Device[]
        setLocalDevices(found.map((device) => {
          const files = loadedFiles.current.get(device.id)
          return files ? { ...device, files, filesLoaded: true } : device
        }))

        // Maintain selection or select first available
        if (!activeDeviceIdRef.current && found.length > 0) {
          const first = found[0]
          activeDeviceIdRef.current = first.id
          setActiveDeviceId(first.id)
          void loadDeviceFiles(first)
        }

        const connectedIds = new Set(found.filter((d) => d.status === 'online').map((device) => device.id))
        syncAvailableLocalDrives(found.filter((d) => d.status === 'online'))
        // Keep remote drives in loadedFiles cache too
        for (const [id] of loadedFiles.current) {
          if (!connectedIds.has(id) && !id.startsWith('remote_')) {
            loadedFiles.current.delete(id)
          }
        }
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error)
        setScanError(message)
        console.error('Could not scan connected devices:', message, error)
      } finally {
        setIsScanning(false)
        scanPromise.current = null
      }
    })()
    scanPromise.current = currentScan
    return currentScan
  }, [loadDeviceFiles])

  useEffect(() => {
    void refreshDevices()
    const mountWatchTimer = window.setInterval(() => {
      void window.deviceApi?.checkMounts?.().then((res) => {
        if (res?.changed) void refreshDevices()
      }).catch(() => {})
    }, 2000)
    const fullScanTimer = window.setInterval(() => void refreshDevices(), 10000)
    const onFocus = (): void => void refreshDevices()
    window.addEventListener('focus', onFocus)
    return () => {
      window.clearInterval(mountWatchTimer)
      window.clearInterval(fullScanTimer)
      window.removeEventListener('focus', onFocus)
    }
  }, [refreshDevices])

  // Automatically select remote device when it first connects if no local drives exist
  useEffect(() => {
    if (remoteDevices.length > 0) {
      const currentActive = allDevices.find((d) => d.id === activeDeviceIdRef.current)
      if (!currentActive) {
        const firstRemote = remoteDevices[0]
        activeDeviceIdRef.current = firstRemote.id
        setActiveDeviceId(firstRemote.id)
        void loadDeviceFiles(firstRemote)
      }
    }
  }, [remoteDevices, allDevices, loadDeviceFiles])

  const onlineDevices = useMemo(() => devices.filter((d) => d.status === 'online'), [devices])
  const offlineDevices = useMemo(() => devices.filter((d) => d.status === 'offline'), [devices])
  const hasOnlineDevices = onlineDevices.length > 0

  const activeDevice = useMemo(() => {
    if (!activeDeviceId) return onlineDevices[0] || null
    return devices.find((d) => d.id === activeDeviceId && d.status === 'online') || onlineDevices[0] || null
  }, [devices, activeDeviceId, onlineDevices])

  const setActiveDevice = (device: Device | null): void => {
    activeDeviceIdRef.current = device?.id ?? null
    setActiveDeviceId(device ? device.id : null)
    if (device) void loadDeviceFiles(device)
  }

  const addStorageFolder = useCallback(async (): Promise<boolean> => {
    const res = await window.deviceApi.addStorageFolder()
    const found = res.devices as Device[]
    setLocalDevices(
      found.map((device) => {
        const files = loadedFiles.current.get(device.id)
        return files ? { ...device, files, filesLoaded: true } : device
      })
    )
    syncAvailableLocalDrives(found.filter((d) => d.status === 'online'))
    if (res.added && res.path) {
      const addedDev = found.find((d) => d.rootPath === res.path || d.id === res.path)
      if (addedDev) {
        activeDeviceIdRef.current = addedDev.id
        setActiveDeviceId(addedDev.id)
        void loadDeviceFiles(addedDev)
      }
    }
    return res.added
  }, [loadDeviceFiles, syncAvailableLocalDrives])

  const removeStorageFolder = useCallback(
    async (rootPath: string): Promise<void> => {
      const found = (await window.deviceApi.removeStorageFolder(rootPath)) as Device[]
      loadedFiles.current.delete(rootPath)
      setLocalDevices(
        found.map((device) => {
          const files = loadedFiles.current.get(device.id)
          return files ? { ...device, files, filesLoaded: true } : device
        })
      )
      syncAvailableLocalDrives(found.filter((d) => d.status === 'online'))
    },
    [syncAvailableLocalDrives]
  )

  return (
    <DeviceContext.Provider
      value={{
        devices,
        activeDevice,
        setActiveDevice,
        hasOnlineDevices,
        onlineDevices,
        offlineDevices,
        refreshDevices,
        addStorageFolder,
        removeStorageFolder,
        isScanning,
        scanError,
        isLoadingFiles
      }}
    >
      {children}
    </DeviceContext.Provider>
  )
}
