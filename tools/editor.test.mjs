// SPDX-License-Identifier: MIT
// No runner or browser is needed. Every document is synthetic text.
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {exportDocuments,importDocuments,languageOf,pairIndex,toggleComment,wordChoices}
  from '../port/independent/web/editor.js'

const pack=(documents,active=0)=>JSON.stringify({format:'rmx-editor-documents-v1',active,documents})
const lesson={name:'пример.py',language:'python',source:'\ufeff# Музей\r\nvalue = 3\n',input:'2\n3\n',
  start:2,end:7,firstLine:45,indent:'2',wrap:true}

test('legacy language extensions and interpreter lines choose a local highlighter',()=>{
  for(const [id,names] of Object.entries({
    py:['a.py','b.rpy','c.cpy','d.gyp','e.gypi','f.pyw'],
    js:['a.ES6','Jakefile','t.jsx','d.cjs','y.mjs'],rust:['a.rs','a.rlib'],
    java:['Ticket.java','Ticket.jav'],lua:['a.lua'],cpp:['a.cpp','a.cxx'],c:['a.c','a.h']
  }))for(const name of names)assert.equal(languageOf(name),id,name)
  assert.equal(languageOf('tickets','#!/usr/bin/env python3.12\n'), 'py')
  assert.equal(languageOf('tickets','#!/usr/bin/node\n'), 'js')
  assert.equal(languageOf('tickets','text\n#!/usr/bin/node'), 'text')
  assert.equal(languageOf('tickets.txt','#!/usr/bin/node'), 'text')
})

test('transfer carries original text, line base, view state and opt-in input only',()=>{
  const notes={name:'lesson.js',language:'javascript',source:'const seats = 5\n',output:'not part of document',running:true}
  const {files,active}=importDocuments(pack([lesson,notes],1))
  assert.equal(active,files[1])
  assert.equal(active.language,'js')
  assert.equal(files[0].source,'# Музей\nvalue = 3\n')
  assert.equal(files[0].language,'py')
  assert.equal(active.running,false)
  assert.equal(active.output,null)
  const minimal=JSON.parse(exportDocuments(files,active))
  assert.equal(minimal.active,1)
  assert.equal(minimal.documents[0].source,lesson.source)
  assert.ok(minimal.documents.every(item=>!('input' in item||'running' in item||'output' in item)))
  const restored=importDocuments(exportDocuments(files,active,true))
  for(const key of ['firstLine','start','end','input','indent','wrap'])assert.equal(restored.files[0][key],lesson[key])
  restored.files[0].source='A\nB\n'
  const changed=JSON.parse(exportDocuments(restored.files,restored.active))
  assert.equal(changed.documents[0].source,'\ufeffA\r\nB\r\n')
})

test('partial edits respect BOM and mixed separators on unchanged lines',()=>{
  const raw='\ufeffОдин\r\n🎫 Ticket\nТри\rЧетыре\r\n'
  const {files,active}=importDocuments(pack([{...lesson,source:raw}]))
  for(const [source,expected] of [
    ['Один\n🎫 Ticket\nПравка\nЧетыре\n',raw.replace('Три','Правка')],
    ['Один\nНовая строка\n🎫 Ticket\nТри\nЧетыре\n',raw.replace('🎫','Новая строка\r\n🎫')],
    ['Один\nТри\nЧетыре\n',raw.replace('🎫 Ticket\n','')],
    ['Один\n🎫 Ticket\nТри\nЧетыре\n',raw]
  ]){
    active.source=source
    const output=JSON.parse(exportDocuments(files,active)).documents[0].source
    assert.equal(output,expected)
  }
})

test('a full set of 64 documents preserves the active item and optional input',()=>{
  const documents=Array.from({length:64},(_,i)=>({...lesson,name:'урок '+i+'.py',input:'число '+i}))
  const {files,active}=importDocuments(pack(documents,52))
  const again=importDocuments(exportDocuments(files,active,true))
  assert.equal(again.active,again.files[52])
  assert.deepEqual(again.files.map(f=>f.input),documents.map(f=>f.input))
  assert.ok(JSON.parse(exportDocuments(files,active)).documents.every(f=>!('input' in f)))
  assert.throws(()=>exportDocuments([...files,active],active,true))
})

test('adjacent mixed line breaks never swallow a blank line after a partial edit',()=>{
  const breaks=['\n','\r','\r\n']
  for(const before of breaks)for(const between of breaks)for(const after of breaks){
    const sample='а'+before+'б'+between+'в'+after+'г'
    const {files,active}=importDocuments(pack([{...lesson,source:sample}]))
    const source=active.source
    for(let i=0;i<=source.length;i++)for(let j=i;j<=source.length;j++){
      for(const change of ['','X','\n','\n\n','\nX\n']){
        active.source=source.slice(0,i)+change+source.slice(j)
        const output=importDocuments(exportDocuments(files,active))
        assert.equal(output.active.source,active.source,JSON.stringify({sample,i,j,change}))
      }
    }
  }
})

test('a malformed or oversized transfer is rejected as a whole',()=>{
  for(const bad of [null,{name:'../file'},{name:'a/b'},{name:'x\u0000.txt'},{source:'hello\0'},
    {language:'unsupported'},{source:0},{source:'я'.repeat(2**21+1)},{input:{}}]){
    assert.throws(()=>importDocuments(pack([lesson,bad===null?null:{...lesson,...bad}])))
  }
  assert.throws(()=>importDocuments(pack([lesson],1)))
  assert.throws(()=>importDocuments(pack(Array(65).fill(lesson))))
  assert.throws(()=>importDocuments('{"documents":[]}'))
  assert.throws(()=>exportDocuments([],null))
})

test('indent-preserving comment toggles are local to selected lines',()=>{
  const input='  first\n  second\n\nthird'
  const [result,a,b]=toggleComment(input,0,17,'py')
  assert.equal(result,'  # first\n  # second\n\nthird')
  assert.equal(toggleComment(result,a,b,'py')[0],input)
  assert.equal(toggleComment('abc',1,1,'lua')[0],'-- abc')
  assert.equal(toggleComment('a\nb',2,2,'cpp')[0],'a\n// b')
  assert.equal(toggleComment('a',0,1,'text'),null)
})

test('paired brackets ignore quoted literals and comments across lines',()=>{
  const body='f([1, "]"]) // ()\n/* } */\n{}'
  const pairs=pairIndex(body,'js')
  assert.equal(pairs.size,6)
  assert.equal(pairs.get(1).mate,body.indexOf(')'))
  assert.equal(pairs.get(2).mate,body.indexOf('])'))
  assert.equal(pairs.get(2).depth,1)
  assert.equal(pairIndex("'''[\\n]''' # [ ]",'py').size,0)
  assert.equal(pairIndex('('.repeat(300000),'py').size,0)
  assert.equal(pairIndex('[title]','text').size,0)
})

test('word suggestions are unique, limited and from this buffer only',()=>{
  const doc='цена ценник цена цена_без_скидки це'
  const words=wordChoices(doc,doc.length)
  assert.deepEqual(words.map(x=>x.word),['цена','ценник','цена_без_скидки'])
  assert.equal(doc.slice(words[0].start,words[0].end),'це')
  assert.deepEqual(wordChoices('це',2),[])
  assert.equal(wordChoices('f '+Array.from({length:25},(_,i)=>'fee'+i).join(' '),1).length,12)
})
