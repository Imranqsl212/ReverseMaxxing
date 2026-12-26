// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {operationObservations,callEvidence,addressParameter} from '../port/independent/web/deep-inspector.js'

test('A confirmed parameter access opens its own field question without inventing an offset or a declaration',()=>{
  for(const [index,opcode] of [[0,'LOAD'],[1,'STORE']]){
    const site={operation:'op',opcode,relation:'address',address:'0x1ff',block:'0'}
    const ops=new Map([['op',{id:'op',opcode,address:site.address,block:'0'}]])
    const item={role:'parameter',index,baseline:{kind:'pointer',name:'byte *'},status:'observed',
      inferred:{kind:'address',basis:'memory-access'},sites:[site]}
    const before=structuredClone(item)
    assert.deepEqual(addressParameter(item,ops),{parameter:index})
    assert.deepEqual(item,before)
    for(const delta of [{index:-1},{index:256},{index:'1'},{role:'return'},{status:'candidate'},
      {status:'mixed'},{inferred:item.baseline},{sites:[]},{sites:[{...site,relation:'cast'}]},
      {sites:[{...site,address:'0x2ff'}]},{sites:[{...site,opcode:'CALL'}]},{sites:[{...site,block:'1'}]}])
      assert.equal(addressParameter({...item,...delta},ops),null)
    assert.equal(addressParameter(item,new Map()),null)
  }
})
import {operationWindow,createOperations,returnWidths} from '../port/independent/web/deep-operations.js'

const module='b'.repeat(64)
test('A parameter links to its exact High input, including a width-preserving copy, never the shift count',async()=>{
  const {inputSites}=await import('../port/independent/web/deep-operations.js')
  const fn={module,rva:'0x40',address:'0x100000040'}
  const address='0x100000044',id=address+':2',opcode='INT_RIGHT',block='0'
  const item={role:'parameter',index:2,status:'observed',inferred:{kind:'integer',basis:'input',signed:false,bits:16},
    sites:[{operation:id,address,opcode,block,input:0,relation:'input',bits:16,signed:false,via:[],output_bits:16}]}
  const body={...fn,status:'ok',high_available:true,parameters:[{index:2,size:2}],
    instructions:[{address,bytes:'48 11 40 53'}],high_operations:[{id,address,opcode,block,width:16}],
    flow:{version:1,operations:[{id,inputs:[{bits:16,parameter:2},{bits:32,raw:'0x1'}]}]},
    facts:{enabled:true,values:[item]}}
  const sample=structuredClone(body)
  assert.equal(inputSites(fn,body).get(item),item.sites[0])
  assert.deepEqual(body,sample)
  for(const change of [
    b=>b.instructions.push(b.instructions[0]),b=>b.instructions[0].address='0x101',
    b=>b.high_operations[0].block='1',b=>b.flow.operations.push(b.flow.operations[0]),
    b=>b.flow.operations[0].inputs[0].parameter=1,b=>b.flow.operations[0].inputs[0].path=['CAST'],
    b=>b.flow.operations[0].inputs[0].bits=32,b=>b.parameters[0].size=4,b=>b.flow.version=2,
    b=>b.facts.values[0].inferred.bits=32,b=>b.facts.values[0].status='candidate',
    b=>b.facts.values[0].sites[0].relation='derived',b=>b.facts.values[0].sites[0].input=1,
    b=>b.facts.values[0].sites[0].address=fn.address,b=>b.facts.values[0].sites[0].signed=true,
    b=>{b.facts.values[0].sites[0].signed=b.facts.values[0].inferred.signed=true},
    b=>b.flow.partial=true,b=>b.module='e'.repeat(64),b=>b.facts.enabled=false]){
    const changed=structuredClone(body)
    change(changed)
    assert.equal(inputSites(fn,changed).size,0,String(change))
  }
  const copy=fn.address+':1',inputs=body.flow.operations[0].inputs
  body.high_operations.push({id:copy,address:fn.address,opcode:'COPY',block,width:16})
  body.flow.operations.push({id:copy,inputs:[inputs[0]]})
  inputs[0]={bits:16,source:copy}
  assert.equal(inputSites(fn,body).size,0)
  item.sites[0].via=[copy]
  assert.equal(inputSites(fn,body).get(item),item.sites[0])
  body.high_operations[1].opcode='CAST'
  assert.equal(inputSites(fn,body).size,0)
})

