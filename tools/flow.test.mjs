// SPDX-License-Identifier: MIT
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {accessRows,buildFlow,commentStarts,declarationLine,edgePath,integerRows,integerText,listingRange,operationSites,pointerEvidence,signaturePair,sourceLinks,sourceParts,sourceRows,tokenFacts,typeRows} from '../port/independent/web/flow.js'

test('only complete headers with an exact declaration token can be cited',()=>{
  const text='ulong pages(ulong param_1)'
  const pseudocode='\r\n/* Ghidra warning */\r\n'+text+'\r\n\r\n{\r\n  return pages(0);\r\n}'
  const decl={line:3,column:7,end_column:12,text:'pages',kind:'function',address:null}
  const call={...decl,line:6,column:10,end_column:15,address:'0x200',callee:'0x200'}
  const d={name:'pages',pseudocode,line_map:[decl,call]}
  assert.deepEqual(declarationLine(d),{line:3,text})
  assert.deepEqual(declarationLine({...d,name:'new name',original_name:'pages'}),{line:3,text})
  assert.deepEqual(declarationLine({...d,pseudocode:pseudocode.replace(')\r\n\r\n{',') {')}),{line:3,text:text+' {'})
  for(const x of [{line_map:[]},{clipped:true},{missing:true},{name:'other'},{line_map:[decl,decl]},
    {line_map:[call]},{line_map:[{...decl,column:8}]},{line_map:[{...decl,callee:'0x200'}]},
    {pseudocode:pseudocode.replace('*/','')},{pseudocode:pseudocode.replace('{',';')},
    {pseudocode:pseudocode.replace('ulong param_1','\nulong param_1')},
    {pseudocode:pseudocode.replace('/* Ghidra warning */','void foo(void){')}])
    assert.equal(declarationLine({...d,...x}),null)
})

test('an undefined scalar is a size observation, never a type guess or a known sign',()=>{
  const signature=(name,source='inferred',kind='scalar')=>({type_info:{
    variables:[{role:'return',source,ref:0,name:''}],
    types:[{kind:'alias',name:'item',size:4,target:1},{kind,name,size:4,signed:true}]}})
  const a=signature('undefined4'),b=signature('int','imported')
  const before=structuredClone(a)
  const [row]=signaturePair(a,b).rows
  const [left,right]=row.sides
  assert.equal(left.status,'missing')
  assert.equal(left.source,'inferred')
  assert.equal(left.bytes,4)
  assert.equal(left.signed,null)
  assert.equal(row.width,false)
  assert.equal(row.sign,null)
  assert.equal(right.status,'declared')
  assert.equal(signaturePair(signature('char'),b).rows[0].sides[0].status,'inferred')
  assert.equal(signaturePair(signature('undefined4','user','struct'),b).rows[0].sides[0].status,'declared')
  assert.equal(signaturePair(signature('undefinedCounter'),b).rows[0].sides[0].status,'inferred')
  assert.deepEqual(a,before)
})

test('signature comparison separates ordinal, byte count, scalar sign and provenance',()=>{
  const sample=(source,name,size,signed)=>({type_info:{variables:[
    {role:'return',source,ref:0,name:''},{role:'parameter',source,ref:1,name},
    {role:'local',source:'inferred',ref:2,name}],
    types:[{kind:'scalar',name:'void',size:0},{kind:'alias',name:'counter',size,target:2},
      {kind:'scalar',name:'word',size,signed}]}})
  const a=sample('imported','x',4,false),b=sample('inferred','y',8,true)
  const [ret,arg]=signaturePair(a,b).rows
  assert.equal(ret.pos,0)
  assert.equal(ret.width,null)
  assert.equal(ret.sign,null)
  assert.equal(arg.pos,1)
  assert.equal(arg.width,true)
  assert.equal(arg.sign,true)
  assert.deepEqual(arg.sides.map(x=>[x.name,x.bytes,x.signed,x.source]),
    [['x',4,false,'imported'],['y',8,true,'inferred']])
  assert.deepEqual(signaturePair(b,a).rows[1].sides,[...arg.sides].reverse())
  assert.equal(signaturePair(a,a).rows[1].sign,false)
  b.type_info.types[2].kind='pointer'
  assert.equal(signaturePair(a,b).rows[1].sign,null)
  b.type_info.variables.splice(1,1)
  assert.deepEqual(signaturePair(a,b),{issue:'arity',counts:[1,0]})
  for(const edit of [
    info=>info.partial=true,info=>info.variables.splice(0,1),
    info=>info.types[1].target=1,info=>info.types[2].size=2,
    info=>info.variables[1].ref=3,info=>info.variables[1].source='unrecognized'
  ]){
    const x=structuredClone(a)
    edit(x.type_info)
    assert.deepEqual(signaturePair(a,x),{issue:'partial'})
  }
})

