// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  lessons, buildExercise, gradeExercise, recordAnswer, nextTask,
  normalizeProgress, emptyProgress, mergeProgress, openSession,
  readLessonDocument, lessonDocument, pendingPractice, settlePractice,
} from '../port/independent/web/playground.js'

const answers={
  receipt:['380','300','305'],
  branch:['100','90','130'],
  types:['text-join','number-sum','text-sum'],
  calls:['280','210','300'],
  loop:['6','2','9'],
  format:['2-07 09:05','12-34 16:45','7-01 00:00'],
}
const at=(lesson,exercise=0)=>({...emptyProgress(),lesson,exercise})
const saved=(progress=emptyProgress(),revision=1)=>({progress,revision})

test('18 fixed tasks have unique indices, correct answers and valid line references',()=>{
  assert.deepEqual(lessons.map(item=>item.id),Object.keys(answers))
  const indices=[]
  for (const [lesson,expected] of Object.entries(answers)) expected.forEach((answer,index)=>{
    const task=buildExercise(lesson,index)
    assert.equal(task.answer,answer)
    assert.equal(gradeExercise(task,answer).state,'correct')
    assert.ok(task.summary.length && task.hint.length && task.trace.length)
    for (const step of task.trace) assert.ok(task.code[step.line-1] && step.formula && step.why)
    indices.push(task.index)
  })
  assert.deepEqual(indices,Array.from({length:18},(_,i)=>i))
})

test('receipt distinguishes repeated fees, omitted fees and an incorrect number of tickets',()=>{
  const task=buildExercise('receipt',0)
  assert.match(gradeExercise(task,'420').message,/один раз/)
  assert.match(gradeExercise(task,'360').message,/добавлен ли сбор/)
  assert.match(gradeExercise(task,'140').message,/один билет/)
  assert.equal(gradeExercise(task,' 00380 ').state,'correct')
  for (const text of ['','+380','3*120+20','38e1','380.0',380,'99'.repeat(500),'1\n2','-1','0x17c']) {
    assert.equal(gradeExercise(task,text).state,'invalid')
  }
})

test('a threshold is inclusive, and only the chosen branch occurs in the explanation',()=>{
  for (let count=1;count<=9;count++) for (let limit=2;limit<=9;limit++) {
    const task=buildExercise('branch',0,[count,limit,95])
    const discount=count>=limit
    assert.equal(task.answer,discount?'75':'95')
    assert.deepEqual(task.trace.map(t=>t.line),[1,discount?2:4,5])
    assert.deepEqual(task.skipped,[discount?4:2])
  }
  assert.equal(buildExercise('branch',0,[2,2,20]).answer,'0')
})

test('Conditions distinguishes the else label from skipped statements in both languages',()=>{
  for(const locale of ['en','ru'])for(const count of [3,4,5,3]){
    const task=buildExercise('branch',1,[count,4,90],locale)
    const active=count<4
    assert.equal(task.branchLabel.line,3)
    assert.equal(task.branchLabel.active,active)
    assert.equal(task.code[task.branchLabel.line-1],'else:')
    assert.equal(task.trace[1].line,active?4:2)
    assert.match(task.trace[1].why,active?/else/:/if/)
    assert.equal(task.answer,active?'90':'70')
  }
})

test('strings, numeric addition and conversion to text each have one correct choice',()=>{
  for (const a of [1,2,19,99]) for (const b of [0,5,11,99]) for (const i of [0,1,2]){
    const task=buildExercise('types',i,[a,b])
    const correct=task.options.filter(item=>gradeExercise(task,item.id).state==='correct')
    assert.equal(correct.length,1)
    assert.equal(new Set(task.options.map(option=>option.value)).size,4)
    assert.equal(correct[0].value,['"'+a+b+'"',String(a+b),'"'+(a+b)+'"'][i])
    assert.equal(gradeExercise(task,'').state,'invalid')
    assert.equal(gradeExercise(task,'<code>').state,'invalid')
  }
  assert.match(gradeExercise(buildExercise('types',0),'number-join').message,/тип/)
})

test('two calls have their own parameters and the loop reports each of four inputs',()=>{
  const calls=buildExercise('calls',0,[6,0,100])
  assert.equal(calls.answer,'600')
  assert.deepEqual(calls.trace.map(row=>row.line),[1,3,2,4,2,5])
  assert.match(calls.trace[4].formula,/b = 0$/)
  for (const values of [[0,0,0,0],[7,0,9,5],[9,9,9,9]]) {
    const task=buildExercise('loop',0,values)
    assert.equal(task.answer,String(values.reduce((a,b)=>a+b,0)))
    assert.deepEqual(task.trace.filter(t=>t.line===3).map(row=>row.index),[0,1,2,3])
    assert.equal(task.trace.length,10)
  }
})

