// SPDX-License-Identifier: MIT
// Search for possible starting points using words, then hand one explicitly
// chosen site to the standard static-path checker. No automatic path search.
import {actionIntent,actionWord,actionRequest,actionPage,compareOptions,suggestNames} from './deep-action-search.js'

const failure=()=>Object.assign(new Error('Action search changed'),{deepProblem:'identity'})
const toggle=(list,key,limit)=>list.includes(key)?list.filter(k=>k!==key):list.length<limit?[...list,key]:list

export function createActionPicker(React,{api,t,button,tag,number,status,Failure,Modes,callRows,CallContext,previewText}){
  const {createElement:h,Fragment,useState,useRef,useLayoutEffect}=React
  const text=labels=>labels.map(entry=>t(...entry.label)).join(' · ')
  const guide=(source,keys)=>new Map(suggestNames(source,keys).map(({option,labels},rank)=>
    [option.symbol,{rank,label:text(labels)}]))
  const location=row=>row.module_name+' · '+t('Call','Вызов')+' '+row.site+' · '+row.digest.slice(0,10)
  const name=(row,keys)=>{
    const hint=text(suggestNames([{symbol:row.info.symbol}],keys)[0].labels)
    return h('span',{className:'dpa-action-name'},
      h('code',null,row.info.symbol),hint&&h('small',null,hint))
  }

  function Alternatives({choices,keys,choose}){
    return h('section',tag('action-alternatives',{className:'dpa-action-options'}),
      h('h3',{tabIndex:-1,'data-action-focus':true},t('Compare nearby names','Сравните соседние имена')),
      h('p',{className:'dpa-dim'},t('Each list belongs to a single site. Choose one to check a path.',
        'У каждого места свой список. Выберите одно, чтобы проверить путь.')),
      ...choices.map(({key,row,data})=>{
        const ranked=suggestNames(data.options,keys),matches=ranked.filter(item=>item.matched)
        return h('article',{key,className:'dpa-action-pick'},
          h('div',{className:'dpa-head'},name(row,keys),h('small',null,location(row))),
          h('p',null,data.result.reason==='select-anchors'?
            t('Related words','Совпадения по словам')+' · '+number(matches.length)+' / '+number(ranked.length):
            t('Suggestions unavailable for this site.','Для этого места подсказок нет.')),
          !!ranked.length&&h('ul',null,...ranked.slice(0,4).map(({option,labels})=>
            h('li',{key:option.symbol},h('code',null,option.symbol),' ',h('small',null,text(labels))))),
          button(t('Choose this site','Выбрать место'),()=>choose(key),tag('action-choose',{
            'data-module':row.module,'data-site':row.site,'aria-label':t('Choose','Выбрать')+' '+location(row)})))
      }))
  }

  return function ActionPicker({path,initial='',saved,returned,scopeOption,catalog,onSave,select,generation}){
    const returning=!!(saved?.keys&&returned?.key)
    const [phrase,type]=useState(returning?'':initial)
    const [restored,restore]=useState(returning)
    const [enabled,pick]=useState(()=>returning?saved.keys:actionIntent(initial)?.selected||[])
    const [scope,restrict]=useState(returning?saved.scope:null)
    const [state,set]=useState({})
    const [at,aim]=useState(null)
    const ref=useRef(),pending=useRef(null),target=useRef('')
    const {page,selected=[],offers,opened,waiting,stopped,error}=state
    const intent=actionIntent(phrase)
    const choices=phrase?intent?.choices||[]:restored?saved.keys:[]
    const ready=!!intent&&enabled.length>=1&&enabled.length<=3
    const available=scope||scopeOption
    const checking=offers?.find(entry=>entry.key===opened)
    const focus=selector=>{target.current=selector}
    useLayoutEffect(()=>{
      if(!target.current||typeof document==='undefined')return
      const selector=target.current
      target.current=''
      const at=document.activeElement
      if(at&&at!==document.body){
        // Only the history button in this reader may hand focus to the
        // loading card. On completion, respect a move to another control.
        const owner=waiting&&state.job?.restore&&['back','forward'].includes(at.dataset?.deep)&&
          at.closest('.dpa-content')
        if(!owner||owner!==ref.current?.closest('.dpa-content')){
          if(!ref.current?.contains(at)||at.closest?.('.dpa-context'))return
        }
      }
      ref.current?.querySelector(selector)?.focus()
    },[state])
    function abort(){
      pending.current?.abort()
      pending.current=null
    }
    function reset(){
      abort()
      aim(null)
      set({})
    }
    function update(text){
      reset()
      type(text)
      restore(false)
      pick(actionIntent(text)?.selected||[])
    }
    function cancel(){
      abort()
      focus('[data-deep=action-retry]')
      set({...state,waiting:null,stopped:true})
    }
    function finish(next){
      focus('[data-action-focus]')
      set(next)
    }
    async function run(job){
      if(pending.current)return
      const controller=new AbortController()
      pending.current=controller
      const signal=controller.signal
      const base=job.kind==='near'?{page:state.page,selected:state.selected}:{}
      focus('[data-deep=action-cancel]')
      set({...base,waiting:job.kind,job})
      try{
        if(job.kind==='near'){
          const picks=selected.map(key=>page.items.find(item=>item.key===key))
          if(picks.some(entry=>!entry))throw failure()
          const offers=await compareOptions(api,path,picks,signal)
          if(signal.aborted)return
          // A deliberate comparison refreshes suggestions only. Names from
          // history belong to one exact site, never to its neighbours.
          if(job.context){
            const match=offers.find(entry=>entry.key===job.context.key)
            if(!match)throw failure()
            match.context=job.context
          }
          finish({...base,offers,opened:offers.length===1?offers[0].key:null})
          return
        }
        const request=actionRequest(enabled,scope?.id,job.cursor)
        const data=await api(path+'/action-calls',{method:'POST',cache:'no-store',body:JSON.stringify(request),signal})
        if(signal.aborted)return
        const items=actionPage(path,request,data,callRows)
        const result={page:{items,data,trail:job.trail}}
        if(job.restore){
          const current=items.find(e=>e.key===job.restore.key)
          if(!current)throw failure()
          const sites=saved.sites??[current.key]
          if(!Array.isArray(sites)||sites.length>3||!sites.includes(current.key)||
              new Set(sites).size!==sites.length)throw failure()
          result.offers=[{...current,context:job.restore}]
          result.selected=sites.filter(key=>items.some(entry=>entry.key===key))
          result.missing=sites.length-result.selected.length
          result.opened=current.key
        }
        aim(result.opened||null)
        finish(result)
      }catch(reason){
        if(!signal.aborted){
          focus('[data-deep=action-retry]')
          set({...base,job,error:reason?.status===409?failure():reason})
        }
      }finally{
        if(pending.current===controller)pending.current=null
      }
    }
    const search=(cursor=null,trail=[],restore=null)=>run({kind:'search',cursor,trail,restore})
    useLayoutEffect(()=>{
      // Back restores one bookmarked page only. Never replay a path on mount.
      if(returning)search(saved.cursor,saved.trail,returned)
      return abort
    },[])
    function retry(){
      if(state.job)run(state.job)
    }
    function again(){
      focus('[data-deep=action-site][aria-pressed=true]')
      aim(selected[0])
      set({page,selected})
    }
    function choose(key){
      finish({...state,opened:key})
    }
    function capture(){
      const sites=selected.length>1?{sites:[...selected]}:{}
      return {question:{action:{keys:[...enabled],scope,cursor:page.data.start_cursor,trail:page.trail,...sites}}}
    }
    function move(e){
      if(!['ArrowUp','ArrowDown','Home','End'].includes(e.key)||e.ctrlKey||e.shiftKey||e.metaKey||e.altKey)return
      const options=Array.from(ref.current.querySelectorAll('[data-deep=action-site]:not(:disabled)'))
      const at=options.indexOf(e.currentTarget)
      const next=e.key==='Home'?0:e.key==='End'?options.length-1:e.key==='ArrowUp'?at-1:at+1
      if(options[next]){e.preventDefault();options[next].focus()}
    }

    function form(){
      return h('form',tag('action-form',{className:'dpa-question-form',onSubmit:e=>{
        e.preventDefault()
        if(ready&&!waiting)search()
      }}),
        h(Modes,{kind:'action',select:key=>key!=='action'&&select(key)}),
        h('div',{className:'dpa-api-query'},
          h('label',null,t('What does the application do?','Что делает программа?'),
            h('input',tag('action-query',{type:'search',value:phrase,maxLength:160,autoComplete:'off',
              placeholder:t('Describe an action in English or Russian','Опишите действие по-русски или по-английски'),
              onChange:e=>update(e.target.value),'aria-invalid':!intent}))),
          h('button',tag('action-submit',{type:'submit',className:'primary',disabled:!ready||!!waiting}),
            t('Find starting points','Найти места'))),
        choices.length>0&&h('div',{className:'dpa-action-terms',role:'group',
          'aria-label':t('Search terms','Условия поиска')},...choices.map(key=>{
          const item=actionWord(key),added=enabled.includes(key)
          return button(h(Fragment,null,h('strong',null,t(...item.label)),h('small',null,item.group.join(' / '))),()=>{
            reset()
            pick(toggle(enabled,key,3))
          },tag('action-term',{key,'data-word':key,'aria-pressed':added,disabled:!added&&enabled.length>=3}))
        })),
        !intent?h('p',{role:'alert'},t('Use one line of up to 160 characters.','Введите одну строку до 160 символов.')):
          h('p',{className:'dpa-dim',role:'status'},choices.length?
            t('Choose up to three groups. A name must include a part from each active group.',
              'Можно выбрать до трёх групп. Ищем в имени хотя бы одну часть из каждой выбранной группы.'):
            phrase.trim()?t('No words recognized. Try a simple verb or noun, or use API calls.',
              'Слова не распознаны. Попробуйте простой глагол или существительное либо откройте «Вызовы API».'):
              t('Try a short phrase such as “Print a page”. Only recognized words are used.',
                'Напишите коротко, например «Печать страницы». Поиск учитывает только распознанные слова.')),
        h('div',{className:'dpa-head'},
          h('small',null,t('Imported names in ELF x86-64','Имена импортов в ELF x86-64'),' · ',
            scope?scope.name||scope.id.slice(0,12):t('All modules','Все модули')),
          available&&button(scope?t('All modules','Все модули'):t('Limit to ','Только ')+
            (available.name||available.id.slice(0,12)),()=>{
            reset()
            restrict(scope?null:{id:available.id,name:available.name})
          },tag('action-scope',{className:'dpa-link'}))))
    }

    function results(){
      const {items,data,trail}=page
      const current=items.some(item=>item.key===at)&&(selected.length<3||selected.includes(at))?
        at:selected[0]||items[0]?.key
      const previous=()=>search(trail.at(-1),trail.slice(0,-1))
      const next=()=>search(data.next,[...trail.slice(-99),data.start_cursor])
      const title=t('Name matches','Совпадения по имени')
      return h('section',tag('action-results',{className:'dpa-action-options',
        'data-total':data.total,'data-partial':true,'data-status':data.status}),
        h('div',{className:'dpa-head'},
          h('h3',{tabIndex:-1,'data-action-focus':true},title,' · ',number(data.total)),
          h('span',{role:'status'},status(data.status),' · ',number(data.processed),' / ',number(data.modules),
            ' ',t('modules','модулей'))),
        h('p',{className:'dpa-warn'},t('Only names match so far. A common path and runtime behavior are unverified.',
          'Пока совпали только имена. Общий путь и поведение при запуске не проверены.')),
        !!data.limits.length&&h('details',null,
          h('summary',null,t('Coverage limits','Ограничения охвата')),
          h('ul',null,...data.limits.map((limit,i)=>h('li',{key:i},previewText(limit))))),
        !items.length?h('p',{role:'status'},data.status==='pending'?
          t('The index is still being built. Search again later.','Индекс ещё заполняется. Повторите поиск позже.'):
          data.status==='unavailable'?t('No supported import observations are available.',
            'Для этого набора нет данных о поддерживаемых импортах.'):
            t('No matching names in this index. Try removing a group or changing the wording.',
              'В индексе нет таких совпадений. Снимите одно условие или измените формулировку.')):
          h(Fragment,null,
            h('div',{className:'dpa-head'},
              h('span',{role:'status'},t('Pick 1–3 sites on this page','Выберите 1–3 места на странице'),
                ' · ',selected.length,' / 3'),
              button(t('Show nearby names','Показать соседние имена'),()=>run({kind:'near'}),
                tag('action-near',{className:'primary',disabled:!selected.length}))),
            items.length>1&&h('small',null,t('↑ ↓ move · Space selects · Shift+Tab goes to nearby names',
              '↑ ↓ перемещение · Пробел выбор · Shift+Tab к соседним именам')),
            h('div',{className:'dpa-action-sites',role:'group','aria-label':title},
              ...items.map(({key,row})=>{
                const active=selected.includes(key)
                return button(h(Fragment,null,name(row,enabled),h('small',null,location(row))),()=>{
                  aim(key)
                  set({page,selected:toggle(selected,key,3)})
                },tag('action-site',{key,'data-module':row.module,'data-site':row.site,
                  tabIndex:key===current?0:-1,onFocus:()=>aim(key),
                  'data-symbol':row.info.symbol,'aria-pressed':active,disabled:!active&&selected.length>=3,onKeyDown:move}))
              })),
            (trail.length>0||data.next)&&h('div',{className:'dpa-actions'},
              button(t('Previous','Назад'),previous,tag('action-previous',{disabled:!trail.length})),
              h('span',null,number(data.start),'–',number(data.start+items.length-1),' / ',number(data.total)),
              button(t('Next','Далее'),next,tag('action-next',{disabled:!data.next})),
              !!selected.length&&h('small',null,t('Another page clears this choice.',
                'При переходе на другую страницу выбор сбросится.')))))
    }

    function candidates(){
      return h(Fragment,null,
        h('div',{className:'dpa-head'},
          button(t('Back to sites','К местам вызова'),again,tag('action-back',{className:'dpa-link'})),
          h('strong',null,text(enabled.map(actionWord))),
          checking&&selected.length>1&&button(t('Compare sites','Сравнить места'),
            ()=>offers.length===selected.length?choose(null):run({kind:'near',context:checking.context}),
            tag('action-compare',{className:'dpa-link'}))),
        !!state.missing&&h('p',tag('action-missing-sites',{className:'dpa-warn',role:'status'}),
          t('Some selected sites are no longer on this page. Review the remaining selection.',
            'Часть выбранных мест больше не видна на этой странице. Сверьте оставшиеся места.')),
        h('small',{className:'dpa-dim'},t('Word hints help you choose. Only the next check tests the path.',
          'Подсказки по словам помогают выбрать имена. Путь проверяется на следующем шаге.')),
        !checking?h(Alternatives,{choices:offers,keys:enabled,choose}):
          h('article',tag('action-selected',{className:'dpa-action-pick','data-module':checking.row.module,
            'data-site':checking.row.site}),
            h('div',{className:'dpa-head',tabIndex:-1,'data-action-focus':true},
              name(checking.row,enabled),h('small',null,location(checking.row))),
            h(CallContext,{key:checking.key,path,active:true,row:checking.row,context:checking.context,generation,
              prepared:checking.data,guide:source=>guide(source,enabled),capture,catalog,renderSave:onSave})))
    }

    return h('div',tag('action-picker',{ref,className:'dpa-action',onKeyDown:e=>{
      if(e.key==='Escape'&&waiting){e.preventDefault();cancel()}
    }}),
      !offers&&form(),
      waiting&&h('div',{className:'dpa-head'},
        h('p',{role:'status'},waiting==='near'?t('Reading the selected sites…','Читаем выбранные места…'):
          t('Searching imported names…','Ищем среди импортированных имён…')),
        button(t('Cancel','Отменить'),cancel,tag('action-cancel'))),
      (error||stopped)&&h('div',{className:'dpa-head'},
        error?h(Failure,{error}):h('p',{role:'status'},t('Stopped.','Остановлено.')),
        button(t('Retry','Повторить'),retry,tag('action-retry'))),
      !waiting&&page&&(offers?candidates():results()))
  }
}
