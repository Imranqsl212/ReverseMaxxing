// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {prepareFiles,manifest,importDeep,queryURL,projectURL,siteAddress,codeIndex,locate,markedText,
  firstView,timeline,move,selections,noteDraft,verifyReport,focusIndex,recentViews,
  canonicalRva,catalogURL,catalogCoverage,previewDetails,loaderImport,routeNodes,validRangePage,symbolNames} from '../port/independent/web/deep-model.js'
import {questionDraft,questionInput,questionSave,validAnswer,questionText,
  callLookup,callURL,callRows,callPage} from '../port/independent/web/deep-questions.js'
import {supportsClasses,classRows,classPage,parentPosition,classFunction} from '../port/independent/web/deep-classes.js'
import {operationObservations} from '../port/independent/web/deep-inspector.js'

const id='a'.repeat(32),moduleA='1'.repeat(64),moduleB='2'.repeat(64)
const target={module:moduleA,rva:'0x1ff'}
const GiB=1024**3
const file=(name,size,path='')=>({name,size,webkitRelativePath:path})
const tagged=deepProblem=>({deepProblem})

test('Question snapshots follow completed work in the same phase, excluding unrelated UI updates',async()=>{
  const {questionProgress}=await import('../port/independent/web/deep-questions.js')
  const summary={phase:'bodies',revision:1,known:25,successful:8,partial:0,errors:0,
    skipped:0,links:5,unresolved:6,linked:false,grouped:false,updated:2,selection:null}
  const before=questionProgress(summary)
  assert.equal(questionProgress({...summary,updated:5,selection:target,early:{processed:4}}),before)
  for(const delta of [{known:26},{successful:16},{partial:1},{errors:1},{skipped:1},{links:8},
    {unresolved:5},{linked:true},{grouped:true}])assert.notEqual(questionProgress({...summary,...delta}),before)
  assert.equal(questionProgress({...summary}),before)
})

test('Saved questions identify one reviewed answer even when the query and status match',async()=>{
  const {questionStored,questionReceipt}=await import('../port/independent/web/deep-questions.js')
  const token='1'.repeat(64),other='2'.repeat(64)
  const session={id:moduleA,token,stale:false},data={token,status:'partial'}
  assert.equal(questionStored(session,{},data),true)
  assert.equal(questionStored({...session,stale:true},{},data),false)
  assert.equal(questionStored({...session,token:undefined},{},{status:'partial'}),false)
  assert.equal(questionStored(session,{},{...data,token:other}),false)
  assert.equal(questionStored(session,{id:moduleA,token:other},data),false)
  assert.equal(questionStored(session,{id:moduleA,token:other},{...data,token:other}),true)
  assert.equal(questionStored(session,{id:moduleB,token},data),false)
  const receipt={id:moduleA,token,status:'partial',stale:false}
  assert.equal(questionReceipt(session,data,receipt),true)
  for(const patch of [{id:moduleB},{token:other},{status:'unknown'},{stale:true},{token:undefined},{id:'x'}]){
    assert.equal(questionReceipt(session,data,{...receipt,...patch}),false)
  }
  const legacy={status:'partial'}
  assert.equal(questionReceipt(session,legacy,{...receipt,token:undefined}),false)
  assert.equal(questionStored(session,{id:moduleA,legacy},legacy),false)
})

test('A late question write cannot replace a different answer, clear a conflict or unlock another write',async()=>{
  const {questionWrites}=await import('../port/independent/web/deep-questions.js')
  const saves=questionWrites()
  const path=projectURL(id),other=projectURL('b'.repeat(32))
  const a={kind:'return',start:target,query:''},b={...a,start:{...target,module:moduleB}}
  const events=[]
  const remove=saves.watch(path,saved=>events.push(saved))
  const finishA=saves.begin(path,a),finishB=saves.begin(path,b)
  assert.equal(saves.begin(path,{...a}),null)
  assert.equal(saves.begin(path,{start:{rva:'0x01FF',module:moduleA},kind:'return',query:' '}),null)
  assert.equal(saves.current(path,{...a,parameter:0}).saving,undefined)
  saves.forget(path,a)
  assert.ok(saves.current(path,a).saving)
  assert.equal(saves.current(other,a).saving,undefined)
  const elsewhere=saves.begin(other,a)
  elsewhere({id:moduleB})
  const error={status:409}
  finishB({error})
  assert.equal(saves.current(path,b).error,error)
  assert.equal(saves.current(path,a).saving,true)
  finishA({id:moduleA})
  assert.equal(saves.current(path,b).error,error)
  assert.equal(saves.current(path,a).id,moduleA)
  saves.forget(path,b)
  assert.equal(saves.current(path,b).error,undefined)
  assert.equal(saves.current(path,a).id,moduleA)
  remove()
  const count=events.length
  assert.equal(events.filter(Boolean).length,1)
  const final=saves.begin(path,a)
  for(let i=0;i<60;i++)saves.begin(path,{...b,query:String(i)})({id:moduleB})
  assert.equal(saves.current(path,{...b,query:'0'}).id,undefined)
  assert.equal(saves.current(path,a).saving,true)
  finishA({error})
  assert.equal(saves.current(path,a).saving,true)
  final({id:moduleA})
  assert.equal(events.length,count)
})

test('Free space before import uses exact bytes and separates inspection from a working estimate',async()=>{
  const {selectionSpace}=await import('../port/independent/web/deep-model.js')
  const plan=prepareFiles([file('one',12000),file('zero',0)])
  const threshold=8*GiB+16*1024**2+8192
  const disk={free:String(threshold-1),reserve:8*GiB,probe:4096,overhead:16*1024**2,copies:3}
  const before=selectionSpace(plan,disk)
  assert.equal(before.shortfall,1n)
  assert.equal(before.estimate,48000n)
  assert.equal(before.extra,0n)
  assert.equal(selectionSpace(plan,{...disk,free:String(threshold)}).shortfall,0n)
  assert.equal(selectionSpace(prepareFiles([file('tiny',1)]),disk).shortfall,0n)
  const huge=prepareFiles([file('large',Number.MAX_SAFE_INTEGER)])
  assert.equal(selectionSpace(huge,disk).estimate,4n*9007199254740991n)
  assert.equal(selectionSpace(huge,{...disk,free:String(8*GiB+8192)}).extra,4n*9007199254740991n-8192n)
  for(const bad of [null,{}, {...disk,free:1},{...disk,free:'1e12'},{...disk,free:'1'.repeat(99)},
    {...disk,copies:-1},{...disk,reserve:1.5},{...disk,overhead:null},{...disk,probe:0}]){
    assert.equal(selectionSpace(plan,bad),null)
  }
})

test('Deep inventory preserves tree-relative identities and exact large sizes',()=>{
  const name='Музей 🍏.app'
  const a=file('core',4*GiB+1,name+'/Contents/A/core')
  const b=file('core',4*GiB+2,name+'/Contents/B/core')
  const plan=prepareFiles([a,b,file('zero',0,name+'/zero')])
  assert.equal(plan.name,name)
  assert.deepEqual(JSON.parse(manifest(plan,' '+name+' ',id)),{
    name,base:id,files:[{path:name+'/Contents/A/core',size:a.size},
      {path:name+'/Contents/B/core',size:b.size},{path:name+'/zero',size:0}]})
  assert.equal(plan.bytes,8*GiB+3)
  assert.throws(()=>manifest(plan,' ',null),tagged('name'))
  assert.throws(()=>manifest(plan,'x'.repeat(121)),tagged('name'))
  assert.throws(()=>manifest(plan,'valid','..'),tagged('identity'))
  assert.throws(()=>prepareFiles([a,a]),tagged('duplicate'))
  assert.throws(()=>prepareFiles([file('empty',0)]),tagged('empty'))
  assert.throws(()=>prepareFiles([file('x\u202ey',100)]),tagged('path'))
  for(const bad of ['','/private','..','a//b','../a','a/../b','a/./b','C:\\tmp\\a','a\nb','x'.repeat(2049)]){
    assert.throws(()=>prepareFiles([file(bad,1)]),tagged('path'))
  }
  for(const bad of [NaN,Infinity,0.1,-1,Number.MAX_SAFE_INTEGER]){
    assert.throws(()=>prepareFiles([file('x',bad),file('y',1)]),tagged('size'))
  }
  assert.throws(()=>prepareFiles({length:100001}),tagged('count'))
  assert.throws(()=>projectURL(id+'/other'),tagged('identity'))
  assert.equal(queryURL('/deep',{q:'../a b!',cursor:'h+1&',limit:60,status:'',empty:null}),
    '/deep?q=%2E%2E%2Fa+b%21&cursor=h%2B1%26&limit=60')
})

function fakeFile(path,size){
  return {...file(path,size),slice(from,to,type){
    assert.equal(type,'application/octet-stream')
    return {from,to,size:to-from}
  }}
}

test('Deep file transport probes once, skips inventory-only tails and streams beyond 128 MiB',async()=>{
  const files=[fakeFile('app',GiB/8+1),fakeFile('art',4*GiB+1),fakeFile('empty',0)]
  const chunk=4*1024*1024,plan=prepareFiles(files)
  let manifestCount=0,startCount=0,requests=0
  const offsets=[0,0],progress=[]
  const api=async(path,{body,method,headers})=>{
    assert.equal(method,'POST')
    if(path==='/deep'){
      manifestCount++
      assert.deepEqual(JSON.parse(body).files,plan.entries)
      return {id,chunk,bytes:plan.bytes,free:3*GiB}
    }
    if(path==='/deep/'+id+'/start'){
      assert.equal(body,'{}')
      assert.equal(offsets[0],files[0].size)
      assert.equal(offsets[1],4096)
      startCount++
      return {id,status:'queued'}
    }
    assert.equal(headers['Content-Type'],'application/octet-stream')
    const [,index,offset]=/\/chunks\/(\d+)\?offset=(\d+)$/.exec(path)
    assert.equal(Number(offset),offsets[index])
    assert.equal(body.from,Number(offset))
    assert.ok(body.size<=chunk)
    if(!body.from)assert.equal(body.size,4096)
    offsets[index]=body.to
    requests++
    return {offset:body.to,done:index==='1'||body.to===files[index].size}
  }
  const result=await importDeep({api,plan,title:'Sample',signal:new AbortController().signal,update:x=>progress.push(x)})
  assert.equal(result.received,files[0].size+4096)
  assert.equal(result.processed,plan.bytes)
  assert.equal(result.status.status,'queued')
  assert.equal(progress.at(-1).index,files.length)
  assert.equal(manifestCount,1)
  assert.equal(requests,34)
  assert.equal(startCount,1)
})

test('Stop waits for the current write and cancels only its own new project',async()=>{
  for(const mode of ['initial','create','write','bad-offset','truncated','start','unavailable']){
    const signal=new AbortController(),plan=prepareFiles([fakeFile('image',8000)]),paths=[]
    if(mode==='initial')signal.abort()
    const api=async(path,opts)=>{
      paths.push(path)
      if(path==='/deep'){
        if(mode==='create')signal.abort()
        return {id,bytes:8000,chunk:4096}
      }
      if(path.endsWith('/cancel')){
        assert.equal(opts.body,'{}')
        if(mode==='unavailable')throw Error('cancel unavailable')
        return {id,status:'cancelled'}
      }
      if(path.endsWith('/start')){
        signal.abort()
        return {id,status:'queued'}
      }
      if(['write','unavailable'].includes(mode))signal.abort()
      const end=opts.body.to
      return {offset:mode==='bad-offset'?0:end,done:mode!=='truncated'&&end===8000}
    }
    await assert.rejects(importDeep({api,plan,title:'test',signal:signal.signal,update:()=>{}}),e=>{
      assert.equal(e.deepProblem,['bad-offset','truncated'].includes(mode)?'receipt':'cancelled')
      if(mode!=='initial')assert.equal(e.project,id)
      if(mode==='unavailable')assert.equal(e.cancelError.message,'cancel unavailable')
      return true
    })
    if(mode==='initial')assert.deepEqual(paths,[])
    else assert.equal(paths.at(-1),'/deep/'+id+'/cancel')
    if(mode!=='start')assert.equal(paths.some(p=>p.endsWith('/start')),false)
  }
})

test('The page cursor, search, position and full function identity survive a cross-module visit',()=>{
  let trail=timeline(firstView(target))
  trail=move(trail,{change:{query:'round',cursor:'past-60000',module:moduleA}})
  const next={module:moduleB,rva:target.rva}
  trail=move(trail,{position:928,change:{selected:next,panel:'function'}})
  trail=move(trail,{change:{panel:'route',cursor:'',query:''}})
  trail=move(move(trail,{mode:'back'}),{mode:'back'})
  assert.deepEqual(trail.current.selected,target)
  assert.equal(trail.current.cursor,'past-60000')
  assert.equal(trail.current.query,'round')
  assert.equal(trail.current.position,928)
  assert.deepEqual(move(trail,{mode:'forward'}).current.selected,next)
  assert.deepEqual(move(trail,{change:{panel:'overview'}}).forward,[])
  for(let i=0;i<1000;i++)trail=move(trail,{change:{cursor:String(i)}})
  assert.equal(trail.back.length,50)
})

test('A late save cannot replace the last selection and a response from another module is refused',async()=>{
  const order=[]
  let release
  const choose=selections(async(path,{body})=>{
    assert.equal(path,'/deep/'+id+'/select')
    const row=JSON.parse(body)
    order.push(row)
    if(order.length===1)await new Promise(resolve=>{release=resolve})
    return {function:row.rva==='0xf'?target:row}
  })
  const first=choose(id,target)
  await Promise.resolve()
  const skipped=choose(id,{...target,rva:'0x7'})
  const next={...target,module:moduleB}
  const last=choose(id,next)
  release()
  assert.deepEqual((await first).function,target)
  assert.equal(await skipped,null)
  assert.deepEqual((await last).function,next)
  assert.deepEqual(order,[target,next])
  await assert.rejects(choose(id,{...next,rva:'0xf'}),tagged('identity'))
  await assert.rejects(choose(id,{module:'other',rva:'0xa'}),tagged('identity'))
  assert.deepEqual((await choose(id,target)).function,target)
})

test('A → B → A keeps the newest queued position in each project even if a previous write is slow',async()=>{
  const other='b'.repeat(32),locations=new Map(),events=[]
  let finish
  const choose=selections(async(path,{body})=>{
    const [, ,pid,method]=path.split('/')
    const point=JSON.parse(body)
    events.push([pid,method])
    if(events.length===1)await new Promise(resolve=>{finish=resolve})
    if(method==='activate')return {active:pid}
    locations.set(pid,point)
    return point.rva===null?{selection:point}:{function:point}
  })
  const first=choose(id,target)
  await Promise.resolve()
  const skipped=choose(other,target)
  const newer={module:moduleB,rva:'0x7'}
  const inB=choose(other,newer)
  const inA=choose(id,{module:moduleA,rva:null})
  const back=choose(id,null)
  finish()
  await first
  assert.equal(await skipped,null)
  assert.deepEqual(await inB,{function:newer})
  assert.deepEqual(await inA,{selection:{module:moduleA,rva:null}})
  assert.deepEqual(await back,{active:id})
  assert.deepEqual(locations.get(other),newer)
  assert.deepEqual(locations.get(id),{module:moduleA,rva:null})
  assert.deepEqual(events,[[id,'select'],[other,'select'],[id,'select'],[id,'activate']])
})

