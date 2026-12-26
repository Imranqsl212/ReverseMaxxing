// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import test from 'node:test'
import {contextScope,contextRequest,contextAnswer,contextChoices,contextReturn,contextSaved,
  createCallContext} from '../port/independent/web/deep-call-context.js'
import {savedCallRows,openedCall,savedReceipt,createCallChecks} from '../port/independent/web/deep-call-checks.js'
import {createQuestions} from '../port/independent/web/deep-questions.js'

const project='a'.repeat(32),path='/deep/'+project,module='b'.repeat(64),digest='c'.repeat(64)
const supplier='d'.repeat(64),fingerprint='e'.repeat(64),origin='Capstone 5.0.9'
const symbol='open_picture',anchors=['finish_picture','write_rows']
const selection={owner:'0x100',site:'0x102',thunk:'0x200'}
const provider={module:supplier,library:'drawing.so',symbol,version:'',rva:'0x323'}
const row={module,digest,module_name:'paint',site:selection.site,source:selection.owner,
  bytes:'e8 f9 00 00 00',info:{symbol,thunk:selection.thunk,status:'possible',library:'',version:'',
    candidates:[provider],truncated:false}}
const req={module,symbol,anchors,selection}
const scope=contextScope(path,row)
const frame=owner=>({owner,origin,fingerprint})
const source={module,digest,project,symbol,selection,selection_only:true,global_unique:null,partial:true,
  inventory:{scope:'input-inventory',status:'supported',value:{reason:'no-run-record'},reason:'only-static-images',files:2},
  coverage:{status:'indexed',imports:'available',skipped:1,limited:2,clipped:3,omitted:4,
    neighbors_clipped:true,options_clipped:false}}
const limits=['static-path-only','branch-feasibility-unknown','runtime-provider-unknown','call-returns-unverified']
const unresolved={status:'unknown',scope:'static-path',partial:true,provider:null,role:null,
  path:[],witnesses:[],candidates:[],reason:'select-anchors'}
const suggestion=(name,site,exported=true)=>({symbol:name,owner:'0x140',site,exported})
const first=()=>structuredClone({...source,anchors:[],verified:[],result:unresolved,bindings:{},
  options:[suggestion('write_rows','0x14a'),suggestion('finish_picture','0x159'),
    suggestion('empty_case','0x175',false)]})
const witness=(symbol,site,bytes,target,rva)=>({symbol,owner:'0x140',site,bytes,target,binding:'linked',focus:false,
  provider:{symbol,module:supplier,library:'drawing.so',version:'DRAW_1',rva}})
const steps=[
  {owner:'0x100',start:'0x100',end:'0x102',kind:'call',next:'0x107'},
  {owner:'0x100',start:'0x107',end:'0x109',kind:'if',next:'0x115'},
  {owner:'0x100',start:'0x115',end:'0x121',kind:'call',next:'0x140'},
  {owner:'0x140',start:'0x140',end:'0x143',kind:'call',next:'0x148'},
  {owner:'0x140',start:'0x148',end:'0x159',kind:'call',next:null}
]
const records=[
  {owner:'0x100',site:'0x102',bytes:row.bytes,target:'0x200',symbol,provider,binding:'possible',focus:true},
  witness('write_rows','0x143','e8 d0 00 00 00','0x218','0x400'),
  witness('finish_picture','0x159','e8 d8 00 00 00','0x236','0x424')
]
const selected=()=>structuredClone({...source,anchors,verified:[frame('0x100'),frame('0x140')],options:[],
  bindings:{open_picture:'possible',write_rows:'linked',finish_picture:'linked'},
  result:{...unresolved,status:'supported',reason:'single-static-context',role:{role:'selected',emitter:module,site:'0x102',symbol},
    candidates:['0x102'],provider,witnesses:records,path:steps,limits}})
const unknown=()=>({...selected(),result:{...unresolved,candidates:['0x102'],limits,status:'candidate',reason:'missing-anchor'}})
const returned={key:scope.key,anchors}
const saved=()=>structuredClone({project,digest,request:req})

test('Saved path selects one project, document, digest and exact instruction on reopening',()=>{
  const id='9'.repeat(64)
  const record={...saved(),id,status:'supported',updated:1,stale:false}
  const listed=item=>savedCallRows(path,{items:[item],next:null})
  assert.deepEqual(listed(record),[record])
  for(const change of [x=>x.project='0'.repeat(32),x=>x.request.anchors.push(x.request.symbol),
    x=>x.request.selection.site='0xff',x=>x.digest='?',x=>x.status='executed',x=>x.request.anchors[0]='\n']){
    const value=structuredClone(record)
    change(value)
    assert.throws(()=>listed(value),{deepProblem:'identity'})
  }
  assert.throws(()=>savedCallRows(path,{items:[record,record],next:null}),{deepProblem:'identity'})
  const copy={...record,page:{items:[row],total:1,next:null}}
  const open=value=>openedCall(path,id,value,p=>p.items)
  assert.deepEqual(open(copy).context,{key:scope.key,anchors})
  for(const other of [{...copy,id:digest},{...copy,digest:module},{...copy,project:'1'.repeat(32)},
    {...copy,page:{...copy.page,items:[{...row,module:digest}]}},{...copy,page:{...copy.page,total:2}}]){
    assert.throws(()=>open(other),{deepProblem:'identity'})
  }
  const answer={project,token:fingerprint,result:{status:'unknown'}}
  const receipt={project,token:fingerprint,id,status:'unknown'}
  assert.equal(savedReceipt(path,answer,receipt),true)
  for(const replace of [{project:'1'.repeat(32)},{status:'supported'},{token:'x'},{id:null}]){
    assert.equal(savedReceipt(path,answer,{...receipt,...replace}),false)
  }
})

