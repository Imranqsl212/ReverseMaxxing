// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {compareBuilds,parseReport,reportCatalog,runReport,functionCandidates} from '../port/independent/web/release-diff.js'
import {firstDifference,makeCard,bindSide,readPair,openCard,addFeedback,mergeBooks,packageReview,offlineReport,sameLocation,
  withDetail,targetAt,anchorAt,checkAnchor,setAnchors,changedRanges,pairedLines,alignedScroll,sourceContext}
  from '../port/independent/web/review-model.js'
import {parseReview,createFeedback,reportedReference} from '../portable/web/build-review.js'

test('a resident document is read first without swapping A and B or trusting stale sides',async()=>{
  const places=[{side:{address:'0x10'}},{loaded:true,side:{address:'0x10'}}]
  const calls=[]
  const read=async i=>{calls.push(i);await Promise.resolve();calls.push('done'+i);return 'side'+i}
  assert.deepEqual(await readPair(places,read),['side0','side1'])
  assert.deepEqual(calls,[1,'done1',0,'done0'])
  calls.length=0
  const controller=new AbortController()
  await readPair(places,async i=>{controller.abort();return read(i)},controller.signal)
  assert.deepEqual(calls,[1,'done1'])
  calls.length=0
  places[1].side={state:'stale'}
  assert.deepEqual(await readPair(places,read),['side0',{state:'stale'}])
  assert.deepEqual(calls,[0,'done0'])
})

test('compare rendered text without pretending relocated addresses or partial data prove a change',()=>{
  const d={pseudocode:'int x;\n  return 1;',instructions:[{address:'0x1',text:'add 1'}]}
  assert.equal(firstDifference('Source',d,{...d,pseudocode:'int x;\n  return 2;'}),1)
  assert.equal(firstDifference('Source',d,{pseudocode:'int x;'}),1)
  assert.equal(firstDifference('ASM',d,{instructions:[{address:'0x2',text:'add 1'}]}),-1)
  assert.equal(firstDifference('ASM',d,{instructions:[{text:'add 2'}]}),0)
  assert.equal(firstDifference('Map',d,d),null)
  assert.equal(firstDifference('Source',d,{}),null)
  assert.equal(firstDifference('ASM',d),null)
  const long={pseudocode:'x\n'.repeat(600)}
  assert.equal(firstDifference('Source',long,{pseudocode:long.pseudocode+'b'}),null)
})

test('line endings, missing rows and engine cuts do not manufacture differences or matches',()=>{
  const d={pseudocode:'int total() {\n  return 5;',instructions:[{address:'0x1',text:'add 5'}]}
  const clipped={...d,clipped:true},short={...d,listing_clipped:true}
  assert.equal(firstDifference('Source',d,{...d,pseudocode:d.pseudocode.replaceAll('\n','\r\n')}),-1)
  assert.equal(firstDifference('Source',d,{...d,missing:true}),null)
  assert.equal(firstDifference('Source',d,clipped),null)
  assert.equal(firstDifference('Source',{pseudocode:d.pseudocode+'0;'},clipped),null)
  assert.equal(firstDifference('Source',{pseudocode:'long total() {\n  return 5;'},clipped),0)
  assert.equal(firstDifference('ASM',d,short),null)
  assert.equal(firstDifference('ASM',short,{instructions:[...d.instructions,{text:'ret'}]}),null)
  assert.equal(firstDifference('ASM',short,{instructions:[{text:'add 6'}]}),0)
  assert.equal(firstDifference('ASM',d,{instructions:[{}]}),null)
})

test('inline marks keep whole numbers, comparison operators, Unicode and the original offsets',()=>{
  const changes=(x,y)=>changedRanges(x,y)?.map((s,i)=>s.map(({start,end})=>[x,y][i].slice(start,end)))
  assert.deepEqual(changes('  if (0xb < full + child) {','  if (0xc < full + child) {'),[['0xb'],['0xc']])
  assert.deepEqual(changes('тариф 🎟 != 100;','тариф 🎟 >= 101;'),[['!= 100'],['>= 101']])
  assert.deepEqual(changes('char *x = "A 1";','char *x = "A 2";'),[['"A 1"'],['"A 2"']])
  assert.deepEqual(changes('return a + 1;','return a;'),[['+ 1'],[]])
  assert.equal(changedRanges('int a;','int   a;'),null)
  assert.equal(changedRanges('x '.repeat(129),'y'),null)
  assert.equal(changedRanges('x'.repeat(4097),'y'),null)
})

