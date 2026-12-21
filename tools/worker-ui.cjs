// SPDX-License-Identifier: MIT
// Run from a Studio source tree with the pinned tools/browser dependencies.
// RMX_BROWSER=/path/to/Brave node tools/worker-ui.cjs /path/to/ReverseMaxxing.app
// --full repeats the live-output checks and waits for the real 30-second timeout.
// --worksheets runs all 126 generated lesson files through the packaged worker.
// --report writes to RMX_UI_REPORT_DIR (new or empty) or build/v2/worker.
// An occupied default gets a unique run subdirectory. --strict checks every
// packaged web resource listed in the kit inventory before and after the run.
// Only the built-in exercises below are used. Never opens an existing library.
const assert = require('node:assert/strict')
const {spawn} = require('node:child_process')
const {createHash} = require('node:crypto')
const {readFileSync,mkdirSync,mkdtempSync,lstatSync,readdirSync,realpathSync,writeFileSync}=require('node:fs')
const {join,relative,resolve,sep}=require('node:path')
const {createInterface} = require('node:readline')
const {once} = require('node:events')
const {setTimeout:delay} = require('node:timers/promises')
const {chromium} = require(require.resolve('playwright-core', {paths:[join(__dirname,'browser')]}))

const root = resolve(__dirname, '..')
const defaultOutput = join(root, 'build/v2/worker')
const suite='worker'
// Treat an explicit destination as one run. Never replace previous evidence,
// even if two callers select the same empty directory simultaneously.
let output,identityOfOutput
function saveReport(file,data){
  const check=lstatSync(output)
  if(!check.isDirectory()||check.dev!==identityOfOutput.dev||check.ino!==identityOfOutput.ino)
    throw Error('The report directory changed during the test')
  const bytes=Buffer.isBuffer(data)?data:JSON.stringify(data,null,2)+'\n'
  writeFileSync(join(output,file),bytes,{flag:'wx',mode:0o600})
}
function beginReport(resources){
  const requested=process.env.RMX_UI_REPORT_DIR
  const chosen=requested??defaultOutput
  const invalid='RMX_UI_REPORT_DIR must be a new or empty directory outside the package, without symlinks'
  if(!chosen.trim()||/[\x00-\x1f]/.test(chosen)||chosen.split(sep).includes('..'))throw Error(invalid)
  const target=resolve(chosen)
  const protectedRoot=realpathSync(resources)
  const parts=target.split(sep).filter(Boolean)
  if(!parts.length||parts.some(p=>/\.app$|^\.git$/i.test(p)))throw Error(invalid)
  let folder=sep
  for(const part of parts){
    folder=join(folder,part)
    if(folder===protectedRoot)throw Error(invalid)
    const item=lstatSync(folder,{throwIfNoEntry:false})
    if(!item)mkdirSync(folder,{mode:0o700})
    else if(item.isSymbolicLink()&&process.platform==='darwin'&&['/tmp','/var'].includes(folder))
      folder=realpathSync(folder)
    else if(!item.isDirectory())throw Error(invalid)
  }
  if(readdirSync(folder).length){
    if(requested!==undefined)throw Error(invalid)
    folder=mkdtempSync(join(folder,'run-'))
  }
  output=folder
  identityOfOutput=lstatSync(output)
  saveReport('suite.json',{format:'rmx-ui-report-v1',suite})
  if(requested===undefined)console.log('Reports:',relative(resolve(__dirname,'..'),output))
}

// The short distributable result intentionally contains no input, prompts,
// output, filenames, paths, addresses, identifiers or browser diagnostics.
function passedSummary(application,browser,checks){
  const version=value=>/^\d{1,6}(\.\d{1,6}){0,3}$/.test(String(value))?String(value):null
  saveReport('summary.json',{format:'rmx-ui-summary-v1',suite,status:'passed',
    version:version(application?.version),build:version(application?.build),browser:version(browser),checks})
}
const report = process.argv.includes('--report')
const full = process.argv.includes('--full')
const worksheets = process.argv.includes('--worksheets')
const strict = process.argv.includes('--strict')
const brave = process.env.RMX_BROWSER || '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'
const fixture = `
from pathlib import Path
import json, sys, tempfile
sys.path.insert(0, str(Path.cwd()/'port'))
from check_app import start
with tempfile.TemporaryDirectory(prefix='rmx-worker-check-') as directory:
    with start(Path(sys.argv[1]), Path(directory)) as api:
        assert api.request('/copilot/privacy')['local_only']
        assert not api.request('/projects')
        print('READY '+json.dumps([api.port,api.token]),flush=True)
        sys.stdin.readline()
        assert not api.request('/projects')
`

