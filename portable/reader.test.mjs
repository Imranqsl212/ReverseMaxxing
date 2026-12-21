// SPDX-License-Identifier: MIT
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {language,t,useLanguage} from './web/language.js'
import {createHistory} from './web/history.js'
import {findInProject,writeProjectCopy,CopyError,notesReport,compareNotes,reviewDocument,reviewLimit,
  blank,encodeProject,encodePositionedProject} from './web/project.js'

test('Reader defaults to English and switches only to a supported display language',()=>{
  assert.equal(language(),'en')
  assert.equal(t('Files','Файлы'),'Files')
  useLanguage('ru')
  assert.equal(t('Files','Файлы'),'Файлы')
  assert.throws(()=>useLanguage('unsupported'))
  assert.equal(language(),'ru')
  useLanguage('en')
})

test('position hints preserve the project and report when the previous layout had to be kept',()=>{
  const project={...blank(),name:'Reader',layout:{studio:'青'}}
  const save=()=>encodePositionedProject(project,0,new WeakMap(),'playground')
  const {json,positionSaved}=save()
  assert.equal(positionSaved,true)
  assert.equal(JSON.parse(json).layout.rmxReaderV1.pane,'playground')
  assert.deepEqual(project.layout,{studio:'青'})
  for(const layout of [{studio:'x'.repeat(199980)},{rmxReaderV1:{format:'future',data:[9]}}]){
    project.layout=layout
    assert.deepEqual(save(),{json:encodeProject(project),positionSaved:false})
  }
  project.layout={studio:'x'.repeat(200000)}
  assert.throws(save,/settings/)
})

test('a burst of typing is one undo action and a confirmed save is a boundary',()=>{
  const h=createHistory(3),p={name:'Project',binaries:[]}
  const type=(after,time)=>{
    h.record({kind:'title',before:p.name,after},time)
    p.name=after
  }
  type('P',10);type('Pe',40);type('Pen',100)
  assert.equal(h.position,1)
  h.acknowledge()
  type('Pens',200)
  assert.equal(h.changed,true)
  h.undo(p)
  assert.equal(p.name,'Pen')
  assert.equal(h.changed,false)
  h.undo(p)
  assert.equal(p.name,'Project')
  h.redo(p);h.redo(p)
  assert.equal(p.name,'Pens')
  type('Pencil',300)
  assert.equal(h.position,3)
  type('Other',1400)
  assert.equal(h.entries().length,3)
  assert.ok(h.truncated)
  h.move(p,0)
  assert.equal(p.name,'Pen')
  assert.equal(h.changed,false)
  type('Different branch',2000)
  assert.equal(h.canRedo,false)
  h.clear()
  assert.deepEqual(h.entries(),[])
  assert.equal(h.changed,false)
})

test('batch undo restores the selected file, empty title and save boundary without cloning bytes',()=>{
  const file=name=>({name,bytes:new Uint8Array([123]),report:{sha256:'same'},annotations:[]})
  const h=createHistory(),first=file('one'),second=file('two'),third=file('three'),fourth=file('four')
  const p={name:'Пример 🎫',binaries:[first,second],layout:{progress:5}}
  h.record({kind:'title',before:p.name,after:''})
  p.name=''
  h.recordFiles(p,0,[third,fourth])
  p.binaries.push(third,fourth)
  assert.doesNotMatch(JSON.stringify(h.entries()),/bytes|annotations|progress/)
  assert.equal(h.undo(p).selection,0)
  assert.deepEqual(p.binaries,[first,second])
  assert.equal(p.name,'')
  assert.ok(h.changed)
  h.undo(p)
  assert.equal(p.name,'Пример 🎫')
  assert.equal(h.changed,false)
  h.redo(p)
  assert.equal(p.name,'')
  assert.equal(h.redo(p).selection,2)
  assert.equal(p.binaries[2],third)
  assert.equal(p.binaries[3],fourth)
  const note={address:'0x1',comment:'Added',name:null,bookmark:false}
  h.record({kind:'comment',index:3,sha256:'same',slot:0,address:'0x1',before:null,after:note})
  fourth.annotations.push(note)
  h.acknowledge()
  p.binaries[2]=file('replacement')
  assert.throws(()=>h.move(p,0),/project changed/)
  assert.equal(h.position,3)
  assert.deepEqual(fourth.annotations,[note])
  p.binaries[2]=third
  assert.equal(h.move(p,0).selection,0)
  assert.equal(p.name,'Пример 🎫')
  assert.equal(p.binaries.length,2)
  assert.equal(h.move(p,3).selection,2)
  assert.deepEqual(fourth.annotations,[note])
  assert.equal(h.changed,false)
  assert.deepEqual(p.layout,{progress:5})
  h.move(p,1)
  h.record({kind:'title',before:'',after:'Untitled'})
  assert.equal(h.canRedo,false)
  assert.equal(h.entries().some(entry=>entry.kind==='files'),false)
})

