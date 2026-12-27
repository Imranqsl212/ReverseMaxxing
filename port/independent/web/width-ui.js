// SPDX-License-Identifier: MIT
import {sample} from './width-sample.js'
import {compare,parseCSV,exportRecord,method} from './width-model.js'
import {prepareFiles,queueBuildFolders,projectURL,post} from './deep-model.js'

const integer=value=>typeof value==='number'?Number.isSafeInteger(value):
  typeof value==='string'&&/^(?:0|-?[1-9][0-9]{0,19})$/.test(value)&&
    BigInt(value)>=-(1n<<63n)&&BigInt(value)<(1n<<64n)
const digest=value=>typeof value==='string'&&/^[a-f0-9]{64}$/i.test(value)
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)
const text=(value,max=128)=>typeof value==='string'&&value.trim()&&value.length<=max&&!/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/.test(value)
const check=(ok,reason='shape')=>{if(!ok)throw Error(reason)}
const encode=value=>new TextEncoder().encode(value)
const recordKey='rmx-width-v1'
const maxFile=64*1024**2
const maxSource=2*1024**2
const maxFiles=512
const sha=async bytes=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
  v=>v.toString(16).padStart(2,'0')).join('')

// JSON.parse rounds before a reviver sees the value. Inspect bare digit runs
// first, leaving string contents (including listings) and JSON syntax to it.
function parseWidthJSON(raw){
  const limit=String(Number.MAX_SAFE_INTEGER)
  let quoted=false
  for(let i=0;i<raw.length;i++){
    const c=raw[i]
    if(c==='"'){quoted=!quoted;continue}
    if(quoted){
      if(c==='\\')i++ // Consume the escaped character, even another backslash.
      continue
    }
    if(c<'0'||c>'9')continue
    const start=i
    while(raw[i+1]>='0'&&raw[i+1]<='9')i++
    const length=i-start+1,next=raw[i+1]
    check(next!=='.'&&next!=='e'&&next!=='E'&&
      (length<limit.length||length===limit.length&&raw.slice(start,i+1)<=limit),'precision')
  }
  return JSON.parse(raw)
}

// Fingerprint the whole input, including types, bindings and literal evidence.
// Keep it outside the imported object. A JSON field cannot mark an import trusted.
export async function widthSource(value,format){
  const example=format==='sample'
  const raw=example?JSON.stringify(sample):value
  check(typeof raw==='string'&&raw.length&&encode(raw).length<=(format==='csv'?1024**2:maxSource),'length')
  const data=example?sample:format==='csv'?parseCSV(raw):parseWidthJSON(raw)
  check(data?.version===1&&plain(data.variants)&&(!data.method||data.method===method))
  const variants=Object.values(data.variants)
  check(variants.length>=2&&variants.length<=32)
  const seen=new Set(),units=new Set()
  if(data.unit!=null)units.add(data.unit)
  for(const variant of variants){
    check(plain(variant)&&text(variant.id)&&!seen.has(variant.id))
    seen.add(variant.id)
    if(variant.unit!=null)units.add(variant.unit)
    if(variant.rows!==undefined){
      check(Array.isArray(variant.rows)&&variant.rows.length<=4096)
      const inputs=new Set()
      for(const row of variant.rows){
        check(Array.isArray(row)&&row.length===2&&row.every(integer))
        const x=BigInt(row[0])
        check(!inputs.has(x),'duplicate')
        inputs.add(x)
      }
    }
    if(variant.files!=null){
      check(plain(variant.files)&&Object.keys(variant.files).length<=maxFiles)
      for(const [path,hash] of Object.entries(variant.files))check(text(path,2048)&&digest(hash))
    }
    // Enforce interpreter validation before a newly selected pair can render.
    compare(variant,variant,'0','0')
  }
  check(units.size<=1&&(!units.size||text([...units][0],24)))
  return {example,variants,unit:[...units][0]||(example?'px':''),
    platform:text(data.platform)?data.platform:'',method:text(data.method)?data.method:'',
    range:data.range,fingerprint:await sha(encode(raw))}
}

export function initialRange(source,a,b){
  const range=source.range
  const first=range?.lo??range?.[0],last=range?.hi??range?.[1]
  if(integer(first)&&integer(last)&&BigInt(first)<=BigInt(last)&&BigInt(last)-BigInt(first)<4096n){
    return [String(BigInt(first)),String(BigInt(last))]
  }
  let lo,hi
  for(const side of [a,b])for(const [x] of source.variants[side].rows||[]){
    const value=BigInt(x)
    if(lo===undefined||value<lo)lo=value
    if(hi===undefined||value>hi)hi=value
  }
  if(lo===undefined)return ['0','255']
  return [String(lo),String(hi-lo>=4096n?lo+4095n:hi)]
}

export function selectRow(rows,current,command){
  const at=rows.findIndex(r=>r.input===current)
  if(command==='first')return rows.find(r=>r.kind==='different')?.input
  const kind=command==='equal'?'equal':'different'
  for(let i=1;i<=rows.length;i++){
    const row=rows[(at+i)%rows.length]
    if(row.kind===kind)return row.input
  }
}

// A position never contains user paths or identifiers. Indices are interpreted
// only against the same fingerprint and only within the parser’s domain limit.
const siteLabels={
  call:['Call','Вызов'],entry:['Function','Функция'],use:['Return use','Использование результата'],
  'caller-code':['Caller pseudocode','Псевдокод вызова'],'library-code':['Library pseudocode','Псевдокод библиотеки']
}
const hasListing=(left,right)=>!!(safeField(left.evidence?.listing)||safeField(right.evidence?.listing))
const hasStep=(row,index)=>Number.isInteger(index)&&index>=0&&index<Math.max(row.traceA.length,row.traceB.length)
export function positionLink(source,p){
  const parts=['rmx-width','1',source.fingerprint,p.a,p.b,p.lo,p.hi,p.input]
  if(typeof p.step==='string'&&Object.hasOwn(siteLabels,p.step))parts.push(p.step)
  else if(Number.isInteger(p.step)&&p.step>=0&&p.step<32)parts.push('step-'+p.step)
  return parts.join('/')
}
export function readPosition(source,link){
  const parts=typeof link==='string'?link.trim().split('/'):[]
  const [kind,version,key,x,y,lo,hi,input,anchor]=parts
  if((parts.length!==8&&parts.length!==9)||kind!=='rmx-width'||version!=='1'||key!==source.fingerprint||
      ![x,y,lo,hi,input].every(integer))return null
  const a=Number(x),b=Number(y)
  const left=source.variants[a],right=source.variants[b]
  if(a===b||!left||!right||BigInt(lo)>BigInt(input)||
      BigInt(input)>BigInt(hi)||BigInt(hi)-BigInt(lo)>=4096n)return null
  const pos={a,b,lo,hi,input}
  if(anchor===undefined)return pos
  if(!hasListing(left,right))return null
  if(Object.hasOwn(siteLabels,anchor))return {...pos,step:anchor}
  if(!/^step-(0|[1-9]\d?)$/.test(anchor))return null
  const step=Number(anchor.slice(5))
  return hasStep(compare(left,right,input,input).rows[0],step)?{...pos,step}:null
}

// The private quote and the public position are separate. A match in a new
// listing can only show a proposed line, never validate the old position.
const rva=value=>typeof value==='string'&&/^0x[a-f0-9]{1,16}$/i.test(value)
const isLiteral=value=>typeof value==='string'&&value.length<=800&&value.trim()&&!/[\r\n]/.test(value)
function cleanQuote(q){
  if(!plain(q)||!['A','B'].includes(q.side)||!['caller','callee'].includes(q.role)||
      !Number.isInteger(q.line)||q.line<1||q.line>maxSource||!isLiteral(q.literal)||
      !digest(q.callerModule)||!digest(q.calleeModule)||q.callerModule===q.calleeModule||
      !rva(q.callRva)||!rva(q.entryRva))return null
  return {side:q.side,role:q.role,line:q.line,literal:q.literal,callerModule:q.callerModule,
    calleeModule:q.calleeModule,callRva:q.callRva,entryRva:q.entryRva}
}

export function savedPositions(storage){
  try{
    const value=JSON.parse((storage??localStorage).getItem(recordKey))
    if(value?.version===1&&Array.isArray(value.items))
      return value.items.filter(row=>typeof row?.link==='string'&&/^rmx-width\/1\/[a-f0-9]{64}\//.test(row.link)
        &&typeof row.note==='string'&&row.note.length<=800).slice(0,32).map(({link,note,quote})=>{
          const original=cleanQuote(quote)
          return original?{link,note,quote:original}:{link,note}
        })
  }catch{/* Opening a comparison must work even without preferences. */}
  return []
}

export function storePosition(items,link,note,storage,quote){
  const prior=items.find(row=>row.link===link)?.quote
  const original=cleanQuote(prior??quote)
  check(!(prior&&quote)&&(!(prior??quote)||original),'quote')
  const next=[original?{link,note,quote:original}:{link,note},...items.filter(row=>row.link!==link)]
  const content=JSON.stringify({version:1,items:next})
  check(note.length<=800&&next.length<=32&&encode(content).length<8192,'full')
  storage.setItem(recordKey,content)
  return next
}

