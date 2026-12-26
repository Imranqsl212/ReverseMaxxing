// SPDX-License-Identifier: MIT
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {openTypeHints,pendingHints,validHint} from '../port/independent/web/type-hints.js'

function library(){
  const binary={project_id:'p 2',id:'b 2',sha256:'1'.repeat(64)}
  const records=new Map(),calls=[]
  const api=async(path,body={})=>{
    const id=path.split('?')[0].split('/').at(-1)
    calls.push({path,body})
    if(id==='type-hints')return {addresses:[...records.keys()],partial:false}
    const row=records.get(id)??{text:'',revision:0}
    if(body.method!=='PUT')return {...row}
    const next=JSON.parse(body.body)
    if(next.revision!==row.revision)throw Object.assign(new Error('Changed'),{status:409})
    records.set(id,{text:next.text,revision:row.revision+1})
    return {...records.get(id)}
  }
  return {binary,api,records,calls}
}
const key='0x42'
const open=l=>openTypeHints(l,()=>{})
test('index failures degrade to individual reads without enabling writes in an unknown format',async()=>{
  for(const status of [404,503,null]){
    const l=library()
    l.api=async(path,options)=>{
      if(path.includes('/type-hints?'))throw Object.assign(new Error('no index'),{status})
      assert.notEqual(options.method,'PUT')
      return {text:'',revision:0,read_only:true}
    }
    const view=open(l)
    await view.index()
    assert.equal(view.wants(key),status!==404)
    await view.read(key)
    assert.ok(view.snapshot(key).saved.read_only)
    view.edit(key,'do not save')
    assert.equal(view.count(),0)
    assert.equal(await view.save(key),false)
    view.close()
  }
})
test('closing a stale view a second time preserves a new draft and library count',async()=>{
  const l=library(),old=open(l)
  old.close()
  const fresh=open(l)
  await fresh.read(key)
  fresh.edit(key,'New')
  old.close()
  assert.equal(pendingHints(l.api),1)
  fresh.close()
  const remount=open(l)
  assert.equal(remount.snapshot(key).draft.text,'New')
  remount.close()
})
test('an older read cannot consume a newer draft that clears a signature',async()=>{
  const l=library(),api=l.api
  let release
  l.api=async(...args)=>{
    const row=await api(...args)
    if(row.revision===0)await new Promise(resolve=>{release=resolve})
    return row
  }
  const old=open(l),next=open(l)
  const request=old.read(key)
  await Promise.resolve()
  l.records.set(key,{text:'Ticket',revision:1})
  await next.read(key)
  next.edit(key,'')
  release()
  await request
  assert.equal(next.snapshot(key).draft.text,'')
  assert.ok(old.snapshot(key).failed)
  assert.equal(pendingHints(l.api),1)
  old.close()
  next.close()
})
test('addresses only on entry, scoped by project, full hash and file',async()=>{
  const l=library()
  assert.equal(open({...l,projectId:'other'}),null)
  assert.equal(open({...l,binary:{...l.binary,sha256:null}}),null)
  const h=open(l)
  l.records.set(key,{text:'Ticket *p',revision:4})
  await h.index()
  assert.equal(h.wants(key),true)
  assert.equal(h.wants('0x43'),false)
  assert.equal(h.snapshot(key).saved,undefined)
  assert.equal(l.calls.length,1)
  const first=h.read(key)
  await Promise.all([first,h.read(key)])
  assert.equal(l.calls.length,2)
  assert.equal(l.calls[1].path,'/projects/p%202/binaries/b%202/type-hints/0x42?sha256='+l.binary.sha256)
  assert.equal(h.snapshot(key).saved.text,'Ticket *p')
  h.close()
})
test('signature input counts characters, disallows controls, keeps Unicode and literal text',()=>{
  for(const s of ['', 'size_t цена(int n)', '🧷'.repeat(512),'<name>','a  b '])assert.ok(validHint(s))
  for(const s of [null,3,'\n','a\rb','\u2029','\ud800','a'.repeat(513),'x\u2066y','\u0000'])assert.ok(!validHint(s))
})
test('clearing, undo and redo are new conditional writes, even after reopening the file',async()=>{
  const l=library()
  const h=open(l)
  await h.read(key)
  for(const text of ['a','b','']){
    h.edit(key,text)
    assert.equal(await h.save(key),true)
  }
  h.close()
  const again=open(l)
  await again.read(key)
  for(const [operation,text] of [['undo','b'],['undo','a'],['redo','b'],['redo','']]){
    assert.equal(await again.save(key,operation),true)
    assert.equal(again.snapshot(key).saved.text,text)
  }
  assert.equal(await again.save(key,'redo'),false)
  assert.deepEqual(l.records.get(key),{text:'',revision:7})
  assert.equal(pendingHints(l.api),0)
  again.close()
})
test('a detached view cannot send a draft to another file or project',async()=>{
  const l=library(),h=open(l)
  await h.read(key)
  h.edit(key,'my draft')
  h.close()
  assert.equal(await h.save(key),false)
  for(const part of [{id:'b 3'},{project_id:'different'},{sha256:'2'.repeat(64)}]){
    const other=open({...l,binary:{...l.binary,...part}})
    assert.equal(other.hasDraft(key),false)
    other.close()
  }
  assert.equal(pendingHints(l.api),1)
  const remount=open(l)
  await remount.read(key)
  assert.equal(remount.snapshot(key).draft.text,'my draft')
  remount.resolve(key,false)
  assert.equal(pendingHints(l.api),0)
  remount.close()
})
test('a stale writer must review the exact revision, and choosing the draft does not write',async()=>{
  const l=library(),h=open(l)
  await h.read(key)
  h.edit(key,'draft')
  l.records.set(key,{text:'concurrent',revision:1})
  assert.equal(await h.save(key),false)
  await h.read(key)
  assert.equal(h.snapshot(key).conflict,true)
  assert.equal(await h.save(key),false)
  h.resolve(key,true)
  assert.equal(l.records.get(key).text,'concurrent')
  assert.ok(await h.save(key))
  assert.deepEqual(l.records.get(key),{text:'draft',revision:2})
  assert.ok(await h.save(key,'undo'))
  assert.equal(l.records.get(key).text,'concurrent')
  h.close()
})
test('a pending explicit write survives navigation and guards the whole library exactly once',async()=>{
  const l=library()
  let finish
  const route=l.api
  l.api=async(path,options)=>{
    if(options.method==='PUT')await new Promise(done=>{finish=done})
    return route(path,options)
  }
  const first=open(l)
  await first.read(key)
  first.edit(key,'one')
  const writing=first.save(key)
  first.close()
  const next=open(l)
  const index=next.index()
  assert.ok(next.snapshot(key).busy)
  assert.equal(pendingHints(l.api),1)
  finish()
  await Promise.all([writing,index])
  assert.equal(next.snapshot(key).saved.text,'one')
  assert.equal(pendingHints(l.api),0)
  next.close()
})
test('invalid reads disable writes and retain a draft until a verified recovery',async()=>{
  const l=library(),route=l.api
  let available=true
  l.api=(path,opts)=>available?route(path,opts):Promise.resolve({revision:1,text:'line\nbreak'})
  const h=open(l)
  await h.read(key)
  h.edit(key,'a')
  available=false
  assert.equal(await h.save(key),false)
  await h.read(key)
  assert.ok(h.snapshot(key).failed)
  assert.ok(h.hasDraft(key))
  assert.equal(await h.save(key),false)
  available=true
  await h.read(key,true)
  assert.ok(await h.save(key))
  h.close()
})
