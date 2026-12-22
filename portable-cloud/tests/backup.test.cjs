const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const ts = require('typescript')

// Run the same TypeScript main-process modules that Electron bundles.
require.extensions['.ts'] = (module, filename) => {
  const source = require('node:fs').readFileSync(filename, 'utf8')
  module._compile(ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
  }).outputText, filename)
}
const { LocalBackupService } = require('../src/main/backup-service.ts')
const host = require('../src/main/host-service.ts')

async function setup(t, schedule = 'manual') {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'portable-cloud-backup-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const source = path.join(dir, 'source')
  const dest = path.join(dir, 'dest')
  await fs.mkdir(source)
  const store = path.join(dir, 'backup-jobs.json')
  const service = new LocalBackupService(dir)
  const input = { name: 'Photos', sourceDir: source, destDir: dest, schedule }
  const job = await service.createJob(input, [source])
  return { dir, source, dest, store, service, job, input }
}

test('verified backup, incremental update, previous contents and restore conflict', async t => {
  const { service, job, source, dest, dir } = await setup(t)
  const file = path.join(source, 'item.txt')
  await fs.writeFile(file, 'one')
  const run = () => service.runJob(job.id, [source])
  assert.equal((await run()).filesCopied, 1)
  assert.equal((await run()).filesSkipped, 1)
  await fs.writeFile(file, 'second')
  assert.equal((await run()).filesCopied, 1)
  const names = await fs.readdir(dest)
  assert.equal(await fs.readFile(path.join(dest, names.find(n => n.includes('.previous-'))), 'utf8'), 'one')
  const restore = overwriteExisting => service.restoreFiles({ backupDir: dest, relPaths: ['item.txt'], restoreDestDir: dir, overwriteExisting })
  assert.equal((await restore(false)).restored, 1)
  assert.deepEqual((await restore(false)).conflicts, ['item.txt'])
  assert.equal((await restore(true)).restored, 1)
  assert.equal(await fs.readFile(path.join(dir, 'item.txt'), 'utf8'), 'second')
})

test('restart runs one overdue schedule, failed disconnected destinations stay disconnected', async t => {
  const { dir, source, dest, store } = await setup(t, 'hourly')
  const state = JSON.parse(await fs.readFile(store))
  state.jobs[0].createdAt = '2020-01-01T00:00:00Z'
  await fs.writeFile(store, JSON.stringify(state))
  await fs.rename(dest, dest + '-detached')
  const restarted = new LocalBackupService(dir)
  const due = () => restarted.runDue(async () => [source])
  await due()
  await due()
  assert.deepEqual((await restarted.listState()).history.map(h => h.status), ['failed'])
  await assert.rejects(fs.stat(dest), { code: 'ENOENT' })
})

test('shutdown cancellation and overlapping manual execution', async t => {
  const { service, source, job } = await setup(t)
  await fs.writeFile(path.join(source, 'item.txt'), 'test')
  const run = service.runJob(job.id, [source], p => {
    if (p.phase === 'copying') void service.stop()
  })
  await assert.rejects(service.runJob(job.id, [source]), /busy/)
  assert.equal((await run).status, 'cancelled')
  await service.stop()
  assert.equal((await service.listState()).history.length, 1)
})

test('interrupted schedule is closed once across restarts', async t => {
  const { service, store, source } = await setup(t, 'daily')
  const state = await service.listState()
  state.jobs[0].runningSince = '2026-01-01T00:00:00Z'
  await fs.writeFile(store, JSON.stringify(state))
  await service.recoverInterrupted()
  await service.recoverInterrupted()
  await service.runDue(async () => [source])
  const recovered = await service.listState()
  assert.equal(recovered.history.length, 1)
  assert.equal(recovered.jobs[0].lastResult, 'failed')
})

test('parallel job creation and unreadable state', async t => {
  const { service, store, input, source } = await setup(t)
  await Promise.all([1, 2, 3].map(n => service.createJob({ ...input, name: String(n) }, [source])))
  assert.equal((await service.listState()).jobs.length, 4)
  await fs.writeFile(store, 'damaged')
  await assert.rejects(service.listState())
  await assert.rejects(service.createJob(input, [source]))
  assert.equal(await fs.readFile(store, 'utf8'), 'damaged')
})

test('local file operations, collision handling and duplicate accounting', async t => {
  const { source } = await setup(t)
  const roots = [source]
  const folder = await host.hostCreateFolder(source, 'photos', roots)
  const original = path.join(source, 'item.txt')
  await fs.writeFile(original, 'sample')
  await host.hostCopyOrMovePaths([original], folder.path, 'copy', roots)
  assert.equal((await host.hostFindDuplicates(source, roots)).groups.length, 1)
  await assert.rejects(host.hostCopyOrMovePaths([original], folder.path, 'move', roots))
  const renamed = await host.hostRenamePath(original, 'renamed.txt', roots)
  await host.hostCopyOrMovePaths([renamed.path], folder.path, 'move', roots)
  await host.hostDeletePaths([path.join(folder.path, 'renamed.txt')], roots)
  assert.equal((await fs.readdir(folder.path)).length, 1)
})
