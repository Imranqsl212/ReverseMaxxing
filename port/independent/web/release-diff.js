// SPDX-License-Identifier: MIT
// Studio build review and the public, data-only report SDK. No DOM or host APIs.
export const reportFormat='rmx-report-v1'
export const reportKey='rmx-reports-v1'
export const groups=Object.freeze(['sections','functions','imports','exports'])
export const states=Object.freeze(['changed','added','removed','moved','unknown','same'])
const digest=value=>typeof value==='string'&&/^[0-9a-f]{64}$/i.test(value)?value.toLowerCase():null
const size=value=>Number.isSafeInteger(value)&&value>=0?value:null
const text=value=>typeof value==='string'?value:''
const arrays=value=>Array.isArray(value)?value:[]
const hex=value=>{
  if(size(value)!==null)return BigInt(value)
  return typeof value==='string'&&/^(?:0x[0-9a-f]{1,16}|[0-9]{1,20})$/i.test(value)?BigInt(value):null
}
function rva(address,base){
  const a=hex(address),b=hex(base)
  return a===null||b===null||a<b?null:'0x'+(a-b).toString(16)
}
function fileInfo(file){
  const m=file.metadata||{}
  return {name:text(file.name),size:size(file.size??m.file_size),sha256:digest(file.sha256),
    format:text(m.format).toUpperCase().replace('MACHO','MACH-O')||null,
    architecture:text(m.architecture).toLowerCase()||null,bits:size(m.bits),
    order:text(m.endianness).toLowerCase()||null,kind:text(m.object_type)||null,
    entry:rva(m.entrypoint,m.imagebase),debug:typeof m.debug_symbols==='boolean'?m.debug_symbols:null}
}

// Match names from the analysis, never user annotations or absolute addresses.
// Duplicates remain explicitly ambiguous instead of being paired by sort order.
function index(file,kind){
  const m=file.metadata||{}, functions=kind==='functions', sections=kind==='sections'
  const list=functions?file.functions:m[kind]
  const clipped=!Array.isArray(list)||(functions?file.clipped===true||list.length>=60000:m[kind+'_truncated']===true)
  const entries=new Map()
  let unnamed=0,unnamedSize=0
  for(const item of arrays(list)){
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
    if(existing){
      entries.set(key,{name,segment,count:(existing.count||1)+1})
      continue
    }
    if(sections){
      const stored=size(item.file_size)
      entries.set(key,{name,segment,size:stored,memory:size(item.virtual_size??item.size),
        digest:stored>0?digest(item.sha256):null,type:text(item.type)||null,
        flags:Array.isArray(item.flag_names)?[...item.flag_names].sort().join(' '):text(item.flags)||null,
        offset:rva(item.offset,0),rva:item.mapped===false?null:rva(item.rva,0)??rva(item.address,m.imagebase)})
    }else if(functions){
      entries.set(key,{name,size:size(item.size),signature:text(item.signature).trim().replace(/\s+/g,' ')||null,
        rva:rva(item.address,m.imagebase),external:!!item.external})
    }else{
      // LIEF imports and exports keep their original base, unlike Ghidra functions.
      entries.set(key,{name,rva:rva(item.address,m.original_imagebase??m.imagebase)})
    }
  }
  return {entries,info:{total:Array.isArray(list)?list.length:null,clipped,unnamed,unnamedSize}}
}

function match(kind,a,b,before,after){
  const name=(a||b).name
  const segment=(a||b).segment
  const common={name,segment,before:a??null,after:b??null}
  const result=(status,fields=[],reason=null)=>({...common,status,fields,reason})
  if(a?.count||b?.count)return result('unknown',[],'duplicate')
  if(!a||!b){
    if((!a&&before.clipped)||(!b&&after.clipped))return result('unknown',[],'partial')
    return result(a?'removed':'added')
  }
  const fields=Object.keys(a).filter(key=>a[key]!=null&&b[key]!=null&&a[key]!==b[key])
  const moved=fields.some(key=>key==='offset'||key==='rva')
  const changed=fields.some(key=>key!=='offset'&&key!=='rva')
  // Never infer identical code from a matching function name or section size.
  const incomplete=kind==='sections'&&(!a.digest||!b.digest)
  const reason=incomplete?'missingHash':null
  return result(changed?'changed':moved?'moved':incomplete?'unknown':'same',fields,reason)
}

export function compareBuilds(before,after){
  const a=fileInfo(before),b=fileInfo(after)
  const report={format:'rmx-build-review-v1',before:a,after:b,
    identical:a.sha256&&b.sha256?a.sha256===b.sha256:null,groups:{}}
  for(const kind of groups){
    const old=index(before,kind),next=index(after,kind)
    const counts=Object.fromEntries(states.map(s=>[s,0]))
    const rows=[]
    const push=(x,y)=>{
      const row=match(kind,x,y,old.info,next.info)
      counts[row.status]++
      rows.push(row)
    }
    for(const [key,value] of old.entries)push(value,next.entries.get(key))
    for(const [key,value] of next.entries)if(!old.entries.has(key))push(null,value)
    report.groups[kind]={before:old.info,after:next.info,counts,rows}
  }
  return report
}

export function byteDelta(row){
  // Missing hashes prevent content equality, but both sizes can still be known.
  if(row.status==='unknown'&&row.reason!=='missingHash')return null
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
function label(value,field){
  check(typeof value==='string'&&value.trim()&&value.length<=80&&!/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/.test(value),field)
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
  check(Array.isArray(input.metrics)&&input.metrics.length>0&&input.metrics.length<=8,'metrics')
  const seen=new Set()
  const metrics=input.metrics.map((metric,i)=>{
    const path='metrics['+i+']'
    object(metric,['label','group','operation','statuses','contains'],path)
    const name=label(metric.label,path+'.label')
    check(!seen.has(name),path+'.label')
    seen.add(name)
    const {group,operation,statuses,contains}=metric
    check(groups.includes(group),path+'.group')
    check(operation==='count'||(operation==='bytesDelta'&&['sections','functions'].includes(group)),path+'.operation')
    const spec={label:name,group,operation}
    if(statuses!==undefined){
      check(Array.isArray(statuses)&&statuses.length>0&&statuses.length<=states.length&&
        new Set(statuses).size===statuses.length&&statuses.every(s=>states.includes(s)),path+'.statuses')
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
  check(typeof source==='string'&&bytes(source)<=maxManifestBytes,'4096 B')
  let parsed
  try{parsed=JSON.parse(source)}catch{throw new TypeError('JSON')}
  return defineReport(parsed)
}
export function runReport(input,comparison){
  const spec=defineReport(input)
  check(comparison?.format==='rmx-build-review-v1','comparison')
  return {id:spec.id,title:spec.title,metrics:spec.metrics.map(metric=>{
    const group=comparison.groups[metric.group]
    const needle=metric.contains?.toLowerCase()
    let value=0,unknown=false
    for(const row of group.rows){
      if(needle&&!row.name.toLowerCase().includes(needle))continue
      if(metric.statuses&&!metric.statuses.includes(row.status))continue
      const n=metric.operation==='count'?1:byteDelta(row)
      if(n===null||!Number.isSafeInteger(value+n))unknown=true
      else value+=n
    }
    const partial=group.before.clipped||group.after.clipped||group.before.unnamed>0||group.after.unnamed>0||
      group.counts.unknown>0
    return {label:metric.label,operation:metric.operation,value:unknown?null:value,partial}
  })}
}

export function reportCatalog(items){
  check(Array.isArray(items)&&items.length<=8,'8')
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