test('marked comparisons use the two exact citations even when the source lines differ',()=>{
  const a={state:'indexed',detail:{pseudocode:'// A\nφ = 1;'},target:{tab:'Source',line:2,text:'φ = 1;'}}
  const b={state:'indexed',detail:{pseudocode:'// B\nint φ;\nφ = 2;'},target:{tab:'Source',line:3,text:'φ = 2;'}}
  const anchors=[{pane:'Source',line:2},{pane:'Source',line:3}]
  const pair=pairedLines('Source',[a,b],anchors,0)
  assert.deepEqual(pair.lines,[2,3])
  assert.deepEqual(pair.marks.map(m=>m.ranges),[[{start:4,end:5}],[{start:4,end:5}]])
  assert.equal(pair.cited,true)
  assert.deepEqual(pairedLines('Source',[a,b],null,0).lines,[1,1])
  assert.equal(pairedLines('Source',[a,{state:'stale'}],anchors,0),null)
  assert.equal(pairedLines('Source',[a,b],null,-1),null)
  assert.equal(pairedLines('Source',[a,b],null,2),null)
  assert.equal(pairedLines('Map',[a,b],anchors,0),null)
})

test('a short baseline aligns the cited row in a longer pane after wrapping or a taller header',()=>{
  const fixed={top:145,height:42,total:230,viewport:240}
  const longer={top:260,height:22,total:413,viewport:240}
  assert.deepEqual(alignedScroll([fixed,longer]),[0,115])
  assert.deepEqual(alignedScroll([fixed,{...longer,inset:20}]),[0,135])
  assert.deepEqual(alignedScroll([longer,fixed]),[115,0])
  assert.deepEqual(alignedScroll([fixed,{...fixed,top:5}]),[0,0])
  assert.deepEqual(alignedScroll([{top:320,height:550,total:1040,viewport:140},longer]),[320,164])
})

const files=['a','b'].map((letter,i)=>({id:'file-'+letter,project_id:'demo',name:'Две копии',status:'ready',
  size:1024,sha256:letter.repeat(64),metadata:{analysis_engine:'Engine v1',imagebase:'0x1000000000000000'},
  functions:[{name:'price',original_name:'цена',address:'0x1000000000001000',size:24}]}))
const row=compareBuilds(...files).groups.functions.rows[0]
const start=()=>makeCard(files,'functions',row)
const empty=()=>({revision:0,tabs:[],pins:[],active:null,cards:[]})
const live={state:'ok',sha256:files[0].sha256,engine:'Engine v1'}

test('a preview starts two fresh detail reads and accepts only the new checked results',async()=>{
  const card=start()
  const places=files.map((file,i)=>({loaded:i===1,side:bindSide('demo',card,i,file,{...live,sha256:file.sha256},row)}))
  const previous=await Promise.all(places.map(({side},i)=>withDetail(card,i,side,
    {address:side.address,pseudocode:'previous '+i})))
  const calls=[],finish=[]
  const result=readPair(places,(i,side)=>{
    calls.push(i)
    return new Promise(resolve=>{finish[i]=detail=>resolve(withDetail(card,i,side,detail))})
  },undefined,previous)
  assert.deepEqual(calls,[0,1])
  finish[1]({address:'0x20',pseudocode:'unrelated'})
  finish[0]({address:places[0].side.address,pseudocode:'current'})
  const checked=await result
  assert.equal(checked[0].detail.pseudocode,'current')
  assert.deepEqual(checked[1],{state:'stale'})
  const doc=packageReview(card,checked,true)
  assert.equal(doc.refs[0].excerpt,'current')
  assert.equal(doc.refs[1].excerpt,undefined)
  assert.equal(doc.refs[1].state,'stale')
  assert.equal(packageReview(card,checked).refs[0].excerpt,undefined)
  const cited=setAnchors(card,previous.map(side=>anchorAt(side,'Source',1)))
  const changed=packageReview(cited,checked,true,[true,true])
  assert.deepEqual(changed.refs.map(ref=>ref.state),['stale','stale'])
  assert.ok(changed.refs.every(ref=>!('excerpt' in ref)))
})

