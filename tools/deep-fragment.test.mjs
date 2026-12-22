// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {createFragment,fragmentRecord,fragmentScope} from '../port/independent/web/deep-fragment.js'
import {codeIndex,locate} from '../port/independent/web/deep-model.js'

const hex=n=>'0x'+n.toString(16)
function sample(base=0x400000n){
  const address=hex(base+0x40n),imagebase=hex(base),rva='0x40'
  const identity={module:'a'.repeat(64),digest:'b'.repeat(64),fingerprint:'c'.repeat(64),address,rva}
  const instructions=[
    {address,rva,bytes:'89 f8',text:'mov eax, edi',mnemonic:'mov'},
    {address:hex(base+0x43n),rva:'0x43',bytes:'c3',text:'ret',mnemonic:'ret'}
  ]
  const preview={...identity,status:'preview',partial:true,unwind:true,fragmentable:true,imagebase,
    extent:{rva,end:'0x44',size:4,decoded_bytes:3,complete:false,origin:'ELF .eh_frame'},
    instructions,edges:[]}
  const body={status:'partial',incomplete:true,reason:'unwind-fragment',imagebase,address,rva,
    pseudocode:'int echo(int arg) {\n  return arg;\n}',
    instructions:instructions.map(({address,bytes,text})=>({address,bytes,text})),
    line_map:[{line:2,column:10,end_column:13,text:'arg',address,kind:'variable'},
      {line:2,column:3,end_column:9,text:'return',address:instructions[1].address,kind:'keyword'}]}
  const packet={...identity,source:'unwind-fragment',status:'partial',partial:true,cached:false,
    limits:['frame-only','no-context'],body}
  const context={path:'/deep/'+'d'.repeat(32),format:'ELF',architecture:'x86-64',status:'paused',preview}
  return {context,preview,body,packet}
}

