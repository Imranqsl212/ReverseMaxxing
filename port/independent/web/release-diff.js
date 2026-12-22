// SPDX-License-Identifier: MIT
// Studio build review and the public, data-only report SDK. No DOM or host APIs.
export const reportFormat='rmx-report-v1'
export const reportKey='rmx-reports-v1'
export const groups=Object.freeze(['sections','functions','imports','exports'])
export const states=Object.freeze(['changed','added','removed','moved','unknown','same'])
const digest=value=>typeof value==='string'&&/^[0-9a-f]{64}$/i.test(value)?value.toLowerCase():null
const bodyDigest=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)
const size=value=>Number.isSafeInteger(value)&&value>=0?value:null
const text=value=>typeof value==='string'?value:''
const arrays=value=>Array.isArray(value)?value:[]
const hex=value=>{
  if(typeof value!=='string')return size(value)!==null?BigInt(value):null
  if(/^0x[0-9a-f]{1,16}$/i.test(value))return BigInt(value)
  if(!/^[0-9]{1,20}$/.test(value))return null
  const number=BigInt(value)
  return number<=0xffffffffffffffffn?number:null
}
function rva(address,base){
  const a=hex(address)
  return a===null||base===null||a<base?null:'0x'+(a-base).toString(16)
}
function fileInfo(file){
  const m=file.metadata||{}
  return {name:text(file.name),size:size(file.size??m.file_size),sha256:digest(file.sha256),
    format:text(m.format).toUpperCase().replace('MACHO','MACH-O')||null,
    architecture:text(m.architecture).toLowerCase()||null,bits:size(m.bits),
    order:text(m.endianness).toLowerCase()||null,kind:text(m.object_type)||null,
    entry:rva(m.entrypoint,hex(m.imagebase)),debug:typeof m.debug_symbols==='boolean'?m.debug_symbols:null}
}

function functionRecord(item,name,base){
  const signature=text(item.signature).trim()
  return {name,size:size(item.size),signature:/[^\S ]|  /.test(signature)?signature.replace(/\s+/g,' '):signature||null,
    rva:rva(item.address,base),external:!!item.external}
}

// Resolve duplicate names only when a reviewer requests them. A repeated
// numeric address, even under a different name, cannot identify one function.
// Do not add the candidate list or local record IDs to a comparison export.
export function functionCandidates(build,name){
  const list=arrays(build.functions),base=hex(build.metadata?.imagebase)
  const candidates=[],counts=new Map()
  for(const fn of list){
    if((fn.original_name??fn.name)!==name)continue
    const item=functionRecord(fn,name,base)
    candidates.push(item)
    if(item.rva!==null)counts.set(item.rva,0)
  }
  for(const fn of list){
    const key=rva(fn.address,base)
    if(counts.has(key))counts.set(key,counts.get(key)+1)
  }
  return candidates.map(item=>({...item,selectable:counts.get(item.rva)===1&&!!build.metadata?.analysis_engine}))
}

export function clippedIndex(file,kind){
  const list=kind==='functions'?file.functions:file.metadata?.[kind]
  if(!Array.isArray(list))return true
  if(kind!=='functions')return file.metadata[kind+'_truncated']===true
  // Only legacy responses lack an explicit clipping marker. A full index
  // can contain exactly as many functions as the collection limit.
  return typeof file.clipped==='boolean'?file.clipped:list.length>=60000
}

