import {installExamples} from './example.js'
import {React, createRoot} from './react.js'
import {createInterface} from './interface.js'
import {createProgramGuide} from './guide.js'
import {connectEditor} from './runtime.js'
import {mountEditor, checkExamples, unsavedEditor, hasTemporaryDocuments} from './editor.js'
import {mountPipeline, unsavedPipelines} from './pipeline.js'
import {mountArithmetic, unsavedArithmetic} from './arithmetic.js'
import {mountFindBytes} from './findbytes.js'
import {mountDebug} from './debug.js'
import {mountPlayground,openSession,mergeProgress,lessonDocument,readLessonDocument,
  pendingPractice,settlePractice} from './playground.js'
import {worksheetLanguages,createWorksheet,checkWorksheet} from './worksheet.js'
import {mountLearningLab} from './playground-lab.js'
import {ReviewNotes,SearchNotes} from './review.js'
import {readingList} from './reading.js'
import {analysisPending,analysisReadable,followAnalysis,importBuildPair} from './analysis-recovery.js'
import {createExtensions} from './extensions.js'
import {createDeep,pendingDeep,deepLabel} from './deep.js'
import {createWidthPanel} from './width-ui.js'
import {createReviews,pendingReviews} from './review-panel.js'
import * as studio from './studio.js'
const {mountStudio}=studio

const {createElement:h, useRef, useState, useEffect, useLayoutEffect, useSyncExternalStore, Fragment}=React
const bridge=window.__TAURI_INTERNALS__
const {invoke}=bridge
const {token}=await invoke('connection_info')
async function api(path, options={}, exportText=false) {
  if(!path.startsWith('/') || path.includes('..')) throw Error('Invalid workspace path')
  const headers=new Headers(options.headers)
  headers.set('Authorization','Bearer '+token)
  headers.set('X-RMX-Client','studio')
  if(typeof options.body==='string')headers.set('Content-Type','application/json')
  const result=await fetch('/api'+path,{...options,headers,redirect:'error',credentials:'omit'})
  // Project metadata can contain exact 64-bit integers. Parsing a successful
  // export as JavaScript numbers would round them before the save dialog.
  if(exportText && result.ok)return result.text()
  const value=await result.json().catch(()=>null)
  if(!result.ok)throw Object.assign(Error(value?.detail||uiText("Service error (",'Ошибка службы (')+result.status+')'),
    {status:result.status,problem:result.headers?.get?.('X-RMX-Problem')})
  return value
}
const runProgram=connectEditor(token)
const send=(path,body,method='POST')=>api(path,{method,body:JSON.stringify(body)})
const upload=(path,file)=>{
  const body=new FormData()
  body.append('file',file)
  return api(path,{method:'POST',body})
}
const btn=(text,onClick,props={})=>h('button',{type:'button',onClick,...props},text)
const bytes=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(1)+' MiB'
const listeners=new Set()
const subscribe=callback=>{listeners.add(callback);return ()=>listeners.delete(callback)}
const saved=key=>{try{return JSON.parse(localStorage.getItem(key))||{}}catch{return {}}}
// Render the library immediately on the first launch. Existing preferences
// and the optional introduction remain available in Appearance.
const uiText=(en,ru)=>document.documentElement.lang==='en'?en:ru
const locale=document.documentElement.lang==='ru'?'ru':'en'
let prefs={intro:false,motion:true,navigation:locale,codeSize:13,...saved('rmx-display-v1'),locale}
const sessionViews=new Set(['playground','notes','bytes','translate','emulate','extensions','deep'])
const titles=new Map(),titleCounts=new Map(),lastFiles=new Map()
let indexedProjects
function indexProjects(projects){
  if(!projects||projects===indexedProjects)return
  indexedProjects=projects
  titles.clear()
  titleCounts.clear()
  for(const {id,name} of projects){
    titles.set(id,name)
    titleCounts.set(name,(titleCounts.get(name)||0)+1)
  }
  for(const id of lastFiles.keys())if(!titles.has(id))lastFiles.delete(id)
}
function projectLabel(projectId,name=''){
  if(!projectId)return uiText("No project",'Без проекта')
  const label=titles.get(projectId)||name
  if(!label)return uiText("Project ",'Проект ')+projectId.slice(0,8)
  const duplicate=titleCounts.get(label)>1
  return duplicate?label+' · '+projectId.slice(0,8):label
}
function ProjectPicker({projects,current}){
  const projectId=current.projectId
  const temporary=pendingPractice(api).temporary||hasTemporaryDocuments()
  const change=event=>{
    const id=event.target.value||null
    if(id===projectId)return
    if(projectId)lastFiles.set(projectId,{binaryId:current.binaryId,functionAddress:current.functionAddress})
    set({projectId:id,...lastFiles.get(id)})
  }
  const options=projects.map(project=>h('option',{key:project.id,value:project.id},projectLabel(project.id,project.name)))
  if(projectId&&!projects.some(p=>p.id===projectId)){
    options.unshift(h('option',{key:projectId,value:projectId},projectLabel(projectId)))
  }
  return h('select',{'data-session':'project','aria-label':uiText("Project for this tool",'Проект инструмента'),
    title:uiText("Select a project or return to temporary tabs",'Выбрать проект или вернуться к временным вкладкам'),value:projectId||'',onChange:change},
    h('option',{value:''},temporary?uiText("No project · unsaved tabs or lessons",'Без проекта · есть вкладки или уроки'):uiText("No project",'Без проекта')),...options)
}
let currentStudio, noticeTimer, navigation=0
let state={view:'home',projectId:null,binaryId:null,functionAddress:null,guideOpen:false,guideMode:'file',
  modal:null,revision:0,set,selectBinary,navigate(address,target){
    const open=currentStudio
    if(open)open.navigate(address,target)
    else set({functionAddress:address,view:'workspace',initial:target?{target}:null})
  }}
function set(changes) {
  if(['view','projectId','binaryId','modal'].some(k=>k in changes&&changes[k]!==state[k]))navigation++
  if((changes.view&&changes.view!==state.view)||changes.projectId!==undefined)changes={initial:null,...changes}
  if(changes.projectId!==undefined&&changes.projectId!==state.projectId){
    changes={binaryId:null,functionAddress:null,guideOpen:false,...changes}
  }
  if(changes.notice){
    clearTimeout(noticeTimer)
    noticeTimer=setTimeout(()=>set({notice:null}),9000)
  }
  state={...state,...changes}
  listeners.forEach(fn=>fn())
}
const get=()=>state
const store=(select=x=>x)=>select(useSyncExternalStore(subscribe,get))
store.getState=get
const notify=e=>set({notice:e?.message||String(e)})
const reading=readingList({getItem:k=>localStorage.getItem(k),setItem:(k,v)=>localStorage.setItem(k,v)},notify)
const refresh=()=>set({revision:state.revision+1})
let analysisWatch,pairSignal
// The native service accepts the desktop session in the first frame only.
function watchJobs() {
  let socket,timer,closed=false,delay=500
  function connect(){
    if(closed||location.hostname!=='127.0.0.1'||!location.port)return
    const current=socket=new WebSocket('ws://'+location.host+'/api/events')
    current.onopen=()=>{if(!closed&&current===socket)current.send(JSON.stringify({token}))}
    current.onmessage=event=>{
      if(closed||current!==socket)return
      let item
      try { item=JSON.parse(event.data) } catch { return }
      if(!item||typeof item!=='object')return
      pairSignal?.(item)
      if(item.type==='connected'){
        delay=500
        document.documentElement.dataset.eventStream='connected'
        analysisWatch?.signal(item)
        set({libraryVersion:Date.now()})
      }else if(item.type==='debug'&&(item.kind==='stopped'||item.kind==='exited')){
        window.dispatchEvent(new CustomEvent('rmx-debug-update',{detail:item.session_id}))
      }else if(item.type==='job'&&item.binary_id&&item.binary_id===state.binaryId&&item.id){
        analysisWatch?.signal(item)
        set({job:item})
      }else if(item.type==='binary'&&item.binary_id){
        if(item.binary_id===state.binaryId)refresh()
        else set({libraryVersion:Date.now()})
      }else if(item.type==='shutdown')closed=true
    }
    current.onclose=event=>{
      if(current!==socket)return
      socket=null
      delete document.documentElement.dataset.eventStream
      if(!closed&&event.code!==1008){
        timer=setTimeout(connect,delay)
        delay=Math.min(15000,delay*2)
      }
    }
  }
  window.addEventListener('pagehide',()=>{closed=true;clearTimeout(timer);analysisWatch?.close();socket?.close()},{once:true})
  connect()
}
watchJobs()
function selectBinary(id){
  const position=reading.get(state.projectId,id)
  set({binaryId:id,functionAddress:position?.address||null,view:'workspace',
    initial:position?{resumeTab:position.tab}:null,revision:state.revision+1})
}
const queries={invalidateQueries({queryKey}){if(queryKey[0]==='projects')refresh()}}
function Mark(props){return h(ui.Mark,props)}
const guide=createProgramGuide(React,store,api,queries,Mark,Mark,download)
const reviews=createReviews(React,{api,download,notify,openFile:(id,address,tab,target)=>{
  if(currentStudio&&state.view==='workspace'&&state.binaryId===id){
    state.navigate(address,target)
    return
  }
  set({binaryId:id,functionAddress:address,view:'workspace',initial:{resumeTab:tab,target},guideOpen:false})
}})
const Extensions=createExtensions(React,{api,download,notify,reviews})
const WidthPanel=createWidthPanel(React,{t:uiText,download,deepLabel})
const Deep=createDeep(React,{api,download,notify,uiText,WidthPanel})
const canMove=()=>prefs.motion&&!matchMedia('(prefers-reduced-motion: reduce)').matches
const ui=createInterface(React,store,{getState:()=>prefs},invoke,api,canMove,guide)
const show=modal=>set({modal,palette:false,noteQuery:''})
const close=()=>show(null)
const create=()=>show('create')
const actions={
  pixel:()=>set({view:'pixel'}),appearance:()=>show('display'),
  home:()=>set({view:'home'}),playground:()=>set({view:'playground'}),project:create,search:()=>show('search'),
  import:()=>document.querySelector('#import-file').click()
}
function menuCommand(command){
  const editor=state.view==='notes'&&({project:'new',import:'open',save:'save',saveAs:'save-as'})[command]
  if(editor)document.querySelector('[data-editor-command='+editor+']')?.click()
  else actions[command]?.()
}
const menu=bridge.transformCallback(({payload})=>{
  if(!document.querySelector('dialog[open]'))menuCommand(payload)
})
await invoke('plugin:event|listen',{event:'rmx-menu',handler:menu})
window.addEventListener('keydown',e=>{
  if(!(e.metaKey||e.ctrlKey)||document.querySelector('dialog[open]'))return
  const command=({'1':'home','2':'playground','3':'pixel',',':'appearance',k:'search',n:'project',o:'import'})[e.key.toLowerCase()]
  if(command&&!e.altKey){e.preventDefault();menuCommand(command)}
})
window.addEventListener('unhandledrejection',event=>notify(event.reason))

