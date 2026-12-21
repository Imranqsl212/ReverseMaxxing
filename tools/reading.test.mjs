// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {readingList,positionsKey} from '../port/independent/web/reading.js'

const id=n=>n.toString(16).padStart(32,'0')
const visit=n=>({project:id(n),file:id(200+n),address:'0x1000',tab:'ASM',name:'private'})
const mock=()=>({
  getItem(k){return this[k]},setItem(k,v){this[k]=v}
})
test('resume validates both IDs and ready status before revisiting a function',()=>{
  const storage=mock()
  readingList(storage).remember(visit(1))
  const list=readingList(storage)
  const file={id:id(201),project_id:id(1),status:'ready'}
  const resume=(extra={},pid=id(1))=>list.resume({id:pid,binaries:[{...file,...extra}]})
  assert.equal(resume().tab,'ASM')
  assert.equal(resume().address,'0x1000')
  assert.equal(resume({id:id(202)}),undefined)
  assert.equal(resume({project_id:id(2)}),undefined)
  assert.equal(resume({},id(2)),undefined)
  assert.equal(resume({status:'interrupted'}),undefined)
  assert.doesNotMatch(storage[positionsKey],/private/)
})
test('recency is bounded, projected onto available records and optional',()=>{
  const storage=mock(),list=readingList(storage)
  const projects=Array.from({length:40},(_,i)=>({id:id(i)}))
  for(let i=0;i<40;i++)list.remember(visit(i))
  list.remember(visit(33))
  assert.equal(list.get(id(0)),undefined)
  assert.ok(storage[positionsKey].length<8192)
  assert.deepEqual(list.first(projects.slice(0,39),3).map(v=>v.id),[id(33),id(38),id(37)])
  list.setEnabled(false)
  list.remember(visit(0))
  assert.equal(readingList(storage).enabled,false)
  assert.equal(readingList(storage).get(id(33)),undefined)
  assert.deepEqual(readingList(storage).first(projects),projects.slice(0,6))
  assert.equal(projects[0].id,id(0))
})
test('invalid positions and unrecognized panes never select a stale project',()=>{
  for(const text of ['{', 'null', JSON.stringify({version:1, enabled:true, recent:[null,[],{...visit(2),file:'other'}]})]){
    const list=readingList({getItem:()=>text})
    assert.equal(list.get(id(2)),undefined)
  }
  const list=readingList(mock())
  list.remember({...visit(0),address:'0x123abc?source=old'})
  assert.equal(list.get(id(0)),undefined)
  list.remember({...visit(0),tab:'Search'})
  assert.equal(list.get(id(0)).tab,'Source')
})