test('Invalid navigation cannot displace a valid selection and every receipt identifies the chosen project or module',async()=>{
  const choose=selections(async(path,{body})=>{
    if(path.endsWith('/activate'))return {active:'c'.repeat(32)}
    const row=JSON.parse(body)
    return row.rva===null?{selection:{module:moduleB,rva:null}}:
      {function:{...row,rva:canonicalRva(row.rva)}}
  })
  const valid=choose(id,{module:moduleA,rva:'0x01FF'})
  const rejected=assert.rejects(choose(id,{module:'bad',rva:null}),tagged('identity'))
  await rejected
  assert.deepEqual(await valid,{function:target})
  await assert.rejects(choose(id,{module:moduleA,rva:null}),tagged('identity'))
  await assert.rejects(choose(id),tagged('identity'))
  assert.deepEqual((await choose(id,target)).function,target)
})

test('Pseudocode maps in both directions across several instructions and overlapping UTF-16 spans',()=>{
  const instructions=[{address:'0x20000000000001'},{address:'0x20000000000002'}]
  const text='🍃 = width + 1;'
  const body={pseudocode:text+'\nreturn width;',instructions,line_map:[
    {line:1,column:6,end_column:11,text:'width',address:'0x0020000000000001'},
    {line:1,column:8,end_column:15,text:'dth + 1',address:'0x20000000000002'},
    {line:2,column:8,end_column:13,text:'width',address:'0x20000000000002'},
    {line:3,column:9,end_column:12,address:'0x2'},
    {line:2,column:8,end_column:13,text:'width',address:null}
  ]}
  const before=structuredClone(body),model=codeIndex(body)
  assert.equal(model.unmapped,1)
  const fromLine=locate(model,'source',0)
  assert.deepEqual([...fromLine.instructions],[0,1])
  const pieces=markedText(text,fromLine.lines.get(0))
  assert.equal(pieces.map(x=>x.text).join(''),text)
  assert.equal(pieces.filter(x=>x.marked).map(x=>x.text).join(''),'width + 1')
  const fromSite=locate(model,'address','0x20000000000002')
  assert.deepEqual([...fromSite.lines.keys()],[0,1])
  assert.deepEqual([...locate(model,'listing',0).lines.keys()],[0])
  assert.equal(locate(model,'address','0x20000000000003').instructions.size,0)
  assert.equal(siteAddress({address:'0x20000000000001',rva:'0x1'},'0x2'),'0x20000000000002')
  assert.equal(siteAddress({address:'0xff',rva:'-0x1'},'-0x2'),'0xfe')
  assert.equal(siteAddress({address:'0xffffffffffffffff',rva:'0x0'},'0x1'),null)
  assert.equal(siteAddress({address:'0x0',rva:'0x3'},'0x1'),null)
  assert.equal(siteAddress({address:'0x1',rva:'0x1'},3),null)
  assert.deepEqual(body,before)
})

test('A delayed note acknowledgement keeps the newer edit dirty until it has its own revision',async()=>{
  let release
  const writes=[]
  const note=noteDraft({revision:2},async draft=>{
    writes.push(draft)
    if(writes.length===1)await new Promise(resolve=>{release=resolve})
    return {...draft,revision:draft.revision+1}
  })
  note.change({text:'A'})
  const first=note.write()
  note.change({text:'B',group:'print'})
  release()
  await first
  assert.equal(note.get().status,'pending')
  assert.equal(note.get().text,'B')
  await note.write()
  assert.equal(note.get().status,'saved')
  assert.deepEqual(writes,[{text:'A',group:'',revision:2},{text:'B',group:'print',revision:3}])
  note.receive({text:'stale',revision:3})
  assert.equal(note.get().text,'B')
})

test('A concurrent note revision is never overwritten without an explicit decision',async()=>{
  const initial={text:'initial',group:'',revision:2}
  const writes=[]
  const note=noteDraft(initial,async draft=>{
    writes.push(draft)
    if(writes.length===1)throw Object.assign(Error('collision'),{status:409})
    return {...draft,revision:draft.revision+1}
  })
  note.change({text:'local'})
  await note.write()
  assert.equal(note.get().status,'conflict')
  note.receive({text:'remote',group:'other',revision:3})
  await note.write()
  assert.equal(writes.length,1)
  assert.equal(note.get().text,'local')
  assert.equal(note.get().remote.text,'remote')
  await note.resolve(true)
  assert.equal(writes[1].revision,3)
  assert.equal(note.get().text,'local')
  assert.equal(note.get().status,'saved')
  note.change({text:'unsaved'})
  note.receive({text:'edited elsewhere',revision:5})
  note.resolve(false)
  assert.equal(writes.length,2)
  assert.equal(note.get().text,'edited elsewhere')
  assert.equal(note.get().status,'saved')
})

test('Stale tokens and duplicate listing addresses do not become evidence',()=>{
  const body={pseudocode:'return w;',instructions:[{address:'0x1'},{address:'0x2'},{address:'0x02'}],
    line_map:[
      {line:1,column:8,end_column:9,text:'stale',address:'0x1'},
      {line:1,column:8,end_column:9,text:'w',address:'0x2'}
    ]}
  const index=codeIndex(body)
  assert.equal(index.unmapped,2)
  assert.equal(locate(index,'source',0).instructions.size,0)
  assert.equal(locate(index,'address','0x2').instructions.size,0)
})

test('Back captures a first-page snapshot without forcing another read on every click',()=>{
  const initial=timeline({...firstView(),status:'pending',start:60001})
  const visited=move(initial,{change:{selected:target,panel:'function'},snapshot:'first-at-60001',position:380})
  assert.equal(visited.current.cursor,'')
  assert.equal(visited.current.start,60001)
  const prior=move(visited,{mode:'back',snapshot:'later'})
  assert.equal(prior.current.cursor,'first-at-60001')
  assert.equal(prior.current.status,'pending')
  assert.equal(prior.current.position,380)
  assert.equal(move(prior,{mode:'forward'}).current.cursor,'later')
})

test('An acknowledged no-op group edit does not alter the note text',async()=>{
  const original={text:'  original  ',group:'Color',revision:3}
  const note=noteDraft(original,async draft=>{
    assert.deepEqual(draft,original)
    return original
  })
  note.change({group:'  Color  '})
  await note.write()
  assert.equal(note.get().status,'saved')
  assert.equal(note.get().text,original.text)
  assert.equal(note.get().revision,3)
})

test('Manifest verification preserves raw JSON bytes and never submits over-limit reports',async()=>{
  const text='{"end":18446744073709551615,"module":"test"}',file=new Blob([text])
  const signal=new AbortController().signal
  let calls=0
  const api=async (url,request)=>{
    calls++
    assert.equal(url,'/deep/'+id+'/verify')
    assert.equal(request.body,file)
    assert.equal(request.headers['Content-Type'],'application/json')
    assert.equal(await request.body.text(),text)
    assert.equal(request.signal,signal)
    return {matches:false,profile_matches:true,matched:1,modules:2,missing:[moduleB],extra:[],changed:[],unavailable:[]}
  }
  const result=await verifyReport(api,id,file,signal)
  assert.equal(result.matches,false)
  for(const size of [0,16*1024*1024+1])await assert.rejects(verifyReport(api,id,{size}),tagged('report'))
  assert.equal(calls,1)
  await assert.rejects(verifyReport(async()=>({matches:true}),id,file),tagged('receipt'))
})

test('Keyboard navigation stays on the visible page and leaves other keys to the host',()=>{
  assert.equal(focusIndex('ArrowUp',0,60),0)
  assert.equal(focusIndex('ArrowDown',59,60),59)
  assert.equal(focusIndex('Home',4,60),0)
  assert.equal(focusIndex('End',0,60),59)
  assert.equal(focusIndex('PageUp',5,60),0)
  assert.equal(focusIndex('PageDown',63,345,100),163)
  assert.equal(focusIndex('Tab',4,60),null)
  assert.equal(focusIndex('constructor',4,60),null)
  assert.equal(focusIndex('End',60,60),null)
  assert.equal(focusIndex('Home',0,0),null)
})

test('Inherited notes require local review even if the original words stay unchanged',async()=>{
  const initial={text:'Local export.',group:'Print',revision:4}
  const writes=[]
  const note=noteDraft({...initial,inherited:true},async draft=>{
    writes.push(draft)
    return {...draft,revision:5,inherited:false}
  })
  assert.equal(note.get().inherited,true)
  await note.write()
  assert.equal(writes.length,0)
  await note.acknowledge()
  assert.deepEqual(writes,[initial])
  assert.equal(note.get().inherited,false)
  assert.equal(note.get().revision,5)
  assert.equal(note.get().status,'saved')
  await note.acknowledge()
  assert.equal(writes.length,1)
})

test('A mismatched note receipt preserves the local edit and its original revision',async()=>{
  const initial={text:'Local export.',group:'Print',revision:4}
  for(const invalid of [{text:'Other',revision:7},{revision:4},{revision:5,inherited:true}]){
    const note=noteDraft(initial,async draft=>({...draft,...invalid}))
    note.change({text:'Fresh review.'})
    await note.write()
    assert.equal(note.get().status,'failed')
    assert.equal(note.get().revision,4)
    assert.equal(note.get().text,'Fresh review.')
    assert.equal(note.get().error.deepProblem,'receipt')
  }
})

test('Only the least recently viewed project loses navigation history on overflow',()=>{
  const cache=recentViews(2)
  const first=timeline(firstView(target))
  cache.set('1',first)
  cache.set('2',timeline(firstView()))
  assert.equal(cache.get('1'),first)
  cache.set('3',timeline(firstView()))
  assert.equal(cache.get('2'),undefined)
  assert.equal(cache.get('1'),first)
  assert.ok(cache.get('3'))
})

test('Catalog seeks by exact one-based row and keeps cursor snapshots separate',()=>{
  const path=projectURL(id)
  const seek=catalogURL(path,moduleA,'starts',{start:60001})
  assert.equal(seek,path+'/catalog?module='+moduleA+'&kind=starts&limit=60&start=60001')
  assert.equal(catalogURL(path,moduleA,'starts',{start:60061,cursor:'x+y.Z'}),
    path+'/catalog?module='+moduleA+'&kind=starts&cursor=x%2By%2EZ&limit=60')
  assert.throws(()=>catalogURL(path,id,'starts'),tagged('identity'))
  assert.throws(()=>catalogURL(path,moduleA,'anything'),tagged('identity'))
  const page={metadata:{status:'queued',counts:{starts:90000},indexed:{starts:74231},partial:true},total:70403}
  assert.deepEqual(catalogCoverage(page,'starts'),{
    parsed:90000,indexed:74231,visible:70403,queued:true,partial:true,more:true
  })
  assert.equal(catalogCoverage({...page,total:74231},'starts').more,false)
})

test('A candidate preview stays partial and bound to the exact loader address',()=>{
  const candidate={status:'candidate',rva:'0x1000',address:'0x100001000'}
  const data={candidate,module:moduleA,rva:candidate.rva,address:candidate.address,
    status:'preview',partial:true,limits:['Only the available extent was decoded.'],
    instructions:[{address:'0x100001004',rva:'0x1004',mnemonic:'ret',text:'ret',bytes:'c3'}],
    edges:[{kind:'direct',source:'0x1000',site:'0x1004',target:'0x2000'}]}
  const before=structuredClone(data)
  assert.equal(previewDetails(moduleA,candidate,data),data)
  assert.deepEqual(data,before)
  const check=(patch,reason='receipt')=>assert.throws(()=>previewDetails(moduleA,candidate,{...data,...patch}),tagged(reason))
  check({module:moduleB},'identity')
  check({rva:'0x1004'},'identity')
  check({candidate:{...candidate,address:'0x200001000'}},'identity')
  check({status:'ok',partial:false})
  check({status:'unavailable'})
  check({partial:false})
  check({instructions:[{...data.instructions[0],rva:'0x2004'}]})
  check({edges:[{...data.edges[0],kind:'computed'}]})
  const absent={...data,status:'unavailable',instructions:[],edges:[],reason:'Unsupported processor.'}
  assert.equal(previewDetails(moduleA,candidate,absent).status,'unavailable')
})

test('Unmatched starts compare committed loader rows with engine starts only',()=>{
  const path=projectURL(id)
  assert.equal(catalogURL(path,moduleA,'missing',{start:2049}),
    path+'/missing?module='+moduleA+'&limit=60&start=2049')
  const image={metadata:{counts:{starts:60005},indexed:{starts:32000},missing:8617,
    engine_known:37506,engine_stage:'index',partial:true,status:'queued'},total:8617}
  assert.deepEqual(catalogCoverage(image,'missing'),{
    parsed:32000,indexed:8617,visible:8617,queued:true,partial:true,more:false
  })
})

test('An entire ELF unwind range can be decoded while the preview stays partial',()=>{
  const candidate={status:'candidate',rva:'0x20000000000000',address:'0x20000000000000'}
  const data={candidate,module:moduleA,rva:candidate.rva,address:candidate.address,
    status:'preview',unwind:true,partial:true,limits:[],engine:{known:false,stage:'index'},
    instructions:[{...candidate,mnemonic:'ret',text:'ret',bytes:'c3'}],edges:[],
    extent:{rva:candidate.rva,end:'0x20000000000001',size:1,origin:'ELF',complete:true},
    returns:[candidate.rva]}
  const load=value=>previewDetails(moduleA,candidate,value,true)
  assert.equal(load(data).partial,true)
  assert.throws(()=>load({...data,extent:{...data.extent,size:2}}),tagged('receipt'))
  assert.throws(()=>load({...data,returns:['0x20000000000001']}),tagged('receipt'))
  assert.throws(()=>load({...data,edges:[{kind:'direct',source:candidate.rva,site:'0x404',target:'0x100'}]}),tagged('receipt'))
  assert.throws(()=>previewDetails(moduleA,candidate,data),tagged('receipt'))
})

test('Verification distinguishes unreadable copies and changed digests, withholding inconsistent success',async()=>{
  const result={matches:false,profile_matches:true,matched:0,modules:2,
    missing:[],extra:[],unavailable:[moduleA],changed:[moduleB]}
  const check=patch=>verifyReport(async()=>({...result,...patch}),id,new Blob(['{}']))
  assert.deepEqual(await check({}),result)
  await assert.rejects(check({matches:true,matched:2}),tagged('receipt'))
  await assert.rejects(check({changed:['bad digest']}),tagged('receipt'))
  await assert.rejects(check({unavailable:undefined}),tagged('receipt'))
  const mixed=await check({matches:true,matched:2,profile_matches:false,changed:[],unavailable:[]})
  assert.equal(mixed.profile_matches,false)
})

test('Early counts distinguish an observed zero from unavailable calls',async()=>{
  const {earlyCount}=await import('../port/independent/web/deep-model.js')
  const data={sites:0,direct:0,starts:120,range_modules:0,import_modules:0,foreign_modules:4}
  assert.equal(earlyCount(data,'starts'),120)
  assert.equal(earlyCount(data,'direct'),null)
  assert.equal(earlyCount(data,'sites'),null)
  const partial={...data,range_modules:1}
  assert.equal(earlyCount(partial,'direct'),0)
  assert.equal(earlyCount(partial,'sites'),null)
  assert.equal(earlyCount({...partial,import_modules:1},'sites'),0)
  assert.equal(earlyCount({sites:55},'sites'),55)
})

