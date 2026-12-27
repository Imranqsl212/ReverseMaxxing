// SPDX-License-Identifier: MIT
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {sample} from '../port/independent/web/width-sample.js'
import {compare,parseCSV,exportRecord} from '../port/independent/web/width-model.js'
import {createWidthPanel,widthSource,initialRange,selectRow,positionLink,readPosition,quoteLine,reviewQuote,savedPositions,
  storePosition,folderFiles,projectFiles,checkFiles,readModels,indexedSource,listingLocation,modelSnapshot} from '../port/independent/web/width-ui.js'

const left='d'.repeat(32),right='e'.repeat(32)
const models=[sample.variants.A,sample.variants.B].map((item,i)=>({
  projectId:i?right:left,profile:'test',revision:21,partial:false,
  variants:[{...item,id:'7',label:'Operation',rows:undefined}]
}))
const signal=()=>new AbortController().signal

test('recorded pair opens at first difference and steps between distinct and equal inputs',async()=>{
  const source=await widthSource('','sample')
  assert.deepEqual(initialRange(source,0,1),['8','255'])
  const {rows,different,matched}=compare(...source.variants.slice(0,2),'8','255')
  assert.deepEqual([different,matched],[124,124])
  assert.equal(selectRow(rows,'8','first'),'9')
  assert.equal(selectRow(rows,'9','next'),'10')
  assert.equal(selectRow(rows,'9','equal'),'11')
  assert.equal(selectRow(rows,'255','next'),'9')
  assert.equal(selectRow(compare(sample.variants.A,sample.variants.A_prime,'8','255').rows,'8','next'),undefined)
})

test('untrusted CSV and JSON keep exact integer positions and check unit, length, duplicate and version',async()=>{
  const source=await widthSource('build,input,output,unit\nf,9007199254740993,0,s\ng,9007199254740994,0,s','csv')
  assert.deepEqual(initialRange(source,0,1),['9007199254740993','9007199254740994'])
  const copy=JSON.parse(JSON.stringify(sample))
  copy.example=true
  assert.equal((await widthSource(JSON.stringify(copy),'json')).example,false)
  for(const value of [{...sample,version:2},{...sample,method:'not-supported'},
      {version:1,variants:{A:{id:'X'},B:{id:'X'}}},
      {version:1,variants:{A:{id:'X',rows:[[123,9007199254740993]]},B:{id:'Y'}}},
      {version:1,variants:{A:{id:'X',unit:'ms'},B:{id:'Y',unit:'s'}}},
      {version:1,variants:{A:{id:'X',rows:[[1,2],['1',4]]},B:{id:'Y'}}}
    ])await assert.rejects(widthSource(JSON.stringify(value),'json'))
  await assert.rejects(widthSource('x'.repeat(1024**2+1),'csv'),/length/)
})

test('JSON numeric tokens are checked before rounding, without inspecting strings or escaped quotes',async()=>{
  const listing='quoted "1.00000000000000001" and \\"1e-999\\" and 9007199254740992\\\\'
  const build={id:'a',evidence:{listing}}
  const data={version:1,variants:{a:{...build,rows:[[Number.MIN_SAFE_INTEGER,Number.MAX_SAFE_INTEGER]]},
    b:{id:'b',rows:[['-9223372036854775808','18446744073709551615']]}}}
  const raw=JSON.stringify(data)
  const source=await widthSource(raw,'json')
  assert.deepEqual(source.variants,Object.values(data.variants))
  const escaped=raw.replace('quoted','\\u0022quoted\\u005c')
  assert.equal((await widthSource(escaped,'json')).variants[0].evidence.listing,'"quoted\\'+listing.slice(6))
  for(const token of ['1.00000000000000001','1e-999','-1E-999','1E+1','1.0','-0.5',
      '9007199254740992','-9007199254740993','18446744073709551615']){
    await assert.rejects(widthSource(raw.replace(String(Number.MIN_SAFE_INTEGER),token),'json'),/precision/)
    await assert.rejects(widthSource(raw.replace('"version":1','"version":'+token),'json'),/precision/)
    await assert.rejects(widthSource(raw.replace('"rows":','"metadata":'+token+',"rows":'),'json'),/precision/)
  }
  await assert.rejects(widthSource(raw.replace('quoted','\\q'),'json'),SyntaxError)
})