async function add(file,projectId) {
  if(!file || !file.size || file.size>128*1024*1024)throw Error(uiText("Choose a nonempty file up to 128 MiB.",'Выберите непустой файл до 128 МиБ.'))
  const origin=navigation
  const {binary}=await upload(projectId?'/projects/'+projectId+'/binaries':'/projects/open',file)
  if(navigation!==origin){
    refresh()
    notify(uiText("Added file to library · ",'Файл добавлен в библиотеку · ')+file.name)
    return
  }
  set({projectId:binary.project_id,guideOpen:false,guideMode:'file'})
  selectBinary(binary.id)
}
installExamples(store,api,queries)
async function restore(file){
  if(state.restoring)return
  const origin=navigation
  try {
    set({restoring:true})
    const project=await upload('/projects/import',file)
    const lessonsOnly=!project.binaries?.length&&project.layout?.rmxPlaygroundV1?.progress
    if(navigation===origin)set({projectId:project.id,view:lessonsOnly?'playground':'projects',binaryId:null,functionAddress:null})
    else notify(uiText("Added copy to library · ",'Копия добавлена в библиотеку · ')+project.name)
    refresh()
  }catch(e){notify(e)}finally{set({restoring:false})}
}
async function download(name,content,options){
  const written=await invoke('save_document',{name,content,editorId:options?.editorId,saveAs:options?.saveAs})
  if(written)notify(uiText("Saved · ",'Сохранено · ')+written)
  return written
}
async function exportProject(kind){
  const id=state.projectId
  if(!id)return
  if(kind!=='export')await settlePractice(api,id)
  const path=kind==='classic'?'export?legacy=true':kind==='transfer15'?'portable?target=1.5':kind
  const json=await api('/projects/'+id+'/'+path,{},true)
  const size=new Blob([json]).size
  if(kind==='transfer15'){
    if(size>96*1024*1024)throw Error(uiText("This file exceeds the 96 MiB limit in 1.5.",'Файл превышает ограничение 1.5 в 96 МиБ.'))
    return download('rmx-project-1.5.json',json)
  }
  if(size>108*1024*1024)throw Error(uiText("Project JSON exceeds 108 MiB. Keep the library and export a smaller copy.",'JSON проекта превышает 108 МиБ. Сохраните библиотеку и экспортируйте уменьшенную копию.'))
  const filename=kind==='classic'?'rmx-manifest-1.5.json':kind==='export'?'rmx-manifest.json':'rmx-project.json'
  return download(filename,json)
}

// Keep status recovery scoped to the selected file. Other views read once.
function useRead(path,revision=0,trackAnalysis=false) {
  const [snapshot,save]=useState({})
  const projectId=trackAnalysis?state.projectId:null,id=trackAnalysis?state.binaryId:null
  useEffect(()=>{
    if(!path)return
    if(trackAnalysis){
      // Keep the editor mounted during a transient refresh failure, but
      // never reuse that view after a different server state or selection.
      let prior=snapshot.path===path&&snapshot.projectId===projectId&&snapshot.data?.id===id&&
        analysisReadable(snapshot.data)?snapshot.data:null
      const watch=analysisWatch=followAnalysis({
        id,projectId,read:signal=>api(path,{signal}),
        problem:kind=>Error(kind==='timeout'
          ?uiText('The file status request timed out.','Истекло время ожидания статуса файла.')
          :kind==='status'?uiText('Unknown file status.','Неизвестный статус файла.')
          :uiText('The service returned an unexpected file.','Служба вернула данные другого файла.')),
        update:result=>{
          if(state.binaryId!==id||state.projectId!==projectId)return
          if(result.recoverable&&prior){
            save({path,projectId,data:prior,statusError:result.error})
            return
          }
          prior=null
          save({path,projectId,...result})
          if(result.data&&!analysisPending(result.data.status))set({libraryVersion:Date.now()})
        }
      })
      return ()=>{if(analysisWatch===watch)analysisWatch=null;watch.close()}
    }
    const abort=new AbortController()
    api(path,{signal:abort.signal}).then(data=>{
      if(!abort.signal.aborted)save({path,data})
    },error=>{if(!abort.signal.aborted)save({path,error})})
    return ()=>abort.abort()
  },[path,revision,trackAnalysis,projectId,id])
  if(!path)return {}
  if(snapshot.path!==path||(trackAnalysis&&snapshot.projectId!==projectId))return {isPending:true}
  return {...snapshot,isError:!!snapshot.error,refetch:refresh}
}
function ReadError({error,retry}){
  return h('div',{className:'rm-center'},h('p',null,error.message),btn(uiText("Retry",'Повторить'),retry))
}
async function byteMap(panel,binary) {
  const row=document.createElement('div')
  row.className='rmx-byte-demo'
  panel.append(row)
  try {
    const palette=await api('/binaries/'+encodeURIComponent(binary.id)+'/byte-map')
    if(!palette||!row.isConnected){row.remove();return}
    const open=document.createElement('button')
    open.textContent=uiText('Map bytes','Показать байты')
    open.onclick=()=>{
      const order=document.createElement('ol')
      for(const {index,offset,value} of palette){
        const entry=document.createElement('li')
        entry.textContent='['+index+'] → '+String.fromCharCode(value)
        entry.title=uiText("Offset 0x",'Смещение 0x')+offset.toString(16)
        order.append(entry)
      }
      const result=document.createElement('strong')
      result.textContent=String.fromCharCode(...palette.map(p=>p.value))
      const send=document.createElement('button')
      send.textContent=uiText("Send to pipeline",'В конвейер')
      send.onclick=()=>set({view:'bytes',initial:{hex:palette.map(p=>p.value.toString(16)).join(' ')}})
      row.replaceChildren(uiText("Order from byte_map.c",'Порядок из byte_map.c'),order,result,send)
    }
    row.append(open,uiText("Six bytes from the sample color palette",'Шесть байтов палитры из учебного примера'))
  }catch{row.remove()}
}

async function revealOrigin(origin) {
  const project=state.projectId
  try {
    if(!project||!origin)throw Error(uiText("Open the original project first.",'Сначала откройте исходный проект.'))
    const found=await send('/projects/'+encodeURIComponent(project)+'/pipeline-source',{operations:[],origin})
    if(project!==state.projectId||state.view!=='bytes')return
    set({view:'workspace',binaryId:found.binary_id,functionAddress:found.function_address||null,
      guideOpen:false,initial:{origin},revision:state.revision+1})
  }catch(e){notify(e)}
}

function Studio({binary}) {
  const host=useRef()
  useLayoutEffect(()=>{
    const projectId=state.projectId
    const remember=(address,tab)=>{
      if(projectId===binary.project_id&&projectId===state.projectId&&binary.id===state.binaryId){
        reading.remember({project:projectId,file:binary.id,address,tab})
      }
    }
    const editor=mountStudio(host.current,{binary,api,projectId,address:state.functionAddress,
      resumeTab:state.initial?.resumeTab,remember,
      lesson:(base,signal)=>api(base+'/lesson-source',{signal}),
      notify,download,mountFindBytes,edit:(name,source)=>set({view:'notes',initial:{name,source}}),
      target:state.initial?.target,origin:state.initial?.origin,pipeline:(hex,origin)=>set({view:'bytes',initial:{hex,origin}}),byteMap:panel=>byteMap(panel,binary),
      arithmetic:(view,source,architecture)=>set({view,initial:{source,architecture}}),
      compare:selection=>{
        if(projectId!==state.projectId||projectId!==binary.project_id||state.binaryId!==binary.id||
           state.view!=='workspace'||state.functionAddress!==selection.address)return
        const comparison={...selection,projectId,file:binary.id,sha256:binary.sha256,
          engine:binary.metadata?.analysis_engine}
        set({view:'extensions',initial:{comparison},guideOpen:false})
      },
      select:address=>set({functionAddress:address}),map:()=>guide.showMap(false),
      ask:()=>set({view:'copilot',guideMode:'function',guideOpen:false})})
    currentStudio=editor
    if(state.initial?.target||state.initial?.resumeTab)set({initial:null})
    return ()=>{currentStudio=null;editor.destroy()}
  },[binary.id])
  return h('div',{ref:host,className:'studio-host'})
}
function Workspace({document}) {
  if(document.error)return h(ReadError,{error:document.error,retry:refresh})
  const item=document.data
  if(!item)return h('div',{className:'rm-center'},uiText("Opening file…",'Открываю файл…'))
  const selected=()=>state.binaryId===item.id&&state.projectId===item.project_id
  const retry=async()=>{
    if(!selected())return
    try{
      await send('/binaries/'+item.id+'/analyze',{})
      if(selected())refresh()
    }catch(error){if(selected())notify(error)}
  }
  if(item.status==='ready'&&(item.analysis_outdated||item.analysis_missing))
    return h('div',{className:'rm-center'},h('h2',null,item.name),
      h('p',null,item.analysis_outdated
        ?uiText('The analysis engine changed. Refresh the index to use the current views. Your notes will be kept.',
          'Изменилась версия движка. Обновите анализ для просмотра файла. Заметки сохранятся.')
        :uiText('The function index is missing. Run analysis again to rebuild it. Your notes will be kept.',
          'Индекс функций недоступен. Запустите анализ повторно, чтобы восстановить его. Заметки сохранятся.')),
      btn(uiText('Refresh analysis','Обновить анализ'),retry),
      btn(uiText('Search notes','Поиск заметок'),()=>{if(selected())show('findNotes')}))
  const pending=analysisPending(item.status)
  return h(guide.Workspace,null,item.status==='ready'?h(Studio,{binary:item,key:item.id}):
    h('div',{className:'rm-center'},h(Mark,{state:pending&&!document.paused?'working':'idle',size:48}),
      h('h2',null,item.name),h('p',null,document.paused
        ?uiText('Automatic status checks paused. Analysis may still be running.',
          'Автоматическая проверка приостановлена. Анализ может ещё выполняться.')
        :pending?uiText("Ghidra is reading the file on this computer…",'Ghidra изучает файл на этом компьютере…'):item.error||uiText("Analysis stopped",'Анализ остановлен')),
      document.paused&&btn(uiText('Check status','Проверить статус'),refresh),
      pending&&state.job?.binary_id===item.id&&state.job.status==='running'&&
        h('progress',{max:100,value:state.job.progress,'aria-label':uiText("Analysis progress",'Ход анализа')}),
      pending&&btn(uiText("Stop analysis",'Остановить анализ'),async()=>{
        if(!selected())return
        try{
          const job=(await api('/jobs?active_for='+encodeURIComponent(item.id)+'&limit=1'))[0]
          if(!selected()||!job)return
          if(job.binary_id!==item.id||!job.id||!['queued','running'].includes(job.status))
            throw Error(uiText('Could not confirm the active job.','Не удалось подтвердить текущую задачу.'))
          await send('/jobs/'+encodeURIComponent(job.id)+'/cancel',{})
        }catch(error){if(selected())notify(error)}
        finally{if(selected())refresh()}
      }),
      !pending&&btn(uiText("Retry",'Повторить'),retry)))
}

