// SPDX-License-Identifier: MIT
// Run against an assembled Studio Resources directory. Never open the user's library.
const assert = require('node:assert/strict')
const {spawn} = require('node:child_process')
const {once} = require('node:events')
const {mkdirSync, mkdtempSync, rmSync} = require('node:fs')
const {tmpdir} = require('node:os')
const {join, resolve} = require('node:path')
const {createInterface} = require('node:readline')
const {chromium} = require(require.resolve('playwright-core', {paths:[join(__dirname, 'browser'), __dirname]}))
const {freshPage} = require('./browser/profile.cjs')

async function limited(promise, duration, description) {
  let timer
  try {
    return await Promise.race([promise, new Promise((_,reject) => {
      timer = setTimeout(() => reject(Error(description)), duration)
    })])
  } finally { clearTimeout(timer) }
}

async function run() {
  if (!process.argv[2]) throw Error('Pass the installed Studio Resources folder')
  const root = resolve(process.argv[2])
  const python = join(root, 'python', process.platform === 'win32' ? 'python.exe' : 'bin/python3.12')
  const profile = mkdtempSync(join(tmpdir(), 'studio-browser-'))
  const service = spawn(python, ['-IB',join(root,'desktop.py'),'--headless','--data-dir',profile],
    {stdio:['ignore','pipe','inherit'],windowsHide:true})
  const done = once(service,'exit')
  let browser
  try {
    const input = createInterface({input:service.stdout})
    const [url] = await limited(Promise.race([once(input,'line'), done.then(()=>{ throw Error('Studio did not start') })]),
      60000,'Waiting for Studio')
    input.close()
    if (!/^http:\/\/127\.0\.0\.1:\d+\/#[a-f0-9]{64}$/.test(url)) throw Error('Invalid startup link')
    const origin = new URL(url).origin
    browser = await chromium.launch({executablePath:process.env.RMX_BROWSER,headless:true})
    const page = await freshPage(browser,{viewport:{width:1240,height:780}})
    const errors = []
    page.on('pageerror',e => errors.push(e.name))
    page.on('request',r => { if (!r.url().startsWith(origin+'/') && !/^(blob:|data:)/.test(r.url())) errors.push('Off-host request') })
    page.setDefaultTimeout(20000)
    await page.goto(url,{waitUntil:'domcontentloaded'})
    await page.locator('.rm-home').waitFor()
    assert.ok(page.url() === origin + '/','Launch ticket removed from the address bar')
    await page.waitForFunction(()=>document.documentElement.dataset.eventStream==='connected')
    await page.evaluate(()=>localStorage.setItem('rmx-display-v1',JSON.stringify({locale:'ru',motion:false})))
    await page.waitForFunction(()=>window.rmPreferences.status()==='saved')
    await page.reload({waitUntil:'domcontentloaded'})
    await page.locator('.rm-home').waitFor()
    assert.equal(await page.locator('html').getAttribute('lang'),'ru')
    const replay = await freshPage(browser,{})
    await replay.goto(url,{waitUntil:'domcontentloaded'})
    await replay.waitForFunction(()=>document.querySelector('#root')?.textContent.includes('Session unavailable') ||
      document.querySelector('#root')?.textContent.includes('Сеанс недоступен'))
    await replay.close()
    const fixture=process.argv[3]
    const example = !fixture && page.waitForResponse(r=>r.url()===origin+'/desktop/example/example')
    const opened = page.waitForResponse(r=>new URL(r.url()).pathname==='/api/projects/open')
    const detail = page.waitForResponse(async r => {
      if (!r.ok() || !/^\/api\/binaries\/[^/]+\/functions\/[^/]+$/.test(new URL(r.url()).pathname)) return false
      try { return Boolean((await r.json()).pseudocode?.trim()) } catch { return false }
    },{timeout:240000})
    detail.catch(()=>{})
    if(fixture){
      await page.locator('input[aria-label="Файл для обзора"]').first().setInputFiles(resolve(fixture))
    }else{
      await page.locator('[data-example=elf]').click()
      assert.ok((await example).ok())
    }
    assert.ok((await opened).ok())
    // The first import also starts a private JVM. Use the function budget here.
    await page.locator('.rms-studio').waitFor({timeout:240000})
    let fn = await (await detail).json()
    if (fn.name !== 'admission') {
      const admission = page.waitForResponse(async r=>{
        if (!r.ok() || !/^\/api\/binaries\/[^/]+\/functions\/[^/]+$/.test(new URL(r.url()).pathname)) return false
        try { return (await r.json()).name==='admission' } catch { return false }
      },{timeout:120000})
      admission.catch(()=>{})
      await page.locator('.rms-function').filter({hasText:'admission'}).first().click()
      fn=await (await admission).json()
    }
    assert.ok(fn.address && fn.pseudocode.length>12)
    assert.ok(fn.cfg?.nodes?.length && fn.type_info?.types?.length)
    if(fixture)assert.ok(fn.cfg.nodes.length >= 3 && fn.cfg.edges.length >= 3)
    const snap=async name=>{
      if(!process.env.RMX_STUDIO_SHOTS)return
      mkdirSync(process.env.RMX_STUDIO_SHOTS,{recursive:true})
      await page.locator('.rms-studio').screenshot({path:join(process.env.RMX_STUDIO_SHOTS,name+'.png')})
    }
    const tab=name=>page.getByRole('tab',{name,exact:true}).click()
    await tab('Graph')
    await page.getByRole('button',{name:/^CFG · /}).click()
    await page.locator('.rms-flow-node').first().waitFor()
    assert.equal(await page.locator('.rms-flow-node').count(),fn.cfg.nodes.length)
    await snap('graph')
    await page.getByRole('button',{name:'Открыть в ASM',exact:true}).click()
    await page.locator('.rms-listing-row.rms-highlight').first().waitFor()
    await tab('Info')
    await page.getByRole('button',{name:'Типы',exact:true}).click()
    await page.locator('.rms-type-details').waitFor()
    if(fixture) {
      const rendered = await page.locator('.rms-type-details').innerText()
      for (const name of ['Ticket','DWARF','adults','children','label','next','+0x18']) assert.ok(rendered.includes(name),name)
    }
    assert.equal(await page.locator('.rms-type-row').count(),fn.type_info.variables.length)
    await snap('types')
    console.log('ELF function admission rendered.', {blocks:fn.cfg.nodes.length, types:fn.type_info.types.length})
    await page.waitForFunction(()=>window.rmPreferences.status()==='saved')
    assert.deepEqual(errors,[])
    await page.locator('[data-desktop=quit]').click()
    assert.equal((await limited(done,25000,'Studio did not shut down'))[0],0)
    console.log('Browser Studio launch, local preferences, refresh, private session, sample import, pseudocode and exit passed.')
  } finally {
    if (browser) await browser.close()
    if (service.exitCode === null && !service.killed) service.kill()
    await done.catch(()=>{})
    if(process.env.RMX_UI_KEEP_PROFILE!=='1')rmSync(profile,{force:true,recursive:true})
  }
}
run().catch(e=>{console.error(String(e?.stack || e).replace(/#[a-f0-9]{64}/g,'#…')); process.exitCode=1})