test('raw operation names at one address remain distinct from reconstructed operations',()=>{
  const address='0xfffffffffffffff0'
  const ops=[{opcode:'INT_SRIGHT',text:'v >> 0x22'},{opcode:'COPY',text:'x = v'},{opcode:'COPY',text:'y = x'}]
  const ins={address,text:'SAR r0,0x22',pcode:ops}
  const detail={instructions:[ins],operations:ops.map(o=>({...o,address})),
    high_operations:[{address,opcode:'INT_SDIV'}]}
  assert.deepEqual(operationSites(detail).get(address),
    {asm:'SAR r0,0x22',codes:['INT_SRIGHT','COPY','COPY'],partial:false})
  assert.ok(operationSites({...detail,listing_clipped:true}).get(address).partial)
  for(const changes of [
    {instructions:[ins,ins]},{operations:[]},{operations:[...detail.operations].reverse()},
    {operations:detail.operations.map(o=>({...o,address:'0xfffffffffffffff1'}))},
    {instructions:[{...ins,pcode:ops.map(o=>({...o,text:'different'}))}]}
  ])assert.equal(operationSites({...detail,...changes}).size,0)
  const empty={instructions:[{address,text:'NOP',pcode:[]}],operations:[]}
  assert.deepEqual(operationSites(empty).get(address).codes,[])
})

test('source map separates files and keeps all addresses of a source line',()=>{
  const pcs=['0x8000000000000001','0x8000000000000002','0x8000000000000003','0x8000000000000004']
  const detail={instructions:pcs.map(address=>({address,bytes:'ff'})),source_lines:{
    items:pcs.slice(0,3).map((address,i)=>({address,file_id:i===1?2:1,line:9,start:pcs[0],end_exclusive:pcs[3]})),
    unresolved:[{address:pcs[3],reason:'no_line'}]}}
  const table=sourceRows(detail)
  assert.equal(table.partial,true)
  assert.deepEqual(table.groups.map(g=>[g.id,g.rows.map(i=>i.address)]),[['1/9',[pcs[0],pcs[2]]],['2/9',[pcs[1]]]])
  assert.deepEqual(table.unresolved,detail.source_lines.unresolved)
  assert.equal(table.byAddress.size,3)
  assert.equal(sourceRows({}),null)
})

test('only unique whole instructions receive source labels',()=>{
  const address='0x20',ins={address,bytes:'a2 5F'}
  const item={address,start:'0x1f',end_exclusive:'0x22',file_id:1,line:17}
  const read=(items,instructions=[ins],unresolved=[])=>sourceRows({instructions,source_lines:{items,unresolved}})
  const ok=read([item])
  assert.equal(ok.partial,false)
  assert.equal(ok.byAddress.get(address).line,17)
  for(const data of [read([item,item]),read([item],[ins,ins]),read([item],[ins],[{address,reason:'gap'}]),
      ...[{file_id:0},{line:-1},{line:1.5},{start:'0x21'},{end_exclusive:'0x21'},{line:0}].map(change=>read([{...item,...change}])),
      ...['','aa  ','12  34','not bytes',null].map(bytes=>read([item],[{address,bytes}]))]){
    assert.equal(data.byAddress.size,0)
    assert.equal(data.partial,true)
  }
})