function Dialog({kind,children,className='',locked=false}) {
  const box=useRef()
  useLayoutEffect(()=>{
    const focus=document.activeElement,dialog=box.current
    dialog.showModal()
    const first=dialog.querySelector('input:not([type=hidden]):not([hidden]):not(:disabled),select:not(:disabled),textarea:not(:disabled),[data-dialog-primary]')
    if(first)first.focus()
    return ()=>{dialog.close();if(focus?.isConnected)focus.focus({preventScroll:true})}
  },[])
  return h('dialog',{ref:box,className:'sheet '+className,'aria-label':kind,
    onCancel:e=>{if(locked)e.preventDefault();else close()}},
    h('header',null,h('h2',null,kind),btn('×',close,{disabled:locked,'aria-label':uiText("Close",'Закрыть'),className:'rm-modal-close'})),children)
}
function PairIntake(){
  const [files,choose]=useState([])
  const [outputs,showOutputs]=useState(false)
  const [step,progress]=useState(null)
  const [error,fail]=useState('')
  const running=useRef(null)
  const alive=useRef(true)
  const busy=!!step
  useEffect(()=>{alive.current=true;return()=>{alive.current=false;running.current?.abort()}},[])
  function problem(kind){
    const reason={
      count:['Select two files.','Выберите два файла.'],
      size:['Each file must be nonempty and at most 128 MiB.','Выберите два непустых файла до 128 МиБ каждый.'],
      format:['Choose PE, ELF or single-architecture Mach-O files.','Выберите PE, ELF или Mach-O с одной архитектурой.'],
      mismatch:['The project or file no longer matches the selection.','Файл или проект не совпадает с выбранным.'],
      paused:['Status checks paused. Check the project in Library.','Проверка статуса приостановлена. Откройте проект в библиотеке.'],
      stopped:['Comparison stopped.','Сравнение остановлено.'],
      cancel:['Could not confirm cancellation. Check the project in Library.','Не удалось подтвердить отмену. Проверьте проект в библиотеке.'],
      timeout:['Status request timed out.','Истекло время ожидания статуса.']
    }[kind]||['Analysis did not produce a usable index.','Не удалось получить готовый индекс.']
    return Error(uiText(...reason))
  }
  async function start(){
    if(running.current||files.length!==2)return
    const controller=running.current=new AbortController()
    fail('');progress({index:0,phase:'upload'})
    try{
      const [a,b]=await importBuildPair({
        files,signal:controller.signal,upload,problem,
        read:(id,signal)=>api('/binaries/'+id,{signal}),
        cancel:id=>send('/jobs/'+id+'/cancel',{}),
        listen:fn=>{pairSignal=fn},
        update:(index,phase)=>{if(alive.current)progress({index,phase})}
      })
      if(!alive.current||controller.signal.aborted||state.modal!=='pair')return
      // A new project has no notebook. Bind its two explicit IDs even if
      // a third file appears before the library refresh completes.
      set({projectId:a.project_id,binaryId:b.id,view:'extensions',modal:null,
        initial:{pair:[a.id,b.id]},revision:state.revision+1,guideOpen:false,guideMode:'file'})
    }catch(e){
      if(alive.current){fail(e.message);refresh()}
    }finally{
      running.current=null
      if(alive.current)progress(null)
    }
  }
  const status=step&&({
    upload:uiText('Adding file…','Добавляю файл…'),reading:uiText('Reading locally…','Идёт локальный анализ…'),
    ready:uiText('Ready','Готово'),stopping:uiText('Stopping…','Останавливаю…')
  })[step.phase]
  if(outputs)return h(Dialog,{key:'outputs',kind:uiText('Compare outputs','Сравнить результаты'),className:'rm-width-dialog'},
    h(WidthPanel,{api,initialFolders:outputs==='folders',onReturn:()=>showOutputs(false)}))
  return h(Dialog,{kind:uiText('Compare two builds','Сравнить две сборки'),className:'rm-pair-intake',locked:busy},
    !files.length&&h('div',{className:'rm-width-entry'},
      h('strong',null,uiText('Which inputs change the result?','На каких входах меняется результат?')),
      h('p',null,uiText('Choose two folders with their libraries, try the one-pixel example or compare saved results.',
        'Выберите две папки с библиотеками, откройте пример с лишним пикселем или сравните сохранённые результаты.')),
      h('div',{className:'rmw-line'},
        btn(uiText('Compare two folders','Сравнить две папки'),()=>showOutputs('folders'),
          {className:'primary','data-width':'folders','data-dialog-primary':true}),
        btn(uiText('Compare outputs','Сравнить результаты'),()=>showOutputs(true),{'data-width':'open'}))),
    h('p',null,uiText('A new local project will keep each imported file, even if you stop.',
      'Создам новый локальный проект. При остановке уже добавленные файлы останутся в библиотеке.')),
    h('label',null,uiText('Select two files · PE, ELF or Mach-O','Выберите два файла · PE, ELF или Mach-O'),
      h('input',{type:'file',multiple:true,disabled:busy,'data-pair':'files',onChange:e=>{
        const items=Array.from(e.target.files)
        if(items.length!==2)e.target.value=''
        choose(items.length===2?items:[])
        fail(items.length&&items.length!==2?problem('count').message:'')
      }})),
    files.length===2&&h('div',{className:'rm-pair-files'},
      ...files.map((file,index)=>h('div',{key:index,'data-pair':'AB'[index]},
        h('strong',null,'AB'[index]),h('span',null,file.name),h('small',null,bytes(file.size)))),
      btn(uiText('Swap A and B','Поменять A и B'),()=>choose([files[1],files[0]]),{disabled:busy,'data-pair':'swap'})),
    h('p',{role:'status','aria-live':'polite','data-pair':'progress'},busy?'AB'[step.index]+' · '+status:''),
    error&&h('p',{role:'alert'},error),
    h('div',{className:'rm-pair-actions'},busy?
      btn(uiText('Stop','Остановить'),()=>{
        progress({...step,phase:'stopping'})
        running.current?.abort()
      },{'data-pair':'stop',disabled:step.phase==='stopping'}):
      btn(uiText('Cancel','Отмена'),close),
      btn(uiText('Compare','Сравнить'),start,{className:'primary',disabled:busy||files.length!==2,'data-pair':'start'})))
}
function NoteExchange(){
  const [project]=useState(()=>({pid:state.projectId,name:titles.get(state.projectId)}))
  return h(ReviewNotes,{Dialog,...project,upload,send,onCommit:refresh,close,t:uiText,
    writing:reviewing=>set({reviewing})})
}
function NoteBrowser(){
  const {projectId:pid,noteQuery:initial}=store()
  if(!pid)return null
  return h(SearchNotes,{key:pid,Dialog,pid,name:projectLabel(pid),api,t:uiText,initial,
    onOpen:({binary_id:binaryId,address})=>{
      if(state.projectId!==pid||state.modal!=='findNotes')return
      const target={kind:'saved-note'}
      close()
      if(state.binaryId===binaryId)state.navigate(address,target)
      else set({binaryId,functionAddress:address,view:'workspace',guideOpen:false,initial:{target}})
    }})
}
function ProgressTransfer(){
  const [projectId]=useState(state.projectId)
  const session=openSession({api,projectId})
  const [busy,setBusy]=useState(false)
  const [error,fail]=useState('')
  const [candidate,preview]=useState(null)
  const [,refreshProgress]=useState(0)
  useEffect(()=>session.subscribe(()=>refreshProgress(n=>n+1)),[session])
  const current=session.state.progress
  const temporary=projectId&&pendingPractice(api).temporary?openSession({api}).state.progress:null
  const disabled=busy||!current||projectId!==state.projectId
  async function save(){
    if(disabled)return
    setBusy(true)
    fail('')
    try{
      const record=lessonDocument(current)
      if(await download('rmx-lessons.json',record)){
        session.markExported(current)
        close()
      }
    }catch(e){fail(e.message)}
    finally{setBusy(false)}
  }
  async function read(event){
    const file=event.currentTarget.files[0]
    event.currentTarget.value=''
    if(!file)return
    setBusy(true)
    fail('')
    preview(null)
    try{
      if(file.size>65536)throw Error(uiText("Choose a lesson JSON file up to 64 KiB. Use Library to open a full project.",'Выберите JSON уроков до 64 КиБ. Полный проект можно открыть в «Проектах».'))
      preview(readLessonDocument(await file.text()))
    }catch(e){fail(e.message)}
    finally{setBusy(false)}
  }
  function combine(){
    if(disabled||!candidate)return
    const merged=mergeProgress(session.state.progress,candidate)
    session.update(merged)
    if(temporary&&candidate===temporary){
      // The original temporary copy remains available until its replacement
      // has been confirmed by the project service.
      void settlePractice(api,projectId).then(()=>openSession({api}).markExported(temporary)).catch(notify)
    }
    close()
  }
  return h(Dialog,{kind:uiText("Transfer lessons",'Перенос уроков')},
    h('form',{onSubmit:e=>e.preventDefault()},
      h('strong',null,(projectId?uiText("Current project",'Текущий проект'):uiText("In this window",'В этом окне'))+' · '+(current?current.completed.length+uiText(" of 18",' из 18'):'…')),
      h('p',null,uiText("The file includes the lesson number, your input values, completed lessons and attempt counts. Open it in Studio or Reader.",'В файл попадут только номер задания, свои числа, зачёты и счётчики попыток. Его можно открыть в Studio и Reader.')),
      btn(uiText("Save lessons as JSON",'Сохранить уроки в JSON'),save,{'data-dialog-primary':'','data-progress':'save',disabled}),
      h('strong',null,uiText("Import results",'Добавить результаты')),
      temporary&&btn(uiText("From a temporary session in this window",'Из временного занятия в этом окне'),()=>{preview(temporary);fail('')},{'data-progress':'temporary',disabled}),
      h('label',null,uiText("From a lesson file",'Из файла уроков'),h('input',{type:'file','data-progress':'file',accept:'.json,application/json',onChange:read,disabled})),
      candidate&&current&&h(Fragment,null,
        h('p',{role:'status'},uiText("Completed in the selected data · ",'В выбранных данных выполнено ')+candidate.completed.length+uiText(" of 18. Total after merging · ",' из 18. После объединения будет ')+
          mergeProgress(current,candidate).completed.length+uiText(". The imported session will supply the lesson and input values. Completed lessons will stay marked.",'. Позицию и числа возьмём из загруженного занятия. Зачёты сохранятся.')),
        btn(uiText("Merge results",'Объединить результаты'),combine,{className:'primary','data-progress':'merge',disabled})),
      error&&h('p',{role:'alert'},error)))
}
function Manifest(){
  const [busy,setBusy]=useState(false)
  const [error,fail]=useState('')
  const write=async kind=>{
    setBusy(true)
    try{if(await exportProject(kind))close()}
    catch(e){fail(e.message)}
    finally{setBusy(false)}
  }
  return h(Dialog,{kind:uiText("Project manifest",'Манифест проекта')},
    h('form',{onSubmit:e=>e.preventDefault()},
      h('strong',null,uiText("Studio summary",'Краткая версия Studio')),
      h('p',null,uiText("File names, sizes, checksums and notes.",'Список файлов, их размеры, контрольные суммы и заметки.')),
      btn(uiText("Save summary as JSON",'Сохранить краткий JSON'),()=>write('export'),{'data-dialog-primary':'','data-manifest':'compact',disabled:busy}),
      h('strong',null,uiText("Full 1.5 manifest",'Полная версия 1.5')),
      h('p',null,uiText("Includes layout, stored listings, file details and extracted strings. These may contain personal information.",'Добавляет раскладку, сохранённый листинг, подробные сведения о файлах и извлечённые строки. Они могут содержать личные данные.')),
      btn(uiText("Save 1.5 manifest",'Сохранить манифест 1.5'),()=>write('classic'),{'data-manifest':'classic',disabled:busy}),
      h('strong',null,uiText("Move a copy to 1.5",'Перенос проекта в 1.5')),
      h('p',null,uiText("This copy includes the original files, notes, panels and saved draft. Conversations and settings stay here. Studio checks compatibility before saving.",'В отличие от манифеста эта копия содержит исходные файлы, заметки, панели и сохранённый черновик. Переписка и настройки остаются здесь. Совместимость проверяется до сохранения.')),
      btn(uiText("Export for 1.5",'Экспортировать для 1.5'),()=>write('transfer15'),{'data-manifest':'transfer15',disabled:busy}),
      error&&h('p',{role:'alert'},error)))
}
function NewProject(){
  const [error,fail]=useState('')
  async function submit(e){
    e.preventDefault()
    try{
      const {id}=await send('/projects',{name:e.currentTarget.elements.name.value})
      set({projectId:id,view:'projects',modal:null})
      refresh()
    }catch(e){fail(e.message)}
  }
  return h(Dialog,{kind:uiText("New project",'Новый проект')},h('form',{onSubmit:submit},
    h('input',{name:'name',placeholder:uiText("Name",'Название'),required:true,maxLength:120,autoFocus:true}),
    error&&h('p',null,error),h('button',{className:'primary'},uiText("Create",'Создать'))))
}
function Search(){
  const {binaryId,projectId}=store()
  const [term,filter]=useState('')
  const [cursor,select]=useState(0)
  const list=useRef()
  const functions=useRead(binaryId&&'/binaries/'+binaryId+'/functions')
  const fold=text=>text.normalize('NFKC').toLowerCase()
  const query=fold(term.trim())
  const matches=[]
  const add=(name,action,group='',hint='')=>{
    const caption=group?name:ui.label(name)
    if(query&&!fold([name,caption,hint].join(' ')).includes(query))return
    matches.push({caption,action,group,hint})
  }
  for(const command of [
    ['Start',actions.home],['New project',create],['Import file',actions.import],
    ['Deep Analysis',()=>set({view:'deep'})],
    ['Library',()=>set({view:'projects'})],['Pixel Lab',()=>set({view:'pixel'})],
    ['Playground',actions.playground],['Architecture map',()=>guide.showMap(false)],
    ['Receipt demo',()=>guide.showMap(true)],['Provider settings',()=>show('provider')],
    ['Display settings',()=>show('display')],['Assistant',()=>set({view:'copilot'})],
    ['Script editor',()=>set({view:'notes'})],['Data pipeline',()=>set({view:'bytes'})],
    ...(!window.rmxDesktop?[['Debug session · LLDB',()=>set({view:'debug'})]]:[]),['Assembly to C',()=>set({view:'translate'})],
    ['Emulation & analysis',()=>set({view:'emulate'})],['Reading guide',()=>set({view:'pad'})],
    ['Mac demo',()=>invoke('macDemo')],['Museum tickets',()=>invoke('example')],
    ['Byte map',()=>invoke('byteMap')],['Callers',()=>invoke('callers')],
    ['Components',()=>set({view:'engines'})]
  ])add(...command)
  if(projectId)add('Search notes',()=>show('findNotes'))
  const before=matches.length
  for(const [id,name] of titles){
    add(projectLabel(id,name),()=>set({projectId:id,view:'projects'}),ui.label('Projects'),id)
    if(matches.length-before>=(query?12:5))break
  }
  for(const fn of functions.data||[]){
    add(fn.name,()=>state.navigate(fn.address),ui.label('Studio'),fn.address)
    if(matches.length>=48)break
  }
  const active=Math.max(0,Math.min(cursor,matches.length-1))
  const go=item=>{if(item){close();item.action()}}
  useLayoutEffect(()=>{
    list.current?.children[active]?.scrollIntoView({block:'nearest'})
  },[active,term,matches.length])
  const key=e=>{
    if(e.nativeEvent.isComposing||!matches.length)return
    if(e.key==='Enter'){e.preventDefault();go(matches[active]);return}
    const arrows={ArrowUp:-1,ArrowDown:1,PageUp:-6,PageDown:6}
    if(!Object.hasOwn(arrows,e.key))return
    e.preventDefault()
    const next=active+arrows[e.key]
    select(e.key.startsWith('Page')?Math.max(0,Math.min(next,matches.length-1)):
      (next+matches.length)%matches.length)
  }
  return h(Dialog,{kind:uiText('Find or run','Команды и поиск')},
    h('input',{type:'text',role:'combobox','aria-expanded':true,'aria-controls':'command-list',
      'aria-autocomplete':'list','aria-activedescendant':matches.length?'command-'+active:undefined,
      'aria-label':uiText('Commands, projects and functions','Команды, проекты и функции'),
      placeholder:uiText('Command, project, function or address','Команда, проект, функция или адрес'),
      autoComplete:'off',autoFocus:true,value:term,onChange:e=>{select(0);filter(e.target.value)},onKeyDown:key}),
    h('div',{className:'results',role:'listbox',id:'command-list',ref:list,
      'aria-label':uiText('Matches','Результаты')},matches.map((item,i)=>
      btn([h('span',{key:0},item.caption),item.group&&h('small',{key:1},
        (item.group==='Studio'?item.hint+' · ':'')+item.group)],()=>go(item),
        {key:i,role:'option',tabIndex:-1,id:'command-'+i,'aria-selected':active===i,onMouseDown:e=>e.preventDefault()}))),
    !matches.length&&h('p',{role:'status'},uiText('No matches. Try a shorter name.','Нет совпадений. Сократите запрос.')),
    projectId&&query&&term.length<=200&&btn(uiText('Search project notes for this text','Искать этот текст в заметках проекта'),
      ()=>set({modal:'findNotes',noteQuery:term}),{'data-notes':'transfer'}),
    functions.error&&h('p',{role:'status'},uiText('Could not load functions.','Не удалось загрузить функции.'),
      btn(uiText('Retry','Повторить'),functions.refetch)),
    h('p',{className:'rm-search-keys'},uiText('↑ ↓  Move     ↵  Open     Esc  Close','↑ ↓  Выбор     ↵  Открыть     Esc  Закрыть')))
}
const preferenceWrites=window.rmPreferences||{status:()=>'saved',subscribe:()=>()=>{}}
function RetryPreferences(){
  const state=useSyncExternalStore(preferenceWrites.subscribe,preferenceWrites.status)
  if(state!=='failed')return null
  return h('span',{className:'rm-pref-error',role:'alert'},uiText("Display preferences could not be saved. ",'Внешний вид не сохранён. '),
    btn(uiText("Retry",'Повторить'),()=>preferenceWrites.retry(),{'data-preferences':'retry',title:uiText("Try saving display preferences again",'Сохранить настройки внешнего вида ещё раз')}))
}
function Display(){
  const [options,update]=useState(prefs)
  function change(key,value){
    prefs={...options,[key]:value}
    if(key==='locale'){
      document.documentElement.lang=value
      prefs.navigation=value
    }
    update(prefs)
    set({display:prefs})
    localStorage.setItem('rmx-display-v1',JSON.stringify(prefs))
  }
  return h(Dialog,{kind:uiText("Appearance",'Внешний вид')},
    h(RetryPreferences),
    h('label',null,'Language · Язык',h('select',{'data-language':true,
      value:options.locale,onChange:e=>change('locale',e.target.value)},
      h('option',{value:'en'},'English'),h('option',{value:'ru'},'Русский'))),
    h('label',null,uiText("Navigation labels",'Названия разделов'),h('select',{'data-menu-language':true,
      value:options.navigation,onChange:e=>change('navigation',e.target.value)},
      h('option',{value:'ru'},uiText("Russian",'На русском')),h('option',{value:'en'},uiText("English · as in 1.6",'English · как в 1.6')))),
    h('label',null,uiText("Code size · ",'Размер кода · ')+options.codeSize,
    h('input',{type:'range',min:11,max:21,value:options.codeSize,onChange:e=>change('codeSize',Number(e.target.value))})),
    h('label',null,h('input',{type:'checkbox','data-reading':'remember',checked:reading.enabled,onChange:e=>{
      reading.setEnabled(e.target.checked)
      update({...options})
      set({revision:state.revision+1})
    }}),uiText("Remember the last function in each recent project on this computer",'Запоминать последнюю функцию недавних проектов на этом компьютере')),
    ...[['intro',uiText("Intro animation",'Заставка')],['motion',uiText("Motion",'Анимации')]].map(([key,text])=>h('label',{key},
      h('input',{type:'checkbox',checked:options[key],onChange:e=>change(key,e.target.checked)}),text)),
    btn(uiText("Done",'Готово'),close,{className:'primary'}))
}
const providerOptions=()=>({
  ...(!window.rmxDesktop?{
    codex:['Codex CLI','auto','Codex CLI · ChatGPT'],
    ollama:['Ollama','qwen2.5-coder:1.5b','Ollama · on this computer']
  }:{}),
  gpt:['OpenAI Responses','','https://api.openai.com/v1'],
  openai:['OpenAI-compatible','','https://api.openai.com/v1'],
  anthropic:['Anthropic','','https://api.anthropic.com/v1'],
  offline:[uiText("Offline guide · no AI",'Локальная справка · без ИИ'),'guide','']
})
function Provider(){
  const providers=providerOptions()
  const [value,update]=useState(null),[error,fail]=useState('')
  const policy=guide.usePrivacy()
  const [saving,busy]=useState(false)
  const defaults=provider=>({provider,model:providers[provider][1],endpoint:providers[provider][2]})
  useEffect(()=>{
    update(null);fail('')
    if(!policy.ready||policy.saving)return
    if(policy.local_only){update(defaults('offline'));return}
    const controller=new AbortController()
    api('/copilot/config',{signal:controller.signal}).then(data=>{
      if(!controller.signal.aborted)update(data||defaults('offline'))
    }).catch(e=>{if(!controller.signal.aborted)fail(e.message)})
    return ()=>controller.abort()
  },[policy.ready,policy.saving,policy.revision])
  const field=(name,text,type='text',props={})=>h('label',null,text,
    h('input',{type,required:true,autoComplete:'off',...props,value:value[name]||'',onChange:e=>update({...value,[name]:e.target.value})}))
  async function save(e){
    e.preventDefault()
    if(saving||!policy.ready||policy.saving||!value||(policy.local_only&&value.provider!=='offline'))return
    busy(true)
    try{
      await send('/copilot/config',value,'PUT')
      await guide.refreshPrivacy()
      refresh();close()
    }catch(e){fail(e.message)}finally{busy(false)}
  }
  return h(Dialog,{kind:uiText("Help with one function",'Помощь по одной функции')},
    h(guide.PrivacyControl,{area:'provider'}),
    error&&h('p',{role:'alert'},error),
    value&&policy.ready&&!policy.saving&&(!policy.local_only||value.provider==='offline')&&h('form',{onSubmit:save},
    h('select',{value:value.provider,'aria-label':uiText("Help mode",'Режим помощи'),'data-copilot':'select',disabled:saving,
      onChange:e=>{if(!policy.local_only||e.target.value==='offline')update(defaults(e.target.value))}},
      ...Object.entries(providers).map(([id,[label]])=>h('option',{value:id,key:id,disabled:policy.local_only&&id!=='offline'},label))),
    value.provider==='offline'
      ?h('p',{'data-copilot':'offline-info'},uiText("The offline guide uses the function summary and code on this computer. It works without a model or a key.",'Справка строится по карточке функции и строкам кода на этом компьютере. Для неё не нужны модель и ключи.'))
      :field('model',uiText("Model",'Модель')),
    policy.local_only&&providers[policy.saved_provider]&&h('p',{'data-copilot':'saved-provider'},
      uiText("Saved choice · ",'Сохранённый выбор · ')+providers[policy.saved_provider][0]+uiText(". It is temporarily disabled. Local-only mode preserves your settings and keys.",'. Он временно отключён. Включение локального режима не изменяет настройки и ключи.')),
    !['ollama','codex','offline'].includes(value.provider)&&h(Fragment,null,
      field('endpoint',uiText("Endpoint",'Адрес'),'url',{readOnly:value.provider==='gpt'}),
      field('api_key',window.rmxDesktop?uiText('API key for this session only','Ключ API только для этого сеанса'):uiText("New key for macOS Keychain",'Новый ключ для Связки ключей macOS'),'password',{required:false}),
      h('label',null,h('input',{type:'checkbox',checked:!!value.remove_key,onChange:e=>update({...value,remove_key:e.target.checked})}),uiText("Remove the saved key for this endpoint",'Удалить сохранённый ключ этого адреса'))),
    h('p',null,policy.local_only?uiText("Local-only mode blocks model requests, CLI launches and key changes in both Assistant tabs.",'Запросы к моделям, запуск CLI и операции с ключами заблокированы для обеих вкладок Assistant.'):
      window.rmxDesktop?uiText("Model settings apply to one function. Whole-program help runs locally.",'Настройки модели действуют для одной функции. Справка по программе работает локально.'):
      uiText("These settings send no code. In Whole program you can choose separately between the offline guide and Codex.",'Настройка не отправляет код. Во вкладке «Вся программа» выбор между локальной справкой и Codex выполняется отдельно.')),
    h('button',{className:'primary','data-copilot':'save',disabled:saving},policy.local_only?uiText("Done",'Готово'):uiText("Save",'Сохранить'))))
}
const guideTopics=()=>[uiText("Explain simply",'Объясни простыми словами'),uiText("What inputs does it take?",'Какие данные она принимает?'),uiText("What functions does it call?",'Какие функции она вызывает?')]
const functionDrafts=new Map()
// Keep a bounded number of replies in this window so a checked link can
// open Studio and return to the same proposal without another model call.
const functionReplies=new Map()
function FunctionChat(){
  const helpTopics=[...guideTopics(),uiText('Types and decisions','Типы и ветвления')]
  const {projectId,binaryId,functionAddress,revision}=store()
  const policy=guide.usePrivacy()
  const settings=useRead(policy.ready&&!policy.saving?'/copilot/config?revision='+policy.revision:null,revision)
  const target=policy.local_only&&settings.data?.provider!=='offline'?null:settings.data
  const [cursor,page]=useState(0)
  const card=useRead(binaryId&&functionAddress&&'/copilot/context/'+binaryId+'/'+functionAddress+'?selection=true',revision)
  const context=card.data?.project_id===projectId&&card.data?.address===functionAddress?card.data:null
  const id=JSON.stringify([projectId,binaryId,functionAddress])
  const prompt=uiText("Explain what this function does in simple terms.",'Объясни простыми словами, что делает эта функция.')
  const [message,editDraft]=useState(()=>functionDrafts.get(id)??prompt)
  const edit=next=>{
    editDraft(next)
    if(next.trim()&&next!==prompt)functionDrafts.set(id,next)
    else functionDrafts.delete(id)
  }
  const [answer,reply]=useState(()=>functionReplies.get(id)), [busy,sending]=useState(false)
  const [topic,setTopic]=useState(0)
  const [showClassic,toggleClassic]=useState(false)
  const classic=useRead(showClassic&&binaryId&&functionAddress&&'/copilot/context/'+binaryId+'/'+functionAddress+'?legacy=true')
  const offline=target?.provider==='offline'
  const [mode,choose]=useState('MENTOR')
  const history=useRead(binaryId&&'/copilot/program/'+binaryId+'/history?before='+cursor,answer).data
  const [withNotes,addNotes]=useState(false),[withListing,addListing]=useState(false)
  const [withStructure,addStructure]=useState(false)
  const tasks=[
    uiText('Document the interface','Описать интерфейс'),
    uiText('Explain branches','Объяснить ветвления'),
    uiText('Suggest readable names','Предложить имена')
  ]
  function draftTask(index){
    const questions=[
      uiText('Document the parameters, return value and any record fields. Separate imported types from deductions. Cite the source lines for each conclusion.',
        'Опиши параметры, результат и поля структур. Отдели импортированные типы от предположений. Подкрепи выводы ссылками на строки.'),
      uiText('Which decisions change the output? Summarize the alternatives in a table, citing the matching pseudocode lines. Flag any missing evidence.',
        'Какие условия меняют результат? Составь таблицу вариантов со ссылками на строки псевдокода. Укажи пробелы в данных.'),
      uiText('Propose clear names for the function and its parameters. Give the current name, suggested name and evidence for each. Do not change the project.',
        'Предложи понятные имена функции и параметров. Для каждого укажи прежнее имя, новое имя и обоснование. Не меняй проект.')
    ]
    edit(questions[index]);choose('ANALYST')
  }
  const [review,setReview]=useState(null),[ticket,track]=useState(null)
  const active=useRef(null)
  const stillHere=()=>state.projectId===projectId&&state.binaryId===binaryId&&state.functionAddress===functionAddress
  const revoke=key=>send('/copilot/cancel',{approval_id:key})
  useLayoutEffect(()=>{
    addNotes(false);addListing(false);addStructure(false);setReview(null)
    track(null);sending(false)
    if(policy.ready&&policy.local_only)functionReplies.clear()
    return ()=>{
      // Revoke only unsent previews. An approved request stays in the
      // original file's history unless explicitly stopped or relocked.
      const key=active.current?.review?.approval_id
      active.current=null
      if(key)revoke(key).catch(()=>{})
    }
  },[id,context?.origin?.key,target?.provider,target?.endpoint,target?.model,policy.revision])
  const submit=async(approval=null)=>{
    if(!context?.origin?.key||context.origin.owner!==functionAddress||!target||busy||!stillHere()||
      !policy.ready||policy.saving||(!offline&&policy.local_only))return
    // Only the currently displayed preview can start a send. Give each step
    // its own identity so late completions cannot clear a newer request.
    if(approval){
      if(offline||approval!==active.current?.review)return
    }else if(active.current)return
    const turn={ticket:approval?.approval_id??null}
    active.current=turn
    const relevant=()=>active.current===turn&&stillHere()
    const body={binary_id:binaryId,address:functionAddress,locale:uiText('en','ru'),selection:context.origin.key,
      message:offline?helpTopics[topic]:message,mode:offline?'MENTOR':mode,recipient:target,
      privacy_revision:policy.revision,include_notes:withNotes,include_listing:withListing,include_structure:withStructure}
    sending(true)
    try {
      if(!offline&&!approval){
        const next=await send('/copilot/preview',{...body,consent:false})
        if(relevant()){
          turn.review=next;turn.ticket=next.approval_id
          setReview(next)
        }else await revoke(next.approval_id)
        return
      }
      if(!offline){
        body.approval_id=turn.ticket
        setReview(null);track(turn.ticket)
      }
      const response=await send('/copilot/chat',{...body,consent:true})
      if(!relevant())return
      if(response.evidence?.origin?.key!==body.selection||response.evidence.origin.owner!==functionAddress)
        throw Error(uiText('The reply belongs to another selection.','Ответ относится к другой выборке.'))
      if(!offline&&functionDrafts.get(id)===message)functionDrafts.delete(id)
      const result={...target,text:response.answer,proof:response.evidence,question:body.message,revision:policy.revision}
      if(!offline){
        functionReplies.delete(id)
        functionReplies.set(id,result)
        if(functionReplies.size>8)functionReplies.delete(functionReplies.keys().next().value)
      }
      page(0);reply(result)
      addNotes(false);addListing(false);addStructure(false)
    }catch(e){if(relevant())notify(e)}
    finally{
      if(active.current===turn){
        if(!turn.review)active.current=null
        track(null);sending(false)
      }
    }
  }
  const cancel=async key=>{
    if(active.current?.ticket!==key)return
    active.current=null
    setReview(null);track(null);sending(false)
    try{if(key)await revoke(key)}catch(e){if(stillHere())notify(e)}
  }
  return h('section',{className:'paper vg-function-chat'},
    h('h2',null,context?.name||uiText("Select a function in Studio",'Выберите функцию в Studio')),
    h(guide.PrivacyControl,{area:'function'}),
    card.error&&h('p',{role:'alert'},card.error.message),
    settings.error&&h('p',{role:'alert'},settings.error.message),
    btn(offline?providerOptions().offline[0]:target?target.model+' · '+target.endpoint:uiText("Choose a help mode",'Выбрать режим помощи'),
      ()=>show('provider'),{'data-copilot':'provider',disabled:busy}),
    context&&h('details',{'data-copilot':'local-review',onToggle:e=>toggleClassic(e.currentTarget.open)},
      h('summary',null,uiText("Local 1.5 preview",'Локальный просмотр 1.5')),
      h('p',null,uiText("Detailed summary with bytes, instructions and links. It stays on this computer. Check the separate model preview before sending a question.",'Расширенная карточка с байтами, инструкциями и ссылками. Остаётся на этом компьютере. Перед отправкой вопроса проверьте отдельный предпросмотр для модели.')),
      showClassic&&(classic.data?h('pre',{'data-copilot':'local-data'},JSON.stringify(classic.data,null,2)):
        h('p',null,classic.error?.message||uiText("Reading function data…",'Читаем данные функции…')))),
    context&&offline&&h(Fragment,null,
      h('p',null,uiText("The guide uses the summary, references and available Source and ASM lines. Select a line in the answer to inspect it in Studio.",'Справка использует карточку, связи и доступные строки Source и ASM. Нажмите на строку в ответе, чтобы проверить её в Studio.')),
      h('select',{'aria-label':uiText("Guide topic",'Раздел справки'),'data-copilot':'offline-topic',value:topic,onChange:e=>setTopic(Number(e.target.value))},
        ...helpTopics.map((label,index)=>h('option',{value:index,key:index},label))),
      h('p',null,uiText("These questions and answers stay in local file history. They are excluded from model requests.",'Эти вопросы и ответы сохраняются в локальной истории файла и исключены из контекста моделей.')),
      btn(busy?uiText("Opening…",'Открываю…'):uiText("Show guide and save in history",'Показать справку и сохранить в истории'),()=>submit(),
        {className:'primary','data-copilot':'offline-ask',disabled:busy})),
    context&&target&&!offline&&h(Fragment,null,
      h('div',{className:'rm-ai-tasks'},...tasks.map((title,index)=>btn(title,()=>draftTask(index),
        {key:title,'data-ai-task':index,disabled:busy||!!review}))),
      h('select',{value:mode,disabled:busy,'aria-label':uiText("Explanation style",'Стиль объяснения'),onChange:e=>choose(e.target.value)},
        h('option',{value:'MENTOR'},uiText("Step by step",'По шагам')),h('option',{value:'ANALYST'},uiText("Detailed",'Подробно')),h('option',{value:'SPEEDRUN'},uiText("Brief",'Кратко'))),
      h('textarea',{rows:4,value:message,maxLength:12000,disabled:busy,'aria-label':uiText("Question about the function",'Вопрос о функции'),onChange:e=>edit(e.target.value)}),
      h('label',{className:'rm-ai-scope'},h('input',{type:'checkbox',checked:withStructure,disabled:busy||!!review,
        'data-copilot':'include-structure',onChange:e=>addStructure(e.target.checked)}),
        uiText('Include types, record fields and branch counts','Добавить типы, поля структур и число ветвлений')),
      target.provider!=='ollama'&&h('div',{className:'vg-include'},
        h('label',null,h('input',{type:'checkbox',checked:withListing,disabled:busy,'data-copilot':'include-listing',onChange:e=>addListing(e.target.checked)}),
          uiText("Include listing, operations and links",'Добавить листинг, операции и связи')),
        context.annotation&&h('label',null,h('input',{type:'checkbox',checked:withNotes,disabled:busy,'data-copilot':'include-notes',onChange:e=>addNotes(e.target.checked)}),
          uiText("Include the note for this function",'Добавить заметку этой функции'))),
      h('p',null,uiText("Review the question and pseudocode for ",'Перед отправкой проверьте вопрос и псевдокод для ')+target.model+' · '+target.endpoint+
        uiText(". History stays in the library.",'. История остаётся в библиотеке.')),
      btn(busy?uiText("Please wait…",'Подождите…'):uiText("Review request",'Проверить запрос'),()=>submit(),{'data-copilot':'model-ask',className:'primary',disabled:busy||!target||!message.trim()}),
      busy&&btn(uiText("Stop waiting",'Остановить ожидание'),()=>cancel(ticket),{'data-copilot':'model-stop'}),
      review&&!policy.local_only&&h(guide.RequestReview,{preview:review,onSend:submit,onCancel:()=>cancel(review.approval_id)})),
    context&&answer&&answer.proof.origin.key===context.origin.key&&answer.revision===policy.revision&&
    answer.provider===target?.provider&&answer.endpoint===target.endpoint&&answer.model===target.model&&h('div',{className:'vg-current-answer'},
      !offline&&h('strong',null,uiText("Model response · interpretation",'Ответ модели · гипотеза')),
      offline?h('pre',{'data-copilot':'offline-answer'},answer.text):
        h(guide.FunctionClaims,{answer,id:binaryId,context,refresh,key:context.origin.key,
          history:studio.noteRevisions(api,JSON.stringify([projectId,binaryId,answer.proof.file]))}),
      btn(uiText('Save review as JSON','Сохранить разбор в JSON'),()=>download('studio-review.json',
        JSON.stringify({schema:'rmx-function-review-v1',address:functionAddress,question:answer.question,
          provider:answer.provider,model:answer.model,answer:answer.text,evidence:answer.proof},null,2)).catch(notify),
        {'data-copilot':'save-review'}),
      h(guide.Evidence,{proof:answer.proof,id:binaryId,expanded:true})),
    history?.turns.length>0&&h('details',null,h('summary',null,uiText("Shared file history",'Общая история файла')),
      cursor>0&&btn(uiText("Latest messages",'К последним сообщениям'),()=>page(0)),
      history.more&&btn(uiText("Earlier",'Раньше'),()=>page(history.turns[0].id)),
      ...history.turns.map(t=>h('div',{key:t.id},h('strong',null,t.role==='user'?uiText("You",'Вы'):
        t.coverage?.local?uiText("Offline guide",'Локальная справка'):t.coverage?.evidence?uiText("Model response · interpretation",'Ответ модели · гипотеза'):uiText("File history",'История файла')),
        h('pre',null,t.content),t.role==='assistant'&&h(guide.Evidence,{proof:t.coverage?.evidence,id:binaryId})))))
}