test('ticket spacing and padding are exact, even for midnight',()=>{
  const task=buildExercise('format',2)
  assert.equal(task.answer,'7-01 00:00')
  for (const invalid of ['','ABC','"7-01 00:00"','7-01\n00:00','7-01\t00:00','😀']) {
    assert.equal(gradeExercise(task,invalid).state,'invalid')
  }
  for (const wrong of ['7-1 00:00','7-01 0:00',' 7-01 00:00','7-01  00:00','7-01 00:00 ']) {
    assert.equal(gradeExercise(task,wrong).state,'wrong')
  }
  assert.equal(buildExercise('format',0,[99,99,23,59]).answer,'99-99 23:59')
})

test('only in-range integer practice settings are accepted, and they cannot earn course credit',()=>{
  for (const item of lessons) {
    const defaults=item.fields.map(f=>f.min)
    for (const i of [0,1,2]) {
      assert.ok(buildExercise(item.id,i,defaults))
      assert.ok(buildExercise(item.id,i,item.fields.map(f=>f.max)))
      assert.throws(()=>recordAnswer({...at(item.id,i),inputs:defaults},answers[item.id][i]))
      item.fields.forEach((f,k)=>{
        for (const bad of [f.min-1,f.max+1,1.5,NaN,Infinity,String(f.min),false,null]) {
          const values=defaults.slice()
          values[k]=bad
          assert.throws(()=>buildExercise(item.id,i,values))
          assert.throws(()=>normalizeProgress({...at(item.id,i),inputs:values}))
        }
      })
      assert.throws(()=>buildExercise(item.id,i,[...defaults,0]))
    }
  }
})

test('grading ignores invalid input, counts valid misses, never double credits and limits attempt counters',()=>{
  const p=emptyProgress()
  assert.deepEqual(recordAnswer(p,'3+3').progress,p)
  const first=recordAnswer(p,'42').progress
  const second=recordAnswer(first,'380').progress
  assert.equal(first.attempts[0],1)
  assert.deepEqual(first.completed,[])
  assert.deepEqual(second.completed,[0])
  assert.equal(second.attempts[0],2)
  second.attempts[0]=9999
  assert.deepEqual(recordAnswer(second,'380').progress,second)
  assert.deepEqual(p,emptyProgress())
})

test('course progression skips completed tasks, wraps around, and terminates at 18',()=>{
  let progress=at('loop',2)
  for (let i=0;i<18;i++) {
    progress=recordAnswer(progress,answers[progress.lesson][progress.exercise]).progress
    assert.equal(progress.completed.length,i+1)
    const next=nextTask(progress)
    if (i<17) {
      assert.ok(next)
      progress={...progress,...next}
    } else assert.equal(next,null)
  }
  assert.deepEqual(progress.completed,Array.from({length:18},(_,i)=>i))
})

test('invalid persisted progress cannot be mistaken for new or completed work',()=>{
  for (const override of [
    {lesson:'other'},{format:'rmx.playground/2'},{exercise:3},{exercise:-1},{attempts:Array(17).fill(0)},
    {completed:[0,0]},{completed:[18]},{completed:[true]},{completed:[-1]},{inputs:['1','2','3']},
    {inputs:[300]},{attempts:Array(18).fill(10000)},{attempts:Array(18).fill(1.1)},
    {attempts:new Array(18)},{answer:'not stored'},
  ]) assert.throws(()=>normalizeProgress({...emptyProgress(),...override}))
})

test('combination is idempotent and keeps completions, highest counts and local settings',()=>{
  const p=recordAnswer(emptyProgress(),'380').progress
  const local=recordAnswer(at('loop',1),'2').progress
  local.inputs=[0,0,2,3]
  local.attempts[0]=3
  const merged=mergeProgress(p,local)
  assert.deepEqual(merged.completed,[0,13])
  assert.equal(merged.attempts[0],3)
  assert.deepEqual(merged.inputs,local.inputs)
  assert.deepEqual(mergeProgress(p,merged),merged)
  assert.equal(merged.lesson,'loop')
})

const settle=()=>new Promise(resolve=>setImmediate(resolve))
const deferred=()=>{
  let resolve
  const promise=new Promise(done=>{resolve=done})
  return {resolve,promise}
}

