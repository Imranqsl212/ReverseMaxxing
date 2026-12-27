// SPDX-License-Identifier: MIT
import {sourceLinks} from './flow.js'

// The view never holds an image of a program or asks for a complete call graph.
const projectId=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id)
const moduleId=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)
const rva=value=>typeof value==='string'&&/^-?0x[0-9a-f]{1,16}$/i.test(value)
const fail=code=>Object.assign(new Error(code),{deepProblem:code})
export const targetOf=row=>moduleId(row?.module)&&rva(row?.rva)?
  {module:row.module,rva:row.rva}:null
export const sameTarget=(a,b)=>a?.module===b?.module&&a?.rva===b?.rva

export function projectURL(id){
  if(!projectId(id))throw fail('identity')
  return '/deep/'+id
}

export function queryURL(path,query){
  const params=new URLSearchParams()
  for(const [name,value] of Object.entries(query)){
    if(value!==''&&value!=null)params.set(name,String(value))
  }
  // A search for ".." belongs to the query, never to the workspace path.
  const encoded=params.toString().replaceAll('.','%2E')
  return encoded?path+'?'+encoded:path
}

export const post=(api,path,body={})=>api(path,{method:'POST',body:JSON.stringify(body)})

export function prepareFiles(source,previous=null){
  const boundary=previous?.files?.length||0
  if(!source?.length||source.length+boundary>100000)throw fail('count')
  // Keep handles and original relative paths. Do not read the file contents
  // until the user begins the transfer. Revalidate the combined inventory.
  const selection=previous?previous.files.concat(Array.from(source)):source
  const paths=new Set(),files=[],entries=[]
  let bytes=0,largest=0
  for(const file of selection){
    const path=file.webkitRelativePath||file.name
    if(!path||path.length>4096||Array.from(path).length>2048||
        /[\x00-\x1f\x7f-\x9f\\\ud800-\udfff\u202a-\u202e\u2066-\u2069]/u.test(path)||
        /^.:/u.test(path)||path.split('/').some(part=>!part||part==='.'||part==='..')){
      throw fail('path')
    }
    if(paths.has(path))throw fail('duplicate')
    paths.add(path)
    if(!Number.isSafeInteger(file.size)||file.size<0||!Number.isSafeInteger(bytes+file.size))throw fail('size')
    bytes+=file.size
    largest=Math.max(largest,file.size)
    entries.push({path,size:file.size})
    files.push(file)
  }
  if(!bytes)throw fail('empty')
  const name=Array.from(entries[0].path.split('/')[0]).slice(0,120).join('')
  const additions=previous?[...(previous.additions||[]),boundary]:[]
  return {files,entries,name,bytes,additions,largest}
}

// No file names, sizes or contents leave the picker for this check. An
// inventory-only asset can dominate the estimate without ever being copied.
export function selectionSpace(plan,disk){
  if(typeof disk?.free!=='string'||!/^(0|[1-9][0-9]{0,19})$/.test(disk.free)||
      ![disk.reserve,disk.overhead,disk.probe,disk.copies].every(n=>Number.isSafeInteger(n)&&n>0))return null
  const total=BigInt(plan.bytes),probe=BigInt(disk.probe)*BigInt(plan.entries.length)
  const inspection=BigInt(disk.overhead)+(total<probe?total:probe)
  const estimate=total+BigInt(plan.largest)*BigInt(disk.copies)
  const free=BigInt(disk.free),reserve=BigInt(disk.reserve)
  const missing=n=>free<reserve+n?reserve+n-free:0n
  return {free,reserve,inspection,estimate,shortfall:missing(inspection),extra:missing(estimate)}
}

export function removeAddition(plan){
  const count=plan.additions?.at(-1)
  if(!Number.isSafeInteger(count)||count<1||count>=plan.files.length)return plan
  const previous=prepareFiles(plan.files.slice(0,count))
  return {...previous,additions:plan.additions.slice(0,-1)}
}

export function manifest(plan,title,base,memory='auto'){
  const name=title.trim()
  if(!name||Array.from(name).length>120)throw fail('name')
  if(base&&!projectId(base))throw fail('identity')
  if(!['auto','compact','standard'].includes(memory))throw fail('memory')
  const body=JSON.stringify({name,files:plan.entries,...(base?{base}:{}),...(memory==='auto'?{}:{memory})})
  if(new TextEncoder().encode(body).length>16*1024*1024)throw fail('manifest')
  return body
}

// Wait for a receipt before cancelling. This prevents an in-flight creation
// or file write from racing a cancellation with an unknown project ID.
export async function importDeep({api,plan,title,base,memory,signal,update,deferStart=false}){
  const check=()=>{if(signal.aborted)throw fail('cancelled')}
  check()
  const created=await api('/deep',{method:'POST',body:manifest(plan,title,base,memory)})
  const path=projectURL(created?.id)
  const {id,chunk,free,estimate,reserve}=created
  let received=0,processed=0
  try{
    if(created.bytes!==plan.bytes||!Number.isSafeInteger(chunk)||chunk<1||chunk>4*1024*1024)throw fail('receipt')
    for(const [index,file] of plan.files.entries()){
      check()
      const {size}=plan.entries[index]
      let offset=0
      while(offset<size){
        const end=Math.min(size,offset+(offset?chunk:Math.min(chunk,4096)))
        update({id,index,offset,processed:processed+offset,received,free,estimate,reserve})
        const body=file.slice(offset,end,'application/octet-stream')
        if(body.size!==end-offset)throw fail('file')
        const result=await api(path+'/chunks/'+index+'?offset='+offset,{
          method:'POST',headers:{'Content-Type':'application/octet-stream'},body
        })
        received+=body.size
        check()
        // Inventory-only files stop after the prefix. Never claim to have
        // transferred their remaining bytes.
        if(typeof result?.done!=='boolean'||(result.offset!==end&&!(result.done&&result.offset===size))||
            (!result.done&&end===size)||
            (result.done&&end<size&&['PE','ELF','Mach-O','Mach-O universal'].includes(result.kind)))throw fail('receipt')
        if(result.done)break
        offset=end
      }
      processed+=size
    }
    check()
    update({id,index:plan.files.length,offset:0,processed,received,free,estimate,reserve})
    check()
    if(deferStart)return {id,received,processed}
    const status=await post(api,path+'/start')
    check()
    if(status?.id!==id)throw fail('identity')
    return {id,status,received,processed}
  }catch(error){
    let cancelError
    try{await post(api,path+'/cancel')}catch(reason){cancelError=reason}
    throw Object.assign(error,{project:id,cancelError})
  }
}

