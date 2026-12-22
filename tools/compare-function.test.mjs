// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {comparisonFocus} from '../port/independent/web/extensions.js'
import {compareBuilds} from '../port/independent/web/release-diff.js'

const file=(id='b')=>({
  project_id:'p',id,sha256:id.repeat(64),status:'ready',name:'same',
  metadata:{imagebase:'0xf000000000000000',analysis_engine:'engine'},
  functions:[{name:'note',original_name:'price',size:8,address:'0xf000000000000010',body_sha256:'a'.repeat(64)},
    {name:'price_other',address:'0xf000000000000020',size:16}]
})
const initial={file:'b',projectId:'p',name:'price',address:'0xf000000000000010',body:'a'.repeat(64),
  sha256:'b'.repeat(64),engine:'engine'}
const focus=(data={},pair=[file('a'),file()])=>comparisonFocus({...initial,...data},pair,compareBuilds(...pair))
test('Studio points to one original name and one file, preserving large addresses and swaps',()=>{
  const expected=focus()
  assert.equal(expected.side,'B')
  assert.equal(expected.address,initial.address)
  assert.equal(expected.row.name,'price')
  assert.equal(expected.row.after.rva,'0x10')
  assert.equal(focus({},[file(),file('a')]).side,'A')
  assert.equal(focus({name:'note'}).error,'stale')
  assert.equal(focus({address:'0xf000000000000011'}).error,'stale')
  assert.equal(focus({address:'0XF000000000000010'}).row.name,'price')
  assert.equal(comparisonFocus(null,[],null),null)
})
test('no implicit replacement of records when ids, project, digest or engine change',()=>{
  for(const change of [{sha256:'a'.repeat(64)},{body:'b'.repeat(64)},{projectId:'q'},
    {engine:'other'},{address:16},{address:'16'},{file:''},{engine:null},{body:'bad'}])
    assert.equal(focus(change).error,'stale')
  for(const changed of [{analysis_missing:true},{analysis_outdated:true},{status:'analyzing'}])
    assert.equal(focus({},[file('a'),{...file(),...changed}]).error,'stale')
  assert.equal(focus({file:'c'}).error,'other')
  assert.equal(focus({},[file(),file()]).error,'stale')
  const sameBytes={...file('a'),sha256:initial.sha256}
  assert.equal(focus({},[sameBytes,file('c')]).error,'other')
  const stale=file()
  stale.functions[0].external=true
  assert.equal(focus({},[file('a'),stale]).error,'stale')
})
test('duplicate names keep a choice, duplicate addresses cannot identify an item',()=>{
  const repeated=file()
  repeated.functions.push({...repeated.functions[0],address:'0xf000000000000030'})
  const group=focus({},[file('a'),repeated])
  assert.equal(group.row.reason,'duplicate')
  assert.equal(group.row.after.count,2)
  repeated.functions.push({name:'unrelated',address:initial.address})
  assert.equal(focus({},[file('a'),repeated]).error,'duplicate')
  const generated=file()
  generated.functions[0].original_name='FUN_00000010'
  assert.equal(focus({name:'FUN_00000010'},[file('a'),generated]).error,'unmatched')
})
test('selection hints never become report data or inferred sides',()=>{
  const a=file('a'),b=file(),comparison=compareBuilds(a,b)
  const before=JSON.stringify(comparison)
  const record=comparison.groups.functions.rows.find(r=>r.name==='price')
  const match=comparisonFocus(initial,[a,b],comparison)
  assert.equal(match.row,record)
  assert.equal(JSON.stringify(comparison),before)
  record.after.rva='0x20'
  assert.equal(comparisonFocus(initial,[a,b],comparison).error,'stale')
})
