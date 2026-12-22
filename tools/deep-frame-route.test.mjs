// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import test from 'node:test'
import {frameQuery,frameScope,frameRequest,frameResult,frameLink,frameResume,frameMatches,
  createFrameRoute} from '../port/independent/web/deep-frame-route.js'

const project='a'.repeat(32),path='/deep/'+project,module='b'.repeat(64),digest='c'.repeat(64)
const fingerprint='d'.repeat(64),supplier='e'.repeat(64),secondFingerprint='f'.repeat(64)
const rva='0x100',origin='Capstone 5',q='write_tile',imagebase='0x20000000000000'
const provider={module:supplier,rva:'0x220'}
const imported={symbol:q,version:'COLOR_1',library:'paint.so',status:'linked',target_mid:supplier,
  target_rva:provider.rva,thunk:'0x160',slot:'0x210',origin:'ELF',target_known:true,
  candidates:[{mid:supplier,rva:provider.rva,library:'paint.so',version:'COLOR_1',symbol:q,known_function:true}]}
const first={kind:'direct',module,source:rva,source_name:'draw',site:'0x104',address:'0x20000000000104',
  bytes:'e8 37 00 00 00',text:'call 0x20000000000140',origin,target:'0x140',name:'draw_cell',thunk:null,
  import:null,fingerprint}
const last={kind:'import',module,source:'0x140',source_name:'draw_cell',site:'0x143',address:'0x20000000000143',
  bytes:'e8 18 00 00 00',text:'call 0x20000000000160',origin,target:null,name:q,thunk:'0x160',
  import:imported,fingerprint:secondFingerprint}
const packet=()=>structuredClone({project,module,rva,digest,fingerprint,q,origin,status:'found',match:'name',partial:true,
  counts:{frames:2,edges:2,imports:1,skipped:1},limits:['static-only','single-image','incomplete'],
  steps:[first,last],gaps:[{module,rva,name:'draw',reason:'incomplete'}]})
function frame(step=first){
  const address='0x'+(BigInt(imagebase)+BigInt(step.source)).toString(16)
  return structuredClone({module,rva:step.source,address,digest,fingerprint:step.fingerprint,imagebase,origin,
    status:'preview',unwind:true,partial:true,limits:[],returns:[],
    candidate:{name:step.source_name,rva:step.source,address,status:'candidate'},
    extent:{rva:step.source,end:'0x'+(BigInt(step.source)+16n).toString(16),size:16,complete:false,origin:'FDE'},
    instructions:[{rva:step.site,address:step.address,mnemonic:'call',bytes:step.bytes,text:step.text}],
    edges:[{source:step.source,kind:step.kind,site:step.site,target:step.target,origin,name:step.name,import:step.import}]})
}
const options=(preview=frame())=>({preview,path,format:'ELF',architecture:'x86-64'})
const scope=()=>frameScope(options())

test('The local query is bound to one checked frame and stays out of URLs',()=>{
  assert.equal(frameQuery('  Draw Tile  '),'Draw Tile')
  assert.equal(frameQuery('0x000b'),'0x000b')
  for(const value of [null,0,'','  a ', 'a\nb','\u202eu2','0x','-0x1q','0x'+'a'.repeat(17),'x'.repeat(129)]){
    assert.equal(frameQuery(value),null)
  }
  for(const key of ['digest','fingerprint','extent','imagebase']){
    const data=frame()
    delete data[key]
    assert.equal(frameScope(options(data)),null)
  }
  for(const edit of [{format:'PE'},{architecture:'arm64'},{path:'/deep/x'}]){
    assert.equal(frameScope({...options(),...edit}),null)
  }
  const req=frameRequest(scope(),q)
  assert.equal(req.method,'POST')
  assert.equal(req.cache,'no-store')
  assert.deepEqual(JSON.parse(req.body),{module,rva,fingerprint,q})
})

test('Recorded first call and each later site must remain on the exact chain',()=>{
  const data=frameResult(scope(),packet(),q)
  assert.equal(data.steps.length,2)
  const direct={...packet(),steps:[first],q:'0x0140',match:'address'}
  assert.equal(frameResult(scope(),direct,direct.q).status,'found')
  assert.throws(()=>frameResult(scope(),{...direct,q:'0x141'},'0x141'))
  assert.throws(()=>frameResult(scope(),{...direct,q:'other'},'other'))
  for(const edit of [
    r=>r.module=supplier,r=>r.project='f'.repeat(32),r=>r.fingerprint=digest,r=>r.digest=fingerprint,
    r=>r.partial=false,r=>r.origin='elsewhere',r=>r.q='something',r=>r.match='contains',r=>r.limits=[],r=>r.counts.edges=1,
    r=>r.counts.imports=0,r=>r.counts.skipped=0,r=>r.steps[0].address='0x104',r=>r.steps[0].site='0x103',
    r=>r.steps[0].bytes='e8 38 00 00 00',r=>r.steps[0].text='call ?',r=>r.steps[0].fingerprint=digest,
    r=>r.steps[0].target='0x180',r=>r.steps[1].source='0x180',r=>r.steps[1].source_name='elsewhere',
    r=>r.steps[1].module=supplier,r=>r.steps[1].address='0x104',r=>r.steps[1].thunk='0x158',
    r=>r.steps[1].bytes='e8 17 00 00 00',r=>r.steps[1].name='unrelated',
    r=>r.gaps[0].module=supplier,r=>r.gaps[0].reason='unknown reason',r=>r.status='unknown',
    r=>r.steps=[],r=>r.steps.push(...r.steps,...r.steps,...r.steps)
  ]){
    const value=packet()
    edit(value)
    assert.throws(()=>frameResult(scope(),value,q),Error,String(edit))
  }
})