const digest=file=>createHash('sha256').update(readFileSync(file)).digest('hex')

function identity(resources) {
  const kit = JSON.parse(readFileSync(join(resources, 'DEPENDENCIES.json')))
  assert.equal(kit.schema, 'rmx-kit-v1')
  const hashes = {}
  const files = new Set([
    'web/editor.js','web/lessons.js','web/runtime.js','web/runtime-worker.js',
    'web/app.js','server.py','reversemaxxing/editor_runs.py',
    ...(worksheets?['web/worksheet.js','web/playground.js']:[]),
    ...(strict?Object.keys(kit.files).filter(file=>file.startsWith('web/')):[]),
    ...['wasi.js','python-3.11.3.wasm','python.fs','lua.wasm','wasmedge_quickjs.wasm',
      'clang.wasm','clang.fs','wasm-ld.wasm'].map(name=>'web/languages/'+name)
  ])
  for(const file of files) {
    assert.ok(!file.split('/').includes('..'))
    hashes[file] = digest(join(resources, file))
    assert.equal(hashes[file],kit.files[file]?.sha256,'Missing or stale packaged resource '+file)
  }
  return {application:kit.application, hashes}
}

async function session(resources, run) {
  const server = spawn('python3', ['-IBu', '-c', fixture, resources],
    {cwd:root, stdio:['pipe','pipe','inherit']})
  const closed = once(server,'close')
  let browser
  try {
    let ready
    for await(const line of createInterface({input:server.stdout})){
      if(line.startsWith('READY ')){ready=JSON.parse(line.slice(6));break}
    }
    assert.ok(ready, 'Could not start the isolated local service')
    const [port,token] = ready
    const base = 'http://127.0.0.1:'+port
    browser = await chromium.launch({headless:true, executablePath:brave, args:[
      '--disable-background-networking','--disable-component-update','--disable-sync',
      '--no-first-run','--no-default-browser-check','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'
    ]})
    const context = await browser.newContext({viewport:{width:900,height:610},
      reducedMotion:'reduce', serviceWorkers:'block'})
    const errors = []
    let workers = 0
    await context.route('**/*', route=>{
      const url = new URL(route.request().url())
      if(url.origin===base || ['data:','blob:'].includes(url.protocol))return route.continue()
      errors.push('Unexpected network request')
      return route.abort()
    })
    const page = await context.newPage()
    const jobs = new Map()
    page.setDefaultTimeout(15000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('response',r=>{if(r.status()>=400)errors.push([r.status(),new URL(r.url()).pathname])})
    page.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,180))})
    page.on('worker',worker=>{
      if(worker.url()!==base+'/runtime-worker.js')errors.push('Unexpected worker')
      workers++
    })
    page.on('websocket',socket=>{
      const url = new URL(socket.url())
      if(url.origin!=='ws://127.0.0.1:'+port)errors.push('Unexpected WebSocket')
      if(url.pathname!=='/api/editor/worker')return
      // Record timings and phases only. Do not log messages or the bootstrap frame.
      socket.on('framereceived',event=>{
        const frame=JSON.parse(event.payload)
        if(frame.type==='start')jobs.set(frame.id,{start:performance.now(),language:frame.language,stdout:'',stderr:''})
        if(frame.type==='cancel' && jobs.has(frame.id)){
          const job=jobs.get(frame.id)
          job.cancel=true
          job.elapsed=Math.round(performance.now()-job.start)
        }
      })
      socket.on('framesent',event=>{
        if(!String(event.payload).includes('"type":'))return
        const frame=JSON.parse(event.payload), job=jobs.get(frame.id)
        if(!job)return
        if(frame.type==='stage')job.phase=frame.phase
        if(frame.type==='done'){
          job.exit=frame.exit_code
          job.elapsed=Math.round(performance.now()-job.start)
        }
        if(frame.channel==='stderr')job.stderr+=frame.text
        if(frame.channel==='stdout'){
          if(!job.stdout){
            job.firstOutputMs=Math.round(performance.now()-job.start)
            job.firstLength=frame.text.length
          }
          job.stdout+=frame.text
        }
      })
    })
    await page.addInitScript(token=>{
      // The lifecycle assertions below exercise the Russian editor labels.
      // A fresh installation otherwise uses English.
      if(location.protocol==='http:')localStorage.setItem('rmx-display-v1',
        JSON.stringify({locale:'ru',navigation:'ru',intro:false}))
      window.__TAURI_INTERNALS__={
        invoke:async command=>command==='connection_info'?{token}:null, transformCallback:()=>1
      }
    },token)
    await page.goto(base)
    await page.waitForFunction(()=>document.documentElement.dataset.wasi==='ready')
    await page.locator('.rm-tools summary').click()
    await page.locator('[data-page=notes]').click()
    await page.locator('.rme-source').waitFor()
    assert.equal(await page.locator(runButton).getAttribute('aria-label'),'Запустить',
      'The isolated editor fixture must start idle in Russian')
    const results = await run(page,jobs)
    const deadline=performance.now()+2000
    while(page.workers().length&&performance.now()<deadline)await delay(25)
    assert.equal(page.workers().length,0,'A disposable worker survived the last run')
    assert.deepEqual(errors,[])
    return {browser:browser.version(),workers,serviceJobs:jobs.size, ...results}
  } finally {
    try { await browser?.close() } finally {
      server.stdin.end()
      const [code] = await closed
      assert.equal(code,0,'Local service did not close normally')
    }
  }
}

