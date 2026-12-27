// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {compare,exportRecord,method,parseCSV} from '../port/independent/web/width-model.js'

const pipeline=(bits,signed,...steps)=>({model:{bits,signed,steps}})
const unit=pipeline(32,false,['add',0])
const max='18446744073709551615',min='-9223372036854775808'
const caller='1'.repeat(64),callee='b'.repeat(64)
const linked={
  ...pipeline(32,false,['add','2']),
  files:{program:caller,library:callee},
  evidence:{link:{status:'linked',callerModule:caller,callRva:'0x42',calleeModule:callee,entryRva:'0x42'}}
}

test('adjacent values beyond Number precision, carry at 64 bits and mixed bit operations',()=>{
  const unchanged=pipeline(64,false,['or','0'])
  const changed=pipeline(64,false,['add','1'],['xor','9223372036854775808'],['shr',63])
  const nearby=compare(unchanged,changed,'9007199254740992','9007199254740994')
  assert.deepEqual(nearby.rows.map(r=>r.input),['9007199254740992','9007199254740993','9007199254740994'])
  assert.equal(nearby.rows[1].a,'9007199254740993')
  assert.equal(nearby.rows[1].traceB[0],'9007199254740994')
  const end=compare(unchanged,changed,'18446744073709551614',max)
  assert.equal(end.different,2)
  assert.deepEqual(end.rows[0].traceB,[max,'9223372036854775807','0'])
  assert.deepEqual(end.rows[1].traceB,['0','9223372036854775808','1'])
  const exported=JSON.parse(JSON.stringify(exportRecord(unchanged,changed,end,max,'samples')))
  assert.deepEqual(exported.domain,['18446744073709551614',max])
  assert.equal(exported.selected.a,max)
  assert.equal(exported.verification,'model-only')
})

test('signed division truncates toward zero, signed right shifts round down',()=>{
  const a=pipeline(8,true,['div',2]),b=pipeline(8,true,['shr',1])
  const result=compare(a,b,-128,127)
  assert.deepEqual([result.first,result.different,result.matched,result.unknown],['-127',64,192,0])
  for(const {input,a,b,origin} of result.rows){
    assert.equal(a,String(Math.trunc(Number(input)/2)))
    assert.equal(b,String(Math.floor(Number(input)/2)))
    assert.equal(origin,'model')
  }
  assert.equal(compare(pipeline(64,true,['sub','1']),a,min,min).rows[0].a,'9223372036854775807')
})

test('overflow is applied after each operation at every supported width',()=>{
  for(const bits of [8,16,32,64]){
    const last=(2n**BigInt(bits)-1n).toString()
    const a=pipeline(bits,false,['add','1'],['div','2'])
    const b=pipeline(bits,false,['div','2'],['add','1'])
    const row=compare(a,b,last,last).rows[0]
    assert.deepEqual(row.traceA,['0','0'])
    assert.equal(row.b,(2n**BigInt(bits-1)).toString())
    const c=pipeline(bits,false,['shl',bits-1],['sub','1'],['and',7],['mul','4'])
    assert.deepEqual(compare(c,c,3,3).rows[0].traceA,
      [String(2n**BigInt(bits-1)),String(2n**BigInt(bits-1)-1n),'7','28'])
  }
})

test('a nonrepresentable operand and signed minimum divided by −1 stay unknown only at affected inputs',()=>{
  const base=pipeline(8,true,['add',0])
  const negated=pipeline(8,true,['div',-1])
  const result=compare(base,negated,-129,-126)
  assert.deepEqual([result.unknown,result.different,result.first],[2,2,'-127'])
  assert.deepEqual(result.rows.map(r=>[r.a,r.b]),[[null,null],['-128',null],['-127','127'],['-126','126']])
  assert.ok(result.issues.includes('unsupported-model'))
  assert.equal(exportRecord(base,negated,result,-127).verification,'partial')
  const exact=compare({...base,rows:[[-128,-128]]},{...negated,rows:[[-128,128]]},-128,-128)
  assert.equal(exact.rows[0].b,'128')
  assert.equal(exact.rows[0].origin,'observed')
  assert.deepEqual(exact.rows[0].traceB,[])
  assert.ok(exact.issues.includes('unsupported-model'))
})

