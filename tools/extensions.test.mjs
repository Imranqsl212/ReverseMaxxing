// SPDX-License-Identifier: MIT
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {compareBuilds,byteDelta,defineReport,parseReport,reportCatalog,reportKey,runReport,exampleReport,clippedIndex}
  from '../port/independent/web/release-diff.js'
import {readBuild,matchingRows,selectedBuilds,visibleCandidates,readReportFile,readReportSettings,changeReportSettings,reportRecoveryPage}
  from '../port/independent/web/extensions.js'

const a='a'.repeat(64),b='b'.repeat(64)
const section=(overrides={})=>({name:'.text',size:12,file_size:12,sha256:a,offset:0,
  flag_names:['text','mapped'],rva:'0x0',...overrides})
function build(hash=a,override={}){
  return {id:'file'+hash[0],project_id:'p',name:'demo',size:128,sha256:hash,status:'ready',
    metadata:{format:'ELF',architecture:'x86_64',sections:[section()],imports:[{name:'init'}],exports:[{name:'sum'}],
      imagebase:'0xf000000000000000',entrypoint:'0xf00000000000000e',...override},
    functions:[{name:'sum',size:11,signature:'int sum(int)',address:'0xf00000000000000e'}]}
}

test('same file size, different bytes, reversed builds and no original bytes or notes in report',()=>{
  const old=build(),next=build(b,{sections:[section({sha256:b}),section({name:'.data',file_size:5})]})
  old.notes='sensitive'
  old.functions[0].annotation={comment:'sensitive'}
  old.metadata.raw='sensitive'
  const oldCopy=structuredClone(old)
  const report=compareBuilds(old,next)
  const sections=report.groups.sections
  assert.equal(report.identical,false)
  assert.equal(sections.counts.added,1)
  assert.equal(sections.counts.changed,1)
  assert.deepEqual(sections.rows[0].fields,['digest'])
  assert.equal(byteDelta(sections.rows[1]),5)
  const back=compareBuilds(next,old).groups.sections
  assert.equal(back.counts.removed,1)
  assert.equal(byteDelta(back.rows[1]),-5)
  assert.equal(compareBuilds(old,old).identical,true)
  assert.doesNotMatch(JSON.stringify(report),/sensitive/)
  assert.deepEqual(old,oldCopy)
})

test('64-bit RVAs, alias names, section flag order and whitespace do not create false changes',()=>{
  const old=build(),next=build(b,{imagebase:'0x1000',entrypoint:'0x100e',
    sections:[section({flag_names:['mapped','text'],offset:'0x0'})]})
  next.functions=[{name:'projectLabel',original_name:'sum',size:11,address:'0x100e',signature:'int   sum(int)'}]
  const report=compareBuilds(old,next)
  assert.equal(report.before.entry,report.after.entry)
  assert.equal(report.before.entry,'0xe')
  assert.equal(report.groups.functions.counts.same,1)
  assert.equal(report.groups.sections.counts.same,1)
  assert.doesNotMatch(JSON.stringify(report),/projectLabel/)
  next.functions[0].address='0x100f'
  assert.equal(compareBuilds(old,next).groups.functions.counts.moved,1)
  next.functions[0].signature='int sum(double)'
  assert.equal(compareBuilds(old,next).groups.functions.counts.changed,1)
})

