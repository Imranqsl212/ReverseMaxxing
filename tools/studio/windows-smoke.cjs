// SPDX-License-Identifier: MIT
// Node 22+. See docs/BUILD.md for the ZIP verifier and three clean installs.
//   node tools/studio/windows-smoke.cjs <verified launcher> --download
//   node tools/studio/windows-smoke.cjs <verified launcher> --cache <pinned cache>
//   node tools/studio/windows-smoke.cjs --resources <folder>   (browser checks only)
const assert = require('node:assert/strict')
const {spawn, spawnSync} = require('node:child_process')
const {createHash} = require('node:crypto')
const {once} = require('node:events')
const {closeSync, existsSync, mkdtempSync, openSync, readFileSync, rmSync, writeSync} = require('node:fs')
const {tmpdir} = require('node:os')
const {join, resolve} = require('node:path')
const {createInterface} = require('node:readline')
const {freshPage} = require('../browser/profile.cjs')
const {monitor} = require('./windows-diagnostics.cjs')

const note = 'Проверка цены билета · 1 взрослый + 1 ребёнок'
const elapsed = start => Math.round(performance.now() - start)
const win = process.platform === 'win32'
const digest = path => createHash('sha256').update(readFileSync(path)).digest('hex')
let report, count = 0, stage = 'start'

// All callers supply only fixed labels, digests of known test components,
// counts and timing data. Raw errors and process streams stay out of reports.
function record(event) {
  const line = JSON.stringify({utc:new Date().toISOString(), ...event}) + '\n'
  if (++count > 192 || line.length > 1536) throw Error('Diagnostic limit')
  if (report !== undefined) writeSync(report, line)
  process.stdout.write(line)
}

async function limit(task, ms) {
  let timer
  try {
    return await Promise.race([task, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Time limit')), ms)
    })])
  } finally { clearTimeout(timer) }
}

function prepare(dir, args) {
  const [target, mode, source] = args
  if (target === '--resources' && mode && args.length === 2) {
    const resources = resolve(mode)
    record({phase:'browser-check-only'})
    return {resources, command:[join(resources, 'python', win ? 'python.exe' : 'bin/python3.12'),
      '-IB', '-X', 'utf8', join(resources, 'desktop.py')]}
  }
  if (!target || !(mode === '--download' && args.length === 2 || mode === '--cache' && source && args.length === 3)) {
    throw Error('Expected a verified launcher and --download or --cache, or --resources <folder>')
  }
  const launcher = resolve(target)
  const runtime = join(dir, 'Studio runtime')
  const vendor = source ? resolve(source) : join(dir, 'Кэш установки')
  stage = 'read-launcher'
  record({phase:'install-started', mode, launcherSha256:digest(launcher)})
  stage = 'install'
  const start = performance.now()
  const installed = spawnSync(launcher, ['--install-only', '--install-root', runtime, '--cache', vendor,
    ...(source ? ['--offline'] : [])], {
    stdio:['ignore','pipe','ignore'], encoding:'utf8', windowsHide:true, timeout:35*60*1000
  })
  record({phase:'installer-exit', code:installed.status, ms:elapsed(start)})
  if (installed.error) throw installed.error
  assert.equal(installed.status, 0)
  const resources = join(installed.stdout.trim(), 'Contents', 'Resources')
  const pins = JSON.parse(readFileSync(join(resources, 'licenses', 'studio-downloads.json'), 'utf8'))
  const bytes = Object.values(pins).reduce((sum, pin) => sum + pin.size, 0)
  assert.ok(Number.isSafeInteger(bytes) && bytes > 0)
  record({phase:'installed', pinnedBytes:bytes, inputs:Object.keys(pins).length, ms:elapsed(start)})
  return {resources, command:[launcher, '--offline', '--install-root', runtime, '--cache', join(dir, 'Пустой кэш')]}
}

