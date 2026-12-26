// SPDX-License-Identifier: MIT
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createFeedback,parseReview,parseFeedback,reportedReference,reviewByteLimit} from './web/build-review.js'
import {digest} from './web/project.js'

const review=()=>({
  format:'rmx-evidence-v1',id:'54'.repeat(16),revision:2,group:'functions',item:'сумма 🎟',segment:'',
  refs:['a','b'].map(h=>({sha256:h.repeat(64),engine:'Studio fixture',rva:'0xffffffffffffffff',size:0,digest:null,state:'indexed'})),
  observation:'Разные контрольные суммы.',interpretation:'Нужно проверить оба результата.',
  decision:'unresolved',example:{origin:'prediction',input:'5',a:'12',b:'12'}
})
const read=doc=>parseReview(JSON.stringify(doc))
const reply=doc=>parseFeedback(JSON.stringify(doc))

test('both build references survive a Unicode round trip without assuming behavior',async()=>{
  const a=await digest(new Blob(['x + 7']))
  const b=await digest(new Blob(['7 + x']))
  const doc=review()
  doc.refs[0].sha256=a
  doc.refs[1].sha256=b
  assert.notEqual(a,b)
  assert.deepEqual(read(doc),doc)
  assert.equal(doc.example.a,doc.example.b)
  for(const origin of ['user','fixture','prediction']){
    doc.example={origin,input:'2',a:'9',b:'10'}
    assert.deepEqual(read(doc),doc)
  }
  doc.refs[1].sha256=a
  doc.example=null
  assert.deepEqual(read(doc),doc)
})

test('incomplete reports stay incomplete, excerpts remain optional and engine names can be absent',()=>{
  for(const group of ['functions','sections','imports','exports']){
    for(const state of ['missing','ambiguous','partial','stale']){
      const doc=review()
      doc.group=group
      Object.assign(doc.refs[0],{engine:'',rva:null,size:null,state})
      Object.assign(doc.refs[1],{digest:'c'.repeat(64),excerpt:'return 42;\r\n'})
      assert.deepEqual(read(doc),doc)
      assert.ok(!('excerpt' in read(doc).refs[0]))
    }
  }
})

test('Reader labels author-provided locations without inferring a verified match',()=>{
  const ref=review().refs[0]
  for(const [location,line] of [['Source · L17','  return 6;'],['ASM · 0xffffffffffffffff','add 6']] ){
    const item={...ref,excerpt:location+'\n'+line}
    assert.deepEqual(reportedReference('functions',item),{state:'indexed',location,line})
    assert.deepEqual(reportedReference('functions',{...item,state:'stale'}),{state:'stale',location,line})
    assert.equal(reportedReference('sections',item).location,null)
    assert.equal(reportedReference('functions',{...item,rva:null}).state,'partial')
    assert.equal(reportedReference('functions',{...item,engine:' '}).state,'partial')
    assert.deepEqual(reportedReference('functions',{...ref,excerpt:location+' · …'}),{state:'indexed',location,line:null})
  }
  assert.equal(reportedReference('sections',ref).state,'partial')
  assert.equal(reportedReference('sections',{...ref,digest:'8'.repeat(64)}).state,'indexed')
  for(const excerpt of ['Source · L0\nfoo','ASM · 0x10000000000000000\nfoo','Source · L1\nfoo\nbar','plain text']){
    assert.equal(reportedReference('functions',{...ref,excerpt}).location,null)
  }
})

test('Reader preserves the v1 excerpt and only labels complete consecutive Source ranges',()=>{
  const doc=review(),ref=doc.refs[0]
  const rows=['L8 if (n == 0) {','L9   return 0;','L10 }','L11 ','L12 return n - 1;']
  const excerpt=['Source · L12 · L8–L12',...rows].join('\r\n')
  ref.excerpt=excerpt
  assert.deepEqual(read(doc),doc)
  const reported=reportedReference('functions',ref)
  assert.deepEqual(reported,{state:'indexed',location:'Source · L12',line:'return n - 1;',
    context:{cited:12,first:8,last:12,rows}})
  assert.equal(reportedReference('functions',{...ref,rva:null}).state,'partial')
  assert.equal(reportedReference('functions',{...ref,state:'stale'}).state,'stale')
  assert.equal(reportedReference('imports',ref).location,null)
  for(const value of [excerpt.replace('L8 if','L9 if'),excerpt.replace('L11 ','L12 '),
    excerpt.replace('L12 ·','L7 ·'),excerpt.replace('L12 ·','L13 ·'),
    excerpt.replace('L8–L12','L9–L12'),excerpt.replace('return n - 1;',''),
    excerpt.replace('Source','ASM'),excerpt+'\nL13 x',excerpt+'\n',excerpt.replace('if','x\ry'),
    'Source · L1 · L1–L1\nL1 x','Source · L1 · L1–L6\nL1 x\nL2 y\nL3 z\nL4 a\nL5 b\nL6 c']){
    const record=reportedReference('functions',{...ref,excerpt:value})
    assert.equal(record.location,null)
    assert.equal(record.context,undefined)
  }
})

