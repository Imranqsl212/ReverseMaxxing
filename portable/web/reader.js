import {t,language,useLanguage,languagePreference,bindMarkup} from './language.js'
import {MiB,limits,blank,cleanName,bytesIn,addressKey,asMap,parseDocument,decodeProject,encodePositionedProject,findInProject,
  encodeManifest,encodeLegacyManifest,trimField,missingFiles,attachFiles,restorePosition,
  writeProjectCopy,CopyError,notesReport,fitsField,reviewDocument,reviewLimit} from './project.js'
import {createCourses} from './course.js'
import {createHistory} from './history.js'
import {reviewDialog} from './review-dialog.js'
import {mountLearningLab} from './playground-lab.js'

const applyMarkup=bindMarkup(document)
try{useLanguage(await languagePreference())}catch{/* First run works without a writable profile. */}
applyMarkup()

const $=id=>document.getElementById(id)
const set=(id,value)=>{$(id).textContent=value}
const element=(tag,text)=>Object.assign(document.createElement(tag),{textContent:text})
const selected=(button,value)=>button.setAttribute('aria-pressed',String(!!value))
const show=(id,visible)=>{$(id).hidden=!visible}
const sizeText=n=>n>=MiB?(n/MiB).toFixed(1)+t(' MiB',' МиБ'):n>=1024?(n/1024).toFixed(1)+t(' KiB',' КиБ'):n+t(' B',' Б')
const description=()=>({
  code:t('The processor reads instructions here. One section can hold many functions.','Здесь лежат команды процессора. В одной секции может находиться много функций.'),
  data:t('The program keeps data here, such as labels on buttons or the starting values of variables.','Здесь программа хранит данные. Например, подписи кнопок или начальные значения переменных.'),
  memory:t('The program sets memory aside here. It can use more room in memory than it takes up in the file.','Здесь программа резервирует память. Размер в памяти может быть больше места, которое занимает секция на диске.'),
  info:t('This part describes the file. It can contain symbol names or instructions for the loader.','Это служебная часть файла. Она может содержать имена символов и подсказки для загрузчика.'),
  symbol:t('A symbol names a place in the program. It tells you where to look, but cannot tell you which functions call it.','Это метка в таблице символов файла. Она подсказывает, где искать связанную с ней часть программы. Сама метка не говорит, кто её вызывает.'),
  note:t('This note belongs to an address. Edit it here and export it with the project.','Заметка привязана к адресу. Её можно изменять и экспортировать вместе с проектом.')
})
let project=blank(),active=0,view='sections',current=null,offset=0,dirty=false,busy=false,loaded=false,viewedFile
const pageSize=120
// Dropping a redo branch must also release its file buffers and view state.
let pane='library',opened=false,views=new WeakMap(),pixel
let linked=null,writing=false,ended=false
let connection='ready'
const file=()=>project.binaries[active]
const fields=['sections','symbols','notes']
const headers={'X-RMX-Reader':'1'}
const edits=createHistory()
const evidence=reviewDialog({downloadText,readBytes})
const projectDirty=()=>dirty||edits.changed
const noteIndexes=new WeakMap()
const courses=createCourses({
  host:$('lessons'),caption:$('course-status'),remember:$('remember'),
  notify,edited:markEdited,personalChanged:()=>pane==='playground'?notify():invalidateDownload(),lock,update:controls,
})

const localeButtons=[...document.querySelectorAll('[data-locale]')]
function displayConnection(state=connection){
  if(ended)return
  connection=state
  $('service').dataset.state=state
  const label=state==='ready'?t('On this device','На этом устройстве'):
    state==='ended'?t('Session ended. Export before closing.','Сеанс завершён. Сохраните работу перед закрытием.'):
    t('No connection to Reader. You can still export.','Нет связи с Reader. Экспорт доступен.')
  // Avoid repeated announcements when the heartbeat detects no change.
  if($('connection').textContent!==label)set('connection',label)
  const action=state==='ended'?t('Clear this tab','Очистить вкладку'):t('End session','Завершить сеанс')
  if($('end-session').textContent!==action)set('end-session',action)
  if(state==='ended'){
    set('settings-help',t('Language changes now apply only to this tab.','Теперь язык меняется только в этой вкладке.'))
    show('settings-course',false)
    set('settings-state',t(
      'Another tab ended this session. Export your work before closing this tab. To open more files, relaunch Reader.',
      'Сеанс завершён в другой вкладке. Экспортируйте работу перед закрытием. Чтобы открыть другие файлы, запустите Reader заново.'))
  }
}
function displayLanguage(){
  set('language',language().toUpperCase())
  displayConnection()
  for(const button of localeButtons)selected(button,button.dataset.locale===language())
}
$('settings').onclick=()=>{
  set('settings-state','')
  displayConnection()
  $('settings-dialog').showModal()
  localeButtons.find(button=>button.dataset.locale===language())?.focus()
}
for(const button of localeButtons)button.onclick=async()=>{
  const value=button.dataset.locale
  if(value===language()||busy)return
  lock(true)
  for(const el of localeButtons)el.disabled=true
  try{
    rememberPosition()
    useLanguage(value)
    applyMarkup()
    displayLanguage()
    if($('saved').hidden)notify()
    if(opened)choose(active)
    else set('lessons-start',t('Start a lesson','Начать урок'))
    if(loaded)$('demo').contentWindow.RMXMap?.setLanguage?.(language())
    courses.translate()
    if(connection==='ended')return
    try{
      await languagePreference(value)
      set('settings-state',t('Language saved on this device.','Язык сохранён на этом устройстве.'))
    }catch{
      set('settings-state',t('This choice applies only to this window. Storage is unavailable.','Язык изменён для этого окна. Папка настроек недоступна.'))
    }
  }finally{
    for(const el of localeButtons)el.disabled=false
    lock(false)
    if($('settings-dialog').open)button.focus()
  }
}

