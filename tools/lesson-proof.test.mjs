// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {checkLessonRecord} from './lesson-proof.mjs'
import {
  lessonSwatches, lessonTrace, lessonReport, lessonSource, verifyLessonEvidence, compareLesson
} from '../port/independent/web/playground-lab.js'

import {
  lessonCatalog, buildExercise, gradeExercise, recordAnswer, emptyProgress,
  lessonDocument, readLessonDocument
} from '../port/independent/web/playground.js'
import {runLesson} from '../port/independent/web/lessons.js'
import {createWorksheet,checkWorksheet,worksheetNames} from '../port/independent/web/worksheet.js'

test('two reviewed originals agree with the embedded compiler and classroom records',()=>{
  const data=checkLessonRecord()
  for(const id of ['pixel','poster']) {
    const example=data.examples[id]
    assert.deepEqual(lessonSource(id),example)
    assert.equal(example.observations.length,12)
    for(const {inputs,output} of example.observations) {
      for(const lang of ['ru','en']) {
        const result=lessonTrace(id,inputs,lang)
        assert.equal(result.output,output)
        assert.equal(result.observed,true)
        assert.ok(result.steps.every(step=>step.verified))
        assert.deepEqual(result.steps.flatMap(step=>step.ir).map(row=>row.text),example.instructions.map(row=>row.text))
        assert.equal(result.compiler,data.compiler)
      }
    }
  }
})

test('the sunset has four reproducible teaching colors and an integer boundary',()=>{
  const swatches=lessonSwatches()
  assert.deepEqual(swatches.map(values=>lessonTrace('pixel',values).output),[157,211,115,46])
  assert.ok(swatches.every(values=>lessonTrace('pixel',values).observed))
  assert.deepEqual(swatches[0],[240,130,75])
  const sky=lessonTrace('pixel',swatches[0])
  assert.equal(sky.steps[3].equation,'1575 ÷ 10 → 157')
  assert.match(sky.steps[3].why,/157\.5/)
  assert.match(lessonTrace('pixel',swatches[0],'ru').steps[3].why,/157,5/)
  assert.equal(lessonTrace('pixel',[240,131,75]).output,158)
  swatches[0][0]=0
  assert.deepEqual(lessonSwatches()[0],[240,130,75])
})

test('an unrecorded input with a recorded output still has no matching run',()=>{
  const actual=lessonTrace('pixel',[241,130,75])
  assert.equal(actual.output,157)
  assert.equal(actual.observed,false)
  const report=lessonReport('pixel',[241,130,75],156)
  assert.match(report,/No matching recorded C run/)
  assert.match(report,/Prediction = 156/)
  assert.doesNotMatch(report,/A recorded C run has/)
  assert.equal(lessonTrace('poster',[180,157]).observed,false)
})

