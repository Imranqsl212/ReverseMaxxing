// SPDX-License-Identifier: MIT
// The real application handlers run against controlled promises and a virtual
// clock. No browser, websocket, engine, service, profiles or timers are started.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import * as recovery from '../port/independent/web/analysis-recovery.js'

test('pair picker keeps a valid native selection and resets invalid selections',()=>{
  const code=readFileSync(new URL('../port/independent/web/app.js',import.meta.url),'utf8')
  const handler=code.match(/'data-pair':'files',onChange:(e=>\{[\s\S]*?\n      \})\}\)\)/)
  assert.ok(handler)
  let list,error
  const change=runInNewContext('('+handler[1]+')',{
    choose:files=>list=Array.from(files),fail:text=>error=text,problem:kind=>Error(kind)
  })
  const target={files:[],set value(value){assert.equal(value,'');this.files=[]}}
  for(const names of [['A','B'],['A'],['B','A'],[],['A','B','C'],['A','B']]){
    target.files=names.map(name=>({name}))
    change({target})
    assert.deepEqual(target.files.map(file=>file.name),names.length===2?names:[])
    assert.deepEqual(list,target.files)
    assert.equal(error,names.length===2||!names.length?'':'count')
  }
})

function pairTrial(options={}){
  const p='a'.repeat(32),calls=[],stopped=[],sender=new AbortController()
  const files=['1','2'].map(n=>({name:n,size:4,slice:()=>({arrayBuffer:async()=>new Uint8Array([127,69,76,70]).buffer})}))
  const project=i=>options.differentProject&&i==='2'?'b'.repeat(32):p
  const record=i=>({id:i.repeat(32),project_id:project(i),sha256:i.repeat(64),size:4,status:'ready'})
  let signalJob
  const args={
    files,signal:sender.signal,problem:kind=>Error(kind),
    upload:async(path,f)=>{
      calls.push([path,f.name])
      const binary=record(f.name)
      if(options.abortUpload)sender.abort()
      return {binary,job:{binary_id:binary.id,id:'c'.repeat(32)}}
    },
    update:()=>{},listen:fn=>{signalJob=fn},
    read:async(id,signal)=>{
      calls.push(['read',id[0]])
      if(options.abortRead)sender.abort()
      if(options.fail)return {...record(id[0]),status:'interrupted'}
      if(options.stale)return {...record(id[0]),sha256:'0'.repeat(64)}
      if(options.drop)return {...record(id[0]),analysis_missing:true}
      return record(id[0])
    },
    cancel:async id=>stopped.push(id)
  }
  return {args,p,calls,stopped,listener:()=>signalJob}
}

test('two local builds use one new project and two verified reads before comparison',async()=>{
  const t=pairTrial()
  const result=await recovery.importBuildPair(t.args)
  assert.deepEqual(t.calls,[['/projects/open','1'],['read','1'],['/projects/'+t.p+'/binaries','2'],['read','2']])
  assert.deepEqual(result.map(x=>x.id),['1'.repeat(32),'2'.repeat(32)])
  assert.equal(t.listener(),null)
  assert.equal(t.stopped.length,0)
})

test('pair intake checks both headers before upload and never substitutes a stale result',async()=>{
  const bad=pairTrial()
  bad.args.files[1].slice=()=>({arrayBuffer:async()=>new ArrayBuffer(4)})
  await assert.rejects(recovery.importBuildPair(bad.args),/format/)
  assert.equal(bad.calls.length,0)
  for(const reason of ['fail','stale','drop','differentProject']){
    const t=pairTrial({[reason]:true})
    await assert.rejects(recovery.importBuildPair(t.args),/mismatch|analysis/)
    assert.equal(t.calls.length,reason==='differentProject'?3:2)
    assert.equal(t.stopped.length,0)
  }
})

test('stop during pair import cancels only its own received job and never starts B',async()=>{
  for(const phase of ['abortRead','abortUpload']){
    const t=pairTrial({[phase]:true})
    await assert.rejects(recovery.importBuildPair(t.args),/stopped/)
    assert.deepEqual(t.stopped,['c'.repeat(32)])
    assert.ok(!t.calls.some(([,side])=>side==='2'))
    assert.ok(!t.listener())
  }
})