test('same-sized functions with different complete mapped bodies are flagged without publishing either digest',()=>{
  const before=build(),after=build(b)
  const first='d'.repeat(64),second='e'.repeat(64)
  before.functions[0].body_sha256=first
  const rows=()=>compareBuilds(before,after).groups.functions.rows
  for(const digest of [undefined,null,first,'0'.repeat(63),'G'.repeat(64),first.toUpperCase()]){
    after.functions[0].body_sha256=digest
    assert.equal(rows()[0].status,'same')
    assert.deepEqual(rows()[0].fields,[])
  }
  after.functions[0].body_sha256=second
  const comparison=compareBuilds(before,after)
  const row=comparison.groups.functions.rows[0]
  assert.equal(row.status,'changed')
  assert.deepEqual(row.fields,['body'])
  assert.equal(byteDelta(row),0)
  assert.deepEqual(compareBuilds(after,before).groups.functions.rows[0].fields,['body'])
  const aggregate=runReport(exampleReport(),JSON.parse(JSON.stringify(comparison)))
  assert.equal(aggregate.metrics[3].value,1)
  const exported=JSON.stringify([comparison,aggregate])
  for(const value of [first,second,'body_sha256'])assert.ok(!exported.includes(value))
  after.functions[0].address='0xf00000000000000f'
  assert.deepEqual(rows()[0].fields,['rva','body'])
  after.functions.push({...after.functions[0],address:'0xf000000000000020'})
  assert.equal(rows()[0].status,'unknown')
  assert.deepEqual(rows()[0].fields,[])
})

test('reordered original names identify bodies, even with a duplicate at slot zero and added or removed rows',()=>{
  const before=build(),after=build(b)
  const row=(name,letter)=>({...before.functions[0],original_name:name,name:'personal label',
    body_sha256:letter.repeat(64),note:'private',count:99})
  before.functions=[row('twice','c'),row('amount','d'),row('twice','d'),row('removed','e'),row('same','f')]
  after.functions=[row('same','f'),row('twice','e'),row('added','d'),row('amount','c')]
  const prior=structuredClone([before,after])
  const report=compareBuilds(before,after)
  const rows=report.groups.functions.rows
  assert.deepEqual(rows.map(r=>[r.name,r.status,r.fields]),[
    ['twice','unknown',[]],['amount','changed',['body']],['removed','removed',[]],['same','same',[]],['added','added',[]]
  ])
  assert.deepEqual(rows[0].before,{name:'twice',segment:'',count:2})
  assert.deepEqual(compareBuilds(after,before).groups.functions.rows.find(r=>r.name==='amount').fields,['body'])
  assert.deepEqual([before,after],prior)
  assert.doesNotMatch(JSON.stringify(report),/personal label|private|[c-f]{64}|body_sha256/)
})

test('missing digests and clipped indexes never establish equality or definite removals',()=>{
  const old=build(),next=build(b,{sections:[section({sha256:undefined})],exports:[],exports_truncated:true})
  const report=compareBuilds(old,next)
  assert.equal(report.groups.sections.rows[0].status,'unknown')
  assert.equal(report.groups.sections.rows[0].reason,'missingHash')
  assert.equal(report.groups.exports.counts.unknown,1)
  assert.equal(report.groups.exports.counts.removed,0)
  assert.equal(compareBuilds(next,old).groups.exports.counts.added,0)
  const metrics=runReport(exampleReport(),report).metrics
  assert.equal(metrics[1].partial,true)
  assert.equal(metrics[2].value,0)
  assert.equal(metrics[2].partial,true)
  next.metadata.sections[0].file_size=18
  const changed=compareBuilds(old,next).groups.sections.rows[0]
  assert.equal(changed.status,'changed')
  assert.equal(changed.reason,'missingHash')
  assert.equal(byteDelta(changed),6)
  next.metadata.sections[0]=section({file_size:0})
  assert.equal(compareBuilds(next,next).groups.sections.rows[0].status,'unknown')
  delete next.metadata.sections[0].file_size
  assert.equal(runReport(exampleReport(),compareBuilds(old,next)).metrics[2].value,null)
  delete next.sha256
  assert.equal(compareBuilds(next,old).identical,null)
})

