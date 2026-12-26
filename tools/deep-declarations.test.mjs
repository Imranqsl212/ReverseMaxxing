// SPDX-License-Identifier: MIT
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {declarationView,declarationURL,declarationPage,declarationFilter,declarationTurn,
  indexDeclarations,createDeclarations} from '../port/independent/web/deep-declarations.js'

const path='/deep/'+'a'.repeat(32),id='b'.repeat(64),key='c'.repeat(64),other='d'.repeat(64)
const profile='declarations/1',scope={id,name:'Canvas'},snapshot='e'.repeat(64)
const ref={module:id,name:'surface',module_name:'Canvas',address:'0x20000000001001',rva:'0x5',status:'ok'}
const initial=declarationView(scope)
const progress=(indexed=0,pending=2)=>({known:4+pending,available:4,indexed,pending,remaining:4-indexed,
  partial:0,skipped:0,bytes:indexed*500,complete:!pending&&indexed===4})
const step=(indexed,status=indexed===4?'caught-up':'advanced',extra={})=>
  ({profile,enabled:true,module:id,progress:progress(indexed),status,scanned:1,written:1,limited:indexed<4,...extra})
const page=(kind='functions',items=[],extra={})=>({kind,profile,enabled:true,snapshot,
  progress:progress(3),status:'ready',items,next:null,limited:false,scanned:items.length,...extra})
const basic={ref,partial:false,name:'surface',type_key:null,origin:'engine'}
const use={name:'frame',type_name:'Image *',type_key:key,type_kind:'pointer',scope:'shape',
  index:0,role:'parameter',origin:'symbols',size:8,owner_key:null,partial:false}
const item={...basic,kind:'functions',signature:'void surface(Image *frame)',return:null,
  parameters:[use],locals_count:0,parameter_count:1,reasons:[]}
const type={...basic,name:'Image *',kind:'types',type_kind:'pointer',type_key:key,scope:'shape',
  members:[],size:8,target_key:other}
const access={...basic,kind:'fields',name:'width',origin:'operation',address:'0x20000000001007',
  type_key:key,type_name:'Image *',access:'read',opcode:'LOAD',operation:'load:3',lines:[2],
  parameter:0,offset:4,size:4,scale:null,overlap:false,read_write:false,
  layout:{status:'exact',root:'Image',source:'symbols',path:[{kind:'member',name:'width',offset:4,size:4}]}}

test('A recorded type keeps its full image identity through filters and cursor pages',()=>{
  const focus={module:id,key,name:'Image *'}
  const rows=declarationFilter(initial,{kind:'uses',focus,q:'грань & край'})
  const url=new URL(declarationURL(path,rows),'http://127.0.0.1')
  assert.equal(url.pathname,path+'/declarations')
  assert.equal(url.searchParams.get('module'),id)
  assert.equal(url.searchParams.get('type_key'),key)
  assert.equal(url.searchParams.get('q'),rows.q)
  assert.equal(url.searchParams.get('enabled'),'true')
  assert.equal(url.searchParams.has('cursor'),false)
  const sparse=page('uses',[],{next:'opaque_A-1',scanned:4096,limited:true})
  const next=declarationTurn(rows,declarationPage(sparse,rows),true)
  assert.match(declarationURL(path,next),/cursor=opaque_A-1/)
  assert.equal(next.snapshot,snapshot)
  assert.deepEqual(declarationPage(page('uses',[{...use,ref,kind:'uses'}]),next).items[0].ref,ref)
  assert.deepEqual(declarationTurn(next,page('uses'),false),rows)
  assert.equal(declarationTurn(rows,sparse,false),null)
  assert.equal(declarationTurn(next,page('uses'),true),null)
  for(const edit of [{kind:'functions'},{q:'widget'},{all:true},{focus:null}]){
    const reset=declarationFilter(next,edit)
    assert.ok(!reset.cursor&&!reset.snapshot)
    assert.equal(reset.trail.length,0)
    if(edit.kind||edit.all)assert.ok(!reset.focus)
  }
  assert.throws(()=>declarationURL(path,{...rows,q:'x'.repeat(129)}))
  assert.throws(()=>declarationURL(path,{...rows,q:'name\nmine'}))
  assert.throws(()=>declarationURL(path,{...rows,focus:{...focus,module:other}}))
  assert.throws(()=>declarationURL('/deep/fake',rows))
})