// Finish both transfers before starting either analysis. The existing service
// owns the queue and the heap. Cancellation must only target IDs created here.
export async function queueBuildFolders({api,plans,signal,update}){
  const check=()=>{if(signal.aborted)throw fail('cancelled')}
  check()
  if(plans.length!==2||plans.some(plan=>!plan?.files.length))throw fail('count')
  const memory='compact'
  const titles=plans.map((plan,i)=>'AB'[i]+' · '+Array.from(plan.name).slice(0,116).join(''))
  for(const [i,plan] of plans.entries())manifest(plan,titles[i],null,memory)
  const disk=await api('/deep/capacity',{signal})
  check()
  const budget=selectionSpace({
    bytes:plans[0].bytes+plans[1].bytes,
    entries:{length:plans[0].entries.length+plans[1].entries.length},
    largest:Math.max(plans[0].largest,plans[1].largest)
  },disk)
  if(!budget||budget.shortfall>0n)throw fail('space')
  const receipts=[],jobs=[]
  try{
    for(const [side,plan] of plans.entries()){
      check()
      const receipt=await importDeep({api,plan,title:titles[side],memory,signal,deferStart:true,
        update:progress=>update({side,progress})})
      if(receipts.some(previous=>previous.id===receipt.id))throw fail('identity')
      receipts.push(receipt)
    }
    for(const {id} of receipts){
      check()
      const row=await post(api,projectURL(id)+'/start')
      if(row?.id!==id)throw fail('identity')
      jobs.push(row)
    }
    check()
    return jobs
  }catch(error){
    for(const {id} of receipts){
      if(jobs.some(r=>r.id===id&&['complete','partial','error','cancelled'].includes(r.status)))continue
      try{await post(api,projectURL(id)+'/cancel')}catch(reason){error.cancelError=reason}
    }
    throw error
  }
}

export function firstView(selection){
  const selected=targetOf(selection)
  return {
    table:'functions',module:!selected&&moduleId(selection?.module)?selection.module:'',
    cursor:'',query:'',status:'',group:'',position:0,selected,panel:selected?'function':'overview',
    address:null,inspector:'links',destination:null,comparison:'',comparisonPage:{}
  }
}

export function openingView(summary){
  const view=firstView(summary.selection)
  return !view.selected&&!summary.known&&!summary.indexed&&summary.early?.starts>0?
    {...view,table:'starts'}:view
}

// The number of indexed functions can stay constant for the whole body pass.
// A completed-only filter changes only as its own result count changes.
export function indexProgress(summary,{table,status}){
  if(table==='starts')return 'starts:'+String(summary.early?.starts??0)
  if(table!=='functions')return null
  const {known,successful,partial,errors,skipped}=summary
  const counts={ok:successful,partial,error:errors,skipped}
  return Object.hasOwn(counts,status)?[table,status,counts[status]].join(':'):
    [table,known,successful,partial,errors,skipped].join(':')
}

// A cursor pins the filter's original membership. Request the same ordinal
// in a fresh snapshot, retaining the query, selection, notes and scroll offset.
// Null means retry the current URL, including if the new page failed to load.
export function indexRefresh(view,page){
  if(!page)return null
  const start=view.table==='starts'&&view.query?1:page.start||view.start||1
  if(!view.cursor&&start===(view.start||1))return null
  return {cursor:'',indexStamp:null,start,trail:[]}
}

// The initial status after import can predate the first catalog transaction.
// An explicit navigation, module scope or in-progress search takes precedence.
export function autoStarts(summary,view,untouched,draft){
  return !!(untouched&&view.table==='functions'&&view.panel==='overview'&&!view.selected&&
    !view.module&&!view.group&&!view.status&&!view.query&&!draft&&!view.cursor&&
    !summary.known&&!summary.indexed&&summary.early?.starts>0)
}

export function startQueryError(value){
  const q=value.trim()
  if(Array.from(q).length>128)return 'length'
  return /^-?0x/i.test(q)&&!rva(q)?'rva':''
}

// A bounded name scan can return an empty intermediate page. Read ahead in
// the same snapshot, while leaving a usable cursor for very large projects.
export async function readStarts(api,path,view,signal){
  const module=view.module||'',q=view.query||''
  const exact=/^-?0x/i.test(q)?canonicalRva(q):''
  let cursor=view.cursor||'',first=null,last=null
  const rows=[],seen=new Set()
  for(let i=0;i<16;i++){
    if(signal?.aborted)throw new DOMException('Cancelled','AbortError')
    if(seen.has(cursor))throw fail('identity')
    seen.add(cursor)
    const url=queryURL(path+'/starts',{module,q,limit:60-rows.length,cursor,start:cursor?'':view.start||1})
    const page=await api(url,{signal})
    if(signal?.aborted)throw new DOMException('Cancelled','AbortError')
    if(!moduleId(page?.snapshot)||!Array.isArray(page.items)||rows.length+page.items.length>60||
      !Number.isSafeInteger(page.total)||page.total<0||!Number.isSafeInteger(page.start)||page.start<1||
      (!cursor&&page.start!==(view.start||1))||
      (first&&(page.snapshot!==first.snapshot||page.total!==first.total||page.start<=last.start))||
      (cursor&&page.start_cursor!==cursor))throw fail('identity')
    if(!q&&page.items.length!==Math.max(0,Math.min(60,page.total-page.start+1)))throw fail('identity')
    for(const item of page.items){
      if(!targetOf(item)||item.status!=='candidate'||(module&&module!==item.module)||
         (exact&&item.rva!==exact)||(!q&&item.row!==page.start+rows.length)||
         !Number.isSafeInteger(item.row)||item.row<page.start||item.row>page.total||
         item.row<=(rows.at(-1)?.row||0)||!Number.isSafeInteger(item.module_row)||item.module_row<1||
         typeof item.module_name!=='string'||typeof item.name!=='string'||!rva(item.address))throw fail('identity')
      rows.push(item)
    }
    if(!first)first=page
    last=page
    cursor=page.next
    if(!cursor||!q||!page.limited||rows.length===60)break
  }
  return {...first,items:rows,limited:last.limited,next:last.next}
}