export async function folderFiles(files,active=()=>true){
  check(files.length>0&&files.length<=maxFiles,'count')
  const out=[]
  for(const file of files){
    check(active(),'cancel')
    const path=file.webkitRelativePath?.split('/').slice(1).join('/')||file.name
    check(text(path,2048),'path')
    if(file.size>maxFile){out.push({name:path,size:file.size,skipped:true});continue}
    const data=await file.arrayBuffer()
    check(active(),'cancel')
    check(file.size===data.byteLength,'read')
    const hash=await sha(data)
    check(active(),'cancel')
    out.push({name:path,size:file.size,hash})
  }
  return out
}

export async function projectFiles(api,path,signal){
  check(/^\/deep\/[a-f0-9]{32}$/.test(path))
  const entries=[]
  let cursor=''
  do{
    check(!signal.aborted,'cancel')
    const page=await api(path+'/modules?limit=100'+(cursor?'&cursor='+encodeURIComponent(cursor):''),{signal})
    check(!signal.aborted,'cancel')
    check(Array.isArray(page?.items)&&page.items.length<=100)
    check(page.total<=maxFiles&&(!page.next||page.items.length),'count')
    for(const item of page.items){
      check(digest(item.sha256)&&text(item.name,2048)&&entries.length<maxFiles)
      entries.push({name:item.name,id:item.id,size:item.size,hash:item.sha256.toLowerCase(),
        architecture:[item.format,item.architecture].filter(Boolean).join(' · ')})
    }
    cursor=page.next
    if(!cursor)check(entries.length===page.total)
  }while(cursor)
  return entries
}

// Never infer that a same-named file is a match. Duplicate digests have no
// unambiguous location unless one exact relative path also matches.
export function checkFiles(variant,actual){
  const expected=Object.entries(variant.files||{})
  const results=[]
  const used=new Set()
  for(const [name,raw] of expected){
    const hash=raw.toLowerCase()
    if(!actual){results.push({name,hash,state:'declared'});continue}
    const same=actual.filter(x=>x.name===name)
    const equal=actual.filter(x=>x.hash===hash)
    const candidates=same.length?same:equal
    const item=candidates.length===1?candidates[0]:null
    const state=!candidates.length?'missing':!item||used.has(item)?'ambiguous':
      item.skipped?'skipped':item.hash!==hash?'changed':item.name===name?'verified':'renamed'
    if(item)used.add(item)
    results.push({name,hash,state,item})
  }
  const stale=!!actual&&results.some(x=>!['verified','renamed'].includes(x.state))
  for(const item of actual||[])if(!used.has(item))
    results.push({name:item.name,hash:item.hash,state:item.skipped?'skipped':'extra',item})
  return {results,stale,bound:!!actual&&expected.length>0&&!stale}
}

// Assign identical modules first. Names only suggest a possible replacement.
// An alternative must remain visible even if a preceding row can use it.
export function matchInventory(left,right){
  const available=new Set(right)
  const rows=left.map(a=>({a,b:null,state:'missing'}))
  for(const exact of [true,false]){
    const pending=rows.filter(row=>!row.b&&row.state==='missing')
    const same=(a,b)=>exact?a.hash===b.hash:a.name===b.name&&a.architecture===b.architecture
    const choices=pending.map(({a})=>[...available].filter(b=>same(a,b)))
    const uses=new Map()
    for(const list of choices)for(const b of list)uses.set(b,(uses.get(b)||0)+1)
    pending.forEach((row,i)=>{
      const items=choices[i]
      if(items.length>1||uses.get(items[0])>1){
        row.state='ambiguous'
        row.alternatives=items
      }else if(items.length===1){
        row.b=items[0]
        row.state=!exact?'candidate':row.a.name===row.b.name?'verified':'renamed'
        available.delete(row.b)
      }
    })
  }
  for(const b of available)rows.push({a:null,b,state:'extra'})
  return rows
}

const issues={
  'unsupported-model':['The arithmetic model is unsupported.','Эта модель вычисления не поддерживается.'],
  'model-conflict':['The model disagrees with observations.','Модель расходится с наблюдениями.'],
  'missing-model':['A calculation is missing. The cause is unknown.','Нет одного из вычислений. Причина неизвестна.'],
  'incomplete-observations':['Some inputs have no paired observations.','Для части входов нет парных наблюдений.'],
  'unverified-link':['The path to the result has not been verified.','Путь до результата не подтверждён.'],
  precision:['Use integers in JSON without fractions or exponents. Quote integers beyond ±9007199254740991.',
    'Записывайте целые числа в JSON без дробной части и экспоненты. За пределами ±9007199254740991 используйте десятичные строки.'],
  length:['Choose a nonempty JSON up to 2 MiB or CSV up to 1 MiB.','Выберите непустой JSON до 2 МиБ или CSV до 1 МиБ.'],
  duplicate:['A build has multiple results for the same input.','У сборки несколько результатов для одного входа.'],
  count:['Choose 1–512 files per side. For larger projects use Deep Analysis.','Выберите от 1 до 512 файлов на сторону. Для больших проектов используйте глубокий анализ.'],
  full:['Notes are full. Remove an old entry or shorten your note.','Для заметки не хватает места. Удалите старую запись или сократите текст.'],
  quote:['Keep the saved quotation or remove the saved note first.','Сохранённую цитату нельзя заменить. Сначала удалите заметку.'],
  range:['Enter an inclusive range of 1–4,096 integers supported by both sides.','Укажите от 1 до 4096 целых чисел, допустимых для обеих сторон.'],
  link:['Reopen the same data to use this position.','Чтобы открыть эту позицию, выберите те же данные.'],
  shape:['Use version 1 JSON or CSV with build,input,output,unit and at least two builds.','Нужен JSON версии 1 или CSV с колонками build,input,output,unit и хотя бы двумя сборками.'],
  read:['Could not verify these files. Select them again.','Не удалось сверить файлы. Выберите их ещё раз.'],
  projects:['Could not verify this project pair. Reopen the projects and try again.','Не удалось сверить проекты. Откройте их заново и повторите попытку.'],
  write:['Could not save. Check the local profile or try again.','Не удалось сохранить. Проверьте локальный профиль или повторите попытку.']
}
const fileStates={
  declared:['Declared','Заявлено'],missing:['Missing','Отсутствует'],ambiguous:['Ambiguous','Неоднозначно'],
  changed:['Bytes changed','Байты изменены'],skipped:['Over 64 MiB','Больше 64 МиБ'],extra:['Unbound','Без привязки'],
  verified:['SHA-256 matches','SHA-256 совпадает'],renamed:['Same bytes, other name','Те же байты, другое имя']
}
const safeField=value=>typeof value==='string'?value:''
const operations={mul:'×',add:'+',div:'÷',sub:'−',shl:'<<',shr:'>>',and:'&',or:'|',xor:'^'}
const stepLabel=step=>Array.isArray(step)&&typeof step[0]==='string'?
  [Object.hasOwn(operations,step[0])?operations[step[0]]:step[0],integer(step[1])?step[1]:''].join(' '):'—'

function pair(source,a,b){
  const [lo,hi]=initialRange(source,a,b)
  const result=compare(source.variants[a],source.variants[b],lo,hi)
  return {a,b,lo,hi,input:result.first??lo}
}

export async function readModels(api,ids,signal){
  check(ids.length===2&&ids[0]!==ids[1]&&ids.every(id=>/^[a-f0-9]{32}$/.test(id)),'projects')
  const result=[]
  for(const id of ids){
    check(!signal.aborted,'cancel')
    const data=await api('/deep/'+id+'/integer-models',{signal})
    check(!signal.aborted&&data?.projectId===id&&Array.isArray(data.variants)&&data.variants.length<=12,'projects')
    check(data.variants.every(v=>text(v?.id)&&text(v.label,2048))&&
      new Set(data.variants.map(v=>v.id)).size===data.variants.length,'projects')
    result.push(data)
  }
  return result
}

export async function indexedSource(models,picked,observations,mapping){
  check(models.length===2&&models[0].projectId!==models[1].projectId,'projects')
  if(observations)check(mapping.length===2&&mapping[0]!==mapping[1]&&
      mapping.every(key=>Object.hasOwn(observations.variants,key)),'shape')
  const variants=models.map((data,i)=>{
    const selected=data.variants.find(v=>v.id===picked[i])
    check(selected&&selected.model&&selected.evidence?.link?.status==='linked','projects')
    return {...selected,id:data.projectId.slice(0,8)+' · '+selected.id+' · '+(i+1),
      project:data.projectId,profile:data.profile,revision:data.revision,
      observedID:observations?mapping[i]:undefined,rows:observations?.variants[mapping[i]]?.rows}
  })
  const input=JSON.stringify({version:1,method,unit:observations?.unit,variants:{left:variants[0],right:variants[1]}})
  const source=await widthSource(input,'json')
  return {...source,indexed:true,projects:models.map(r=>'/deep/'+r.projectId),
    partial:models.some(r=>r.partial),picked,snapshot:modelSnapshot(models,picked)}
}

