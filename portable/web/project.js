import {t} from './language.js'
// JSON interchange shared with the Python application's PortableProject.
// Keep original bytes in session memory until the user explicitly exports them.
export const MiB = 1024 * 1024
export const limits = Object.freeze({ file: 128 * MiB, project: 64 * MiB, json: 108 * MiB, count: 100 })
const check = (valid, message = t('This project is damaged or uses an unsupported format.','Повреждённый проект или неподдерживаемый формат.')) => {
  if (!valid) throw new Error(message)
}
const object = v => v !== null && typeof v === 'object' && !Array.isArray(v) && !JSON.isRawJSON?.(v)
// Browser File.text() silently substitutes bad UTF-8. A saved replacement
// character or a rounded 64-bit value would permanently change old metadata.
export function parseDocument(bytes) {
  let source
  try {source=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
  catch {throw Error(t('This is not valid UTF-8. Save a UTF-8 copy of the JSON and try again.','Документ не в UTF-8. Сохраните копию JSON в UTF-8 и попробуйте снова.'))}
  return JSON.parse(source,(_key,value,context)=>{
    if(typeof value!=='number'||Math.abs(value)<=Number.MAX_SAFE_INTEGER)return value
    check(typeof JSON.rawJSON==='function' && context?.source,
      t('Open this document in a newer browser to preserve large numbers exactly.','Для точного переноса больших чисел откройте документ в новой версии браузера.'))
    return JSON.rawJSON(context.source)
  })
}
// Studio's field lengths count Unicode code points, not UTF-16 code units.
const text = (s, max) => typeof s === 'string' && s.length<=max*2 &&
  (s.length<=max || Array.from(s).length<=max) && !/[\ud800-\udfff]/u.test(s)
export {text as fitsField}
export const trimField=(s,max)=>s.length<=max?s:Array.from(s).slice(0,max).join('')
const hex = value => typeof value === 'string' && /^0x[a-fA-F0-9]{1,16}$/.test(value)
export const addressKey = address => '0x'+address.slice(2).toLowerCase().replace(/^0+(?=.)/,'')
const base64 = buffer => {
  const bytes = new Uint8Array(buffer), pieces = []
  // Multiples of three keep every chunk except the final one unpadded.
  for (let i=0; i<bytes.length; i+=24576) pieces.push(btoa(String.fromCharCode(...bytes.subarray(i,i+24576))))
  return pieces.join('')
}
export function bytesIn(project) {
  return project.binaries.reduce((size,binary) => size + (binary.bytes?.byteLength || 0), 0)
}
export const missingFiles=project=>project.binaries.filter(entry=>!entry.bytes).length
export function blank() { return { name: '', layout: {}, pipeline: null, binaries: [] } }
export function cleanName(name, max=120) {
  return trimField(name.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim(),max)
}
function projectName(project) {
  const value=project.name
  check(text(value,120) && cleanName(value),t('Enter a project name of up to 120 characters.','Укажите название проекта до 120 символов.'))
  return value
}

export function annotation(value) {
  check(object(value) && hex(value.address))
  const {address, name = null, comment = '', bookmark = false} = value
  check(name === null || (text(name,120) && /^[a-zA-Z_][a-zA-Z_0-9]*$/.test(name)))
  check(text(comment, 10000) && typeof bookmark === 'boolean')
  return {address,name,comment,bookmark}
}
function notesForFile(rows,legacy=false) {
  check(Array.isArray(rows) && rows.length<=10000,t('Each file can hold up to 10,000 notes.','Один файл может содержать до 10 000 заметок.'))
  const addresses=new Set()
  return rows.map(row=>{
    let source=row
    if(legacy && (row?.bookmark===0 || row?.bookmark===1))source={...row,bookmark:row.bookmark===1}
    const note=annotation(source), key=addressKey(note.address)
    check(!addresses.has(key),t('Several notes refer to the same address. Check the original document.','В файле несколько заметок по одному адресу. Проверьте исходный документ.'))
    addresses.add(key)
    return note
  })
}
function checkProjectSize(size){
  if(size>limits.json)throw new CopyError(t(
    'Project JSON exceeds 108 MiB. Keep this tab open. Save a notes manifest and export lessons separately.',
    'JSON проекта превышает 108 МиБ. Оставьте вкладку открытой. Сохраните манифест заметок и экспортируйте уроки отдельно.'))
}
function projectPayload(json){
  const payload=new Blob([json],{type:'application/json'})
  checkProjectSize(payload.size)
  return payload
}
function projectRecord(project) {
  const name=projectName(project)
  check(name && project.binaries.length<=limits.count, t('Name your project. It can hold up to 100 files.','Укажите название проекта. В проекте может быть до 100 файлов.'))
  check(!missingFiles(project),t('Attach the original files or export only the notes.','Добавьте исходные файлы или сохраните только заметки.'))
  check(text(JSON.stringify(project.layout),200000),t('There are too many project settings.','Слишком много настроек проекта.'))
  check(bytesIn(project)<=limits.project, t('The combined file limit for project transfer is 64 MiB.','Для переноса проекта суммарный размер файлов ограничен 64 МиБ.'))
  const binaries = project.binaries.map(({name,bytes,report,annotations})=>{
    check(annotations.length<=10000,t('Each file can hold up to 10,000 notes.','Один файл может содержать до 10 000 заметок.'))
    return {name,sha256:report.sha256,data:base64(bytes),annotations:notesForFile(annotations)}
  })
  return {format:'rmx-portable-project-v2',name,layout:project.layout,pipeline:project.pipeline,binaries}
}
function checkedJSON(record) {
  const json=JSON.stringify(record)
  projectPayload(json)
  return json
}
export function encodeProject(project) {
  return checkedJSON(projectRecord(project))
}

// Hold a handle only for the copy the user explicitly picked. The regular
// file chooser remains read-only. A cancelled or conflicting update must not
// replace the active handle or acknowledge any of the project's edits.
export class CopyError extends Error {}
export async function digest(blob) {
  const buffer=blob instanceof ArrayBuffer?blob:await blob.arrayBuffer()
  const bytes=await crypto.subtle.digest('SHA-256',buffer)
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')
}
async function revision(file) {
  if(file.size>limits.json)throw new CopyError(t('Choose a different file. This one exceeds the 108 MiB project limit.',
    'Выберите другой файл. Этот превышает лимит проекта в 108 МиБ.'))
  return {digest:await digest(file),modified:file.lastModified,size:file.size}
}
const unchanged=(a,b)=>a.digest===b.digest && a.modified===b.modified && a.size===b.size
export async function writeProjectCopy(handle,json,previous,approve) {
  const payload=projectPayload(json)
  if(!/\.json$/i.test(handle.name))throw new CopyError(t('Choose a JSON file.','Выберите файл JSON.'))
  const conflict=()=>{throw new CopyError(t('This copy changed outside Reader. Save under a new name to keep both versions.',
    'Эта копия изменилась вне Reader. Сохраните проект под другим именем, чтобы оставить обе версии.'))}
  const file=await handle.getFile()
  const linked=previous && (previous.handle===handle || await previous.handle.isSameEntry(handle))
  if(linked&&(file.lastModified!==previous.modified||file.size!==previous.size))conflict()
  if((linked||file.size>0)&&!approve(handle.name))return null
  const initial=await revision(file)
  if(linked&&!unchanged(initial,previous))conflict()
  const expected=await digest(payload)
  const output=await handle.createWritable({mode:'exclusive'})
  try {
    await output.write(payload)
    // The stream commits on close. Detect an intervening edit while our
    // replacement is still staged and can be aborted.
    if(!unchanged(initial,await revision(await handle.getFile())))conflict()
    await output.close()
  }catch(error){
    try{await output.abort()}catch{/* Some implementations close on error. */}
    throw error
  }
  const verified=await revision(await handle.getFile())
  if(verified.digest!==expected||verified.size!==payload.size)throw new CopyError(t(
    'The saved copy could not be verified. Export a separate copy before closing.',
    'Не удалось проверить сохранённую копию. Перед закрытием экспортируйте отдельный файл.'))
  return {handle,...verified}
}

export function decodeProject(doc,inspect) {
  return readProject(doc,inspect,true)
}

async function readProject(doc,inspect,keepBytes) {
  if (doc?.format==='rmx-project-manifest-v1') return decodeManifest(doc)
  check(object(doc) && ['rmx-portable-project-v1','rmx-portable-project-v2'].includes(doc.format))
  const { name, layout={}, pipeline=null, binaries }=doc
  check(text(name,120) && cleanName(name) && object(layout) && (pipeline===null || object(pipeline)))
  check(text(JSON.stringify(layout),200000) && Array.isArray(binaries) && binaries.length<=limits.count)
  const next={name,layout,pipeline,binaries:[]}
  let size=0
  for(const entry of binaries) {
    check(object(entry) && text(entry.name,255) && entry.name && typeof entry.data==='string')
    check(typeof entry.sha256==='string' && /^[a-f0-9]{64}$/.test(entry.sha256))
    const notes=entry.annotations??[]
    check(Array.isArray(notes)&&notes.length<=10000)
    check(entry.data.length<=Math.ceil(limits.project/3)*4 && entry.data.length % 4===0 && !/[^a-zA-Z0-9+/=]/.test(entry.data))
    let decoded
    try {decoded=atob(entry.data)} catch {check(false,t('A file in this project is damaged.','Повреждены данные файла в проекте.'))}
    size+=decoded.length
    check(size<=limits.project && decoded.length,t('Check embedded file sizes. The total project limit is 64 MiB.','Проверьте размер вложенных файлов. Лимит проекта 64 МиБ.'))
    const bytes=new Uint8Array(decoded.length)
    for(let i=0;i<decoded.length;i++)bytes[i]=decoded.charCodeAt(i)
    const report=await inspect(bytes.buffer)
    check(report.sha256===entry.sha256,t('File contents do not match the recorded SHA-256. Choose the original project.','Содержимое не совпадает с SHA-256. Выберите исходную копию проекта.'))
    next.binaries.push({name:entry.name,bytes:keepBytes?bytes.buffer:null,report,annotations:notesForFile(notes,doc.format==='rmx-portable-project-v1')})
  }
  return next
}

// A manifest is a file inventory with notes. No program contents, pipeline
// drafts or course progress are included. Files are attached by exact identity.
function decodeManifest(payload) {
  const legacy=Object.hasOwn(payload,'project')
  const doc=legacy?payload.project:payload
  check(object(doc))
  check(text(doc.name,120) && cleanName(doc.name) && Array.isArray(doc.binaries) && doc.binaries.length<=limits.count)
  const layout=legacy?doc.layout??{}:{}
  const notesById=legacy?doc.annotations??{}:{}
  check(object(layout) && text(JSON.stringify(layout),200000) && object(notesById))
  const ids=new Set()
  const binaries=doc.binaries.map(item=>{
    check(object(item) && text(item.name,255) && item.name.length && !('data' in item))
    check(Number.isSafeInteger(item.size) && item.size>0 && typeof item.sha256==='string' && /^[a-f0-9]{64}$/.test(item.sha256))
    let notes=item.annotations??[]
    if(legacy) {
      check((text(item.id,200)&&item.id.length) || Number.isSafeInteger(item.id))
      const id=String(item.id)
      check(!ids.has(id),t('A file ID appears twice in the manifest.','В манифесте повторяется идентификатор файла.'))
      ids.add(id)
      if(Object.hasOwn(notesById,id)) {
        if(item.annotations!=null) {
          const inline=notesForFile(notes,true)
          const keyed=notesForFile(notesById[id],true)
          check(JSON.stringify(inline)===JSON.stringify(keyed),
            t('Two lists of notes for the same file disagree in this 1.5 manifest. Your original is unchanged.','В манифесте 1.5 расходятся два списка заметок одного файла. Исходная копия не изменена.'))
        }
        notes=notesById[id]
      }
    }
    const report={format:t('Manifest','Манифест'),machine:'',sha256:item.sha256,size:item.size,sections:[],symbols:[]}
    return {name:item.name,bytes:null,report,annotations:notesForFile(notes,legacy)}
  })
  check(Object.keys(notesById).every(id=>ids.has(id)),t('Some notes in the manifest have no matching file.','В манифесте есть заметки без соответствующего файла.'))
  return {...blank(),name:doc.name,layout,binaries,...(legacy?{legacy:doc,legacyEnvelope:payload}:{})}
}

// Keep each record in its original place. Some 1.5 documents carry inline
// records and others use a file-ID map. Only the four editable fields change.
function legacyNotes(notes,original=[],id) {
  const prior=new Map(original.map(n=>[addressKey(n.address),n]))
  return notes.map(note=>{
    const source=prior.get(addressKey(note.address))
    if(!source)return {...note,binary_id:id,bookmark:Number(note.bookmark)}
    const row={...source}
    if((source.comment??'')!==note.comment)row.comment=note.comment
    if((source.name??null)!==note.name)row.name=note.name
    if(!!source.bookmark!==note.bookmark)
      row.bookmark=typeof source.bookmark==='boolean'?note.bookmark:Number(note.bookmark)
    return row
  })
}

export function encodeLegacyManifest(project) {
  const source=project.legacy,name=projectName(project)
  check(name && object(source) && source.binaries.length<=project.binaries.length)
  const annotations=Object.assign(Object.create(null),source.annotations)
  const binaries=source.binaries.map((binary,index)=>{
    const record=project.binaries[index]
    check(record.report.sha256===binary.sha256 && binary.name===record.name)
    const notes=notesForFile(record.annotations)
    if(Object.hasOwn(annotations,binary.id)||(!binary.annotations && notes.length))
      annotations[binary.id]=legacyNotes(notes,annotations[binary.id],binary.id)
    return binary.annotations?{...binary,annotations:legacyNotes(notes,binary.annotations,binary.id)}:binary
  })
  const copy={...source,name,binaries}
  if(source.layout || Object.keys(project.layout).length)copy.layout=project.layout
  if(source.annotations || Object.keys(annotations).length)copy.annotations=annotations
  const json=JSON.stringify({...project.legacyEnvelope,format:'rmx-project-manifest-v1',project:copy})
  check(new Blob([json]).size<=limits.json,t('The manifest exceeds 108 MiB.','Размер манифеста превышает 108 МиБ.'))
  return json
}

export function encodeManifest(project) {
  const name=projectName(project)
  check(name && project.binaries.length && project.binaries.length<=limits.count,t('Name a project that contains files.','Назовите проект с файлами.'))
  const binaries=project.binaries.map(({name,report,bytes,annotations})=>{
    check(annotations.length<=10000,t('A file can contain up to 10,000 notes.','В одном файле может быть до 10 000 заметок.'))
    return {name,size:bytes?.byteLength??report.size,sha256:report.sha256,annotations:notesForFile(annotations)}
  })
  const json=JSON.stringify({format:'rmx-project-manifest-v1',name,binaries})
  check(new Blob([json]).size<=limits.json,t('The manifest exceeds 108 MiB.','Размер манифеста превышает 108 МиБ.'))
  return json
}

// A review never replaces a project. Restrict it to the file selected by the
// recipient and ignore every field outside the four note fields.
export const reviewLimit=50
export async function reviewDocument(file,doc,signal) {
  signal?.throwIfAborted()
  if(doc?.format==='rmx-project-manifest-v1')return compareNotes(file,doc)
  check(['rmx-portable-project-v1','rmx-portable-project-v2'].includes(doc?.format),
    t('Choose a portable project or notes manifest.','Выберите переносимый проект или манифест заметок.'))
  // Check sizes and digests locally. There is no need to inspect the file
  // structure or attach the other project's bytes for a notes-only review.
  const incoming=await readProject(doc,async buffer=>{
    signal?.throwIfAborted()
    const sha256=await digest(buffer)
    signal?.throwIfAborted()
    return {sha256,size:buffer.byteLength}
  },false)
  return compareRows(file,incoming.binaries)
}

export function compareNotes(file,doc) {
  check(doc?.format==='rmx-project-manifest-v1',
    t('Choose a JSON file created with Save manifest.','Выберите JSON, созданный кнопкой «Сохранить манифест».'))
  return compareRows(file,decodeManifest(doc).binaries)
}

function compareRows(file,binaries) {
  const {sha256,size}=file.report
  let candidates=binaries.filter(b=>b.report.sha256===sha256&&b.report.size===size)
  check(candidates.length,t('No entry matches the selected file’s size and SHA-256.',
    'Нет записи с размером и SHA-256 выбранного файла.'))
  if(candidates.length>1)candidates=candidates.filter(b=>b.name===file.name)
  check(candidates.length===1,t('Several entries have the same contents. Use a copy with one matching file name.',
    'В документе несколько файлов с одинаковым содержимым. Нужна одна запись с совпадающим именем.'))
  const source=candidates[0]
  const existing=new Map(file.annotations.map((row,slot)=>[addressKey(row.address),slot]))
  const changes=[]
  let skipped=0
  for(const item of source.annotations){
    const slot=existing.get(addressKey(item.address))
    const before=slot===undefined?null:annotation(file.annotations[slot])
    const after={...item}
    if(!after.name&&!after.comment&&!after.bookmark){skipped++;continue}
    if(before){
      // The same comment may have come through a native CRLF text field.
      // Keep local spelling and line endings when only a bookmark changed.
      after.address=before.address
      if(before.comment.replace(/\r\n?/g,'\n')===after.comment.replace(/\r\n?/g,'\n'))after.comment=before.comment
      if(before.comment===after.comment&&before.name===after.name&&before.bookmark===after.bookmark){
        skipped++
        continue
      }
    }
    changes.push({slot,before,after})
  }
  return {sha256,size,source:source.name,destination:file.name,changes,skipped}
}

export function attachFiles(project,files) {
  const binaries=[...project.binaries]
  check(files.length && bytesIn(project)+bytesIn({binaries:files})<=limits.project,t('Portable projects can contain up to 64 MiB of files.','Лимит переносимого проекта составляет 64 МиБ.'))
  for (const item of files) {
    const matches=entry=>!entry.bytes && entry.report.sha256===item.report.sha256 && entry.report.size===item.bytes.byteLength
    let index=binaries.findIndex(entry=>entry.name===item.name && matches(entry))
    if (index<0) {
      check(binaries.filter(matches).length<2,t('Multiple originals have identical contents. Select a file with its original name.','В манифесте есть несколько одинаковых оригиналов. Выберите файл с исходным именем.'))
      index=binaries.findIndex(matches)
    }
    check(index>=0,t('The size or SHA-256 does not match a missing original. The manifest is unchanged.','Размер или SHA-256 файла не совпадает с отсутствующим оригиналом. Манифест сохранён без изменений.'))
    binaries[index]={...binaries[index],report:item.report,bytes:item.bytes}
  }
  return {...project,binaries}
}

// A position never includes a query string or an annotation body. Studio keeps
// unknown layout keys across imports. An unfamiliar position version is inert.
const positionKey='rmxReaderV1'
const positionFormat='rmx.reader/1'
const tabs=['sections','symbols','notes']
export function withPosition(project,active,views,pane='library') {
  const previous=project.layout[positionKey]
  if (previous!=null && previous.format!==positionFormat) return project
  const files=project.binaries.map(item=>{
    const v=views.get(item)
    const duplicate=project.binaries.some(row=>row!==item && row.report.sha256===item.report.sha256)
    return {sha256:item.report.sha256,...(duplicate?{name:item.name}:{}),tab:tabs.includes(v?.tab)?v.tab:'sections',
      row:Number.isInteger(v?.row)?v.row:0,address:hex(v?.address)?v.address:null}
  })
  const pos={format:positionFormat,pane:pane==='playground'?'playground':'library',active,files}
  const layout={...project.layout,[positionKey]:pos}
  // The extra navigation hint must not prevent export of a large valid project.
  if (!text(JSON.stringify(layout),200000)) return project
  return {...project,layout}
}

export function encodePositionedProject(project,active,views,pane='library') {
  const record=projectRecord(project)
  const next=withPosition(project,active,views,pane)
  if(next!==project){
    const json=JSON.stringify({...record,layout:next.layout})
    const size=new Blob([json]).size
    if(size<=limits.json){
      // Replacing a longer prior position must not mask an oversized project.
      if(record.layout[positionKey]!=null){
        const layoutSize=layout=>new Blob([JSON.stringify(layout)]).size
        checkProjectSize(size+layoutSize(record.layout)-layoutSize(next.layout))
      }
      return {json,positionSaved:true}
    }
  }
  // Reuse the validated files and notes. Only the optional position may fail.
  return {json:checkedJSON(record),positionSaved:false}
}

export function restorePosition(project) {
  const pos=project.layout[positionKey]
  const result={active:0,pane:'library',views:new Map()}
  if (!object(pos) || pos.format!==positionFormat || !Array.isArray(pos.files) || pos.files.length>limits.count) return result
  if (pos.pane==='playground') result.pane='playground'
  const taken=new Set()
  for (const [i,item] of project.binaries.entries()) {
    const matches=(entry,index)=>!taken.has(index) && entry?.sha256===item.report.sha256 &&
      (entry.name===undefined||entry.name===item.name)
    const index=matches(pos.files[i],i)?i:pos.files.findIndex(matches)
    if (index<0) continue
    taken.add(index)
    if (index===pos.active) result.active=i
    const {tab,row,address}=pos.files[index]
    if (tabs.includes(tab) && Number.isInteger(row) && row>=0 && row<10000 && (address===null || hex(address))) {
      result.views.set(item,{tab,row,address})
    }
  }
  return result
}

// Search only the names and literal text already present in this workspace.
// File indices distinguish two originals with the same contents and name.
// Large, unsuccessful queries yield so an edit, cancellation or close wins.
export async function findInProject(project,query,scope='all',signal){
  const needle=query.trim().toLowerCase().normalize('NFC')
  const exactAddress=hex(needle)?addressKey(needle):null
  const rows=[],max=80
  const matches=value=>!!value&&value.toLowerCase().normalize('NFC').includes(needle)
  let scanned=0,lastYield=performance.now()
  for(const tab of ['files','notes','symbols','sections']){
    if(scope!=='all' && scope!==tab && !(tab==='notes'&&scope==='bookmarks'))continue
    if(!needle&&scope==='all'&&tab!=='files')break
    for(const [index,file] of project.binaries.entries()){
      if(signal?.aborted)return null
      const source=tab==='files'?[file]:tab==='notes'?file.annotations:file.report[tab]
      for(let row=0;row<source.length;row++){
        if(++scanned%1024===0 && performance.now()-lastYield>8){
          await new Promise(resolve=>setTimeout(resolve,0))
          if(signal?.aborted)return null
          lastYield=performance.now()
        }
        const item=source[row]
        if(scope==='bookmarks'&&!item.bookmark)continue
        const byAddress=exactAddress?item.address&&addressKey(item.address)===exactAddress:matches(item.address)
        if(needle && !byAddress && !matches(item.name) && !matches(item.comment))continue
        if(rows.length===max)return {rows,more:true}
        rows.push({tab,index,row,address:item.address??null})
      }
    }
  }
  return {rows,more:false}
}

// A report starts from a single file's validated annotations. Only the
// fields explicitly shown in the preview can reach the plain-text download.
export function notesReport(annotations,{scope='current',address,names=false,comments=false}={}) {
  check(['current','bookmarks','file'].includes(scope))
  const selected=hex(address)?addressKey(address):null
  const encoder=new TextEncoder(),lines=[]
  let byteCount=0
  for(const row of annotations){
    if(scope==='current'&&(!selected||addressKey(row.address)!==selected))continue
    if(scope==='bookmarks'&&!row.bookmark)continue
    const note=annotation(row)
    let line=note.address
    if(note.bookmark)line+=t(' · Bookmark',' · Закладка')
    if(names&&note.name)line+=' · '+note.name
    if(comments&&note.comment){
      // Plain text, one fixed indentation level per note. Keep line endings
      // in the preview and the resulting document identical on all hosts.
      line+='\n    '+note.comment.replace(/\r\n?|\n/g,'\n    ')
    }
    byteCount+=encoder.encode(line).length+2
    check(byteCount<=MiB-128,t('Preview exceeds 1 MiB. Select fewer notes or hide comments.',
      'Предпросмотр превышает 1 МиБ. Выберите меньше заметок или скройте текст.'))
    lines.push(line)
  }
  const text=lines.length?'ReverseMaxxing Reader · '+t('Notes','Заметки')+'\n\n'+lines.join('\n\n')+'\n':''
  return {text,count:lines.length}
}

export function asMap(file) {
  // A symbol table gives names, never the edges of a call graph.
  const nodes=new Map()
  for(const s of file.report.symbols){
    const address=addressKey(s.address)
    if (!nodes.has(address)) nodes.set(address,{name:s.name,address,calls:[],imports:[]})
  }
  for(const note of file.annotations){
    const address=addressKey(note.address)
    if (note.name) nodes.set(address,{name:note.name,address,calls:[],imports:[]})
  }
  const values=[...nodes.values()]
  const entrypoint=values.find(n=>/^_?main$/i.test(n.name))?.address
  return {format:'rmx-map-v1',name:file.name,entrypoint,nodes:values}
}
