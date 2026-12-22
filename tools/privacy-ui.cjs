// SPDX-License-Identifier: MIT
// node tools/privacy-ui.cjs /path/to/ReverseMaxxing.app [--report]
// --report writes to RMX_UI_REPORT_DIR (new or empty) or build/v2/ai/browser.
// An occupied default gets a unique run subdirectory.
// A clean local service and browser, followed by a true process restart.
// Use a trusted Preview bundle or its staged Contents/Resources directory.
// There is no switch to enable a live provider in this test.
const assert=require('node:assert/strict')
const {spawn}=require('node:child_process')
const {createHash}=require('node:crypto')
const {once}=require('node:events')
const {existsSync,lstatSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,realpathSync,rmSync,writeFileSync}=require('node:fs')
const {tmpdir}=require('node:os')
const {join,relative,resolve,sep}=require('node:path')
const {createInterface}=require('node:readline')
const {setTimeout:delay}=require('node:timers/promises')
const {chromium}=require(require.resolve('playwright-core',{paths:[join(__dirname,'browser')]}))

const browserPath=process.env.RMX_BROWSER||'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser'
const report=process.argv.includes('--report')
const defaultOutput=resolve(__dirname,'../build/v2/ai/browser')
const suite='privacy'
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
const cases=[],regressions=[]
function passed(label){
  cases.push(label)
  console.log('PASS',label)
}