const readingGuide=()=>({
  mov:uiText("Copy the value from the source to the destination.",'Скопировать значение из источника в приёмник.'),
  add:uiText("Add two values.",'Сложить два значения.'),sub:uiText("Subtract one value from another.",'Вычесть одно значение из другого.'),
  mul:uiText("Multiply two values.",'Перемножить значения.'),imul:uiText("Multiply signed integers.",'Умножить целые числа со знаком.'),
  cmp:uiText("Compare values for a later branch.",'Сравнить значения для последующего выбора ветки.'),
  test:uiText("Compute a bitwise AND and update the flags.",'Проверить результат побитового И и обновить флаги.'),
  call:uiText("Call a function.",'Вызвать функцию.'),bl:uiText("Call a function and keep the return address.",'Вызвать функцию и сохранить адрес возврата.'),
  ret:uiText("Return to the caller.",'Вернуться к месту вызова.'),jmp:uiText("Continue at the specified address.",'Продолжить с указанного адреса.'),
  ldr:uiText("Load a value from memory.",'Загрузить значение из памяти.'),str:uiText("Store a value in memory.",'Сохранить значение в памяти.'),
  push:uiText("Push a value onto the stack.",'Положить значение на стек.'),pop:uiText("Pop a value from the stack.",'Снять значение со стека.')
})
const tools={playground:mountPlayground,notes:mountEditor,bytes:mountPipeline,translate:mountArithmetic,emulate:mountArithmetic,debug:mountDebug}
function PixelLab(){
  const host=useRef(),lab=useRef()
  useLayoutEffect(()=>{
    lab.current=mountLearningLab(host.current,{
      language:prefs.locale,languageSwitch:false,
      onClose:()=>set({view:'home',initial:{returnToPixel:true}}),
      openMap:()=>guide.showMap(true),
      download:async(name,content)=>!!(await download(name,content))
    })
    host.current.querySelector('[data-lab=red-value]')?.focus({preventScroll:true})
    return ()=>lab.current.destroy()
  },[])
  useLayoutEffect(()=>lab.current?.setLanguage(prefs.locale),[prefs.locale])
  return h('div',{ref:host,className:'studio-host'})
}
function Tool({view}) {
  const host=useRef(),active=useRef()
  useLayoutEffect(()=>{
    const tool=tools[view](host.current,{
      projectName:titles.get(state.projectId)||'',
      mode:view,api,notify,download,releaseDocument:editorId=>invoke('release_document',{editorId}).catch(()=>{}),reveal:revealOrigin,projectId:state.projectId,binaryId:state.binaryId,initial:state.initial,
      language:prefs.locale,worksheetLanguages,
      checkWorksheet:(worksheet,input,output)=>checkWorksheet(worksheet,input,output,prefs.locale),
      openWorksheet:(progress,language)=>set({view:'notes',initial:createWorksheet(progress,language,prefs.locale)}),
      returnToCourse:worksheet=>set({view:'playground',initial:{worksheet}}),
      runProgram,run:(source,stdin)=>send('/scripts/run',{source,stdin}),
      edit:(name,source)=>set({view:'notes',initial:{name,source}})
    })
    active.current=tool
    const editor=view==='notes'
    if(editor)invoke('editor_menu',{active:true}).catch(()=>{})
    return ()=>{
      if(editor)invoke('editor_menu',{active:false}).catch(()=>{})
      tool.destroy()
    }
  },[view])
  useLayoutEffect(()=>{active.current?.setLanguage?.(prefs.locale)},[prefs.locale])
  return h('div',{ref:host,className:'studio-host'})
}
function ComponentDiagnostics(){
  const [revision,refreshList]=useState(0)
  const parts=useRead('/engines',revision)
  const [result,save]=useState(null)
  const [query,search]=useState('')
  const request=useRef(null)
  useEffect(()=>()=>request.current?.abort(),[])
  const pending=result?.status==='running'
  async function check(){
    if(request.current)return
    const controller=new AbortController()
    request.current=controller
    save({status:'running'})
    search('')
    try{
      const data=await api('/engines/check',{signal:controller.signal,cache:'no-store'})
      if(!controller.signal.aborted){
        save(data?.status?data:{status:'unreadable'})
        refreshList(v=>v+1)
      }
    }catch{
      if(!controller.signal.aborted)save({status:'unreadable'})
    }finally{
      if(request.current===controller)request.current=null
    }
  }
  const explanations={
    running:uiText("Checking file hashes…",'Сверяем файлы по SHA-256…'),
    busy:uiText("A check is already running. Try again in a few seconds.",'Проверка уже идёт. Повторите через несколько секунд.'),
    missing_manifest:uiText("This package is missing DEPENDENCIES.json.",'В пакете нет ведомости DEPENDENCIES.json.'),
    invalid_manifest:uiText("DEPENDENCIES.json is damaged or in an unknown format.",'Ведомость DEPENDENCIES.json повреждена или имеет неизвестный формат.'),
    unreadable:uiText("Verification did not finish. Try again.",'Проверка не завершена. Попробуйте ещё раз.'),
    mismatch:uiText("Differences · ",'Обнаружены расхождения · ')+(result?.mismatches||0),
    verified:uiText("Files match the build inventory",'Файлы совпадают с ведомостью сборки')
  }
  const reasons={missing:uiText("Missing",'Отсутствует'),unexpected:uiText("Extra file",'Лишний файл'),changed:uiText("Content changed",'Изменено содержимое'),
    type:uiText("File type or executable permissions changed",'Изменены тип или права запуска'),unreadable:uiText("Could not read",'Не удалось прочесть'),version:uiText("Different app version",'Другая версия приложения')}
  const rows=(result?.dependencies||[]).filter(row=>[row.name,row.path,row.version,row.license]
    .join(' ').toLowerCase().includes(query.toLowerCase().trim()))
  const available=(parts.data||[]).filter(item=>item.installed).length
  return h('section',{className:'rm-kit','aria-label':uiText("Package check",'Проверка комплекта')},
    h('div',{className:'rm-kit-lead'},
      h('div',null,h('h3',null,uiText("Package integrity",'Целостность комплекта')),
        h('p',null,uiText("Compare files in Contents/Resources with the bundled inventory. This check works offline and does not access projects.",'Сверка файлов в Contents/Resources с локальной ведомостью. Без сети и доступа к вашим проектам.'))),
      btn(pending?uiText("Checking…",'Сверяем…'):result?uiText("Check again",'Сверить ещё раз'):uiText("Check files",'Сверить файлы'),check,
        {className:'primary','data-kit':'check',disabled:pending})),
    h('div',{className:'rm-kit-feedback','aria-live':'polite','aria-busy':pending},
      result&&h('strong',{'data-kit':'result','data-status':result.status},
        explanations[result.status]||explanations.unreadable)),
    result?.manifest&&h('div',{className:'rm-kit-verdict'},
      h('p',null,uiText("Entries checked · ",'Сверено записей · ')+result.checked+uiText(" of ",' из ')+result.files+
        uiText("   /   links · ",'   /   ссылок · ')+result.links+'   /   '+bytes(result.bytes)),
      !!result.issues.length&&h('div',{className:'rm-kit-issues'},
        h('p',null,uiText("Reinstall from a trusted source if you did not make these changes.",'Установите заново из проверенного источника, если не меняли эти файлы.')),
        ...result.issues.map((item,i)=>h('div',{key:i,'data-kit':'issue'},
          h('span',null,reasons[item.reason]||uiText("Difference",'Расхождение')),h('code',null,item.path))),
        result.mismatches>result.issues.length&&h('p',null,uiText("Showing the first ",'Показаны первые ')+result.issues.length+uiText(" differences.",' расхождений.'))),
      h('details',{'data-kit':'catalog'},
        h('summary',null,uiText("Included components · ",'Состав по ведомости · ')+result.dependencies.length),
        h('label',null,uiText("Search by name, version, license or path",'Поиск по названию, версии, лицензии или пути'),
          h('input',{type:'search',value:query,'data-kit':'filter',onChange:e=>search(e.target.value)})),
        h('div',{className:'rm-kit-packages'},!rows.length&&h('p',null,uiText("No matches.",'Совпадений нет.')),
          ...rows.map(row=>h('details',{key:row.name,'data-kit':'dependency'},
            h('summary',null,h('strong',null,row.name),' · '+row.version+' · '+row.license),
            h('p',null,uiText("File · ",'Файл · '),h('code',null,row.path)),
            h('p',null,uiText("Version · ",'Версия · '),row.source),
            h('p',null,uiText("License · ",'Лицензия · '),h('code',null,row.notice)),
            h('p',null,uiText("File SHA-256 · ",'SHA-256 файла · '),h('code',null,row.sha256)))))),
      h('details',{'data-kit':'locks'},h('summary',null,uiText("Build checksums",'Контрольные суммы сборки')),
        h('p',null,uiText("Inventory SHA-256 · ",'SHA-256 ведомости · '),h('code',null,result.manifest_sha256)),
        ...Object.entries(result.locks).map(([name,value])=>h('p',{key:name},name,' · ',h('code',null,value)))),
      h('p',null,uiText("This checks app resources. Check the developer signature separately.",'Проверка охватывает ресурсы приложения. Подпись разработчика проверяется отдельно.')),
      btn(uiText("Save JSON report",'Сохранить отчёт JSON'),()=>download('rmx-kit-check.json',JSON.stringify(result,null,2)).catch(notify),
        {'data-kit':'save'})),
    h('h3',null,uiText("Components and features",'Компоненты и возможности')),
    parts.error?h(ReadError,{error:parts.error,retry:()=>refreshList(v=>v+1)}):
      parts.isPending?h('p',null,uiText("Reading versions…",'Читаем версии…')):
        h(Fragment,null,h('p',null,uiText("Available · ",'Доступно · ')+available+uiText(" of ",' из ')+(parts.data?.length||0)+uiText(". Based on files and metadata. No programs have been launched.",'. Сведения по файлам и метаданным, без запуска программ.')),
          h('div',{className:'rm-kit-list'},...(parts.data||[]).map(part=>
            h('details',{key:part.id,'data-component':part.id},
              h('summary',null,h('span',{className:part.installed?'ok':'off'},part.installed?'✓ ':'– '),part.name,
                !part.installed&&h('span',{className:'off'},uiText(" · Unavailable",' · Недоступно'))),
              !!part.capabilities.length&&h('p',null,part.capabilities.join(' · ')),
              part.paths?.length?h('ul',{className:'rm-kit-paths','aria-label':uiText("Files to check",'Проверяемые файлы')},
                ...part.paths.map(path=>h('li',{key:path},h('code',null,path)))):part.path&&h('code',null,part.path),
              h('p',null,part.install),
              ...((part.missing||[]).map(path=>h('p',{key:path},uiText("Check ",'Проверьте '),h('code',null,path)))))))))
}