test('unresolved and changed locations retain resident-first scheduling and cancellation',async()=>{
  const places=['0x1000000000000000','0x1000000000000001'].map((address,i)=>({loaded:i===1,side:{state:'indexed',address}}))
  const prior=places.map(({side})=>({...side,detail:{address:side.address}}))
  const calls=[]
  const load=async i=>{calls.push(i);await Promise.resolve();calls.push('done'+i)}
  for(const previous of [
    [...prior].reverse(),[prior[0]],[prior[0],{...prior[1],state:'stale'}],
    [prior[0],places[1].side],[prior[0],{...prior[1],detail:prior[0].detail}]
  ]){
    calls.length=0
    await readPair(places,load,undefined,previous)
    assert.deepEqual(calls,[1,'done1',0,'done0'])
  }
  calls.length=0
  await readPair(places,load,AbortSignal.abort(),prior)
  assert.deepEqual(calls,[])
  await readPair([places[0],{side:{state:'missing'}}],load,undefined,prior)
  assert.deepEqual(calls,[0,'done0'])
})

test('two distinct 64-bit locations remain bound to the original records and version',()=>{
  const card=start()
  const bind=(file,probe=live,entry=row)=>bindSide('demo',card,0,file,probe,entry)
  assert.deepEqual(bind(files[0]),{state:'indexed',address:'0x1000000000001000'})
  assert.equal(card.review.refs[0].rva,'0x1000')
  assert.equal(bind({...files[0],project_id:'other'}).state,'missing')
  assert.equal(bind({...files[0],id:'other'}).state,'missing')
  assert.equal(bind({...files[0],analysis_outdated:true}).state,'stale')
  assert.equal(bind(files[0],{...live,state:'indexed'}).state,'partial')
  assert.equal(bind(files[0],{...live,state:'unknown'}).state,'partial')
  assert.equal(bind(files[0],{...live,engine:'Engine v2'}).state,'stale')
  assert.equal(bind(files[0],{...live,state:'missing'}).state,'missing')
  assert.equal(bind(files[0],{...live,sha256:files[1].sha256}).state,'stale')
  assert.equal(bind(files[0],live,{...row,before:{...row.before,rva:'0x88'}}).state,'stale')
  assert.equal(bind({...files[0],functions:[...files[0].functions,...files[0].functions]}).state,'ambiguous')
  assert.ok(!sameLocation(card,{...card,files:[...card.files].reverse()}))
})
test('ambiguous names and absent, partial or legacy records never produce a guessed pair',()=>{
  const dup={...files[1],functions:[...files[1].functions,...files[1].functions]}
  const legacy={...files[0],metadata:{imagebase:'0x0'}}
  for(const [candidate,state] of [[dup,'ambiguous'],[{...dup,functions:[]},'missing'],[{...dup,functions:[],clipped:true},'partial']]){
    const r=compareBuilds(legacy,candidate).groups.functions.rows[0]
    const c=makeCard([legacy,candidate],'functions',r)
    assert.equal(c.review.refs[1].state,state)
    assert.notEqual(c.review.refs[0].state,'indexed')
  }
})
test('a duplicate name or missing section hash on B does not invalidate A',()=>{
  const dup={...files[1],functions:[...files[1].functions,{...files[1].functions[0],address:'0x1000000000001040'}]}
  const r=compareBuilds(files[0],dup).groups.functions.rows[0]
  const c=makeCard([files[0],dup],'functions',r)
  assert.deepEqual(c.review.refs.map(ref=>ref.state),['indexed','ambiguous'])
  assert.equal(bindSide('demo',c,0,files[0],live,r).state,'indexed')
  const pair=files.map((f,i)=>({...f,metadata:{...f.metadata,sections:[
    {name:'fare',file_size:30,rva:'0x20',sha256:i?null:'1'.repeat(64)}]}}))
  const section=compareBuilds(...pair).groups.sections.rows[0]
  assert.deepEqual(makeCard(pair,'sections',section).review.refs.map(ref=>ref.state),['indexed','partial'])
  assert.throws(()=>makeCard([files[0],files[0]],'functions',row))
  assert.throws(()=>makeCard([files[0],{...files[1],project_id:'other'}],'functions',row))
})
test('mapped body checksums stay out of the notebook, Reader package, response and offline report',()=>{
  const pair=files.map((f,i)=>({...f,functions:[{...f.functions[0],body_sha256:'de'[i].repeat(64)}]}))
  const comparison=compareBuilds(...pair)
  const r=comparison.groups.functions.rows[0]
  assert.deepEqual(r.fields,['body'])
  const card=makeCard(pair,'functions',r)
  const doc=parseReview(JSON.stringify(packageReview(card,pair.map(()=>({state:'indexed'})))))
  assert.ok(doc.refs.every(ref=>ref.digest===null))
  const output=JSON.stringify([card,doc,offlineReport(doc),createFeedback(doc,'unresolved','Проверить'),
    functionCandidates(pair[0],r.name),functionCandidates(pair[1],r.name)])
  for(const key of ['d'.repeat(64),'e'.repeat(64),'body_sha256'])assert.ok(!output.includes(key))
})
test('reference key ordering is irrelevant and missing or resized functions invalidate old rows',()=>{
  const card=start(),reordered=structuredClone(card)
  reordered.review.refs=reordered.review.refs.map(ref=>Object.fromEntries(Object.entries(ref).reverse()))
  assert.equal(sameLocation(card,reordered),true)
  assert.equal(bindSide('demo',reordered,0,files[0],live,row).state,'indexed')
  const fn=files[0].functions[0]
  for(const functions of [[],[{...fn,size:42}],[{...fn,original_name:'new'}]]){
    assert.equal(bindSide('demo',card,0,{...files[0],functions},live,row).state,'stale')
  }
})