export function timeline(initial){
  return {current:initial,back:[],forward:[]}
}

// Retain only recently visited project views. Active projects and drafts
// are stored separately and cannot be evicted by this display cache.
export function recentViews(limit=12){
  const entries=new Map()
  function set(id,value){
    entries.delete(id)
    entries.set(id,value)
    if(entries.size>limit)entries.delete(entries.keys().next().value)
    return value
  }
  return {set,get(id){return entries.has(id)?set(id,entries.get(id)):undefined}}
}

// Each step holds an opaque server cursor and display state, never a result
// array. Back restores the same search and page after following a cross-link.
export function move(history,{mode='push',change={},position,snapshot,indexStamp}){
  const {current,back,forward}=history
  const displayed=position==null?current:{...current,position}
  const previous=snapshot?{...displayed,cursor:snapshot}:displayed
  if(snapshot&&indexStamp!=null)previous.indexStamp=indexStamp
  const append=items=>[...items.slice(-49),previous]
  if(mode==='back')return back.length?
    {current:back.at(-1),back:back.slice(0,-1),forward:append(forward)}:history
  if(mode==='forward')return forward.length?
    {current:forward.at(-1),forward:forward.slice(0,-1),back:append(back)}:history
  const next={...displayed,...change}
  return mode==='replace'?{...history,current:next}:{current:next,back:append(back),forward:[]}
}

function integer(value){
  if(!rva(value))return null
  return value.startsWith('-')?-BigInt(value.slice(1)):BigInt(value)
}

export function canonicalRva(value){
  const n=typeof value==='string'?integer(value.trim()):null
  return n===null?'':n<0n?'-0x'+(-n).toString(16):'0x'+n.toString(16)
}

export function siteAddress(row,site){
  const address=integer(row?.address),start=integer(row?.rva),at=integer(site)
  if(address===null||start===null||at===null)return null
  const result=address-start+at
  return result>=0n&&result<(1n<<64n)?'0x'+result.toString(16):null
}

function key(value){
  const n=integer(value)
  return n===null?null:'0x'+n.toString(16)
}

// Preserve original text and multiple mappings in both directions. Token
// columns are one-based UTF-16 offsets with an exclusive end.
export function codeIndex(body){
  const source=typeof body?.pseudocode==='string'&&body.pseudocode?body.pseudocode.split(/\r?\n/):[]
  const listing=body?.instructions||[]
  const rows=new Map(),toCode=new Map(),toListing=new Map()
  for(const [i,row] of listing.entries()){
    const address=key(row.address)
    if(address)rows.set(address,rows.has(address)?null:i)
  }
  // The existing Studio mapper rejects stale text, duplicate instruction
  // addresses and invalid token spans before exposing any line links.
  const {byLine,spans,missing}=sourceLinks(body)
  for(const [line,addresses] of byLine){
    const indices=new Set()
    toListing.set(line-1,indices)
    for(const address of addresses){
      const i=rows.get(address)
      indices.add(i)
      if(!toCode.has(i))toCode.set(i,new Map())
      toCode.get(i).set(line-1,[])
    }
  }
  for(const token of body?.line_map||[]){
    if(!token||token.address==null)continue
    const line=token.line-1,i=rows.get(key(token.address))
    const from=token.column-1,to=token.end_column-1
    if(toCode.get(i)?.has(line)&&Number.isSafeInteger(token.line)&&Number.isSafeInteger(token.column)&&
        Number.isSafeInteger(token.end_column)&&from>=0&&to>from&&to<=source[line].length&&
        token.text===source[line].slice(from,to)){
      toCode.get(i).get(line).push([from,to])
    }
  }
  return {source,listing,rows,toCode,toListing,spans,unmapped:missing}
}

export function locate(index,side,point){
  const lines=new Map(),instructions=new Set()
  if(side==='source'){
    if(index.source[point]!==undefined)lines.set(point,[])
    for(const i of index.toListing.get(point)||[])instructions.add(i)
  }else{
    const i=side==='address'?index.rows.get(key(point)):point
    if(index.listing[i])instructions.add(i)
  }
  for(const i of instructions){
    for(const [line,ranges] of index.toCode.get(i)||[]){
      if(side==='source'&&line!==point)continue
      if(!lines.has(line))lines.set(line,[])
      for(const range of ranges)lines.get(line).push(range)
    }
  }
  return {lines,instructions}
}

// A small, in-window bookmark. Never retain the body, code index or a
// positional instruction number in history. A source line can name several
// instructions, including disjoint addresses and shared source ranges.
export function codeBookmark(row,index,side,value){
  const owner=targetOf(row)
  if(!owner||!moduleId(row.module_sha256))return null
  let line=null,items
  if(side==='source'){
    if(!Number.isSafeInteger(value)||value<0)return null
    line=index.source[value]
    if(typeof line!=='string'||line.length>4096)return null
    items=index.toListing.get(value)||new Set()
    if(items.size>32)return null
  }else if(side==='listing'||side==='address'){
    const i=side==='address'?index.rows.get(key(value)):value
    if(!Number.isSafeInteger(i)||i<0||!index.listing[i])return null
    value=key(index.listing[i].address)
    items=[i]
  }else return null
  const sites=[]
  for(const i of items){
    const instruction=index.listing[i]
    const address=key(instruction?.address),bytes=instruction?.bytes
    if(!address||index.rows.get(address)!==i||typeof bytes!=='string'||!bytes||bytes.length>128)return null
    sites.push([address,bytes])
  }
  return {...owner,digest:row.module_sha256,side,value,proof:JSON.stringify([line,sites])}
}

