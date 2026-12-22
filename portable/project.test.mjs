import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {encodeProject,decodeProject,blank,asMap,limits} from './web/project.js'
import {draftBook,startExample} from './web/lab.js'
import {lessons,emptyProgress} from '../port/independent/web/playground.js'
import {createWorksheet,checkWorksheet} from '../port/independent/web/worksheet.js'
import {runLesson} from '../port/independent/web/lessons.js'
import {useLanguage} from './web/language.js'

// Keep checking the original Russian validation messages for existing users.
useLanguage('ru')

// Project interchange is byte-oriented. Exercise all 256 values without
// depending on Mac fixtures. Native parsing is covered by reader_test.go.
const source=Buffer.from(Array.from({length:4097},(_,i)=>(i*73+19)&255))
const data=source.buffer.slice(source.byteOffset,source.byteOffset+source.byteLength)
const inspect=bytes=>({sha256:createHash('sha256').update(new Uint8Array(bytes)).digest('hex'),symbols:[]})
const binary={name:'Пример',bytes:data,report:inspect(data),annotations:[{name:null,address:'0x1234',comment:'Проверка',bookmark:true}]}
const project={...blank(),name:'Тест',layout:{x:1},binaries:[binary],pipeline:{operations:[],language:'python',data:''}}

test('v2: payload, names, layout, pipeline and annotations survive export',async()=>{
  const doc=JSON.parse(encodeProject(project))
  assert.equal(doc.format,'rmx-portable-project-v2')
  assert.equal(doc.binaries[0].data,source.toString('base64'))
  assert.deepEqual(await decodeProject(doc,inspect),project)
  doc.format='rmx-portable-project-v1'
  assert.deepEqual(await decodeProject(doc,inspect),project)
})
test('multi-chunk base64 decoding and encoding preserves every byte', async()=>{
  const bytes=new Uint8Array(127113).map((_,i)=>i&255).buffer
  const sample={...project,binaries:[{...binary,bytes,report:inspect(bytes)}]}
  const doc=JSON.parse(encodeProject(sample))
  assert.deepEqual((await decodeProject(doc,inspect)).binaries[0].bytes,bytes)
})
test('damaged or oversized imports are rejected before they replace the current project',async()=>{
  for(const change of [
    doc=>doc.binaries[0].sha256='0'.repeat(64),
    doc=>doc.binaries[0].data='X',
    doc=>doc.binaries[0].annotations[0].address='not-an-address',
    doc=>doc.name='',
    doc=>doc.binaries=Array(limits.count+1).fill(doc.binaries[0])
  ]){
    const doc=JSON.parse(encodeProject(project))
    change(doc)
    await assert.rejects(()=>decodeProject(doc,inspect))
  }
  assert.throws(()=>encodeProject({...project,binaries:[{bytes:{byteLength:limits.project+1}}]}))
})
test('symbols and custom labels do not create invented edges',()=>{
  const map=asMap({...binary,report:{symbols:[{address:'0x42',name:'main'},{address:'0x42',name:'alias'}]},annotations:[{address:'0x51',name:'custom'}]})
  assert.deepEqual(map,{format:'rmx-map-v1',name:'Пример',entrypoint:'0x42',nodes:[
    {address:'0x42',name:'main',calls:[],imports:[]},
    {address:'0x51',name:'custom',calls:[],imports:[]}
  ]})
  assert.equal(asMap(binary).nodes.length,0)
})
test('Mac labels can override padded symbol addresses without duplicate map nodes',()=>{
  const map=asMap({...binary,report:{symbols:[{address:'0xff0123456789abcd',name:'original'}]},
    annotations:[{address:'0xFF0123456789ABCD',name:'custom'},{address:'0x000000',name:'zero'}]})
  assert.deepEqual(map.nodes.map(n=>[n.address,n.name]),[['0xff0123456789abcd','custom'],['0x0','zero']])
})