const read=file=>readFileSync(new URL('../port/independent/web/'+file,import.meta.url),'utf8')
const app=read('app.js')
const helper=app.includes("from './analysis-recovery.js'")?read('analysis-recovery.js').replace(/^export /gm,''):''
function code(left,right){
  const from=app.indexOf(left),to=app.indexOf(right,from)
  assert.ok(from>=0&&to>from)
  return app.slice(from,to)
}
const footerProps=app.match(/h\(Footer,(\{item:document\.data[^\n]*\})\)/)[1]
const entry=[helper,code('const refresh=','function selectBinary('),code('function useRead(','async function byteMap('),
  code('function Workspace(','function Dialog('),code('function Footer(','function App('),
  '({read(s){'+app.match(/const document=useRead[^\n]*/)[0]+';return document},footer(s,document){return Footer('+footerProps+')},Workspace,refresh})'].join('\n')
const file=(status='ready',extra={})=>({id:'a',project_id:'museum',name:'Tickets',status,...extra})
const other=file('ready',{id:'b',project_id:'library'})
const done={type:'job',id:'job',binary_id:'a',status:'done'}
const connected={type:'connected'}
const failure=status=>Object.assign(new Error('Service unavailable'),{status})

function mount(readFile,language='en'){
  let now=0,serial=0,slot=0
  const calls=[],alerts=[],commands=[],sockets=[],effects=[],locals=[],timers=new Map()
  const state={projectId:'museum',binaryId:'a',functionAddress:'0x100',view:'workspace',revision:0}
  const set=changes=>Object.assign(state,changes)
  const setTimeout=(run,delay)=>{timers.set(++serial,{at:now+delay,run});return serial}
  const clearTimeout=id=>timers.delete(id)
  class WebSocket{
    constructor(){sockets.push(this)}
    signal(item){this.onmessage({data:JSON.stringify(item)})}
    close(){this.onclose({code:1000})}
  }
  function useState(initial){
    const n=slot++
    if(!(n in locals))locals[n]=typeof initial==='function'?initial():initial
    return [locals[n],value=>{locals[n]=typeof value==='function'?value(locals[n]):value}]
  }
  function useEffect(setup,deps){
    const n=slot++,old=effects[n]
    if(old&&deps.every((d,i)=>d===old.deps[i]))return
    old?.close?.()
    effects[n]={deps,close:setup()}
  }
  const h=(type,props,...children)=>({type:typeof type==='function'?type.name:type,props,children})
  const api=async(path,options={})=>{
    calls.push({path,signal:options.signal})
    return readFile(path,calls.length)
  }
  const ctx={api,state,set,WebSocket,setTimeout,clearTimeout,AbortController,performance:{now:()=>now},
    location:{hostname:'127.0.0.1',host:'127.0.0.1:1',port:'1'},window:{addEventListener(){}},
    document:{documentElement:{dataset:{}}},uiText:(en,ru)=>language==='en'?en:ru,
    useState,useEffect,useRef:value=>useState(()=>({current:value}))[0],
    RetryPreferences:'RetryPreferences',bytes:()=>'',ui:{label:value=>value},
    Studio:'Studio',Mark:'Mark',guide:{Workspace:'shell',usePrivacy:()=>({ready:true,local_only:true})},h,btn:(text,onClick,props)=>h('button',{...props,onClick},text),
    show:modal=>set({modal}),notify:error=>alerts.push(error.message),
    send:async path=>{commands.push(path);return {id:'job',status:'queued',binary_id:'a'}}}
  const app=runInNewContext(entry,ctx)
  const document=()=>{slot=0;return app.read(state)}
  const ui=()=>app.Workspace({document:document()})
  function find(node,name){
    if(!node?.type)return
    if(node.type===name||node.type==='button'&&node.children[0]===name)return node
    for(const child of node.children){const found=find(child,name);if(found)return found}
  }
  async function flush(){
    document()
    for(let i=0;i<8;i++)await Promise.resolve()
    return document()
  }
  async function advance(ms){
    const until=now+ms
    for(let iteration=0;iteration<2000;iteration++){
      await flush()
      const next=[...timers].sort((a,b)=>a[1].at-b[1].at)[0]
      if(!next||next[1].at>until){now=until;return document()}
      timers.delete(next[0]);now=next[1].at;next[1].run()
    }
    assert.fail('unbounded timer loop')
  }
  function move(item){set({binaryId:item.id,projectId:item.project_id,revision:state.revision+1});document()}
  function dispose(){for(const effect of effects)effect?.close?.()}
  document()
  return {state,calls,alerts,commands,timers,sockets,flush,advance,move,dispose,document,ui,refresh:app.refresh,
    signal:item=>sockets.at(-1).signal(item),find:name=>find(ui(),name)||find(app.footer(state,document()),name)}
}

