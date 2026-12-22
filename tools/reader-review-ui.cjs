// SPDX-License-Identifier: MIT
// Run with a newly built local Reader. --baseline asserts the pre-review behavior.
// For a Studio integration run, pass the Reader executable, review.json, and a fresh reply.json path.
const assert=require('node:assert/strict')
const {spawn}=require('node:child_process')
const {createHash}=require('node:crypto')
const {once}=require('node:events')
const {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join,resolve}=require('node:path')
const {createInterface}=require('node:readline')
const {freshPage}=require('./browser/profile.cjs')
const {chromium}=require(require.resolve('playwright-core',{paths:[join(__dirname,'browser'),__dirname]}))

const standalone=require.main===module
const args=standalone?process.argv.slice(2):[]
const before=args.length===1&&args[0]==='--baseline'
assert.ok(before||args.length===0||args.length===3,'Expected Reader executable, input JSON and output JSON')
const supplied=args.length===3
const program=resolve((supplied&&args[0])||process.env.RMX_READER_PROGRAM||join(process.env.RMX_READER_OUTPUT||'build/portable',
  process.platform==='win32'?'reader-host.exe':'reader-host'))
const home=standalone?mkdtempSync(join(tmpdir(),'Reader рецензия ')):null
function fixtures(){
  const sha=data=>createHash('sha256').update(data).digest('hex')
  const files=['А','Б'].map((name,i)=>{
    const dir=join(home,'Пример '+name)
    mkdirSync(dir)
    const path=join(dir,'сумма.txt')
    const data=Buffer.from('x + '+(35+i))
    writeFileSync(path,data)
    return {path,sha256:sha(data),size:data.length}
  })
  const review={
    format:'rmx-evidence-v1',id:'b'.repeat(32),revision:3,group:'functions',item:'сумма ✿',segment:'',
    refs:files.map(({sha256,size})=>({sha256,size,engine:'fixture 1',rva:'0x10',state:'indexed',digest:null})),
    observation:'Две разные суммы SHA-256',interpretation:'Уточнить ответ при x = 5 <img src=x>',
    decision:'unresolved',example:{origin:'prediction',input:'5',a:'40',b:'41'}
  }
  const path=join(home,'Сравнение А и Б.json')
  const json=JSON.stringify(review)
  writeFileSync(path,json)
  const legacy={format:'rmx-project-manifest-v1',project:{name:'Прежний проект',binaries:[
    {id:2,name:'Архив',size:files[0].size,sha256:files[0].sha256}
  ],annotations:{2:[{address:'0x10',name:null,comment:'Старый текст',bookmark:1}]}}}
  return {files,review,path,json,legacy}
}
const asFile=data=>({name:'Пример.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(data))})
async function download(page,id){
  const waiting=page.waitForEvent('download')
  if(id)await page.click(id)
  else await page.keyboard.press('Control+s')
  const result=await waiting
  const chunks=[]
  for await(const block of await result.createReadStream())chunks.push(block)
  return Buffer.concat(chunks).toString()
}
async function russian(page){
  await page.click('#settings')
  await page.click('[data-locale=ru]')
  await page.waitForSelector('[data-locale=ru][aria-pressed=true]:enabled')
  await page.keyboard.press('Escape')
  await page.locator('#settings-dialog').waitFor({state:'hidden'})
}
async function capture(page,name){
  if(process.env.RMX_READER_CAPTURE)
    await page.screenshot({path:join(process.env.RMX_READER_CAPTURE,name+'.png')})
}
async function closeSession(page,child){
  await page.click('#settings')
  page.once('dialog',d=>d.accept())
  const exit=once(child,'exit')
  const timer=setTimeout(()=>child.kill(),15000)
  try{
    await page.click('#end-session')
    await page.waitForSelector('#ended')
    assert.equal((await exit)[0],0,'Reader did not exit cleanly')
  }finally{clearTimeout(timer)}
}
async function roundTrip(page){
  await russian(page)
  await page.setInputFiles('#file',resolve(args[1]))
  await page.waitForSelector('#evidence-dialog[open],#notice.error')
  assert.ok(await page.isVisible('#evidence-dialog'),'Reader rejected the supplied review')
  await capture(page,'reader-review')
  const text='Нужен пример на границе диапазона ✓'
  await page.selectOption('#evidence-decision','disputed')
  await page.fill('#evidence-text',text)
  const feedback=await download(page,'#evidence-download')
  assert.equal(feedback,await page.textContent('#evidence-preview'))
  assert.equal(await download(page,'#evidence-download'),feedback)
  await capture(page,'reader-feedback')
  const record=JSON.parse(feedback)
  const doc=JSON.parse(readFileSync(args[1],'utf8').replace(/^\uFEFF/,''))
  assert.match(record.id,/^[a-f0-9]{32}$/)
  assert.deepEqual(record,{format:'rmx-feedback-v1',id:record.id,reviewId:doc.id,revision:doc.revision,
    decision:'disputed',text,hashes:doc.refs.map(r=>r.sha256)})
  writeFileSync(args[2],feedback,{flag:'wx'})
  await page.click('#evidence-saved')
  await page.click('#evidence-close')
}
async function run({sharedBrowser,profile=home,exercise}={}){
  const env={HOME:profile,USERPROFILE:profile,APPDATA:profile,LOCALAPPDATA:profile,XDG_CONFIG_HOME:profile}
  for(const key of ['SystemRoot','WINDIR','TMP','TEMP','TMPDIR','LANG'])if(process.env[key])env[key]=process.env[key]
  const child=spawn(program,['--headless'],{cwd:profile,windowsHide:true,env,stdio:['ignore','pipe','inherit']})
  const rl=createInterface({input:child.stdout})
  const timer=setTimeout(()=>child.kill(),15000)
  let browser,page
  try{
    const [url]=await Promise.race([once(rl,'line'),once(child,'exit')])
    clearTimeout(timer)
    rl.close()
    assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{48}\/$/.test(url),'No local Reader session')
    browser=sharedBrowser||await chromium.launch({headless:true,executablePath:process.env.RMX_BROWSER})
    page=await freshPage(browser,{viewport:{width:1024,height:680},acceptDownloads:true,serviceWorkers:'block'})
    page.setDefaultTimeout(6000)
    const errors=[]
    page.on('pageerror',e=>errors.push(e.name))
    await page.route('**/*',route=>{
      const target=route.request().url()
      if(target.startsWith(url)&&!target.endsWith('/read'))return route.continue()
      errors.push('Unexpected request')
      return route.abort()
    })
    await page.goto(url)
    await page.waitForSelector('body[data-ready=true]')
    if(exercise){
      await exercise(page)
      await closeSession(page,child)
      assert.deepEqual(errors,[])
      return
    }
    if(supplied){
      await roundTrip(page)
      await closeSession(page,child)
      assert.deepEqual(errors,[])
      console.log('Reader exported the correction twice with identical bytes and exited cleanly.')
      return
    }
    const {files,review,path,json,legacy}=fixtures()
    await page.setInputFiles('#file',asFile(legacy))
    await page.waitForSelector('#legacy')
    await page.fill('#title','Временный проект')
    const n=Number(process.env.RMX_REVIEW_RUNS||1)
    assert.ok(Number.isInteger(n)&&n>0&&n<=200)
    const samples=[]
    for(let i=0;i<n;i++){
      // Time from the file change to two rendering callbacks. Keep Playwright's
      // polling, file picker simulation and process startup outside the metric.
      await page.evaluate(()=>{
        window.outcome=null
        document.getElementById('file').addEventListener('change',()=>{
          const start=performance.now()
          const observer=new MutationObserver(()=>{
            const result=document.querySelector('#evidence-dialog[open]')?'review':
              document.querySelector('#notice.error:not([hidden])')?'error':''
            if(!result)return
            observer.disconnect()
            requestAnimationFrame(()=>requestAnimationFrame(()=>{window.outcome={result,ms:performance.now()-start}}))
          })
          observer.observe(document.body,{attributes:true,subtree:true})
        },{once:true})
      })
      await page.setInputFiles('#file',path)
      const {result,ms}=await (await page.waitForFunction(()=>window.outcome)).jsonValue()
      samples.push(ms)
      assert.equal(result,before?'error':'review')
      if(before)await page.click('#dismiss')
      else if(i<n-1)await page.keyboard.press('Escape')
    }
    const [first,...warm]=samples
    warm.sort((a,b)=>a-b)
    const middle=Math.floor(warm.length/2)
    const median=warm.length%2?warm[middle]:(warm[middle-1]+warm[middle])/2
    console.log(JSON.stringify({outcome:before?'unsupported':'review',bytes:Buffer.byteLength(json),
      firstMs:first,warmRuns:warm.length,samplesMs:samples,medianMs:warm.length>=3?median:null,
      p95Ms:warm.length>=20?warm[Math.ceil(warm.length*.95)-1]:null}))
    if(before){
      assert.equal(await page.inputValue('#title'),'Временный проект')
      await closeSession(page,child)
      assert.deepEqual(errors,[])
      return
    }
    const read=id=>page.textContent('#evidence-'+id)
    const wait=(id,part)=>page.locator('#evidence-'+id).filter({hasText:part}).waitFor()
    await capture(page,'reader-review')
    assert.ok((await read('dialog')).includes(review.interpretation))
    assert.equal(await page.locator('#evidence-dialog img').count(),0)
    assert.ok(await page.isDisabled('#evidence-download'))
    for(const id of ['a','b'])await wait('status-'+id,'No local file')
    await wait('checks','0 / 2')
    await page.setInputFiles('#evidence-file-a',files[1].path)
    await wait('status-a','mismatch')
    await wait('status-a','matches B')
    for(const [index,id] of ['a','b'].entries()){
      await page.setInputFiles('#evidence-file-'+id,files[index].path)
      await wait('status-'+id,'SHA-256 matched')
      await wait('checks',(index+1)+' / 2')
    }
    await page.setInputFiles('#evidence-file-a',files[1].path)
    await wait('status-a','mismatch')
    await wait('checks','1 / 2')
    await page.click('#evidence-unlink-b')
    await wait('status-b','No local file')
    await wait('checks','0 / 2')
    await page.click('#evidence-reply')
    assert.equal(await page.evaluate(()=>document.activeElement.id),'evidence-decision')
    await page.selectOption('#evidence-decision','disputed')
    await page.fill('#evidence-text','Результат требует проверки 👋')
    page.once('dialog',d=>d.dismiss())
    await page.keyboard.press('Escape')
    assert.ok(await page.isVisible('#evidence-dialog'))
    const feedback=await download(page,'#evidence-download')
    assert.equal(feedback,await read('preview'))
    const record=JSON.parse(feedback)
    assert.match(record.id,/^[a-f0-9]{32}$/)
    assert.deepEqual(record,{format:'rmx-feedback-v1',id:record.id,reviewId:review.id,revision:3,
      decision:'disputed',text:'Результат требует проверки 👋',hashes:review.refs.map(r=>r.sha256)})
    assert.equal(await download(page),feedback)
    await page.fill('#evidence-text','Проверьте второй результат')
    assert.ok(!await page.isVisible('#evidence-saved'))
    assert.notEqual(JSON.parse(await download(page,'#evidence-download')).id,record.id)
    await page.click('#evidence-saved')
    await page.click('#evidence-close')
    assert.equal(await page.inputValue('#title'),'Временный проект')
    assert.equal(await page.getAttribute('#save','data-unsaved'),'true')
    assert.equal(JSON.parse(await download(page,'#legacy')).project.annotations[2][0].comment,'Старый текст')
    const citations=asFile({...review,refs:[
      {...review.refs[0],excerpt:'Source · L2\n  return x + 35;'},
      {...review.refs[1],excerpt:'ASM · 0xffffffffffffffff\nadd 36'}]})
    await page.setInputFiles('#file',citations)
    await page.waitForSelector('#evidence-dialog[open]')
    for(const [side,locator,line] of [['a','Source · L2','  return x + 35;'],['b','ASM · 0xffffffffffffffff','add 36']]){
      const excerpt=page.locator('#evidence-excerpt-'+side)
      assert.equal(await excerpt.locator('pre').textContent(),line)
      assert.equal(await excerpt.locator('pre').evaluate(el=>getComputedStyle(el).fontVariantLigatures),'none')
      assert.ok(await excerpt.locator('pre').isVisible())
      assert.ok((await excerpt.locator('summary').textContent()).includes(locator))
    }
    await capture(page,'reader-citations')
    await page.fill('#evidence-text','Confirm the location')
    for(const side of ['a','b']){
      await page.click('#evidence-cite-'+side)
      assert.ok(await page.isDisabled('#evidence-cite-'+side))
    }
    const cited=JSON.parse(await read('preview'))
    assert.equal(cited.text,'Confirm the location\nA · RVA 0x10 · Source · L2\nB · RVA 0x10 · ASM · 0xffffffffffffffff')
    assert.equal(cited.decision,'unresolved')
    assert.doesNotMatch(JSON.stringify(cited),/return x|add 36/)
    await page.fill('#evidence-text','x'.repeat(3998))
    assert.ok(await page.isDisabled('#evidence-cite-a'))
    await page.fill('#evidence-text','')
    await page.keyboard.press('Escape')
    const context=['L8   if (n == 0) {','L9     return 0;','L10   }','L11   else {',
      'L12     return (n - 1) / 11 + 1;','L13   }']
    const fragment='Source · L12 · L8–L13\n'+context.join('\n')
    await page.setInputFiles('#file',asFile({...review,refs:[
      {...review.refs[0],excerpt:'Source · L5\n  return n / 11 + (n % 11 != 0);'},
      {...review.refs[1],excerpt:fragment}]}))
    await page.waitForSelector('#evidence-dialog[open]')
    const scope=page.locator('#evidence-excerpt-b')
    assert.equal(await scope.locator('pre').textContent(),context.join('\n'))
    assert.equal(await scope.locator('mark').textContent(),context[4])
    assert.ok((await scope.locator('summary').textContent()).endsWith('Source · L12'))
    assert.ok((await scope.innerText()).includes('L8–L13'))
    await page.locator('.evidence-pair').evaluate(node=>node.scrollIntoView({block:'center'}))
    await capture(page,'reader-context')
    await page.click('#evidence-cite-b')
    const answer=JSON.parse(await read('preview'))
    assert.equal(answer.text,'B · RVA 0x10 · Source · L12')
    assert.doesNotMatch(JSON.stringify(answer),/return|n == 0|L8–L13/)
    await page.fill('#evidence-text','')
    await page.keyboard.press('Escape')
    await page.setInputFiles('#file',asFile({...review,
      refs:[{...review.refs[0],rva:null,excerpt:'Source · L2\n  return 2;'},review.refs[1]]}))
    await wait('dialog','omits part of its reference')
    assert.ok(!await page.locator('#evidence-excerpt-a pre').isVisible())
    await page.keyboard.press('Escape')
    await russian(page)
    await page.setInputFiles('#file',asFile({...review,unexpected:'field'}))
    await page.waitForSelector('#notice.error')
    await page.setViewportSize({width:360,height:620})
    await page.setInputFiles('#file',asFile({...review,item:'и'.repeat(512),
      refs:[{...review.refs[0],state:'stale',excerpt:'Строка 1'}, {...review.refs[1],state:'missing'}]}))
    await wait('dialog','Строка 1')
    await page.evaluate(()=>{document.documentElement.style.fontSize='20px'})
    assert.ok(await page.locator('#evidence-dialog').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    assert.equal(await page.inputValue('#evidence-text'),'')
    assert.equal(await page.inputValue('#evidence-decision'),'unresolved')
    await page.keyboard.press('Escape')
    await closeSession(page,child)
    assert.deepEqual(errors,[])
    console.log('Reader evidence, local SHA checks, return JSON, dirty 1.5 project, EN/RU layout and offline isolation passed.')
  }finally{
    clearTimeout(timer)
    rl.close()
    if(sharedBrowser)await page?.close()
    else await browser?.close()
    if(child.exitCode===null&&child.signalCode===null)child.kill()
  }
}
if(standalone){
  run().catch(error=>{console.error(error.message);process.exitCode=1})
    .finally(()=>{if(process.env.RMX_READER_KEEP_PROFILE!=='1')rmSync(home,{recursive:true,force:true})})
}else module.exports={withReader:run,russian,download}