test('Background work flags an earlier answer without restarting a stopped question or taking focus',async()=>{
  const view={question:{request:{kind:'return',query:'Canvas'}}}
  const pending=[],slots=[],effects=[],events=[]
  let index,answer,cancel
  const h=(type,props)=>{
    if(type.name==='Answer')answer=props
    if(type.name==='Form')props.input.current={focus:()=>events.push('focus')}
    if(props?.['data-deep']==='cancel-question')cancel=props.onClick
  }
  const React={createElement:h,Fragment:'fragment',
    useRef(value){return slots[index++]??={current:value}},
    useState(value){
      const i=index++
      if(!(i in slots))slots[i]=typeof value==='function'?value():value
      return [slots[i],update=>{slots[i]=typeof update==='function'?update(slots[i]):update}]
    },
    useEffect(fn,deps){
      const i=index++,previous=effects[i]
      if(previous&&deps.every((d,j)=>previous.deps[j]===d))return
      previous?.stop?.()
      effects[i]={deps,stop:fn()}
    }}
  const Questions=createQuestions(React,{
    api:(url,{signal})=>new Promise(resolve=>pending.push({url,signal,resolve})),
    t:v=>v,busy:()=>null,Failure:()=>null,tag:(name,p)=>({...p,'data-deep':name}),
    button:(label,onClick,p)=>h('button',{...p,onClick})})
  const render=progress=>{
    index=0
    answer=cancel=null
    Questions({view,path,revision:'bodies',progress,working:true})
  }
  const response={status:'unknown',claim:'Pending',scope:'Canvas',
    anchors:[],steps:[],links:[],alternatives:[],limits:[],token:digest}
  render('0')
  assert.equal(pending[0].url,path+'/question')
  pending[0].resolve(response)
  await Promise.resolve()
  render('0')
  assert.equal(answer.behind,false)
  render('8')
  assert.equal(answer.behind,true)
  assert.equal(pending.length,1)
  answer.retry()
  assert.deepEqual(events,['focus'])
  render('8')
  assert.equal(pending.length,2)
  cancel()
  assert.deepEqual(events,['focus','focus'])
  assert.equal(pending[1].signal.aborted,true)
  pending[1].resolve(response)
  await Promise.resolve()
  render('16')
  assert.equal(answer,null)
  assert.equal(cancel,null)
  assert.equal(pending.length,2)
  for(const effect of effects)effect?.stop?.()
})

test('Selecting an already open saved path requests fresh detail without duplicating workspace history',()=>{
  const id='9'.repeat(64),view={question:null},slots=[]
  let i,mode,open,toggle,detail
  const h=(type,props)=>{
    if(type.name==='Checks')open=props.open
    if(type.name==='Reopen')detail=props
    if(props?.['data-deep']==='saved-questions')toggle=props.onClick
  }
  const React={createElement:h,Fragment:'fragment',useRef:()=>({}),useEffect(){},
    useState(value){
      const k=i++
      if(k===slots.length)slots.push(typeof value==='function'?value():value)
      return [slots[k],v=>{slots[k]=v}]
    }}
  const Questions=createQuestions(React,{t:v=>v,Failure:()=>null,tag:(name,p)=>({...p,'data-deep':name}),
    button:(label,onClick,p)=>h('button',{...p,onClick})})
  const go=(patch,m)=>{Object.assign(view,patch);mode=m}
  function render(callRevision){
    i=0
    Questions({view,path,revision:'fixed',callRevision,modules:[],go})
  }
  function select(){
    render('a')
    toggle()
    render('a')
    open(id,'expected')
    render('a')
    return detail
  }
  const first=select()
  assert.equal(mode,'push')
  const second=select()
  assert.equal(mode,'replace')
  assert.notEqual(first.key,second.key)
  render('b')
  assert.equal(detail.key,second.key)
  assert.notEqual(detail.revision,second.revision)
})