export function modelSnapshot(models,picked){
  return JSON.stringify(models.map((data,i)=>[data.projectId,data.profile,data.revision,
    data.variants.find(r=>r.id===picked[i])]))
}

// The engine emits two blocks of pseudocode followed by instruction rows.
// Keep the literal strings intact and decline ambiguous or clipped boundaries.
const instructions=raw=>raw.matchAll(/^0x([a-f0-9]{1,16})  .*$/gim)
function listingSections(evidence){
  const raw=safeField(evidence?.listing),runs=[]
  for(const line of instructions(raw)){
    const previous=runs.at(-1)
    if(!previous||!/^\r?\n$/.test(raw.slice(previous.end,line.index))){
      if(runs.length===2)return null
      runs.push({start:line.index})
    }
    runs.at(-1).end=line.index+line[0].length
  }
  const [caller,callee]=runs
  const separator=callee&&raw.slice(caller.end,callee.start).match(/^(?:\r?\n){2}/)
  if(!separator)return null
  caller.codeStart=0
  callee.codeStart=caller.end+separator[0].length
  caller.pseudo=raw.slice(0,caller.start).replace(/\r?\n$/,'')
  callee.pseudo=raw.slice(callee.codeStart,callee.start).replace(/\r?\n$/,'')
  return {caller,callee}
}

// An address may appear in both images. Search only the selected module.
export function listingLocation(evidence,step){
  const {link,anchors,callerBase,calleeBase}=evidence||{}
  const sections=listingSections(evidence)
  if(!sections)return null
  if(step==='caller-code'||step==='library-code'){
    const {codeStart,pseudo}=step==='caller-code'?sections.caller:sections.callee
    return pseudo.trim()?{start:codeStart,end:codeStart+pseudo.length}:null
  }
  const inCaller=step==='call'||step==='use'
  const offset=step==='call'?link?.callRva:step==='use'?link?.useRva:
    step==='entry'?link?.entryRva:anchors?.[step]?.rva
  const base=inCaller?callerBase:calleeBase
  if(!rva(base)||!rva(offset))return null
  const target=BigInt(base)+BigInt(offset)
  const run=inCaller?sections.caller:sections.callee
  let selected=null
  for(const line of instructions(evidence.listing.slice(run.start,run.end))){
    if(BigInt('0x'+line[1])!==target)continue
    if(selected)return null
    selected={start:run.start+line.index,end:run.start+line.index+line[0].length}
  }
  return selected
}

// The engine emits caller pseudocode + instructions and then callee pseudocode
// + instructions. Require both unique anchors and a real boundary between the
// two sections. Never guess which module owns a duplicated or clipped listing.
function quoteRows(variant){
  const e=variant?.evidence,link=e?.link,raw=safeField(e?.listing)
  if(!raw||raw.length>16384||link?.status!=='linked'||!plain(variant.files))return []
  const names=Object.values(variant.files)
  const {callerModule,calleeModule,callRva,entryRva}=link
  if(![callerModule,calleeModule].every(hash=>digest(hash)&&names.includes(hash)&&
      names.filter(v=>safeField(v).toLowerCase()===hash.toLowerCase()).length===1)||
      callerModule.toLowerCase()===calleeModule.toLowerCase()||!rva(callRva)||!rva(entryRva)||
      (e.site!=null&&e.site!==callRva))return []
  const call=listingLocation(e,'call'),entry=listingLocation(e,'entry')
  if(!call||!entry||call.start>=entry.start)return []
  const lines=[...raw.matchAll(/([^\r\n]*)(?:\r\n?|\n|$)/g)]
  let end=lines.findIndex(m=>m.index===call.start)
  if(end<0)return []
  while(end+1<lines.length&&/^0x[a-f0-9]{1,16}  /i.test(lines[end+1][1]))end++
  if(lines[end].index>=entry.start||lines[end+1]?.[1].trim()!=='')return []
  return lines.flatMap(({1:literal,index:start},i)=>isLiteral(literal)?[{
    line:i+1,role:i<=end?'caller':'callee',start,end:start+literal.length,literal
  }]:[])
}

export function quoteLine(variant,side,line){
  const chosen=quoteRows(variant).find(row=>row.line===line)
  return chosen?cleanQuote({...variant.evidence.link,...chosen,side}):null
}