function notify(message='',error=false){
  $('saved').onclick=null
  show('saved',false)
  set('notice-text',message)
  $('notice').className=error?'error':''
  show('notice',!!message)
}
function invalidateDownload(){
  if(!$('saved').hidden)notify()
}
function markEdited(){
  dirty=true
  editRecorded()
}
function editRecorded(){
  invalidateDownload()
  status()
}
function lock(next) {
  busy=next
  $('studio').inert=$('course-panel').inert=busy
  controls()
}
function inPersonal(){
  return pane==='playground' && courses.personalActive()
}
function status(){
  const missing=missingFiles(project),personal=inPersonal()
  const pending=personal?courses.personalDirty():projectDirty()
  $('undo').disabled=!edits.canUndo
  $('redo').disabled=!edits.canRedo
  $('history').disabled=!edits.canUndo&&!edits.canRedo
  $('save').dataset.unsaved=String(pending)
  $('save').setAttribute('aria-description',pending?t('Changes are waiting for confirmation','Есть неподтверждённые изменения'):'')
  set('status',pending?t('Changes in memory','Изменения в памяти'):personal?t('Personal course','Личный курс'):missing?t('Missing files · ','Ожидаем оригиналы · ')+missing:t('Files are never run','Файлы не запускаются'))
}
function controls(){
  for(const id of ['open','choose','add','close','close-empty','drop','try','predict','map','file','playground','library','lessons-start','manifest','legacy','legacy-empty','saved','course-scope','settings'])$(id).disabled=busy
  const missing=missingFiles(project),tooLarge=bytesIn(project)>limits.project
  const canLink=typeof window.showSaveFilePicker==='function'&&!!file()&&!missing&&!tooLarge
  show('save-as',canLink)
  show('save-as-help',canLink)
  show('copy-info',!!linked)
  set('copy-name',linked?.handle.name||'')
  $('add').disabled=busy||bytesIn(project)>=limits.project||(!missing&&project.binaries.length>=limits.count)
  set('add',missing?t('Attach originals','Добавить оригиналы'):t('+ Add file','+ Добавить файл'))
  $('save').disabled=busy||(!inPersonal()&&(!opened||tooLarge))
  set('save',inPersonal()?t('Export lessons','Экспорт уроков'):missing?t('Export notes','Экспорт заметок'):t('Export project','Экспорт проекта'))
  $('save').title=inPersonal()?t('Save a lessons-only project as JSON','Сохранить учебный проект в JSON'):missing?t('Save notes as a manifest without original files','Сохранить манифест с заметками без оригиналов'):
    tooLarge?t('To export, keep the total file size under 64 MiB','Для экспорта нужны файлы суммарным размером до 64 МиБ'):t('Save the project with original files, notes and lesson progress','Сохранить проект, исходные данные, заметки и прогресс')
  if(linked&&!inPersonal()){
    set('save',t('Save copy','Сохранить копию'))
    $('save').title=t('Update the linked copy · ','Обновить связанную копию · ')+linked.handle.name
  }
  show('manifest',!missing)
  show('legacy',!!project.legacy)
  show('legacy-empty',!!project.legacy&&!file())
  show('course-scope',opened && !missing && !tooLarge)
  show('course-share',pane==='playground'&&!inPersonal())
  set('course-scope',inPersonal()?t('Project lessons','К урокам проекта'):t('Personal course','Личный курс'))
  status()
}
function switchPane(next) {
  if (pane==='playground'&&next!=='playground') courses.flush()
  pane=next
  document.body.classList.toggle('reading-map',pane==='map')
  show('demo',pane==='map')
  show('workspace',pane==='library')
  show('course-panel',pane==='playground')
  for(const id of ['map','library','playground'])selected($(id),id===pane)
  notify()
  controls()
}
function library(){
  if (!busy) switchPane('library')
}
async function openLessons(personal=false) {
  if (busy) return
  lock(true)
  try {
    const standalone=!opened||bytesIn(project)>limits.project||!!missingFiles(project)
    if(courses.personalActive()!==(standalone||personal))await courses.beforeReplace()
    await courses.show(standalone||personal?null:project)
    switchPane('playground')
    if(standalone&&opened)notify(t('This is your personal course. Project lessons require all original files, up to 64 MiB in total.','Открыт личный курс. Для уроков внутри проекта нужны все оригиналы до 64 МиБ суммарно.'))
  } catch(error) {
    notify(error.message,true)
  } finally {lock(false)}
}
function allowProjectChange(replacing=false){
  const drafts=courses.projectDrafts()
  if(!projectDirty()&&!drafts)return true
  const question=replacing?t('Replace the open project?','Заменить открытый проект?'):t('Close the project?','Закрыть проект?')
  const notice=projectDirty()?t(' Unsaved changes will be lost.',' Неэкспортированные изменения будут потеряны.'):''
  const examples=drafts?t(' This will discard edited Java and Rust examples in the project. Exports do not include them.',' Изменённые примеры Java и Rust этого проекта исчезнут. Экспорт их не включает.'):''
  return confirm(question+notice+examples)
}
function clearRecord(){
  linked=null
  edits.clear()
  resetFind()
  resetReport()
  resetReview()
  $('history-list').replaceChildren()
  loaded=false
  current=viewedFile=null
  $('demo').removeAttribute('src')
  for(const id of ['comment','title','search','note-name','note-address','note-text'])$(id).value=''
  for(const id of ['files','segments','results','filename','facts','digest','selector','current','explain'])$(id).replaceChildren()
  $('bookmark').checked=$('marked').checked=$('note-mark').checked=false
  set('project-info','')
  set('course-status','')
}
function closeProject(){
  if(!allowProjectChange())return
  switchPane('library')
  if(!courses.personalActive())courses.dispose()
  courses.forgetProjectDrafts()
  project=blank()
  views=new WeakMap()
  opened=false
  active=0
  dirty=false
  clearRecord()
  set('status',t('Files are never run','Файлы не запускаются'))
  show('studio',false)
  show('welcome',true)
  show('project-info',false)
  show('close-empty',false)
  set('lessons-start',t('Start a lesson','Начать урок'))
  controls()
  $('choose').focus()
}
function revealMapAddress(source,address){
  // Never treat an imported map or a previous project's graph as a source
  // of addresses for the open file. The original spelling stays in notes.
  if(busy||pane!=='map'||file()!==source||viewedFile!==source||!/^0x[0-9a-f]{1,16}$/i.test(address))throw Error()
  const key=addressKey(address)
  const note=noteAt(key)
  const symbol=source.report.symbols.find(row=>addressKey(row.address)===key)
  if(!note?.name&&!symbol)throw Error()
  switchPane('library')
  if(note?.name)switchView('notes',note)
  else switchView('symbols',symbol)
  $('results').querySelector('.chosen')?.focus()
}
async function openMap(graph,source=null,focus=null){
  notify()
  if(!loaded){
    const ready=new Promise((resolve,reject)=>{
      const timeout=setTimeout(()=>reject(new Error(t('The map could not load.','Не удалось загрузить интерфейс карты.'))),15000)
      $('demo').onload=()=>{clearTimeout(timeout);resolve()}
    })
    $('demo').src='demo.html#'+language()
    try{await ready}finally{$('demo').onload=null}
    loaded=true
    $('demo').contentWindow.addEventListener('keydown',event=>{
      if(busy||pane!=='map'||event.isComposing||event.defaultPrevented||!event.altKey||event.metaKey||event.ctrlKey)return
      if(event.composedPath().some(el=>el.matches?.('dialog[open]')))return
      const id=({Digit1:'library',Digit2:'playground'})[event.code]
      if(!id)return
      event.preventDefault()
      $(id).focus()
      $(id).click()
    },{capture:true})
  }
  if(graph!==undefined){
    const feature=$('demo').contentWindow.RMXMap
    if(typeof feature?.open!=='function')throw new Error(t('Map import is unavailable in this build.','Импорт карты недоступен в этой сборке.'))
    const navigation=source?{focus,reader:address=>revealMapAddress(source,address)}:undefined
    try{await feature.open(graph,navigation)}catch{throw new Error(t('Check the addresses, names and connections in this rmx-map-v1 file.','Проверьте адреса, имена и связи в карте rmx-map-v1.'))}
    viewedFile=source
  }
  switchPane('map')
}
async function mapForFile(){
  if(busy)return
  busy=true
  controls()
  try {
    const focus=current?.address?addressKey(current.address):null
    if(!file()||pane==='map'){await openMap();return}
    const map=asMap(file())
    if(!map.nodes.length){
      await openMap(null)
      notify(t('No symbol names found. Open a JSON map or explore the sample.','Именованных символов нет. Откройте карту JSON или изучите учебный пример.'))
      return
    }
    await openMap(map,file(),focus)
    notify(t('These names come from the file and your notes. To see calls, open a JSON map.','Показаны имена из файла и заметок. Для связей вызовов откройте карту JSON.'))
  }catch(e){switchPane('library');notify(e.message,true)}
  finally{busy=false;controls()}
}
let reading=null
function beginReading(){
  reading=new AbortController()
  show('stop-reading',true)
  show('dismiss',false)
  notify(t('Opening locally…','Открываем на этом устройстве…'))
  return reading.signal
}
function endReading(){
  reading=null
  show('stop-reading',false)
  show('dismiss',true)
}
function wasStopped(signal){
  if(!signal.aborted)return false
  notify(t('Reading stopped. The open project is unchanged.','Чтение остановлено. Открытый проект не изменился.'))
  return true
}
$('stop-reading').onclick=()=>reading?.abort()
function readBytes(file,signal){
  signal.throwIfAborted()
  return new Promise((resolve,reject)=>{
    const reader=new FileReader()
    const cancel=()=>reader.abort()
    signal.addEventListener('abort',cancel,{once:true})
    reader.onloadend=()=>{
      signal.removeEventListener('abort',cancel)
      if(signal.aborted)reject(signal.reason)
      else if(reader.error)reject(Error(t('Cannot open this file. Check access and try again.','Не удалось открыть файл. Проверьте доступ и повторите попытку.')))
      else resolve(reader.result)
    }
    reader.readAsArrayBuffer(file)
  })
}
async function inspect(bytes,signal){
  if(connection==='ended')throw Error(t('This session ended. Export your changes before restarting Reader.','Сеанс завершён. Перед перезапуском Reader экспортируйте изменения.'))
  let response
  try{response=await fetch('read',{method:'POST',headers,body:bytes,signal})}
  catch(error){
    if(signal.aborted)throw error
    throw Error(t('No connection to Reader. Export your changes before restarting.','Нет связи с Reader. Перед перезапуском экспортируйте изменения.'))
  }
  if(!response.ok){
    if(response.status===413)throw Error(t('Choose a non-empty file up to 128 MiB.','Выберите непустой файл до 128 МиБ.'))
    if(response.status===429)throw Error(t('Another file is being read. Try again shortly.','Подождите завершения чтения другого файла.'))
    if(response.status===422)throw Error(t('Choose a PE, ELF or single-architecture Mach-O file.','Выберите PE, ELF или Mach-O одной архитектуры.'))
    throw Error(t('The local reader has stopped. Export your changes before reopening it.','Локальный сеанс завершён. Перед перезапуском экспортируйте изменения.'))
  }
  return response.json()
}
async function load(files){
  if(!files.length||busy||document.querySelector('dialog[open]'))return
  lock(true)
  rememberPosition()
  let resumeCourse=false
  const signal=beginReading()
  try{
    await courses.beforeReplace()
    signal.throwIfAborted()
    const docs=files.filter(f=>f.name.toLowerCase().endsWith('.json'))
    let next,first=0
    if(docs.length){
      if(files.length!==1||docs[0].size>limits.json)throw new Error(t('Open one project or JSON map at a time. The file limit is 108 MiB.','Открывайте проекты и карты JSON по одному. Лимит файла 108 МиБ.'))
      const bytes=await readBytes(docs[0],signal)
      const doc=parseDocument(bytes)
      if(doc?.format==='rmx-evidence-v1'){
        signal.throwIfAborted()
        evidence.open(bytes)
        notify()
        return
      }
      if(doc?.format==='rmx-map-v1'){
        if(docs[0].size>16*MiB)throw new Error(t('A JSON map can be up to 16 MiB.','Лимит карты JSON составляет 16 МиБ.'))
        endReading()
        await openMap(doc)
        return
      }
      let count=0
      next=await decodeProject(doc,bytes=>{
        notify(t('Checking project files · ','Сверяем файлы проекта · ')+(++count)+' / '+doc.binaries.length)
        return inspect(bytes,signal)
      })
      signal.throwIfAborted()
      if(!allowProjectChange(true)){notify();return}
      const saved=restorePosition(next)
      views=new WeakMap(saved.views)
      first=saved.active
      resumeCourse=saved.pane==='playground' || (!next.binaries.length&&!!next.layout.rmxPlaygroundV1)
    }else{
      const attaching=missingFiles(project)>0
      if(files.length>(attaching?missingFiles(project):limits.count-project.binaries.length))throw new Error(
        attaching?t('Only add missing original files from the manifest.','Добавляйте только отсутствующие оригиналы из манифеста.'):t('A project can hold up to 100 files.','В проекте может быть до 100 файлов.'))
      const size=files.reduce((n,f)=>n+f.size,bytesIn(project))
      if(files.some(f=>f.size===0||f.size>limits.file)||size>limits.file)throw new Error(t('Choose non-empty files up to 128 MiB in total.','Выберите непустые файлы общим размером до 128 МиБ.'))
      // An imported course is already a project even before its first file.
      // Switching it to read-only would hide both the course and its export.
      if(size>limits.project&&(opened||files.length>1))throw new Error(t(
        'Projects can hold up to 64 MiB of files. To view a larger file on its own, save and close the project first.',
        'Общий размер файлов проекта ограничен 64 МиБ. Чтобы просмотреть большой файл отдельно, сначала сохраните и закройте проект.'))
      const additions=[]
      first=project.binaries.length
      for(const item of files){
        const name=cleanName(item.name,255)||'Untitled'
        notify(t('Reading ','Читаем ')+(additions.length+1)+' / '+files.length+' · '+name)
        const bytes=await readBytes(item,signal)
        const report=await inspect(bytes,signal)
        signal.throwIfAborted()
        additions.push({name,bytes,report,annotations:[]})
      }
      if(attaching){
        next=attachFiles(project,additions)
        first=next.binaries.findIndex((item,i)=>item!==project.binaries[i])
        next.binaries.forEach((item,i)=>{
          const prior=project.binaries[i]
          if(item!==prior && views.has(prior))views.set(item,views.get(prior))
        })
        dirty=true
      } else {
        next={...project,binaries:[...project.binaries,...additions]}
        if(!opened)next.name=cleanName(additions[0].name)
        else if(first)edits.recordFiles(project,active,additions)
        else dirty=true // The first file in an existing lessons-only project.
      }
    }
    switchPane('library')
    courses.dispose()
    // Clear only after the replacement has opened successfully. Attaching
    // another file to this project must leave its lesson drafts intact.
    if(docs.length){
      courses.forgetProjectDrafts()
      clearRecord()
      dirty=false
    }
    opened=true
    project=next
    viewedFile=null
    $('title').value=project.name
    $('title').disabled=bytesIn(project)>limits.project
    choose(first)
    if(file())$('filename').focus({preventScroll:true})
    if(bytesIn(project)>limits.project)notify(t('This file exceeds 64 MiB. You can view its structure. Editing and project export are unavailable.','Файл больше 64 МиБ. Доступен только просмотр, экспорт проекта отключён.'))
    if(missingFiles(project))notify(project.legacy?t('The 1.5 manifest is open. Choose “1.5 manifest” to keep original metadata and layout with your updated notes.','Открыт манифест 1.5. Кнопка «Манифест 1.5» сохраняет исходные метаданные и раскладку с изменёнными заметками.'):
      t('This manifest contains names and notes without files. Reader checks the size and SHA-256 of each original.','Манифест содержит заметки и имена без содержимого. Оригиналы сверяются по размеру и SHA-256.'))
  }catch(error){
    if(!wasStopped(signal))notify(error instanceof SyntaxError?t('Open a valid project or map JSON file.','Откройте корректный JSON проекта или карты.'):error.message,true)
  }finally{endReading();lock(false)}
  if(resumeCourse)await openLessons()
}