test('a lessons-only project round-trips without a dummy binary and preserves Studio layout',async()=>{
  const lesson={format:'rmx.playground/1',lesson:'receipt',exercise:1,completed:[0],attempts:[1,...Array(17).fill(0)],inputs:[6,75,0]}
  const empty={...blank(),name:'Музей',layout:{rmxPlaygroundV1:{revision:2,progress:lesson},studio:{order:['a','b']}}}
  const doc=JSON.parse(encodeProject(empty))
  assert.equal(doc.format,'rmx-portable-project-v2')
  assert.deepEqual(doc.binaries,[])
  assert.deepEqual(await decodeProject(doc,()=>assert.fail('no program should be read')),empty)
  assert.throws(()=>encodeProject({...empty,layout:{content:'a'.repeat(200001)}}))
})

test('the manifest excludes file bytes, pipeline and lesson data and attaches only matching originals',async()=>{
  const {encodeManifest,missingFiles,attachFiles}=await import('./web/project.js')
  const doc=JSON.parse(encodeManifest({...project,layout:{rmxPlaygroundV1:{revision:1}}}))
  assert.equal(doc.format,'rmx-project-manifest-v1')
  assert.deepEqual(Object.keys(doc).sort(),['binaries','format','name'])
  assert.deepEqual(Object.keys(doc.binaries[0]).sort(),['annotations','name','sha256','size'])
  const inventory=await decodeProject(doc,()=>assert.fail('manifest should not invoke the worker'))
  assert.equal(missingFiles(inventory),1)
  assert.equal(inventory.binaries[0].bytes,null)
  assert.throws(()=>encodeProject(inventory))
  assert.throws(()=>attachFiles(inventory,[{...binary,report:{sha256:'a'.repeat(64)}}]))
  assert.throws(()=>attachFiles(inventory,[{...binary,bytes:new ArrayBuffer(2)}]))
  assert.throws(()=>attachFiles(inventory,[binary,binary]))
  assert.equal(missingFiles(inventory),1)
  const restored=attachFiles(inventory,[{...binary,name:'new filename',annotations:[]}])
  assert.equal(missingFiles(restored),0)
  assert.deepEqual(restored.binaries[0].annotations,binary.annotations)
  assert.deepEqual(restored.binaries[0].bytes,binary.bytes)
  assert.deepEqual(JSON.parse(encodeManifest(restored)),doc)
  assert.equal(JSON.parse(encodeProject(restored)).binaries[0].data,source.toString('base64'))
})

test('a mixed manifest is validated before replacement',async()=>{
  const {encodeManifest}=await import('./web/project.js')
  const sample=JSON.parse(encodeManifest(project))
  for(const change of [{size:-1},{size:1.5},{size:0},{sha256:'abc'},{annotations:[{address:'bad'}]},{data:'ABCD'}]){
    const doc={...sample,binaries:[sample.binaries[0],{...sample.binaries[0],...change}]}
    await assert.rejects(decodeProject(doc,inspect))
  }
})

test('saved positions use file digests and table addresses, never search strings or scroll history',async()=>{
  const {withPosition,restorePosition}=await import('./web/project.js')
  const otherBytes=new Uint8Array([1,2,3,4]).buffer
  const second={name:'файл',bytes:otherBytes,report:inspect(otherBytes),annotations:[]}
  const model={...project,binaries:[binary,second]}
  const views=new Map([[binary,{tab:'notes',row:0,address:'0x1234',query:'not exported',scroll:208}],
    [second,{tab:'symbols',row:131,address:'0x1008'}]])
  const out=withPosition(model,1,views,'playground')
  assert.equal(model.layout.rmxReaderV1,undefined)
  const json=encodeProject(out)
  assert.doesNotMatch(json,/not exported|scroll/)
  const imported=await decodeProject(JSON.parse(json),inspect)
  imported.binaries.reverse()
  const restored=restorePosition(imported)
  assert.equal(restored.active,0)
  assert.equal(restored.pane,'playground')
  assert.deepEqual(restored.views.get(imported.binaries[0]),{tab:'symbols',row:131,address:'0x1008'})
  assert.deepEqual(restored.views.get(imported.binaries[1]),{tab:'notes',row:0,address:'0x1234'})
  assert.deepEqual(imported.pipeline,project.pipeline)
})