test('Page data with an invalid scope, changed snapshot, wrong type or mismatched site fails closed',()=>{
  const fields=declarationFilter(initial,{kind:'fields',focus:{module:id,key,name:'Image *'}})
  const data=()=>page('fields',[structuredClone(access)],{next:'N'})
  const next=declarationTurn(fields,data(),true)
  assert.equal(declarationPage(data(),fields).items[0].address,access.address)
  for(const edit of [
    r=>r.items[0].ref.module=other,r=>r.items[0].ref.rva='1',r=>r.items[0].type_key=other,
    r=>r.items[0].address=123,r=>r.items[0].opcode='STORE',r=>r.items[0].access='write',
    r=>r.items[0].origin='symbols',r=>r.items[0].scale=-4,r=>r.items[0].parameter=-1,
    r=>r.items[0].layout.source='model',r=>r.items[0].size=0,r=>r.items[0].kind='functions',
    r=>r.kind='types',r=>r.progress.pending=99,r=>r.progress.complete=true,
    r=>r.progress.skipped=10,r=>r.progress.remaining=-1,r=>r.profile='declarations/2',
    r=>r.next='',r=>r.enabled=false,r=>r.items=null
  ]){
    const current=data()
    edit(current)
    assert.throws(()=>declarationPage(current,fields),Error,String(edit))
  }
  assert.throws(()=>declarationPage({...data(),next:null,snapshot:other},next))
  assert.throws(()=>declarationPage(data(),next))
  assert.throws(()=>declarationPage(page('functions',[{...item,parameters:[{...use,type_key:1}]}]),initial))
  const types=declarationFilter(initial,{kind:'types'})
  const enumeration={...type,type_kind:'enum',values:[{name:'maximum',value:'18446744073709551615'}]}
  assert.equal(declarationPage(page('types',[enumeration]),types).items[0].values[0].value,'18446744073709551615')
  enumeration.values[0].value=Number.MAX_SAFE_INTEGER+1
  assert.throws(()=>declarationPage(page('types',[enumeration]),types))
})

function runner(steps,overrides={}){
  const calls=[],published=[],control=new AbortController()
  let count=0,peak=0
  const options={path,module:id,progress:progress(),signal:control.signal,
    api:async(url,opts)=>{
      calls.push({url,opts})
      peak=Math.max(peak,++count)
      const result=await steps.shift()
      count--
      return result
    },publish:r=>published.push(r),yieldStep:async()=>{},...overrides}
  return {calls,published,control,peak:()=>peak,run:()=>indexDeclarations(options)}
}

test('Only explicit serial steps process saved bodies. Engine-pending rows never drive more POSTs',async()=>{
  for(const module of [null,id]){
    const batch=runner([step(1),step(2),step(3),step(4)],{module})
    assert.deepEqual(batch.calls,[])
    assert.equal(await batch.run(),'caught-up')
    assert.equal(batch.peak(),1)
    assert.equal(batch.published.length,4)
    assert.equal(batch.published.at(-1).progress.pending,2)
    assert.equal(batch.calls.length,4)
    for(const {url,opts} of batch.calls){
      assert.equal(url,path+'/declarations')
      assert.equal(opts.method,'POST')
      assert.deepEqual(JSON.parse(opts.body),{module,limit:32,enabled:true})
      assert.equal(opts.signal,batch.control.signal)
    }
    const done=runner([],{module,progress:progress(4)})
    assert.equal(await done.run(),'caught-up')
    assert.deepEqual(done.calls,[])
  }
})

test('Busy, stale, cancellation and limits never retry. Late results never publish',async()=>{
  for(const state of ['busy','stale','stalled','cancelled','low-space','limit']){
    const batch=runner([step(1),step(1,state),step(2)])
    assert.equal(await batch.run(),state)
    assert.equal(batch.calls.length,2)
  }
  const stalled=runner([step(0,'advanced',{written:0,scanned:0}),step(0,'advanced',{written:0,scanned:0})])
  assert.equal(await stalled.run(),'stalled')
  assert.ok(stalled.calls.length<=2)
  let complete
  const late=runner([new Promise(resolve=>complete=resolve),step(2)])
  const promise=late.run()
  late.control.abort()
  complete(step(1))
  assert.equal(await promise,'cancelled')
  assert.deepEqual(late.published,[])
  assert.equal(late.calls.length,1)
  const otherModule=runner([step(1,'advanced',{module:other})])
  await assert.rejects(otherModule.run())
  assert.deepEqual(otherModule.published,[])
  const invalid=runner([step(1,'advanced',{written:33})])
  await assert.rejects(invalid.run())
})

