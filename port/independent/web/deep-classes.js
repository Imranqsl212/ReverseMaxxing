// SPDX-License-Identifier: MIT
import {queryURL,targetOf,sameTarget} from './deep-model.js'

// This profile returns at most 128 complete records and 256 KiB of metadata.
// Request them only on demand so that a module list never triggers file reads.
const profile='mach-cxx/1/arm64-itanium-class-si',maxClasses=128,pageSize=12
const hash=value=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)
const hex=value=>typeof value==='string'&&/^0x(?:0|[1-9a-f][0-9a-f]{0,15})$/.test(value)
const text=value=>typeof value==='string'&&!!value
const strings=values=>Array.isArray(values)&&values.every(text)
const fail=deepProblem=>Object.assign(Error(deepProblem),{deepProblem})

export const supportsClasses=item=>item?.format==='Mach-O'&&item.architecture==='arm64'&&hash(item.id)&&hash(item.sha256)

function validRow(row){
  if(!text(row?.qualified)||!text(row.name)||!text(row.origin)||!strings(row.scopes)||
    [...row.scopes,row.name].join('::')!==row.qualified||!Array.isArray(row.ancestors)||
    !Array.isArray(row.slots)||row.slots.length>128)return false
  const {parent,ancestors,rtti,table,slots,qualified}=row,first=ancestors[0]
  if(!rtti&&!table||!rtti&&ancestors.length||!table&&slots.length||
    ancestors.some(a=>!text(a?.qualified)||!hex(a.rva)||!hex(a.site))||
    parent?.qualified!==first?.qualified||parent?.site!==first?.site||parent?.rva!==first?.rva)return false
  if(rtti&&(!['class','single'].includes(rtti.kind)||rtti.kind==='class'&&parent||
    ![rtti.rva,rtti.name_site,rtti.name_rva].every(hex)||![rtti.metaclass,rtti.encoded,rtti.library].every(text)||
    !Number.isSafeInteger(rtti.addend)||[rtti.symbol,rtti.name_symbol].some(s=>s!=null&&!text(s))))return false
  if(table&&(!slots.length||![table.rva,table.address_point,table.type_site].every(hex)||
    table.offset_to_top!==0||!['named','candidate'].includes(table.status)||
    (table.status==='named'?!text(table.symbol):table.symbol!=null||!rtti)))return false
  const owners=new Set([qualified,...ancestors.map(a=>a.qualified)])
  return slots.every((s,i)=>s?.index===i&&text(s.origin)&&hex(s.target)&&hex(s.site)&&strings(s.qualifiers)&&
    BigInt(s.site)===BigInt(table.address_point)+8n*BigInt(i)&&
    (s.method==null?s.symbol==null&&s.owner==null&&!s.qualifiers.length:
      text(s.method)&&text(s.symbol)&&owners.has(s.owner)))
}

export function classRows(data,module){
  if(!supportsClasses(module)||data?.module!==module.id||data.sha256!==module.sha256)throw fail('identity')
  const {items,counts}=data
  if(data.profile!==profile||data.partial!==true||data.next!=null||
    !strings(data.reasons)||!strings(data.limits)||data.limits.length!==data.reasons.length+1||
    !Array.isArray(items)||items.length>maxClasses||items.some(row=>!validRow(row))||
    new Set(items.map(row=>row.qualified)).size!==items.length||
    (items.length?!hex(data.imagebase)||data.status!=='partial':data.status!=='unavailable')||
    !Number.isSafeInteger(counts?.unsupported_typeinfo)||counts.unsupported_typeinfo<0)throw fail('receipt')
  const slots=items.flatMap(row=>row.slots)
  if(counts.classes!==items.length||counts.typeinfo!==items.filter(row=>row.rtti).length||
    counts.parents!==items.filter(row=>row.parent).length||
    counts.named_tables!==items.filter(row=>row.table?.status==='named').length||
    counts.candidate_tables!==items.filter(row=>row.table?.status==='candidate').length||
    counts.slots!==slots.length||counts.method_names!==slots.filter(s=>s.method).length)throw fail('receipt')
  return items
}

// Only selectors go into history. Filtering neither changes the header
// totals nor fetches any bodies. Parent addresses are data, never code.
export function classPage(rows,{query='',page=0,key}={}){
  const q=query.trim().toLowerCase(),hit=value=>value?.toLowerCase().includes(q)
  const matches=q?rows.filter(row=>[row.qualified,row.rtti?.rva,row.table?.rva,row.table?.symbol].some(hit)||
    row.slots.some(slot=>[slot.method,slot.owner,slot.symbol,slot.site,slot.target].some(hit))):rows
  const total=matches.length,start=page*pageSize
  const items=matches.slice(start,start+pageSize)
  return {total,start,items,active:key===undefined?items[0]:items.find(row=>row.qualified===key)}
}