test('segment identities, duplicate imports and autogenerated function names remain distinct',()=>{
  const old=build(a,{sections:[section({segment:'DATA'}),section({segment:'TEXT'})]})
  old.functions=[{name:'FUN_001004',size:18},{name:'sub_ff',size:2}]
  const next=build(b,{sections:[section({segment:'TEXT'}),section({segment:'DATA'})],
    imports:[{name:'init'},{name:'init'}]})
  const {groups}=compareBuilds(old,next)
  assert.equal(groups.sections.counts.same,2)
  assert.equal(groups.imports.rows[0].status,'unknown')
  assert.equal(groups.imports.rows[0].reason,'duplicate')
  assert.equal(groups.imports.rows[0].after.count,2)
  assert.equal(groups.functions.before.unnamed,2)
  assert.equal(groups.functions.before.unnamedSize,20)
  assert.equal(groups.functions.counts.added,1)
  assert.equal(groups.functions.counts.removed,0)
})

test('the engine clipping flag takes priority over the legacy index size heuristic',()=>{
  const exactlyAtLimit={functions:new Array(60000)}
  assert.equal(clippedIndex(exactlyAtLimit,'functions'),true)
  assert.equal(clippedIndex({...exactlyAtLimit,clipped:false},'functions'),false)
  assert.equal(clippedIndex({clipped:true,functions:[]},'functions'),true)
  assert.equal(clippedIndex({clipped:false},'functions'),true)
  const next={...build(b),functions:[],clipped:true}
  const row=compareBuilds(build(),next).groups.functions.rows[0]
  assert.equal(row.status,'unknown')
  assert.equal(row.reason,'partial')
  assert.equal(compareBuilds(build(),{...next,clipped:false}).groups.functions.rows[0].status,'removed')
})

test('unknown sizes, 64-bit address overflow and one-sided signatures cannot establish a match',()=>{
  const a=build(),next=build(b)
  for(const change of [{size:undefined},{address:'18446744073709551616'},{address:2**53},{signature:undefined}]){
    const functions=[{...next.functions[0],...change}]
    const row=compareBuilds(a,{...next,functions}).groups.functions.rows[0]
    assert.equal(row.status,'unknown')
    assert.equal(row.reason,'missingFields')
    assert.equal(byteDelta(row),'size' in change?null:0)
  }
})

test('filters match normalized names, signatures and relative addresses without renaming the records',()=>{
  const before=build(),after=build(b)
  const group=compareBuilds(before,after).groups.functions
  for(const query of ['ＳＵＭ','int sum(int)','0xE','０ｘ０００Ｅ','  sum   ']){
    assert.deepEqual(matchingRows(group,'all',query),group.rows)
    assert.deepEqual(matchingRows(group,'removed',query),[])
  }
  assert.equal(group.rows[0].name,'sum')
  assert.equal(matchingRows(group,'all',''),group.rows)
  assert.deepEqual(matchingRows(group,'all','unavailable'),[])
})

test('an exact duplicate candidate remains reachable past sixty longer matching addresses',()=>{
  const list=Array.from({length:100},(_,i)=>({rva:'0x1'+i.toString(16),signature:'int fee()',size:8}))
  const exact={rva:'0x1',signature:'int fee()',size:8}
  list.push(exact)
  assert.equal(visibleCandidates(list,'').visible.length,60)
  for(const term of ['0x1','０Ｘ０００１']){
    const matches=visibleCandidates(list,term)
    assert.equal(matches.visible[0],exact)
    assert.ok(matches.visible.length<=60)
  }
  assert.equal(visibleCandidates(list,'0x1').count,list.length)
  assert.deepEqual(visibleCandidates(list,'not here'),{count:0,visible:[]})
  assert.equal(visibleCandidates(list,'ＩＮＴ ＦＥＥ').count,list.length)
})

test('explicit A/B selection never falls through to a similarly named third file',()=>{
  const first=build(),second=build(b),third=build('c'.repeat(64))
  assert.deepEqual(selectedBuilds([first,second],undefined,second.id),[first,second])
  assert.deepEqual(selectedBuilds([first,second],[second.id,first.id],second.id),[second,first])
  assert.deepEqual(selectedBuilds([first,third],[first.id,second.id],third.id),[first,{id:second.id,unavailable:'missing'}])
  assert.deepEqual(selectedBuilds([third],[first.id,second.id],third.id).map(x=>x.id),[first.id,second.id])
})