test('Saved call detail must match the selected list entry even when its own row is internally consistent',()=>{
  const id='9'.repeat(64)
  const item={...saved(),id,status:'supported',updated:1,stale:false}
  const original={...item,page:{items:[row],total:1,next:null}}
  let data,click,picked,opened,error,read
  const h=(type,props,...children)=>{
    if(typeof type==='function')return type(props)
    if(props?.['data-deep']==='reopen-call-check')click=props.onClick
    return {type,props,children}
  }
  const React={createElement:h,Fragment:'fragment',useState:v=>[v,()=>{}]}
  const {Checks,Reopen}=createCallChecks(React,{
    t:value=>value,tag:(key,p)=>({'data-deep':key,...p}),
    button:(label,onClick,p)=>h('button',{...p,onClick},label),
    Failure:props=>{error=props.error},CallContext:props=>{opened=props},
    useRead:(url,options)=>{read={url,options};return {data}},callRows:p=>p.items
  })
  const pick=record=>{
    data={items:[record],next:null}
    click=null
    Checks({path,revision:1,open:(id,expected)=>{picked={id,expected}}})
    click()
    return picked
  }
  const show=(choice,reply)=>{
    data=reply
    opened=error=null
    Reopen({path,...choice,revision:'page-2'})
  }
  const choice=pick(item)
  show(choice,original)
  assert.deepEqual(opened.context,returned)
  assert.equal(read.options?.revision,'page-2')
  show(choice,{...original,revision:digest})
  assert.equal(opened.generation,digest)
  show(choice,{...original,revision:'bad'})
  assert.equal(error?.deepProblem,'identity')
  assert.equal(opened,null)
  const otherSite=structuredClone(original)
  otherSite.request.selection.site=otherSite.page.items[0].site='0x103'
  otherSite.page.items[0].bytes='e8 f8 00 00 00'
  assert.ok(contextSaved(path,otherSite.page.items[0],otherSite))
  show(choice,otherSite)
  assert.equal(error?.deepProblem,'identity','another valid instruction replaced the selected call')
  assert.equal(opened,null)
  for(const change of [
    v=>v.request.anchors[0]='new_name',
    v=>v.digest=v.page.items[0].digest=supplier,
    v=>v.request.module=v.page.items[0].module=supplier,
    v=>v.request.symbol=v.page.items[0].info.symbol='open_another_picture',
    v=>v.request.selection.owner=v.page.items[0].source='0x101',
    v=>{
      v.request.selection.thunk=v.page.items[0].info.thunk='0x201'
      v.page.items[0].bytes='e8 fa 00 00 00'
    }
  ]){
    const altered=structuredClone(original)
    change(altered)
    assert.ok(contextSaved(path,altered.page.items[0],altered))
    show(choice,altered)
    assert.equal(error?.deepProblem,'identity')
    assert.equal(opened,null)
    show(pick(altered),original)
    assert.equal(error?.deepProblem,'identity','a different list item was selected')
    assert.equal(opened,null)
  }
  show({id},original)
  assert.equal(error?.deepProblem,'identity')
  assert.equal(opened,null)
  const stale=structuredClone(original)
  stale.stale=true
  stale.request.anchors.reverse()
  show(choice,stale)
  assert.deepEqual(opened.context.anchors,stale.request.anchors)
  assert.deepEqual(opened.capture().question,{check:id,expected:choice.expected})
  assert.equal(typeof choice.expected,'string')
})

test('The selected site requires an image digest, one exact symbol and a matching local instruction',()=>{
  for(const edit of [{digest:undefined},{digest:module+'z'},{module:project},{source:'0x1023'},{source:'0x0100'},
    {site:'0x101'},{site:'-0x2'},{bytes:'e8 00 00 00 00'},{bytes:'e8 f9 00 00'},
    {info:{...row.info,symbol:'open picture'}},{info:{...row.info,thunk:'0x210'}}]){
    assert.equal(contextScope(path,{...row,...edit}),null)
  }
  assert.equal(contextScope(path+'/other',row),null)
  const high={...row,site:'0x20000000000102',source:'0x20000000000100',info:{...row.info,thunk:'0x20000000000200'}}
  assert.ok(contextScope(path,high))
  assert.equal(contextScope(path,{...high,site:'0x20000000000103'}),null)
  for(const extra of [[],anchors,['a','_$2-.$+@~03'],['a','b','c','d','e','f']]){
    const opts=contextRequest(scope,extra)
    assert.equal(opts.method,'POST')
    assert.equal(opts.cache,'no-store')
    assert.deepEqual(JSON.parse(opts.body),{...req,anchors:extra})
  }
  for(const values of [null,['a'],['a','a'],['','b'],[symbol,'b'],['a','b','c','d','e','f','g'],
    ['a','b'.repeat(161)],['a',' X'],['a','ui\n'],['a','?'],['a','-X'],['a','\u202ex'],['a',{}]]){
    assert.throws(()=>contextRequest(scope,values))
  }
})

test('Suggestions filter on spelling only and cannot supply evidence for a different site',()=>{
  const {data,links}=contextAnswer(scope,[],first())
  assert.deepEqual(links,[])
  const choose=(q,picked=[])=>contextChoices(scope,data.options,picked,q)
  assert.equal(choose('ROW').items[0].site,'0x14a')
  assert.equal(choose('write_ROWS').manual,true)
  assert.equal(choose('write_rows').manual,false)
  assert.equal(choose('unlisted').manual,true)
  assert.equal(choose(symbol).problem,'duplicate')
  assert.equal(choose('write_rows',anchors).items.length,0)
  assert.equal(choose('write_rows',anchors).problem,'duplicate')
  assert.equal(choose('other name').problem,'format')
  assert.equal(choose('x',['a','b','c','d','e','f']).problem,'maximum')
  for(const corrupt of [
    d=>d.options[0].symbol=symbol,d=>d.options[0].site='0x50',d=>d.options[0].exported=1,
    d=>d.options.push(d.options[0]),d=>d.options=Array(129).fill(d.options[0]),d=>d.options[0].symbol='',
    d=>d.verified.push(frame('0x140')),d=>d.result.status='candidate',d=>d.bindings={open_picture:'possible'}
  ]){
    const choice=first()
    corrupt(choice)
    assert.throws(()=>contextAnswer(scope,[],choice),Error,String(corrupt))
  }
  const result=contextAnswer(scope,anchors,selected())
  assert.deepEqual(result.links.map(link=>link.witness?.site||link.transfer.end),['0x102','0x121','0x143','0x159'])
  assert.equal(result.links[1].transfer.next,'0x140')
})