// The fixture never imports files into the user's library. Both synthetic
// projects deliberately use identical addresses but different code and labels.
// Keep the real SQLite store, authorization, HTTP API, history, evidence,
// policy revision checks and cancellation paths. Substitute only the model,
// the CLI availability check and the two precomputed synthetic cards.
const fixture=String.raw`
import asyncio, json, os, secrets, sys
from pathlib import Path
resources=Path(sys.argv[1])
sys.path.insert(0,str(resources))

def emit(kind,**fields):
    print("EVENT "+json.dumps(dict(type=kind,**fields),ensure_ascii=True),flush=True)

def forbidden(operation):
    def reject(*a,**kw):
        emit("forbidden",operation=operation)
        raise AssertionError("Not permitted in the isolated fixture: "+operation)
    return reject

def audit(event,args):
    if event in {"socket.connect","socket.getaddrinfo","socket.gethostbyname",
                 "subprocess.Popen","os.system","os.exec","os.posix_spawn"}:
        forbidden(event)()

sys.addaudithook(audit)
import server
os.environ["RMX_TOKEN"]=secrets.token_hex(32)
library=server.configure(Path.cwd()/"test-library")
from reversemaxxing import app, copilot, mac_ai, program
assert app.store.root==library.resolve()
app.pool.session=forbidden("analysis engine")
copilot.vault=forbidden("keychain")
copilot.ask=forbidden("provider")
mac_ai.gpt_answer=forbidden("gpt")
mac_ai.local_answer=forbidden("ollama")
def installed(name):
    if mac_ai.local_only(app.store):
        forbidden("CLI lookup while locked")()
    return "/not-executable/fixture-only" if name=="codex" else None
mac_ai.executable=installed

# Coordinates are recorded on the exact synthetic Source row.
def card(label,bonus):
    line="    return count + "+str(bonus)+";"
    text="int "+label+"(int count)\n{\n"+line+"\n}\n"
    def token(word,address):
        start=line.index(word)+1
        return dict(line=3,text=word,column=start,end_column=start+len(word),address=address)
    return dict(address="0x1000",name=label,size=10,pseudocode=text,
        parameters=[dict(name="count",type="int",symbol_id="PRIVATE_PARAM")],
        instructions=[
          dict(address="0x1000",text="MOV EAX,EDI",mnemonic="MOV",bytes="89 f8"),
          dict(address="0x1004",text="ADD EAX,"+hex(bonus),mnemonic="ADD",bytes="83 c0 "+format(bonus,"02x"),
               pcode=[dict(text="PRIVATE_PCODE")]),
          dict(address="0x1007",text="RET",mnemonic="RET",bytes="c3")],
        line_map=[token("return","0x1007"),token("+","0x1004")],
        calls=[],imports=[],operations=[],xrefs=[],legacy_xrefs=[dict(name="PRIVATE_XREF")])

def seed(name,label,bonus):
    saved=next((p for p in app.store.projects() if p["name"]==name),None)
    if saved:
        item=app.store.binaries(saved["id"])[0]
    else:
        pid=app.store.create_project(name)["id"]
        item=app.store.import_binary(pid,label,("synthetic exercise "+label).encode())
        bid,digest=item["id"],item["sha256"]
        function=card(label,bonus)
        main=dict(address="0x2000",name="main",size=12,calls=["0x1000"],imports=[],
                  pseudocode="int main() {\n    return "+label+"(65);\n}\n",
                  instructions=[],operations=[])
        nodes=[]
        for fn in (function,main):
            addr=fn["address"]
            app.store.cache(digest,"function:"+app.FUNCTION_SCHEMA_VERSION+":"+addr,fn)
            app.store.cache(digest,program.SRC_KEY+addr,dict(address=addr,code=fn["pseudocode"]))
            nodes.append({k:fn[k] for k in ("address","name","size","calls","imports")})
        app.store.cache(digest,"functions",dict(imagebase="0x0",functions=nodes))
        app.store.cache(digest,program.MAP_KEY,dict(nodes=nodes,entrypoint="0x2000",
                        format="ELF",arch="x86_64",links=1,warning=0,imports=[]))
        app.store.update_binary(bid,"ready",dict(format="ELF",architecture="x86_64",analysis_engine=app.health()["engine"],
             bits=64,endianness="little",imagebase="0x0",entrypoint="0x2000",
             imports=[],exports=[],sections=[]))
    return dict(name=name,label=label,bid=item["id"],bonus=bonus)

first=seed("Касса музея","ticket_fare",35)
second=seed("Посетители","visitor_count",2)
assert len(app.store.projects())==2
emit("projects",first=first,second=second)
gates={}
async def model(model,instructions,prompt,schema=None):
    mac_ai.check_request("codex")
    data=json.loads(prompt)
    question=data["question"]
    emit("start",question=question,data=data)
    if question.startswith("wait "):
        event=gates[question]=asyncio.Event()
        try:
            await asyncio.wait_for(event.wait(),30)
        except asyncio.CancelledError:
            emit("cancelled",question=question,policy=mac_ai.privacy(app.store))
            raise
        finally:
            gates.pop(question,None)
    mac_ai.check_request("codex")
    emit("complete",question=question)
    if "function" in data:
        name=data["function"]["name"]
        return (name+" · "+question+" · Прибавляет 35 [L3] 0x1004\n"
                "Вычитает 35 [L3]\nНет ссылки <b>пример</b>\nНет совпадения [L99] 0xdead")
    title="MODEL_OVERVIEW" if data["mode"]=="overview" else question
    return json.dumps(dict(
        answer="Ответ "+title+" · 0x1000 [0x1000#L3] · 0x2000 · 0xdead [0x1000#L99] [0x1000#Lx] [0x2000#L1]",
        sources=["0x1000","0xdead","0x1000","malformed"],
        memory="MODEL_NOTE "+question))
mac_ai.codex_answer=model

# File descriptor 3 only synchronizes our test double with the driver. No
# extra HTTP endpoints and no changes to the packaged service or client.
def control():
    raw=os.read(3,256)
    if not raw:
        asyncio.get_running_loop().remove_reader(3)
        return
    key=raw.decode().strip()
    if key in ("stale","restore"):
        fn=card(first["label"],first["bonus"])
        if key=="stale":
            fn["pseudocode"]=fn["pseudocode"].replace("+ 35","+ 36")
        app.store.cache(app.store.digest(first["bid"]),"function:"+app.FUNCTION_SCHEMA_VERSION+":0x1000",fn)
    else:
        gates[key].set()
    emit("ack",key=key)

async def run():
    asyncio.get_running_loop().add_reader(3,control)
    await server.serve()
    assert not gates
asyncio.run(run())
`

async function until(label,read){
  const end=Date.now()+12000
  do {
    const value=await read()
    if(value)return value
    await delay(45)
  }while(Date.now()<end)
  throw Error('Timed out: '+label)
}

function resourcesOf(path){
  const directory=resolve(path)
  const candidates=[join(directory,'Contents/Resources'),directory]
  const resources=candidates.find(root=>existsSync(join(root,'server.py'))&&existsSync(join(root,'web/guide.js')))
  assert.ok(resources,'Pass a Preview .app or staged Contents/Resources including web and Python')
  return resources
}

function identity(resources){
  const inventory=join(resources,'DEPENDENCIES.json')
  const kit=existsSync(inventory)?JSON.parse(readFileSync(inventory)):null
  const hashes={}
  for(const file of ['server.py','reversemaxxing/app.py','reversemaxxing/program.py','reversemaxxing/mac_ai.py',
    'reversemaxxing/copilot.py','web/app.js','web/guide.js','web/studio.js']){
    const hash=createHash('sha256').update(readFileSync(join(resources,file))).digest('hex')
    if(kit)assert.equal(hash,kit.files[file]?.sha256,'Stale package: '+file)
    hashes[file]=hash
  }
  return {build:kit?.application||'staged',hashes}
}