test('the only possible pair can read indexes early without showing a guessed selection',async()=>{
  const {comparisonKeys}=await import('../port/independent/web/extensions.js')
  const left=build(),right=build(b)
  const opening=comparisonKeys('p',0,2,left,right,true)
  assert.ok(opening.request)
  assert.equal(opening.visible,'')
  const restored=comparisonKeys('p',0,2,right,left,false)
  assert.equal(restored.visible,opening.request)
  assert.equal(restored.request,opening.request)
  assert.deepEqual(comparisonKeys('p',0,3,left,right,true),{request:'',visible:''})
  assert.equal(comparisonKeys('p',0,1,left,undefined,true).request,'')
  assert.equal(comparisonKeys('p',0,2,left,left,false).visible,'')
  for(const args of [['q',0,2,left,right],['p',1,2,left,right],
      ['p',0,2,{...left,sha256:'c'.repeat(64)},right],
      ['p',0,2,{...left,metadata:{analysis_engine:'updated'}},right],
      ['p',0,2,left,{id:'missing',unavailable:'missing'}]]){
    assert.notEqual(comparisonKeys(...args,false).visible,opening.request)
  }
})

test('public manifest parses identically to the example, filters metrics and exports only data',()=>{
  const sample=readFileSync(new URL('../examples/build-health.json',import.meta.url),'utf8')
  assert.deepEqual(parseReport(sample),exampleReport())
  assert.deepEqual(parseReport(JSON.stringify(exampleReport(true))),exampleReport(true))
  const comparison=compareBuilds(build(),build(b,{sections:[section({file_size:20,sha256:b})],exports:[{name:'hello'}]}))
  const result=runReport(exampleReport(),comparison)
  assert.deepEqual(result.metrics.map(m=>m.value),[1,1,8,0])
  const report=defineReport({...exampleReport(),metrics:[
    {label:'Filter',group:'exports',operation:'count',contains:'ELLO'}
  ]})
  assert.equal(runReport(report,comparison).metrics[0].value,1)
  assert.doesNotMatch(JSON.stringify(result),/demo|0xf000|sha256/)
})

test('the file importer checks actual UTF-8 bytes, including a leading BOM, before installation',async()=>{
  const sample=exampleReport(true),text=JSON.stringify(sample)
  const exact=new Blob(['\ufeff',text,' '.repeat(4096-3-Buffer.byteLength(text))])
  assert.equal(exact.size,4096)
  assert.deepEqual(await readReportFile(exact),sample)
  const oversized=new Blob([exact,' '])
  let reads=0
  const file={size:oversized.size,arrayBuffer(){reads++;return oversized.arrayBuffer()}}
  await assert.rejects(readReportFile(file),{message:'4096 B'})
  assert.equal(reads,0)
  await assert.rejects(readReportFile({...file,size:1}),{message:'4096 B'})
  assert.equal(reads,1)
  await assert.rejects(readReportFile(new Blob([text,new Uint8Array([0xff])])),{message:'UTF-8'})
  await assert.rejects(readReportFile({size:1,async arrayBuffer(){throw Error('no access')}}),{message:'read'})
})

test('saved output is never installed as a nested definition and valid JSON keeps its field errors',async()=>{
  const sample=exampleReport(),file=v=>new Blob([JSON.stringify(v)])
  for(const format of ['rmx-report-results-v1','rmx-build-review-v1','rmx-evidence-v1']){
    await assert.rejects(readReportFile(file({format,definition:sample})),{message:'definition'})
    await assert.rejects(readReportFile(file({...sample,format})),{message:'definition'})
  }
  for(const [value,message] of [
    [null,'manifest'],[{...sample,format:'rmx-report-v9'},'format'],[{...sample,extra:1},'manifest'],
    [{...sample,metrics:[{...sample.metrics[0],statuses:['future']}]},'metrics[0].statuses'],
    [{...sample,exporter:{format:'rmx-evidence-v1',output:'csv'}},'exporter']
  ])await assert.rejects(readReportFile(file(value)),{message})
  await assert.rejects(readReportFile(new Blob(['{'])),{message:'JSON'})
})