test('Report progress compares exact counts only for the same images and analysis profile',async()=>{
  const {reportProgress}=await import('../port/independent/web/deep-model.js')
  const data={matches:true,profile_matches:true,progress:{
    links:['9007199254740993','9007199254740992'],starts:['0','0'],successful:['2','4'],
    notes:['10','11'],sites:['-1','10'],errors:[1,2],known:['1'],partial:['01','2'],
    remaining:['1','1','2'],limited:['2','99999999999999999999999999']}}
  for(const edit of [{matches:false},{profile_matches:false},{progress:undefined}])
    assert.deepEqual(reportProgress({...data,...edit}),[])
  const rows=reportProgress(data)
  assert.deepEqual(rows.map(x=>x.key).sort(),['links','starts','successful'])
  assert.deepEqual(rows.find(x=>x.key==='links'),{
    key:'links',recorded:9007199254740993n,local:9007199254740992n,changed:true})
  assert.equal(rows.find(x=>x.key==='starts').changed,false)
})

test('Restored text stays in a manual draft through edits and saves as a new revision only on request',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const current={text:'Now',group:'Color',revision:10}
  const archived={text:'Then',group:'Image',revision:8}
  const writes=[]
  const note=noteDraft(current,async draft=>{
    writes.push(draft)
    return {...draft,revision:draft.revision+1}
  })
  assert.equal(note.restore(current),false)
  assert.ok(note.restore(archived))
  assert.equal(note.get().restoredFrom,8)
  assert.equal(note.get().revision,10)
  assert.equal(note.get().status,'restored')
  note.change({text:'Reviewed'})
  t.mock.timers.tick(2000)
  assert.equal(writes.length,0)
  assert.equal(note.get().status,'restored')
  note.discard()
  assert.equal(note.get().text,current.text)
  assert.equal(note.get().status,'saved')
  note.change({text:'Local change'})
  assert.equal(note.restore(archived),false)
  note.change({text:current.text})
  assert.ok(note.restore(archived))
  await note.write()
  assert.deepEqual(writes,[{text:'Then',group:'Image',revision:10}])
  assert.equal(note.get().revision,11)
  assert.equal(note.get().manual,false)
  assert.equal(note.get().restoredFrom,null)
})

test('A newer local edit wins only by explicit choice while reviewing an archived revision',async()=>{
  const current={text:'Now',revision:8},archived={text:'Then',group:'Image',revision:1}
  const note=noteDraft(current,async()=>{throw Error('Should not save')})
  note.restore(archived)
  note.receive({text:'Newer edit',revision:9})
  assert.equal(note.get().status,'conflict')
  assert.equal(note.get().text,'Then')
  note.discard()
  assert.equal(note.get().status,'conflict')
  note.resolve(false)
  assert.equal(note.get().text,'Newer edit')
  assert.equal(note.get().revision,9)
  assert.equal(note.get().manual,false)
})

test('Exact loader seeks preserve 64-bit offsets without mixing row and cursor forms',()=>{
  const path=projectURL(id)
  assert.equal(canonicalRva(' 0x000000Af '),'0xaf')
  assert.equal(canonicalRva('-0xA'),'-0xa')
  assert.equal(canonicalRva('0xffffffffffffffff'),'0xffffffffffffffff')
  for(const invalid of ['0x2ffffffffffabcdef','0x-9','32',32,'','../x','+0x01']){
    assert.equal(canonicalRva(invalid),'')
  }
  const first=catalogURL(path,moduleA,'starts',{rva:'-0x000123'})
  assert.equal(first,path+'/catalog?module='+moduleA+'&kind=starts&limit=60&rva=-0x123')
  assert.throws(()=>catalogURL(path,moduleA,'missing',{rva:'0x11'}),tagged('identity'))
  assert.throws(()=>catalogURL(path,moduleA,'starts',{rva:'0x11',cursor:'x'}),tagged('identity'))
})

test('The path overview has one node per stop and preserves gaps and module identity',()=>{
  const via={module:moduleA,rva:'0x204'},goal={module:moduleB,rva:'0x204'}
  const linked={status:'linked',start:target,goal,steps:[
    {source:target,target:via,status:'linked',kind:'direct'},
    {source:via,target:goal,status:'linked',kind:'import'}
  ]}
  assert.deepEqual(routeNodes(linked,target,goal),[
    {row:target,action:'origin'},{row:via,action:'point',kind:'direct'},{row:goal,action:'goal',kind:'import'}
  ])
  const unknown={status:'unknown',start:target,goal,steps:[]}
  assert.equal(routeNodes(unknown,target,goal)[1].kind,'gap')
  assert.throws(()=>routeNodes({...unknown,status:'linked'},target,goal),tagged('receipt'))
  assert.throws(()=>routeNodes(linked,target,via),tagged('identity'))
  const ambiguous={...linked.steps[1],status:'possible'}
  assert.throws(()=>routeNodes({...linked,steps:[linked.steps[0],ambiguous]},target,goal),tagged('receipt'))
  assert.equal(routeNodes({...linked,goal:null},target,null).length,3)
})

test('Local questions carry only requested identities and validated numeric choices',()=>{
  const goal={module:moduleB,rva:target.rva}
  const start={...target,name:'export_image',note:'private note',local_path:'test-only'}
  const form=questionDraft({kind:'path',query:'   экспорт  ',start,goal,offset:200,parameter:7})
  assert.deepEqual(questionInput(form),{request:{kind:'path',query:'экспорт',start:target,goal}})
  assert.equal(questionInput(questionDraft({query:' '})).problem,'query')
  assert.equal(questionInput(questionDraft({query:'a'.repeat(501)})).problem,'length')
  assert.equal(questionInput(questionDraft({query:'x',goal:{module:moduleB}})).problem,'identity')
  assert.equal(questionInput(questionDraft({start:target,kind:'free'})).problem,'identity')
  const query={kind:'field',start:target,query:'',offset:-2147483648,parameter:255}
  assert.deepEqual(questionInput(questionDraft(query)),{request:query})
  const field={...form,kind:'field',offset:'0x7fffffff',parameter:'1'}
  assert.deepEqual(questionInput(field),{request:{kind:'field',query:'экспорт',start:target,offset:2147483647,parameter:0}})
  for(const offset of ['0x80000000','-2147483649','1.5','1e5','0x','0x+1']){
    assert.equal(questionInput({...field,offset}).problem,'offset')
  }
  for(const parameter of ['0','-1','257','0x4','1.1']){
    assert.equal(questionInput({...field,parameter}).problem,'parameter')
  }
  assert.equal(questionInput({...field,offset:'-0x80000000'}).request.offset,-2147483648)
})

test('An unknown answer stays unknown; an established link needs both identities',()=>{
  const base={status:'unknown',claim:'No matching body.',scope:'Current project only.',
    anchors:[],alternatives:[],limits:['Missing provider'],steps:[],links:[]}
  assert.equal(validAnswer(base),true)
  const link={source:target,target:null,status:'unresolved'}
  assert.equal(validAnswer({...base,links:[link]}),true)
  assert.equal(validAnswer({...base,links:[{...link,status:'linked'}]}),false)
  assert.equal(validAnswer({...base,status:'verified'}),false)
  const site={ref:target,address:'0x20000000000001',role:'read'}
  assert.equal(validAnswer({...base,status:'partial',steps:[site]}),true)
  assert.equal(validAnswer({...base,steps:[{...site,address:17}]}),false)
  assert.equal(validAnswer({...base,steps:[{...site,ref:{rva:'0x3'}}]}),false)
  assert.equal(validAnswer({...base,alternatives:[null]}),false)
})

test('Preview range navigation checks direction, address basis and explicit partial scope',()=>{
  const source={rva:'0x120',address:'0x1000120'},target={rva:'0x8ff',address:'0x10008ff'}
  const edge={kind:'direct',source:source.rva,target:target.rva,site:'0x1ad',address:'0x10001ad'}
  const data={status:'indexed',partial:true,total:16,processed:16,edges:6,items:[edge],source:null}
  assert.equal(validRangePage(data,source,'out'),true)
  assert.equal(validRangePage(data,target,'in'),true)
  assert.equal(validRangePage(data,target,'out'),false)
  assert.equal(validRangePage(data,source,'in'),false)
  assert.equal(validRangePage({...data,source:{...target,partial:true}},source,'out'),false)
  assert.equal(validRangePage({...data,items:[{...edge,address:edge.site}]},source,'out'),false)
  assert.equal(validRangePage({...data,items:[{...edge,kind:'computed'}]},source,'out'),false)
  assert.equal(validRangePage({...data,partial:false},source,'out'),false)
})

test('An incoming call shortcut shows exactly the original instruction or reports a mismatch',()=>{
  const target={rva:'0x8ff',address:'0x10008ff'}
  const edge={kind:'direct',source:'0x120',target:target.rva,site:'0x1ad',address:'0x10001ad',
    text:'call 0x10008ff',bytes:'e8 4d 07 00 00',origin:'local decoder'}
  const anchor={...edge,incoming_cursor:'scope_0123-ABC'}
  const data={status:'indexed',partial:true,total:16,processed:16,edges:6,items:[edge],next:null}
  const check=reply=>validRangePage(reply,target,'in',anchor)
  assert.ok(check(data))
  assert.equal(check({...data,items:[]}),false)
  assert.equal(check({...data,items:[edge,edge]}),false)
  assert.equal(check({...data,next:'unexpected'}),false)
  assert.equal(validRangePage(data,target,'in',{...anchor,incoming_cursor:''}),false)
  assert.equal(validRangePage(data,{rva:edge.source,address:'0x1000120'},'out',anchor),false)
  for(const key of Object.keys(edge)){
    const other={...edge,[key]:key==='source'?'0x124':edge[key]+'0'}
    assert.equal(check({...data,items:[other]}),false,key)
  }
  // Older responses remain browsable but do not establish an exact match.
  assert.equal(validRangePage(data,target,'in',edge),false)
  assert.ok(validRangePage(data,target,'in'))
})

test('A range index without published calls cannot supply rows or a continuation',()=>{
  const from={rva:'0x120',address:'0x1000120'},to={rva:'0x8ff',address:'0x10008ff'}
  const edge={kind:'direct',source:from.rva,target:to.rva,site:'0x1ad',address:'0x10001ad',
    text:'call 0x10008ff',bytes:'e8 4d 07 00 00',origin:'local decoder',incoming_cursor:'one_link'}
  const page={status:'indexed',partial:true,total:3,processed:3,edges:1,items:[edge],next:null}
  for(const status of ['unavailable','pending']){
    const empty={...page,status,items:[],processed:0,edges:0}
    assert.ok(validRangePage(empty,to,'in'))
    assert.ok(validRangePage(empty,from,'out'))
    assert.equal(validRangePage({...page,status},to,'in',edge),false)
    assert.equal(validRangePage({...page,status},from,'out'),false)
    assert.equal(validRangePage({...page,status},to,'in'),false)
    assert.equal(validRangePage({...empty,next:'stale'},to,'in'),false)
  }
  for(const status of ['running','partial']){
    const published={...page,status,processed:1}
    assert.ok(validRangePage(published,to,'in',edge))
    assert.ok(validRangePage(published,from,'out'))
  }
})

test('A stale response cannot confirm a call after refresh fails',async()=>{
  const {createRangeCalls}=await import('../port/independent/web/deep.js')
  const h=(type,props,...children)=>({type,props,children})
  const nodes=tree=>tree?.children?[tree,...tree.children.flatMap(nodes)]:[]
  const by=(tree,key)=>nodes(tree).find(n=>n.props?.['data-deep']===key)
  const React={createElement:h,Fragment:'fragment',useRef:()=>({}),useLayoutEffect:()=>{}}
  const edge={kind:'direct',source:'0x120',target:'0x8ff',site:'0x1ad',address:'0x10001ad',
    text:'call 0x10008ff',bytes:'e8 4d 07 00 00',origin:'local decoder'}
  const data={status:'indexed',partial:true,total:3,processed:3,edges:4,items:[edge],next:null}
  const anchor={...edge,incoming_cursor:'one_link'}
  let view={},reply,query
  const render=createRangeCalls(React,{
    useRead:url=>{query=new URL(url,'http://localhost/').searchParams;return reply},
    t:en=>en,tag:(key,attrs)=>({'data-deep':key,...attrs}),label:String,status:String,number:String,
    button:(name,onClick,attrs)=>h('button',{onClick,...attrs},name),Failure:'failure'
  })
  const show=candidate=>render({path:'/deep/'+id,module:moduleA,candidate,view,
    locate:(rva,site,provider,next)=>{assert.equal(rva,edge.target);view=next},change:v=>{view=v}})
  const target={rva:edge.target,address:'0x10008ff'}
  reply={data:{...data,items:[anchor]}}
  by(show({rva:edge.source,address:'0x1000120'}),'range-find').props.onClick()
  reply={data,refresh:()=>{reply={loading:true}}}
  const selected=show(target)
  assert.equal(query.get('cursor'),'one_link')
  assert.equal(query.get('direction'),'in')
  assert.ok(by(selected,'range-match'))
  assert.equal(by(selected,'range-next'),undefined)
  const refresh=reply.refresh
  for(const status of ['unavailable','pending']){
    reply={data:{...data,status},refresh}
    const bad=show(target)
    assert.equal(by(bad,'range-match'),undefined)
    assert.equal(by(bad,'range-call'),undefined)
    const failure=nodes(bad).find(n=>n.type==='failure')
    assert.equal(failure.props.error.deepProblem,'receipt')
    assert.equal(failure.props.retry,refresh)
    assert.ok(by(bad,'range-all'))
  }
  by(selected,'range-refresh').props.onClick()
  assert.equal(reply.loading,true)
  reply={data,error:Error('unavailable')}
  const failed=show(target)
  assert.equal(by(failed,'range-match'),undefined)
  assert.equal(by(failed,'range-call'),undefined)
  assert.equal(nodes(failed).find(n=>n.type==='failure').props.error,reply.error)
  by(failed,'range-all').props.onClick()
  reply={data}
  const normal=show(target)
  assert.equal(query.has('cursor'),false)
  assert.ok(by(normal,'range-call'))
  assert.equal(by(normal,'range-match'),undefined)
})

test('Readable C++ display names keep the indexed and raw spellings distinct',()=>{
  const row={name:'Image::scale',raw_name:'_ZN5Image5scaleEi',display_name:'Image::scale(int)'}
  const copy=structuredClone(row)
  const symbol=symbolNames(row)
  assert.equal(symbol.display,'Image::scale(int)')
  assert.deepEqual(symbol.originals,['Image::scale','_ZN5Image5scaleEi'])
  assert.ok(symbol.tooltip.includes(row.raw_name))
  assert.deepEqual(symbolNames({name:'render',raw_name:'render'}).originals,['render'])
  assert.equal(symbolNames({rva:'0x17',display_name:'   '}).display,'0x17')
  assert.deepEqual(row,copy)
})

test('A question never highlights an instruction from a different address basis',()=>{
  const ref={...target,address:'0x20000000000001ff'}
  const step={ref,rva:'0x201',address:'0x2000000000000201',role:'return'}
  const data={status:'observed',claim:'A return.',scope:'One function.',anchors:[ref],steps:[step],links:[],alternatives:[],limits:[]}
  assert.equal(validAnswer(data),true)
  assert.equal(validAnswer({...data,steps:[{...step,rva:'0x202'}]}),false)
  assert.equal(questionText('unknown-locale-key','Preserve this reason.'),'Preserve this reason.')
  assert.equal(questionText('constructor','Text.'),'Text.')
  assert.match(questionText('no_path','Fallback'),/не удалось/)
})

