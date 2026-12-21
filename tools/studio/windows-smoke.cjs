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
const {verifyRecovery} = require('./recovery.cjs')
const stamp = (...fields) => {
  const line = JSON.stringify([new Date().toISOString(), ...fields])
  if (process.env.STUDIO_REPORT) appendFileSync(process.env.STUDIO_REPORT, line + '\n')
  console.log(line)
}
function sampleMemory(pid) {
  const monitor = spawn(process.env.STUDIO_PYTHON || (win ? 'python' : 'python3'),
    ['-IB', join(__dirname,'measure.py'),String(pid)], {stdio:['ignore','pipe','ignore'],windowsHide:true})
  let output = ''
  monitor.stdout.on('data', chunk => { output += chunk })
  return once(monitor,'close').then(([status]) => {
    if (status !== 0) return null
    const {peakMiB,samples} = JSON.parse(output)
    return Number.isFinite(peakMiB) && peakMiB>0 && Number.isInteger(samples) && samples>0 ? {peakMiB,samples} : null
  }).catch(() => null)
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
  stamp('installer exit',installed.status,installed.signal)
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

async function launch(browser, command, dir, restart, library, project) {
  const start = performance.now()
  const [exe,...args] = command
  const child = spawn(exe, [...args, '--headless', '--data-dir', join(dir, library)],
    {stdio:['ignore','pipe','ignore'], windowsHide:true})
  const memory = sampleMemory(child.pid)
  const done = once(child, 'exit')
  let stage = 'service startup'
  let status = 'pending'
  const step = name => { stage = name; stamp('stage',stage,elapsed(start)) }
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
    step('browser')
    page.setDefaultTimeout(20000)
    await page.addInitScript(() => {
      const samples = window.studioTiming = {ticks:0, maxLagMs:0}
      let last = performance.now()
      setInterval(() => {
        const now = performance.now()
        samples.maxLagMs = Math.max(samples.maxLagMs, Math.round(now-last-50))
        samples.ticks++
        last = now
      },50)
    })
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
        status = event.status
        trace('analysis', status, Number(event.progress))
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
      if (/^\/api\/binaries\/[^/]+\/annotations$/.test(route.pathname) && response.request().method()==='GET') {
        response.json().then(records => {
          trace('notes', 'same project', !restart || project.path === route.pathname,
            'same stored note', records.some(n => n.comment === note && n.address === project.address))
        }).catch(()=>trace('annotation read unavailable'))
      }
      if (label || response.status() >= 400) trace(label || 'other', response.status())
    })
    await page.goto(url, {waitUntil:'domcontentloaded'})
    await page.locator('.rm-home').waitFor()
    await page.waitForFunction(() => document.documentElement.dataset.eventStream === 'connected')
    assert.ok(page.url() === origin+'/', 'Launch link must be removed')
    const homeMs = elapsed(start)
    trace('home and event stream ready')
    step(restart ? 'reopen' : 'open example')
    if (restart) await page.locator('.rm-recents .rm-row').click()
    else await page.locator('[data-example=elf]').click()
    step('wait for function')
    const fn = page.locator('.rms-function').filter({hasText:'admission'}).first()
    try {
      const failure = await Promise.race([fn.waitFor({timeout:restart ? 20000 : 240000}), serviceFailure])
      if (failure) throw failure
    } catch (error) {
      trace('function rows', await page.locator('.rms-function').count().catch(() => -1), 'page errors', errors.length)
      throw error
    }
    step('select function')
    const wanted = await fn.locator('.rms-address').innerText()
    await fn.click()
    await page.locator('.rms-title').filter({hasText:'admission'}).waitFor()
    await page.locator('.rms-code').first().waitFor()
    const codeMs = elapsed(start)
    const timing = await page.evaluate(() => window.studioTiming)
    trace('first useful result',codeMs,timing)
    step(restart ? 'read note' : 'write note')
    await page.getByRole('button',{name:/^(Note|Заметка)$/}).first().click()
    const field = page.locator('.rms-note textarea')
    if (!restart) {
      await field.fill(note)
      const saved = page.waitForResponse(r => r.request().method() === 'PUT' &&
        new URL(r.url()).pathname.endsWith('/annotations'))
      await page.locator('.rms-note button[type="submit"]').click()
      const response = await saved
      assert.ok(response.ok(), 'Note write failed')
      const item = await response.json()
      project.path = new URL(response.url()).pathname
      project.address = item.address
      trace('note persisted',item.comment===note,'on admission',await page.locator('.rms-title').filter({hasText:'admission'}).isVisible())
      assert.equal(BigInt(item.address),BigInt(wanted),'Note moved to a different function')
      assert.equal(item.comment,note,'Note write did not persist the requested text')
      await field.waitFor({state:'hidden'})
    } else {
      assert.equal(BigInt(project.address),BigInt(wanted),'Reopened a different function')
      const restored = await field.inputValue()
      trace('note matches',restored===note,'on admission',await page.locator('.rms-title').filter({hasText:'admission'}).isVisible())
      assert.equal(restored, note, 'Note did not survive the service restart')
    }
    step('clean shutdown')
    await page.waitForFunction(() => window.rmPreferences.status() === 'saved')
    await page.locator('[data-desktop=quit]').click()
    assert.equal((await limit(done, 25000, 'Waiting for clean exit'))[0], 0)
    step('browser assertions')
    assert.deepEqual(errors, [])
    const throughExitMs = elapsed(start)
    const rss = await limit(memory,8000,'Memory sampler')
    assert.ok(rss,'Missing memory samples')
    stamp(restart ? 'Offline restart' : 'First launch', {readyMs, homeMs, codeMs, throughExitMs,...timing,...rss})
  } catch (error) {
    stamp('failure stage',stage,status,error.name)
    throw error
  } finally {
    if (page) await page.close().catch(()=>{})
    if (child.exitCode === null && child.signalCode === null && !child.killed && child.pid) {
      stamp('forced cleanup after failed check')
      if (win) spawnSync('taskkill.exe',['/pid', String(child.pid), '/T', '/F'], {stdio:'ignore',windowsHide:true})
      else child.kill()
    }
    await limit(done, 10000, 'Process cleanup failed').catch(()=>{})
    stamp('memory',await limit(memory,8000,'Memory sampler').catch(()=>null))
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
        const project = {}
        for (const restart of [false,true]) await launch(browser,command,dir,restart,library,project)
        stamp('Studio check passed for this library')
      } catch (err) {
        firstFailure ??= err
        stamp('failure', /^Analysis (error|interrupted) \/ [\w-]+$/.test(err.message) ? err.message : err.name)
        if (win && resources && /^Analysis error/.test(err.message)) probe(dir,library)
      }
    }
    if (firstFailure) throw firstFailure
    await verifyRecovery({browser,command,dir,log:stamp})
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
