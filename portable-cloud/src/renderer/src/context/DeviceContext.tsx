import { useState, ReactNode, useMemo, useEffect, useCallback, useRef } from 'react'
import { Device } from '../data/Device'
import { FileItem } from '../data/FileItem'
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
  const loadedFiles = useRef(new Map<string, FileItem[]>())
  const fileScans = useRef(new Set<string>())
  const progressiveJobs = useRef(new Map<number, { deviceId: string; rootPath: string; generation: number }>())
  const scanGeneration = useRef(new Map<string, number>())

  const mergeDirectory = useCallback((rootPath: string, current: FileItem[], parentPath: string, incoming: FileItem[]): FileItem[] => {
    const merged = (existing: FileItem[] | undefined): FileItem[] => {
      const byPath = new Map((existing ?? []).map((item) => [item.path, item]))
      for (const item of incoming) byPath.set(item.path, { ...byPath.get(item.path), ...item })
      return Array.from(byPath.values()).sort((a, b) => (a.type === 'folder' ? 0 : 1) - (b.type === 'folder' ? 0 : 1) || a.name.localeCompare(b.name))
    }
    if (parentPath === rootPath) return merged(current)
    const visit = (items: FileItem[]): FileItem[] => items.map((item) => {
      if (item.path === parentPath && item.type === 'folder') return { ...item, children: merged(item.children) }
      return item.children ? { ...item, children: visit(item.children) } : item
    })
    return visit(current)
  }, [])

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
    if (fileScans.current.has(device.id)) return
    const rootPath = device.rootPath ?? device.id
    const generation = (scanGeneration.current.get(device.id) ?? 0) + 1
    scanGeneration.current.set(device.id, generation)
    for (const [scanId, job] of progressiveJobs.current) {
      if (job.deviceId === device.id) {
        await window.deviceApi.cancelProgressiveScan?.(scanId)
        progressiveJobs.current.delete(scanId)
      }
    }
    fileScans.current.add(device.id)
    loadedFiles.current.set(device.id, [])
    if (activeDeviceIdRef.current === device.id) setIsLoadingFiles(true)
    try {
      if (device.source === 'remote') {
        const files = await browseRemoteDirectory(device, rootPath)
        if (scanGeneration.current.get(device.id) === generation) {
          loadedFiles.current.set(device.id, files)
          setLocalDevices((prev) => prev.map((item) => item.id === device.id ? { ...item, files, filesLoaded: true } : item))
        }
        fileScans.current.delete(device.id)
        if (activeDeviceIdRef.current === device.id) setIsLoadingFiles(false)
        return
      }
      const startProgressiveScan = window.deviceApi.startProgressiveScan
      const onProgressiveScan = window.deviceApi.onProgressiveScan
      if (!startProgressiveScan || !onProgressiveScan) {
        const files = await window.deviceApi.scanFiles(rootPath)
        loadedFiles.current.set(device.id, files)
        setLocalDevices((prev) => prev.map((item) => item.id === device.id ? { ...item, files, filesLoaded: true } : item))
        fileScans.current.delete(device.id)
        if (activeDeviceIdRef.current === device.id) setIsLoadingFiles(false)
        return
      }
      const scanId = await startProgressiveScan(rootPath)
      progressiveJobs.current.set(scanId, { deviceId: device.id, rootPath, generation })
    } catch (error) {
      console.error(`Could not read files from ${device.name}`, error)
      fileScans.current.delete(device.id)
      if (activeDeviceIdRef.current === device.id) setIsLoadingFiles(false)
    }
  }, [browseRemoteDirectory])

  const scanDevicesOnly = useCallback((): Promise<void> => {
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
        const online = found.filter(device => device.status === 'online')
        const currentIds = new Set(online.map(device => device.id))
        for (const [scanId, job] of progressiveJobs.current) {
          if (!currentIds.has(job.deviceId)) {
            void window.deviceApi.cancelProgressiveScan?.(scanId)
            progressiveJobs.current.delete(scanId)
            fileScans.current.delete(job.deviceId)
          }
        }
        for (const id of loadedFiles.current.keys()) {
          if (!currentIds.has(id) && !id.startsWith('remote_')) loadedFiles.current.delete(id)
        }
        setLocalDevices(found)
        syncAvailableLocalDrives(online)
        const selected = online.find(device => device.id === activeDeviceIdRef.current) || online[0]
        if (selected && !activeDeviceIdRef.current?.startsWith('remote_')) {
          activeDeviceIdRef.current = selected.id
          setActiveDeviceId(selected.id)
          await loadDeviceFiles(selected)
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
    const unsubscribe = window.deviceApi.onProgressiveScan?.((payload) => {
      const job = progressiveJobs.current.get(payload.scanId)
      if (!job || scanGeneration.current.get(job.deviceId) !== job.generation) return
      if (payload.error) {
        progressiveJobs.current.delete(payload.scanId)
        fileScans.current.delete(job.deviceId)
        if (activeDeviceIdRef.current === job.deviceId) setIsLoadingFiles(false)
        return
      }
      if (payload.items.length > 0) {
        const current = loadedFiles.current.get(job.deviceId) ?? []
        const next = mergeDirectory(job.rootPath, current, payload.parentPath, payload.items)
        loadedFiles.current.set(job.deviceId, next)
        setLocalDevices((prev) => prev.map((item) => item.id === job.deviceId ? { ...item, files: next, filesLoaded: true } : item))
      }
      if (payload.done) {
        progressiveJobs.current.delete(payload.scanId)
        fileScans.current.delete(job.deviceId)
        if (activeDeviceIdRef.current === job.deviceId) setIsLoadingFiles(false)
      }
    })
    return () => unsubscribe?.()
  }, [mergeDirectory])

  useEffect(() => {
    void scanDevicesOnly()
    const mountWatchTimer = window.setInterval(() => {
      void window.deviceApi?.checkMounts?.().then((res) => {
        if (res?.changed) void scanDevicesOnly()
      }).catch(() => {})
    }, 2000)
    const fullScanTimer = window.setInterval(() => void scanDevicesOnly(), 10000)
    const onFocus = (): void => void scanDevicesOnly()
    window.addEventListener('focus', onFocus)
    return () => {
      window.clearInterval(mountWatchTimer)
      window.clearInterval(fullScanTimer)
      window.removeEventListener('focus', onFocus)
    }
  }, [scanDevicesOnly])

  const refreshDevices = useCallback(async (): Promise<void> => {
    if (scanPromise.current) await scanPromise.current
    const id = activeDeviceIdRef.current
    if (id) loadedFiles.current.delete(id)
    const remote = remoteDevices.find(device => device.id === id)
    if (remote) await loadDeviceFiles(remote)
    await scanDevicesOnly()
  }, [remoteDevices, loadDeviceFiles, scanDevicesOnly])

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
