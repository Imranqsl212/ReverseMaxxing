// SPDX-License-Identifier: MIT
// Exercise the production event handlers without a browser, profile or network.
// The test controls each local service response and can resolve it after unmount.
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runInNewContext} from 'node:vm'

const app=readFileSync(new URL('../port/independent/web/app.js',import.meta.url),'utf8')
const code=app.slice(app.indexOf('const functionDrafts='),app.indexOf('const readingGuide='))
const here={projectId:'museum',binaryId:'tickets',functionAddress:'0x1000'}
const other={projectId:'class',binaryId:'copy',functionAddress:'0x1000'}
const target={provider:'codex',model:'auto',endpoint:'synthetic'}
const offline={provider:'offline',model:'guide',endpoint:'local'}
const origin={owner:here.functionAddress,key:'a'.repeat(64),engine:'test'}
const response=(answer,selection=origin)=>({answer,evidence:{origin:selection,file:'b'.repeat(64)}})

function panel(preview){
  const state={...here},calls=[],alerts=[],chats=[]
  const policy={ready:true,local_only:false,revision:1}
  const config={...target},context={project_id:here.projectId,address:here.functionAddress,origin}
  const send=async(path,body)=>{
    calls.push({path,body})
    if(path==='/copilot/preview')return preview||{approval_id:String(calls.length).padStart(32,'0')}
    if(path==='/copilot/cancel')return {}
    assert.equal(path,'/copilot/chat')
    const request=Promise.withResolvers()
    chats.push(request)
    return request.promise
  }
  // Only the hooks used by FunctionChat. Flush dependency cleanups on re-render
  // and discard per-mount state on navigation, retaining the real reply cache.
  const effects=[],nodes=new Map()
  let slots=[],index,changed
  function useState(initial){
    const slot=index++
    if(!(slot in slots))slots[slot]=typeof initial==='function'?initial():initial
    const owner=slots
    return [owner[slot],value=>{
      if(!Object.is(owner[slot],value)){owner[slot]=value;changed=true}
    }]
  }
  const useRef=initial=>useState(()=>({current:initial}))[0]
  function effect(fn,deps){
    const slot=index++,old=effects[slot]
    if(old&&deps.every((v,i)=>Object.is(old.deps[i],v)))return
    old?.cleanup?.()
    effects[slot]={deps,cleanup:fn()}
  }
  function h(type,props){
    const name=props?.['data-copilot']||type
    nodes.set(name,props)
  }
  const renderChat=runInNewContext(code+'\nFunctionChat',{
    state,store:()=>state,guideTopics:()=>['Guide'],uiText:en=>en,
    guide:{usePrivacy:()=>policy,RequestReview:'review',FunctionClaims:'claims'},
    useRead:path=>({data:path&&path.startsWith('/copilot/config')?config:
      path&&path.startsWith('/copilot/context/')?context:null}),
    useState,useRef,useEffect:effect,useLayoutEffect:effect,h,Fragment:'fragment',
    btn:(text,onClick,props)=>h('button',{...props,onClick}),
    send,notify:error=>alerts.push(error.message),providerOptions:()=>({offline:['Local']}),
    studio:{noteRevisions:()=>null},refresh:()=>{},api:()=>assert.fail('Unexpected API')
  })
  function render(){
    let pass=0
    do{
      assert.ok(++pass<6)
      nodes.clear();index=0;changed=false
      renderChat()
    }while(changed)
  }
  function switchTo(next){
    Object.assign(state,next)
    for(const item of effects)item?.cleanup?.()
    effects.length=0;slots=[]
    context.project_id=next.projectId
    render()
  }
  const get=name=>{render();return nodes.get(name)}
  async function review(){
    const ask=get('model-ask')
    assert.equal(ask.disabled,false)
    await ask.onClick()
    return get('review')
  }
  return {calls,chats,alerts,policy,config,context,get,switchTo,review,paths:()=>calls.map(c=>c.path)}
}

test('local mode cannot submit a model request, even with a saved destination',async()=>{
  const ui=panel()
  ui.policy.local_only=true
  assert.equal(ui.get('model-ask'),undefined)
  assert.equal(ui.get('review'),undefined)
  Object.assign(ui.config,offline)
  const pending=ui.get('offline-ask').onClick()
  assert.deepEqual(ui.paths(),['/copilot/chat'])
  assert.equal(ui.calls[0].body.recipient.provider,'offline')
  ui.chats[0].resolve(response('Local guide'))
  await pending
  assert.ok(ui.get('offline-answer'))
})

