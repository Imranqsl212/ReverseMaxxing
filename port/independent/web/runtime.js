const uiText=(en,ru)=>globalThis.document?.documentElement?.lang==='en'?en:ru
// Only this owner of the disposable worker can cancel a pending run.
export function runProgram(language,source,stdin,signal,progress) {
  return new Promise((resolve,reject)=>{
    if(signal.aborted)return reject(Error(uiText("Execution stopped.",'Выполнение остановлено.')))
    const worker=new Worker('/runtime-worker.js')
    const finish=(result,error)=>{
      clearTimeout(timer)
      signal.removeEventListener('abort',stop)
      worker.terminate()
      if(error)reject(Error(error))
      else resolve(result)
    }
    const stop=()=>finish(null,uiText("Execution stopped.",'Выполнение остановлено.'))
    const timer=setTimeout(()=>finish(null,uiText("Time limit reached.",'Время выполнения истекло.')),30000)
    signal.addEventListener('abort',stop,{once:true})
    worker.onmessage=e=>{
      if(e.data.progress){progress?.(e.data.progress);return}
      finish(e.data)
    }
    worker.onerror=e=>{
      e.preventDefault()
      finish(null,e.message||uiText("Could not start the isolated editor.",'Не удалось запустить изолированный редактор.'))
    }
    worker.postMessage({language,source,stdin,stream:!!progress})
  })
}


// 1.5 HTTP clients use an NDJSON stream. Execution remains inside disposable
// browser workers. This authenticated connection carries no project events.
export function connectEditor(token){
  const languages={py:'python',js:'javascript',lua:'lua',c:'c',cpp:'cpp',java:'java',rust:'rust'}
  const owner=document.documentElement.dataset
  let socket,ready=false,closed=false,timer
  function connect(){
    if(closed||location.hostname!=='127.0.0.1'||!location.port)return
    const ws=socket=new WebSocket('ws://'+location.host+'/api/editor/worker')
    const pending=new Map()
    ws.onopen=()=>ws.send(JSON.stringify({token}))
    ws.onmessage=async e=>{
      const data=JSON.parse(e.data)
      if(data.type==='ready'){ready=true;owner.wasi='ready';return}
      const {id,nonce}=data
      if(data.type==='cancel'){
        pending.get(nonce)?.abort()
        return
      }
      if(data.type!=='start'||!Object.hasOwn(languages,data.language)||pending.size>=2)return
      const task=new AbortController()
      pending.set(nonce,task)
      const send=msg=>{
        if(!task.signal.aborted&&ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify({id,nonce,...msg}))
      }
      const sent={stdout:0,stderr:0}
      function output(channel,text){
        sent[channel]+=text.length
        // Worst-case JSON escaping must still fit the host's 4096-byte frame.
        for(let i=0;i<text.length;){
          let end=Math.min(text.length,i+500)
          if(end<text.length&&/[\uD800-\uDBFF]/.test(text[end-1]))end--
          send({type:'output',channel,text:text.slice(i,end)})
          i=end
        }
      }
      try{
        const result=await runProgram(data.language,data.source,data.stdin,task.signal,
          p=>p.phase?send({type:'stage',phase:p.phase}):output(p.channel,p.text))
        for(const key of ['stdout','stderr']){
          if(result[key].length>sent[key])output(key,result[key].slice(sent[key]))
        }
        send({type:'done',exit_code:result.exit_code})
      }catch(error){
        output('stderr',error.message)
        send({type:'done',exit_code:1})
      }finally{pending.delete(nonce)}
    }
    ws.onclose=()=>{
      ready=false
      delete owner.wasi
      for(const task of pending.values())task.abort()
      if(!closed)timer=setTimeout(connect,1000)
    }
  }
  window.addEventListener('pagehide',()=>{closed=true;clearTimeout(timer);socket?.close()},{once:true})
  connect()
  const encoder=new TextEncoder()
  return async(language,source,stdin,signal,progress)=>{
    // Keep Studio's larger-document path and offline behavior.
    if(!ready||[source,stdin].some(t=>encoder.encode(t).length>131072))
      return runProgram(language,source,stdin,signal,progress)
    const id=crypto.randomUUID().replaceAll('-','')
    const headers={Authorization:'Bearer '+token,'Content-Type':'application/json'}
    const post=(path,body)=>fetch('/api/solver/'+path,{method:'POST',headers,redirect:'error',
      credentials:'omit',cache:'no-store',body:JSON.stringify(body)})
    if(signal.aborted)throw Error(uiText("Execution stopped.",'Выполнение остановлено.'))
    const stop=()=>post(id+'/stop',{}).catch(()=>{})
    const response=await post('run',{id,language:languages[language],source,stdin})
    if(!response.ok)throw Error((await response.json()).detail||uiText("Could not start",'Ошибка запуска'))
    signal.addEventListener('abort',stop,{once:true})
    if(signal.aborted)stop()
    const result={stdout:'',stderr:'',exit_code:1}
    const reader=response.body.getReader()
    const decoder=new TextDecoder()
    let buffer=''
    try{
      for(;;){
        const {done,value}=await reader.read()
        if(done)throw Error(uiText("Editor connection closed.",'Соединение с редактором закрыто.'))
        buffer+=decoder.decode(value,{stream:true})
        let at
        while((at=buffer.indexOf('\n'))>=0){
          const part=JSON.parse(buffer.slice(0,at))
          buffer=buffer.slice(at+1)
          if(part.type==='stage')progress?.({phase:part.phase})
          if(part.type==='output'){
            result[part.channel]+=part.text
            progress?.(part)
          }
          if(part.type==='done'){
            owner.lastRun=language+'-'+part.status
            if(part.status==='stopped')throw Error(uiText("Execution stopped.",'Выполнение остановлено.'))
            if(part.exit_code==null)throw Error(part.message)
            result.exit_code=part.exit_code
            return result
          }
        }
      }
    }finally{
      signal.removeEventListener('abort',stop)
      await reader.cancel().catch(()=>{})
    }
  }
}
