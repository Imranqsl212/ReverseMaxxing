// SPDX-License-Identifier: MIT
// Explicit fixture directories only. This test never executes either input.
// Usage: node tools/review-ui.cjs <Resources> <tasks> <new-output> [number-of-pairs]
// Component checks: node tools/review-ui.cjs <Resources> --synthetic <new-output> [--source]
// Desk handoff: RMX_READER_PROGRAM=<reader-host> node tools/review-ui.cjs <Resources> <pair> <new-output> --desk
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
const desk=args[3]==='--desk'
if(desk){
  assert.ok(!process.env.RMX_EXAMPLE&&process.env.RMX_PERF_ONLY!=='1','Desk uses the observed Studio views only')
  assert.ok(process.env.RMX_READER_PROGRAM&&existsSync(process.env.RMX_READER_PROGRAM),'Specify RMX_READER_PROGRAM')
  assert.equal(args.length,4)
}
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

// No host, engine or network. A single page uses the real Studio components
// and Reader parser with a tiny in-memory project. --source replaces only
// product modules and styles, keeping the built React dependency.
async function synthetic(){
  const source=args[3]==='--source',origin='http://127.0.0.1:21721'
  const web=join(__dirname,'../port/independent/web')
  const assets=new Map()
  function asset(name,local=join(web,name)){
    assets.set('/'+name,source?local:join(root,'web',name))
  }
  for(const name of ['studio.js','flow.js','type-hints.js','release-diff.js','extensions.js','review-model.js',
    'review-panel.js','app.css','studio.css','extensions.css'])asset(name)
  asset('react.js',join(root,'web/react.js'))
  asset('build-review.js',join(__dirname,'../portable/web/build-review.js'))
  for(const name of ['interface.css','shell.css'])asset(name,join(__dirname,'../port',name))
  for(const name of ['InterUIMixVar.woff2','JetBrainsMonoUIMixVar.woff2'])
    asset('fonts/'+name,join(__dirname,'../shared/fonts',name))
  for(const [name,path] of assets)assert.ok(existsSync(path),'Missing fixture dependency '+name)
  const styles=['interface','shell','app','studio','extensions'].map(name=>'<link rel="stylesheet" href="/'+name+'.css">').join('')
  const html='<!doctype html><html lang="ru" data-theme="dark"><meta charset="utf-8">'+
    '<meta http-equiv="Content-Security-Policy" content="worker-src \'none\'">'+styles+'<body><div id="root"></div></body></html>'
  const browser=await chromium.launch({executablePath:process.env.RMX_BROWSER,headless:true})
  let page
  try{
    // Playwright's serviceWorkers:block init script itself reads navigator.serviceWorker
    // inside sandboxed srcdoc frames. Block workers in CSP and keep the context offline.
    page=await require('./browser/profile.cjs').freshPage(browser,{viewport:{width:1200,height:820}})
    await page.context().setOffline(true)
    page.context().on('serviceworker',()=>errors.push('unexpected service worker'))
    page.setDefaultTimeout(7000)
    page.on('pageerror',e=>errors.push(e.message))
    await page.route('**/*',route=>{
      const url=new URL(route.request().url())
      if(url.origin===origin){
        if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:html})
        if(url.pathname==='/favicon.ico')return route.fulfill({status:204})
        const path=assets.get(url.pathname)
        if(path)return route.fulfill({path})
      }
      errors.push('unexpected asset request')
      return route.abort()
    })
    await page.goto(origin)
    await page.evaluate(async()=>{
      const {React,createRoot}=await import('/react.js')
      const {createExtensions}=await import('/extensions.js')
      const {createReviews}=await import('/review-panel.js')
      const root=createRoot(document.getElementById('root'))
      const make=letter=>{
        const functions=Array.from({length:132},(_,i)=>({name:'price_'+i,address:'0x'+(4096+i*32).toString(16),
          signature:'int price_'+i+'(int count)',size:12}))
        functions[0].body_sha256=(letter==='a'?'d':'e').repeat(64)
        functions.push({name:'тариф',address:'0x3000',size:12,signature:'int price(int)'})
        if(letter==='b')functions.push({name:'тариф',address:'0x3010',size:12,signature:'int fee(int)'})
        return {id:'file-'+letter,project_id:'receipts',status:'ready',name:'Билет 🎟',size:1024,sha256:letter.repeat(64),
          metadata:{imagebase:'0x1000',analysis_engine:'Fixture',sections:[],imports:[],exports:[]},functions}
      }
      const pair=[make('a'),make('b')],replacement=make('c')
      const state=window.fixture={book:{cards:[],tabs:[],pins:[],active:null,revision:0},changed:false,opened:[],notices:[],
        replacing:false,replacementReads:[]}
      async function api(path,options={}){
        if(options.signal?.aborted)throw Error('cancelled')
        if(path==='/projects/receipts/reviews'){
          if(!options.body)return structuredClone(state.book)
          const incoming=JSON.parse(options.body)
          if(incoming.revision!==state.book.revision)throw Object.assign(Error('conflict'),{status:409})
          state.book=incoming
          return {revision:++state.book.revision}
        }
        // The two visible files may be prefetched while the saved A/B notebook
        // is read. C has an index, but it must never supply B's missing evidence.
        if(state.replacing&&!options.body&&(!options.method||options.method==='GET')&&
           (path==='/binaries/file-c'||path==='/binaries/file-c/functions')){
          state.replacementReads.push(path)
          return structuredClone(path.endsWith('/functions')?replacement.functions:replacement)
        }
        const file=pair.find(f=>path.split('/').includes(f.id))
        if(!file){state.notices.push('unexpected fixture path');throw Error('unexpected fixture path')}
        if(path.includes('/evidence/')){
          if(state.pause){
            await new Promise(resolve=>state.pause.push(resolve))
            if(options.signal?.aborted)state.aborted++
          }
          return {state:'ok',engine:'Fixture',sha256:file.sha256}
        }
        if(path==='/binaries/'+file.id)return structuredClone(file)
        if(path.endsWith('/functions')&&file.id==='file-b'&&state.oldIndex)
          throw Object.assign(Error('outdated index'),{status:409})
        if(path.endsWith('/functions'))return structuredClone(file.functions)
        const fn=file.functions.find(f=>path.endsWith('/functions/'+f.address))
        if(!fn)throw Error('unknown function')
        const address=fn.address,next='0x'+(parseInt(address,16)+4).toString(16)
        const n=file===pair[0]?1:state.changed?3:2
        let pseudocode='int price(int n) {\n  int cost = n + '+n+';\n  return cost;\n}'
        if(fn.name==='price_0'){
          const rows=['int price_0(int n) {','  int cost = n;','  cost += 3;','  cost *= 2;','']
          if(n!==1)rows.push('  if (n > 0) {','    cost += n;','    cost += 8;','  }','')
          rows.push('  if (cost > 4)','    return '+n+';')
          if(n!==1)rows.push('','  if (cost < 0) {','    cost = 0;','  }')
          rows.push('  return cost;','}')
          pseudocode=rows.join('\n')
        }
        return {...fn,imagebase:'0x1000',pseudocode,
          instructions:[{address,text:'add '+n},{address:next,text:'ret'}],
          line_map:[{address,line:2},{address:next,line:2},{address:next,line:3},...(fn.name==='price_0'?
            [{kind:'function',text:fn.name,line:1,column:5,end_column:12,address:null}]:[])],
          type_info:{types:[{name:'int',kind:'scalar',size:4,signed:true},file===pair[0]?
            {name:'u32',kind:'scalar',size:4,signed:false,debug:'DWARF'}:{name:'long',kind:'scalar',size:8,signed:true}],
            variables:[{role:'return',source:'analysis',name:'cost',ref:0},
              {role:'parameter',source:file===pair[0]?'imported':'inferred',name:file===pair[0]?'amount':'param_1',ref:1}]},
          annotation:{comment:'private note'}}
      }
      const methods={api,notify:msg=>state.notices.push(String(msg)),openFile:(...args)=>state.opened.push(args)}
      const reviews=createReviews(React,methods)
      const Extensions=createExtensions(React,{...methods,reviews})
      state.render=(key=0,files=pair)=>root.render(React.createElement(Extensions,
        {key,projectId:'receipts',binaryId:'file-b',files,openLibrary(){},addFile(){}}))
      state.loseRecord=()=>{state.replacing=true;state.render(2,[pair[0],replacement])}
      state.render()
    })
    const ev=name=>page.locator('[data-evidence="'+name+'"]')
    const action=name=>page.locator('[data-review="'+name+'"]')
    const ready=async()=>{
      for(const id of ['side-0','side-1'])await ev(id).locator('.rx-lines code').first().waitFor()
    }
    const saved=async()=>{
      await ev('save').click()
      await page.locator('[data-save=saved]').waitFor()
    }
    const payload=async()=>JSON.parse(await ev('payload').textContent())
    const capture=name=>page.screenshot({path:join(out,name+'.png')})
    const jsonFile=value=>({name:'Пример.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(value))})
    await action('extensions').click()
    const metric={label:'Новые записи',operation:'bytesDelta',group:'imports'}
    const manifest={format:'rmx-report-v1',id:'demo',title:'Отчёт',metrics:[metric]}
    await action('manifest').setInputFiles(jsonFile(manifest))
    const error=page.locator('.rx-reports [role=alert]')
    await error.filter({hasText:'metrics[0].operation'}).waitFor()
    assert.match(await error.innerText(),/sections/)
    const invalid=jsonFile(manifest)
    invalid.buffer[invalid.buffer.indexOf('demo')]=0xc0
    await action('manifest').setInputFiles(invalid)
    await error.filter({hasText:'UTF-8'}).waitFor()
    const valid={...manifest,metrics:[{...metric,operation:'count'}]}
    const broken=JSON.stringify([{report:valid,enabled:true},{report:manifest,enabled:true}],null,2)
    await page.evaluate(raw=>{
      const key='rmx-reports-v1'
      localStorage.setItem(key,raw)
      window.dispatchEvent(new StorageEvent('storage',{key,newValue:raw}))
    },broken)
    const stored=()=>page.evaluate(()=>localStorage.getItem('rmx-reports-v1'))
    await action('rescue-report').waitFor()
    assert.equal(await action('rescue-report').count(),1)
    assert.equal(await page.locator('[data-report]').count(),0)
    assert.equal(await action('manifest').count(),0)
    await action('recover-reports').click()
    await action('cancel-recovery').waitFor()
    assert.equal(await page.evaluate(()=>document.activeElement.dataset.review),'cancel-recovery')
    await action('cancel-recovery').click()
    assert.equal(await stored(),broken)
    await action('recover-reports').click()
    await action('reports').evaluate(n=>n.scrollIntoView({block:'start'}))
    await capture('recovery-confirm')
    assert.equal(await stored(),broken)
    await action('confirm-recovery').click()
    const restoredReport=page.locator('[data-report="demo"] input[type=checkbox]')
    await restoredReport.waitFor()
    assert.equal(await restoredReport.isChecked(),false)
    const recovered=JSON.parse(await stored())
    assert.equal(recovered.length,1)
    assert.equal(recovered[0].report.id,'demo')
    assert.equal(recovered[0].enabled,false)
    await action('extensions').click()
    await page.locator('[data-group=functions]').click()
    const summaries=page.locator('.rx-list summary')
    await summaries.first().filter({hasText:'Байты функции'}).waitFor()
    await summaries.first().click()
    await page.locator('.rx-list details[open][data-change=changed]').filter({hasText:'перемещения адресов'}).waitFor()
    assert.doesNotMatch(await page.locator('.rx-list').textContent(),/d{64}|e{64}/)
    await summaries.first().click()
    await summaries.last().focus()
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction(()=>document.activeElement.textContent.includes('price_60'))
    await page.keyboard.press('ArrowUp')
    await page.waitForFunction(()=>document.activeElement.textContent.includes('price_59'))
    await page.locator('.rx-filters input').fill('ТАРИФ')
    await summaries.first().focus()
    await page.keyboard.press('r')
    await action('candidates').waitFor()
    assert.ok(await action('candidate-open').isDisabled())
    await action('candidate-1').selectOption('0x2010')
    await action('candidate-open').click()
    await ready()
    assert.match(await ev('side-1').innerText(),/RVA 0x2010/)
    await ev('side-1').locator('.rx-link-choices').selectOption('0x3014')
    await ev('side-1').locator('[data-current=true]').filter({hasText:'ret'}).waitFor()
    await ev('side-1').locator('.rx-link-choices').selectOption('3')
    await ev('side-1').locator('[data-current=true]').filter({hasText:'return cost'}).waitFor()
    await ev('side-1').locator('.rx-open').first().click()
    await page.waitForFunction(()=>window.fixture.opened.length===1)
    assert.deepEqual(await page.evaluate(()=>window.fixture.opened[0]),['file-b','0x3010','Source',{tab:'Source',line:3,text:'  return cost;'}])
    await ev('Info').click()
    assert.equal(await page.locator('.rx-types .rms-types').count(),2)
    const arg=ev('signatures').locator('[data-position="1"]')
    assert.equal(await ev('cite-declarations').count(),0)
    assert.equal(await arg.getAttribute('data-width-change'),'true')
    assert.equal(await arg.getAttribute('data-sign-change'),'true')
    assert.deepEqual(await arg.locator('[data-bytes]').allTextContents(),['4 Б','8 Б'])
    assert.deepEqual(await arg.locator('[data-signed]').allTextContents(),['без знака','со знаком'])
    // The two versions have different exact captions. Check provenance on its
    // own side, including the status whenever the version emits it.
    const imported=arg.locator('[data-type-side=A][data-origin=imported] small')
    const inferred=arg.locator('[data-type-side=B][data-origin=inferred] small')
    const status=await imported.getAttribute('data-type-status')
    assert.deepEqual([status,await inferred.getAttribute('data-type-status')],
      status===null?[null,null]:['declared','inferred'])
    assert.equal(await imported.innerText(),status===null?'Импорт · DWARF':'Импорт сигнатуры · DWARF')
    assert.equal(await inferred.innerText(),'Предположение Ghidra')
    await arg.getByRole('button',{name:'B · #1 · long'}).click()
    const inspected=i=>ev('side-'+i).getByLabel('Открыть тип',{exact:true})
    assert.equal(await inspected(1).inputValue(),'1')
    assert.equal(await inspected(0).inputValue(),'0')
    assert.ok(await inspected(1).evaluate(n=>n===document.activeElement))
    await arg.getByRole('button',{name:'A · #1 · u32'}).click()
    assert.equal(await inspected(0).inputValue(),'1')
    await ev('signatures').evaluate(n=>n.scrollIntoView({block:'start'}))
    await capture('type-pair')
    await page.setViewportSize({width:360,height:760})
    assert.ok(await ev('signatures').evaluate(n=>[n,...n.querySelectorAll('.rx-signature-list,.rx-signature-row')].every(
      el=>el.scrollWidth<=el.clientWidth+1)))
    await capture('type-pair-360')
    await page.setViewportSize({width:1200,height:820})
    await ev('Source').click()
    await ev('decision').selectOption('confirmed')
    assert.deepEqual(await page.locator('.rx-code mark').allTextContents(),['1','2'])
    await ev('cite-pair').click()
    await ev('show-pair').click()
    assert.equal(await page.locator('.rx-code [data-cited=true]').count(),2)
    assert.equal(await ev('decision').inputValue(),'unresolved')
    await ev('undo').click()
    assert.equal(await page.locator('.rx-code [data-cited=true]').count(),0)
    assert.equal(await ev('decision').inputValue(),'confirmed')
    for(const side of ['side-0','side-1'])await ev(side).locator('.rx-cite[data-line="2"]').click()
    assert.equal(await ev('decision').inputValue(),'unresolved')
    assert.equal(await page.locator('.rx-code [data-cited=true][data-current=true]').count(),2)
    assert.deepEqual(await page.locator('.rx-code mark').allTextContents(),['1','2'])
    await ev('side-1').locator('.rx-open').first().click()
    await page.waitForFunction(()=>window.fixture.opened.length===2)
    assert.deepEqual(await page.evaluate(()=>window.fixture.opened[1]),['file-b','0x3010','Source',{tab:'Source',line:2,text:'  int cost = n + 2;'}])
    await ev('observation').fill('Две строки, разные константы')
    await saved()
    for(const width of [360,805,1280]){
      await page.setViewportSize({width,height:780})
      await ev('editor').evaluate(el=>el.scrollIntoView({block:'start'}))
      assert.ok(await ev('editor').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'editor overflow at '+width)
      assert.ok(await ev('side-0').locator('.rx-code code').evaluateAll(lines=>
        new Set(lines.map(line=>line.getBoundingClientRect().left)).size===1),'misaligned source gutter at '+width)
      if(width!==805)await capture('pair-'+width)
    }
    await page.evaluate(()=>{window.fixture.pause=[];window.fixture.aborted=0})
    await ev('preview').click()
    await page.waitForFunction(()=>window.fixture.pause.length===2)
    await ev('cancel-preview').click()
    await page.evaluate(()=>{
      for(const resolve of window.fixture.pause)resolve()
      window.fixture.pause=null
    })
    await page.waitForFunction(()=>window.fixture.aborted===2)
    assert.equal(await ev('payload').count(),0)
    await ev('preview').click()
    const doc=await payload()
    assert.doesNotMatch(JSON.stringify(doc),/private note|int cost|file-a|anchors|manual/)
    await ev('excerpt-1').check()
    const selected=await payload()
    assert.ok(!('excerpt' in selected.refs[0]))
    assert.equal(selected.refs[1].excerpt,'Source · L2\n  int cost = n + 2;')
    await ev('excerpt-0').check()
    const both=await payload()
    assert.equal(both.refs[0].excerpt,'Source · L2\n  int cost = n + 1;')
    assert.ok(!await ev('context-0').isChecked())
    assert.ok(!await ev('context-1').isChecked())
    await ev('context-1').check()
    const scoped=await payload()
    assert.equal(scoped.refs[0].excerpt,both.refs[0].excerpt)
    assert.equal(scoped.refs[1].excerpt,'Source · L2 · L1–L4\nL1 int price(int n) {\nL2   int cost = n + 2;\nL3   return cost;\nL4 }')
    assert.equal(await ev('context-text-1').textContent(),scoped.refs[1].excerpt)
    assert.equal(await ev('context-text-0').count(),0)
    assert.ok((await ev('context-1').locator('..').textContent()).includes(Buffer.byteLength(scoped.refs[1].excerpt)+' B'))
    assert.doesNotMatch(JSON.stringify(scoped),/private note|type_info|local note|annotation|file-a|anchors|manual|param_1|DWARF|amount/)
    await ev('context-0').check()
    assert.equal((await payload()).refs[1].excerpt,scoped.refs[1].excerpt)
    await ev('excerpt-1').uncheck()
    const reduced=await payload()
    assert.equal(reduced.refs[1].excerpt,undefined)
    assert.ok(reduced.refs[0].excerpt.includes('L3   return cost;'))
    assert.equal(await ev('context-1').count(),0)
    await ev('excerpt-1').check()
    assert.equal((await payload()).refs[1].excerpt,both.refs[1].excerpt)
    assert.ok(!await ev('context-1').isChecked())
    await ev('context-0').uncheck()
    assert.deepEqual(await payload(),both)
    await ev('html').click()
    await ev('payload').filter({hasText:'<!doctype html>'}).waitFor()
    assert.doesNotMatch(await ev('payload').textContent(),/int cost|private note|file-b/)
    await ev('excerpt-1').check()
    await ev('payload').filter({hasText:'int cost'}).waitFor()
    await page.evaluate(html=>{
      const frame=document.createElement('iframe')
      frame.id='offline-report'
      frame.setAttribute('sandbox','')
      frame.srcdoc=html
      frame.style.cssText='position:fixed;inset:0 auto auto 0;width:360px;height:750px;z-index:9999;background:white;border:0'
      document.body.append(frame)
    },await ev('payload').textContent())
    const report=page.frameLocator('#offline-report')
    await report.locator('#evidence-B pre').waitFor()
    assert.equal(await report.locator('#evidence-B pre').textContent(),both.refs[1].excerpt)
    assert.equal(await report.locator('#evidence-A pre').count(),0)
    assert.equal(await report.locator('script,img,iframe').count(),0)
    for(const width of [360,1100]){
      await page.locator('#offline-report').evaluate((el,w)=>{el.style.width=w+'px'},width)
      assert.ok(await report.locator('html').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
      await page.locator('#offline-report').screenshot({path:join(out,'html-'+width+'.png')})
    }
    await page.locator('#offline-report').evaluate(el=>el.remove())
    const reply=await page.evaluate(async doc=>(await import('/build-review.js')).createFeedback(doc,'disputed','Проверить на границе'),both)
    for(let i=0;i<2;i++){
      await ev('feedback-file').setInputFiles({name:'Отзыв.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(reply))})
      await ev('message').filter({hasText:i?'Уже импортировано':'Обе версии'}).waitFor()
      await page.locator('[data-save=saved]').waitFor()
    }
    assert.equal(await ev('feedback').count(),1)
    const unreadable=jsonFile({...reply,text:'example'})
    unreadable.buffer[unreadable.buffer.indexOf('example')]=0xc0
    await ev('feedback-file').setInputFiles(unreadable)
    await ev('message').filter({hasText:'Импорт отклонён'}).waitFor()
    assert.equal(await ev('feedback').count(),1)
    await ev('feedback').getByRole('button').click()
    const once=await ev('interpretation').inputValue()
    await ev('feedback').getByRole('button').click()
    assert.ok((await ev('interpretation').inputValue()).length>once.length)
    await ev('undo').click()
    assert.equal(await ev('interpretation').inputValue(),once)
    await ev('interpretation').fill('')
    await saved()
    await page.evaluate(()=>{document.documentElement.lang='en';window.fixture.render(1)})
    await ready()
    assert.equal(await ev('observation').inputValue(),'Две строки, разные константы')
    await ev('citation-1').click()
    await ev('side-1').locator('[data-current=true]').filter({hasText:'int cost = n + 2'}).waitFor()
    await saved()
    await page.evaluate(()=>{window.fixture.oldIndex=true})
    await ev('check').click()
    await page.locator('[data-evidence=side-1][data-state=stale]').waitFor()
    await page.locator('[data-evidence=side-0][data-state=indexed]').waitFor()
    assert.ok(await action('export').isDisabled())
    await ev('preview').click()
    assert.deepEqual((await payload()).refs.map(ref=>ref.state),['indexed','stale'])
    await page.evaluate(()=>{window.fixture.oldIndex=false})
    await ev('check').click()
    await ready()
    await page.evaluate(()=>{window.fixture.changed=true})
    await ev('check').click()
    await page.locator('[data-evidence=side-1][data-state=stale]').waitFor()
    await page.locator('[data-evidence=side-0][data-state=indexed]').waitFor()
    assert.equal(await ev('side-1').locator('code').count(),0)
    assert.equal(await ev('observation').inputValue(),'Две строки, разные константы')
    await saved()
    await ev('preview').click()
    assert.equal((await payload()).refs[1].state,'stale')
    await ev('excerpt').check()
    assert.ok(!('excerpt' in (await payload()).refs[1]))
    await ev('remove-1').click()
    await ready()
    await ev('undo').click()
    await page.locator('[data-evidence=side-1][data-state=stale]').waitFor()
    await saved()
    await page.evaluate(()=>window.fixture.loseRecord())
    await page.locator('[data-evidence=side-1][data-state=missing]').waitFor()
    await page.locator('[data-evidence=side-0][data-state=indexed]').waitFor()
    assert.equal(await action('after').inputValue(),'file-b')
    assert.ok(await action('export').isDisabled())
    assert.equal(await ev('feedback').count(),1)
    assert.equal(await ev('observation').inputValue(),'Две строки, разные константы')
    await ev('preview').click()
    assert.deepEqual((await payload()).refs.map(ref=>ref.state),['indexed','missing'])
    const reads=await page.evaluate(()=>window.fixture.replacementReads)
    assert.ok(reads.length===0||reads.length===2)
    if(reads.length)assert.deepEqual(reads.sort(),['/binaries/file-c','/binaries/file-c/functions'])
    console.log('Saved B missing, C index requests',reads,'status',status)
    await page.evaluate(()=>{window.fixture.replacing=false;window.fixture.changed=false;window.fixture.render(3)})
    await ready()
    await saved()
    await page.evaluate(()=>{
      const remote=window.fixture.book
      remote.cards[0].review.interpretation='Remote explanation'
      remote.cards[0].review.revision++
      remote.revision++
    })
    await ev('interpretation').fill('Local explanation')
    await ev('save').click()
    await page.locator('[data-save=conflict]').waitFor()
    assert.ok(await ev('import-feedback').isDisabled())
    await page.getByRole('button',{name:'Keep both'}).click()
    await page.locator('[data-save=saved]').waitFor()
    await ready()
    assert.equal(await ev('interpretation').inputValue(),'Local explanation')
    assert.equal(await ev('feedback').count(),0)
    await page.locator('[data-group=functions]').click()
    await page.locator('.rx-filters input').fill('ТАРИФ')
    async function chooseBranch(){
      await summaries.first().focus()
      await page.keyboard.press('r')
      await action('candidate-1').selectOption('0x2010')
      await action('candidate-open').click()
      await ev('branches').waitFor()
      assert.equal(await ev('branch').count(),2)
      assert.equal(await page.evaluate(()=>document.activeElement.dataset.evidence),'branch')
    }
    await chooseBranch()
    await page.keyboard.press('Escape')
    await ev('branches').waitFor({state:'hidden'})
    assert.equal(await ev('interpretation').inputValue(),'Local explanation')
    assert.equal(await page.evaluate(()=>document.activeElement.tagName),'SUMMARY')
    await chooseBranch()
    await page.setViewportSize({width:360,height:760})
    assert.ok(await ev('branches').evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await ev('branches').evaluate(el=>el.scrollIntoView({block:'start'}))
    await capture('branches-360')
    await ev('branch').filter({hasText:'Remote explanation'}).click()
    await ready()
    assert.equal(await ev('interpretation').inputValue(),'Remote explanation')
    assert.equal(await ev('feedback').count(),1)
    await ev('editor').focus()
    await page.keyboard.press('Alt+ArrowLeft')
    await ready()
    assert.equal(await ev('interpretation').inputValue(),'Local explanation')
    await saved()
    // One pane fits without scrolling. The other needs to reveal line 12
    // and align it to line 7, including after the user scrolls away.
    await page.setViewportSize({width:1180,height:760})
    await page.locator('.rx-filters input').fill('price_0')
    await summaries.first().focus()
    await page.keyboard.press('r')
    await ev('editor').locator('h2').filter({hasText:'price_0'}).waitFor()
    await ready()
    await ev('body-change').waitFor()
    await ev('Info').click()
    await ev('decision').selectOption('confirmed')
    await ev('cite-declarations').click()
    assert.equal(await ev('Source').getAttribute('aria-pressed'),'true')
    assert.equal(await ev('decision').inputValue(),'unresolved')
    assert.equal(await page.locator('.rx-code [data-cited=true] .rx-cite[data-line="1"]').count(),2)
    await ev('Info').click()
    assert.equal(await ev('cite-declarations').count(),0)
    await ev('Source').click()
    await ev('undo').click()
    assert.equal(await ev('Info').getAttribute('aria-pressed'),'true')
    assert.equal(await ev('decision').inputValue(),'confirmed')
    await ev('Source').click()
    await ev('side-0').locator('.rx-cite[data-line="7"]').click()
    await ev('side-1').locator('.rx-cite[data-line="12"]').click()
    async function checkAligned(){
      const positions=await ev('editor').evaluate(el=>[...el.querySelectorAll('.rx-lines')].map(box=>{
        const line=box.querySelector('[data-cited=true]')
        const pane=box.getBoundingClientRect(),row=line.getBoundingClientRect()
        return {visible:row.top>=pane.top-1&&row.bottom<=pane.bottom+1,top:row.top,
          marks:[...line.querySelectorAll('mark')].map(m=>m.textContent)}
      }))
      assert.equal(positions.length,2)
      assert.ok(positions.every(p=>p.visible),'Both cited lines must be visible')
      assert.ok(Math.abs(positions[0].top-positions[1].top)<=2,'Cited lines must align')
      assert.deepEqual(positions.map(p=>p.marks),[['1'],['2']])
    }
    await checkAligned()
    await ev('side-1').locator('.rx-lines').evaluate(el=>{el.scrollTop=0})
    await ev('show-pair').click()
    await checkAligned()
    await ev('editor').evaluate(el=>el.scrollIntoView({block:'start'}))
    await capture('aligned-pair')
    await saved()
    await ev('preview').click()
    await ev('excerpt').check()
    await ev('context-1').check()
    const excerpt=(await payload()).refs[1].excerpt
    assert.ok(excerpt.startsWith('Source · L12 · L8–L16\nL8     cost += 8;'))
    assert.ok(excerpt.includes('L12     return 2;'))
    assert.doesNotMatch(excerpt,/L7 |L17 /)
    await ev('context-text-1').evaluate(el=>el.closest('.rx-preview').scrollIntoView({block:'start'}))
    await capture('context-preview')
    await ev('side-1').locator('.rx-cite[data-line="11"]').click()
    assert.equal(await ev('payload').count(),0)
    await saved()
    await ev('preview').click()
    assert.ok((await payload()).refs.every(ref=>!ref.excerpt))
    await ev('excerpt-1').check()
    assert.equal((await payload()).refs[1].excerpt,'Source · L11\n  if (cost > 4)')
    assert.ok(!await ev('context-1').isChecked())
    assert.equal(await ev('context-text-1').count(),0)
    assert.deepEqual(await page.evaluate(()=>window.fixture.notices),[])
    assert.deepEqual(errors,[])
    console.log('Synthetic Studio UI passed. Duplicate selection, pagination, multiple links, types, exact and aligned citations, consent, cancellation, Reader parser, reopen, changed view, SDK diagnostics, concurrent edits and branch choice.')
  }catch(e){
    await page?.screenshot({path:join(out,'error.png')}).catch(()=>{})
    console.error(errors)
    throw e
  }finally{await browser.close()}
}

async function main(){
  if(args[1]==='--synthetic')return synthetic()
  const browser=await chromium.launch({executablePath:process.env.RMX_BROWSER,headless:true})
  let service,page,done,requests=0
  const click=selector=>page.locator(selector).first().click()
  const wait=selector=>page.locator(selector).first().waitFor()
  const paint=()=>page.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(()=>ok(true)))))
  const compare=async()=>{
    if(!await page.locator('.rm-tools[open]').count())await click('.rm-tools summary')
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
    if(desk)await page.route('**/*',route=>{
      const url=route.request().url()
      return url.startsWith(origin+'/')||/^(blob:|data:)/.test(url)?route.continue():route.abort()
    })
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
    const pairs=desk?['.']:readdirSync(tasks,{withFileTypes:true}).filter(item=>item.isDirectory()).map(item=>item.name).sort()
    assert.ok(pairs.length&&pairs.length>=(+args[3]||0),'incomplete pair directory')
    for(const dir of pairs.slice(0,+args[3]||Infinity)){
      const rec={}
      const files=['A','B'].map(s=>desk?join(tasks,s):demo?join(tasks,dir,s,'sample'):join(tasks,dir,s+(process.platform==='win32'?'.exe':'')))
      if(desk)require('./desk-review-ui.cjs').checkInputs(files)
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
      if(desk){
        rec.canReview=true
        const shortcut=process.env.RMX_DESK_EXPECT_SHORTCUT==='1'
        if(shortcut){
          const selected=page.locator('.rms-function').filter({has:page.locator('.rms-function-name',{hasText:/^ticket_cost$/})})
          await selected.click()
          await page.locator('.rms-code').filter({hasText:'ticket_cost'}).waitFor()
          await wait('[data-compare=function]')
          rec.fromAddress=await selected.locator('.rms-address').innerText()
        }
        const mark=now()
        if(shortcut){
          await page.locator('[data-compare=function]').press('Alt+Shift+c')
          await wait('[data-review=results]')
          await paint()
          rec.shortcutReady=now()-mark
          const target=page.locator('[data-review=selection] code')
          assert.ok((await target.innerText()).startsWith('Studio · B · '))
          assert.ok((await target.innerText()).endsWith(rec.fromAddress))
          assert.deepEqual(await page.locator('.rx-list summary code').allTextContents(),['ticket_cost'])
          assert.equal(await page.locator('.rx-list summary:focus').count(),1)
          await shot('studio-comparison')
          await click('[data-review=swap]')
          assert.ok((await target.innerText()).startsWith('Studio · A · '))
          await click('[data-review=swap]')
          await click('[data-review=all-functions]')
          assert.ok(await page.locator('.rx-list summary').count()>1)
        }else await compare()
        if(shortcut)rec.shortcutWithChecks=now()-start
        else{rec.compare=now()-mark;rec.endToEnd=now()-start}
        rec.desk=await require('./desk-review-ui.cjs').handoff({
          current:()=>page,browser,files,out,ev,shot,saved,indexed,paint,compare,quit,launch})
        records.push(rec)
        writeFileSync(join(out,'results.json'),JSON.stringify({cold,records,errors,peakKiB}))
        continue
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