test('position saves only location and note and rejects rebinding to changed model, file, or mapping',async()=>{
  const source=await widthSource(JSON.stringify(sample),'json')
  const position={a:0,b:1,lo:'8',hi:'255',input:'11'}
  const link=positionLink(source,position)
  const writes=[],storage={setItem:(k,v)=>writes.push([k,v])}
  const items=storePosition([],link,'note',storage)
  assert.deepEqual(readPosition(source,link),position)
  assert.equal(readPosition(source,link.replace(/\/11$/,'/259')),null)
  assert.equal(readPosition(source,link.replace('/0/1/','/0/0/')),null)
  assert.equal(writes[0][0],'rmx-width-v1')
  assert.deepEqual(JSON.parse(writes[0][1]),{version:1,items:[{link,note:'note'}]})
  assert.equal(storePosition(items,link,'amended',storage).length,1)
  assert.throws(()=>storePosition(items,link,'x'.repeat(801),storage),/full/)
  for(const change of [
    v=>v.files.thumbnail='a'.repeat(64),
    v=>v.model.signed=true,
    v=>v.evidence.link.callRva='0x40'
  ]){
    const other=structuredClone(sample)
    change(other.variants.A)
    assert.equal(readPosition(await widthSource(JSON.stringify(other),'json'),link),null)
  }
})

test('folder checks use hashes, preserve ambiguity and reject changes and oversized entries',async()=>{
  const f={webkitRelativePath:'local/project/program',name:'program',size:3,
    arrayBuffer:async()=>new Uint8Array([1,2,3]).buffer}
  const huge={...f,size:64*1024**2+1,arrayBuffer:()=>assert.fail('read beyond cap')}
  const [entry,skipped]=await folderFiles([f,huge])
  const variant={files:{'project/program':entry.hash}}
  assert.equal(entry.name,'project/program')
  assert.equal(checkFiles(variant,[entry]).bound,true)
  const other={...entry,name:'renamed'}
  assert.equal(checkFiles(variant,[other]).results[0].state,'renamed')
  assert.equal(checkFiles(variant,[other,{...other,name:'duplicate'}]).stale,true)
  assert.equal(checkFiles(variant,[skipped]).stale,true)
  assert.equal(checkFiles(variant,[{...entry,hash:'3'.repeat(64)},other]).stale,true)
  assert.equal(checkFiles(variant,[]).stale,true)
  await assert.rejects(folderFiles([f],()=>false),/cancel/)
})

test('saved projects keep independent IDs, require explicit CSV pairing, and ignore stale replies',async()=>{
  const calls=[]
  const api=async path=>{calls.push(path);return models[calls.length-1]}
  const selected=await readModels(api,[left,right],signal())
  assert.deepEqual(calls,[left,right].map(id=>'/deep/'+id+'/integer-models'))
  const predicted=await indexedSource(selected,['7','7'],null,['',''])
  assert.notEqual(predicted.variants[0].id,predicted.variants[1].id)
  assert.equal(compare(...predicted.variants,'9','9').rows[0].origin,'model')
  const csv=parseCSV('build,input,output,unit\na,9,6,px\nb,9,7,px')
  await assert.rejects(indexedSource(selected,['7','7'],csv,['a','a']))
  const observed=await indexedSource(selected,['7','7'],csv,['a','b'])
  assert.equal(compare(...observed.variants,'9','9').rows[0].origin,'observed')
  const reverse=await indexedSource(selected,['7','7'],csv,['b','a'])
  assert.notEqual(reverse.fingerprint,observed.fingerprint)
  assert.ok(compare(...reverse.variants,'9','9').issues.includes('model-conflict'))
  await assert.rejects(readModels(async()=>models[1],[left,right],signal()),/projects/)
  const control=new AbortController()
  await assert.rejects(readModels(async()=>{control.abort();return models[0]},[left,right],control.signal),/cancel|projects/)
  await assert.rejects(readModels(api,[left,left],signal()))
})