const unicodeInput='Чек · 世界 🌿'
const unicode={
  py:'print(input())',
  js:'console.log(readLine());',
  lua:'print(io.read("*l"))',
  c:'#include <stdio.h>\nint main(void){char text[160];if(fgets(text,sizeof text,stdin))printf("%s",text);return 0;}',
  cpp:'#include <iostream>\n#include <string>\nint main(){std::string s;std::getline(std::cin,s);std::cout<<s<<"\\n";return 0;}',
  java:'import java.util.Scanner;\nclass Main { public static void main(String[] args){ System.out.println(new Scanner(System.in).nextLine()); } }',
  rust:'use std::io;\nfn main(){let mut line = String::new(); io::stdin().read_line(&mut line).unwrap(); println!("{}", line.trim());}'
}
const invalid={
  py:'print(1 / 0)', js:'throw new Error("test");', lua:'error("test")',
  c:'int main(void){ return (1 + ); }', cpp:'int main(){ return (1 + ); }',
  java:'class Main { public static void main(String[] args){ System.out.println(1 / 0); } }',
  rust:'fn main(){ println!("{}", 1 / 0); }'
}

// Import the packaged worker owner from the same origin as Studio. The classic
// worker, its virtual filesystems and every WASM runtime stay unmodified.
async function direct(page, language, source, input='') {
  return page.evaluate(async args=>{
    const {runProgram}=await import('/runtime.js')
    const abort = new AbortController(), parts={stdout:'',stderr:''}, phases=[]
    const record=event=>{
      if(event.phase)phases.push(event.phase)
      else parts[event.channel]+=event.text
    }
    const result=await runProgram(args.language,args.source,args.input,abort.signal,record)
    return {...result,parts,phases}
  },{language,source,input})
}

async function checkWorker(page) {
  const {corpus}=await import('./lesson-corpus.mjs')
  const errors={}, examples=[]
  for(const language of Object.keys(unicode)) {
    const good=await direct(page,language,unicode[language],unicodeInput+'\n')
    assert.equal(good.exit_code,0,language+' Unicode')
    assert.equal(good.stdout,unicodeInput+'\n')
    assert.equal(good.stderr,'')
    assert.deepEqual(good.parts,{stdout:good.stdout,stderr:''})
    assert.deepEqual(good.phases,['c','cpp'].includes(language)?['run']:[])
    const bad=await direct(page,language,invalid[language])
    assert.equal(bad.stdout,'')
    assert.ok(bad.stderr.length,language+' must explain the error')
    assert.deepEqual(bad.parts,{stdout:'',stderr:bad.stderr})
    assert.deepEqual(bad.phases,[])
    errors[language]=bad.exit_code
    assert.ok(Number.isInteger(bad.exit_code)&&bad.exit_code!==0,language+' invalid example')
  }
  for(const item of corpus) {
    const result=await direct(page,item.language,item.source,item.input)
    assert.equal(result.exit_code,0,item.id)
    assert.equal(result.stdout,item.output,item.id)
    assert.equal(result.stderr,'',item.id)
    assert.deepEqual(result.parts,{stdout:item.output,stderr:''},item.id)
    examples.push(item.id)
  }
  console.log('Worker Unicode and diagnostics in 7 languages. Lesson corpus:',examples.length)
  return {unicode:Object.keys(unicode),errorExitCodes:errors,examples}
}