test('unsupported pipelines cannot contribute invented outputs or leak unrecognized operations into a report',()=>{
  const base={bits:8,signed:false,steps:[['add',0]]}
  const cases=[
    {bits:24},{signed:0},{rounding:'ceil'},{steps:[]},{steps:Array(33).fill(['add',1])},
    ...[['div',0],['mul',256],['sub',-1],['shr',8],['shl',-1],['add','1.25'],
      ['add',1,2],['local setting',1],['add',Number.MAX_SAFE_INTEGER+1]].map(s=>({steps:[s]}))
  ]
  for(const patch of cases){
    const invalid={model:{...base,...patch}}
    const result=compare(invalid,unit,0,1)
    assert.ok(result.issues.includes('unsupported-model'))
    assert.deepEqual([result.unknown,result.matched,result.different,result.first],[2,0,0,null])
    assert.ok(result.rows.every(r=>r.a===null&&r.b===r.input&&r.origin==='unknown'&&r.traceA.length===0))
    assert.equal(exportRecord(invalid,unit,result,1).builds[0].model,null)
  }
})

test('strict observation and range parsing rejects rounding, duplicate input, mixed units and overlong requests',()=>{
  for(const x of [null,{},true,2.5,2**53,'+1','01','1e3','-0','9007199254740993.0',
    '18446744073709551616','-9223372036854775809']){
    assert.throws(()=>compare(unit,unit,x,x))
    assert.throws(()=>compare({rows:[[0,x]]},unit,0,0))
  }
  assert.equal(compare(unit,unit,0,4095).rows.length,4096)
  assert.throws(()=>compare(unit,unit,0,4096))
  assert.throws(()=>compare(unit,unit,3,2))
  assert.throws(()=>compare({rows:[[0,1],['0',1]]},unit,0,0))
  assert.throws(()=>compare({rows:[[0,1,2]]},unit,0,0))
  assert.throws(()=>compare({rows:Array(4097).fill([0,1])},unit,0,0))
  assert.throws(()=>compare({unit:'ms'},{unit:'s'},0,0))
})

test('sparse observations never silently borrow a predicted value, even for an empty interval of coverage',()=>{
  const l={...unit,rows:[[10,10],[12,12]]},r={...unit,rows:[[10,10],[11,11],[12,13]]}
  const result=compare(l,r,10,13)
  assert.deepEqual([result.matched,result.different,result.unknown,result.first],[1,1,2,'12'])
  const [,gap,conflict,empty]=result.rows
  assert.deepEqual([gap.a,gap.b,gap.traceA[0],gap.origin],[null,'11','11','unknown'])
  assert.deepEqual([conflict.b,conflict.traceB[0],conflict.error],['13','12','model-conflict'])
  assert.deepEqual([empty.a,empty.b,empty.kind],[null,null,'unknown'])
  assert.deepEqual(new Set(result.issues),new Set(['incomplete-observations','model-conflict']))
  assert.equal(compare(l,r,14,20).unknown,7)
  assert.equal(compare(l,unit,10,10).rows[0].b,null)
  assert.equal(exportRecord(l,r,result,10).verification,'partial')
  assert.equal(exportRecord(l,r,compare(l,r,10,10),10).verification,'checked-against-observations')
})

test('observations alone identify a difference without an unsupported causal claim',()=>{
  const a={rows:[[1,0]]},b={rows:[[1,2]]}
  const result=compare(a,b,1,1)
  assert.deepEqual(result.issues,['missing-model'])
  assert.equal(result.rows[0].kind,'different')
  assert.equal(result.rows[0].origin,'observed')
  assert.deepEqual(result.rows[0].traceA,[])
  assert.equal(exportRecord(a,b,result,1).verification,'partial')
})

