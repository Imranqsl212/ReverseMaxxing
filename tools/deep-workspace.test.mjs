// SPDX-License-Identifier: MIT
import test from 'node:test'
import assert from 'node:assert/strict'
import {firstView,timeline,workspaceMove,indexEntry,indexEntryAt,indexCommand}
  from '../port/independent/web/deep-model.js'

const a='a'.repeat(64),b='b'.repeat(64)
const left={module:a,rva:'0x9e20',row:23235},right={module:b,rva:'0x9e20',row:25555}
const items=[left,right]
const page={items,next:'next',start:1,start_cursor:'checked'}
const early={...firstView(),table:'starts',query:'0x9e20'}
const origin=indexEntry('starts',right)

test('A new function starts without another selection or edge cursor. Back restores both.',()=>{
  const from=timeline({...firstView(left),absolute:'0x2000',address:'0x11',
    codeMark:{side:'source',value:2},edgeView:{direction:'in',trail:['item']}})
  const next=workspaceMove(from,{change:{panel:'function',selected:right,inspector:'notes'}}).history
  for(const k of ['absolute','address','codeMark','edgeView'])assert.equal(next.current[k]??null,null,k)
  assert.deepEqual(workspaceMove(next,{mode:'back'}).history.current,from.current)
  const explicitly=workspaceMove(from,{change:{selected:left,address:'0x20'}}).history.current
  assert.equal(explicitly.address,'0x20')
  assert.equal(explicitly.absolute??null,null)
  assert.equal(explicitly.codeMark??null,null)
})

test('Code history rejects changed bytes and line mappings but survives row reordering and shared RVAs',async()=>{
  const {codeIndex,codeBookmark,restoreBookmark}=await import('../port/independent/web/deep-model.js')
  const row={...left,module_sha256:'1'.repeat(64)}
  const body={instructions:[{address:'0x101',bytes:'a4 00',text:'x'},{address:'0x102',bytes:'a4 01',text:'y'}],
    pseudocode:'paint(x);\nreturn;',line_map:[
      {line:1,column:1,end_column:6,text:'paint',address:'0x101'},
      {line:1,column:7,end_column:8,text:'x',address:'0x102'}]}
  const ix=codeIndex(body)
  const mark=codeBookmark(row,ix,'source',0)
  assert.deepEqual(restoreBookmark(row,ix,mark),{side:'source',value:0})
  for(const edit of [v=>v.instructions[0].bytes='a4 02',v=>v.line_map.pop(),
    v=>v.pseudocode='paint(y);\nreturn;',v=>v.instructions.push(v.instructions[1])]){
    const modified=structuredClone(body)
    edit(modified)
    assert.equal(restoreBookmark(row,codeIndex(modified),mark),null)
  }
  const picked=codeBookmark(row,ix,'listing',1)
  const reversed=codeIndex({...body,instructions:[...body.instructions].reverse()})
  assert.deepEqual(restoreBookmark(row,reversed,picked),{side:'listing',value:0})
  for(const delta of [{module:b},{rva:'0x123'},{module_sha256:b}]){
    assert.equal(restoreBookmark({...row,...delta},ix,picked),null)
    assert.equal(restoreBookmark({...row,...delta},ix,mark),null)
  }
  assert.equal(codeBookmark(row,ix,'listing',4),null)
  assert.equal(codeBookmark(row,ix,'address','0x888'),null)
  assert.equal(codeBookmark(row,codeIndex({...body,pseudocode:'x'.repeat(5000)}),'source',0),null)
  const old=structuredClone(mark)
  assert.deepEqual(Object.keys(old).sort(),['digest','module','proof','rva','side','value'])
  assert.ok(Object.values(old).every(v=>typeof v==='string'||Number.isInteger(v)))
  ix.source[0]='changed'
  ix.listing[0].bytes='00'
  assert.deepEqual(mark,old)
  assert.equal(restoreBookmark(row,ix,old),null)
})

// Drive the picker and its read effect without a browser or any files on disk.
function renderPickerComponent(type,props){
  const slots=[]
  let index=0,writes=0
  function slot(init){return slots[index++]??=init()}
  const hooks={
    useState(value){
      const state=slot(()=>({value:typeof value==='function'?value():value}))
      return [state.value,next=>{state.value=typeof next==='function'?next(state.value):next;writes++}]
    },
    useRef:value=>slot(()=>({current:value})),
    useEffect(fn,deps){
      const previous=slot(()=>({}))
      if(previous.deps&&deps.every((v,i)=>v===previous.deps[i]))return
      previous.cleanup?.()
      Object.assign(previous,{deps,cleanup:fn()})
    }
  }
  return {render(React){
    index=0
    React.current=hooks
    return type(props)
  },close:()=>slots.forEach(s=>s.cleanup?.()),writes:()=>writes}
}