function rejects(preview,packet,code){
  assert.throws(()=>fragmentRecord(preview,packet),error=>error.deepProblem===code)
}
test('Fragment never shows a proper subset, reordered or differently decoded listing',()=>{
  const {preview,packet,body}=sample()
  const [a,b]=body.instructions
  for(const instructions of [[a],[b],[],[a,b,b],[b,a],[a,a],[a,null],
    [{...a,address:'0x400041'},b],[{...a,bytes:'89'},b],[a,{...b,bytes:'cc'}],
    [a,{...b,rva:'0x42'}],[a,{...b,text:null}]]){
    rejects(preview,{...packet,body:{...body,instructions}},'listing')
  }
})
test('Local fragment is opt-in and restricted to paused eligible unwind previews',()=>{
  const {context,preview}=sample()
  const scope=fragmentScope(context)
  assert.deepEqual(scope.row,{module:preview.module,rva:preview.rva})
  for(const patch of [{path:'/deep/bad'},{format:'PE'},{format:'Mach-O'},{architecture:'arm64'},
    ...['queued','uploading','running','partial','complete','cancelled','error',undefined].map(status=>({status}))]){
    assert.equal(fragmentScope({...context,...patch}),null)
  }
  for(const patch of [{fragmentable:false},{unwind:false},{unwind:'true'},{partial:false},{status:'unavailable'},
    {module:''},{rva:'0x040'},{rva:'-0x40'},{digest:null},{fingerprint:'a'},{address:'0x40'},
    {imagebase:'0x0'},{extent:null},{instructions:[]}]){
    assert.equal(fragmentScope({...context,preview:{...preview,...patch}}),null)
  }
  for(const patch of [{path:'/deep/'+'e'.repeat(32)},
    ...['module','digest','fingerprint'].map(key=>({preview:{...preview,[key]:'e'.repeat(64)}}))]){
    assert.notEqual(fragmentScope({...context,...patch}).key,scope.key)
  }
})
test('Fragment scope rejects overlaps, wrong bytes, false coverage and out-of-range addresses',()=>{
  const {context,preview}=sample()
  const [a,b]=preview.instructions
  const valid=patch=>fragmentScope({...context,preview:{...preview,...patch}})
  for(const instructions of [[b],[a,a],[b,a],[a,null],[{...a,bytes:'89  f8'},b],[{...a,bytes:'89 F8'},b],
    [{...a,bytes:'90 '.repeat(15)+'90'},b],[a,{...b,rva:'0x41',address:'0x400041'}],
    [a,{...b,address:'0x400042'}],[a,{...b,rva:'0x44',address:'0x400044'}]]){
    assert.equal(valid({instructions}),null)
  }
  for(const patch of [{rva:'0x41'},{end:'0x45'},{size:3},{size:16385,end:'0x4041'},{decoded_bytes:4},
    {complete:true},{origin:''}])assert.equal(valid({extent:{...preview.extent,...patch}}),null)
  assert.ok(fragmentScope(sample((1n<<64n)-0x44n).context))
  assert.equal(fragmentScope(sample((1n<<64n)-0x43n).context),null)
})
test('The frame bounds include at most 2,048 instructions and fewer than 256 internal gaps',()=>{
  const {context,preview}=sample(0n)
  function frame(n,step){
    const instructions=Array.from({length:n},(_,i)=>{
      const rva=hex(0x40+i*step)
      return {rva,address:rva,bytes:'90',text:'nop'}
    })
    const size=(n-1)*step+1
    const extent={...preview.extent,end:hex(0x40+size),size,decoded_bytes:n,complete:step===1}
    return fragmentScope({...context,preview:{...preview,extent,instructions}})
  }
  assert.ok(frame(2048,1))
  assert.equal(frame(2049,1),null)
  assert.ok(frame(256,2))
  assert.equal(frame(257,2),null)
})
test('A fragment receipt must match its image, snapshot, entry and preferred base',()=>{
  const {packet,body,preview}=sample()
  for(const key of ['module','digest','fingerprint'])rejects(preview,{...packet,[key]:'f'.repeat(64)},'identity')
  for(const key of ['address','rva','imagebase']){
    if(key!=='imagebase')rejects(preview,{...packet,[key]:'0x53'},'identity')
    for(const value of [undefined,'0x53'])rejects(preview,{...packet,body:{...body,[key]:value}},'identity')
  }
  for(const patch of [{status:'ok'},{partial:false},{cached:0},{source:'function'},{limits:[3]},{body:null}]){
    rejects(preview,{...packet,...patch},'receipt')
  }
  for(const patch of [{status:'ok'},{incomplete:'false'},{reason:'body'},{line_map:null},{listing_clipped:true},
    {skipped_lines:-1},{clipped:'yes'},{pseudocode:'  '},{pseudocode:'a'.repeat(100001)},{evidence_limits:[{}]}]){
    rejects(preview,{...packet,body:{...body,...patch}},'receipt')
  }
})
test('Fragment reader keeps source ↔ instruction links but excludes unrelated overlays and stale spans',()=>{
  const {preview,packet,body}=sample(0xaaaabbbbcccc0000n)
  const data=fragmentRecord({...preview,edges:[{}]},{...packet,cached:true,
    body:{...body,facts:{},observations:{},type_info:{},cfg:{},high_operations:[],evidence_limits:['flow-partial']}})
  assert.equal(data.cached,true)
  for(const field of ['facts','observations','type_info','cfg','high_operations'])assert.ok(!(field in data.body))
  for(const limit of ['frame-only','no-context','unmapped-gaps','partial-decompile','unresolved-targets']){
    assert.ok(data.limits.includes(limit))
  }
  const index=codeIndex(data.body)
  assert.deepEqual([...locate(index,'source',1).instructions],[0,1])
  assert.deepEqual([...locate(index,'address',preview.address).lines.keys()],[1])
  assert.deepEqual([...locate(index,'listing',1).lines.keys()],[1])
  const broken=fragmentRecord(preview,{...packet,body:{...body,line_map:[
    {...body.line_map[0],text:'old'},{...body.line_map[1],address:hex(BigInt(body.address)+2n)}]}})
  assert.equal(locate(codeIndex(broken.body),'source',1).instructions.size,0)
})