function component(ru=false){
  const calls=[],reads=[],moves=[],visits=[],effects=[],refs=[],states=[]
  let a,b,c,painted=0
  const h=(type,props,...children)=>typeof type==='function'?type({...props,children}):
    {type,props:{...props,children}}
  const React={createElement:h,Fragment:'fragment',useMemo:fn=>fn(),
    useState(value){
      const i=a++
      if(i===states.length)states.push(value)
      return [states[i],next=>{
        states[i]=typeof next==='function'?next(states[i]):next
        painted++
      }]
    },
    useRef(value){const i=b++;return refs[i]||(refs[i]={current:value})},
    useLayoutEffect(fn,deps){
      const i=c++,last=effects[i]
      if(last&&last.deps.every((v,n)=>v===deps[n]))return
      last?.close?.()
      effects[i]={deps,close:fn()}
    }}
  const api=(url,opts)=>new Promise(resolve=>calls.push({url,opts,resolve}))
  const useRead=url=>{reads.push(url);return reply}
  const Declarations=createDeclarations(React,{api,t:(en,russian)=>ru?russian:en,number:n=>n??'—',
    size:n=>String(n),status:value=>value,useRead,Failure:()=>null,busy:()=>h('p',{},'reading'),
    tag:(key,attrs)=>({'data-deep':key,...attrs}),button:(name,onClick,attrs)=>h('button',{onClick,...attrs},name)})
  const go=(...args)=>moves.push(args),visit=(...args)=>visits.push(args)
  let reply
  function render(data,view=initial,base=path){
    a=b=c=0
    reply=data?{data}:{loading:true}
    return Declarations({view,path:base,go,visit})
  }
  return {render,calls,reads,moves,visits,unmount:()=>effects.forEach(e=>e.close?.()),paints:()=>painted}
}
const matching=(node,check)=>Array.isArray(node)?node.flatMap(n=>matching(n,check)):
  !node?.props?[]:[...check(node.props)?[node.props]:[],...matching(node.props.children,check)]
function control(node,key){
  const rows=matching(node,p=>p['data-deep']==='declaration-'+key)
  assert.equal(rows.length,1,key)
  return rows[0]
}

test('Index signatures and body parameters retain their separate origins when they disagree',()=>{
  for(const ru of [true,false]){
    const render=overrides=>component(ru).render(page('functions',[{...item,...overrides}]))
    const signature='undefined surface(void)'
    const body=render({signature}),description=JSON.stringify(body)
    assert.ok(description.includes(signature))
    assert.ok(description.includes(ru?'Сигнатура в индексе':'Index signature'))
    assert.ok(description.includes(ru?'По данным тела':'Body analysis'))
    assert.match(description,ru?/Тип не установлен/:/Unresolved type/)
    const warning=control(body,'conflict')
    assert.match(warning.children.join(''),ru?/исходное объявление/i:/original declaration/i)
    assert.equal(control(body,'uses')['data-key'],key)
    assert.equal(matching(render({signature:'int surface( void )'}),p=>p['data-deep']==='declaration-conflict').length,1)
    for(const patch of [{},{signature,parameters:[],parameter_count:0},
        {signature,parameter_count:null},{signature:'int (*surface(int))(void)'},{signature:''}]){
      const row=render(patch)
      assert.equal(matching(row,p=>p['data-deep']==='declaration-conflict').length,0)
    }
    const absent=JSON.stringify(render({parameter_count:null,locals_count:null}))
    assert.ok(absent.includes(ru?'Неизвестно':'Unknown'))
  }
})

test('Type links preserve declarations and restore the exact operation site in either language',()=>{
  for(const ru of [true,false]){
    const ui=component(ru)
    const body=ui.render(page('functions',[item]))
    const uses=control(body,'uses')
    assert.equal(uses['data-key'],key)
    uses.onClick()
    const [next,mode,captured]=ui.moves[0]
    assert.equal(mode,'push')
    assert.equal(captured.declarations.anchor.action,'value-0-uses')
    assert.equal(captured.declarations.kind,'functions')
    assert.deepEqual(next.declarations.focus,{module:id,key,name:'Image *'})
    const filtered=ui.render(page('uses',[{...use,kind:'uses',ref}]),next.declarations)
    assert.match(ui.reads.at(-1),new RegExp('type_key='+key))
    assert.equal(control(filtered,'filter')['data-key'],key)
    control(filtered,'types').onClick()
    const types=ui.render(page('types',[type]),ui.moves.at(-1)[0].declarations)
    control(types,'fields').onClick()
    const fields=ui.render(page('fields',[access]),ui.moves.at(-1)[0].declarations)
    assert.match(JSON.stringify(fields),/Image.width/)
    assert.match(JSON.stringify(fields),/High P-code/)
    assert.match(JSON.stringify(fields),/several instructions|несколько инструкций/i)
    const site=control(fields,'ref')
    assert.match(site['aria-label'],ru?/Показать инструкцию/:/Show instruction/)
    site.onClick()
    const [where,rva,absolute,previous]=ui.visits[0]
    assert.deepEqual(where,ref)
    assert.equal(rva,null)
    assert.equal(absolute,access.address)
    assert.equal(previous.declarations.focus.key,key)
    assert.equal(previous.declarations.kind,'fields')
    assert.match(previous.declarations.anchor.id,/load:3/)
    assert.deepEqual(ui.calls,[])
  }
})