function Utility({view}) {
  const instructions=readingGuide()
  const [checked,results]=useState({})
  const [revision,bump]=useState(0)
  const checking=useRef(null)
  const [active,activate]=useState(false)
  useEffect(()=>()=>{checking.current?.abort();checking.current=null},[view])
  const languages=useRead(view==='engines'?'/solver/runtimes?refresh=true':null,revision)
  async function probe(){
    if(checking.current){
      checking.current.abort()
      checking.current=null
      activate(false)
      results(old=>Object.fromEntries(Object.entries(old).filter(([,value])=>value!=='running')))
      return
    }
    const controller=new AbortController()
    checking.current=controller
    results({})
    activate(true)
    try{
      await checkExamples(runProgram,controller.signal,(key,value)=>results(old=>({...old,[key]:value})))
    }finally{
      if(checking.current===controller){
        checking.current=null
        bump(v=>v+1)
        activate(false)
      }
    }
  }
  const [text,edit]=useState('mov w0, #4\nadd w0, w0, #35\nret')
  const source=h('textarea',{spellCheck:false,rows:13,placeholder:uiText("Enter text",'Введите текст'),value:text,onChange:e=>edit(e.target.value)})
  let content
  if(view==='pad'){
    content=h(Fragment,null,h('h1',null,uiText("Reading instructions",'Как читать инструкции')),h('p',null,uiText("A quick reference for ARM64 and x86. Enter one instruction per line.",'Краткий справочник по ARM64 и x86. Введите по одной инструкции на строку.')),source,
      h('pre',null,text.split('\n').slice(0,500).map(line=>{
        const code=line.trim().split(/\s+/)[0].toLowerCase()
        return code?code+'   '+(Object.hasOwn(instructions,code)?instructions[code]:uiText("No reference entry",'Нет в справочнике')):''
      }).join('\n')))
  }else{
    content=h(Fragment,null,h('h1',null,uiText("Components",'Компоненты')),h('p',null,window.rmxDesktop?'ReverseMaxxing Studio 24 · Browser':'ReverseMaxxing Studio 24 · Apple Silicon'),
      h(ComponentDiagnostics),
      h('h3',null,uiText("Editor languages",'Языки редактора')),languages.error?h(ReadError,{error:languages.error,retry:languages.refetch}):
        h('div',null,...(languages.data?.runtimes||[]).map(r=>h('p',{key:r.language,
          'data-language':r.language,'data-mode':r.mode,'data-ready':String(r.ready)},h('strong',null,
          ({python:'Python',javascript:'JavaScript',c:'C',cpp:'C++',java:'Java',rust:'Rust',lua:'Lua'})[r.language]),
          ' · ',r.ready?r.version:r.reason,
          checked[r.language]&&h('span',{'data-result':checked[r.language],style:{color:
            ({ok:'var(--sea)',failed:'var(--error)'})[checked[r.language]]}},
            ({ok:uiText(" · Verified · 100",' · Проверено · 100'),failed:uiText(" · Sample failed",' · Ошибка примера'),running:uiText(" · Checking…",' · Проверяем…')})[checked[r.language]])))),
      btn(active?uiText("Stop checks",'Остановить проверку'):uiText("Check editor runtimes",'Проверить среды редактора'),probe,{'data-runtime':'check'}),
      h('p',null,uiText("Seven examples read 65 and must print 100. Java and Rust use a limited teaching syntax. This check leaves your open tabs alone.",'Семь примеров получают 65 и должны вывести 100. Java и Rust работают в учебном режиме с ограниченным синтаксисом. Открытые вкладки в проверке не участвуют.')),
      !window.rmxDesktop&&h('h3',null,uiText("External debugger",'Внешний отладчик')),!window.rmxDesktop&&btn(uiText("Open LLDB",'Открыть LLDB'),()=>set({view:'debug'})),
      !window.rmxDesktop&&h('p',null,uiText("To check Apple Command Line Tools, load the Mac demo in Debug session.",'Для проверки Apple Command Line Tools загрузите Mac demo в разделе Debug session.')),
      h('h3',null,uiText("Optional models",'Модели по выбору')),btn(uiText("Provider settings",'Настройки провайдера'),()=>show('provider')),
      h('p',null,uiText("Licenses in the app package",'Путь к лицензиям в пакете приложения')),h('code',null,'Contents/Resources/THIRD-PARTY.md'))
  }
  return h('section',{className:'paper'},content)
}