test('explicit selection among duplicate names is scoped to one side and survives index ordering',()=>{
  const base=files[1].functions[0]
  const duplicate={...files[1],functions:[base,{...base,address:'0x1000000000001040',signature:'int fee(int n)'}]}
  const pair=[files[0],duplicate],duplicateRow=compareBuilds(...pair).groups.functions.rows[0]
  const probe={...live,sha256:duplicate.sha256}
  const matches=functionCandidates(duplicate,'цена')
  assert.deepEqual(matches.map(c=>[c.rva,c.selectable]),[['0x1000',true],['0x1040',true]])
  assert.equal(duplicateRow.status,'unknown')
  assert.equal(bindSide('demo',start(),1,duplicate,probe,duplicateRow).state,'ambiguous')
  const chosen=makeCard(pair,'functions',duplicateRow,[null,'0x1040'])
  assert.deepEqual(chosen.manual,[false,true])
  assert.equal(chosen.review.refs[1].rva,'0x1040')
  assert.equal(bindSide('demo',chosen,1,duplicate,probe,duplicateRow).address,duplicate.functions[1].address)
  const reversed={...duplicate,functions:[...duplicate.functions].reverse()}
  assert.equal(bindSide('demo',chosen,1,reversed,probe,duplicateRow).address,duplicate.functions[1].address)
  assert.equal(bindSide('demo',chosen,1,files[1],probe,row).state,'stale')
  assert.equal(sameLocation(chosen,makeCard(pair,'functions',duplicateRow,[null,'0x1000'])),false)
  assert.throws(()=>makeCard(pair,'functions',duplicateRow,[null,'0x8888']),/candidate/)
  assert.throws(()=>makeCard(pair,'functions',duplicateRow,['0x1000',null]),/candidate/)
  const collision={...duplicate,functions:[...duplicate.functions,{name:'another',address:'0X1000000000001040'}]}
  assert.equal(functionCandidates(collision,'цена')[1].selectable,false)
  assert.equal(bindSide('demo',chosen,1,collision,probe,duplicateRow).state,'ambiguous')
  assert.throws(()=>makeCard([files[0],collision],'functions',duplicateRow,[null,'0x1040']),/candidate/)
  assert.ok(!('manual' in packageReview(chosen,[])))
})