async function session(resources,home,test){
  const env={HOME:home,RMX_USER_HOME:home,TMPDIR:home,PATH:'/usr/bin:/bin',LANG:'en_US.UTF-8'}
  const server=spawn(join(resources,'python/bin/python3.12'),['-IBSu','-c',fixture,resources],
    {cwd:home,env,stdio:['pipe','pipe','inherit','pipe']})
  const closed=once(server,'close')
  const events=[],http=[],errors=[]
  let connection,browser,page
  createInterface({input:server.stdout}).on('line',line=>{
    if(line.startsWith('EVENT '))events.push(JSON.parse(line.slice(6)))
    else if(/^\d+ [a-f0-9]{64}$/.test(line))connection=line.split(' ')
  })
  function guard(){
    assert.deepEqual(events.filter(e=>e.type==='forbidden'),[])
    assert.deepEqual(errors,[])
  }
  const event=(kind,question)=>until(kind+' '+question,()=>{
    guard()
    return events.find(e=>e.type===kind&&(e.question===question||e.key===question))
  })
  async function command(key){
    const previous=events.length
    assert.ok(!/[\n\r]/.test(key))
    server.stdio[3].write(key+'\n')
    await until('ack '+key,()=>events.slice(previous).find(e=>e.type==='ack'&&e.key===key))
  }
  try{
    const [port,token]=await until('temporary service',()=>{
      if(server.exitCode!==null)throw Error('Temporary service exited before startup')
      return connection
    })
    const base='http://127.0.0.1:'+port
    const {first,second}=events.find(e=>e.type==='projects')
    browser=await chromium.launch({headless:true,executablePath:browserPath,env,args:[
      '--disable-background-networking','--disable-component-update','--disable-sync',
      '--no-first-run','--no-default-browser-check','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'
    ]})
    const context=await browser.newContext({viewport:{width:1240,height:870},
      reducedMotion:'reduce',serviceWorkers:'block'})
    await context.route('**/*',route=>{
      const u=new URL(route.request().url())
      if(u.origin===base||['data:','blob:'].includes(u.protocol))return route.continue()
      errors.push('Unexpected external HTTP request')
      return route.abort()
    })
    // Let the two actual local WebSockets through without proxying them.
    await context.routeWebSocket(url=>url.origin!=='ws://127.0.0.1:'+port,ws=>{
      errors.push('Unexpected external socket')
      ws.close()
    })
    page=await context.newPage()
    page.setDefaultTimeout(11000)
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',msg=>{
      if(msg.type()==='error'&&!msg.text().includes('422 (Unprocessable'))errors.push(msg.text().slice(0,170))
    })
    page.on('response',response=>{
      const url=new URL(response.url()).pathname
      const req=response.request()
      if(req.method()==='POST'&&(url==='/api/copilot/chat'||/^\/api\/copilot\/program\/[^/]+$/.test(url))){
        const body=req.postDataJSON()
        http.push({body,status:response.status()})
        if(response.status()===422&&body.message==='wait function lock')return
      }
      if(response.status()>=400)errors.push([url,response.status()])
    })
    await page.addInitScript(token=>{
      if(location.protocol==='http:')localStorage.setItem('rmx-display-v1',JSON.stringify({locale:'ru',navigation:'ru',intro:false}))
      window.__TAURI_INTERNALS__={invoke:async name=>name==='connection_info'?{token}:null,transformCallback:()=>1}
    },token)
    const get=async path=>{
      const response=await context.request.get(base+'/api/copilot/'+path,
        {headers:{Authorization:'Bearer '+token},maxRedirects:0})
      assert.equal(response.status(),200,path)
      return response.json()
    }
    await page.goto(base)
    await page.getByTitle(first.name,{exact:true}).waitFor()
    await page.locator('footer [data-policy=offline]').waitFor()
    await test({page,first,second,event,events,http,command,get})
    guard()
    return {browser:browser.version(),requests:http.length,
      mockCalls:events.filter(e=>e.type==='start').length,
      cancelled:events.filter(e=>e.type==='cancelled').length,
      blockedAttempts:events.filter(e=>e.type==='forbidden').length}
  }catch(error){
    if(report&&page)await page.screenshot().then(image=>saveReport('failure.png',image)).catch(()=>{})
    if(errors.length)console.error(errors)
    throw error
  }finally{
    await browser?.close()
    server.stdin.end()
    server.stdio[3].end()
    const [code]=await closed
    assert.equal(code,0,'Unexpected fixture exit')
    guard()
  }
}

