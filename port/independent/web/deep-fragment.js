// SPDX-License-Identifier: MIT
import {codeIndex,locate,sameTarget,siteAddress,targetOf} from './deep-model.js'

// An unwind fragment has a private address space and no effect on the
// project queue. Never submit it through selection, note or body endpoints.
const digest=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)
const fail=code=>{throw Object.assign(Error(code),{deepProblem:code})}
const strings=value=>Array.isArray(value)&&value.every(item=>typeof item==='string')
const isAddress=value=>typeof value==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]{0,15})$/.test(value)
const messages={
  'frame-only':['Only the recorded instructions in this unwind range were supplied. The range may cover part of a function.',
    'Доступны только записанные инструкции из этого диапазона. В нём может быть лишь часть функции.'],
  'no-context':['External data, other functions and their types are absent. Names and signatures are provisional.',
    'Внешние данные, другие функции и их типы недоступны. Имена и сигнатуры предварительные.'],
  'unmapped-gaps':['Some bytes in the declared range remain outside the listing.',
    'Часть байтов диапазона осталась за пределами листинга.'],
  'partial-decompile':['The engine returned an incomplete rendering.','Движок вернул неполный псевдокод.'],
  'unresolved-targets':['Some destinations could not be established.','Некоторые адреса переходов не установлены.'],
  'bad-instruction-data':['The engine flagged instruction data. Review the listing before relying on the pseudocode.',
    'Движок отметил проблему с данными инструкций. Прежде чем использовать псевдокод, проверьте листинг.'],
  'flow-partial':['Control flow is incomplete.','Поток управления восстановлен частично.'],
  'unverified-mapping':['Some links lack an exact text span and have been omitted.',
    'Часть привязок пропущена из-за отсутствия точной позиции в тексте.'],
  busy:['The local engine is busy. Keep the project paused and try again.',
    'Локальный движок занят. Оставьте проект на паузе и повторите попытку.'],
  unavailable:['This range cannot be decompiled in isolation. Its static listing is still available below.',
    'Этот диапазон не удалось декомпилировать отдельно. Ниже доступен исходный статический листинг.'],
  identity:['The reply belongs to a different image, address or snapshot. Reopen this preview.',
    'Ответ относится к другому образу, адресу или снимку. Откройте просмотр заново.'],
  listing:['Instruction boundaries or bytes differ from the recorded range. No links were created.',
    'Границы инструкций или байты не совпали с записью диапазона. Привязки не созданы.'],
  receipt:['The local service returned incomplete fragment data.','Локальная служба вернула неполные данные фрагмента.'],
  failed:['Could not read the fragment from the local service.','Не удалось получить фрагмент от локальной службы.']
}

// Mirror the worker's bounded frame before offering an explicit action.
// The file can use a preferred base beyond the safe integer range.
function validFrame(preview){
  if(!targetOf(preview)||preview.fragmentable!==true||preview.unwind!==true||
      preview.status!=='preview'||preview.partial!==true||!digest(preview.digest)||
      !digest(preview.fingerprint))return false
  const {extent,instructions,rva,address,imagebase}=preview
  if(!extent||extent.rva!==rva||!Number.isInteger(extent.size)||extent.size<1||extent.size>16384||
      typeof extent.origin!=='string'||!extent.origin.trim()||![rva,address,imagebase,extent.end].every(isAddress)||
      !Array.isArray(instructions)||!instructions.length||instructions.length>2048||instructions[0]?.address!==address)return false
  const base=BigInt(imagebase),start=BigInt(address),end=start+BigInt(extent.size)
  if(base+BigInt(rva)!==start||base+BigInt(extent.end)!==end||end>(1n<<64n))return false
  let expected=start,count=0,gaps=0
  for(const row of instructions){
    if(!isAddress(row?.address)||!isAddress(row.rva)||typeof row.bytes!=='string'||
        !/^[0-9a-f]{2}( [0-9a-f]{2}){0,14}$/.test(row.bytes))return false
    const at=BigInt(row.address),length=(row.bytes.length+1)/3
    if(at<expected||at!==base+BigInt(row.rva))return false
    if(at>expected)gaps++
    expected=at+BigInt(length)
    count+=length
  }
  return expected<=end&&gaps<256&&count===extent.decoded_bytes&&extent.complete===(count===extent.size)
}