test('Only one project, digest and selected call may supply names, paths or saved parameters',()=>{
  const edits=[
    d=>d.project='f'.repeat(32),d=>d.module=supplier,d=>d.digest=module,d=>d.symbol='other',
    d=>d.selection.site='0x110',d=>d.selection.owner='0x111',d=>d.selection.thunk='0x201',
    d=>d.selection=null,d=>d.selection_only=false,d=>d.global_unique=true,d=>d.partial=false,
    d=>d.anchors.push(symbol),d=>d.result.scope='all',d=>d.result.partial=false,
    d=>d.inventory.scope='other',d=>d.inventory.value.reason='ran',d=>d.inventory.files=0,
    d=>d.coverage.imports='complete',d=>d.coverage.limited=-1,d=>d.coverage.neighbors_clipped='no'
  ]
  for(const corrupt of edits){
    for(const packet of [first,selected,unknown]){
      const value=packet()
      corrupt(value)
      assert.throws(()=>contextAnswer(scope,packet===first?[]:anchors,value),Error,String(corrupt))
    }
  }
  assert.deepEqual(contextSaved(path,row,saved()),returned)
  assert.deepEqual(contextReturn(scope,returned),anchors)
  for(const corrupt of [
    o=>o.project='f'.repeat(32),o=>o.digest=supplier,o=>o.request.selection.site='0x333',o=>o.request.module=digest,
    o=>o.request.selection.thunk='0x301',o=>o.request.selection.owner='0x111',o=>o.request.symbol='X',
    o=>o.request.anchors=[],o=>o.request.anchors.push(symbol),o=>o.request.selection=null,o=>o.request=null
  ]){
    const record=saved()
    corrupt(record)
    assert.equal(contextSaved(path,row,record),null,String(corrupt))
  }
  assert.deepEqual(contextReturn(contextScope(path,{...row,digest:module}),returned),[])
  assert.deepEqual(contextReturn(scope,{...returned,anchors:[symbol,'a']}),[])
  assert.deepEqual(contextReturn(contextScope('/deep/'+'f'.repeat(32),row),returned),[])
})

test('A disconnected path, a false hop or mixed supplier evidence suppresses the entire answer',()=>{
  for(const corrupt of [
    d=>d.anchors.reverse(),d=>d.options.push(first().options[0]),d=>d.verified.pop(),d=>d.verified[1].owner='0x100',
    d=>d.verified[1].fingerprint='bad',d=>d.result.role.role='all',d=>d.result.role.emitter=supplier,
    d=>d.result.role.site='0x110',d=>d.result.role.symbol='wrong',d=>d.result.status='candidate',
    d=>d.result.candidates=[],d=>d.result.reason='no-static-path',d=>d.result.limits.pop(),
    d=>d.result.limits[1]='static-path-only',d=>d.result.provider.module=module,d=>d.result.provider.rva='0x421',
    d=>d.bindings.open_picture='linked',d=>d.bindings.other='unknown',d=>d.result.witnesses.reverse(),
    d=>d.result.witnesses[0].focus=false,d=>d.result.witnesses[0].site='0x144',
    d=>d.result.witnesses[0].target='0x201',d=>d.result.witnesses[1].owner='0x100',
    d=>d.result.witnesses[1].bytes='e8 d9 00 00 00',d=>d.result.witnesses[1].symbol='other',
    d=>d.result.witnesses[1].provider.symbol='other',d=>d.result.witnesses[2].provider.version='',
    d=>d.result.witnesses[1].provider.module=module,d=>d.result.witnesses[1].binding='possible',
    d=>d.result.witnesses[2].provider.rva='0xGG',d=>d.result.witnesses.pop(),d=>d.result.path.pop(),
    d=>d.result.path[0].start='0x101',d=>d.result.path[0].kind='jump',d=>d.result.path[1].start='0x108',
    d=>d.result.path[1].kind='flow',d=>d.result.path[2].kind='if',d=>d.result.path[2].next='0x141',
    d=>d.result.path[2].owner='0x140',d=>d.result.path[2].start='0x100',
    d=>{d.result.path[1].next='0x108';d.result.path[2].start='0x108'},
    d=>d.result.path[3].end='0x14a',d=>d.result.path[4].next='0x160',
    d=>d.result.path=Array(513).fill(steps[0])
  ]){
    const reply=selected()
    corrupt(reply)
    assert.throws(()=>contextAnswer(scope,anchors,reply),Error,String(corrupt))
  }
  assert.deepEqual(contextAnswer(scope,anchors,unknown()).links,[])
  assert.throws(()=>contextAnswer(scope,anchors,{...unknown(),result:{...unknown().result,provider}}))
  assert.throws(()=>contextAnswer(scope,anchors,{...unknown(),result:{...unknown().result,path:steps}}))
})