export function restoreBookmark(row,index,mark){
  if(!mark||!sameTarget(row,mark)||row.module_sha256!==mark.digest)return null
  const value=mark.side==='listing'?index.rows.get(mark.value):mark.value
  const current=codeBookmark(row,index,mark.side,value)
  return current&&current.proof===mark.proof?{side:mark.side,value}:null
}

export function markedText(text,ranges){
  const pieces=[]
  let offset=0
  for(const [from,to] of [...ranges].sort((a,b)=>a[0]-b[0])){
    if(offset<from)pieces.push({text:text.slice(offset,from)})
    if(to>offset)pieces.push({text:text.slice(Math.max(from,offset),to),marked:true})
    offset=Math.max(offset,to)
  }
  if(offset<text.length)pieces.push({text:text.slice(offset)})
  return pieces
}

// A selection also activates its project. Serialize the writes globally but
// coalesce unsent positions only within the same project. An activation-only
// request must never erase the location a previous visit just selected.
export function selections(api){
  let tail=Promise.resolve(),pending=0
  const positions=new Map()
  return (id,selection)=>{
    const target=targetOf(selection)
    if(!projectId(id)||selection!=null&&!target&&!(moduleId(selection.module)&&selection.rva===null))
      return Promise.reject(fail('identity'))
    const where=selection==null?null:{module:selection.module,rva:target?canonicalRva(target.rva):null}
    const request=++pending
    if(where)positions.set(id,request)
    const write=async()=>{
      const path=projectURL(id)
      if(!where){
        if(request!==pending)return null
        const result=await post(api,path+'/activate')
        if(result?.active!==id)throw fail('identity')
        return result
      }
      if(positions.get(id)!==request)return null
      positions.delete(id)
      const result=await post(api,path+'/select',where)
      if(!sameTarget(where,target?result?.function:result?.selection))throw fail('identity')
      return result
    }
    const active=tail.then(write)
    tail=active.catch(()=>{})
    return active
  }
}

const textOf=note=>({text:note?.text||'',group:note?.group||'',revision:note?.revision??0})
const receivedNote=note=>({...textOf(note),inherited:note?.inherited===true})
const sameNote=(a,b)=>a.text===b.text&&a.group===b.group
const ordinary={manual:false,restoredFrom:null}

// Use the origin only while it describes this exact saved note. A draft
// can outlive its last detail response, including across a conflict.
export function noteOrigin(path,note,state){
  const other=note?.origin_project
  if(!projectId(other)||typeof path!=='string'||!/^\/deep\/[0-9a-f]{32}$/.test(path)||
    projectURL(other)===path||note.inherited!==true||state?.inherited!==true||
    state.manual||state.status!=='saved'||!Number.isSafeInteger(note.revision)||
    note.revision<=0||state.revision!==note.revision||!sameNote(state,note))return null
  return other
}

// One draft per project, module and RVA. Its lifecycle is independent of
// the currently visible function. Only an acknowledged revision is clean.
export function noteDraft(initial,save,onChange=()=>{}){
  let saved=receivedNote(initial),state={...saved,...ordinary,status:'saved'},timer,saving=false,observed=null
  const listeners=new Set()
  function publish(patch){
    state={...state,...patch}
    onChange(state)
    for(const cb of listeners)cb()
  }
  function later(){
    clearTimeout(timer)
    timer=setTimeout(write,500)
  }
  function change(fields){
    const next={...state,...fields}
    if(sameNote(next,state))return
    if(state.status==='conflict'){publish(fields);return}
    // Passing through the saved text while typing is not an instruction
    // to turn autosave back on for a restored draft.
    if(state.manual){
      publish({...fields,status:saving?'saving':'restored',error:null})
      return
    }
    if(!saving&&sameNote(next,saved)){
      clearTimeout(timer)
      publish({...fields,...ordinary,status:'saved',error:null})
      return
    }
    publish({...fields,status:'pending',error:null})
    later()
  }
  function receive(note){
    const remote=receivedNote(note)
    if(remote.revision<=saved.revision)return
    if(saving){
      if(!observed||observed.revision<remote.revision)observed=remote
    }else if(state.status==='saved'){
      saved=remote
      publish(saved)
    }else if(!state.remote||state.remote.revision<remote.revision){
      clearTimeout(timer)
      publish({remote,status:'conflict'})
    }
  }
  async function write(){
    clearTimeout(timer)
    if(saving||state.status==='saved'||state.status==='conflict')return
    const before=textOf(state)
    const draft={...before,group:before.group.trim()}
    saving=true
    publish({status:'saving'})
    try{
      const result=await save(draft)
      if(!Number.isSafeInteger(result?.revision)||!sameNote(result,draft)||result.inherited||
          result.revision<draft.revision||(result.revision===draft.revision&&
            (!sameNote(saved,draft)||saved.inherited)))throw fail('receipt')
      saved=receivedNote(result)
      if(sameNote(before,state))publish({...saved,...ordinary,status:'saved',error:null})
      else{
        publish({revision:saved.revision,inherited:saved.inherited,status:state.manual?'restored':'pending'})
        if(!state.manual)later()
      }
    }catch(error){
      publish({status:error.status===409?'conflict':'failed',error})
    }finally{
      saving=false
      const latest=observed
      observed=null
      if(latest)receive(latest)
    }
  }
  return {
    get:()=>state,
    subscribe(cb){listeners.add(cb);return ()=>listeners.delete(cb)},
    change,write,receive,
    acknowledge(){
      if(state.status!=='saved'||!state.inherited)return
      publish({status:'pending'})
      return write()
    },
    // A restore is an explicit review draft. Its text may change several
    // times and it must not be committed by the usual autosave or unmount.
    restore(note){
      if(saving||state.status!=='saved'||!Number.isSafeInteger(note?.revision)||note.revision<0||
          note.revision>=saved.revision||typeof note.text!=='string'||typeof note.group!=='string'||
          sameNote(saved,note))return false
      clearTimeout(timer)
      publish({text:note.text,group:note.group,status:'restored',error:null,manual:true,restoredFrom:note.revision})
      return true
    },
    discard(){
      if(saving||!state.manual||state.status==='conflict')return
      publish({...saved,...ordinary,status:'saved',error:null})
    },
    resolve(keepDraft){
      if(state.status!=='conflict'||!state.remote)return
      saved=state.remote
      const next=keepDraft?{...textOf(state),revision:saved.revision,inherited:saved.inherited}:saved
      const dirty=!sameNote(next,saved)
      publish({...next,...(dirty?{}:ordinary),status:dirty?'pending':'saved',remote:null,error:null})
      if(dirty)return write()
    }
  }
}