test('A reviewed question saves only the displayed evidence token and detects malformed snapshots',()=>{
  const request={kind:'return',query:'width',start:target}
  const answer={status:'unknown',claim:'Unavailable.',scope:'One function.',anchors:[],steps:[],links:[],alternatives:[],limits:[]}
  const reviewed={...answer,token:'3'.repeat(64)}
  assert.deepEqual(questionSave(request,reviewed),{...request,expected:reviewed.token})
  assert.deepEqual(questionSave(request,answer),request)
  assert.ok(!Object.hasOwn(request,'expected'))
  for(const token of ['',false,[reviewed.token],reviewed.token.slice(0,-1),'f'.repeat(65)]){
    assert.throws(()=>questionSave(request,{...answer,token}),tagged('receipt'))
  }
  assert.equal(questionInput(questionDraft({...request,query:'two\nlines'})).problem,'length')
})

test('A PLT import keeps the local thunk and the checked provider separate',()=>{
  const info={symbol:'paint_width',library:'paint.so',version:'COLOR_1',
    origin:'ELF',status:'linked',thunk:'0x1370',slot:'0x3400',
    target_mid:moduleB,target_rva:'0x1200'}
  const edge={site:'0x134e',kind:'direct',target:'0x1370',target_origin:'Ghidra',import:info}
  const untouched=structuredClone(edge)
  const link=loaderImport(edge)
  assert.equal(link.status,'linked')
  assert.equal(link.symbol,'paint_width')
  assert.equal(link.library,'paint.so')
  assert.equal(link.version,'COLOR_1')
  assert.equal(link.thunk,'0x1370')
  assert.equal(link.slot,'0x3400')
  assert.deepEqual(link.provider,{module:moduleB,rva:'0x1200'})
  assert.deepEqual(edge,untouched)
  const beforeIndex={...edge,kind:'import',target:null,target_origin:null}
  assert.deepEqual(loaderImport(beforeIndex),link)
  for(const status of ['possible','ambiguous','unresolved']){
    const alt=loaderImport({...edge,import:{...info,status}})
    assert.equal(alt.status,status)
    assert.equal(alt.provider,null,'An uncertain supplier cannot be opened as a verified destination')
  }
  for(const missing of ['version','library','target_mid','target_rva']){
    const alt=loaderImport({...edge,import:{...info,[missing]:null}})
    assert.notEqual(alt.status,'linked')
    assert.equal(alt.provider,null)
  }
  assert.equal(loaderImport({...edge,import:null}),null)
  assert.equal(loaderImport({...edge,target:'0x1360'}),null)
  assert.equal(loaderImport({...edge,kind:'indirect'}),null)
  assert.equal(loaderImport({...edge,import:{...info,slot:'unknown'}}),null)
  assert.equal(loaderImport({...edge,import:{...info,symbol:''}}),null)
  const supplier={mid:moduleB,rva:'0x1200',library:'paint.so',version:'COLOR_1',symbol:'paint_width',known_function:false}
  const record=(row,extra={})=>loaderImport({...edge,import:{...info,candidates:[row],...extra}})
  assert.deepEqual(record(supplier).provider,link.provider)
  assert.equal(record(supplier).indexed,false)
  assert.equal(record({...supplier,known_function:true}).indexed,true)
  for(const row of [{mid:moduleA},{symbol:'paint_height'},{version:'COLOR_2'},{library:'paint.dylib'},{rva:'0x1201'}]){
    assert.equal(record({...supplier,...row}).provider,null)
  }
  assert.equal(record(supplier,{truncated:true}).provider,null)
  assert.equal(record(supplier,{candidates:[supplier,supplier]}).provider,null)
})

test('Reviewing an archived note never turns autosave on when an edit passes through the current text',async t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const writes=[]
  const current={text:'Now',group:'Image',revision:10}
  const note=noteDraft(current,async draft=>{
    writes.push(draft)
    return {...draft,revision:draft.revision+1}
  })
  assert.ok(note.restore({...current,text:'Then',revision:8}))
  note.change({text:'Now'})
  note.change({text:'Next review'})
  t.mock.timers.tick(2000)
  assert.equal(writes.length,0)
  assert.equal(note.get().manual,true)
  assert.equal(note.get().status,'restored')
  await note.write()
  assert.deepEqual(writes,[{...current,text:'Next review'}])
  assert.equal(note.get().revision,11)
})

test('A newer note observed during a slow write survives an older acknowledgement',async()=>{
  for(const edited of [false,true]){
    let release
    const note=noteDraft({text:'Initial',group:'Image',revision:4},async draft=>{
      await new Promise(done=>{release=done})
      return {...draft,revision:5}
    })
    note.change({text:'Local'})
    const write=note.write()
    if(edited)note.change({text:'Second edit'})
    note.receive({text:'Latest',revision:6})
    note.receive({text:'Local',revision:5})
    release()
    await write
    if(edited){
      assert.equal(note.get().status,'conflict')
      assert.equal(note.get().text,'Second edit')
      assert.equal(note.get().remote.revision,6)
      note.resolve(false)
    }
    assert.equal(note.get().text,'Latest')
    assert.equal(note.get().revision,6)
    assert.equal(note.get().status,'saved')
  }
})

test('API search snapshots stay local, scoped and recoverable from navigation history',()=>{
  const path=projectURL(id),scope={id:moduleA,name:'Image.dylib'}
  const initial=callLookup('  width..β + size  ',scope)
  assert.equal(callURL(path,initial),path+'/api-calls?q=width%2E%2E%CE%B2+%2B+size&module='+moduleA+'&limit=24')
  assert.equal(callURL(path,callLookup('')),path+'/api-calls?limit=24')
  assert.equal(callURL(path,callLookup('𝓦'.repeat(257))),null)
  assert.equal(callURL(path,callLookup('left\tother')),null)
  assert.equal(callURL(path,callLookup('',{id:'bad'})),null)
  const page={start_cursor:'first+/=',next:'next+/='}
  const focused=callPage(initial,page,'focus','idA')
  assert.equal(focused.focus,'idA')
  assert.match(callURL(path,focused),/cursor=first%2B%2F%3D/)
  const next=callPage(focused,page,'next')
  assert.match(callURL(path,next),/cursor=next%2B%2F%3D/)
  assert.equal(next.focus,'')
  const back=callPage(next,{next:null},'previous')
  assert.equal(callURL(path,back),callURL(path,focused))
  assert.equal(back.focus,'idA')
  assert.equal(callPage(next,{next:null},'next'),next)
  const history=timeline({...firstView(),panel:'questions',question:{lookup:focused}})
  const follow=move(history,{change:{panel:'catalog',catalogSite:'0x2345'}})
  assert.equal(move(follow,{mode:'back'}).current.question.lookup.focus,'idA')
  assert.deepEqual(initial,callLookup('width..β + size',scope))
})

test('API call rows keep exact module, caller and site identities with uncertain exports disabled',()=>{
  const site={module:moduleA,module_name:'editor.so',source:'0x1340',site:'0x134e',
    address:'0x200000000000134e',text:'call 0x1370',bytes:'e8 1d 00 00 00',origin:'Static listing',
    import:{symbol:'paint_width',library:'paint.so',version:'COLOR_1',origin:'ELF',status:'linked',
      thunk:'0x1370',slot:'0x3498',target_mid:moduleB,target_rva:'0x12f0'},target_known:false}
  const page={items:[site],next:null,total:1,start:1,status:'indexed',partial:true,
    processed:2,modules:2,reason:'',limits:[]}
  const prior=structuredClone(page)
  const [row]=callRows(page)
  assert.equal(row.site,site.site)
  assert.equal(row.address,site.address)
  assert.deepEqual(row.info.provider,{module:moduleB,rva:'0x12f0'})
  assert.equal(row.info.indexed,false)
  assert.deepEqual(page,prior)
  const weak={...site,target_known:true,import:{...site.import,status:'possible',version:''}}
  const [possible]=callRows({...page,items:[weak]})
  assert.equal(possible.info.status,'possible')
  assert.equal(possible.info.provider,null)
  assert.equal(possible.info.indexed,false)
  assert.throws(()=>callRows(page,{id:moduleB}),tagged('identity'))
  assert.throws(()=>callRows({...page,items:[site,site],total:2}),tagged('receipt'))
  assert.throws(()=>callRows({...page,partial:false}),tagged('receipt'))
  for(const invalid of [{address:0x134e},{source:'unknown'},{site:'0x133f'},{import:null},{module:'x'}]){
    assert.throws(()=>callRows({...page,items:[{...site,...invalid}]}),tagged('receipt'))
  }
  assert.deepEqual(callRows({...page,items:[],status:'pending',total:0}),[])
})

test('RU project status preserves counts, exact draw call provenance and unknown diagnostics',async()=>{
  const {russianDiagnostic}=await import('../port/independent/web/deep.js')
  assert.equal(russianDiagnostic('Modules with unfinished or partial results: 1.'),'Модулей с неполным разбором — 1.')
  assert.equal(russianDiagnostic('Unsupported or damaged images: 2. Modules with unfinished or partial results: 7. Project relationships are still pending.'),
    'Неподдерживаемых или повреждённых образов — 2. Модулей с неполным разбором — 7. Связи проекта ещё не установлены.')
  assert.match(russianDiagnostic('Ghidra call instruction'),/вызова/)
  assert.match(russianDiagnostic('Direct call in this module.'),/Прямой вызов/)
  assert.match(russianDiagnostic('No compatible supplier declaration is available in this project.'),/поставщика/)
  for(const text of ['constructor','Unknown reason.', 'Prefix Modules with unfinished or partial results: 1.']){
    assert.equal(russianDiagnostic(text),text)
  }
})

test('Question forms display a symbol from the exact module and RVA without changing the request',async()=>{
  const {questionTarget}=await import('../port/independent/web/deep-questions.js')
  const input={module:moduleA,rva:'0x1340'}
  const anchors=[
    {...input,name:'same_offset',module:moduleB,module_name:'paint.so'},
    {...input,name:'same_module',rva:'0x1341',module_name:'editor.so'},
    {...input,name:'export_image',module_name:'editor.so'}
  ]
  const saved=structuredClone(anchors)
  assert.equal(questionTarget(input,anchors),'export_image · editor.so · RVA 0x1340')
  assert.ok(!questionTarget(input,anchors.slice(0,2)).includes('same_'))
  assert.ok(!questionTarget(input,[]).includes('undefined'))
  assert.deepEqual(anchors,saved)
  const {request}=questionInput(questionDraft({kind:'return',start:anchors[2]}))
  assert.deepEqual(request.start,input)
})

const mach={id:moduleA,sha256:moduleB,name:'Shapes',format:'Mach-O',architecture:'arm64'}
const baseClass={name:'Shape',qualified:'drawing::Shape',scopes:['drawing'],
  origin:'Itanium RTTI + LC_DYLD_CHAINED_FIXUPS',rtti:{kind:'class',rva:'0x4020',
    name_site:'0x4028',name_rva:'0x3000',encoded:'N7drawing5ShapeE',library:'libc++.1.dylib',
    metaclass:'__ZTVN10__cxxabiv117__class_type_infoE',addend:16,symbol:null,name_symbol:null},
  parent:null,ancestors:[],table:null,slots:[]}
const ancestor={qualified:baseClass.qualified,rva:baseClass.rtti.rva,site:'0x4068'}
const box={...baseClass,name:'Box',qualified:'drawing::Box',
  rtti:{...baseClass.rtti,kind:'single',rva:'0x4058',name_site:'0x4060',name_rva:'0x3010',
    metaclass:'__ZTVN10__cxxabiv120__si_class_type_infoE',encoded:'N7drawing3BoxE'},
  parent:ancestor,ancestors:[ancestor],
  table:{rva:'0x4038',address_point:'0x4048',type_site:'0x4040',symbol:null,status:'candidate',offset_to_top:0},
  slots:[{index:0,site:'0x4048',target:'0x3b24',symbol:null,owner:null,method:null,qualifiers:[],
    origin:'LC_DYLD_CHAINED_FIXUPS + LC_FUNCTION_STARTS'}]}
const classResult={module:moduleA,sha256:moduleB,profile:'mach-cxx/1/arm64-itanium-class-si',imagebase:'0x100000000',
  status:'partial',partial:true,counts:{classes:2,typeinfo:2,parents:1,named_tables:0,candidate_tables:1,
    slots:1,method_names:0,unsupported_typeinfo:0},reasons:['table-symbol-unavailable'],limits:['Static evidence.','Candidate.'],
  items:[box,baseClass],next:null}

test('C++ observations stay opt-in for a single identified arm64 Mach-O build',()=>{
  assert.ok(supportsClasses(mach))
  for(const patch of [{format:'ELF'},{architecture:'x86-64'},{id:'bad'},{sha256:null}]){
    assert.equal(supportsClasses({...mach,...patch}),false)
  }
  assert.deepEqual(classRows(classResult,mach),classResult.items)
  for(const patch of [{profile:'different'},{module:moduleB},{sha256:moduleA},{status:'complete'},{partial:false},
    {next:'unread'},{counts:{...classResult.counts,method_names:1}},{items:[]}]){
    assert.throws(()=>classRows({...classResult,...patch},mach))
  }
  const none={...classResult,status:'unavailable',items:[],counts:Object.fromEntries(
    Object.keys(classResult.counts).map(key=>[key,0]))}
  assert.deepEqual(classRows(none,mach),[])
})

test('C++ names and named table labels need matching metadata and an unambiguous owner',()=>{
  const symbol='__ZNK7drawing3Box5widthEi'
  const slot={...box.slots[0],symbol,method:'width',owner:'drawing::Box',qualifiers:['const']}
  const named={...box,slots:[slot],table:{...box.table,status:'named',symbol:'__ZTVN7drawing3BoxE'}}
  const receipt={...classResult,items:[named,baseClass],
    counts:{...classResult.counts,named_tables:1,candidate_tables:0,method_names:1}}
  assert.equal(classRows(receipt,mach)[0].slots[0].method,'width')
  for(const patch of [{table:{...named.table,symbol:null}},{parent:{...ancestor,rva:'0x4058'}},
    ...[{owner:'drawing::Other'},{symbol:null},{index:3},{target:'../bad'}].map(changes=>({slots:[{...slot,...changes}]}))]){
    assert.throws(()=>classRows({...receipt,items:[{...named,...patch},baseClass]},mach))
  }
  assert.equal(classPage(receipt.items,{query:'WIDTH'}).total,1)
  assert.equal(classPage(classResult.items,{query:'WIDTH'}).total,0)
  assert.equal(classPage(classResult.items,{query:'0x3b24'}).total,1)
})

test('C++ parent data stays distinct from code and jump history contains only selectors',()=>{
  const rows=Array.from({length:30},(_,i)=>({...baseClass,qualified:'Layer'+i,rtti:{rva:'0x'+(1024+i).toString(16)}}))
  rows.push(box,baseClass)
  assert.equal(parentPosition(rows,{...ancestor,rva:box.slots[0].target}),null)
  assert.equal(parentPosition(rows,{...ancestor,qualified:box.qualified}),null)
  const position=parentPosition(rows,ancestor)
  assert.ok(position.page>0)
  assert.equal(position.query,'')
  assert.equal(classPage(rows,position).active,baseClass)
  assert.ok(!JSON.stringify(position).includes('slots'))
  const detail={function:{module:moduleA,rva:box.slots[0].target,status:'pending'}}
  assert.deepEqual(classFunction(mach,box.slots[0],detail),{module:moduleA,rva:'0x3b24'})
  for(const wrong of [null,{function:{module:moduleB,rva:'0x3b24'}},{function:{module:moduleA,rva:ancestor.rva}}]){
    assert.equal(classFunction(mach,box.slots[0],wrong),null)
  }
})

