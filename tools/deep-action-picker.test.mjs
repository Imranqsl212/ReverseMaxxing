// SPDX-License-Identifier: MIT
// Component checks with a small, explicitly controlled in-memory reader.
import test from 'node:test'
import assert from 'node:assert/strict'
import {createActionPicker} from '../port/independent/web/deep-action-picker.js'
import {callRows} from '../port/independent/web/deep-questions.js'
import {createCallContext} from '../port/independent/web/deep-call-context.js'

const project='a'.repeat(32),path='/deep/'+project,module='b'.repeat(64),digest='c'.repeat(64)
const scope={id:module,name:'Drawing'}
const tick=()=>new Promise(resolve=>setImmediate(resolve))
function row(i=0){
  const addr=n=>'0x'+(n+i*32).toString(16)
  return {module,module_name:scope.name,digest,source:addr(256),site:addr(258),address:addr(258),
    bytes:'e8 f9 00 00 00',text:'call',origin:'catalog',import:{
      symbol:'PrintPage',status:'possible',thunk:addr(512),slot:addr(768),origin:'ELF'}}
}
function reply(payload,items=[row()],other={}){
  return {project,...payload,selection_only:true,partial:true,items,limits:[],modules:1,processed:1,
    status:'indexed',total:items.length,start:1,start_cursor:'initial',next:null,...other}
}
function names({module,symbol,anchors,selection},extra='WriteSection'){
  return {module,symbol,anchors,selection,digest,project,selection_only:true,global_unique:null,partial:true,
    verified:[],bindings:{},
    coverage:{status:'indexed',imports:'available',skipped:0,limited:1,clipped:0,omitted:0,
      neighbors_clipped:false,options_clipped:false},
    inventory:{scope:'input-inventory',status:'supported',value:{reason:'no-run-record'},reason:'only-static-images',files:2},
    options:[{symbol:'start_job',owner:selection.owner,site:selection.site,exported:true},
      {symbol:extra,owner:selection.owner,site:selection.site,exported:true}],
    result:{status:'unknown',scope:'static-path',partial:true,provider:null,role:null,
      path:[],witnesses:[],candidates:[],reason:'select-anchors'}}
}

function picker({ru=false,initial='',saved,returned}={}){
  const states=[],refs=[],effects=[],requests=[]
  let n=0,r=0,e=0,writes=0
  const h=(type,props,...children)=>typeof type==='function'?type({...props,children}):{type,props:{...props,children}}
  const React={createElement:h,Fragment:'fragment',useState(value){
    const i=n++
    if(states.length===i)states.push(typeof value==='function'?value():value)
    return [states[i],next=>{
      states[i]=typeof next==='function'?next(states[i]):next
      writes++
    }]
  },useRef(value){const i=r++;return refs[i]||(refs[i]={current:value})},useLayoutEffect(fn,deps){
    const i=e++,prev=effects[i]
    if(prev&&prev.deps.every((x,j)=>x===deps[j]))return
    prev?.clean?.()
    effects[i]={deps,clean:fn()}
  }}
  const api=(url,{method,body,signal,cache})=>{
    assert.equal(method,'POST')
    assert.equal(cache,'no-store')
    return new Promise((resolve,reject)=>requests.push({url,payload:JSON.parse(body),signal,resolve,reject}))
  }
  const type=createActionPicker(React,{api,t:(en,local)=>ru?local:en,number:String,status:String,callRows,
    tag:(key,p)=>({'data-deep':key,...p}),button:(label,onClick,p)=>h('button',{...p,onClick},label),
    Failure:({error})=>error?h('div',{role:'alert','data-deep':'action-failed'},error.deepProblem):null,
    Modes:()=>null,previewText:t=>t,CallContext:props=>h('article',{'data-deep':'action-context',props})})
  const render=()=>{
    n=r=e=0
    return type({path,initial,saved,returned,scopeOption:scope,catalog:()=>assert.fail(),select:()=>assert.fail()})
  }
  const find=(tree,k)=>Array.isArray(tree)?tree.flatMap(v=>find(v,k)):tree?.props?
    [...tree.props['data-deep']==='action-'+k?[tree.props]:[],...find(tree.props.children,k)]:[]
  const all=k=>find(render(),k)
  const one=k=>{const list=all(k);assert.equal(list.length,1,k);return list[0]}
  const click=(k,i=0)=>{const item=all(k)[i];assert.ok(item,k);assert.ok(!item.disabled,k);return item.onClick()}
  const submit=()=>one('form').onSubmit({preventDefault(){}})
  const typeText=value=>one('query').onChange({target:{value}})
  const dispose=()=>effects.forEach(effect=>effect.clean?.())
  return {requests,click,submit,all,one,typeText,render,dispose,count:()=>writes}
}