// Exercise the action callbacks and lifecycle directly without importing a
// browser or a UI library. No network request or analysis process is used.
function mount(context,api,language='en'){
  let state,cleanup,cursor=0
  const refs=[]
  const React={
    createElement:(type,props,...children)=>({type,props:{...props,children}}),
    useState:initial=>typeof initial==='function'?[initial(),()=>{}]:[state??initial,value=>{state=value}],
    useRef:value=>refs[cursor++]??={current:value},
    useLayoutEffect:effect=>{cleanup??=effect()},
    useMemo:compute=>compute()
  }
  const button=(caption,onClick,props)=>React.createElement('button',{onClick,...props},caption)
  const tag=(name,props)=>({'data-deep':name,...props})
  const Code=()=>null
  const Component=createFragment(React,{api,t:(en,ru)=>language==='ru'?ru:en,button,tag,number:String,Code})
  const action=Component(context)
  const controls=()=>{
    cursor=0
    const output=new Map()
    function visit(node){
      if(!node?.props)return
      if(node.type===Code){output.set('fragment-code',node.props);return}
      if(typeof node.type==='function'){visit(node.type(node.props));return}
      const key=node.props['data-deep']
      if(key)output.set(key,node.props)
      node.props.children.forEach(visit)
    }
    visit(action.type(action.props))
    return output
  }
  return {get:key=>controls().get('fragment-'+key),press:()=>controls().get('fragment-open').onClick(),
    unmount:()=>cleanup(),state:()=>state,order:()=>[...controls().keys()]}
}

function slowService(){
  const requests=[]
  const api=(url,options)=>new Promise((resolve,reject)=>requests.push({url,...options,resolve,reject}))
  return {api,requests}
}

test('Fragment action posts only the selected entry once and reuses a verified result locally',async()=>{
  const {context,preview,packet}=sample()
  const {api,requests}=slowService()
  const ui=mount(context,api)
  assert.equal(ui.get('open')['aria-expanded'],false)
  assert.equal(requests.length,0)
  const pending=ui.press()
  assert.equal(ui.get('open')['aria-busy'],true)
  await ui.press()
  assert.equal(requests.length,1)
  const first=requests[0]
  assert.equal(first.url,context.path+'/fragment')
  assert.equal(first.method,'POST')
  assert.equal(first.cache,'no-store')
  assert.deepEqual(JSON.parse(first.body),{module:preview.module,rva:preview.rva})
  assert.equal(first.signal.aborted,false)
  first.resolve({...packet,cached:true})
  await pending
  assert.equal(ui.state().record.cached,true)
  assert.equal(ui.get('open')['aria-expanded'],true)
  assert.equal(ui.get('cancel'),undefined)
  await ui.press()
  assert.equal(ui.get('open')['aria-expanded'],false)
  await ui.press()
  assert.equal(ui.get('open')['aria-expanded'],true)
  assert.equal(requests.length,1)
  ui.unmount()
})

test('The partial code pane carries its own scope and ends before the independent ELF listing',async()=>{
  const {context,packet}=sample()
  for(const language of ['en','ru']){
    const {api,requests}=slowService()
    const ui=mount(context,api,language)
    const pending=ui.press()
    assert.equal(ui.get('scope'),undefined)
    assert.equal(ui.get('next'),undefined)
    requests[0].resolve(packet)
    await pending
    const russian=language==='ru',view=ui.get('view'),scope=ui.get('scope'),next=ui.get('next')
    assert.equal(view.role,'group')
    assert.match(view['aria-label'],/0x40/)
    assert.match(view['aria-label'],russian?/Частичная декомпиляция/:/Partial decompilation/)
    assert.equal(scope.role,'note')
    assert.match(scope.children.join(''),russian?/без внешних данных/:/no external data/)
    assert.match(next.children[0].props.children.join(''),russian?/Статический листинг ELF/:/Static ELF listing/)
    assert.match(next.children[1].props.children.join(''),russian?/страниц/:/pages/)
    assert.deepEqual(ui.order().slice(-4),['fragment-view','fragment-scope','fragment-code','fragment-next'])
    assert.equal(ui.get('code').index.listing.length,packet.body.instructions.length)
    await ui.press()
    for(const control of ['view','scope','code','next'])assert.equal(ui.get(control),undefined)
    await ui.press()
    assert.equal(ui.get('scope').role,'note')
    assert.equal(requests.length,1)
    ui.unmount()
  }
})