const location=(operation,opcode,address)=>({operation,opcode,address,block:'1',lines:[7]})
const observed=(...items)=>({version:1,enabled:true,partial:false,reasons:[],items})

test('Operation evidence keeps masks, reads and returns scoped to recorded sites',()=>{
  const mask=location('a','INT_AND','0x1008'),load=location('b','LOAD','0x100c'),exit=location('c','RETURN','0x1010')
  const ops=new Map([mask,load,exit].map(op=>[op.operation,op]))
  const packet=observed(
    {kind:'input-mask',parameter:0,input_bits:32,retained_bits:8,sites:[mask]},
    {kind:'indexed-read',parameter:1,size_bytes:2,stride_bytes:2,sites:[{...load,mnemonic:'ldrsh'}]},
    {kind:'return-conversion',output_bits:32,retained_bits:8,sites:[mask],returns:[exit]})
  assert.deepEqual(operationObservations(packet,{ops}),packet)
  assert.equal(operationObservations(null,{ops}),null)
  assert.equal(operationObservations({...packet,enabled:false},{ops}),null)
  assert.equal(operationObservations(observed(),{ops}),null)
  for(const bad of [{address:'0x1009'},{opcode:'INT_ADD'}]){
    const other=new Map(ops).set(mask.operation,{...mask,...bad})
    const result=operationObservations(packet,{ops:other})
    assert.equal(result.partial,true)
    assert.deepEqual(result.items,[packet.items[1]])
  }
  const extension={...mask,opcode:'INT_SEXT'}
  const wide={kind:'return-conversion',input_bits:32,output_bits:64,sites:[extension],returns:[exit]}
  assert.deepEqual(operationObservations(observed(wide),{ops:new Map(ops).set('a',extension)}).items,[wide])
  assert.equal(operationObservations(observed({...wide,input_bits:0}),{ops}).items.length,0)
  assert.equal(operationObservations({...packet,version:9},{ops}).items.length,0)
})

test('An observed address crosses only the same linked direct call with the exact recorded target',()=>{
  const source={module:moduleA,rva:'0x120',address:'0x100120'}
  const target={module:moduleA,rva:'0x480',address:'0x100480'}
  const edge={source,target,site:'0x15c',status:'linked',kind:'direct'}
  const call=location('call','CALL','0x10015c')
  const item={kind:'forwarded-address',caller_parameter:0,callee_parameter:1,bits:64,call,target:target.address,
    sites:[{...location('load','LOAD','0x100488'),access:'read',offset:0,size_bytes:4},
      {...location('save','STORE','0x100490'),access:'write',offset:8,size_bytes:4}]}
  const packet=observed(item),context={edge,site:call.address,operation:call.operation}
  assert.deepEqual(operationObservations(packet,context),packet)
  for(const change of [{status:'possible'},{computed:true},{kind:'import'},{site:call.address},
    {target:{...target,module:moduleB}},{target:{...target,address:'0x100484'}},{target:{...target,rva:'0x489'}}]){
    assert.deepEqual(operationObservations(packet,{...context,edge:{...edge,...change}}).items,[])
  }
  assert.deepEqual(operationObservations(packet,{...context,operation:'other'}).items,[])
  assert.deepEqual(operationObservations(packet,{...context,site:'0x10015d'}).items,[])
  assert.deepEqual(operationObservations(packet,{ops:new Map()}).items,[])
})

test('Engine memory defaults to the compatible profile and sends an explicit JVM choice only on request',async()=>{
  const plan=prepareFiles([fakeFile('drawing',16)])
  const auto=manifest(plan,'Drawing',id)
  assert.equal(manifest(plan,'Drawing',id,'auto'),auto)
  assert.ok(!Object.hasOwn(JSON.parse(auto),'memory'))
  for(const memory of ['auto','compact','standard']){
    let creation
    const api=async(path,{body})=>{
      if(path==='/deep'){
        creation=JSON.parse(body)
        return {id,chunk:4096,bytes:plan.bytes}
      }
      return path.endsWith('/start')?{id,status:'queued'}:{offset:16,done:true}
    }
    await importDeep({api,plan,title:'Drawing',base:id,memory,signal:new AbortController().signal,update:()=>{}})
    assert.deepEqual(creation,{name:'Drawing',files:plan.entries,base:id,...(memory==='auto'?{}:{memory})})
  }
  for(const memory of ['','compact ',null,900,'advanced',{}]){
    assert.throws(()=>manifest(plan,'Drawing',id,memory),tagged('memory'))
  }
})

test('Shared bytes at the same RVA do not establish the identity of two builds',async()=>{
  const {comparisonProjects}=await import('../port/independent/web/deep-model.js')
  const other='b'.repeat(32),support='c'.repeat(32),path='/deep/'+id
  const pair={current:id,other,support:null}
  const check=(projects,extra)=>comparisonProjects({before:target,after:target,projects},{path,other,support:extra})
  assert.equal(check(pair),true)
  assert.equal(check(pair,''),true)
  assert.equal(check({...pair,support},support),true)
  for(const wrong of [null,undefined,{},[id,other],{current:id,other},
    {...pair,current:other,other:id},{...pair,other:support},{...pair,current:support},{...pair,support}]){
    assert.equal(check(wrong),false)
  }
  assert.equal(check(pair,support),false)
  assert.equal(check({...pair,support:id},id),false)
})

test('A call warning belongs to the same entry on a verified page and exposes a bounded review',async()=>{
  const {comparisonPage}=await import('../port/independent/web/deep-model.js')
  const path='/deep/'+id,other='b'.repeat(32)
  const before={module:moduleA,rva:'0x10',address:'0x1010',name:'draw'}
  const hint={scope:'single-call-thunk',site:'0x14',rva:'0x80',local_status:'stable'}
  const row={before,after:{...before},status:'review',provider_hint:hint}
  const page={items:[row],projects:{current:id,other,support:null},provider_check:{checked:1,flagged:1,limit:null}}
  const check=data=>comparisonPage(data,{path,other})
  assert.equal(check(page),true)
  assert.equal(check({items:[],projects:page.projects}),true)
  for(const edit of [p=>p.items[0].status='stable',p=>p.items[0].after.module=moduleB,
    p=>p.items[0].provider_hint.site='0x8',p=>p.items[0].provider_hint.scope='unknown',
    p=>p.provider_check.checked=2,p=>p.provider_check.limit='other',p=>p.provider_check.flagged=0,
    p=>p.projects.other=id,p=>delete p.provider_check,p=>delete p.items[0].provider_hint]){
    const item=structuredClone(page)
    edit(item)
    assert.equal(check(item),false)
  }
  assert.equal(check({...page,provider_check:{...page.provider_check,limit:'time'}}),true)
})

test('Build comparisons preserve uncertain diagnostics and refuse a stale counterpart',async()=>{
  const {comparisonText,matchingPair}=await import('../port/independent/web/deep.js')
  const before={module:moduleA,rva:'0x190'},after={module:moduleB,rva:'0x280'}
  assert.equal(matchingPair({before,after},before,after),true)
  assert.equal(matchingPair({before,after:null},before,null),true)
  for(const reply of [null,{before,after:null},{before,after:before},{before:after,after},
    {before,after:{...after,rva:'0x290'}},{before,after:{...after,module:moduleA}}]){
    assert.equal(matchingPair(reply,before,after),false)
  }
  assert.equal(matchingPair({before,after},before,null),false)
  assert.match(comparisonText('External bindings differ or the local review is incomplete.'),/внешних связей|Внешние связи/)
  assert.match(comparisonText('Only this function and its direct import bindings were checked.'),/только эта функция/)
  assert.match(comparisonText('The conversion, division or rounding evidence differs.'),/округлен/)
  assert.match(comparisonText('No unique candidate. A function may have moved, split or been inlined.'),/функци/i)
  for(const text of ['New reason (v2).','Bindings are still pending. Extra information.','__proto__','0x210938']){
    assert.equal(comparisonText(text),text)
  }
})

test('Catalog keyboard focus covers actionable rows and restores only matching entries',async()=>{
  const {catalogNavigation}=await import('../port/independent/web/deep-model.js')
  const rows=Array.from({length:60},(_,i)=>({name:'Shape'+i,status:'candidate',rva:'0x'+(60001+i).toString(16)}))
  const initial=catalogNavigation(rows,'starts','Mach-O')
  assert.equal(initial.targets.length,60)
  assert.equal(initial.current.index,0)
  const selection={...initial.targets[59],action:'check'}
  const moved=catalogNavigation(rows.slice(30),'missing','Mach-O',selection)
  assert.equal(moved.current.index,29)
  assert.equal(moved.missing,false)
  assert.equal(catalogNavigation(rows.slice(0,59),'starts','Mach-O',selection).missing,true)
  const sparse=[{symbol:'s1'},{library:'lib'},{symbol:'s2'}]
  assert.equal(catalogNavigation(sparse,'imports','Mach-O').targets.length,0)
  assert.deepEqual(catalogNavigation(sparse,'imports','ELF').targets.map(item=>item.index),[0,2])
  assert.equal(catalogNavigation(rows,'exports','ELF').targets.length,60)
  assert.equal(catalogNavigation(rows,'dependencies','ELF').targets.length,0)
})

test('Paging retains the original cursor, row and action without storing result rows',async()=>{
  const {adjacentPage}=await import('../port/independent/web/deep-model.js')
  const focus={key:'row',index:56,action:'check'}
  const page={start:60001,start_cursor:'first',next:'next',items:Array(60).fill({secret:'omit'})}
  const after=adjacentPage(page,{start:60001,focus},[],true,true)
  assert.deepEqual(after,{cursor:'next',start:60061,trail:[{cursor:'first',start:60001,focus}]})
  const back=adjacentPage({...page,start:60061},after,after.trail,false,true)
  assert.deepEqual(back,{cursor:'first',start:60001,focus,trail:[]})
  assert.deepEqual(adjacentPage(page,{start:60001},[],false,true),{cursor:'',start:59941,trail:[]})
  assert.equal(adjacentPage(page,{start:60001},[],false,false),null)
  assert.equal(adjacentPage({...page,next:null},{},[],true,true),null)
  assert.deepEqual(adjacentPage(page,{rva:'0xbeef'},[],true,true).trail,[{rva:'0xbeef'}])
})

test('API keyboard paging focuses a new page and restores the exact prior call site',()=>{
  const first=callLookup('width')
  const next=callPage(first,{start_cursor:'first',next:'second'},'next','a:0x10:0x18')
  assert.equal(next.focusFirst,true)
  const previous=callPage(next,{},'previous')
  assert.equal(previous.focus,'a:0x10:0x18')
  assert.equal(previous.focusFirst,false)
  assert.equal(callPage(next,{},'focus','b:0x20:0x28').focusFirst,false)
})

function drawingFrame(){
  const instructions=[
    ['0x1000','lea','48 8d 35 f9 10 00 00'],['0x1007','call','e8 f4 00 00 00'],
    ['0x100c','lea','4c 8d 05 ed 0f 00 00'],['0x1013','call','e8 f8 00 00 00'],
    ['0x1018','mov','48 89 e6'],['0x101b','call','e8 00 01 00 00'],
    ['0x1020','test','85 c0'],['0x1022','je','74 02'],['0x1024','nop','66 90'],
    ['0x1026','movss','f3 0f 10 0d d2 11 00 00'],['0x102e','cvtsi2ss','f3 0f 2a 04 24'],
    ['0x1033','mulss','f3 0f 59 c1'],['0x1037','cvttss2si','f3 0f 2c f0'],
    ['0x103b','call','e8 f0 00 00 00']
  ].map(([rva,mnemonic,bytes])=>({rva,address:rva,mnemonic,bytes,text:mnemonic}))
  const edges=[['0x1007','check_name'],['0x1013','register_tool'],['0x101b','read_box'],['0x103b','draw_box']]
    .map(([site,symbol],i)=>({site,source:'0x1000',kind:'import',target:null,import:{
      symbol,origin:'ELF',status:'possible',thunk:'0x11'+i+'0',slot:'0x30'+i+'0'}}))
  const ref=(index,kind,rva,register,edge,slot)=>({
    site:instructions[index].rva,address:instructions[index].address,bytes:instructions[index].bytes,
    origin:'Test',kind,rva,register,via:{site:edge.site,symbol:edge.import.symbol,slot}
  })
  const code=ref(2,'code-address','0x2000','r8',edges[1],5)
  const label={...ref(0,'checked-label','0x2100','rsi',edges[0],2),label:'draw'}
  const scale={kind:'scale-f32',factor:0.800000011920929,bits:'0x3f4ccccd',load:'0x1026',data_rva:'0x2200',
    input:'0x102e',multiply:'0x1033',truncate:'0x1037',register:'esi',stack_offset:0,
    via:{site:'0x103b',symbol:'draw_box',slot:2},
    earlier:{site:'0x101b',symbol:'read_box',slot:2,pointer:'0x1018',branches:['0x1022'],calls:[]}}
  const preview={module:moduleA,rva:'0x1000',address:'0x1000',imagebase:'0x0',
    status:'preview',partial:true,unwind:true,extent:{rva:'0x1000',end:'0x1040'},limits:[],
    digest:'3'.repeat(64),fingerprint:'4'.repeat(64),instructions,edges,references:[code],calculations:[scale]}
  return {preview,code,label,scale}
}

test('An exact label stays local to its own address and call in the checked frame',async()=>{
  const {referenceScope,referenceGroups,exactLabel}=await import('../port/independent/web/deep-references.js')
  const {preview,code,label}=drawingFrame()
  const args={path:projectURL(id),format:'ELF',architecture:'x86-64',preview}
  for(const bad of [{architecture:'arm64'},{format:'PE'},{preview:{...preview,unwind:false}},{path:'/unknown'}]){
    assert.equal(referenceScope({...args,...bad}),null)
  }
  assert.ok(referenceScope(args))
  assert.equal(exactLabel('я'.repeat(48)),96)
  assert.equal(exactLabel('🍊'.repeat(24)),96)
  for(const text of ['я'.repeat(49),'','\ud800','x\n','a\0b','\u200b',null])assert.equal(exactLabel(text),null)
  assert.equal(referenceGroups(preview).matches,0)
  const reply={...preview,references:[label,code]}
  const evidence=referenceGroups(preview,reply,'draw')
  assert.equal(evidence.matches,1)
  assert.equal(evidence.rejected,0)
  assert.equal(evidence.separate,true)
  assert.deepEqual(evidence.groups.map(group=>group.via.symbol),['check_name','register_tool'])
  assert.equal(evidence.groups[1].items[0].rva,'0x2000')
  assert.equal(evidence.groups[0].items[0].checked,true)
  assert.equal(referenceGroups(preview,reply,'DRAW').matches,0)
  assert.equal(referenceGroups(preview,reply).matches,0)
  for(const key of ['digest','fingerprint','module','address','rva','imagebase']){
    assert.throws(()=>referenceGroups(preview,{...reply,[key]:'other'},'draw'),tagged('identity'))
  }
})