// Independent answer key for the fixed inputs. Compare the actual output both
// with this table and with the same grading function used by the editor.
const answers={
  receipt:['380','300','305'], branch:['100','90','130'], types:['25','15','12'],
  calls:['280','210','300'], loop:['6','2','9'], format:['2-07 09:05','12-34 16:45','7-01 00:00']
}

async function checkWorksheets(page,bundle) {
  // Import the exact templates served to the editor. A separate working tree
  // may already contain a newer course than the bundle under test.
  const {lessons,worksheetLanguages}=await page.evaluate(async()=>{
    const {lessons}=await import('/playground.js')
    const {worksheetLanguages}=await import('/worksheet.js')
    return {lessons:lessons.map(({id,cases})=>({id,cases})),worksheetLanguages}
  })
  assert.deepEqual(lessons.map(item=>item.id).sort(),Object.keys(answers).sort())
  assert.deepEqual(worksheetLanguages.map(([id])=>id).sort(),Object.keys(unicode).sort())
  const cases=[]
  for(const lesson of lessons) {
    assert.equal(lesson.cases.length,3)
    for(const [exercise,inputs] of lesson.cases.entries()) {
      for(const [language,,ext] of worksheetLanguages) {
        const name=lesson.id+'-'+(exercise+1)+'.'+ext
        const expected=answers[lesson.id][exercise]
        const record={name,language,inputs,expected}
        const start=performance.now()
        try {
          const file=await page.evaluate(async({lesson,exercise,language})=>{
            const {createWorksheet}=await import('/worksheet.js')
            return createWorksheet({lesson,exercise,inputs:[]},language)
          },{lesson:lesson.id,exercise,language})
          assert.equal(file.name,name)
          assert.equal(file.language,language)
          assert.equal(file.input,inputs.join('\n')+'\n')
          const actual=await direct(page,language,file.source,file.input)
          const {grade,wrong,empty}=await page.evaluate(async({worksheet,input,actual})=>{
            const {checkWorksheet}=await import('/worksheet.js')
            return {
              grade:checkWorksheet(worksheet,input,actual),
              wrong:checkWorksheet(worksheet,input,{...actual,stdout:'?\n'}).state,
              empty:checkWorksheet(worksheet,'',actual).state
            }
          },{worksheet:file.worksheet,input:file.input,actual})
          Object.assign(record,{exit:actual.exit_code,stdout:actual.stdout,stderr:actual.stderr,state:grade.state})
          assert.equal(actual.exit_code,0)
          assert.equal(actual.stderr,'')
          assert.equal(actual.stdout,expected+'\n')
          assert.deepEqual(actual.parts,{stdout:actual.stdout,stderr:''})
          assert.deepEqual(actual.phases,['c','cpp'].includes(language)?['run']:[])
          assert.equal(grade.state,'match')
          assert.equal(grade.expected,expected)
          assert.equal(wrong,'different')
          assert.equal(empty,'input')
        }catch(error) {
          if(page.isClosed())throw error
          record.failure=error.message.slice(0,400)
          console.error(name,record.stderr||record.failure)
        }
        cases.push({...record,elapsedMs:Math.round(performance.now()-start)})
      }
    }
    console.log('Worksheet',lesson.id,cases.length+'/126')
  }
  assert.equal(new Set(cases.map(item=>item.name)).size,126)
  const failures=cases.filter(item=>item.failure).map(item=>item.name)
  const summary={generator:'packaged web/worksheet.js',total:cases.length,passed:cases.length-failures.length,failures}
  if(report)saveReport('worksheets.json',{...bundle,...summary,cases})
  console.log('Packaged worksheets:',summary.passed+'/'+summary.total)
  return summary
}

const PY_BUSY = 'print(12345, flush=True)\nfor i in range(25000000):\n    value = i + 1'
const PY_BACKGROUND = 'print(12345, flush=True)\nfor i in range(4000000):\n    value = i + 1\n'+
  'print("Группа 2 🌿", flush=True)\nfor i in range(25000000):\n    value = i + 1'