test('Document switch aborts pending work and drops both stale success and stale failure',async()=>{
  const {context,packet}=sample()
  for(const late of ['resolve','reject']){
    const {api,requests}=slowService()
    const old=mount(context,api)
    const pending=old.press()
    const before=old.state()
    old.unmount()
    assert.ok(requests[0].signal.aborted)
    const next=mount({...context,path:'/deep/'+'1'.repeat(32)},api)
    requests[0][late](late==='resolve'?packet:{status:409})
    await pending
    assert.equal(old.state(),before)
    assert.equal(next.get('open')['aria-expanded'],false)
    assert.equal(next.get('error'),undefined)
    assert.equal(requests.length,1)
    next.unmount()
  }
})

test('Explicit cancellation restores focus and a late reply cannot overwrite a retry',async()=>{
  const {context,packet}=sample()
  const {api,requests}=slowService()
  const ui=mount(context,api)
  let focused=false
  ui.get('open').ref.current={focus:()=>{focused=true}}
  const a=ui.press()
  ui.get('cancel').onClick()
  assert.ok(focused)
  assert.ok(requests[0].signal.aborted)
  assert.equal(ui.get('open')['aria-busy'],false)
  const b=ui.press()
  requests[0].resolve({...packet,cached:true})
  await a
  assert.equal(ui.get('open')['aria-busy'],true)
  assert.equal(ui.state().record,undefined)
  await ui.press()
  assert.equal(requests.length,2)
  requests[1].resolve(packet)
  await b
  assert.equal(ui.state().record.cached,false)
  ui.unmount()
})

test('An unavailable frame, queue conflict or mismatched response leaves only the static preview',async()=>{
  const {context,packet}=sample()
  const {api,requests}=slowService()
  const ui=mount(context,api)
  for(const [code,outcome] of [[409,'busy'],[422,'unavailable'],[500,'failed'],[0,'identity']]){
    const pending=ui.press()
    const request=requests.at(-1)
    if(code)request.reject({status:code,message:'Private filename'})
    else request.resolve({...packet,digest:'0'.repeat(64)})
    await pending
    const alert=ui.get('error')
    assert.equal(alert.role,'alert')
    assert.equal(alert['data-error'],outcome)
    assert.ok(!alert.children.join('').includes('Private filename'))
    assert.equal(ui.state().record,undefined)
    assert.equal(ui.get('open')['aria-expanded'],false)
  }
  const retry=ui.press()
  requests.at(-1).resolve(packet)
  await retry
  assert.equal(ui.get('error'),undefined)
  assert.equal(ui.get('open')['aria-expanded'],true)
  ui.unmount()
})

test('Fragment rows cannot fall back to unverified legacy line-only links',()=>{
  const {preview,packet,body}=sample()
  const line_map=[{line:2,address:preview.address,text:'unrelated'},body.line_map[1]]
  const proof=fragmentRecord(preview,{...packet,body:{...body,line_map}})
  const index=codeIndex(proof.body)
  assert.deepEqual([...locate(index,'source',1).instructions],[1])
  assert.equal(locate(index,'listing',0).lines.size,0)
  assert.ok(proof.limits.includes('unverified-mapping'))
  assert.equal(line_map.length,2)
})