function pendingChanges() {
  const result=[]
  for(const file of unsavedEditor()){
    const fields=[file.source&&uiText("code",'код'),file.input&&uiText("input",'ввод'),file.settings&&uiText("settings",'параметры'),
      file.running&&uiText("program running",'программа работает'),file.saving&&uiText("saving",'идёт запись')].filter(Boolean)
    result.push(uiText("Editor · ",'Редактор · ')+file.name+' · '+fields.join(', ')+' · '+projectLabel(file.projectId,file.projectName))
  }
  const lessons=pendingPractice(api)
  if(lessons.temporary)result.push(uiText("Lessons in this window · save via Playground → Progress",'Уроки в памяти окна · сохраните через «Практика → Прогресс»'))
  if(lessons.projects)result.push(uiText("Lessons waiting for a project save · ",'Уроки · ожидают сохранения в проектах · ')+lessons.projects)
  const counts=[
    [uiText("Notes",'Заметки'),studio.unsavedNotes?.(api)||0],
    [uiText("Build reviews",'Разборы сборок'),pendingReviews()],
    [uiText("Deep Analysis",'Глубокий анализ'),pendingDeep()],
    [uiText("Draft questions",'Текстовые вопросы'),guide.unsavedQuestions()+functionDrafts.size],
    [uiText("Pipeline drafts",'Черновики конвейера'),unsavedPipelines().length],
    [uiText("Listings",'Листинги'),unsavedArithmetic().length]
  ]
  for(const [label,count] of counts)if(count)result.push(label+' · '+count)
  const settings=preferenceWrites.status()
  if(settings==='failed')result.push(uiText("Appearance could not be saved. Select Retry in settings.",'Внешний вид · не удалось сохранить. Нажмите «Повторить» в настройках.'))
  if(settings==='writing')result.push(uiText("Saving appearance…",'Внешний вид · идёт сохранение'))
  if(state.restoring)result.push(uiText("Import still in progress",'Импорт ещё не завершён'))
  if(state.reviewing)result.push(uiText('Saving notes…','Сохраняем заметки…'))
  return result
}