test('Deep module reads are paged, bounded and scoped to the specified project',async()=>{
  let count=0
  const pages=[{total:2,next:'a&b',items:[{name:'one',sha256:'a'.repeat(64)}]},
    {total:2,next:null,items:[{name:'two',sha256:'b'.repeat(64)}]}]
  const files=await projectFiles(async url=>{
    assert.equal(url,'/deep/'+left+'/modules?limit=100'+(count?'&cursor=a%26b':''))
    return pages[count++]
  },'/deep/'+left,signal())
  assert.deepEqual(files.map(x=>x.name),['one','two'])
  await assert.rejects(projectFiles(async()=>({...pages[0],total:513}),'/deep/'+left,signal()),/count/)
  await assert.rejects(projectFiles(async()=>assert.fail('queried unexpected endpoint'),'/else',signal()))
})

test('listing anchors use separate bases, preserve literal text, and decline duplicate addresses',()=>{
  const original=sample.variants.A.evidence
  for(const key of ['call','entry','use',0,2]){
    const location=listingLocation(original,key)
    assert.ok(location)
    assert.match(original.listing.slice(location.start,location.end),/^0x[0-9a-f]+  /i)
  }
  assert.equal(listingLocation(original,1),null)
  assert.ok(listingLocation(sample.variants.B.evidence,1))
  assert.equal(listingLocation({...original,listing:original.listing+'\n'+original.listing},0),null)
  assert.equal(listingLocation({...original,callerBase:'bad'},'call'),null)
  assert.equal(listingLocation({...original,calleeBase:'bad'},0),null)
})

test('matching absolute addresses in different images do not cross the module boundary',()=>{
  const evidence={
    callerBase:'0x1000',calleeBase:'0x0',link:{callRva:'0x20',entryRva:'0x1020',useRva:'0x28'},
    listing:'caller()\r\n0x1020  call\r\n0x1024  ret\r\n\r\n  library()\r\n0x1020  enter\r\n0x1028  leave'
  }
  for(const [key,text] of [['call','0x1020  call'],['entry','0x1020  enter'],
    ['caller-code','caller()'],['library-code','  library()']]){
    const {start,end}=listingLocation(evidence,key)
    assert.equal(evidence.listing.slice(start,end),text)
  }
  assert.equal(listingLocation(evidence,'use'),null)
  assert.equal(listingLocation({...evidence,listing:evidence.listing+'\r\n0x1020  also here'},'entry'),null)
  assert.equal(listingLocation({...evidence,listing:evidence.listing.split('\r\n\r\n')[0]},'entry'),null)
})

test('old positions remain valid and optional anchors accept only visible steps and known sites',async()=>{
  const source=await widthSource('','sample')
  const pos={a:0,b:1,lo:'8',hi:'255',input:'9'}
  const old=positionLink(source,pos)
  assert.equal(old,'rmx-width/1/'+source.fingerprint+'/0/1/8/255/9')
  for(const step of [0,1,2,'call','entry','use','caller-code','library-code']){
    const link=positionLink(source,{...pos,step})
    assert.deepEqual(readPosition(source,link),{...pos,step})
  }
  for(const suffix of ['', 'step--1','step-01','step-3','step-32','call/entry','quote','constructor','__proto__'])
    assert.equal(readPosition(source,old+'/'+suffix),null)
  assert.equal(positionLink(source,{...pos,step:{literal:'private'}}),old)
  const csv=await widthSource('build,input,output,unit\na,9,6,px\nb,9,7,px','csv')
  assert.equal(readPosition(csv,positionLink(csv,pos)+'/call'),null)
})

test('a snapshot no longer verifies after a new revision, changed listing or new target',()=>{
  const picked=['7','7']
  const snapshot=modelSnapshot(models,picked)
  for(const change of [m=>m.revision++,m=>m.variants[0].evidence.listing+=' updated',m=>m.variants[0].id='8']){
    const next=structuredClone(models)
    change(next[1])
    assert.notEqual(modelSnapshot(next,picked),snapshot)
  }
})

