// SPDX-License-Identifier: MIT
// Optional developer check with local JDK 21 and rustc. Uses only the
// fixed lessons and worksheets in this source tree. It never accepts a project or input.
import {execFileSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {corpus} from './lesson-corpus.mjs'
import {runLesson} from '../port/independent/web/lessons.js'

import {lessons} from '../port/independent/web/playground.js'
import {createWorksheet,checkWorksheet} from '../port/independent/web/worksheet.js'

const cases=[...corpus]
for(const {id:lesson} of lessons)for(const exercise of [0,1,2])for(const language of ['java','rust']){
  const record=createWorksheet({lesson,exercise},language)
  const {expected}=checkWorksheet(record.worksheet,record.input,{exit_code:0,stdout:''})
  cases.push({...record,id:record.worksheet.key,output:expected+'\n'})
}

if(process.argv.length>2)throw Error('The fixed corpus accepts no input files.')
const java=tool=>process.env.JAVA_HOME?resolve(process.env.JAVA_HOME,'bin',tool):tool
const rust=process.env.RUSTC||'rustc'
const temp=mkdtempSync(join(tmpdir(),'rmx-compare-'))
const invoke=(file,args,input='')=>execFileSync(file,args,{cwd:temp,input,encoding:'utf8',timeout:20000,
  env:{...process.env,LANG:'en_US.UTF-8',LC_ALL:'en_US.UTF-8'},
  maxBuffer:1024*1024,stdio:['pipe','pipe','pipe']})
function inspect(file,args,description){
  try {return invoke(file,args).trim()}
  catch {throw new Error('Compiler check requires '+description+'. For the offline lesson tests run node --test tools/lessons.test.mjs tools/worksheet.test.mjs.')}
}
try{
  console.log(inspect(java('javac'),['-version'],'a local JDK. Set JAVA_HOME to its directory'))
  console.log(inspect(rust,['--version'],'rustc. Set RUSTC to the compiler executable'))
  for (const item of cases) {
    const dir=mkdtempSync(join(temp,'lesson-'))
    const write=(name,source)=>{const path=join(dir,name);writeFileSync(path,source,'utf8');return path}
    let actual
    if(item.language==='java'){
      invoke(java('javac'),['-encoding','UTF-8','-proc:none','-d',dir,write('Main.java',item.source)])
      actual=invoke(java('java'),['-Dfile.encoding=UTF-8','-Dstdout.encoding=UTF-8','-cp',dir,'Main'],item.input)
    }else{
      const binary=join(dir,process.platform==='win32'?'lesson.exe':'lesson')
      invoke(rust,['--edition','2021','-C','overflow-checks=on',write('lesson.rs',item.source),'-o',binary])
      actual=invoke(binary,[],item.input)
    }
    const observed=runLesson(item.language,item.source,item.input)
    assert.equal(runLesson(item.language,item.source,item.input,null,'en'),observed,item.id+' locale')
    assert.equal(observed,item.output,item.id)
    assert.equal(actual.replaceAll('\r\n','\n'),observed,item.id)
    console.log(item.id,'OK',JSON.stringify(observed))
  }
  console.log('Checked',cases.length,'fixed worksheets.')
}finally{rmSync(temp,{recursive:true,force:true})}
