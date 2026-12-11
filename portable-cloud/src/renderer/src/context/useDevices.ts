import { useContext } from 'react'
import { DeviceContext, DeviceContextType } from './device-context'

export function useDevices(): DeviceContextType {
  const context = useContext(DeviceContext)
  if (!context) throw new Error('useDevices must be used within a DeviceProvider')
  return context
}