test('History stores an opaque marker. A site reopens only with matching bytes and edge',()=>{
  const value=packet()
  const {source,back}=frameLink(scope(),value,'site-1')
  assert.equal(source.rva,last.source)
  assert.equal(source.site,last.site)
  assert.equal(source.kind,'frame')
  assert.ok(!JSON.stringify({source,back}).includes(q))
  assert.ok(!JSON.stringify({source,back}).includes(last.bytes))
  assert.equal(frameMatches(path,source,frame(last),last.site),true)
  assert.equal(frameMatches(path,structuredClone(source),frame(last),last.site),false)
  assert.equal(frameMatches(path,source,frame(last),first.site),false)
  assert.equal(frameMatches(path+'c',source,frame(last),last.site),false)
  for(const edit of [
    x=>x.fingerprint=fingerprint,x=>x.rva='0x124',x=>x.module=supplier,x=>x.digest=fingerprint,
    x=>x.instructions[0].bytes='00',x=>x.instructions[0].text='other',x=>x.instructions[0].address='0x143',
    x=>x.edges[0].import.symbol='other',x=>x.edges[0].import.target_rva='0x100',
    x=>x.edges=[],x=>x.edges.push(x.edges[0])
  ]){
    const f=frame(last)
    edit(f)
    assert.equal(frameMatches(path,source,f,last.site),false,String(edit))
  }
  assert.equal(frameResume(scope(),back).data.q,q)
  assert.equal(frameResume(scope(),back).action,'site-1')
  assert.equal(frameResume(scope(),{}),null)
  assert.equal(frameResume(frameScope(options(frame(last))),back),null)
})

test('Only a unique linked and known provider is navigable, regardless of the name',()=>{
  assert.deepEqual(frameLink(scope(),packet(),'provider').provider,provider)
  for(const edit of [
    info=>info.status='possible',info=>info.status='ambiguous',info=>info.version='',
    info=>info.target_known=false,info=>info.candidates[0].known_function=false,
    info=>info.candidates[0].rva='0x221',info=>info.candidates[0].version='OTHER',
    info=>info.truncated=true,info=>info.candidates.push(info.candidates[0])
  ]){
    const value=packet()
    edit(value.steps[1].import)
    assert.throws(()=>frameLink(scope(),value,'provider'),Error,String(edit))
  }
  const unknown={...packet(),steps:[],status:'unknown',match:null,limits:[...packet().limits,'no-match']}
  assert.equal(frameResult(scope(),unknown,q).gaps.length,1)
  assert.throws(()=>frameLink(scope(),unknown,'provider'))
  assert.throws(()=>frameLink(scope(),unknown,'site-0'))
})

test('A verified versioned export without an engine entry can only open its catalog',()=>{
  const data=packet(),info=data.steps[1].import
  info.target_known=info.candidates[0].known_function=false
  assert.throws(()=>frameLink(scope(),data,'provider'))
  const link=frameLink(scope(),data,'catalog')
  assert.deepEqual(link.catalog,{id:supplier,name:'paint.so'})
  assert.equal(link.rva,provider.rva)
  assert.equal(link.provider,undefined)
  for(const edit of [
    i=>i.version='',i=>i.candidates[0].version='wrong',i=>i.candidates[0].known_function=true,
    i=>i.target_known=true,i=>i.candidates[0].library='other',i=>i.status='possible',
    i=>i.target_mid=module,i=>i.candidates.push(i.candidates[0])
  ]){
    const copy=structuredClone(data)
    edit(copy.steps[1].import)
    assert.throws(()=>frameLink(scope(),copy,'catalog'),Error,String(edit))
  }
})