const TIMEOUT = 'print(24680, flush=True)\nwhile True:\n    pass'
const runButton = '.rme-editor .rme-run'
const shot = async (page,name)=>{
  if(report)saveReport(name+'.png',await page.screenshot())
}
const waitForRun = page=>page.waitForResponse(response=>
  response.request().method()==='POST' && new URL(response.url()).pathname==='/api/solver/run')
async function clickRun(page) {
  const [response]=await Promise.all([waitForRun(page),page.locator(runButton).click()])
  assert.equal(response.status(),200)
  assert.match(response.headers()['content-type'],/application\/x-ndjson/)
  return response
}

// Studio consumes the NDJSON stream and cancels its reader on 'done'.
// Assert the status reported to the real UI and the corresponding worker frames.
async function finished(page,jobs,response,language,expected,status='ok') {
  const id=response.request().postDataJSON().id
  const result=await page.waitForFunction(()=>{
    const q=sel=>document.querySelector(sel)
    if(!q('.rme-run')||q('.rme-run').title==='Остановить выполнение')return false
    return {
      last:document.documentElement.dataset.lastRun,
      text:q('.rme-stdout')?.textContent.trim()??'',
      label:q('.rme-run').getAttribute('aria-label')
    }
  },null,{polling:50,timeout:45000})
  assert.deepEqual(await result.jsonValue(),{last:language+'-'+status,text:expected,label:'Запустить'})
  await result.dispose()
  const job=jobs.get(id)
  assert.equal(job?.language,language)
  assert.equal(job.stdout.trim(),expected)
  if(status==='ok'){
    assert.equal(job.exit,0)
    if(language==='c'||language==='cpp')assert.equal(job.phase,'run')
    assert.equal(await page.locator('.rme-stderr').count(),0)
  }else if(status==='error'){
    assert.ok(Number.isInteger(job.exit)&&job.exit!==0)
    assert.equal(job.cancel,undefined)
  }else assert.ok(job.cancel)
  return job.elapsed
}

async function checkSamples(page,jobs) {
  const durations={}
  const picker=page.locator('.rme-editor select[aria-label=Язык]')
  const stdin=page.locator('.rme-editor textarea[aria-label="Входные данные"]')
  // Match the Mac window check: tickets.py, all bundled examples, then Python Stop.
  await finished(page,jobs,await clickRun(page),'py','850')
  const order=['js','lua','c','cpp','java','rust','py']
  for(const value of [65,-42]) {
    for(const language of order) {
      await picker.selectOption(language)
      await page.locator('.rme-editor button[aria-label=Пример]').click()
      assert.equal(await picker.inputValue(),language)
      if(value===65)assert.equal((await stdin.inputValue()).trim(),'65')
      else await stdin.fill(value+'\n')
      const expected=String(value+35)
      const elapsed=await finished(page,jobs,await clickRun(page),language,expected)
      durations[language+' '+value]=elapsed
    }
    console.log('Buttons: 7 built-in lessons with input',value,'→',value+35)
  }
  await shot(page,'sample')
  return durations
}

async function beginLongRun(page,jobs,source,marker) {
  await page.locator('.rme-source').fill(source)
  // Observe actual output mutations, independently of animation frame callbacks.
  await page.evaluate(marker=>{
    const output=document.querySelector('.rme-output')
    document.querySelector('.rme-run').addEventListener('click',()=>{
      const start=performance.now()
      const record=window.firstWrite={}
      const observer=new MutationObserver(()=>{
        if(output.querySelector('.rme-stdout')?.textContent.trim()!==marker)return
        record.domMs=Math.round(performance.now()-start)
        record.running=document.querySelector('.rme-run').title==='Остановить выполнение'
        requestAnimationFrame(()=>{record.nextFrameMs=Math.round(performance.now()-start)})
        observer.disconnect()
      })
      observer.observe(output,{childList:true,subtree:true})
    },{once:true,capture:true})
  },marker)
  const response=await clickRun(page)
  const id=response.request().postDataJSON().id
  try {
    await page.waitForFunction(()=>window.firstWrite?.domMs!==undefined,null,{polling:50,timeout:15000})
  } catch(error) {
    const first=jobs.get(id)?.firstOutputMs
    console.error('No visible early output. First socket chunk (ms):',first??'not seen')
    throw error
  }
  const early=await page.evaluate(()=>window.firstWrite)
  assert.ok(early.running,'Output must appear before exit')
  assert.match(await page.locator(runButton).getAttribute('title'),/Остановить/)
  assert.equal(await page.locator(runButton).getAttribute('aria-label'),'Остановить')
  return {response,id}
}

