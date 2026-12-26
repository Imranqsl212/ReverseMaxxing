// SPDX-License-Identifier: MIT
// Saved paths hold a question. Reopening resolves the exact site again and
// waits for an explicit replay. A previous status never enables navigation.
import {contextSaved} from './deep-call-context.js'
import {post,queryURL} from './deep-model.js'

const digest=text=>typeof text==='string'&&/^[a-f0-9]{64}$/.test(text)
const symbol=text=>typeof text==='string'&&/^[a-zA-Z0-9_$][a-zA-Z0-9_.$+@~-]{0,159}$/.test(text)
const rva=text=>typeof text==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]{0,15})$/.test(text)
const status=['supported','unknown','ambiguous','candidate']
const refuse=()=>{throw Object.assign(Error('Unverified saved call'),{deepProblem:'identity'})}
const isProject=(path,record)=>typeof path==='string'&&/^\/deep\/[0-9a-f]{32}$/.test(path)&&
  record?.project===path.slice(6)

// Compare the question the user chose with the fresh detail. Anchor order is
// immaterial to a saved question. Index status and results may change on replay.
function questionKey({project,id,digest,request}){
  const {module,symbol,selection:{owner,site,thunk},anchors}=request
  return JSON.stringify([project,id,module,digest,symbol,owner,site,thunk,[...anchors].sort()])
}

export function savedCallRows(path,reply){
  if(!Array.isArray(reply?.items)||reply.items.length>10||
      !(reply.next===null||typeof reply.next==='string'&&reply.next.length<=1024))refuse()
  const seen=new Set()
  for(const record of reply.items){
    const query=record?.request,point=query?.selection
    if(!isProject(path,record)||!digest(record.id)||seen.has(record.id)||!digest(record.digest)||
        !digest(query?.module)||!symbol(query?.symbol)||![point?.owner,point?.site,point?.thunk].every(rva)||
        BigInt(point.owner)>BigInt(point.site)||!Array.isArray(query.anchors)||query.anchors.length<2||
        query.anchors.length>6||!query.anchors.every(symbol)||
        new Set([query.symbol,...query.anchors]).size!==query.anchors.length+1||
        !status.includes(record.status)||typeof record.stale!=='boolean'||
        !Number.isSafeInteger(record.updated)||record.updated<0)refuse()
    seen.add(record.id)
  }
  return reply.items
}

export function openedCall(path,id,reply,callRows){
  if(!digest(id)||!isProject(path,reply)||reply.id!==id||typeof reply.stale!=='boolean'||
      (reply.revision!==undefined&&!digest(reply.revision))||
      reply.page?.total!==1||reply.page.items?.length!==1||reply.page.next!==null)refuse()
  const [row]=callRows(reply.page)
  const context=contextSaved(path,row,reply)
  if(!context)refuse()
  return {row,context}
}

export function savedReceipt(path,data,reply){
  return isProject(path,data)&&isProject(path,reply)&&digest(data?.token)&&data.token===reply.token&&
    digest(reply.id)&&status.includes(reply.status)&&data.result?.status===reply.status
}

