// SPDX-License-Identifier: MIT
// node tools/assistant-structure.cjs /path/to/ReverseMaxxing.app
// Uses only React and Python dependencies from an existing Studio bundle.
// No server, provider or library. Render the current sources in an offline page.
const assert=require('node:assert/strict')
const {execFileSync}=require('node:child_process')
const {readFileSync,existsSync}=require('node:fs')
const {join,resolve}=require('node:path')
const {chromium}=require(require.resolve('playwright-core',{paths:[join(__dirname,'browser')]}))
const {freshPage}=require('./browser/profile.cjs')
const root=resolve(__dirname,'..'), web=join(root,'port/independent/web')
assert.ok(process.argv[2],'Pass a trusted Studio.app or Contents/Resources as the first argument')
const deps=resolve(process.argv[2],/\.app\/?$/.test(process.argv[2])?'Contents/Resources':'.')
const python=join(deps,'python/bin/python3.12')
const read=path=>readFileSync(path,'utf8')
const react=read(join(deps,'web/react.js'))

// Feed the real browser request to the production projection or offline renderer.
// Only the in-memory config and digest take the place of the library.
const fixture=String.raw`
import sys, json
def block(event, args):
    if event.startswith(("socket.", "subprocess.", "os.exec", "os.posix_spawn", "os.system")):
        raise AssertionError(event)
sys.addaudithook(block)
sys.path[:0]=["port/independent",sys.argv[1]]
import service
service.__path__.append("port")
from service import copilot, mac_ai, program
from types import SimpleNamespace
spec=copilot.ChatRequest.model_validate_json(sys.stdin.read())
assert spec.selection=="2"*64
card=dict(name="shipping", address="0x1200", pseudocode="int shipping(int n) { return n > 3 ? 0 : 5; }",
    annotation={"comment":"note-only-marker"},
    instructions=[{"address":"0x1200","text":"listing-only-marker"}],
    type_info=dict(types=[
        dict(name="Parcel",kind="struct",debug="DWARF",members=[dict(name="units",offset=0,ref=1)]),
        dict(name="int",kind="scalar")],
        variables=[dict(role="parameter",name="box",ref=0,source="imported")]),
    cfg=dict(nodes=[{"id":str(i),"instructions":["graph-only-marker"]} for i in range(3)],
             edges=[{"source":"0","target":"1"},{"source":"0","target":"2"}]))
if spec.recipient["provider"]=="offline":
    result=copilot.offline_help(copilot.OFFLINE,spec,card)
    result["evidence"].update(file="1"*64,origin=dict(key=spec.selection,owner=spec.address,engine="fixture"))
else:
    assert not spec.consent
    mac_ai.config=lambda store:spec.recipient
    guide=SimpleNamespace(store=SimpleNamespace(digest=lambda binary_id:"1"*64))
    result,*_=program.ProgramGuide.function_payload(guide,spec.recipient,spec,card,spec.privacy_revision)
    result["approval_id"]="a"*32
print(json.dumps(result))
`
function render(request){
  return JSON.parse(execFileSync(python,['-IB','-c',fixture,join(deps,'packages')],
    {cwd:root,input:JSON.stringify(request),encoding:'utf8',timeout:10000}))
}

const origin='https://studio.invalid'
const file={id:'sample',project_id:'demo',name:'Shipping',size:120,status:'ready',sha256:'1'.repeat(64)}
const project={id:'demo',name:'Delivery',binaries:[file]}
const model={provider:'openai',model:'preview',endpoint:'https://preview.invalid'}
const offline={provider:'offline',model:'guide',endpoint:'На этом Mac'}
const app=read(join(web,'app.js'))+
  "\nset({view:'copilot',guideMode:'function',projectId:'demo',binaryId:'sample',functionAddress:'0x1200'})"
const guide=require('../port/map-assets.cjs')()+'\n'+read(join(root,'port/guide.js'))

