import type { ReactElement } from 'react'
import { ThemeProvider } from './context/ThemeContext'
import { P2PProvider } from './context/P2PContext'
import { DeviceProvider } from './context/DeviceContext'
import MobileLayout from './components/Layout/MobileLayout'

function App(): ReactElement {
  return (
    <ThemeProvider>
      <P2PProvider>
        <DeviceProvider>
          <MobileLayout />
        </DeviceProvider>
      </P2PProvider>
    </ThemeProvider>
  )
}

export default App