test('Typing and toggling filters never issue requests. Only enabled groups are sent on submit',async()=>{
  for(const ru of [false,true]){
    const api=picker({ru})
    assert.equal(api.one('submit').disabled,true)
    api.typeText('not_in_vocabulary')
    assert.equal(api.one('submit').disabled,true)
    api.typeText(ru?'Печать страницы · extra':'Print a page · extra')
    assert.deepEqual(api.all('term').map(b=>b['data-word']),['print','page'])
    assert.ok(api.all('term').every(b=>b['aria-pressed']))
    api.click('scope')
    api.click('term',1)
    assert.equal(api.requests.length,0)
    api.submit()
    assert.equal(api.requests.length,1)
    const first=api.requests[0]
    assert.equal(first.url,path+'/action-calls')
    assert.deepEqual(first.payload,{groups:[['print','spool']],module,cursor:null,limit:24})
    first.resolve(reply(first.payload))
    await tick()
    assert.equal(api.one('results')['data-partial'],true)
    assert.equal(api.one('near').disabled,true)
    assert.equal(api.all('context').length,0)
    api.click('site')
    assert.equal(api.one('near').disabled,false)
    assert.equal(api.requests.length,1)
    api.click('near')
    assert.equal(api.requests[1].url,path+'/call-context')
    assert.deepEqual(api.requests[1].payload,{module,symbol:'PrintPage',anchors:[],
      selection:{owner:'0x100',site:'0x102',thunk:'0x200'}})
    const data=names(api.requests[1].payload)
    api.requests[1].resolve(data)
    await tick()
    const checked=api.one('context').props
    assert.deepEqual(checked.prepared,data)
    assert.equal(checked.context,undefined)
    assert.equal(checked.guide(data.options).get('start_job').label,ru?'Начало':'Begin')
    const marker=checked.capture()
    assert.deepEqual(marker.question.action,{keys:['print'],cursor:'initial',trail:[],scope})
    assert.equal(JSON.stringify(marker).includes('extra'),false)
    assert.equal(api.requests.length,2)
    api.click('back')
    assert.equal(api.one('site')['aria-pressed'],true)
  }
})

test('A site set exposes separate neighbourhoods and a single explicit target. Page moves clear earlier choices',async()=>{
  const api=picker({initial:'print page'})
  api.submit()
  api.requests[0].resolve(reply(api.requests[0].payload,[row(),row(1),row(2),row(3)],{total:5,next:'second'}))
  await tick()
  assert.deepEqual(api.all('site').map(r=>r.tabIndex),[0,-1,-1,-1])
  const controls=api.all('site')
  const focused=[]
  const shell=api.one('picker')
  const nodes=controls.map((item,i)=>({focus(){item.onFocus();focused.push(i)}}))
  shell.ref.current={querySelectorAll:()=>nodes}
  for(const [at,key] of [[0,'ArrowDown'],[1,'End'],[3,'ArrowUp'],[2,'Home']]){
    let handled=false
    controls[at].onKeyDown({key,currentTarget:nodes[at],preventDefault(){handled=true}})
    assert.ok(handled)
  }
  assert.deepEqual(focused,[1,3,2,0])
  for(const i of [0,1,2])api.click('site',i)
  assert.equal(api.all('site')[3].disabled,true)
  assert.deepEqual(api.all('site').map(r=>r.tabIndex),[-1,-1,0,-1])
  api.click('near')
  for(const i of [0,1,2]){
    assert.equal(api.requests.length,i+2)
    const req=api.requests[i+1]
    assert.equal(req.payload.selection.site,row(i).site)
    assert.deepEqual(req.payload.anchors,[])
    req.resolve(names(req.payload,'part_'+i))
    await tick()
  }
  assert.equal(api.all('choose').length,3)
  assert.equal(api.all('context').length,0)
  api.click('choose',2)
  const current=api.one('context').props
  assert.equal(current.row.site,row(2).site)
  assert.equal(current.prepared.options[1].symbol,'part_2')
  api.click('compare')
  assert.equal(api.all('context').length,0)
  api.click('back')
  api.click('next')
  const next=api.requests[4]
  assert.equal(next.payload.cursor,'second')
  next.resolve(reply(next.payload,[row(4)],{start:5,start_cursor:'second',total:5}))
  await tick()
  assert.equal(api.one('site')['aria-pressed'],false)
  api.click('previous')
  assert.equal(api.requests[5].payload.cursor,'initial')
  api.dispose()
})