test('unknown and oversized position hints cannot replace unrelated project settings',async()=>{
  const {withPosition,restorePosition}=await import('./web/project.js')
  const other={...project,layout:{rmxReaderV1:{format:'future-v2',active:100,files:[]}}}
  assert.equal(withPosition(other,0,new Map()),other)
  assert.equal(restorePosition(other).views.size,0)
  const huge={...project,layout:{studio:'X'.repeat(199950)}}
  assert.equal(withPosition(huge,0,new Map()),huge)
  const invalid=withPosition(project,0,new Map())
  invalid.layout.rmxReaderV1.files[0].tab='unavailable'
  assert.equal(restorePosition(invalid).views.size,0)
})

test('identical file contents retain distinct records and positions when file order changes',async()=>{
  const {withPosition,restorePosition,attachFiles,encodeManifest}=await import('./web/project.js')
  const copy={...binary,name:'Копия',annotations:[{...binary.annotations[0],comment:'Копия'}]}
  const model={...project,binaries:[binary,copy]}
  const views=new Map([[copy,{tab:'notes',row:0,address:'0x1234'}]])
  const next=withPosition(model,1,views)
  const swapped=await decodeProject(JSON.parse(encodeProject(next)),inspect)
  swapped.binaries.reverse()
  const pos=restorePosition(swapped)
  assert.equal(pos.active,0)
  assert.equal(pos.views.get(swapped.binaries[0]).tab,'notes')
  assert.equal(pos.views.get(swapped.binaries[1]).tab,'sections')
  const inventory=await decodeProject(JSON.parse(encodeManifest(model)),inspect)
  assert.throws(()=>attachFiles(inventory,[{...copy,name:'Новый'}]),/исходным именем/)
  assert.equal(inventory.binaries.every(item=>!item.bytes),true)
  const restored=attachFiles(inventory,[copy,binary])
  assert.deepEqual(restored.binaries.map(row=>row.annotations[0].comment),['Проверка','Копия'])
})

test('1.5 inline, dual and sparse records preserve their shape, metadata and CRLF',async()=>{
  const {encodeLegacyManifest,encodeManifest}=await import('./web/project.js')
  const id=27
  const old={address:'0x00AA',bookmark:true,comment:'Касса\r\nМузей',old_id:91}
  const item={id,sha256:binary.report.sha256,name:'test',size:data.byteLength}
  const doc={format:'rmx-project-manifest-v1',created_at:'2000-01-01',project:{
    name:'  Музей  ',binaries:[{...item,annotations:[old]},{...item,id:28}]}}
  for(const dual of [false,true]){
    if(dual)doc.project.annotations={[id]:[{...old,other:'ID'}]}
    const read=await decodeProject(doc,inspect)
    assert.deepEqual(JSON.parse(encodeLegacyManifest(read)),doc)
    read.binaries[0].annotations[0].bookmark=false
    read.binaries[0].annotations[0].name='ticket'
    const changed=JSON.parse(encodeLegacyManifest(read))
    const expected={...old,bookmark:false,name:'ticket'}
    assert.deepEqual(changed.project.binaries[0].annotations,[expected])
    if(dual)assert.deepEqual(changed.project.annotations,{[id]:[{...expected,other:'ID'}]})
    else assert.ok(!('annotations' in changed.project))
    assert.equal(doc.project.binaries[0].annotations[0].bookmark,true)
    const summary=JSON.parse(encodeManifest(read))
    assert.equal(summary.created_at,undefined)
    assert.equal(summary.binaries[0].annotations[0].old_id,undefined)
    read.binaries[1].annotations.push({...binary.annotations[0]})
    const extra=JSON.parse(encodeLegacyManifest(read)).project.annotations[28][0]
    assert.equal(extra.binary_id,28)
    assert.equal(extra.bookmark,1)
  }
  doc.project.annotations[id][0].comment='Вторая версия'
  await assert.rejects(decodeProject(doc,inspect),/расходятся/)
})