async function stopRun(page,jobs,record,expected='12345') {
  const {response,id}=record
  const [stop]=await Promise.all([
    page.waitForResponse(r=>new URL(r.url()).pathname==='/api/solver/'+id+'/stop'),
    page.locator(runButton).click()
  ])
  // The caller does not consume the Stop body. Brave can leave that stream
  // open, so use its HTTP status, the matching cancel frame and the final UI.
  assert.equal(stop.status(),200)
  const elapsedMs=await finished(page,jobs,response,'py',expected,'stopped')
  assert.match(await page.locator('.rme-stderr').textContent(),/остановлено/)
  const timing=await page.evaluate(()=>window.firstWrite)
  const job=jobs.get(id)
  assert.ok(job?.firstLength>0,'No early WebSocket output')
  assert.equal(job.cancel,true,'Missing worker cancellation')
  return {...timing,firstLength:job.firstLength,firstOutputMs:job.firstOutputMs,elapsedMs}
}

async function checkStops(page,jobs) {
  const timings=[]
  const sizes=full?[[900,610,5],[1240,870,2]]:[[900,610,1]]
  for(const [width,height,repeats] of sizes){
    await page.setViewportSize({width,height})
    for(let n=0;n<repeats;n++) {
      const record=await beginLongRun(page,jobs,PY_BUSY,'12345')
      if(n===0)await shot(page,'running-'+width)
      timings.push({width,height,...await stopRun(page,jobs,record)})
      if(n===0)await shot(page,'stopped-'+width)
    }
    console.log('Python live stdout → explicit Stop:',repeats,'runs at',width+'x'+height)
  }
  await page.setViewportSize({width:900,height:610})
  const first=await beginLongRun(page,jobs,PY_BACKGROUND,'12345')
  await page.locator('.rme-tab[aria-label="sample.js"]').click()
  const background=jobs.get(first.id)
  assert.equal(background.stdout.trim(),'12345','The background write must happen after switching tabs')
  const second=await clickRun(page)
  await finished(page,jobs,second,'js','-7')
  const expected='12345\nГруппа 2 🌿'
  const deadline=performance.now()+12000
  while(background.stdout.trim()!==expected&&performance.now()<deadline)await delay(25)
  assert.equal(background.stdout.trim(),expected)
  assert.equal((await page.locator('.rme-stdout').textContent()).trim(),'-7')
  await page.locator('.rme-tab[aria-label="sample.py"]').click()
  await page.waitForFunction(text=>document.querySelector('.rme-stdout')?.textContent.trim()===text,
    expected,{polling:50,timeout:3000})
  assert.equal(await page.locator(runButton).getAttribute('aria-label'),'Остановить')
  await shot(page,'return-to-running-tab')
  const overlap={...await stopRun(page,jobs,first,expected),backgroundOutput:expected}
  console.log('Two simultaneous jobs: JavaScript finished independently, Python stopped by its own button.')
  return {timings,overlap}
}

// Verify exit status end to end. In particular, stdout that looks like an
// exception is valid, and an uncaught string need not contain the word "Error".
const jsTests=[
  ['exception','throw new Error("test");','',/Error: test/],
  ['plain',"throw 'plain text';",'',/plain text/],
  ['number','throw 7;','',/\b7\b/],
  ['partial',"console.log(100); throw 'plain text';",'100',/plain text/],
  ['syntax','const = 42;','',/SyntaxError/],
  ['reference','console.log(unknownName);','',/ReferenceError/],
  ['silent','const total = 65 + 35; // no output',''],
  ['benign',"console.log('Error: benign');",'Error: benign'],
  ['caught','try {throw new Error("test")} catch(e){console.log(65 + 35)}','100']
]
async function checkJavaScript(page,jobs) {
  await page.locator('.rme-tab[aria-label="sample.js"]').click()
  const outcomes=[]
  for(const [id,source,expected,diagnostic] of jsTests){
    await page.locator('.rme-source').fill(source)
    const response=await clickRun(page)
    const state=diagnostic?'error':'ok'
    const elapsedMs=await finished(page,jobs,response,'js',expected,state)
    const job=jobs.get(response.request().postDataJSON().id)
    assert.equal(job.exit,diagnostic?1:0,id)
    const status=page.locator('.rme-editor .rme-status')
    assert.equal(await status.getAttribute('data-state'),state,id)
    assert.equal(await status.textContent(),'Код '+job.exit,id)
    assert.equal(job.stdout,expected?expected+'\n':'',id)
    assert.doesNotMatch(job.stderr,/rmx[a-f0-9]{32}/i,id)
    if(diagnostic){
      assert.match(job.stderr,diagnostic,id)
      assert.equal(await page.locator('.rme-stderr').textContent(),job.stderr,id)
    }else assert.equal(job.stderr,'',id)
    if(id==='plain'||id==='benign')await shot(page,'quickjs-'+id)
    outcomes.push({id,state,exit:job.exit,stdout:job.stdout,stderr:job.stderr,elapsedMs})
  }
  console.log('QuickJS editor statuses, stdout and diagnostics:',outcomes.length)
  return outcomes
}