test('Leaving or editing the panel aborts reads. Out-of-order replies have no effect',async()=>{
  const api=picker({initial:'print page'})
  api.submit()
  const old=api.requests[0]
  api.typeText('print')
  assert.equal(old.signal.aborted,true)
  api.submit()
  const live=api.requests[1]
  live.resolve(reply(live.payload,[row(1)]))
  await tick()
  const stable=api.count()
  old.resolve(reply(old.payload))
  await tick()
  assert.equal(api.count(),stable)
  assert.equal(api.one('site')['data-site'],row(1).site)
  api.click('site')
  api.click('near')
  const pending=api.requests[2]
  api.dispose()
  assert.equal(pending.signal.aborted,true)
  const last=api.count()
  pending.resolve(names(pending.payload))
  await tick()
  assert.equal(api.count(),last)
})

test('Cancellation, retry and mixed responses cannot enable a path check on the wrong row',async()=>{
  const api=picker({initial:'print'})
  api.submit()
  api.requests[0].resolve(reply(api.requests[0].payload,[row(),row(1)]))
  await tick()
  api.click('site')
  api.click('site',1)
  api.click('near')
  api.click('cancel')
  const prior=api.requests[1]
  assert.ok(prior.signal.aborted)
  api.click('retry')
  prior.resolve(names(prior.payload))
  await tick()
  assert.equal(api.requests.length,3)
  api.requests[2].resolve(names(api.requests[2].payload))
  await tick()
  assert.equal(api.requests.length,4)
  api.requests[3].resolve(names(prior.payload))
  await tick()
  assert.equal(api.one('failed').role,'alert')
  assert.equal(api.all('context').length,0)
  assert.equal(api.all('choose').length,0)
  api.typeText('print again')
  assert.equal(api.all('site').length,0)
  api.submit()
  api.requests[4].reject({status:409})
  await tick()
  assert.deepEqual(api.one('failed').children,['identity'])
})

test('Back uses the captured page and exact row but does not recheck a path or restore an answer',async()=>{
  const saved={keys:['print','page'],cursor:'held',trail:['older'],scope}
  const returned={key:[project,module,digest,'0x100','0x102','0x200','PrintPage'].join(':'),anchors:['First','Second']}
  for(const mismatch of [false,true]){
    const api=picker({saved,returned})
    api.render()
    assert.equal(api.requests.length,1)
    const request=api.requests[0]
    assert.equal(request.payload.cursor,'held')
    request.resolve(reply(request.payload,[row(mismatch?1:0)],{start_cursor:'held'}))
    await tick()
    if(mismatch){
      assert.equal(api.all('context').length,0)
      assert.equal(api.one('failed').role,'alert')
    }else{
      const context=api.one('context').props
      assert.deepEqual(context.context,returned)
      assert.equal(context.prepared,undefined)
      assert.deepEqual(context.capture().question.action,saved)
    }
    assert.equal(api.requests.length,1)
  }
})

test('Back restores the comparison set by exact site, without replaying suggestions or path answers',async()=>{
  const first=picker({initial:'print page'})
  first.submit()
  const locations=[row(),row(1),row(2)]
  first.requests[0].resolve(reply(first.requests[0].payload,locations))
  await tick()
  const order=[2,0,1]
  for(const i of order)first.click('site',i)
  first.click('near')
  for(let i=1;i<=3;i++){
    const req=first.requests[i]
    req.resolve(names(req.payload))
    await tick()
  }
  first.click('choose',1)
  const state=first.one('context').props
  const saved=state.capture().question.action
  const returned={key:[project,module,digest,'0x100','0x102','0x200','PrintPage'].join(':'),
    anchors:['Start','Finish']}
  assert.equal(saved.sites?.length,3)
  assert.equal(saved.sites[1],returned.key)
  assert.ok(!JSON.stringify(saved).includes('WriteSection'))
  first.dispose()
  for(const changed of [false,true]){
    const ui=picker({saved,returned})
    ui.render()
    const query=ui.requests[0]
    query.resolve(reply(query.payload,changed?[row(),row(1),row(3)]:locations))
    await tick()
    assert.deepEqual(ui.one('context').props.context,returned)
    assert.equal(ui.one('context').props.prepared,undefined)
    assert.equal(ui.requests.length,1)
    assert.equal(ui.all('missing-sites').length,Number(changed))
    ui.click('compare')
    const kept=changed?[0,1]:order
    for(const [index,i] of kept.entries()){
      const req=ui.requests[1+index]
      assert.equal(req.payload.selection.site,row(i).site)
      assert.deepEqual(req.payload.anchors,[])
      req.resolve(names(req.payload))
      await tick()
    }
    assert.equal(ui.all('choose').length,kept.length)
    ui.click('choose',kept.indexOf(0))
    assert.deepEqual(ui.one('context').props.context,returned)
    ui.click('back')
    assert.deepEqual(ui.all('site').map(x=>x['aria-pressed']),changed?[true,true,false]:[true,true,true])
    assert.equal(ui.requests.length,1+kept.length)
    ui.dispose()
  }
})

