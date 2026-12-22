// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {choices,createSwitches} from '../port/independent/web/deep-switches.js'
import {referenceGroups} from '../port/independent/web/deep-references.js'

function image(){
  const add=rva=>'0x'+(0x40000000000000n+BigInt(rva)).toString(16)
  const preview={rva:'0x1000',address:add('0x1000'),imagebase:'0x40000000000000',partial:true,
    module:'1'.repeat(64),digest:'2'.repeat(64),fingerprint:'3'.repeat(64),unwind:true,status:'preview',
    references:[],edges:[],limits:[],instructions:[],extent:{rva:'0x1000',size:64,end:'0x1040'}}
  const put=(rva,mnemonic,bytes)=>preview.instructions.push({rva,address:add(rva),mnemonic,bytes,text:mnemonic})
  put('0x1000','cmp','41 83 fc 06')
  put('0x1004','ja','0f 87 26 00 00 00')
  put('0x100a','lea','48 8d 15 ef 0f 00 00')
  put('0x1011','mov','44 89 e0')
  put('0x1014','movsxd','48 63 04 82')
  put('0x1018','add','48 01 d0')
  put('0x101b','notrack jmp','3e ff e0')
  put('0x1020','mov','48 89 df')
  put('0x1023','cmp','41 83 fc 04')
  put('0x1027','je','74 03')
  for(const rva of ['0x1029','0x102c','0x1030'])put(rva,'ret','c3')
  preview.switches=[{kind:'relative-jump-table',entry_size:4,comparison:'0x1000',guard:'0x1004',default:'0x1030',
    register:'r12d',selector_preserved:true,maximum:6,site:'0x101b',table:'0x2000',
    entries:Array.from({length:7},(_,value)=>({value,target:'0x1020',displacement:0x1020-0x2000,refinement:{
      comparison:'0x1023',site:'0x1027',value:4,taken:value===4,target:value===4?'0x102c':'0x1029'}}))}]
  return {preview,path:'/deep/'+'a'.repeat(32),format:'ELF',architecture:'x86-64'}
}

test('Alternatives keep shared targets but distinguish a checked second condition above 2^53',()=>{
  const input=image()
  const [table]=choices(input)
  assert.equal(table.entries.length,7)
  assert.equal(table.entries[4].refinement.target,'0x102c')
  assert.equal(table.entries[6].refinement.target,'0x1029')
  delete input.preview.switches
  assert.deepEqual(choices(input),[])
})

test('A bad label, offset, comparison, jump, secondary outcome or missing target hides the table',()=>{
  for(const edit of [
    (d,b)=>b.maximum=3,(d,b)=>b.register='eax',(d,b)=>b.table='0x3000',
    (d,b)=>b.default='0x102c',(d,b)=>b.selector_preserved=false,(d,b)=>b.entries[4].value=0,
    (d,b)=>b.entries[1].target='0x102c',(d,b)=>b.entries[4].displacement=0x80000000,
    (d,b)=>b.entries[6].refinement.taken=true,(d,b)=>b.entries[4].refinement.target='0x1020',
    (d,b)=>b.entries[0].refinement.site='0x101b',(d,b)=>b.entries.pop(),
    d=>d.instructions.pop(),d=>d.instructions[0].bytes='41 83 fb 06',d=>d.instructions[1].bytes='77 20',
    d=>d.instructions[2].bytes='48 8d 15 eb 0f 00 00',d=>d.switches.push(d.switches[0]),
    d=>d.digest='other',d=>d.unwind=false,d=>d.instructions[3].address='0x1011'
  ]){
    const input=image()
    edit(input.preview,input.preview.switches[0])
    assert.throws(()=>choices(input),Error,String(edit))
  }
})

test('Keyboard-selectable cases jump to the checked first and second destinations',()=>{
  for(const russian of [false,true]){
    const input=image(),visits=[]
    let current='4'
    const tag=(name,attrs)=>({name,...attrs})
    const h=(type,props,...list)=>typeof type==='function'?type(props):({type,props,list})
    const react={createElement:h,useState:()=>[current,value=>{current=value}]}
    const controls=createSwitches(react,{t:(en,ru)=>russian?ru:en,tag,number:String,button:(name,go,props)=>h('button',{...props,go},name)})
    function render(){
      const byName=new Map()
      function walk(node){
        if(!node?.type)return
        if(node.props?.name)byName.set(node.props.name,node)
        node.list.forEach(walk)
      }
      controls({...input,jump:(...args)=>visits.push(args)}).forEach(walk)
      return byName
    }
    const ui=render()
    ui.get('choice-target').props.go()
    ui.get('choice-next').props.go()
    ui.get('choice-value').props.onChange({target:{value:'6'}})
    render().get('choice-next').props.go()
    ui.get('choice-value').props.onChange({target:{value:'other'}})
    const fallback=render()
    assert(!fallback.has('choice-next'))
    fallback.get('choice-target').props.go()
    assert.deepEqual(visits,[['0x1020',true],['0x102c',true],['0x1029',true],['0x1030',true]])
  }
})

test('A same-image callback argument stays separate from an imported provider',()=>{
  const {preview}=image()
  const at=preview.instructions[2]
  at.bytes='4c 8d 05 0f 00 00 00'
  preview.instructions[3]={...preview.instructions[3],mnemonic:'call',bytes:'e8 2a 00 00 00'}
  preview.edges=[{kind:'direct',site:'0x1011',source:'0x1000',target:'0x1040',name:'menu',target_origin:'candidate'}]
  const via={kind:'direct',site:'0x1011',target:'0x1040',symbol:'menu',slot:5}
  preview.references=[{address:at.address,site:at.rva,rva:'0x1020',register:'r8',kind:'code-address',via,
    bytes:at.bytes,origin:'x86-64 RIP-relative LEA'}]
  const first=referenceGroups(preview)
  assert.equal(first.rejected,0)
  assert.equal(first.groups[0].provider,undefined)
  assert.deepEqual(first.groups[0].via,via)
  for(const change of [{target:'0x1020'},{symbol:'other'},{kind:'import'},{slot:2}]){
    const reply=structuredClone(preview)
    Object.assign(reply.references[0].via,change)
    assert.equal(referenceGroups(preview,reply).rejected,1)
  }
  preview.edges.push(preview.edges[0])
  assert.equal(referenceGroups(preview).rejected,1)
})

test('A table integer can preselect a comparison only within the matching handler and module',()=>{
  const tag=(name,props)=>({name,...props})
  const h=(type,props,...children)=>typeof type==='function'?type(props):({type,props,children})
  const controls=createSwitches({createElement:h,useState:init=>[init,()=>{}]},
    {t:en=>en,tag,number:String,button:(name,go,props)=>h('button',props,name)})
  const x=image()
  const request={module:x.preview.module,rva:x.preview.rva,digest:x.preview.digest,count:7,value:4}
  for(const [delta,want] of [[{},'4'],[{value:6},'6'],[{module:'2'.repeat(64)},'0'],[{rva:'0x1020'},'0'],
       [{digest:'b'.repeat(64)},'0'],[{count:8},'0'],[{value:-1},'0'],[{value:7},'0'],[{value:'4'},'0']]){
    let selection
    const walk=node=>{
      if(node?.props?.name==='choice-value')selection=node.props.value
      if(node?.children)node.children.forEach(walk)
    }
    controls({...x,proposal:{...request,...delta},jump:()=>{}}).forEach(walk)
    assert.equal(selection,want,JSON.stringify(delta))
  }
})
