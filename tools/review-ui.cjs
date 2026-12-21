// SPDX-License-Identifier: MIT
// Explicit fixture directories only. This test never executes either input.
// Usage: node tools/review-ui.cjs <Resources> <tasks> <new-output> [number-of-pairs]
const {chromium}=require(require.resolve('playwright-core',{paths:[__dirname+'/browser',__dirname]}))
const {readdirSync,mkdirSync,writeFileSync,statSync,readFileSync}=require('node:fs')
const {once}=require('node:events')
const {renameSync,copyFileSync,existsSync}=require('node:fs')
const {spawn}=require('node:child_process')
const {createInterface}=require('node:readline')
const {join,resolve}=require('node:path')
const {strict:assert}=require('node:assert')
const args=process.argv.slice(2)
if(args.length<3)throw Error('Specify Resources, fixture root and an unused output directory')
const [root,tasks,out]=args.slice(0,3).map(p=>resolve(p))
mkdirSync(out)
const profile=join(out,'Проверка проекта')
const records=[],errors=[]
const demo=process.env.RMX_EXAMPLE?JSON.parse(readFileSync(process.env.RMX_EXAMPLE,'utf8')):null
// Sample only the local Studio service and its descendants on Unix.
let peakKiB=0
function sample(pid){
  if(process.platform==='win32')return
  require('node:child_process').execFile('ps',['-axo','pid=,ppid=,rss='],(err,out)=>{
    if(err)return
    const rows=out.trim().split('\n').map(line=>line.trim().split(/\s+/).map(Number))
    const tree=new Set([pid])
    for(let prior=0;prior<tree.size;){
      prior=tree.size
      for(const [id,parent] of rows)if(tree.has(parent))tree.add(id)
    }
    peakKiB=Math.max(peakKiB,rows.reduce((n,[id,,rss])=>n+(tree.has(id)?rss:0),0))
  })
}
const now=()=>performance.now()
async function main(){
  const browser=await chromium.launch({executablePath:process.env.RMX_BROWSER,headless:true})
  let service,page,done,requests=0
  const click=selector=>page.locator(selector).first().click()
  const wait=selector=>page.locator(selector).first().waitFor()
  const paint=()=>page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok(true)))))
  const compare=async()=>{
    await click('.rm-tools summary')
    await click('[data-page=extensions]')
    await wait('[data-review=results]')
    await paint()
  }
  const launch=async()=>{
    const start=now()
    service=spawn(join(root,'python',process.platform==='win32'?'python.exe':'bin/python3.12'),
      ['-IB',join(root,'desktop.py'),'--headless','--data-dir',profile],{stdio:['ignore','pipe','inherit']})
    done=once(service,'exit')
    const timer=setInterval(()=>sample(service.pid),500)
    done.finally(()=>clearInterval(timer))
    const lines=createInterface({input:service.stdout})
    const [url]=await Promise.race([once(lines,'line'),done.then(()=>{throw Error('Service exited')})])
    lines.close()
    assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/#[0-9a-f]{64}$/.test(url))
    const origin=new URL(url).origin
    page=await browser.newPage({locale:'ru-RU',viewport:{width:1180,height:760}})
    page.setDefaultTimeout(18000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('request',r=>{
      if(!r.url().startsWith(origin+'/')&&!/^(blob:|data:)/.test(r.url()))errors.push('external request')
      if(/^\/api\/binaries\/[^/]+(\/functions)?$/.test(new URL(r.url()).pathname))requests++
    })
    await page.addInitScript(()=>{window.showSaveFilePicker=undefined})
    await page.goto(url,{waitUntil:'domcontentloaded'})
    await wait('.rm-home')
    await paint()
    return now()-start
  }
  const ev=name=>page.locator('[data-evidence="'+name+'"]')
  const shot=async name=>{
    await paint()
    await page.screenshot({path:join(out,name+'.png')})
  }
  const saved=()=>wait('[data-save=saved]')
  const indexed=async()=>{
    await wait('[data-evidence="side-0"][data-state=indexed] .rx-lines code')
    await wait('[data-evidence="side-1"][data-state=indexed] .rx-lines code')
  }
  const quit=async()=>{
    await click('[data-desktop=quit]')
    assert.equal((await done)[0],0)
    await page.close()
  }
  try{
    const cold=await launch()
    console.log('service to home',cold)
    await page.evaluate(()=>localStorage.setItem('rmx-display-v1',JSON.stringify({locale:'ru',motion:false,codeSize:15})))
    await page.waitForFunction(()=>window.rmPreferences.status()==='saved')
    await page.reload({waitUntil:'domcontentloaded'})
    await wait('.rm-home')
    const pairs=readdirSync(tasks,{withFileTypes:true}).filter(item=>item.isDirectory()).map(item=>item.name).sort()
    assert.ok(pairs.length&&pairs.length>=(+args[3]||0),'incomplete pair directory')
    for(const dir of pairs.slice(0,+args[3]||Infinity)){
      const rec={}
      const files=['A','B'].map(s=>demo?join(tasks,dir,s,'sample'):join(tasks,dir,s+(process.platform==='win32'?'.exe':'')))
      rec.bytes=files.map(p=>statSync(p).size)
      let start=now()
      for(const [i,file] of files.entries()){
        if(!i&&records.length)await click('[data-page=home]')
        const before=now()
        const imported=page.waitForResponse(r=>r.request().method()==='POST'&&/\/(open|binaries)$/.test(new URL(r.url()).pathname))
        const readable=page.waitForResponse(r=>r.ok()&&/\/functions\/0x[\da-f]+$/i.test(new URL(r.url()).pathname),{timeout:90000})
        readable.catch(()=>{})
        await page.locator('#import-file').setInputFiles(file)
        assert.ok((await imported).ok())
        await readable
        await wait('.rms-code')
        await paint()
        rec[i?'readB':'readA']=now()-before
      }
      const fn=page.locator('.rms-function').filter({hasText:/entry|_?main/}).first()
      if(await fn.count())await fn.click()
      await wait('.rms-code')
      await page.getByRole('tab',{name:'Graph',exact:true}).click()
      await page.getByRole('button',{name:/^CFG · /}).click()
      await wait('.rms-flow-node')
      let mark=now()
      await page.getByRole('button',{name:'Открыть в ASM',exact:true}).click()
      await wait('.rms-listing-row.rms-highlight')
      await paint()
      rec.graph=now()-mark
      if(!records.length){
        await page.getByRole('button',{name:'Заметка',exact:true}).first().click()
        await page.locator('.rms-note textarea').fill('Проверить пример • пример ①')
        await page.locator('.rms-note').getByRole('button',{name:'Сохранить',exact:true}).click()
        await page.locator('.rms-note textarea').waitFor({state:'hidden'})
      }
      mark=now()
      await compare()
      rec.compare=now()-mark
      rec.endToEnd=now()-start
      const previous=requests
      rec.swaps=[]
      for(let i=0;i<4;i++){
        const a=await page.locator('[data-review=before]').inputValue()
        mark=now()
        await click('[data-review=swap]')
        await wait('[data-review=results]')
        assert.equal(await page.locator('[data-review=after]').inputValue(),a)
        await paint()
        rec.swaps.push(now()-mark)
      }
      rec.requests=requests-previous
      await click('[data-group=functions]')
      const summary=page.locator('.rx-list summary').filter({hasText:/entry|_?main/}).first()
      await summary.focus()
      await page.keyboard.press('Enter')
      await wait('.rx-list details[open]')
      rec.canReview=!!await page.locator('[data-review=start]').count()
      const save=page.waitForEvent('download')
      mark=now()
      await click('[data-review=export]')
      const file=await (await save).path()
      assert.ok(JSON.parse(readFileSync(file)).groups.functions.rows.length)
      rec.export=now()-mark
      await click('dialog.rm-guard button.primary')
      if(rec.canReview&&process.env.RMX_PERF_ONLY!=='1'){
        assert.equal(rec.requests,0)
        const mark=now()
        await summary.focus()
        await page.keyboard.press('r')
        await indexed()
        await paint()
        rec.review=now()-mark
        const texts=await page.locator('.rx-lines').allInnerTexts()
        assert.ok(texts.every(s=>s.length>12))
        await ev('observation').fill('A и B · '+(texts[0]===texts[1]?'тексты в этом представлении совпадают':'в этом представлении тексты различаются')+'.')
        await ev('interpretation').fill('Нужна проверка на конкретном вводе. Одной разницы байтов недостаточно. 🧮')
        if(demo){
          await ev('observation').fill(demo.observation)
          await ev('interpretation').fill(demo.interpretation)
        }
        await ev('decision').selectOption(demo?'confirmed':'unresolved')
        if(!records.length){
          await ev('Notes').click()
          await page.getByText('Проверить пример • пример ①',{exact:true}).waitFor()
          await ev('Map').click()
          await click('.rx-map button')
          await wait('.rx-lines [data-current=true]')
          await ev('Source').click()
          await ev('pin').click()
          await page.getByRole('button',{name:'Увеличить',exact:true}).first().click()
          await ev('example').check()
          await ev('origin').selectOption(demo?'fixture':'prediction')
          await ev('example-input').fill(demo?demo.input:'0')
          if(demo){
            await ev('example-a').fill(demo.a)
            await ev('example-b').fill(demo.b)
          }
          await ev('save').click()
          await saved()
          await ev('editor').evaluate(e=>e.scrollIntoView({block:'start'}))
          await shot('01-pair')
          const editor=ev('editor')
          await page.setViewportSize({width:805,height:670})
          await page.evaluate(()=>{document.documentElement.style.fontSize='20px'})
          await paint()
          assert.ok(await editor.evaluate(e=>e.scrollWidth<=e.clientWidth+1))
          await shot('02-compact')
          await page.setViewportSize({width:1180,height:760})
          await ev('ASM').click()
          if(demo){
            await ev('difference').click()
            await paint()
            assert.equal(await page.locator('.rx-lines [data-difference]').count(),2)
            await ev('editor').evaluate(e=>e.scrollIntoView({block:'start'}))
            await shot('01-difference')
          }
          const offset=await ev('side-0').locator('.rx-lines').evaluate(e=>{e.scrollTop=50;return e.scrollTop})
          await paint()
          if(demo)assert.ok(offset>0)
          await ev('save').click()
          await saved()
          const other=page.locator('.rx-list summary').filter({hasNotText:/entry|_?main/}).first()
          await other.focus()
          await page.keyboard.press('Shift+r')
          await page.waitForFunction(()=>document.querySelectorAll('[data-evidence=tab]').length===2)
          await ev('pin').click()
          await ev('editor').focus()
          await page.keyboard.press('Alt+ArrowLeft')
          await indexed()
          assert.equal(await ev('ASM').getAttribute('aria-pressed'),'true')
          await ev('save').click()
          await saved()
          await quit()
          const reopen=now()
          rec.restart=await launch()
          await compare()
          await indexed()
          await paint()
          rec.reopen=now()-reopen
          assert.equal(await ev('tab').count(),2)
          assert.equal(await ev('ASM').getAttribute('aria-pressed'),'true')
          assert.ok(await ev('interpretation').inputValue().then(v=>demo?v===demo.interpretation:v.endsWith('🧮')))
          assert.equal(await ev('side-0').locator('.rx-lines').evaluate(e=>e.style.fontSize),'15px')
          await ev('editor').evaluate(e=>e.scrollIntoView({block:'start'}))
          const restored=await ev('side-0').locator('.rx-lines').evaluate(e=>e.scrollTop)
          assert.ok(Math.abs(offset-restored)<=1,'restored scroll '+restored+' expected '+offset)
          await shot('03-restart')
          await ev('Source').click()
        }
        await ev('save').click()
        await saved()
        const begin=now()
        await ev('preview').click()
        await ev('payload').waitFor()
        const raw=await ev('payload').textContent(),doc=JSON.parse(raw)
        assert.equal(doc.format,'rmx-evidence-v1')
        assert.ok(doc.refs.every(ref=>ref.state==='indexed'&&!ref.excerpt&&ref.engine))
        assert.ok(!raw.includes('Проверить пример')&&!raw.includes(profile))
        const event=page.waitForEvent('download')
        await ev('download').click()
        const file=await event
        assert.equal(readFileSync(await file.path(),'utf8'),raw)
        rec.package=now()-begin
        await click('dialog.rm-guard button.primary')
        if(!records.length){
          const exported=join(out,'Разбор.json'),feedback=join(out,'Исправление.json')
          await file.saveAs(exported)
          await shot('04-export')
          // Hold the two real responses until the user cancels opt-in.
          const route='**/functions/0x*'
          let unblock,held=0,both
          const barrier=new Promise(resolve=>{unblock=resolve})
          const waiting=new Promise(resolve=>{both=resolve})
          const released=[]
          const defer=async request=>{
            const response=await request.fetch()
            if(++held===2)both()
            await barrier
            await request.fulfill({response})
          }
          await page.route(route,request=>{const job=defer(request);released.push(job);return job})
          let timeout
          try{
            await ev('excerpt').click()
            await Promise.race([waiting,new Promise((_,reject)=>{
              timeout=setTimeout(()=>reject(Error('missing detail responses')),10000)
            })])
            await ev('cancel-preview').click()
          }finally{
            clearTimeout(timeout)
            unblock()
            await Promise.all(released)
            await page.unroute(route)
          }
          await paint()
          assert.equal(await ev('payload').count(),0)
          await ev('preview').click()
          await ev('payload').waitFor()
          assert.equal(await ev('payload').textContent(),raw)
          await ev('excerpt').click()
          await page.waitForFunction(()=>document.querySelector('[data-evidence=payload]')?.textContent.includes('"excerpt"'))
          await ev('excerpt').click()
          await ev('payload').waitFor()
          assert.equal(await ev('payload').textContent(),raw)
          await ev('html').click()
          await page.waitForFunction(()=>document.querySelector('[data-evidence=payload]')?.textContent.startsWith('<!doctype'))
          const html=page.waitForEvent('download')
          await ev('download').click()
          await (await html).saveAs(join(out,'Разбор.html'))
          await click('dialog.rm-guard button.primary')
          if(process.env.RMX_READER_PROGRAM){
            require('node:child_process').execFileSync(process.execPath,[join(__dirname,'reader-review-ui.cjs'),
              process.env.RMX_READER_PROGRAM,exported,feedback],{stdio:'inherit',env:{...process.env,RMX_READER_CAPTURE:out}})
            for(let i=0;i<2;i++){
              await ev('feedback-file').setInputFiles(feedback)
              await ev('feedback').first().waitFor()
              await saved()
            }
            await page.getByText('Уже импортировано.',{exact:true}).waitFor()
            assert.equal(await ev('feedback').count(),1)
            assert.equal(await ev('decision').inputValue(),demo?'confirmed':'unresolved')
            await ev('feedback').scrollIntoViewIfNeeded()
            await shot('05-correction')
            const backup=join(out,'Отложенная копия')
            const artifact=join(profile,'artifacts',doc.refs[1].sha256)
            assert.ok(existsSync(artifact)&&!existsSync(backup))
            renameSync(artifact,backup)
            try{
              const probe=async state=>{
                await ev('check').click()
                await wait('[data-evidence=side-0][data-state=indexed]')
                await wait('[data-evidence=side-1][data-state='+state+']')
                assert.equal(await ev('side-1').locator('code').count(),0)
                assert.ok((await ev('interpretation').inputValue()).length)
              }
              await probe('missing')
              await ev('editor').evaluate(el=>el.scrollIntoView({block:'start'}))
              await shot('06-missing')
              copyFileSync(files[0],artifact)
              await probe('stale')
              await saved()
              await ev('preview').click()
              const stale=JSON.parse(await ev('payload').textContent())
              assert.equal(stale.refs[1].state,'stale')
            }finally{
              if(existsSync(artifact))renameSync(artifact,join(out,'Подменённая копия'))
              renameSync(backup,artifact)
            }
            await ev('check').click()
            await indexed()
            await ev('relink').click()
            await ev('editor').getByRole('button',{name:'Отмена',exact:true}).first().click()
            await ev('relink').click()
            await ev('editor').getByRole('button',{name:'Применить',exact:true}).click()
            await ev('undo').click()
            await indexed()
            await saved()
            await click('[data-review=extensions]')
            await page.locator('[data-review=manifest]').setInputFiles(join(__dirname,'../examples/review-export.json'))
            await page.locator('[data-report=review-export] input').check()
            await ev('sdk').click()
            assert.equal((await ev('payload').textContent()),raw)
            await ev('editor').getByRole('button',{name:'Отмена',exact:true}).last().click()
            await click('[data-review=extensions]')
            await ev('feedback').getByRole('button').click()
            await ev('interpretation').fill('Правка после отзыва')
            assert.equal(await ev('undo').count(),0)
            await ev('interpretation').fill(doc.interpretation)
            await ev('save').click()
            await saved()
            console.log('Restart, conflict and duplicate reply, missing and replaced file, relink, undo and SDK passed.')
          }
        }
        await saved()
      }
      records.push(rec)
      console.log(records.length,JSON.stringify(rec))
      writeFileSync(join(out,'results.json'),JSON.stringify({cold,records,errors,peakKiB}))
    }
    await quit()
    const reopens=[]
    for(let i=0;i<(Number(process.env.RMX_RESTART_RUNS)||1);i++){
      const start=now()
      const home=await launch()
      await compare()
      const comparison=now()-start
      if(records.at(-1).canReview&&process.env.RMX_PERF_ONLY!=='1'){
        await indexed()
        await paint()
      }
      reopens.push({home,comparison,ready:now()-start})
      await quit()
      writeFileSync(join(out,'restart.json'),JSON.stringify(reopens))
    }
    console.log('offline restarts',reopens.length)
    assert.deepEqual(errors,[])
  }catch(e){
    if(page&&!page.isClosed()){
      await page.screenshot({path:join(out,'error.png')}).catch(()=>{})
      console.error((await page.locator('body').innerText()).slice(0,760))
    }
    console.error(errors)
    throw e
  }finally{
    if(service&&service.exitCode===null)service.kill()
    await browser.close()
  }
}
main().catch(e=>{console.error(String(e.stack).replace(/#[\da-f]{64}/gi,'#…'));process.exitCode=1})