test('History returns focus to the selected action without taking it back from a user who moved',async t=>{
  const saved={keys:['print'],cursor:'held',trail:[],scope}
  const returned={key:[project,module,digest,'0x100','0x102','0x200','PrintPage'].join(':'),anchors:['First','Second']}
  const original=globalThis.document
  t.after(()=>{if(original===undefined)delete globalThis.document;else globalThis.document=original})
  const owner={},other={}
  const item=(key,host=owner)=>({dataset:{deep:key},closest:sel=>sel==='.dpa-content'?host:null,
    focus(){document.activeElement=this}})
  const cancel=item('action-cancel'),title=item('action-selected')
  const content={contains:el=>el===cancel||el===title,closest:sel=>sel==='.dpa-content'?owner:null,
    querySelector:sel=>({'[data-deep=action-cancel]':cancel,'[data-action-focus]':title})[sel]}
  for(const [start,move,transfer] of [[item('back'),false,true],[item('forward'),false,true],
      [item('back'),true,true],[item('back',other),false,false],[item('show-overview'),false,false]]){
    globalThis.document={activeElement:start,body:{}}
    const ui=picker({saved,returned})
    ui.one('picker').ref.current=content
    ui.render()
    assert.equal(document.activeElement,transfer?cancel:start,'while loading the captured page')
    const outside=item('show-function')
    if(move)outside.focus()
    const [request]=ui.requests
    request.resolve(reply(request.payload,[row()],{start_cursor:'held'}))
    await tick()
    ui.render()
    assert.equal(document.activeElement,move?outside:transfer?title:start,'after restoring names')
    assert.equal(ui.requests.length,1)
    ui.dispose()
  }
})

test('An already prepared call picker still checks the exact document and never preselects evidence',()=>{
  const [current]=callRows(reply({},[row()]))
  const request={module,symbol:current.info.symbol,anchors:[],
    selection:{owner:current.source,site:current.site,thunk:current.info.thunk}}
  const render=prepared=>{
    const seen=[]
    const h=(type,props,...children)=>{
      if(props?.['data-deep'])seen.push(props)
      return typeof type==='function'?type(props):{props,children}
    }
    const React={createElement:h,Fragment:'fragment',useState:init=>[typeof init==='function'?init():init,assert.fail],
      useRef:value=>({current:value}),useLayoutEffect:()=>{}}
    const Context=createCallContext(React,{api:assert.fail,t:en=>en,number:String,
      button:(text,onClick,p)=>h('button',{...p,onClick},text),tag:(key,p)=>({'data-deep':key,...p})})
    Context({path,row:current,active:true,prepared,renderSave:assert.fail})
    return name=>seen.filter(p=>p['data-deep']==='context-'+name)
  }
  const good=render(names(request))
  assert.equal(good('option').length,2)
  assert.equal(good('check')[0].disabled,true)
  assert.equal(good('remove').length,0)
  assert.equal(good('answer').length,0)
  for(const mutate of [
    r=>r.digest=module,r=>r.selection.site='0x123',r=>r.project='c'.repeat(32),r=>r.anchors=['first','last'],
    r=>r.result.status='supported',r=>r.options.push({...r.options[0]})
  ]){
    const wrong=structuredClone(names(request))
    mutate(wrong)
    const view=render(wrong)
    assert.equal(view('error').length,1)
    for(const kind of ['option','check','site','witness','answer'])assert.equal(view(kind).length,0)
  }
})