// Run the component's real handlers in memory. No browser, filesystem or live
// server. Only mount effects are needed here, not DOM layout or focus.
function panel(source,{saved=[],api=async()=>assert.fail('unexpected request')}={}){
  let state,index
  const downloads=[],visits=[]
  const React={
    createElement:(type,props,...children)=>({type,props:{...props,children}}),
    useMemo:fn=>fn(),
    useRef(value){const i=index++;return state[i]??={current:value}},
    useState(seed){
      const slots=state,i=index++
      if(!(i in slots))slots[i]=seed===savedPositions?saved:typeof seed==='function'?seed():seed
      return [slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v}]
    },
    useEffect(fn,deps){if(!deps.length){const i=index++;if(!(i in state))state[i]=fn()}}
  }
  const Panel=createWidthPanel(React,{t:en=>en,download:async(...args)=>downloads.push(args)})
  const walk=tree=>Array.isArray(tree)?tree.flatMap(walk):tree?.props?[tree,...walk(tree.props.children)]:[]
  function mount(type,props){
    const slots=[]
    return ()=>{state=slots;index=0;return walk(type(props))}
  }
  const visit=[left,right].map(project=>point=>visits.push({project,point}))
  const root=mount(Panel,{api,visit,projects:source.projects,initialFolders:true})
  const find=(nodes,id)=>nodes.find(x=>x.props['data-width']===id)?.props
  find(root(),'open-projects').onClick()
  root().find(n=>n.type.name==='ProjectPicker').props.open(source)
  const node=root().find(n=>n.type.name==='Comparison')
  const render=mount(node.type,{...node.props,saved})
  const ui=id=>find(render(),id)
  const component=(name,side)=>render().find(n=>n.type.name===name&&(!side||n.props.side===side))
  const child=(name,id,side)=>{
    const {type,props}=component(name,side)
    return find(mount(type,props)(),id)
  }
  const click=id=>{const p=ui(id);assert.ok(p&&!p.disabled,id);return p.onClick()}
  const change=(id,value)=>ui(id).onChange({target:{value:String(value)}})
  const side=key=>render().find(n=>n.type.name==='Identity'&&n.props.side===key)
  const visitSide=key=>{
    const {type,props}=side(key)
    const p=find(mount(type,props)(),'visit-'+key.toLowerCase())
    assert.ok(p&&!p.disabled,key)
    p.onClick()
  }
  return {ui,child,component,click,change,downloads,visits,visitSide,side:key=>side(key).props}
}

test('both listings and the active step follow links, saved notes, input navigation, swaps and Back',async()=>{
  const source=await widthSource('','sample')
  const p=panel(source)
  assert.equal(p.ui('evidence').open,false)
  p.change('note','draft')
  p.child('Trace','step-0').onClick()
  assert.equal(p.ui('note').value,'draft')
  assert.equal(p.ui('evidence').open,true)
  assert.ok(p.child('Trace','step-0')['aria-pressed'])
  await p.click('copy')
  const link=p.ui('position').value
  assert.match(link,/\/step-0$/)
  p.click('show-library-code')
  for(const side of ['A','B']){
    assert.equal(p.component('Evidence',side).props.step,'library-code')
    assert.equal(p.child('Evidence','listing-'+side,side).children[0][1].type,'mark')
  }
  p.click('back')
  assert.ok(p.child('Trace','step-0')['aria-pressed'])
  p.click('next')
  assert.ok(p.child('Trace','step-0')['aria-pressed'])
  p.click('show-use')
  p.change('position',link)
  p.click('go')
  assert.equal(p.ui('input').defaultValue,'9')
  assert.ok(p.child('Trace','step-0')['aria-pressed'])
  p.click('back')
  assert.equal(p.ui('input').defaultValue,'10')
  assert.ok(p.ui('show-use')['aria-pressed'])
  const restored=panel(source,{saved:[{link,note:'saved'}]})
  assert.ok(restored.ui('evidence').open)
  assert.match(restored.ui('restore').children[0],/Step 1$/)
  assert.ok(restored.child('Trace','step-0')['aria-pressed'])
  restored.change('select-a',1)
  assert.equal(restored.ui('note').value,'')
  restored.change('select-a',0)
  assert.equal(restored.ui('note').value,'saved')
  restored.change('select-b',2)
  assert.ok(restored.ui('show-call')['aria-pressed'])
  restored.click('restore')
  assert.ok(restored.child('Trace','step-0')['aria-pressed'])
})

