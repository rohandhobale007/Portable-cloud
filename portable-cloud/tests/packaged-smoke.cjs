// Exercise the actual packaged application with a fresh profile and no developer tools on PATH.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { spawn, execFileSync } = require('node:child_process')
const { setTimeout: delay } = require('node:timers/promises')

const appDir = path.resolve(process.argv[2] || 'release/win-unpacked')
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'portable-cloud-packaged-'))
const profile = path.join(sandbox, 'profile')
const root = path.join(sandbox, 'media')
const ffmpeg = path.join(appDir, 'resources', 'media-tools', 'ffmpeg.exe')
const env = { ...process.env, PATH: path.join(process.env.SystemRoot, 'System32') }
delete env.ELECTRON_RUN_AS_NODE
delete env.NODE_OPTIONS
const port = 9437

async function waitFor(check, description, timeoutMs = 30000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const value = await check()
    if (value) return value
    await delay(250)
  }
  throw new Error(`Timed out waiting for ${description}`)
}

async function connectDebugger(target) {
  const socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  let id = 0
  const send = (method, params) => new Promise((resolve, reject) => {
    const requestId = ++id
    const timer = setTimeout(() => reject(new Error(`${method} timed out`)), 60000)
    const listener = event => {
      const message = JSON.parse(event.data)
      if (message.id !== requestId) return
      clearTimeout(timer)
      socket.removeEventListener('message', listener)
      if (message.error || message.result.exceptionDetails) reject(new Error(`Debugger ${method} failed`))
      else resolve(message.result)
    }
    socket.addEventListener('message', listener)
    socket.send(JSON.stringify({ id: requestId, method, params }))
  })
  return {
    socket, send,
    evaluate: async expression => (await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value
  }
}

async function testLive(evaluate) {
  // No mounted USB drives or other roots may be shared by this test.
  assert.ok(await evaluate(`window.deviceApi.scanDevices().then(d => d.length === 1 && d[0].rootPath === ${JSON.stringify(root)})`))
  await evaluate(`localStorage.setItem('portable_cloud_onboarding_done', 'true'); [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Continue as Hoster').click()`)
  await waitFor(() => evaluate(`Boolean(document.querySelector('nav button[aria-label="Live Sharing"]'))`), 'host navigation')
  await evaluate(`document.querySelector('nav button[aria-label="Live Sharing"]').click()`)
  await waitFor(() => evaluate(`Boolean([...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'LIVE' && !b.disabled))`), 'LIVE button')
  let browser
  let viewer
  try {
    await evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'LIVE').click()`)
    const link = await waitFor(() => evaluate(`document.querySelector('[class*=shareLinkPreview]')?.title`), 'production sharing link')
    assert.equal(new URL(link).origin, 'https://mobile-view-azure.vercel.app')
    assert.ok(await evaluate(`document.querySelector('[class*=shortCodeValue]')?.textContent !== 'Direct Code Only'`))
    await waitFor(() => evaluate(`document.body.innerText.includes('Signaling: connected')`), 'connected production signaling')
    console.log('Production LIVE session, short code and public sharing link passed.')
    const edge = path.join(process.env['ProgramFiles(x86)'], 'Microsoft', 'Edge', 'Application', 'msedge.exe')
    const downloads = path.join(sandbox, 'downloads')
    fs.mkdirSync(downloads)
    browser = spawn(edge, ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=9438', `--user-data-dir=${path.join(sandbox, 'browser')}`, link], { env, windowsHide: true, stdio: 'ignore' })
    const target = await waitFor(async () => {
      try { return (await (await fetch('http://127.0.0.1:9438/json/list')).json()).find(page => page.type === 'page' && page.url.startsWith('https://mobile-view-azure.vercel.app')) } catch { return null }
    }, 'public browser viewer')
    viewer = await connectDebugger(target)
    await viewer.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads })
    await waitFor(() => viewer.evaluate(`document.body.innerText.includes('notes.txt')`), 'remote fixture listing', 60000)
    console.log('Public browser viewer connected and listed remote fixture files.')
    await viewer.evaluate(`document.querySelector('[aria-label="Info for notes.txt"]').click()`)
    await viewer.evaluate(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Download').click()`)
    await waitFor(() => fs.existsSync(path.join(downloads, 'notes.txt')), 'browser file download', 60000)
    assert.equal(fs.readFileSync(path.join(downloads, 'notes.txt'), 'utf8'), 'Packaged fixture')
    console.log('Remote download content verified.')
  } finally {
    viewer?.socket.close()
    browser?.kill()
    await evaluate(`[...document.querySelectorAll('button')].find(b => /Stop Sharing|Confirm Stop/.test(b.textContent))?.click()`)
    await delay(500)
    await evaluate(`[...document.querySelectorAll('button')].find(b => /Confirm Stop/.test(b.textContent))?.click()`)
  }
}