test('The picker can recheck available space and discard a late reply without sending the selection',async()=>{
  const {createDeep}=await import('../port/independent/web/deep.js')
  const requests=[]
  const api=(url,options)=>{
    if(url==='/deep')return Promise.resolve({projects:[]})
    return new Promise((resolve,reject)=>requests.push({url,options,resolve,reject}))
  }
  const React={Fragment:'fragment',createElement:(type,props,...children)=>({type,props,children}),
    createContext:()=>({}),useSyncExternalStore:(_,get)=>get()}
  for(const key of ['useState','useRef','useEffect'])React[key]=(...args)=>React.current[key](...args)
  const elements=node=>node?.children?[node,...node.children.flatMap(elements)]:[]
  const by=(root,name)=>elements(root).find(n=>n.props?.['data-deep']===name)
  const text=n=>n?.children?n.children.map(text).join(''):typeof n==='string'?n:''
  const tick=()=>new Promise(resolve=>setImmediate(resolve))
  const workspace=renderPickerComponent(createDeep(React,{api,uiText:(_,ru)=>ru}),{})
  workspace.render(React)
  await tick()
  const pick=elements(workspace.render(React)).find(n=>n.type?.name==='Picker')
  const form=renderPickerComponent(pick.type,pick.props)
  const file={name:'private.elf',size:8192,slice:()=>assert.fail('File read before start')}
  by(form.render(React),'files').props.onChange({target:{files:[file]}})
  const tree=form.render(React)
  const panel=elements(tree).find(n=>n.type?.name==='SelectionSpace')
  assert.equal(panel.props.key,1)
  const space=renderPickerComponent(panel.type,panel.props)
  const render=()=>space.render(React)
  assert.ok(by(render(),'refresh-capacity').props.disabled)
  const policy={free:String(8*1024**3+16*1024**2+4095),reserve:8*1024**3,probe:4096,overhead:16*1024**2,copies:3}
  requests[0].resolve(policy)
  await tick()
  assert.match(text(render()),/освободите ещё 1 Б/)
  assert.equal(by(tree,'start').props.disabled,false)
  by(render(),'refresh-capacity').props.onClick()
  assert.doesNotMatch(text(render()),/освободите/)
  requests[1].reject(Error('unavailable'))
  await tick()
  assert.match(text(render()),/Свободное место неизвестно/)
  by(render(),'refresh-capacity').props.onClick()
  render()
  const adding=by(tree,'files').props
  adding.onChange({target:{files:[{...file,name:'more.elf'}]}})
  assert.equal(elements(form.render(React)).find(n=>n.type===panel.type).props.key,2)
  space.close()
  assert.equal(requests.length,3)
  for(const request of requests){
    assert.equal(request.url,'/deep/capacity')
    assert.deepEqual(Object.keys(request.options),['signal'])
    assert.ok(request.options.signal.aborted)
  }
  const writes=space.writes()
  requests[2].resolve(policy)
  await tick()
  assert.equal(space.writes(),writes)
  workspace.close()
  form.close()
})

test('Back restores the caller in the index and never serializes its label or preview',()=>{
  const row=indexEntry('starts',{...right,name:'display',note:'draft',body:{instructions:[]}})
  assert.deepEqual(row,{table:'starts',...right})
  const initial=timeline(early)
  const opened=workspaceMove(initial,{mode:'push',origin:row,position:317,snapshot:'checked',
    change:{panel:'catalog',catalog:{id:b},catalogPreview:right.rva}})
  assert.equal(opened.restore,null)
  const hop=workspaceMove(opened.history,{change:{catalogPreview:'0x1000'}})
  const local=workspaceMove(hop.history,{mode:'back'})
  assert.equal(local.restore,null)
  const back=workspaceMove(local.history,{mode:'back'})
  assert.deepEqual(back.restore,row)
  assert.equal(back.history.current.position,317)
  assert.equal(back.history.current.query,'0x9e20')
  assert.equal(back.history.current.cursor,'checked')
  assert.equal(indexEntryAt('starts',items,back.restore),1)
  const redo=workspaceMove(back.history,{mode:'forward'})
  assert.equal(redo.restore,null)
  assert.equal(redo.history.current.catalogPreview,right.rva)
  assert.deepEqual(workspaceMove(redo.history,{mode:'back'}).restore,row)
  assert.deepEqual(initial,timeline(early))
})

test('An unavailable, moved, ambiguous or cross-index row cannot focus a different program',()=>{
  assert.equal(indexEntryAt('starts',[left],origin),-1)
  assert.equal(indexEntryAt('starts',[{...right,row:right.row+1}],origin),-1)
  assert.equal(indexEntryAt('starts',[right,right],origin),-1)
  assert.equal(indexEntryAt('functions',[right],origin),-1)
  assert.equal(indexEntryAt('starts',items,{...origin,table:'functions'}),-1)
  assert.equal(indexEntry('starts',{...right,row:0}),null)
  assert.equal(indexEntry('starts',{...right,module:'invalid'}),null)
  assert.equal(indexEntry('labels',right),null)
  assert.equal(indexEntry('functions',null),null)
})