test('A different instruction, symbol, slot or address cannot be followed as preview evidence',async()=>{
  const {referenceGroups}=await import('../port/independent/web/deep-references.js')
  const {preview,code}=drawingFrame()
  for(const change of [{site:'0x1000'},{bytes:'00'},{address:'0x100d'},{rva:'0x2001'},{register:'rdi'},
      {via:{...code.via,slot:1}},{via:{...code.via,symbol:'draw_box'}},{via:{...code.via,site:'0x103b'}}]){
    const checked=referenceGroups(preview,{...preview,references:[{...code,...change}]},'draw')
    assert.equal(checked.groups.length,0)
    assert.equal(checked.rejected,1)
  }
  const stale=structuredClone(preview)
  stale.instructions[0].bytes='00'
  assert.throws(()=>referenceGroups(preview,stale,'draw'),tagged('identity'))
  assert.equal(referenceGroups({...preview,references:[code,code]}).groups.length,0)
  assert.equal(referenceGroups({...preview,limits:['Additional address observations were omitted.']}).clipped,true)
})

test('A scalar argument calculation requires matching imports, operations and float32 bits',async()=>{
  const {calculations,checkedFactor}=await import('../port/independent/web/deep-calculations.js')
  const {preview,scale}=drawingFrame()
  assert.ok(checkedFactor(scale.bits,scale.factor))
  for(const value of [0.8,1,NaN,Infinity])assert.equal(checkedFactor(scale.bits,value),false)
  const result=calculations(preview)
  assert.equal(result.groups.length,1)
  assert.equal(result.rejected,0)
  assert.equal(result.groups[0].provider,'possible')
  assert.equal(result.groups[0].items[0].earlierStatus,'possible')
  for(const change of [{bits:'0x40000000'},{truncate:scale.multiply},{multiply:scale.input},{load:'0x0'},
      {via:{...scale.via,symbol:'other'}},{via:{...scale.via,slot:3}},{earlier:{...scale.earlier,symbol:'other'}},
      {earlier:{...scale.earlier,branches:[scale.multiply]}},{earlier:{...scale.earlier,calls:['0x1022']}}]){
    const record=calculations({...preview,calculations:[{...scale,...change}]})
    assert.equal(record.rejected,1)
    assert.equal(record.groups.length,0)
  }
  assert.equal(calculations({...preview,calculations:[scale,scale]}).groups.length,0)
  assert.equal(calculations({...preview,calculations:[{...scale,earlier:null}]}).groups.length,1)
  const mismatch={...scale,earlier:{...scale.earlier,slot:3}}
  assert.equal(calculations({...preview,calculations:[mismatch]}).groups[0].items[0].earlier,null)
  const other={...scale,via:{...scale.via,slot:3},register:'edx',bits:'0x3f000000',factor:0.5}
  const incompatible=calculations({...preview,calculations:[scale,other]})
  assert.equal(incompatible.rejected,2)
  assert.deepEqual(incompatible.groups,[])
})

test('A call path only inherits a calculation in its exact final segment and earlier addresses on the same trail',async()=>{
  const {pathCalculations}=await import('../port/independent/web/deep-calculations.js')
  const {preview}=drawingFrame(),owner=preview.rva
  Object.assign(preview,{fragmentable:true,origin:'Capstone 5.0.9'})
  const verified=[{owner,origin:preview.origin,fingerprint:preview.fingerprint}]
  const witnesses=[2,3].map(i=>{
    const {site,import:info}=preview.edges[i]
    const provider={symbol:info.symbol,module:moduleB,library:'drawing.so',version:'',rva:'0x812'}
    info.candidates=[{...provider,mid:moduleB}]
    return {owner,site,symbol:info.symbol,bytes:preview.instructions.find(r=>r.rva===site).bytes,
      target:info.thunk,binding:info.status,provider}
  })
  const path=[
    {owner,start:'0x1018',end:'0x101b',kind:'call',next:'0x1020'},
    {owner,start:'0x1020',end:'0x1022',kind:'if',next:'0x1026'},
    {owner,start:'0x1026',end:'0x103b',kind:'call',next:null}
  ]
  const data={project:id,module:moduleA,digest:preview.digest,verified,result:{status:'supported',path,witnesses}}
  const check=(d=data,p=preview)=>pathCalculations(d,owner,p)
  const [group]=check()
  assert.equal(group.items.length,1)
  assert.equal(group.items[0].earlier.site,'0x101b')
  for(const change of [p=>p.module=moduleB,p=>p.rva='0x1001',p=>p.digest='9'.repeat(64),
    p=>p.fingerprint='6'.repeat(64),p=>p.origin='Capstone old',p=>p.fragmentable=false,p=>p.unwind=false,
    p=>p.instructions.at(-1).bytes='e8 f1 00 00 00',p=>p.edges.at(-1).import.thunk='0x1131',
    p=>p.edges.at(-1).import.symbol='other',p=>p.edges.at(-1).import.candidates[0].mid=moduleA,
    p=>p.instructions.splice(10,1),p=>p.calculations[0].stack_offset=4,p=>p.calculations[0].data_rva='0x2201',
    p=>p.calculations[0].register='edi',p=>p.calculations[0].factor=0.75,p=>p.calculations.push(p.calculations[0])]){
    const p=structuredClone(preview)
    change(p)
    assert.throws(()=>check(data,p),e=>e.deepProblem==='identity',String(change))
  }
  const skipped=structuredClone(data)
  skipped.result.path.at(-1).start='0x102e'
  assert.throws(()=>check(skipped),e=>e.deepProblem==='identity')
  const different=structuredClone(data)
  different.result.path[1].kind='call'
  assert.throws(()=>check(different),e=>e.deepProblem==='identity')
  for(const change of [p=>p.calculations[0].earlier.slot=3,p=>p.calculations[0].earlier.branches=[],
    p=>p.instructions[4].bytes='48 89 e2',p=>p.calculations[0].earlier.pointer='0x1000']){
    const p=structuredClone(preview)
    change(p)
    assert.equal(check(data,p)[0].items[0].earlier,null)
  }
  const conflict=structuredClone(preview)
  conflict.calculations.push({...conflict.calculations[0],bits:'0x3f000000',factor:0.5,
    register:'edx',via:{site:'0x103b',slot:3,symbol:'draw_box'}})
  assert.throws(()=>check(data,conflict),e=>e.deepProblem==='identity')
  const offByOne=structuredClone(data)
  offByOne.result.path[1].next=offByOne.result.path[2].start='0x1025'
  assert.throws(()=>check(offByOne),e=>e.deepProblem==='identity')
  const alternate=structuredClone(data)
  alternate.result.path[1].next=alternate.result.path[2].start='0x1024'
  assert.equal(check(alternate)[0].items[0].earlier.site,'0x101b')
  const interior=structuredClone(preview)
  Object.assign(interior.instructions[8],{bytes:'eb 00',mnemonic:'jmp'})
  assert.throws(()=>check(alternate,interior),e=>e.deepProblem==='identity')
  const empty=structuredClone(preview)
  empty.calculations=[]
  assert.deepEqual(check(data,empty),[])
  assert.throws(()=>check({...data,result:{status:'unknown'}}),e=>e.deepProblem==='identity')
})

test('Local illustration rounds at two binary32 steps, truncates toward zero and handles int32 boundaries',async()=>{
  const {checkScale}=await import('../port/independent/web/deep-calculations.js')
  const {factor}=drawingFrame().scale
  assert.deepEqual(checkScale('10',factor),{input:10,converted:10,multiplied:8,result:8})
  assert.deepEqual(checkScale('11',factor),{input:11,converted:11,multiplied:8.800000190734863,result:8})
  assert.equal(checkScale('-11',factor).result,-8)
  assert.equal(checkScale('-1',factor).result,0)
  assert.equal(checkScale('16777217',factor).converted,16777216)
  assert.equal(checkScale('16777219',factor).converted,16777220)
  assert.equal(checkScale('2147483647',factor).result,1717986944)
  assert.equal(checkScale('-2147483648',1).result,-2147483648)
  for(const [input,multiplier] of [['2147483647',1],['-2147483648',-1],['2147483647',Math.fround(3e38)]]){
    const value=checkScale(input,multiplier)
    assert.equal(value.error,'range')
    assert.equal(value.result,undefined)
  }
  for(const input of ['2147483648','-2147483649','','-',' 10','1.5','1e9',null])assert.equal(checkScale(input,1).error,'input')
  for(const value of [0.8,Infinity,NaN])assert.equal(checkScale('10',value).error,'factor')
})

test('The scale experiment finds the entire int32 interval, including decreasing and constant results',async()=>{
  const {scaleSpan,checkScale}=await import('../port/independent/web/deep-calculations.js')
  const {factor}=drawingFrame().scale
  for(const [input,k,first,last] of [
    [10,factor,10,11],[11,-factor,10,11],[-10,factor,-11,-10],[0,-factor,-1,1],
    [12,factor,12,12],[0,2**-126,-2147483648,2147483647],
    [-2147483648,1,-2147483648,-2147483584],
    [2147483647,-1,2147483584,2147483647],
    [1,Math.fround(0.1),-9,9],[0,Math.fround(3e38),0,0]]){
    const span=scaleSpan(String(input),k)
    assert.deepEqual([span.first,span.last],[first,last])
    for(const n of [first,input,last])assert.equal(checkScale(String(n),k).result,span.result)
    for(const [n,neighbor] of [[first-1,span.before],[last+1,span.after]]){
      const other=checkScale(String(n),k)
      assert.deepEqual(neighbor,other.error==='input'?null:other)
      assert.notEqual(other.result,span.result)
    }
  }
  for(const [text,f] of [['x',factor],['1',Infinity],['2147483647',1],['-2147483648',-1]])
    assert.deepEqual(scaleSpan(text,f),checkScale(text,f))
})

function resultFixture(){
  const row={module:moduleA,rva:'0x140',address:'0x100140',status:'ok'}
  const one={module:moduleA,rva:'0x200',address:'0x100200',name:'pages'}
  const two={module:moduleA,rva:'0x280',address:'0x100280',name:'price'}
  const sum=location('sum','INT_ADD','0x100150')
  const end=location('end','RETURN','0x100152')
  const link=(source,target,input)=>({source,target,input,bits:32})
  const a={...location('a','CALL','0x100142'),site:'0x142',target:one,catalog_conflict:true,
    witnesses:[{...location('q','INT_DIV','0x100204'),divisor:'0xb'}],sites:[],
    returns:[{...location('r','RETURN','0x100208'),contributes:true}],path:[link('q','r',1)]}
  const b={...location('b','CALL','0x100148'),site:'0x148',target:two,catalog_conflict:false,
    witnesses:[],sites:[],returns:[{...location('r','RETURN','0x100288'),contributes:false}],path:[]}
  const calls=[a,b]
  const flow={version:1,partial:false,operations:[
    ...calls.map(call=>({id:call.operation,target:call.target.address,inputs:[{bits:64}]})),
    {id:'sum',inputs:[{source:'a',bits:32},{source:'b',bits:32}]},
    {id:'end',inputs:[{bits:64},{source:'sum',bits:32}]}]}
  const outgoing=calls.map(call=>({source:row,target:call.target,site:call.site,status:'linked',kind:'direct'}))
  const detail={function:row,body:{address:row.address,rva:row.rva,status:'ok',flow},outgoing}
  const ops=new Map([...calls,sum,end].map(op=>[op.operation,{...op,width:op===end?null:32}]))
  const item={kind:'call-result-arithmetic',module:moduleA,module_sha256:'7'.repeat(64),
    rva:row.rva,scope:'operation-use-only',output_bits:32,calls,sites:[sum],returns:[end],
    path:[link('a','sum',0),link('b','sum',1),link('sum','end',1)]}
  return {item,detail,ops}
}

test('A quotient on one linked result path does not label a different call or change declarations',()=>{
  const {item,detail,ops}=resultFixture(),packet=observed(item)
  const original=structuredClone(packet)
  const visible=operationObservations(packet,{ops,detail})
  assert.deepEqual(visible,original)
  assert.deepEqual(operationObservations({...packet,partial:true},{ops,detail}).items,[])
  assert.equal(visible.items[0].calls[1].witnesses.length,0)
  assert.equal(visible.items[0].calls[0].catalog_conflict,true)
  assert.equal(operationObservations({...packet,enabled:false},{ops,detail}),null)
  assert.deepEqual(packet,original)
  item.calls[0].witnesses[0].opcode='INT_REM'
  assert.deepEqual(operationObservations(packet,{ops,detail}),packet)
})

test('A result path is withheld for an incomplete, stale, conflicting or out-of-scope binding',()=>{
  for(const change of [
    ({item})=>{item.module=moduleB},
    ({item})=>{item.scope='source-type'},
    ({item})=>{item.output_bits=64},
    ({item})=>{item.calls[0].target={...item.calls[0].target,rva:'0x201'}},
    ({item})=>{item.calls[0].site='0x144'},
    ({item})=>{item.calls[0].witnesses[0].opcode='INT_SDIV'},
    ({item})=>{item.calls[0].witnesses[0].divisor='0x1'},
    ({item})=>{item.calls[0].path=[]},
    ({item})=>{item.calls[0].returns[0].contributes=false},
    ({item})=>{item.path[0].source='b'},
    ({item})=>{item.path[1].input=0},
    ({item})=>{item.path.pop()},
    ({detail})=>{detail.function.status='partial'},
    ({detail})=>{detail.body.module_sha256=moduleB},
    ({detail})=>{detail.body.flow.operations[0].target='0x100280'},
    ({detail})=>{detail.body.flow.operations[2].inputs[0].source='b'},
    ({detail})=>{detail.outgoing[0].status='possible'},
    ({detail})=>{detail.outgoing[0].computed=true},
    ({detail})=>{detail.outgoing[0].target={...detail.outgoing[0].target,module:moduleB}},
    ({detail})=>{detail.more_outgoing='next'},
    ({ops})=>{ops.delete('a')}
  ]){
    const selection=resultFixture()
    change(selection)
    const result=operationObservations(observed(selection.item),selection)
    assert.equal(result.items.length,0)
    assert.deepEqual(result.reasons,['observation-mismatch'])
  }
})

test('A quotient may feed a remainder but no cycle or missing return link is accepted',()=>{
  const {item,detail,ops}=resultFixture()
  const call=item.calls[0]
  call.witnesses.push({...location('nested','INT_REM','0x100206'),divisor:'0x3'})
  call.path=[
    {source:'q',target:'nested',input:0,bits:32},
    {source:'nested',target:'r',input:1,bits:32}
  ]
  const current=()=>operationObservations(observed(item),{ops,detail}).items
  assert.deepEqual(current(),[item])
  call.path.push({source:'nested',target:'q',input:0,bits:32})
  assert.deepEqual(current(),[])
  call.path.splice(1)
  assert.deepEqual(current(),[])
})

function sharedBindingPair(){
  const point=(module,rva)=>({module,rva})
  const entry=point(moduleA,'0x10'),middle=point(moduleA,'0x20'),thunk=point(moduleA,'0x30')
  const before={...entry,address:'0x100010',name:'same'},after={...before}
  const other='b'.repeat(32)
  const path=[
    {id:1,kind:'direct',source:entry,site:'0x14',target:middle},
    {id:2,kind:'direct',source:middle,site:'0x24',target:thunk}
  ]
  const call={id:3,kind:'import',source:thunk,site:thunk.rva}
  const change={path,call,before:point(moduleB,'0x10'),after:point('3'.repeat(64),'0x10')}
  const dependencies={status:'review',scope:'two-calls-and-endpoint-thunk',local_status:'stable',local_limits:[],
    nodes:3,examined:3,different:1,limit_keys:[],changes:[change]}
  const row={before,after,alternatives:[],truncated:false,status:'review',dependencies}
  const query=structuredClone({before,after,other,path:projectURL(id)})
  return {row,query,change,dependencies}
}