test('unknown capabilities, file paths, bad versions, duplicate IDs and oversized manifests are rejected',()=>{
  const sample=exampleReport(),metric=sample.metrics[0]
  for(const m of [null,[],{}, {...sample,command:'run'}, {...sample,url:'https://example.invalid'},
    {...sample,format:'rmx-report-v2'}, {...sample,id:'../file'}, {...sample,title:'test\n'},
    {...sample,metrics:[{...metric,operation:'eval'}]}, {...sample,metrics:[{...metric,group:'secrets'}]},
    {...sample,metrics:[{...metric,statuses:['other']}]}, {...sample,metrics:[{...metric,code:'...'}]},
    {...sample,metrics:[metric,metric]}, {...sample,metrics:[{...metric,operation:'bytesDelta'}]}]){
    assert.throws(()=>parseReport(JSON.stringify(m)))
  }
  assert.throws(()=>parseReport(' '.repeat(5000)))
  assert.throws(()=>parseReport('{"__proto__":{}}'))
  assert.throws(()=>parseReport('not JSON'))
  assert.throws(()=>reportCatalog(Array.from({length:9},(_,i)=>({report:{...sample,id:'test'+i},enabled:true}))))
  assert.throws(()=>reportCatalog([{report:sample,enabled:false},{report:sample,enabled:true}]))
  assert.deepEqual(reportCatalog([{report:sample,enabled:false}]),[{report:sample,enabled:false}])
})

test('the JS API rejects sparse arrays, broken Unicode and duplicate normalized labels before JSON transport',()=>{
  const report=exampleReport(),metric=report.metrics[0]
  for(const input of [
    {...report,metrics:new Array(1)},
    {...report,metrics:[{...metric,statuses:new Array(1)}]},
    {...report,title:'One\udc00'},
    {...report,metrics:[{...metric,label:'café'},{...metric,label:'cafe\u0301'}]}
  ])assert.throws(()=>defineReport(input),TypeError)
  assert.throws(()=>reportCatalog([,{report,enabled:false}]),TypeError)
  const title='Review · 🧭'
  assert.equal(defineReport({...report,title}).title,title)
  for(const field of ['label','contains','title']){
    const sample=n=>{
      const text='📝'.repeat(n)
      return field==='title'?{...report,title:text}:{...report,metrics:[{...metric,[field]:text}]}
    }
    assert.doesNotThrow(()=>defineReport(sample(40)))
    assert.throws(()=>defineReport(sample(41)),TypeError)
  }
  assert.throws(()=>parseReport(' '.repeat(4096)+'{}'),/4096/)
})

test('a visible size change still carries an incomplete-data flag when a checksum is missing',()=>{
  const after=build(b,{sections:[section({file_size:21,sha256:null})]})
  const comparison=compareBuilds(build(),after)
  const metric=runReport(exampleReport(),comparison).metrics[2]
  assert.equal(metric.value,9)
  assert.equal(metric.partial,true)
  assert.deepEqual(runReport(exampleReport(),JSON.parse(JSON.stringify(comparison))).metrics[2],metric)
})

test('name contains is a fragment, with zero for no match and null for an unknown byte total',()=>{
  const before=build(),after=build(b)
  for(const file of [before,after])file.functions[0].name='load_pages'
  const byName={...exampleReport(),metrics:['absent','Pages'].flatMap(contains=>
    ['count','bytesDelta'].map(operation=>({label:contains+' '+operation,group:'functions',operation,contains})))}
  const results=()=>runReport(byName,compareBuilds(before,after)).metrics
  assert.deepEqual(results().map(m=>m.value),[0,0,1,0])
  delete after.functions[0].size
  const incomplete=results()
  assert.deepEqual(incomplete.map(m=>m.value),[0,0,1,null])
  assert.equal(incomplete[3].partial,true)
})