export function createCallChecks(React,{api,t,button,tag,Failure,busy,unsaved,notify,useRead,CallContext,callRows}){
  const {createElement:h,Fragment,useEffect,useRef,useState}=React
  function Save({path,request,data,changed}){
    const [state,set]=useState('idle')
    const mounted=useRef(false),writing=useRef(false)
    useEffect(()=>{mounted.current=true;return ()=>{mounted.current=false}},[])
    if(!digest(data?.token)||!isProject(path,data))return null
    async function save(){
      if(writing.current||state==='saved'||state==='stale')return
      writing.current=true
      set('saving')
      const task=post(api,path+'/call-checks',{query:request,expected:data.token})
      unsaved.add(task)
      try{
        const reply=await task
        if(!savedReceipt(path,data,reply))refuse()
        if(mounted.current)set('saved')
        changed?.()
      }catch(error){
        if(mounted.current)set(error?.status===409?'stale':'error')
        else notify(t('Could not save this call check.','Не удалось сохранить проверку вызовов.'))
      }finally{writing.current=false;unsaved.delete(task)}
    }
    return h('div',{className:'dpa-head'},
      button(state==='saved'?t('Saved locally','Сохранено локально'):state==='saving'?
        t('Saving…','Сохраняем…'):t('Save path check','Сохранить проверку пути'),save,
        tag('save-call-check',{disabled:['saving','saved','stale'].includes(state),
          'data-stored':state==='saved','data-state':state})),
      h('small',{role:'status',className:['stale','error'].includes(state)?'dpa-warn':'dpa-dim'},
        state==='stale'?t('The evidence changed. Check this path again.','Данные изменились. Сверьте путь заново.'):
        state==='error'?t('Could not verify the saved check. Try again.','Запись не подтверждена. Попробуйте ещё раз.'):
        t('Find this under Saved questions.','Открыть снова можно в «Сохранённых вопросах».')))
  }

  function Checks({path,revision,open}){
    const [trail,set]=useState([])
    const {data,error,loading,retry}=useRead(queryURL(path+'/call-checks',{cursor:trail.at(-1),limit:10}),{revision})
    let items=[],problem=error
    if(data&&!error){
      try{items=savedCallRows(path,data)}
      catch(e){problem=e}
    }
    if(!problem&&!loading&&!items.length&&!trail.length)return null
    return h('div',{className:'dpa-saved-questions'},
      h('h3',null,t('Saved call paths','Сохранённые пути вызовов')),
      loading&&busy(),h(Failure,{error:problem,retry}),
      ...items.map(record=>{
        const {symbol,selection,anchors}=record.request
        const expected=questionKey(record)
        return button(h(Fragment,null,
          h('span',null,symbol,' · RVA ',selection.site),
          h('small',null,anchors.join(' · ')),
          h('small',null,record.stale?t('Index changed · check again','Индекс изменился · сверить заново'):
            t('Open to check the current build','Откройте для проверки текущей сборки'))),
          ()=>open(record.id,expected),tag('reopen-call-check',{key:record.id,className:'dpa-row',
            'data-check':record.id,'data-stale':record.stale}))
      }),
      !problem&&(trail.length>0||data?.next)&&h('div',{className:'dpa-actions'},
        button(t('Previous paths','Предыдущие пути'),()=>set(trail.slice(0,-1)),{disabled:!trail.length}),
        button(t('More paths','Другие пути'),()=>set([...trail,data.next]),{disabled:!data?.next})))
  }

  function Reopen({path,id,expected,returned,catalog,renderSave,leave,revision}){
    const {data,error,loading,retry}=useRead(digest(id)?path+'/call-checks/'+id:null,{revision})
    let content,problem=error
    if(data&&!error){
      try{
        const {row,context}=openedCall(path,id,data,callRows)
        if(expected!==questionKey(data))refuse()
        content=h('article',{className:'dpa-api-call'},
          h('div',{className:'dpa-head'},
            h('h3',null,row.info.symbol,' · RVA ',row.site),h('small',null,row.module_name)),
          data.stale&&h('p',{role:'status',className:'dpa-warn'},
            t('The index changed since the last save.','После сохранения индекс изменился.')),
          h(CallContext,{path,row,active:true,generation:data.revision??revision,
            context:returned?.key===context.key?returned:context,
            capture:()=>({question:{check:id,expected}}),catalog,renderSave}))
      }catch(e){problem=e}
    }
    return h('section',tag('opened-call-check'),
      button(t('Back to call search','К поиску вызовов'),leave,{className:'dpa-link'}),
      loading&&busy(),h(Failure,{error:problem,retry}),content)
  }
  return {Save,Checks,Reopen}
}