test('Only a same-project High call can link to a precise instruction above the JS integer boundary',()=>{
  const source={module,rva:'0x100',address:'0x8000000000000100'}
  const edge={id:71,source,site:'0x110',instruction_mnemonic:'CALL'}
  const project='a'.repeat(32),path='/deep/'+project
  const address='0x8000000000000110'
  const instruction={address,mnemonic:'CALL',bytes:'ff d0',text:'CALL rax'}
  const operation={id:address+':205',block:'81',opcode:'CALLIND',address,width:null}
  const pcode={method:'address',partial:true,instruction,operation,project,module,rva:'0x100',edge:71}
  const data={site:address,pcode}
  assert.equal(callEvidence(path,edge,data),pcode)
  assert.equal(callEvidence('/api'+path,edge,data),pcode)
  assert.equal(callEvidence('/deep/'+'c'.repeat(32),edge,data),null)
  assert.equal(callEvidence(path,{...edge,site:'0x111'},data),null)
  assert.equal(callEvidence(path,{...edge,instruction_mnemonic:'JMP'},data),null)
  assert.equal(callEvidence(path,edge,{...data,site:'0x110'}),null)
  for(const change of [{module:'c'.repeat(64)},{edge:72},{rva:'0x120'},{method:'guess'},
      {operation:{...operation,id:address+':x'}},{operation:{...operation,address:'0x10'}},
      {instruction:{...instruction,bytes:''}},{instruction:{...instruction,address:'0x110'}},
      {operation:{...operation,opcode:'BRANCH'}},{partial:false}]){
    assert.equal(callEvidence(path,edge,{site:address,pcode:{...pcode,...change}}),null)
  }
  const profile={...pcode,method:'profile',partial:false}
  assert.equal(callEvidence(path,edge,{site:address,pcode:profile}),profile)
})
const point=(id,code,address)=>({operation:id,address,opcode:code,block:'1',lines:[]})
const observed=item=>({version:1,enabled:true,partial:false,reasons:[],items:[item]})
const context=detail=>({detail,ops:new Map(detail.body.high_operations.map(op=>[op.id,op]))})
function reading(){
  const site=point('load','LOAD','0x5000'),exit=point('ret','RETURN','0x5004')
  const item={kind:'read-conversion',site,parameter:0,offset:0,scale:null,read_bits:16,write_bits:32,
    address_path:['load'],destination:'w0',mnemonic:'ldrh',extension:'zero',
    terminal:{scope:'loaded-path',via:['load'],return_site:exit,zero_inputs:0,stores:[]}}
  const fn={module,rva:'0x1000',address:site.address,status:'ok',name:'width'}
  const high_operations=[{id:'load',opcode:'LOAD',block:'1',width:16,address:site.address},
    {id:'ret',opcode:'RETURN',block:'1',width:null,address:exit.address}]
  const flow={version:1,partial:false,operations:[
    {id:'load',inputs:[{bits:32,raw:'0x1'},{bits:64,parameter:0}]},
    {id:'ret',inputs:[{bits:64,raw:'0x0'},{bits:16,source:'load'}]}]}
  const fields=[{...site,kind:'read',parameter:0,size:2,offset:0,scale:null,overlap:false}]
  const body={...fn,high_available:true,high_operations,flow,facts:{enabled:true,fields},instructions:[
    {address:site.address,text:'ldrh w0,[x0]',mnemonic:'ldrh',bytes:'00 00 40 79'},
    {address:exit.address,text:'ret',mnemonic:'ret',bytes:'c0 03 5f d6'}],
    pseudocode:'return width;',line_map:[{line:1,column:8,end_column:13,text:'width',address:site.address,kind:'variable'}]}
  return {item,detail:{function:fn,body}}
}
function widened(){
  const {detail,item}=reading()
  delete item.terminal
  const conversion=point('convert','INT_ZEXT',item.site.address)
  const end=point('ret','RETURN','0x5004')
  const returned={kind:'return-conversion',input_bits:16,output_bits:64,path:['convert'],
    sites:[conversion],returns:[end]}
  const body=detail.body
  body.high_operations.splice(1,0,{id:'convert',opcode:conversion.opcode,address:conversion.address,
    block:conversion.block,width:64})
  body.flow.operations.splice(1,0,{id:'convert',inputs:[{source:'load',bits:16}]})
  body.flow.operations[2].inputs[1]={bits:64,source:'convert'}
  return {detail,packet:{...observed(item),items:[returned,item]}}
}