const detail=(n=6)=>({
  name:'цена',address:files[0].functions[0].address,imagebase:files[0].metadata.imagebase,size:24,
  pseudocode:'int цена(int n) {\r\n  return n + '+n+';\r\n}',
  instructions:[{address:'0x1000000000001000',text:'add '+n},{address:'0x1000000000001004',text:'ret'}],
  annotation:{comment:'local note'}
})
const linked=(c,i,d)=>withDetail(c,i,{state:'indexed',address:files[i].functions[0].address},d)

test('cited lines round-trip through Reader with per-side consent and no local note or stamp',async()=>{
  const c=start(),sides=await Promise.all([linked(c,0,detail()),linked(c,1,detail(7))])
  const anchors=[anchorAt(sides[0],'Source',2),anchorAt(sides[1],'ASM',1)]
  assert.ok(anchors.every(a=>/^[a-f0-9]{64}$/.test(a.view)))
  assert.equal(anchors[1].instruction,'0x1000000000001000')
  c.review.decision='confirmed'
  const marked=setAnchors(c,anchors)
  assert.equal(marked.review.revision,2)
  assert.equal(marked.review.decision,'unresolved')
  assert.equal(setAnchors(marked,anchors),marked)
  assert.equal(checkAnchor(sides[0],anchors[0]).target.text,'  return n + 6;')
  assert.equal(checkAnchor(sides[1],anchors[1]).target.text,'add 7')
  const raw=JSON.stringify(packageReview(marked,sides))
  assert.doesNotMatch(raw,/excerpt|return|add 7|local note|file-a|0x1000000000001000|anchors/)
  assert.ok(!raw.includes(anchors[0].view))
  const selected=parseReview(JSON.stringify(packageReview(marked,sides,[false,true])))
  assert.ok(!('excerpt' in selected.refs[0]))
  assert.equal(selected.refs[1].excerpt,'ASM · 0x1000000000001000\nadd 7')
  const both=parseReview(JSON.stringify(packageReview(marked,sides,true)))
  assert.equal(both.refs[0].excerpt,'Source · L2\n  return n + 6;')
  assert.equal(both.refs[1].excerpt,selected.refs[1].excerpt)
  assert.doesNotMatch(offlineReport(both),/local note|file-b|\bret\b/)
  const feedback=createFeedback(both,'disputed','Проверить при n = 0')
  assert.doesNotMatch(JSON.stringify(feedback),/return|add 7|local note/)
  const imported=addFeedback(marked,feedback)
  assert.equal(imported.card.feedback.length,1)
  assert.equal(addFeedback(imported.card,feedback).status,'duplicate')
  const changed=setAnchors(imported.card,[null,null])
  assert.equal(changed.review.revision,3)
  assert.equal(changed.feedback[0].revision,2)
  assert.ok(!('anchors' in changed))
})

test('a changed view, shifted instruction, wrong owner or ambiguous address cannot confirm a citation',async()=>{
  const c=start(),side=await linked(c,0,detail())
  const source=anchorAt(side,'Source',2),asm=anchorAt(side,'ASM',2)
  const marked=setAnchors(c,[source,null])
  const changed=await linked(c,0,{...detail(),pseudocode:detail().pseudocode.replace('int n','short n')})
  assert.equal(targetAt('Source',changed.detail,2).text,targetAt('Source',side.detail,2).text)
  assert.deepEqual(checkAnchor(changed,source),{state:'stale',reason:'view'})
  const out=packageReview(marked,[changed],true)
  assert.equal(out.refs[0].state,'stale')
  assert.ok(!('excerpt' in out.refs[0]))
  const differentInstructions=await linked(c,0,detail(8))
  assert.equal(checkAnchor(differentInstructions,asm).state,'stale')
  const personal=await linked(c,0,{...detail(),annotation:{comment:'different'},pseudocode:detail().pseudocode.replaceAll('\r','')})
  assert.equal(checkAnchor(personal,source).state,'indexed')
  assert.equal(checkAnchor(personal,asm).state,'indexed')
  for(const changes of [{name:'other'},{address:'0x1000000000001001'},{size:25},{imagebase:'0x1'}]){
    const invalid=await linked(c,0,{...detail(),...changes})
    assert.deepEqual(invalid,{state:'stale'})
  }
  for(const invalid of [0,-1,1.1,4,Number.NaN])assert.equal(anchorAt(side,'Source',invalid),null)
  assert.equal(targetAt('Source',{...detail(),missing:true},1),null)
  assert.equal(targetAt('Source',{...detail(),clipped:true},3),null)
  assert.equal(targetAt('ASM',{...detail(),instructions:[...detail().instructions,...detail().instructions]},1),null)
  assert.equal(anchorAt(side,'Info',1),null)
  assert.equal(anchorAt({state:'missing'},'ASM',1),null)
  const long=await linked(c,0,{...detail(),pseudocode:'return '+'x'.repeat(1499)+';'})
  const huge=setAnchors(c,[anchorAt(long,'Source',1),null])
  assert.equal(packageReview(huge,[long],true).refs[0].excerpt,'Source · L1 · …')
})

