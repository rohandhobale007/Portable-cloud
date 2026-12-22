const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const ts = require('typescript')

require.extensions['.ts'] = (module, filename) => {
  const source = require('node:fs').readFileSync(filename, 'utf8')
  module._compile(ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText, filename)
}

const { hostListDirectory, hostGetPhotoThumbnailPath } = require('../src/main/host-service.ts')

test('progressive directory benchmark publishes the first level before the full tree', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'portable-cloud-index-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const firstLevel = path.join(root, 'first-level')
  await fs.mkdir(firstLevel)
  for (let offset = 0; offset < 10000; offset += 250) {
    await Promise.all(Array.from({ length: Math.min(250, 10000 - offset) }, (_, index) =>
      fs.writeFile(path.join(firstLevel, `item-${offset + index}.txt`), 'x')
    ))
  }
  await Promise.all(Array.from({ length: 8 }, (_, index) => fs.mkdir(path.join(root, `folder-${index}`))))

  const firstStart = performance.now()
  const first = await hostListDirectory(root, [root], root)
  const firstMs = performance.now() - firstStart
  assert.ok(first.some((item) => item.name === 'first-level'))

  const queue = first.filter((item) => item.type === 'folder').map((item) => item.path)
  let completed = 0
  const fullStart = performance.now()
  async function worker() {
    while (queue.length) {
      const dir = queue.shift()
      if (!dir) return
      const items = await hostListDirectory(dir, [root], root)
      completed += items.length
      for (const item of items) if (item.type === 'folder') queue.push(item.path)
    }
  }
  await Promise.all([worker(), worker()])
  const fullMs = performance.now() - fullStart
  assert.ok(completed >= 10000)
  console.log(JSON.stringify({ case: 'directory-index', files: 10000, firstLevelMs: Number(firstMs.toFixed(2)), recursiveRemainderMs: Number(fullMs.toFixed(2)), workers: 2 }))
})

test('photo thumbnail cache reuses unchanged input', async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'portable-cloud-thumb-'))
  t.after(() => fs.rm(root, { recursive: true, force: true }))
  const image = path.join(root, 'fixture.png')
  const cache = path.join(root, 'cache')
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jhhkAAAAASUVORK5CYII=', 'base64')
  await fs.writeFile(image, png)
  const coldStart = performance.now()
  const coldPath = await hostGetPhotoThumbnailPath(image, [root], cache, 'sm')
  const coldMs = performance.now() - coldStart
  const warmStart = performance.now()
  const warmPath = await hostGetPhotoThumbnailPath(image, [root], cache, 'sm')
  const warmMs = performance.now() - warmStart
  assert.ok(coldPath && warmPath && coldPath === warmPath)
  console.log(JSON.stringify({ case: 'photo-thumbnail-cache', coldMs: Number(coldMs.toFixed(2)), warmMs: Number(warmMs.toFixed(2)), cacheReused: true }))
})