test('Width comparison binds one direct load, conversion and return without asserting a source type',()=>{
  const {packet,detail}=widened(),before=structuredClone({packet,detail})
  const compare=(p,d)=>returnWidths(operationObservations(p,context(d)),d)
  assert.deepEqual(compare(packet,detail),{
    address:'0x5000',destination:'w0',instruction:'ldrh',written:32,operation:'INT_ZEXT',returned:64})
  assert.deepEqual({packet,detail},before)
  for(const edit of [
    p=>p.partial=true,p=>p.enabled=false,p=>p.items.pop(),
    p=>p.items.push(p.items[0]),p=>p.items.push(p.items[1]),
    p=>p.items[0].returns.push(p.items[0].returns[0]),
    p=>p.items[0].sites[0].address='0x5004',p=>p.items[0].input_bits=8,p=>p.items[0].output_bits=32,
    (p,b)=>b.flow.operations[2].inputs[1].bits=32,(p,b)=>b.flow.operations[1].inputs[0].source='other',
    (p,b)=>b.flow.operations[2].inputs[1].source='load',(p,b)=>b.flow.operations[1].inputs[0].bits=8,
    (p,b)=>b.high_operations[1].width=32,(p,b)=>b.high_operations[1].block='7',
    (p,b)=>b.high_operations.push({...b.high_operations[2],id:'other-ret'}),
    (p,b)=>b.flow.partial=true,(p,b)=>b.status='partial',(p,b)=>b.instructions[0].text='ldrh w1,[x0]'
  ]){
    const sample=widened()
    edit(sample.packet,sample.detail.body)
    assert.equal(compare(sample.packet,sample.detail),null,String(edit))
  }
})

function windowExample(){
  const source={module,rva:'0x1000',address:'0x4000',name:'paint'}
  const target={module,rva:'0x1400',address:'0x4400',name:'draw'}
  const edge={id:1,kind:'direct',status:'linked',site:'0x1004',source,target,conflicts:[],candidates:[]}
  const via=[point('shift','INT_ADD','0x4000')],call=point('invoke','CALL','0x4004')
  const sites=[{...point('w','LOAD','0x4400'),offset:0,caller_offset:12,size_bytes:2},
    {...point('h','LOAD','0x4404'),offset:2,caller_offset:14,size_bytes:2}]
  const item={kind:'forwarded-subrange',caller_parameter:0,callee_parameter:1,bits:64,
    delta:12,cast:false,via,call,sites,target:target.address}
  return {item,context:{edge,site:call.address,operation:call.operation}}
}

test('A register extension describes the recorded read, without changing the declaration or raw data',()=>{
  const {item,detail}=reading()
  const before=structuredClone(detail)
  const packet=observed(item)
  assert.deepEqual(operationObservations(packet,context(detail)),packet)
  assert.deepEqual(detail,before)
  assert.equal(operationObservations({...packet,enabled:false},context(detail)),null)
  assert.deepEqual(operationObservations({...packet,partial:true,reasons:['observation-limit']},context(detail)).items,[item])
  delete item.terminal
  assert.deepEqual(operationObservations(packet,context(detail)),packet)
})

test('Reject a read linked to stale fields, a different instruction, or an unverified return path',()=>{
  for(const edit of [
    a=>a.extension='sign',a=>a.write_bits=64,a=>a.read_bits=8,a=>a.destination='w1',
    a=>a.offset=-1,a=>a.scale=0,a=>a.site.block=0,a=>a.site.operation='ret',
    a=>a.address_path=['ret'],a=>a.address_path=['load','load'],a=>a.parameter=1,
    a=>a.terminal.via=[],a=>a.terminal.zero_inputs=1,a=>a.terminal.scope='always',
    a=>a.terminal.return_site.address='0x5010',a=>a.terminal.stores=[a.site],
    (a,b)=>b.instructions[0].mnemonic='ldrsh',(a,b)=>b.instructions[0].bytes='?',
    (a,b)=>b.instructions.push(b.instructions[0]),(a,b)=>b.status='partial',
    (a,b)=>b.facts.fields[0].overlap=true,(a,b)=>b.facts.fields[0].offset=2,
    (a,b)=>b.facts.fields[0].scale=2,(a,b)=>b.facts.fields[0].size=1,
    (a,b)=>b.high_operations[0].width=8,(a,b)=>b.flow.operations[1].inputs[1].source='ret',
    (a,b)=>b.flow.operations[0].inputs[1].parameter=1,(a,b)=>b.flow.partial=true
  ]){
    const {item,detail}=reading()
    edit(item,detail.body)
    const result=operationObservations(observed(item),context(detail))
    assert.equal(result.items.length,0,String(edit))
    assert.equal(result.partial,true)
  }
})