test('facts distinguish bytes, numeric RVAs, verbatim pseudocode and paired observations from predictions',async()=>{
  const data=structuredClone(sample),a=data.variants.A,b=data.variants.B
  const original=b.evidence.link.calleeModule
  b.evidence.listing=a.evidence.listing.replace(/(0x[0-9a-f]+  )/,'$1changed ')
  b.evidence.link.entryRva='0x0'+a.evidence.link.entryRva.slice(2).toUpperCase()
  b.evidence.link.useRva='0x2000'
  const facts=async source=>{
    const p=panel(source)
    return id=>p.child('StaticFacts','fact-'+id).children[0]
  }
  const recorded=await facts(await widthSource(JSON.stringify(data),'json'))
  assert.equal(recorded('library'),'Different')
  assert.equal(recorded('entry'),'Same')
  assert.equal(recorded('use'),'Different')
  assert.equal(recorded('callerText'),'Same')
  assert.equal(recorded('libraryText'),'Same')
  assert.equal(recorded('observed'),'124 / 248')
  b.evidence.listing=b.evidence.listing.replaceAll('param_1','width')
  b.evidence.link.calleeModule=original==='a'.repeat(64)?'b'.repeat(64):'a'.repeat(64)
  const renamed=await facts(await widthSource(JSON.stringify(data),'json'))
  assert.equal(renamed('libraryText'),'Different')
  assert.equal(renamed('library'),'Unknown')
  const predicted=await facts(await indexedSource(models,['7','7']))
  assert.equal(predicted('observed'),'No paired observations')
  const missing=await facts(await widthSource('build,input,output,unit\na,9,6,px\nb,10,7,px','csv'))
  assert.equal(missing('observed'),'No paired observations')
})

test('a step disappears outside the supported trace and Back restores the original anchor',async()=>{
  const source=await widthSource(JSON.stringify({...sample,range:['-1','10']}),'json')
  const p=panel(source)
  p.child('Trace','step-1').onClick()
  await p.click('copy')
  const link=p.ui('position').value
  assert.match(link,/\/9\/step-1$/)
  assert.equal(readPosition(source,link.replace('/9/step-1','/-1/step-1')),null)
  p.change('slider',0)
  await p.click('copy')
  assert.match(p.ui('position').value,/\/-1$/)
  assert.ok(p.ui('show-call')['aria-pressed'])
  p.click('back')
  assert.ok(p.child('Trace','step-1')['aria-pressed'])
})

test('inspecting a private quote does not replace the bookmarked step, history or report',async()=>{
  const variant=annotated('  byte privateSnippet;')
  const source=await widthSource(JSON.stringify({version:1,variants:{A:variant,B:sample.variants.B}}),'json')
  const quote=quoteLine(variant,'A',1)
  const link=positionLink(source,{a:0,b:1,lo:'8',hi:'255',input:'9',step:1})
  const p=panel(source,{saved:[{link,note:'privateNote',quote}]})
  const review=reviewQuote(quote,source.variants,true)
  assert.equal(review.state,'exact')
  p.component('QuoteReview').props.jump(review.candidates[0])
  assert.equal(p.component('Evidence','A').props.step.literal,quote.literal)
  await p.click('copy')
  assert.equal(p.ui('position').value,link)
  await p.click('preview')
  assert.doesNotMatch(p.ui('record').children[0]+link,/privateNote|privateSnippet|quotation|listing/)
  p.click('back')
  assert.ok(p.child('Trace','step-1')['aria-pressed'])
  assert.equal(p.ui('note').value,'privateNote')
  assert.ok(p.ui('back').disabled)
})

test('project and module checks follow the variant on restore, swap, recheck and Back',async()=>{
  const source=await indexedSource(models,['7','7'])
  const calls=[]
  const saved=[{link:positionLink(source,{a:1,b:0,lo:'8',hi:'14',input:'11'}),note:'restored'}]
  const p=panel(source,{saved,api:async path=>{
    const i=[left,right].findIndex(id=>path==='/deep/'+id+'/modules?limit=100')
    assert.notEqual(i,-1)
    calls.push(i)
    const items=Object.entries(source.variants[i].files).map(([name,sha256])=>
      ({id:String(i+1).repeat(64),name,sha256}))
    return {items,total:items.length}
  }})
  assert.equal(p.ui('note').value,'restored')
  await p.click('projects')
  assert.deepEqual(calls,[1,0])
  p.visitSide('A')
  p.change('select-a',0)
  assert.ok(p.side('A').ledger.bound&&p.side('B').ledger.bound)
  p.visitSide('A')
  await p.click('projects')
  assert.deepEqual(calls,[1,0,0,1])
  p.click('back')
  p.visitSide('A')
  assert.deepEqual(p.visits.map(v=>[v.project,v.point.module]),[
    [right,'2'.repeat(64)],[left,'1'.repeat(64)],[right,'2'.repeat(64)]])
  assert.equal(p.ui('note').value,'restored')
  assert.equal(calls.length,4)
})