test('a saved comparison cannot silently lose rows or report unsupported statuses as zero',()=>{
  const sample=compareBuilds(build(),build(b))
  for(const edit of [
    g=>{g.rows[0].status='unreadable'},
    g=>{g.rows[0].before=null},
    g=>{g.rows[0].before.name='different'},
    g=>{g.rows=[]},
    g=>{g.before.total=-1},
    g=>{g.counts.changed=1}
  ]){
    const comparison=structuredClone(sample)
    edit(comparison.groups.functions)
    assert.throws(()=>runReport(exampleReport(),comparison),/comparison.groups.functions/)
  }
  const missing={...build(),functions:undefined}
  assert.equal(runReport(exampleReport(),compareBuilds(missing,missing)).metrics[3].partial,true)
  const copies=build()
  copies.functions.push(copies.functions[0])
  assert.equal(runReport(exampleReport(),compareBuilds(copies,copies)).metrics[3].partial,true)
})

test('review fetches only selected project metadata and function lists and checks identities',async()=>{
  const original=build()
  const calls=[]
  const api=async(path,options)=>{
    calls.push([path,options])
    return path.endsWith('/functions')?original.functions:original
  }
  const signal=new AbortController().signal
  await assert.rejects(readBuild(api,'q',original,signal))
  await assert.rejects(readBuild(api,'p',{...original,id:'../other'},signal))
  assert.deepEqual(calls,[])
  const data=await readBuild(api,'p',original,signal)
  assert.deepEqual(data,original)
  assert.deepEqual(calls,[['/binaries/filea',{signal}],['/binaries/filea/functions',{signal}]])
  await assert.rejects(readBuild(api,'p',{...original,sha256:b},signal),{status:409})
  const outdated=path=>path.endsWith('/functions')?original.functions:{...original,analysis_outdated:true}
  await assert.rejects(readBuild(outdated,'p',original,signal),{status:409})
  for(const changed of [{analysis_missing:true,metadata:{analysis_engine:'first'}},{metadata:{analysis_engine:'reopened'}}]){
    const stale=path=>path.endsWith('/functions')?original.functions:{...original,...changed}
    await assert.rejects(readBuild(stale,'p',{...original,metadata:{analysis_engine:'first'}},signal),{status:409})
  }
  await assert.rejects(readBuild(api,'p',{...original,status:'queued'},signal))
})

function reportStorage(raw=null){
  return {raw,writes:0,
    getItem(key){
      assert.equal(key,reportKey)
      if(this.denyRead)throw Error('read unavailable')
      return this.raw
    },
    setItem(key,text){
      assert.equal(key,reportKey)
      if(this.denyWrite)throw Error('write unavailable')
      this.raw=text
      this.writes++
    }}
}

test('a damaged list stays untouched and a valid v1 definition can be recovered only disabled',()=>{
  const basic=exampleReport(true)
  const manual={...exampleReport(),id:'handoff',exporter:{format:'rmx-evidence-v1',output:'html'}}
  const raw=JSON.stringify([
    {report:basic,enabled:true},
    {report:{...basic,id:'future',format:'rmx-report-v2'},enabled:true},
    {report:manual,enabled:'yes',localOnly:'omit'},
    {report:{...manual,id:'unsupported',exporter:{format:'rmx-evidence-v1',output:'script'}},enabled:true}
  ])
  const storage=reportStorage(raw),view=readReportSettings(storage)
  assert.equal(view.state,'damaged')
  assert.deepEqual(view.items,[])
  assert.deepEqual(view.readable,[{slot:1,report:basic},{slot:3,report:manual}])
  assert.deepEqual(view.skipped,[2,4])
  assert.equal(changeReportSettings(view,[],storage).error,'unavailable')
  assert.equal(storage.raw,raw)
  assert.equal(storage.writes,0)
  const recovered=changeReportSettings(view,'recover',storage)
  assert.equal(recovered.settings.state,'ready')
  assert.deepEqual(recovered.settings.items,[{report:basic,enabled:false},{report:manual,enabled:false}])
  assert.deepEqual(readReportSettings(storage),recovered.settings)
  assert.doesNotMatch(storage.raw,/future|unsupported|localOnly|script/)
  assert.equal(storage.writes,1)
})