export function parentPosition(rows,parent){
  const index=rows.findIndex(row=>row.rtti?.rva===parent.rva&&row.qualified===parent.qualified)
  return index<0?null:{query:'',page:Math.floor(index/pageSize),key:parent.qualified,focus:'class'}
}

export function classFunction(module,slot,detail){
  if(!supportsClasses(module)||!hex(slot?.target))return null
  const target={module:module.id,rva:slot.target}
  return sameTarget(targetOf(detail?.function),target)?target:null
}

const limitations={
  'ambiguous-table':'Найдены несколько основных таблиц для одного типа. Таблица не выбрана.',
  'ambiguous-type-name':'Разные записи содержат одно имя. Неоднозначные связи опущены.',
  'class-byte-limit':'Достигнут предел размера результата. Показаны только целые записи.',
  'class-limit':'Достигнут предел числа классов.',
  'conflicting-table-symbols':'Символ таблицы расходится с метаданными типа.',
  'conflicting-type-symbols':'Символ типа расходится с записанным именем.',
  'empty-function-list':'В разделе кода нет объявленных начал локальных функций.',
  'fixup-limit':'Достигнут предел числа записей о корректировке указателей.',
  'function-limit':'Таблица начал функций превышает допустимый размер.',
  'function-start-encoding':'Кодировка таблицы начал функций не поддерживается.',
  'invalid-metadata':'Не удалось согласованно прочитать метаданные загрузчика.',
  'invalid-parent-chain':'Повторяющаяся или слишком длинная цепочка предков пропущена.',
  'method-symbol-unavailable':'У части указателей нет однозначного имени метода и класса.',
  'missing-constant-fixups':'В сегменте констант нет пригодной таблицы корректировок указателей.',
  'missing-loader-data':'Для проверки нужны цепочки корректировок указателей и локальная таблица начал функций.',
  'missing-type-information':'Для части таблиц с символом нет RTTI. Связи с базовыми классами неизвестны.',
  'multiple-or-virtual-bases':'Профиль поддерживает только одиночное невиртуальное наследование.',
  'name-limit':'Таблица символов или имён превышает предел для этого профиля.',
  'no-class-evidence':'Не удалось подтвердить сведения о типах или таблицу с символом.',
  'no-constant-section':'Нет необходимых разделов кода и констант.',
  'slot-limit':'Достигнут предел числа записей в таблице виртуальных функций.',
  'table-limit':'Достигнут предел числа возможных таблиц.',
  'table-symbol-unavailable':'Таблицы без совпавшего символа отмечены как кандидаты по RTTI и указателям.',
  'table-unavailable':'Для части типов не найдено однозначной таблицы с объявленным началом функции.',
  'type-limit':'Достигнут предел числа привязок к информации о типе.',
  'unknown-parent':'Дескриптор одиночного наследования ссылается на неподтверждённый базовый класс.',
  'unsupported-fixups':'Нужны несжатые цепочки указателей arm64 в формате 64_OFFSET.',
  'unsupported-image':'Поддерживаются только обычные программы и библиотеки Mach-O arm64.',
  'unsupported-layout':'Структура образа выходит за рамки поддерживаемого профиля Mach-O.',
  'unsupported-type-name':'Поддерживаются только простые идентификаторы Itanium.'
}