test('Opening a different full function from the index retains its exact invoking row',()=>{
  const old={module:a,rva:left.rva}
  const view=firstView(old),clicked=indexEntry('functions',right)
  const open=workspaceMove(timeline(view),{origin:clicked,change:{selected:{module:b,rva:right.rva}}})
  const back=workspaceMove(open.history,{mode:'back'})
  assert.deepEqual(back.history.current.selected,old)
  assert.deepEqual(back.restore,{table:'functions',module:b,rva:right.rva})
  assert.equal(indexEntryAt('functions',[right,left],back.restore),0)
  const elsewhere=workspaceMove(back.history,{change:{panel:'compare'}})
  assert.equal(workspaceMove(elsewhere.history,{mode:'back'}).restore,null)
})

test('Index arrows use the same cursor as paging and restore the original ordinal',()=>{
  const next=indexCommand({key:'ArrowRight'},1,page,early)
  assert.equal(next.action,'page')
  assert.deepEqual(next.change,{cursor:'next',start:3,trail:[{cursor:'checked',start:1,focus:origin}]})
  assert.equal(next.focus,null)
  const prior=indexCommand({key:'ArrowLeft'},0,{...page,start:3}, {...early,...next.change})
  assert.deepEqual(prior,{action:'page',focus:origin,change:{cursor:'checked',start:1,trail:[]}})
  assert.equal(indexCommand({key:'ArrowLeft'},0,page,early),null)
  assert.equal(indexCommand({key:'ArrowRight'},0,{...page,next:null},early),null)
  assert.equal(indexCommand({key:'ArrowLeft'},1,{...page,start:23235},early),null)
})

test('Search handoff ignores composition, modifiers and unrelated shortcuts',()=>{
  for(const query of [early,firstView()]){
    for(const key of ['Escape','ArrowUp'])assert.deepEqual(indexCommand({key},0,page,query),{action:'search'})
    assert.deepEqual(indexCommand({key:'ArrowUp'},1,page,query),{action:'row',index:0})
    assert.deepEqual(indexCommand({key:'End'},0,page,query),{action:'row',index:1})
    for(const modifier of ['isComposing','metaKey','ctrlKey','shiftKey','altKey','defaultPrevented']){
      assert.equal(indexCommand({key:'ArrowRight',[modifier]:true},1,page,query),null)
    }
    assert.equal(indexCommand({key:'Tab'},0,page,query),null)
    assert.equal(indexCommand({key:'Home'},1,{items:[]},query),null)
  }
})

test('A local revision binds the parent, selected profile and checked module count',async()=>{
  const {rebuildStored,revisionChoices}=await import('../port/independent/web/deep-model.js')
  const old={id:'1'.repeat(32),ready:true,modules:17,status:'paused',profile:'previous',memory:'standard',
    profiles:{compact:'compact/3',standard:'standard/3'},compatible:false}
  const alternate={...old,compatible:true,profile:old.profiles.standard}
  assert.deepEqual(revisionChoices(old),['compact','standard'])
  assert.deepEqual(revisionChoices(alternate),['compact'])
  for(const invalid of [{status:'queued'},{status:'running'},{ready:false},{modules:0},{profiles:undefined}]){
    assert.deepEqual(revisionChoices({...old,...invalid}),[])
  }
  const ok={base:old.id,id:'2'.repeat(32),profile:'compact/3',created:true,modules:old.modules}
  const controller=new AbortController()
  let calls=0
  const api=async(path,opts)=>{
    calls++
    assert.equal(path,'/deep/'+old.id+'/revision')
    assert.equal(opts.method,'POST')
    assert.equal(opts.signal,controller.signal)
    assert.deepEqual(JSON.parse(opts.body),{expected:'previous',memory:'compact'})
    return ok
  }
  const run=fetch=>rebuildStored(fetch,old,'compact',controller.signal)
  assert.deepEqual(await run(api),ok)
  assert.deepEqual(await run(async()=>({...ok,created:false})),{...ok,created:false})
  for(const changed of [{created:1},{id:'x'},{id:old.id},{base:ok.id},{profile:old.profile},{modules:16}]){
    await assert.rejects(run(async()=>({...ok,...changed})),{deepProblem:'receipt'})
  }
  await assert.rejects(rebuildStored(api,alternate,'standard',controller.signal),{deepProblem:'identity'})
  assert.equal(calls,1)
  await assert.rejects(run(async()=>{controller.abort();return ok}),{name:'AbortError'})
  await assert.rejects(run(api),{name:'AbortError'})
  assert.equal(calls,1)
})