test('an unavailable storage read never permits reset or a write to the old list',()=>{
  const saved=[{report:exampleReport(),enabled:true}]
  const storage=reportStorage(JSON.stringify(saved))
  storage.denyRead=true
  const locked=readReportSettings(storage)
  assert.equal(locked.state,'unavailable')
  storage.denyRead=false
  for(const action of ['reset','recover',[]])assert.ok(changeReportSettings(locked,action,storage).error)
  const view=readReportSettings(storage)
  assert.deepEqual(view.items,saved)
  for(const field of ['denyRead','denyWrite']){
    storage[field]=true
    assert.equal(changeReportSettings(view,[],storage).error,'storage')
    storage[field]=false
  }
  assert.equal(storage.writes,0)
  assert.deepEqual(readReportSettings(storage).items,saved)
})

test('a stale add, recovery or reset cannot replace a newer catalog',()=>{
  const storage=reportStorage()
  const first=readReportSettings(storage),second=readReportSettings(storage)
  const installed={report:exampleReport(),enabled:false}
  const saved=changeReportSettings(first,[installed],storage)
  const conflict=changeReportSettings(second,[{report:{...exampleReport(),id:'different'},enabled:true}],storage)
  assert.equal(conflict.error,'conflict')
  assert.deepEqual(conflict.settings,saved.settings)
  assert.equal(storage.writes,1)
  const damaged=reportStorage(JSON.stringify([installed,null]))
  const previous=readReportSettings(damaged)
  damaged.raw=storage.raw
  for(const action of ['reset','recover']){
    const result=changeReportSettings(previous,action,damaged)
    assert.equal(result.error,'conflict')
    assert.deepEqual(result.settings.items,[installed])
  }
  assert.equal(damaged.writes,0)
  assert.equal(changeReportSettings(saved.settings,'reset',storage).error,'unavailable')
})

test('empty, malformed and unsupported preferences require a separate explicit reset',()=>{
  for(const raw of ['',']','null','{}','[false]']){
    const storage=reportStorage(raw),view=readReportSettings(storage)
    assert.equal(view.state,'damaged')
    assert.equal(changeReportSettings(view,'recover',storage).error,'unavailable')
    assert.equal(storage.raw,raw)
    assert.deepEqual(changeReportSettings(view,'reset',storage).settings.items,[])
    assert.equal(storage.raw,'[]')
    assert.equal(storage.writes,1)
  }
})

test('duplicate definitions remain individually available and cannot be silently merged',()=>{
  const left=exampleReport(),right={...left,title:'Distinct report'}
  const raw=JSON.stringify([left,right].map(report=>({report,enabled:true})))
  const storage=reportStorage(raw),view=readReportSettings(storage)
  assert.deepEqual(view.readable.map(x=>x.report),[left,right])
  assert.equal(view.recovery,null)
  assert.equal(changeReportSettings(view,'recover',storage).error,'unavailable')
  assert.equal(storage.raw,raw)
  assert.equal(storage.writes,0)
})