test('pointer qualifiers distinguish a const pointer from a pointer to const at every level',()=>{
  const data={types:[{kind:'pointer',target:1},{kind:'alias',target:2},
    {kind:'pointer',target:3},{kind:'scalar'}]}
  const v={role:'parameter',name:'p',ref:0,source:'imported',
    dwarf:{function_die:'0x3',parameter_die:'0x9',qualifiers:[['const'],['restrict'],['const','volatile']]}}
  assert.deepEqual(pointerEvidence(data,v),{fn:'0x3',param:'0x9',marks:['p · const','*p · restrict','**p · const volatile']})
  for(const qualifiers of [[[],[]],['const',[],[]],[[],[],['const','const']],[[],['other'],[]]]){
    assert.equal(pointerEvidence(data,{...v,dwarf:{...v.dwarf,qualifiers}}),null)
  }
  assert.equal(pointerEvidence(data,{...v,source:'inferred'}),null)
  assert.equal(pointerEvidence(data,{...v,role:'local'}),null)
  data.types[2].target=1
  assert.equal(pointerEvidence(data,v),null)
})

function numericDetail(){
  return {
    instructions:[{address:'0x10'}],
    high_operations:[{id:'0x10:4',address:'0x10',opcode:'INT_SLESS',width:8}],
    parameters:[{index:0,name:'size',size:8,symbol_id:'23'}],
    integer_uses:{items:[{operation:'0x10:4',
      inputs:[{bits:64,parameter:0,path:['COPY','CAST']},{bits:64,raw:'0xfffffffffffffffe'}]}]}
  }
}
test('integer rows keep direct parameter provenance, input widths and exact constants',()=>{
  const d=numericDetail()
  const {rows,partial}=integerRows(d)
  assert.equal(partial,false)
  assert.equal(rows.length,1)
  assert.deepEqual(rows[0].inputs,[{bits:64,parameter:0,name:'size',symbol:'23',path:['COPY','CAST']},
    {bits:64,raw:'0xfffffffffffffffe',signed:'-2',unsigned:'18446744073709551614'}])
  d.high_operations[0].opcode='INT_RIGHT'
  d.high_operations[0].width=64
  d.integer_uses.items[0].inputs[1]={bits:8,raw:'0x2'}
  assert.equal(integerRows(d).rows[0].inputs[1].unsigned,'2')
  d.high_operations[0].opcode='INT_SEXT'
  d.integer_uses.items[0].inputs=[{bits:32}]
  assert.deepEqual(integerRows(d).rows[0].inputs,[{bits:32}])
})
test('integer rows reject ambiguous and inconsistent assignments',()=>{
  for(const edit of [
    d=>d.instructions.push({address:'0x010'}),
    d=>d.high_operations[0].opcode='INT_MULT',
    d=>d.high_operations[0].address='0x11',
    d=>d.high_operations[0].width=32,
    d=>d.high_operations.push(d.high_operations[0]),
    d=>d.parameters[0].size=4,
    d=>d.parameters.push({...d.parameters[0],index:1}),
    d=>d.parameters.push({...d.parameters[0],symbol_id:'24'}),
    d=>d.integer_uses.items[0].inputs[1].bits=32,
    d=>d.integer_uses.items[0].inputs[1].raw='0x10000000000000000',
    d=>d.integer_uses.items[0].inputs[0].raw='0x1',
    d=>d.integer_uses.items[0].inputs[0].path=['LOAD'],
    d=>d.integer_uses.items[0].inputs[0].path=Array(9).fill('CAST')
  ]){
    const d=numericDetail()
    edit(d)
    assert.deepEqual(integerRows(d),{rows:[],partial:true})
  }
})

test('far jumps fit one window and restore only a range that still contains the new target',()=>{
  assert.deepEqual(listingRange(31,15),{start:0,end:31})
  assert.deepEqual(listingRange(5000,-1),{start:0,end:220})
  assert.deepEqual(listingRange(5000,219),{start:0,end:220})
  assert.deepEqual(listingRange(264,218,null,220,221),{start:0,end:222})
  assert.deepEqual(listingRange(264,218,{start:0,end:220},220,221),{start:0,end:222})
  assert.deepEqual(listingRange(800,433,{start:200,end:440},220,449),{start:200,end:450})
  assert.deepEqual(listingRange(800,433,{start:200,end:580},220,449),{start:200,end:580})
  assert.deepEqual(listingRange(5000,220),{start:110,end:330})
  assert.deepEqual(listingRange(5000,4999),{start:4780,end:5000})
  assert.deepEqual(listingRange(5000,2510,{start:2250,end:2690}),{start:2250,end:2690})
  assert.deepEqual(listingRange(5000,2510,{start:20,end:240}),{start:2400,end:2620})
  assert.deepEqual(listingRange(5000,2510,{start:0,end:7000}),{start:2400,end:2620})
})

