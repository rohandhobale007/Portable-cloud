import { ThemeProvider } from './context/ThemeContext'
import { P2PProvider } from './p2p/P2PContext'
import { DeviceProvider } from './context/DeviceContext'
import { NasProvider } from './context/NasContext'
import Layout from './components/Layout/Layout'

function App(): JSX.Element {
  return (
    <ThemeProvider>
      <P2PProvider>
        <DeviceProvider>
          <NasProvider>
            <Layout />
          </NasProvider>
        </DeviceProvider>
      </P2PProvider>
    </ThemeProvider>
  )
}

export default App
