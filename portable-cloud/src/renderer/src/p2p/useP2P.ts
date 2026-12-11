import { useContext } from 'react'
import { P2PContext, P2PContextType } from './P2PContext'

export function useP2P(): P2PContextType {
  const context = useContext(P2PContext)
  if (!context) {
    throw new Error('useP2P must be used within a P2PProvider')
  }
  return context
}

