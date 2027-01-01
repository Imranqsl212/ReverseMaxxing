// SPDX-License-Identifier: MIT
// Exercise the real, packaged local Reader. Use an isolated browser, a fresh
// config directory and the application's own build outputs as sample files.
const assert=require('node:assert/strict')
const {spawn,execFileSync}=require('node:child_process')
const {createHash}=require('node:crypto')
const {once}=require('node:events')
const {mkdtempSync,rmSync,readFileSync,existsSync,statSync,writeFileSync,unlinkSync,truncateSync}=require('node:fs')
const {join,resolve,basename}=require('node:path')
const {freshPage}=require('./browser/profile.cjs')
const {chromium}=require(require.resolve('playwright-core',{paths:[join(__dirname,'browser'),__dirname]}))
const {tmpdir}=require('node:os')
const {createInterface}=require('node:readline')
const folder=resolve(process.env.RMX_READER_OUTPUT || join(__dirname,'..','build','portable'))
const program=process.env.RMX_READER_PROGRAM?resolve(process.env.RMX_READER_PROGRAM):
  join(folder,process.platform==='win32'?'reader-host.exe':'reader-host')
const shots=process.env.RMX_READER_CAPTURE
const note='Проверено в учебном проекте'
const docFile=(name,obj)=>({name:name+'.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(obj))})
async function download(page,action,acknowledge=true,expectedName){
  const pending=page.waitForEvent('download')
  await action()
  const result=await pending
  if(expectedName)assert.equal(result.suggestedFilename(),expectedName)
  const chunks=[]
  for await(const chunk of await result.createReadStream())chunks.push(chunk)
  const json=JSON.parse(Buffer.concat(chunks).toString())
  if(acknowledge&&await page.locator('#saved').isVisible())await page.locator('#saved').click()
  return json
}
async function launch(home){
  const env={HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,XDG_CONFIG_HOME:home}
  for(const key of ['SystemRoot','WINDIR','TMP','TEMP','TMPDIR','LANG'])if(process.env[key])env[key]=process.env[key]
  const child=spawn(program,['--headless'],{cwd:home,windowsHide:true,stdio:['ignore','pipe','inherit'],env})
  const rl=createInterface({input:child.stdout})
  const timer=setTimeout(()=>child.kill(),10000)
  const response=await Promise.race([once(rl,'line'),once(child,'exit')])
  clearTimeout(timer)
  rl.close()
  const url=response[0]
  if(!/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{48}\/$/.test(url)){
    child.kill()
    throw Error('Reader host did not start a local session')
  }
  return {url,pid:child.pid,async exited(){
    if(child.exitCode!==null||child.signalCode!==null)return child.exitCode
    let timer
    try{
      return await Promise.race([
        once(child,'exit').then(([code])=>code),
        new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Reader stayed alive after End session')),6000)}),
      ])
    }finally{clearTimeout(timer)}
  },async stop(){
    if (child.exitCode!==null || child.signalCode!==null) return
    const done=once(child,'exit')
    child.kill('SIGINT')
    const timeout=setTimeout(()=>child.kill('SIGKILL'),6000)
    try {await done} finally {clearTimeout(timeout)}
  }}
}

async function run(){
  assert.ok(existsSync(program),'Run python3 portable/build.py --target host first.')
  const home=mkdtempSync(join(tmpdir(),'Reader тест ✿ '))
  const profile=join(home,...(process.platform==='darwin'?['Library','Application Support']:[]),'ReverseMaxxing Reader','progress-v1.json')
  let browser,server,context,page,observeTransfers
  const failures=[]
  let holdWorker,workerLoads=0,refuseNext=false
  const writes=[],dialogs=[]
  async function start({disableChannel=false}={}){
    if(context)await context.close()
    if(server)await server.stop()
    server=await launch(home)
    context=await browser.newContext({viewport:{width:1360,height:780},acceptDownloads:true,serviceWorkers:'block'})
    if(disableChannel)await context.addInitScript(()=>{globalThis.BroadcastChannel=undefined})
    let shuttingDown=false
    const observe=request=>{
      const url=request.url()
      if(shuttingDown&&url.startsWith(server.url))failures.push('local request after End session')
      if(url===server.url+'end-session')shuttingDown=true
      if(request.method()==='POST'&&url.startsWith(server.url))writes.push(url.slice(server.url.length))
      if(url===server.url+'lesson-worker.js')workerLoads++
      if(url.startsWith(server.url)||/^(data|blob):/.test(url))return true
      const kind=new URL(url).origin===new URL(server.url).origin?'outside session path':'external origin'
      failures.push('unexpected '+request.resourceType()+' request ('+kind+')')
      return false
    }
    const intercept=async route=>{
      if(!observe(route.request()))return route.abort()
      if(route.request().url()===server.url+'lesson-worker.js'&&holdWorker){
        await holdWorker
        // A stopped worker may already have cancelled this script request.
        return route.continue().catch(()=>{})
      }
      return route.continue()
    }
    await context.route('**/*',intercept)
    // Intercepting a 64 MiB POST copies its body through the test driver.
    // For the large transfers only, keep the URL and write assertions passive.
    observeTransfers=async()=>{
      await context.unroute('**/*',intercept)
      context.on('request',observe)
    }
    page=await freshPage(context)
    page.setDefaultTimeout(8500)
    page.on('pageerror',e=>failures.push(e.message))
    page.on('dialog',dialog=>{
      dialogs.push(dialog.message())
      if(refuseNext){refuseNext=false;return dialog.dismiss()}
      return dialog.accept()
    })
    await page.goto(server.url,{waitUntil:'load'})
    await page.locator('body[data-ready=true]').waitFor({state:'attached'})
    await page.evaluate(()=>document.fonts.ready)
  }
  const by=id=>page.locator('#'+id)
  const pg=id=>page.locator('[data-pg="'+id+'"]')
  const wait=(selector)=>page.locator(selector).waitFor({state:'visible'})
  const shot=async name=>{
    if(shots)await page.screenshot({path:join(shots,name+'.png')})
  }
  const opened=async id=>{
    await by(id).click()
    await pg('answer').waitFor()
  }
  const inputFiles=async (files,transferMs=0)=>{
    const started=performance.now()
    await by('file').setInputFiles(files)
    // The native metadata worker has a 15 s deadline per file. Bound batch
    // waits above it so failures point to the Reader result and not the test.
    const count=Array.isArray(files)?files.length:1
    await page.waitForFunction(()=>!document.getElementById('file').disabled,null,{timeout:10000+count*15000+transferMs})
    const elapsed=performance.now()-started
    if(elapsed>1500)console.log('File selection · '+count+' fixture(s) in '+Math.round(elapsed)+' ms')
  }
  const exportFile=()=>download(page,()=>by('save').click())
  const score=()=>pg('score').textContent()
  const saveSettled=()=>page.locator('[data-pg=save][data-state=saved]').waitFor({state:'attached'})
  const checkWidth=async(width,height)=>{
    await page.setViewportSize({width,height})
    const result=await page.evaluate(()=>Array.from(document.querySelectorAll(
      'body,body>header,body>footer,#tracking,#workspace,#lessons,.pg-root,#studio,#results,#course-panel,'+
      '#notice,#note-dialog[open],#note-editor,.note-actions,#history-dialog[open],#history-list,.revision-tools,'+
      '#find-dialog[open],#find-list,.find-input,#report-dialog[open],#report-form,'+
      '#review-dialog[open],#review-list,.review-toolbar,.review-comparison,#lesson-dialog[open],'+
      '#pixel-dialog[open],#pixel-panel,.pl-surface,.pl-content,.pl-desk,'+
      '#lab-dialog[open],.lab-top,.lab-panels,.lab-program,.lab-controls,#lab-inputs,#lab-report,.lab-actions,.course-actions'))
      .filter(el=>el.clientWidth&&el.scrollWidth>el.clientWidth+1).map(el=>[el.id||el.tagName,el.clientWidth,el.scrollWidth]))
    assert.deepEqual(result,[],'overflow at '+width+' '+JSON.stringify(result))
  }
  const lab=id=>by('lab-'+id)
  const state=name=>wait('#lab-report[data-state='+name+']')
  const field=id=>page.locator('#lab-inputs [data-field="'+id+'"]')
  const lang=id=>page.locator('[data-lab-lang='+id+']')
  const guard=()=>page.evaluate(()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true})))
  async function startupCases(){
    const empty=await browser.newContext({javaScriptEnabled:false,serviceWorkers:'block'})
    try{
      await empty.route('**/*',route=>route.request().url().startsWith(server.url)?route.continue():route.abort())
      const clean=await freshPage(empty)
      await clean.goto(server.url)
      assert.ok(await clean.locator('#startup').isVisible())
      assert.ok(!await clean.locator('#open').isVisible())
      assert.match(await clean.locator('#startup').textContent(),/JavaScript/)
    }finally{await empty.close()}
    assert.ok(!await by('startup').isVisible())
    assert.ok(await by('home').locator('img').evaluate(el=>el.naturalWidth>0))
    console.log('Startup OK. Native package serves a local icon and fallback instructions when JavaScript is unavailable.')
  }
  async function changeLanguage(value){
    await by('settings').click()
    const button=page.locator('[data-locale='+value+']')
    await button.click()
    await page.locator('[data-locale='+value+'][aria-pressed=true]:enabled').waitFor()
    await by('settings-close').click()
    assert.equal(await page.locator('html').getAttribute('lang'),value)
  }
  async function pixelCases(){
    const part=id=>page.locator('#pixel-dialog [data-lab='+id+']')
    const started=performance.now()
    await by('predict').click()
    await part('answer').waitFor()
    const ready=performance.now()
    await part('answer').fill('157')
    await part('check').click()
    assert.equal(await part('output').textContent(),'157')
    const result=performance.now()
    assert.equal(await part('evidence').getAttribute('data-observed'),'true')
    await part('step').first().press('ArrowRight')
    assert.equal(await part('step').nth(1).getAttribute('aria-pressed'),'true')
    await part('ir').click()
    assert.match(await part('reference').textContent(),/LLVM/)
    assert.ok(await page.locator('#pixel-panel [data-source][aria-current=step]').count())
    await shot('17-pixel')
    await part('compare').click()
    await part('answer').fill('158')
    await part('answer').press('Enter')
    assert.equal(await part('output').textContent(),'158')
    await part('first-change').click()
    assert.equal(await part('step').nth(1).getAttribute('aria-pressed'),'true')
    await shot('26-comparison')
    const pending=page.waitForEvent('download')
    await part('save').click()
    const report=await pending
    assert.match(report.suggestedFilename(),/^ReverseMaxxing-pixel\.md$/)
    const chunks=[]
    for await(const chunk of await report.createReadStream())chunks.push(chunk)
    const text=Buffer.concat(chunks).toString('utf8')
    assert.ok(text.includes('157')&&text.includes('158')&&text.includes('LLVM'))
    assert.match(text,/First change at step 2/)
    assert.ok(!text.includes('127.0.0.1'))
    for(const width of [320,375,912,1360])await checkWidth(width,width<500?640:760)
    await part('compare-back').click()
    assert.equal(await part('output').textContent(),'157')
    await part('close').click()
    assert.ok(await by('predict').evaluate(el=>el===document.activeElement))
    console.log('Pixel Lab OK. Automated click to prediction form '+Math.round(ready-started)+' ms, to first answer '+Math.round(result-started)+' ms. Compiler reference, C observation, 157 → 158 comparison, Markdown and restoration checked.')
  }
  async function localeCases(){
    const choice=join(profile,'..','language-v1.txt')
    const checkIntro=async language=>{
      const ru=language==='ru'
      assert.equal(await page.locator('#welcome h1').innerText(),ru?'Анализ\nфайла.':'Inspect\na binary.')
      assert.equal(await page.locator('#welcome .primary').getAttribute('id'),'choose')
      assert.equal(await by('choose').innerText(),ru?'Выбрать файл':'Choose file')
      assert.deepEqual(await page.locator('#welcome .row button:visible').evaluateAll(buttons=>buttons.map(el=>el.id)),['choose','try'])
      assert.deepEqual(await page.locator('#welcome .more-start button:visible').evaluateAll(buttons=>buttons.map(el=>el.id)),['predict','lessons-start'])
    }
    assert.equal(await page.locator('html').getAttribute('lang'),'en')
    await checkIntro('en')
    assert.equal(await by('library').textContent(),'Files')
    assert.ok(!existsSync(choice)&&!existsSync(profile))
    await shot('00-first-run')
    await pixelCases()
    for(const width of [320,412,862,925,1054,1360])await checkWidth(width,750)
    await page.keyboard.press('Control+Comma')
    await wait('#settings-dialog')
    await shot('15-settings')
    await page.keyboard.press('Escape')
    await changeLanguage('ru')
    assert.equal(readFileSync(choice,'utf8'),'ru')
    assert.equal(await by('library').textContent(),'Файлы')
    assert.equal(existsSync(profile),false)
    await start()
    assert.equal(await page.locator('html').getAttribute('lang'),'ru')
    await checkIntro('ru')
    await shot('00-first-run-ru')
    await opened('lessons-start')
    await pg('answer').fill('389')
    await changeLanguage('en')
    assert.equal(await pg('answer').inputValue(),'389')
    await saveSettled()
    assert.ok(await pg('save').isVisible())
    assert.match(await pg('save').textContent(),/In memory/)
    await by('library').click()
    const file={name:'Reader Example',sha256:'a'.repeat(64),size:111,annotations:[
      {address:'0x00A1',comment:'Files',bookmark:true,name:'Files'}]}
    await inputFiles(docFile('Комплект',{name:'Project 🎫',format:'rmx-project-manifest-v1',binaries:[file]}))
    assert.equal(await by('current').textContent(),'Files')
    assert.equal(await by('library').textContent(),'Files')
    await by('comment').fill('Notes')
    await shot('16-english')
    await changeLanguage('ru')
    assert.equal(await by('library').textContent(),'Файлы')
    assert.equal(await by('current').textContent(),'Files')
    assert.equal(await by('comment').inputValue(),'Notes')
    assert.equal(await by('title').inputValue(),'Project 🎫')
    assert.equal(await by('selector').textContent(),'0x00A1')
    assert.ok(await guard())
    await exportFile()
    assert.equal(await guard(),false)
    await by('undo').click()
    assert.equal(await by('comment').inputValue(),'Files')
    assert.ok(await guard())
    await page.keyboard.press('Control+Shift+z')
    assert.equal(await by('comment').inputValue(),'Notes')
    assert.equal(await guard(),false)
    await by('title').fill('Desk')
    await by('bookmark').uncheck()
    await by('remove-note').click()
    assert.ok(await by('comment').isDisabled())
    await by('history').click()
    await shot('18-history')
    for(const width of [320,600,1050,1360])await checkWidth(width,740)
    await page.locator('[data-position="1"]').click()
    assert.equal(await by('title').inputValue(),'Project 🎫')
    assert.equal(await by('comment').inputValue(),'Notes')
    assert.equal(await by('bookmark').isChecked(),true)
    assert.equal(await guard(),false)
    await by('comment').fill('Another branch')
    assert.ok(await by('redo').isDisabled())
    await exportFile()
    await by('close').click()
    assert.ok(await by('history').isDisabled())
    assert.equal(await by('history-list').textContent(),'')
    console.log('History OK. Saved state, keyboard undo and redo, deletion, restoring a step, branching and disposal.')
    console.log('Language OK. English on first run, opt-in Russian retained across restart, user text, position and changes preserved.')
  }
  async function sessionCases(){
    const pageColor=()=>page.evaluate(()=>getComputedStyle(document.documentElement).backgroundColor)
    const currentColor=await pageColor()
    const data={format:'rmx-project-manifest-v1',name:'Session',binaries:[
      {name:'lesson',sha256:'a'.repeat(64),size:125,annotations:[
        {address:'0x00A1',comment:'Initial',bookmark:false,name:null}]}]}
    await inputFiles(docFile('Session',data))
    await by('comment').fill('Unsaved example')
    await by('settings').click()
    refuseNext=true
    await by('end-session').click()
    assert.ok(await by('settings-dialog').isVisible())
    assert.match(dialogs.at(-1),/unsaved|несохранён/)
    await by('settings-close').click()
    assert.equal(await by('comment').inputValue(),'Unsaved example')
    await exportFile()
    assert.equal(await guard(),false)
    await by('settings').click()
    await by('end-session').click()
    await wait('#ended')
    assert.equal(await by('comment').count(),0)
    assert.ok(await by('ended').locator('h1').evaluate(el=>el===document.activeElement))
    assert.equal(await guard(),false)
    assert.equal(new URL(page.url()).pathname,'/')
    assert.equal(await pageColor(),currentColor)
    assert.equal(await server.exited(),0)
    await shot('22-ended')
    await start()
    assert.ok(await by('welcome').isVisible())
    assert.equal(await by('comment').inputValue(),'')
    console.log('Session OK. Unsaved work retained on cancel. Explicit shutdown exited cleanly, cleared tab, restarted with empty workspace.')
  }
  async function peerShutdown(){
    const note={address:'0x0042',name:'Receipt',comment:'Original',bookmark:true}
    const data={format:'rmx-project-manifest-v1',name:'Working tab',binaries:[
      {name:'Lesson',size:25,sha256:'f'.repeat(64),annotations:[note]}]}
    await inputFiles(docFile('Working tab',data))
    await by('comment').fill('Museum ticket 🎫')
    assert.equal(await guard(),true)
    // Simulate one failed heartbeat followed by a successful one. A failed
    // request alone cannot prove that the service has stopped.
    const ping=()=>page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
    await page.route(server.url+'pulse',route=>route.abort(),{times:1})
    await ping()
    await wait('#service[data-state=unavailable]')
    assert.equal(await by('connection').getAttribute('role'),'status')
    await ping()
    await wait('#service[data-state=ready]')
    const peer=await freshPage(context)
    peer.on('dialog',dialog=>dialog.accept())
    peer.on('pageerror',e=>failures.push(e.message))
    await peer.goto(server.url)
    await peer.locator('body[data-ready=true]').waitFor({state:'attached'})
    await peer.locator('#settings').click()
    await peer.locator('#end-session').click()
    await peer.locator('#ended').waitFor()
    assert.equal(await server.exited(),0)
    await wait('#service[data-state=ended]')
    assert.equal(await guard(),true)
    await page.bringToFront()
    await ping()
    assert.equal(await by('comment').inputValue(),'Museum ticket 🎫')
    await by('settings').click()
    await page.locator('[data-locale=ru]').click()
    assert.match(await by('end-session').textContent(),/Очистить/)
    refuseNext=true
    await by('end-session').click()
    assert.match(dialogs.at(-1),/несохранён/)
    await by('settings-close').click()
    assert.match(await by('connection').textContent(),/Сеанс завершён/)
    for(const width of [320,418,990,1280])await checkWidth(width,720)
    await shot('29-peer-ended')
    assert.equal(await guard(),true)
    await by('undo').click()
    assert.equal(await by('comment').inputValue(),'Original')
    await by('redo').click()
    note.comment='Museum ticket 🎫'
    assert.deepEqual(await exportFile(),data)
    assert.equal(await guard(),false)
    await by('settings').click()
    await by('end-session').click()
    await wait('#ended')
    await start()
    await inputFiles(docFile('Recovered',data))
    assert.equal(await by('comment').inputValue(),note.comment)
    await by('close').click()
    console.log('Second tab OK. Temporary interruption recovered. Real shutdown in the other tab left edits, history and export available without contacting a stopped service.')
  }
  async function lostHost(){
    await start({disableChannel:true})
    const note={address:'0x0042',name:'Ticket',comment:'Before',bookmark:false}
    const data={format:'rmx-project-manifest-v1',name:'Interrupted',binaries:[
      {name:'Lesson',size:30,sha256:'d'.repeat(64),annotations:[note]}]}
    await inputFiles(docFile('Interrupted',data))
    await by('comment').fill('Saved after interruption')
    assert.equal(await guard(),true)
    // No notification. The next visibility check sees a real stopped host.
    await server.stop()
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
    await wait('#service[data-state=unavailable]')
    assert.equal(await guard(),true)
    await changeLanguage('ru')
    assert.match(await by('connection').textContent(),/Нет связи/)
    assert.equal(await guard(),true)
    note.comment='Saved after interruption'
    const output=await exportFile()
    assert.deepEqual(output,data)
    assert.equal(await guard(),false)
    await start()
    await inputFiles(docFile('Recovered',output))
    assert.equal(await by('comment').inputValue(),note.comment)
    await by('close').click()
    console.log('Lost service OK. Without cross-tab notifications a new check detected the stopped host. Reopened an exact copy of work exported offline.')
  }
  // Opt-in session longer than the host inactivity limit. Editing, filtering
  // and exporting a manifest happen locally without refreshing the service
  // timer. The regular heartbeat must therefore keep this instance alive.
  async function activeSession(seconds){
    assert.ok(Number.isInteger(seconds)&&seconds>=0&&seconds<=3600)
    const sample={name:'Museum 🎫',format:'rmx-project-manifest-v1',binaries:[
      {name:'Gallery',size:512,sha256:'b'.repeat(64),annotations:Array.from({length:10000},(_,i)=>({
        address:'0x'+(0x1000+i).toString(16),name:null,bookmark:i%100===0,
        comment:'Gallery 🎫 '+i+'\r\nDesk '+String(i).padStart(4,'0'),
      }))}]}
    const cdp=await context.newCDPSession(page)
    await cdp.send('Performance.enable')
    const started=performance.now()
    const snapshot=async cycle=>{
      const {metrics}=await cdp.send('Performance.getMetrics')
      const get=name=>metrics.find(item=>item.name===name)?.value
      let hostKiB=null
      if(['darwin','linux'].includes(process.platform)){
        try{
          hostKiB=Number(execFileSync('/bin/ps',['-o','rss=','-p',String(server.pid)],{encoding:'utf8',stdio:['ignore','pipe','ignore']}))||null
        }catch{/* RSS sampling is optional on restricted hosts. */}
      }
      console.log(JSON.stringify({cycle,elapsedMs:Math.round(performance.now()-started),hostKiB,
        jsBytes:get('JSHeapUsedSize'),nodes:get('Nodes'),heartbeats:writes.filter(p=>p==='pulse').length}))
    }
    const open=()=>inputFiles(docFile('Gallery',sample))
    await open()
    await snapshot(0)
    let cycle=0
    do{
      const i=cycle*919%10000
      const record=sample.binaries[0].annotations[i]
      await page.keyboard.press('Control+Shift+f')
      await by('find-query').fill(record.address)
      await wait('#find-list button[data-index="0"]')
      await by('find-query').press('Enter')
      assert.equal(await by('selector').textContent(),record.address)
      const previous=record.comment.replace(/\r\n/g,'\n')
      assert.equal(await by('comment').inputValue(),previous)
      record.comment='Record '+cycle+' · 🎫'
      await by('comment').fill(record.comment)
      await by('undo').click()
      assert.equal(await by('comment').inputValue(),previous)
      await by('redo').click()
      assert.equal(await by('comment').inputValue(),record.comment)
      if(++cycle%10===0){
        assert.deepEqual(await exportFile(),sample)
        await by('close').click()
        await open()
      }
      // Simulate a user reading each result between edits.
      const remaining=seconds*1000-(performance.now()-started)
      if(remaining>0)await new Promise(resolve=>setTimeout(resolve,Math.min(remaining,3800)))
      if(cycle%5===0)await snapshot(cycle)
    }while(performance.now()-started<seconds*1000)
    assert.deepEqual(await exportFile(),sample)
    assert.ok(!(await guard()))
    await snapshot(cycle)
    await by('close').click()
    await cdp.detach()
    console.log('Active session OK. '+cycle+' cross-list selections, edits and undo/redo cycles with 10,000 notes.')
  }
  async function projectSearchCases(){
    const common={name:'Музей 🎫',sha256:'a'.repeat(64),size:2048}
    const file={...common,annotations:Array.from({length:10000},(_,i)=>({
      address:'0x'+(i+100).toString(16),name:null,comment:'Desk '+i,bookmark:false}))}
    const other={...common,annotations:[{address:'0x000A',name:'alias',comment:'Café [2]',bookmark:true}]}
    const data={format:'rmx-project-manifest-v1',name:'Учебные записи',binaries:[file,other]}
    await inputFiles(docFile('Unchanged',data))
    await page.keyboard.press('Control+Shift+f')
    assert.ok(await by('find-query').evaluate(el=>el===document.activeElement))
    const results=page.locator('#find-list button')
    await by('find-query').fill('Desk')
    await results.nth(79).waitFor({state:'attached'})
    assert.equal(await results.count(),80)
    await by('find-query').fill('Nothing')
    await by('find-query').fill('CAFE\u0301 [2]')
    await wait('#find-list button[data-index="1"]')
    await shot('19-project-search')
    for(const width of [320,375,740,1360])await checkWidth(width,740)
    await by('find-query').press('Enter')
    assert.equal(await by('selector').textContent(),'0x000A')
    assert.equal(await by('comment').inputValue(),'Café [2]')
    await by('comment').fill('Last desk')
    await by('find-all').click()
    await by('find-query').fill('Desk 9999')
    await wait('#find-list button[data-index="0"]')
    await by('find-query').press('ArrowDown')
    await page.keyboard.press('Enter')
    assert.equal(await by('comment').inputValue(),'Desk 9999')
    await by('comment').fill('Changed desk')
    await by('history').click()
    await page.locator('[data-position="0"]').click()
    assert.equal(await guard(),false)
    assert.deepEqual(await exportFile(),data)
    await by('find-all').click()
    await by('find-scope').selectOption('bookmarks')
    await wait('#find-list button[data-index="1"]')
    assert.equal(await results.count(),1)
    await page.keyboard.press('Escape')
    await by('close').click()
    assert.equal(await by('find-query').inputValue(),'')
    assert.equal(await by('find-list').textContent(),'')
    console.log('Search OK. Two equal names and digests, 10,001 notes, bounded results, exact rows, Unicode, keyboard and cross-file restore.')
  }
  async function reportCases(){
    const sample={format:'rmx-project-manifest-v1',name:'Private project',binaries:[
      {name:'Private item',sha256:'1'.repeat(64),size:120,annotations:[
        {address:'0x00A1',name:'Ticket',comment:'Edited later',bookmark:false},
        {address:'0x00A2',name:'Desk',comment:'🎫\r\nSecond line',bookmark:true},
      ]},
      {name:'Private neighbour',sha256:'2'.repeat(64),size:22,annotations:[
        {address:'0xFE',name:'Museum',comment:'Unrelated',bookmark:true}]}]}
    await inputFiles(docFile('Report',sample))
    await by('comment').fill('Public teaching note')
    await by('report').click()
    const preview=()=>by('report-preview').inputValue()
    assert.equal(await by('report-scope').inputValue(),'current')
    assert.match(await preview(),/0x00A1/)
    assert.doesNotMatch(await preview(),/0x00A2|Ticket|Public|Private|Museum|Unrelated/)
    await by('report-comments').check()
    assert.match(await preview(),/Public teaching note/)
    await by('report-scope').selectOption('bookmarks')
    assert.match(await preview(),/0x00A2/)
    assert.doesNotMatch(await preview(),/0x00A1|Public|Private|Unrelated|Desk/)
    await by('report-names').check()
    assert.match(await preview(),/Desk/)
    await by('report-scope').selectOption('file')
    const text=await preview()
    assert.match(text,/0x00A1/)
    assert.match(text,/0x00A2/)
    assert.doesNotMatch(text,/0xFE|Unrelated|Museum|11111111|Private/)
    await shot('21-notes-report')
    for(const width of [320,375,820,1360])await checkWidth(width,690)
    await by('report-select').click()
    assert.equal(await by('report-preview').evaluate(el=>el.selectionEnd-el.selectionStart),text.length)
    const pending=page.waitForEvent('download')
    await by('report-save').click()
    const output=await pending
    assert.equal(output.suggestedFilename(),'ReverseMaxxing-notes.txt')
    const chunks=[]
    for await(const chunk of await output.createReadStream())chunks.push(chunk)
    assert.equal(Buffer.concat(chunks).toString('utf8'),text)
    await by('report-close').click()
    assert.ok(await guard())
    await by('report').click()
    assert.doesNotMatch(await preview(),/Desk|Ticket|Public|🎫/)
    await page.keyboard.press('Escape')
    assert.ok(await by('report').evaluate(el=>el===document.activeElement))
    const restored=await exportFile()
    assert.equal(restored.binaries[0].annotations[1].comment,'🎫\r\nSecond line')
    await by('close').click()
    assert.equal(await preview(),'')
    console.log('Report OK. Selected note, bookmarks and all current-file notes. Exact UTF-8, fields off by default, no neighbouring data, original CRLF and unsaved state preserved.')
  }
  async function readingCases(){
    const data={format:'rmx-project-manifest-v1',name:'Gallery',binaries:[
      {name:'Музей · 🎫'.repeat(24),sha256:'e'.repeat(64),size:121,annotations:[
        {address:'0x000A',name:'Counter',comment:'🎫 One\r\nTwo',bookmark:true},
        {address:'0x000B',name:'Ticket',comment:'Second',bookmark:false}]},
      {name:'Second',sha256:'f'.repeat(64),size:122,annotations:[
        {address:'0x000B',name:'Neighbour',comment:'Other file',bookmark:true}]}]}
    await inputFiles(docFile('Read',data))
    await by('title').fill('🎫'.repeat(121))
    assert.equal(await by('title').inputValue(),data.name)
    await by('comment').fill('A'.repeat(10001))
    assert.equal(await by('comment').inputValue(),'🎫 One\nTwo')
    await by('new-note').click()
    const oversized='0x'+'1'.repeat(17)
    await by('note-address').fill(oversized)
    await by('note-name').fill('Ticket')
    await by('note-apply').click()
    assert.equal(await by('note-address').inputValue(),oversized)
    assert.equal(await by('note-address').getAttribute('aria-invalid'),'true')
    await by('note-address').fill('0x1')
    await by('note-name').fill('X'.repeat(121))
    await by('note-apply').click()
    assert.equal(await by('note-name').getAttribute('aria-invalid'),'true')
    await by('note-cancel').click()
    assert.equal(await guard(),false)
    assert.deepEqual(await exportFile(),data)
    await page.evaluate(()=>document.documentElement.style.fontSize='20px')
    for(const width of [320,375,640,785,900,1052,1280,1920])await checkWidth(width,width===640?390:780)
    await shot('24-scaled-project')
    await page.evaluate(()=>document.documentElement.style.removeProperty('font-size'))
    await page.emulateMedia({forcedColors:'active',reducedMotion:'reduce'})
    await checkWidth(1030,688)
    assert.equal(await page.locator('#results .chosen').evaluate(el=>getComputedStyle(el).outlineStyle),'solid')
    await page.emulateMedia({forcedColors:'none',reducedMotion:'no-preference'})
    await page.setViewportSize({width:1360,height:780})
    await page.locator('#results [data-row]').nth(1).click()
    await page.keyboard.press('Alt+3')
    const map=page.frameLocator('#demo')
    const open=map.locator('[data-action=reader]')
    const chosen=map.locator('.node.picked')
    await open.waitFor()
    assert.equal(await chosen.getAttribute('data-id'),'0xb')
    await shot('23-map-selection')
    await map.locator('[data-action=next]').click()
    assert.equal(await chosen.getAttribute('data-id'),'0xa')
    await open.press('Enter')
    assert.equal(await by('selector').textContent(),'0x000A')
    assert.ok(await page.locator('#results .chosen').evaluate(el=>el===document.activeElement))
    await page.locator('#files button').nth(1).click()
    await by('map').click()
    await open.waitFor()
    assert.equal(await chosen.locator('.fn').textContent(),'Neighbour')
    await open.press('Alt+1')
    assert.ok(await by('workspace').isVisible())
    assert.equal(await by('comment').inputValue(),'Other file')
    await inputFiles(docFile('Graph',{format:'rmx-map-v1',name:'Graph',nodes:[
      {address:'0xb',name:'Imported',calls:[],imports:[]}]}))
    await by('demo').waitFor()
    assert.equal(await chosen.locator('.fn').textContent(),'Imported')
    assert.equal(await open.count(),0)
    await by('library').click()
    await by('map').click()
    await open.click()
    assert.equal(await by('comment').inputValue(),'Other file')
    assert.equal(await guard(),false)
    await by('close').click()
    console.log('Reading OK. Oversize edits rejected intact. Scaled text, compact and large layouts, forced colors, synchronized local addresses, exact original spelling, foreign map isolated.')
  }
  async function reviewCases(){
    const file={name:'Gallery',size:24,sha256:'d'.repeat(64),annotations:[
      {address:'0x000A',name:'Desk',comment:'A\r\nB',bookmark:false},
      {address:'0x000B',name:'Stay',comment:'Keep this',bookmark:true},
    ]}
    const copy={...file,name:'Neighbour',annotations:[
      {address:'0xa',name:'Desk',comment:'Other item',bookmark:true}]}
    const original={format:'rmx-project-manifest-v1',name:'Museum',binaries:[file,copy]}
    const incoming={...file,annotations:[
      {address:'0xa',name:'Counter',comment:'A\nB',bookmark:true},
      {address:'0xb',name:'Desk',comment:'Other comment',bookmark:false},
      ...Array.from({length:13},(_,i)=>({address:'0x'+(32+i).toString(16),name:null,comment:'Gallery 🎫 '+i,bookmark:false})),
    ]}
    const item=address=>page.locator('[data-review-address="'+address+'"]')
    const review=async files=>{
      await by('review-file').setInputFiles(docFile('Incoming',{...original,binaries:files}))
      await page.waitForFunction(()=>!document.getElementById('file').disabled)
    }
    await inputFiles(docFile('Original',original))
    await review([{...incoming,size:23}])
    assert.equal(await by('review-dialog').isVisible(),false)
    assert.match(await by('notice-text').textContent(),/SHA-256/)
    await review([incoming,incoming])
    assert.equal(await by('review-dialog').isVisible(),false)
    assert.equal(await guard(),false)
    await review([copy,incoming])
    await by('review-dialog').waitFor()
    assert.ok(await by('review-apply').isDisabled())
    assert.equal(await page.locator('[data-review-address]').count(),12)
    await by('review-new').click()
    assert.ok(!await item('0x000A').isChecked())
    assert.equal(await page.locator('[data-review-address]:checked').count(),10)
    await by('review-clear').click()
    await by('review-scope').selectOption('replace')
    assert.equal(await page.locator('[data-review-address]').count(),2)
    await item('0x000A').check()
    await shot('25-review')
    for(const width of [320,375,860,1360])await checkWidth(width,700)
    await page.keyboard.press('Escape')
    assert.equal(await guard(),false)
    assert.deepEqual(await exportFile(),original)
    await review([copy,incoming])
    await item('0x000A').check()
    await by('review-next').click()
    await item('0x2c').check()
    refuseNext=true
    await by('review-apply').click()
    assert.ok(await by('review-dialog').isVisible())
    await by('review-apply').click()
    assert.equal(await by('selector').textContent(),'0x000A')
    assert.equal(await by('current').textContent(),'Counter')
    assert.ok(await by('bookmark').isChecked())
    assert.ok(await guard())
    await by('undo').click()
    assert.equal(await guard(),false)
    assert.deepEqual(await exportFile(),original)
    await by('redo').click()
    const result=await exportFile()
    assert.deepEqual(result.binaries[0].annotations,[
      {...file.annotations[0],name:'Counter',bookmark:true},file.annotations[1],incoming.annotations.at(-1),
    ])
    assert.deepEqual(result.binaries[1],copy)
    await by('close').click()
    assert.equal(await by('review-list').textContent(),'')
    await inputFiles(docFile('Reopened',result))
    await review(result.binaries)
    assert.equal(await by('review-dialog').isVisible(),false)
    assert.equal(await by('notice').getAttribute('class'),'')
    assert.deepEqual(await exportFile(),result)
    await by('close').click()
    console.log('Shared notes OK. Digest/size/name matching, ambiguity refusal, paginated choices, conflict preview, cancellation, one-step undo/redo, no neighbouring edits, export and reopen.')
  }
  async function projectNotesCases(folder){
    // Use either the fixed classroom sample or a pair of small exports from
    // an isolated Studio teaching profile. Neither file is run or attached.
    const sample=Buffer.from('Ticket desk\r\nTotal 380\n')
    const data=sample.toString('base64'),sha256=createHash('sha256').update(sample).digest('hex')
    const note={address:'0x0A',name:'Total',comment:'Check total',bookmark:true}
    let project={format:'rmx-portable-project-v2',name:'Sender',layout:{other:'Sender settings'},pipeline:null,
      binaries:[{name:'Receipt',data,sha256,annotations:[note]}]}
    let manifest={format:'rmx-project-manifest-v1',project:{name:'Sender',
      binaries:[{id:'7',name:'Receipt',size:sample.length,sha256}],annotations:{7:[{...note,bookmark:1}]}}}
    if(folder){
      const read=name=>{
        const path=join(folder,name)
        assert.ok(statSync(path).size<=2*1024*1024,'Use small teaching fixtures only')
        return JSON.parse(readFileSync(path,'utf8'))
      }
      project=read('rmx-project.json')
      manifest=read('rmx-manifest-1.5.json')
    }
    assert.equal(project.format,'rmx-portable-project-v2')
    assert.equal(manifest.format,'rmx-project-manifest-v1')
    assert.equal(project.binaries.length,1)
    const source=project.binaries[0]
    assert.equal(source.annotations.length,1)
    assert.equal(manifest.project.binaries[0].sha256,source.sha256)
    const dest={name:'Local',size:Buffer.from(source.data,'base64').length,sha256:source.sha256,annotations:[]}
    const original={format:'rmx-project-manifest-v1',name:'Receiving project',binaries:[dest]}
    const before=writes.length
    await inputFiles(docFile('Receiving project',original))
    const review=async incoming=>{
      await by('review-file').setInputFiles(docFile('Review',incoming))
      await page.locator('#open:enabled').waitFor({state:'attached'})
    }
    await review({...project,binaries:[{...source,data:Buffer.from('Other').toString('base64')}]})
    await wait('#notice.error')
    assert.match(await by('notice-text').textContent(),/SHA-256/)
    assert.equal(await guard(),false)
    for(const doc of [manifest,project]){
      await review(doc)
      await by('review-dialog').waitFor()
      await by('review-new').click()
      assert.equal(await page.locator('[data-review-address]:checked').count(),1)
      await by('review-apply').click()
      const saved=await exportFile()
      assert.deepEqual(saved,{...original,binaries:[{...dest,annotations:source.annotations}]})
      await by('undo').click()
      assert.deepEqual(await exportFile(),original)
    }
    assert.deepEqual(writes.slice(before).filter(path=>path!=='pulse'),[],'review should stay in the browser')
    await by('close').click()
    console.log((folder?'Studio exports':'Teaching JSON')+' OK. Full project and 1.5 manifest produced identical notes. Rejection, undo, zero file inspection requests and no transferred bytes or settings.')
  }
  // A relocatable ELF header with no instructions or entry point. The file
  // chooser reads the actual byte length, including the sparse zero padding.
  function emptyObject(name,size=64){
    const path=join(home,name)
    const bytes=Buffer.alloc(64)
    bytes.set([0x7f,69,76,70,2,1,1])
    bytes.writeUInt16LE(1,16)
    bytes.writeUInt16LE(62,18)
    bytes.writeUInt32LE(1,20)
    bytes.writeUInt16LE(64,52)
    writeFileSync(path,bytes)
    truncateSync(path,size)
    return path
  }
  async function projectLimitCases(){
    const MiB=1024*1024,limit=64*MiB
    // Only these five large reads have to move 64–86 MiB through Chromium
    // before the native worker runs. Check that the host saw each read.
    const largeRead=async path=>{
      const first=writes.length
      await inputFiles(path,90000)
      assert.ok(writes.slice(first).includes('read'),'large file reached the local Reader')
    }
    const russian=await page.locator('html').getAttribute('lang')==='ru'
    const initial={format:'rmx.playground/1',lesson:'receipt',exercise:0,completed:[],attempts:Array(18).fill(0),inputs:[]}
    const project={format:'rmx-portable-project-v2',name:'Course 🎫',binaries:[],pipeline:null,
      layout:{rmxPlaygroundV1:{revision:1,progress:initial}}}
    const startCourse=async()=>{
      await inputFiles(docFile('Lessons',project))
      await pg('answer').fill('380')
      await pg('answer').press('Enter')
      await saveSettled()
      assert.equal(await score(),'1 / 18')
      assert.ok(await guard())
    }
    const expected={...initial,completed:[0],attempts:[1,...Array(17).fill(0)]}
    const progress=async()=>{
      const copy=await download(page,()=>by('course-share').click(),false)
      return copy.layout.rmxPlaygroundV1.progress
    }
    await startCourse()
    for(const size of [65*MiB,limit+1]){
      const first=writes.length
      await inputFiles(emptyObject('oversize.o',size))
      assert.ok(await by('save').isEnabled(),'project export disabled after '+size+' bytes')
      assert.match(await by('notice-text').textContent(),russian?/64 МиБ.*сохраните и закройте проект/:/64 MiB.*save and close the project/)
      assert.equal(await by('lessons').getAttribute('data-storage'),'project')
      assert.deepEqual(await progress(),expected)
      assert.ok(await guard())
      assert.ok(!writes.slice(first).includes('read'),'reject before sending the file')
      console.log('Project limit · '+size+' bytes rejected. Project still visible, editable and exportable.')
    }
    // Cancel an in-progress, otherwise valid addition in the same course.
    const tiny=emptyObject('tiny.o')
    const request=server.url+'read'
    let release
    const held=new Promise(resolve=>{release=resolve})
    await page.route(request,async route=>{await held;await route.abort().catch(()=>{})})
    try{
      const started=page.waitForRequest(request)
      await by('file').setInputFiles(tiny)
      await started
      await by('stop-reading').click()
      await by('stop-reading').waitFor({state:'hidden'})
    }finally{release();await page.unroute(request)}
    assert.deepEqual(await progress(),expected)
    await pg('next').click()
    await saveSettled()
    const edited={...expected,exercise:1}
    const copy=await exportFile()
    assert.deepEqual(copy.layout.rmxPlaygroundV1.progress,edited)
    await by('library').click()
    await by('close-empty').click()
    await inputFiles(docFile('Recovered',copy))
    await pg('answer').waitFor()
    assert.deepEqual(await progress(),edited)
    // A failed destination must leave the course pending and downloadable.
    await page.evaluate(()=>{
      Object.defineProperty(window,'showSaveFilePicker',{configurable:true,value:async()=>({
        name:'unwritable.json',getFile:async()=>new File([],'unwritable.json'),
        createWritable:async()=>{throw new DOMException('Full','QuotaExceededError')}
      })})
    })
    await inputFiles(tiny)
    await by('save-as').click()
    await wait('#notice.error')
    assert.match(await by('notice-text').textContent(),russian?/Не удалось сохранить копию/:/Could not save/)
    assert.ok(await guard())
    assert.deepEqual((await exportFile()).layout.rmxPlaygroundV1.progress,edited)
    await by('close').click()
    console.log('Project limit · cancelled read, edited, exported, reopened and recovered after failed write.')
    await observeTransfers()
    await largeRead(emptyObject('standalone.o',65*MiB))
    assert.equal(await by('filename').textContent(),'standalone.o')
    assert.ok(await by('save').isDisabled()&&await by('title').isDisabled())
    assert.equal(await guard(),false)
    console.log('Project limit · 68157440 bytes still open read-only from a fresh workspace.')
    for(const size of [limit-1,limit]){
      await start()
      await startCourse()
      await observeTransfers()
      const source=emptyObject('boundary.o',size)
      await largeRead(source)
      assert.equal(await by('filename').textContent(),'boundary.o')
      const digest=createHash('sha256').update(readFileSync(source)).digest('hex')
      assert.equal(await by('digest').textContent(),digest)
      assert.ok(await guard())
      // Keep large copies out of Playwright's in-memory file payloads.
      const path=join(home,'boundary-'+size+'.json')
      const pending=page.waitForEvent('download',{timeout:60000})
      await by('save').click({timeout:60000})
      await (await pending).saveAs(path)
      await by('saved').click()
      await by('close').click()
      await largeRead(path)
      assert.equal(await by('digest').textContent(),digest)
      await by('playground').click()
      await wait('#lessons[data-storage=project] [data-pg=next]')
      assert.equal(await score(),'1 / 18')
      assert.deepEqual(await progress(),expected)
      unlinkSync(path)
      console.log('Project limit · '+size+' bytes accepted, exported and reopened with exact file and lesson progress.')
    }
  }
  async function addedFileHistoryCases(){
    const first=emptyObject('one.o'),second=emptyObject('two.o')
    const check=async(title,names,active,pending)=>{
      assert.equal(await by('title').inputValue(),title)
      assert.deepEqual(await page.locator('#files button b').allTextContents(),names)
      assert.equal(await by('filename').textContent(),active)
      assert.equal(await page.locator('#files [aria-pressed=true] b').textContent(),active)
      assert.equal(await guard(),pending)
      assert.equal(await by('save').getAttribute('data-unsaved'),String(pending))
    }
    const one=['one.o'],both=[...one,'two.o']
    for(const title of ['Named project','Untitled','Музей 🎫 画像']){
      await inputFiles(first)
      await by('title').fill(title)
      await exportFile()
      await by('title').fill('')
      await inputFiles(second)
      await check('',both,'two.o',true)
      await by('undo').click()
      await check('',one,'one.o',true)
      await by('undo').click()
      await check(title,one,'one.o',false)
      await by('redo').click()
      await check('',one,'one.o',true)
      await by('redo').click()
      await check('',both,'two.o',true)
      await by('save').click()
      await wait('#notice.error')
      await check('',both,'two.o',true)
      await by('title').fill(title)
      const saved=await exportFile()
      await by('close').click()
      await inputFiles(docFile('Restored',saved))
      await check(title,both,'two.o',false)
      await by('close').click()
      console.log('Added file history · '+title+' → empty → second file. Undo, redo, selection, unsaved state and reopen OK.')
    }
    await inputFiles(first)
    await inputFiles([second,emptyObject('three.o')])
    await by('new-note').click()
    await by('note-address').fill('0x1')
    await by('note-text').fill('Later edit')
    await by('note-apply').click()
    await by('history').click()
    await page.locator('[data-position="0"]').click()
    await check('one.o',one,'one.o',false)
    await by('history').click()
    assert.match(await by('history-list').innerText(),/two\.o/)
    await page.locator('[data-position="2"]').click()
    await check('one.o',[...both,'three.o'],'two.o',true)
    assert.equal(await by('comment').inputValue(),'Later edit')
    await by('close').click()
    console.log('Added file history · multi-step jump across a batch and a later note, with duplicate digests OK.')
  }
  async function interruptCases(){
    await inputFiles([program])
    await by('comment').fill('Existing note')
    const manifest=()=>download(page,()=>by('manifest').click(),false)
    const old=await manifest()
    let release,entered,count=0
    const held=new Promise(resolve=>{release=resolve})
    const seen=new Promise(resolve=>{entered=resolve})
    const path=server.url+'read'
    await page.route(path,async route=>{
      if(++count!==2)return route.fallback()
      entered()
      await held
      return route.abort().catch(()=>{})
    })
    let timer
    try{
      // Distinct paths avoid browser-specific deduplication of the same file.
      await by('file').setInputFiles([emptyObject('interrupt-one.o'),emptyObject('interrupt-two.o')])
      await Promise.race([seen,new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Error('Second read did not start')),15000)
      })])
      await by('stop-reading').waitFor()
      assert.match(await by('notice-text').textContent(),/2 \/ 2/)
      assert.ok(await by('open').isDisabled())
      await page.keyboard.press('Escape')
      await by('stop-reading').waitFor({state:'hidden'})
    }finally{
      clearTimeout(timer)
      release()
      await page.unroute(path)
    }
    assert.ok(await guard())
    assert.equal(await by('comment').inputValue(),'Existing note')
    assert.deepEqual(await manifest(),old)
    await inputFiles([program])
    assert.equal((await manifest()).binaries.length,2)
    await by('close').click()
    console.log('Interrupted read OK. Delayed second request, cancelled a partial batch, retained unsaved notes, successful new read.')
  }
  async function saveCases(){
    // The OS chooser itself needs a desktop runner. Use a browser-owned,
    // temporary file for real streaming writes without opening a native UI.
    const available=await page.evaluate(async()=>{
      if(!navigator.storage?.getDirectory)return false
      const directory=await navigator.storage.getDirectory()
      window.qaHandle=await directory.getFileHandle('Копия.json',{create:true})
      Object.defineProperty(window,'showSaveFilePicker',{configurable:true,value:async()=>{
        if(window.qaCancel)throw new DOMException('Cancelled','AbortError')
        return window.qaHandle
      }})
      return true
    })
    assert.ok(available,'The browser must provide temporary file storage for stream checks')
    const textOnDisk=()=>page.evaluate(async()=>JSON.parse(await (await window.qaHandle.getFile()).text()).name)
    const idle=()=>page.waitForFunction(()=>!document.querySelector('#open').disabled)
    await inputFiles([program])
    await by('title').fill('First')
    await page.keyboard.press('Control+Shift+s')
    await idle()
    assert.ok(await by('copy-info').isVisible(),await by('notice-text').textContent())
    assert.equal(await textOnDisk(),'First')
    assert.equal(await guard(),false)
    await by('title').fill('Second')
    refuseNext=true
    await page.keyboard.press('Control+s')
    await idle()
    assert.equal(await textOnDisk(),'First')
    assert.equal(await guard(),true)
    await by('save').click()
    await idle()
    assert.equal(await textOnDisk(),'Second')
    assert.equal(await guard(),false)
    await by('title').fill('Third')
    await page.evaluate(()=>{window.qaCancel=true})
    await by('save-as').click()
    await idle()
    assert.equal(await textOnDisk(),'Second')
    assert.ok(await guard())
    await page.evaluate(async()=>{
      const stream=await window.qaHandle.createWritable()
      await stream.write('{"name":"External"}')
      await stream.close()
    })
    await by('save').click()
    await idle()
    assert.equal(await by('notice').getAttribute('class'),'error')
    assert.equal(await textOnDisk(),'External')
    assert.equal(await by('title').inputValue(),'Third')
    assert.ok(await guard())
    await shot('20-conflict')
    await by('forget-copy').click()
    assert.equal(await by('copy-info').isVisible(),false)
    const backup=await exportFile()
    assert.equal(backup.name,'Third')
    await by('close').click()
    assert.equal(await by('copy-name').textContent(),'')
    await inputFiles(docFile('Восстановление',backup))
    assert.equal(await by('title').inputValue(),'Third')
    assert.equal(await by('copy-info').isVisible(),false)
    await by('close').click()
    console.log('Save OK. Simulated chooser with real browser-private file streams, cancellation, confirmation, external conflict, backup and relink guard.')
  }
  async function runLab(expected='match'){
    await lab('run').click()
    await state(expected)
  }
  async function labCases(){
    await opened('lessons-start')
    assert.equal(await pg('editor').count(),0)
    await pg('answer').fill('380')
    await pg('answer').press('Enter')
    await pg('editor').waitFor()
    await saveSettled()
    assert.deepEqual(await pg('language').locator('option').evaluateAll(items=>items.map(i=>i.value)),['java','rust'])
    assert.equal(await pg('language').inputValue(),'java')
    const baseline=await exportFile()
    assert.equal(await guard(),false)
    const priorRequests=writes.length
    await pg('editor').click()
    await state('waiting')
    assert.equal(await page.getByRole('dialog',{name:/Стоимость заказа/}).isVisible(),true)
    assert.equal(await lab('run').evaluate(el=>el===document.activeElement),true)
    assert.equal(workerLoads,0,'opening the lab must not run code')
    assert.equal(await field('count').inputValue(),'3')
    const java=await lab('source').inputValue()
    assert.ok(java.includes('class Main'))
    await lab('source').press('Control+Enter')
    await state('match')
    assert.equal(await lab('output').textContent(),'380')
    assert.equal(workerLoads,1)
    await shot('06-java')
    const changed=java.replace('subtotal + fee','subtotal - fee')+'// Только в памяти 🎟\n'
    await lab('source').fill(changed)
    await state('waiting')
    assert.equal(workerLoads,1,'editing must not run code')
    await runLab('different')
    assert.equal(await lab('output').textContent(),'340')
    assert.match(await lab('feedback').textContent(),/380/)
    await field('count').fill('9')
    await field('fee').fill('100')
    await state('input')
    assert.equal(await field('fee').getAttribute('aria-invalid'),'true')
    assert.equal(await lab('run').isDisabled(),true)
    await field('fee').fill('30')
    await runLab('different')
    assert.match(await lab('feedback').textContent(),/1110/)
    assert.equal(await lab('output').textContent(),'1050')
    await shot('07-edited')
    await lang('rust').click()
    await state('waiting')
    const rust=await lab('source').inputValue()
    assert.ok(rust.includes('fn main()'))
    await lab('source').fill(rust+'\n?')
    await runLab('error')
    await lab('goto').click()
    assert.equal(await lab('source').evaluate(el=>el===document.activeElement&&el.selectionStart>0),true)
    await lab('source').fill(rust+'// Практика\n')
    await runLab()
    assert.equal(await lab('output').textContent(),'380')
    await shot('08-rust')
    for(const width of [340,375,500,680,745,820,1052,1360]){
      await checkWidth(width,width<680?640:768)
      if(width===375){
        await field('count').fill('2')
        await runLab()
        assert.equal(await lab('output').textContent(),'260')
        await shot('09-compact')
      }
    }
    await lang('java').click()
    assert.equal(await lab('source').inputValue(),changed)
    assert.equal(await field('fee').inputValue(),'30')
    await lab('restore').click()
    assert.equal(await field('fee').inputValue(),'20')
    await page.keyboard.press('Alt+1')
    await page.keyboard.press('Control+s')
    assert.equal(await by('playground').getAttribute('aria-pressed'),'true')
    assert.equal(await lab('dialog').isVisible(),true)
    assert.ok(await guard(),'closing the window must warn on unsaved examples')
    await page.keyboard.press('Escape')
    assert.equal(await pg('editor').evaluate(el=>el===document.activeElement),true)
    assert.equal(await score(),'1 / 18')
    assert.deepEqual(await exportFile(),baseline)
    assert.match(await by('notice-text').textContent(),/Черновики/)
    assert.ok(await guard(),'JSON export never saves lab drafts')
    assert.deepEqual(writes.slice(priorRequests).filter(name=>name!=='pulse'),[])
    assert.equal(existsSync(profile),false)
    await pg('next').click()
    assert.equal(await pg('editor').count(),0)
    await lab('drafts').selectOption('receipt:0:java')
    assert.equal(await lab('source').inputValue(),changed)
    refuseNext=true
    await lab('reset').click()
    assert.equal(await lab('source').inputValue(),changed)
    await lab('reset').click()
    assert.equal(await lab('source').inputValue(),java)
    await lang('rust').click()
    assert.match(await lab('source').inputValue(),/Практика/)
    await lab('reset').click()
    // Hold the app's own static worker request. This tests a true pending run
    // without replacing the interpreter or needing a slow device.
    let resume
    holdWorker=new Promise(resolve=>{resume=resolve})
    try{
      await lab('run').click()
      await state('running')
      assert.ok(await lab('source').evaluate(el=>el.readOnly))
      await lab('stop').click()
      await state('stopped')
      await lab('run').click()
      await state('timeout')
      await lab('run').click()
      await state('running')
      await lab('close').click()
    }finally{
      holdWorker=null
      resume()
    }
    assert.equal(await lab('drafts').isVisible(),false)
    assert.equal(await pg('playground').getAttribute('data-exercise'),'1')
    assert.equal(await score(),'1 / 18')
    await exportFile()
    assert.equal(await guard(),false)
    await pg('practice').click()
    await pg('language').selectOption('rust')
    await pg('editor').click()
    await runLab()
    assert.equal(await lab('output').textContent(),'300')
    await lab('close').click()
    console.log('Lab OK. Manual Java and Rust, edited values, explicit errors, focus, 8 widths, draft retention, reset, timeout, stop and no draft transfer.')
  }
  async function allWorksheets(){
    await opened('playground')
    for(const lesson of ['receipt','branch','types','calls','loop','format']){
      await page.locator('[data-pg=lesson][data-lesson='+lesson+']').click()
      await pg('practice').click()
      for(let exercise=0;exercise<3;exercise++){
        await pg('exercise').nth(exercise).click()
        await pg('language').selectOption('java')
        await pg('editor').click()
        await runLab()
        await lang('rust').click()
        await runLab()
        if(lesson==='types')assert.match(await lab('feedback').textContent(),/Тип значения/)
        await lab('close').click()
      }
    }
    assert.equal(await score(),'0 / 18')
    assert.equal(await lab('drafts').isVisible(),false)
    assert.equal(existsSync(profile),false)
    console.log('All 36 lesson runs matched in real browser workers, 0 automatic completions.')
  }
  async function studioCourse(path){
    // An optional lesson-only test export from Studio's disposable fixture.
    // The full project importer has its own separate tests below.
    assert.ok(statSync(path).size<=65536,'Expected a small lessons-only document')
    const {readLessonDocument}=await import('../port/independent/web/playground.js')
    const buffer=readFileSync(path)
    const expected=readLessonDocument(buffer.toString('utf8'))
    const before=writes.length
    await inputFiles({name:'rmx-lessons.json',mimeType:'application/json',buffer})
    await wait('#lessons[data-storage=project] [data-pg=playground]')
    assert.equal(await pg('playground').getAttribute('data-lesson'),expected.lesson)
    assert.equal(await pg('playground').getAttribute('data-exercise'),String(expected.exercise))
    assert.equal(await score(),expected.completed.length+' / 18')
    if(expected.inputs.length)assert.deepEqual(await pg('input').evaluateAll(list=>list.map(el=>Number(el.value))),expected.inputs)
    const exported=await exportFile()
    assert.deepEqual(readLessonDocument(JSON.stringify(exported)),expected)
    await shot('10-studio-lessons')
    if(!await pg('editor').count())await pg('practice').click()
    await pg('language').selectOption('rust')
    await pg('editor').click()
    await runLab()
    await lab('close').click()
    assert.equal(await score(),expected.completed.length+' / 18')
    assert.deepEqual(writes.slice(before).filter(path=>path!=='pulse'),[])
    await by('course-scope').click()
    await wait('#lessons[data-storage=temporary] [data-pg=score]')
    await by('course-file').setInputFiles({name:'rmx-lessons.json',mimeType:'application/json',buffer})
    await by('lesson-dialog').waitFor()
    if(await by('lesson-option').isVisible())await by('lesson-resume').check()
    const canMerge=await by('lesson-apply').isEnabled()
    await by(canMerge?'lesson-apply':'lesson-cancel').click()
    await page.locator('#open:enabled').waitFor({state:'attached'})
    assert.deepEqual(readLessonDocument(JSON.stringify(await exportFile())),expected)
    assert.equal(existsSync(profile),false)
    console.log('Studio lessons-only JSON OK. Exercise, inputs, attempts and completion list survived project export, personal merge and lessons-only export. Rust output matched.')
  }
  async function courseTransferCases(){
    const progress={format:'rmx.playground/1',lesson:'receipt',exercise:1,completed:[1],
      attempts:[0,3,...Array(16).fill(0)],inputs:[6,75,0]}
    const incoming={format:'rmx-portable-project-v2',name:'Imported course',binaries:[],pipeline:null,
      layout:{rmxPlaygroundV1:{revision:1,progress}}}
    const receive=async doc=>{
      await by('course-file').setInputFiles(docFile('Lessons',doc))
      await by('lesson-dialog').waitFor()
    }
    const apply=async()=>{
      await by('lesson-apply').click()
      await page.locator('#open:enabled').waitFor({state:'attached'})
    }
    const record=()=>JSON.parse(readFileSync(profile,'utf8'))
    assert.equal(existsSync(profile),false)
    await opened('playground')
    await pg('answer').fill('38')
    await by('remember').click()
    await wait('#lessons[data-storage=device] [data-pg=answer]')
    assert.equal(await pg('answer').inputValue(),'38','enabling storage lost an unsubmitted answer')
    const initial=record(), marker=profile+'.lock'
    writeFileSync(marker,'Test writer',{flag:'wx'})
    try{
      await pg('answer').fill('380')
      await pg('answer').press('Enter')
      await page.locator('[data-pg=save][data-state=save-error]').waitFor()
      assert.equal(await score(),'1 / 18')
      assert.match(await by('remember').textContent(),/Keep in this tab|Оставить в окне/)
      assert.equal(await by('notice').isVisible(),false)
      await shot('27-locked-course')
      refuseNext=true
      await by('remember').click()
      assert.equal(await by('lessons').getAttribute('data-storage'),'device')
      const commits=writes.filter(p=>p==='profile/save').length
      await by('remember').click()
      await wait('#lessons[data-storage=temporary] [data-pg=score]')
      await saveSettled()
      assert.equal(await score(),'1 / 18')
      assert.ok(await guard(),'pausing saves must not acknowledge unsaved progress')
      assert.equal(writes.filter(p=>p==='profile/save').length,commits)
      assert.equal(readFileSync(marker,'utf8'),'Test writer')
      assert.deepEqual(record(),initial)
    }finally{unlinkSync(marker)}
    for(const invalid of [docFile('Nonempty',{...incoming,binaries:[{name:'Extra'}]}),
      {name:'Bad.json',mimeType:'application/json',buffer:Buffer.from([123,255])},
      {name:'Large.json',mimeType:'application/json',buffer:Buffer.alloc(65537)}]){
      await by('course-file').setInputFiles(invalid)
      await wait('#notice.error')
      assert.equal(await by('lesson-dialog').isVisible(),false)
      await by('dismiss').click()
      assert.equal(await score(),'1 / 18')
    }
    await receive(incoming)
    assert.match(await by('lesson-result').textContent(),/1 → 2.*1 → 4/)
    assert.ok(!await by('lesson-resume').isChecked())
    await shot('28-lessons-merge')
    for(const width of [320,385,842,1360])await checkWidth(width,width<500?620:750)
    await page.keyboard.press('Escape')
    assert.equal(await score(),'1 / 18')
    assert.ok(await by('course-merge').evaluate(el=>document.activeElement===el))
    await receive(incoming)
    await apply()
    assert.equal(await score(),'2 / 18')
    const first=await exportFile(),merged=first.layout.rmxPlaygroundV1.progress
    assert.equal(merged.exercise,0)
    assert.deepEqual(merged.inputs,[])
    assert.deepEqual(merged.completed,[0,1])
    assert.deepEqual(merged.attempts.slice(0,2),[1,3])
    assert.equal(await guard(),false)
    await receive(incoming)
    assert.equal(await by('lesson-apply').isDisabled(),true)
    await by('lesson-resume').check()
    await apply()
    assert.deepEqual((await exportFile()).layout.rmxPlaygroundV1.progress,{...merged,exercise:1,inputs:progress.inputs})
    assert.deepEqual(record(),initial)
    const project={...incoming,name:'My project',layout:{...incoming.layout,onlyHere:['Project layout']}}
    await inputFiles(docFile('Project',project))
    await wait('#lessons[data-storage=project] [data-pg=score]')
    await receive(first)
    await apply()
    assert.ok(await guard())
    const saved=await exportFile()
    assert.equal(saved.name,project.name)
    assert.deepEqual(saved.layout.onlyHere,project.layout.onlyHere)
    assert.deepEqual(saved.layout.rmxPlaygroundV1.progress,{...merged,exercise:1,inputs:progress.inputs})
    assert.deepEqual(record(),initial)
    await start()
    await opened('playground')
    assert.equal(await score(),'0 / 18','pausing writes must leave the prior saved copy intact')
    await pg('answer').fill('123')
    await by('remember').click()
    await wait('#lessons[data-storage=temporary] [data-pg=answer]')
    assert.equal(await pg('answer').inputValue(),'123','disabling storage lost an unsubmitted answer')
    assert.equal(existsSync(profile),false)
    console.log('Course transfer OK. Blocked writer, pause and resume from disk, draft answers, invalid inputs, cancellation, merged completions, location choice and preserved project layout.')
  }
  async function recreatedCourseCases(){
    const record=()=>JSON.parse(readFileSync(profile,'utf8'))
    await start()
    await opened('playground')
    await by('remember').click()
    await wait('#lessons[data-storage=device] [data-pg=answer]')
    const original=record(),stale=await freshPage(context)
    stale.setDefaultTimeout(8500)
    stale.on('dialog',dialog=>dialog.accept())
    try{
      await stale.goto(server.url)
      await stale.locator('#playground').click()
      const answer=stale.locator('#lessons[data-storage=device] [data-pg=answer]')
      await answer.waitFor()
      await by('remember').click()
      await wait('#lessons[data-storage=temporary] [data-pg=answer]')
      await pg('practice').click()
      await page.locator('[data-pg=input][data-field=count]').fill('6')
      await saveSettled()
      await by('remember').click()
      await wait('#lessons[data-storage=device] [data-pg=input][data-field=count]')
      const fresh=record()
      assert.equal(fresh.revision,original.revision)
      assert.notDeepEqual(fresh.progress,original.progress)
      await stale.locator('#remember').click()
      await stale.locator('#notice.error').waitFor()
      assert.deepEqual(record(),fresh,'old tab removed a recreated course')
      await answer.fill('380')
      await answer.press('Enter')
      await stale.locator('[data-pg=save][data-state=conflict]').waitFor()
      assert.deepEqual(record(),fresh,'old tab wrote over a recreated course')
      await stale.locator('[data-pg=save]').click()
      await stale.locator('[data-pg=save][data-state=saved]').waitFor()
      assert.deepEqual(record().progress.completed,[0])
    }finally{await stale.close()}
    await start()
    await by('playground').click()
    await wait('#lessons[data-storage=device] [data-pg=score]')
    assert.equal(await score(),'1 / 18')
    await by('remember').click()
    await wait('#lessons[data-storage=temporary] [data-pg=score]')
    assert.equal(existsSync(profile),false)
    console.log('Recreated course OK. A stale tab could neither erase nor overwrite a new record at the same revision. Explicit merge, restart and deletion passed.')
  }
  try{
    browser=await chromium.launch({headless:true,executablePath:process.env.RMX_BROWSER,timeout:20000})
    console.log('Browser '+browser.version()+' on '+process.platform+'/'+process.arch+'. Reader '+basename(program))
    await start()
    if(process.argv.includes('--project-limit')||process.argv.includes('--addition-history')){
      if(process.argv.includes('--addition-history'))await addedFileHistoryCases()
      if(process.argv.includes('--project-limit'))await projectLimitCases()
      assert.deepEqual(failures,[])
      return
    }
    if(process.argv.includes('--recovery')){
      await peerShutdown()
      await lostHost()
      await sessionCases()
      assert.deepEqual(failures,[])
      return
    }
    if(process.argv.includes('--exchange')){
      await projectNotesCases()
      if(process.env.RMX_READER_NOTE_FIXTURES)await projectNotesCases(process.env.RMX_READER_NOTE_FIXTURES)
      assert.deepEqual(failures,[])
      return
    }
    if(process.argv.includes('--course')){
      await courseTransferCases()
      await recreatedCourseCases()
      assert.deepEqual(failures,[])
      return
    }
    if(process.env.RMX_READER_SOAK_SECONDS){
      await activeSession(Number(process.env.RMX_READER_SOAK_SECONDS))
      await sessionCases()
      assert.deepEqual(failures,[])
      return
    }
    await startupCases()
    await localeCases()
    await projectSearchCases()
    await reportCases()
    await readingCases()
    await reviewCases()
    await projectNotesCases()
    if(process.env.RMX_READER_NOTE_FIXTURES)await projectNotesCases(process.env.RMX_READER_NOTE_FIXTURES)
    await interruptCases()
    await saveCases()
    await start()
    await addedFileHistoryCases()
    await projectLimitCases()
    await start()
    await labCases()
    await start()
    await allWorksheets()
    await start()
    await shot('01-welcome')
    for(const width of [340,375,620,822,900,1052,1320])await checkWidth(width,750)
    await opened('lessons-start')
    assert.equal(existsSync(profile),false)
    await pg('answer').fill('380')
    await pg('answer').press('Enter')
    await pg('next').click()
    await download(page,()=>by('save').click(),false,'rmx-lessons.json')
    assert.ok(await guard(),'starting a download cannot confirm that the user saved a file')
    await by('dismiss').click()
    assert.ok(await guard(),'dismissal is not confirmation')
    const course=await exportFile()
    assert.equal(await guard(),false)
    assert.equal(course.format,'rmx-portable-project-v2')
    assert.deepEqual(course.binaries,[])
    assert.equal(course.pipeline,null)
    assert.deepEqual(Object.keys(course.layout),['rmxPlaygroundV1'])
    assert.deepEqual(course.layout.rmxPlaygroundV1.progress.completed,[0])
    assert.equal(course.layout.rmxPlaygroundV1.progress.exercise,1)
    assert.equal(existsSync(profile),false)
    await by('remember').click()
    await wait('#lessons[data-storage=device] [data-pg=answer]')
    assert.equal(existsSync(profile),true)
    await pg('practice').click()
    const count=()=>page.locator('[data-pg=input][data-field=count]')
    await count().fill('6')
    await saveSettled()
    assert.equal(await pg('result').textContent(),'450')
    let stored=JSON.parse(readFileSync(profile,'utf8'))
    assert.deepEqual(Object.keys(stored).sort(),['progress','revision'])
    assert.deepEqual(Object.keys(stored.progress).sort(),['attempts','completed','exercise','format','inputs','lesson'])
    assert.deepEqual(stored.progress.inputs,[6,75,0])
    await pg('language').selectOption('rust')
    await pg('editor').click()
    assert.equal(await field('count').inputValue(),'6')
    await field('count').fill('9')
    await lab('source').fill((await lab('source').inputValue())+'// Личный пример\n')
    await runLab()
    assert.equal(await lab('output').textContent(),'675')
    await lab('close').click()
    assert.equal(await count().inputValue(),'6')
    assert.equal(await pg('result').textContent(),'450')
    assert.deepEqual(JSON.parse(readFileSync(profile,'utf8')),stored)
    await by('library').click()
    await by('playground').click()
    await pg('editor').click()
    assert.match(await lab('source').inputValue(),/Личный пример/)
    await lab('close').click()
    await shot('02-profile')
    await start()
    await page.keyboard.press('Alt+2')
    await count().waitFor()
    assert.equal(await score(),'1 / 18')
    assert.equal(await lab('drafts').isVisible(),false)
    assert.equal(await count().inputValue(),'6')
    assert.equal(await pg('result').textContent(),'450')
    const other=await freshPage(context)
    other.setDefaultTimeout(6000)
    await other.goto(server.url)
    await other.locator('#playground').click()
    await other.locator('[data-pg=input][data-field=count]').waitFor()
    await count().fill('7')
    await saveSettled()
    await other.locator('[data-pg=input][data-field=count]').fill('8')
    await other.locator('[data-pg=save][data-state=conflict]').waitFor()
    assert.equal(JSON.parse(readFileSync(profile,'utf8')).progress.inputs[0],7)
    await other.locator('[data-pg=save]').click()
    await other.locator('[data-pg=save][data-state=saved]').waitFor()
    stored=JSON.parse(readFileSync(profile,'utf8'))
    assert.equal(stored.progress.inputs[0],8)
    await other.close()
    await start()
    await by('playground').click()
    await count().waitFor()
    assert.equal(await count().inputValue(),'8')
    await inputFiles(docFile('Уроки',course))
    await wait('#lessons[data-storage=project] [data-pg=answer]')
    assert.equal(await by('remember').isVisible(),false)
    await pg('answer').fill('300')
    await pg('check').click()
    await saveSettled()
    const beforeProgram=await exportFile()
    await pg('language').selectOption('java')
    await pg('editor').click()
    await lab('source').fill((await lab('source').inputValue())+'// Код только для проекта\n')
    await runLab()
    await lab('close').click()
    assert.deepEqual(await exportFile(),beforeProgram)
    assert.ok(await guard())
    await by('course-scope').click()
    await wait('#lessons[data-storage=device] [data-pg=input][data-field=count]')
    assert.equal(await count().inputValue(),'8')
    assert.equal(await lab('drafts').isVisible(),false)
    await by('course-scope').click()
    await wait('#lessons[data-storage=project] [data-pg=editor]')
    assert.equal(await lab('drafts').isVisible(),true)
    await inputFiles(docFile('Неизвестная версия',{format:'unsupported'}))
    assert.equal(await by('notice').getAttribute('class'),'error')
    await lab('drafts').selectOption('receipt:1:java')
    assert.match(await lab('source').inputValue(),/Код только для проекта/)
    await lab('close').click()
    await by('library').click()
    refuseNext=true
    await by('close-empty').click()
    assert.match(dialogs.at(-1),/Java и Rust/)
    await by('playground').click()
    await pg('editor').click()
    assert.match(await lab('source').inputValue(),/Код только для проекта/)
    await lab('close').click()
    await pg('next').click()
    const next=await download(page,()=>page.keyboard.press('Control+s'))
    assert.deepEqual(next.layout.rmxPlaygroundV1.progress.completed,[0,1])
    assert.deepEqual(JSON.parse(readFileSync(profile,'utf8')),stored)
    await page.keyboard.press('Alt+1')
    await by('close-empty').click()
    await by('playground').click()
    await count().waitFor()
    assert.equal(await count().inputValue(),'8')
    assert.equal(await lab('drafts').isVisible(),false)
    await by('remember').click()
    await wait('#lessons[data-storage=temporary] [data-pg=playground]')
    assert.equal(existsSync(profile),false)
    await start()
    await opened('playground')
    assert.equal(await score(),'0 / 18')
    for(const width of [340,375,680,845,1052,1360])await checkWidth(width,760)
    console.log('Personal course OK. Temporary mode, explicit opt-in, restart, conflicting windows, lessons-only JSON, isolation, withdrawal.')
    await by('library').click()
    const platform={win32:'PE',linux:'ELF',darwin:'Mach-O'}[process.platform]
    const binaries=[program]
    const targets=[['ReverseMaxxing','ELF'],['ReverseMaxxing.exe','PE']]
    for(const [name] of targets) if(name!==basename(program)&&existsSync(join(folder,name)))binaries.push(join(folder,name))
    await inputFiles(binaries)
    await by('filename').waitFor()
    assert.equal(await by('filename').textContent(),basename(program))
    assert.ok((await by('facts').textContent()).startsWith(platform))
    assert.equal(await page.locator('#files button').count(),binaries.length)
    const segments=page.locator('#segments rect[role=button]')
    assert.ok(await segments.count()>=2)
    await segments.first().focus()
    await page.keyboard.press('ArrowRight')
    assert.equal(await segments.nth(1).evaluate(el=>el===document.activeElement),true)
    const picked=await segments.nth(1).getAttribute('aria-label')
    await page.keyboard.press('Enter')
    assert.ok(picked.endsWith(await by('selector').textContent()))
    assert.ok(await page.locator('#results .chosen').evaluate(el=>el===document.activeElement))
    await shot('11-keyboard')
    await page.keyboard.press('Control+f')
    assert.ok(await by('search').evaluate(el=>el===document.activeElement))
    await by('search').press('ArrowDown')
    await page.keyboard.press('ArrowDown')
    const address=await by('selector').textContent()
    assert.ok(/^0x[0-9a-f]+$/.test(address))
    await page.keyboard.press('Enter')
    assert.equal(await by('comment').evaluate(el=>el===document.activeElement),true)
    await by('comment').fill(note)
    await by('bookmark').check()
    await by('comment').press('Escape')
    assert.equal(await page.locator('#results button.chosen').evaluate(el=>el===document.activeElement),true)
    for(const [i,filename] of binaries.entries()){
      await page.locator('#files button').nth(i).click()
      const format=i===0?platform:targets.find(([name])=>name===basename(filename))[1]
      assert.ok((await by('facts').textContent()).startsWith(format))
    }
    await page.locator('#files button').first().click()
    assert.equal(await by('selector').textContent(),address)
    assert.equal(await by('comment').inputValue(),note)
    assert.ok(await by('bookmark').isChecked())
    await by('notes').click()
    await by('marked').check()
    assert.equal(await page.locator('#results [data-row]').count(),1)
    await by('search').fill('Проверено')
    const manifest=await download(page,()=>by('manifest').click())
    assert.equal(manifest.format,'rmx-project-manifest-v1')
    assert.equal('data' in manifest.binaries[0],false)
    assert.equal(manifest.binaries[0].annotations[0].comment,note)
    assert.equal('layout' in manifest,false)
    assert.ok(await guard(),'a short manifest cannot save the entire project')
    await by('playground').click()
    await pg('answer').fill('380')
    await pg('check').click()
    await pg('next').click()
    const lessonCopy=await download(page,()=>by('course-share').click(),true,'rmx-lessons.json')
    assert.equal(lessonCopy.name,'Музей. Playground')
    assert.deepEqual(lessonCopy.binaries,[])
    assert.equal(lessonCopy.pipeline,null)
    assert.deepEqual(Object.keys(lessonCopy.layout),['rmxPlaygroundV1'])
    assert.equal(lessonCopy.layout.rmxPlaygroundV1.progress.exercise,1)
    assert.ok(await guard(),'sharing lessons must not clear a pending whole-project save')
    await by('library').click()
    const transfer=await exportFile()
    assert.equal(transfer.layout.rmxReaderV1.files[0].tab,'notes')
    assert.equal(transfer.layout.rmxReaderV1.files[0].address,address)
    assert.equal(transfer.layout.rmxPlaygroundV1.progress.exercise,1)
    assert.equal('query' in transfer.layout.rmxReaderV1.files[0],false)
    await by('close').click()
    await inputFiles(docFile('Восстановление',transfer))
    assert.equal(await by('selector').textContent(),address)
    assert.equal(await by('comment').inputValue(),note)
    assert.equal(await by('search').inputValue(),'')
    assert.equal(await by('notes').getAttribute('aria-pressed'),'true')
    await shot('03-project')
    await by('playground').click()
    await wait('#lessons[data-storage=project] [data-pg=answer]')
    assert.equal(await score(),'1 / 18')
    await shot('04-course')
    for(const width of [320,380,640,920,1360])await checkWidth(width,760)
    await by('library').click()
    for(const width of [340,375,640,815,970,1051,1360])await checkWidth(width,760)
    await by('close').click()
    await inputFiles(docFile('Манифест',manifest))
    assert.equal(await by('sections').isDisabled(),true)
    assert.equal(await by('comment').inputValue(),note)
    await shot('05-manifest')
    await inputFiles(docFile('Неполная копия',{...manifest,binaries:[{name:'bad'}]}))
    assert.equal(await page.locator('#notice.error').count(),1)
    assert.equal(await by('comment').inputValue(),note)
    await inputFiles(binaries)
    assert.equal(await by('sections').isDisabled(),false)
    await by('notes').click()
    assert.equal(await by('comment').inputValue(),note)
    const restored=await exportFile()
    assert.equal(restored.format,'rmx-portable-project-v2')
    assert.equal(restored.binaries.length,binaries.length)
    for(const [i,item] of restored.binaries.entries()) {
      assert.equal(item.sha256,manifest.binaries[i].sha256)
      assert.deepEqual(item.annotations,manifest.binaries[i].annotations)
    }
    console.log('Project OK. '+binaries.length+' built samples, keyboard, selection, notes, bookmarks, exported positions, course and manifest.')
    await by('close').click()
    const {annotations,...identity}=manifest.binaries[0]
    const name='a'.repeat(118)+'☕🎭'
    const legacy={format:'rmx-project-manifest-v1',project:{
      name,binaries:[{id:'sample',...identity,metadata:{lesson:'museum'}}],
      layout:{left:'sample'},annotations:{sample:[{...annotations[0],bookmark:1,binary_id:'sample'}]},
    }}
    await inputFiles(docFile('Музей 1.5',legacy))
    assert.equal(await by('title').inputValue(),name)
    assert.equal(await by('comment').inputValue(),note)
    assert.equal(await by('bookmark').isChecked(),true)
    await by('bookmark').uncheck()
    const legacyCopy=await download(page,()=>by('legacy').click())
    legacy.project.annotations.sample[0].bookmark=0
    assert.deepEqual(legacyCopy,legacy)
    await inputFiles([program])
    const upgraded=await exportFile()
    assert.equal(upgraded.name,name)
    assert.equal(upgraded.layout.left,'sample')
    assert.equal(upgraded.binaries[0].annotations[0].bookmark,false)
    await by('close').click()
    console.log('Legacy OK. 120 Unicode code points, nested manifest, integer bookmarks, preserved metadata and layout, v2 after reattachment.')
    const old={...identity,id:7,metadata:{code:'museum'},annotations:[
      {address:'0x000A',comment:'Первая\r\nВторая',bookmark:true,id:19},
    ]}
    const draft={format:'rmx-project-manifest-v1',source:'Учебный набор',project:{name:'Касса',binaries:[old]}}
    await inputFiles(docFile('Учебный набор',draft))
    assert.equal(await by('comment').inputValue(),'Первая\nВторая')
    await by('bookmark').uncheck()
    await page.keyboard.press('F2')
    await by('note-name').fill('5 касса')
    await by('note-apply').click()
    assert.equal(await by('note-name').getAttribute('aria-invalid'),'true')
    await by('note-name').fill('museumCounter')
    await by('note-apply').click()
    assert.equal(await by('current').textContent(),'museumCounter')
    const pending=await download(page,()=>by('legacy').click(),false)
    old.annotations[0].bookmark=false
    old.annotations[0].name='museumCounter'
    assert.deepEqual(pending,draft)
    assert.ok(await guard())
    await wait('#saved')
    await shot('12-confirm')
    await by('title').fill('Музей')
    draft.project.name='Музей'
    assert.equal(await by('saved').isVisible(),false,'stale confirmation must be discarded')
    refuseNext=true
    await by('close').click()
    assert.match(dialogs.at(-1),/Неэкспортированные/)
    assert.equal(await by('title').inputValue(),'Музей')
    await inputFiles({name:'invalid.json',mimeType:'application/json',buffer:Buffer.from([34,0xc0,34])})
    assert.match(await by('notice-text').textContent(),/UTF-8/)
    assert.equal(await by('title').inputValue(),'Музей')
    await page.keyboard.press('Alt+n')
    await by('note-address').fill('0xa')
    await by('note-apply').click()
    assert.match(await by('note-error').textContent(),/уже есть/)
    await by('note-address').fill('0x010F')
    await by('note-name').fill('ticketTotal')
    await by('note-text').fill('Сумма за три билета')
    await by('note-mark').check()
    refuseNext=true
    await page.keyboard.press('Escape')
    assert.match(dialogs.at(-1),/изменений заметки/)
    for(const width of [320,375,860,1360])await checkWidth(width,width<500?630:770)
    await shot('13-note')
    await by('note-apply').click()
    assert.equal(await by('selector').textContent(),'0x010F')
    await by('search').fill('museumCounter')
    assert.equal(await by('selector').textContent(),'0x000A')
    await by('search').press('Enter')
    assert.equal(await by('comment').evaluate(el=>el===document.activeElement),true)
    old.annotations.push({address:'0x010F',name:'ticketTotal',comment:'Сумма за три билета',bookmark:1,binary_id:7})
    assert.deepEqual(await download(page,()=>by('legacy').click()),draft)
    assert.equal(await guard(),false)
    await by('new-note').click()
    await by('note-address').fill('0x0123')
    assert.ok(await guard(),'a typed address in the dialog is a pending draft')
    await by('note-cancel').click()
    assert.equal(await guard(),false)
    await by('map').click()
    await by('demo').waitFor()
    await page.frameLocator('#demo').getByText('museumCounter',{exact:true}).first().waitFor()
    await shot('14-map')
    await by('library').click()
    await inputFiles(docFile('Уроки',course))
    await wait('#lessons[data-storage=project] [data-pg=answer]')
    assert.equal(await by('demo').getAttribute('src'),null)
    for(const id of ['comment','note-name','note-address','note-text'])assert.equal(await by(id).inputValue(),'')
    for(const id of ['results','selector','current','digest','filename'])assert.equal(await by(id).textContent(),'')
    await by('library').click()
    await by('close-empty').click()
    console.log('RC editor OK. CRLF, exact addresses, names, inline records, duplicate check, cancellation and change guards, keyboard, private replacement.')
    await by('try').click()
    await by('demo').waitFor()
    assert.equal(await by('demo').evaluate(el=>typeof el.contentWindow.RMXMap?.open),'function')
    await by('library').click()
    await inputFiles(docFile('Карта',{format:'rmx-map-v1',name:'Музей',nodes:[{address:'0x10',name:'museum',calls:[],imports:[]}]}))
    await by('demo').waitFor()
    if(process.env.RMX_READER_LESSONS){
      await start()
      await studioCourse(process.env.RMX_READER_LESSONS)
    }
    await start()
    await courseTransferCases()
    await recreatedCourseCases()
    await start()
    await peerShutdown()
    await lostHost()
    await sessionCases()
    assert.deepEqual(failures,[])
    console.log('Map OK. Embedded demo and local rmx-map-v1 loaded. No external page requests.')
  }finally{
    if(browser)await browser.close()
    if(server)await server.stop()
    if(process.env.RMX_READER_KEEP_PROFILE!=='1')rmSync(home,{recursive:true,force:true})
  }
}
run().catch(error=>{console.error(String(error.stack||error).replace(/http:\/\/127\.0\.0\.1:\d+\/[0-9a-f]+/gi,'[private local URL]'));process.exitCode=1})