test('history moves atomically across identical files, bookmarks, removal and original CRLF',()=>{
  const h=createHistory()
  const old={address:'0x00AF',name:'ticket',bookmark:true,comment:'Line 1\r\nLine 2'}
  const changed={...old,bookmark:false}
  const first={report:{sha256:'same'},annotations:[changed]},second={report:{sha256:'same'},annotations:[]}
  const p={name:'Desk',binaries:[first,second]}
  const position={slot:0,sha256:'same',address:'0x00AF'}
  h.record({...position,index:0,kind:'bookmark',before:old,after:changed})
  h.record({...position,index:1,kind:'remove',before:old,after:null})
  first.annotations[0]={...changed,comment:'Changed elsewhere'}
  assert.throws(()=>h.move(p,0),/project changed/)
  assert.equal(h.position,2)
  assert.deepEqual(second.annotations,[])
  first.annotations[0]=changed
  h.move(p,0)
  assert.deepEqual(first.annotations,[old])
  assert.deepEqual(second.annotations,[old])
  assert.equal(h.changed,false)
  h.move(p,2)
  assert.deepEqual(first.annotations,[changed])
  assert.deepEqual(second.annotations,[])
  second.report.sha256='another'
  assert.throws(()=>h.undo(p),/project changed/)
})

test('deleting a just typed note leaves no edit or private text in the undo list',()=>{
  const h=createHistory()
  const first={index:0,slot:0,address:'0x01',sha256:'one',kind:'comment'}
  const note={address:'0x01',name:null,bookmark:false,comment:'A'}
  h.record({...first,before:null,after:note},1)
  h.record({...first,before:note,after:null},2)
  assert.equal(h.canUndo,false)
  assert.equal(h.changed,false)
  assert.equal(h.entries().length,0)
})

test('plain reports include only the current file and selected fields, with no implicit text',()=>{
  const rows=[
    {address:'0x00A1',name:'Ticket',comment:'🎫 First\r\nSecond',bookmark:true,extra:'never'},
    {address:'0x0022',name:'Hidden',comment:'Private',bookmark:false},
  ]
  assert.deepEqual(notesReport(rows),{text:'',count:0})
  assert.deepEqual(notesReport(rows,{address:'0xa1'}),{
    count:1,text:'ReverseMaxxing Reader · Notes\n\n0x00A1 · Bookmark\n',
  })
  const names=notesReport(rows,{scope:'file',names:true})
  assert.equal(names.count,2)
  assert.match(names.text,/Hidden/)
  assert.doesNotMatch(names.text,/First|Private|never/)
  const comments=notesReport(rows,{scope:'bookmarks',comments:true})
  assert.deepEqual(comments,{count:1,text:'ReverseMaxxing Reader · Notes\n\n0x00A1 · Bookmark\n    🎫 First\n    Second\n'})
  assert.equal(rows[0].comment,'🎫 First\r\nSecond')
  assert.throws(()=>notesReport(rows,{scope:'unknown'}))
  const large=Array.from({length:50},(_,i)=>({address:'0x'+i.toString(16),comment:'🎫'.repeat(6500)}))
  assert.throws(()=>notesReport(large,{scope:'file',comments:true}),/1 MiB/)
  assert.equal(notesReport(large,{scope:'file'}).count,50)
})