test('a changed folder blocks only pairs containing that variant, including on Back',async()=>{
  const p=panel(await widthSource('','sample'))
  await p.side('B').check([{name:'changed',size:1,arrayBuffer:async()=>Uint8Array.of(3).buffer}])
  assert.ok(p.side('B').ledger.stale&&p.ui('preview').disabled)
  p.change('select-b',2)
  assert.equal(p.side('B').ledger.stale,false)
  assert.equal(p.ui('preview').disabled,false)
  p.click('back')
  assert.ok(p.side('B').ledger.stale&&p.ui('preview').disabled)
  p.change('select-a',1)
  assert.ok(p.side('A').ledger.stale&&!p.side('B').ledger.stale)
  await p.side('A').check(null)
  assert.equal(p.ui('preview').disabled,false)
})

test('Save rechecks both project models after preview and never exports a changed snapshot',async()=>{
  for(const mutate of [
    m=>m.revision++, m=>m.variants[0].model.signed=true, m=>m.variants[0].evidence.link.callRva='0xab',
    m=>m.variants[0].model.steps[0][1]='5', m=>m.variants.length=0
  ]){
    const latest=structuredClone(models),calls=[]
    const p=panel(await indexedSource(models,['7','7']),{api:async path=>{
      calls.push(path)
      return latest[path.includes(left)?0:1]
    }})
    p.change('select-a',1)
    await p.click('preview')
    assert.ok(p.ui('record'))
    mutate(latest[1])
    await p.click('save')
    assert.deepEqual(calls,[left,right,left,right].map(id=>'/deep/'+id+'/integer-models'))
    assert.deepEqual(p.downloads,[])
    assert.equal(p.ui('record'),undefined)
    assert.equal(p.ui('save'),undefined)
    assert.ok(p.ui('preview').disabled&&p.ui('remember').disabled)
    p.click('back')
    assert.ok(p.ui('preview').disabled)
  }
})

test('a late preview cannot follow A → B → A or clear a newer pending review',async()=>{
  const requests=[]
  const p=panel(await indexedSource(models,['7','7']),{api:(path,{signal})=>
    new Promise(resolve=>requests.push({path,signal,resolve}))})
  const first=p.click('preview')
  p.change('select-b',0)
  assert.equal(requests[0].signal.aborted,true)
  p.click('back')
  const second=p.click('preview')
  assert.equal(requests.length,2)
  requests[0].resolve(models[0])
  await first
  assert.equal(p.ui('record'),undefined)
  assert.ok(p.ui('cancel')&&p.ui('preview').disabled)
  p.click('cancel')
  requests[1].resolve(models[0])
  await second
  assert.equal(requests.length,2)
  assert.equal(p.ui('record'),undefined)
  assert.equal(p.ui('preview').disabled,false)
})

test('cancelling a save keeps the exact preview for retry, changing input revokes it',async()=>{
  let waiting
  const p=panel(await indexedSource(models,['7','7']),{api:async(path,{signal})=>{
    if(waiting&&path.includes(right))return new Promise(resolve=>Object.assign(waiting,{signal,resolve}))
    return models[path.includes(left)?0:1]
  }})
  await p.click('preview')
  const text=p.ui('record').children[0]
  for(const action of ['cancel','next']){
    waiting={}
    const saving=p.click('save')
    await new Promise(resolve=>setImmediate(resolve))
    assert.ok(p.ui('save').disabled)
    p.click(action)
    assert.equal(waiting.signal.aborted,true)
    waiting.resolve(models[1])
    await saving
    assert.equal(p.downloads.length,0)
    if(action==='cancel')assert.equal(p.ui('record').children[0],text)
    else assert.equal(p.ui('record'),undefined)
  }
  waiting=null
  p.click('back')
  await p.click('preview')
  await p.click('save')
  assert.deepEqual(p.downloads,[['studio-comparison.json',text]])
})

test('slider reversal and Back visit distinct positions, local JSON needs no project read',async()=>{
  const p=panel(await widthSource(JSON.stringify(sample),'json'))
  p.change('slider',2)
  p.change('slider',1)
  assert.equal(p.ui('input').defaultValue,'9')
  p.click('back')
  assert.equal(p.ui('input').defaultValue,'10')
  p.click('back')
  assert.equal(p.ui('input').defaultValue,'9')
  assert.ok(p.ui('back').disabled)
  await p.click('preview')
  await p.click('save')
  assert.equal(p.downloads[0][1],p.ui('record').children[0])
})

