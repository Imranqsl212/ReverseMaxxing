// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {prepareFiles,queueBuildFolders} from '../port/independent/web/deep-model.js'
import {matchInventory} from '../port/independent/web/width-ui.js'

const first='1'.repeat(32),second='2'.repeat(32)
function fake({stopAfter='',onEvent=()=>{},low=false,short=false}={}){
  const signal=new AbortController()
  const log=[],progress=[]
  const create=folder=>prepareFiles(['main','lib'].map(name=>{
    const file=new Blob(['01234567'])
    return Object.assign(file,{name,webkitRelativePath:folder+'/'+name})
  }))
  let count=0
  const api=async(path,options)=>{
    const job=path.startsWith('/deep/'+first)?'A':'B'
    const record=event=>{
      log.push(event)
      onEvent(event)
      if(event===stopAfter)signal.abort()
    }
    if(path==='/deep/capacity'){
      record('capacity')
      return {free:low?'1':String(32*2**30),reserve:8*2**30,overhead:512,probe:4096,copies:3}
    }
    assert.equal(options.method,'POST')
    if(path==='/deep'){
      const {files,name,memory}=JSON.parse(options.body)
      assert.equal(memory,'compact')
      assert.equal(files.length,2)
      record(name[0]+':create')
      return {id:count++?second:first,chunk:4096,bytes:16}
    }
    if(path.includes('/chunks/')){
      record(job+':file'+path.split('/chunks/')[1].split('?')[0])
      return {done:true,kind:'ELF',offset:short&&job==='B'?7:options.body.size}
    }
    record(job+':'+path.split('/').at(-1))
    return {id:job==='A'?first:second,status:'queued'}
  }
  const execute=()=>queueBuildFolders({api,plans:[create('Alpha'),create('Beta')],signal:signal.signal,update:e=>progress.push(e)})
  return {log,progress,execute}
}

test('a pair stages both folders before either analysis starts, with one receipt per member',async()=>{
  const {execute,log,progress}=fake()
  assert.deepEqual((await execute()).map(job=>job.id),[first,second])
  assert.deepEqual(log,['capacity','A:create','A:file0','A:file1','B:create','B:file0','B:file1','A:start','B:start'])
  assert.deepEqual(progress.filter(e=>e.progress.index===2).map(p=>p.side),[0,1])
})
test('insufficient space fails before either local project is created',async()=>{
  const {execute,log}=fake({low:true})
  await assert.rejects(execute,{deepProblem:'space'})
  assert.deepEqual(log,['capacity'])
})
test('aborting while receiving either folder cleans up the staging queue exactly once',async()=>{
  for(const stopAfter of ['A:create','A:file0','B:file1','B:create','A:start','B:start']){
    const {execute,log}=fake({stopAfter})
    await assert.rejects(execute,{deepProblem:'cancelled'})
    for(const side of ['A','B']){
      assert.equal(log.filter(x=>x===side+':cancel').length,Number(log.includes(side+':create')))
    }
    if(!stopAfter.endsWith('start'))assert(!log.some(x=>x.endsWith('start')))
  }
})
test('a bad receipt does not start an unmatched project',async()=>{
  const {execute,log}=fake({short:true})
  await assert.rejects(execute,{deepProblem:'receipt'})
  assert.deepEqual(log.slice(-2),['B:cancel','A:cancel'])
  assert.equal(log.filter(x=>x.endsWith('start')).length,0)
})
test('names are provisional, an exact digest takes precedence and ambiguous entries stay visible',()=>{
  const record=(name,key,architecture='ELF · arm64')=>({name,hash:key.repeat(64),architecture})
  const left=[record('tool','a'),record('driver','b'),record('codec','c'),record('codec','d'),record('other','e')]
  const right=[record('tool','f'),record('driver','2'),record('codec','1'),record('other','3','ELF · x86-64'),record('renamed','a')]
  const list=matchInventory(left,right)
  assert.deepEqual(list.slice(0,5).map(r=>r.state),['renamed','candidate','ambiguous','ambiguous','missing'])
  assert.equal(list[0].b.name,'renamed')
  assert.equal(list[2].alternatives[0].hash,'1'.repeat(64))
  assert.equal(list.filter(r=>r.state==='extra').length,3)
  assert.equal(matchInventory([left[0]],[right[4],{...right[4]}])[0].state,'ambiguous')
})