function controls({page,get,event,http}){
  const control=key=>page.locator('[data-copilot="'+key+'"]')
  const wait=selector=>page.locator(selector).first().waitFor()
  const shot=async name=>{
    if(report)saveReport(name+'.png',await page.screenshot())
  }
  const current=page.locator('.vg-current-answer')
  const policy=async(local,revision)=>{
    await wait('[data-copilot=privacy][data-local-only='+local+']')
    await wait('footer [data-policy='+(local?'offline':'allowed')+']')
    assert.deepEqual(await get('privacy'),{local_only:local,revision})
    if(local)assert.equal((await get('config')).provider,'offline')
  }
  const history=async file=>(await get('program/'+file.bid+'/history')).turns
  const assistant=async file=>{
    await page.locator('.rms-ask:not(:disabled)').first().click()
    await page.locator('.vg-function-chat h2').filter({hasText:file.label}).waitFor()
  }
  const open=async file=>{
    await page.locator('[data-page=home]').click()
    await page.getByTitle(file.name,{exact:true}).click()
    await page.locator('.rms-function').filter({hasText:file.label}).click()
    await assistant(file)
  }
  const single=()=>page.getByRole('button',{name:'Одна функция · Provider',exact:true}).click()
  const program=async()=>{
    await control('program-tab').click()
    await wait('[data-copilot=program-mode]:not(:disabled)')
  }
  const checkLockedProgram=async()=>{
    await wait('[data-copilot=program-overview]:not(:disabled)')
    assert.equal(await control('program-mode').inputValue(),'offline')
    assert.equal(await control('program-mode').locator('option[value=codex]').isDisabled(),true)
    assert.equal(await control('program-history').count(),0)
  }
  const checkLockedFunction=async saved=>{
    await wait('[data-copilot=offline-ask]:not(:disabled)')
    assert.equal(await control('model-ask').count(),0)
    await control('provider').click()
    await control('offline-info').waitFor()
    assert.equal(await control('select').inputValue(),'offline')
    assert.equal(await control('select').locator('option:not(:disabled)').count(),1)
    assert.equal(await page.locator('input[type=password]').count(),0)
    if(saved){
      await control('saved-provider').waitFor()
      assert.match(await control('saved-provider').innerText(),/Codex CLI/)
    }
    await control('save').click()
    await control('select').waitFor({state:'hidden'})
    await wait('[data-copilot=offline-ask]:not(:disabled)')
  }
  const unlock=async revision=>{
    await control('privacy-toggle').click()
    await control('privacy-confirm').click()
    await policy(false,revision)
  }
  const enableProgram=async()=>{
    await control('program-mode').selectOption('codex')
    await control('program-history').waitFor()
    assert.equal(await control('program-history').isChecked(),false)
  }
  const modelCall=async(question,revision,kind,history=false)=>{
    await control('review').waitFor()
    await control('review-raw').click()
    const shown=JSON.parse(await control('review-prompt').textContent())
    assert.equal(shown.question,question)
    assert.match(await control('review-destination').innerText(),/Codex CLI/)
    assert.ok(!await control('review').evaluate(d=>d.scrollWidth>d.clientWidth+1))
    await control('review-send').click()
    const {data}=await event('start',question)
    assert.deepEqual(data,shown)
    assert.equal(data.question,question)
    assert.doesNotMatch(JSON.stringify(data),/PRIVATE_|LOCAL DRAFT|Локальная справка · без ИИ/)
    if(kind==='function'){
      assert.deepEqual(Object.keys(data).sort(),['function','question'])
      assert.equal(data.function.address,'0x1000')
      if(question==='line example')assert.equal(data.function.instructions[1].bytes,undefined)
      else assert.equal(data.function.instructions,undefined)
      assert.equal(data.function.parameters,undefined)
    }else{
      assert.ok(data.excerpts.length)
      if(!history){
        assert.deepEqual(data.conversation,{})
        assert.equal(data.prior_file_overview,'')
      }
    }
    // Program POSTs return before model completion. Function calls return
    // afterwards. Look up the browser-side request separately when cancelled.
    if(!question.startsWith('wait ')){
      const item=await until('HTTP '+question,()=>http.find(row=>row.body.message===question))
      assert.equal(item.status,200)
      assert.equal(item.body.privacy_revision,revision)
      assert.equal(item.body.consent,true)
      if(kind==='program')assert.equal(item.body.include_history,history)
    }
    return data
  }
  const askProgram=async(question,revision,history=false)=>{
    await control('program-input').fill(question)
    await control('program-ask').click()
    const data=await modelCall(question,revision,'program',history)
    if(!question.startsWith('wait ')){
      await page.locator('.vg-message.assistant').filter({hasText:'Ответ '+question}).waitFor()
      assert.equal(await control('program-history').isChecked(),false)
    }
    return data
  }
  const askFunction=async(question,revision)=>{
    await page.locator('.vg-function-chat textarea').fill(question)
    await control('model-ask').click()
    const data=await modelCall(question,revision,'function')
    if(!question.startsWith('wait '))await control('answer').filter({hasText:question}).waitFor()
    return data
  }
  const layout=async()=>{
    const bad=await page.locator('.vg-column,.vg-function-chat,.vg-policy,.vg-proof,.app-shell')
      .evaluateAll(nodes=>nodes.filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+2).map(n=>n.className))
    assert.deepEqual(bad,[])
  }
  return {control,wait,current,policy,history,shot,layout,assistant,open,single,program,
    checkLockedProgram,checkLockedFunction,unlock,enableProgram,askProgram,askFunction}
}