async function observe(page, origin, trace, restart) {
  const pending = new Set()
  page.on('pageerror', () => trace.transport('page-error'))
  await page.route('**/*', route => {
    const url = route.request().url()
    if (url.startsWith(origin + '/') || /^(blob:|data:)/.test(url)) return route.continue()
    trace.transport('off-host')
    return route.abort()
  })
  page.on('request', request => {
    const path = new URL(request.url()).pathname
    if (restart && path.startsWith('/api/') && /\/(open|analyze)$/.test(path)) trace.transport('unexpected-reanalysis')
    if (path === '/api/projects/open' && request.method() === 'POST') trace.mark('open-submitted')
  })
  page.on('requestfailed', request => {
    const path = new URL(request.url()).pathname
    if (path === '/api/projects/open' || path === '/desktop/example/example' ||
        (path.endsWith('/annotations') && request.method() === 'PUT')) trace.transport('http-error')
  })
  page.on('websocket', socket => {
    const base = origin.replace('http:', 'ws:')
    // Studio also opens its local editor worker. Never subscribe to its frames.
    if (socket.url() === base + '/api/editor/worker') return
    if (socket.url() !== base + '/api/events') return trace.transport('off-host')
    socket.on('framereceived', ({payload}) => {
      if (payload.length > 4096) return
      let frame
      try { frame = JSON.parse(String(payload)) } catch { return }
      trace.job(frame)
    })
  })
  page.on('response', response => {
    const url = new URL(response.url())
    if (url.origin !== origin) return
    const path = url.pathname
    const example = path === '/desktop/example/example'
    if (!example && path !== '/api/projects/open' &&
        !/^\/api\/binaries\/[^/]+(?:\/(?:annotations|functions(?:\/0x[0-9a-f]+)?))?$/i.test(path)) return
    if (!response.ok()) return trace.transport('http-error')
    if (example) return trace.mark('example-received')
    if (response.status() === 204) return // A superseded selection was cancelled.
    const read = response.json().then(body => trace.response(path, response.request().method(), body))
      .catch(() => {
        // A refresh or a selection can supersede a GET. Only a complete
        // replacement response can satisfy confirmSelection().
        if (response.request().method() !== 'GET' || !response.request().failure()) trace.transport('response-unreadable')
      }).finally(() => pending.delete(read))
    pending.add(read)
  })
  return () => trace.guard(limit(Promise.all([...pending]), 2000))
}