// Suggest only one consistent identifier substitution in a statement.
// Never normalize the stored text. Calls, literals, qualifiers, numbers,
// operators and instructions must not turn into a "rename" by token stripping.
function changedIdentifier(before,after){
  const words=/\b[A-Za-z_]\w*\b/g
  const excluded=/^(?:if|else|do|for|while|goto|switch|case|break|continue|default|return|sizeof|volatile|const|static|extern|struct|enum|union|inline|typedef)$/
  if(!before.trimEnd().endsWith(';')||/["'#]|\/[/*]|->|\./.test(before+after)||
      before.replace(words,'@')!==after.replace(words,'@'))return false
  const a=[...before.matchAll(words)],b=[...after.matchAll(words)]
  if(a.length!==b.length)return false
  let oldName,newName
  for(let i=0;i<a.length;i++){
    const x=a[i][0],y=b[i][0]
    if(x===y)continue
    if([x,y].some(v=>excluded.test(v)||/^[A-Z_]+$/.test(v))||
        /^\s*\(/.test(before.slice(a[i].index+x.length))||
        (oldName&&(x!==oldName||y!==newName)))return false
    oldName=x;newName=y
  }
  return !!oldName&&a.length>=2&&!a.some(m=>m[0]===newName)&&!b.some(m=>m[0]===oldName)
}

// The original line number is meaningful only if the complete input and
// ordered pair still match. Every other result is a review of the displayed
// listings, independent from readPosition and from the exported calculation.
export function reviewQuote(quote,variants,samePair=false){
  const q=cleanQuote(quote)
  const candidates=[]
  let count=0,locations=0
  if(q)for(const [i,variant] of variants.entries()){
    const side='AB'[i],link=variant.evidence?.link
    if((samePair&&side!==q.side)||!link||
        !['callerModule','calleeModule','callRva','entryRva'].every(k=>link[k]===q[k]))continue
    const rows=quoteRows(variant)
    if(!rows.length)continue
    locations++
    for(const row of rows){
      if(row.role!==q.role||(samePair&&row.line!==q.line))continue
      const exact=q.literal===row.literal
      if(!exact&&(samePair||!changedIdentifier(q.literal,row.literal)))continue
      count++
      if(candidates.length<5)candidates.push({...row,side,exact})
    }
  }
  const state=!locations?'unbound':!count?'missing':count>1||locations>1?'ambiguous':
    !candidates[0].exact?'changed':!samePair&&(!/[a-z_]\w*/i.test(q.literal)||q.literal.trim().length<5)?'weak':'exact'
  return {state,count,candidates}
}

export function createWidthPanel(React,{t,download,deepLabel}){
  const {createElement:h,useEffect,useMemo,useRef,useState}=React
  const tag=(name,props)=>({'data-width':name,...props})
  const button=(id,name,onClick,props)=>h('button',tag(id,{type:'button',onClick,...props}),name)
  const line=(...children)=>h('div',{className:'rmw-line'},...children)
  const hint=(...children)=>h('small',{className:'rmw-hint'},...children)
  const issue=(code,fallback='shape')=>t(...(Object.hasOwn(issues,code)?issues[code]:issues[fallback]))
  const directions=t('CSV columns','Столбцы CSV')+' · build,input,output,unit'
  const quantity=(value,unit)=>value==null?'—':[value,unit].filter(Boolean).join(' ')
  const pick=(e,use,multiple=false)=>{
    const files=Array.from(e.target.files||[])
    e.target.value=''
    if(files.length)use(multiple?files:files[0])
  }

  function FolderPair({api,ready}){
    const [plans,setPlans]=useState([null,null])
    const [error,fail]=useState('')
    const [progress,update]=useState(null)
    const [jobs,show]=useState(null)
    const [pausing,pause]=useState(false)
    const current=useRef(),pickers=useRef([])
    useEffect(()=>()=>current.current?.abort(),[])
    function choose(i,files){
      if(current.current)return
      try{
        const plan=prepareFiles(files)
        setPlans(previous=>previous.map((item,n)=>i===n?plan:item));fail('')
      }catch{
        setPlans(previous=>previous.map((item,n)=>i===n?null:item))
        fail(t('Check the folder for empty input, duplicate paths or unsupported names.',
          'Проверьте, что в папке есть данные и нет повторяющихся путей или неподдерживаемых имён.'))
      }
    }
    async function submit(){
      if(current.current||!plans.every(Boolean))return
      const controller=current.current=new AbortController()
      const {signal}=controller
      fail('');update({side:0})
      try{
        const pair=await queueBuildFolders({api,plans,signal,update})
        if(!signal.aborted){show(pair);setPlans([null,null])}
      }catch(e){
        fail(e.cancelError?t('Cancellation unconfirmed. Check Deep Analysis.','Остановка не подтверждена. Проверьте глубокий анализ.'):
          signal.aborted?t('Import stopped. Already copied files stay in the library.','Импорт остановлен. Скопированные файлы остались в библиотеке.'):
          e.deepProblem==='space'||e.status===507?t('Keep 8 GiB free for the local index.','Оставьте 8 ГиБ для локального индекса.'):
          t('Could not finish the import. Verify the saved projects and available disk space.',
            'Импорт не завершён. Проверьте сохранённые проекты и свободное место.'))
      }finally{current.current=null;update(null)}
    }
    const working=job=>['queued','running'].includes(job.status)
    useEffect(()=>{
      if(!jobs||pausing)return
      if(!jobs.some(working)){
        if(jobs.every(j=>j.status==='complete'))ready(jobs)
        return
      }
      const controller=new AbortController()
      const {signal}=controller
      const timer=setTimeout(async()=>{
        try{
          const next=[]
          for(const job of jobs){
            if(signal.aborted)return
            const state=working(job)?await api(projectURL(job.id),{signal}):job
            check(state?.id===job.id)
            next.push(state)
          }
          if(!signal.aborted)show(next)
        }catch{if(!signal.aborted)fail(t('Status unavailable. Check the saved projects.','Статус недоступен. Проверьте сохранённые проекты.'))}
      },500)
      return ()=>{controller.abort();clearTimeout(timer)}
    },[jobs,pausing])
    async function stop(){
      if(pausing)return
      pause(true)
      try{
        const next=[]
        for(const job of jobs){
          const path=projectURL(job.id)
          let state=job
          if(working(job)){
            try{state=await post(api,path+'/pause')}
            catch{state=await api(path)}
          }
          check(state?.id===job.id&&!working(state))
          next.push(state)
        }
        show(next)
      }catch{fail(t('Pause unconfirmed. Check Deep Analysis.','Пауза не подтверждена. Проверьте глубокий анализ.'))}
      finally{pause(false)}
    }
    if(jobs)return h('section',{className:'rmw-projects'},
      h('h3',null,t('Two saved builds','Две сохранённые сборки')),
      h('div',{role:'status'},...jobs.map((j,i)=>h('div',tag('job-'+'ab'[i],{key:j.id}),
        j.name,' · ',deepLabel(j.status,t),' · ',deepLabel(j.phase,t),' · ',j.successful,' / ',j.known))),
      hint(t('You can close this panel. Indexing will continue in Deep Analysis.',
        'Панель можно закрыть. Индексация продолжится в разделе глубокого анализа.')),
      error&&h('p',{role:'alert',className:'rmw-warning'},error),
      jobs.some(working)?button('pause-pair',t('Pause both','Приостановить обе'),stop,{disabled:pausing}):
        button('review-pair',t('Review saved projects','Открыть сохранённые проекты'),()=>ready(jobs)))
    return h('section',{className:'rmw-projects'},
      h('h3',null,t('Choose one folder per build','Выберите папку каждой сборки')),
      hint(t('Include each program and its libraries. Studio stores local copies and indexes one build at a time with a 900 MiB Java heap. It never runs these files.',
        'Добавьте программу с библиотеками. Studio сохранит локальные копии и проиндексирует сборки по очереди с лимитом кучи Java 900 МиБ. Файлы не запускаются.')),
      h('div',{className:'rmw-pair'},...plans.map((plan,i)=>{
        const side='ab'[i]
        return h('section',{key:i,className:'rmw-identity'},
          h('input',tag('folder-input-'+side,{type:'file',hidden:true,multiple:true,webkitdirectory:'',
            ref:el=>{pickers.current[i]=el},onChange:e=>pick(e,files=>choose(i,files),true)})),
          button('folder-pick-'+side,'AB'[i]+' · '+t('Choose folder','Выбрать папку'),
            ()=>pickers.current[i].click(),{disabled:!!progress}),
          plan&&h('div',null,h('strong',null,plan.name),hint(plan.files.length,' ',t('files','файл(ов)'),' · ',plan.bytes,' B'),
            h('details',null,h('summary',null,t('Selection','Выбор')),
              ...plan.entries.slice(0,20).map(e=>h('div',{key:e.path},e.path,' · ',e.size,' B')),
              plan.files.length>20&&hint('+',plan.files.length-20))))
      })),
      error&&h('p',{role:'alert',className:'rmw-warning'},error),
      progress?line(h('span',{role:'status'},t('Importing','Импорт'),' · ','AB'[progress.side],' · ',
        progress.progress?.index??0,' / ',plans[progress.side].files.length),
        button('stop-transfer',t('Stop import','Остановить импорт'),()=>current.current?.abort())):
        button('index-pair',t('Index both builds','Индексировать обе сборки'),submit,{disabled:!plans.every(Boolean),className:'primary'}))
  }

  function Inventory({pair,models}){
    const [limit,more]=useState(12)
    const list=useMemo(()=>pair&&matchInventory(...pair),[pair])
    if(!pair)return hint(t('Inventory preview unavailable. Inspect all files in Deep Analysis.',
      'Предварительная опись недоступна. Все файлы можно посмотреть в глубоком анализе.'))
    const module=(item,i)=>{
      if(!item)return h('div',null,'—')
      const links=models[i].variants.map(v=>v.evidence?.link)
      const roles=[]
      if(links.some(l=>l?.callerModule===item.hash))roles.push(t('caller','вызывающий модуль'))
      if(links.some(l=>l?.calleeModule===item.hash))roles.push(t('supplier','поставщик'))
      return h('section',{className:'rmw-identity'},h('b',null,'AB'[i],' · ',item.name),
        hint([item.architecture,...roles].join(' · ')),h('code',null,item.hash))
    }
    const same=list.filter(row=>['verified','renamed'].includes(row.state)).length
    return h('details',tag('module-pairs'),
      h('summary',null,t('Module matches','Сопоставление модулей'),' · ',same,' ',t('identical','идентичных'),' · ',
        list.length-same,' ',t('to review','для проверки')),
      ...models.map((model,i)=>h('code',{key:i},'AB'[i],' · ',safeField(model.profile)||'—')),
      hint(t('Name and architecture suggest a match. Only a matching SHA-256 confirms identical bytes.',
        'Имя и архитектура помогают найти пару. Идентичность байтов подтверждает совпадение SHA-256.')),
      ...list.slice(0,limit).map(({a,b,state,alternatives},i)=>h('div',{key:i,'data-match':state},
        h('strong',null,state==='candidate'?t('Same name and architecture, different bytes','Совпали имя и архитектура, байты различаются'):t(...fileStates[state])),
        alternatives&&hint(t('Possible matches','Возможные совпадения'),' · ',alternatives.map(x=>x.name).join(', ')),
        h('div',{className:'rmw-pair'},module(a,0),module(b,1)))),
      list.length>limit&&button('more-modules',t('Show more','Показать ещё'),()=>more(limit+12)))
  }

  function ProjectPicker({api,projects,open,queued}){
    const [available,library]=useState(null)
    const [ids,setIDs]=useState(()=>projects?.map(path=>path.slice(6))||['',''])
    const [models,result]=useState(null)
    const [inventory,inspect]=useState(null)
    const [picked,select]=useState(['',''])
    const [observations,observe]=useState(null)
    const [mapping,assign]=useState(['',''])
    const [error,fail]=useState('')
    const [busy,reading]=useState(false)
    const input=useRef(),current=useRef()
    const choose=(list,i,value)=>list.map((entry,j)=>i===j?value:entry)
    function task(){
      current.current?.abort()
      const controller=new AbortController()
      current.current=controller
      reading(true);fail('')
      return controller.signal
    }
    useEffect(()=>{
      const signal=task()
      api('/deep',{signal}).then(data=>{
        if(signal.aborted)return
        check(Array.isArray(data?.projects),'projects')
        library(data.projects.filter(p=>/^[a-f0-9]{32}$/.test(p?.id)&&text(p.name,256)))
        if(queued)read()
      }).catch(()=>{if(!signal.aborted)fail(issue('projects'))})
        .finally(()=>{if(!signal.aborted)reading(false)})
      return ()=>current.current?.abort()
    },[])
    async function read(){
      const signal=task()
      result(null);select(['','']);observe(null);assign(['','']);inspect(null)
      try{
        const pair=await readModels(api,ids,signal)
        try{
          const files=[]
          for(const id of ids)files.push(await projectFiles(api,projectURL(id),signal))
          if(!signal.aborted)inspect(files)
        }catch{/* An oversized module list stays in Deep Analysis. */}
        if(signal.aborted)return
        result(pair)
        select(pair.map(({variants})=>variants.length===1?variants[0].id:''))
      }catch{if(!signal.aborted)fail(issue('projects'))}
      finally{if(!signal.aborted)reading(false)}
    }
    async function attach(file){
      const signal=task()
      observe(null);assign(['',''])
      try{
        check(file.size>0&&file.size<=1024**2,'length')
        const parsed=parseCSV(await file.text())
        if(!signal.aborted)observe(parsed)
      }catch(e){if(!signal.aborted)fail(issue(e.message))}
      finally{if(!signal.aborted)reading(false)}
    }
    async function start(){
      const signal=task()
      try{
        const source=await indexedSource(models,picked,observations,mapping)
        if(!signal.aborted)open(source)
      }catch(e){if(!signal.aborted){fail(issue(e.message,'projects'));reading(false)}}
    }
    const enabled=models?.every(r=>r.variants.length)
    const ready=enabled&&picked.every(Boolean)&&(!observations||mapping.every(Boolean)&&mapping[0]!==mapping[1])
    const pickers=(kind,label,values,options,update)=>
      h('div',{className:'rmw-pair'},...[0,1].map(i=>h('label',{key:i},'AB'[i],' · ',label,
        h('select',tag(kind+'-'+'ab'[i],{value:values[i],disabled:busy,onChange:e=>update(choose(values,i,e.target.value))}),
          h('option',{value:''},t('Select…','Выберите…')),
          ...options(i).map(({id,label})=>h('option',{key:id,value:id,disabled:kind!=='model'&&values[1-i]===id},label))))))
    return h('section',{className:'rmw-projects'},
      h('h3',null,t('Compare saved Deep projects','Сравнить сохранённые проекты')),
      hint(t('Choose two projects with finished indexing. Studio reads their local call records and does not execute the programs.',
        'Выберите два проиндексированных проекта. Studio читает локальные записи о вызовах без запуска программ.')),
      available&&available.length<2?h('p',null,t('Use Deep Analysis → New build to import one folder per version.',
        'Добавьте по папке для каждой версии в разделе «Глубокий анализ → Новая сборка».')):
        available&&pickers('project',t('Project','Проект'),ids,
          ()=>available.map(p=>({id:p.id,label:p.name+' · '+p.id.slice(0,8)})),
          values=>{setIDs(values);result(null);observe(null);fail('')}),
      available?.length>=2&&line(button('read-projects',t('Find calculations','Найти вычисления'),read,
        {disabled:busy||ids[0]===ids[1]||ids.some(id=>!available.some(p=>p.id===id))})),
      busy&&line(h('span',{role:'status'},t('Reading local data…','Читаем локальные данные…')),
        button('stop-projects',t('Cancel','Отмена'),()=>{current.current?.abort();reading(false)})),
      error&&h('p',{role:'alert',className:'rmw-warning'},error),
      models&&h(Inventory,{models,pair:inventory}),
      ...(models||[]).map((data,i)=>data.partial&&h('p',{key:i,className:'rmw-warning'},'AB'[i],' · ',
        data.variants.length?t('Partial coverage. Only supported calls are listed.','Неполный охват. Показаны доступные вызовы.'):
          t(data.reason||'No verified integer calculation is available.',
            data.reason?.startsWith('Complete')?'Завершите анализ и связывание модулей.':
            'Нет поддерживаемых целочисленных вычислений с подтверждённой связью между модулями.'))),
      enabled&&pickers('model',t('Call and function','Вызов и функция'),picked,
        i=>models[i].variants,select),
      enabled&&hint(t('You choose the correspondence. Equal names do not prove that the operations are equivalent.',
        'Вы указываете соответствие. Совпадение имён не доказывает эквивалентность операций.')),
      enabled&&line(h('input',tag('observations',{ref:input,type:'file',hidden:true,accept:'.csv',onChange:e=>pick(e,attach)})),
        button('attach',t('Add observations · CSV','Добавить наблюдения · CSV'),()=>input.current.click(),{disabled:busy}),
        observations&&button('detach',t('Remove CSV','Убрать CSV'),()=>observe(null),{disabled:busy})),
      enabled&&observations&&pickers('observed',t('CSV build','Сборка в CSV'),mapping,
        ()=>Object.keys(observations.variants).map(id=>({id,label:id})),assign),
      enabled&&line(button('compare-projects',t('Compare outputs','Сравнить результаты'),start,
        {disabled:busy||!ready||!!error,className:'primary'})))
  }

  function Identity({variant,side,check:onCheck,inventory,ledger,busy,visit}){
    const input=useRef()
    const key=side.toLowerCase()
    const link=variant.evidence?.link
    const target=ledger.results.find(x=>x.hash===link?.calleeModule)?.item
    const canOpen=ledger.bound&&visit&&link?.status==='linked'&&digest(target?.id)&&
      /^0x(?:0|[1-9a-f][0-9a-f]{0,15})$/.test(safeField(link.entryRva))
    return h('section',{className:'rmw-identity'},
      line(h('strong',null,side,' · ',variant.id),
        h('input',tag('folder-'+key,{type:'file',ref:input,hidden:true,multiple:true,webkitdirectory:'',
          onChange:e=>pick(e,files=>onCheck(files),true)})),
        button('choose-'+key,t('Choose folder','Выбрать папку'),()=>input.current.click(),{disabled:busy}),
        inventory&&button('clear-'+key,t('Detach','Отвязать'),()=>onCheck(null),{disabled:busy})),
      !Object.keys(variant.files||{}).length&&hint(t('No module hashes in the input. This inventory is unbound.',
        'Во входных данных нет хешей модулей. Опись не привязана.')),
      ...ledger.results.map(({name,hash,state,item},i)=>h('div',{key:i,'data-match':state},
        h('b',null,name),h('span',null,' · ',t(...fileStates[state])),
        item?.name&&item.name!==name&&h('div',null,'→ ',item.name),
        item?.architecture&&hint(item.architecture),
        hash&&h('code',null,hash),state==='changed'&&h('code',null,'→ ',item.hash))),
      canOpen&&button('visit-'+key,t('Open declared function','Открыть указанную функцию'),
        ()=>visit({module:target.id,rva:link.entryRva})))
  }

  function StaticFacts({left,right,data}){
    const [a,b]=useMemo(()=>[left,right].map(v=>{
      const link=v.evidence?.link,sections=listingSections(v.evidence)
      const bytes=hash=>digest(hash)&&Object.values(v.files||{}).includes(hash)?hash.toLowerCase():null
      const address=value=>rva(value)?BigInt(value).toString(16):null
      return {caller:bytes(link?.callerModule),library:bytes(link?.calleeModule),
        call:address(link?.callRva),entry:address(link?.entryRva),use:address(link?.useRva),
        callerText:sections?.caller.pseudo,libraryText:sections?.callee.pseudo}
    }),[left,right])
    const facts=left.evidence||right.evidence?[
      ['caller',t('Caller bytes','Байты вызывающего модуля')],
      ['library',t('Library bytes','Байты библиотеки')],
      ['call',t('Call RVA','RVA вызова')],
      ['entry',t('Function placement · RVA','Размещение функции · RVA')],
      ['use',t('Return use RVA','RVA использования результата')],
      ['callerText',t('Caller pseudocode','Псевдокод вызывающей функции')],
      ['libraryText',t('Library pseudocode','Псевдокод функции библиотеки')]
    ]:[]
    const paired=data.rows.some(r=>r.origin==='observed')
    return h('dl',{className:'rmw-facts'},...facts.map(([key,name])=>
      h('div',{key},h('dt',null,name),h('dd',tag('fact-'+key),!a[key]?.trim()||!b[key]?.trim()?t('Unknown','Нет данных'):
        a[key]===b[key]?t('Same','Совпадает'):t('Different','Различается')))),
      h('div',null,h('dt',null,t('Observed differences / paired inputs','Различия в наблюдениях / общие входы')),
        h('dd',tag('fact-observed'),paired?data.different+' / '+(data.matched+data.different):
          t('No paired observations','Нет парных наблюдений'))))
  }

  function QuotePicker({left,right,attach}){
    const [selected,choose]=useState('')
    const [open,toggle]=useState(false)
    const groups=useMemo(()=>open?[left,right].map(quoteRows):null,[open,left,right])
    if(!left.evidence?.listing&&!right.evidence?.listing)return null
    const [side,n]=selected.split('/')
    const index=side==='A'?0:1
    const row=groups?.[index].find(r=>r.line===Number(n))
    return h('details',tag('quote-picker',{onToggle:e=>toggle(e.currentTarget.open)}),
      h('summary',null,t('Quote a listing line · optional','Цитата из листинга · по желанию')),
      groups&&!groups.some(rows=>rows.length)?hint(t(
        'Quotations need a bounded listing with distinct call and function addresses and both module hashes.',
        'Для цитаты нужны короткий листинг, однозначные адреса вызова и функции и хеши обоих модулей.')):
      hint(t('Only the selected line is copied. Empty lines and lines over 800 characters are omitted.',
        'Копируется только выбранная строка. Пустые строки и строки длиннее 800 символов пропущены.')),
      groups?.some(rows=>rows.length)&&h('select',tag('quote-line',{value:selected,onChange:e=>choose(e.target.value),
        'aria-label':t('Choose a line from A or B','Выберите строку из A или B')}),
        h('option',{value:''},t('Choose a line…','Выберите строку…')),
        ...groups.map((rows,i)=>rows.length?h('optgroup',{key:i,label:'AB'[i]+' · '+[left,right][i].id},
          ...rows.map(r=>h('option',{key:r.line,value:'AB'[i]+'/'+r.line},
            'AB'[i],' · ',r.line,' · ',r.literal.slice(0,100)))):null)),
      row&&h('pre',tag('quote-preview'),row.literal),
      row&&button('quote-attach',t('Add to draft','Добавить в черновик'),
        ()=>attach(quoteLine([left,right][index],side,row.line))))
  }

  const quoteStates={
    exact:['Exact text · same module hashes and RVAs','Дословное совпадение · те же хеши модулей и RVA'],
    changed:['Possible match · one identifier differs. Check the text manually.',
      'Возможная привязка · изменился один идентификатор. Сверьте текст вручную.'],
    weak:['Weak match · too little text to identify the line.','Слабое совпадение · слишком мало текста для привязки строки.'],
    ambiguous:['Ambiguous · multiple lines or bindings. No automatic choice.',
      'Неоднозначно · несколько строк или привязок. Автоматического выбора нет.'],
    missing:['Same module hashes and RVAs · no matching line.','Те же хеши модулей и RVA · подходящая строка не найдена.'],
    unbound:['Cannot verify the original modules, call and function in this pair.',
      'В этой паре не удалось подтвердить исходные модули, вызов и функцию.']
  }
  function QuoteReview({quote,left,right,samePair,blocked,jump}){
    const [open,show]=useState(false)
    const review=useMemo(()=>!blocked&&open?reviewQuote(quote,[left,right],samePair):null,
      [quote,left,right,samePair,blocked,open])
    return h('section',tag('quotation'),
      hint(t('Original quotation','Исходная цитата'),' · ',quote.side,' · ',t('Line ','Строка '),quote.line,
        ' · ',t('Call ','Вызов '),quote.callRva,' → ',t('Function ','Функция '),quote.entryRva),
      h('pre',tag('quote-original'),quote.literal),
      button('quote-check',open?t('Hide matches','Скрыть совпадения'):t('Check current listings','Сверить с текущими листингами'),
        ()=>show(!open),{disabled:blocked,'aria-expanded':!!review}),
      review&&h('div',tag('quote-review',{'data-state':review.state}),
        h('strong',{role:'status'},t(...quoteStates[review.state])),
        !samePair&&hint(t('This check uses the displayed module and address records. The saved position and original text stay unchanged.',
          'Сверка по указанным модулям и адресам. Сохранённая позиция и исходный текст остаются прежними.')),
        review.count>review.candidates.length&&hint(t('Showing the first five of ','Первые пять из '),review.count),
        ...review.candidates.map(c=>h('div',tag('quote-candidate',{key:c.side+c.line}),
          line(button('quote-show',t('Inspect ','Посмотреть ')+c.side+' · '+t('line ','строка ')+c.line,()=>jump({...c})),
            hint(c.exact?t('Literal text','Текст совпадает'):t('Text changed','Текст изменился'))),
          h('pre',null,c.literal)))))
  }

  function Evidence({variant,side,step}){
    const data=variant.evidence||{}
    const link=data.link
    const marker=useRef()
    const quotation=typeof step==='object'
    const where=useMemo(()=>quotation?(step.side===side?step:null):listingLocation(data,step),[variant,step])
    const raw=safeField(data.listing)
    useEffect(()=>{
      const mark=marker.current
      if(!mark)return
      const box=mark.parentElement
      box.scrollTop=mark.offsetTop-box.clientHeight/2
      box.scrollLeft=0
      if(quotation)mark.focus({preventScroll:true})
    },[where])
    return h('section',null,
      h('h4',null,side,' · ',variant.id),
      safeField(variant.label)&&h('p',null,variant.label),
      safeField(variant.observedID)&&hint(t('CSV mapping · ','Сборка в CSV · '),variant.observedID),
      safeField(data.architecture)&&hint(data.architecture),
      safeField(variant.profile)&&hint(variant.profile),
      link?.parameterView==='arm64-x0-low32'&&hint(t(
        'The caller writes x0. The library reads w0. Enter the low 32 bits as an unsigned number.',
        'Вызов передаёт x0. Библиотека читает w0. Введите младшие 32 бита как беззнаковое число.')),
      safeField(data.origin)&&hint(data.origin),
      (safeField(data.caller)||safeField(data.callee))&&h('code',null,
        safeField(data.caller)||'—',' → ',safeField(data.callee)||'—'),
      safeField(data.site)&&h('code',null,data.site),
      link&&h('div',null,t('Caller RVA','RVA вызова'),' ',safeField(link.callRva)||'—',' → ',
        t('Entry RVA','RVA входа'),' ',safeField(link.entryRva)||'—'),
      safeField(link?.useRva)&&h('code',null,t('Return used at caller RVA ','Возврат использован в вызывающем модуле по RVA '),
        link.useRva,integer(link.useSlot)?' · '+t('slot ','позиция ')+link.useSlot:''),
      raw&&!where&&!quotation&&hint(step==='caller-code'||step==='library-code'?
        t('No distinct pseudocode section.','Не удалось отделить псевдокод.'):data.anchors?.[step]?.opcode==='identity'?
        t('No instruction for this normalized identity.','Тождественному шагу не соответствует отдельная инструкция.'):
        t('No unique instruction at this location.','Для этой позиции нет однозначной инструкции.')),
      raw&&h('pre',tag('listing-'+side),where?[
        raw.slice(0,where.start),h('mark',{key:'match',ref:marker,tabIndex:quotation?-1:undefined},raw.slice(where.start,where.end)),raw.slice(where.end)
      ]:raw),
      safeField(data.source)&&h('details',null,h('summary',null,t('Source','Исходный код')),h('pre',null,data.source)),
      variant.rows?.length?h('details',null,h('summary',null,t('Original observations','Исходные наблюдения'),' · ',variant.rows.length),
        h('pre',null,'input,output\n',variant.rows.map(pair=>pair.join(',')).join('\n'))):
        hint(t('No imported observations.','Нет импортированных наблюдений.')))
  }

  function Trace({left,right,row,jump,step}){
    const n=Math.max(row.traceA.length,row.traceB.length)
    const aligned=left.model?.bits===right.model?.bits&&left.model?.signed===right.model?.signed&&
      row.traceA.length===row.traceB.length&&row.traceA.every((_,i)=>left.model.steps[i][0]===right.model.steps[i][0])
    const first=aligned?row.traceA.findIndex((v,i)=>row.traceB[i]!==v):-1
    const again=first<0?-1:row.traceA.findIndex((v,i)=>i>first&&row.traceB[i]===v)
    const model=(v,trace)=>trace.length?(v.model.signed?'i':'u')+v.model.bits:'—'
    const cell=(v,steps,i)=>{
      const anchor=v.evidence?.anchors?.[i]
      return h('td',null,steps[i]!=null?h('code',null,stepLabel(v.model.steps[i]),' → ',steps[i]):'—',
        steps[i]!=null&&anchor?.opcode==='identity'&&hint(t('Identity · no instruction','Тождество · без инструкции')),
        steps[i]!=null&&safeField(anchor?.rva)&&hint(safeField(anchor.opcode),' · RVA ',anchor.rva))
    }
    if(!n)return null
    return h('section',{className:'rmw-steps'},
      line(h('h3',null,t('Model steps','Шаги модели')),
        hint(t('Fixed width · division truncates toward zero','Фиксированная разрядность · деление с усечением к нулю'))),
      h('table',null,
        h('thead',null,h('tr',null,h('th',null,t('Step','Шаг')),
          h('th',null,'A · ',model(left,row.traceA)),h('th',null,'B · ',model(right,row.traceB)))),
        h('tbody',null,...Array.from({length:n},(_,i)=>h('tr',{key:i,'data-change':i===first?'split':i===again?'join':undefined},
          h('th',{scope:'row'},hasListing(left,right)?
            button('step-'+i,(i+1)+' ↘',()=>jump(i),{'aria-label':t('Inspect step ','Открыть шаг ')+(i+1),'aria-pressed':step===i}):i+1,
            i===first?t(' · Values diverge',' · Расхождение'):i===again?t(' · Equal again',' · Снова равны'):''),
          cell(left,row.traceA,i),cell(right,row.traceB,i))))),
      !aligned&&hint(t('Step numbers are local to each model. A step-by-step match is uncertain.',
        'Шаги пронумерованы отдельно. Соответствие операций не подтверждено.')))
  }

  function Comparison({source,projects,api,visit,saved,remember}){
    const list=source.variants
    const bookmarks=useMemo(()=>saved.map(s=>readPosition(source,s.link)),[saved,source])
    const [pos,position]=useState(()=>bookmarks.find(Boolean)||pair(source,0,1))
    const [past,history]=useState([])
    // Keep checks with their variant across swaps, bookmarks and Back. A
    // project path also identifies the callback that can open its function.
    const [files,inventory]=useState(()=>list.map(()=>null))
    const [message,alert]=useState('')
    const [status,report]=useState('')
    const [busy,working]=useState(false)
    const [obsolete,invalidate]=useState(false)
    const [preview,expose]=useState(false)
    const [location,paste]=useState('')
    // A private quotation temporarily overrides the synchronized public anchor.
    const [spot,inspectQuote]=useState(null)
    const step=spot??pos.step??'call'
    const stepName=value=>typeof value==='number'?t('Step ','Шаг ')+(value+1):t(...siteLabels[value])
    const evidence=useRef()
    const control=useRef()
    const {a,b,lo,hi,input}=pos
    const left=list[a],right=list[b]
    const unit=source.unit
    const link=positionLink(source,pos)
    const entry=saved.find(item=>item.link===link)
    const [draft,write]=useState(entry?.note||'')
    const [pending,attachQuote]=useState(null)
    const noteField=useRef()
    const data=useMemo(()=>compare(left,right,lo,hi),[left,right,lo,hi])
    const index=data.rows.findIndex(r=>r.input===input),row=data.rows[index]
    const ledgers=useMemo(()=>[checkFiles(left,files[a]?.items),checkFiles(right,files[b]?.items)],[a,b,left,right,files])
    const stale=ledgers.some(side=>side.stale)
    const blocked=stale||busy||obsolete
    const payload=useMemo(()=>!preview||stale||obsolete?'':JSON.stringify(exportRecord(left,right,data,input,unit),null,2)+'\n',
      [preview,stale,obsolete,left,right,data,input,unit])
    const current=useRef()
    const bounds=useRef([])
    useEffect(()=>()=>control.current?.abort(),[])
    useEffect(()=>{
      current.current.value=input
      bounds.current[0].value=lo
      bounds.current[1].value=hi
    },[input,lo,hi])
    function cancel(){
      control.current?.abort()
      control.current=null
      working(false)
    }
    function move(to,back=false){
      if(!to)return alert(issue('link'))
      inspectQuote(null)
      const target=positionLink(source,to)
      if(to.step!==undefined&&evidence.current)evidence.current.open=true
      if(!back&&target===link)return
      // A → B → A can return to the same link while the first A is pending.
      // Revoke that request even when the final position looks identical.
      if(control.current)cancel()
      if(back)history(past.slice(0,-1))
      else history([...past.slice(-39),pos])
      position(to)
      const next=saved.find(item=>item.link===target)
      if(entry||next||to.a!==a||to.b!==b||to.input!==input||to.lo!==lo||to.hi!==hi){
        write(next?.note||'')
        attachQuote(null)
      }
      expose(false)
      alert('')
      report('')
    }
    function moveInput(selected,from=lo,to=hi){
      const next={...pos,lo:from,hi:to,input:selected.input}
      if(typeof pos.step==='number'&&!hasStep(selected,pos.step))delete next.step
      move(next)
    }
    function go(value){
      const selected=data.rows.find(r=>r.input===value)
      if(!selected){current.current.value=input;return alert(issue('range'))}
      moveInput(selected)
    }
    function domain(){
      try{
        const [from,to]=bounds.current.map(field=>field.value.trim())
        const next=compare(left,right,from,to)
        moveInput(next.rows.find(r=>r.input===input)??next.rows.find(r=>r.kind==='different')??next.rows[0],from,to)
      }catch{alert(issue('range'))}
    }
    function variant(id,key,other){
      const side=pos[key]
      const delta={[key]:id}
      if(pos[other]===id)delta[other]=side
      const combo={...pos,...delta}
      if(id!==side&&id!==pos[other])delete combo.step
      move(combo)
    }
    function save(){
      try{
        remember(storePosition(saved,link,draft,localStorage,pending))
        attachQuote(null)
        report(t('Position and note saved locally.','Позиция и заметка сохранены локально.'));alert('')
      }catch(e){alert(issue(e.message,'write'))}
    }
    function forget(index){
      try{
        const items=saved.filter((_,i)=>i!==index)
        localStorage.setItem(recordKey,JSON.stringify({version:1,items}))
        if(saved[index].link===link)write('')
        remember(items);report('');alert('')
      }catch{alert(issue('write'))}
    }
    async function request(read,commit,failure){
      if(control.current)return
      const task=new AbortController()
      control.current=task
      working(true);alert('');report('')
      try{
        const value=await read(task.signal)
        if(!task.signal.aborted)return commit(value)
      }catch(e){if(!task.signal.aborted)alert(issue(e.message,failure))}
      finally{
        if(control.current===task){control.current=null;working(false)}
      }
    }
    function checkInventory(read){
      expose(false)
      return request(read,inventory,'read')
    }
    function folder(variant,items){
      return checkInventory(async signal=>{
        const next=files.slice()
        next[variant]=items?{items:await folderFiles(items,()=>!signal.aborted)}:null
        return next
      })
    }
    function checkProjects(){
      return checkInventory(async signal=>{
        // Only indexed variants carry a trusted project identity. Imported
        // records use the displayed order on first check, then retain it.
        const reverse=files[a]?.project===projects[1]||files[b]?.project===projects[0]
        const paths=source.indexed?[source.projects[a],source.projects[b]]:reverse?[projects[1],projects[0]]:projects
        const next=files.slice()
        for(const [side,variant] of [a,b].entries()){
          const project=paths[side]
          next[variant]={project,items:await projectFiles(api,project,signal)}
        }
        return next
      })
    }
    function verified(action){
      if(blocked)return
      if(!source.indexed)return action()
      // Check both at preview and immediately before downloading. The model
      // snapshot is in source order, regardless of the displayed direction.
      return request(signal=>readModels(api,source.projects.map(path=>path.slice(6)),signal),fresh=>{
        if(modelSnapshot(fresh,source.picked)!==source.snapshot){
          invalidate(true)
          expose(false)
          return
        }
        return action()
      },'projects')
    }
    function review(){
      if(preview)return expose(false)
      return verified(()=>expose(true))
    }
    function saveReport(){
      if(!preview||!payload)return
      return verified(async()=>{
        try{await download('studio-comparison.json',payload)}catch{alert(issue('write'))}
      })
    }
    function jump(where){
      if(typeof where==='object')inspectQuote(where)
      else move({...pos,step:where})
      if(evidence.current){
        evidence.current.open=true
        evidence.current.scrollIntoView({block:'start'})
      }
    }
    const side=(value,key,other,answer)=>h('section',{className:'rmw-side'},
      h('label',null,h('strong',null,key.toUpperCase()),
        h('select',tag('select-'+key,{value,'aria-label':t('Build ','Сборка ')+key.toUpperCase(),
          onChange:e=>variant(Number(e.target.value),key,other)}),
          ...list.map((v,i)=>h('option',{key:i,value:i},v.id+(text(v.opt,32)?' · '+v.opt:''))))),
      h('output',tag('result-'+key,{'aria-label':t('Output ','Выход ')+key.toUpperCase()}),quantity(answer,unit)))
    const relation=row.kind==='different'?t('Different','Различаются'):row.kind==='equal'?t('Equal','Совпадают'):t('Unknown','Неизвестно')
    const origin=row.origin==='observed'?(source.example?t('Recorded runs','Записанные запуски'):t('Imported observations','Импортированные наблюдения')):
      row.origin==='model'?t('Model only · no run','Только модель · без запуска'):t('Insufficient evidence','Недостаточно данных')
    const bounded=(i,name)=>h('label',null,name,h('input',tag(i?'hi':'lo',{type:'text',
      ref:el=>{bounds.current[i]=el},defaultValue:i?hi:lo,inputMode:'numeric',maxLength:21,
      onKeyDown:e=>{if(e.key==='Enter'){e.preventDefault();domain()}}})))
    return h('div',{className:'rmw-comparison'},
      h('div',{className:'rmw-outputs','data-kind':row.kind},
        side(a,'a','b',row.a),
        h('div',{role:'status',className:'rmw-status'},
          h('strong',null,relation),hint(origin)),
        side(b,'b','a',row.b)),
      h('div',{className:'rmw-input'},
        h('label',null,t('Input','Вход'),unit?' · '+unit:'',
          h('input',tag('input',{ref:current,defaultValue:input,type:'text',inputMode:'numeric',maxLength:21,
            onBlur:e=>go(e.target.value.trim()),onKeyDown:e=>{
              if(e.key==='Enter'){e.preventDefault();go(e.target.value.trim())}
            }}))),
        h('input',tag('slider',{type:'range',min:0,max:data.rows.length-1,step:1,value:index,
          'aria-label':t('Input','Вход'),'aria-valuetext':quantity(input,unit),
          onChange:e=>go(data.rows[Number(e.target.value)].input)}))),
      line(button('first',t('First difference','Первое различие'),()=>go(selectRow(data.rows,input,'first')),{disabled:!data.different}),
        button('next',t('Next difference','Следующее различие'),()=>go(selectRow(data.rows,input,'next')),{disabled:!data.different}),
        button('equal',t('Equal case','Совпадение'),()=>go(selectRow(data.rows,input,'equal')),{disabled:!data.matched}),
        button('back',t('Back','Назад'),()=>spot?inspectQuote(null):move(past.at(-1),true),{disabled:!spot&&!past.length})),
      h('div',{className:'rmw-domain'},
        bounded(0,t('From','От')),bounded(1,t('Through','До')),button('apply',t('Apply','Применить'),domain),
        h('span',tag('summary'),lo,'…',hi,' · ',data.different,t(' different',' различий'),' · ',
          data.matched,t(' equal',' совпадений'),' · ',data.unknown,t(' unknown',' неизвестно'))),
      message&&h('div',{role:'alert',className:'rmw-warning'},message),
      status&&h('div',{role:'status'},status),
      busy&&line(h('span',{role:'status'},t('Reading identifiers…','Сверяем идентификаторы…')),
        button('cancel',t('Cancel','Отмена'),cancel)),
      stale&&h('p',{role:'alert',className:'rmw-warning'},t(
        'File identities no longer match. Values above refer to the original data. Check the folders or detach them to return to that record.',
        'Файлы не совпадают. Значения выше относятся к прежним данным. Проверьте папки или отвяжите их, чтобы вернуться к исходной записи.')),
      obsolete&&h('p',{role:'alert',className:'rmw-warning'},t(
        'These results are stale. The project revision, call or model has changed. Choose the projects again.',
        'Результаты устарели. Изменилась ревизия проекта, вызов или модель. Выберите проекты заново.')),
      !blocked&&h(Trace,{left,right,row,jump,step}),
      !blocked&&data.issues.length>0&&h('p',{className:'rmw-warning'},data.issues.map(code=>issue(code)).join(' ')),
      !blocked&&hint(source.example||source.indexed?
        t('Studio follows the first argument to the return value using Ghidra High P-code. The comparison covers only this path and range.',
          'Studio прослеживает первый аргумент до возвращаемого значения по High P-code Ghidra. Вывод ограничен этим путём и диапазоном.'):
        t('Imported observations, models and call links are supplied by their author. Results cover only the selected inputs.',
          'Наблюдения, модели и связи указаны автором данных. Результат ограничен выбранными входами.')),
      source.indexed&&hint(t('You assigned the call pair and any CSV observations. The input mapping has not been independently verified.',
        'Вы выбрали пару вызовов и соответствие CSV. Привязка входа не проверялась независимо.')),
      h('details',tag('files'),h('summary',null,t('Check modules against folders or saved builds','Сверить модули с папками или сохранёнными сборками')),
        hint(t('Studio hashes one file at a time, up to 64 MiB per file. Larger files stay unverified. No file is run.',
          'Studio вычисляет хеш по одному файлу до 64 МиБ. Крупные файлы остаются непроверенными. Файлы не запускаются.')),
        projects&&button('projects',t('Check both selected Deep projects','Сверить оба выбранных проекта'),
          checkProjects,{disabled:busy}),
        h('div',{className:'rmw-pair'},
          ...[a,b].map((variant,i)=>h(Identity,{key:variant,variant:list[variant],side:'AB'[i],busy,
            inventory:files[variant]?.items,ledger:ledgers[i],check:items=>folder(variant,items),
            visit:!blocked&&visit?.[projects?.indexOf(files[variant]?.project)]})))),
      !blocked&&h('details',tag('evidence',{ref:evidence,open:pos.step!==undefined||!!spot}),h('summary',null,t('Inspect evidence and observations','Основания и наблюдения')),
        hint([source.method,source.platform].filter(Boolean).join(' · ')),
        h(StaticFacts,{left,right,data}),
        hasListing(left,right)&&line(...Object.keys(siteLabels).map(key=>
          button('show-'+key,stepName(key),()=>jump(key),{key,'aria-pressed':step===key}))),
        h('div',{className:'rmw-pair'},h(Evidence,{variant:left,side:'A',step}),h(Evidence,{variant:right,side:'B',step}))),
      h('details',tag('notes'),h('summary',null,t('Position and private notes','Позиция и личные заметки'),saved.length?' · '+saved.length:''),
        hint(t('Save explicitly to reopen this position. Reimport the same file for external data. Notes stay in this profile.',
          'Сохраните позицию вручную. Для внешних данных повторно выберите тот же файл. Заметки остаются в этом профиле.')),
        h('textarea',tag('note',{ref:noteField,value:draft,rows:2,maxLength:800,'aria-label':t('Note','Заметка'),onChange:e=>write(e.target.value)})),
        !blocked&&!entry?.quote&&(pending?h('div',tag('quote-draft'),
          line(h('strong',null,t('Draft quotation','Цитата в черновике'),' · ',pending.side,' · ',pending.line),
            button('quote-clear',t('Remove from draft','Убрать из черновика'),()=>{attachQuote(null);noteField.current.focus()})),
          h('pre',null,pending.literal),
          hint(t('Save the note to keep this line privately in this profile. It stays out of the JSON export.',
            'Сохраните заметку, чтобы оставить строку в этом профиле. В экспорт JSON она не попадёт.'))):
          h(QuotePicker,{key:link,left,right,attach:quote=>{attachQuote(quote);noteField.current.focus()}})),
        entry?.quote&&hint(t('Editing the note keeps its original quotation.','Изменение заметки сохранит исходную цитату.')),
        line(button('remember',t('Save position and note','Сохранить позицию и заметку'),save,{disabled:blocked}),
          button('copy',t('Copy position','Скопировать позицию'),async()=>{
            paste(link)
            try{await navigator.clipboard.writeText(link);report(t('Position copied.','Позиция скопирована.'))}
            catch{report(t('Copy the position from the field below.','Скопируйте позицию из поля ниже.'))}
          },{disabled:blocked})),
        line(h('input',tag('position',{type:'text',value:location,onChange:e=>paste(e.target.value),maxLength:256,
          'aria-label':t('Position link','Ссылка на позицию'),placeholder:'rmx-width/1/…'})),
          button('go',t('Go','Перейти'),()=>move(readPosition(source,location)),{disabled:!location||blocked})),
        ...saved.map((note,i)=>{
          const to=bookmarks[i]
          return h('div',{className:'rmw-bookmark',key:note.link},
            line(button('restore',to?list[to.a].id+' / '+list[to.b].id+' · '+to.input+
              (to.step===undefined?'':' · '+stepName(to.step)):
              t('Other or changed data','Другие или изменённые данные'),()=>move(to),{disabled:!to||blocked}),
              button('forget',t('Remove','Удалить'),()=>forget(i))),
            note.note&&h('pre',null,note.note),
            note.quote&&h(QuoteReview,{quote:note.quote,left,right,blocked,jump,
              samePair:to?.a===a&&to?.b===b}))
        })),
      line(button('preview',preview?t('Close preview','Закрыть просмотр'):t('Preview export','Просмотр экспорта'),
        review,{disabled:blocked,'aria-expanded':preview}),
        payload&&button('save',t('Save JSON','Сохранить JSON'),saveReport,{disabled:blocked,className:'primary'})),
      payload&&h('div',null,
        hint(t('Exact JSON to save. Excludes notes, quotations, paths, source code and file contents.',
          'Точный JSON для сохранения. Без заметок, цитат, путей, исходного кода и содержимого файлов.')),
        h('pre',tag('record'),payload)))
  }

  return function WidthPanel({onReturn,projects,api,visit,initialFolders=false}){
    const [source,setSource]=useState(null)
    const [error,fail]=useState('')
    const [selecting,chooseProjects]=useState(initialFolders?'folders':false)
    const [saved,remember]=useState(savedPositions)
    const serial=useRef(0),importer=useRef()
    async function load(file){
      const token=++serial.current
      setSource(null);fail('');chooseProjects(false)
      try{
        const format=file?file.name.toLowerCase().endsWith('.csv')?'csv':'json':'sample'
        if(file)check(file.size>0&&file.size<=(format==='csv'?1024**2:maxSource),'length')
        const next=await widthSource(file?await file.text():'',format)
        if(serial.current===token)setSource(next)
      }catch(e){if(serial.current===token)fail(issue(e.message))}
    }
    useEffect(()=>{if(!initialFolders)load();return()=>{serial.current++}},[])
    const aligned=!source?.projects||projects?.every((path,i)=>source.projects[i]===path)
    return h('section',{className:'rmw',...tag('panel')},
      line(h('strong',null,selecting?t('Compare outputs','Сравнить результаты'):
        source?.example?t('Thumbnail width · recorded example','Ширина миниатюры · записанный пример'):
        source?.indexed?t('Saved Deep projects','Сохранённые проекты'):
        source?t('Imported data','Импортированные данные'):t('Compare outputs','Сравнить результаты')),
        api&&!selecting&&button('open-folders',t('Two folders','Две папки'),()=>chooseProjects('folders')),
        api&&(!selecting||selecting==='folders')&&button('open-projects',t('Saved projects','Выбрать проекты'),()=>chooseProjects(true)),
        h('input',tag('import',{ref:importer,type:'file',hidden:true,accept:'.json,.csv',onChange:e=>pick(e,load)})),
        button('choose',t('Open CSV or JSON','Открыть CSV или JSON'),()=>importer.current.click(),{'data-dialog-primary':true}),
        (selecting||!source?.example)&&button('sample',t('Try sample','Открыть пример'),()=>load()),
        onReturn&&button('return',t('Compare programs','Сравнить программы'),onReturn)),
      hint(directions,' · CSV ≤ 1 MiB · JSON v1 ≤ 2 MiB'),
      selecting==='folders'?h(FolderPair,{api,ready:rows=>chooseProjects(rows.map(job=>projectURL(job.id)))}):
      selecting?h(ProjectPicker,{api,projects:Array.isArray(selecting)?selecting:projects,queued:Array.isArray(selecting),open:data=>{
        serial.current++;setSource(data);fail('');chooseProjects(false)
      }}):error?h('p',{className:'rmw-warning',role:'alert'},error):
        source?h(Comparison,{key:source.fingerprint,source,api,projects:source.projects||projects,
          visit:aligned?visit:null,saved,remember}):
          h('span',{role:'status'},t('Reading data…','Загружаем данные…')))
  }
}
