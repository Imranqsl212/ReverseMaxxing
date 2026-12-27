// SPDX-License-Identifier: MIT
// Instrument the product's pair logic and desktop close handler in memory.
// This is a request-order test, not a browser focus, Finder or native run.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'
import {importBuildPair} from '../port/independent/web/analysis-recovery.js'
import {comparisonKeys,selectedBuilds} from '../port/independent/web/extensions.js'

function desktop(request){
  const code=readFileSync(new URL('../port/independent/web/desktop.js',import.meta.url),'utf8')
  const begin=code.indexOf('  let sequence = 0'),end=code.indexOf('  window.rmMenu =')
  assert.ok(begin>=0&&end>begin)
  const window={}
  runInNewContext(code.slice(begin,end),{
    request,window,tr:en=>en,storageKey:'temporary',sessionStorage:{removeItem(){}},
    document:{body:{replaceChildren(){},append(){}},createElement:()=>({})}
  })
  return window.rmxDesktop
}

const aborted='1'.repeat(32),fresh='2'.repeat(32),job='3'.repeat(32)
const expected=[
  ['cancel','/api/projects/open'],['cancel','/api/jobs/'+job+'/cancel'],
  ['retry','/api/projects/open'],['retry','/api/projects/'+fresh+'/binaries'],
  ['quit','/api/shutdown']
]
function verify(events){
  const sent=events.filter(e=>e.type==='request')
  const received=events.filter(e=>e.type==='response')
  assert.deepEqual(sent.map(e=>[e.phase,e.path]),expected)
  assert.deepEqual(received.map(e=>[e.phase,e.path]),expected)
  assert.deepEqual(received.map(e=>e.id),sent.map(e=>e.id))
  assert.equal(new Set(sent.map(e=>e.id)).size,expected.length)
  assert.ok(received.every(e=>e.status===200))
  assert.ok(sent.every((e,i)=>events.indexOf(e)<events.indexOf(received[i])))
}

test('cancel, reopen, A → B → A and explicit quit have 4 + 1 exact requests and responses',async t=>{
  const events=[]
  let sequence=0,phase='cancel'
  async function request(path,{method}){
    assert.equal(method,'POST')
    const row={id:++sequence,path,phase}
    events.push({...row,type:'request'})
    await Promise.resolve()
    events.push({...row,type:'response',status:200})
  }
  const files=['a','b'].map(name=>({name,size:4,
    slice:()=>({arrayBuffer:async()=>Uint8Array.of(127,69,76,70).buffer})}))
  async function run(chosen){
    const controller=new AbortController(),records=new Map()
    let listener
    const result=importBuildPair({
      files:chosen,signal:controller.signal,problem:code=>Error(code),
      listen:f=>{listener=f},
      update:(index,state)=>events.push({type:'state',phase,index,state}),
      async upload(path,file){
        await request('/api'+path,{method:'POST'})
        const id=file.name.repeat(32)
        const binary={id,project_id:phase==='cancel'?aborted:fresh,size:4,
          sha256:id+id,status:'ready'}
        records.set(id,binary)
        return {binary,job:{id:phase==='cancel'?job:'4'.repeat(32),binary_id:id}}
      },
      async read(id){
        if(phase==='cancel')controller.abort()
        return records.get(id)
      },
      cancel:id=>request('/api/jobs/'+id+'/cancel',{method:'POST'})
    })
    try{return await result}
    finally{if(records.size)assert.equal(listener,null)}
  }
  await assert.rejects(run([files[0],{size:0}]),/size/)
  assert.equal(sequence,0)
  await assert.rejects(run([...files].reverse()),/stopped/)
  assert.equal(sequence,2)
  phase='retry'
  await assert.rejects(run([files[0]]),/count/)
  const ready=await run(files)
  assert.ok(ready.every(file=>file.project_id===fresh))
  const order=ready.map(file=>file.id)
  const requests=new Set()
  for(const direction of [order,order.slice().reverse(),order]){
    const [a,b]=selectedBuilds(ready,direction)
    assert.deepEqual([a.id,b.id],direction)
    requests.add(comparisonKeys(fresh,0,ready.length,a,b,false).request)
    events.push({type:'selection',phase,order:direction})
  }
  assert.equal(requests.size,1)
  assert.equal(sequence,4)
  phase='quit'
  await desktop(request).quit()
  t.diagnostic(JSON.stringify(events))
  verify(events)
  // A late unknown, duplicate, or early shutdown cannot be silently filtered.
  assert.throws(()=>verify([...events,events.at(-1)]))
  for(const delta of [{path:'/api/unrecognized'},{phase:'retry'},{status:500},{id:1}]){
    assert.throws(()=>verify([...events.slice(0,-1),{...events.at(-1),...delta}]))
  }
})

test('overlapping desktop close actions submit one shutdown and a failed close permits retry',async()=>{
  const calls=[]
  let succeed=false
  const host=desktop(async(path,{method})=>{
    calls.push([method,path])
    await Promise.resolve()
    if(!succeed)throw Error('retry')
  })
  await assert.rejects(host.quit(),/retry/)
  assert.equal(host.closing(),false)
  succeed=true
  await Promise.all([host.quit(),host.quit()])
  assert.equal(host.closing(),true)
  await host.quit()
  assert.deepEqual(calls,[['POST','/api/shutdown'],['POST','/api/shutdown']])
})