test('A shared function can reach a different provider through two calls and one import thunk',async()=>{
  const {bindingEvidence}=await import('../port/independent/web/deep-model.js')
  const {row,query,change,dependencies}=sharedBindingPair()
  const initial=structuredClone(row)
  assert.deepEqual(bindingEvidence(row,query),dependencies)
  assert.deepEqual(row,initial)
  assert.equal(bindingEvidence({before:row.before,after:row.after},query),null)
  change.after={module:change.before.module,rva:'0x44'}
  assert.equal(bindingEvidence(row,query).different,1,'Different locations in a shared provider are distinct')
  change.path.pop()
  change.call.source=change.path[0].target
  change.call.site='0x28'
  assert.equal(bindingEvidence(row,query).changes[0].path.length,1)
  change.path[0].kind='import'
  change.path[0].target.module='4'.repeat(64)
  assert.equal(bindingEvidence(row,query).changes[0].call.source.module,'4'.repeat(64))
  change.path=[]
  change.call.source={module:row.before.module,rva:row.before.rva}
  dependencies.local_status='review'
  assert.equal(bindingEvidence(row,query).changes[0].path.length,0)
})

test('Shared bindings reject a stale selection, invalid ownership and malformed or cyclic paths',async()=>{
  const {bindingEvidence}=await import('../port/independent/web/deep-model.js')
  for(const alter of [
    ({query})=>{query.other=id},
    ({query})=>{query.path='/deep/invalid'},
    ({query})=>{query.other='invalid'},
    ({query})=>{query.before.rva='0x20'},
    ({query})=>{query.after.address='0x0100010'},
    ({row})=>{row.before.address='0x300000'},
    ({row})=>{row.after.module=moduleB},
    ({row})=>{row.alternatives=[row.before]},
    ({row})=>{row.truncated=true},
    ({row})=>{row.status='changed'},
    ({row})=>{row.dependencies=null},
    ({dependencies:d})=>{d.scope='transitive'},
    ({dependencies:d})=>{d.local_status='changed'},
    ({dependencies:d})=>{d.status='same'},
    ({dependencies:d})=>{d.nodes=2},
    ({dependencies:d})=>{d.nodes=17},
    ({dependencies:d})=>{d.examined=65},
    ({dependencies:d})=>{d.examined=2},
    ({dependencies:d})=>{d.different=2},
    ({dependencies:d})=>{d.changes=[]},
    ({dependencies:d})=>{d.limit_keys=['shared-entry-unavailable']},
    ({dependencies:d})=>{d.limit_keys=['example-bound']},
    ({dependencies:d})=>{d.limit_keys=['dependency-time','dependency-time']},
    ({dependencies:d})=>{d.limit_keys=Array(50).fill('dependency-time')},
    ({change})=>{change.call.target=change.before},
    ({change})=>{change.call.site='0x34'},
    ({change})=>{change.call.kind='direct'},
    ({change})=>{change.call.id=2},
    ({change})=>{change.call.id=Number.MAX_SAFE_INTEGER+1},
    ({change})=>{change.call.source={module:moduleB,rva:'0x30'}},
    ({change})=>{change.before.module=moduleA},
    ({change})=>{change.after.module=moduleA},
    ({change})=>{change.after=change.before},
    ({change})=>{change.before.rva='0x10000000000000000'},
    ({change})=>{change.after=null},
    ({change})=>{change.path.push(change.path[1])},
    ({change})=>{change.path[1].source=change.path[0].source},
    ({change})=>{change.path[1].kind='import'},
    ({change})=>{change.path[1].site='0x0021'},
    ({change})=>{change.path[1].site='0xffffffffffffffff'},
    ({change})=>{change.path[1].computed=true},
    ({change})=>{change.path[1].computed=null},
    ({change})=>{change.path[1].status='ambiguous'},
    ({change})=>{change.path[0].id=0},
    ({change})=>{change.path[0].source=change.path[0].target},
    ({change})=>{change.path[1].target.module=moduleB},
    ({change})=>{
      change.path[1].target=change.path[0].source
      change.call.source=change.path[0].source
      change.call.site=change.call.source.rva
    }
  ]){
    const fixture=sharedBindingPair()
    alter(fixture)
    assert.throws(()=>bindingEvidence(fixture.row,fixture.query),error=>['identity','receipt'].includes(error.deepProblem),String(alter))
  }
})

test('Provider example caps, shared prefixes and unresolved branches retain their exact scope',async()=>{
  const {bindingEvidence}=await import('../port/independent/web/deep-model.js')
  const {row,query,dependencies:d,change}=sharedBindingPair()
  const check=()=>bindingEvidence(row,query)
  const call={...change.call,source:change.path[0].target}
  d.changes=Array.from({length:4},(_,i)=>({...change,path:change.path.slice(0,1),
    call:{...call,id:3+i,site:'0x'+(36+i*4).toString(16)}}))
  Object.assign(d,{nodes:2,examined:64,different:32,limit_keys:['example-bound','unresolved-link']})
  assert.equal(check().changes.length,4)
  d.changes[1].call.site=d.changes[0].call.site
  assert.throws(check,tagged('receipt'))
  d.changes[1].call.site='0x28'
  d.changes[1].path=[{...d.changes[0].path[0],site:'0x18'}]
  assert.throws(check,tagged('receipt'))
  d.changes.push(change)
  assert.throws(check,tagged('receipt'))
  Object.assign(d,{nodes:1,examined:0,different:0,changes:[],status:'unknown',limit_keys:['dependency-bound']})
  row.status='unknown'
  assert.equal(check().status,'unknown')
  d.local_status='review'
  row.status='review'
  assert.equal(check().local_status,'review')
  Object.assign(d,{local_status:'stable',nodes:0,limit_keys:['shared-entry-unavailable']})
  row.status='unknown'
  assert.equal(check().changes.length,0)
  d.limit_keys=['dependency-time']
  assert.equal(check().status,'unknown')
  d.limit_keys=[]
  assert.throws(check,tagged('receipt'))
  Object.assign(d,{nodes:1,status:'same'})
  row.status='stable'
  assert.equal(check().examined,0)
  d.limit_keys=['multiple-targets']
  assert.throws(check,tagged('receipt'))
})

test('Russian provider diagnostics keep evidence separate from execution',async()=>{
  const {comparisonText}=await import('../port/independent/web/deep.js')
  assert.match(comparisonText('A recorded call leads to different provider locations in these builds.'),/адрес|цели/)
  assert.match(comparisonText('Some call paths or destinations could not be checked completely.'),/неполн|не удалось/)
  assert.match(comparisonText('Up to two calls and an explicit import thunk were checked. Runtime effects are unknown.'),
    /Последствия при выполнении неизвестны/)
  assert.equal(comparisonText('Future provider diagnostic.'),'Future provider diagnostic.')
})

function rolePair(role='export'){
  const arm=(edge,thunk,provider)=>({edge,thunk:{module:thunk,rva:'0x40'},export:{module:provider,rva:'0x40'}})
  const one=arm(15,moduleA,moduleB),two=arm(16,'3'.repeat(64),'4'.repeat(64)),three=arm(17,'5'.repeat(64),'6'.repeat(64))
  const ref=source=>({...source[role],name:'thumbnail_width',address:'0x100040'})
  const before=ref(one),after=ref(two)
  const row={before,after,alternatives:[],truncated:false,status:'review',evidence_keys:['binding-role'],
    evidence:['Both builds link the import thunk to the declared export. The selected roles agree.'],
    role_match:{role,before:one,after:two},support_role_match:{role,before:structuredClone(one),after:three},
    support:{status:'unknown'}}
  const query={path:projectURL(id),other:'b'.repeat(32),support:'c'.repeat(32),before:{...before},after:{...after}}
  return {row,query}
}

test('A same-name import thunk and export keep their roles and projects at coincident RVAs',async()=>{
  const {roleEvidence}=await import('../port/independent/web/deep-model.js')
  for(const role of ['thunk','export']){
    const {row,query}=rolePair(role)
    const proof=roleEvidence(row,query)
    assert.equal(proof.role,role)
    assert.deepEqual(proof.bindings.map(side=>side.project),[id,query.other,query.support])
    assert.deepEqual(proof.bindings.map(side=>side.edge),[15,16,17])
    assert.deepEqual(proof.bindings.map(side=>side[role]),[row.role_match.before[role],row.role_match.after[role],
      row.support_role_match.after[role]])
    delete row.role_match
    row.evidence_keys=[]
    row.evidence=[]
    assert.deepEqual(roleEvidence(row,query).bindings.map(side=>side.project),[id,query.support])
    delete row.support_role_match
    assert.equal(roleEvidence(row,query),null)
  }
})
test('Ambiguous or stale import and export role claims never provide project links',async()=>{
  const {roleEvidence}=await import('../port/independent/web/deep-model.js')
  for(const edit of [
    ({row})=>{delete row.role_match},
    ({row})=>{row.evidence_keys=[]},
    ({row})=>{row.role_match.role='callee'},
    ({row})=>{row.role_match.role='thunk'},
    ({row})=>{row.role_match.before.thunk.module=moduleB},
    ({row})=>{row.role_match.after.export.rva='0x3f'},
    ({row})=>{row.role_match.after.export.module=moduleA},
    ({row})=>{row.role_match.after.thunk.rva='0x040'},
    ({row})=>{row.role_match.before.edge=0},
    ({row})=>{row.role_match.after.edge=Number.MAX_SAFE_INTEGER+1},
    ({row})=>{row.alternatives=[row.before]},
    ({row})=>{row.truncated=true},
    ({row})=>{row.support_role_match.before.edge=44},
    ({row})=>{row.support_role_match.role='thunk'},
    ({row})=>{row.support_role_match.after.export.rva=null},
    ({row})=>{row.support_role_match.after.thunk.module='bad'},
    ({row})=>{row.support_role_match.after=null},
    ({row})=>{delete row.support},
    ({row})=>{row.after.name='some_other_name'},
    ({query})=>{query.before.module=moduleB.slice(1)},
    ({query})=>{query.after.address='0x100041'},
    ({query})=>{query.support=id},
    ({query})=>{query.support=query.other},
    ({query})=>{query.support=''},
    ({query})=>{query.other=id},
    ({query})=>{query.path='/other'}
  ]){
    const fixture=rolePair()
    edit(fixture)
    assert.throws(()=>roleEvidence(fixture.row,fixture.query),error=>['identity','receipt'].includes(error.deepProblem),String(edit))
  }
})
test('Import role diagnostics describe a static relationship only',async()=>{
  const {comparisonText}=await import('../port/independent/web/deep.js')
  assert.equal(comparisonText(rolePair().row.evidence[0]),
    'В обеих сборках импортный переходник связан с объявленным экспортом. У выбранных функций совпадает роль.')
})

test('A graph link by itself never identifies a call instruction',async()=>{
  const {transferEvidence}=await import('../port/independent/web/deep-inspector.js')
  const legacy={kind:'direct',origin:'Ghidra call instruction',status:'linked',reason:'Direct call in this module.',
    site:'0x5ea2',symbol:'CALL',target:{module:moduleB,rva:'0x5180'}}
  const old=structuredClone(legacy)
  const claim=transferEvidence(legacy)
  assert.equal(claim.transfer,'flow')
  assert.equal(claim.origin,'Ghidra call flow')
  assert.equal(claim.reason,'Static link in this module.')
  assert.equal(claim.mnemonic,'')
  assert.deepEqual(legacy,old)
  const projected={...legacy,origin:'Ghidra call flow',recorded_origin:legacy.origin,transfer:'flow'}
  assert.deepEqual(transferEvidence(projected),claim)
  for(const kind of ['direct','indirect','import','unknown']){
    assert.equal(transferEvidence({kind,status:'linked',symbol:'CALL',opcode:'CALL'}).transfer,'reference')
    assert.equal(transferEvidence({...legacy,kind}).transfer,'flow')
  }
  assert.equal(transferEvidence({origin:'Ghidra thunk',kind:'direct'}).transfer,'thunk')
  assert.equal(transferEvidence({origin:'Ghidra thunk',kind:'import',transfer:'thunk'}).transfer,'thunk')
  assert.equal(transferEvidence({...legacy,reason:'No identified destination for this call.'}).reason,
    'No identified destination for this reference.')
  assert.equal(transferEvidence({reason:'A future engine note.'}).reason,'A future engine note.')
})

test('A modeled call keeps a checked jump distinct from CALL or BL without overrides',async()=>{
  const {transferEvidence}=await import('../port/independent/web/deep-inspector.js')
  for(const origin of ['Ghidra call flow','Ghidra computed call candidate']){
    const jump={origin,kind:'direct',transfer:'jump',default_flow:'jump',instruction_mnemonic:'JMP',flow_override:'CALL_RETURN'}
    const call={origin,kind:'direct',transfer:'call',default_flow:'call',instruction_mnemonic:'CALL',flow_override:'NONE'}
    for(const mnemonic of ['JMP','jmp','B','BR','B.EQ']){
      for(const override of ['CALL','CALL_RETURN']){
        const result=transferEvidence({...jump,instruction_mnemonic:mnemonic,flow_override:override})
        assert.equal(result.transfer,'jump')
        assert.equal(result.mnemonic,mnemonic)
        assert.equal(result.override,override)
      }
    }
    for(const mnemonic of ['CALL','callq','BL','BLR','BLRAA','BLRABZ']){
      assert.equal(transferEvidence({...call,instruction_mnemonic:mnemonic}).transfer,'call')
    }
    for(const row of [jump,call]){
      for(const patch of [{instruction_mnemonic:''},{instruction_mnemonic:'CALL '},{instruction_mnemonic:'UNKNOWN'},
        {instruction_mnemonic:'X'.repeat(97)},{instruction_mnemonic:'JMP\nCALL'},{instruction_mnemonic:[]},
        {origin:'Ghidra call instruction'},{recorded_origin:'Ghidra call instruction'},{flow_override:null},
        {transfer:'flow'},{transfer:undefined},{default_flow:'other'},{default_flow:null},
        {instruction_mnemonic:row===jump?'CALL':'JMP'},{flow_override:row===jump?'NONE':'CALL_RETURN'}]){
        assert.equal(transferEvidence({...row,...patch}).transfer,'flow',JSON.stringify(patch))
      }
      assert.equal(transferEvidence({...row,origin:'Unknown engine'}).transfer,'reference')
    }
  }
})

test('Static paths and modeled edges carry neutral Russian labels for ambiguous instruction evidence',async()=>{
  const {russianDiagnostic}=await import('../port/independent/web/deep.js')
  assert.match(russianDiagnostic('Ghidra call instruction'),/модель вызова/i)
  assert.match(russianDiagnostic('Ghidra call flow'),/модель вызова/i)
  assert.match(russianDiagnostic('Static link in this module.'),/связь в этом модуле/i)
  assert.match(russianDiagnostic('No identified destination for this reference.'),/цель ссылки/i)
  assert.match(questionText('chain',''),/цепочка статических связей/)
  for(const key of ['call','callee','cross','local','no_path'])assert.doesNotMatch(questionText(key,''),/вызов/i)
})