function chart(){
  const parts=file().report.sections
  const target=$('segments')
  target.replaceChildren()
  const total=parts.reduce((sum,s)=>sum+s.size,0)
  target.hidden=!total
  if(!total)return
  const svg=tag=>document.createElementNS('http://www.w3.org/2000/svg',tag)
  const row=svg('svg')
  row.setAttribute('viewBox','0 0 1000 44')
  row.setAttribute('preserveAspectRatio','none')
  let x=0
  for(const part of parts){
    const width=1000*part.size/total
    if(width>=0.1){
      const rect=svg('rect'),caption=svg('title')
      caption.textContent=part.name+' · '+sizeText(part.size)+' · '+part.address
      for(const [key,value] of Object.entries({x,width,height:44,'data-kind':part.kind,
        role:'button','aria-label':caption.textContent,tabindex:row.children.length?-1:0}))rect.setAttribute(key,value)
      rect.append(caption)
      rect.onclick=()=>{
        switchView('sections',part)
        $('results').querySelector('.chosen')?.focus()
      }
      rect.onkeydown=event=>{
        if(event.key==='Enter'||event.key===' '){event.preventDefault();rect.onclick();return}
        const dest=({ArrowRight:rect.nextElementSibling,ArrowLeft:rect.previousElementSibling,
          Home:row.firstElementChild,End:row.lastElementChild})[event.key]
        if(!dest)return
        event.preventDefault()
        dest.focus()
      }
      rect.onfocus=()=>{
        row.querySelector('rect[tabindex="0"]')?.setAttribute('tabindex','-1')
        rect.setAttribute('tabindex','0')
      }
      row.append(rect)
    }
    x+=width
  }
  target.append(row)
}
function rememberPosition(){
  if(!file())return
  const row=entries().findIndex(part=>part===current || (view==='notes'&&part.address===current?.address))
  views.set(file(),{
    tab:view,row:Math.max(0,row),address:current?.address||null,
    query:$('search').value,marked:$('marked').checked,offset,scroll:document.querySelector('.detail').scrollTop,
  })
}
function choose(index,fromFiles=false){
  if(fromFiles)rememberPosition()
  active=index
  show('studio',!!file())
  show('welcome',!file())
  show('project-info',opened&&!file())
  show('close-empty',opened&&!file())
  if(!file()){
    set('project-info',t('Project “','Открыт проект «')+project.name+t('” is open. Continue the lessons or add your first file.','». Можно продолжить уроки или добавить первый файл.'))
    set('lessons-start',t('Project lessons','К урокам проекта'))
    return
  }
  const list=$('files')
  list.replaceChildren()
  project.binaries.forEach((item,i)=>{
    if(!item.bytes)item.report.format=t('Manifest','Манифест')
    const button=element('button','')
    button.append(element('b',item.name),element('small',item.report.format+'  ·  '+sizeText(item.report.size)))
    button.onclick=()=>choose(i,true)
    button.onkeydown=event=>{
      if(!['ArrowUp','ArrowDown'].includes(event.key))return
      event.preventDefault()
      const target=i+(event.key==='ArrowUp'?-1:1)
      if(project.binaries[target])choose(target,true)
    }
    selected(button,i===index)
    list.append(button)
  })
  const {name,report:r}=file()
  const absent=!file().bytes
  const saved=views.get(file())
  set('filename',name)
  set('digest',r.sha256)
  set('facts',[r.format,r.machine,sizeText(r.size),t('Sections ','Секции ')+r.sections.length,t('Symbols ','Символы ')+r.symbols.length,r.limited?t('Showing a limited list','Показана часть записей'):''].filter(Boolean).join('  ·  '))
  for(const id of ['sections','symbols'])$(id).disabled=absent
  set('note-help',missingFiles(project)?t('This manifest contains names, sizes, checksums and notes. Attach all originals to export the full project.','Манифест содержит имена, размеры, контрольные суммы и заметки. Прикрепите все оригиналы для экспорта проекта.'):
    bytesIn(project)>limits.project?t('Read-only view. To export a project, choose a file up to 64 MiB.','Просмотр без изменений. Для переноса нужен файл до 64 МиБ.'):
    t('Projects include original files, notes and lessons. Manifests include only names, sizes, checksums and notes.','Экспорт проекта включает программы, заметки и уроки. Манифест содержит только имена, размеры, контрольные суммы и заметки.'))
  chart()
  switchView(absent?'notes':saved?.tab||'sections',null,saved)
  if(fromFiles)list.children[index].focus()
  const panel=document.querySelector('.detail')
  panel.scrollTop=saved?.scroll||0
  if(saved && !saved.query && !saved.scroll){
    $('results').querySelector('.chosen')?.scrollIntoView({block:'nearest'})
  }
}
function entries(){
  return view==='notes'?file().annotations:file().report[view]
}
let finding
function resetFind(){
  finding?.abort()
  finding=null
  $('find-query').value=''
  $('find-scope').value='all'
  $('find-list').replaceChildren()
  set('find-count','')
}
async function findRows(){
  finding?.abort()
  finding=new AbortController()
  const {signal}=finding,list=$('find-list')
  const query=$('find-query').value,scope=$('find-scope').value
  list.replaceChildren()
  list.setAttribute('aria-busy','true')
  set('find-count',t('Searching…','Поиск…'))
  const result=await findInProject(project,query,scope,signal)
  if(signal.aborted||!result)return
  const {rows,more}=result
  const labels={files:t('File','Файл'),symbols:t('Symbol','Символ'),sections:t('Section','Секция'),
    notes:t('Note','Заметка')}
  set('find-count',more?t('First 80 matches. Narrow your search for more specific results.','Первые 80 совпадений. Уточните запрос для более точного поиска.'):
    !rows.length?t('No matches in this project.','Совпадений в проекте нет.'):
    !query&&scope==='all'?t('Select a file or type to search all records.','Выберите файл или введите текст для поиска во всех записях.'):
    t('Matches · ','Совпадений · ')+rows.length)
  for(const [position,match] of rows.entries()){
    const {index,tab,row,address}=match,item=project.binaries[index]
    const part=tab==='files'?item:tab==='notes'?item.annotations[row]:item.report[tab][row]
    const title=part.name || trimField(part.comment||'',90) || t('Bookmark','Закладка')
    const button=element('button','')
    button.dataset.index=String(index)
    button.dataset.tab=tab
    button.tabIndex=position===0?0:-1
    const detail=tab==='files'?sizeText(item.report.size):item.name+' · '+address
    button.append(element('b',(part.bookmark?'★ ':'')+title),element('span',labels[tab]),element('small',detail))
    if(tab==='notes'&&part.name&&part.comment)button.append(element('small',trimField(part.comment,100)))
    button.onclick=()=>{
      $('find-dialog').close()
      choose(index,true)
      if(tab!=='files'){
        switchView(tab,null,{row,address})
        $('results').querySelector('.chosen')?.focus()
      }
    }
    button.onkeydown=event=>{
      const next=({ArrowDown:position+1,ArrowUp:position-1,Home:0,End:rows.length-1})[event.key]
      if(!Number.isInteger(next))return
      event.preventDefault()
      if(next<0)$('find-query').focus()
      else list.children[next]?.focus()
    }
    list.append(button)
  }
  list.setAttribute('aria-busy','false')
}
$('find-all').onclick=()=>{
  if(!file()||busy)return
  resetFind()
  $('find-dialog').showModal()
  $('find-query').focus()
  void findRows()
}
$('find-dialog').onclose=()=>{if(!$('find-dialog').open)resetFind()}
$('find-query').oninput=$('find-scope').onchange=findRows
$('find-query').onkeydown=event=>{
  if(event.isComposing||!['Enter','ArrowDown'].includes(event.key))return
  event.preventDefault()
  const first=$('find-list').firstElementChild
  if(event.key==='Enter')first?.click()
  else first?.focus()
}
function switchView(name,pick,saved){
  view=name
  fields.forEach(id=>selected($(id),id===view))
  $('search').value=saved?.query||''
  $('marked').checked=!!saved?.marked && name==='notes'
  show('marked-label',name==='notes')
  const rows=entries(), previous=rows[saved?.row]
  const item=pick||(saved?.address && (previous?.address===saved.address?previous:rows.find(r=>r.address===saved.address)))||rows[0]
  const index=rows.indexOf(item)
  offset=saved?.offset ?? Math.floor(Math.max(0,index)/pageSize)*pageSize
  select(item)
}
function indexFor(annotations){
  if(!noteIndexes.has(annotations)){
    const index=new Map()
    for(const row of annotations)index.set(addressKey(row.address),row)
    noteIndexes.set(annotations,index)
  }
  return noteIndexes.get(annotations)
}
function noteAt(address){return file()&&indexFor(file().annotations).get(addressKey(address))}
function nameOf(part,note) {
  if(view==='notes')return part.name||trimField(part.comment,60)||(part.bookmark?t('Bookmark','Закладка'):part.address)
  return note?.name&&note.name!==part.name?note.name+' · '+part.name:part.name
}
function setCurrent(part,prev){
  set('current',prev?.name || (view==='notes'?(prev?nameOf(prev,prev):''):part?.name||''))
  set('rename',prev?.name?t('Rename','Изменить имя'):t('Add a name','Дать имя'))
  show('remove-note',!!prev&&bytesIn(project)<=limits.project)
  $('report').disabled=!file()?.annotations.length
}
function select(part,render=true) {
  current=part
  const prev=part?noteAt(part.address):null
  set('selector',part?.address||t('No address selected','Нет выбранного адреса'))
  setCurrent(part,prev)
  set('explain',part?description()[view==='notes'?'note':part.kind]:'')
  $('comment').value=prev?.comment||''
  $('bookmark').checked=!!prev?.bookmark
  const readOnly=bytesIn(project)>limits.project
  $('new-note').disabled=$('review').disabled=readOnly
  for(const id of ['comment','bookmark','rename'])$(id).disabled=!part||readOnly
  if(render)renderResults()
}
function storeNote(address,changes,action=Object.keys(changes)[0]){
  const old=noteAt(address)
  const updated={address,name:null,comment:'',bookmark:false,...old,...changes}
  const {annotations,report}=file()
  if(!old&&annotations.length>=10000)return false
  const after=updated.comment||updated.bookmark||updated.name?updated:null
  const slot=old?annotations.indexOf(old):annotations.length
  if(!edits.record({kind:action,index:active,fileName:file().name,sha256:report.sha256,address:updated.address,slot,before:old||null,after}))return true
  const index=indexFor(annotations)
  if(!after){
    annotations.splice(slot,1)
    index.delete(addressKey(address))
  }else if(old)Object.assign(old,updated)
  else {
    annotations.push(updated)
    index.set(addressKey(address),updated)
  }
  if('name' in changes)viewedFile=null
  editRecorded()
  return true
}
function actionText(entry){
  if(entry.kind==='files')return t('Added files · ','Добавлено файлов · ')+entry.names.length
  if(entry.kind==='review')return t('Shared notes · ','Полученные заметки · ')+entry.changes.length
  return ({
    title:t('Project name','Название проекта'),comment:t('Note text','Текст заметки'),
    name:t('Address name','Имя по адресу'),add:t('New note','Новая заметка'),
    remove:t('Removed note','Удаление заметки'),bookmark:t('Bookmark','Закладка'),
  })[entry.kind]
}
function moveHistory(target){
  if(busy||!file())return
  try{
    rememberPosition()
    const entry=edits.move(project,target)
    if(!entry)return
    if($('history-dialog').open)$('history-dialog').close()
    $('title').value=project.name
    viewedFile=null
    if(entry.kind==='title'||entry.kind==='files'){
      // A multi-step jump ending on a rename may also change the file list.
      choose(entry.selection??active)
      if(entry.kind==='title')$('title').focus()
      else $('files').children[active].focus()
    }else{
      if(active!==entry.index||entry.selection!==undefined)choose(entry.index)
      const match=noteAt(entry.address)
      if(match) switchView('notes',null,{address:match.address})
      else {
        const symbol=file().report.symbols.find(row=>addressKey(row.address)===addressKey(entry.address))
        const part=symbol||file().report.sections.find(row=>addressKey(row.address)===addressKey(entry.address))
        switchView(symbol?'symbols':part?'sections':'notes',part)
      }
      const row=$('results').querySelector('.chosen')||$('new-note')
      row.focus()
    }
    if(entry.selection!==undefined)controls()
    else editRecorded()
    notify(t('Restored step ','Восстановлен шаг ')+target+' · '+actionText(entry))
  }catch(error){notify(error.message,true)}
}
function openHistory(){
  const rows=edits.entries(),list=$('history-list')
  if(!rows.length)return
  list.replaceChildren()
  for(let position=rows.length;position>=0;position--){
    const entry=rows[position-1]
    const now=edits.position===position
    const button=element('button','')
    button.dataset.position=String(position)
    if(now)button.setAttribute('aria-current','step')
    const title=entry?actionText(entry):edits.truncated?t('Oldest available step','Первый доступный шаг'):t('Before editing','До изменений')
    button.append(element('b',position+' · '+title),element('span',now?t('Current','Сейчас'):t('Restore','Вернуть')))
    if(entry){
      // Redo entries can refer to files that are not currently in the project.
      const details=entry.kind==='title'?entry.after:entry.kind==='files'?entry.names.join(', '):entry.fileName+' · '+entry.address
      button.append(element('small',details))
    }
    button.onclick=()=>now?$('history-dialog').close():moveHistory(position)
    list.append(button)
  }
  $('history-dialog').showModal()
  list.querySelector('[aria-current=step]').focus()
}
$('history').onclick=openHistory
$('history-dialog').onclose=()=>$('history-list').replaceChildren()
let review
function resetReview(){
  review=null
  $('review-list').replaceChildren()
  $('review-scope').value='all'
  for(const id of ['review-status','review-page','review-summary','review-file-names'])set(id,'')
}
function selectionStatus(){
  const {marked,plan}=review
  const replacements=Array.from(marked).filter(i=>plan.changes[i].before).length
  const over=marked.size>reviewLimit||file().annotations.length+marked.size-replacements>10000
  $('review-status').dataset.warn=String(over||replacements>0)
  set('review-status',over?
    t('Select up to 50 changes at a time. A file can hold 10,000 notes.',
      'За один раз можно применить до 50 изменений. В файле помещается 10 000 заметок.'):
    t('Selected · ','Выбрано · ')+marked.size+t('    Replacements · ','    Замен · ')+replacements)
  $('review-apply').disabled=!marked.size||over
  $('review-clear').disabled=!marked.size
}
function comparison(label,note){
  const part=document.createElement('div')
  part.append(element('strong',label))
  if(!note){part.append(element('bdi',t('No note','Заметки нет')));return part}
  part.append(element('bdi',(note.name||t('Unnamed','Без имени'))+
    (note.bookmark?t(' · Bookmark',' · Закладка'):'')))
  part.append(element('bdi',note.comment||t('No text','Нет текста')))
  return part
}
function reviewPage(){
  const {plan,marked,page,visible}=review
  const list=$('review-list')
  const start=page*12
  const shown=visible.slice(start,start+12)
  list.replaceChildren()
  list.scrollTop=0
  $('review-new').disabled=!shown.some(i=>!plan.changes[i].before)
  $('review-prev').disabled=!page
  $('review-next').disabled=start+shown.length>=visible.length
  show('review-pages',visible.length>12)
  set('review-page',(page+1)+' / '+Math.ceil(visible.length/12))
  set('review-summary',t('Changes · ','Изменений · ')+visible.length+
    t('    Identical or empty notes skipped · ','    Пропущено совпадающих и пустых · ')+plan.skipped)
  for(const index of shown){
    const {before,after}=plan.changes[index]
    const section=document.createElement('section')
    section.className='review-item'
    const label=document.createElement('label')
    const check=document.createElement('input')
    check.type='checkbox'
    check.checked=marked.has(index)
    check.dataset.reviewAddress=after.address
    check.onchange=()=>{
      if(check.checked)marked.add(index)
      else marked.delete(index)
      selectionStatus()
    }
    const mode=element('span',before?t('Replace','Замена'):t('New note','Новая заметка'))
    mode.dataset.replace=String(!!before)
    label.append(check,element('code',after.address),mode)
    const pair=document.createElement('div')
    pair.className='review-comparison'
    pair.id='comparison-'+index
    check.setAttribute('aria-describedby',pair.id)
    pair.append(comparison(t('Current','Сейчас'),before),comparison(t('Incoming','Из документа'),after))
    section.append(label,pair)
    list.append(section)
  }
  selectionStatus()
}
function reviewFilter(){
  const filter=$('review-scope').value
  review.page=0
  review.visible=[]
  review.plan.changes.forEach((row,i)=>{
    if(filter==='all'||filter===(row.before?'replace':'new'))review.visible.push(i)
  })
  reviewPage()
}
$('review').onclick=()=>$('review-file').click()
$('review-file').onchange=async()=>{
  const incoming=$('review-file').files[0]
  $('review-file').value=''
  if(!incoming||busy||!file()||$('review').disabled)return
  lock(true)
  const signal=beginReading()
  try{
    if(incoming.size>limits.json)throw Error(t('Document exceeds 108 MiB.','Документ превышает 108 МиБ.'))
    const plan=await reviewDocument(file(),parseDocument(await readBytes(incoming,signal)),signal)
    if(!plan.changes.length){
      notify(t('There are no new or changed notes for this file.','В документе нет новых или изменённых заметок для этого файла.'))
      return
    }
    resetReview()
    review={plan,marked:new Set()}
    set('review-file-names',plan.source===plan.destination?plan.destination:plan.source+' → '+plan.destination)
    reviewFilter()
  }catch(error){
    resetReview()
    if(!wasStopped(signal))notify(error instanceof SyntaxError?t('Choose a valid project or manifest JSON.','Выберите корректный JSON проекта или манифеста.'):error.message,true)
    return
  }finally{endReading();lock(false)}
  notify()
  $('review').focus()
  $('review-dialog').showModal()
  $('review-scope').focus()
}
$('review-scope').onchange=reviewFilter
$('review-dialog').onclose=()=>{if(!$('review-dialog').open)resetReview()}
for(const [id,delta] of [['review-prev',-1],['review-next',1]]){
  $(id).onclick=()=>{
    review.page+=delta
    reviewPage()
    $('review-list').querySelector('input')?.focus()
  }
}
$('review-new').onclick=()=>{
  const {visible,page,marked,plan}=review
  for(const index of visible.slice(page*12,page*12+12))if(!plan.changes[index].before)marked.add(index)
  reviewPage()
}
$('review-clear').onclick=()=>{review.marked.clear();reviewPage();$('review-scope').focus()}
$('review-apply').onclick=()=>{
  if(!review||!review.marked.size||busy)return
  const {marked,plan}=review
  const replacements=Array.from(marked).filter(i=>plan.changes[i].before).length
  if(!confirm(t('Apply selected notes to this file? Selected · ','Применить выбранные заметки к этому файлу? Всего · ')+
    marked.size+t(' · Replacements · ',' · Замен · ')+replacements))return
  let entry
  try{entry=edits.review(project,active,plan,marked)}
  catch(error){
    set('review-status',error.message)
    $('review-status').dataset.warn='true'
    return
  }
  $('review-dialog').close()
  viewedFile=null
  editRecorded()
  switchView('notes',noteAt(entry.address))
  $('results').querySelector('.chosen')?.focus()
  notify(t('Notes applied · ','Применено заметок · ')+marked.size+t('. Undo in History.','. Отменить можно в истории.'))
}
function resetReport(){
  $('report-form').reset()
  $('report-preview').value=''
  set('report-status','')
}
function refreshReport(){
  let preview='',message=''
  const names=$('report-names').checked,comments=$('report-comments').checked
  try{
    const {text,count}=notesReport(file().annotations,{
      names,comments,scope:$('report-scope').value,address:current?.address,
    })
    preview=text
    message=t('Addresses included · ','Адресов в отчёте · ')+count
    if(comments||names)message+=t('. Review personal details before sharing.','. Проверьте, нет ли личных данных, прежде чем делиться.')
  }catch(error){message=error.message}
  $('report-preview').value=preview
  $('report-preview').scrollTop=0
  $('report-select').disabled=$('report-save').disabled=!preview
  $('report-status').dataset.warn=String(comments||names||!preview)
  set('report-status',message)
}
$('report').onclick=()=>{
  if(!file()?.annotations.length)return
  resetReport()
  const here=!!current&&!!noteAt(current.address)
  const bookmarks=file().annotations.some(note=>note.bookmark)
  const scope=$('report-scope')
  scope.querySelector('[value=current]').disabled=!here
  scope.querySelector('[value=bookmarks]').disabled=!bookmarks
  scope.value=here?'current':bookmarks?'bookmarks':'file'
  refreshReport()
  $('report-dialog').showModal()
  scope.focus()
}
$('report-form').onchange=refreshReport
$('report-dialog').onclose=()=>{if(!$('report-dialog').open)resetReport()}
$('report-select').onclick=()=>{
  $('report-preview').focus()
  $('report-preview').select()
}
$('report-save').onclick=()=>{
  const preview=$('report-preview').value
  if(!preview)return
  downloadText('ReverseMaxxing-notes.txt',preview,'text/plain;charset=utf-8')
  set('report-status',t('Check your downloads. This report does not save changes to the project.',
    'Проверьте загрузку. Отчёт не сохраняет изменения в проекте.'))
}
$('undo').onclick=()=>moveHistory(edits.position-1)
$('redo').onclick=()=>moveHistory(edits.position+1)
$('remove-note').onclick=()=>{
  if(!current||!noteAt(current.address))return
  if(!confirm(t('Remove this note, name and bookmark? You can undo this in History.',
    'Удалить заметку, имя и закладку? Действие можно отменить в истории.')))return
  storeNote(current.address,{name:null,comment:'',bookmark:false},'remove')
  if(view==='notes')switchView('notes')
  else select(current)
  const row=$('results').querySelector('.chosen')||$('new-note')
  row.focus()
}