test('distant source windows use the same comment state as sequential rendering',()=>{
  const lines=['"/*"','// /*','a /* first','  * details',' */ x /* second','a','b','c',' */',"char c='/'", 'tail']
  const spans=new Map()
  assert.deepEqual([...commentStarts(lines,spans)],[0,0,0,1,1,1,1,1,1,0,0])
  spans.set(3,[{column:3,end_column:5,text:'/*',kind:'literal'}])
  const states=commentStarts(lines,spans)
  let before=false
  for(const [i,line] of lines.entries()){
    assert.equal(!!states[i],before)
    before=sourceParts(line,spans.get(i+1),before).inComment
  }
})

function accessDetail(){
  return {
    instructions:[{address:'0x000a'}],
    parameters:[{index:0,name:'p',size:8}],
    high_operations:[{id:'0xa:1',address:'0xA',opcode:'LOAD',width:16}],
    accesses:{items:[{parameter:0,address:'0xa',operation:'0xa:1',kind:'read',offset:8,scale:12,size:2}]},
    type_info:{variables:[{name:'p',role:'parameter',source:'imported',ref:0}],types:[
      {kind:'pointer',size:8,target:1},{kind:'alias',size:12,target:2},
      {kind:'struct',size:12,name:'Board',debug:'DWARF',count:1,members:[{name:'row',offset:4,size:8,ref:3}]},
      {kind:'array',count:2,element_size:4,size:8,target:4},
      {kind:'struct',size:4,name:'Point',debug:'DWARF',count:1,members:[{name:'x',offset:0,size:2,ref:5}]},
      {kind:'scalar',size:2}]}
  }
}
test('accesses identify loads and stores, with separate base, scale and nested field',()=>{
  const d=accessDetail()
  const expected={path:'Board[i].row[1].x',member:{name:'x',index:4,offset:0}}
  assert.deepEqual(accessRows(d).rows[0].record,expected)
  Object.assign(d.high_operations[0],{opcode:'STORE',width:null,stored_bits:16})
  d.accesses.items[0].kind='write'
  assert.deepEqual(accessRows(d).rows[0].record,expected)
  d.high_operations[0].stored_bits=8
  assert.deepEqual(accessRows(d),{rows:[],partial:true,unresolved:0})
})
test('one symbol cannot identify two input slots in an older stored field observation',()=>{
  const d=accessDetail()
  d.parameters[0].symbol_id='44'
  d.parameters.push({index:1,symbol_id:'44',name:'other',size:8})
  assert.deepEqual(accessRows(d),{rows:[],partial:true,unresolved:0})
  d.accesses={items:[],unresolved:1,unbound:[{operation:'0xa:1',reason:'ambiguous-parameter'}]}
  assert.deepEqual(accessRows(d).unbound,[{address:'0xa',operation:'0xa:1',kind:'read',size:2,reason:'ambiguous-parameter'}])
})
test('a parameter token can be renumbered only with its own local symbol and slot',async()=>{
  const {sourceParameter}=await import('../port/independent/web/flow.js')
  const slot={index:0,name:'rows',symbol_id:'44'}
  const seen={kind:'variable',parameter:0,text:'rows',parameter_symbol:'44'}
  const newer={...slot,symbol_id:'45'},next={...seen,parameter_symbol:'45'}
  assert.equal(sourceParameter([slot],seen),slot)
  assert.equal(sourceParameter([newer],next),newer)
  assert.equal(sourceParameter([newer],seen),null)
  assert.equal(sourceParameter([slot],next),null)
  for(const variant of [{index:1},{symbol_id:'45'},{name:'other'},{}])
    assert.equal(sourceParameter([slot,{...slot,...variant}],seen),null)
  const high='9007199254740993'
  const exact={...slot,symbol_id:high}
  assert.equal(sourceParameter([exact],{...seen,parameter_symbol:high}),exact)
  assert.equal(sourceParameter([exact],{...seen,parameter_symbol:String(Number(high))}),null)
  for(const edit of [{text:'other'},{parameter:-1},{kind:'comment'},{parameter_symbol:44}]){
    assert.equal(sourceParameter([slot],{...seen,...edit}),null)
  }
})
test('a fixed offset into a later record is a relative layout, with no array bound',()=>{
  const d=accessDetail()
  const item=d.accesses.items[0]
  Object.assign(item,{offset:32,scale:null})
  assert.deepEqual(accessRows(d).rows[0].record,{path:'Board[2].row[1].x',
    relative:{index:2,stride:12,offset:8},member:{name:'x',index:4,offset:0}})
  for(const offset of [23,24,27,29,30,31,33,35]){
    item.offset=offset
    assert.equal(accessRows(d).rows[0].record,null)
  }
  item.offset=32
  item.scale=12
  assert.equal(accessRows(d).rows[0].record,null)
  item.scale=null
  const layout=d.type_info.types[2]
  layout.members.push({name:'tail',size:0,offset:12,ref:3})
  layout.count=2
  assert.equal(accessRows(d).rows[0].record,null)
  layout.members.pop()
  layout.count=1
  layout.debug=null
  assert.equal(accessRows(d).rows[0].record,null)
})
test('a matching numerical offset alone is not evidence for a named field',()=>{
  for(const edit of [
    d=>d.type_info.variables[0].source='inferred',
    d=>d.type_info.variables[0].name='other',
    d=>d.type_info.partial=true,
    d=>d.type_info.types[2].count=2,
    d=>d.type_info.types[2].debug=null,
    d=>d.type_info.types[2].kind='union',
    d=>d.type_info.types[4].members[0].bits=16,
    d=>d.type_info.types[3].element_size=1,
    d=>d.type_info.types[1].target=1,
    d=>d.accesses.items[0].scale=4,
    d=>d.accesses.items[0].offset=9
  ]){
    const d=accessDetail()
    edit(d)
    assert.equal(accessRows(d).rows[0].record,null)
  }
})
test('reject access rows when instructions, parameters or operation widths no longer match',()=>{
  for(const edit of [
    d=>d.high_operations[0].width=8,
    d=>d.high_operations[0].address='0xb',
    d=>d.high_operations.push(d.high_operations[0]),
    d=>d.parameters.push(d.parameters[0]),
    d=>d.instructions.push(d.instructions[0]),
    d=>d.instructions=[],
    d=>d.accesses.items[0].kind='write',
    d=>d.accesses.items[0].offset=-1,
    d=>d.accesses.items[0].scale=0
  ]){
    const d=accessDetail()
    edit(d)
    assert.deepEqual(accessRows(d),{rows:[],partial:true,unresolved:0})
  }
})

