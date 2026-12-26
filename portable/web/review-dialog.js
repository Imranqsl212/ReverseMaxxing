// SPDX-License-Identifier: MIT
import {t} from './language.js'
import {digest,limits} from './project.js'
import {parseReview,createFeedback,reportedReference,reviewByteLimit} from './build-review.js'

const el=(tag,text,props={})=>Object.assign(document.createElement(tag),{textContent:text,...props})
const label=(kind)=>{
  const names={
    functions:['Function','Функция'],sections:['Section','Секция'],imports:['Import','Импорт'],exports:['Export','Экспорт'],
    indexed:['Indexed','Есть в индексе'],missing:['Missing','Нет данных'],ambiguous:['Ambiguous','Несколько совпадений'],
    stale:['Out of date','Устарело'],partial:['Partial','Частичные данные'],
    user:['Entered by author','Указано автором'],fixture:['Recorded fixture','Записанный пример'],
    prediction:['Unverified prediction','Непроверенный прогноз'],
    confirmed:['Confirmed','Подтверждено'],disputed:['Disputed','Оспорено'],unresolved:['Unresolved','Нет решения']
  }
  return t(...names[kind])
}
function values(pairs){
  const list=el('dl','')
  for(const [name,value] of pairs)
    list.append(el('dt',name),el('dd',value===''||value==null?'—':value,{dir:'auto'}))
  return list
}

// A matching SHA-256 checks only the file bytes at the time of selection.
// Never send those bytes to the host or attach them to the active project.
function reference(side,group,ref,other,readBytes,onCheck){
  const name=side.toUpperCase()
  const report=reportedReference(group,ref)
  const entry=el('section','')
  const details=el('details','')
  details.append(el('summary',t('Reference details','Данные ссылки')),
    values([['SHA-256',ref.sha256],[t('Engine','Движок'),ref.engine||t('Unknown','Неизвестен')],
      [t('Item size, bytes','Размер записи в байтах'),ref.size],[t('Item SHA-256','SHA-256 записи'),ref.digest]]))
  const status=el('p','',{id:'evidence-status-'+side,role:'status'})
  const choose=el('button',t('Check file ','Сверить файл ')+name)
  const file=el('input','',{type:'file',hidden:true,id:'evidence-file-'+side})
  const unlink=el('button','',{id:'evidence-unlink-'+side})
  const actions=el('div','',{className:'evidence-actions'})
  actions.append(file,choose,unlink)
  let active
  function clear(message=t('No local file selected','Локальный файл не выбран')){
    active?.abort()
    active=null
    status.textContent=message
    unlink.hidden=true
    onCheck(side,false)
  }
  clear()
  choose.onclick=()=>file.click()
  unlink.onclick=()=>{clear();choose.focus()}
  file.onchange=async()=>{
    const selected=file.files[0]
    file.value=''
    if(!selected)return
    clear()
    if(!selected.size||selected.size>limits.file){
      clear(t('Choose a file from 1 byte to 128 MiB.','Выберите файл от 1 байта до 128 МиБ.'))
      return
    }
    const task=active=new AbortController()
    status.textContent=t('Checking locally…','Сверяем локально…')
    unlink.hidden=false
    unlink.textContent=t('Cancel','Отмена')
    try{
      const bytes=await readBytes(selected,task.signal)
      if(task.signal.aborted)return
      const hash=await digest(bytes)
      if(task.signal.aborted)return
      if(hash!==ref.sha256){
        const opposite=side==='a'?'B':'A'
        clear(hash===other.sha256?t(
          'SHA-256 mismatch. This file matches '+opposite+'. Select file '+name+'.',
          'SHA-256 не совпал. Хеш соответствует '+opposite+'. Выберите файл '+name+'.'):
          t('SHA-256 mismatch. Select the original file.','SHA-256 не совпал. Выберите исходный файл.'))
        return
      }
      onCheck(side,true)
      status.textContent=t('SHA-256 matched at selection','SHA-256 совпал при выборе файла')
      unlink.textContent=t('Clear check','Сбросить сверку')
    }catch{
      if(!task.signal.aborted)clear(t('Could not check this file. Try again.','Не удалось сверить файл. Повторите попытку.'))
    }
  }
  entry.append(el('h3',name+' · '+ref.sha256.slice(0,12)),
    el('p',t('Author’s report','В отчёте автора')+' · '+label(report.state)+' · RVA '+(ref.rva??'—')+
      (ref.engine.trim()?'':t(' · Unknown engine',' · Движок неизвестен'))),
    details)
  if(report.state!==ref.state)entry.append(el('p',t(
    'The report calls this location indexed but omits part of its reference.',
    'В отчёте указано совпадение с индексом, но часть данных ссылки отсутствует.')))
  if(ref.excerpt){
    const excerpt=el('details','',{id:'evidence-excerpt-'+side,open:!!report.location&&report.state==='indexed'})
    const title=report.location?t('Author’s citation','Ссылка автора')+' · '+report.location:
      t('Shared excerpt','Фрагмент из отчёта')
    excerpt.append(el('summary',title))
    if(report.context){
      const {cited,first,last,rows}=report.context
      const code=el('pre','',{dir:'ltr'})
      for(const [i,row] of rows.entries()){
        if(i)code.append('\n')
        code.append(first+i===cited?el('mark',row):row)
      }
      excerpt.append(el('p',t('Shared lines','Переданы строки')+' · L'+first+'–L'+last),code)
    }else if(report.location&&!report.line)excerpt.append(el('p',t('Only a locator was shared. Request the full line.',
      'В отчёте указана только позиция. Запросите строку целиком.')))
    else{
      excerpt.append(el('pre',report.line??ref.excerpt,{dir:'auto'}))
      if(report.line)excerpt.append(el('p',t(
        'This citation shows one line. Check the surrounding conditions before drawing a conclusion.',
        'В ссылке одна строка. Перед выводом сверьте окружающие условия.')))
    }
    if(report.state!=='indexed')excerpt.append(el('p',t('Check this excerpt against the original view.',
      'Сверьте фрагмент с исходным представлением.')))
    entry.append(excerpt)
  }
  entry.append(status,actions)
  const location=[ref.rva&&'RVA '+ref.rva,report.location].filter(Boolean)
  const citation=location.length?[name,...location].join(' · '):null
  return {entry,clear,citation}
}

