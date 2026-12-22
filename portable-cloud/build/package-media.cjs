// Bundle the Windows build-machine tools together with their distribution license.
const { execFileSync } = require('node:child_process')
const { copyFile, mkdir, stat, readFile } = require('node:fs/promises')
const { createHash } = require('node:crypto')
const path = require('node:path')
const { Arch } = require('electron-builder')

const pythonVersion = '3.14.4'
const pythonSha256 = 'cda80a9b1e75c0f1b4f9872ca1b417f0d19bce32facc811aea9180e70fad5fb9'

async function bundlePython(context, resources, env) {
  if (context.arch !== Arch.x64) throw new Error('The bundled device scanner requires a Windows x64 build')
  const archiveName = `python-${pythonVersion}-embed-amd64.zip`
  const cache = path.join(context.packager.projectDir, 'tmp')
  const archive = path.join(cache, archiveName)
  await mkdir(cache, { recursive: true })
  const verify = async () => {
    try {
      return createHash('sha256').update(await readFile(archive)).digest('hex') === pythonSha256
    } catch { return false }
  }
  if (!(await verify())) {
    execFileSync('curl.exe', ['--fail', '--location', '--retry', '2', '--output', archive,
      `https://www.python.org/ftp/python/${pythonVersion}/${archiveName}`], { windowsHide: true, stdio: 'inherit' })
  }
  if (!(await verify())) throw new Error('Python embeddable archive failed SHA-256 verification')
  const target = path.join(resources, 'python')
  await mkdir(target, { recursive: true })
  execFileSync('tar.exe', ['-xf', archive, '-C', target], { windowsHide: true })
  const result = execFileSync(path.join(target, 'python.exe'), ['-I', path.join(resources, 'device_scanner.py')], {
    cwd: target, env, windowsHide: true, encoding: 'utf8', timeout: 10000
  })
  if (!Array.isArray(JSON.parse(result))) throw new Error('Bundled Python device scanner did not return a device list')
}

exports.default = async function packageMedia(context) {
  if (context.electronPlatformName !== 'win32') return
  const env = { ...process.env, PATH: process.env.SystemRoot + '\\System32' }
  const resources = path.join(context.appOutDir, 'resources')
  const exe = execFileSync('where.exe', ['ffmpeg.exe'], { encoding: 'utf8', windowsHide: true }).trim().split(/\r?\n/)[0]
  const bin = path.dirname(exe)
  const license = path.join(bin, '..', 'LICENSE.txt')
  const files = [exe, path.join(bin, 'ffprobe.exe'), license]
  for (const file of files) await stat(file)
  const target = path.join(resources, 'media-tools')
  await mkdir(target, { recursive: true })
  for (const file of files) await copyFile(file, path.join(target, path.basename(file)))
  for (const tool of ['ffmpeg.exe', 'ffprobe.exe']) {
    execFileSync(path.join(target, tool), ['-version'], {
      cwd: target, env,
      windowsHide: true, stdio: 'ignore', timeout: 10000
    })
  }
  await bundlePython(context, resources, env)
}