async function launch(browser, install, dir, library, project, restart) {
  const {command, sampleSha, requirePhases} = install
  const start = performance.now()
  const [exe,...args] = command
  const profile = join(dir, library)
  const context = {restart, unicodePath:/[^\x00-\x7f]/.test(profile), unicodeName:library !== 'Library 1'}
  const stamp = phase => record({...context, phase, ms:elapsed(start)})
  const trace = monitor({project, restart, sampleSha, note, record:stamp})
  const child = spawn(exe, [...args, '--headless', '--data-dir', profile], {
    stdio:['ignore','pipe','pipe'], windowsHide:true, env:{...process.env, RMX_SMOKE_PHASES:'1'}
  })
  const done = once(child, 'exit')
  done.then(([code]) => {
    if (code !== 0 || !trace.has('quit-submitted')) trace.transport('service-exit')
  }, () => trace.transport('service-exit'))
  let page, fallback
  const diagnostics = createInterface({input:child.stderr})
  diagnostics.on('line', line => {
    if (line.length > 64) return
    trace.service(line)
    // Prefer the specific, allowlisted job reason from the browser. If the
    // event stream failed, a terminal service marker still ends the wait.
    if (!fallback && (trace.has('job-failed') || trace.has('job-cancelled'))) {
      fallback = setTimeout(() => trace.transport(trace.has('job-failed') ? 'analysis-error' : 'analysis-interrupted'), 500)
    }
  })
  try {
    const input = createInterface({input:child.stdout})
    const [url] = await trace.guard(limit(once(input, 'line'), 60000))
    input.close()
    if (!/^http:\/\/127\.0\.0\.1:\d+\/#[0-9a-f]{64}$/.test(url)) throw Error('Missing private launch URL')
    const origin = new URL(url).origin
    trace.mark('service-ready')
    page = await freshPage(browser, {locale:'en-US', viewport:{width:1240,height:780}, serviceWorkers:'block'})
    page.setDefaultTimeout(20000)
    const flush = await observe(page, origin, trace, restart)
    await page.goto(url, {waitUntil:'domcontentloaded'})
    await page.locator('.rm-home').waitFor()
    await page.waitForFunction(() => document.documentElement.dataset.eventStream === 'connected')
    assert.ok(page.url() === origin+'/')
    trace.mark('home-ready')
    trace.mark(restart ? 'reopen-click' : 'example-click')
    if (restart) await page.locator('.rm-recents .rm-row').click()
    else await page.locator('[data-example=elf]').click()
    const fn = page.locator('.rms-function').filter({has:page.locator('.rms-function-name', {hasText:/^admission$/})})
    await trace.guard(fn.waitFor({timeout:restart ? 20000 : 240000}))
    trace.mark('target-visible')
    const wanted = await fn.locator('.rms-address').innerText()
    trace.mark('selection-submitted')
    await trace.guard(fn.click())
    await trace.guard(page.locator('.rms-title').filter({hasText:/^admission$/}).waitFor())
    await trace.guard(page.locator('.rms-code .rms-source').filter({hasText:/\badmission\s*\(/}).first().waitFor())
    trace.mark('source-visible')
    await flush()
    trace.confirmSelection(wanted, requirePhases)
    trace.check()
    assert.equal(await fn.getAttribute('aria-pressed'), 'true')
    await page.getByRole('button',{name:/^(Note|Заметка)$/}).first().click()
    const field = page.locator('.rms-note textarea')
    if (!restart) {
      await field.fill(note)
      await trace.guard(page.locator('.rms-note button[type="submit"]').click())
      await trace.guard(field.waitFor({state:'hidden'}))
      await flush()
      assert.ok(trace.has('note-written'))
    } else {
      assert.equal(await field.inputValue(), note)
      assert.ok(trace.has('note-restored'))
    }
    trace.mark('note-verified')
    await page.waitForFunction(() => window.rmPreferences.status() === 'saved')
    trace.mark('quit-submitted')
    await page.locator('[data-desktop=quit]').click()
    assert.equal((await limit(done, 25000))[0], 0)
    trace.mark('exit-clean')
    trace.check()
    trace.mark('assertions-passed')
  } catch (error) {
    const visible = page && await limit(page.evaluate(() =>
      [...document.querySelectorAll('button[aria-label]')].some(node =>
        /^admission\s*·/.test(node.getAttribute('aria-label')) && node.getClientRects().length > 0)
    ), 1200).catch(() => false)
    record({...context, phase:'failed', reason:trace.failed() || (error.name === 'TimeoutError' ? 'timeout' : 'check'),
      waitingFor:trace.waiting(visible), ms:elapsed(start)})
    throw error
  } finally {
    clearTimeout(fallback)
    diagnostics.close()
    if (page) {
      if (!trace.has('quit-submitted')) {
        await page.locator('[data-desktop=quit]').click({timeout:1500}).catch(() => {})
        await limit(done, 3000).catch(() => {})
      }
      await page.close().catch(() => {})
    }
    if (child.exitCode === null && child.signalCode === null && !child.killed && child.pid) {
      stamp('forced-cleanup')
      if (win) spawnSync('taskkill.exe',['/pid', String(child.pid), '/T', '/F'], {stdio:'ignore',windowsHide:true,timeout:10000})
      else child.kill()
    }
    await limit(done, 10000).catch(() => {})
  }
}

async function main() {
  if (process.env.RMX_SMOKE_REPORT) report = openSync(process.env.RMX_SMOKE_REPORT, 'wx', 0o600)
  record({phase:'runner', platform:process.platform, arch:process.arch, runnerSha256:digest(__filename),
    diagnosticsSha256:digest(join(__dirname,'windows-diagnostics.cjs'))})
  stage = 'check-browser'
  assert.ok(process.env.RMX_BROWSER && existsSync(process.env.RMX_BROWSER))
  stage = 'load-driver'
  const {chromium} = require(require.resolve('playwright-core', {paths:[join(__dirname, '../browser')]}))
  stage = 'create-profile'
  const dir = mkdtempSync(join(tmpdir(), 'Studio smoke '))
  let browser
  try {
    stage = 'check-command'
    const install = prepare(dir, process.argv.slice(2))
    stage = 'inspect-runtime'
    const resource = path => join(install.resources, path)
    install.sampleSha = digest(resource('examples/tickets'))
    install.requirePhases = readFileSync(resource('reversemaxxing/engine.py'), 'utf8').includes('RMX_SMOKE_PHASES')
    record({phase:'runtime', sampleSha256:install.sampleSha, workerSha256:digest(resource('reversemaxxing/engine_worker.py')),
      serviceTrace:install.requirePhases})
    stage = 'launch-browser'
    browser = await chromium.launch({headless:true, executablePath:process.env.RMX_BROWSER})
    stage = 'verify-library'
    let failure
    for (const library of ['Библиотека № 1','Library 1']) {
      const project = {}
      try {
        for (const restart of [false,true]) await launch(browser,install,dir,library,project,restart)
      } catch (error) { failure ??= error }
    }
    if (failure) throw failure
    assert.equal(existsSync(join(dir, 'Пустой кэш')), false)
    stage = 'cleanup'
  } finally {
    if (browser) await browser.close()
    if (process.env.RMX_SMOKE_KEEP_PROFILE !== '1') rmSync(dir, {force:true,recursive:true,maxRetries:3})
  }
  record({phase:'passed'})
}
module.exports = {observe}
if (require.main === module) main().catch(() => {
  // No stack traces or raw assertion text. Those can contain a launch ticket.
  if (report !== undefined || !process.env.RMX_SMOKE_REPORT) record({phase:'run-failed', stage})
  else console.error('Cannot create a new diagnostic report.')
  process.exitCode = 1
}).finally(() => { if (report !== undefined) closeSync(report) })