test('repeated instruction addresses cannot select the first row silently',()=>{
  const {byLine,byAddress,missing}=sourceLinks({pseudocode:'value',
    instructions:[{address:'0xa'},{address:'0X0A'}],line_map:[{address:'0xa',line:1}]})
  assert.equal(missing,1)
  assert.equal(byLine.size,0)
  assert.equal(byAddress.size,0)
})

test('unresolved operations reuse verified locations only and do not copy inferred identity',()=>{
  const d=accessDetail()
  Object.assign(d.accesses.items[0],{reason:'indirect',name:'other',record:{path:'guessed'}})
  const row=accessRows(d).rows[0]
  assert.equal(row.reason,undefined)
  assert.equal(row.name,'p')
  assert.equal(row.record.path,'Board[i].row[1].x')
  d.accesses={items:[],unresolved:1,unbound:[{operation:'0xa:1',reason:'indirect',address:'0xff',size:88,parameter:0,offset:9}]}
  assert.deepEqual(accessRows(d).unbound,[{operation:'0xa:1',address:'0xa',kind:'read',size:2,reason:'indirect'}])
  d.high_operations[0].address='0xff'
  assert.deepEqual(accessRows(d),{rows:[],partial:true,unresolved:1})
})

test('producer links require a unique operation on each side and the exact operand width',()=>{
  const load={id:'0xf:2',address:'0xf',opcode:'MULTIEQUAL',width:32}
  const div={id:'0x10:4',address:'0x10',opcode:'INT_DIV',width:32}
  const edge={operation:div.id,input:0,source:load.id}
  const detail=()=>({instructions:[{address:'0x0f'},{address:'0x10'}],high_operations:[{...div},{...load}],
    integer_uses:{items:[{operation:div.id,inputs:[{bits:32},{bits:32,raw:'0xb'}]}],definitions:[{...edge}]}})
  const expected={operation:load.id,address:'0xf',opcode:'MULTIEQUAL'}
  assert.deepEqual(integerRows(detail()).rows[0].inputs[0],{bits:32,definition:expected})
  for(const edit of [d=>d.high_operations.push({...load}),d=>d.high_operations[1].width=64,
      d=>d.high_operations[1].address='0x10',d=>d.instructions.shift(),
      d=>d.integer_uses.definitions[0].source=div.id,d=>d.integer_uses.definitions[0].input=1,
      d=>d.integer_uses.definitions.push(edge),d=>d.integer_uses.definitions[0].input='0',
      d=>d.integer_uses.definitions[0].source='0x0f:1']){
    const d=detail()
    edit(d)
    const result=integerRows(d)
    assert.equal(result.partial,true)
    assert.deepEqual(result.rows[0].inputs,[{bits:32},{bits:32,raw:'0xb',signed:'11',unsigned:'11'}])
  }
})