test('module identities scope equal RVAs and invalid or ambiguous links suppress the prediction',()=>{
  const known=compare(linked,unit,4,4)
  assert.equal(known.rows[0].a,'6')
  assert.deepEqual(known.issues,[])
  for(const delta of [
    {status:'ambiguous'},{callerModule:'a'.repeat(64)},{calleeModule:'x'},
    {entryRva:'0x10000000000000000'},{callRva:'42'},{callRva:['0x42']},{entryRva:['0x42']}
  ]){
    const variant={...linked,evidence:{link:{...linked.evidence.link,...delta}}}
    const result=compare(variant,unit,4,4)
    assert.ok(result.issues.includes('unverified-link'),JSON.stringify(delta))
    assert.equal(result.rows[0].a,null)
    assert.equal(result.rows[0].kind,'unknown')
    const imported=compare({...variant,rows:[[4,6]]},{...unit,rows:[[4,4]]},4,4)
    assert.deepEqual([imported.rows[0].origin,imported.rows[0].kind],['observed','different'])
    assert.deepEqual(imported.rows[0].traceA,[])
  }
})

test('export recomputes stale or edited results and allows only intended evidence fields',()=>{
  const privateText='PRIVATE_TEXT_97'
  const left={...linked,id:privateText,project:'private/folder/'+privateText,notes:[privateText],
    files:{['folder/'+privateText]:caller,unit:callee,duplicate:caller},
    evidence:{...linked.evidence,source:privateText,listing:privateText,caller:privateText,
      link:{...linked.evidence.link,extra:privateText}},chat:privateText}
  const previous=compare(left,unit,6,7)
  previous.rows[0].a='9000'
  previous.rows[0].note=privateText
  previous.issues.push(privateText)
  previous.matched=999
  const report=exportRecord(left,unit,previous,'6',privateText)
  assert.equal(report.method,method)
  assert.equal(report.unit,'other')
  assert.ok(!JSON.stringify(report).includes(privateText))
  assert.deepEqual(report.builds[0].modules,[caller,callee])
  assert.equal(report.builds[0].link.status,'declared')
  assert.equal(report.selected.a,'8')
  assert.equal(report.summary.equal,0)
  assert.throws(()=>exportRecord(left,unit,previous,'8'))
  const replaced={...left,files:{program:caller,library:'2'.repeat(64)}}
  const stale=exportRecord(replaced,unit,previous,6)
  assert.equal(stale.verification,'partial')
  assert.equal(stale.builds[0].link,null)
  assert.equal(stale.selected.a,null)
  assert.ok(stale.summary.issues.includes('unverified-link'))
})

test('CSV accepts UTF-8 identifiers, BOM, CRLF and 64-bit decimals, rejects invalid and duplicate rows',()=>{
  const header='build,input,output,unit\n'
  const data=parseCSV('\uFEFF'+header.trimEnd()+'\r\nА,'+max+','+min+',ms\r\nБ,'+max+',1,ms\r\n')
  assert.deepEqual(data.variants.А.rows,[[max,min]])
  assert.equal(data.unit,'ms')
  for(const body of ['one,1,1,px','a,1,1,px\nb,1,2,ms','a,1,1,px\nb,1,2,px\nb,1,3,px',
    'a,1,1.5,px\nb,1,2,px','a,1,1,px\nb,2,3,px,4',
    Array.from({length:17},(_,i)=>'v'+i+',1,1,px').join('\n')]){
    assert.throws(()=>parseCSV(header+body))
  }
})

test('CSV byte budget applies to multibyte text, not only the string length',()=>{
  const body=Array.from({length:4096},(_,i)=>'Я'.repeat(64)+','+i+',0,s\n'+'Ф'.repeat(64)+','+i+',0,s').join('\n')
  const text='build,input,output,unit\n'+body
  assert.ok(text.length<1024**2&&Buffer.byteLength(text)>1024**2)
  assert.throws(()=>parseCSV(text),/1 MiB/)
})
