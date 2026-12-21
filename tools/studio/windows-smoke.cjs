// SPDX-License-Identifier: MIT
// Node 22+. Run only on a locally built launcher or an extracted, verified ZIP.
//   node tools/studio/windows-smoke.cjs <launcher> --download
//   node tools/studio/windows-smoke.cjs <launcher> --cache <pinned-platform-cache>
//   node tools/studio/windows-smoke.cjs --resources <path>   (browser checks only)
// Install the browser driver from tools/browser/package-lock.json. RMX_BROWSER
// selects a local Chromium-compatible executable. No real library is opened.
const assert = require('node:assert/strict')
const {spawn, spawnSync} = require('node:child_process')
const {once} = require('node:events')
const {existsSync, mkdtempSync, readFileSync, rmSync} = require('node:fs')
const {tmpdir} = require('node:os')
const {join, resolve} = require('node:path')
const {createInterface} = require('node:readline')
const {chromium} = require(require.resolve('playwright-core', {paths:[join(__dirname, '../browser')]}))
const {freshPage} = require('../browser/profile.cjs')

const {appendFileSync} = require('node:fs')
const stamp = (...fields) => {
  const line = JSON.stringify([new Date().toISOString(), ...fields])
  if (process.env.STUDIO_REPORT) appendFileSync(process.env.STUDIO_REPORT, line + '\n')
  console.log(line)
}
let resources
function probe(dir,library) {
  const check = spawnSync(join(resources,'python','python.exe'),
    ['-IBS','-X','utf8',join(__dirname,'runtime-probe.py'),resources,join(dir,'Check ' + library)],
    {encoding:'utf8', windowsHide:true, timeout:115000})
  for (const line of (check.stdout || '').split(/\r?\n/)) {
    if (/^PROBE [\w(). +,-]+$/.test(line)) stamp(line.slice(0,128))
  }
  stamp('probe exit',check.status,check.signal)
}
const note = 'Проверка цены билета · 1 взрослый + 1 ребёнок'
const elapsed = start => Math.round(performance.now() - start)
const win = process.platform === 'win32'

async function limit(task, ms, message) {
  let timer
  try {
    return await Promise.race([task, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error(message)), ms)
    })])
  } finally { clearTimeout(timer) }
}

function prepare(dir, args) {
  const [target, mode, source] = args
  if (target === '--resources' && mode && args.length === 2) {
    console.log('Browser checks only, skipping launcher installation.')
    return [join(resolve(mode), 'python', win ? 'python.exe' : 'bin/python3.12'), '-IB',
      join(resolve(mode), 'desktop.py')]
  }
  if (!target || !(mode === '--download' && args.length === 2 || mode === '--cache' && source && args.length === 3)) {
    throw Error('Supply a verified launcher with --download or --cache <folder>, or --resources <folder>.')
  }
  const launcher = resolve(target)
  const runtime = join(dir, 'Studio runtime')
  const vendor = source ? resolve(source) : join(dir, 'Кэш установки')
  const start = performance.now()
  const installed = spawnSync(launcher, ['--install-only', '--install-root', runtime, '--cache', vendor,
    ...(source ? ['--offline'] : [])], {
    stdio:['ignore','pipe','ignore'], encoding:'utf8', windowsHide:true, timeout:35*60*1000
  })
  if (installed.error) throw installed.error
  assert.equal(installed.status, 0, 'First installation failed')
  resources = join(installed.stdout.trim(), 'Contents', 'Resources')
  const manifest = join(installed.stdout.trim(), 'Contents', 'Resources', 'licenses', 'studio-downloads.json')
  const pins = JSON.parse(readFileSync(manifest, 'utf8'))
  const bytes = Object.values(pins).reduce((sum, pin) => sum + pin.size, 0)
  stamp('First installation', {mode, pinnedBytes:bytes, ms:elapsed(start)})
  // Even the very first UI launch must work without this download cache.
  return [launcher, '--offline', '--install-root', runtime, '--cache', join(dir, 'Пустой кэш')]
}

// Keep tickets, project data, identifiers, filenames and raw error text out of CI.
function reason(message) {
  if (message === 'The selected file has an unsupported or incomplete header.') return 'header'
  if (message?.startsWith('No ASCII path for the Java classpath.')) return 'classpath'
  if (message?.startsWith('Static analysis stopped.')) return 'worker-stopped'
  if (message?.startsWith('Static analysis timed out.')) return 'worker-timeout'
  if (message?.startsWith('Ghidra installation is unavailable.')) return 'runtime'
  return /^Could not read the selected program \(([A-Za-z_]{1,48})\)\.$/.exec(message)?.[1] || 'unknown'
}

