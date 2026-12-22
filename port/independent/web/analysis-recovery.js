// SPDX-License-Identifier: MIT
// Only a current GET can establish a document's state. A websocket frame
// can request another read, never supply the contents of a result.
export const analysisPending=status=>['queued','importing','analyzing'].includes(status)
export const analysisReadable=data=>data?.status==='ready'&&!data.analysis_missing&&!data.analysis_outdated

// Keep the fast path for short jobs. The 95 intervals add up to 522.5 s,
// beyond the worker's 420 s load limit. A queued file can take longer, so
// exhaustion pauses the checks without claiming the analysis has failed.
export function analysisDelay(reads){
  return reads>=96?null:Math.min(8000,550*2**Math.floor((reads-1)/10))
}

export function followAnalysis({id,projectId,read,update,problem}){
  let timer,request,closed=false,reads=0,failures=0,last,unreachable=false,blocked=false
  const cancel=()=>{
    clearTimeout(timer)
    request?.abort()
    request=null
  }
  const schedule=delay=>{
    cancel()
    if(!closed&&delay!=null)timer=setTimeout(check,delay)
  }
  function failed(error,retry){
    unreachable=retry
    blocked=!retry
    const delay=retry?[550,1500,3000][failures++]:null
    schedule(delay)
    update({error,recoverable:retry,retrying:delay!=null})
  }
  async function check(){
    if(closed)return
    const controller=request=new AbortController()
    timer=setTimeout(()=>{
      if(request===controller)failed(problem('timeout'),true)
    },10000)
    let data
    try{
      data=await read(controller.signal)
    }catch(error){
      if(!controller.signal.aborted)failed(error,!error.status||error.status>=500)
      return
    }
    if(controller.signal.aborted)return
    clearTimeout(timer)
    request=null
    if(!data||data.id!==id||data.project_id!==projectId){
      failed(problem('mismatch'),false)
      return
    }
    const pending=analysisPending(data.status)
    if(!pending&&!['ready','imported','interrupted','error','partial'].includes(data.status)){
      failed(problem('status'),false)
      return
    }
    unreachable=false
    failures=0
    last=data
    const delay=pending?analysisDelay(++reads):null
    if(delay!=null)schedule(delay)
    update({data,paused:pending&&delay===null})
  }
  function signal(item){
    if(closed||blocked||analysisReadable(last))return
    if(item.type==='connected'){
      if(unreachable||analysisPending(last?.status))schedule(100)
    }else if(item.type==='job'&&item.binary_id===id&&['done','error','interrupted'].includes(item.status)){
      // Normally the following binary event refreshes the app straight away
      // and disposes this timer. Cover a dropped event or a stalled HTTP read.
      schedule(120)
    }
  }
  check()
  return {signal,close(){closed=true;cancel()}}
}

// Pair intake owns a fresh project. Keep one analysis in flight, validate
// each saved file against its upload receipt, and leave partial work in the
// library on failure. Never cancel an unrelated job discovered by polling.
export async function importBuildPair({files,signal,upload,read,cancel,listen,update,problem}){
  const stopped=()=>{if(signal.aborted)throw problem('stopped')}
  if(files.length!==2)throw problem('count')
  for(const file of files){
    if(!file?.size||file.size>128*1024*1024)throw problem('size')
    const bytes=new Uint8Array(await file.slice(0,4).arrayBuffer())
    const magic=Array.from(bytes,v=>v.toString(16).padStart(2,'0')).join('')
    if(!magic.startsWith('4d5a')&&!['7f454c46','cffaedfe','cefaedfe','feedface','feedfacf'].includes(magic))
      throw problem('format')
    stopped()
  }
  const ready=[]
  const id=value=>typeof value==='string'&&/^[0-9a-f]{32}$/.test(value)
  for(const [index,file] of files.entries()){
    stopped()
    update(index,'upload')
    const project=ready[0]?.project_id
    // Let an in-flight upload return its own job handle even after Stop.
    const {binary,job}=await upload(project?'/projects/'+project+'/binaries':'/projects/open',file)
    if(!id(binary?.id)||!id(binary.project_id)||!id(job?.id)||job.binary_id!==binary.id||
        (project&&project!==binary.project_id)||binary.id===ready[0]?.id||
        !/^[0-9a-f]{64}$/.test(binary.sha256)||file.size!==binary.size)throw problem('mismatch')
    let watch,abort
    try{
      stopped()
      update(index,'reading')
      const current=await new Promise((resolve,reject)=>{
        abort=()=>reject(problem('stopped'))
        signal.addEventListener('abort',abort,{once:true})
        watch=followAnalysis({
          id:binary.id,projectId:binary.project_id,problem,
          read:request=>read(binary.id,request),
          update:({data,error,retrying,paused})=>{
            if(error){if(!retrying)reject(error);return}
            if(paused){reject(problem('paused'));return}
            if(data.sha256!==binary.sha256||data.size!==binary.size){reject(problem('mismatch'));return}
            if(analysisPending(data.status))return
            if(analysisReadable(data))resolve(data)
            else reject(problem('analysis'))
          }
        })
        listen(watch.signal)
      })
      stopped()
      ready.push(current)
      update(index,'ready')
    }finally{
      if(abort)signal.removeEventListener('abort',abort)
      listen(null)
      watch?.close()
      if(signal.aborted){
        try{await cancel(job.id)}catch(error){if(error.status!==409)throw problem('cancel')}
      }
    }
  }
  return ready
}