test('missing binary event alone is recovered by ordinary pending reads',async()=>{
  const app=mount((_,n)=>n<2?file('importing'):file())
  await app.advance(1500)
  assert.ok(app.find('Studio'))
  assert.equal(app.calls.length,2)
  assert.equal(app.timers.size,0)
  assert.deepEqual(app.commands,[])
})

test('a transient read error followed by a lost event recovers without user action',async()=>{
  const app=mount((_,n)=>{if(n===2)throw failure(503);return n===1?file('analyzing'):file()})
  await app.advance(6000)
  assert.ok(app.find('Studio'))
  assert.equal(app.calls.length,3)
  assert.equal(app.timers.size,0)
  assert.deepEqual(app.commands,[])
})

test('reconnect rechecks the failed document, not an already open editor',async()=>{
  let offline=true
  const app=mount(()=>{if(offline)throw new TypeError('offline');return file()})
  await app.advance(40000)
  assert.ok(app.document().error)
  assert.equal(app.timers.size,0)
  offline=false
  app.signal(connected)
  await app.advance(400)
  assert.ok(app.find('Studio'))
  const reads=app.calls.length
  app.signal(connected)
  await app.advance(2000)
  assert.equal(app.calls.length,reads)
})

test('job completion can supersede a stalled GET and ignores a late stale result',async()=>{
  const old=Promise.withResolvers()
  const app=mount((_,n)=>n===1?file('analyzing'):n===2?old.promise:file())
  await app.advance(700)
  app.signal(done)
  await app.advance(450)
  assert.ok(app.find('Studio'))
  assert.ok(app.calls[1].signal.aborted)
  old.resolve(file('interrupted'))
  await app.flush()
  assert.ok(app.find('Studio'))
  assert.equal(app.timers.size,0)
})

test('a hung read eventually retries without requiring another event',async()=>{
  const app=mount((_,n)=>n===1?new Promise(()=>{}):file())
  await app.advance(40000)
  assert.ok(app.calls[0].signal.aborted)
  assert.ok(app.find('Studio'))
  assert.equal(app.timers.size,0)
})

test('an indefinitely queued analysis pauses with a manual status check, never a second import',async()=>{
  let data=file('queued')
  const app=mount(()=>data)
  await app.advance(10*60*1000)
  assert.ok(app.calls.length>1&&app.calls.length<150)
  assert.equal(app.timers.size,0)
  assert.ok(app.find('Stop analysis'))
  assert.ok(app.find('Check status'))
  data=file()
  await app.find('Check status').props.onClick()
  await app.advance(100)
  assert.ok(app.find('Studio'))
  assert.deepEqual(app.commands,[])
})

test('wrong file or project in a ready response cannot mount Studio',async()=>{
  for(const changes of [{id:'wrong'},{project_id:'wrong'}]){
    const app=mount(()=>file('ready',changes))
    await app.advance(3000)
    assert.ok(app.document().error)
    assert.equal(app.find('Studio'),undefined)
    assert.equal(app.timers.size,0)
  }
})

test('switching documents cancels the read and ignores old results and events',async()=>{
  const old=Promise.withResolvers()
  const app=mount(path=>path.endsWith('/a')?old.promise:other)
  app.move(other)
  await app.flush()
  old.resolve(file())
  app.signal(done)
  app.signal({type:'binary',binary_id:'a'})
  await app.advance(1000)
  assert.equal(app.document().data.id,'b')
  assert.ok(app.calls[0].signal.aborted)
  assert.equal(app.calls.length,2)
  assert.equal(app.state.functionAddress,'0x100')
})