function component({ru=false,context=null,record=row,initiallyActive=true}={}){
  const hooks=new Map(),refs=[],effects=[],calls=[],visits=[]
  const raw={focus:'row-4',cursor:'page-2',trail:[],query:'open'}
  let states=[],n,r,k,writes=0,active=initiallyActive,generation='first'
  // The paged listing and the optional scale calculator are different React
  // components. Showing one cannot change the hook slots of the other.
  const h=(type,p,...children)=>{
    if(typeof type!=='function')return {type,props:{...p,children}}
    const parent=states,position=n
    if(!hooks.has(type))hooks.set(type,[])
    states=hooks.get(type)
    n=0
    try{return type({...p,children})}
    finally{states=parent;n=position}
  }
  function effect(fn,deps){
    const i=k++,last=effects[i]
    if(last&&last.deps.every((one,j)=>one===deps[j]))return
    last?.clean?.()
    effects[i]={deps,clean:fn()}
  }
  const React={createElement:h,Fragment:'fragment',useLayoutEffect:effect,useId:()=>'int32-example',
    useState(value){
      const i=n++,cells=states
      if(i===cells.length)cells.push(typeof value==='function'?value():value)
      return [cells[i],next=>{
        cells[i]=typeof next==='function'?next(cells[i]):next
        writes++
      }]
    },
    useRef(value){const i=r++;return refs[i]||(refs[i]={current:value})}}
  const api=(url,opts)=>new Promise((resolve,reject)=>calls.push({url,opts,resolve,reject}))
  const type=createCallContext(React,{api,t:(en,local)=>ru?local:en,number:String,status:String,
    tag:(key,props)=>({'data-deep':key,...props}),button:(label,onClick,p)=>h('button',{...p,onClick},label)})
  const render=()=>{
    n=r=k=0
    return type({path,row:record,active,context,generation,activate:()=>{active=true},
      renderSave:props=>h('button',{'data-deep':'context-save',props}),
      catalog:(...args)=>visits.push(args),capture:()=>({question:{lookup:raw}})})
  }
  const all=(tree,fn)=>Array.isArray(tree)?tree.flatMap(t=>all(t,fn)):
    tree?.props?[...fn(tree.props)?[tree.props]:[],...all(tree.props.children,fn)]:[]
  const many=key=>all(render(),p=>p['data-deep']==='context-'+key)
  const one=key=>{
    const values=many(key)
    assert.equal(values.length,1,key)
    return values[0]
  }
  const click=key=>one(key).onClick()
  const input=value=>one('filter').onChange({target:{value}})
  const enter=()=>one('entry').onSubmit({preventDefault(){}})
  const key=name=>{
    const event={key:name,target:many('filter')[0]?.ref.current,
      preventDefault(){this.prevented=true},stopPropagation(){this.stopped=true}}
    one('panel').onKeyDown(event)
    assert.equal(event.stopped,true)
    return event
  }
  const choose=async()=>{
    const pending=click('open')
    calls.at(-1).resolve(first())
    await pending
  }
  async function ready(){
    await choose()
    for(const name of anchors){input(name);enter()}
  }
  const complete=async (data=selected())=>{
    const pending=click('check')
    calls.at(-1).resolve(data)
    await pending
  }
  return {many,one,render,click,input,enter,key,calls,visits,choose,ready,complete,
    change:value=>{generation=value;render()},
    scale:key=>all(render(),p=>p['data-deep']===key),
    raw,unmount:()=>effects.forEach(e=>e.clean?.()),writes:()=>writes,
    hide:()=>{active=false;render()}}
}

test('A new index retires navigation and saving, keeps selected names and rejects late replies',async()=>{
  const ui=component()
  await ui.ready()
  await ui.complete()
  assert.equal(ui.one('answer')['data-status'],'supported')
  ui.change('first')
  assert.equal(ui.one('answer')['data-status'],'supported')
  ui.change('second')
  for(const key of ['answer','witness','save','again'])assert.deepEqual(ui.many(key),[],key)
  const pending=ui.click('retry')
  ui.calls.at(-1).resolve(first())
  await new Promise(resolve=>setImmediate(resolve))
  const last=ui.calls.at(-1)
  assert.deepEqual(JSON.parse(last.opts.body).anchors,anchors)
  ui.change('third')
  assert.equal(last.opts.signal.aborted,true)
  const writes=ui.writes()
  last.resolve(selected())
  await pending
  assert.equal(ui.writes(),writes)
  assert.deepEqual(ui.many('answer'),[])
  assert.equal(ui.visits.length,0)
})

test('An index update while editing a call question keeps unsaved input and names',async()=>{
  const ui=component()
  await ui.ready()
  ui.input('unfinished')
  ui.change('second')
  assert.equal(ui.one('filter').value,'unfinished')
  assert.deepEqual(ui.many('remove').map(e=>e['data-symbol']),anchors)
  assert.equal(ui.calls.length,1)
})

