// SPDX-License-Identifier: MIT
// An annotation never changes the decompiler output. Text is held only in
// this open library and in the explicitly saved project, never localStorage.
const libraries=new WeakMap()
const address=s=>typeof s==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]{0,15})$/.test(s)
export const validHint=s=>typeof s==='string'&&s.length<=1024&&[...s].length<=512&&
  !/[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069\ud800-\udfff]/u.test(s)
const valid=row=>validHint(row?.text)&&Number.isSafeInteger(row.revision)&&row.revision>=0
const same=(a,b)=>a?.revision===b?.revision&&a?.text===b?.text
const count=file=>new Set([...file.drafts.keys(),...file.saving.keys()]).size
export function pendingHints(api){
  let total=0
  for(const file of libraries.get(api)?.files.values()??[])total+=count(file)
  return total
}
export function openTypeHints({api,projectId,binary},changed){
  const pid=projectId??binary.project_id
  const digest=binary.sha256
  if(!pid||!binary.id||binary.project_id&&binary.project_id!==pid||!/^[a-f0-9]{64}$/.test(digest))return null
  const scope=JSON.stringify([pid,binary.id,digest])
  const library=libraries.get(api)??{files:new Map(),history:new Map()}
  libraries.set(api,library)
  const {files,history}=library
  const file=files.get(scope)??{drafts:new Map(),saving:new Map(),listeners:new Set()}
  files.set(scope,file)
  const {drafts,saving,listeners}=file
  const base='/projects/'+encodeURIComponent(pid)+'/binaries/'+encodeURIComponent(binary.id)+'/type-hints'
  const hash='?sha256='+digest
  const url=key=>base+'/'+key+hash
  const identity=key=>scope+'@'+key
  const data=new Map(),errors=new Set(),reading=new Map(),known=new Set(),updated=new Set()
  const abort=new AbortController()
  const {signal}=abort
  let indexed=false,partial=false
  const notify=(key,record)=>{
    if(signal.aborted)return
    if(record===false){
      errors.add(key)
      data.delete(key)
      void read(key,true)
    }else if(record){
      updated.add(key)
      accept(key,record)
    }
    changed(key)
  }
  listeners.add(notify)
  function prune(){
    if(!listeners.size&&!saving.size&&!drafts.size&&files.get(scope)===file)files.delete(scope)
  }
  // Abort a single stalled read without losing drafts or cancelling other
  // functions. Closing this view still releases all of its pending reads.
  async function fetchHint(path){
    const request=new AbortController()
    const cancel=()=>request.abort()
    if(signal.aborted)throw Error('View closed')
    signal.addEventListener('abort',cancel,{once:true})
    const timer=setTimeout(cancel,20000)
    try{
      const row=await api(path,{signal:request.signal})
      if(request.signal.aborted)throw Error('Read cancelled')
      return row
    }finally{
      clearTimeout(timer)
      signal.removeEventListener('abort',cancel)
    }
  }
  function accept(key,row){
    if(data.get(key)?.revision>row.revision)return
    const draft=drafts.get(key),id=identity(key)
    if(draft?.base.revision>row.revision||history.get(id)?.current.revision>row.revision){
      errors.add(key)
      return
    }
    data.set(key,row)
    if(row.text)known.add(key)
    else known.delete(key)
    errors.delete(key)
    if(draft&&draft.text===row.text&&!saving.has(key))drafts.delete(key)
    if(history.has(id)&&!same(history.get(id).current,row))history.delete(id)
  }
  // The index has addresses only. Navigation and the first result never
  // wait for this independent request.
  async function index(){
    try{
      await Promise.all(saving.values())
      if(signal.aborted)return
      const result=await fetchHint(base+hash)
      if(signal.aborted)return
      if(!Array.isArray(result?.addresses)||result.addresses.length>4096||
         !result.addresses.every(address)||typeof result.partial!=='boolean')return
      for(const k of result.addresses)if(!updated.has(k))known.add(k)
      partial=result.partial
      indexed=true
      changed(null)
    }catch(error){
      // A legacy service may have no index. Transient failures on a current
      // service should not hide a saved signature when its detail is available.
      if(!signal.aborted&&(!error?.status||error.status>=500)){
        indexed=partial=true
        changed(null)
      }
    }
  }
  function snapshot(key){
    const saved=data.get(key),draft=drafts.get(key)
    const track=history.get(identity(key))
    const active=track&&same(saved,track.current)&&!draft
    return {saved,draft,busy:saving.has(key),failed:errors.has(key),reading:reading.has(key),
      conflict:!!(saved&&draft&&!same(saved,draft.base)),
      undo:!!(active&&track.past.length),redo:!!(active&&track.future.length)}
  }
  function read(key,refresh=false){
    if(signal.aborted||!address(key))return
    if(saving.has(key))return saving.get(key)
    if(reading.has(key))return reading.get(key)
    if(!refresh&&data.has(key))return
    errors.delete(key)
    const request=Promise.resolve().then(async()=>{
      try{
        if(signal.aborted)return
        const row=await fetchHint(url(key))
        if(signal.aborted)return
        if(!valid(row))throw Error('Bad type hint')
        accept(key,row)
      }catch{
        if(!signal.aborted)errors.add(key)
      }finally{
        reading.delete(key)
        if(!signal.aborted)changed(key)
      }
    })
    reading.set(key,request)
    return request
  }
  function edit(key,text){
    const saved=data.get(key)
    if(signal.aborted||!saved||saved.read_only||saving.has(key)||errors.has(key)||typeof text!=='string')return
    if(text===saved.text)drafts.delete(key)
    else drafts.set(key,{text,base:drafts.get(key)?.base??saved})
  }
  function resolve(key,keep){
    const saved=data.get(key),draft=drafts.get(key)
    if(signal.aborted||!draft||saving.has(key))return
    if(!keep)drafts.delete(key)
    else if(saved&&!errors.has(key))drafts.set(key,{...draft,base:saved})
    changed(key)
  }
  function record(key,before,after,operation){
    const id=identity(key)
    const previous=history.get(id)
    const track=previous&&same(previous.current,before)?previous:{past:[],future:[]}
    if(operation==='redo')track.future.pop()
    if(operation==='undo'){
      track.past.pop()
      track.future.push(before.text)
    }else{
      if(operation!=='redo')track.future=[]
      track.past.push(before.text)
      if(track.past.length>16)track.past.shift()
    }
    track.current=after
    history.delete(id)
    history.set(id,track)
    if(history.size>32)history.delete(history.keys().next().value)
  }
  // A committed write belongs to this file, even when the view has closed.
  // Never submit a replacement for a stale revision on the user's behalf.
  async function save(key,operation='save'){
    const {saved,draft,busy,failed,conflict,undo,redo}=snapshot(key)
    if(signal.aborted||!saved||saved.read_only||conflict||busy||failed||reading.has(key))return false
    const track=history.get(identity(key))
    const text=operation==='undo'&&undo?track.past.at(-1):operation==='redo'&&redo?
      track.future.at(-1):operation==='save'?draft?.text:undefined
    if(!validHint(text))return false
    const writer=new AbortController()
    const timer=setTimeout(()=>writer.abort(),20000)
    let finish,result
    saving.set(key,new Promise(done=>{finish=done}))
    try{
      for(const listener of listeners)listener(key)
      result=await api(url(key),{method:'PUT',body:JSON.stringify({text,revision:saved.revision}),signal:writer.signal})
      if(!valid(result)||result.text!==text||result.revision!==saved.revision+1)throw Error('Unconfirmed write')
      record(key,saved,result,operation)
      drafts.delete(key)
      return true
    }catch{
      result=undefined
      history.delete(identity(key))
      // The server may have committed despite a transport failure. Require
      // a fresh read before enabling any more writes.
      return false
    }finally{
      clearTimeout(timer)
      saving.delete(key)
      finish()
      for(const listener of listeners)listener(key,result||false)
      prune()
    }
  }
  return {index,snapshot,read,edit,resolve,save,hasDraft:key=>drafts.has(key),count:()=>count(file),
    wants:key=>drafts.has(key)||saving.has(key)||known.has(key)||indexed&&partial,
    close(){if(signal.aborted)return;listeners.delete(notify);abort.abort();prune()}}
}