test('Loader start search follows a sparse snapshot and never presents candidates as functions',async()=>{
  const {readStarts,openingView}=await import('../port/independent/web/deep-model.js')
  const early={known:0,indexed:false,early:{starts:134052},selection:null}
  assert.equal(openingView(early).table,'starts')
  assert.equal(openingView({...early,known:9}).table,'functions')
  assert.equal(openingView({...early,selection:target}).panel,'function')
  const state=new AbortController(),seen=[]
  const row={module:moduleB,rva:'0x2680f80',address:'0x2a80f80',module_name:'Game',
    row:20001,module_row:20001,status:'candidate',name:'render',origins:['ELF .eh_frame_hdr']}
  const pages=[
    {start:1,items:[],scanned:16384,next:'more',start_cursor:'first',limited:true},
    {start:16385,items:[row],scanned:16384,next:'again',start_cursor:'more',limited:true},
    {start:32769,items:[],scanned:1,next:null,start_cursor:'again',limited:false}]
  const fetch=async(url,{signal})=>{
    assert.equal(signal,state.signal)
    seen.push(url)
    return {snapshot:moduleA,total:134052,...pages[seen.length-1]}
  }
  const search={module:moduleB,query:'render',cursor:'',start:1}
  const data=await readStarts(fetch,projectURL(id),search,state.signal)
  assert.equal(seen.length,3)
  assert.match(seen[0],/starts\?/)
  assert.ok(seen[1].includes('cursor=more'))
  assert.ok(seen[2].includes('limit=59'))
  assert.deepEqual(data.items,[row])
  assert.equal(data.start_cursor,'first')
  assert.equal(data.next,null)
  const stale={...pages[1],snapshot:moduleA,total:134052}
  await assert.rejects(readStarts(async()=>({...stale,items:[{...row,module:moduleA}]}),
    projectURL(id),search,state.signal),tagged('identity'))
  await assert.rejects(readStarts(async()=>({...stale,items:[{...row,status:'ok'}]}),
    projectURL(id),search,state.signal),tagged('identity'))
  let index=0
  await assert.rejects(readStarts(async()=>({...pages[index],snapshot:index++?moduleB:moduleA,total:134052}),
    projectURL(id),search,state.signal),tagged('identity'))
  state.abort()
  await assert.rejects(readStarts(fetch,projectURL(id),search,state.signal),{name:'AbortError'})
  assert.equal(seen.length,3)
})

test('Late catalog availability only redirects the untouched empty function index',async()=>{
  const {autoStarts}=await import('../port/independent/web/deep-model.js')
  const fresh=firstView(),early={known:0,indexed:false,early:{starts:500}}
  assert.equal(autoStarts(early,fresh,true,''),true)
  for(const view of [{...fresh,query:'a'},{...fresh,panel:'catalog'},{...fresh,module:moduleA},
    {...fresh,selected:target},{...fresh,table:'files'},{...fresh,table:'starts'}])
    assert.equal(autoStarts(early,view,true,''),false)
  assert.equal(autoStarts(early,fresh,true,'draft'),false)
  assert.equal(autoStarts(early,fresh,false,''),false)
  assert.equal(autoStarts({...early,indexed:true},fresh,true,''),false)
  assert.equal(autoStarts({...early,known:1},fresh,true,''),false)
})

test('Changing to loader starts preserves the entire query or reports a problem',async()=>{
  const {startQueryError}=await import('../port/independent/web/deep-model.js')
  for(const query of ['  symbol   ','-0xabc','0XDEADbeef','ᄂ'.repeat(128),'🖼'.repeat(128),''])
    assert.equal(startQueryError(query),'')
  for(const query of ['name'.repeat(33),'🖼'.repeat(129)])assert.equal(startQueryError(query),'length')
  for(const query of ['0x','-0x','0xy','0x10000000000000000'])assert.equal(startQueryError(query),'rva')
})

test('A stale first page, wrong RVA and unfiltered row gaps cannot be rendered',async()=>{
  const {readStarts}=await import('../port/independent/web/deep-model.js')
  const row={module:moduleB,rva:'0x20',address:'0x420',module_name:'paint',row:7,module_row:7,status:'candidate',name:'resize'}
  const page={start:7,items:[row],snapshot:moduleA,total:7,next:null,start_cursor:'pin',scanned:1,limited:false}
  const read=(result,view={start:7})=>readStarts(async()=>result,projectURL(id),view,new AbortController().signal)
  const stale={...page,start:6,items:[{...row,row:6}]}
  await assert.rejects(read(stale),tagged('identity'))
  await assert.rejects(read({...page,items:[]}),tagged('identity'))
  await assert.rejects(read({...page,start:6},{start:6}),tagged('identity'))
  await assert.rejects(read(page,{start:7,query:'0x21'}),tagged('identity'))
  assert.deepEqual((await read(page,{start:7,query:'0X020'})).items,[row])
  assert.deepEqual((await read(page)).items,[row])
})

test('A note can inspect the original build only while the exact inherited revision is on screen',async()=>{
  const {noteOrigin}=await import('../port/independent/web/deep-model.js')
  const project='a'.repeat(32),path='/deep/'+project,other='b'.repeat(32)
  const note={text:'Height at 11 was 24',group:'preview',revision:3,inherited:true,origin_project:other}
  const state={text:note.text,group:note.group,revision:3,inherited:true,manual:false,status:'saved'}
  assert.equal(noteOrigin(path,note,state),other)
  for(const origin_project of [project,null,undefined,'','../'+other,other.toUpperCase(),other+'/compare',12]){
    assert.equal(noteOrigin(path,{...note,origin_project},state),null)
  }
  for(const edit of [{revision:2},{revision:4},{manual:true},{inherited:false},{text:'Updated'},
      {group:''},{status:'failed'},{status:'pending'},{status:'conflict'},{status:'restored'}]){
    assert.equal(noteOrigin(path,note,{...state,...edit}),null)
  }
  assert.equal(noteOrigin('/different/'+project,note,state),null)
  assert.equal(noteOrigin(path,{...note,inherited:false},state),null)
  assert.equal(noteOrigin(path,null,state),null)
  assert.equal(noteOrigin(path,note,null),null)
})

test('An executable and separately selected libraries are analyzed together in selection order',async()=>{
  const program=file('Printer',GiB+11)
  const extra=file('rows.dylib',81,'Русская папка/rows.dylib')
  const optional=file('fonts.dylib',27)
  const original=prepareFiles([program])
  const pair=prepareFiles([extra],original)
  assert.deepEqual(pair.files,[program,extra])
  assert.deepEqual(original.files,[program])
  const all=prepareFiles([optional],pair)
  assert.equal(all.name,program.name)
  assert.equal(all.bytes,GiB+119)
  const wire=JSON.parse(manifest(all,'Printer + libraries',id,'compact'))
  assert.deepEqual(wire,{name:'Printer + libraries',base:id,memory:'compact',files:[
    {path:'Printer',size:GiB+11},{path:'Русская папка/rows.dylib',size:81},{path:'fonts.dylib',size:27}]})
  const {removeAddition}=await import('../port/independent/web/deep-model.js')
  const back=removeAddition(all)
  assert.deepEqual(back,pair)
  assert.equal(back.files[0],program)
  assert.equal(back.files[1],extra)
  assert.deepEqual(removeAddition(back),original)
  assert.deepEqual(all.files,[program,extra,optional])
  assert.equal(removeAddition(original),original)
})

test('A rejected addition cannot replace previously selected modules or alter their manifest',()=>{
  const original=prepareFiles([file('paint',55)])
  const first=manifest(original,'check')
  assert.throws(()=>prepareFiles([file('draw',2),file('paint',77)],original),tagged('duplicate'))
  assert.throws(()=>prepareFiles([file('other',12,'../other')],original),tagged('path'))
  assert.throws(()=>prepareFiles([file('other',Number.MAX_SAFE_INTEGER)],original),tagged('size'))
  assert.throws(()=>prepareFiles({length:100000},original),tagged('count'))
  assert.equal(manifest(original,'check'),first)
})

test('An external placeholder requires an explicit, consistent engine observation',async()=>{
  const {createInspector}=await import('../port/independent/web/deep-inspector.js')
  const h=(type,props,...children)=>({type,props,children})
  const nodes=node=>Array.isArray(node)?node.flatMap(nodes):node?.children?[node,...node.children.flatMap(nodes)]:[]
  const text=node=>Array.isArray(node)?node.map(text).join(''):node?.children?text(node.children):typeof node==='string'?node:''
  const reason='external-placeholder'
  const row={...target,name:'draw',address:'0x401ff',size:1,reason,namespace:'<EXTERNAL>',status:'partial',thunk:true}
  const body={...row,external_slot:true,instructions:[],line_map:[],pseudocode:'void draw() { halt_baddata(); }',
    quality_flags:[reason,'no-instruction-listing'],evidence_limits:[reason,'no-instruction-listing']}
  for(const ru of [false,true]){
    const t=(en,other)=>ru?other:en
    const {FunctionView,Code}=createInspector({createElement:h,createContext:()=>({}),
      useState:v=>[v,()=>{}],useMemo:f=>f(),useEffect:()=>{}},
      {t,label:String,status:String,size:String,number:String,tag:(key,props)=>({'data-deep':key,...props}),
        button:(value,onClick,props)=>h('button',{onClick,...props},value)})
    const visits=[]
    const render=(data={},entry={},implementation)=>FunctionView({view:{inspector:'links'},
      visit:ref=>visits.push(ref),
      detail:{function:{...row,...entry},body:{...body,...data},outgoing:[],incoming:[],implementation}})
    const warning=tree=>nodes(tree).find(node=>node.props?.['data-deep']===reason)
    const tree=render()
    assert.equal(tree.props['data-status'],'partial')
    const implementation={module:moduleB,rva:'0x4008',module_sha256:'c'.repeat(64),module_name:'paint.dylib',name:'draw'}
    const link=tree=>nodes(tree).find(n=>n.props?.['data-deep']==='visit-implementation')
    assert.equal(link(tree),undefined)
    const linked=render({},{},implementation)
    assert.equal(linked.props['data-status'],'partial')
    assert.match(text(linked),/paint\.dylib · draw · RVA 0x4008 · c{12}/)
    assert.match(text(link(linked)),ru?/Открыть реализацию/:/Open library implementation/)
    link(linked).props.onClick()
    assert.deepEqual(visits,[implementation])
    assert.match(text(warning(tree)),/Ghidra/)
    assert.match(text(warning(tree)),/EXTERNAL/)
    assert.match(text(warning(tree)),ru?/нет реализации/i:/no implementation/i)
    assert.match(text(warning(tree)),ru?/Связи/:/Links/)
    assert.doesNotMatch(text(tree),ru?/может быть заглушкой/:/may be a placeholder/)
    const code=Code(nodes(tree).find(node=>node.type===Code).props)
    assert.match(text(code),ru?/диагностич/i:/diagnostic/i)
    assert.doesNotMatch(text(code),ru?/Выберите строку/:/Choose a line/)
    assert.ok(nodes(tree).some(node=>node.props?.['data-deep']==='inspect-links'))
    assert.ok(nodes(tree).some(node=>node.props?.['data-deep']==='inspect-notes'))
    for(const patch of [
      {external_slot:undefined},{external_slot:null},{external_slot:false},{external_slot:1},
      {reason:'no-instruction-listing'},{status:'ok'},{thunk:false},{listing_clipped:true},
      {instructions:undefined},{instructions:[{address:row.address,text:'ret',bytes:'c3'}]},
      {evidence_limits:[]},{evidence_limits:[reason,'listing-partial']},{evidence_limits:undefined},{evidence_limits:reason},
      {rva:'0xff'},{address:'0x40200'},{module:moduleB}
    ])assert.equal(warning(render(patch)),undefined,JSON.stringify(patch))
    for(const patch of [{thunk:false},{status:'ok'},{size:9},{reason:'no-instruction-listing'}])
      assert.equal(warning(render({},patch)),undefined)
    const legacy=render({reason:'no-instruction-listing',external_slot:undefined,
      quality_flags:['no-instruction-listing'],evidence_limits:[]},{reason:'no-instruction-listing'})
    assert.match(text(legacy),ru?/может быть заглушкой/:/may be a placeholder/)
    assert.equal(warning(legacy),undefined)
  }
})

test('External counts are a measured subset of partial bodies, including zero and unknown',async()=>{
  const {externalCountText}=await import('../port/independent/web/deep.js')
  for(const ru of [true,false]){
    const t=(en,other)=>ru?other:en
    const base=Object.freeze({known:6103,successful:4875,partial:1228})
    const render=value=>externalCountText(Object.freeze({...base,external_placeholders:value}),t,String)
    assert.equal(externalCountText(base,t,String),null)
    assert.match(render(1228),ru?/частичн.+EXTERNAL.+1228/i:/partial.+EXTERNAL.+1228/i)
    assert.match(render(0),/EXTERNAL.+0$/)
    for(const value of [null,1229,-1,1.5,'1',false])assert.match(render(value),ru?/не измерено/i:/not measured/i)
  }
})

test('Function pages detect body progress even at a constant index size and stage',async()=>{
  const {indexProgress}=await import('../port/independent/web/deep-model.js')
  const before={status:'running',phase:'bodies',known:6103,successful:2156,partial:0,errors:0,skipped:0,
    remaining:3947,early:{starts:6200},selection:null}
  const after={...before,successful:2159,partial:233,remaining:3711}
  for(const status of ['','ok','partial','pending']){
    const view={...firstView(),status}
    assert.notEqual(indexProgress(before,view),indexProgress(after,view))
    assert.equal(indexProgress(before,view),indexProgress({...before,selection:target,updated:5,links:17},view))
  }
  for(const [status,key] of [['ok','successful'],['partial','partial'],['error','errors'],['skipped','skipped']]){
    const view={...firstView(),status},initial=indexProgress(before,view)
    assert.notEqual(initial,indexProgress({...before,[key]:before[key]+1},view))
    assert.equal(initial,indexProgress({...before,[status==='ok'?'partial':'successful']:100},view))
  }
  const starts={...firstView(),table:'starts'}
  assert.equal(indexProgress(before,starts),indexProgress(after,starts))
  assert.notEqual(indexProgress(before,starts),indexProgress({...before,early:{starts:6201}},starts))
  assert.equal(indexProgress(before,{table:'files'}),null)
})

test('Refreshing a stale page frees its cursor while retaining the selected function and search',async()=>{
  const {indexProgress,indexRefresh,workspaceMove}=await import('../port/independent/web/deep-model.js')
  const view={...firstView(target),query:'width',module:moduleA,group:'manual:Images',status:'pending',
    cursor:'old',start:61,trail:[{cursor:'first'}],inspector:'notes',codeMark:{side:'source',value:7}}
  const stamp=indexProgress({known:300,successful:18,partial:0,errors:0,skipped:0},view)
  const next=workspaceMove(timeline(view),{snapshot:'page2',indexStamp:stamp,
    change:{panel:'overview'},position:72}).history
  const restored=workspaceMove(next,{mode:'back'}).history
  assert.equal(restored.current.indexStamp,stamp)
  assert.equal(restored.current.cursor,'page2')
  const change=indexRefresh(restored.current,{start:61})
  const refreshed=workspaceMove(restored,{change,mode:'replace',position:109}).history
  assert.deepEqual(refreshed.current,{...view,position:109,cursor:'',indexStamp:null,trail:[]})
  assert.deepEqual(refreshed.forward,restored.forward)
  assert.equal(indexRefresh({...view,table:'starts'},{start:99}).start,1)
  // A retained keyboard control can be activated again after a failed GET.
  // Without a returned page, retry that very URL, including its coordinates.
  for(const missing of [null,undefined]){
    assert.equal(indexRefresh(restored.current,missing),null)
    assert.equal(indexRefresh(refreshed.current,missing),null)
  }
  assert.equal(indexRefresh(refreshed.current,{start:61}),null)
})