test('Source context is local until that side and its surrounding lines are both selected',async()=>{
  const c=start()
  const rows=['int fee(int n) {','  int total;','  int k = 0;','  int keep = 1;','  int extra = 2;',
    '  if (n == 0) {','    total = 0;','  }','  else {','    total = (n - 1) / 11 + 1;',
    '  }','  return total;','}','', 'unrelated line']
  const sides=await Promise.all([linked(c,0,detail()),linked(c,1,{...detail(),pseudocode:rows.join('\r\n'),
    type_info:{data:'local types'},note:'local note',chat:'local chat'})])
  const anchors=[anchorAt(sides[0],'Source',2),anchorAt(sides[1],'Source',10)]
  const card=setAnchors(c,anchors)
  const share=(include,context)=>parseReview(JSON.stringify(packageReview(card,sides,include,context)))
  assert.ok(share(false,[true,true]).refs.every(r=>!r.excerpt))
  assert.deepEqual(share(true,true),share(true))
  assert.deepEqual(share(true,['true',1]),share(true))
  const one=share(true,[false,true])
  assert.equal(one.refs[0].excerpt,'Source · L2\n  return n + 6;')
  const expected='Source · L10 · L6–L13\n'+rows.slice(5,13).map((s,i)=>'L'+(i+6)+' '+s).join('\n')
  assert.equal(one.refs[1].excerpt,expected)
  assert.deepEqual(sourceContext(sides[1],anchors[1]),{first:6,last:13,excerpt:expected})
  const details=reportedReference(one.group,one.refs[1])
  assert.equal(details.location,'Source · L10')
  assert.equal(details.line,rows[9])
  assert.equal(details.context.rows[0],'L6   if (n == 0) {')
  assert.equal(share(true,[true,false]).refs[1].excerpt,'Source · L10\n'+rows[9])
  assert.ok(!share([true,false],[true,true]).refs[1].excerpt)
  assert.ok(!share([false,true],[true,true]).refs[0].excerpt)
  assert.equal(share(true,[true,true]).refs[0].excerpt,'Source · L2 · L1–L3\nL1 int цена(int n) {\nL2   return n + 6;\nL3 }')
  assert.ok(offlineReport(one,true).includes(expected))
  assert.doesNotMatch(offlineReport(one),/extra|unrelated|local note|local types|local chat/)
  assert.doesNotMatch(JSON.stringify(createFeedback(one,'unresolved','Проверить n = 0')),/total|excerpt|unrelated/)
  const next=await linked(c,1,{...detail(),pseudocode:rows.slice(0,13).join('\n')})
  assert.equal(sourceContext(next,anchors[1]),null)
  assert.equal(packageReview(card,[sides[0],next],true,[true,true]).refs[1].excerpt,undefined)
  assert.equal(sourceContext(sides[0],anchorAt(sides[0],'ASM',1)),null)
  assert.equal(sourceContext(sides[0],null),null)
})

test('Source windows stop before clipped, overlong, empty or noncontiguous text',async()=>{
  const c=start(),huge='x'.repeat(1500)
  const window=async(rows,line,clipped=false)=>{
    const side=await linked(c,0,{...detail(),pseudocode:rows.join('\n'),clipped})
    return sourceContext(side,anchorAt(side,'Source',line))
  }
  assert.equal(await window(['abc'],1),null)
  assert.equal(await window(['','abc',' '],2),null)
  assert.equal(await window(['abc','cut literal 4'],1,true),null)
  assert.equal(await window(['abc',huge],2),null)
  assert.equal(await window(['skip',huge,'abc',huge,'skip too'],3),null)
  const scope=await window(['skip',huge,'abc','answer','cut literal 4'],3,true)
  assert.deepEqual(scope,{first:3,last:4,excerpt:'Source · L3 · L3–L4\nL3 abc\nL4 answer'})
  const max=await window(Array.from({length:30},(_,i)=>'Test '+i),15)
  assert.equal(max.first,11)
  assert.equal(max.last,19)
  assert.ok(max.excerpt.length<=1500)
})