// Match names from the analysis, never user annotations or absolute addresses.
// Duplicates remain explicitly ambiguous instead of being paired by sort order.
function index(file,kind){
  const m=file.metadata||{}, functions=kind==='functions', sections=kind==='sections'
  // A shared base may be a 64-bit string. Parse it once for the whole index.
  const base=hex(functions||sections?m.imagebase:m.original_imagebase??m.imagebase)
  const list=functions?file.functions:m[kind]
  const clipped=clippedIndex(file,kind)
  const entries=new Map(),records=arrays(list)
  let unnamed=0,unnamedSize=0
  for(let i=0;i<records.length;i++){
    const item=records[i]
    const name=text(item.original_name??item.name)
    if(!sections&&(!name||(functions&&/^(?:FUN|sub|thunk_FUN)_[\da-f]+$/i.test(name)))){
      unnamed++
      const length=size(item.size)
      unnamedSize=length===null||unnamedSize===null?null:size(unnamedSize+length)
      continue
    }
    const segment=sections?text(item.segment):''
    const key=sections?JSON.stringify([segment,name]):name
    const existing=entries.get(key)
    if(existing!==undefined){
      entries.set(key,{name,segment,count:(existing.count||1)+1})
      continue
    }
    if(sections){
      const stored=size(item.file_size)
      entries.set(key,{name,segment,size:stored,memory:size(item.virtual_size??item.size),
        digest:stored>0?digest(item.sha256):null,type:text(item.type)||null,
        flags:Array.isArray(item.flag_names)?[...item.flag_names].sort().join(' '):text(item.flags)||null,
        offset:rva(item.offset,0n),rva:item.mapped===false?null:rva(item.rva,0n)??rva(item.address,base)})
    }else if(functions){
      // A slot is sufficient until the matching name is known. A duplicate
      // replaces the slot with a count before either body is compared.
      entries.set(key,i)
    }else{
      // LIEF imports and exports keep their original base, unlike Ghidra functions.
      entries.set(key,{name,rva:rva(item.address,base)})
    }
  }
  return {entries,records,base,info:{total:Array.isArray(list)?list.length:null,clipped,unnamed,unnamedSize}}
}

const columns={
  functions:['size','signature','rva','external'],
  sections:['size','memory','digest','type','flags','offset','rva'],
  imports:['rva'],exports:['rva']
}
function match(kind,a,b,before,after){
  const {name,segment}=a||b
  const result={name,segment,before:a??null,after:b??null,status:'unknown',fields:[],reason:null}
  if(a?.count||b?.count){result.reason='duplicate';return result}
  if(!a||!b){
    if((!a&&before.clipped)||(!b&&after.clipped))result.reason='partial'
    else result.status=a?'removed':'added'
    return result
  }
  let changed=false,moved=false
  for(const key of columns[kind]){
    const left=a[key],right=b[key]
    if(left==null||right==null||left===right)continue
    result.fields.push(key)
    if(key==='offset'||key==='rva')moved=true
    else changed=true
  }
  // Never infer identical code from a matching function name or section size.
  result.reason=kind==='sections'&&(!a.digest||!b.digest)?'missingHash':
    kind==='functions'&&(a.rva==null||b.rva==null||a.size==null||b.size==null||
      (a.signature===null)!==(b.signature===null))?'missingFields':null
  result.status=changed?'changed':moved?'moved':result.reason?'unknown':'same'
  return result
}

export function compareBuilds(before,after){
  const a=fileInfo(before),b=fileInfo(after)
  const report={format:'rmx-build-review-v1',before:a,after:b,
    identical:a.sha256&&b.sha256?a.sha256===b.sha256:null,groups:{}}
  for(const kind of groups){
    const old=index(before,kind),next=index(after,kind)
    const counts=Object.fromEntries(states.map(s=>[s,0]))
    const rows=[]
    const push=(key,x,y)=>{
      // Only function entries can be numeric slots. Copy the public fields
      // explicitly. Neither the source object nor its digest leaves here.
      const left=typeof x==='number'?old.records[x]:null
      const right=typeof y==='number'?next.records[y]:null
      const row=match(kind,left?functionRecord(left,key,old.base):x,
        right?functionRecord(right,key,next.base):y,old.info,next.info)
      const a=left?.body_sha256,b=right?.body_sha256
      // Equal strings give no evidence of a difference. Require two valid
      // complete digests before reporting different mapped program bytes.
      if(a!==b&&bodyDigest(a)&&bodyDigest(b)){
        row.status='changed'
        row.fields.push('body')
      }
      counts[row.status]++
      rows.push(row)
    }
    for(const [key,value] of old.entries)push(key,value,next.entries.get(key))
    for(const [key,value] of next.entries)if(!old.entries.has(key))push(key,null,value)
    report.groups[kind]={before:old.info,after:next.info,counts,rows}
  }
  return report
}