test('Sparse search, disabled service, pending work and query keyboard actions remain explicit',()=>{
  for(const ru of [true,false]){
    const ui=component(ru)
    const sparse=page('functions',[],{next:'opaque',limited:true})
    const first=ui.render(sparse)
    assert.match(JSON.stringify(first),ru?/Ожидают движок/:/Waiting for the engine/)
    assert.equal(control(first,'next').disabled,false)
    control(first,'next').onClick()
    const next=ui.render(page('functions',[item]),ui.moves[0][0].declarations)
    assert.match(ui.reads.at(-1),/cursor=opaque/)
    const row=matching(next,p=>p['data-row'])[0]
    let pressed=0
    const back={key:'ArrowLeft',preventDefault:()=>pressed++}
    row.onKeyDown({...back,ctrlKey:true})
    assert.equal(pressed,0)
    row.onKeyDown(back)
    assert.equal(pressed,1)
    assert.deepEqual(ui.moves.at(-1)[0].declarations,initial)
    const before=ui.render(sparse)
    control(before,'query').onChange({target:{value:'сфера'}})
    const edited=ui.render(sparse)
    matching(edited,p=>p.role==='search')[0].onSubmit({preventDefault:()=>pressed++})
    const searched=ui.moves.at(-1)[0].declarations
    assert.equal(searched.q,'сфера')
    assert.equal(searched.cursor,null)
    const disabled=ui.render({...page(),enabled:false,status:'disabled',snapshot:null})
    assert.match(JSON.stringify(disabled),ru?/отключена/:/disabled\./)
    assert.equal(matching(disabled,p=>p['data-deep']==='declaration-run').length,0)
    const caught=ui.render(page('functions',[],{progress:progress(4)}))
    assert.equal(matching(caught,p=>p['data-deep']==='declaration-run').length,0)
    assert.equal(control(caught,'progress')['data-complete'],false)
    assert.deepEqual(ui.calls,[])
  }
})

test('Stop control survives a page change. Unmount or project switch discards stale step responses',async()=>{
  for(const action of ['stop','switch','unmount']){
    const ui=component()
    const before=ui.render(page())
    const run=control(before,'run')
    assert.equal(ui.calls.length,0)
    const waiting=run.onClick()
    await run.onClick()
    assert.equal(ui.calls.length,1)
    const loading=ui.render(null,declarationFilter(initial,{kind:'fields'}))
    const stop=control(loading,'run')
    assert.equal(stop['data-running'],true)
    if(action==='stop')stop.onClick()
    if(action==='switch')ui.render(page(),initial,'/deep/'+'d'.repeat(32))
    if(action==='unmount')ui.unmount()
    assert.equal(ui.calls[0].opts.signal.aborted,true)
    const paints=ui.paints()
    ui.calls[0].resolve(step(4))
    await waiting
    if(action==='stop')assert.equal(control(ui.render(page()),'state')['data-state'],'cancelled')
    else assert.equal(ui.paints(),paints)
    assert.equal(ui.calls.length,1)
    assert.deepEqual(ui.moves,[])
    assert.deepEqual(ui.visits,[])
  }
})

test('Final counters bridge just the stale display until fresh records arrive',async()=>{
  const ui=component()
  const stale=page()
  const job=control(ui.render(stale),'run').onClick()
  ui.calls[0].resolve(step(4))
  await job
  const confirmed=ui.render(stale)
  assert.equal(control(confirmed,'progress')['data-indexed'],4)
  assert.equal(matching(confirmed,p=>p['data-deep']==='declaration-run').length,0)
  const updated=ui.render(page())
  assert.equal(control(updated,'progress')['data-indexed'],3)
  assert.equal(control(updated,'run')['data-running'],false)
  assert.equal(ui.calls.length,1)
})

test('Scanning a long pending prefix still advances, without spinning on empty receipts',async()=>{
  const sparse=runner([step(0,'advanced',{written:0,scanned:256}),step(4)])
  assert.equal(await sparse.run(),'caught-up')
  assert.equal(sparse.calls.length,2)
  const stopped=runner(Array.from({length:4},()=>step(0,'advanced',{written:0,scanned:256})))
  assert.equal(await stopped.run(),'stalled')
  assert.equal(stopped.calls.length,3)
})