test('integer tokens retain base, width and exact values through 64 bits',()=>{
  for(const [text,value] of [
    ['0xFEDCBA9876543210ULL','18364758544493064720'],['+9007199254740993u','9007199254740993'],
    ['-0x8000000000000000','-9223372036854775808'],['017','15'],['0b1101lu','13'],['-0','0']
  ])assert.equal(integerText(text),value)
  for(const input of ['1.0','08','0x1p3','3e9','12f','-0x','2uuu','0o73',"'a'",'1\n','0'.repeat(128),null,25])
    assert.equal(integerText(input),null)
  const token={kind:'literal',text:'0xfedcba9876543210',scalar:{bits:64,raw:'0xfedcba9876543210'}}
  assert.deepEqual(tokenFacts(token),{index:null,parent:null,decimal:'18364758544493064720',
    scalar:{bits:64,raw:token.text,unsigned:'18364758544493064720',signed:'-81985529216486896'}})
  assert.equal(tokenFacts({...token,text:'0x10'}).mismatch,true)
  for(const scalar of [{bits:0,raw:'0x0'},{bits:65,raw:'0x0'},{bits:8,raw:'0x100'},{bits:8,raw:123}])
    assert.equal(tokenFacts({...token,scalar}).scalar,undefined)
})

test('fields, enum constants and variables are associated with the exact definition',()=>{
  const t={kind:'field',parent_ref:0,field_offset:8,text:'count'}
  const info={types:[{kind:'struct',members:[{name:'count',offset:8,ref:1}]},
    {kind:'enum',values:[{name:'small',value:'-3'}]}]}
  assert.deepEqual(tokenFacts(t,info),{parent:0,index:1,offset:8})
  for(const change of [{field_offset:4},{field_offset:null},{parent_ref:'0'},{text:'Count'}])
    assert.equal(tokenFacts({...t,...change},info).index,null)
  info.types[0].members.push({name:'count',offset:8,ref:1})
  assert.equal(tokenFacts(t,info).index,null)
  assert.equal(tokenFacts({kind:'literal',type_ref:1,text:'small'},info).enumValue,'-3')
  assert.equal(tokenFacts({kind:'variable',type_ref:1,text:'small'},info).enumValue,undefined)
  const part={kind:'variable',symbol_ref:0,symbol_offset:2,type_ref:1,text:'color'}
  const data={types:[{name:'Color',size:3},{name:'u8',size:1}]}
  assert.deepEqual(tokenFacts(part,data),{index:1,symbol:0,symbolOffset:2,parent:null})
  assert.equal(tokenFacts({...part,symbol_offset:3},data).symbolOffset,undefined)
  assert.equal(tokenFacts({...part,symbol_ref:'0'},data).symbol,undefined)
})