test('an oversized list has bounded recovery pages and cannot be replaced with one page',()=>{
  const entries=Array.from({length:17},(_,i)=>({report:{...exampleReport(),id:'report-'+i},enabled:true}))
  entries[8]=null
  const storage=reportStorage(JSON.stringify(entries))
  const first=readReportSettings(storage),second=reportRecoveryPage(first,1),last=reportRecoveryPage(second,1)
  assert.equal(first.total,17)
  assert.deepEqual(first.readable.map(x=>x.slot),[1,2,3,4,5,6,7,8])
  assert.deepEqual(first.skipped,[])
  assert.deepEqual(second.readable.map(x=>x.slot),[10,11,12,13,14,15,16])
  assert.deepEqual(second.skipped,[9])
  assert.equal(last.readable[0].report.id,'report-16')
  assert.equal(reportRecoveryPage(last,1),last)
  assert.equal(reportRecoveryPage(first,-1),first)
  assert.deepEqual(reportRecoveryPage(last,-1),second)
  for(const page of [first,second,last])assert.equal(changeReportSettings(page,'recover',storage).error,'unavailable')
  assert.equal(storage.writes,0)
  assert.deepEqual(JSON.parse(storage.raw),entries)
})

test('catalog capacity and UTF-8 byte limits are separate failures and leave the last saved list intact',()=>{
  const sample=exampleReport(),storage=reportStorage()
  const list=Array.from({length:9},(_,i)=>({report:{...sample,id:'report-'+i},enabled:false}))
  const first=changeReportSettings(readReportSettings(storage),list.slice(0,8),storage)
  const saved=storage.raw
  assert.equal(changeReportSettings(first.settings,list,storage).error,'8')
  assert.equal(changeReportSettings(first.settings,[list[0],list[0]],storage).error,'id')
  const large=list.slice(0,5).map(({report})=>({enabled:false,report:{...report,
    metrics:Array.from({length:8},(_,i)=>({label:i+'ю'.repeat(75),group:'functions',operation:'count'}))}}))
  assert.ok(JSON.stringify(large).length<8192&&Buffer.byteLength(JSON.stringify(large))>8192)
  assert.equal(changeReportSettings(first.settings,large,storage).error,'8192 B')
  assert.equal(storage.raw,saved)
  assert.equal(storage.writes,1)
  const damaged=readReportSettings(reportStorage(JSON.stringify(large)))
  assert.equal(damaged.readable.length,large.length)
  assert.equal(damaged.recovery,null)
})

test('an enabled catalog at 8,191 UTF-8 bytes retains every field if false would exceed the limit',()=>{
  // No optional fields. Every label uses 61 three-byte characters.
  const list=Array.from({length:4},(_,i)=>({report:{
    format:'rmx-report-v1',id:'limit-'+i,title:'x'.repeat(i===0?62:60),
    metrics:Array.from({length:8},(_,j)=>({label:j+'例'.repeat(61),group:'functions',operation:'count'}))
  },enabled:true}))
  const raw=JSON.stringify(list),storage=reportStorage(raw),view=readReportSettings(storage)
  assert.equal(raw.length,4287)
  assert.equal(Buffer.byteLength(raw),8191)
  assert.deepEqual(view.items,list)
  const disabled=structuredClone(list)
  disabled[0].enabled=false
  assert.equal(Buffer.byteLength(JSON.stringify(disabled)),8192)
  assert.equal(changeReportSettings(view,disabled,storage).error,'8192 B')
  assert.equal(storage.writes,0)
  assert.equal(storage.raw,raw)
  for(const enabled of [undefined,0,null,'false']){
    const first=enabled===undefined?{report:list[0].report}:{...list[0],enabled}
    assert.throws(()=>reportCatalog([first]),TypeError)
  }
  for(const field of Object.keys(list[0].report)){
    const entry=structuredClone(list[0])
    delete entry.report[field]
    assert.throws(()=>reportCatalog([entry]),TypeError)
  }
  for(const field of Object.keys(list[0].report.metrics[0])){
    const entry=structuredClone(list[0])
    delete entry.report.metrics[0][field]
    assert.throws(()=>reportCatalog([entry]),TypeError)
  }
  const smaller=changeReportSettings(view,disabled.slice(0,3),storage)
  assert.equal(smaller.settings.items[0].enabled,false)
  assert.equal(storage.writes,1)
})