async function launch(browser, command, dir, restart, library) {
  const start = performance.now()
  const [exe,...args] = command
  const child = spawn(exe, [...args, '--headless', '--data-dir', join(dir, library)],
    {stdio:['ignore','pipe','ignore'], windowsHide:true})
  const done = once(child, 'exit')
  child.once('exit',(code,signal) => stamp('exit',code,signal))
  let page
  try {
    const input = createInterface({input:child.stdout})
    const [url] = await limit(Promise.race([once(input,'line'), done.then(() => {
      throw Error('Studio ended before the service became ready')
    })]), 60000, 'Waiting for the service')
    input.close()
    if (!/^http:\/\/127\.0\.0\.1:\d+\/#[0-9a-f]{64}$/.test(url)) throw Error('Missing private launch URL')
    const origin = new URL(url).origin
    const readyMs = elapsed(start), errors = []
    page = await freshPage(browser, {locale:'en-US', viewport:{width:1240,height:780}})
    page.setDefaultTimeout(20000)
    page.on('pageerror', error => errors.push(error.name))
    page.on('request', request => {
      if (!request.url().startsWith(origin+'/') && !/^(blob:|data:)/.test(request.url())) errors.push('Off-host request')
      if (restart && /\/(open|analyze)$/.test(new URL(request.url()).pathname) &&
          request.url().includes('/api/')) errors.push('Unexpected new analysis on restart')
    })
    const trace = (...fields) => stamp('Studio check', elapsed(start), ...fields)
    let failed
    const serviceFailure = new Promise(resolve => { failed = resolve })
    page.on('websocket', socket => socket.on('framereceived', ({payload}) => {
      let event
      try { event = JSON.parse(String(payload)) } catch { return }
      if (event?.type !== 'job') return
      if (['running','done','interrupted','error'].includes(event.status)) {
        trace('analysis', event.status, Number(event.progress))
        if (['interrupted','error'].includes(event.status)) {
          failed(Error('Analysis ' + event.status + ' / ' + reason(String(event.message))))
        }
      }
    }))
    page.on('response', response => {
      const route = new URL(response.url())
      if (route.origin !== origin) return
      const label = ['/desktop/example/example','/api/projects/open','/desktop/open'].includes(route.pathname)
        ? route.pathname : route.pathname.endsWith('/functions') ? 'functions' : null
      if (label || response.status() >= 400) trace(label || 'other', response.status())
    })
    await page.goto(url, {waitUntil:'domcontentloaded'})
    await page.locator('.rm-home').waitFor()
    await page.waitForFunction(() => document.documentElement.dataset.eventStream === 'connected')
    assert.ok(page.url() === origin+'/', 'Launch link must be removed')
    const homeMs = elapsed(start)
    trace('home and event stream ready')
    if (restart) await page.locator('.rm-recents .rm-row').click()
    else await page.locator('[data-example=elf]').click()
    const fn = page.locator('.rms-function').filter({hasText:'admission'}).first()
    try {
      const failure = await Promise.race([fn.waitFor({timeout:restart ? 20000 : 240000}), serviceFailure])
      if (failure) throw failure
    } catch (error) {
      trace('function rows', await page.locator('.rms-function').count().catch(() => -1), 'page errors', errors.length)
      throw error
    }
    await fn.click()
    await page.locator('.rms-title').filter({hasText:'admission'}).waitFor()
    await page.locator('.rms-code').first().waitFor()
    const codeMs = elapsed(start)
    await page.getByRole('button',{name:/^(Note|Заметка)$/}).first().click()
    const field = page.locator('.rms-note textarea')
    if (!restart) {
      await field.fill(note)
      const saved = page.waitForResponse(r => r.request().method() === 'PUT' &&
        new URL(r.url()).pathname.endsWith('/annotations'))
      await page.locator('.rms-note button[type="submit"]').click()
      assert.ok((await saved).ok(), 'Note write failed')
      await field.waitFor({state:'hidden'})
    } else {
      assert.equal(await field.inputValue(), note, 'Note did not survive the service restart')
    }
    await page.waitForFunction(() => window.rmPreferences.status() === 'saved')
    await page.locator('[data-desktop=quit]').click()
    assert.equal((await limit(done, 25000, 'Waiting for clean exit'))[0], 0)
    assert.deepEqual(errors, [])
    stamp(restart ? 'Offline restart' : 'First launch', {readyMs, homeMs, codeMs, throughExitMs:elapsed(start)})
  } finally {
    if (page) await page.close().catch(()=>{})
    if (child.exitCode === null && !child.killed && child.pid) {
      if (win) spawnSync('taskkill.exe',['/pid', String(child.pid), '/T', '/F'], {stdio:'ignore',windowsHide:true})
      else child.kill()
    }
    await limit(done, 10000, 'Process cleanup failed').catch(()=>{})
  }
}

async function main() {
  if (!process.env.RMX_BROWSER || !existsSync(process.env.RMX_BROWSER)) {
    throw Error('Set RMX_BROWSER to a local Chromium browser')
  }
  stamp('Studio smoke', process.platform, process.arch)
  const dir = mkdtempSync(join(tmpdir(), 'Studio smoke '))
  let browser
  try {
    const command = prepare(dir, process.argv.slice(2))
    browser = await chromium.launch({headless:true, executablePath:process.env.RMX_BROWSER})
    let firstFailure
    for (const library of ['Библиотека № 1','Library 1']) {
      stamp('Studio check library', library === 'Library 1' ? 'ASCII' : 'Unicode')
      try {
        for (const restart of [false,true]) await launch(browser,command,dir,restart,library)
        stamp('Studio check passed for this library')
      } catch (err) {
        firstFailure ??= err
        stamp('failure', /^Analysis (error|interrupted) \/ [\w-]+$/.test(err.message) ? err.message : err.name)
        if (win && resources) probe(dir,library)
      }
    }
    if (firstFailure) throw firstFailure
    assert.equal(existsSync(join(dir, 'Пустой кэш')), false, 'Launcher touched the empty cache')
    console.log('Project saved and restored in a fresh tab profile. Both service runs exited cleanly.')
  } finally {
    if (browser) await browser.close()
    rmSync(dir, {force:true,recursive:true,maxRetries:3})
  }
}
main().catch(error => {
  stamp('failed',error.name)
  process.exitCode = 1
})
