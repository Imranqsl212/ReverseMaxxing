// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {modelClaims} from '../port/guide.js'

const key='a'.repeat(64),owner='0x1000'
const source={kind:'source',address:owner,line:4,text:'return x + 35;'}
const asm={kind:'asm',address:owner,instruction:'0x1004',text:'ADD R0, 35'}
const name={kind:'function',address:owner,name:'fare'}
const proof={version:1,scope:'function',local:false,file:'b'.repeat(64),origin:{key,owner,engine:'test'},
  items:[source,asm,name]}
const read=(text,change={})=>modelClaims(text,{...proof,...change},key)

test('opposite hypotheses can cite the same row, unsupported statements cannot borrow it',()=>{
  const [a,b,c,d]=read('Прибавляет 35 [L4]. Вычитает 35 [L4].\r\nЦена не зависит от возраста.\n🧾 Увеличивает итог. [L4]')
  assert.deepEqual(a.refs,b.refs)
  assert.deepEqual(a.refs,[source])
  assert.deepEqual(d.refs,[source])
  assert.equal(c.refs.length,0)
  assert.deepEqual([a,b,c,d].map(v=>v.editable),[true,true,false,true])
  assert.ok([a,b,c,d].every(v=>!Object.hasOwn(v,'confirmed')))
})

test('only complete, in-scope supplied markers become actions',()=>{
  const [a,b,c,d]=read('Observed [L4] 0X00001004 [L4]\nGuess [L4] [L60].\nA name 0x1000\nModel says “confirmed”')
  assert.deepEqual(a.refs,[source,asm])
  assert.equal(a.editable,true)
  assert.deepEqual(b.refs,[source])
  assert.equal(b.missing,true)
  assert.deepEqual(c.refs,[name])
  assert.ok([b,c,d].every(v=>!v.editable))
  for(const text of ['[0x1000#L4]','0x1004#L4','[L4x]','[L99]','[L0]','0xdead','0x10000000000000004']){
    const [claim]=read(text)
    assert.deepEqual(claim.refs,[],text)
    assert.equal(claim.editable,false)
  }
})

test('local guide, old archive, cross-project, cross-function and stale selections have no proposal actions',()=>{
  for(const change of [{local:true},{scope:'program'},{origin:null},{version:2},{file:null},
      {items:[{...source,address:'0x2000'}]},
      {origin:{...proof.origin,key:'c'.repeat(64)}},{origin:{...proof.origin,engine:null}}]){
    const [claim]=read('See [L4]',change)
    assert.equal(claim.editable,false)
    assert.deepEqual(claim.refs,[])
  }
})

test('bound control count without losing untrusted text',()=>{
  const text='Sentence [L4]\n'.repeat(2000)+'<b>still plain text</b>'
  const groups=read(text)
  assert.equal(groups.length,81)
  assert.match(groups.at(-1).claim,/<b>still plain text<\/b>/)
  assert.equal(groups.at(-1).editable,false)
  assert.deepEqual(groups.at(-1).refs,[])
})