export function reviewDialog({downloadText,readBytes}){
  const dialog=document.getElementById('evidence-dialog')
  let pending=false
  function open(bytes){
    if(dialog.open)throw Error(t('Finish or close the current review first.','Сначала завершите или закройте текущую рецензию.'))
    let review
    try{
      if(bytes.byteLength>reviewByteLimit)throw Error()
      review=parseReview(new TextDecoder('utf-8',{fatal:true}).decode(bytes))
    }catch{
      throw Error(t('Invalid Studio review. Choose an evidence v1 JSON up to 128 KiB.',
        'Не удалось открыть рецензию Studio. Выберите JSON формата evidence v1 до 128 КиБ.'))
    }
    const close=el('button',t('Close','Закрыть'),{id:'evidence-close'})
    const reply=el('button',t('Reply','Ответить'),{id:'evidence-reply'})
    const bar=el('div','',{className:'evidence-actions'})
    const title=el('h2',t('Build review','Рецензия на сборки'),{id:'evidence-title',tabIndex:-1})
    bar.append(title,reply,close)
    const author=values([[t('Author’s observation','Наблюдение автора'),review.observation],
      [t('Author’s interpretation','Объяснение автора'),review.interpretation],
      [t('Author’s decision','Решение автора'),label(review.decision)]])
    dialog.replaceChildren(bar,el('p',t('Revision ','Версия ')+review.revision+' · '+review.id,{className:'evidence-id'}),
      el('h3',label(review.group)+' · '+[review.segment,review.item].filter(Boolean).join(' / '),{dir:'auto'}),author)
    const example=review.example
    if(example){
      dialog.append(el('h3',t('Example · ','Пример · ')+label(example.origin)),
        values([[t('Input','Вход'),example.input],['A',example.a],['B',example.b]]))
    }
    const checks=el('p','',{id:'evidence-checks'})
    const matched=new Set()
    function checked(side,ok){
      if(ok)matched.add(side)
      else matched.delete(side)
      checks.textContent=t('File hashes matched locally','Совпадения хешей при локальной сверке')+' · '+matched.size+' / 2'
    }
    const [left,right]=review.refs
    const a=reference('a',review.group,left,right,readBytes,checked)
    const b=reference('b',review.group,right,left,readBytes,checked)
    const pair=el('div','',{className:'evidence-pair'})
    pair.append(a.entry,b.entry)
    if(review.refs[0].sha256===review.refs[1].sha256)dialog.append(el('p',t(
      'A and B share a file digest. Check the order and the location of each reference.',
      'У A и B совпадают хеши файлов. Сверьте порядок сторон и позиции обеих ссылок.')))
    dialog.append(el('p',t(
      'Without originals, only the author’s report is available. Reader can compare local file hashes. It cannot verify the analysis, excerpts or example outputs. Different bytes alone do not prove different behavior.',
      'Без оригиналов доступен только отчёт автора. Reader сверяет хеши файлов. Ссылки, фрагменты кода и результаты примера требуют отдельной проверки. Различие байтов само по себе не доказывает разницу в поведении.')),checks,pair)

    const decision=el('select','',{id:'evidence-decision'})
    for(const [value,caption] of [['unresolved',t('Ask for evidence','Запросить данные')],
      ['confirmed',t('Confirm','Подтвердить')],['disputed',t('Dispute','Оспорить')]])
      decision.append(el('option',caption,{value}))
    const message=el('textarea','',{id:'evidence-text',rows:3,maxLength:4000,autocomplete:'off',
      placeholder:t('What did you check or what is missing?','Что вы проверили или каких данных не хватает?')})
    const preview=el('pre','',{id:'evidence-preview'})
    const details=el('details','')
    details.append(el('summary',t('Preview reply JSON','Предпросмотр ответа в JSON')),preview)
    const download=el('button',t('Download reply','Скачать ответ'),{className:'primary',id:'evidence-download',disabled:true})
    download.setAttribute('aria-keyshortcuts','Control+S Meta+S')
    const saved=el('button',t('I saved the reply','Ответ сохранён'),{id:'evidence-saved',hidden:true})
    const actions=el('div','',{className:'evidence-actions'})
    const feedback=el('p','',{role:'status'})
    actions.append(download,saved)
    // Only the reviewer can add a position to their reply. Keep code,
    // filenames, local check results and decisions out of this shortcut.
    const quotes=el('div','',{className:'evidence-actions'})
    const citations=[]
    for(const [side,{citation}] of [['a',a],['b',b]]){
      if(!citation)continue
      const cite=el('button',t('Cite location ','Сослаться на ')+side.toUpperCase(),
        {id:'evidence-cite-'+side,title:citation})
      const append=()=>[message.value,citation].filter(Boolean).join('\n')
      cite.onclick=()=>{
        if(append().length>message.maxLength)return
        message.value=append()
        update()
        message.focus()
        message.setSelectionRange(message.value.length,message.value.length)
      }
      citations.push(()=>{cite.disabled=message.value.split('\n').includes(citation)||append().length>message.maxLength})
      quotes.append(cite)
    }
    dialog.append(el('label',t('Your decision','Ваше решение'),{htmlFor:decision.id}),decision,
      el('label',t('Your explanation','Ваше пояснение'),{htmlFor:message.id}),message,quotes,
      el('p',t('Share the downloaded reply with the author for import in Studio. It includes your decision, text, IDs, revision and file hashes. Check your text for private details.',
        'Передайте скачанный ответ автору для импорта в Studio. В файле будут решение, текст, идентификаторы, версия и хеши файлов. Проверьте текст на личные данные.')),
      details,actions,feedback)
    let json=''
    function update(){
      pending=!!message.value||decision.value!=='unresolved'
      for(const refresh of citations)refresh()
      feedback.textContent=''
      saved.hidden=true
      json=''
      if(message.value.trim()){
        try{json=JSON.stringify(createFeedback(review,decision.value,message.value),null,2)}
        catch{feedback.textContent=t('Check your reply. Enter up to 4,000 characters.','Проверьте ответ. Введите не более 4 000 символов.')}
      }
      download.disabled=details.hidden=!json
      preview.textContent=json
    }
    reply.onclick=()=>{decision.focus();decision.scrollIntoView({block:'center'})}
    dialog.onkeydown=event=>{
      if((event.ctrlKey||event.metaKey)&&!event.altKey&&!event.isComposing&&event.code==='KeyS'){
        event.preventDefault()
        if(download.disabled)message.focus()
        else download.click()
      }
    }
    update()
    decision.onchange=message.oninput=update
    download.onclick=()=>{
      if(!json)return
      try{
        downloadText('rmx-feedback-'+review.id.slice(0,10)+'.json',json,'application/json')
        saved.hidden=false
        feedback.textContent=t('Check your downloads before closing.','Проверьте загрузку перед закрытием.')
      }catch{
        feedback.textContent=t('Download failed. Try again or copy the JSON preview.','Сбой загрузки. Повторите попытку или скопируйте JSON из предпросмотра.')
      }
    }
    saved.onclick=()=>{
      saved.hidden=true
      pending=false
      feedback.textContent=t('Save acknowledged. You can close this review.','Вы подтвердили сохранение. Рецензию можно закрыть.')
      close.focus()
    }
    function dismiss(){
      if(pending&&!confirm(t('Close and discard the unsaved reply?','Закрыть и потерять несохранённый ответ?')))return
      pending=false
      a.clear()
      b.clear()
      dialog.close()
      dialog.replaceChildren()
      dialog.oncancel=dialog.onkeydown=null
      document.getElementById('open').focus()
    }
    close.onclick=dismiss
    dialog.oncancel=event=>{event.preventDefault();dismiss()}
    dialog.showModal()
    title.focus()
    dialog.scrollTop=0
  }
  return {open,pending:()=>pending}
}