async function run() {
  fs.mkdirSync(profile)
  fs.mkdirSync(root)
  fs.writeFileSync(path.join(profile, 'custom-storage-roots.json'), JSON.stringify([{ path: root, name: 'Packaged fixture' }]))
  fs.writeFileSync(path.join(root, 'notes.txt'), 'Packaged fixture')
  const video = path.join(root, 'clip.mov')
  const photo = path.join(root, 'photo.png')
  execFileSync(ffmpeg, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'color=blue:s=160x90:d=2', '-c:v', 'libx265', '-pix_fmt', 'yuv420p', video], { env, windowsHide: true, stdio: 'ignore' })
  execFileSync(ffmpeg, ['-loglevel', 'error', '-i', video, '-frames:v', '1', photo], { env, windowsHide: true })
  const child = spawn(path.join(appDir, 'PortableCloud.exe'), [`--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1', '--enable-logging=stderr'], { env, windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] })
  let stderr = ''
  child.stderr.on('data', data => { stderr += data })
  let socket
  try {
    let target
    let lastPages
    for (let attempt = 0; attempt < 120; attempt++) {
      try {
        const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
        lastPages = pages.map(({ type, url }) => ({ type, url }))
        target = pages.find(page => page.type === 'page' && page.url.includes('index.html'))
        if (target) break
      } catch { /* wait for the renderer */ }
      await delay(250)
    }
    assert.ok(target, `Packaged renderer must launch. Pages: ${JSON.stringify(lastPages)}\n${stderr}`)
    const debuggerClient = await connectDebugger(target)
    socket = debuggerClient.socket
    const evaluate = debuggerClient.evaluate
    const result = await evaluate(`(async () => {
      const devices = await window.deviceApi.scanDevices();
      const root = ${JSON.stringify(root)};
      if (!devices.some(device => device.rootPath === root)) throw new Error('Fresh profile fixture not found');
      const files = await window.deviceApi.scanFiles(root);
      const file = ${JSON.stringify(video)};
      const probe = await window.deviceApi.probeVideo(file);
      const thumbnail = await window.deviceApi.getVideoThumbnail(file);
      const photo = await window.deviceApi.getPhotoThumbnail(${JSON.stringify(photo)});
      const preview = await window.deviceApi.getVideoPreview(file);
      const text = await window.deviceApi.previewText(${JSON.stringify(path.join(root, 'notes.txt'))});
      const media = document.createElement('video');
      const playable = await new Promise(resolve => {
        media.onloadedmetadata = () => resolve(media.duration > 0);
        media.onerror = () => resolve(false);
        setTimeout(() => resolve(false), 10000);
        media.src = preview.previewUrl;
      });
      return { files: files.length, text, codec: probe.videoCodec, videoThumbnail: Boolean(thumbnail?.dataBase64), photoThumbnail: Boolean(photo?.dataBase64), preview: preview.ready, playable };
    })()`)
    assert.deepEqual(result, { files: 3, text: 'Packaged fixture', codec: 'hevc', videoThumbnail: true, photoThumbnail: true, preview: true, playable: true })
    console.log('Packaged launch, device scan, local browse, HEVC probe, thumbnails, preview and playback passed.', result)
    if (process.argv.includes('--live')) await testLive(evaluate)
  } finally {
    socket?.close()
    child.kill()
    await delay(1500)
  }
}

run().catch(error => { console.error(error); process.exitCode = 1 }).finally(() => {
  try { fs.rmSync(sandbox, { recursive: true, force: true }) } catch { /* Chromium may still hold its temporary profile. */ }
})