test('Keyboard and text input select exact names, hide duplicates and enforce the six-name limit',async()=>{
  const old=component({record:{...row,digest:undefined}})
  assert.equal(old.render(),null)
  assert.equal(old.calls.length,0)
  const ui=component({initiallyActive:false})
  assert.equal(ui.one('open').tabIndex,-1)
  await ui.choose()
  assert.equal(ui.one('open').tabIndex,0)
  assert.equal(ui.calls.length,1)
  assert.equal(ui.calls[0].url,path+'/call-context')
  assert.deepEqual(JSON.parse(ui.calls[0].opts.body),{...req,anchors:[]})
  assert.equal(ui.one('check').disabled,true)
  assert.equal(ui.one('filter').role,'combobox')
  assert.equal(ui.one('filter')['aria-controls'],ui.one('options').id)
  assert.equal(ui.one('options').role,'listbox')
  assert.equal(ui.many('save').length,0)
  ui.one('exported').onChange({target:{checked:true}})
  assert.equal(ui.many('option').length,2)
  ui.input('FIN')
  assert.equal(ui.one('option')['data-symbol'],'finish_picture')
  assert.ok(ui.key('ArrowDown').prevented)
  assert.equal(ui.one('filter')['aria-activedescendant'],ui.one('option').id)
  ui.enter()
  assert.equal(ui.one('remove')['data-symbol'],'finish_picture')
  assert.equal(ui.one('check').disabled,true)
  ui.input('finish_picture')
  assert.equal(ui.one('add').disabled,true)
  ui.enter()
  assert.equal(ui.many('remove').length,1)
  ui.key('Escape')
  assert.equal(ui.one('filter').value,'')
  ui.key('ArrowUp')
  ui.enter()
  assert.deepEqual(ui.many('remove').map(r=>r['data-symbol']),anchors)
  assert.equal(ui.one('check').disabled,false)
  for(const name of ['_extra','item.a','unlisted','DRAW_1']){
    ui.input(name)
    assert.equal(ui.one('add').disabled,false)
    ui.enter()
  }
  ui.input('extra')
  assert.equal(ui.one('add').disabled,true)
  ui.enter()
  assert.equal(ui.many('remove').length,6)
  ui.many('remove')[0].onClick()
  assert.equal(ui.many('remove').length,5)
  ui.key('Escape')
  assert.equal(ui.one('filter').value,'')
  assert.equal(ui.one('open')['aria-expanded'],true)
  ui.key('Escape')
  assert.equal(ui.many('panel').length,0)
  assert.equal(ui.calls.length,1)
})

test('The optional save slot receives only checked selected answers, including an explicit unknown',async()=>{
  for(const valid of [selected(),unknown()]){
    const ui=component()
    await ui.ready()
    const packet={...valid,token:'e'.repeat(64)}
    await ui.complete(packet)
    assert.equal(ui.calls.length,2)
    assert.deepEqual(JSON.parse(ui.calls[1].opts.body),req)
    assert.deepEqual(ui.one('save').props,{request:req,data:packet})
    assert.equal(ui.one('answer')['data-status'],packet.result.status)
    assert.equal(ui.one('answer')['data-partial'],true)
    assert.equal(ui.many('export').length,packet.result.status==='supported'?3:0)
    ui.click('edit')
    assert.equal(ui.many('save').length,0)
    assert.equal(ui.many('answer').length,0)
    await ui.complete({...valid,token:'invalid'})
    assert.equal(ui.many('save').length,0)
    assert.equal(ui.one('error').role,'alert')
    assert.equal(ui.one('error')['data-cause'],'receipt')
  }
  const ui=component()
  const open=ui.click('open')
  ui.calls[0].resolve({...first(),options:[],coverage:{},result:{...unresolved,reason:'pending-catalog'}})
  await open
  assert.equal(ui.one('answer')['data-status'],'unknown')
  assert.equal(ui.many('argument-limit').length,0)
  assert.equal(ui.many('save').length,0)
  assert.equal(ui.many('export').length,0)
})

function drawingScale(){
  const d=selected()
  d.result.path.at(-1).end='0x15d'
  Object.assign(d.result.witnesses.at(-1),{site:'0x15d',bytes:'e8 d4 00 00 00'})
  const preview=owner=>{
    const calls=d.result.witnesses.filter(w=>w.owner===owner)
    const edges=calls.map(w=>({kind:'import',source:owner,site:w.site,target:null,import:{
      thunk:w.target,origin:'ELF',symbol:w.symbol,library:w.provider.library,version:w.provider.version,
      slot:'0x700',target_mid:supplier,target_rva:w.provider.rva,status:w.binding,
      candidates:[{...w.provider,mid:supplier}]}}))
    const instructions=calls.map(w=>({rva:w.site,address:w.site,bytes:w.bytes,mnemonic:'call'}))
    for(const [rva,mnemonic,bytes] of owner==='0x100'?[
      ['0x100','test','85 c0'],['0x107','test','85 c0'],['0x109','je','74 0a'],
      ['0x115','nop','66 0f 1f 44 00 00'],['0x11b','nop','66 0f 1f 44 00 00'],
      ['0x121','call','e8 1a 00 00 00']]:[['0x140','mov','48 89 df']]){
      instructions.push({rva,address:rva,bytes,mnemonic})
    }
    const calculations=[]
    if(owner==='0x140'){
      for(const [rva,mnemonic,bytes] of [
        ['0x148','movss','f3 0f 10 0d b0 00 00 00'],['0x150','cvtsi2ss','f3 0f 2a 04 24'],
        ['0x155','mulss','f3 0f 59 c1'],['0x159','cvttss2si','f3 0f 2c f0']
      ])instructions.push({rva,address:rva,bytes,mnemonic})
      calculations.push({kind:'scale-f32',factor:0.800000011920929,bits:'0x3f4ccccd',load:'0x148',data_rva:'0x200',
        input:'0x150',multiply:'0x155',truncate:'0x159',register:'esi',stack_offset:0,
        via:{site:'0x15d',symbol:'finish_picture',slot:2},earlier:null})
    }
    instructions.sort((a,b)=>Number(a.rva)-Number(b.rva))
    return {module,rva:owner,address:owner,imagebase:'0x0',fingerprint,origin,digest,status:'preview',partial:true,
      fragmentable:true,unwind:true,extent:{rva:owner},references:[],instructions,edges,calculations}
  }
  return {data:d,preview}
}