function component(ru=false,back){
  const states=[],refs=[],effects=[],calls=[],moves=[],jumps=[]
  let n=0,r=0,k=0,writes=0
  const h=(type,p,...children)=>typeof type==='function'?type({...p,children}):{type,props:{...p,children}}
  function effect(fn,deps){
    const i=k++,last=effects[i]
    if(last&&last.deps.every((one,x)=>one===deps[x]))return
    last?.clean?.()
    effects[i]={deps,clean:fn()}
  }
  const React={createElement:h,Fragment:'fragment',useEffect:effect,useLayoutEffect:effect,useMemo:fn=>fn(),
    useState(value){
      const i=n++
      if(i===states.length)states.push(typeof value==='function'?value():value)
      return [states[i],next=>{
        states[i]=typeof next==='function'?next(states[i]):next
        writes++
      }]
    },
    useRef(value){const i=r++;return refs[i]||(refs[i]={current:value})}}
  const api=(url,opts)=>new Promise((resolve,reject)=>calls.push({url,opts,resolve,reject}))
  const Route=createFrameRoute(React,{t:(english,russian)=>ru?russian:english,tag:(k,props)=>({'data-deep':k,...props}),
    button:(label,onClick,props)=>h('button',{...props,onClick},label),api,number:x=>String(x),
    status:x=>x,ImportDetails:()=>null})
  const render=()=>{
    n=r=k=0
    return Route({...options(),selected:first.site,jump:(...args)=>jumps.push(args),
      route:{back,open:(...args)=>moves.push(args)}})
  }
  const all=(tree,fn)=>Array.isArray(tree)?tree.flatMap(t=>all(t,fn)):
    tree?.props?[...fn(tree.props)?[tree.props]:[],...all(tree.props.children,fn)]:[]
  const items=key=>all(render(),p=>p['data-deep']==='frame-'+key)
  const ui=key=>{
    const results=items(key)
    assert.equal(results.length,1,key)
    return results[0]
  }
  const request=()=>all(render(),p=>p.role==='search')[0].onSubmit({preventDefault(){}})
  const enter=value=>ui('query').onChange({target:{value}})
  function begin(value=q){
    ui('open').onClick()
    enter(value)
    return request()
  }
  return {ui,items,render,request,enter,begin,moves,jumps,calls,unmount:()=>effects.forEach(e=>e.clean?.()),
    writes:()=>writes}
}

test('Back restores the exact search locally, without another POST, and distinguishes a substring',async()=>{
  for(const ru of [true,false]){
    const one=component(ru)
    assert.equal(one.ui('open')['aria-expanded'],false)
    assert.equal(one.calls.length,0)
    const pending=one.begin('TILE')
    await one.request()
    assert.equal(one.calls.length,1)
    assert.equal(one.calls[0].url,path+'/frame-route')
    assert.equal(one.calls[0].opts.method,'POST')
    assert.equal(one.calls[0].opts.cache,'no-store')
    assert.deepEqual(JSON.parse(one.calls[0].opts.body),{module,rva,fingerprint,q:'TILE'})
    one.calls[0].resolve({...packet(),q:'TILE',match:'contains'})
    await pending
    const result=JSON.stringify(one.render())
    assert.match(result,ru?/Часть имени/:/Part of a name/)
    assert.match(result,ru?/Выполнение кода не подтверждено/:/Execution is unconfirmed/)
    assert.equal(one.ui('answer')['data-steps'],2)
    one.items('site')[0].onClick()
    assert.deepEqual(one.jumps,[[first.site,true]])
    one.items('site')[1].onClick()
    const [[link,selected]]=one.moves
    assert.equal(selected,first.site)
    assert.equal(link.source.site,last.site)
    assert.equal(JSON.stringify(link).includes('TILE'),false)
    one.unmount()
    const two=component(ru,link.back)
    assert.equal(two.ui('answer')['data-restored'],true)
    assert.equal(two.ui('query').value,'TILE')
    assert.equal(two.calls.length,0)
    two.ui('open').onClick()
    assert.equal(two.items('answer').length,0)
    assert.equal(frameResume(scope(),link.back),null)
  }
})

test('Editing, closing, stopping and changing frames discard in-flight searches',async()=>{
  for(const cancel of [ui=>ui.enter('different'),ui=>ui.ui('stop').onClick(),
    ui=>ui.ui('open').onClick(),ui=>ui.unmount()]){
    const ui=component()
    const request=ui.begin()
    cancel(ui)
    const writes=ui.writes()
    assert.equal(ui.calls[0].opts.signal.aborted,true)
    ui.calls[0].resolve(packet())
    await request
    assert.equal(ui.writes(),writes)
    assert.equal(ui.items('answer').length,0)
    assert.equal(ui.moves.length,0)
  }
  const old=component()
  const pending=old.begin()
  old.calls[0].reject({status:409})
  await pending
  assert.match(JSON.stringify(old.render()),/range changed/)
  assert.equal(old.items('site').length,0)
  assert.equal(old.calls.length,1)
})

test('Unknown and limited results give concrete gaps but never invent path steps',async()=>{
  for(const state of ['unknown','limited','unavailable']){
    const ui=component()
    const pending=ui.begin()
    ui.calls[0].resolve({...packet(),status:state,match:null,steps:[],limits:[...packet().limits,'no-match']})
    await pending
    assert.equal(ui.ui('answer')['data-status'],state)
    assert.equal(ui.ui('gap')['data-rva'],rva)
    assert.equal(ui.items('step').length,0)
    assert.equal(ui.items('provider').length,0)
    assert.equal(ui.items('target').length,0)
    assert.equal(ui.items('export').length,0)
  }
})