test('JSON never silently replaces malformed UTF-8 or rounds large source metadata',async()=>{
  const {parseDocument,encodeLegacyManifest}=await import('./web/project.js')
  assert.throws(()=>parseDocument(new Uint8Array([34,0xc0,34])),/UTF-8/)
  const raw='18446744073709551615'
  const bytes=Buffer.from('\uFEFF{"format":"rmx-project-manifest-v1","project":{"name":"Музей","binaries":[],"layout":{"stamp":'+raw+'}}}')
  if(typeof JSON.rawJSON!=='function'){
    assert.throws(()=>parseDocument(bytes),/чисел/)
    return
  }
  const model=await decodeProject(parseDocument(bytes),inspect)
  for(const json of [encodeProject(model),encodeLegacyManifest(model)])assert.ok(json.includes('"stamp":'+raw))
})

test('legacy 1.5 manifest accepts keyed annotations and integer bookmarks without losing Unicode',async()=>{
  const {encodeManifest,encodeLegacyManifest,attachFiles,cleanName}=await import('./web/project.js')
  const name='a'.repeat(118)+'☕🎭'
  const fileName='ф'.repeat(254)+'🎭'
  const text='Я'.repeat(9999)+'🎭'
  const doc={format:'rmx-project-manifest-v1',project:{
    name,layout:{left:'files',x:1},
    binaries:[{id:'source-1',name:fileName,size:data.byteLength,sha256:binary.report.sha256,metadata:{summary:'Учебный файл'}}],
    annotations:{'source-1':[
      {address:'0x10',name:null,bookmark:0,comment:text,binary_id:'source-1'},
      {address:'0x20',name:'Ticket',bookmark:1,comment:'Сумма'},
    ]},
  }}
  const read=await decodeProject(doc,inspect)
  assert.equal(read.name,name)
  assert.equal(cleanName(name+'b'),name)
  assert.equal(read.binaries[0].name,fileName)
  assert.equal(read.binaries[0].annotations[0].bookmark,false)
  assert.equal(read.binaries[0].annotations[0].comment,text)
  assert.equal(read.binaries[0].annotations[1].bookmark,true)
  assert.deepEqual(JSON.parse(encodeLegacyManifest(read)),doc)
  read.binaries[0].annotations[0].bookmark=true
  const old=JSON.parse(encodeLegacyManifest(read))
  assert.equal(old.project.annotations['source-1'][0].bookmark,1)
  assert.equal(old.project.annotations['source-1'][0].binary_id,'source-1')
  assert.equal(old.project.binaries[0].metadata.summary,'Учебный файл')
  const current=JSON.parse(encodeManifest(read))
  assert.equal(current.name,name)
  assert.equal(current.binaries[0].annotations[0].bookmark,true)
  assert.equal('metadata' in current.binaries[0],false)
  const portable=JSON.parse(encodeProject(attachFiles(read,[binary])))
  assert.deepEqual(portable.layout,doc.project.layout)
  assert.equal(portable.binaries[0].annotations[0].comment,text)
  await assert.rejects(decodeProject({...doc,project:{...doc.project,name:name+'x'}},inspect))
  for(const bookmark of [2,-1,'0',null]) {
    const corrupted=structuredClone(doc)
    corrupted.project.annotations['source-1'][0].bookmark=bookmark
    await assert.rejects(decodeProject(corrupted,inspect))
  }
})

test('duplicate annotation addresses and orphaned legacy notes leave the original document untouched',async()=>{
  const original=JSON.parse(encodeProject(project))
  const file=original.binaries[0]
  file.annotations.push({...file.annotations[0],address:'0x00001234'})
  await assert.rejects(decodeProject(original,inspect),/одному адресу/)
  const manifest={format:'rmx-project-manifest-v1',project:{
    name:'Museum',binaries:[],layout:{},annotations:{missing:[file.annotations[0]]}}}
  await assert.rejects(decodeProject(manifest,inspect),/без соответствующего/)
})