export function byteDelta(row){
  // Missing hashes prevent content equality, but both sizes can still be known.
  if(row.status==='unknown'&&!['missingHash','missingFields'].includes(row.reason))return null
  const left=row.before?row.before.size:0,right=row.after?row.after.size:0
  return size(left)===null||size(right)===null?null:right-left
}

function check(condition,field){
  if(!condition)throw new TypeError(field)
}
function object(value,keys,field){
  check(value&&typeof value==='object'&&Object.getPrototypeOf(value)===Object.prototype,field)
  check(Object.keys(value).every(k=>keys.includes(k)),field)
}
function list(value,min,max,field){
  check(Array.isArray(value)&&value.length>=min&&value.length<=max,field)
  // JSON cannot represent holes. Check direct JS calls before map/every skip them.
  for(let i=0;i<value.length;i++)check(Object.hasOwn(value,i),field)
}
function label(value,field){
  check(typeof value==='string'&&value.trim()&&value.length<=80&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ud800-\udfff]/u.test(value),field)
  return value.trim()
}
const bytes=s=>new TextEncoder().encode(s).length
export const maxManifestBytes=4096

// Produce a new, schema-limited object even for callers using the JS SDK directly.
export function defineReport(input){
  object(input,['format','id','title','metrics','exporter'],'manifest')
  check(input.format===reportFormat,'format')
  check(typeof input.id==='string'&&/^[a-z][a-z0-9.-]{0,47}$/.test(input.id),'id')
  const title=label(input.title,'title')
  list(input.metrics,1,8,'metrics')
  const seen=new Set()
  const metrics=input.metrics.map((metric,i)=>{
    const path='metrics['+i+']'
    object(metric,['label','group','operation','statuses','contains'],path)
    const name=label(metric.label,path+'.label')
    const key=name.normalize('NFC')
    check(!seen.has(key),path+'.label')
    seen.add(key)
    const {group,operation,statuses,contains}=metric
    check(groups.includes(group),path+'.group')
    check(operation==='count'||(operation==='bytesDelta'&&['sections','functions'].includes(group)),path+'.operation')
    const spec={label:name,group,operation}
    if(statuses!==undefined){
      list(statuses,1,states.length,path+'.statuses')
      check(new Set(statuses).size===statuses.length&&statuses.every(s=>states.includes(s)),path+'.statuses')
      spec.statuses=[...statuses]
    }
    if(contains!==undefined)spec.contains=label(contains,path+'.contains')
    return spec
  })
  const result={format:reportFormat,id:input.id,title,metrics}
  if(input.exporter!==undefined){
    const exporter=input.exporter
    object(exporter,['format','output'],'exporter')
    check(exporter.format==='rmx-evidence-v1'&&['json','html'].includes(exporter.output),'exporter')
    // Fixed built-in serializers only. No paths, scripts, templates or auto-export.
    result.exporter={format:exporter.format,output:exporter.output}
  }
  check(bytes(JSON.stringify(result))<=maxManifestBytes,'4096 B')
  return result
}
export function parseReport(source){
  check(typeof source==='string'&&source.length<=maxManifestBytes&&bytes(source)<=maxManifestBytes,'4096 B')
  let parsed
  try{parsed=JSON.parse(source)}catch{throw new TypeError('JSON')}
  return defineReport(parsed)
}
function rowEntry(entry,name){
  return entry===null||entry?.name===name&&
    (!Object.hasOwn(entry,'count')||Number.isSafeInteger(entry.count)&&entry.count>=2)
}
export function runReport(input,comparison){
  const spec=defineReport(input)
  check(comparison?.format==='rmx-build-review-v1','comparison')
  const metrics=spec.metrics.map(({label,operation})=>({label,operation,value:0,partial:false}))
  const plans=new Map()
  spec.metrics.forEach(({group,statuses,contains},i)=>{
    if(!plans.has(group))plans.set(group,[])
    plans.get(group).push({statuses,needle:contains?.toLowerCase(),result:metrics[i]})
  })
  // A saved comparison can be incomplete or edited. Check the consumed
  // groups while aggregating, once per group regardless of the metric count.
  for(const [kind,plan] of plans){
    const group=comparison.groups?.[kind],path='comparison.groups.'+kind
    check(Array.isArray(group?.rows)&&group.counts,path)
    const {before,after}=group
    for(const side of [before,after]){
      check(typeof side?.clipped==='boolean'&&size(side.unnamed)!==null&&
        (side.total===null?side.clipped:size(side.total)!==null),path)
    }
    let old=before.unnamed,next=after.unnamed
    let partial=before.clipped||after.clipped||old>0||next>0
    // Resolve the small status filters once. Plain counts share the tally
    // used to validate the saved comparison. Only filtered names and byte
    // deltas need per-row work, in the original order for overflow checks.
    const plain=plan.filter(m=>!m.needle&&m.result.operation==='count')
    const byRow=plan.filter(m=>m.needle||m.result.operation!=='count')
    const bucket=new Map()
    for(const status of states){
      const jobs=byRow.filter(m=>!m.statuses||m.statuses.includes(status))
      bucket.set(status,{count:0,jobs})
    }
    const rows=group.rows,field=path+'.rows'
    for(let i=0;i<rows.length;i++){
      const row=rows[i]
      const info=bucket.get(row?.status)
      if(!info||typeof row.name!=='string'||!row.before&&!row.after)throw new TypeError(field)
      const a=row.before,b=row.after
      check(rowEntry(a,row.name)&&rowEntry(b,row.name)&&
        (row.status==='unknown'||(Boolean(a)===(row.status!=='added')&&Boolean(b)===(row.status!=='removed'))),field)
      old+=a?a.count??1:0
      next+=b?b.count??1:0
      info.count++
      if(row.status==='unknown'||row.reason)partial=true
      let name,delta
      const jobs=info.jobs
      for(let j=0;j<jobs.length;j++){
        const {needle,result}=jobs[j]
        if(result.value===null)continue
        if(needle&&!(name??=row.name.toLowerCase()).includes(needle))continue
        if(result.operation==='count'){result.value++;continue}
        if(delta===undefined)delta=byteDelta(row)
        result.value=delta!==null&&Number.isSafeInteger(result.value+delta)?result.value+delta:null
      }
    }
    check(old===(before.total??0)&&next===(after.total??0)&&states.every(s=>group.counts[s]===bucket.get(s).count),path+'.counts')
    for(const {statuses,result} of plain){
      result.value=statuses?statuses.reduce((n,s)=>n+bucket.get(s).count,0):group.rows.length
    }
    for(const {result} of plan)result.partial=partial||result.value===null
  }
  return {id:spec.id,title:spec.title,metrics}
}

export function reportCatalog(items){
  list(items,0,8,'8')
  const ids=new Set()
  const entries=items.map(item=>{
    object(item,['report','enabled'],'catalog')
    const report=defineReport(item.report)
    check(!ids.has(report.id)&&typeof item.enabled==='boolean','id')
    ids.add(report.id)
    return {report,enabled:item.enabled}
  })
  check(bytes(JSON.stringify(entries))<8192,'8192 B')
  return entries
}

export function exampleReport(ru=false){
  return defineReport({
    format:reportFormat,id:'build-health',title:ru?'Сводка сборки':'Build health',
    metrics:[
      {label:ru?'Новые экспорты':'New exports',group:'exports',operation:'count',statuses:['added']},
      {label:ru?'Удалённые экспорты':'Removed exports',group:'exports',operation:'count',statuses:['removed']},
      {label:ru?'Размер секций':'Section size',group:'sections',operation:'bytesDelta'},
      {label:ru?'Изменённые функции':'Changed function records',group:'functions',operation:'count',statuses:['changed']}
    ]
  })
}