test('manifest review matches the active file, previews conflicts and applies checked notes as one undo step',()=>{
  const file={name:'Current',report:{sha256:'b'.repeat(64),size:24},annotations:[
    {address:'0x00A1',name:'Desk',bookmark:false,comment:'First\r\nSecond'},
    {address:'0x00B1',name:null,bookmark:true,comment:'Keep'},
  ]}
  const p={name:'Current project',binaries:[file],layout:{local:123},pipeline:{untouched:true}}
  const old=structuredClone(p)
  const source={name:file.name,...file.report,annotations:[
    {address:'0xa1',name:'Counter',bookmark:true,comment:'First\nSecond'},
    {address:'0xb1',name:null,bookmark:true,comment:'Keep'},
    {address:'0xc1',name:'New',bookmark:false,comment:'Added',extra:'unrelated'},
    {address:'0xd1',name:null,bookmark:true,comment:'Unchecked'},
    {address:'0xe1',name:null,bookmark:false,comment:''},
  ]}
  const doc={name:'Incoming project',format:'rmx-project-manifest-v1',binaries:[
    {...source,name:'Other',annotations:[{address:'0xffff',comment:'Unrelated'}]},source,
  ]}
  const plan=compareNotes(file,doc)
  assert.equal(plan.source,'Current')
  assert.equal(plan.skipped,2)
  assert.equal(plan.changes.length,3)
  assert.equal(plan.changes[0].after.comment,'First\r\nSecond')
  assert.equal(plan.changes[0].after.address,'0x00A1')
  assert.deepEqual(p,old)
  const h=createHistory()
  h.review(p,0,plan,[1,0])
  assert.equal(h.position,1)
  assert.equal(h.changed,true)
  assert.deepEqual(file.annotations,[plan.changes[0].after,old.binaries[0].annotations[1],plan.changes[1].after])
  assert.equal('extra' in file.annotations[2],false)
  const edited=structuredClone(p)
  h.undo(p)
  assert.deepEqual(p,old)
  assert.equal(h.changed,false)
  h.redo(p)
  assert.deepEqual(p,edited)
  assert.throws(()=>h.review(p,0,plan,[2,0]),/project changed/)
  assert.deepEqual(p,edited,'a later conflict must leave earlier pending additions unapplied')
  assert.equal(h.position,1)
  assert.throws(()=>compareNotes(file,{...doc,binaries:[source,source]}),/Several entries/)
  assert.throws(()=>compareNotes(file,{...doc,binaries:[{...source,size:25}]}),/size/)
  assert.throws(()=>compareNotes(file,{...doc,format:'rmx-portable-project-v2'}),/Save manifest/)
  const large={...source,annotations:Array.from({length:reviewLimit+1},(_,i)=>({address:'0x'+i.toString(16),bookmark:true}))}
  const largePlan=compareNotes(file,{...doc,binaries:[large]})
  assert.throws(()=>h.review(p,0,largePlan,largePlan.changes.keys()),/project changed/)
  assert.deepEqual(p,edited)
})

test('old 1.5 manifest notes can be reviewed without transferring unrelated layout or metadata',()=>{
  const report={size:12,sha256:'c'.repeat(64)}
  const file={name:'Local',report,annotations:[]}
  const p={name:'Project',binaries:[file]}
  const doc={format:'rmx-project-manifest-v1',project:{
    name:'Old',binaries:[{name:'Old item',id:'7',...report}],
    annotations:{7:[{address:'0x0001',comment:'Remark',bookmark:1,metadata:'kept out'}]},
    layout:{unrelated:'left out'},
  }}
  const plan=compareNotes(file,doc)
  assert.equal(plan.source,'Old item')
  assert.doesNotMatch(JSON.stringify(plan),/kept out|left out/)
  const h=createHistory(2)
  h.review(p,0,plan,[0])
  h.acknowledge()
  h.record({kind:'title',before:'Project',after:'New'})
  p.name='New'
  h.move(p,0)
  assert.equal(file.annotations.length,0)
  assert.equal(p.name,'Project')
  h.move(p,1)
  assert.equal(h.changed,false)
  assert.deepEqual(file.annotations,[{address:'0x0001',name:null,comment:'Remark',bookmark:true}])
})

test('portable note review validates original bytes and never takes the other layout, draft or file',async()=>{
  const bytes=Buffer.from('Ticket 🎫\r\n')
  const sha256=createHash('sha256').update(bytes).digest('hex')
  const local={name:'Receipt',report:{sha256,size:bytes.length},annotations:[]}
  const row={address:'0xAB',name:'Total',comment:'Check total',bookmark:true}
  const source={name:'Receipt',sha256,data:bytes.toString('base64'),annotations:[row]}
  const foreign={...source,name:'Other file',annotations:[{...row,comment:'Not this one'}]}
  const doc={format:'rmx-portable-project-v2',name:'Other workspace',layout:{extra:'private'},pipeline:{extra:'private'},binaries:[foreign,source]}
  const plan=await reviewDocument(local,doc)
  assert.deepEqual(plan.changes.map(r=>r.after),[row])
  assert.doesNotMatch(JSON.stringify(plan),/private|layout|pipeline|Other|Not this one|data|bytes/)
  const legacy={...doc,format:'rmx-portable-project-v1',binaries:[{...source,annotations:[{...row,bookmark:1}]}]}
  assert.deepEqual(await reviewDocument(local,legacy),plan)
  await assert.rejects(reviewDocument(local,{...doc,binaries:[{...source,data:btoa('Changed')}]}),/SHA-256/)
  await assert.rejects(reviewDocument(local,{...doc,binaries:[source,{...foreign,data:btoa('Changed')}]}),/SHA-256/)
  await assert.rejects(reviewDocument(local,{...doc,binaries:[source,source]}),/Several entries/)
  await assert.rejects(reviewDocument(local,{...doc,binaries:[]}),/size/)
  const abort=new AbortController()
  const pending=reviewDocument(local,doc,abort.signal)
  abort.abort()
  await assert.rejects(pending,{name:'AbortError'})
  assert.deepEqual(local.annotations,[])
})