function edit(event){
  if(!current)return
  const source=event.target
  const changes={}
  // A textarea normalizes line endings. A bookmark must never rewrite text.
  if(source===$('comment')){
    if(!fitsField(source.value,10000)){
      source.value=noteAt(current.address)?.comment||''
      notify(t('This edit exceeds 10,000 characters. The previous note is unchanged.',
        'Превышен лимит в 10 000 символов. Сохранён прежний текст заметки.'),true)
      return
    }
    changes.comment=source.value
  }else changes.bookmark=source.checked
  if(!storeNote(current.address,changes)){
    select(current)
    notify(t('This file already has 10,000 notes. Select an existing note.','В файле уже 10 000 заметок. Выберите существующую заметку.'),true)
    return
  }
  setCurrent(current,noteAt(current.address))
  renderResults()
}
function noteDialog(adding){
  if(adding?$('new-note').disabled:$('rename').disabled)return
  if($('notice').classList.contains('error'))notify()
  $('note-editor').reset()
  set('note-title',adding?t('New note','Новая заметка'):t('Name in this project','Имя в проекте'))
  set('note-apply',adding?t('Add','Добавить'):t('Apply','Применить'))
  show('new-fields',adding)
  show('note-error',false)
  const address=$('note-address')
  address.readOnly=!adding
  address.value=adding?'':current.address
  $('note-name').value=adding?'':noteAt(current.address)?.name||''
  $('note-dialog').showModal()
  const field=adding?address:$('note-name')
  field.focus()
  field.select()
}
function applyNote(event){
  event.preventDefault()
  const error=(id,msg)=>{
    set('note-error',msg)
    show('note-error',true)
    $(id).setAttribute('aria-invalid','true')
    $(id).focus()
  }
  const adding=!$('note-address').readOnly
  const address=$('note-address').value.trim().replace(/^0X/,'0x')
  const name=$('note-name').value.trim()||null
  if(!/^0x[0-9a-fA-F]{1,16}$/.test(address))return error('note-address',t('Enter 0x followed by 1 to 16 hexadecimal digits.','Введите 0x и от 1 до 16 шестнадцатеричных цифр.'))
  if(adding&&noteAt(address))return error('note-address',t('There is already a note at this address. Select it in the Notes list.','Заметка по этому адресу уже есть. Откройте её в списке заметок.'))
  if(name&&!/^[A-Za-z_][A-Za-z_0-9]{0,119}$/.test(name))return error('note-name',t('Enter a name of up to 120 characters or leave the field blank.','Укажите имя до 120 символов или оставьте поле пустым.'))
  const changes={name}
  if(adding){
    const comment=$('note-text').value,bookmark=$('note-mark').checked
    if(!name&&!comment&&!bookmark)return error('note-text',t('Add a name, text or a bookmark.','Добавьте имя, текст или закладку.'))
    if(!fitsField(comment,10000))return error('note-text',t('Shorten the note to 10,000 characters.','Сократите заметку до 10 000 символов.'))
    Object.assign(changes,{comment,bookmark})
  }else if((noteAt(address)?.name||null)===name){$('note-dialog').close();return}
  if(!storeNote(address,changes,adding?'add':'name'))return error('note-address',t('This file already has 10,000 notes.','В файле уже 10 000 заметок.'))
  $('note-dialog').close()
  if(adding){
    switchView('notes',null,{row:file().annotations.length-1,address})
    $('results').querySelector('.chosen')?.scrollIntoView({block:'nearest'})
    $('comment').focus()
  }else select(current)
}
function renderResults(filterChanged=false) {
  const q=$('search').value.trim().toLowerCase()
  const rows=entries()
  const notes=indexFor(file().annotations),marked=$('marked').checked
  const results=!q&&!marked?rows:rows.filter(s=>(!marked||s.bookmark) &&
    (!q||s.name?.toLowerCase().includes(q)||s.address.toLowerCase().includes(q)||s.comment?.toLowerCase().includes(q)||
      (view!=='notes'&&notes.get(addressKey(s.address))?.name?.toLowerCase().includes(q))))
  if(offset>=results.length)offset=Math.floor(Math.max(0,results.length-1)/pageSize)*pageSize
  if(filterChanged)select(results[offset],false)
  set('result-count',results.length>pageSize?(offset+1)+'–'+Math.min(offset+pageSize,results.length)+t(' of ',' из ')+results.length:
    t('Entries ','Записей ')+results.length+(results.length<rows.length?t(' of ',' из ')+rows.length:''))
  const list=$('results')
  list.replaceChildren()
  if(!results.length){
    const copy=q?t('No matches.','Совпадений нет.'):$('marked').checked?t('No bookmarks in this file.','В файле нет закладок.'):
      view==='symbols'?t('No named functions in this table. Some builds leave out names.','В таблице нет именованных функций. При сборке имена могли удалить.'):view==='notes'?t('Choose “+ Note” and enter an address.','Нажмите «+ Заметка» и укажите адрес.'):t('No sections available.','У файла нет доступных секций.')
    list.append(element('p',copy))
    return
  }
  function jump(index){
    if(!results[index])return
    offset=Math.floor(index/pageSize)*pageSize
    select(results[index])
    list.querySelector('.chosen')?.focus()
  }
  const paginate=(text,index)=>{
    const more=element('button',text)
    more.className='more'
    more.onclick=()=>jump(index)
    list.append(more)
  }
  if(offset)paginate(t('Previous entries','Предыдущие записи'),offset-pageSize)
  for(const [i,part] of results.slice(offset,offset+pageSize).entries()){
    const button=element('button','')
    const note=notes.get(addressKey(part.address))
    const mark=note?.bookmark?'★ ':note?'• ':''
    const label=nameOf(part,note)
    button.append(element('span',mark+label),element('code',part.address))
    if(view==='sections')button.append(element('small',sizeText(part.size)))
    const active=part===current||(view==='notes'&&current?.address===part.address)
    selected(button,active)
    button.classList.toggle('chosen',active)
    button.tabIndex=active?0:-1
    button.dataset.row=String(offset+i)
    button.setAttribute('aria-label',label+', '+part.address+(note?.bookmark?t(', bookmark',', закладка'):note?t(', note',', заметка'):''))
    button.onclick=()=>{
      select(part)
      if($('comment').disabled)list.querySelector('.chosen')?.focus()
      else $('comment').focus()
    }
    button.onkeydown=event=>{
      if(event.metaKey||event.ctrlKey||event.altKey)return
      const position=offset+i
      const next=({ArrowDown:position+1, ArrowUp:position-1, Home:0, End:results.length-1,
        PageDown:Math.min(results.length-1,position+pageSize),PageUp:Math.max(0,position-pageSize)})[event.key]
      if(!Number.isInteger(next))return
      event.preventDefault()
      jump(next)
    }
    list.append(button)
  }
  if(!list.querySelector('.chosen'))list.querySelector('[data-row]').tabIndex=0
  if(results.length>offset+pageSize)paginate(t('Next entries','Следующие записи'),offset+pageSize)
}
const suggested=name=>cleanName(name).replace(/[^\p{L}\p{N} _.-]/gu,'_')||'project'
function projectCopy(){
  const {json,positionSaved}=encodePositionedProject(courses.forExport(project),active,views,pane)
  return {json,notice:positionSaved?'':t(
    'The current reading position could not be included. The previous layout was kept. ',
    'Не удалось добавить текущую позицию чтения. Сохранены прежние настройки вида. ')}
}
async function saveToDisk(asNew){
  if(busy||inPersonal()||!file()||missingFiles(project))return
  if(!cleanName(project.name)){notify(t('Enter a project name.','Укажите название проекта.'),true);return}
  writing=true
  lock(true)
  let picking=asNew
  const cancel=()=>notify(t('Save cancelled. The open project is unchanged.','Сохранение отменено. Текущий проект остался прежним.'))
  try{
    const handle=asNew?await window.showSaveFilePicker({
      suggestedName:suggested(project.name)+'.json',
      types:[{description:'ReverseMaxxing JSON',accept:{'application/json':['.json']}}],
      excludeAcceptAllOption:true,
    }):linked.handle
    picking=false
    rememberPosition()
    notify(t('Saving and checking the project copy…','Сохраняем и проверяем копию проекта…'))
    const {json,notice}=projectCopy()
    const stored=await writeProjectCopy(handle,json,linked,name=>confirm(t(
      'Replace “'+name+'” with this project? This includes original files, notes, settings and lessons.',
      'Заменить «'+name+'» проектом с исходными файлами, заметками, настройками и уроками?')))
    if(!stored){cancel();return}
    linked=stored
    dirty=false
    edits.acknowledge()
    notify(t('Project copy saved and checked. ','Копия проекта сохранена и проверена. ')+notice+
      (courses.hasDrafts()?t('Edited examples stay in memory.','Изменённые примеры остались в памяти окна.'):''))
  }catch(error){
    if(picking&&error.name==='AbortError'){cancel();return}
    notify(error instanceof CopyError?error.message:t(
      'Could not save this copy. Check available space and permissions or download another JSON copy.',
      'Не удалось сохранить копию. Проверьте место и права на запись или скачайте другой JSON.'),true)
  }finally{
    writing=false
    lock(false)
  }
}
function downloadText(name,text,type){
  const url=URL.createObjectURL(new Blob([text],{type}))
  const a=document.createElement('a')
  a.href=url
  a.download=name
  a.click()
  setTimeout(()=>URL.revokeObjectURL(url),30000)
  return a.download
}
function save(kind='project'){
  if(busy)return
  if(kind==='project'&&linked&&!inPersonal())return saveToDisk(false)
  try {
    rememberPosition()
    const personal=inPersonal()
    const legacy=kind==='legacy',lessonOnly=kind==='lessons'
    const manifest=!personal && (legacy||kind==='manifest'||!!missingFiles(project))
    const course=lessonOnly||personal
    const copy=course||manifest?null:projectCopy()
    const json=course?courses.lessonsOnly():legacy?encodeLegacyManifest(project):manifest?encodeManifest(project):copy.json
    const name=downloadText(course?'rmx-lessons.json':suggested(project.name)+(legacy?'.1.5':manifest?'.manifest':'')+'.json',json,'application/json')
    const summary=course?t('This copy includes only lesson progress. The project name, original files, notes and settings remain private.','В копии только прогресс уроков. Имя проекта, файлы, заметки и другие настройки остались в проекте.'):
      legacy&&project.legacy.binaries.length<project.binaries.length?t('The 1.5 manifest includes only its original file list and notes. Export the project to include all files.','В манифесте 1.5 только исходный список файлов и его заметки. Для всех файлов экспортируйте проект.'):
      legacy?t('The 1.5 manifest includes original metadata and settings. Review it before sharing.','Манифест 1.5 включает исходные метаданные и настройки. Проверьте JSON перед передачей.'):
      manifest?t('This manifest includes names, sizes, SHA-256 and notes without files.','В манифесте имена, размеры, SHA-256 и заметки без содержимого файлов.'):
      project.binaries.length?t('This project includes original files, settings, notes and lessons.','В проект включены исходные файлы, настройки, заметки и уроки.'):
      t('Open this file-free project in Reader or import it into Studio to resume.','Для продолжения откройте проект без файлов в Reader или импортируйте его в Studio.')
    // Browser downloads can be cancelled after the click. Only acknowledge
    // this snapshot, and only when it contains all of the user's changes.
    const complete=!lessonOnly && (!manifest || (!bytesIn(project) && (legacy || !project.legacy)))
    const pending=personal?courses.personalDirty():projectDirty()
    const message=complete&&pending?t('Confirm that “','Подтвердите, что файл «')+name+t('” has been saved. ','» сохранён. '):complete||!pending?
      t('Check your downloads. ','Проверьте загрузку. '):t('This export is partial. Changes remain in memory. ','Экспорт частичный. Изменения проекта остаются в памяти. ')
    notify(message+(copy?.notice||'')+summary+(courses.hasDrafts()?t(' Edited examples remain in this window.',' Черновики учебных примеров остаются в памяти окна.'):''))
    if(complete && pending){
      show('saved',true)
      $('saved').onclick=()=>{
        if(personal)courses.exported()
        else {dirty=false;edits.acknowledge()}
        notify()
        status()
        $('save').focus()
      }
    }
  }catch(e){notify(e.message,true)}
}
for(const id of ['open','drop','choose','add'])$(id).onclick=()=>$('file').click()
$('file').onchange=()=>{const list=Array.from($('file').files);$('file').value='';load(list)}
$('library').onclick=library
$('dismiss').onclick=()=>notify()
$('playground').onclick=$('lessons-start').onclick=()=>openLessons()
$('course-scope').onclick=()=>openLessons(!inPersonal())
$('course-share').onclick=()=>save('lessons')
let lessonMerge=null
function showLessonChoice(){
  if(!lessonMerge)return
  const noChange=lessonMerge.sameCounters&&(lessonMerge.samePosition||!$('lesson-resume').checked)
  $('lesson-apply').disabled=noChange
  set('lesson-feedback',noChange?t('There are no changes to apply.','Нет изменений для переноса.'):
    t('This refreshes the lesson and clears an unsubmitted answer. Edited examples stay in this tab.',
      'Урок обновится. Неотправленный ответ исчезнет, изменённые примеры останутся в этом окне.'))
}
$('course-merge').onclick=()=>$('course-file').click()
$('course-file').onchange=async()=>{
  const selected=$('course-file').files[0]
  $('course-file').value=''
  if(!selected||busy||pane!=='playground')return
  lock(true)
  try{
    if(selected.size>65536)throw Error(t('Choose a lessons-only JSON up to 64 KiB.','Выберите JSON только с уроками размером до 64 КиБ.'))
    let text
    try{text=new TextDecoder('utf-8',{fatal:true}).decode(await selected.arrayBuffer())}
    catch{throw Error(t('Open a readable UTF-8 lesson file.','Не удалось прочитать файл уроков в UTF-8.'))}
    await courses.beforeReplace()
    lessonMerge=courses.previewMerge(text)
    set('lesson-target',lessonMerge.target)
    set('lesson-result',t('Completed ','Зачёты ')+lessonMerge.completed+' → '+lessonMerge.after+
      t(' · Attempts ',' · Попытки ')+lessonMerge.attempts+' → '+lessonMerge.total)
    set('lesson-current',lessonMerge.current)
    set('lesson-incoming',lessonMerge.incoming)
    show('lesson-option',!lessonMerge.samePosition)
    $('lesson-resume').checked=false
    showLessonChoice()
  }catch(error){notify(error.message,true);return}
  finally{lock(false)}
  $('course-merge').focus()
  $('lesson-dialog').showModal()
}
$('lesson-resume').onchange=showLessonChoice
$('lesson-cancel').onclick=()=>$('lesson-dialog').close()
$('lesson-dialog').onclose=()=>{
  lessonMerge=null
  for(const id of ['lesson-target','lesson-result','lesson-current','lesson-incoming','lesson-feedback'])set(id,'')
}
$('lesson-apply').onclick=async()=>{
  if(!lessonMerge||busy||$('lesson-apply').disabled)return
  const review=lessonMerge, resume=$('lesson-resume').checked
  $('lesson-dialog').close()
  lock(true)
  try{
    await review.apply(resume)
    const mode=$('lessons').dataset.storage
    notify(mode==='project'?t('Lessons merged. Export the project before closing.','Уроки объединены. Перед закрытием экспортируйте проект.'):
      mode==='device'?t('Lessons merged and saved on this device.','Уроки объединены и сохранены на этом устройстве.'):
      t('Lessons merged in this tab. Export them before closing.','Уроки объединены в памяти окна. Перед закрытием экспортируйте их.'))
  }catch(error){notify(error.message,true)}
  finally{lock(false);$('course-merge').focus()}
}
$('close').onclick=closeProject
$('close-empty').onclick=closeProject
$('home').onclick=event=>{event.preventDefault();library()}
$('map').onclick=mapForFile
$('predict').onclick=()=>{
  const dialog=$('pixel-dialog')
  if(!pixel)pixel=mountLearningLab($('pixel-panel'),{
    language:language(),languageSwitch:false,
    onClose:()=>dialog.close(),
    openMap(){dialog.close();$('try').click()},
  })
  else pixel.setLanguage(language())
  dialog.showModal()
  const target=dialog.querySelector('[data-lab=answer]')||dialog.querySelector('[data-lab=step][aria-pressed=true]')
  target?.focus({preventScroll:true})
}
$('try').onclick=async()=>{
  busy=true
  controls()
  try{await openMap(null)}catch(e){notify(e.message,true)}finally{busy=false;controls()}
}
$('save').onclick=()=>save()
$('save-as').onclick=()=>saveToDisk(true)
$('download-copy').onclick=()=>save('download')
$('forget-copy').onclick=()=>{
  linked=null
  controls()
  notify(t('Copy unlinked. The file on disk is unchanged.','Связь с копией удалена. Файл на диске остался прежним.'))
  $('save-as').focus()
}
$('manifest').onclick=()=>save('manifest')
$('legacy').onclick=$('legacy-empty').onclick=()=>save('legacy')
$('title').oninput=()=>{
  const title=$('title')
  const before=project.name
  if(!fitsField(title.value,120)){
    title.value=before
    notify(t('The name can be up to 120 characters. The previous name is unchanged.',
      'Максимальная длина названия — 120 символов. Сохранено прежнее название.'),true)
    return
  }
  project.name=title.value
  if(edits.record({kind:'title',before,after:project.name}))editRecorded()
}
$('search').oninput=$('marked').onchange=()=>{offset=0;renderResults(true)}
$('search').onkeydown=event=>{
  if(['ArrowDown','Enter'].includes(event.key)){
    event.preventDefault()
    const row=$('results').querySelector('[data-row]')
    if(event.key==='Enter')row?.click()
    else row?.focus()
  }
}
fields.forEach((id,index)=>{
  $(id).onclick=()=>switchView(id)
  $(id).onkeydown=event=>{
    if(!['ArrowLeft','ArrowRight'].includes(event.key))return
    const target=$(fields[(index+fields.length+(event.key==='ArrowLeft'?-1:1))%fields.length])
    if(!target.disabled){event.preventDefault();target.focus();target.click()}
  }
})
$('annotation').onsubmit=e=>e.preventDefault()
$('comment').oninput=edit
$('bookmark').onchange=edit
$('new-note').onclick=()=>noteDialog(true)
$('rename').onclick=()=>noteDialog(false)
$('note-editor').onsubmit=applyNote
$('note-editor').oninput=()=>{
  show('note-error',false)
  for(const el of $('note-editor').elements)el.removeAttribute('aria-invalid')
}
$('note-dialog').onclose=()=>{
  if($('note-dialog').open)return
  $('note-editor').reset()
  $('note-editor').oninput()
}
function pendingNote(){
  if(!$('note-dialog').open)return false
  const address=$('note-address')
  if(address.readOnly)return $('note-name').value!==(noteAt(address.value)?.name||'')
  return !!(address.value||$('note-name').value||$('note-text').value||$('note-mark').checked)
}
function discardNote(){return !pendingNote() || confirm(t('Discard the changes to this note?','Закрыть без сохранения изменений заметки?'))}
$('note-cancel').onclick=()=>{if(discardNote())$('note-dialog').close()}
$('note-dialog').oncancel=event=>{if(!discardNote())event.preventDefault()}
window.addEventListener('beforeunload',event=>{
  if(ended)return
  courses.flush()
  if(writing||projectDirty()||courses.unsaved()||pendingNote()||evidence.pending()){event.preventDefault();event.returnValue=true}
})
window.addEventListener('dragover',event=>{
  event.preventDefault()
  if(!document.querySelector('dialog[open]'))document.body.classList.add('drag')
})
window.addEventListener('dragleave',event=>{if(!event.relatedTarget)document.body.classList.remove('drag')})
window.addEventListener('drop',event=>{event.preventDefault();document.body.classList.remove('drag');load(Array.from(event.dataTransfer.files))})
window.addEventListener('keydown',event=>{
  if(reading&&event.key==='Escape'&&!event.isComposing){event.preventDefault();reading.abort();return}
  if(busy||event.isComposing||document.querySelector('dialog[open]'))return
  if(pane==='library'&&file()&&((event.altKey&&event.code==='KeyN')||event.key==='F2')&&!event.ctrlKey&&!event.metaKey){
    event.preventDefault()
    $(event.key==='F2'?'rename':'new-note').click()
    return
  }
  if(event.altKey&&!event.ctrlKey&&!event.metaKey){
    const id=({Digit1:'library',Digit2:'playground',Digit3:'map'})[event.code]
    if(id){event.preventDefault();$(id).click()}
    return
  }
  if(event.key==='Escape'){
    if(!$('notice').hidden)notify()
    else if(pane==='library' && file() && ['comment','bookmark'].includes(event.target.id)){
      ($('results').querySelector('.chosen')||$('search')).focus()
    }
    return
  }
  if(!(event.ctrlKey||event.metaKey)||event.altKey)return
  if(event.code==='Comma'){event.preventDefault();$('settings').click()}
  if(pane==='library'&&file()&&['KeyZ','KeyY'].includes(event.code)&&
      !event.target.closest('input:not([type=checkbox]),textarea,[contenteditable=true]')){
    event.preventDefault()
    $(event.code==='KeyY'||event.shiftKey?'redo':'undo').click()
  }
  if(event.code==='KeyO'){event.preventDefault();$('file').click()}
  if(event.code==='KeyS'&&!$('save').disabled){
    event.preventDefault()
    if(event.shiftKey&&!inPersonal()&&!$('save-as').hidden)saveToDisk(true)
    else save()
  }
  if(event.code==='KeyF'&&pane==='library'&&file()){
    event.preventDefault()
    if(event.shiftKey)$('find-all').click()
    else {$('search').focus();$('search').select()}
  }
})
async function pulse(){
  if(ended||connection==='ended')return
  try{
    const response=await fetch('pulse',{method:'POST',headers,signal:AbortSignal.timeout?.(7000)})
    if(!response.ok)throw new Error()
    if(connection!=='ended')displayConnection('ready')
  }catch{if(connection!=='ended')displayConnection('unavailable')}
}
const heartbeat=setInterval(pulse,30000)
// Send only the shutdown notification. Every tab keeps its own edits, undo
// history and export controls. Browsers without this API use the heartbeat.
let sessionTabs
try{
  sessionTabs=new BroadcastChannel('reader'+location.pathname)
  sessionTabs.onmessage=({data})=>{
    if(data!=='ended'||ended)return
    clearInterval(heartbeat)
    sessionTabs.close()
    displayConnection('ended')
  }
}catch{/* BroadcastChannel can be disabled in private windows. */}
$('end-session').onclick=async()=>{
  if(busy||ended)return
  const unsaved=projectDirty()||courses.unsaved()
  const local=connection==='ended'
  const question=local?(unsaved?
    t('Clear this tab and discard unsaved changes?','Очистить вкладку и потерять несохранённые изменения?'):
    t('Clear this tab?','Очистить эту вкладку?')):unsaved?
    t('End the session and discard unsaved changes in this tab?','Завершить сеанс и потерять несохранённые изменения в этой вкладке?'):
    t('End this Reader session?','Завершить этот сеанс Reader?')
  if(!confirm(local?question:question+t(' All tabs sharing this session will lose access to the local Reader service.',' Все вкладки этого сеанса потеряют связь с локальной службой Reader.')))return
  lock(true)
  $('settings-dialog').inert=true
  if(!local){
    try{
      const response=await fetch('end-session',{method:'POST',headers,signal:AbortSignal.timeout?.(7000)})
      if(response.status!==204)throw new Error()
    }catch{
      $('settings-dialog').inert=false
      lock(false)
      set('settings-state',t('Could not reach Reader. Export your work before closing the tab.','Нет связи с Reader. Экспортируйте изменения перед закрытием вкладки.'))
      return
    }
    try{sessionTabs?.postMessage('ended')}catch{/* The other tab may have closed the channel first. */}
  }
  ended=true
  sessionTabs?.close()
  clearInterval(heartbeat)
  $('settings-dialog').close()
  courses.end()
  pixel?.destroy()
  pixel=null
  clearRecord()
  views=new WeakMap()
  project=blank()
  const main=document.createElement('main')
  main.id='ended'
  const title=element('h1',t('Session ended','Сеанс завершён'))
  title.tabIndex=-1
  main.append(title,element('p',t('Close this tab. To start another session, launch Reader again.','Закройте эту вкладку. Для нового сеанса снова запустите Reader.')))
  document.body.replaceChildren(main)
  history.replaceState(null,'','/')
  title.focus()
}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)pulse()})
displayLanguage()
controls()
document.body.dataset.ready='true'

