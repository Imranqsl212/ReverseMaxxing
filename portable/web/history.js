// SPDX-License-Identifier: MIT
import {addressKey,annotation,reviewLimit} from './project.js'
import {t} from './language.js'

// The visible log records titles, note edits and added file names. Redo
// reuses file objects in this tab without copying bytes or saving history.
const same=(a,b)=>a===b || (a!=null && b!=null && typeof a==='object' && typeof b==='object' &&
  a.address===b.address && a.name===b.name && a.comment===b.comment && a.bookmark===b.bookmark)
const copy=value=>value && typeof value==='object'?Object.freeze({...value}):value
const stale=()=>{throw Error(t('The project changed. No history was applied.','Проект изменился. История не применена.'))}

export function createHistory(limit=80) {
  if(!Number.isInteger(limit)||limit<=0)throw RangeError('Invalid history limit')
  let rows=[],base=0,saved=0,cursor=0,next=0,groupable=false
  const additions=new WeakMap()
  const identity=()=>cursor?rows[cursor-1].id:base
  function append(change){
    rows.length=cursor
    rows.push(Object.freeze({...change,id:++next}))
    cursor++
    if(cursor>limit){
      base=rows.shift().id
      cursor--
    }
    return rows[cursor-1]
  }

  // Only committed appends to a project with files enter history. The
  // opening selection and original attachments stay outside its scope.
  function recordFiles(project,active,added){
    const prior=project.binaries
    if(!prior[active]||!added.length)stale()
    const names=Object.freeze(added.map(item=>item.name))
    const entry=append({kind:'files',index:prior.length,active,names})
    additions.set(entry,{anchor:prior.at(-1),items:added.slice()})
    groupable=false
  }

  // Consecutive keystrokes form one action. Never group across an export,
  // a history jump, or two different note positions with identical bytes.
  function record(change,at=Date.now()) {
    if(same(change.before,change.after))return false
    const last=rows[cursor-1]
    const group=groupable && last && cursor===rows.length && saved!==last.id &&
      ['title','comment'].includes(change.kind) && at>=last.at && at-last.at<=900 &&
      ['kind','index','slot','address','sha256'].every(key=>last[key]===change[key]) &&
      same(last.after,change.before)
    if(group)cursor--
    const before=group?last.before:copy(change.before)
    rows.length=cursor
    if(!same(before,change.after))append({...change,before,after:copy(change.after),at})
    groupable=true
    return true
  }

  // A jump may touch several files. Stage the affected note arrays first so
  // that a stale identity cannot leave half of the requested jump applied.
  function apply(project,entries,forward){
    const files=new Map()
    let title=project.name,binaries=project.binaries,selection
    function visit(entry){
      if(entry.kind==='review'){
        for(const row of forward?entry.changes:entry.changes.slice().reverse())visit(row)
        return
      }
      const prior=forward?entry.before:entry.after
      const next=forward?entry.after:entry.before
      if(entry.kind==='title'){
        if(title!==prior)stale()
        title=next
        return
      }
      if(entry.kind==='files'){
        const {index,active}=entry
        const {anchor,items}=additions.get(entry)
        if(binaries.length!==index+(forward?0:items.length)||binaries[index-1]!==anchor)stale()
        // File identities distinguish even identical names and contents.
        // Later note edits must already have been undone in this jump.
        if(!forward&&items.some((file,i)=>binaries[index+i]!==file||
            (files.get(file)??file.annotations).length))stale()
        binaries=forward?[...binaries,...items]:binaries.slice(0,index)
        selection=forward?index:active
        return
      }
      const {index,slot,address,sha256}=entry
      const file=binaries[index]
      if(!file||file.report.sha256!==sha256)stale()
      if(!files.has(file))files.set(file,file.annotations.slice())
      const array=files.get(file)
      if(!Number.isInteger(slot)||slot<0||slot>array.length)stale()
      if(prior){
        if(!same(prior,array[slot]))stale()
        array.splice(slot,1)
      }else if(array.some(n=>addressKey(n.address)===addressKey(address)))stale()
      if(next)array.splice(slot,0,{...next})
      if(array.length>10000)stale()
    }
    for(const entry of entries)visit(entry)
    for(const [file,annotations] of files)file.annotations=annotations
    project.name=title
    project.binaries=binaries
    return selection
  }

  function review(project,index,preview,selection){
    const file=project.binaries[index]
    if(!file||file.name!==preview.destination||file.report.sha256!==preview.sha256||file.report.size!==preview.size)stale()
    const slots=[...new Set(selection)]
    if(!slots.length||slots.length>reviewLimit)stale()
    const sha256=preview.sha256
    let size=file.annotations.length
    const changes=slots.map(position=>{
      if(!Number.isInteger(position)||!preview.changes[position])stale()
      const row=preview.changes[position]
      const after=copy(annotation(row.after)),before=row.before?copy(annotation(row.before)):null
      if(before&&before.address!==after.address)stale()
      return Object.freeze({index,sha256,address:after.address,slot:before?row.slot:size++,before,after})
    })
    if(size>10000)throw Error(t('This file would exceed 10,000 notes. Select fewer additions.',
      'В файле будет больше 10 000 заметок. Выберите меньше новых записей.'))
    const entry={kind:'review',index,fileName:file.name,sha256,address:changes[0].address,changes:Object.freeze(changes)}
    apply(project,[entry],true)
    append(entry)
    groupable=false
    return entry
  }
  function move(project,to) {
    if(!Number.isInteger(to)||to<0||to>rows.length||to===cursor)return null
    const forward=to>cursor
    const entries=forward?rows.slice(cursor,to):rows.slice(to,cursor).reverse()
    const selection=apply(project,entries,forward)
    cursor=to
    groupable=false
    return selection===undefined?entries.at(-1):{...entries.at(-1),selection}
  }

  return {
    record,recordFiles,move,review,
    undo:project=>move(project,cursor-1),
    redo:project=>move(project,cursor+1),
    entries:()=>rows.slice(),
    get position(){return cursor},
    get canUndo(){return cursor>0},
    get canRedo(){return cursor<rows.length},
    get changed(){return identity()!==saved},
    get truncated(){return !!base},
    acknowledge(){saved=identity()},
    clear(){rows=[];cursor=base=saved=next=0},
  }
}