test('no project keeps a temporary session without a single API call',async()=>{
  let calls=0
  const ctx={api:()=>{calls++}}
  const s=openSession(ctx)
  const unsubscribe=s.subscribe(()=>{})
  assert.equal(s.state.status,'local')
  s.update(recordAnswer(s.state.progress,'380').progress)
  unsubscribe()
  assert.deepEqual(openSession(ctx).state.progress.completed,[0])
  assert.equal(calls,0)
})

test('destroying a view flushes its latest numbers, with a single in-flight write across quick remounts',async()=>{
  const held=deferred(), posts=[]
  let reads=0,active=0,maxActive=0,remote={revision:0,progress:null}
  const ctx={projectId:'lesson A',api:async(path,options)=>{
    assert.equal(path,'/projects/lesson%20A/playground')
    if (options.method==='GET') {reads++;return remote}
    assert.equal(options.method,'PUT')
    const payload=JSON.parse(options.body)
    posts.push(payload)
    active++
    maxActive=Math.max(maxActive,active)
    if (posts.length===1) await held.promise
    active--
    assert.equal(payload.revision,remote.revision)
    remote=saved(payload.progress,remote.revision+1)
    return remote
  }}
  const s=openSession(ctx)
  const detach=s.subscribe(()=>{})
  await settle()
  assert.equal(s.state.status,'saved')
  assert.equal(posts.length,0)
  s.update(recordAnswer(s.state.progress,'380').progress)
  detach()
  assert.equal(s.state.status,'saving')
  const second=openSession(ctx)
  const close=second.subscribe(()=>{})
  assert.equal(second,s)
  second.update({...second.state.progress,exercise:1,inputs:[3,75,0]})
  second.update({...second.state.progress,exercise:1,inputs:[6,75,0]})
  close()
  held.resolve()
  await settle()
  assert.equal(maxActive,1)
  assert.equal(posts.length,2)
  assert.equal(reads,1)
  assert.equal(s.state.revision,2)
  const third=openSession(ctx)
  const stop=third.subscribe(()=>{})
  await settle()
  assert.equal(reads,2)
  assert.deepEqual(third.state.progress.inputs,[6,75,0])
  assert.deepEqual(third.state.progress.completed,[0])
  assert.deepEqual(Object.keys(posts[1].progress).sort(),['attempts','completed','exercise','format','inputs','lesson'])
  stop()
})

test('temporary write failure preserves the draft and retries only explicitly',async()=>{
  let count=0
  const s=openSession({projectId:'x',api:async(_,options)=>{
    if (options.method==='GET') return saved()
    if (++count===1) throw Error('offline')
    return saved(JSON.parse(options.body).progress,2)
  }})
  const stop=s.subscribe(()=>{})
  await settle()
  s.update(at('calls',2))
  await s.flush()
  assert.equal(s.state.status,'save-error')
  s.update(at('types',2))
  await s.flush()
  assert.equal(count,1)
  await s.retry()
  assert.equal(s.state.status,'saved')
  assert.equal(s.state.progress.lesson,'types')
  stop()
})

test('a conflict does not overwrite another window before the learner requests a merge',async()=>{
  let reads=0,count=0
  const api=async(_,options)=>{
    if (options.method==='GET') return ++reads===1?saved():saved(recordAnswer(at('branch',0),'100').progress,2)
    if (++count===1) throw Object.assign(Error('changed'),{status:409})
    const change=JSON.parse(options.body)
    assert.equal(change.revision,2)
    return saved(change.progress,3)
  }
  const s=openSession({projectId:'y',api})
  const stop=s.subscribe(()=>{})
  await settle()
  s.update(recordAnswer(emptyProgress(),'380').progress)
  await s.flush()
  assert.equal(s.state.status,'conflict')
  assert.equal(count,1)
  assert.equal(reads,1)
  s.update({...s.state.progress,exercise:1})
  await s.retry()
  await settle()
  assert.equal(count,2)
  assert.equal(s.state.status,'saved')
  assert.deepEqual(s.state.progress.completed,[0,3])
  assert.equal(s.state.progress.exercise,1)
  stop()
})

test('corrupt service response blocks changes until a verified revision is loaded',async()=>{
  let attempts=0
  const s=openSession({projectId:'bad',api:async(_,options)=>{
    assert.equal(options.method,'GET')
    return ++attempts===1?saved({...emptyProgress(),inputs:[9]}):saved(at('calls'),8)
  }})
  const stop=s.subscribe(()=>{})
  await settle()
  assert.equal(s.state.status,'read-error')
  s.update(emptyProgress())
  assert.equal(s.state.progress,null)
  await s.retry()
  assert.equal(s.state.progress.lesson,'calls')
  assert.equal(s.state.revision,8)
  stop()
})