async function check(browser,locale){
  const ru=locale==='ru',errors=[],previews=[],cancelled=[],answers=[]
  const page=await freshPage(browser,{offline:true,serviceWorkers:'block',
    viewport:{width:ru?875:1280,height:820}})
  page.setDefaultTimeout(12000)
  page.on('pageerror',e=>errors.push(e.message))
  page.on('websocket',()=>errors.push('Unexpected socket'))
  let locked=false
  const reply=(path,request)=>{
    if(request.method()==='GET'){
      switch(path){
        case '/projects':return [project]
        case '/projects/demo':return project
        case '/binaries/sample':return file
        case '/copilot/context/sample/0x1200':return {name:'shipping',project_id:'demo',address:'0x1200',
          origin:{key:'2'.repeat(64),owner:'0x1200',engine:'fixture'},annotation:{comment:'note-only-marker'}}
        case '/copilot/program/sample/history':return {turns:[]}
        case '/copilot/config':return locked?offline:model
        case '/copilot/privacy':return {local_only:locked,revision:locked?2:1}
      }
    }
    const body=request.postDataJSON()
    if(path==='/copilot/privacy'&&request.method()==='PUT'&&body.local_only===true){
      locked=true
      return {local_only:true,revision:2}
    }
    assert.equal(request.method(),'POST')
    if(path==='/copilot/cancel'){cancelled.push(body);return {}}
    assert.equal(body.locale,locale)
    assert.equal(body.binary_id,file.id)
    assert.equal(body.address,'0x1200')
    if(path==='/copilot/preview'&&!locked){
      assert.deepEqual(body.recipient,model)
      assert.equal(body.consent,false)
      previews.push(body)
    }else if(path==='/copilot/chat'&&locked){
      assert.deepEqual(body.recipient,offline)
      answers.push(body)
    }else throw Error('Unexpected request '+path)
    return render(body)
  }
  await page.addInitScript(()=>{
    window.__TAURI_INTERNALS__={transformCallback:()=>1,invoke:async(command,value)=>{
      if(command==='connection_info')return {token:'fixture'}
      if(command==='plugin:event|listen')return 1
      if(command==='save_document'){window.savedReview=value;return true}
      throw Error('Unexpected command '+command)
    }}
  })
  await page.route('**/*',async route=>{
    try{
      const request=route.request(),url=new URL(request.url()),path=url.pathname
      assert.equal(url.origin,origin)
      if(path.startsWith('/api/'))return await route.fulfill({json:reply(path.slice(4),request)})
      if(path==='/')return await route.fulfill({contentType:'text/html; charset=utf-8',
        body:read(join(web,'index.html')).replace('lang="en"','lang="'+locale+'"')
          .replace('<script defer src="/boot.js">','<script type="module" src="/app.js">')})
      if(['/app.js','/guide.js','/react.js'].includes(path))return await route.fulfill({
        contentType:'text/javascript',body:path==='/app.js'?app:path==='/guide.js'?guide:react})
      if(/^\/fonts\/[\w-]+\.woff2$/.test(path))return await route.fulfill({path:join(root,'shared',path)})
      if(/^\/[\w-]+\.(js|css|svg)$/.test(path)){
        const src=path==='/build-review.js'?join(root,'portable/web',path):join(web,path)
        return await route.fulfill({path:existsSync(src)?src:join(root,'port',path)})
      }
      throw Error('Unexpected resource '+path)
    }catch(error){
      errors.push(error.message)
      await route.abort()
    }
  })
  const c=key=>page.locator('[data-copilot="'+key+'"]')
  try{
    await page.goto(origin)
    const toggle=c('include-structure')
    await toggle.waitFor()
    assert.equal(await toggle.isChecked(),false)
    const drafts=[ru?/поля структур/:/record fields/,ru?/условия/:/decisions/,ru?/имена/:/names/]
    for(const [i,pattern] of drafts.entries()){
      await page.locator('[data-ai-task="'+i+'"]').click()
      assert.match(await page.locator('.vg-function-chat textarea').inputValue(),pattern)
      assert.equal(await toggle.isChecked(),false)
    }
    assert.equal(previews.length,0)
    for(const include of [false,true]){
      await page.locator('[data-ai-task="'+Number(include)+'"]').click()
      if(include)await toggle.check()
      await c('model-ask').click()
      await c('review-raw').click()
      const summary=await c('review').locator('.vg-review-scroll p').first().innerText()
      assert.equal(summary.includes(ru?'Типы и ветвления':'Types and decisions'),include)
      const raw=await c('review-prompt').innerText(),payload=JSON.parse(raw)
      const sent=previews.at(-1)
      assert.equal(sent.mode,'ANALYST')
      assert.equal(sent.include_structure,include)
      assert.equal(sent.include_notes,false)
      assert.equal(sent.include_listing,false)
      assert.equal(payload.question,sent.message)
      assert.doesNotMatch(raw,/only-marker/)
      assert.equal(await toggle.isDisabled(),true)
      if(include){
        const structure=payload.function.structure
        assert.equal(structure.signature[0].type,'Parcel')
        assert.equal(structure.records[0].members[0].name,'units')
        assert.deepEqual([structure.blocks,structure.edges,structure.decisions],[3,2,1])
      }else{
        assert.deepEqual(Object.keys(payload.function).sort(),['address','name','pseudocode'])
        assert.doesNotMatch(raw,/Parcel|units/)
      }
      await c('review-cancel').click()
      await c('review-prompt').waitFor({state:'detached'})
    }
    await c('privacy-toggle').click()
    const topic=c('offline-topic')
    await topic.selectOption({label:ru?'Типы и ветвления':'Types and decisions'})
    assert.equal(await toggle.count(),0)
    assert.equal(await c('model-ask').count(),0)
    await c('offline-ask').click()
    const answer=await c('offline-answer').innerText()
    assert.match(answer,ru?/Локальная справка · без ИИ/:/Local guide · no AI/)
    assert.match(answer,/Parcel box/)
    assert.match(answer,/int units/)
    assert.match(answer,/3 \/ 2 \/ 1/)
    assert.equal(answers[0].include_structure,false)
    await c('save-review').click()
    const result=await page.evaluate(()=>JSON.parse(window.savedReview.content))
    assert.equal(result.schema,'rmx-function-review-v1')
    assert.equal(result.provider,'offline')
    assert.equal(result.answer,answer)
    assert.deepEqual([previews.length,cancelled.length,answers.length],[2,2,1])
    assert.deepEqual(errors,[])
    console.log('PASS',locale,'drafts, default scope, optional types and branches, cancel, local guide and export')
  }catch(error){
    if(errors.length)console.error(errors)
    throw error
  }finally{await page.close()}
}
async function run(){
  const browser=await chromium.launch({headless:true,
    executablePath:process.env.RMX_BROWSER||'/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']})
  try{
    for(const locale of ['en','ru'])await check(browser,locale)
  }finally{await browser.close()}
}
run().catch(error=>{console.error(error);process.exitCode=1})