test('terminal failures remain visible, clipped results stay available, no automatic analysis',async()=>{
  for(const status of ['error','interrupted','partial']){
    const app=mount(()=>file(status,{error:'No result'}))
    await app.advance(4000)
    assert.equal(app.document().data.error,'No result')
    assert.ok(app.find('Retry'))
    assert.equal(app.calls.length,1)
    assert.equal(app.timers.size,0)
    assert.deepEqual(app.commands,[])
  }
  const app=mount(()=>file('ready',{clipped:true}))
  await app.flush()
  assert.ok(app.find('Studio'))
  assert.equal(app.find('Refresh analysis'),undefined)
})

test('missing or outdated indexes offer project notes and an explicit refresh in both locales',async()=>{
  for(const flag of ['analysis_missing','analysis_outdated'])for(const locale of ['en','ru']){
    const app=mount(()=>file('ready',{[flag]:true}),locale)
    await app.flush()
    assert.equal(app.find('Studio'),undefined)
    const refresh=app.find(locale==='en'?'Refresh analysis':'Обновить анализ')
    assert.ok(refresh)
    const search=app.find(locale==='en'?'Search notes':'Поиск заметок')
    assert.ok(search)
    await search.props.onClick()
    assert.equal(app.state.modal,'findNotes')
    assert.deepEqual(app.commands,[])
    await refresh.props.onClick()
    assert.deepEqual(app.commands,['/binaries/a/analyze'])
  }
})

test('a stop response for another file never cancels it',async()=>{
  const app=mount(path=>path.startsWith('/jobs?')?[{id:'wrong',binary_id:'b',status:'running'}]:file('analyzing'))
  await app.flush()
  await app.find('Stop analysis').props.onClick()
  assert.deepEqual(app.commands,[])
})

test('dispose clears timers and prevents pending requests from publishing',async()=>{
  const old=Promise.withResolvers()
  const app=mount(()=>old.promise)
  app.dispose()
  old.resolve(file())
  await app.advance(30000)
  assert.equal(app.document().data,undefined)
  assert.equal(app.timers.size,0)
  assert.ok(app.calls[0].signal.aborted)
})

test('reanalysis can replace an old ready snapshot even if its final binary event is lost',async()=>{
  for(const flag of ['analysis_missing','analysis_outdated']){
    let value=file('ready',{[flag]:true})
    const app=mount(()=>value)
    await app.flush()
    await app.find('Refresh analysis').props.onClick()
    await app.flush() // service still reports the previous index
    value=file()
    app.signal(done)
    await app.advance(450)
    assert.ok(app.find('Studio'))
    assert.deepEqual(app.commands,['/binaries/a/analyze'])
  }
})

test('a short service outage during a refresh does not unmount the readable editor',async()=>{
  let offline=false
  const app=mount(()=>{if(offline)throw failure(502);return file()})
  await app.flush()
  assert.ok(app.find('Studio'))
  offline=true
  app.refresh()
  await app.flush()
  assert.ok(app.find('Studio'))
  assert.ok(app.alerts.length||app.find('Check status'))
  offline=false
  await app.advance(2000)
  assert.ok(app.find('Studio'))
  assert.equal(app.calls.length,3)
  assert.equal(app.state.functionAddress,'0x100')
})

test('an unexpected analysis state cannot be described as stopped or retried as an analysis',async()=>{
  const app=mount(()=>file('unknown'))
  await app.flush()
  assert.ok(app.document().error)
  assert.equal(app.find('Studio'),undefined)
  assert.equal(app.find('Retry'),undefined)
  assert.deepEqual(app.commands,[])
})

test('retry requests are bounded. HTTP client errors stop immediately',async()=>{
  for(const status of [403,404,503]){
    const app=mount(()=>{throw failure(status)})
    await app.advance(120000)
    assert.equal(app.calls.length,status===503?4:1)
    assert.equal(app.timers.size,0)
    assert.equal(app.document().error.status,status)
    assert.deepEqual(app.commands,[])
  }
})