test('a mismatched write receipt is never shown as saved',async()=>{
  const session=openSession({projectId:'mismatch',api:async(_,options)=>
    options.method==='GET'?saved():saved(at('loop',0),2)})
  const stop=session.subscribe(()=>{})
  await settle()
  session.update(at('types',1))
  await session.flush()
  assert.equal(session.state.status,'save-error')
  assert.equal(session.state.progress.lesson,'types')
  assert.equal(session.state.revision,1)
  stop()
})

test('a delayed read cannot populate another project or a destroyed view',async()=>{
  const slow=deferred()
  const api=path=>path.includes('/slow/')?slow.promise:Promise.resolve(saved(at('types',1),5))
  const first=openSession({projectId:'slow',api})
  let updates=0
  const detach=first.subscribe(()=>updates++)
  detach()
  const second=openSession({projectId:'fast',api})
  const finish=second.subscribe(()=>{})
  await settle()
  slow.resolve(saved(at('calls',2),4))
  await settle()
  assert.equal(updates,0)
  assert.equal(second.state.progress.lesson,'types')
  assert.equal(second.state.revision,5)
  finish()
})

test('portable course file excludes unrelated fields and rejects full projects',()=>{
  const original={...recordAnswer(emptyProgress(),'380').progress,inputs:[2,5,0]}
  const json=lessonDocument(original)
  const portable=JSON.parse(json)
  assert.deepEqual(Object.keys(portable.layout),['rmxPlaygroundV1'])
  assert.deepEqual(portable.binaries,[])
  assert.equal(portable.pipeline,null)
  assert.deepEqual(readLessonDocument('\ufeff'+json),original)
  for(const bad of [{...portable,binaries:[{}]},{...portable,pipeline:{}},{...portable,layout:{}},
    {...portable,layout:{rmxPlaygroundV1:{revision:'1',progress:original}}},null,[]])
    assert.throws(()=>readLessonDocument(JSON.stringify(bad)))
  assert.throws(()=>readLessonDocument(' '.repeat(65536)+json))
  assert.throws(()=>readLessonDocument('{'))
  assert.throws(()=>lessonDocument({...original,source:'not portable'}))
})

test('temporary progress is protected until the latest revision was explicitly exported',()=>{
  const api=()=>{throw Error('Unexpected write')}
  const session=openSession({api})
  assert.deepEqual(pendingPractice(api),{temporary:false,projects:0})
  const first=recordAnswer(session.state.progress,'380').progress
  session.update(first)
  assert.equal(pendingPractice(api).temporary,true)
  session.update({...first,exercise:1,inputs:[3,75,0]})
  session.markExported(first)
  assert.equal(pendingPractice(api).temporary,true)
  session.markExported(session.state.progress)
  assert.equal(pendingPractice(api).temporary,false)
  assert.deepEqual(session.state.progress.completed,[0])
})

test('project export waits through in-flight and coalesced writes without exporting another project',async()=>{
  const held=deferred()
  const posted=[]
  const api=async(path,request)=>{
    if(request.method==='GET')return {progress:null,revision:0}
    const change=JSON.parse(request.body)
    posted.push(change.progress)
    if(!change.revision)await held.promise
    return saved(change.progress,change.revision+1)
  }
  const session=openSession({projectId:'a',api})
  const off=session.subscribe(()=>{})
  await settle()
  session.update(recordAnswer(emptyProgress(),'380').progress)
  const saving=settlePractice(api,'a')
  await settlePractice(api,'b')
  assert.equal(session.state.status,'saving')
  session.update({...session.state.progress,inputs:[4,5,0]})
  off()
  assert.equal(pendingPractice(api).projects,1)
  held.resolve()
  await saving
  assert.equal(pendingPractice(api).projects,0)
  assert.equal(posted.length,2)
  assert.deepEqual(posted[1].inputs,[4,5,0])
})

test('project export rejects a conflicting progress save and keeps the local copy',async()=>{
  const api=async(_,request)=>{
    if(request.method==='GET')return {progress:null,revision:0}
    throw Object.assign(Error('stale'),{status:409})
  }
  const session=openSession({projectId:'lesson',api})
  const off=session.subscribe(()=>{})
  await settle()
  session.update(recordAnswer(emptyProgress(),'380').progress)
  await assert.rejects(settlePractice(api,'lesson'),/Прогресс уроков/)
  off()
  await assert.rejects(settlePractice(api,'lesson'),/Прогресс уроков/)
  assert.equal(pendingPractice(api).projects,1)
  assert.equal(session.state.status,'conflict')
  assert.deepEqual(openSession({projectId:'lesson',api}).state.progress.completed,[0])
})