test('version, shape, numeric boundaries, identities and Unicode are checked at import',()=>{
  const doc=review()
  for(const change of [{id:doc.id.toUpperCase().replace('5','A')},{id:1},{revision:0},{revision:2.5},{revision:2**53},
    {format:'rmx-evidence-v2'},{format:'rmx-feedback-v1'},{group:'other'},{decision:'verified'},
    {item:'   '},{item:'a'.repeat(513)},{segment:'a'.repeat(129)},{interpretation:'x'.repeat(6001)},
    {interpretation:'\ud800'},{observation:'\u0000'},{observation:'я'.repeat(2001)},{refs:[doc.refs[0]]},
    {refs:[...doc.refs,doc.refs[0]]},{refs:[null,null]},{refs:[0,0]},{path:'local'},{history:[]},
    {example:{...doc.example,origin:'inferred'}},{example:{...doc.example,b:1}},{example:{...doc.example,input:'x'.repeat(501)}}])
    assert.throws(()=>read({...doc,...change}))
  for(const change of [{data:'bytes'},{sha256:'a'.repeat(63)},{sha256:'z'.repeat(64)},{size:-1},{size:1.1},
    {rva:'0x10000000000000000'},{rva:0},{state:'verified'},{digest:''},{engine:'x'.repeat(129)},
    {excerpt:'x'.repeat(1501)},{excerpt:null},{digest:doc.refs.map(r=>r.sha256)}])
    assert.throws(()=>read({...doc,refs:[{...doc.refs[0],...change},doc.refs[1]]}))
  assert.throws(()=>parseReview('{"format":'))
  assert.throws(()=>parseReview({}))
  assert.throws(()=>parseReview(JSON.stringify(doc).replace('{','{"__proto__":{},')))
})

test('size limit counts UTF-8 bytes, including whitespace and non-ASCII content',()=>{
  const json=JSON.stringify(review())
  const bytes=Buffer.byteLength(json)
  const exact=json+' '.repeat(reviewByteLimit-bytes)
  assert.ok(exact.length<reviewByteLimit)
  assert.deepEqual(parseReview(exact),review())
  assert.throws(()=>parseReview(exact+' '))
})

test('a reply retains only decision, IDs, ordered hashes, base revision and text',()=>{
  const doc=review()
  doc.refs[0].excerpt='private code'
  const text='Проверьте также x = 6. 👍'
  const ids=new Set()
  for(const decision of ['confirmed','disputed','unresolved']){
    const feedback=createFeedback(doc,decision,text)
    assert.ok(!ids.has(feedback.id))
    ids.add(feedback.id)
    assert.deepEqual(reply(feedback),{format:'rmx-feedback-v1',id:feedback.id,reviewId:doc.id,revision:2,
      decision,text,hashes:doc.refs.map(x=>x.sha256)})
    assert.doesNotMatch(JSON.stringify(feedback),/private|Studio|предположение|excerpt|interpretation/)
  }
  assert.equal(doc.decision,'unresolved')
})

test('invalid replies never reach merge code',()=>{
  const doc=review()
  assert.throws(()=>createFeedback(doc,'confirmed',' \n\t'))
  assert.throws(()=>createFeedback(doc,'verified','No proof'))
  assert.throws(()=>createFeedback({...doc,revision:-1},'disputed','No proof'))
  const feedback=createFeedback(doc,'disputed','Т'.repeat(4000))
  for(const change of [{text:' '},{text:'A'.repeat(4001)},{decision:'accepted'},{revision:1.3},{id:''},
    {reviewId:null},{hashes:[feedback.hashes[0]]},{hashes:[null,null]},{hashes:[...feedback.hashes,'']},
    {format:'rmx-feedback-v2'},{refs:doc.refs},{project_id:'other'},{excerpt:'text'}])
    assert.throws(()=>reply({...feedback,...change}))
  assert.throws(()=>parseFeedback(JSON.stringify(feedback)+' '.repeat(reviewByteLimit)))
})