export function revisionChoices(data){
  if(!projectId(data?.id)||!data.ready||!Number.isSafeInteger(data.modules)||data.modules<1||
     !['paused','error','cancelled','partial','complete'].includes(data.status)||
     typeof data.profile!=='string'||!data.profile)return []
  return ['compact','standard'].filter(choice=>{
    const next=data.profiles?.[choice]
    return typeof next==='string'&&next&&next!==data.profile
  })
}

export async function rebuildStored(api,project,memory,signal){
  if(!revisionChoices(project).includes(memory))throw fail('identity')
  if(signal?.aborted)throw new DOMException('Cancelled','AbortError')
  const reply=await api(projectURL(project.id)+'/revision',{
    method:'POST',body:JSON.stringify({expected:project.profile,memory}),signal
  })
  if(signal?.aborted)throw new DOMException('Cancelled','AbortError')
  if(!projectId(reply?.id)||reply.id===project.id||reply.base!==project.id||
      reply.profile!==project.profiles[memory]||typeof reply.created!=='boolean'||
      reply.modules!==project.modules)throw fail('receipt')
  return reply
}

// Pass the original JSON as a Blob. Never round addresses or counters by
// parsing and serializing a report on its way to the local verifier.
export async function verifyReport(api,id,file,signal){
  if(!Number.isSafeInteger(file?.size)||!file.size||file.size>16*1024*1024)throw fail('report')
  const result=await api(projectURL(id)+'/verify',{
    method:'POST',headers:{'Content-Type':'application/json'},body:file,signal
  })
  const categories=['missing','extra','unavailable','changed']
  if(typeof result?.matches!=='boolean'||typeof result.profile_matches!=='boolean'||
      !Number.isSafeInteger(result.matched)||!Number.isSafeInteger(result.modules)||
      result.matched<0||result.matched>result.modules||
      !categories.every(k=>Array.isArray(result[k])&&result[k].every(moduleId))||
      (result.matches&&(!result.modules||result.matched!==result.modules||categories.some(k=>result[k].length)))){
    throw fail('receipt')
  }
  return result
}

export function earlyCount(early,key){
  if((key==='direct'||key==='frames'||key==='limited')&&early?.range_modules===0)return null
  if(key==='sites'&&early?.import_modules===0)return null
  const value=early?.[key]
  return Number.isSafeInteger(value)&&value>=0?value:null
}

export function reportProgress(data){
  if(data?.matches!==true||data.profile_matches!==true||!data.progress)return []
  const rows=[]
  for(const key of ['known','successful','partial','errors','skipped','remaining','links','unresolved',
    'covered','unknown','executable','starts','frames','direct','sites','limited']){
    const values=data.progress[key]
    if(!Array.isArray(values)||values.length!==2||
       !values.every(n=>typeof n==='string'&&/^(?:0|[1-9]\d{0,18})$/.test(n)))continue
    const [recorded,local]=values.map(n=>BigInt(n))
    if(recorded>9223372036854775807n||local>9223372036854775807n)continue
    rows.push({key,recorded,local,changed:recorded!==local})
  }
  return rows
}

// Page buttons and arrow shortcuts must produce the same cursor history.
// Preserve display selectors only, including the address behind an exact jump.
export function adjacentPage(page,start,trail=[],forward,allowJump=false){
  const begin=page.start||start.start||1
  if(!forward){
    if(trail.length)return {...trail.at(-1),trail:trail.slice(0,-1)}
    return allowJump&&begin>1?{cursor:'',start:Math.max(1,begin-60),trail:[]}:null
  }
  if(!page.next)return null
  const current=start.rva?{rva:start.rva}:{cursor:page.start_cursor||start.cursor||'',start:start.start||1}
  if(start.focus)current.focus=start.focus
  return {cursor:page.next,start:begin+page.items.length,trail:[...trail.slice(-99),current]}
}

export function catalogNavigation(items,kind,format,selection){
  const targets=[]
  for(const [index,item] of items.entries()){
    const candidate=(kind==='starts'||kind==='missing')&&item.status==='candidate'
    const api=kind==='imports'&&format==='ELF'&&item.symbol
    if(!api&&!(item.rva&&(candidate||kind==='exports')))continue
    // Re-indexing a missing-start page can move a row. Do not use the old
    // ordinal alone when returning from an inspected function.
    const key=JSON.stringify([item.rva,item.symbol,item.name,item.library,item.version,item.ordinal])
    targets.push({index,key})
  }
  const matches=selection?targets.filter(item=>item.key===selection.key):[]
  const match=matches.length===1?matches[0]:matches.find(item=>item.index===selection?.index)
  return {targets,current:match||targets[0],missing:!!selection&&!match}
}

// Roving focus applies to the visible page only. Paging the project remains
// an explicit action so the background job cannot move the keyboard cursor.
export function focusIndex(key,current,count,step=10){
  if(!Number.isSafeInteger(count)||!Number.isSafeInteger(current)||current<0||current>=count)return null
  const choices={ArrowUp:current-1,ArrowDown:current+1,PageUp:current-step,PageDown:current+step,Home:0,End:count-1}
  return Object.hasOwn(choices,key)?Math.max(0,Math.min(count-1,choices[key])):null
}

// A loader ordinal belongs to one catalog snapshot. The RVA alone is not
// unique across the images of a project. Never retain rows, code or notes.
export function indexEntry(table,item){
  const target=targetOf(item)
  if(!target||item.table&&item.table!==table)return null
  if(table==='functions')return {table,...target}
  return table==='starts'&&Number.isSafeInteger(item.row)&&item.row>0?
    {table,...target,row:item.row}:null
}

