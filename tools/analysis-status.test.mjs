// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {analysisAction, analysisMessage, analysisSnapshot, connectionMessage, statusRequest}
  from '../port/independent/web/analysis-status.js'

const file={id:'f1',status:'analyzing'}
const path='/binaries/f1'
const active='/jobs?active_for=f1&limit=1'
const job={id:'j1',binary_id:file.id,status:'running',progress:10}
const en=english=>english,ru=(_,russian)=>russian

test('analysis recovers progress after an early or missed event without reading other jobs',async()=>{
  const calls=[]
  const api=async url=>{
    calls.push(url)
    if(url===active)return [job]
    assert.equal(url,path)
    return file
  }
  const first=await analysisSnapshot(api,path)
  assert.equal(first.job.progress,10)
  await analysisSnapshot(api,path,undefined,first.job)
  await analysisSnapshot(api,path,undefined,{...job,binary_id:'f2'})
  assert.deepEqual(calls,[path,active,path,path,active])
})

test('completion between the file and job reads takes priority over retry',async()=>{
  const queue=[file,[],{...file,status:'ready'}]
  const result=await analysisSnapshot(async()=>queue.shift(),path)
  assert.equal(result.data.status,'ready')
  assert.equal(result.untracked,false)
  assert.equal(result.job,undefined)
})

test('a stale active file without a job offers retry without rewriting its stored status',async()=>{
  const result=await analysisSnapshot(async url=>url===active?[]:file,path)
  assert.equal(result.untracked,true)
  assert.equal(result.data.status,'analyzing')
  await analysisAction(async(url,options)=>{
    assert.equal(url,path+'/analyze')
    assert.equal(options.method,'POST')
    return job
  },result)
})

test('Stop targets only the observed task even if a successor has started',async()=>{
  const conflict=Object.assign(Error('already finished'),{status:409})
  const calls=[]
  const api=async(url,options)=>{
    calls.push([url,options.method])
    throw conflict
  }
  await assert.rejects(analysisAction(api,{data:file,job}),conflict)
  await assert.rejects(analysisAction(api,{data:file,job:{...job,binary_id:'f2'}}),/No matching/)
  assert.deepEqual(calls,[['/jobs/j1/cancel','POST']])
  assert.match(connectionMessage(conflict,ru),/изменилось/)
})

test('interrupted and failed documents can restart on the existing copy',async()=>{
  for(const status of ['interrupted','error']){
    const result=await analysisSnapshot(async()=>({...file,status}),path,undefined,job)
    assert.equal(result.job,undefined)
    await analysisAction(async(url,options)=>{
      assert.equal(url,path+'/analyze')
      assert.equal(options.method,'POST')
      return job
    },result)
  }
})

test('a hung status fetch releases the UI, including an abort while decoding the body',async()=>{
  for(const swallow of [true,false]){
    const hung=(_, {signal})=>new Promise((resolve,reject)=>{
      signal.addEventListener('abort',()=>swallow?resolve(null):reject(signal.reason),{once:true})
    })
    await assert.rejects(statusRequest(hung,path,{},5),{name:'AbortError'})
  }
  await assert.rejects(statusRequest(async()=>null,path),/Missing service response/)
})

test('selection changes cancel outstanding requests and obsolete readers cannot start another one',async()=>{
  const controller=new AbortController()
  const pending=analysisSnapshot(async (url,{signal})=>{
    assert.equal(url,path)
    controller.abort()
    assert.ok(signal.aborted)
    return file
  },path,controller.signal)
  await assert.rejects(pending,{name:'AbortError'})
  await assert.rejects(analysisSnapshot(assert.fail,path,controller.signal),{name:'AbortError'})
})

test('only public service reasons are shown in English and Russian',()=>{
  const original='Could not read the selected program (RuntimeError).'
  assert.ok(analysisMessage({error:original},en).includes(original))
  assert.match(analysisMessage({error:original},ru),/RuntimeError/)
  assert.match(analysisMessage({status:'interrupted'},ru),/Повторить/)
  assert.match(analysisMessage({error:'The selected file has an unsupported or incomplete header.'},ru),/Заголовок/)
  for(const language of [en,ru]){
    const privateText='private-profile/sample'
    assert.ok(!analysisMessage({error:original+' '+privateText},language).includes(privateText))
    assert.ok(!connectionMessage(Error(privateText),language).includes(privateText))
  }
})
