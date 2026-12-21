// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import test from 'node:test'
import {compareBuilds,parseReport,reportCatalog,runReport} from '../port/independent/web/release-diff.js'
import {firstDifference,makeCard,bindSide,openCard,addFeedback,mergeBooks,packageReview,offlineReport,sameLocation}
  from '../port/independent/web/review-model.js'
import {parseReview,createFeedback} from '../portable/web/build-review.js'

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

const files=['a','b'].map((letter,i)=>({id:'file-'+letter,project_id:'demo',name:'Две копии',status:'ready',
  size:1024,sha256:letter.repeat(64),metadata:{analysis_engine:'Engine v1',imagebase:'0x1000000000000000'},
  functions:[{name:'price',original_name:'цена',address:'0x1000000000001000',size:24}]}))
const row=compareBuilds(...files).groups.functions.rows[0]
const start=()=>makeCard(files,'functions',row)
const empty=()=>({revision:0,tabs:[],pins:[],active:null,cards:[]})
const live={state:'ok',sha256:files[0].sha256,engine:'Engine v1'}

test('two distinct 64-bit locations remain bound to the original records and version',()=>{
  const card=start()
  const bind=(file,probe=live,entry=row)=>bindSide('demo',card,0,file,probe,entry)
  assert.deepEqual(bind(files[0]),{state:'indexed',address:'0x1000000000001000'})
  assert.equal(card.review.refs[0].rva,'0x1000')
  assert.equal(bind({...files[0],project_id:'other'}).state,'missing')
  assert.equal(bind({...files[0],id:'other'}).state,'missing')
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