test('project search returns bounded, addressable rows without indexing input bytes or layout',async()=>{
  const samples=Array.from({length:10000},(_,index)=>({
    name:null,bookmark:index===9999,address:'0x'+(index+32).toString(16),comment:'Desk '+index}))
  const item={name:'Museum',annotations:samples,report:{sections:[{name:'text',address:'0x1000'}],
    symbols:[{name:'ticketCount',address:'0x8000'}]}}
  const last={...item,annotations:[{comment:'Café — [тест]',address:'0x000f',bookmark:false,name:null}]}
  const project={binaries:[item,last],layout:{private:'hidden'}}
  const search=(q,tab)=>findInProject(project,q,tab)
  assert.deepEqual((await search('')).rows.map(item=>item.index),[0,1])
  assert.equal((await search('hidden')).rows.length,0)
  assert.deepEqual((await search('0xF')).rows,[{tab:'notes',index:1,row:0,address:'0x000f'}])
  assert.equal((await search('[ТЕСТ]')).rows[0].index,1)
  assert.equal((await search('CAFE\u0301')).rows[0].index,1)
  assert.equal((await search('','bookmarks')).rows[0].row,9999)
  assert.equal((await search('ticketcount')).rows.length,2)
  assert.equal((await search('text','sections')).rows[0].tab,'sections')
  const many=await search('desk')
  assert.equal(many.rows.length,80)
  assert.equal(many.more,true)
  const cancel=new AbortController()
  cancel.abort()
  assert.equal(await findInProject(project,'desk','notes',cancel.signal),null)
})

function memoryCopy(initial=''){
  const doc={text:initial,time:0,writes:0,aborted:0}
  const handle={
    name:'Касса 🎫.json',
    getFile:async()=>Object.assign(new Blob([doc.text]),{lastModified:doc.time}),
    isSameEntry:async other=>other.name===handle.name,
    async createWritable(){
      if(doc.readOnly)throw new Error('read only')
      let staged
      doc.writes++
      return {
        async write(blob){
          staged=await blob.text()
          if(doc.fail)throw new Error('disk full')
          if(doc.change)doc.text='external edit'
        },
        async close(){doc.text=doc.corrupt?'{}':staged;doc.time++},
        async abort(){doc.aborted++},
      }
    }
  }
  return {doc,handle}
}

test('explicit save checks the written data, asks before overwriting and preserves a cancellation',async()=>{
  const {doc,handle}=memoryCopy()
  const first=await writeProjectCopy(handle,'{"name":"Музей"}',null,()=>assert.fail('empty destination'))
  assert.equal(first.handle,handle)
  assert.equal(doc.writes,1)
  assert.equal(first.size,Buffer.byteLength(doc.text))
  const cancel=await writeProjectCopy(handle,'{}',first,()=>false)
  assert.equal(cancel,null)
  assert.equal(doc.text,'{"name":"Музей"}')
  assert.equal(doc.writes,1)
  const next=await writeProjectCopy(handle,'{"name":"Desk"}',first,name=>name===handle.name)
  assert.notEqual(next.digest,first.digest)
  assert.equal(doc.text,'{"name":"Desk"}')
  doc.text='{"name":"File"}' // same length and same timestamp
  await assert.rejects(writeProjectCopy({...handle},'{}',next,()=>true),CopyError)
  assert.equal(doc.text,'{"name":"File"}')
  assert.equal(doc.writes,2)
})

test('write errors, changed destinations and failed readback cannot be reported as saved',async()=>{
  const {doc,handle}=memoryCopy('original')
  const save=()=>writeProjectCopy(handle,'{"name":"Museum"}',null,()=>true)
  doc.readOnly=true
  await assert.rejects(save(),/read only/)
  assert.equal(doc.text,'original')
  doc.readOnly=false;doc.fail=true
  await assert.rejects(save(),/disk full/)
  assert.equal(doc.aborted,1)
  assert.equal(doc.text,'original')
  doc.fail=false;doc.change=true
  await assert.rejects(save(),/outside Reader/)
  assert.equal(doc.aborted,2)
  assert.equal(doc.text,'external edit')
  doc.change=false;doc.corrupt=true
  await assert.rejects(save(),/verified/)
  await assert.rejects(writeProjectCopy({...handle,name:'file.txt'},'{}',null,()=>true),/JSON/)
})