function annotated(...lines){
  const item=structuredClone(sample.variants.A)
  item.evidence.listing=[...lines,item.evidence.listing].join('\n').replaceAll('\n','\r\n')
  return item
}

test('quotations keep a literal line including whitespace and distinguish exact text from an old position',async()=>{
  const original='  undefined1 local_28;\t '
  const variant=annotated(original)
  const q=quoteLine(variant,'A',1)
  assert.equal(q.literal,original)
  assert.equal(q.role,'caller')
  assert.equal(quoteLine(variant,'A',2),null)
  assert.equal(quoteLine(variant,'A',9999),null)
  assert.equal(quoteLine(annotated('x'.repeat(801)),'A',1),null)
  const source=async a=>widthSource(JSON.stringify({version:1,variants:{A:a,B:sample.variants.B}}),'json')
  const before=await source(variant)
  const saved=positionLink(before,{a:0,b:1,lo:'8',hi:'255',input:'9'})
  const fresh=await source(annotated('/* a new line */',original))
  assert.equal(readPosition(fresh,saved),null)
  const review=reviewQuote(q,fresh.variants)
  assert.equal(review.state,'exact')
  assert.equal(review.candidates[0].line,2)
  const {start,end}=review.candidates[0]
  assert.equal(fresh.variants[0].evidence.listing.slice(start,end),original)
  assert.equal(reviewQuote(q,before.variants,true).candidates[0].line,1)
  assert.equal(readPosition(fresh,saved),null)
})

test('the same module pair, call and entry can suggest a renamed identifier without editing history',()=>{
  for(const [before,after] of [
    ['  undefined1 local_28;','  byte local_28;'],
    ['  ulong param_1;','  ulong width;'],
    ['  predicted = predicted + 2;','  amount = amount + 2;']
  ]){
    const q=Object.freeze(quoteLine(annotated(before),'A',1))
    const candidate=annotated('/* moved */',after)
    const reviewed=reviewQuote(q,[sample.variants.B,candidate])
    assert.equal(reviewed.state,'changed')
    assert.equal(reviewed.candidates[0].exact,false)
    assert.equal(reviewed.candidates[0].literal,after)
    assert.equal(reviewed.candidates[0].side,'B')
    assert.equal(q.literal,before)
    assert.equal(q.line,1)
    assert.equal(q.side,'A')
  }
})

test('ambiguous, weak and missing matches never become a chosen replacement',()=>{
  const original='    undefined1 local_28;'
  const q=quoteLine(annotated(original),'A',1)
  const alternatives=Array.from({length:8},(_,i)=>'    byte'+i+' local_28;')
  const ambiguous=reviewQuote(q,[annotated(...alternatives),sample.variants.B])
  assert.equal(ambiguous.state,'ambiguous')
  assert.equal(ambiguous.count,8)
  assert.equal(ambiguous.candidates.length,5)
  assert.equal(reviewQuote(q,[annotated(original,original)]).state,'ambiguous')
  assert.equal(reviewQuote(q,[annotated(original),annotated(original)]).state,'ambiguous')
  const local=quoteLine(annotated('  uint prior;'),'A',1)
  assert.equal(reviewQuote(local,[annotated('  uint width;')]).state,'ambiguous')
  const same=annotated(original,original)
  const second=quoteLine(same,'A',2)
  assert.equal(reviewQuote(second,[same],true).candidates[0].line,2)
  assert.equal(reviewQuote(q,[sample.variants.A]).state,'missing')
  const weak=annotated('x;')
  assert.equal(reviewQuote(quoteLine(weak,'A',1),[weak]).state,'weak')
  for(const [before,after] of [
    ['  value = value + 2;','  value = value + 3;'],
    ['  value = value + 2;','  value = value - 2;'],
    ['  result = read_width(x);','  result = read_height(x);'],
    ['  local = local + 1;','  input = output + 1;'],
    ['  x = "hello";','  x = "world";']
  ])assert.equal(reviewQuote(quoteLine(annotated(before),'A',1),[annotated(after)]).state,'missing')
})