test('terminal messages cannot claim success without a new authoritative response',async()=>{
  const app=mount((_,n)=>n===1?file('analyzing'):file('error',{error:'Failed at source'}))
  await app.flush()
  app.signal(done)
  await app.advance(500)
  assert.ok(app.find('Retry'))
  assert.equal(app.document().data.error,'Failed at source')
  assert.equal(app.find('Studio'),undefined)
  assert.equal(app.timers.size,0)
})

test('ordinary terminal event pairs do not leave a duplicate recovery read',async()=>{
  const app=mount((_,n)=>n===1?file('analyzing'):file())
  await app.flush()
  app.signal(done)
  app.signal({type:'binary',binary_id:'a'})
  await app.advance(4000)
  assert.ok(app.find('Studio'))
  assert.equal(app.calls.length,2)
  assert.equal(app.timers.size,0)
})

test('late frames from a disconnected socket do not affect the replacement connection',async()=>{
  const app=mount(()=>file())
  const old=app.sockets[0]
  await app.flush()
  old.close()
  await app.advance(600)
  assert.equal(app.sockets.length,2)
  app.signal(connected)
  old.signal({type:'binary',binary_id:'a'})
  old.signal(done)
  app.signal(null)
  await app.advance(2000)
  assert.ok(app.find('Studio'))
  assert.equal(app.state.job,undefined)
  assert.equal(app.calls.length,1)
})

test('stop checks current ownership both before and after its job lookup',async()=>{
  const pending=Promise.withResolvers()
  const app=mount(path=>path.startsWith('/jobs?')?pending.promise:path.endsWith('/a')?file('analyzing'):other)
  await app.flush()
  const stop=app.find('Stop analysis').props.onClick
  const finished=stop()
  app.move(other)
  pending.resolve([{id:'initial-job',binary_id:'a',status:'running'}])
  await finished
  await stop()
  await app.flush()
  assert.deepEqual(app.commands,[])
  assert.equal(app.document().data.id,'b')
  assert.equal(app.calls.length,3)
})

test('a matching active job is cancelled exactly once, its authoritative stopped state is visible',async()=>{
  const app=mount((path,n)=>path.startsWith('/jobs?')?[{id:'active',binary_id:'a',status:'running'}]:
    file(n===1?'analyzing':'interrupted'))
  await app.flush()
  await app.find('Stop analysis').props.onClick()
  await app.advance(1000)
  assert.deepEqual(app.commands,['/jobs/active/cancel'])
  assert.equal(app.document().data.status,'interrupted')
  assert.ok(app.find('Retry'))
  assert.equal(app.timers.size,0)
})

test('offline status remains visible after bounded retries and clears on an explicit read',async()=>{
  for(const locale of ['en','ru']){
    let offline=false
    const app=mount(()=>{if(offline)throw failure(503);return file()},locale)
    await app.flush()
    offline=true
    app.refresh()
    await app.advance(30000)
    assert.ok(app.find('Studio'))
    assert.equal(app.timers.size,0)
    const label=locale==='en'?'Check status':'Проверить статус'
    const check=app.find(label)
    assert.ok(check)
    assert.equal(app.document().statusError.status,503)
    offline=false
    await check.props.onClick()
    await app.advance(1000)
    assert.ok(app.find('Studio'))
    assert.equal(app.find(label),undefined)
    assert.equal(app.document().statusError,undefined)
    assert.deepEqual(app.commands,[])
  }
})

test('a fresh pending or mismatched state prevents fallback to an older ready editor',async()=>{
  let value=file()
  const app=mount(()=>{if(!value)throw failure(503);return value})
  await app.flush()
  assert.ok(app.find('Studio'))
  value=file('analyzing')
  app.refresh()
  await app.flush()
  value=null
  await app.advance(650)
  assert.equal(app.find('Studio'),undefined)
  assert.ok(app.document().error)
  value=file()
  app.refresh()
  await app.flush()
  value=other
  app.refresh()
  await app.flush()
  assert.equal(app.find('Studio'),undefined)
  assert.ok(app.document().error)
  assert.equal(app.document().statusError,undefined)
})
