// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {actionWords} from '../port/independent/web/deep-action-words.js'
import {actionIntent,actionWord,actionRequest,actionPage,suggestNames,compareOptions}
  from '../port/independent/web/deep-action-search.js'
import {callRows} from '../port/independent/web/deep-questions.js'

const project='f'.repeat(32),module='1'.repeat(64),digest='2'.repeat(64)
const path='/deep/'+project
const keys=['open','file']
const request=actionRequest(keys,module,null)
function site(i=0){
  const at=n=>'0x'+(n+i*16).toString(16)
  return {module,digest,module_name:'Drawing',site:at(258),source:at(256),address:at(258),text:'call',
    bytes:'e8 f9 00 00 00',origin:'catalog',import:{symbol:'OpenFile',status:'possible',
      origin:'ELF',thunk:at(512),slot:at(768),library:'drawing'}}
}
const page=()=>({items:[site(),site(1),site(2)],project,partial:true,selection_only:true,modules:1,
  processed:1,limits:[],status:'indexed',total:3,start:1,start_cursor:'a_B',next:null,...structuredClone(request)})
const selected=()=>actionPage(path,request,page(),callRows)
function names(body){
  return {project,digest,...body,selection_only:true,global_unique:null,partial:true,
    inventory:{scope:'input-inventory',status:'supported',value:{reason:'no-run-record'},reason:'only-static-images',files:2},
    coverage:{status:'indexed',imports:'available',skipped:0,limited:0,clipped:0,omitted:0,
      neighbors_clipped:false,options_clipped:false},bindings:{},verified:[],
    options:[{symbol:'StartJob',owner:body.selection.owner,site:body.selection.site,exported:true}],
    result:{status:'unknown',scope:'static-path',partial:true,provider:null,role:null,
      path:[],witnesses:[],candidates:[],reason:'select-anchors'}}
}

test('The vocabulary contains only unambiguous plain words and bounded display terms',()=>{
  assert.ok(Object.isFrozen(actionWords))
  const forms=new Set()
  for(const entry of actionWords){
    assert.equal(actionWord(entry.id),entry)
    assert.ok(Object.isFrozen(entry)&&Object.isFrozen(entry.group)&&Object.isFrozen(entry.forms))
    assert.ok(entry.group.length>0&&entry.group.length<=4)
    assert.equal(new Set(entry.group).size,entry.group.length)
    for(const word of entry.group)assert.match(word,/^[a-z][a-z0-9]{2,23}$/)
    for(const form of entry.forms){
      assert.match(form,/^([a-z]+|[а-я]+)$/)
      assert.ok(!forms.has(form))
      forms.add(form)
      assert.deepEqual(actionIntent(form).choices,[entry.id])
    }
  }
})

test('English and Russian actions become visible term choices without transmitting user input',()=>{
  for(const [english,russian,expected] of [
    ['Open a file','Открыть файл',['open','file']],
    ['Print the page','Печать страницы',['print','page']],
    ['Export an image','Экспорт изображения',['export','image']],
    ['Change window size','Изменить размер окна',['window','size']],
    ['Calculate a thumbnail','Расчёт миниатюры',['compute','thumbnail']]
  ]){
    for(const value of [english,russian,russian.toUpperCase()]){
      const intent=actionIntent(value)
      assert.deepEqual(intent.selected,expected)
      assert.deepEqual(actionRequest(intent.selected).groups,expected.map(k=>actionWord(k).group))
    }
  }
  assert.deepEqual(actionIntent('Неизвестно').selected,[])
  assert.deepEqual(actionIntent('Open OPEN an unrecognized file with custom_notes').selected,keys)
  assert.deepEqual(actionIntent('change window size').choices,['window','size','change'])
  assert.deepEqual(actionIntent('Размер окна на экране').choices,['window','size'])
  assert.throws(()=>actionRequest(['window','screen']),{deepProblem:'identity'})
  assert.equal(actionIntent('open\nfile'),null)
  assert.equal(actionIntent('x'.repeat(161)),null)
  assert.equal(actionIntent(null),null)
  assert.deepEqual(request,{groups:[['open','load'],['file']],module,cursor:null,limit:24})
  for(const ids of [[],['open','open'],['open','file','print','window'],['toString'],['filename'],null]){
    assert.throws(()=>actionRequest(ids),{deepProblem:'identity'})
  }
  assert.equal(actionRequest(keys,null,'a'.repeat(480)).cursor.length,480)
  for(const cursor of ['','.',0,'x'.repeat(481)])assert.throws(()=>actionRequest(keys,null,cursor))
})