test('same text on a different file, call, module section or an unbound listing cannot validate the quotation',()=>{
  const text='  byte distinct;'
  const q=quoteLine(annotated(text),'A',1)
  for(const change of [
    v=>v.files.thumbnail='1'.repeat(64),
    v=>v.evidence.link.calleeModule=v.files['libsize.dylib']='2'.repeat(64),
    v=>v.evidence.site=v.evidence.link.callRva='0x3f5c',
    v=>v.evidence.link.entryRva='0x3f84',
    v=>v.files.duplicate=v.files.thumbnail,
    v=>v.files.duplicate=v.files.thumbnail.toUpperCase(),
    v=>v.evidence.link.status='unverified',
    v=>v.evidence.listing='',
    v=>v.evidence.listing+='\n'+v.evidence.listing,
    v=>v.evidence.callerBase='bad'
  ]){
    const altered=annotated(text)
    change(altered)
    assert.deepEqual(reviewQuote(q,[altered]),{state:'unbound',count:0,candidates:[]})
  }
  const moved=annotated()
  moved.evidence.listing+='\r\n'+text
  assert.equal(reviewQuote(q,[moved]).state,'missing')
  const line=moved.evidence.listing.split('\r\n').length
  assert.equal(quoteLine(moved,'A',line).role,'callee')
})

test('the sample callee line can be inspected after a local rename without reviving its position',async()=>{
  const before=await widthSource('','sample')
  const pos={a:0,b:1,lo:'8',hi:'255',input:'9'}
  const link=positionLink(before,pos)
  const original=before.variants[0]
  const line=original.evidence.listing.split('\n').findIndex(row=>row.includes('param_1 * 3'))+1
  const q=quoteLine(original,'A',line)
  assert.equal(q.role,'callee')
  const revised=structuredClone(sample)
  const evidence=revised.variants.A.evidence
  evidence.listing=evidence.listing.replaceAll('param_1','width')
  const fresh=await widthSource(JSON.stringify(revised),'json')
  assert.equal(readPosition(fresh,link),null)
  const review=reviewQuote(q,fresh.variants.slice(0,2))
  assert.equal(review.state,'changed')
  const [{start,end,literal}]=review.candidates
  assert.equal(evidence.listing.slice(start,end),literal)
  assert.equal(literal,q.literal.replace('param_1','width'))
  assert.equal(readPosition(fresh,link),null)
})

test('private quotes survive editing and reopening, preserve v1 notes and never enter links or export',async()=>{
  let written=''
  const storage={setItem(key,value){assert.equal(key,'rmx-width-v1');written=value},getItem(){return written}}
  const line='  byte privateSnippet;'
  const v=annotated('privateAdjacent',line)
  const source=await widthSource(JSON.stringify({version:1,variants:{A:v,B:sample.variants.B}}),'json')
  const link=positionLink(source,{a:0,b:1,lo:'8',hi:'255',input:'9'})
  const old=storePosition([],link,'old note',storage)
  assert.deepEqual(savedPositions(storage),old)
  const q=quoteLine(v,'A',2)
  const next=storePosition(old,link,'privateNote',storage,{...q,listing:v.evidence.listing})
  assert.doesNotMatch(written,/privateAdjacent|libsize\.dylib/)
  assert.deepEqual(savedPositions(storage),next)
  const revised=storePosition(next,link,'edited note',storage)
  assert.deepEqual(revised[0].quote,q)
  assert.throws(()=>storePosition(revised,link,'rewrite',storage,quoteLine(v,'A',1)),/quote/)
  assert.deepEqual(savedPositions(storage),revised)
  const record=exportRecord(...source.variants,compare(...source.variants,8,255),9)
  assert.doesNotMatch(link+JSON.stringify(record),/privateSnippet|privateNote|privateAdjacent|edited note|quotation|listing/)
  const existing=written
  let list=revised
  assert.throws(()=>{
    for(let i=10;i<30;i++){
      list=storePosition(list,link.replace(/\/9$/,'/'+i),'ю'.repeat(800),storage,q)
    }
  },/full/)
  assert.notEqual(written,existing)
  assert.ok(new TextEncoder().encode(written).length<8192)
  assert.deepEqual(savedPositions(storage),list)
  assert.deepEqual(savedPositions({getItem:()=>'{bad data'}),[])
})