export function createClasses(React,{t,button,tag,number,status,useRead,Failure}){
  const {createElement:h,Fragment,useState,useRef,useEffect,useLayoutEffect}=React
  const code=value=>h('code',null,value)

  function Scope({data}){
    const {counts:c,reasons,limits}=data
    const stats=[
      [t('Classes','Классы'),c.classes],['RTTI',c.typeinfo],
      [t('Parent links','Связи с базовым классом'),c.parents],
      [t('Unsupported RTTI','RTTI вне профиля'),c.unsupported_typeinfo],
      [t('Named tables','Таблицы с символом'),c.named_tables],
      [t('Candidate tables','Возможные таблицы'),c.candidate_tables],
      [t('Slots','Указатели'),c.slots],[t('Named methods','Указатели с именем'),c.method_names]
    ]
    return h(Fragment,null,
      h('dl',{className:'dpa-counts'},...stats.map(([name,count])=>
        h('div',{key:name},h('dt',null,name),h('dd',null,number(count))))),
      h('div',null,
        h('p',{className:'dpa-warn'},t(
          'Static pointers only. The method called at runtime and the full table length remain unknown.',
          'Видны только статические указатели. Какой метод вызывается при выполнении и какова полная длина таблицы, неизвестно.')),
        h('details',{open:data.status==='unavailable'||undefined},
          h('summary',null,t('Source and limits','Источник и ограничения'),' · ',code(data.profile)),
          h('p',{title:limits[0]},t(limits[0],
            'Все RVA относятся к этому модулю. Указатель ведёт к объявленному началу функции. Поля исходного типа не восстановлены. Часть имени может обозначать внешний класс или пространство имён.')),
          !!reasons.length&&h('ul',null,...reasons.map((reason,i)=>
            h('li',{key:i,title:limits[i+1]},t(limits[i+1],Object.hasOwn(limitations,reason)?limitations[reason]:limits[i+1])))),
          data.imagebase&&h('p',null,t('Preferred base','База образа'),' ',code(data.imagebase)),
          code('SHA-256 '+data.sha256))))
  }

  function Evidence({row}){
    const {rtti,table}=row
    return h('details',{className:'dpa-class-source'},
      h('summary',null,row.origin),
      rtti&&h(Fragment,null,
        h('div',null,'RTTI ',code(rtti.rva),' · ',code(rtti.library),' · ',code(rtti.metaclass+' + '+rtti.addend)),
        h('div',null,t('Type name','Имя типа'),' ',code(rtti.name_site+' → '+rtti.name_rva),' · ',code(rtti.encoded)),
        rtti.symbol&&h('div',null,code(rtti.symbol)),rtti.name_symbol&&h('div',null,code(rtti.name_symbol))),
      table&&h(Fragment,null,
        h('div',null,t('Table','Таблица'),' ',code(table.rva),' · ',t('Type entry','Запись типа'),' ',code(table.type_site),
          ' · ',t('Address point','Точка адресации'),' ',code(table.address_point),' · ',code('offset_to_top '+table.offset_to_top)),
        table.symbol&&h('div',null,code(table.symbol))))
  }

  // Mount on an explicit click only. Closing the class or changing the
  // project cancels the GET. A declaration alone must not change selection.
  function Check({path,module,slot,open,catalog}){
    const {data,error,loading,retry}=useRead(queryURL(path+'/function',{module:module.id,rva:slot.target,refine:false}))
    const exact=classFunction(module,slot,data),done=useRef(false)
    useEffect(()=>{
      if(exact&&!error&&!done.current){done.current=true;open(exact)}
    },[data,error])
    if(error?.status===404)return h('div',{className:'dpa-actions',role:'status'},
      h('span',{className:'dpa-warn'},t('No exact function in the index yet.','В индексе пока нет точного совпадения.')),
      button(t('Retry','Повторить'),retry),button(t('See loader entry','Открыть запись загрузчика'),
        ()=>catalog(slot.target),tag('class-catalog')))
    if(loading)return h('small',{role:'status'},t('Checking the function index…','Проверяем индекс функций…'))
    return h(Failure,{error:error||(!exact&&{deepProblem:'identity'}),retry})
  }

  function Details({row,rows,position,change,path,module,visit,catalog}){
    const [checking,check]=useState(null)
    return h('div',{className:'dpa-class-detail'},
      h(Evidence,{row}),
      !row.rtti&&h('p',{className:'dpa-warn'},t('No RTTI. Parent links unknown.','Нет RTTI. Базовые классы неизвестны.')),
      row.rtti?.kind==='single'&&!row.parent&&h('p',{className:'dpa-warn'},t('Unverified parent','Базовый класс не подтверждён')),
      !!row.ancestors.length&&h('div',{className:'dpa-actions'},
        h('strong',null,t('Base classes','Базовые классы')),
        ...row.ancestors.map(parent=>{
          const to=parentPosition(rows,parent)
          const name=h(Fragment,null,parent.qualified,' ',code(parent.site+' → '+parent.rva))
          return to?button(name,()=>change(to),tag('class-parent',{className:'dpa-link',key:parent.rva,'data-rva':parent.rva})):
            h('span',{key:parent.rva},name,' · ',t('Outside this list','Вне списка'))
        })),
      !!row.slots.length&&h('ol',{className:'dpa-slots'},...row.slots.map(slot=>{
        const name=slot.method?[slot.owner+'::'+slot.method,...slot.qualifiers].join(' '):t('Method unknown','Метод неизвестен')
        const capture={classPosition:{...position,key:row.qualified,focus:slot.site}}
        return h('li',{key:slot.site},
          h('span',{className:'dpa-dim'},'#',slot.index),
          h('div',null,slot.method?code(name):h('span',{className:'dpa-dim'},name),
            slot.symbol&&h('div',null,code(slot.symbol))),
          h('div',{className:'dpa-actions'},code(slot.site+' → '),
            button(code(slot.target),()=>check(slot.site),tag('class-slot',{className:'dpa-link',
              'data-site':slot.site,'data-rva':slot.target,
              'aria-label':[t('Find function','Найти функцию'),slot.target,name,slot.site].join(' · ')}))),
          checking===slot.site&&h(Check,{path,module,slot,open:target=>visit(target,null,null,capture),
            catalog:rva=>catalog(module,rva,null,capture)}))
      })),
      !!row.slots.length&&h('small',null,t('Slot sources','Источники указателей'),' · ',
        [...new Set(row.slots.map(s=>s.origin))].join(' · ')))
  }

  function List({rows,module,path,position,go,visit,catalog}){
    const {query='',page=0,focus}=position
    const {items,active,start,total}=classPage(rows,position)
    const list=useRef()
    const change=(classPosition,mode='push')=>go({classPosition},mode)
    useLayoutEffect(()=>{
      if(!focus||!list.current)return
      const buttons=list.current.querySelectorAll('[data-deep=class-slot]')
      const element=Array.from(buttons).find(node=>node.dataset.site===focus)||
        list.current.querySelector('[aria-expanded=true]')||list.current.querySelector('button')
      element?.focus({preventScroll:true})
      element?.scrollIntoView({block:'nearest'})
    },[focus,page,active?.qualified])
    return h(Fragment,null,
      h('div',{className:'dpa-head'},
        h('label',null,t('Class, method or RVA','Класс, метод или RVA'),
          h('input',tag('class-query',{type:'search',value:query,maxLength:256,
            onChange:event=>change({query:event.target.value},'replace')}))),
        h('div',{className:'dpa-actions'},
          h('span',{role:'status'},total?number(start+1)+'–'+number(start+items.length)+
            t(' of ',' из ')+number(total):t('No matches','Совпадений нет')),
          rows.length>pageSize&&h(Fragment,null,
            button(t('Previous','Назад'),()=>change({query,page:page-1,focus:'class'}),
              tag('class-previous',{disabled:!page})),
            button(t('Next','Далее'),()=>change({query,page:page+1,focus:'class'}),
              tag('class-next',{disabled:start+items.length>=total}))))),
      h('div',{ref:list},...items.map(row=>{
        const expanded=row===active,kind=row.table?.status
        return h('article',{key:row.qualified,'data-class':row.qualified,'data-table':kind||'unknown'},
          h('h3',null,button(h(Fragment,null,
            h('span',null,row.qualified),
            h('span',{className:'dpa-actions'},
              h('small',null,row.rtti?'RTTI '+row.rtti.rva:t('No RTTI','Нет RTTI')),
              h('small',{className:kind==='named'?'':'dpa-warn'},
                kind==='named'?t('Named table','Таблица с символом'):kind==='candidate'?
                  t('Candidate table','Возможная таблица'):t('Unknown table','Таблица не установлена')),
              row.table&&code(row.table.rva))),
          ()=>change({...position,key:expanded?null:row.qualified,focus:undefined},'replace'),
          tag('class-toggle',{className:'dpa-class-toggle','aria-expanded':expanded}))),
          expanded&&h(Details,{row,rows,position,change,path,module,visit,catalog}))
      })))
  }

  return function Classes({view,path,go,visit,catalog}){
    const {classes:module,classPosition:position={}}=view,heading=useRef()
    const url=supportsClasses(module)&&queryURL(path+'/classes',{module:module.id,limit:maxClasses})
    const {data,error,loading,retry}=useRead(url)
    useLayoutEffect(()=>{if(!position.focus)heading.current?.focus({preventScroll:true})},[module?.id])
    let rows,issue
    if(data&&!error)try{rows=classRows(data,module)}catch(problem){issue=problem}
    return h('section',tag('class-evidence',{className:'dpa-classes','data-module':module?.id,
      'data-status':rows?data.status:undefined}),
      h('div',{className:'dpa-head'},
        h('h2',{ref:heading,tabIndex:-1},t('C++ class evidence','Сведения о классах C++'),' · ',module?.name),
        rows&&status(data.status)),
      loading&&h('p',{role:'status'},t('Reading type metadata…','Проверяем метаданные типов…')),
      h(Failure,{error:error||issue||(!url&&fail('identity')),retry:url?retry:null}),
      rows&&h(Scope,{data}),
      !!rows?.length&&h(List,{rows,module,path,position,go,visit,catalog}))
  }
}
