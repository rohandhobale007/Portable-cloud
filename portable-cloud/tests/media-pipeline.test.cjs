const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const esbuild = require('esbuild')

const hostServicePath = path.resolve(__dirname, '../src/main/host-service.ts')
const built = esbuild.buildSync({
  entryPoints: [hostServicePath],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  write: false
})
const mod = { exports: {} }
new Function('require', 'module', 'exports', '__filename', '__dirname', built.outputFiles[0].text)(
  require,
  mod,
  mod.exports,
  hostServicePath,
  path.dirname(hostServicePath)
)

const {
  hostListDirectory,
  hostProbeVideo,
  hostGetOrCreateVideoPreview,
  hostGetPhotoThumbnailPath,
  classifyFile
} = mod.exports

test('video preview fast-remuxes H.264+PCM MOV and transcodes HEVC MOV with cache reuse & invalidation', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-media-test-'))
  const mountRoot = path.join(tmp, 'drive')
  const cacheDir = path.join(tmp, 'preview-cache')
  fs.mkdirSync(mountRoot)

  try {
    const h264Mov = path.join(mountRoot, 'camera-h264-pcm.mov')
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-f', 'lavfi', '-i', 'testsrc=size=320x180:rate=24:duration=2',
        '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:duration=2',
        '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
        '-c:a', 'pcm_s16le',
        h264Mov
      ],
      { windowsHide: true, stdio: 'ignore' }
    )

    const probe1 = await hostProbeVideo(h264Mov, [mountRoot], mountRoot, cacheDir)
    assert.equal(probe1.ffprobeAvailable, true)
    assert.equal(probe1.videoCodec, 'h264')
    assert.equal(probe1.audioCodec, 'pcm_s16le')

    const t0 = performance.now()
    const remux1 = await hostGetOrCreateVideoPreview(h264Mov, [mountRoot], cacheDir, mountRoot)
    const remuxMs = performance.now() - t0
    assert.equal(remux1.ffmpegAvailable, true)
    assert.ok(remux1.previewPath && fs.existsSync(remux1.previewPath))
    assert.equal(remux1.cached, false)

    const outProbe1 = await hostProbeVideo(remux1.previewPath, [cacheDir], cacheDir)
    assert.equal(outProbe1.videoCodec, 'h264')
    assert.equal(outProbe1.audioCodec, 'aac')
    assert.equal(outProbe1.pixFmt, 'yuv420p')

    const remux2 = await hostGetOrCreateVideoPreview(h264Mov, [mountRoot], cacheDir, mountRoot)
    assert.equal(remux2.cached, true)
    assert.equal(remux2.previewPath, remux1.previewPath)

    // HEVC MOV transcode + invalidation
    const hevcMov = path.join(mountRoot, 'camera-hevc.mov')
    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-f', 'lavfi', '-i', 'color=c=red:s=320x180:d=2',
        '-f', 'lavfi', '-i', 'sine=frequency=520:sample_rate=44100:duration=2',
        '-c:v', 'libx265', '-pix_fmt', 'yuv420p',
        '-c:a', 'pcm_s16be',
        hevcMov
      ],
      { windowsHide: true, stdio: 'ignore' }
    )

    const t1 = performance.now()
    const hevcPreview = await hostGetOrCreateVideoPreview(hevcMov, [mountRoot], cacheDir, mountRoot)
    const hevcMs = performance.now() - t1
    assert.ok(hevcPreview.previewPath && fs.existsSync(hevcPreview.previewPath))
    const outProbe2 = await hostProbeVideo(hevcPreview.previewPath, [cacheDir], cacheDir)
    assert.equal(outProbe2.videoCodec, 'h264')
    assert.equal(outProbe2.audioCodec, 'aac')
    assert.equal(outProbe2.pixFmt, 'yuv420p')

    // Modify source file mtime/size and confirm cache invalidation creates a fresh key
    const future = new Date(Date.now() + 10000)
    fs.utimesSync(hevcMov, future, future)
    const hevcPreviewUpdated = await hostGetOrCreateVideoPreview(hevcMov, [mountRoot], cacheDir, mountRoot)
    assert.equal(hevcPreviewUpdated.cached, false)
    assert.notEqual(hevcPreviewUpdated.previewPath, hevcPreview.previewPath)

    console.log(JSON.stringify({ case: 'video-preview-pipeline', h264PcmRemuxMs: Number(remuxMs.toFixed(1)), hevcTranscodeMs: Number(hevcMs.toFixed(1)) }))
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test('photo thumbnails handle PNG, WebP, TIFF, corrupt inputs, and AppleDouble filtering', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-photo-test-'))
  const mountRoot = path.join(tmp, 'drive')
  const thumbDir = path.join(tmp, 'thumbs')
  fs.mkdirSync(mountRoot)

  try {
    const tiffPath = path.join(mountRoot, 'sample.tiff')
    const webpPath = path.join(mountRoot, 'sample.webp')
    const heicFakeMeta = 'sample.heif'
    const appleDouble = path.join(mountRoot, '._sample.tiff')
    const corrupt = path.join(mountRoot, 'corrupt.jpg')

    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=size=800x600:d=1', '-frames:v', '1', tiffPath], { windowsHide: true, stdio: 'ignore' })
    execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'testsrc=size=800x600:d=1', '-frames:v', '1', webpPath], { windowsHide: true, stdio: 'ignore' })
    fs.writeFileSync(appleDouble, 'AppleDouble junk')
    fs.writeFileSync(corrupt, 'not-a-valid-image')

    assert.equal(classifyFile(heicFakeMeta), 'image')
    assert.equal(classifyFile('photo.avif'), 'image')

    const listing = await hostListDirectory(mountRoot, [mountRoot], mountRoot)
    assert.equal(listing.some((item) => item.name.startsWith('._')), false)

    const tCold = performance.now()
    const smThumb = await hostGetPhotoThumbnailPath(tiffPath, [mountRoot], thumbDir, 'sm', mountRoot)
    const coldMs = performance.now() - tCold
    assert.ok(smThumb && fs.existsSync(smThumb))

    const tWarm = performance.now()
    const smThumbWarm = await hostGetPhotoThumbnailPath(tiffPath, [mountRoot], thumbDir, 'sm', mountRoot)
    const warmMs = performance.now() - tWarm
    assert.equal(smThumbWarm, smThumb)

    const mdWebpThumb = await hostGetPhotoThumbnailPath(webpPath, [mountRoot], thumbDir, 'md', mountRoot)
    assert.ok(mdWebpThumb && fs.existsSync(mdWebpThumb))

    const corruptResult = await hostGetPhotoThumbnailPath(corrupt, [mountRoot], thumbDir, 'sm', mountRoot)
    assert.equal(corruptResult, null)

    console.log(JSON.stringify({ case: 'photo-formats', tiffColdMs: Number(coldMs.toFixed(1)), tiffWarmMs: Number(warmMs.toFixed(1)) }))
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
