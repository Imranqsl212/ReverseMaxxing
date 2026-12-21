// SPDX-License-Identifier: MIT
// Exercise real interruption, release of the library lock and retry. This test
// owns both processes and a new temporary project, never a desktop profile.
const assert = require('node:assert/strict')
const {spawn, spawnSync} = require('node:child_process')
const {once} = require('node:events')
const {mkdtempSync} = require('node:fs')
const {join} = require('node:path')
const {createInterface} = require('node:readline')
const {freshPage} = require('../browser/profile.cjs')

const win = process.platform === 'win32'
async function bounded(task, ms) {
  let timer
  try {
    return await Promise.race([task, new Promise((_,reject) => {
      timer = setTimeout(() => reject(Error('Recovery deadline')), ms)
    })])
  } finally { clearTimeout(timer) }
}

function interrupt(child) {
  assert.ok(child.pid && child.exitCode === null && child.signalCode === null)
  if (win) {
    const kill = spawnSync('taskkill.exe',['/pid',String(child.pid),'/T','/F'],
      {windowsHide:true, stdio:'ignore', timeout:10000})
    assert.equal(kill.status, 0)
    return
  }
  // The private reader has its own process group. Find it by parentage only.
  // The service and optional installer share our detached test process group.
  const rows = spawnSync('ps',['-axo','pid=,ppid=,pgid='], {encoding:'utf8',timeout:5000})
  assert.equal(rows.status, 0)
  const listing = rows.stdout.trim().split('\n').map(row => row.trim().split(/\s+/).map(Number))
  const parents = new Set(listing.filter(([, ,group]) => group === child.pid).map(([pid]) => pid))
  process.kill(-child.pid,'SIGKILL')
  for (const [pid,parent,group] of listing) {
    if (parents.has(parent) && group === pid) {
      try { process.kill(-pid,'SIGKILL') } catch (e) { if (e.code !== 'ESRCH') throw e }
    }
  }
}

async function verifyRecovery({browser,command,dir,log}) {
  const start = performance.now()
  const record = (...fields) => log('recovery', Math.round(performance.now()-start), ...fields)
  const library = mkdtempSync(join(dir, 'Прерванная работа № '))
  const [exe,...args] = command
  let id
  for (const restart of [false,true]) {
    let stage = restart ? 'reopen' : 'start'
    const child = spawn(exe,[...args,'--headless','--data-dir',library],
      {stdio:['ignore','pipe','ignore'], windowsHide:true, detached:!win})
    const done = once(child,'exit')
    child.once('exit',(code,signal) => record('exit',code,signal))
    let page
    try {
      const input = createInterface({input:child.stdout})
      const [url] = await bounded(Promise.race([once(input,'line'),done.then(() => {
        throw Error('Early service exit')
      })]),60000)
      input.close()
      assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/#[0-9a-f]{64}$/.test(url))
      const origin = new URL(url).origin
      page = await freshPage(browser,{locale:'en-US',viewport:{width:1240,height:780}})
      page.setDefaultTimeout(20000)
      let errors = 0
      page.on('pageerror', () => { errors++; record('UI error') })
      let reportFailure
      const failedJob = new Promise(resolve => { reportFailure = resolve })
      page.on('websocket', socket => socket.on('framereceived', ({payload}) => {
        let event
        try { event = JSON.parse(String(payload)) } catch { return }
        if (event?.type !== 'job' || !['running','done','interrupted','error'].includes(event.status)) return
        record('analysis',event.status,Number(event.progress))
        if (event.status === 'error') reportFailure('backend error')
      }))
      page.on('request', request => {
        if (!request.url().startsWith(origin+'/') && !/^(blob:|data:)/.test(request.url())) errors++
        if (restart && new URL(request.url()).pathname === '/api/projects/open') errors++
      })
      await page.goto(url,{waitUntil:'domcontentloaded'})
      await page.locator('.rm-home').waitFor()
      await page.waitForFunction(() => document.documentElement.dataset.eventStream === 'connected')
      assert.ok(page.url() === origin+'/')
      record(stage,'home ready')
      const stop = page.locator('.rm-center').getByRole('button',{name:/^(Stop analysis|Остановить анализ)$/})
      const retry = page.locator('.rm-center').getByRole('button',{name:/^(Retry|Повторить)$/})
      const status = (expected, timeout=20000) => page.waitForResponse(async response => {
        if (!response.ok() || !/^\/api\/binaries\/[^/]+$/.test(new URL(response.url()).pathname)) return false
        const item = await response.json().catch(() => null)
        if (!item?.id || item.status !== expected) return false
        id ??= item.id
        return item.id === id
      }, {timeout})
      if (!restart) {
        stage = 'start bundled example'
        await Promise.all([status('analyzing'),page.locator('[data-example=elf]').click()])
        await stop.waitFor()
        assert.equal(errors,0)
        stage = 'interrupt active service'
        record(stage)
        interrupt(child)
        const [code,signal] = await bounded(done,10000)
        assert.ok(signal === 'SIGKILL' || (win && code !== 0))
        continue
      }
      stage = 'restore interrupted project'
      await Promise.all([status('interrupted'),page.locator('.rm-recents .rm-row').click()])
      await retry.waitFor()
      record(stage)
      stage = 'restart analysis'
      await Promise.all([status('analyzing'),retry.click()])
      await stop.waitFor()
      stage = 'cancel analysis'
      const [response] = await Promise.all([
        page.waitForResponse(r => /^\/api\/jobs\/[^/]+\/cancel$/.test(new URL(r.url()).pathname)),
        status('interrupted'),stop.click()
      ])
      assert.ok(response.ok() && (await response.json()).cancelled === true)
      await retry.waitFor()
      record(stage)
      stage = 'retry after cancellation'
      const result = await Promise.race([
        failedJob,done.then(() => 'service exited'),
        Promise.all([status('ready',240000),retry.click(),
          page.locator('.rms-function').filter({hasText:'admission'}).first().click({timeout:240000})])
      ])
      if (typeof result === 'string') {
        record(result)
        throw Error('Recovery failed')
      }
      await page.locator('.rms-title').filter({hasText:'admission'}).waitFor()
      await page.locator('.rms-code').first().waitFor()
      record(stage)
      stage = 'clean shutdown'
      await page.waitForFunction(() => window.rmPreferences.status() === 'saved')
      await page.locator('[data-desktop=quit]').click()
      assert.equal((await bounded(done,25000))[0],0)
      assert.equal(errors,0)
      record('passed')
    } catch (error) {
      // Automation errors may contain launch links or file paths.
      record('failed',stage,error.name === 'TimeoutError' ? 'timeout' : 'check failed')
      throw Error('Studio recovery failed during '+stage+(error.name === 'TimeoutError' ? ' (timeout)' : ''))
    } finally {
      if (page) await page.close().catch(()=>{})
      if (child.pid && child.exitCode === null && child.signalCode === null) interrupt(child)
      await bounded(done,10000).catch(()=>{})
    }
  }
}

module.exports = {verifyRecovery}
