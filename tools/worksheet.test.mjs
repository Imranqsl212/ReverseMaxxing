// SPDX-License-Identifier: MIT
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createWorksheet,checkWorksheet,worksheetLanguages} from '../port/independent/web/worksheet.js'
import {runLesson} from '../port/independent/web/lessons.js'
import {lessons} from '../port/independent/web/playground.js'

// Deliberately fixed values. A change to the lesson generator alone must
// not silently update both the program's inputs and its expected output.
const answers={
  receipt:['380','300','305'],branch:['100','90','130'],types:['25','15','12'],
  calls:['280','210','300'],loop:['6','2','9'],format:['2-07 09:05','12-34 16:45','7-01 00:00']
}
const result=stdout=>({stdout,exit_code:0,stderr:''})

for(const {id:lesson,fields,cases} of lessons) test('Worksheet · '+lesson+' · 3 exercises in 7 languages',()=>{
  assert.equal(worksheetLanguages.length,7)
  const keys=new Set()
  for(const exercise of [0,1,2])for(const [language,,ext] of worksheetLanguages) {
    const original=createWorksheet({lesson,exercise},language)
    const {source,input,worksheet}=original
    assert.ok(source.endsWith('\n'))
    assert.ok(original.name.endsWith('.'+ext))
    assert.equal(input,cases[exercise].join('\n')+'\n')
    assert.equal(worksheet.language,language)
    keys.add(worksheet.key)
    const expected=answers[lesson][exercise]
    for(const newline of ['','\n','\r\n']){
      const r=checkWorksheet(worksheet,input,result(expected+newline))
      assert.equal(r.state,'match')
      assert.deepEqual(r.inputs,cases[exercise])
      assert.equal(r.expected,expected)
      if(lesson==='types')assert.match(r.text,/Тип значения/)
    }
    for(const bad of [expected+'\n\n',expected+' ',' '+expected,'',expected+'!'])
      assert.equal(checkWorksheet(worksheet,input,result(bad)).state,'different')
    for(const bound of ['min','max']){
      const inputs=fields.map(field=>field[bound])
      const manual=createWorksheet({lesson,exercise,inputs},language)
      assert.equal(manual.source,source)
      assert.equal(manual.input,inputs.join('\n')+'\n')
      if(manual.input!==input)assert.notEqual(manual.worksheet.key,worksheet.key)
      if(language==='java'||language==='rust'){
        const out=runLesson(language,source,manual.input)
        assert.equal(checkWorksheet(worksheet,manual.input,result(out)).state,'match')
        assert.equal(runLesson(language,source,input),expected+'\n')
      }
    }
  }
  assert.equal(keys.size,21)
})

test('Worksheet status follows a new input without credit for edited code or failed runs',()=>{
  const {worksheet,input}=createWorksheet({lesson:'branch',exercise:0},'java')
  assert.equal(checkWorksheet(worksheet,input,null).state,'waiting')
  assert.equal(checkWorksheet(worksheet,input,{...result('100'),exit_code:2}).state,'error')
  assert.equal(checkWorksheet(worksheet,input,{...result('100'),exit_code:null}).state,'error')
  assert.equal(checkWorksheet(worksheet,'3\r\n4\r\n120\r\n',result('120')).state,'match')
  assert.equal(checkWorksheet(worksheet,'3\n4\n120',result('100')).state,'different')
  for(const text of ['','1\n4','1\n4\n20\n\n','1\n4\n020','1\n4\n19','1\n4\n1000','1 \n4\n20',
    '-1\n4\n20','0\n2\n20','1e2\n4\n20',null,'9'.repeat(10000)])
    assert.equal(checkWorksheet(worksheet,text,result('100')).state,'input')
  assert.equal('completed' in worksheet,false)
})
test('Worksheet parameters must match a fixed exercise and language',()=>{
  for(const [lesson,exercise,inputs,language] of [
    ['receipt',0,[1,2,'3'],'py'],['loop',2,[0,1,2,3],'unknown'],['loop',3,[],'rust'],
    ['__proto__',0,[],'js'],['receipt',0,[],'toString'],['types',2,[null,1],'py']])
    assert.throws(()=>createWorksheet({lesson,exercise,inputs},language))
})
