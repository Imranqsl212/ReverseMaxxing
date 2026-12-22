// SPDX-License-Identifier: MIT
// A place identifies one verified instruction in a partial preview.
// It never changes the selected engine function or serializes the view.
import {focusIndex,previewDetails,projectURL,queryURL,siteAddress} from './deep-model.js'

const id=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)
const coordinate=value=>typeof value==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]{0,15})$/.test(value)
const token=value=>typeof value==='string'&&/^[0-9a-f]{32}$/.test(value)
const same=(a,b)=>!!a&&!!b&&a.module===b.module&&a.digest===b.digest&&a.fingerprint===b.fingerprint&&
  a.rva===b.rva&&a.site===b.site
const requireValue=ok=>{if(!ok)throw Object.assign(Error('Place mismatch'),{deepProblem:'place'})}

function identity(value){
  const {module,digest,rva,site,fingerprint}=value||{}
  return id(module)&&id(digest)&&id(fingerprint)&&coordinate(rva)&&coordinate(site)&&BigInt(site)>=BigInt(rva)?
    {module,digest,rva,site,fingerprint}:null
}

function stored(value){
  const point=identity(value)
  return point&&token(value.token)?{...point,token:value.token}:null
}

export function canRemember(data,format){
  return format==='ELF'&&data?.status==='preview'&&data.partial===true&&data.unwind===true&&
    data.extent?.rva===data.rva&&coordinate(data.extent?.end)&&Array.isArray(data.instructions)&&
    data.instructions.length>0&&!!identity({...data,site:data.rva})
}

export function placeAt(preview,site){
  if(!canRemember(preview,'ELF'))return null
  const point=identity({...preview,site})
  if(!point||BigInt(site)>=BigInt(preview.extent.end))return null
  const rows=preview.instructions.filter(row=>row?.rva===site)
  return rows.length===1&&coordinate(rows[0].address)&&siteAddress(preview,site)===rows[0].address?point:null
}

export function placeWrite(point,current){
  requireValue(current===null||stored(current))
  if(point===null){
    requireValue(current)
    return {expected:current.token}
  }
  const fields=identity(point)
  requireValue(fields)
  return {...fields,expected:current?.token??null}
}

export function placeReceipt(response,point){
  if(point===null){requireValue(response?.place===null);return null}
  const place=stored(response?.place)
  requireValue(same(place,point))
  return place
}

export function placeOpen(value,preview){
  const place=stored(value)
  requireValue(place&&same(place,placeAt(preview,place.site)))
  previewDetails(place.module,preview.candidate,preview,true)
  return [{id:place.module,architecture:'x86-64',name:'SHA-256 '+place.digest.slice(0,12),
    savedPlace:{...identity(place),kind:'place'}},place.rva,place.site]
}

export function placeStep(event,rows,selected,start,step=96){
  if(event.altKey||event.ctrlKey||event.metaKey||event.shiftKey||!rows.length)return null
  const current=selected?rows.findIndex(row=>row.rva===selected):-1
  if(event.key==='Enter'||event.key===' '||current<0&&['ArrowDown','ArrowUp'].includes(event.key)){
    return rows[current>=0?current:start]?.rva||null
  }
  const next=focusIndex(event.key,current>=0?current:start,rows.length,step)
  return next==null?null:rows[next].rva
}

const problems={
  mismatch:['The saved instruction could not be verified. Reopen the range to check its file.',
    'Не удалось сверить сохранённую инструкцию. Откройте диапазон заново и проверьте файл.'],
  conflict:['The saved place or the file changed. Review the current position before saving again.',
    'Место или файл изменились. Проверьте текущую позицию перед повторным сохранением.'],
  write:['Could not confirm the saved position. Refresh the project.',
    'Не удалось подтвердить сохранение позиции. Обновите проект.']
}

