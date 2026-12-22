// SPDX-License-Identifier: MIT
// Local wording helps a user choose call sites. No string match is an edge.
import {actionWords} from './deep-action-words.js'
import {contextAnswer,contextRequest,contextScope} from './deep-call-context.js'

const words=new Map(actionWords.map(entry=>[entry.id,entry]))
const forms=new Map(actionWords.flatMap(entry=>entry.forms.map(form=>[form,entry])))
const role={verb:0,noun:1,feature:2,general:3}
const normalize=text=>text.normalize('NFKC').toLowerCase().replaceAll('ё','е')
const bad=code=>{throw Object.assign(new Error(code),{deepProblem:code})}
const signature=entry=>[...entry.group].sort().join(' ')
const groupIds=ids=>Array.isArray(ids)&&ids.length>=1&&ids.length<=3&&
  ids.every(name=>words.has(name))&&new Set(ids.map(name=>signature(words.get(name)))).size===ids.length
const validCursor=value=>value===null||typeof value==='string'&&/^[A-Za-z0-9_-]{1,480}$/.test(value)
const validModule=value=>value===null||typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
const splitSymbol=name=>name.replace(/([A-Z])([A-Z][a-z])/g,'$1 $2').replace(/([a-z0-9])([A-Z])/g,'$1 $2')
  .toLowerCase().match(/[a-z]+/g)||[]

export const actionWord=id=>words.get(id)
export function actionIntent(value){
  if(typeof value!=='string'||Array.from(value).length>160||/[\0-\x1f]/.test(value))return null
  const known=new Map()
  for(const token of normalize(value).match(/[a-zа-я0-9]+/g)||[]){
    const entry=forms.get(token)
    if(entry&&!known.has(signature(entry)))known.set(signature(entry),entry)
  }
  // Show all recognized words. Prefer a specific action and object over
  // auxiliary verbs. The user can swap the visible filters before searching.
  const ordered=[...known.values()].sort((a,b)=>role[a.kind]-role[b.kind])
  const choices=ordered.map(item=>item.id)
  const selected=ordered.filter(item=>item.kind!=='general').slice(0,2).map(item=>item.id)
  return {choices,selected:selected.length?selected:choices.slice(0,1)}
}

export function actionRequest(keys,module=null,cursor=null){
  if(!groupIds(keys)||!validCursor(cursor)||!validModule(module))bad('identity')
  return {groups:keys.map(k=>[...words.get(k).group]),module,cursor,limit:24}
}

export function suggestNames(options,keys){
  if(!groupIds(keys)||!Array.isArray(options)||options.length>128)bad('identity')
  return options.map(option=>{
    const tokens=splitSymbol(option.symbol)
    const exact=keys.map(id=>words.get(id)).filter(({group})=>group.some(k=>tokens.includes(k)))
    const labels=[...new Set(tokens.map(k=>words.get(k)||forms.get(k)).filter(Boolean))]
    return {option,labels,matched:exact.length,verb:exact.some(item=>item.kind==='verb')}
  }).sort((a,b)=>b.matched-a.matched||Number(b.verb)-Number(a.verb)||
    Number(b.option.exported)-Number(a.option.exported))
}

export function actionPage(path,request,data,callRows){
  if(typeof path!=='string'||!/^\/deep\/[0-9a-f]{32}$/.test(path)||data?.project!==path.slice(6)||
    data.selection_only!==true||data.module!==request.module||data.cursor!==request.cursor||
    !same(data.groups,request.groups)||!validCursor(data.next)||!data.start_cursor||!validCursor(data.start_cursor)||
    (data.next!==null&&(data.next===data.cursor||data.next===data.start_cursor)))bad('identity')
  const items=callRows(data,request.module?{id:request.module}:null)
  return items.map(row=>{
    const scope=contextScope(path,row)
    if(!scope||!request.groups.every(group=>group.some(part=>scope.symbol.toLowerCase().includes(part)))||
        request.module&&scope.module!==request.module)bad('identity')
    return {row,key:scope.key}
  })
}

export async function compareOptions(api,path,selected,signal){
  if(!Array.isArray(selected)||selected.length<1||selected.length>3||
    new Set(selected.map(item=>item.key)).size!==selected.length)bad('identity')
  const results=[]
  for(const {row,key} of selected){
    if(signal.aborted)throw new DOMException('Cancelled','AbortError')
    const scope=contextScope(path,row)
    if(!scope||scope.key!==key)bad('identity')
    const data=await api(path+'/call-context',{...contextRequest(scope,[]),signal})
    if(signal.aborted)throw new DOMException('Cancelled','AbortError')
    contextAnswer(scope,[],data)
    results.push({key,row,data})
  }
  return results
}
