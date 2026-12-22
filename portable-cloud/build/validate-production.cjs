// Vite exposes prefixed environment variables to the built application.
const { loadEnv } = require('electron-vite')

const required = ['VITE_CLOUDFLARE_SIGNALING_URL', 'VITE_PUBLIC_VIEWER_URL']
const env = loadEnv('production', process.cwd())

for (const key of Object.keys(env)) {
  if (!required.includes(key)) throw new Error(`Unexpected public build variable: ${key}`)
}

for (const key of required) {
  const url = new URL(env[key] || '')
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash ||
      /^(localhost|your-|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[)/i.test(url.hostname)) {
    throw new Error(`${key} must point to a public HTTPS endpoint`)
  }
}