test('a cancelled review cannot submit, even from a late click on the old dialog',async()=>{
  const ui=panel(),dialog=await ui.review()
  assert.deepEqual(ui.paths(),['/copilot/preview'])
  assert.equal(ui.calls[0].body.consent,false)
  await dialog.onCancel()
  const late=dialog.onSend(dialog.preview)
  ui.chats[0]?.resolve(response('Late'))
  await late
  assert.deepEqual(ui.paths(),['/copilot/preview','/copilot/cancel'])
  assert.equal(ui.calls[1].body.approval_id,dialog.preview.approval_id)
  assert.equal(ui.get('claims'),undefined)
})

test('changing projects revokes an open review and never submits that preview',async()=>{
  const ui=panel(),dialog=await ui.review()
  ui.switchTo(other)
  ui.switchTo(here)
  assert.equal(ui.get('review'),undefined)
  assert.deepEqual(ui.paths(),['/copilot/preview','/copilot/cancel'])
  assert.equal(ui.calls[1].body.approval_id,dialog.preview.approval_id)
})

test('a sent request stays with its original file and cannot update a remounted panel',async()=>{
  const ui=panel(),dialog=await ui.review()
  const pending=dialog.onSend(dialog.preview)
  assert.equal(ui.calls[1].body.consent,true)
  assert.equal(ui.calls[1].body.approval_id,dialog.preview.approval_id)
  ui.switchTo(other)
  assert.equal(ui.get('claims'),undefined)
  ui.switchTo(here)
  ui.chats[0].resolve(response('Late'))
  await pending
  assert.equal(ui.get('claims'),undefined)
  assert.deepEqual(ui.alerts,[])
  assert.equal(ui.calls[1].body.binary_id,here.binaryId)
  assert.deepEqual(ui.paths(),['/copilot/preview','/copilot/chat'])
})

test('an expired function selection invalidates a pending review in place',async()=>{
  const ui=panel(),dialog=await ui.review()
  ui.context.origin={...origin,key:'c'.repeat(64)}
  assert.equal(ui.get('review'),undefined)
  assert.equal(ui.get('model-ask').disabled,false)
  assert.deepEqual(ui.paths(),['/copilot/preview','/copilot/cancel'])
  assert.equal(ui.calls[1].body.approval_id,dialog.preview.approval_id)
})

test('Stop allows a new request immediately and a late reply cannot clear the new request',async()=>{
  const ui=panel(),first=await ui.review(),late=first.onSend(first.preview)
  await ui.get('model-stop').onClick()
  const second=await ui.review(),current=second.onSend(second.preview)
  ui.chats[0].resolve(response('Stale'))
  await late
  assert.ok(ui.get('model-stop'))
  assert.equal(ui.get('claims'),undefined)
  ui.chats[1].resolve(response('Current'))
  await current
  assert.equal(ui.get('claims').answer.text,'Current')
  assert.deepEqual(ui.paths(),['/copilot/preview','/copilot/chat','/copilot/cancel','/copilot/preview','/copilot/chat'])
})

test('a preview arriving after a project switch is discarded without sending',async()=>{
  const preview=Promise.withResolvers(),ui=panel(preview.promise)
  const pending=ui.get('model-ask').onClick()
  ui.switchTo(other)
  preview.resolve({approval_id:'7'.repeat(32)})
  await pending
  assert.equal(ui.get('review'),undefined)
  assert.deepEqual(ui.paths(),['/copilot/preview','/copilot/cancel'])
  assert.equal(ui.calls[1].body.approval_id,'7'.repeat(32))
})

test('Stop during preview closes the form and revokes the ticket once it arrives',async()=>{
  const preview=Promise.withResolvers(),ui=panel(preview.promise)
  const pending=ui.get('model-ask').onClick()
  const stop=ui.get('model-stop')
  assert.ok(stop)
  await stop.onClick()
  assert.equal(ui.get('model-ask').disabled,false)
  preview.resolve({approval_id:'8'.repeat(32)})
  await pending
  assert.equal(ui.get('review'),undefined)
  assert.deepEqual(ui.paths(),['/copilot/preview','/copilot/cancel'])
  assert.equal(ui.calls[1].body.approval_id,'8'.repeat(32))
})

test('a response for a different function never becomes the active answer',async()=>{
  const ui=panel(),dialog=await ui.review()
  const pending=dialog.onSend(dialog.preview)
  ui.chats[0].resolve(response('Wrong function',{...origin,owner:'0x2000'}))
  await pending
  assert.equal(ui.get('claims'),undefined)
  assert.equal(ui.get('model-ask').disabled,false)
  assert.equal(ui.alerts.length,1)
})