test('Forwarded offsets remain in the selected image, with distinct caller and callee coordinates',()=>{
  const {item,context}=windowExample()
  const packet=observed(item)
  assert.deepEqual(operationObservations(packet,context),packet)
  assert.deepEqual(operationObservations({...packet,partial:true,reasons:['observation-limit']},context).items,[item])
  item.cast=true
  item.via.unshift(point('convert','CAST','0x4000'))
  assert.deepEqual(operationObservations(packet,context),packet)
})

test('Missing, overlapping, stale or ambiguous subrange evidence provides no cross-function links',()=>{
  for(const edit of [
    a=>a.delta=0,a=>a.delta=-1,a=>a.delta=1048576,a=>a.bits=32,a=>a.cast=0,
    a=>a.via=[],a=>a.via[0].opcode='COPY',a=>a.via.push(point('other','PTRSUB','0x4000')),
    a=>a.via.push(point('other','CAST','0x4000')),a=>a.sites[0].caller_offset=0,
    a=>a.sites[0].offset=-1,a=>a.sites[1].size_bytes=5,a=>a.sites[0].opcode='STORE',
    a=>Object.assign(a.sites[1],{offset:1,caller_offset:13}),
    a=>a.sites.pop(),a=>a.sites[1]={...a.sites[0]},a=>a.target='0x4100',
    a=>a.call.operation='no',a=>a.call.opcode='CALLIND',a=>a.call.address='0x4005',
    (a,e)=>e.computed=true,(a,e)=>e.status='possible',(a,e)=>e.kind='import',
    (a,e)=>e.truncated=true,(a,e)=>e.conflicts.push({}),(a,e)=>e.candidates.push(e.target),
    (a,e)=>e.site='0x4004',(a,e)=>e.target.module='a'.repeat(64),
    (a,e)=>e.target.rva='0x1401',(a,e)=>e.target.address='0x4401'
  ]){
    const {item,context}=windowExample()
    edit(item,context.edge)
    assert.deepEqual(operationObservations(observed(item),context).items,[],String(edit))
  }
})

test('Instruction windows use exact operation addresses and verified source spans only',()=>{
  const {item,detail}=reading()
  const row=detail.function
  const match=response=>operationWindow(row,item.site,response)
  const view=match(detail)
  assert.equal(view.listing[0].bytes,'00 00 40 79')
  assert.equal(view.source[0].line,1)
  assert.equal(view.source[0].parts.find(part=>part.marked).text,'width')
  const stale=structuredClone(detail)
  stale.body.line_map[0].text='other'
  assert.equal(match(stale).count,0)
  const absent=structuredClone(detail)
  delete absent.body.instructions[0].bytes
  assert.deepEqual(match(absent).listing,[])
  for(const edit of [
    x=>x.function.module='c'.repeat(64),x=>x.function.rva='0x1001',x=>x.function.address='0x5001',
    x=>x.body.module='c'.repeat(64),x=>x.body.rva='0x1001',x=>x.body.status='partial',
    x=>x.body.high_operations[0].block='2',x=>x.body.high_operations[0].opcode='STORE',
    x=>x.body.high_operations[0].address='0x5001',x=>x.body.instructions.shift(),
    x=>x.body.instructions.push(x.body.instructions[0]),x=>x.body.high_operations.push(x.body.high_operations[0])
  ]){
    const response=structuredClone(detail)
    edit(response)
    assert.equal(match(response),null,String(edit))
  }
})