test('a one-unit change can survive as a different sum and vanish in integer division',()=>{
  const inputs=[240,131,75],now=[240,132,75]
  const pair=compareLesson('pixel',inputs,now)
  assert.equal(pair.before.output,158)
  assert.equal(pair.after.output,158)
  assert.equal(pair.before.observed,true)
  assert.equal(pair.after.observed,false)
  assert.equal(pair.first,1)
  assert.equal(pair.same,true)
  assert.match(pair.why,/1581.*1587.*same whole part/)
  assert.equal(pair.before.steps[1].ref.line,5)
  assert.equal(pair.after.steps[1].ref.line,5)
  assert.match(compareLesson('pixel',inputs,now,'ru').why,/целая часть/)
  const report=lessonReport('pixel',now,158,'en',inputs)
  assert.match(report,/First change at step 2/)
  assert.match(report,/First · 131 × 6 = 786 \(pixel\.c:5\)/)
  assert.match(report,/Current · 132 × 6 = 792 \(pixel\.c:5\)/)
  assert.match(report,/First · 240, 131, 75 → 158 · Matches a recorded C run/)
  assert.match(report,/No matching recorded C run/)
  assert.doesNotMatch(report,/https?:|file:|\/Users\//)
  assert.doesNotMatch(lessonReport('pixel',now,158),/Compare two inputs/)
  inputs[1]=99
  now[1]=0
  assert.equal(pair.before.inputs[1],131)
  assert.equal(pair.after.inputs[1],132)
})

test('input comparison distinguishes equal inputs, cancellation, blue changes and both cutoff directions',()=>{
  const original=[240,130,75]
  for(const [other,first,same,why] of [
    [original,-1,true,/inputs match/],
    [[242,129,75],0,true,/cancel out/],
    [[240,130,82],2,false,/157 to 158/],
    [[240,131,75],1,false,/1575 to 1581/],
  ]) {
    const pair=compareLesson('pixel',original,other)
    assert.equal(pair.first,first)
    assert.equal(pair.same,same)
    assert.match(pair.why,why)
  }
  for(const [before,after,line,match] of [
    [[157,157],[157,158],7,/White becomes black/],
    [[157,158],[157,157],5,/Black becomes white/],
    [[157,158],[157,159],7,/both are black/],
    [[157,157],[157,156],5,/both are white/]
  ]) {
    const pair=compareLesson('poster',before,after)
    assert.equal(pair.first,0)
    assert.match(pair.why,match)
    assert.equal(pair.after.steps[1].ref.line,line)
    assert.equal(pair.after.steps[1].ir[0].verified,false)
    const report=lessonReport('poster',after,null,'ru',before)
    assert.match(report,/Первое изменение на шаге 1/)
    assert.match(report,/нет строки  %\. = select/)
    assert.doesNotMatch(report,/poster\.c:0/)
  }
  assert.throws(()=>lessonReport('poster',[157,157],0,'ru',['invalid',123]),RangeError)
  assert.throws(()=>compareLesson('poster',original,[157,157]),RangeError)
})

test('a new trace cannot inherit edited source, references or recorded values',()=>{
  const valid=lessonTrace('pixel',[240,130,75]).steps[0].ref
  assert.ok(verifyLessonEvidence('pixel',valid))
  assert.equal(verifyLessonEvidence('poster',valid),false)
  for(const change of [null,undefined,{},...[
    {file:'other.c'},{sha256:'obsolete'},{text:'sample'},{line:0},{line:-1},{line:5},{line:'4'},{line:4.25},{line:50}
  ].map(part=>({...valid,...part}))])assert.equal(verifyLessonEvidence('pixel',change),false)
  const source=lessonSource('pixel')
  source.source+='\n// changed'
  source.observations[0].output=99
  source.instructions[0].line=9
  assert.equal(verifyLessonEvidence('pixel',valid,source.source),false)
  assert.equal(lessonTrace('pixel',[240,130,75]).observed,true)
  assert.equal(lessonTrace('pixel',[240,130,75]).steps[0].ir[0].ref.line,4)
})

test('compiler selection with no debug line is not asserted to have a citation',()=>{
  for(const gray of [0,156,157,158,255]) {
    const trace=lessonTrace('poster',[gray,157])
    assert.equal(trace.output,gray>=157?255:0)
    const pick=trace.steps[1]
    assert.equal(pick.ref.line,gray>=157?5:7)
    assert.equal(pick.ir[0].verified,false)
    assert.equal(pick.ir[0].ref,null)
    const report=lessonReport('poster',[gray,157],null)
    assert.match(report,/unmapped  %\. = select/)
    assert.doesNotMatch(report,/poster\.c:0/)
  }
})

test('the arithmetic is direct, bounded and monotone on all neutral grays',()=>{
  for(let value=0;value<=255;value++) {
    assert.equal(lessonTrace('pixel',[value,value,value]).output,value)
    for(const cutoff of [0,value,Math.min(255,value+1),255]) {
      assert.equal(lessonTrace('poster',[value,cutoff]).output,value<cutoff?0:255)
    }
  }
  for(const red of [0,1,42,110,255])for(const green of [0,13,100,141,255])for(const blue of [0,1,45,213,255]) {
    const expected=Math.trunc((red*3+green*6+blue)/10)
    assert.equal(lessonTrace('pixel',[red,green,blue]).output,expected)
  }
})
test('invalid data cannot produce observations or inject text into notes',()=>{
  for(const bad of [null,NaN,Infinity,-1,256,1.2,'255',{},[],true]) {
    assert.throws(()=>lessonTrace('poster',[0,bad]),RangeError)
    assert.throws(()=>lessonReport('pixel',[0,bad,255],null),RangeError)
  }
  assert.throws(()=>lessonTrace('pixel',new Array(3)),RangeError)
  assert.throws(()=>lessonTrace('pixel',[1,2]),RangeError)
  assert.throws(()=>lessonTrace('poster',[1,2,3]),RangeError)
  assert.throws(()=>lessonTrace('toString',[]),RangeError)
  const report=lessonReport('pixel',[240,130,75],'<a>irrelevant</a>')
  assert.doesNotMatch(report,/irrelevant|https?:|\/Users\/|[a-zA-Z]:\\/i)
  assert.match(report,/Prediction = Skipped/)
  assert.match(report,/SHA-256 [0-9a-f]{64}/)
  assert.match(report,/return weighted \/ 10;/)
  assert.match(report,/pixel\.c:7  %div = udiv i32/)
})

test('the exported offline demo contains the same Pixel Lab and no dynamic script loader',()=>{
  const read=name=>readFileSync(new URL('../'+name,import.meta.url),'utf8').replace(/\r\n/g,'\n')
  const page=read('docs/demo/index.html')
  assert.ok(page.includes(read('port/independent/web/playground-lab.js').replace(/^export function /gm,'function ')))
  assert.ok(page.includes(read('port/independent/web/playground-lab.css')))
  assert.match(page,/default-src 'none'/)
  assert.doesNotMatch(page,/<script [^>]*src=|<link [^>]*href="(?!data:)/i)
})

test('all 18 exercises share their answers, trace locations and save format across languages',()=>{
  let progress=emptyProgress()
  for(const {id} of lessonCatalog('en'))for(let n=0;n<3;n++) {
    const en=buildExercise(id,n,[],'en'), ru=buildExercise(id,n)
    assert.equal(en.answer,ru.answer)
    assert.deepEqual(en.trace.map(row=>row.line),ru.trace.map(row=>row.line))
    assert.doesNotMatch(JSON.stringify(en),/[а-яё]/i)
    assert.match(ru.name,/[а-яё]/i)
    for(const raw of ['',en.answer,'wrong','99','0','text-join','number-sum','1-22 15:30']) {
      const result=gradeExercise(en,raw)
      assert.equal(result.state,gradeExercise(ru,raw).state)
      assert.doesNotMatch(result.message,/[а-яё]/i)
    }
    const joined=recordAnswer({...progress,lesson:id,exercise:n},en.answer,'en')
    assert.equal(joined.feedback.state,'correct')
    assert.doesNotMatch(joined.feedback.message,/[а-яё]/i)
    progress=joined.progress
  }
  assert.equal(progress.completed.length,18)
  assert.deepEqual(readLessonDocument(lessonDocument(progress,'en'),'ru'),progress)
  assert.deepEqual(readLessonDocument(lessonDocument(progress,'ru'),'en'),progress)
  assert.throws(()=>readLessonDocument('not JSON','en'),/Could not read/)
  assert.throws(()=>buildExercise('missing',1,[],'en'),/Unknown exercise/)
})

test('English and Russian worksheets keep all 126 program bodies and inputs identical',()=>{
  let seen=0
  for(const [language,name] of worksheetNames('en')) {
    assert.doesNotMatch(name,/[а-яё]/i)
    for(const {id:lesson} of lessonCatalog('en'))for(const exercise of [0,1,2]) {
      const en=createWorksheet({lesson,exercise},language,'en')
      const ru=createWorksheet({lesson,exercise},language,'ru')
      assert.equal(en.source,ru.source)
      assert.equal(en.input,ru.input)
      assert.equal(en.worksheet.key,ru.worksheet.key)
      assert.doesNotMatch(JSON.stringify(en.worksheet),/[а-яё]/i)
      const outputs=[null,{exit_code:1},{stdout:'',exit_code:0}]
      if(['java','rust'].includes(language)) {
        const stdout=runLesson(language,en.source,en.input,null,'en')
        const out={stdout,exit_code:0}
        outputs.push(out)
        assert.equal(checkWorksheet(en.worksheet,en.input,out,'en').state,'match')
      }
      for(const out of outputs) {
        const status=checkWorksheet(en.worksheet,en.input,out,'en')
        assert.doesNotMatch(status.text,/[а-яё]/i)
        assert.equal(status.state,checkWorksheet(ru.worksheet,ru.input,out).state)
      }
      seen++
    }
  }
  assert.equal(seen,126)
})

test('lesson diagnostics use the requested locale for lexical, syntax and arithmetic errors',()=>{
  for(const [source,expected] of [
    ['fn main() { # }',/character/],
    ['fn main() {',/closing brace/],
    ['fn main() { let n = 9 / 0; }',/divide by zero/]
  ]) {
    assert.throws(()=>runLesson('rust',source,'',null,'en'),e=>/^Line 1, column \d+/.test(e.message)&&expected.test(e.message))
    assert.throws(()=>runLesson('rust',source),/^Error: Строка 1,/)
  }
})
