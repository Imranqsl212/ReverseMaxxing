const uiText=(en,ru)=>globalThis.document?.documentElement?.lang==='en'?en:ru
const isAddress=value=>typeof value==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]{0,15})$/.test(value)
const proofLabels=()=>({source:'Source',asm:'ASM',function:uiText("Summary",'Карточка'),index:uiText("Index",'Индекс'),excerpt:uiText("Excerpt",'Фрагмент'),edge:uiText("Call",'Вызов')})
const validItem=item=>{
  if(!isAddress(item?.address)||!Object.hasOwn(proofLabels(),item.kind))return false
  if(item.kind==='edge')return isAddress(item.target)&&typeof item.name==='string'&&typeof item.target_name==='string'
  if(!['source','asm'].includes(item.kind))return typeof item.name==='string'
  // Mirror the service's complete-row check, counting Unicode code points.
  const text=item.text
  if(typeof text!=='string'||text.length>640||!text.trim()||Array.from(text).length>320||
    /[\x00-\x08\x0a-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(text))return false
  return item.kind==='asm'?isAddress(item.instruction):Number.isSafeInteger(item.line)&&item.line>0&&item.line<=1000000
}

// Match the service's Unicode word boundaries, including Cyrillic identifiers.
const claimMarker=/\[\s*0x[\da-f]+\s*#[^\]\r\n]*\]?|\[L[^\]\r\n]*\]?|(?<![\p{L}\p{N}_])0x[\da-f]+(?:\s*#(?:\[[^\]\r\n]*\]?|[\w-]*)|(?![\p{L}\p{N}_]))/giu

// Presentation units only. A citation applies to its own statement and is
// always rechecked by the local service before a jump or annotation.
export function modelClaims(text,proof,selection){
  const owner=proof?.origin?.owner
  const scoped=proof?.version===1&&proof.local===false&&proof.scope==='function'&&
    /^[a-f0-9]{64}$/.test(proof.file)&&/^[a-f0-9]{64}$/.test(selection)&&
    proof.origin?.key===selection&&typeof proof.origin.engine==='string'&&proof.origin.engine.trim()&&isAddress(owner)
  const rows=new Map()
  if(scoped&&Array.isArray(proof.items))for(const item of proof.items.slice(0,12)){
    if(item?.address!==owner||!validItem(item))continue
    const key=item.kind==='source'?'L'+item.line:item.kind==='asm'?item.instruction:item.kind==='function'?owner:null
    if(key)rows.set(key,rows.has(key)?null:item)
  }
  const groups=[]
  // Limit the number of controls even if a provider replies with thousands of bullets.
  let start=0
  // Python caps answers at 65,536 code points, each up to two UTF-16 units.
  const body=text.length<=65536?text:Array.from(text.slice(0,131072)).slice(0,65536).join('')
  const append=(end,overflow=false)=>{
    const claim=body.slice(start,end).trim()
    start=end
    if(!claim)return
    const refs=[]
    let missing=overflow
    if(!overflow)for(const token of claim.matchAll(claimMarker)){
      const line=/^\[L(\d{1,6})\]$/.exec(token[0])
      const address=/^0x[\da-f]{1,16}$/i.test(token[0])?token[0].toLowerCase().replace(/^0x0+(?=[0-9a-f])/,'0x'):null
      const selected=rows.get(line?'L'+Number(line[1]):address)
      if(!selected)missing=true
      else if(!refs.includes(selected))refs.push(selected)
    }
    const editable=!missing&&refs.some(item=>item.kind==='source'||item.kind==='asm')
    groups.push({claim,refs,missing,editable})
  }
  // A marker after the full stop belongs to the preceding sentence only.
  for(const split of body.matchAll(/[\r\n]+|[.!?。！？](?:[ \t]+\[L\d+\])*[ \t]+(?![ \t]|\[L\d+\])/gu)){
    append(split.index+split[0].length)
    if(groups.length>=80)break
  }
  append(body.length,groups.length>=80)
  return groups
}

// A file-scoped chat shared between the workspace and the full Copilot page.
// Uses the same store, navigation and authenticated request helper as the bundled ReverseMaxxing UI.
export function createProgramGuide(React, store, api, queries, Mark, Bot, download) {
  const {createElement: h, useEffect, useRef, useState, useMemo, Fragment} = React
  const root = id => '/copilot/program/' + id
  const post = (url, body) => api(url,{method:'POST',body:JSON.stringify(body)})
  const openGuide = (side, page = 'file') => store.getState().set({
    guideOpen:side, guideMode:page, view:side?'workspace':'copilot'
  })
  const navigate = (id,addr,target) => {
    const s = store.getState()
    if(s.binaryId!==id||!isAddress(addr)) return
    s.set({view:'workspace',guideOpen:true,guideMode:'file'})
    store.getState().navigate(addr,target)
  }
  const jumpStart = (id, graph) => {
    const s = store.getState()
    if(s.binaryId!==id || s.functionAddress || s.view!=='workspace') return
    const first = graph.nodes.find(n=>/^_*(w?main|w?winmain|dllmain)$/i.test(n.name))
      ||graph.nodes.find(n=>n.address===graph.entrypoint)||graph.nodes[0]
    if(first) navigate(id,first.address)
  }
  const btn = (label, onClick, props={}) => h('button',{type:'button',onClick,...props},label)
  const formOf = (n,one,few,many) => n%100>=11&&n%100<=14?many:n%10===1?one:n%10>=2&&n%10<=4?few:many
  const drafts = new Map()
  const proposals = new Map()
  const cloudFiles = new Set()
  const pending = new Map()
  // One policy for both assistants, file import and drag-and-drop. Only the
  // authenticated service persists it. An unavailable policy never opens a model.
  let privacy={ready:false,local_only:true,revision:0},sequence=0,monitor
  const listeners=new Set()
  const publish=value=>{
    if(value.local_only)cloudFiles.clear()
    privacy=value
    listeners.forEach(fn=>fn())
  }
  const refreshPrivacy=async()=>{
    if(privacy.saving)return
    const current=++sequence
    try{
      const p=await api('/copilot/privacy?selection=true')
      if(sequence!==current)return
      if(typeof p?.local_only!=='boolean'||!Number.isSafeInteger(p.revision)||p.revision<0)throw Error()
      if(!privacy.ready||privacy.revision!==p.revision||privacy.saved_provider!==p.saved_provider)
        publish({...p,ready:true})
    }catch{
      if(sequence===current)publish({ready:false,local_only:true,revision:0,error:uiText("Could not check the help mode.",'Не удалось проверить режим помощи.')})
    }
  }
  const watchPrivacy=fn=>{
    if(!listeners.size){
      refreshPrivacy()
      window.addEventListener('focus',refreshPrivacy)
      monitor=setInterval(()=>{if(!document.hidden)refreshPrivacy()},15000)
    }
    listeners.add(fn)
    return ()=>{
      listeners.delete(fn)
      if(!listeners.size){
        clearInterval(monitor)
        window.removeEventListener('focus',refreshPrivacy)
      }
    }
  }
  const usePrivacy=()=>React.useSyncExternalStore(watchPrivacy,()=>privacy)
  const cloudAllowed=(p,revision=p.revision)=>!globalThis.rmxDesktop&&p.ready&&!p.saving&&!p.local_only&&p.revision===revision
  async function changePrivacy(localOnly,revision){
    if(!privacy.ready||privacy.saving||revision!==privacy.revision)return
    ++sequence
    publish({...privacy,saving:true})
    try{
      const value=await api('/copilot/privacy',{method:'PUT',
        body:JSON.stringify({local_only:localOnly,revision,consent:!localOnly})})
      if(value.local_only!==localOnly||value.revision!==revision+1)throw Error(uiText("Check the help mode.",'Проверьте режим помощи.'))
      publish({...value,ready:true,saved_provider:privacy.saved_provider})
    }catch(e){
      publish({ready:false,local_only:true,revision:0,error:e.message})
      store.getState().set({notice:e.message})
    }
    await refreshPrivacy()
  }
  function PrivacyControl({area}){
    const p=usePrivacy(),[confirm,setConfirm]=useState(null)
    const confirmOpen=p.ready&&p.local_only&&!p.saving&&confirm===p.revision
    const text=p.saving?uiText("Changing mode…",'Меняем режим…'):!p.ready?p.error||uiText("Checking settings…",'Проверяем режим…'):
      p.local_only?uiText("Local only · models off",globalThis.rmxDesktop?'Только локально · модели отключены':'Только на Mac · модели отключены'):uiText("Models allowed",'Модели разрешены')
    return h('div',{className:'vg-policy','data-copilot':'privacy','data-area':area,
      'data-local-only':p.ready&&!p.saving?String(p.local_only):'unknown'},
      h('div',{className:'vg-policy-bar'},h('strong',{role:'status'},text),
        p.error&&btn(uiText("Retry",'Повторить'),refreshPrivacy),
        p.ready&&!confirmOpen&&btn(p.local_only?uiText("Allow models…",'Разрешить модели…'):uiText("Local only",globalThis.rmxDesktop?'Только локально':'Только на Mac'),
          ()=>p.local_only?setConfirm(p.revision):changePrivacy(true,p.revision),
          {'data-copilot':'privacy-toggle',disabled:p.saving,title:uiText("This setting covers the whole library and both Assistant tabs",'Один режим для всей библиотеки и обеих вкладок Assistant')})),
      confirmOpen&&h('div',{className:'vg-confirm'},
        h('p',null,uiText("Allow model requests for this library? The provider you choose receives the question and code when you send them. This setting persists after closing Studio. Include history only when you choose to.",'Разрешить запросы к моделям для всей библиотеки? После выбора получателя и отправки он получит вопрос и код. Разрешение действует и после перезапуска. История добавляется только по отдельному выбору.')),
        btn(uiText("Keep local",'Оставить локально'),()=>setConfirm(null),{'data-copilot':'privacy-cancel'}),
        btn(uiText("Allow for library",'Разрешить для библиотеки'),()=>{setConfirm(null);changePrivacy(false,p.revision)},
          {'data-copilot':'privacy-confirm'})))
  }
  const start = (id, kind, message='', address=null, recipient='codex', includeHistory=false, revision=privacy.revision) => {
    const request={kind,message,address,locale:uiText('en','ru')}
    if(kind!=='index'){
      if(recipient==='codex'){
        if(!cloudAllowed(privacy,revision))throw Error(uiText("Allow models in Assistant settings first.",'Сначала разрешите модели в настройках Assistant.'))
        Object.assign(request,{privacy_revision:revision,include_history:includeHistory})
      }
      Object.assign(request,{recipient,consent:true})
    }
    const promise = post(root(id),request)
    pending.set(id,promise)
    return promise.finally(()=>{ if(pending.get(id)===promise) pending.delete(id) })
  }
  // Keep the native document mounted while inspecting a map. Only the local
  // index job is permitted here, even if a cloud provider is configured.
  async function showMap(example=false) {
    if(document.querySelector('.rmx-atlas'))return
    const state=store.getState(),id=example?null:state.binaryId
    const dialog=document.createElement('dialog')
    dialog.className='rmx-atlas'
    dialog.setAttribute('aria-label',uiText("Architecture map",'Карта программы'))
    const panel=document.createElement('div')
    panel.className='rmx-loading'
    const status=document.createElement('p')
    status.setAttribute('role','status')
    status.textContent=uiText("Opening the local map…",'Открываю локальную карту…')
    const dismiss=document.createElement('button')
    dismiss.textContent=uiText("Close",'Закрыть')
    const host=document.createElement('div')
    host.id='atlas'
    host.tabIndex=-1
    let ui=null
    function close() {
      ui?.destroy()
      if(dialog.open)dialog.close()
      dialog.remove()
    }
    dismiss.onclick=close
    panel.append(status,dismiss)
    dialog.append(panel);document.body.append(dialog)
    dialog.addEventListener('cancel',e=>{e.preventDefault();close()})
    dialog.showModal()
    const data={language:document.documentElement.lang,close,save:content=>window.__TAURI_INTERNALS__.invoke('save_document',{name:'ReverseMaxxing-map.json',content})}
    let graph=null
    try {
      if(id) {
        const base=root(id)
        let attempted=false
        for(;;) {
          if(!dialog.open)return
          if(pending.has(id))await pending.get(id)
          const st=await api(base)
          if (!dialog.open)return
          if (st.total!=null) {
            graph={...await api(base+'/map'),name:st.name}
            break
          }
          if(!st.busy && (['partial','error','interrupted'].includes(st.status)||attempted))
            throw Error(st.progress?.error||uiText("Could not build the map. Check the file status in Studio.",'Не удалось построить карту. Проверьте состояние файла в Studio.'))
          if(!st.busy && st.status==='ready' && !attempted) {
            attempted=true
            await start(id,'index')
          }
          const p=st.progress
          status.textContent=(p?.stage||uiText("Waiting for the local index",'Жду локальную индексацию'))+(p?.total?' · '+p.done+' / '+p.total:'')+'…'
          await new Promise(resolve=>setTimeout(resolve,420))
        }
        if (!dialog.open)return
        data.focus=state.functionAddress
        data.loadCode=address=>api('/binaries/'+id+'/functions/'+address)
        data.studio=address=>{
          close()
          if(store.getState().binaryId===id) {
            store.getState().set({view:'workspace'})
            store.getState().navigate(address)
          }
        }
        if(!globalThis.rmxDesktop)data.ask=node=>{
          if(store.getState().binaryId!==id)return close()
          const msg=uiText("Explain in simple terms what this function does · ",'Объясни простыми словами, что делает функция ')+node.name+' ('+node.address+uiText("). Show how sample inputs change the result. Separate what the code shows from assumptions.",'). Покажи на примере, как входные данные влияют на результат. Отдели факты из кода от предположений.')
          const draft=drafts.get(id)||''
          if(draft.length+msg.length+1>8000)return window.alert(uiText("Your draft is nearly full. Save or shorten it before adding this question.",'В черновике мало места. Сохраните или сократите его перед добавлением вопроса.'))
          if(draft&&!window.confirm(uiText("Add this question to the current draft?",'Добавить вопрос к существующему черновику?')))return
          drafts.set(id,draft?draft+'\n'+msg:msg)
          if(cloudAllowed(privacy))cloudFiles.add(id)
          else store.getState().set({notice:uiText("Draft saved on this computer. Select Codex to view it. Nothing has been sent.",'Черновик сохранён на этом компьютере. Он будет виден при выборе Codex. Ничего не отправлено.')})
          close();navigate(id,node.address)
          window.dispatchEvent(new CustomEvent('rmx-draft',{detail:id}))
        }
      }
      dialog.append(host)
      ui=mountResultMap(host,graph,data)
      panel.remove();host.focus({preventScroll:true})
    }catch(e){
      host.remove()
      status.textContent=e.message||uiText("Could not open the map.",'Не удалось открыть карту.')
    }
  }
  let importing = false
  async function importFile(file, mode, revision=privacy.revision) {
    if(!file || importing) return
    importing = true
    try {
      if(!file.size || file.size>128*1024*1024) throw Error(uiText("Choose a nonempty file up to 128 MiB.",'Выберите непустой файл размером до 128 МиБ.'))
      const bytes = new Uint8Array(await file.slice(0,4).arrayBuffer())
      const magic = Array.from(bytes,v=>v.toString(16).padStart(2,'0')).join('')
      if(!magic.startsWith('4d5a') && !['7f454c46','cffaedfe','cefaedfe','feedface','feedfacf'].includes(magic))
        throw Error(uiText("ReverseMaxxing accepts PE, ELF or single-architecture Mach-O.",'ReverseMaxxing поддерживает PE, ELF и Mach-O с одной архитектурой.'))
      const form = new FormData()
      form.append('file',file)
      const data = await api('/projects/open',{method:'POST',body:form})
      const project = {id:data.binary.project_id}
      const id = data.binary.id
      if(mode!=='index'&&!cloudAllowed(privacy,revision)){
        mode='index'
        store.getState().set({notice:uiText("Privacy changed. Only the local map will be built.",'Режим изменился. Для файла строится только локальная карта.')})
      }
      if(mode!=='index')cloudFiles.add(id)
      store.getState().set({projectId:project.id, guideMode:'file', guideOpen:true})
      store.getState().selectBinary(id)
      for (const key of ['project','projects','jobs','binary']) queries.invalidateQueries({queryKey:[key]})
      await start(id,mode,'',null,'codex',false,revision)
    } catch (e) { store.getState().set({notice:e.message}) }
    finally { importing=false }
  }
  // Keep the glyph set local so controls have the same baseline in both layouts.
  const shapes = {
    file:'M6 3h8l5 5v13H6z M14 3v6h5 M10 13h5m-5 4h3',
    message:'M3 4h18v13H10l-5 4v-4H3z M7 9h10M7 13h6',
    split:'M3 4h18v16H3zM10 4v16M6.5 8v.1M6.5 12v.1',
    branch:'M3 3h5v5H3zM16 3h5v5h-5zM16 16h5v5h-5zM8 5.5h8M5.5 8v7a3.5 3.5 0 0 0 3.5 3.5h7',
    expand:'M14 4h6v6M4 14v6h6M20 4l-6 6M4 20l6-6',
    close:'M6 6l12 12M6 18 18 6',
    launch:'M5 18 18 5M6 5h12v12',
    search:'M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0M16 16l5 5',
    to:'M5 5v8a3 3 0 0 0 3 3h12m-5-5 5 5-5 5',
    from:'M5 19v-8a3 3 0 0 1 3-3h12m-5 5 5-5-5-5',
    send:'M12 20V4m-7 7 7-7 7 7',
    next:'M4 12h16m-6-6 6 6-6 6',
    index:'M4 4h16v13H4zM12 17v4M8 21h8M8 9l2 2-2 2m4 0h4',
    overview:'M4 4h16v16H4zM8 8h8M8 12h6M8 16h3',
    full:'M12 3 2 8l10 5 10-5zM2 12l10 5 10-5M2 16l10 5 10-5',
    function:'M4 12h9m4-8h-3a4 4 0 0 0-4 3l-2 10a4 4 0 0 1-4 3H3m11-6 6 6m0-6-6 6',
    prompt:'M5 6l6 6-6 6M12 18h7',
    report:'M3 5h18M3 12h13M3 19h8'
  }
  const glyph=(name,size=16)=>h('svg',{key:name,viewBox:'0 0 24 24',width:size,height:size,stroke:'currentColor',
    fill:'none',strokeWidth:1.75,strokeLinejoin:'round',strokeLinecap:'round','aria-hidden':true},
    h('path',{d:shapes[name]}))
  const methodLabels=()=>({
    index:[uiText("Local only",globalThis.rmxDesktop?'Только локально':'Только на Mac'),uiText("Create a project and call graph. The code stays on this computer.",'Создаст проект и граф вызовов. Код останется на этом компьютере.')],
    overview:[uiText("Codex overview",'Обзор с Codex'),uiText("One ChatGPT request with function names, relationships and selected code.",'Один запрос в ChatGPT с именами, связями и кодом основных функций.')],
    full:[uiText("Whole program with Codex",'Вся программа с Codex'),uiText("Send code and relationships for all functions to ChatGPT in batches. Pause and resume at any time.",'Код всех найденных функций и связи отправляются в ChatGPT по частям. Разбор можно остановить и продолжить.')]
  })
  const methods=Object.keys(methodLabels())
  function Method({mode}){
    const labels=methodLabels()
    return h(Fragment,null,
      h('span',{className:'vg-method-icon'},glyph(mode,24)),
      h('span',{className:'vg-method-copy'},h('strong',null,labels[mode][0]),h('span',null,labels[mode][1])),
      h('span',{className:'vg-direction'},glyph('next',18)))
  }
  function Intake(){
    const policy=usePrivacy()
    const ready=cloudAllowed(policy)
    const [drag,setDrag]=useState(false)
    const [zone,setZone]=useState('')
    useEffect(()=>{
      const dragFile = e => Array.from(e.dataTransfer?.types||[]).includes('Files')
      let expiry
      const clear=()=>{clearTimeout(expiry); setDrag(false);setZone('')}
      const over=e=>{
        if(!dragFile(e)) return
        e.preventDefault()
        e.stopPropagation()
        setDrag(true)
        setZone(e.target.closest?.('[data-intake]')?.dataset.intake||'')
        e.dataTransfer.dropEffect='copy'
        clearTimeout(expiry)
        expiry=setTimeout(clear,1800)
      }
      const leave=e=>{ if(!e.relatedTarget && (e.clientX<=0 || e.clientY<=0 || e.clientX>=innerWidth || e.clientY>=innerHeight)) clear() }
      const drop=e=>{
        if(!e.dataTransfer?.files?.length) return
        e.preventDefault()
        e.stopPropagation()
        // Only a drop on the visibly labelled Codex target grants sharing for this file.
        const mode=e.target.closest?.('[data-intake]')?.dataset.intake
        clear()
        if(e.dataTransfer.files.length!==1) return store.getState().set({notice:uiText("Drop one file at a time.",'Перетащите один файл за раз.')})
        importFile(e.dataTransfer.files[0],cloudAllowed(privacy)&&['overview','full'].includes(mode)?mode:'index')
      }
      const handlers={dragenter:over,dragover:over,dragleave:leave,dragend:clear,drop}
      for(const [type,fn] of Object.entries(handlers))window.addEventListener(type,fn,true)
      return ()=>{clearTimeout(expiry);for(const [type,fn] of Object.entries(handlers)) window.removeEventListener(type,fn,true)}
    },[])
    if(!drag)return null
    return h('div',{className:'vg-drop'+(ready?'':' local')},
      h('div',{className:'vg-drop-head'},h('h2',null,uiText("Drop your file on an option",'Перетащите файл в нужную область')),h('small',null,'PE / ELF / MACH-O')),
      (ready?methods:['index']).map(key=>h('div',{key,'data-intake':key,className:zone===key?'over':''},
        h(Method,{mode:key}))),
      h('div',{className:'vg-drop-hint'},ready?uiText("Codex uses your ChatGPT quota. The file itself stays on your Mac.",'При анализе с Codex расходуется лимит ChatGPT. Сам файл остаётся на Mac.'):
        uiText("Import and mapping run on this computer. No data goes to a model.",'Импорт и построение карты выполняются на этом компьютере. Передачи модели не будет.')))
  }
  function OpenButton({primary=false,label=uiText("Choose file",'Выбрать файл')}={}){
    const policy=usePrivacy()
    const ready=cloudAllowed(policy)
    const field=useRef(null), mode=useRef({key:'index'}),modal=useRef(null)
    return h(Fragment,null,
      btn(primary?[h('svg',{key:'open',viewBox:'0 0 24 24',fill:'none',stroke:'currentColor',strokeWidth:1.9,width:18,height:18,strokeLinejoin:'round',strokeLinecap:'round','aria-hidden':true},h('path',{d:'M3 19V5h7l3 3h7v4M3 19l4-8h15l-4 8z'})),label]:[h(Bot,{key:'icon',size:15}),ready?uiText("Choose model",'Выбор модели'):uiText("Open locally",'Открыть на Mac')],()=>modal.current.showModal(),
        {className:primary?'primary vg-open':'vg-open',title:ready?uiText("Create a project locally or with Codex",'Новый проект на Mac или с помощью Codex'):uiText("Open in a local project",'Открыть в локальном проекте')}),
      h('dialog',{className:'vg-dialog',ref:modal,'aria-label':uiText("Open a program",'Открыть программу')},
        h('header',null,h('h2',null,uiText("Open a program",'Открыть программу')),
          btn(glyph('close',18),()=>modal.current.close(),{title:uiText("Close",'Закрыть'),'aria-label':uiText("Close",'Закрыть')})),
        h('p',null,ready?uiText("Choose how to read the program, then pick a file in Finder.",'Выберите режим анализа. Затем укажите файл в Finder.'):uiText("Choose a file to map locally and read in Studio.",'Выберите файл для локальной карты и чтения в Studio.')),
        h('div',{className:'vg-methods'},(ready?methods:['index']).map(key=>btn(h(Method,{mode:key}),
          ()=>{mode.current={key,revision:policy.revision};modal.current.close();field.current.click()},{className:'vg-choice',key,'data-mode':key}))),
        h('footer',null,h('small',null,ready?uiText("Codex requests count toward your ChatGPT quota.",'Запросы к Codex расходуют лимит ChatGPT.'):uiText("Open Assistant settings to configure model requests.",'Для запросов к моделям откройте настройки Assistant.')),
          btn(uiText("Cancel",'Отменить'),()=>modal.current.close(),{className:'vg-cancel'}))),
      h('input',{type:'file',hidden:true,ref:field,'aria-label':uiText("File for review",'Файл для обзора'),onChange:e=>{
        const file=e.target.files?.[0]; e.target.value=''; if(file)importFile(file,mode.current.key,mode.current.revision)
      }}))
  }
  function Toggle(){
    const id=store(s=>s.binaryId), view=store(s=>s.view), isOpen=store(s=>s.guideOpen)
    if(!id)return null
    const active=view==='workspace'&&isOpen
    return btn([h(Bot,{key:'b',size:15}),uiText("Assistant",'Помощник')],()=>active?store.getState().set({guideOpen:false}):openGuide(true),
      {className:'vg-toggle','aria-pressed':!!active,title:uiText("Whole-program chat next to the code",'Чат по всей программе рядом с кодом')})
  }
  function Workspace({children}){
    const id=store(s=>s.binaryId),open=store(s=>s.guideOpen)
    return h('div',{className:'vg-host'},h('div',{className:'vg-work'},children),
      open&&id?h(Guide,{side:true,id,key:id}):null)
  }
  function Copilot({children}){
    const id=store(s=>s.binaryId),mode=store(s=>s.guideMode)
    if(!id)return children
    const single=mode==='function'
    return h('div',{className:'vg-page'},
      h('div',{className:'vg-tabs'},
        h('h1',null,glyph('message',20),'Assistant'),
        btn([glyph('full'),uiText("Whole program",'Вся программа')],()=>openGuide(false),{'data-copilot':'program-tab','aria-pressed':!single}),
        btn([glyph('function'),uiText("One function · Provider",'Одна функция · Provider')],()=>openGuide(false,'function'),{'aria-pressed':single}),
        btn([glyph('split'),uiText("Code and chat side by side",'Код и чат рядом')],()=>openGuide(true),{className:'vg-edge'})),
      single?h('div',{className:'vg-single'},children):h(Guide,{side:false,id,key:id}))
  }
  function textWithLinks(text,nodes,id,refs,proof,{visit,busy}){
    const supplied=new Set(refs.filter(isAddress))
    const rows=Array.isArray(proof?.items)?proof.items.filter(validItem).slice(0,12):[]
    // A reference to a line is a single token. Never fall back to a function
    // link inside a rejected, expired or malformed line reference.
    return text.split(/(\[\s*0x[0-9a-f]+\s*#[^\]\r\n]*\]?|\b0x[0-9a-f]+\s*#[\w-]*|\b0x[0-9a-f]{1,16}\b)/gi).map((token,i)=>{
      if(i%2===0)return token
      const match=/^\[(0[xX][0-9a-fA-F]{1,16})#L([0-9]{1,6})\]$/.exec(token)
      const key=(match?match[1]:token).toLowerCase().replace(/^0x0+(?=[0-9a-f])/,'0x')
      const node=supplied.has(key)&&nodes.get(key)
      if(!node)return token
      if(match){
        const row=rows.find(v=>v.kind==='source'&&v.address===key&&v.line===Number(match[2]))
        return row?btn(token,()=>visit(row),{key:i,disabled:busy,className:'vg-address',
          title:uiText("Verify and open line ",'Сверить и открыть строку ')+row.line+' · '+node.name}):token
      }
      const item=pointer(rows,node.address)
      return item?btn(token,()=>visit(item,node.address),{key:i,disabled:busy,className:'vg-address',
        title:uiText("Check and open ",'Сверить и открыть ')+node.name}):token
    })
  }
  const pointer=(items,address)=>items.find(v=>validItem(v)&&
    (v.address===address&&['function','index','edge','excerpt'].includes(v.kind)||v.kind==='edge'&&v.target===address))
  function useVisitProof(id,proof){
    const request=useRef(null)
    const [busy,working]=useState(false),[error,fail]=useState('')
    const [result,record]=useState(null)
    useEffect(()=>{
      working(false);fail('');record(null)
      return ()=>request.current?.abort()
    },[id,proof])
    async function visit(item,jumpTo){
      if(busy||store.getState().binaryId!==id||!proof?.origin?.engine||item&&!validItem(item))return
      const project=store.getState().projectId
      const active=()=>store.getState().binaryId===id&&store.getState().projectId===project
      const items=item?[item]:proof.items.filter(validItem).slice(0,12)
      if(!items.length)return
      request.current?.abort()
      const controller=new AbortController()
      request.current=controller
      working(true);record(null)
      fail('')
      const {signal}=controller
      const base='/binaries/'+encodeURIComponent(id)+'/functions'
      const stale=uiText("This reference does not match the current file. Request a fresh explanation.",'Ссылка не совпадает с текущим файлом. Обновите справку.')
      try{
        const verification=await api('/copilot/check/'+encodeURIComponent(id),{method:'POST',signal,
          body:JSON.stringify({file:proof.file,origin:proof.origin,items,worksheet:!item,locale:uiText('en','ru')})})
        if(signal.aborted||!active())return
        if(!verification.bound||!verification.file_matches||verification.matches?.length!==items.length)throw Error(stale)
        if(!item){record(verification);return}
        if(verification.matches[0]!==true)throw Error(stale)
        let address=item.address, target
        if(item.kind==='source'||item.kind==='asm'){
          const detail=await api(base+'/'+address,{signal})
          if(detail?.address!==address)throw Error(stale)
          if(item.kind==='source'){
            if(detail.pseudocode?.split(/\r?\n/)[item.line-1]!==item.text)throw Error(stale)
            target={tab:'Source',line:item.line,text:item.text}
          }else{
            if(!detail.instructions?.some(row=>row.address===item.instruction&&row.text===item.text))throw Error(stale)
            target={tab:'ASM',instruction:item.instruction,text:item.text}
          }
        }else if(item.kind==='edge'){
          const map=await api(root(encodeURIComponent(id))+'/map',{signal})
          const from=map.nodes?.find(n=>n.address===address)
          if(!from?.calls?.includes(item.target)||!map.nodes?.some(n=>n.address===item.target))throw Error(stale)
          if(jumpTo!==item.address)address=item.target
        }else{
          const list=await api(base,{signal})
          if(!Array.isArray(list)||!list.some(row=>row.address===address))throw Error(stale)
        }
        if(!signal.aborted&&active())navigate(id,address,target)
      }catch(e){if(!signal.aborted)fail(e.message||stale)}
      finally{if(!signal.aborted)working(false)}
    }
    return {busy,error,visit,result}
  }
  function Handout({proof,id,items,value}){
    const [saving,setSaving]=useState(false)
    const [status,note]=useState('')
    const [error,fail]=useState('')
    const write=async()=>{
      if(saving)return
      setSaving(true);note('');fail('')
      try{
        const checked=await post('/copilot/check/'+encodeURIComponent(id),{
          file:proof.file,origin:proof.origin,items,worksheet:true,locale:uiText('en','ru')})
        if(store.getState().binaryId!==id||checked.worksheet!==value){
          throw Error(uiText("The sheet changed. Check the references again.",'Содержание изменилось. Сверьте ссылки ещё раз.'))
        }
        const written=await download('ReverseMaxxing-evidence.md',value)
        note(written?uiText("Saved · ",'Сохранено · ')+written:uiText("Export cancelled",'Экспорт отменён'))
      }catch(e){fail(e.message)}finally{setSaving(false)}
    }
    return h('details',{className:'vg-handout','data-copilot':'handout'},
      h('summary',null,uiText("Preview study sheet",'Посмотреть учебный лист')),
      h('p',null,uiText("Only addresses, line numbers and review questions. Built-in lessons also include their original C. No conversations or annotations.",
        'Только адреса, номера строк и вопросы. Для встроенных уроков также показан исходный код на C. Без переписки и заметок.')),
      h('pre',{tabIndex:0},value),
      btn(saving?uiText("Saving…",'Сохраняю…'):uiText("Save as Markdown",'Сохранить как Markdown'),write,
        {disabled:saving,'data-copilot':'handout-save'}),
      status&&h('p',{role:'status','data-copilot':'handout-status'},status),
      error&&h('p',{role:'alert'},error))
  }
  function Evidence({proof,id,expanded=false}) {
    const [open,toggle]=useState(expanded)
    const {visit,busy,error,result}=useVisitProof(id,proof)
    if(proof?.version!==1||!Array.isArray(proof.items))return null
    if(!proof.origin?.engine)return h('p',{className:'vg-proof-warn'},
      uiText('Archived explanation. Reanalyze and ask again to check the project and engine version.',
        'Сохранённое объяснение. Повторите анализ и задайте вопрос ещё раз, чтобы сверить проект и версию движка.'))
    const items=proof.items.filter(validItem).slice(0,12)
    const invalid=Array.isArray(proof.unmatched)?proof.unmatched.filter(v=>typeof v==='string').slice(0,6):[]
    const limits=Array.isArray(proof.limits)?proof.limits.filter(v=>typeof v==='string').slice(0,5):[]
    const local=proof.local===true
    return h('details',{className:'vg-proof','data-copilot':'evidence',open,onToggle:e=>toggle(e.currentTarget.open)},
      h('summary',null,local?uiText("Check against file",'Проверить по файлу'):uiText("References in context",'Ссылки в контексте'),h('span',null,items.length),
        invalid.length>0&&h('em',null,uiText("Some references did not match",'Есть несовпадения'))),
      h('div',{className:'vg-proof-panel'},
        !local&&h('p',null,items.length?uiText("These references come from the saved request. Check them against the file before relying on the model’s interpretation.",'Это ссылки из сохранённого запроса. Сверьте их с файлом, прежде чем использовать объяснение модели.'):
          uiText("No references in the response could be matched. Check the explanation yourself.",'Подходящих ссылок в ответе модели нет. Проверьте выводы самостоятельно.')),
        items.length>0&&btn(busy?uiText("Checking…",'Сверяю…'):uiText("Check all references",'Сверить все ссылки'),()=>visit(null),
          {'data-copilot':'check-all',disabled:busy,className:'vg-check-all'}),
        result&&h('p',{role:'status','data-copilot':'check-status'},
          !result.bound?uiText("Older answer without a file fingerprint. Open each line to compare.",'Старый ответ без отпечатка файла. Откройте строки для сравнения.'):
          uiText("Matched when checked · ",'Совпало при проверке · ')+result.matches.filter(Boolean).length+' / '+items.length+
          uiText(". Evaluate the interpretation separately.",'. Оцените выводы самостоятельно.')),
        result?.worksheet&&download&&h(Handout,{value:result.worksheet,items,proof,id}),
        items.map((item,i)=>{
          const code=item.kind==='source'||item.kind==='asm'
          const label=proofLabels()[item.kind]+(item.kind==='source'?' · '+item.line:'')
          const detail=code?item.text:item.kind==='edge'?item.name+' → '+item.target_name:item.name
          const address=item.instruction||(item.kind==='edge'?item.address+' → '+item.target:item.address)
          const checked=result?.bound?result.matches[i]:null
          const suffix=checked===true?uiText(' · matched',' · совпало'):checked===false?uiText(' · stale',' · устарело'):''
          return btn([h('span',{key:'l'},label+suffix),h('code',{key:'c'},detail),h('small',{key:'a'},address)],()=>visit(item),
            {key:i,disabled:busy,className:'vg-proof-item','data-copilot':'evidence-'+item.kind,
              'data-matched':checked,
              title:uiText("Check against the file and open in Studio",'Сверить с файлом и открыть в Studio')})
        }),
        !!invalid.length&&h('p',{className:'vg-proof-warn'},uiText("No match · ",'Без совпадения · ')+invalid.join(', ')+uiText(". This could be a constant.",'. Число может обозначать константу.')),
        proof.limited&&h('p',null,uiText("Showing some references.",'Показана часть ссылок.')),
        limits.map((v,i)=>h('p',{key:i},v)),
        error&&h('p',{role:'alert'},error)))
  }

  function FunctionClaims({answer,id,context,history,refresh}){
    const proof=answer.proof
    const key=context.origin.key
    const claims=useMemo(()=>modelClaims(answer.text,proof,key),[answer,key])
    const {visit,busy,error}=useVisitProof(id,proof)
    const [proposal,show]=useState(()=>proposals.get(key))
    const [writing,mark]=useState(false),[warning,warn]=useState(''),[status,tell]=useState('')
    const address=context.address
    // SQLite returns 0/1 for GET and the write receipt uses a boolean.
    const current=context.annotation?{...context.annotation,bookmark:!!context.annotation.bookmark}:null
    const {undo}=history.choices(address,current)
    const edit=next=>{
      if(next)proposals.set(key,next)
      else proposals.delete(key)
      show(next)
    }
    function prepare({claim,refs}){
      warn('');tell('')
      edit({text:claim,refs,expected:current,model:answer.model,provider:answer.provider})
    }
    const refText=item=>item.kind==='source'?'Source · L'+item.line:
      item.kind==='asm'?'ASM · '+item.instruction:proofLabels().function+' · '+item.address
    const heading=proposal?[uiText('Model hypothesis','Гипотеза модели'),proposal.provider,
      proposal.model,...proposal.refs.map(refText)].join(' · '):''
    const comment=proposal?[proposal.expected?.comment,'['+heading+']\n'+proposal.text.trim()].filter(Boolean).join('\n\n'):''
    const oversized=comment.length>10000
    async function commit(revert=false){
      const s=store.getState()
      if(writing||s.binaryId!==id||s.projectId!==context.project_id||s.functionAddress!==address||
        (revert?undo?.suggestion!==key:!proposal?.text.trim()||oversized))return
      mark(true);warn('');tell('')
      const change=revert?(undo.before?{note:undo.before,expected:undo.after}:{undo_creation:true,expected:undo.after}):
        {note:{address,...proposal.expected,comment},expected:proposal.expected,
          suggestion:{file:proof.file,origin:proof.origin,items:proposal.refs}}
      try{
        const saved=await post('/binaries/'+encodeURIComponent(id)+'/annotations',change)
        if(revert)undo.undone=true
        else{
          history.record(address,proposal.expected,saved)
          const last=history.choices(address,saved).undo
          if(last)last.suggestion=key
          edit(null)
        }
        tell(revert?uiText('Original note restored.','Исходная заметка восстановлена.'):
          uiText('Added as a hypothesis.','Добавлено как гипотеза.'))
        refresh()
      }catch(e){
        warn(e.status===409?uiText('The note or evidence changed. Your draft is intact. Reopen the note before trying again.',
          'Заметка или источник изменились. Черновик сохранён. Проверьте заметку перед повтором.'):e.message)
      }finally{mark(false)}
    }
    const label=uiText('Edit before adding to note','Изменить перед добавлением в заметку')
    return h('div',{className:'vg-claims'},
      h('p',null,uiText('Open each citation to compare it with your file. Matching text cannot confirm a conclusion.',
        'Откройте ссылку для сверки с файлом. Совпадение текста не подтверждает вывод.')),
      h('div',{'data-copilot':'answer'},...claims.map((unit,i)=>
        h('section',{key:i,className:'vg-statement','data-copilot':'claim'},
          h('small',null,answer.provider+' · '+answer.model+' · '+uiText('Hypothesis','Гипотеза')+' · '+
            (unit.missing?uiText('Unresolved references','Есть непроверенные ссылки'):
              unit.refs.length?uiText('Check the interpretation','Проверьте вывод'):uiText('No citation','Нет ссылки'))),
          h('p',{dir:'auto'},unit.claim),
          h('div',{className:'vg-claim-actions'},
            ...unit.refs.map((row,j)=>btn(refText(row),()=>visit(row),
              {key:j,disabled:busy||writing,title:row.text||row.name,'data-copilot':'claim-source'})),
            unit.editable&&btn(uiText('Review for note','В заметку…'),()=>prepare(unit),
              {disabled:!!proposal||writing,title:label,'data-copilot':'claim-edit'}))))),
      proposal&&h('div',{className:'vg-proposal'},
        h('strong',null,label),
        h('small',null,heading),
        proposal.expected?.comment&&h('details',null,
          h('summary',null,uiText('Existing note will be kept','Текущая заметка сохранится')),
          h('pre',null,proposal.expected.comment)),
        h('textarea',{rows:3,value:proposal.text,disabled:writing,'aria-label':label,autoFocus:true,
          onChange:e=>edit({...proposal,text:e.target.value}),'data-copilot':'claim-draft'}),
        oversized&&h('p',{role:'alert'},uiText('Shorten the draft. Note limit is 10,000 characters.',
          'Сократите текст. Лимит заметки составляет 10 000 символов.')),
        h('div',{className:'vg-claim-actions'},
          btn(uiText('Cancel','Отмена'),()=>{edit(null);warn('')},{disabled:writing,'data-copilot':'claim-cancel'}),
          btn(uiText('Check and append hypothesis','Сверить и добавить гипотезу'),()=>commit(),
            {className:'primary',disabled:oversized||!proposal.text.trim()||writing,'data-copilot':'claim-save'}))),
      status&&h('span',{role:'status'},status),
      undo?.suggestion===key&&!proposal&&btn(uiText('Undo addition','Отменить добавление'),()=>commit(true),
        {disabled:writing,'data-copilot':'claim-undo'}),
      (error||warning)&&h('p',{role:'alert'},error||warning))
  }
  const chip = (node,id,active) => node && btn(node.name,()=>navigate(id,node.address),
    {className:'vg-chip',key:node.address,title:node.name+' · '+node.address,'aria-pressed':node.address===active})
  function Outline({graph,focus,nodes,bid}){
    const [filter,setFilter]=useState('')
    const [limit,setLimit]=useState(60)
    const selected = nodes.get(focus)
    const parents = useMemo(()=>graph?.nodes.filter(n=>n.calls.includes(focus))||[],[graph,focus])
    if(!graph) return null
    const shown = graph.nodes.filter(n=>(n.name+' '+n.address).toLowerCase().includes(filter.trim().toLowerCase()))
    const relations=(icon,label,items)=>h('div',{className:'vg-relation'},
      h('div',{className:'vg-relation-label'},glyph(icon,14),label,h('span',null,items.length)),
      items.length>0&&h('div',{className:'vg-ref'},items.slice(0,20).map(node=>chip(node,bid,focus))))
    return h('div',{className:'vg-map'},
      h('div',{className:'vg-map-top'},
        h('div',{className:'vg-search'},glyph('search',15),
          h('input',{type:'search',placeholder:uiText("Function name or address",'Имя или адрес функции'),value:filter,'aria-label':uiText("Search program",'Поиск по программе'),
            onChange:e=>{setFilter(e.target.value); setLimit(60)}}))),
      selected&&!filter&&h('div',{className:'vg-links'},
        h('div',{className:'vg-symbol'},glyph('function',16),h('strong',{title:selected.name},selected.name),h('code',null,focus)),
        relations('from',uiText("Called by",'Входящие вызовы'),parents),
        relations('to',uiText("Calls",'Исходящие вызовы'),selected.calls.map(a=>nodes.get(a))),
        selected.imports.length? h('p',null,uiText("External calls · ",'Внешние вызовы · ')+selected.imports.length+' · '+
          selected.imports.slice(0,15).join(', ').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ')+
          (selected.imports.length>15?'…':'')):null),
      h('div',{className:'vg-list-head'},h('span',null,uiText("Functions",'Функции'),h('b',null,shown.length)),h('span',null,uiText("Address",'Адрес'))),
      h('div',{className:'vg-list'},
        shown.slice(0,limit).map(n=>btn([h('i',{key:'dot',className:graph.seen[n.address]||'',title:({read:uiText("Full code included",'Код просмотрен'),partial:uiText("Excerpt included",'Просмотрен фрагмент'),missing:uiText("No pseudocode",'Нет псевдокода')})[graph.seen[n.address]]||uiText("Graph only",'Только граф')}),
          h('span',{key:'name'},n.name),h('code',{key:'addr'},n.address)],()=>navigate(bid,n.address),
          {key:n.address,'aria-pressed':focus===n.address,title:n.name+' · '+n.calls.length+uiText(" calls",' вызовов')})),
        !shown.length&&h('p',null,uiText("No matches",'Нет совпадений')),
        shown.length>limit&&btn(uiText("More functions",'Ещё функции'),()=>setLimit(x=>x+100),{className:'vg-more'})))
  }

  function Suggestions({side,selected,choose}){
    const prompts=[
      ['branch',uiText("How are the main functions related?",'Как связаны основные функции?')],
      ['to',uiText("Explain the path from entry point to result.",'Объясни путь от точки входа до результата.')]
    ]
    if(selected&&!side)prompts.push(['function',uiText("What does this function do? ",'Что делает функция ')+selected.name+'?'])
    return h('div',{className:'vg-intro'},
      h('div',{className:'vg-intro-icon'},glyph('prompt',27)),
      h('h3',null,uiText("What does the program do?",'Что делает программа?')),
      h('p',null,uiText("Ask about the file. Select an address in the reply to inspect its code.",'Задайте вопрос о файле. По адресам в ответе можно перейти к коду.')),
      h('div',{className:'vg-suggestions'},prompts.map(([icon,q])=>btn([
        glyph(icon),h('span',{key:'label'},q),glyph('launch',14)
      ],()=>choose(q),{key:icon}))))
  }

  function Entry({turn:t,nodes,id,focus}){
    const me=t.role==='user'
    const proof=t.coverage?.evidence
    const inline=useVisitProof(id,proof)
    const card=t.kind==='offline_function'||t.kind==='function'
    const local=t.kind?.startsWith('offline_')
    const refs=!me&&proof?.scope==='program'&&proof.version===1&&proof.origin?.engine&&Array.isArray(t.refs)?t.refs.filter(isAddress).slice(0,12):[]
    const stamp=t.created?new Date(t.created*1000):null
    return h('article',{className:'vg-message '+t.role,'data-copilot':local&&!me&&!card?'program-answer':undefined},
      h('header',null,
        h('strong',null,me?uiText("You",'Вы'):local?(card?uiText("Function guide",'Справка по функции'):uiText("File guide",'Справка по файлу')):card?uiText("Model · function",'Модель · функция'):t.kind?'Codex':'Assistant'),
        !me&&t.kind&&h('small',null,local?uiText("On this computer",'На этом компьютере'):proof?uiText("Interpretation · AI",'Гипотеза · ИИ'):uiText("Unchecked archive",'Архив без сверки')),
        stamp&&h('time',{title:stamp.toLocaleString(document.documentElement.lang)},stamp.toLocaleTimeString(document.documentElement.lang,{hour:'2-digit',minute:'2-digit'}))),
      h('div',{className:'vg-body'},refs.length?textWithLinks(t.content,nodes,id,refs,proof,inline):t.content),
      inline.error&&h('p',{role:'alert',className:'vg-proof-warn'},inline.error),
      refs.length?h('div',{className:'vg-ref'},refs.map(k=>{
        const item=pointer(Array.isArray(proof.items)?proof.items.slice(0,12):[],k),node=nodes.get(k)
        return node&&item&&btn(node.name,()=>inline.visit(item,k),{className:'vg-chip',key:k,disabled:inline.busy,
          title:node.name+' · '+k,'aria-pressed':k===focus})
      })):null,
      !me&&proof&&h(Evidence,{proof,id}))
  }
  function RequestReview({preview,onSend,onCancel}){
    const box=useRef(null),cancel=useRef(null)
    const [busy,working]=useState(false)
    const [error,fail]=useState('')
    const [raw,showRaw]=useState(false)
    const payload=useMemo(()=>JSON.parse(preview.prompt),[preview.prompt])
    React.useLayoutEffect(()=>{
      const initial=document.activeElement,dialog=box.current
      dialog.showModal()
      cancel.current.focus({preventScroll:true})
      return ()=>{dialog.close();if(initial?.isConnected)initial.focus({preventScroll:true})}
    },[])
    const giveUp=()=>{if(!busy)onCancel()}
    const submit=async()=>{
      if(busy)return
      working(true);fail('')
      try{await onSend(preview)}
      catch(e){fail(e.message);working(false)}
    }
    const label=uiText("Review before sending",'Проверьте перед отправкой')
    const history=preview.include_history||payload.conversation?.previous_note||payload.prior_file_overview
    const listing=payload.function?.instructions||payload.function?.operations
    const contents=payload.function?[
      uiText("Selected function",'Выбранная функция'),
      listing&&uiText("Listing and links",'Листинг и связи'),
      payload.function.structure&&uiText('Types and decisions','Типы и ветвления'),
      payload.function.annotation&&uiText("Your note",'Ваша заметка')
    ]:[uiText("Index entries · ",'Имён в индексе · ')+(payload.file?.function_index?.length||0),
      uiText("Excerpts · ",'Фрагменты · ')+(payload.excerpts?.length||0)]
    return h('dialog',{ref:box,className:'vg-review','data-copilot':'review','aria-label':label,
      onCancel:e=>{e.preventDefault();giveUp()}},
      h('header',null,
        h('div',null,h('h2',null,label),preview.batch&&h('span',null,uiText("Part ",'Часть ')+preview.batch)),
        h('strong',{'data-copilot':'review-destination'},preview.destination+' · '+preview.model)),
      h('div',{className:'vg-review-scroll',tabIndex:0,role:'region','aria-label':uiText("Selected content",'Выбранные данные')},
        h('p',null,contents.filter(Boolean).join(' · ')),
        h('p',{className:history?'vg-review-warning':''},history?
          uiText("Includes previous model messages or summaries. Read the context below.",'Включены прежние сообщения моделей или сводки. Проверьте контекст ниже.'):
          uiText("No previous conversations. The original file stays on this computer.",'Без истории переписки. Исходный файл остаётся на этом компьютере.')),
        preview.more&&h('p',null,uiText("You will review the next part separately.",'Следующую часть нужно будет проверить отдельно.')),
        preview.redacted&&h('p',{className:'vg-review-warning'},uiText("Some local paths or private values were hidden. Check for anything else you want to keep private.",'Некоторые локальные пути или личные данные скрыты. Проверьте остальной текст.')),
        h('div',{className:'vg-review-row'},h('h3',null,uiText("Question and context",'Вопрос и контекст')),
          btn(raw?uiText("Readable view",'Удобный вид'):uiText("Exact text",'Точный текст'),()=>showRaw(!raw),
            {'data-copilot':'review-raw','aria-pressed':raw})),
        h('pre',{'data-copilot':'review-prompt',dir:'ltr'},raw?preview.prompt:JSON.stringify({question:payload.question,
          ...Object.fromEntries(Object.entries(payload).filter(([key])=>key!=='question'))},null,2)),
        h('details',null,h('summary',null,uiText("Instructions for the model",'Инструкции для модели')),
          h('pre',{dir:'ltr'},preview.instructions))),
      error&&h('p',{role:'alert'},error),
      h('footer',null,btn(uiText("Cancel",'Отмена'),giveUp,{ref:cancel,disabled:busy,'data-copilot':'review-cancel'}),
        btn(preview.batch?uiText("Send this part",'Отправить эту часть'):uiText("Send once",'Отправить один раз'),
          submit,{className:'primary',disabled:busy,'data-copilot':'review-send'})))
  }
  function BatchReview({base,bid,cancel,refresh,fail}){
    const [review,setReview]=useState(null)
    useEffect(()=>{
      const controller=new AbortController(),{signal}=controller
      api(base+'/review',{signal}).then(value=>{if(!signal.aborted)setReview(value)})
      .catch(e=>{if(!signal.aborted){fail(e.message);refresh.current()}})
      return ()=>controller.abort()
    },[base])
    if(!review)return null
    return h(RequestReview,{preview:review,onCancel:cancel,onSend:async value=>{
      if(store.getState().binaryId!==bid||!cloudAllowed(privacy))throw Error(uiText("The file or privacy setting changed.",'Файл или режим конфиденциальности изменился.'))
      await post(base+'/review',{confirm:true,approval_id:value.approval_id})
      setReview(null);refresh.current()
    }})
  }
  function Guide({side,id}){
    const focus=store(s=>s.functionAddress)
    const policy=usePrivacy()
    const [useModel,setModel]=useState(()=>cloudFiles.has(id))
    const [includeHistory,allowHistory]=useState(false)
    const offline=!cloudAllowed(policy)||!useModel
    const [lookup,setLookup]=useState('')
    const [state,setState]=useState(null), [graph,setGraph]=useState(null), [history,setHistory]=useState([])
    const [more,setMore]=useState(false), [error,setError]=useState(''), [submitting,setSubmitting]=useState(false)
    const [draft,setDraft]=useState(drafts.get(id)||''), [mapOpen,setMapOpen]=useState(false)
    const [autoScroll,setAutoScroll]=useState(0)
    const stream=useRef(null),refresh=useRef(()=>{}),text=useRef(null)
    useEffect(()=>{
      const restore=e=>{if(e.detail===id){
        setDraft(drafts.get(id)||'')
        if(cloudAllowed(privacy))setModel(true)
        text.current?.focus()
      }}
      window.addEventListener('rmx-draft',restore)
      return ()=>window.removeEventListener('rmx-draft',restore)
    },[id])
    useEffect(()=>{
      if(!cloudAllowed(policy))setModel(false)
      allowHistory(false)
      refresh.current()
    },[policy.revision,policy.ready])
    const base=root(id)
    const nodes=useMemo(()=>new Map(graph?.nodes.map(n=>[n.address,n])||[]),[graph])
    const selected=nodes.get(focus)
    const edit = value=>{setDraft(value);if(value)drafts.set(id,value);else drafts.delete(id)}
    useEffect(()=>{
      let closed=false,timer,active=false,rerun=false,prevLast=-1,mapVersion,attempted=false
      const sync=async()=>{
        if(closed)return
        if(active){rerun=true;return}
        active=true
        clearTimeout(timer)
        let next=3500
        try{
          if(pending.has(id))await pending.get(id)
          let st=await api(base)
          if(closed)return
          if(!attempted && st.total===null && !st.busy && !st.progress.error && st.status==='ready' && !st.progress.stage){
            attempted=true
            st=await start(id,'index')
          }
          if(closed)return
          setState(st)
          next=st.busy||['importing','analyzing'].includes(st.status)?680:5000
          if(prevLast!==st.last){
            const result=await api(base+'/history')
            if(closed)return
            setHistory(result.turns);setMore(result.more);setAutoScroll(n=>n+1)
            prevLast=st.last
            queries.invalidateQueries({queryKey:['copilot-history',id]})
          }
          const version=JSON.stringify([st.total,st.last,st.counts,st.covered])
          if(st.total!==null && version!==mapVersion){
            const result=await api(base+'/map')
            if(closed)return
            setGraph(result)
            if(!mapVersion)jumpStart(id,result)
            mapVersion=version
          }
        } catch(e){if(!closed)setError(e.message)}
        finally{
          active=false
          if(!closed)timer=setTimeout(sync,rerun?20:next)
          rerun=false
        }
      }
      refresh.current=sync
      sync()
      return ()=>{closed=true;clearTimeout(timer)}
    },[id])
    // File history may arrive first. When the initial graph resolves, source
    // chips add rows to earlier turns. Keep the newest reply in view.
    React.useLayoutEffect(()=>{
      const view=stream.current
      if(view)view.scrollTop=view.scrollHeight
    },[autoScroll,mapOpen,!!graph])
    const previous=async()=>{
      const el=stream.current
      const height=el?.scrollHeight||0
      try{
        const r=await api(base+'/history?before='+history[0].id)
        setHistory(old=>[...r.turns,...old])
        setMore(r.more)
        requestAnimationFrame(()=>{if(el)el.scrollTop=el.scrollHeight-height})
      }catch(e){setError(e.message)}
    }
    const p=state?.progress||{}
    const waiting=state?.busy||submitting
    const ready=policy.ready&&!policy.saving&&(offline||!!state?.installed)&&state?.status==='ready'&&!waiting
    const message=offline?lookup:draft
    const change=offline?setLookup:edit
    const count=state?.counts||{}
    const covered=state?.covered||0
    const remaining=(state?.total||0)-covered
    const showMap=mapOpen&&side
    const ask=async(kind)=>{
      if(waiting||(!ready&&kind!=='index'))return
      if(kind==='ask'&&!message.trim())return
      if(!offline&&kind==='full'&&!window.confirm(uiText("Ask Codex about the remaining functions? Code is sent in batches and counts toward your ChatGPT quota. Functions left · ",'Разобрать оставшиеся функции через Codex? Код будет отправляться частями, расходуя лимит ChatGPT. Осталось функций: ')+remaining+uiText(". You can pause and resume.",'. Обработку можно остановить и продолжить.')))return
      setError('');setSubmitting(true)
      const attach=!offline&&includeHistory
      allowHistory(false)
      try{
        const st=await start(id,kind,kind==='ask'?message.trim():'',
          offline||kind==='ask'?selected?.address||null:null,offline?'offline':'codex',attach,policy.revision)
        if(kind==='ask')change('')
        setState(st);setMapOpen(false);setAutoScroll(x=>x+1)
      }catch(e){setError(e.message)}
      finally{setSubmitting(false);refresh.current()}
    }
    const stop=async()=>{
      try{
        setState(await post(base+'/stop',{}))
        if(p.message&&p.recipient==='codex'&&!drafts.has(id))edit(p.message)
        refresh.current()
      }catch(e){setError(e.message)}
    }
    const toggle=()=>openGuide(!side)
    const top=h('div',{className:'vg-heading'},
      h('div',{className:'vg-title'},
        h('span',{className:'vg-insignia'+(waiting?' working':'')},glyph(side?'message':'file',19)),
        h('div',null,h('strong',null,side?(offline?uiText("Guide",'Справка'):'Codex'):uiText("File",'Файл')),h('small',{title:state?.name},state?.name||uiText("Whole program",'Вся программа')))),
      side&&btn([glyph(mapOpen?'message':'branch',14),mapOpen?uiText("Chat",'Чат'):uiText("Links",'Связи')],()=>setMapOpen(!mapOpen),{'aria-pressed':mapOpen,disabled:!graph}),
      side&&btn(glyph('expand'),toggle,{'aria-label':uiText("Open full chat",'Открыть чат целиком'),title:uiText("Open full chat",'Открыть чат целиком')}),
      side&&btn(glyph('close'),()=>store.getState().set({guideOpen:false}),{'aria-label':uiText("Close Assistant panel",'Закрыть панель помощника'),title:uiText("Close panel",'Закрыть панель')}))
    const outline=h(Outline,{graph,focus,nodes,bid:id})
    const meta=state?.total!==null&&state?.total!==undefined&&h('div',{className:'vg-stats'},
      h('div',null,h('b',null,state.total),formOf(state.total,uiText("function",'функция'),uiText("functions",'функции'),uiText("functions",'функций')),
        h('span',null,'·'),h('b',null,state.links),formOf(state.links,uiText("link",'связь'),uiText("links",'связи'),uiText("links",'связей'))),
      !offline&&h('div',{className:'vg-read',title:uiText("Number of functions whose complete pseudocode was sent to Codex",'Количество функций, для которых Codex получил псевдокод целиком')},
        uiText("Entire functions sent · ",'Передано целиком '),count.read||0,' / ',state.total),
      !offline&&h('progress',{value:count.read||0,max:state.total||1,'aria-label':uiText("Entire functions sent",'Передано функций целиком')}),
      ((!offline&&(count.partial||count.missing))||state.warning)? h('small',null,[
        !offline&&count.partial?uiText("Excerpts · ",'Фрагменты · ')+count.partial:'',!offline&&count.missing?uiText("No pseudocode · ",'Без псевдокода · ')+count.missing:'',
        state.warning?uiText("Links unknown · ",'Связи неизвестны · ')+state.warning:''].filter(Boolean).join(' · ')):null)
    const notices=error||p.error||(!offline&&!state?.installed&&state?uiText("Choose Offline guide or sign in to the Codex CLI.",'Выберите «Локальная справка» или войдите в Codex CLI.'):'')
    const status=waiting?h('div',{className:'vg-status',role:'status'},
      h('div',null,h('span',null,p.stage||uiText("Preparing overview",'Готовлю обзор')), p.total>0&&h('small',null,
        (p.batch?uiText("Part ",'Часть ')+p.batch+' · ':'')+p.done+' / '+p.total)),
      state?.busy&&btn(uiText("Stop",'Стоп'),stop,{'data-copilot':'program-stop',title:uiText("Stop current task",'Остановить текущую обработку')}),
      h('progress',{max:p.total||1,value:p.total?p.done:undefined})):null
    const actions=h('div',{className:'vg-actions'},
      h('select',{'aria-label':uiText("Program help mode",'Режим помощника по программе'),'data-copilot':'program-mode',
        className:'vg-program-mode',value:offline?'offline':'codex',disabled:waiting||!policy.ready||policy.saving,
        onChange:e=>{
          const model=e.target.value==='codex'&&cloudAllowed(privacy,policy.revision)
          if(model)cloudFiles.add(id);else cloudFiles.delete(id)
          allowHistory(false)
          setError('')
          setModel(model)
        }},h('option',{value:'offline'},uiText("Offline guide",'Локальная справка')),!globalThis.rmxDesktop&&h('option',{value:'codex',disabled:!cloudAllowed(policy)},'Codex · ChatGPT')),
      selected&&btn([glyph('function',14),h('span',{key:'name'},selected.name)],()=>navigate(id,focus),
        {className:'vg-current',title:uiText("Current selection · ",'В коде сейчас ')+selected.name+' · '+focus}),
      offline?h('div',{className:'vg-controls'},
        btn([glyph('overview',14),uiText("Overview",'Обзор')],()=>ask('overview'),{disabled:!ready,className:'vg-overview',
          'data-copilot':'program-overview',title:uiText("Program entry point and direct links for the selected function",'Вход в программу и ближайшие связи выбранной функции')}),
        btn(uiText("Full graph",'Весь граф'),()=>ask('full'),{disabled:!ready,'data-copilot':'program-full',
          title:uiText("Count relationships and reachable functions in the local index",'Подсчитать связи и достижимые функции во всём локальном индексе')}))
        :h('div',{className:'vg-controls'},
        !state?.overview&&btn([glyph('overview',14),uiText("Overview in Codex",'Обзор в Codex')],()=>ask('overview'),
          {disabled:!ready,className:'vg-overview',title:uiText("One request with the graph and selected function code",'Один запрос с графом и кодом основных функций')}),
        !!state?.overview&&btn([glyph('report',14),uiText("Overview",'Обзор')],()=>{
          const el=stream.current
          const summary=el?.querySelector('details')
          if(summary){summary.open=!summary.open;el.scrollTop=0}
        }),
        remaining>0&&(state?.overview||state.total>32||covered>0)&&btn(
          covered?uiText("Resume",'Продолжить разбор'):uiText("All functions",'Все функции'),()=>ask('full'),
          {disabled:!ready,className:'vg-full',title:uiText("Review remaining functions in batches",'Изучить все оставшиеся функции по частям')})))
    const compose=h('form',{className:'vg-compose',onSubmit:e=>{e.preventDefault();ask('ask')}},
      h('div',{className:'vg-input'},
        h('textarea',{ref:text,'aria-label':offline?uiText("Function name or address",'Имя или адрес функции'):uiText("Question about the whole program",'Вопрос по всей программе'),
          'data-copilot':'program-input',value:message,rows:2,maxLength:8000,
          placeholder:offline?uiText("Search by name or address…",'Найти функцию по имени или адресу…'):uiText("Ask about the program…",'Спросить о программе…'),onChange:e=>change(e.target.value),
          onKeyDown:e=>{if(e.key==='Enter'&&(e.metaKey||e.ctrlKey)&&ready){e.preventDefault();ask('ask')}}}),
        h('div',{className:'vg-send'},
          h('kbd',{'aria-hidden':true},'⌘ ↵'),
          btn(glyph('send',18),()=>ask('ask'),{'aria-label':offline?uiText("Search graph",'Найти в графе'):uiText("Ask Codex",'Спросить Codex'),
            'data-copilot':'program-ask',title:offline?uiText("Show links · ⌘↵",'Показать связи · ⌘↵'):uiText("Preview for Codex · ⌘↵",'Проверить перед отправкой · ⌘↵'),disabled:!ready||!message.trim()}))),
      !offline&&h('label',{className:'vg-history-opt'},h('input',{type:'checkbox',checked:includeHistory,disabled:waiting,
        'data-copilot':'program-history',onChange:e=>allowHistory(e.target.checked)}),
        uiText("Include this file's model history and summaries once",'Один раз добавить историю моделей и сводки этого файла')),
      h('small',null,offline?uiText("The graph is processed locally without AI. Questions and guide entries stay in file history and are excluded from Codex requests.",'Граф обрабатывается на этом компьютере без ИИ. Запрос и справка хранятся в истории файла и исключены из запросов к Codex.'):
        uiText("Review the question, code excerpts and links before each send to Codex.",'Перед каждой отправкой в Codex проверьте вопрос, фрагменты кода и связи.')+
        (includeHistory?uiText(" Previous model questions and answers, including Ollama, will also be shared.",' Также будут переданы прошлые вопросы и ответы моделей, включая Ollama.'):uiText(" Earlier conversations and summaries are excluded.",' Прежняя переписка и сводки не добавляются.'))))
    return h('section',{className:'vg '+(side?'vg-side':'vg-wide'),'aria-label':uiText("Program assistant",'Помощник по программе')},
      h('div',{className:'vg-layout'},
        !side&&h('aside',{className:'vg-side-index'},top,meta,outline),
        h('div',{className:'vg-column'},
          side&&top, side&&meta, !showMap&&h(PrivacyControl,{area:side?'side':'program'}), !showMap&&actions,
          showMap?outline:h('div',{ref:stream,className:'vg-chat','aria-label':uiText("File history",'История по файлу')},
            !offline&&state?.overview&&h('details',{className:'vg-report'},
              h('summary',null,glyph('overview',17),covered>=state.total?uiText("Program summary",'Сводка по программе'):uiText("Current summary · ",'Текущая сводка · ')+covered+uiText(" of ",' из ')+state.total),
              h('small',null,uiText("Model summary. Review references in the corresponding reply.",'Сводка модели. Проверьте ссылки в соответствующем ответе.')),
              h('div',{className:'vg-body'},state.overview)),
            more&&btn(uiText("Show earlier messages",'Показать более ранние сообщения'),previous,{className:'vg-earlier'}),
            !history.length&&!waiting&&!notices&&(offline
              ?h('div',{className:'vg-intro'},
                h('div',{className:'vg-intro-icon'},glyph('branch',22)),
                h('h3',null,uiText("Where do I start?",'С чего начать чтение?')),
                h('p',null,uiText("Open Overview to find where the program starts. Full graph shows how the functions connect. Select an address in an answer to open its code.",'Откройте обзор, чтобы увидеть точку входа. «Весь граф» покажет, как связаны функции. Нажмите адрес в ответе для перехода к коду.')))
              :h(Suggestions,{side,selected,choose:q=>{edit(q);text.current?.focus()}})),
            history.map(t=>h(Entry,{key:t.id,turn:t,nodes,id,focus})),
            state?.busy&&p.message&&h(Entry,{turn:{role:'user',content:p.message},nodes,id,focus})),
          status,
          state?.busy&&p.review&&cloudAllowed(policy)&&h(BatchReview,{base,bid:id,cancel:stop,refresh,fail:setError,key:p.batch}),
          notices&&h('div',{className:'vg-error',role:'alert'},notices,' ',
            p.message&&p.recipient===(offline?'offline':'codex')&&btn(uiText("Restore question",'Вернуть вопрос'),()=>change(p.message)),
            p.error&&state.total===null&&btn(uiText("Retry indexing",'Повторить индексацию'),()=>ask('index'))),
          !showMap&&compose)))
  }
  return {Workspace,Copilot,Toggle,Intake,OpenButton,showMap,PrivacyControl,Evidence,FunctionClaims,RequestReview,
    usePrivacy,refreshPrivacy,unsavedQuestions:()=>drafts.size+proposals.size}
}