// A valid, separately cited address must not turn a nonexistent line at the
// same address into a clickable link. Inspect text ranges, independent of
// whether React renders the address as a link or a button.
async function clickableMarker(turn,marker){
  return turn.locator('.vg-body').evaluate((body,marker)=>{
    const start=body.textContent.indexOf(marker)
    if(start<0)return false
    return Array.from(body.querySelectorAll('a,button,[role=link]')).some(node=>{
      const before=document.createRange()
      before.selectNodeContents(body)
      before.setEndBefore(node)
      const offset=before.toString().length
      return offset<start+marker.length&&offset+node.textContent.length>start
    })
  },marker)
}

async function initial(s){
  const {page,first:a,second:b,events,event,http,command,get}=s
  const {control:c,wait,current,policy,history,shot,layout,assistant,open,single,program,
    checkLockedProgram,checkLockedFunction,unlock,enableProgram,askProgram,askFunction}=controls(s)
  await page.locator('.vg-open').first().click()
  assert.equal(await page.locator('[data-mode=overview]').count(),0)
  await page.locator('.vg-cancel').click()
  await open(a)
  await policy(true,0)
  await checkLockedFunction(false)
  const localSummary=c('local-review').locator('summary')
  await localSummary.click()
  const classic=JSON.parse(await c('local-data').textContent())
  assert.equal(classic.instructions[1].bytes,'83 c0 23')
  assert.equal(classic.instructions[1].pcode[0].text,'PRIVATE_PCODE')
  assert.equal(classic.xrefs[0].name,'PRIVATE_XREF')
  await localSummary.click()
  await c('offline-ask').click()
  await c('offline-answer').waitFor()
  assert.match(await c('offline-answer').innerText(),/Строка 3.+35/)
  const source=current.locator('[data-copilot=evidence-source]')
  const verifyAll=async(section,count)=>{
    await section.locator('[data-copilot=check-all]').click()
    await section.locator('[data-copilot=check-status]').filter({hasText:count}).waitFor()
    assert.equal(await section.locator('[data-matched=true]').count(),Number(count.split(' ')[0]))
  }
  await verifyAll(current,'3 / 3')
  await source.scrollIntoViewIfNeeded()
  await layout()
  await shot('local-function')
  await current.locator('[data-copilot=evidence-asm]').click()
  await wait('.rms-highlight')
  assert.match(await page.locator('.rms-highlight').first().innerText(),/0x1004\s+ADD\s+EAX,0x23/)
  await shot('asm')
  await assistant(a)
  await program()
  await checkLockedProgram()
  await c('program-overview').click()
  await wait('[data-copilot=program-answer] .vg-chip')
  const overview=c('program-answer').first()
  await overview.locator('.vg-proof summary').click()
  await overview.locator('[data-copilot=evidence-edge]').first().scrollIntoViewIfNeeded()
  await layout()
  await shot('local-program')
  await c('program-full').click()
  await c('program-answer').nth(1).waitFor()
  await c('program-input').fill(a.label)
  await c('program-ask').click()
  await c('program-answer').nth(2).waitFor()
  const local=await history(a)
  assert.equal(local.length,8)
  assert.ok(local.every(turn=>turn.kind.startsWith('offline_')))
  await open(b)
  await policy(true,0)
  await checkLockedFunction(false)
  assert.deepEqual(await history(b),[])
  await program()
  await checkLockedProgram()
  await open(a)
  await policy(true,0)
  assert.equal(events.filter(e=>e.type==='start').length,0)
  passed('Local-only across intake, function, program and project changes. Verified ASM opens in Studio.')

  await program()
  await checkLockedProgram()
  await c('program-input').fill('LOCAL DRAFT')
  await c('privacy-toggle').click()
  await c('privacy-cancel').click()
  await policy(true,0)
  await unlock(1)
  assert.equal(await c('program-mode').inputValue(),'offline')
  await enableProgram()
  assert.equal(await c('program-input').inputValue(),'')
  await page.getByRole('button',{name:'Обзор в Codex',exact:true}).click()
  await c('review').waitFor()
  assert.equal(events.filter(e=>e.type==='start').length,0)
  await shot('program-review')
  await c('review-send').click()
  await wait('.vg-report')
  const overviewRequest=events.find(e=>e.type==='start'&&e.data.mode==='overview')
  assert.deepEqual(overviewRequest.data.conversation,{})
  assert.equal(overviewRequest.data.prior_file_overview,'')
  assert.match((await get('program/'+a.bid)).overview,/MODEL_OVERVIEW/)
  const firstData=await askProgram('first program',1)
  assert.ok(firstData.excerpts.some(row=>row.name===a.label))
  const turn=page.locator('.vg-message.assistant').filter({hasText:'Ответ first program'})
  const stored=(await history(a)).at(-1)
  assert.deepEqual(stored.refs,['0x1000'])
  assert.deepEqual(stored.coverage.evidence.items.map(i=>i.kind),['excerpt','source'])
  assert.equal(stored.coverage.evidence.items[1].line,3)
  assert.equal(await turn.locator('.vg-chip').count(),1)
  assert.ok(await turn.locator('.vg-address').count())
  assert.equal(await turn.locator('.vg-address').filter({hasText:/0xdead|0x2000/}).count(),0)
  for(const invalid of ['[0x1000#L99]','[0x1000#Lx]','[0x2000#L1]']){
    if(await clickableMarker(turn,invalid))regressions.push('Invalid Source marker '+invalid+' is clickable')
  }
  await turn.locator('.vg-proof summary').click()
  await verifyAll(turn,'2 / 2')
  assert.equal(await turn.locator('[data-copilot=evidence-source]').count(),1)
  assert.match(await turn.locator('.vg-proof-warn').innerText(),/0xdead/)
  assert.match(await turn.locator('.vg-proof-warn').innerText(),/L99/)
  await shot('program-links')
  await turn.locator('.vg-proof-warn').scrollIntoViewIfNeeded()
  await shot('program-proof')
  await c('program-history').check()
  const optedIn=await askProgram('history once',1,true)
  const memory=optedIn.conversation
  assert.match(optedIn.prior_file_overview,/MODEL_OVERVIEW/)
  assert.deepEqual(memory.recent.map(([role])=>role),['user','assistant','user','assistant'])
  assert.equal(memory.recent[2][1],'first program')
  assert.equal(memory.previous_note,'MODEL_NOTE first program')
  await askProgram('clean again',1)
  await c('program-mode').selectOption('offline')
  assert.equal(await c('program-input').inputValue(),'LOCAL DRAFT')
  passed('Explicit opt-in. History and summaries are off by default, opt-in once, then absent.')

  const inline=turn.locator('.vg-body button').filter({hasText:/^\[0x1000#L3\]$/})
  if(await inline.count()===1){
    assert.ok(await clickableMarker(turn,'[0x1000#L3]'))
    await command('stale')
    await inline.click()
    await turn.getByRole('alert').waitFor()
    assert.match(await turn.getByRole('alert').innerText(),/не совпадает/)
    assert.equal(await page.locator('.rms-highlight').count(),0)
    await shot('program-stale')
    await command('restore')
    await inline.click()
  }else{
    regressions.push('Expected one complete [0x1000#L3] button in the program text')
    const proof=turn.locator('.vg-proof')
    if(!await proof.evaluate(e=>e.open))await proof.locator('summary').click()
    await proof.locator('[data-copilot=evidence-source]').click()
  }
  await wait('.rms-highlight')
  assert.match(await page.locator('.rms-highlight').first().innerText(),/return count \+ 35;/)
  await shot('program-source')
  if(!regressions.length)passed('Only verified markers are clickable. The entire [0x1000#L3] button rechecks the source before opening.')
  await assistant(a)
  await c('provider').click()
  await c('select').selectOption('codex')
  await c('save').click()
  await wait('[data-copilot=model-ask]:not(:disabled)')
  const before=events.filter(e=>e.type==='start').length
  await page.locator('.vg-function-chat textarea').fill('check before sharing')
  await c('model-ask').click()
  await c('review').waitFor()
  const minimized=JSON.parse(await c('review-prompt').textContent())
  assert.deepEqual(Object.keys(minimized.function).sort(),['address','name','pseudocode'])
  assert.ok(await c('review-cancel').evaluate(button=>button===document.activeElement))
  await shot('function-review')
  await page.keyboard.press('Escape')
  await c('review').waitFor({state:'hidden'})
  assert.equal(await page.locator('.vg-function-chat textarea').inputValue(),'check before sharing')
  assert.equal(events.filter(e=>e.type==='start').length,before)
  await c('include-listing').check()
  if(await c('include-notes').count())await c('include-notes').check()
  const data=await askFunction('line example',1)
  assert.equal(data.function.name,a.label)
  const visible=await get('context/'+a.bid+'/0x1000')
  if(!visible.annotation)delete visible.annotation
  assert.deepEqual(data.function,visible)
  assert.equal(await c('include-listing').isChecked(),false)
  passed('Each preview matches the exact function or program request. Escape kept the draft without dispatch. Optional fields reset.')
  passed('Function context equals the preview. The local-only bytes, P-code and expanded references stay out.')
  assert.equal(await c('answer').locator('b').count(),0)
  assert.equal(await source.count(),1)
  assert.equal(await current.locator('[data-copilot=evidence-asm]').count(),1)
  assert.match(await current.locator('.vg-proof-warn').innerText(),/L99/)
  assert.match(await current.locator('.vg-proof-warn').innerText(),/0xdead/)
  const claims=c('claim')
  assert.equal(await claims.count(),4)
  assert.equal(await claims.filter({hasText:'Гипотеза'}).count(),4)
  assert.equal(await c('claim-edit').count(),2)
  assert.equal(await c('claim-source').count(),3)
  assert.equal(await claims.nth(2).locator('button').count(),0)
  assert.equal(await claims.nth(3).locator('button').count(),0)
  await c('claim-edit').nth(1).click()
  await c('claim-cancel').click()
  const note=async()=>((await get('context/'+a.bid+'/0x1000')).annotation||null)
  assert.equal(await note(),null)
  await c('claim-edit').first().click()
  await c('claim-draft').fill('Проверить прибавление 35 · 🧾')
  await layout()
  await shot('claim-edit')
  assert.equal(await note(),null)
  await c('claim-source').first().click()
  await wait('.rms-highlight')
  assert.match(await page.locator('.rms-highlight').first().innerText(),/return count \+ 35;/)
  await assistant(a)
  await c('claim-draft').waitFor()
  assert.equal(await c('claim-draft').inputValue(),'Проверить прибавление 35 · 🧾')
  const start=performance.now()
  await c('claim-save').click()
  await c('claim-undo').waitFor()
  const elapsed=Math.round(performance.now()-start)
  const savedNote=await note()
  assert.match(savedNote.comment,/Гипотеза модели · codex · auto · Source · L3 · ASM · 0x1004/)
  assert.match(savedNote.comment,/Проверить прибавление 35 · 🧾/)
  assert.doesNotMatch(savedNote.comment,/Вычитает|0xdead/)
  await c('claim-undo').click()
  await c('claim-undo').waitFor({state:'hidden'})
  assert.equal(await note(),null)
  passed('Cited mock claims only. Edit, cancel, return from a checked line, append and exact undo.')
  console.log('Mock claim save click to visible undo, including checked local write (ms)',elapsed)
  await command('stale')
  await verifyAll(current,'1 / 2')
  assert.equal(await source.getAttribute('data-matched'),'false')
  await source.click()
  await current.getByRole('alert').waitFor()
  assert.match(await current.getByRole('alert').innerText(),/не совпадает/)
  assert.equal(await page.locator('.rms-highlight').count(),0)
  await shot('stale-link')
  await command('restore')
  await verifyAll(current,'2 / 2')
  await source.click()
  await wait('.rms-highlight')
  assert.match(await page.locator('.rms-highlight').first().innerText(),/return count \+ 35;/)
  await shot('source')
  passed('Function links exclude absent addresses and line numbers. A stale line is refused, exact Source opens.')

  // The second file has the same addresses. Deliberately return the first
  // response late to catch a UI keyed by address alone.
  await assistant(a)
  await askFunction('wait old function',1)
  await open(b)
  await policy(false,1)
  await c('model-ask').waitFor()
  await command('wait old function')
  await until('original file response',()=>http.find(item=>item.body.message==='wait old function'&&item.status===200))
  assert.ok((await history(a)).at(-1).content.includes('wait old function'))
  assert.deepEqual(await history(b),[])
  assert.equal(await c('answer').count(),0)
  assert.doesNotMatch(await page.locator('.vg-function-chat').innerText(),/ticket_fare|wait old function/)
  await open(a)
  await program()
  await enableProgram()
  await askProgram('wait old program',1)
  await open(b)
  await program()
  await command('wait old program')
  await until('program answer saved',async()=>(await history(a)).at(-1).content.includes('wait old program'))
  assert.equal(await c('program-mode').inputValue(),'offline')
  assert.deepEqual(await history(b),[])
  assert.doesNotMatch(await page.locator('.vg-column').innerText(),/ticket_fare|wait old program/)
  passed('Both delayed responses remain with the original project after switching to another file at the same address.')

  await single()
  const second=await askFunction('wait function lock',1)
  assert.equal(second.function.name,b.label)
  await program()
  await enableProgram()
  const pending=await askProgram('wait program lock',1)
  assert.ok(pending.excerpts.some(row=>row.name===b.label))
  assert.doesNotMatch(JSON.stringify(pending),/ticket_fare|wait old|line example/)
  await c('privacy-toggle').click()
  await policy(true,2)
  await checkLockedProgram()
  for(const name of ['wait function lock','wait program lock']){
    assert.deepEqual((await event('cancelled',name)).policy,{local_only:true,revision:2})
    assert.ok(!events.some(e=>e.type==='complete'&&e.question===name))
  }
  await until('cancelled function',()=>http.find(item=>item.body.message==='wait function lock'&&item.status===422))
  assert.deepEqual(await history(b),[])
  assert.equal((await get('program/'+b.bid)).busy,false)
  await shot('locked-during-answer')
  await single()
  await checkLockedFunction(true)
  await open(a)
  await policy(true,2)
  await checkLockedFunction(true)
  assert.equal((await history(a)).length,22)
  passed('Relocking cancels both in-flight calls without persisting them. Original history and provider are retained.')
}

async function reopen(s){
  const {page,first:a,second:b,events,get}=s
  const {control:c,wait,policy,history,shot,layout,open,program,
    checkLockedProgram,checkLockedFunction,unlock,enableProgram,askProgram}=controls(s)
  await page.setViewportSize({width:984,height:681})
  await open(b)
  await policy(true,2)
  await checkLockedFunction(true)
  await program()
  await checkLockedProgram()
  assert.deepEqual(await history(b),[])
  await open(a)
  await policy(true,2)
  await checkLockedFunction(true)
  await program()
  await checkLockedProgram()
  assert.equal((await history(a)).length,22)
  assert.equal((await get('privacy?selection=true')).saved_provider,'codex')
  assert.equal(events.filter(e=>e.type==='start').length,0)
  await layout()
  await shot('reopened')
  passed('Fresh service and browser profile. Both projects still locked with the original history in only one file.')
  await unlock(3)
  assert.equal((await get('config')).provider,'codex')
  await enableProgram()
  const clean=await askProgram('after restart',3)
  assert.doesNotMatch(JSON.stringify(clean),/first program|history once|wait old|line example|MODEL_NOTE/)
  await c('privacy-toggle').click()
  await policy(true,4)
  await wait('[data-copilot=program-overview]:not(:disabled)')
  assert.equal((await history(a)).length,24)
  assert.deepEqual(await history(b),[])
  passed('Renewed consent restores the selection without sending earlier messages or summaries.')
}

async function main(){
  const args=process.argv.slice(2).filter(arg=>arg!=='--report')
  if(args.length!==1||args[0].startsWith('--'))throw Error('Usage: node tools/privacy-ui.cjs /path/to/ReverseMaxxing.app [--report]')
  const resources=resourcesOf(args[0])
  const bundle=identity(resources)
  if(report)beginReport(resources)
  const home=mkdtempSync(join(tmpdir(),'rmx-privacy-'))
  try{
    const first=await session(resources,home,initial)
    const second=await session(resources,home,reopen)
    assert.deepEqual(identity(resources),bundle,'The package changed during the test')
    assert.equal(first.mockCalls,9)
    assert.equal(first.cancelled,2)
    assert.equal(second.mockCalls,1)
    if(report)saveReport('results.json',{...bundle,cases,first,second,regressions})
    assert.deepEqual(regressions,[])
    if(report)passedSummary(bundle.build,first.browser,{
      scenarios:cases.length,serviceRestarts:1,projects:2,requests:first.requests+second.requests,
      mockCalls:first.mockCalls+second.mockCalls,cancelled:first.cancelled+second.cancelled,
      prohibitedAttempts:first.blockedAttempts+second.blockedAttempts,regressions:regressions.length
    })
    console.log('No live models, CLI, keychain access or external requests.')
  }finally{
    if(process.env.RMX_UI_KEEP_PROFILE!=='1')rmSync(home,{recursive:true,force:true})
  }
}
main().catch(error=>{console.error(error.stack);process.exitCode=1})