test('concurrent citations at the same revision keep both local locations',async()=>{
  const c=start(),side=await linked(c,0,detail())
  const base=openCard(empty(),c)
  const left={...base,cards:[setAnchors(c,[anchorAt(side,'Source',1),null])]}
  const right={...base,cards:[setAnchors(c,[anchorAt(side,'Source',2),null])]}
  const merged=mergeBooks(left,right,base)
  assert.deepEqual(merged.cards.map(card=>card.anchors[0].line),[1,2])
  assert.equal(merged.active,merged.cards[1].review.id)
})
test('no automatic behavioral conclusion or ambient data in JSON, opt-in excerpts, inert offline HTML',()=>{
  const c=start()
  c.review.interpretation='Моя оценка ☃ </pre><script>alert(1)</script>'
  c.review.example={origin:'prediction',input:'4',a:'5',b:'6',history:'private'}
  c.project='private'
  c.review.refs[0].path='private'
  const sides=files.map(()=>({state:'indexed',detail:{pseudocode:'code sample',annotation:'private'}}))
  const raw=JSON.stringify(packageReview(c,sides))
  const doc=parseReview(raw)
  assert.equal(doc.decision,'unresolved')
  assert.doesNotMatch(raw,/private|file-a|code sample|Две копии/)
  const opted=packageReview(c,[sides[0],{...sides[1],state:'stale'}],true)
  assert.equal(opted.refs[0].excerpt,'code sample')
  assert.ok(!('excerpt' in opted.refs[1]))
  assert.doesNotMatch(offlineReport(doc),/<script>|private|code sample/)
  assert.match(offlineReport(doc,true),/Независимая проверка/)
})
test('unanchored excerpts stop at complete lines before the UTF-16 limit or engine cut',()=>{
  const side=(pseudocode,clipped=false)=>({state:'indexed',detail:{pseudocode,clipped}})
  const c=start(),prefix='int fee(void) {\r\n'
  const doc=packageReview(c,[side(prefix+' '.repeat(1475)+'return 12000;'),side('return 1',true)],true)
  assert.equal(doc.refs[0].excerpt,'int fee(void) {\n…')
  assert.ok(!('excerpt' in doc.refs[1]))
  assert.deepEqual(parseReview(JSON.stringify(doc)),doc)
})
test('offline output keeps two named references, locale, consent and literal line text without remote links',()=>{
  const c=start()
  c.review.example={origin:'prediction',input:'<input>',a:'1',b:'2'}
  const view={state:'indexed',detail:{pseudocode:'if (x < 10 && y > 5) return x;'}}
  const doc=packageReview(c,[view,view],[true,false])
  const html=offlineReport(doc,true)
  assert.ok(html.startsWith('<!doctype html><html lang="ru">'))
  assert.match(html,/Непроверенный прогноз/)
  assert.match(html,/Открытый вопрос/)
  assert.match(html,/Фрагмент не передан/)
  assert.equal(html.match(/if \(x &lt; 10 &amp;&amp; y &gt; 5\)/g)?.length,1)
  assert.doesNotMatch(html,/<input>|<script|<iframe|<img|href="(?!#)/i)
  assert.match(html,/default-src 'none'/)
  for(const side of ['A','B']){
    assert.ok(html.includes('id="evidence-'+side+'"'))
    assert.ok(html.includes('href="#evidence-'+side+'"'))
  }
})
test('two tabs, old revision, same-ID correction and duplicate imports stay distinct',()=>{
  const a=start(),b=start()
  let book=openCard(empty(),a)
  book=openCard(book,b,true)
  assert.deepEqual(book.tabs,[a.review.id,b.review.id])
  const note=createFeedback(a.review,'disputed','Уточнить')
  const first=addFeedback(a,note)
  assert.equal(first.status,'conflict')
  assert.equal(addFeedback(first.card,note).status,'duplicate')
  const edited=addFeedback(first.card,{...note,text:'Другая версия'})
  assert.equal(edited.card.feedback.length,2)
  assert.throws(()=>addFeedback(b,note))
  assert.throws(()=>addFeedback(a,{...note,hashes:[...note.hashes].reverse()}))
  assert.throws(()=>addFeedback(a,{...note,revision:2}))
  a.review.revision=2
  assert.equal(addFeedback(a,note).status,'conflict')
})
test('two concurrent interpretations fork without assigning feedback to the wrong text',()=>{
  const base=openCard(empty(),start()),left=structuredClone(base),right=structuredClone(base)
  const a=left.cards[0],b=right.cards[0]
  a.review.revision=b.review.revision=2
  a.review.interpretation='first'
  b.review.interpretation='second'
  a.feedback.push(createFeedback(a.review,'confirmed','first only'))
  b.feedback.push(createFeedback(b.review,'disputed','second only'))
  const merged=mergeBooks(left,right,base)
  assert.deepEqual(merged.cards.map(c=>c.review.interpretation),['first','second'])
  assert.deepEqual(merged.cards.map(c=>c.feedback.map(f=>f.text)),[['first only'],['second only']])
  assert.notEqual(merged.active,left.active)
  assert.equal(merged.active,merged.cards[1].review.id)
  left.cards.push(...Array.from({length:127},start))
  assert.throws(()=>mergeBooks(left,right,base),/limit/)
  assert.equal(right.cards[0].review.interpretation,'second')
})
test('feedback on a shared revision keeps its original ID and appears only once after a fork',()=>{
  const c=start(),first=createFeedback(c.review,'confirmed','original')
  const base=openCard(empty(),addFeedback(c,first).card)
  const left=structuredClone(base),right=structuredClone(base)
  const reply=createFeedback(c.review,'disputed','second opinion')
  right.cards[0]=addFeedback(right.cards[0],reply).card
  for(const [side,text] of [[left,'one'],[right,'two']]){
    Object.assign(side.cards[0].review,{revision:2,interpretation:text})
  }
  const result=mergeBooks(left,right,base)
  assert.deepEqual(result.cards[0].feedback,[first,reply])
  assert.deepEqual(result.cards[1].feedback,[])
  assert.deepEqual(result.tabs,[result.cards[1].review.id,c.review.id])
  assert.equal(result.cards[1].review.decision,'unresolved')
})
test('position, pin and interpretation edits from separate windows survive an explicit merge',()=>{
  const base=openCard(openCard(empty(),start()),start(),true)
  const prose=structuredClone(base),position=structuredClone(base)
  prose.pins=[base.tabs[0]]
  position.pins=[base.tabs[1]]
  Object.assign(prose.cards[0].review,{revision:2,interpretation:'two ways'})
  Object.assign(position.cards[0],{zoom:19,scroll:[10,40],lines:[3,0],addresses:['0x100e','']})
  for(const merged of [mergeBooks(position,prose,base),mergeBooks(prose,position,base)]){
    assert.equal(merged.cards.length,2)
    assert.deepEqual(new Set(merged.pins),new Set(base.tabs))
    assert.equal(merged.cards[0].review.interpretation,'two ways')
    for(const field of ['zoom','scroll','lines','addresses'])assert.deepEqual(merged.cards[0][field],position.cards[0][field])
  }
})
test('data-only review exporter preserves SDK v1 results and rejects extra privileges',()=>{
  const json=readFileSync(new URL('../examples/review-export.json',import.meta.url),'utf8')
  const spec=parseReport(json),comparison=compareBuilds(...files)
  const older={...spec}
  delete older.exporter
  assert.deepEqual(runReport(spec,comparison),runReport(older,comparison))
  assert.equal(reportCatalog([{report:spec,enabled:false}])[0].enabled,false)
  for(const exporter of [null,{}, {...spec.exporter,output:'pdf'},{...spec.exporter,include:true},
    {...spec.exporter,path:'output'}, {...spec.exporter,format:'rmx-evidence-v2'}]){
    assert.throws(()=>parseReport(JSON.stringify({...spec,exporter})))
  }
})