async function checkTimeout(page,jobs) {
  // No mocked clocks. The real packaged service must cancel its own bounded test.
  const {response,id}=await beginLongRun(page,jobs,TIMEOUT,'24680')
  const elapsedMs=await finished(page,jobs,response,'py','24680','timeout')
  assert.ok(elapsedMs>=29000 && elapsedMs<45000,'Unexpected timeout duration: '+elapsedMs)
  assert.equal(jobs.get(id)?.cancel,true)
  assert.match(await page.locator('.rme-stderr').textContent(),/30/)
  await shot(page,'timeout')
  await page.locator('.rme-source').fill('print(65 + 35)')
  await finished(page,jobs,await clickRun(page),'py','100')
  console.log('Real timeout and recovery:',elapsedMs+' ms')
  return elapsedMs
}

async function main() {
  const args=process.argv.slice(2).filter(arg=>!['--report','--strict','--full','--worksheets'].includes(arg))
  if(args.length!==1 || args[0].startsWith('--'))throw Error(
    'Usage: node tools/worker-ui.cjs /path/to/ReverseMaxxing.app [--full] [--worksheets] [--report] [--strict]')
  const resources=resolve(args[0],'Contents/Resources')
  const bundle=identity(resources)
  if(report)beginReport(resources)
  const results=await session(resources,async(page,jobs)=>{
    const watchdog=setTimeout(()=>page.close().catch(()=>{}),worksheets?480000:180000)
    try {
      const samples=await checkSamples(page,jobs)
      const stops=await checkStops(page,jobs)
      const worker=await checkWorker(page)
      const timeoutMs=full?await checkTimeout(page,jobs):null
      const quickjs=await checkJavaScript(page,jobs)
      const matrix=worksheets?await checkWorksheets(page,bundle):null
      return {samples,stops,worker,timeoutMs,quickjs,matrix}
    } catch(error) {
      await shot(page,'worker-failure').catch(()=>{})
      throw error
    } finally {clearTimeout(watchdog)}
  })
  assert.deepEqual(identity(resources),bundle,'Package changed during the test')
  if(report)saveReport('results.json',{...bundle,...results})
  console.log('Packaged workers:',results.workers,'· local service jobs:',results.serviceJobs)
  if(worksheets)assert.deepEqual(results.matrix.failures,[])
  const samples=1+Object.keys(results.samples).length // tickets.py plus the 14 example buttons
  const stopJobs=results.stops.timings.length+2 // the two overlapping programs
  assert.equal(results.serviceJobs,samples+stopJobs+(full?2:0)+jsTests.length)
  assert.equal(results.workers,results.serviceJobs+14+results.worker.examples.length+(worksheets?126:0))
  if(report)passedSummary(bundle.application,results.browser,{
    packageFiles:Object.keys(bundle.hashes).length,strict,workers:results.workers,serviceJobs:results.serviceJobs,
    buttonSamples:samples,unicodeLanguages:results.worker.unicode.length,
    errorLanguages:Object.keys(results.worker.errorExitCodes).length,
    corpus:results.worker.examples.length,quickJS:results.quickjs.length,
    explicitStops:results.stops.timings.length+1,concurrentPrograms:2,
    timeoutMs:results.timeoutMs,worksheets:results.matrix?.passed??null
  })
}

main().catch(error=>{console.error(error);process.exitCode=1})