export function fragmentScope({path,status,format,architecture,preview}){
  if(typeof path!=='string'||!/^\/deep\/[0-9a-f]{32}$/.test(path)||status!=='paused'||
      format!=='ELF'||architecture!=='x86-64'||!validFrame(preview))return null
  const row=targetOf(preview)
  return {row,key:[path,row.module,row.rva,preview.address,preview.digest,preview.fingerprint].join(':')}
}

// A partial result still requires exact instruction boundaries and bytes
// throughout the snapshot. Never attach a subset or a different decoding.
export function fragmentRecord(preview,data){
  if(!validFrame(preview)||!sameTarget(preview,data)||data.address!==preview.address||
      data.digest!==preview.digest||data.fingerprint!==preview.fingerprint)fail('identity')
  const body=data.body
  if(data.source!=='unwind-fragment'||data.status!=='partial'||data.partial!==true||
      typeof data.cached!=='boolean'||!strings(data.limits)||!body||body.status!=='partial'||
      body.reason!=='unwind-fragment'||typeof body.incomplete!=='boolean'||
      typeof body.pseudocode!=='string'||!body.pseudocode.trim()||body.pseudocode.length>200000||
      (body.pseudocode.length>100000&&[...body.pseudocode].length>100000)||
      !Array.isArray(body.line_map)||(body.evidence_limits!==undefined&&!strings(body.evidence_limits))||
      (body.skipped_lines!==undefined&&(!Number.isSafeInteger(body.skipped_lines)||body.skipped_lines<0))||
      (body.clipped!==undefined&&typeof body.clipped!=='boolean')||
      (body.listing_clipped!==undefined&&body.listing_clipped!==false))fail('receipt')
  if(body.rva!==preview.rva||body.address!==preview.address||body.imagebase!==preview.imagebase)fail('identity')
  if(!Array.isArray(body.instructions)||body.instructions.length!==preview.instructions.length)fail('listing')
  for(const [i,row] of body.instructions.entries()){
    const original=preview.instructions[i]
    if(row?.address!==original.address||row.bytes!==original.bytes||typeof row.text!=='string'||
        (row.rva!==undefined&&row.rva!==original.rva))fail('listing')
  }
  const limits=new Set(['frame-only','no-context',...data.limits])
  if(!preview.extent.complete)limits.add('unmapped-gaps')
  if(body.incomplete||body.clipped)limits.add('partial-decompile')
  if(preview.edges?.length)limits.add('unresolved-targets')
  for(const flag of body.evidence_limits||[])if(['bad-instruction-data','flow-partial'].includes(flag))limits.add(flag)
  // Only old full projects have legacy line-only links. This endpoint always
  // supplies token spans, which codeIndex checks against the displayed text.
  const line_map=body.line_map.filter(token=>token?.address==null||
    (Number.isSafeInteger(token.column)&&Number.isSafeInteger(token.end_column)&&typeof token.text==='string'))
  if(line_map.length!==body.line_map.length)limits.add('unverified-mapping')
  // Other overlays, including type inferences and notes, do not belong to
  // this isolated view. Keep the exact text and all evidence diagnostics.
  const {pseudocode,instructions,evidence_limits,skipped_lines,clipped,listing_clipped}=body
  return {cached:data.cached,limits:[...limits],
    body:{pseudocode,instructions,line_map,evidence_limits,skipped_lines,clipped,listing_clipped}}
}

