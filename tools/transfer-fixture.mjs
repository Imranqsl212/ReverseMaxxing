// SPDX-License-Identifier: MIT
// Companion for transfer_test.py. The only simulated endpoints are the OS
// document dialog, the byte-inspection callback and the in-memory transport.
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join} from 'node:path'
import {runInNewContext} from 'node:vm'
import assert from 'node:assert/strict'
import {blank,encodeProject,decodeProject,parseDocument,limits,MiB,writeProjectCopy} from '../portable/web/project.js'

const [mode,dir,amount]=process.argv.slice(2)
const file=name=>join(dir,name+'.json')
const inspect=bytes=>({sha256:createHash('sha256').update(new Uint8Array(bytes)).digest('hex')})
const size=Number(amount)
const max=108*MiB
assert.equal(limits.json,max)
const progress={format:'rmx.playground/1',lesson:'branch',exercise:1,completed:[0,4],
  attempts:[1,0,0,0,2,...Array(13).fill(0)],inputs:[3,4,90]}
function example() {
  const layout=parseDocument(readFileSync(file('metadata')))
  layout.rmxPlaygroundV1={revision:3,progress}
  const binaries=[0,1].map(i=>{
    // Uneven input lengths exercise padding of each file, not the sum.
    const bytes=new Uint8Array(size?32*MiB+(i?1:-1):29+i).fill(65+i).buffer
    new Uint8Array(bytes).set([77,90])
    return {name:['été.exe','test.exe'][i],bytes,report:inspect(bytes),annotations:[
      {address:'0x0000',name:'entry',comment:i?'second':'café',bookmark:!i}]}
  })
  const project={...blank(),name:'Musée',layout,binaries}
  if(size){
    const annotations=binaries[0].annotations
    const left=size-Buffer.byteLength(encodeProject(project))
    const row={address:'0x0001',name:null,comment:'',bookmark:false}
    const overhead=Buffer.byteLength(JSON.stringify(row))+1
    const count=Math.ceil(left/(10000+overhead))
    let remaining=left-count*overhead
    for(let i=1;i<=count;i++){
      const length=Math.min(remaining,10000)
      annotations.push({...row,address:'0x'+i.toString(16).padStart(4,'0'),comment:'a'.repeat(length)})
      remaining-=length
    }
    assert.equal(remaining,0)
  }
  return project
}
if(mode==='generate'){
  const project=example()
  if(size>max){
    assert.throws(()=>encodeProject(project),/108/)
    let writes=0
    const handle={name:'copy.json',getFile(){writes++;throw Error('accessed destination')}}
    await assert.rejects(writeProjectCopy(handle,'a'.repeat(max-1)+'é',null,()=>true),/108/)
    assert.equal(writes,0)
    console.log('Reader refused oversized UTF-8 before touching the destination')
  }else{
    const json=encodeProject(project)
    if(size)assert.equal(Buffer.byteLength(json),size)
    writeFileSync(file('reader'),json)
    console.log('Reader export',Buffer.byteLength(json),'bytes, files',project.binaries.length,
      'annotations',project.binaries.map(b=>b.annotations.length))
  }
}else if(mode==='save'){
  // Run the current Studio client functions and its real bridge. Capture the
  // exact string that WebKit passes to the native writer, before JSON parsing.
  const read=name=>readFileSync(new URL('../port/'+name,import.meta.url),'utf8')
  const src=read('independent/web/app.js')
  // Use declarations as boundaries. A changed comment must never turn the
  // end of a slice into -1 and pull unrelated UI initialization into the VM.
  const section=(begin,end)=>{
    const start=src.indexOf(begin),stop=src.indexOf(end,start+begin.length)
    assert.ok(start>=0 && stop>start,`Studio transfer functions not found between ${begin} and ${end}`)
    return src.slice(start,stop)
  }
  const parts=section('async function api(','const runProgram=')+
    section('async function download(','function useRead(')
  let saved=false
  const context={Headers,Blob,Response,TextEncoder,token:'local',state:{projectId:'test'},
    settlePractice:async()=>{},notify:()=>{},uiText:s=>s,
    fetch:async()=>new Response(readFileSync(file('studio'))),
    location:{origin:'http://offline.invalid'},__ORIGIN__:'http://offline.invalid',
    __TOKEN__:'local',__SETTINGS__:{},Storage:class {},webkit:{messageHandlers:{rmx:{
      postMessage({op,content}){
        assert.equal(op,'save')
        assert.equal(typeof content,'string')
        if(size)assert.equal(Buffer.byteLength(content),size)
        writeFileSync(file('saved'),content)
        saved=true
        return 'saved'
      }}}}}
  context.window=context.top=context
  await runInNewContext(read('bridge.js')+'\nconst {invoke}=window.__TAURI_INTERNALS__\n'+parts+
    '\nexportProject('+JSON.stringify(amount==='legacy'?'transfer15':amount==='classic'?'classic':'portable')+')',context)
  assert.ok(saved)
}else if(mode==='reopen'){
  const project=await decodeProject(parseDocument(readFileSync(file('saved'))),inspect)
  assert.deepEqual(project.layout.rmxPlaygroundV1,{revision:3,progress})
  assert.equal(project.binaries[0].annotations[0].comment,'café')
  assert.equal(project.binaries[1].annotations[0].comment,'second')
  if(size>=max-1){
    const {encodePositionedProject}=await import('../portable/web/project.js')
    const {json,positionSaved}=encodePositionedProject(project,1,new Map())
    assert.equal(positionSaved,false)
    console.log('Reader retained original layout at',size,'bytes')
    writeFileSync(file('again'),json)
  }else writeFileSync(file('again'),encodeProject(project))
}else throw Error('Unknown transfer test step')