test('An explicit scale check replays each distinct owner once, and visits use the original question',async()=>{
  for(const ru of [false,true]){
    const ui=component({ru}),{data,preview}=drawingScale()
    await ui.ready()
    await ui.complete(data)
    assert.equal(ui.calls.length,2)
    const reading=ui.click('check-scale')
    assert.equal(ui.one('scale-state')['data-status'],'loading')
    for(const owner of ['0x100','0x140']){
      const request=ui.calls.at(-1)
      const url=new URL(request.url,'http://local')
      assert.equal(url.pathname,path+'/preview')
      assert.deepEqual(Object.fromEntries(url.searchParams),{module,rva:owner,unwind:'true'})
      request.resolve(preview(owner))
      await Promise.resolve()
    }
    await reading
    assert.equal(ui.calls.length,4)
    assert.equal(ui.one('scale-state')['data-status'],'found')
    assert.equal(ui.scale('calculation-group')[0]['data-site'],'0x15d')
    assert.equal(ui.scale('calculation-input')[0]['data-slot'],2)
    ui.scale('scale-first')[0].onChange({target:{value:'10'}})
    ui.scale('scale-second')[0].onChange({target:{value:'11'}})
    ui.scale('scale-form')[0].onSubmit({preventDefault(){}})
    assert.deepEqual(ui.scale('scale-result').map(item=>item['data-output']),[8,8])
    assert.equal(ui.scale('scale-results')[0]['data-same'],true)
    assert.equal(ui.scale('scale-cause')[0]['data-stage'],'truncate')
    assert.equal(ui.scale('scale-cause-site')[0]['data-site'],'0x159')
    assert.deepEqual(ui.scale('scale-span').map(p=>[p['data-first'],p['data-last']]),[[10,11]])
    assert.deepEqual(ui.scale('scale-neighbor').map(p=>[p['data-value'],p['data-output']]),[[9,7],[12,9]])
    for(const [a,b,stage,site] of [['10485763','10485764','multiply','0x155'],
        ['16777216','16777217','input','0x150'],['-1','1','truncate','0x159'],
        ['10','12'],['11','11'],['','1'],['1','bad'],['11','']]){
      ui.scale('scale-first')[0].onChange({target:{value:a}})
      assert.equal(ui.scale('scale-cause').length,0)
      assert.equal(ui.scale('scale-span').length,0)
      ui.scale('scale-second')[0].onChange({target:{value:b}})
      ui.scale('scale-form')[0].onSubmit({preventDefault(){}})
      assert.equal(ui.scale('scale-cause')[0]?.['data-stage'],stage)
      assert.equal(ui.scale('scale-cause-site')[0]?.['data-site'],site)
    }
    assert.equal(ui.calls.length,4)
    ui.scale('scale-first')[0].onChange({target:{value:'10'}})
    ui.scale('scale-second')[0].onChange({target:{value:'11'}})
    ui.scale('scale-form')[0].onSubmit({preventDefault(){}})
    ui.scale('scale-cause-site')[0].onClick()
    ui.scale('calculation-truncate')[0].onClick()
    assert.equal(ui.visits.length,2)
    for(const visit of ui.visits)assert.deepEqual(visit,[{id:module,name:row.module_name},'0x140','0x159',
      {question:{lookup:{...ui.raw,context:returned}}}])
    assert.equal(ui.many('argument-limit').length,1)
  }
})

test('A cancelled listing cannot overwrite a newer result and the saved check remains independent',async()=>{
  const ui=component(),{data,preview}=drawingScale()
  data.token='5'.repeat(64)
  await ui.ready()
  await ui.complete(data)
  const previous=structuredClone(ui.one('save').props)
  const stale=ui.click('check-scale')
  ui.calls.at(-1).resolve(preview('0x100'))
  await Promise.resolve()
  const old=ui.calls.at(-1)
  ui.click('scale-cancel')
  const retry=ui.click('check-scale')
  ui.calls.at(-1).resolve(preview('0x100'))
  await Promise.resolve()
  ui.calls.at(-1).resolve(preview('0x140'))
  await retry
  old.reject({status:409})
  await stale
  assert.equal(old.opts.signal.aborted,true)
  assert.equal(ui.one('scale-state')['data-status'],'found')
  assert.deepEqual(ui.one('save').props,previous)
  const repeat=ui.click('again')
  assert.equal(ui.many('scale-state').length,0)
  ui.calls.at(-1).resolve(data)
  await repeat
  assert.equal(ui.one('scale-state')['data-status'],'idle')
  assert.equal(ui.scale('calculation-group').length,0)
})

test('Scale checks keep the original route on absence, interruption or evidence drift and ignore late data',async()=>{
  for(const mode of ['escape','stop','hide','absence','changed','unmount','edit']){
    const ui=component(),{data,preview}=drawingScale()
    await ui.ready()
    await ui.complete(data)
    const waiting=ui.click('check-scale'),held=ui.calls.at(-1)
    if(mode==='escape')ui.key('Escape')
    if(mode==='stop')ui.click('scale-cancel')
    if(mode==='edit')ui.click('edit')
    if(mode==='hide')ui.hide()
    if(mode==='unmount')ui.unmount()
    if(mode==='absence'||mode==='changed'){
      held.resolve(preview('0x100'))
      await Promise.resolve()
      const frame=preview('0x140')
      if(mode==='absence')frame.calculations=[]
      else frame.fingerprint='7'.repeat(64)
      ui.calls.at(-1).resolve(frame)
      await waiting
      assert.equal(ui.one('scale-state')['data-status'],mode==='absence'?'empty':'error')
    }else{
      assert.equal(held.opts.signal.aborted,true)
      const before=ui.writes()
      held.resolve(preview('0x100'))
      await waiting
      assert.equal(ui.writes(),before)
      if(['hide','unmount','edit'].includes(mode))continue
      assert.equal(ui.one('scale-state')['data-status'],'stopped')
    }
    assert.equal(ui.one('answer')['data-status'],'supported')
    assert.equal(ui.scale('calculation-group').length,0)
    assert.equal(ui.many('check-scale').length,1)
  }
  const ui=component()
  await ui.ready()
  await ui.complete(unknown())
  assert.equal(ui.many('check-scale').length,0)
})