export function indexEntryAt(table,items,entry){
  if(!entry||entry.table!==table||!indexEntry(table,entry))return -1
  const matches=item=>sameTarget(item,entry)&&(table!=='starts'||item.row===entry.row)
  const at=items.findIndex(matches)
  return at>=0&&!items.slice(at+1).some(matches)?at:-1
}

// Keep the opening row on the reader step. Forward can repeat a visit,
// while an unrelated link from the reader starts its own return path.
export function workspaceMove(history,{mode='push',origin,change={},...rest}){
  // A new visit supplies its own entry point even if the RVA happens to
  // match. Older selections remain on their original Back/Forward entries.
  if(Object.hasOwn(change,'selected'))
    change={address:null,absolute:null,codeMark:null,edgeView:null,...change}
  const row=indexEntry(history.current.table,origin)
  if(mode==='push'&&(row||history.current.indexOrigin))change={...change,indexOrigin:row}
  const next=move(history,{...rest,mode,change})
  const restore=mode==='back'&&next!==history?indexEntry(next.current.table,history.current.indexOrigin):null
  return {history:next,restore}
}

export function indexCommand(event,current,page,view){
  if(event.defaultPrevented||event.isComposing||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return null
  const row=indexEntry(view.table,page?.items?.[current])
  if(!row)return null
  const key=event.key
  if(key==='Escape'||key==='ArrowUp'&&current===0)return {action:'search'}
  if(key==='ArrowLeft'||key==='ArrowRight'){
    const target=adjacentPage(page,{...view,focus:row},view.trail,key==='ArrowRight',view.table==='functions'||!view.query)
    if(!target)return null
    const {focus,...change}=target
    return {action:'page',change,focus:focus||null}
  }
  const index=focusIndex(key,current,page.items.length)
  return index==null?null:{action:'row',index}
}

// The loader knows how many rows it parsed before the catalog pager can
// show them all. A cursor may refer to an even earlier committed snapshot.
export function catalogURL(path,module,kind,page={}){
  if(!moduleId(module)||!['starts','missing','exports','imports','dependencies'].includes(kind))throw fail('identity')
  const missing=kind==='missing'
  if(page.rva){
    if(kind!=='starts'||page.cursor||!canonicalRva(page.rva))throw fail('identity')
    return queryURL(path+'/catalog',{module,kind,limit:60,rva:canonicalRva(page.rva)})
  }
  return queryURL(path+(missing?'/missing':'/catalog'),{module,kind:missing?'':kind,
    cursor:page.cursor,limit:60,start:page.cursor?'':page.start||1})
}

export function catalogCoverage(data,kind){
  const meta=data?.metadata
  const parsed=kind==='missing'?meta?.indexed?.starts:meta?.counts?.[kind]
  const indexed=kind==='missing'?meta?.missing:meta?.indexed?.[kind],visible=data?.total
  return {parsed,indexed,visible,queued:meta?.status==='queued',partial:!!meta?.partial,
    more:Number.isSafeInteger(indexed)&&Number.isSafeInteger(visible)&&visible<indexed}
}

// A call may name a local PLT stub and a supplier at the same time. A
// declaration in a different module must never replace the instruction's
// own destination. Supplier navigation requires a checked versioned link.
export function loaderImport(edge){
  const info=edge?.import
  if(!info||!rva(info.thunk)||!rva(info.slot)||typeof info.symbol!=='string'||!info.symbol.trim()||
    typeof info.origin!=='string'||!info.origin.trim()||
    !['linked','possible','ambiguous','unresolved'].includes(info.status))return null
  if(edge.kind==='direct'){
    if(!rva(edge.target)||key(edge.target)!==key(info.thunk))return null
  }else if(edge.kind!=='import'||edge.target!=null)return null
  const text=value=>typeof value==='string'?value:''
  const library=text(info.library),version=text(info.version)
  const candidates=[]
  if(Array.isArray(info.candidates)){
    for(const row of info.candidates.slice(0,3)){
      const target=targetOf({module:row?.mid,rva:row?.rva})
      if(target)candidates.push({...target,library:text(row.library),symbol:text(row.symbol),
        version:text(row.version),origin:text(row.origin),indexed:row.known_function===true})
    }
  }
  const target=targetOf({module:info.target_mid,rva:info.target_rva})
  const match=candidates.find(row=>sameTarget(row,target)&&row.library===library&&row.version===version&&row.symbol===info.symbol)
  const truncated=!!info.truncated||info.candidates?.length>3
  const checked=info.status==='linked'&&library&&version&&target&&!truncated&&
    (info.candidates==null||(info.candidates.length===1&&match))
  const status=info.status==='linked'&&!checked?'possible':info.status
  return {status,provider:checked?target:null,indexed:!!(checked&&match?.indexed),candidates,truncated,
    symbol:info.symbol,library,version,origin:info.origin,thunk:info.thunk,slot:info.slot,
    reason:status===info.status?text(info.reason):'',relocation:rva(info.relocation)?info.relocation:null,
    symbolIndex:Number.isSafeInteger(info.symbol_index)?info.symbol_index:null,bytes:text(info.bytes)}
}

// Preview rows come from a separate best-effort decoder. A reply must
// belong to the exact loader record and cannot stand in for a saved body.
export function previewDetails(module,candidate,data,unwind=false){
  const requested=targetOf({module,rva:candidate?.rva})
  if(!requested||!sameTarget(requested,data)||candidate.status!=='candidate'||
      data.candidate?.rva!==candidate.rva||data.candidate?.status!=='candidate'||
      !rva(candidate.address)||key(data.address)!==key(candidate.address)||
      key(data.candidate.address)!==key(candidate.address))throw fail('identity')
  if(!['preview','unavailable'].includes(data.status)||data.partial!==true||unwind!==!!data.unwind||
      !Array.isArray(data.instructions)||!Array.isArray(data.edges)||
      !Array.isArray(data.limits)||data.limits.some(x=>typeof x!=='string')||
      (data.status==='unavailable'&&(data.instructions.length||data.edges.length)))throw fail('receipt')
  const decoded=new Set()
  for(const row of data.instructions){
    if(!rva(row?.address)||siteAddress(candidate,row.rva)!==key(row.address)||
        typeof row.mnemonic!=='string'||typeof row.text!=='string'||typeof row.bytes!=='string')throw fail('receipt')
    decoded.add(row.rva)
  }
  for(const edge of data.edges){
    if(!decoded.has(edge?.site)||edge.source!==candidate.rva||typeof edge.kind!=='string'||
        (edge.target!=null&&(!rva(edge.target)||edge.kind!=='direct')))throw fail('receipt')
  }
  if(unwind){
    const {extent,returns}=data
    if(!Array.isArray(returns)||returns.some(address=>!decoded.has(address)))throw fail('receipt')
    if(extent!=null&&(extent.rva!==candidate.rva||!rva(extent.end)||!Number.isSafeInteger(extent.size)||
        extent.size<1||integer(extent.end)-integer(extent.rva)!==BigInt(extent.size)||
        typeof extent.complete!=='boolean'||typeof extent.origin!=='string'))throw fail('receipt')
  }
  return data
}

// A compact path may collapse matching endpoints, never a broken or
// ambiguous edge. An unreachable destination remains visible after a gap.
export function routeNodes(result,selected,goal){
  if(!targetOf(result?.start)||!sameTarget(result.start,selected)||
      !sameTarget(result.goal,goal)||(goal&&!targetOf(goal)))throw fail('identity')
  if(!['linked','unknown','partial'].includes(result.status)||!Array.isArray(result.steps))throw fail('receipt')
  const nodes=[{row:result.start,action:'origin'}]
  for(const edge of result.steps){
    if(edge?.status!=='linked'||!targetOf(edge.target)||!sameTarget(nodes.at(-1).row,edge.source))throw fail('receipt')
    nodes.push({row:edge.target,action:'point',kind:edge.kind})
  }
  if(result.status==='linked'){
    if(goal&&!sameTarget(nodes.at(-1).row,goal))throw fail('receipt')
    if(goal&&nodes.length>1)nodes.at(-1).action='goal'
  }else if(goal)nodes.push({row:result.goal,action:'goal',kind:'gap'})
  return nodes
}

// Direct operands from the ELF range index are local to one image.
// Check both the requested endpoint and the address basis before allowing
// the UI to follow a destination or highlight a source instruction.
const callFields=['kind','source','target','site','address','bytes','text','origin']

export function canLocateIncoming(edge){
  return typeof edge?.incoming_cursor==='string'&&/^[A-Za-z0-9_-]{1,480}$/.test(edge.incoming_cursor)&&
    callFields.every(key=>typeof edge[key]==='string'&&edge[key].length>0)
}

export function validRangePage(data,candidate,direction,anchor=null){
  if(data?.partial!==true||!['pending','running','partial','indexed','unavailable'].includes(data.status)||
      !['in','out'].includes(direction)||!Array.isArray(data.items)||
      ![data.processed,data.total,data.edges].every(n=>Number.isSafeInteger(n)&&n>=0)||data.processed>data.total)return false
  // Only a running, partial or indexed pass can publish calls and cursors.
  if((data.status==='pending'||data.status==='unavailable')&&(data.items.length||data.next!=null))return false
  if(data.source&&(data.source.rva!==candidate.rva||data.source.partial===false))return false
  if(anchor&&(direction!=='in'||!canLocateIncoming(anchor)||data.items.length!==1||data.next!==null||
      !callFields.every(key=>data.items[0]?.[key]===anchor[key])))return false
  return data.items.every(item=>item?.kind==='direct'&&rva(item.source)&&rva(item.site)&&rva(item.target)&&
    rva(item.address)&&siteAddress(candidate,item.site)===key(item.address)&&
    item[direction==='in'?'target':'source']===candidate.rva)
}

export function symbolNames(row){
  const present=value=>typeof value==='string'&&value.trim().length>0
  const originals=[...new Set([row?.name,row?.raw_name].filter(present))]
  const display=present(row?.display_name)?row.display_name:originals[0]||row?.rva||''
  return {display,originals,tooltip:[...new Set([display,...originals])].join(' · ')}
}

// Module hashes and RVAs may be shared across many revisions of a project.
export function comparisonProjects(data,{path,other,support}){
  const pair=data?.projects
  const extra=support==null||support===''?null:support
  return projectId(pair?.current)&&path===projectURL(pair.current)&&
    projectId(other)&&other!==pair.current&&pair.other===other&&pair.support===extra&&
    (extra===null||(projectId(extra)&&extra!==pair.current&&extra!==other))
}

export function comparisonPage(data,query){
  if(!comparisonProjects(data,query)||!Array.isArray(data.items)||data.items.length>200)return false
  const hinted=data.items.filter(row=>Object.hasOwn(row||{},'provider_hint'))
  const info=data.provider_check
  if(!info)return !hinted.length
  if(!Number.isInteger(info.checked)||info.checked<hinted.length||info.checked>data.items.length||
      info.flagged!==hinted.length||![null,'time','thunks','modules'].includes(info.limit))return false
  const exact=value=>rva(value)&&canonicalRva(value)===value
  return hinted.every(({before,after,status,provider_hint:h})=>status==='review'&&
    h?.scope==='single-call-thunk'&&h.local_status==='stable'&&!!targetOf(before)&&
    sameTarget(before,after)&&before.name===after.name&&before.address===after.address&&
    [before.address,before.rva,h.site,h.rva].every(exact)&&
    ![before.address,before.rva,h.site,h.rva].some(x=>x.startsWith('-'))&&BigInt(h.site)>=BigInt(before.rva))
}

// A provider comparison applies only to one shared entry in two selected
// projects. The server checks ownership in its database snapshot. Validate
// the returned scope, identities and route before exposing any navigation.
export function bindingEvidence(data,{path,other,before,after}){
  if(!Object.hasOwn(data||{},'dependencies'))return null
  const exact=n=>rva(n)&&canonicalRva(n)===n
  const point=row=>!!targetOf(row)&&exact(row.rva)
  const entry=data.before
  if(typeof path!=='string'||!/^\/deep\/[0-9a-f]{32}$/.test(path)||!projectId(other)||path===projectURL(other)||
     ![entry,data.after,before,after].every(p=>point(p)&&sameTarget(p,entry)&&p.address===entry.address)||
     !exact(entry.address)||entry.address.startsWith('-')||
     !Array.isArray(data.alternatives)||data.alternatives.length||data.truncated!==false)throw fail('identity')

  const links=data.dependencies
  if(links?.scope!=='two-calls-and-endpoint-thunk')throw fail('receipt')
  const {local_status:local,local_limits:localLimits,nodes,examined,different,changes,limit_keys:limits}=links
  const bounded=(value,max)=>Number.isSafeInteger(value)&&value>=0&&value<=max
  if(!['stable','review'].includes(local)||!Array.isArray(localLimits)||localLimits.length>16||
     !localLimits.every(text=>typeof text==='string'&&text.length<=1024)||
     !bounded(nodes,16)||!bounded(examined,64)||!bounded(different,examined)||examined<nodes-1+different||
     !Array.isArray(changes)||changes.length!==Math.min(4,different)||
     !Array.isArray(limits)||limits.length>16||new Set(limits).size!==limits.length||
     !limits.every(text=>typeof text==='string'&&/^[a-z][a-z0-9_-]{0,63}$/.test(text))||
     (different>4)!==limits.includes('example-bound')||
     (nodes>0&&limits.includes('shared-entry-unavailable'))||
     (!nodes&&(examined||!limits.some(code=>['shared-entry-unavailable','dependency-time'].includes(code)))))throw fail('receipt')
  const status=different?'review':limits.length?'unknown':'same'
  const combined=local==='review'||different?'review':limits.length?'unknown':'stable'
  if(links.status!==status||data.status!==combined)throw fail('receipt')

  // Several examples may share the same prefix. A site may not acquire
  // a second destination or be counted twice as a differing endpoint.
  const ids=new Map(),sites=new Map(),sources=new Set()
  const name=ref=>ref.module+':'+ref.rva
  for(const item of changes){
    if(!Array.isArray(item?.path)||item.path.length>2||!point(item.before)||!point(item.after)||
       sameTarget(item.before,item.after))throw fail('receipt')
    let current=entry
    const seen=new Set()
    for(const [i,edge] of [...item.path,item.call].entries()){
      const last=i===item.path.length
      if(!point(edge?.source)||!sameTarget(edge.source,current)||seen.has(name(current))||
         !Number.isSafeInteger(edge.id)||edge.id<1||!exact(edge.site)||
         (Object.hasOwn(edge,'computed')&&edge.computed!==false)||(Object.hasOwn(edge,'status')&&edge.status!=='linked')||
         (current.module===entry.module&&!siteAddress(entry,edge.site)))throw fail('receipt')
      if(last){
        if(edge.kind!=='import'||edge.target!=null||item.before.module===current.module||
           item.after.module===current.module||(i===2&&edge.site!==current.rva))throw fail('receipt')
      }else if(!point(edge.target)||!['direct','import'].includes(edge.kind)||
        (edge.kind==='direct')!==(edge.target.module===current.module))throw fail('receipt')
      const source=name(current),site=source+':'+edge.site
      const signature=site+':'+(last?'end':name(edge.target))
      if((ids.has(edge.id)&&(last||ids.get(edge.id)!==signature))||
         (sites.has(site)&&sites.get(site)!==edge.id))throw fail('receipt')
      sites.set(site,edge.id)
      ids.set(edge.id,signature)
      seen.add(source)
      sources.add(source)
      current=edge.target
    }
  }
  if(sources.size>nodes||ids.size>examined)throw fail('receipt')
  return links
}

// A linker can give an import thunk and a provider the same symbol and
// even the same RVA. A candidate must match the role on the selected side.
// The service verifies the underlying edge, declaration and install name.
export function roleEvidence(data,{path,other,before,after,support}){
  const paired=Object.hasOwn(data||{},'role_match'),extra=Object.hasOwn(data||{},'support_role_match')
  const claims=Array.isArray(data?.evidence_keys)?data.evidence_keys.filter(key=>key==='binding-role').length:0
  if(!paired&&!extra&&!claims)return null
  const valid=row=>!!targetOf(row)&&canonicalRva(row.rva)===row.rva
  const selected=(entry,row)=>valid(entry)&&sameTarget(entry,row)&&entry.name===row.name&&
    entry.address===row.address&&rva(entry.address)&&canonicalRva(entry.address)===entry.address&&!entry.address.startsWith('-')
  if(typeof path!=='string'||!/^\/deep\/[0-9a-f]{32}$/.test(path)||!projectId(other)||path===projectURL(other)||
      !selected(data.before,before)||!selected(data.after,after)||typeof before.name!=='string'||
      !before.name||before.name!==after.name||before.module===after.module||
      !Array.isArray(data.alternatives)||data.alternatives.length||data.truncated!==false||
      (extra&&(!projectId(support)||path===projectURL(support)||other===support||!data.support)))throw fail('identity')
  if(claims!==Number(paired)||(paired&&(!Array.isArray(data.evidence)||data.evidence.length!==data.evidence_keys.length))){
    throw fail('receipt')
  }
  const role=(paired?data.role_match:data.support_role_match)?.role
  if(!['thunk','export'].includes(role))throw fail('receipt')
  const bindings=[]
  function binding(item,project){
    if(!Number.isSafeInteger(item?.edge)||item.edge<1||!valid(item.thunk)||!valid(item.export)||
        item.thunk.module===item.export.module)throw fail('receipt')
    return {project,edge:item.edge,thunk:targetOf(item.thunk),export:targetOf(item.export)}
  }
  function check(match,project,expected){
    if(match?.role!==role)throw fail('receipt')
    const left=binding(match.before,path.slice(6)),right=binding(match.after,project)
    if(!sameTarget(left[role],before)||right[role].module===before.module||
        (expected&&!sameTarget(right[role],expected)))throw fail('identity')
    const first=bindings[0]
    if(!first)bindings.push(left)
    else if(first.edge!==left.edge||!sameTarget(first.thunk,left.thunk)||!sameTarget(first.export,left.export)){
      throw fail('identity')
    }
    bindings.push(right)
  }
  if(paired)check(data.role_match,other,after)
  if(extra)check(data.support_role_match,support)
  return {role,bindings}
}