test('an adjacent field describes the record even when COPY has no matching variable symbol',()=>{
  const type_info={types:[{name:'Color',kind:'struct',members:[{name:'red',offset:0,ref:1}]},{name:'byte'}]}
  const variable={kind:'variable',text:'color',line:1,column:1,end_column:6,type_ref:1}
  const field={kind:'field',text:'red',line:1,column:7,end_column:10,field_offset:0,parent_ref:0}
  const source=pseudocode=>sourceLinks({pseudocode,type_info,line_map:[variable,field]}).spans.get(1)
  assert.deepEqual(source('color.red')[0].memberAccess,{op:'.',field})
  assert.equal(source('color+red')[0].memberAccess,undefined)
  assert.equal(source('color.red')[0].symbol_ref,undefined)
  assert.equal(variable.memberAccess,undefined)
})

test('read mode preserves punctuation and comments and never splits a signed engine token',()=>{
  const text='  📏  -0x3UL  /* block'
  const token={line:1,column:7,end_column:13,text:'-0x3UL',kind:'literal'}
  const {spans}=sourceLinks({pseudocode:text,line_map:[token]})
  const {parts,inComment}=sourceParts(text,spans.get(1))
  assert.ok(inComment)
  assert.equal(parts.map(p=>p.text).join(''),text)
  assert.deepEqual(parts.filter(p=>p.token).map(p=>p.token),[token])
  const next=sourceParts('hidden(); */ visible();',[],inComment)
  assert.equal(next.inComment,false)
  assert.deepEqual(next.parts.filter(p=>p.kind==='word').map(p=>p.text),['visible'])
  const {spans:bad,missing}=sourceLinks({pseudocode:text,line_map:[
    token,{...token,column:8,text:'0x3UL'},{...token,column:9,text:'x3UL'}
  ]})
  assert.equal(bad.get(1).length,0)
  assert.equal(missing,3)
})

test('type layout inserts only reported gaps in complete, consistent layouts',()=>{
  const members=[{offset:0,size:1},{offset:4,size:2},{offset:4,size:2}]
  const gaps=[{offset:1,size:3},{offset:6,size:2}]
  const value={members,gaps,count:3,size:8}
  assert.deepEqual(typeRows(value).map(row=>row.gap||row.field),[members[0],gaps[0],members[1],members[2],gaps[1]])
  for(const patch of [{count:4},{size:7},{gaps:[]},{gaps:[{offset:1,size:4}]},{gaps:[{offset:3,size:-2}]}])
    assert.deepEqual(typeRows({...value,...patch}).map(row=>row.field),members)
  assert.deepEqual(typeRows(null),[])
})

test('source links keep both directions, exact integers and the evidence order',()=>{
  const a='0x20000000000001',b='0x20000000000000'
  const data={pseudocode:'f(x);\r\nreturn x;',instructions:[{address:b},{address:a}],line_map:[
    {line:1,address:a},{line:1,address:b},{line:2,address:a},{line:1,address:'0X0020000000000001'}
  ]}
  const {byLine,byAddress,missing}=sourceLinks(data)
  assert.deepEqual([...byLine],[[1,[a,b]],[2,[a]]])
  assert.deepEqual([...byAddress],[[a,[1,2]],[b,[1]]])
  assert.equal(missing,0)
})

test('links reject missing instructions, non-existent lines and stale UTF-16 spans',()=>{
  const token={line:1,address:'0x01',column:4,end_column:8,text:'size'}
  const data={pseudocode:'📏 size;\n',instructions:[{address:'0x1'},{address:'0x2'}],line_map:[
    token,{...token,text:'SIZE',address:'0x2'},{...token,address:'0x3'},{...token,line:3},
    {...token,column:0},{...token,end_column:9},{...token,line:0},{...token,line:'1'},
    null,{line:1,address:null,kind:'type'}
  ]}
  const {byLine,byAddress,missing}=sourceLinks(data)
  assert.deepEqual([...byLine],[[1,['0x1']]])
  assert.deepEqual([...byAddress],[['0x1',[1]]])
  assert.equal(missing,7)
  assert.equal(sourceLinks({...data,pseudocode:''}).byLine.size,0)
  assert.equal(sourceLinks(null).byAddress.size,0)
})