test('Both locales show the direct transfer, distinguish export evidence and preserve a bounded return choice',async()=>{
  for(const ru of [false,true]){
    const ui=component({ru})
    await ui.ready()
    await ui.complete()
    const tree=JSON.stringify(ui.render())
    assert.match(tree,ru?/Возможный экспорт/:/Possible export/)
    assert.match(tree,ru?/Совпадение по объявлению/:/Matching export/)
    assert.match(tree,ru?/Прямой вызов другого диапазона/:/Direct call into another range/)
    assert.match(tree,ru?/вернут ли вызовы управление/:/returns from calls/)
    assert.match(JSON.stringify(ui.one('argument-limit').children),ru?/значения аргументов/:/argument values/)
    assert.equal(ui.one('gaps').className,'dpa-warn')
    assert.deepEqual(ui.many('site').map(p=>p['data-site']),['0x102','0x143','0x159'])
    ui.many('site')[1].onClick()
    ui.click('from')
    ui.click('to')
    ui.many('export')[0].onClick()
    ui.many('export')[1].onClick()
    const current={id:module,name:row.module_name},other={id:supplier,name:provider.library}
    assert.deepEqual(ui.visits.map(args=>args.slice(0,3)),[
      [current,'0x140','0x143'],[current,'0x100','0x121'],[current,'0x140','0x140'],
      [other,'0x323',null],[other,'0x400',null]
    ])
    for(const args of ui.visits){
      assert.deepEqual(args[3],{question:{lookup:{...ui.raw,context:returned}}})
      assert.equal(Object.hasOwn(ui.raw,'context'),false)
    }
    ui.one('steps').onToggle({currentTarget:{open:true}})
    assert.equal(ui.many('segment').length,steps.length)
    ui.many('segment')[1].onClick()
    assert.deepEqual(ui.visits.at(-1).slice(0,3),[current,'0x100','0x109'])
    const back=component({ru,context:returned})
    assert.equal(back.one('open')['aria-expanded'],true)
    assert.equal(back.calls.length,0)
    assert.equal(back.many('answer').length,0)
    const again=back.click('retry')
    assert.equal(back.calls.length,1)
    back.calls[0].resolve(first())
    await new Promise(resolve=>setImmediate(resolve))
    assert.equal(back.calls.length,2)
    assert.deepEqual(JSON.parse(back.calls[1].opts.body),req)
    back.calls[1].resolve(selected())
    await again
    assert.equal(back.many('witness').length,3)
    const wrong=component({context:returned,record:{...row,digest:supplier}})
    assert.equal(wrong.one('open')['aria-expanded'],false)
  }
})

test('Cancellation, hiding the row, closing and unmounting all suppress late responses in both phases',async()=>{
  for(const phase of ['options','selected']){
    for(const stop of [ui=>ui.click('cancel'),ui=>ui.key('Escape'),ui=>ui.click('open'),ui=>ui.hide(),ui=>ui.unmount()]){
      const ui=component()
      if(phase==='selected')await ui.ready()
      const active=ui.click(phase==='selected'?'check':'open')
      ui.render()
      const request=ui.calls.at(-1)
      assert.equal(request.opts.signal.aborted,false)
      stop(ui)
      const writes=ui.writes()
      assert.equal(request.opts.signal.aborted,true)
      request.resolve(phase==='selected'?selected():first())
      await active
      assert.equal(ui.writes(),writes)
      assert.equal(ui.many('site').length,0)
      assert.equal(ui.many('save').length,0)
      assert.equal(ui.visits.length,0)
    }
  }
})

test('A held request cannot override a retried check, and a conflict rechecks the site before replay',async()=>{
  const ui=component()
  await ui.ready()
  const held=ui.click('check')
  ui.click('cancel')
  const repeated=ui.click('retry')
  ui.calls.at(-1).resolve(unknown())
  await repeated
  ui.calls[1].resolve(selected())
  await held
  assert.equal(ui.one('answer')['data-status'],'candidate')
  assert.equal(ui.many('argument-limit').length,0)
  assert.equal(ui.many('witness').length,0)
  const attempt=ui.click('again')
  ui.calls.at(-1).reject({status:409})
  await attempt
  assert.equal(ui.one('error')['data-cause'],'identity')
  assert.equal(ui.many('save').length,0)
  const retry=ui.click('retry')
  assert.deepEqual(JSON.parse(ui.calls.at(-1).opts.body),{...req,anchors:[]})
  ui.calls.at(-1).resolve({...first(),project:'f'.repeat(32)})
  await retry
  assert.equal(ui.one('error')['data-cause'],'identity')
  assert.equal(ui.many('witness').length,0)
  assert.equal(ui.visits.length,0)
  assert.equal(ui.calls.length,5)
})