export function createFragment(React,{api,t,tag,button,number,Code}){
  const {createElement:h,useLayoutEffect,useMemo,useRef,useState}=React
  const message=key=>Object.hasOwn(messages,key)?t(...messages[key]):key
  function Readout({record,preview,site}){
    const {body,limits}=record
    const index=useMemo(()=>codeIndex(body),[body])
    const [point,focus]=useState(()=>site?{side:'address',value:siteAddress(preview,site)}:null)
    const links=useMemo(()=>locate(index,point?.side||'source',point?.value??-1),[index,point])
    return h('div',tag('fragment-result',{className:'dpa-fragment-result','data-module':preview.module,
      'data-rva':preview.rva,'data-partial':true,'data-source':'unwind-fragment','data-cached':record.cached}),
      h('div',{className:'dpa-head'},
        h('h4',null,t('Partial decompilation','Частичная декомпиляция'),' · RVA ',preview.rva),
        h('span',{role:'status'},record.cached?t('Local cache','Локальный кэш'):t('Local engine','Локальный движок'),
          ' · ',t('Matched instructions','Совпали инструкции'),' ',number(index.listing.length),' / ',number(preview.instructions.length))),
      h('ul',{className:'dpa-warn'},...limits.map(key=>h('li',{'data-limit':key,key},message(key)))),
      h('details',null,
        h('summary',null,t('Source and recorded scope','Источник и границы снимка')),
        h('p',null,preview.extent.origin,' · RVA [',preview.rva,', ',preview.extent.end,')'),
        h('p',null,t('Preferred image address','Адрес в образе по умолчанию'),' · ',preview.address),
        h('p',null,t('Image SHA-256','SHA-256 образа'),' · ',h('code',null,preview.digest)),
        h('p',null,t('Instruction snapshot','Снимок инструкций'),' · ',h('code',null,preview.fingerprint))),
      h('div',tag('fragment-view',{className:'dpa-fragment-view',role:'group',
        'aria-label':t('Partial decompilation','Частичная декомпиляция')+' · RVA '+preview.rva}),
        h('small',tag('fragment-scope',{className:'dpa-warn',role:'note'}),
          t('Partial · no external data','Частично · без внешних данных')),
        h(Code,{index,links,point,body,jump:(side,value)=>focus({side,value})})),
      h('div',tag('fragment-next',{className:'dpa-fragment-next'}),
        h('h4',null,t('Static ELF listing','Статический листинг ELF')),
        h('small',null,t('The listing below has its own pages and selection.',
          'Ниже можно отдельно листать страницы и выбирать инструкции.'))))
  }

  function Action({path,scope,preview,site}){
    const request=useRef(null),trigger=useRef(null)
    const [state,set]=useState({})
    // Abort on the commit that removes the action, even when the fetch
    // implementation cannot stop an already completed response.
    useLayoutEffect(()=>()=>request.current?.abort(),[])
    function cancel(){
      request.current?.abort()
      request.current=null
      set({cancelled:true})
      trigger.current?.focus()
    }
    async function press(){
      if(request.current)return
      if(state.record){set({...state,open:!state.open});return}
      const controller=new AbortController()
      request.current=controller
      set({busy:true})
      try{
        const data=await api(path+'/fragment',{method:'POST',cache:'no-store',body:JSON.stringify(scope.row),signal:controller.signal})
        if(!controller.signal.aborted)set({open:true,record:fragmentRecord(preview,data)})
      }catch(error){
        if(controller.signal.aborted)return
        const reason=error?.status===409?'busy':error?.status===422?'unavailable':error?.deepProblem||'failed'
        set({error:reason})
      }finally{
        if(request.current===controller)request.current=null
      }
    }
    const caption=state.open?t('Hide fragment','Скрыть декомпиляцию'):state.record?t('Show fragment','Показать декомпиляцию'):
      state.busy?t('Decompiling…','Декомпиляция…'):state.error?t('Retry fragment','Повторить для фрагмента'):
      t('Decompile fragment','Декомпилировать фрагмент')
    return h('section',tag('fragment',{className:'dpa-fragment','data-rva':scope.row.rva,'data-module':scope.row.module}),
      h('div',{className:'dpa-head'},
        button(caption,press,tag('fragment-open',{ref:trigger,'aria-expanded':!!state.open,'aria-disabled':!!state.busy,
          'aria-busy':!!state.busy})),
        state.busy&&button(t('Cancel','Отменить'),cancel,tag('fragment-cancel')),
        h('small',null,t('Separate local preview. The queue stays paused and coverage is unchanged.',
          'Локальный фрагмент. Очередь остаётся на паузе, охват не меняется.'))),
      state.busy&&h('p',{role:'status'},t('Reading only this range…','Обрабатывается только этот диапазон…')),
      state.cancelled&&h('p',{role:'status'},t('Fragment request cancelled.','Запрос фрагмента отменён.')),
      state.error&&h('p',tag('fragment-error',{role:'alert',className:'dpa-warn','data-error':state.error}),message(state.error)),
      state.open&&h(Readout,{key:site,record:state.record,preview,site}))
  }

  return function Fragment(input){
    const {path,status,format,architecture,preview}=input
    const scope=useMemo(()=>fragmentScope({path,status,format,architecture,preview}),[path,status,format,architecture,preview])
    return scope?h(Action,{key:scope.key,path,scope,preview,site:input.site}):null
  }
}