export function createPlaces(React,{api,t,button,tag,unsaved}){
  const {createElement:h,Fragment,useState,useRef,useLayoutEffect}=React
  function usePlace({summary,view,catalog,refresh}){
    const path=projectURL(summary.id)
    const active=useRef(null)
    const [state,set]=useState({})
    const supported=Object.hasOwn(summary,'place')
    const invalid=supported&&summary.place!==null&&!stored(summary.place)
    const remote=stored(summary.place)
    // An acknowledgement bridges only this exact pre-write snapshot.
    // A later empty response may mean another view removed the position.
    const current=state.ack?.snapshot===summary?state.ack.value:remote
    useLayoutEffect(()=>()=>{
      // A write may already have committed. Let it finish for this project,
      // but never open its listing or change another project's controls.
      active.current?.controller?.abort()
      active.current=null
    },[path])
    useLayoutEffect(()=>{
      const job=active.current
      if(job?.controller&&(job.view!==view||job.expected!==current?.token||invalid))cancel()
    },[view,current?.token,invalid])
    function cancel(){
      if(!active.current?.controller)return
      active.current.controller.abort()
      active.current=null
      set(old=>({ack:old.ack}))
    }
    async function run(action,point){
      if(active.current||!supported||invalid||(action==='save'?!identity(point):!current))return
      const opening=action==='open'
      const job={view,expected:current?.token,controller:opening?new AbortController():null}
      active.current=job
      set(old=>({ack:old.ack,pending:action}))
      let task
      try{
        if(opening){
          const url=queryURL(path+'/preview',{module:current.module,rva:current.rva,unwind:true})
          const preview=await api(url,{signal:job.controller.signal,cache:'no-store'})
          if(active.current!==job)return
          const args=placeOpen(current,preview)
          set(old=>({ack:old.ack}))
          catalog(...args)
        }else{
          const value=action==='save'?point:null
          const body=placeWrite(value,current)
          task=api(path+(value?'/place':'/forget-place'),{method:'POST',cache:'no-store',body:JSON.stringify(body)})
          unsaved.add(task)
          const result=await task
          if(active.current!==job)return
          const receipt=placeReceipt(result,value)
          requireValue(!receipt||receipt.token!==current?.token)
          set({ack:{snapshot:summary,value:receipt}})
          refresh()
        }
      }catch(error){
        if(active.current!==job)return
        const problem=opening?'mismatch':error?.status===409?'conflict':'write'
        set({problem})
        if(!opening)refresh()
      }finally{
        if(task)unsaved.delete(task)
        if(active.current===job)active.current=null
      }
    }
    return {enabled:supported&&!invalid,current:invalid?null:current,pending:state.pending,
      problem:invalid?'mismatch':state.problem,open:()=>run('open'),save:point=>run('save',point),
      forget:()=>run('forget'),cancel}
  }

  function SavedPlace({place}){
    const {pending,current,problem}=place||{}
    if(!current&&!problem)return null
    return h(Fragment,null,
      current&&h('div',tag('place',{className:'dpa-place','data-module':current.module,
        'data-rva':current.rva,'data-site':current.site}),
        button(pending==='open'?t('Stop checking','Отменить проверку'):
          t('Saved place','К месту')+' · RVA '+current.site,pending==='open'?place.cancel:place.open,
          tag('place-open',{className:'dpa-link',disabled:!!pending&&pending!=='open',
            title:'SHA-256 '+current.digest+' · RVA '+current.rva+' → '+current.site})),
        h('span',null,'SHA-256 ',current.digest.slice(0,12)),
        button(t('Forget','Забыть'),place.forget,tag('place-forget',{className:'dpa-link',disabled:!!pending,
          'aria-label':t('Forget saved place','Забыть сохранённое место')+' · RVA '+current.site}))),
      problem&&h('span',{className:'dpa-warn',role:'alert'},t(...problems[problem])))
  }

  function Remember({place,preview,site}){
    const point=placeAt(preview,site)
    const saved=same(place.current,point)
    const text=saved?t('Place saved','Место сохранено'):
      place.current?t('Replace saved place','Заменить место'):t('Remember place','Запомнить место')
    return h('div',{className:'dpa-head dpa-place-control'},
      h('small',{id:'dpa-place-hint',role:'status'},point?
        (saved?t('Place saved','Место сохранено'):t('Selected instruction','Выбрана инструкция'))+' · RVA '+point.site:
        t('Select an instruction with a click or the arrow keys.','Выберите инструкцию мышью или стрелками.')),
      button(text,()=>place.save(point),tag('place-save',{disabled:!point||!!place.pending||saved,
        'data-site':point?.site,'data-saved':saved,'aria-describedby':'dpa-place-hint',
        'aria-busy':place.pending==='save',
        title:t('Saves the position in this project without changing the selected function.',
          'Сохраняет позицию в проекте, не изменяя выбор функции.')})))
  }
  return {usePlace,SavedPlace,Remember}
}