test('18 worksheets in Java and Rust match all defaults, minima and maxima without grading',()=>{
  let tested=0
  for(const {id:lesson,fields} of lessons)for(const exercise of [0,1,2]){
    for(const inputs of [[],fields.map(f=>f.min),fields.map(f=>f.max)])for(const language of ['java','rust']){
      const state={...emptyProgress(),lesson,exercise,inputs}
      const before=structuredClone(state)
      const {source,input,worksheet}=createWorksheet(state,language)
      const stdout=runLesson(language,source,input)
      const verdict=checkWorksheet(worksheet,input,{stdout,exit_code:0})
      assert.equal(verdict.state,'match',language+' / '+lesson+' '+exercise)
      assert.deepEqual(state,before)
      tested++
    }
  }
  assert.equal(tested,108)
})

test('output checks distinguish a changed answer, invalid input, and errors',()=>{
  const {source,worksheet,input}=createWorksheet(emptyProgress(),'java')
  const run=(text=source,values=input)=>({stdout:runLesson('java',text,values),exit_code:0})
  assert.equal(checkWorksheet(worksheet,input).state,'waiting')
  assert.equal(checkWorksheet(worksheet,input,run()).expected,'380')
  assert.equal(checkWorksheet(worksheet,input,run(source.replace('subtotal + fee','subtotal - fee'))).state,'different')
  assert.equal(checkWorksheet(worksheet,'6\n80\n2\n',run(source,'6\n80\n2\n')).expected,'482')
  assert.equal(checkWorksheet(worksheet,'99\n0\n1\n',run()).state,'input')
  assert.equal(checkWorksheet(worksheet,input,{stdout:'380\n',exit_code:1}).state,'error')
  const types=createWorksheet({...emptyProgress(),lesson:'types'},'rust')
  const stdout=runLesson('rust',types.source,types.input)
  assert.match(checkWorksheet(types.worksheet,types.input,{stdout,exit_code:0}).text,/Тип значения/)
})

test('drafts follow the current numbers until edited and stay isolated from the project and profile',()=>{
  const personal=draftBook(createWorksheet),files=draftBook(createWorksheet)
  const p=emptyProgress()
  const fresh=personal.open(p,'java')
  fresh.source+='// Правка в окне 🎟\n'
  fresh.result={state:'match'}
  const other=personal.open({...p,inputs:[4,31,2]},'java')
  assert.equal(other,fresh)
  assert.equal(other.input,'4\n31\n2\n')
  assert.equal(other.result,null)
  other.input='5\n31\n0\n'
  for(let price=1;price<=999;price++)personal.open({...p,inputs:[2,price,4]},'java')
  const resumed=personal.open(p,'java')
  assert.match(resumed.source,/Правка в окне/)
  assert.equal(resumed.input,'5\n31\n0\n')
  assert.equal(personal.drafts().length,1)
  assert.doesNotMatch(personal.open(p,'rust').source,/Правка в окне/)
  assert.doesNotMatch(personal.open({...p,exercise:1},'java').source,/Правка в окне/)
  assert.doesNotMatch(files.open(p,'java').source,/Правка в окне/)
  assert.equal(files.drafts().length,0)
  assert.throws(()=>files.open(p,'js'))
  assert.deepEqual(p,emptyProgress())
  personal.clear()
  assert.equal(personal.drafts().length,0)
  assert.equal(personal.get(fresh.key),undefined)
})

test('a run sends only the source, language and input and settles once on stop or timeout',async()=>{
  const worksheet=createWorksheet(emptyProgress(),'java')
  let posted,terminations=0
  const worker={postMessage:data=>{posted=data},terminate:()=>terminations++}
  const results=[]
  const stop=startExample(worksheet,r=>results.push(r),()=>worker)
  assert.deepEqual(Object.keys(posted).sort(),['input','language','source'])
  assert.equal(posted.language,'java')
  stop()
  stop()
  worker.onmessage({data:{stdout:'late',exit_code:0}})
  assert.deepEqual(results.map(result=>result.state),['stopped'])
  assert.equal(terminations,1)
  const limit=await new Promise(resolve=>startExample(worksheet,resolve,()=>worker,5))
  assert.equal(limit.state,'timeout')
  assert.equal(terminations,2)
  const refused=await new Promise(resolve=>startExample(worksheet,resolve,()=>{throw Error()}))
  assert.equal(refused.state,'error')
  assert.throws(()=>startExample({...worksheet,language:'py'},()=>{},()=>worker))
})