function controls(russian){
  const log=[],requests=[],state=[],refs=[]
  let index=0,at=0,response={loading:true}
  const h=(type,props,...children)=>({type,props:{...props,children}})
  const React={createElement:h,Fragment:Symbol('fragment'),useId:()=>':id:',useMemo:fn=>fn(),
    useLayoutEffect:fn=>fn(),useRef(value){const i=at++;return refs[i]||(refs[i]={current:value})},
    useState(seed){const i=index++;if(i===state.length)state.push(seed);return [state[i],v=>state[i]=v]}}
  const tag=(key,props)=>({'data-deep':key,...props})
  const button=(text,onClick,props)=>h('button',{...props,onClick},text)
  const view=createOperations(React,{t:(en,ru)=>russian?ru:en,tag,button,bits:String,name:String,size:String,number:String,
    Explore:()=>null,useRead:url=>{if(!url)return {};requests.push(url);return response}})
  const frame={isConnected:true,scrollTop:18,scrollLeft:3}
  const trigger={isConnected:true,closest:css=>css==='.dpa-reader'?frame:null,focus:options=>log.push(options)}
  function walk(root,fn){
    if(Array.isArray(root))return root.flatMap(value=>walk(value,fn))
    if(!root?.props)return []
    return [...fn(root)?[root]:[],...walk(root.props.children,fn)]
  }
  const nodes=(tree,key)=>walk(tree,x=>x.props['data-deep']===key)
  function render(props){
    at=index=0
    const tree=view(props)
    const peek=walk(tree,x=>x.type?.name==='Peek')[0]
    const links=nodes(tree,'observation-site')
    const section=peek?peek.type(peek.props):null
    return {text:JSON.stringify(tree),section,links:links.map(n=>n.props),
      close:nodes(section,'operation-back')[0]?.props,click:i=>links[i].props.onClick({currentTarget:trigger})}
  }
  return {render,requests,frame,log,reply:value=>{response=value}}
}
const path='/deep/'+'e'.repeat(32)

test('Local reveal and Escape restore the trigger and scroll without replacing the active question',()=>{
  for(const ru of [false,true]){
    const ui=controls(ru)
    const {item,detail}=reading()
    detail.body.facts.fields[0].signed=true
    const props={path,item,detail,ops:context(detail).ops}
    const before=structuredClone(props)
    const first=ui.render(props)
    assert.equal(first.section,null)
    assert.match(first.text,ru?/знаковость отличается/:/different sign/)
    assert.match(first.text,ru?/Ширина результата по ABI не установлена/:/ABI return width is unknown/)
    assert.equal(first.links[0]['aria-expanded'],false)
    first.click(0)
    ui.frame.scrollTop=999
    const open=ui.render(props)
    assert.equal(open.links[0]['aria-expanded'],true)
    assert.equal(open.links[0]['aria-controls'],open.section.props.id)
    assert.equal(open.section.props['data-address'],item.site.address)
    assert.match(JSON.stringify(open.section),/00 00 40 79/)
    let prevented=false,stopped=false
    open.section.props.onKeyDown({key:'Escape',preventDefault(){prevented=true},stopPropagation(){stopped=true}})
    assert.ok(prevented&&stopped)
    assert.equal(ui.render(props).section,null)
    assert.equal(ui.frame.scrollTop,18)
    assert.deepEqual(ui.log,[{preventScroll:true}])
    assert.deepEqual(ui.requests,[])
    assert.deepEqual(props,before)
  }
})

test('Caller and callee use separate read-only paths and stale bodies are hidden on a document change',()=>{
  for(const ru of [false,true]){
    const ui=controls(ru)
    const {item,context:{edge}}=windowExample()
    const props={path,edge,item}
    const first=ui.render(props)
    assert.equal(ui.requests.length,0)
    assert.equal(first.links.length,4)
    assert.match(first.text,ru?/исходные типы не установлены/:/source types remain unknown/)
    first.click(0)
    const pending=ui.render(props)
    assert.equal(ui.requests[0],path+'/function?module='+module+'&rva=0x1000&refine=false')
    assert.equal(pending.close.children[0],ru?'Остановить':'Stop')
    pending.close.onClick()
    assert.equal(ui.render(props).section,null)
    ui.render(props).click(2)
    ui.reply({data:reading().detail})
    const mismatch=ui.render(props)
    assert.equal(ui.requests.at(-1),path+'/function?module='+module+'&rva=0x1400&refine=false')
    assert.match(JSON.stringify(mismatch.section),ru?/Не удалось сверить/:/Could not match/)
    assert.ok(!JSON.stringify(mismatch.section).includes('00 00 40 79'))
    assert.equal(ui.render({...props,path:'/deep/'+'a'.repeat(32)}).section,null)
    assert.equal(ui.render({...props,item:structuredClone(item)}).section,null)
  }
})