test('A suggestion translates recognized tokens without changing samples, addresses or declaration flags',()=>{
  const candidates=[
    {symbol:'PrintQueue',exported:true},{symbol:'SaveDocument',exported:false},
    {symbol:'load_file',exported:false},{symbol:'OpenFile',exported:true},{symbol:'folder_open',exported:true}
  ]
  const before=structuredClone(candidates)
  const items=suggestNames(candidates,keys)
  assert.deepEqual(candidates,before)
  assert.deepEqual(items.map(r=>r.option),[candidates[3],candidates[2],candidates[4],candidates[0],candidates[1]])
  assert.equal(items[0].option,candidates[3])
  assert.deepEqual(items[0].labels.map(w=>w.label[1]),['Открытие','Файл'])
  assert.equal(suggestNames([{symbol:'offset'}],['set'])[0].matched,0)
  assert.equal(suggestNames([{symbol:'SETWindowHeight'}],['window'])[0].matched,1)
  assert.throws(()=>suggestNames(Array(129).fill(candidates[0]),keys))
})

test('Search pages are bound to the project, scope, groups, cursor and checked call row',()=>{
  const current=selected()
  assert.equal(current.length,3)
  assert.equal(new Set(current.map(r=>r.key)).size,3)
  assert.deepEqual(actionPage(path,request,{...page(),items:[],total:0,status:'pending'},callRows),[])
  for(const mutate of [
    x=>x.project='e'.repeat(32),x=>x.module=null,x=>x.groups.reverse(),x=>x.groups[0].pop(),
    x=>x.selection_only=false,x=>x.partial=false,x=>x.cursor='b',x=>x.next=x.start_cursor,
    x=>x.start_cursor=null,x=>x.next='a'.repeat(481),x=>x.items[0].digest='missing',
    x=>x.items[0].module='4'.repeat(64),x=>x.items[0].bytes='e8 aa 00 00 00',
    x=>x.items[0].import.symbol='open_picture',x=>x.items[0].import.symbol='outputFile',
    x=>{x.items[0].import.symbol='Draw';x.items[0].import.library='OpenFile'}
  ]){
    const data=page()
    mutate(data)
    assert.throws(()=>actionPage(path,request,data,callRows))
  }
})

test('Neighbour inspection is sequential, user-bounded, cancellable and never asks for a path',async()=>{
  const choices=selected()
  let sent=0,active=0
  const api=async(url,{signal,method,cache,body})=>{
    assert.equal(url,path+'/call-context')
    assert.equal(method,'POST')
    assert.equal(cache,'no-store')
    assert.equal(signal.aborted,false)
    assert.equal(active++,0)
    const payload=JSON.parse(body)
    assert.deepEqual(payload.anchors,[])
    assert.equal(payload.selection.site,choices[sent++].row.site)
    await Promise.resolve()
    active--
    return names(payload)
  }
  const controller=new AbortController()
  const checked=await compareOptions(api,path,choices,controller.signal)
  assert.deepEqual(checked.map(item=>item.key),choices.map(item=>item.key))
  assert.ok(checked.every(item=>item.data.result.status==='unknown'))
  assert.equal(sent,3)
  for(const invalid of [[],[...choices,choices[0]],[choices[0],choices[0]],[{...choices[0],key:choices[1].key}]]){
    await assert.rejects(compareOptions(api,path,invalid,controller.signal),{deepProblem:'identity'})
  }
  assert.equal(sent,3)
  let count=0
  const delayed=async(url,params)=>{
    count++
    controller.abort()
    return names(JSON.parse(params.body))
  }
  await assert.rejects(compareOptions(delayed,path,choices,controller.signal),{name:'AbortError'})
  assert.equal(count,1)
  const wrong=async(url,{body})=>({...names(JSON.parse(body)),digest:module})
  await assert.rejects(compareOptions(wrong,path,choices,new AbortController().signal),{deepProblem:'identity'})
})
