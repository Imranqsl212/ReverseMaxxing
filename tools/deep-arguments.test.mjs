// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {operationObservations} from '../port/independent/web/deep-inspector.js'
import {argumentEvidence,argumentExpression,createArgument} from '../port/independent/web/deep-arguments.js'

const ref=(digit,rva)=>({module:digit.repeat(64),module_sha256:String(+digit+1).repeat(64),rva,address:rva})
const location=(address,opcode)=>({operation:address+':1',address,opcode,block:'0',lines:[5]})
const word={bits:32,parameter:0},library='libprint.dylib',name='_gap',architecture='arm64',format='Mach-O'
const insn=(address,text,bytes)=>({address,text,bytes,mnemonic:text.split(' ')[0]})
function sample(){
  // Equal RVAs in two modules. The observed comparison uses a different
  // immediate from the native instruction implementing that comparison.
  const source=ref('1','0x100'),target=ref('3','0x100')
  const bridge={...ref('1','0x200'),site:'0x200',edge:2}
  const mask={...location('0x100','INT_AND'),parameter_input:0,range:['0','3'],constant:'0x3'}
  const call={...location('0x104','CALL'),edge:1,site:'0x104'}
  const use={...location('0x100','INT_LESS'),parameter_input:1,constant:'0x7',condition:'false'}
  const item={kind:'provider-argument',scope:'argument-use-only',bits:32,source,target,bridge,mask,
    transfer:'mask',call,caller_parameter:0,callee_parameter:0,uses:[use]}
  const page=(ref,instructions,ops)=>({
    function:{...ref,architecture,format,name,status:'ok',thunk:ref===bridge,exported:ref===target},
    outgoing:[],more_outgoing:null,
    body:{rva:ref.rva,address:ref.address,status:'ok',imagebase:'0x0',facts:{enabled:true,partial:false},
      instructions,line_map:ops.map(([s])=>({address:s.address,line:5})),parameters:[{size:4}],
      high_operations:ops.map(([s,width])=>({id:s.operation,address:s.address,block:'0',opcode:s.opcode,width})),
      flow:{version:1,partial:false,operations:ops.map(([s,,inputs,target])=>({id:s.operation,inputs,target}))}}})
  const view=page(source,[insn('0x100','and w0,w0,#0x3','00 04 00 12'),insn('0x104','bl 0x200','3f 00 00 94'),
    insn('0x108','ret','c0 03 5f d6')],[
      [mask,32,[word,{bits:32,raw:'0x3'}]],[call,null,[{bits:64},{bits:32,source:mask.operation}],'0x200'],
      [location('0x108','RETURN'),null,[{bits:64,raw:'0x0'}]]])
  const stub=page(bridge,[insn('0x200','adrp x16,0x1000','10 00 00 b0'),
    insn('0x204','ldr x16,[x16]','10 02 40 f9'),insn('0x208','br x16','00 02 1f d6')],[])
  const provider=page(target,[insn('0x100','cmp w0,#0x8','1f 20 00 71')],[[use,8,[{bits:32,raw:'0x7'},word]]])
  const link={via_thunk:bridge.rva,symbol:name,status:'linked',computed:false,truncated:false,conflicts:[]}
  view.outgoing.push({...link,id:1,kind:'direct',source,target:bridge,site:call.site,candidates:[]})
  stub.outgoing.push({...link,id:2,kind:'import',source:bridge,target,site:bridge.rva,origin:'Ghidra thunk',
    library,declaration:'Mach-O nlist',declarations:[{symbol:name,library,origin:'Mach-O nlist'}],
    candidates:[{...target,mid:target.module,known_function:true,library,library_origin:'install-name',
      catalog_status:'ready',architecture,format,symbol:name}]})
  return {view,stub,provider,item}
}
function check({view,stub,provider,item}){return argumentEvidence(item,view,stub,provider)}
test('A masked argument reaches one linked library with the operand order preserved',()=>{
  const pair=sample(),proof=check(pair)
  assert.equal(proof.edge.library,library)
  assert.equal(proof.instructions[0].text,'cmp w0,#0x8')
  assert.equal(argumentExpression(pair.item.uses[0]),'0x7 < x')
  const {item,view:detail}=pair
  const packet={version:1,enabled:true,partial:false,reasons:[],items:[item]}
  assert.deepEqual(operationObservations(packet,{detail}).items,[item])
  assert.deepEqual(operationObservations({...packet,partial:true},{detail}).items,[])
  assert.deepEqual(operationObservations(packet,{detail,edge:detail.outgoing[0]}).items,[])
})
test('A stale, ambiguous or partial path cannot supply a condition',()=>{
  for(const edit of [
    s=>s.view.function.module_sha256=s.provider.function.module_sha256,
    s=>s.view.body.flow.operations[1].inputs[1].source='different',
    s=>s.stub.body.instructions[0].text='adrp x0,0x1000',
    s=>s.stub.outgoing[0].candidates.push({}),
    s=>s.stub.outgoing[0].declarations[0].library='libother.dylib',
    s=>s.stub.outgoing[0].via_thunk=null,
    s=>s.stub.outgoing[0].truncated=true,
    s=>s.provider.function.format='ELF',
    s=>s.provider.body.flow.partial=true,
    s=>s.provider.body.high_operations[0].block='2',
    s=>s.provider.body.flow.operations[0].inputs[1]={bits:32,parameter:1},
    s=>s.item.mask.range[1]='4',
    s=>s.item.mask.parameter_input=1,
    s=>s.item.mask=null,
    s=>s.item.uses[0].condition='true',
    s=>s.item.uses[0].constant='0x8',
    s=>s.item.uses[0].parameter_input=0,
    s=>s.item.uses[0].lines=[],
    s=>s.item.uses=[null],
    s=>s.item.uses[0].address='0x108',
    s=>s.item.uses[0].opcode='INT_SLESS',
    s=>s.item.uses[0].opcode='__proto__',
    s=>s.item.bridge.edge=1,
    s=>s.item.bits=16,
    s=>s.item.scope='declaration',
    s=>s.item.source=null
  ]){
    const pair=structuredClone(sample())
    edit(pair)
    assert.equal(check(pair),null,String(edit))
  }
})
test('Opening the verification panel reads exactly two same-project details with refinement off',()=>{
  const {item,view:detail,stub,provider}=sample(),path='/deep/'+'a'.repeat(32)
  const calls=[],React={createElement:(component,props,...children)=>({component,props,children}),useMemo:fn=>fn()}
  const Path=createArgument(React,{t:en=>en,tag:key=>({key}),bits:String,useRead:url=>{
    calls.push(url)
    return {data:url?.includes(item.bridge.module)?stub:provider}
  }})
  const fold=Path({item,path,detail}).children[0]
  assert.deepEqual(calls,[])
  const page=fold.children[0]()
  const output=page.component(page.props)
  assert.equal(output.props.key,'argument-evidence')
  assert.deepEqual(calls,[item.bridge,item.target].map(row=>
    path+'/function?module='+row.module+'&rva='+row.rva+'&refine=false'))
})