// The Mac host asks synchronously whether this request was handled.
// Only an explicit second action can discard an in-memory edit.
window.rmBeforeClose=()=>{
  const prior=document.querySelector('[data-close-guard=open]')
  if(prior){prior.querySelector('[data-close-action=stay]').focus();return true}
  const edits=pendingChanges()
  if(!edits.length)return false
  const focus=document.activeElement
  const box=document.createElement('dialog')
  box.className='sheet rm-guard'
  box.dataset.closeGuard='open'
  box.setAttribute('aria-labelledby','rm-close-title')
  box.setAttribute('aria-describedby','rm-close-details')
  const element=(tag,text,parent=box)=>{
    const el=document.createElement(tag)
    el.textContent=text
    parent.append(el)
    return el
  }
  element('h2',uiText("Unsaved changes",'Есть несохранённые изменения')).id='rm-close-title'
  element('p',uiText("This work will be lost if you quit. You can stay and save it first.",'После выхода эти данные станут недоступны. Можно остаться в приложении и сохранить их.')).id='rm-close-details'
  const list=element('ul','')
  list.tabIndex=0
  for(const change of edits)element('li',change,list)
  if(edits.some(t=>t.startsWith(uiText("Editor · ",'Редактор · '))))element('p',uiText("To keep code and input together, open Documents and editing, select Include input, then save the set.",'Чтобы сохранить код и ввод, откройте «Документы и правка», отметьте включение ввода и сохраните набор.'))
  const actions=element('div','')
  const stay=element('button',uiText("Stay",'Остаться'),actions)
  const discard=element('button',uiText("Quit without saving",'Выйти без сохранения'),actions)
  stay.className='primary'
  stay.dataset.closeAction='stay'
  discard.dataset.closeAction='discard'
  stay.autofocus=true
  stay.onclick=()=>box.close()
  discard.onclick=async()=>{
    discard.disabled=true
    try{await invoke('plugin:window|destroy')}
    catch{discard.disabled=false;element('p',uiText("Could not close this window. Your changes are still here.",'Не удалось закрыть окно. Изменения остались в приложении.'))}
  }
  box.onclose=()=>{
    box.remove()
    if(focus?.isConnected)focus.focus({preventScroll:true})
  }
  document.body.append(box)
  box.showModal()
  stay.focus()
  return true
}