const node=i=>({id:String(i),address:'0x'+(0x1000+i).toString(16),instructions:[]})
const edge=(a,b,label='flow')=>({source:String(a),target:String(b),label})

test('CFG preserves branch labels, ranks joins below both paths, and never treats calls as branches',()=>{
  const m=buildFlow({address:'0x1000',calls:['0x1009'],cfg:{nodes:[0,1,2,3].map(node),
    edges:[edge(0,1,'true'),edge(0,2,'false'),edge(1,3),edge(2,3)]}})
  assert.deepEqual(m.nodes.map(n=>n.rank),[0,1,1,2])
  assert.deepEqual(m.nodes[0].out.map(e=>e.label),['true','false'])
  assert.deepEqual(m.nodes[3].in.map(e=>e.from),[1,2])
  assert.notEqual(m.nodes[1].x,m.nodes[2].x)
  assert.equal(m.edges.length,4)
  assert.equal(m.partial,false)
})

test('cycles, self-edges and disconnected blocks have stable finite SVG routes',()=>{
  const m=buildFlow({address:'0x01002',cfg:{nodes:[0,1,2,3].map(node),
    edges:[edge(0,1),edge(1,2),edge(2,0),edge(3,3)]}})
  assert.equal(m.entry,2)
  assert.equal(m.edges.filter(e=>e.loop).length,2)
  for(const e of m.edges){
    const path=edgePath(m.nodes[e.from],m.nodes[e.to],e)
    assert.match(path,/^M/)
    assert.doesNotMatch(path,/NaN|undefined|Infinity/)
  }
})

test('fallback uses exact 64-bit addresses and retains only instructions in each block',()=>{
  const a='0xfffffffffffffff0',b='0xfffffffffffffff1',c='0xfffffffffffffff2'
  const m=buildFlow({address:a,blocks:[{address:a,end:a,successors:[b]},{address:b,end:b}],
    instructions:[{address:c},{address:b},{address:a}]})
  assert.equal(m.high,false)
  assert.deepEqual(m.nodes.map(n=>n.body),[[{address:a}],[{address:b}]])
  assert.equal(m.edges[0].label,'flow')
  assert.equal(m.partial,false)
})

test('large or partial graphs remain bounded and do not create missing blocks',()=>{
  const m=buildFlow({cfg:{nodes:Array.from({length:2048},(_,i)=>node(i)),
    edges:[...Array.from({length:1024},(_,i)=>edge(i,i+1)),edge(0,77,'<img>')]}})
  assert.equal(m.nodes.length,1024)
  assert.equal(m.nodes.at(-1).rank,1023)
  assert.equal(m.edges.length,1024)
  assert.equal(m.edges.at(-1).label,'flow')
  assert.ok(m.partial)
  assert.deepEqual(buildFlow({cfg:{nodes:[null,node(0),node(0)],edges:[{}]}}).edges,[])
  assert.ok(buildFlow({blocks:[{address:'0x1',successors:['0xff']}]}).partial)
})

test('overlapping CFG ranges and explicit high-level blocks retain all owners and reject stale rows',()=>{
  const instructions=['0x10','0x11','0x12'].map(address=>({address,text:'ret'}))
  const blocks=[{address:'0x10',end:'0x12'},{address:'0x11',end:'0x11'}]
  const low=buildFlow({blocks,instructions})
  assert.deepEqual([...low.byAddress],[['0x10',[0]],['0x11',[0,1]],['0x12',[0]]])
  const nodes=[{id:'b',address:'0x10',instructions:[...instructions,instructions[2]]},
    {id:'c',address:'0x11',instructions:[instructions[1],{address:'0x12',text:'nop'},{address:'0x13'}]}]
  const high=buildFlow({cfg:{nodes},instructions})
  assert.deepEqual([...high.byAddress],[...low.byAddress])
  assert.equal(high.partial,true)
  assert.equal(high.nodes[1].key,'c')
})