if(window.rmxDesktop)window.addEventListener('beforeunload',e=>{
  if(!window.rmxDesktop.closing()&&pendingChanges().length){e.preventDefault();e.returnValue=''}
})
function Footer({item,notice,displaying,statusError,deep}){
  // The classic document may still be open, but it is not this workspace.
  if(deep){item=null;statusError=null}
  const policy=guide.usePrivacy()
  const status=policy.saving?uiText("Changing mode…",'Меняем режим…'):!policy.ready?policy.error?uiText("Mode unknown",'Режим неизвестен'):uiText("Checking privacy…",'Проверяем режим…'):
    policy.local_only?uiText("Local only",window.rmxDesktop?'Только локально':'Только на Mac'):uiText("Models allowed",'Модели разрешены')
  const extra=item?[item.name,bytes(item.size),ui.label(item.status)].join('  ·  '):'ReverseMaxxing Studio 24'
  return h('footer',{className:'statusbar'},
    btn(status,()=>show('provider'),{className:'rm-top-policy','data-policy':!policy.ready||policy.saving?'unknown':
      policy.local_only?'offline':'allowed',title:uiText("Privacy and model settings",'Приватность и настройки моделей')}),
    !displaying&&h(RetryPreferences),
    h('span',{role:'status','aria-live':'polite',className:'rm-notice'},notice&&btn(notice,
      ()=>set({notice:null}),{className:'notification',title:notice+uiText(" · Select to dismiss",' · Нажмите, чтобы скрыть')})),
    statusError?h('span',{className:'rm-pref-error',role:'alert',title:statusError.message},
      uiText('Status unavailable. Showing the last result. ','Статус недоступен. Показан прежний результат. '),
      btn(uiText('Check status','Проверить статус'),refresh)):
      h('span',{className:'rm-item-status',title:extra},extra),
    window.rmxDesktop&&btn(uiText('Quit Studio','Закрыть Studio'),()=>window.rmxDesktop.quit(),{'data-desktop':'quit'}))
}

function App(){
  const s=store()
  const [term,filter]=useState('')
  const projects=useRead('/projects?compact=true',s.revision)
  const recentDeep=useRead(s.view==='home'?'/deep/recent':null,s.revision)
  const selection=useRead(s.projectId&&'/projects/'+s.projectId+'?compact=true',s.revision+':'+s.libraryVersion)
  const document=useRead(s.binaryId&&'/binaries/'+s.binaryId,s.revision,true)
  indexProjects(projects.data)
  useEffect(()=>{
    if(!projects.data?.length)return
    // Never rebind a projectless tool behind an in-progress edit. The
    // initial library selection may arrive long after a tool was opened.
    if(!state.projectId&&!sessionViews.has(state.view)&&!state.modal)set({projectId:projects.data[0].id})
  },[projects.data])
  useEffect(()=>{filter('')},[s.projectId])
  const all=selection.data?.binaries||[]
  const files=all.filter(item=>[item.name,item.sha256,item.metadata?.format].join(' ').toLowerCase().includes(term.toLowerCase()))
  const pending=analysisPending(document.data?.status)
  const modal=s.palette?'search':s.modal
  const popups={search:Search,display:Display,create:NewProject,provider:Provider,manifest:Manifest,progress:ProgressTransfer,review:NoteExchange,findNotes:NoteBrowser,pair:PairIntake}
  let page
  switch(s.view){
    case 'home':page=h(ui.Home,{projects:projects.data,recentDeep:recentDeep.data?.active,project:selection.data,onCreate:create,onPair:()=>show('pair'),reading,returnToPixel:s.initial?.returnToPixel,
      error:projects.error,retry:refresh,restore:{isPending:s.restoring,mutate:restore}});break
    case 'pixel':page=h(PixelLab);break
    case 'projects':page=h(ui.Library,{projects,selection,files,total:all.length,query:term,filter:text=>{navigation++;filter(text)},onCreate:create,
      onImport:actions.import,review:()=>show('review'),findNotes:()=>show('findNotes'),restore:{isPending:s.restoring,mutate:restore},bytes,
      Status:({value})=>h('span',null,ui.label(value)),Loading:({children})=>h('div',{className:'rm-center'},children),Problem:ReadError});break
    case 'workspace':page=h(Workspace,{document});break
    case 'deep':page=h(Deep);break
    case 'extensions':page=h(Extensions,{key:s.projectId||'none',files:all,projectId:s.projectId,binaryId:s.binaryId,
      selection:s.initial?.comparison,initialPair:s.initial?.pair,openLibrary:()=>set({view:'projects'}),addFile:actions.import});break
    case 'copilot':page=h(guide.Copilot,null,h(FunctionChat,{key:s.binaryId+'-'+s.functionAddress}));break
    default:page=tools[s.view]?h(Tool,{view:s.view,key:[s.view,s.projectId,s.binaryId].join(':')}):h(Utility,{view:s.view,key:s.view})
  }
  return h('div',{className:'app-shell','data-view':s.view,'data-motion':canMove(),style:{'--code-size':prefs.codeSize+'px'}},
    h(ui.Navigation,{view:s.view,hasFile:!!s.binaryId,display:()=>show('display'),create,busy:pending}),
    h('header',{className:'titlebar'},
      sessionViews.has(s.view)?h(ProjectPicker,{projects:projects.data||[],current:s}):
        btn(selection.data?.name||ui.label('Library'),()=>set({view:'projects'}),{className:'project-switch'}),
      s.binaryId&&h('select',{'aria-label':uiText("File",'Файл'),value:s.binaryId,onChange:e=>selectBinary(e.target.value)},
        ...all.map(item=>h('option',{key:item.id,value:item.id},item.name))),
      h('div',{className:'shell-actions'},
        s.view==='playground'&&btn(uiText("Progress",'Прогресс'),()=>show('progress'),{'data-progress':'open',title:uiText("Export lessons or merge results",'Сохранить только уроки или объединить результаты')}),
        s.projectId&&btn(ui.label('Manifest'),()=>show('manifest'),{'data-manifest':'open',title:uiText("Summary and notes without file contents",'Описание и заметки без содержимого файлов')}),
        s.projectId&&btn(ui.label('Export'),()=>exportProject('portable').catch(notify),{className:'save-project',title:uiText("Includes project files and notes",'Содержит файлы проекта и заметки')}),
        btn(ui.label('Import'),actions.import),h(guide.Toggle))),
    h('main',null,page),
    h('input',{id:'import-file',hidden:true,type:'file',onChange:e=>{
      const file=e.target.files[0];e.target.value=''
      if(file)add(file,s.view==='home'?null:s.projectId).catch(notify)
    }}),h(guide.Intake),
    h(Footer,{item:document.data,notice:s.notice,displaying:s.modal==='display',statusError:document.statusError,deep:s.view==='deep'}),
    modal&&h(popups[modal]))
}
ui.intro()
createRoot(document.querySelector('#root')).render(h(App))
ui.ready()
