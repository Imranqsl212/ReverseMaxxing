// SPDX-License-Identifier: MIT
import {prepareFiles,removeAddition,selectionSpace,importDeep,queryURL,projectURL,post,firstView,openingView,autoStarts,startQueryError,readStarts,timeline,verifyReport,
  selections,targetOf,sameTarget,focusIndex,adjacentPage,catalogNavigation,recentViews,canonicalRva,catalogURL,catalogCoverage,previewDetails,
  workspaceMove,indexEntry,indexEntryAt,indexCommand,indexProgress,indexRefresh,revisionChoices,rebuildStored,reportProgress,earlyCount,
  loaderImport,routeNodes,canLocateIncoming,validRangePage,symbolNames,comparisonProjects,comparisonPage,bindingEvidence,roleEvidence} from './deep-model.js'
import {createInspector} from './deep-inspector.js'
import {createQuestions,callLookup,questionProgress} from './deep-questions.js'
import {labelMatches} from './deep-labels.js'
import {canRemember,createPlaces,placeStep} from './deep-place.js'
import {createClasses,supportsClasses} from './deep-classes.js'
import {createDeclarations,declarationView} from './deep-declarations.js'
import {createExportLayout,exportLocation} from './deep-export-layout.js'
import {createReferences} from './deep-references.js'
import {createFragment} from './deep-fragment.js'
import {createFrameRoute,frameMatches} from './deep-frame-route.js'
import {createCalculations} from './deep-calculations.js'
import {createSwitches} from './deep-switches.js'

const unsaved=new Set()
export const pendingDeep=()=>unsaved.size

const states={
  uploading:['Importing','Импорт'],queued:['Queued','В очереди'],running:['Running','Идёт анализ'],
  paused:['Paused','Приостановлено'],partial:['Partial','Частично'],complete:['Pass finished','Проход завершён'],
  cancelled:['Stopped','Остановлено'],error:['Error','Ошибка'],pending:['Waiting','Ожидает'],
  ok:['Analyzed','Разобрано'],skipped:['Skipped','Пропущено'],unknown:['Unknown','Неизвестно'],
  linked:['Linked','Связь найдена'],ambiguous:['Ambiguous','Неоднозначно'],
  possible:['Possible','Предположение'],unresolved:['Unresolved','Не установлено'],
  direct:['Direct call','Прямой вызов'],indirect:['Indirect call','Косвенный вызов'],
  import:['Import','Импорт'],export:['Export','Экспорт'],
  component:['Connected component','Компонента связности'],group:['Subsystem','Подсистема'],
  shared:['Shared utility','Общая функция'],manual:['Manual','Вручную'],
  stable:['Consistent','Согласуется'],review:['Review','Проверить'],changed:['Changed','Изменилось'],
  inventory:['Inventory','Опись'],index:['Function index','Индекс функций'],links:['Links','Связи'],
  functions:['Functions','Функции'],bodies:['Function bodies','Тела функций'],types:['Types','Типы'],
  summary:['Summary','Сводка'],modules:['Modules','Модули'],groups:['Groups','Группы'],
  starts:['Possible starts','Возможные начала функций'],exports:['Exports','Экспорт'],
  observed:['Recorded in code','Зафиксировано в коде'],candidate:['Candidate','Кандидат'],
  ranges:['Preview ranges','Диапазоны предварительного просмотра'],
  indexed:['Indexed','В индексе'],unavailable:['Unavailable','Недоступно'],
  missing:['Unmatched starts','Без точного совпадения'],
  imports:['Imports','Импорт'],dependencies:['Dependencies','Зависимости'],
  open:['Opening modules','Открытие модулей'],edges:['Links','Связи'],
  link:['Linking modules','Связывание модулей'],finish:['Finishing','Завершение'],
  stored:['Stored','Сохранено'],unsupported:['Unsupported','Не поддерживается'],
  committed:['Committed','Записано'],blocked:['Blocked','Заблокировано'],failed:['Failed','Ошибка'],
  managed:['Managed code','Управляемый код'],container:['Container','Контейнер'],empty:['Empty','Пустой'],
  script:['Script','Сценарий'],resource:['Resource','Ресурс'],waiting:['Waiting','Ожидание'],
  copying:['Copying','Копирование'],catalog:['Loader catalog','Каталог загрузчика'],
  files:['Files','Файлы'],ready:['Ready','Готово'],loaded:['Loaded','Загружено']
}
const problems={
  empty:['The selected files are all empty.','Все выбранные файлы пусты.'],
  report:['Choose a nonempty JSON report up to 16 MiB.','Выберите непустой отчёт JSON до 16 МиБ.'],
  count:['Choose up to 100,000 files.','Выберите от 1 до 100 000 файлов.'],
  path:['Each path must be relative, with at most 2,048 characters.','Нужны относительные пути длиной до 2048 символов.'],
  duplicate:['Two names coincide. Choose their parent folder to keep both paths.',
    'Имена совпадают. Выберите общую папку, чтобы сохранить оба пути.'],
  size:['The selection exceeds the exact byte counter.','Не удалось точно вычислить размер выбранных файлов.'],
  name:['Enter a project name of up to 120 characters.','Введите название проекта длиной до 120 символов.'],
  memory:['Choose an engine memory profile.','Выберите профиль памяти движка.'],
  manifest:['The file list exceeds 16 MiB. Choose a smaller folder.','Список файлов больше 16 МиБ. Выберите папку поменьше.'],
  file:['The file changed while Studio was reading it. Choose the file again.',
    'Во время чтения файл изменился. Выберите его заново.'],
  cancelled:['Import stopped. You can start a new copy.','Импорт остановлен. Можно создать новую копию.'],
  receipt:['Studio could not verify the saved data.','Не удалось проверить сохранённые данные.'],
  identity:['The reply belongs to a different location. Reopen the project.',
    'Ответ относится к другой позиции. Откройте проект заново.']
}
// The preview decoder still emits explanatory prose. Keep the original
// available and pass through a newer diagnostic if there is no translation.
const previewMessages={
  'Table entries describe one guarded path. Other targets and runtime choices remain unknown.':
    'Таблица описывает одну ветку с проверкой границ. Возможны другие переходы. Выбор при запуске неизвестен.',
  'Table alternatives could not all be verified. Direct traversal retained.':
    'Часть адресов таблицы не подтверждена. Показаны только прямые переходы.',
  'No supported native modules.':'Поддерживаемые нативные модули не найдены.',
  'Project relationships are still pending.':'Связи проекта ещё не установлены.',
  'Studio closed during analysis.':'Во время анализа Studio закрылась.',
  'Low disk space. Free space for working copies plus 8 GiB, then resume.':
    'Мало места на диске. Освободите место для рабочих копий и ещё 8 ГиБ резерва, затем возобновите разбор.',
  'Only the file prefix was inspected.':'Проверено только начало файла.',
  'Ghidra call instruction':'Ghidra · прежняя модель вызова',
  'Ghidra call flow':'Ghidra · модель вызова',
  'Ghidra thunk':'Переходник · Ghidra',
  'Ghidra computed call candidate':'Возможная вычисляемая цель · Ghidra',
  'A computed reference does not determine a unique target.':'Вычисляемая ссылка не определяет цель однозначно.',
  'A computed reference does not determine a unique call.':'Вычисляемая ссылка не определяет цель вызова однозначно.',
  'The provider symbol has no indexed function at that offset.':'По смещению символа в библиотеке нет известной функции.',
  'Only a candidate destination was observed.':'Обнаружена только возможная цель.',
  'No identified destination for this call.':'Цель этого вызова не установлена.',
  'No identified destination for this reference.':'Цель ссылки не установлена.',
  'Static link in this module.':'Статическая связь в этом модуле.',
  'Static path in the selected build. Execution was not observed.':
    'Статический путь в выбранной сборке. Выполнение не наблюдалось.',
  'Direct call in this module.':'Прямой вызов в этом модуле.',
  'Destination not indexed.':'Цель отсутствует в индексе.',
  'Unavailable destination.':'Цель недоступна.',
  'Project binding is pending.':'Связи проекта ещё проверяются.',
  'Both bodies must be available.':'Нужны тела обеих функций.',
  'Background indexing is still in progress.':'Фоновая индексация ещё идёт.',
  'A previous direct-call index did not record imported call sites.':'В предыдущей версии индекса места вызова импорта не сохранялись.',
  'A saved range index uses another decoder profile. Its calls are excluded.':'Индекс сохранён с другим профилем декодера. Его вызовы не учтены.',
  'Some images have no supported ELF x86-64 import table or frame index.':'В части образов нет поддерживаемой таблицы импорта ELF x86-64 или индекса кадров.',
  'Some declarations or sites were omitted or could not be verified.':'Часть объявлений или мест вызова пропущена либо не подтверждена.',
  'Only direct calls through verified import stubs in decoded ELF frames are included.':'Учитываются только прямые вызовы через проверенные переходники импорта в разобранных кадрах ELF.',
  'An export match does not identify the library loaded at runtime.':'Совпадение экспорта не устанавливает, какая библиотека загружена при исполнении.',
  'An import name or ordinal is required.':'Нужно имя импортируемого символа или его порядковый номер.',
  'The requested symbol versions disagree.':'Запрошенные версии символа не совпадают.',
  'The declaration set exceeded the bounded lookup.':'Количество объявлений превысило предел поиска.',
  'No compatible supplier declaration is available in this project.':'В проекте нет подходящего объявления поставщика.',
  'Several supplier or import declarations are compatible.':'Подходят несколько библиотек или объявлений импорта.',
  'The importing module does not explicitly bind this symbol to one supplier.':'Модуль явно не указывает одну библиотеку для этого символа.',
  'The importer or supplier catalog is incomplete.':'Каталог одного из модулей неполон.',
  "The importer did not select the supplier's specific symbol version.":'Импорт не указывает точную версию символа из этой библиотеки.',
  'The file name matches but the module has no declared library identity.':'Имя файла совпадает, но в самом модуле нет объявления имени библиотеки.',
  'Additional modules are awaiting their declaration catalogs.':'Каталоги других модулей ещё не готовы.',
  'A declared supplier and one compatible export agree.':'Объявленная библиотека соответствует одному совместимому экспорту.',
  'Some ELF import declarations could not be checked.':'Часть объявлений импорта ELF проверить не удалось.',
  'The local import evidence limit was reached.':'Достигнут предел проверки локальных импортов.',
  'Linear preview of one loader candidate. Function boundaries and execution remain unconfirmed.':'Линейный просмотр одного кандидата. Границы функции и её выполнение не подтверждены.',
  'Addresses use the preferred file image. Compare RVAs within this module.':'Адреса рассчитаны по предпочтительной базе образа. Сверяйте RVA внутри модуля.',
  'No unambiguous file-backed executable range.':'Однозначный исполняемый диапазон в файле не найден.',
  'An unwind extent can cover a fragment. Static branches do not prove runtime behavior.':'Запись таблицы раскрутки стека может охватывать фрагмент. Ветви кода не подтверждают фактический путь исполнения.',
  'Select a start declared by an ELF unwind header.':'Выберите начало из таблицы раскрутки стека ELF.',
  'Preview requires an aligned arm64 or x86-64 image.':'Нужен образ arm64 или x86-64 с корректным выравниванием.',
  'The loader catalog is incomplete.':'Каталог загрузчика неполон.',
  'Conflicting size declarations. Wait for full analysis.':'Указанные размеры расходятся. Дождитесь полного разбора.',
  'The following loader page has not been committed yet.':'Следующая страница каталога ещё не сохранена.',
  'No declared extent. The preview length is a reading limit.':'Размер не указан. Длина фрагмента ограничена объёмом чтения.',
  'No consistent, supported ELF frame description for this start.':'Нет согласованного описания кадра ELF в поддерживаемом формате.',
  'Capstone unavailable. Only a small arithmetic instruction subset is supported.':'Capstone недоступен. Распознаётся только часть арифметических инструкций.',
  'Unsupported or incomplete instruction at the reading boundary.':'На границе чтения оказалась неполная или неподдерживаемая инструкция.',
  'Stopped at a return, unconditional transfer or trap.':'Чтение остановлено на возврате, безусловном переходе или ловушке.',
  'Reached the 96-instruction preview limit.':'Показаны первые 96 инструкций.',
  'Reached the available preview extent.':'Достигнут конец доступного фрагмента.',
  'The reading limit or another declaration clipped this extent.':'Диапазон ограничен объёмом чтения или другим объявлением.',
  'The instruction decoder changed during this preview.':'Во время просмотра сменился декодер инструкций.',
  'The decoder did not provide a contiguous instruction.':'Декодер не смог прочитать непрерывную последовательность инструкций.',
  'The instruction limit was reached.':'Достигнут предел числа инструкций.',
  'An indirect or unsupported branch remains unresolved.':'Косвенный или неподдерживаемый переход не удалось установить.',
  'A branch leaves the available extent.':'Переход ведёт за границы доступного диапазона.',
  'An unsupported or incomplete instruction ended one path.':'Один путь прерывается на неполной или неподдерживаемой инструкции.',
  'Overlapping instruction boundaries. Call observations withheld.':'Границы инструкций перекрываются. Сведения о вызовах исключены.',
  'The branch traversal limit was reached.':'Достигнут предел обхода ветвей.',
  'Too many copies of this label. Additional matches were not examined.':'Слишком много копий метки. Остальные совпадения не проверены.',
  'Additional address observations were omitted.':'Часть ссылок на адреса пропущена.',
  'Additional scalar calculations were omitted.':'Часть арифметических расчётов пропущена.',
  'Analysis changed after reopening. The original snapshot was preserved.':
    'После повторного открытия анализ дал другой результат. Предыдущий снимок сохранён.',
  'All declared bytes decoded. Function identity remains unconfirmed.':'Все заявленные байты декодированы. Принадлежность функции не подтверждена.',
  'Part of the declared extent remains undecoded.':'Часть заявленного диапазона осталась неразобранной.',
  'No supported instruction at the verified start.':'В начале диапазона не удалось прочитать поддерживаемую инструкцию.'
}

export function russianDiagnostic(value){
  if(typeof value!=='string')return value
  if(Object.hasOwn(previewMessages,value))return previewMessages[value]
  // A terminal diagnostic can contain several independently counted
  // reasons. Keep unfamiliar output intact, including literal filenames.
  const parts=value.split('. ')
  return parts.map((part,i)=>{
    const text=part+(i<parts.length-1?'.':'')
    if(Object.hasOwn(previewMessages,text))return previewMessages[text]
    const unfinished=/^Modules with unfinished or partial results: (\d+)\.$/.exec(text)
    if(unfinished)return 'Модулей с неполным разбором — '+unfinished[1]+'.'
    const damaged=/^Unsupported or damaged images: (\d+)\.$/.exec(text)
    if(damaged)return 'Неподдерживаемых или повреждённых образов — '+damaged[1]+'.'
    return text
  }).join(' ')
}

// Older match summaries have text only. Translate exact service messages
// and leave any new diagnostic or symbol intact.
const bindingRole='Both builds link the import thunk to the declared export. The selected roles agree.'
const comparisonMessages={
  [bindingRole]:'В обеих сборках импортный переходник связан с объявленным экспортом. У выбранных функций совпадает роль.',
  'No unique candidate. A function may have moved, split or been inlined.':
    'Однозначного соответствия нет. Функция могла переместиться, разделиться или встроиться в другую.',
  'The same module content, analysis profile and offset are present in both builds.':
    'Содержимое модуля, профиль анализа и смещение совпадают в обеих сборках.',
  'External bindings differ or the local review is incomplete.':
    'Внешние связи различаются либо проверка неполна.',
  'Bindings are still pending.':'Связи ещё проверяются.',
  'Only this function and its direct import bindings were checked.':
    'Проверены только эта функция и её прямые связи с импортом.',
  'One recorded call through an import thunk was checked. Runtime effects are unknown.':
    'Проверен один вызов через переходник импорта. Результат выполнения неизвестен.',
  'A recorded call leads to different provider locations in these builds.':
    'У записанного вызова разные цели в этих сборках.',
  'Open both destinations and compare the same inputs at the recorded call site.':
    'Откройте обе цели и сравните результаты на одних и тех же входах в месте вызова.',
  'Check unresolved calls and confirm both provider locations.':
    'Проверьте неразрешённые вызовы и уточните адреса в обеих сборках.',
  'Some call paths or destinations could not be checked completely.':
    'Некоторые пути вызовов или их цели не удалось проверить полностью.',
  'Up to two calls and an explicit import thunk were checked. Runtime effects are unknown.':
    'Проверка охватывает до двух вызовов и явно отмеченный переходник импорта. Последствия при выполнении неизвестны.',
  'One candidate shares the symbol, namespace and architecture.':
    'У одного кандидата совпадают символ, пространство имён и архитектура.',
  'Open the pair for the body and data-flow comparison.':'Откройте пару, чтобы сравнить тела и зависимости данных.',
  'Both indexed bodies are required.':'Для сравнения нужны оба проиндексированных тела.',
  'No unique indexed supporting body.':'В дополнительной сборке нет однозначно сопоставленного тела.',
  'Check the calling and called functions in both builds.':'Сверьте вызывающую и вызываемую функции в обеих сборках.',
  'Compare the same inputs on both sides of the observed boundary and record each output.':
    'Возьмите одинаковые входы по обе стороны замеченной границы. Запишите результаты каждой сборки.',
  'Record the input and output of the same operation and verify its caller in each build.':
    'Запишите вход и выход одной операции и сверьте вызывающую функцию в обеих сборках.',
  'The recovered parameter or result properties differ.':'Восстановленные свойства параметров или результата различаются.',
  'Different inputs reach an observed use.':'В одной операции используются разные входные значения.',
  'The conversion, division or rounding evidence differs.':'Различаются данные о преобразовании, делении или округлении.',
  'The branch conditions differ in the recorded representation.':'В записанном представлении различаются условия ветвления.',
  'An immediate branch arm has different recorded results.':'Для одной из ветвей записаны разные результаты.',
  'The dependencies of a returned value differ.':'Возвращаемое значение зависит от разных данных.',
  'Observed memory accesses differ in position, width or direction.':'Обращения к памяти различаются по адресу, ширине или направлению.',
  'A stored value has different recorded dependencies.':'Различаются зависимости записываемого значения.',
  'The recorded order or values of memory operations and calls differ.':'Различаются порядок или значения операций с памятью и вызовов.',
  'The number, width or source of observed call arguments differs.':'Различаются количество, ширина или источник аргументов вызова.'
}
export const comparisonText=text=>Object.hasOwn(comparisonMessages,text)?comparisonMessages[text]:text

export function matchingPair(data,before,after){
  return !!targetOf(before)&&sameTarget(data?.before,before)&&
    (after==null?data.after==null:!!targetOf(after)&&sameTarget(data.after,after))
}

// The service reports a subset of partial results. It deliberately returns
// null if any partial body in this scope predates the provenance check.
export function externalCountText(data,t,number){
  const count=data.external_placeholders
  if(count===undefined)return null
  const measured=Number.isSafeInteger(count)&&count>=0&&Number.isSafeInteger(data.partial)&&count<=data.partial
  return t('Partial results · EXTERNAL placeholders','Частичные результаты · записи EXTERNAL без реализации')+
    ' · '+(measured?number(count):t('not measured','не измерено'))
}

const active=status=>status==='queued'||status==='running'
const running=status=>active(status)||status==='uploading'

// Keep an in-flight transfer mounted logically across ordinary navigation.
// A failed or cancelled transfer never reuses its partially written project.
function transfer(api){
  const listeners=new Set()
  let snapshot={},controller
  const publish=next=>{snapshot=next;for(const cb of listeners)cb()}
  return {
    get:()=>snapshot,
    subscribe(cb){listeners.add(cb);return ()=>listeners.delete(cb)},
    clear(){if(!controller)publish({})},
    cancel(){
      if(!controller)return
      controller.abort()
      publish({...snapshot,stopping:true})
    },
    async begin(plan,title,base,memory){
      if(controller)return
      controller=new AbortController()
      unsaved.add(controller)
      publish({plan,title,base,memory,running:true})
      let tick=0
      try{
        const result=await importDeep({api,plan,title,base,memory,signal:controller.signal,update:progress=>{
          const time=performance.now()
          if(time-tick>=120||!snapshot.progress||progress.index===plan.files.length){
            tick=time
            publish({...snapshot,progress})
          }
        }})
        publish({done:result.id})
      }catch(error){publish({plan,title,base,memory,error})}
      finally{unsaved.delete(controller);controller=null}
    }
  }
}

export function createRangeCalls(React,{useRead,t,tag,button,Failure,busy,label,status,number,exact}){
  const {createElement:h,Fragment,useRef,useLayoutEffect}=React
  return function RangeCalls({path,module,candidate,view,change,locate,working}){
    const {direction='out',trail=[],anchor}=view
    const panel=useRef()
    const cursor=anchor?.incoming_cursor||trail.at(-1)
    const url=queryURL(path+'/ranges',{module,rva:candidate.rva,direction,cursor,limit:16})
    const {data,error,loading,retry,refresh}=useRead(url,{
      poll:page=>working&&!cursor&&['pending','running'].includes(page.status)&&!page.items.length?2800:null
    })
    useLayoutEffect(()=>{
      if(anchor&&typeof document!=='undefined'&&
          !document.activeElement?.matches('input,select,textarea,[contenteditable=true]'))panel.current?.focus()
    },[anchor])
    const valid=!error&&data&&validRangePage(data,candidate,direction,anchor)
    const source=valid&&data.source
    return h('section',tag('range-calls',{className:'dpa-ranges',ref:panel,tabIndex:-1,'data-direction':direction,
      'aria-label':anchor?t('Selected incoming call','Выбранный входящий вызов'):t('Direct calls','Прямые вызовы'),
      'data-status':data?.status,'data-partial':data?.partial,'data-rva':candidate.rva}),
      h('div',{className:'dpa-head'},
        h('div',{className:'dpa-tabs',role:'group','aria-label':t('Preview direction','Направление переходов')},
          ...['out','in'].map(value=>button(value==='in'?t('Incoming','Входящие'):t('Outgoing','Исходящие'),
            ()=>change({direction:value,trail:[]}),tag('range-'+value,{key:value,'aria-pressed':direction===value})))),
        button(t('Refresh','Обновить'),anchor?refresh:cursor?()=>change({direction,trail:[]}):retry,tag('range-refresh'))),
      anchor&&h('div',{className:'dpa-actions'},
        valid&&h('strong',tag('range-match',{role:'status'}),
          t('Matching call site','Место вызова совпало'),' · RVA ',anchor.site),
        button(t('Show all incoming calls','Все входящие'),()=>change({direction:'in'}),tag('range-all'))),
      h('p',{className:'dpa-warn'},t('Partial preview of direct calls between declared starts in this ELF image. These observations are separate from the engine graph.',
        'Частичный просмотр прямых вызовов между началами из таблицы этого ELF. Эти сведения учитываются отдельно от графа движка.')),
      loading&&busy(),h(Failure,{error:error||(data&&!valid?{deepProblem:'receipt'}:null),retry:anchor?refresh:retry}),
      valid&&h(Fragment,null,
        h('p',{className:'dpa-dim'},status(data.status),' · ',data.origin||'ELF',' · ',
          t('Ranges','Диапазоны'),' ',number(data.processed),' / ',number(data.total),
          ' · ',t('Direct calls','Прямые вызовы'),' ',number(data.edges),
          ' · ',label('skipped'),' ',number(data.skipped),' · ',label('partial'),' ',number(data.limited)),
        data.reason&&h('p',{className:'dpa-warn'},data.reason),
        source&&h('div',null,
          h('strong',null,t('Selected start','Выбранное начало'),' · ',status(source.status)),
          h('p',null,h('code',null,'RVA ',source.end?'['+source.rva+', '+source.end+')':source.rva),
            ' · ',source.origin,source.size!=null&&' · '+exact(source.decoded_bytes)+' / '+exact(source.size)),
          h('p',{className:'dpa-dim'},t('Instructions','Инструкции'),' ',number(source.instructions),
            ' · ',t('Matched','Сопоставлено'),' ',number(source.matched),
            ' · ',t('Computed','Вычисляемые'),' ',number(source.computed),
            ' · ',label('unknown'),' ',number(source.unknown)),
          source.reason&&h('p',{className:'dpa-warn'},source.reason)),
        !data.items.length&&h('p',null,t('No direct calls recorded in this direction yet.',
          'В этом направлении прямые вызовы пока не отмечены.')),
        ...data.items.map((edge,i)=>h('div',tag('range-call',{className:'dpa-range-edge',key:i,
          'data-source':edge.source,'data-site':edge.site,'data-target':edge.target}),
          button('RVA '+edge.source,()=>locate(edge.source,edge.site),
            tag('range-source',{className:'dpa-link',title:t('Show call site','Показать место вызова')})),
          h('span',{'aria-hidden':true},'→'),
          button('RVA '+edge.target,()=>locate(edge.target),tag('range-target',{className:'dpa-link'})),
          h('code',null,'RVA ',edge.site,' · ',edge.text),h('small',null,edge.bytes),
          direction==='out'&&canLocateIncoming(edge)&&button(t('Find in incoming','Найти во входящих'),
            ()=>locate(edge.target,null,null,{direction:'in',anchor:edge}),
            tag('range-find',{'aria-label':t('Find in incoming','Найти во входящих')+' · RVA '+edge.site})))),
        !anchor&&(cursor||data.next)&&h('div',{className:'dpa-actions'},
          button(t('Previous','Назад'),()=>change({direction,trail:trail.slice(0,-1)}),
            tag('range-previous',{disabled:!cursor})),
          button(t('Next','Далее'),()=>change({direction,trail:[...trail,data.next]}),
            tag('range-next',{disabled:!data.next})))))
  }
}

export const deepLabel=(state,t)=>Object.hasOwn(states,state)?t(...states[state]):String(state||'—')
export function createDeep(React,{api,download,notify,uiText:t,WidthPanel}){
  const {createElement:h,Fragment,useState,useMemo,useRef,useEffect,useLayoutEffect,useSyncExternalStore}=React
  const button=(name,onClick,attrs)=>h('button',{type:'button',onClick,...attrs},name)
  const tag=(key,props)=>({'data-deep':key,...props})
  const label=state=>deepLabel(state,t)
  const linkKind=kind=>kind==='direct'?t('Direct link','Прямая связь'):kind==='indirect'?
    t('Indirect link','Косвенная связь'):label(kind)
  const previewText=text=>t(text,russianDiagnostic(text))
  const number=n=>Number.isFinite(n)?n.toLocaleString(t('en-GB','ru-RU')):'—'
  const exact=bytes=>number(bytes)+t(' B',' Б')
  const size=bytes=>{
    if(!Number.isFinite(bytes))return '—'
    const power=Math.min(4,Math.max(0,Math.floor(Math.log2(Math.max(1,bytes))/10)))
    const value=bytes/(1024**power)
    const units=t(['B','KiB','MiB','GiB','TiB'],['Б','КиБ','МиБ','ГиБ','ТиБ'])
    return number(Number(value.toFixed(power?1:0)))+' '+units[power]
  }
  const tone=value=>['ok','linked','ready','stable','observed'].includes(value)?'good':
    ['error','failed'].includes(value)?'bad':
    ['skipped','partial','unknown','candidate','review','possible','ambiguous','unresolved','changed'].includes(value)?'warn':''
  const status=value=>h('span',{className:'dpa-state','data-tone':tone(value)},label(value))
  const select=selections(api),upload=transfer(api),historyCache=recentViews()
  function problem(error){
    return error?.deepProblem&&Object.hasOwn(problems,error.deepProblem)?t(...problems[error.deepProblem]):
      error?.message||t('No reply from the local service.','Локальная служба не отвечает.')
  }
  function Failure({error,retry}){
    if(!error)return null
    return h('div',{className:'dpa-error',role:'alert'},
      h('span',null,problem(error)),retry&&button(t('Retry','Повторить'),retry))
  }
  const busy=()=>h('p',{role:'status',className:'dpa-dim'},t('Reading the index…','Читаем индекс…'))
  const option=(value,name)=>h('option',{value,key:value},name)
  const nameOf=item=>item.name+' · '+item.id.slice(0,8)

  // GETs never overlap. Changing project, query, selection or snapshot
  // suppresses stale replies even if the local request could not be aborted.
  function useRead(url,{revision='',poll,first,stamp}={}){
    const [result,set]=useState({})
    const [attempt,reload]=useState(0)
    const callbacks=useRef()
    callbacks.current={poll,first,stamp}
    useEffect(()=>{
      if(!url)return
      const controller=new AbortController(),{signal}=controller
      let timer
      async function read(initial){
        // Capture progress at dispatch. A newer status can arrive before this
        // page does. Progress alone must never schedule a new read.
        const stamp=callbacks.current.stamp
        try{
          const prefetched=initial&&callbacks.current.first?await callbacks.current.first(signal):null
          if(signal.aborted)return
          const data=prefetched||await api(url,{signal})
          if(signal.aborted)return
          if(!data)throw Object.assign(Error(),{deepProblem:'receipt'})
          set({url,data,stamp})
          const delay=callbacks.current.poll?.(data)
          if(delay)timer=setTimeout(()=>read(false),delay)
        }catch(error){
          if(!signal.aborted)set(old=>old.url===url?{...old,error}:{url,error,data:null})
        }
      }
      read(true)
      return ()=>{controller.abort();clearTimeout(timer)}
    },[url,revision,attempt])
    const current=url&&result.url===url?result:{}
    return {...current,loading:!!url&&!current.data&&!current.error,retry:()=>reload(n=>n+1),
      refresh:()=>{set({});reload(n=>n+1)}}
  }

  function Meter({name,done,total,bytes,unknown}){
    const percent=total>0&&Number.isFinite(done)?100*done/total:null
    const format=bytes?size:number
    const waiting=unknown&&!total
    return h('div',{className:'dpa-meter',title:bytes&&!waiting?exact(done)+' / '+exact(total):undefined},
      h('div',null,h('span',null,name),h('strong',null,format(done),' / ',waiting?'—':format(total))),
      percent==null?h('span',{className:'dpa-empty-meter'}):h('progress',{'aria-label':name,max:total,value:done}),
      h('small',null,waiting?t('Total not yet known','Общее число пока неизвестно'):percent==null?t('No data available','Пока нет данных'):
        number(percent<100?Math.floor(percent*10)/10:100)+' %'+(unknown?t(' of known entries',' от известных'):'')))
  }

  function bodyCount(data){
    if(!data.indexed&&!data.known)return t('Bodies · total unknown','Тела · всего пока неизвестно')
    return t('Bodies ','Тела ')+number(data.successful)+' / '+number(data.known)+
      (data.indexed?'':t(' found so far',' из найденных'))
  }

  const memoryLabel=choice=>choice==='compact'?t('Compact','Экономный'):
    choice==='standard'?t('Standard','Стандартный'):t('Auto','Авто')

  function EngineMemory({memory,budget}){
    const profile=(key,heap,cpus)=>option(key,memoryLabel(key)+' · '+number(heap)+t(' MiB',' МиБ')+
      ' · '+number(cpus)+t(' active JVM CPUs',' активных ЦП для JVM'))
    return h('div',{className:'dpa-memory'},
      h('label',null,t('Engine memory','Память движка'),
        h('select',tag('memory',{value:memory,onChange:e=>budget(e.target.value),'aria-describedby':'dpa-memory-help'}),
          option('auto',memoryLabel('auto')),profile('compact',900,2),profile('standard',1800,4))),
      h('small',{id:'dpa-memory-help'},
        memory==='auto'&&t('Auto keeps a compatible previous profile. Otherwise, Macs with at most 8 GiB of RAM use 900 MiB. Other systems use 1,800 MiB. ',
          'Авто сохраняет совместимый профиль прошлой сборки. Иначе на Mac с памятью до 8 ГиБ действует лимит 900 МиБ, на остальных системах — 1800 МиБ. '),
        t('The limit applies only to the JVM heap. A different limit uses a separate index.',
          'Лимит относится только к куче JVM. При смене лимита используется отдельный индекс.')))
  }

  function SelectionSpace({plan}){
    const {data,loading,error,refresh}=useRead('/deep/capacity')
    const disk=!error&&selectionSpace(plan,data)
    const bytes=n=>n.toLocaleString(t('en-GB','ru-RU'))+t(' B',' Б')
    const amount=n=>h('span',{title:bytes(n)},size(Number(n)))
    // The service always rechecks space. A stale snapshot must never block a
    // new attempt, and a large resource may only need a few bytes of probing.
    return h('div',tag('capacity',{className:'dpa-capacity'}),
      h('div',{role:'status','aria-atomic':true},
        loading?t('Checking available space…','Проверяем свободное место…'):
          !disk?t('Free space unavailable. Studio will check again at import.',
            'Свободное место неизвестно. Studio проверит его при импорте.'):
            h(Fragment,null,
              h('span',null,t('Free ','Свободно '),amount(disk.free),' · ',t('Reserve ','Резерв '),amount(disk.reserve),
                ' · ',t('Estimated copies ','Оценка копий '),amount(disk.estimate)),
              disk.shortfall>0n?h('p',{className:'dpa-warn'},
                t('To start inspection, free another ','Для начала проверки освободите ещё '),
                amount(disk.shortfall),disk.shortfall>=1024n&&' ('+bytes(disk.shortfall)+')',
                t('. Analysis may need more.','. Для анализа может потребоваться больше.')):
              disk.extra>0n&&h('p',{className:'dpa-warn'},
                t('Enough to inspect. Working copies may need another ','Для проверки места хватает. Для рабочих копий может потребоваться ещё '),
                amount(disk.extra),t('. Some files only enter the inventory.','. Часть файлов попадёт только в опись.')))),
      button(t('Check space','Проверить место'),refresh,tag('refresh-capacity',{className:'dpa-link',disabled:loading})))
  }

  function Picker({projects,base='',onDone,onClose,open,task}){
    const input=useRef(),directory=useRef()
    const [plan,choose]=useState(task.plan)
    const [title,rename]=useState(task.title||'')
    const previous=projects.filter(p=>p.ready??!['uploading','cancelled'].includes(p.status))
    const [source,compare]=useState(task.base||previous.find(p=>p.id===base)?.id||'')
    const [memory,budget]=useState(task.memory||'auto')
    const [error,fail]=useState()
    const [show,more]=useState(8)
    const files=event=>{
      if(!event.target.files?.length)return
      try{
        const selection=prepareFiles(event.target.files,plan)
        upload.clear()
        more(8)
        choose(selection)
        if(!plan)rename(selection.name)
        fail(null)
      }catch(e){fail(e)}
      // Each change has its own visible file list. A retry can select the
      // same paths again without reusing stale File handles.
      event.target.value=''
    }
    const undo=()=>{
      const previous=removeAddition(plan)
      upload.clear()
      choose(previous)
      more(8)
      fail(null)
    }
    useEffect(()=>{if(task.done)onDone(task.done)},[task.done])
    const problemView=h(Fragment,null,h(Failure,{error:error||task.error}),task.error?.cancelError&&
      h('div',{role:'alert',className:'dpa-error'},t('Stop was not confirmed. Check the project.','Остановка не подтверждена. Проверьте проект.'),
        button(t('Open project','Открыть проект'),()=>open(task.error.project))))
    if(task.running||task.done){
      const progress=task.progress
      return h('section',{className:'dpa-pick dpa-transfer'},
        h('h1',null,t('Importing a local copy','Импорт локальной копии')),
        h('p',null,task.title),
        progress&&h(Fragment,null,
          h(Meter,{name:t('Files checked','Проверено файлов'),done:progress.index,total:task.plan.files.length}),
          h(Meter,{name:t('Inventory progress','Составление описи'),done:progress.processed,total:task.plan.bytes,bytes:true}),
          h('p',{className:'dpa-dim'},t('Bytes transferred','Передано'),' · ',size(progress.received),
            '   /   ',t('Free before import','Свободно до импорта'),' · ',size(progress.free)),
          Number.isFinite(progress.estimate)&&h('p',{className:'dpa-dim'},
            t('Estimated space with working copies','Оценка места с рабочими копиями'),' · ',size(progress.estimate),
            '   /   ',t('Reserve','Резерв'),' · ',size(progress.reserve))),
        h('p',{role:'status'},task.stopping?t('Finishing the current write…','Завершаем запись…'):
          !progress?t('Checking available space…','Проверяем свободное место…'):
            task.plan.entries[progress.index]?.path||t('Starting analysis…','Запускаем анализ…')),
        button(t('Stop import','Остановить импорт'),upload.cancel,tag('cancel-import',{disabled:task.stopping||!!task.done})))
    }
    return h('div',{className:'dpa-welcome'},
      h('section',{className:'dpa-pick'},
        h('div',{className:'dpa-head'},h('h1',null,t('Deep Analysis','Глубокий анализ')),
          onClose&&button(t('Return to project','Вернуться к проекту'),onClose,tag('close-import'))),
        h('p',null,t('Choose a program and its libraries. Studio reads local copies and indexes the functions it finds.',
          'Выберите программу вместе с библиотеками. Studio работает с локальными копиями и составляет индекс найденных функций.')),
        h('div',{className:'dpa-actions'},
          button(plan?t('Add files','Добавить файлы'):t('Choose files','Выбрать файлы'),
            ()=>input.current.click(),tag('choose-files',{className:plan?'':'primary'})),
          button(plan?t('Add folder','Добавить папку'):t('Choose folder','Выбрать папку'),
            ()=>directory.current.click(),tag('choose-folder')),
          !!plan?.additions?.length&&button(t('Undo last addition','Отменить добавление'),undo,tag('undo-addition')),
          h('input',tag('files',{ref:input,type:'file',hidden:true,multiple:true,onChange:files})),
          h('input',tag('folder',{ref:directory,type:'file',hidden:true,multiple:true,webkitdirectory:'',onChange:files}))),
        !plan&&h('p',{className:'dpa-dim'},t('PE, ELF, Mach-O and application folders. Resources can appear in the inventory without a code analysis.',
          'PE, ELF, Mach-O и папки приложений. Ресурсы могут войти в опись без разбора кода.')),
        problemView,
        plan&&error&&h('div',{className:'dpa-actions'},
          h('span',null,t('Nothing added. The earlier selection is intact.','Ничего не добавлено. Прежний выбор сохранён.')),
          button(t('Keep previous selection','Оставить прежний выбор'),()=>fail(null),tag('keep-selection'))),
        plan&&h('form',{className:'dpa-form',onSubmit:e=>{e.preventDefault();if(!error)upload.begin(plan,title,source,memory)}},
          !!plan.additions.length&&h('p',tag('selection-summary',{role:'status',className:'dpa-dim'}),
            t('Selected files','Выбрано файлов'),' · ',number(plan.files.length),' · ',size(plan.bytes),
            ' · ',t('Last addition','Последнее добавление'),' +',number(plan.files.length-plan.additions.at(-1))),
          h('label',null,t('Project name','Имя проекта'),
            h('input',tag('name',{required:true,value:title,onChange:e=>rename(e.target.value)}))),
          !!previous.length&&h('label',null,t('Previous build','Предыдущая сборка'),
            h('select',tag('base',{value:source,onChange:e=>compare(e.target.value)}),
              option('',t('Independent project','Отдельный проект')),...previous.map(p=>option(p.id,nameOf(p))))),
          source&&h('p',{className:'dpa-dim'},t('Notes from identical modules are copied and marked for review.',
            'Заметки из идентичных модулей будут скопированы и отмечены для проверки.')),
          h('details',tag('import-details'),h('summary',null,t('Files','Файлы'),' · ',number(plan.files.length),' · ',size(plan.bytes),
            plan.bytes>=1024&&' · '+exact(plan.bytes),' · JVM ',memoryLabel(memory)),
            h('div',{className:'dpa-manifest'},...plan.entries.slice(0,show).map(({path,size:n})=>
              h('div',{key:path},h('span',null,path),h('code',null,size(n)))),
            show<plan.entries.length&&button(t('Show more','Показать ещё'),()=>more(n=>n+50))),
            h(EngineMemory,{memory,budget})),
          h(SelectionSpace,{plan,key:plan.files.length}),
          h('p',{className:'dpa-dim'},t('The original files stay unchanged. Each build has its own index and notes.',
            'Исходные файлы останутся без изменений. Для каждой сборки сохраняются отдельный индекс и заметки.')),
          h('div',{className:'dpa-actions'},
            h('button',tag('start',{type:'submit',className:'primary',disabled:!title.trim()||!!error}),t('Deep Analysis','Глубокий анализ')),
            button(t('Clear selection','Очистить выбор'),()=>{choose(null);upload.clear();fail(null)},tag('clear'))))),
      !!projects.length&&h('section',{className:'dpa-recent'},
        h('h2',null,t('Saved here','Сохранено на устройстве')),
        ...projects.map(project=>button(h(Fragment,null,h('span',null,project.name),
          h('small',null,label(project.status),' · ',project.id.slice(0,8))),()=>open(project.id),
          {key:project.id,className:'dpa-row','data-project':project.id}))))
  }

  function Counts({data}){
    const external=externalCountText(data,t,number)
    const values=[
      [t('Known functions','Найдено функций'),data.known],
      [t('Bodies analyzed','Разобрано тел'),data.successful],
      [t('Partial','Частично'),data.partial],
      [t('Errors','Ошибки'),data.errors],
      [t('Skipped','Пропущено'),data.skipped],
      [data.indexed?t('Remaining','Осталось'):t('Queued so far','В очереди'),data.remaining],
      [t('Links','Связи'),data.links],
      [t('Unresolved','Не установлено'),data.unresolved]
    ]
    return h(Fragment,null,
      h('dl',{className:'dpa-counts'},...values.map(([name,n])=>h('div',{key:name},
        h('dt',null,name),h('dd',null,number(n))))),
      external&&h('p',tag('external-placeholders',{className:'dpa-dim'}),external))
  }

  function Coverage({data}){
    return h('div',{className:'dpa-coverage'},
      h(Meter,{name:t('Successful bodies','Успешно разобранные тела'),done:data.successful,total:data.known,unknown:!data.indexed}),
      h(Meter,{name:t('Executable bytes assigned','Байты кода в функциях'),done:data.covered,total:data.executable,bytes:true,unknown:!data.indexed}))
  }

  function DigestList({title,kind,items}){
    const [start,go]=useState(0)
    const end=Math.min(items.length,start+24)
    if(!items.length)return null
    return h('details',tag('verify-'+kind),
      h('summary',null,title,' · ',number(items.length)),
      h('p',{className:'dpa-dim'},t('Recorded SHA-256 digests','Сохранённые суммы SHA-256')),
      ...items.slice(start,end).map((value,i)=>h('code',{key:start+i},value)),
      items.length>24&&h('div',{className:'dpa-head'},
        button(t('Previous','Назад'),()=>go(start-24),{disabled:start===0}),
        h('span',{'aria-live':'polite'},number(start+1)+'–'+number(end)+' / '+number(items.length)),
        button(t('Next','Далее'),()=>go(end),{disabled:end===items.length})))
  }

  function ReportProgress({data}){
    const rows=reportProgress(data)
    if(!rows.length)return null
    const titles={
      known:t('Known functions','Найдено функций'),successful:t('Full bodies','Полные тела'),
      partial:t('Partial bodies','Частичные тела'),errors:t('Errors','Ошибки'),
      skipped:t('Skipped','Пропущено'),remaining:t('Remaining','В очереди'),
      links:t('Resolved links','Связи с целью'),unresolved:t('Unresolved links','Связи без цели'),
      covered:t('Assigned bytes','Байты в функциях'),unknown:t('Unassigned bytes','Байты вне функций'),
      executable:t('Executable bytes','Байты кода'),
      starts:t('Possible starts','Начала диапазонов'),frames:t('Ranges visited','Проверено диапазонов'),
      direct:t('Direct calls','Прямые вызовы'),sites:t('Import call sites','Вызовы импорта'),
      limited:t('Limited ranges','Неполные диапазоны')
    }
    const changes=rows.filter(row=>row.changed).length
    const format=value=>value.toLocaleString(t('en-GB','ru-RU'))
    function table(title,keys){
      const values=rows.filter(row=>keys.includes(row.key))
      if(!values.length)return null
      return h('table',null,
        h('caption',null,title),
        h('thead',null,h('tr',null,
          h('th',{scope:'col'},t('Metric','Показатель')),h('th',{scope:'col'},t('Report','Отчёт')),
          h('th',{scope:'col'},t('Local','Проект')))),
        h('tbody',null,...values.map(row=>h('tr',{key:row.key,'data-metric':row.key,'data-changed':row.changed},
          h('th',{scope:'row'},titles[row.key]),h('td',null,format(row.recorded)),h('td',null,format(row.local))))))
    }
    return h('details',tag('report-progress',{className:'dpa-report-progress',open:!!changes}),
      h('summary',null,t('Differences in counts','Различия в показателях'),' · ',number(changes),' / ',number(rows.length)),
      h('p',{className:'dpa-dim'},t('Local counts are from the start of this check. The file digests do not certify the figures in the report or the conclusions.',
        'Показатели проекта взяты на момент начала проверки. Контрольные суммы файлов не подтверждают числа и выводы из отчёта.')),
      table(t('Engine','Движок'),['known','successful','partial','errors','skipped','remaining','links','unresolved']),
      table(t('Executable ranges','Исполняемые диапазоны'),['covered','unknown','executable']),
      table(t('Loader catalog','Каталог загрузчика'),['starts','frames','direct','sites','limited']))
  }

  function Verification({id}){
    const input=useRef(),request=useRef()
    const [state,publish]=useState({})
    useEffect(()=>()=>request.current?.abort(),[])
    async function inspect(event){
      const file=event.currentTarget.files[0]
      if(!file)return
      event.currentTarget.value=''
      request.current?.abort()
      const controller=request.current=new AbortController()
      publish({loading:true})
      try{
        const data=await verifyReport(api,id,file,controller.signal)
        if(!controller.signal.aborted)publish({data})
      }catch(error){
        if(!controller.signal.aborted)publish({error})
      }
    }
    const data=state.data
    return h('div',{className:'dpa-verify'},
      h('h3',null,t('Check a saved report','Проверить сохранённый отчёт')),
      h('p',{className:'dpa-dim'},t('Studio reads the stored module copies again to check their SHA-256 digests and compares the analysis profile with a local JSON report.',
        'Studio заново читает сохранённые копии модулей, сверяет их контрольные суммы SHA-256 и профиль анализа с локальным отчётом JSON.')),
      button(t('Choose report','Выбрать отчёт'),()=>input.current.click(),tag('choose-report',{disabled:!!state.loading})),
      h('input',tag('verify',{type:'file',hidden:true,ref:input,accept:'.json',onChange:inspect})),
      state.loading&&h('div',{className:'dpa-head'},
        h('span',{role:'status'},t('Checking module digests…','Проверяем контрольные суммы…')),
        button(t('Stop waiting','Прекратить ожидание'),()=>{
          request.current?.abort()
          publish({cancelled:true})
        },tag('cancel-verification'))),
      state.cancelled&&h('p',{role:'status'},t('No result received. The local check may still be running.',
        'Результат не получен. Локальная проверка может ещё продолжаться.')),
      h(Failure,{error:state.error}),
      data&&h('div',tag('verification',{role:'status','data-matches':data.matches,'data-profile':data.profile_matches}),
        h('strong',{className:data.matches&&data.profile_matches?'dpa-good':'dpa-warn'},
          data.matches?t('Modules match','Модули совпадают'):t('Module sets differ','Наборы модулей различаются')),
        h('p',null,t('Matching modules','Совпавшие модули'),' · ',number(data.matched),' / ',number(data.modules)),
        !data.profile_matches&&h('p',{className:'dpa-warn'},t('Analysis profile differs.','Профиль анализа отличается.')),
        h(ReportProgress,{data}),
        ...[['unavailable',t('Unreadable module copies','Не удалось прочитать копии модулей')],
          ['changed',t('Digest no longer matches','Контрольная сумма изменилась')],
          ['missing',t('Missing modules','Отсутствующие модули')],
          ['extra',t('Additional modules','Дополнительные модули')]].map(([kind,title])=>
          h(DigestList,{key:kind,title,kind,items:data[kind]}))))
  }

  function RecordedWork({id,scope}){
    const [view,set]=useState({after:0,trail:[]})
    const {after,trail}=view
    const {data,error,retry,loading}=useRead(queryURL(projectURL(id)+'/jobs',{direction:'desc',limit:12,after}))
    function latest(){
      if(after)set({after:0,trail:[]})
      else retry()
    }
    function older(){
      const first=data.items[0].jid
      const frozen=after||first+1
      set({after:data.next,trail:[...trail.slice(-99),frozen]})
    }
    function newer(){set({after:trail.at(-1),trail:trail.slice(0,-1)})}
    const ms=duration=>Number.isFinite(duration)?number(duration)+t(' ms',' мс'):'—'
    return h('div',{className:'dpa-work-log'},
      h('div',{className:'dpa-head'},
        h('p',{className:'dpa-dim'},t('Latest recorded jobs first. Refresh to see new checkpoints.',
          'Сначала показаны последние записанные задания. Обновите список для просмотра новых отметок.')),
        button(t('Show latest','Показать последние'),latest,tag('latest-jobs',{disabled:loading}))),
      loading&&busy(),h(Failure,{error,retry}),
      data&&!data.items.length&&h('p',null,t('No saved jobs yet.','Сохранённых заданий пока нет.')),
      data?.items.map(job=>{
        const stage=job.stage.split('.').map(label).join(' · ')
        const time=new Date(job.stamp).toLocaleString(t('en-GB','ru-RU'))
        const times=Object.entries(job.timings||{}).filter(([,value])=>Number.isFinite(value))
        return h('details',{key:job.jid,'data-job':job.jid},
          h('summary',null,'#',job.jid,' · ',stage,' · ',status(job.outcome),' · ',ms(job.duration)),
          h('div',{className:'dpa-info'},
            h('span',null,time),h('span',null,t('Recorded count','Записей'),' · ',number(job.count)),
            job.next&&h('span',null,t('Next page saved','Сохранена позиция для продолжения')),
            job.mid&&button(t('Open module','Открыть модуль')+' · '+job.mid.slice(0,12),()=>scope(job.mid),
              {className:'dpa-link',title:job.mid})),
          job.reason&&h('p',{className:'dpa-warn',title:job.reason},previewText(job.reason)),
          !!times.length&&h('dl',null,...times.map(([title,value])=>
            h('div',{key:title},h('dt',null,title),h('dd',null,ms(value))))))
      }),
      (trail.length>0||data?.next)&&h('div',{className:'dpa-actions'},
        button(t('Newer jobs','Более новые'),newer,tag('newer-jobs',{disabled:!trail.length})),
        button(t('Older jobs','Более ранние'),older,tag('older-jobs',{disabled:!data?.next}))))
  }

  function Activity({data,scope}){
    const [shown,show]=useState(false)
    return h('details',tag('activity',{className:'dpa-activity',open:shown,onToggle:e=>show(e.currentTarget.open)}),
      h('summary',null,t('Recorded work and checkpoints','Задания и контрольные точки')),
      shown&&h(Fragment,null,
        data.profile&&h('p',{className:'dpa-dim'},t('Analysis profile','Профиль анализа'),' · ',h('code',null,data.profile)),
        h(RecordedWork,{id:data.id,scope})))
  }

  function Overview({data,scope,explore,findCalls,declarations,profile}){
    return h('section',{className:'dpa-overview'},
      h('div',{className:'dpa-head'},h('h2',null,t('Analysis coverage','Охват анализа')),
        h('div',{className:'dpa-actions'},
          button(t('Find API calls','Найти вызовы API'),()=>findCalls(''),tag('explore-api',{className:'dpa-link'})),
          button(t('Declarations','Объявления'),()=>declarations(),tag('explore-declarations',{className:'dpa-link'})),
          button(t('Explore an operation','Разобрать действие'),explore,tag('explore')))),
      h('p',{className:'dpa-dim'},t('Input','На входе'),' · ',size(data.bytes),
        '  /  ',label('files'),' · ',number(data.files),'  /  ',
        t('Modules loaded','Загружено модулей'),' · ',number(data.loaded),' / ',number(data.modules),
        '  /  ',t('Reused','Использовано повторно'),' · ',number(data.reused),
        Number.isSafeInteger(data.heap_mib)&&data.heap_mib>0&&h('span',tag('heap',{
          'data-memory':data.memory,'data-heap-mib':data.heap_mib}),
          '  /  ',t('JVM heap limit','Лимит кучи JVM'),' · ',number(data.heap_mib),t(' MiB',' МиБ')),
        data.compatible&&revisionChoices(data).length>0&&button(t('Change profile','Сменить профиль'),
          profile,tag('show-revision',{className:'dpa-link'}))),
      data.early?.starts>0&&h('section',tag('early-coverage',{className:'dpa-early'}),
        h('h3',null,t('Available in the loader catalog','Уже в каталоге загрузчика')),
        h('div',null,
          ...[['catalogs',t('Modules','Модули')],['starts',t('Possible starts','Начала диапазонов')],
            ['direct',t('Direct calls','Прямые вызовы')],['sites',t('Import call sites','Вызовы импорта')]]
          .map(([key,name])=>h('div',{key},h('small',null,name),
            h('strong',{'data-counter':key},number(earlyCount(data.early,key)))))),
        data.early.foreign_modules>0&&h('p',tag('early-foreign',{className:'dpa-warn','data-modules':data.early.foreign_modules}),
          t('Modules indexed only with another decoder profile','Модули с индексом только для другого профиля декодера'),
          ' · ',number(data.early.foreign_modules),'. ',
          t('Their calls are excluded. The saved index is intact.','Их вызовы не учтены. Сохранённый индекс остаётся в проекте.')),
        (data.early.range_modules===0||data.early.import_modules===0)&&h('p',null,
          t('A dash means no observations are available for this profile.',
            'Прочерк означает, что для этого профиля нет наблюдений.')),
        h('p',null,t('Browse addresses under Functions. A declared start may be a fragment. Engine totals appear below.',
          'Откройте адреса на вкладке «Функции». Начало диапазона может вести к фрагменту. Ниже показан разбор движка.')),
        data.early.limited>0&&h('small',null,t('Ranges with limited decoding','Диапазоны с неполным чтением'),
          ' · ',number(data.early.limited))),
      data.blocked>0&&h('p',{className:'dpa-warn'},t('Blocked modules','Модули с остановленным анализом'),' · ',number(data.blocked)),
      h(Coverage,{data}),h(Counts,{data}),
      !data.indexed&&h('p',{className:'dpa-warn'},
        t('The index is incomplete. Totals can grow as more modules are processed.',
          'Индекс ещё неполный. Итоговое число функций и объём работы пока неизвестны.')),
      h('p',{className:'dpa-dim'},t('These counts cover detected functions. Byte coverage measures the union of their executable ranges. It cannot measure how much behavior we understand.',
        'Подсчёт охватывает найденные функции. В покрытии байтов пересекающиеся участки учитываются один раз. Эта доля не показывает, насколько понятно поведение программы.')),
      h('div',{className:'dpa-head'},
        h('h3',null,t('Largest unexplained ranges','Крупнейшие неразобранные диапазоны')),
        h('span',{className:'dpa-dim'},t('Gaps','Пропуски'),' · ',number(data.gap_count),' / ',size(data.unknown),
          '   ·   ',t('Overlap','Перекрытие'),' · ',size(data.overlap))),
      data.gaps?.length?h('div',{className:'dpa-gaps'},...data.gaps.slice(0,3).map((gap,i)=>
        h('div',{key:i},
          button(gap.name||gap.module?.slice(0,10),()=>scope(gap.module,gap.name),{className:'dpa-link'}),
          h('code',null,'RVA ',gap.rva),h('span',null,size(gap.size)),gap.reason&&h('small',null,gap.reason)))):
        h('p',{className:'dpa-dim'},!data.executable&&!data.indexed?
          t('No executable ranges available yet.','Исполняемые диапазоны ещё не определены.'):
          t('No gaps reported in the available ranges.','В доступных диапазонах пропуски не отмечены.')),
      h('p',{className:'dpa-dim'},t('An unexplained range can hold data, alignment or code outside a detected function.',
        'В таком участке могут находиться данные, выравнивание или код за пределами найденной функции.')),
      h(Activity,{data,scope}),
      h('h3',null,t('Follow a link across modules','Как проследить связь между модулями')),
      h('p',null,t('Find a function by name, signature or address. Open it to raise its priority, then use Trace to choose the destination. Unresolved links keep their candidates.',
        'Найдите функцию по имени, сигнатуре или адресу. Откройте её для внеочередного разбора и выберите цель в разделе «Маршрут». При неоднозначной связи сохраняются доступные варианты.')),
      h(Verification,{id:data.id}))
  }

  function Pager({page,trail=[],go,start,allowJump=false,prefix='',filtered=false}){
    const [input,type]=useState('')
    const begin=page.start||start.start||1,end=begin+page.items.length-1
    const previous=adjacentPage(page,start,trail,false,allowJump)
    const next=adjacentPage(page,start,trail,true,allowJump)
    return h('div',tag(prefix+'pager',{className:'dpa-pagination','data-start':begin,'data-total':page.total}),
      h('div',{className:'dpa-head'},
        button(t('Previous','Назад'),()=>go(previous),tag(prefix+'previous',{disabled:!previous})),
        h('span',{'aria-live':'polite'},filtered?t('On page ','На странице ')+number(page.items.length):
          (page.items.length?number(begin)+'–'+number(end):'0')+
          (Number.isFinite(page.total)?' / '+number(page.total):'')),
        button(t('Next','Далее'),()=>go(next),tag(prefix+'next',{disabled:!next}))),
      allowJump&&h('form',{onSubmit:e=>{
        e.preventDefault()
        const n=Number(input)
        if(Number.isSafeInteger(n)&&n>0){go({cursor:'',start:n,trail:[]});type('')}
      }},h('label',null,t('Row','Строка'),
        h('input',tag(prefix+'row',{type:'number',inputMode:'numeric',min:1,max:Number.MAX_SAFE_INTEGER,step:1,required:true,
          value:input,onChange:e=>type(e.target.value)}))),
        h('button',tag(prefix+'jump',{type:'submit',disabled:!input}),t('Go','Перейти'))))
  }

  function ModuleRow({item,scope,catalog,classes}){
    return h('div',{className:'dpa-module'},
      button(h(Fragment,null,h('span',null,item.name),
        h('small',null,[item.format,item.architecture,size(item.size)].filter(Boolean).join(' · ')),
        h('small',null,bodyCount(item),'   ·   ',label(item.status))),()=>scope(item.id,item.name),
        tag('module',{className:'dpa-row','data-module':item.id})),
      button(t('Loader catalog','Каталог загрузчика'),()=>catalog(item),tag('catalog',{
        className:'dpa-link','data-module':item.id})),
      supportsClasses(item)&&button(t('C++ classes','Классы C++'),()=>classes(item),tag('classes',{
        className:'dpa-link','data-module':item.id,
        'aria-label':t('C++ class evidence','Сведения о классах C++')+' · '+item.name})),
      h('details',null,h('summary',null,t('Coverage and identity','Охват и данные модуля')),
        h(Counts,{data:item}),h(Coverage,{data:item}),
        item.reason&&h('p',{className:'dpa-warn',title:item.reason},previewText(item.reason)),
        item.reused&&h('p',{className:'dpa-good'},t('Existing index reused','Повторно использован готовый индекс')),
        h('p',null,[item.language,item.imagebase,item.install_name,exact(item.size)].filter(Boolean).join(' · ')),
        item.sha256&&h('code',null,'SHA-256 ',item.sha256),
        !!item.aliases?.length&&h('div',{className:'dpa-dim'},t('Paths','Пути'),
          ...item.aliases.map((name,i)=>h('div',{key:i},name))),
        item.aliases_clipped&&h('p',{className:'dpa-warn'},t('Additional paths in Files.','Остальные пути в разделе «Файлы».'))))
  }

  function GroupRow({item,view,go,visit}){
    return h('div',{className:'dpa-group','data-kind':item.kind},
      button(h(Fragment,null,h('span',null,item.name||item.id),
        h('small',null,label(item.kind),' · ',number(item.size))),
      ()=>go({table:'functions',group:item.id,groupName:item.name,module:'',moduleName:'',status:'',query:'',
        cursor:'',start:1,trail:[],position:0}),tag('group',{className:'dpa-row','aria-pressed':view.group===item.id})),
      item.reason&&h('p',{className:'dpa-dim'},item.reason),
      ...item.anchors?.map((row,i)=>button(symbolNames(row).display,()=>visit(row),{
        className:'dpa-link',key:i,title:[symbolNames(row).tooltip,row.module_name,row.rva].filter(Boolean).join(' · ')}))||[])
  }

  function Explorer({path,summary,view,go,visit,scope,list,version,catalog,classes,snapshot,findCalls,untouched,
    indexRequest,focusIndexPane}){
    const {table,query,status:filter,module,cursor,start=1,group}=view
    const [draft,type]=useState(query)
    const [focus,aim]=useState(null)
    const lastPage=useRef(''),search=useRef()
    const [missing,setMissing]=useState('')
    const functions=table==='functions',starts=table==='starts',searchable=functions||starts
    const issue=searchable&&(starts||summary.early?.starts>0)&&startQueryError(draft)
    const clear=[t('Clear','Сбросить'),view.moduleName||module?.slice(0,10),view.groupName||group,
      filter&&label(filter),query].filter(Boolean).join(' · ')
    const suggest=autoStarts(summary,view,untouched,draft)
    useLayoutEffect(()=>{
      if(suggest)go({table:'starts',cursor:'',start:1,position:0,trail:[]},'replace')
    },[suggest])
    const url=queryURL(path+'/'+table,{cursor,limit:60,...(searchable?{
      module,group,status:filter,q:query,start:cursor?'':start
    }:{})})
    const phase=active(summary.status)?'working':summary.status
    const progress=indexProgress(summary,view)
    const {data,error,loading,retry,stamp}=useRead(url,{
      revision:version+':'+phase,
      stamp:cursor&&view.indexStamp?view.indexStamp:progress,
      first:starts?signal=>readStarts(api,path,view,signal):null,
      poll:data=>!starts&&active(summary.status)&&!data.items.length&&!cursor&&!query&&!filter&&start===1?1800:null
    })
    const stale=!!data&&searchable&&stamp!=null&&stamp!==progress
    const [refreshFocused,keepRefresh]=useState(false)
    function refreshIndex(){
      if(loading)return
      const patch=indexRefresh(view,data)
      if(patch)go(patch,'replace')
      else retry()
    }
    useEffect(()=>{type(query)},[query,table])
    useLayoutEffect(()=>{
      snapshot.current={cursor:data?.start_cursor,stamp}
      if(!data)return
      if(list.current?.clientHeight&&lastPage.current!==url)list.current.scrollTop=view.position
      lastPage.current=url
    },[url,data,stamp])
    const change=patch=>go({cursor:'',start:1,position:0,trail:[],...patch})
    const reset=next=>change({table:next,module:'',moduleName:'',group:'',groupName:'',query:'',status:''})
    const scanned=searchable?data?.items||[]:[]
    const focused=indexEntryAt(table,scanned,focus)
    const activeRow=starts?{module:view.catalog?.id,rva:view.catalogPreview}:view.selected
    const current=focused>=0?focused:Math.max(0,scanned.findIndex(item=>sameTarget(item,activeRow)))
    const rowButton=index=>list.current?.querySelectorAll(starts?'[data-deep=start]':'[data-deep=function]')[index]
    useLayoutEffect(()=>{
      const request=indexRequest?.current
      if(!request||loading)return
      indexRequest.current=null
      const active=document.activeElement
      if(active&&active!==request.owner&&active!==document.body)return
      const target=request.entry?indexEntryAt(table,scanned,request.entry):request.first?0:current
      const row=target>=0&&scanned[target]&&rowButton(target)
      setMissing(request.entry&&!row&&!error?url:'')
      const node=row||search.current||list.current
      node?.focus({preventScroll:true})
      node?.scrollIntoView({block:'nearest',inline:'nearest'})
    })
    function turn(patch,fromIndex=null){
      const {focus,...change}=patch
      go({...change,indexStamp:change.cursor?stamp:null,position:0},'push',searchable?{fromIndex,indexPage:{focus}}:null)
    }
    function jumpTo(e,index){
      const command=indexCommand(e,index,data,view)
      if(!command)return
      e.preventDefault()
      if(command.action==='search')search.current?.focus()
      else if(command.action==='page')turn({...command.change,focus:command.focus},indexEntry(table,scanned[index]))
      else rowButton(command.index)?.focus()
    }
    const render=(item,i)=>{
      if(starts){
        const selected=view.catalog?.id===item.module&&view.catalogPreview===item.rva
        const address='RVA '+item.rva
        const caption=item.name||address
        const frame=item.origins?.includes('ELF .eh_frame_hdr')
        return button(h(Fragment,null,h('span',null,caption),
          h('small',null,item.module_name),h('small',null,
            item.name&&h('code',null,address+' · '),item.architecture,' · ',t('Row ','Строка '),number(item.row))),
          ()=>catalog({id:item.module,name:item.module_name,architecture:item.architecture,
            frame:frame&&item.architecture==='x86-64'},item.rva,null,{fromIndex:indexEntry(table,item)}),
          tag('start',{className:'dpa-row','data-module':item.module,'data-rva':item.rva,'data-ordinal':item.row,
            tabIndex:i===current?0:-1,onFocus:()=>aim(indexEntry(table,item)),onKeyDown:e=>jumpTo(e,i),
            title:[item.name,address,item.module_name,item.origin].filter(Boolean).join(' · '),
            'aria-current':selected?'location':undefined}))
      }
      if(table==='modules')return h(ModuleRow,{item,scope,catalog,classes})
      if(table==='groups')return h(GroupRow,{item,view,go,visit})
      if(table==='files')return h('div',{className:'dpa-file'},
        h('span',null,item.path),h('small',null,[item.kind&&label(item.kind),label(item.status),size(item.size)].filter(Boolean).join(' · ')),
        item.reason&&h('small',{className:'dpa-warn',title:item.reason},previewText(item.reason)))
      const symbol=symbolNames(item)
      return button(h(Fragment,null,h('span',null,symbol.display),
        h('small',null,item.module_name||item.module.slice(0,10)),
        h('small',null,h('code',null,'RVA ',item.rva),'  ·  ',status(item.status))),
      ()=>visit(item,null,null,{fromIndex:indexEntry(table,item)}),tag('function',{className:'dpa-row','data-module':item.module,'data-rva':item.rva,
        'data-status':item.status,
        tabIndex:i===current?0:-1,onFocus:()=>aim(indexEntry(table,item)),onKeyDown:e=>jumpTo(e,i),
        title:[symbol.tooltip,item.signature,item.address,item.module_name].filter(Boolean).join(' · '),
        'aria-current':sameTarget(view.selected,item)?'location':undefined}))
    }
    return h('aside',{className:'dpa-explorer',id:'dpa-index',onFocusCapture:focusIndexPane,
      'aria-label':t('Project index','Индекс проекта')},
      h('div',{className:'dpa-tabs',role:'group','aria-label':t('Browse','Раздел индекса')},
        ...['functions','modules','groups','files'].map(name=>button(label(name),
          ()=>reset(name),tag('browse-'+name,{key:name,'aria-pressed':name===table||name==='functions'&&starts})))),
      searchable&&(starts||summary.early?.starts>0)&&h('div',{className:'dpa-tabs dpa-sources',role:'group',
        'aria-label':t('Search source','Где искать')},
        button(t('Engine','Движок')+' · '+number(summary.known),
          ()=>change({table:'functions',query:draft.trim()}),tag('engine-index',{'aria-pressed':functions})),
        button(t('Starts','Адреса')+' · '+number(summary.early?.starts||0),
          ()=>change({table:'starts',group:'',groupName:'',status:'',query:draft.trim()}),
          tag('early-index',{'aria-pressed':starts,disabled:!!issue}))),
      searchable&&h('form',{className:'dpa-search',role:'search',onSubmit:e=>{
        e.preventDefault()
        if(starts&&issue)return
        if(draft.trim()===query&&!cursor&&start===1)retry()
        else change({query:draft.trim()})
      }},
        h('label',null,starts?t('Catalog name or exact RVA','Имя в каталоге или точный RVA'):
          t('Name, type or hex address','Имя, тип или адрес в hex'),
          h('input',tag('search',{type:'search',ref:search,maxLength:starts?256:200,spellCheck:false,value:draft,
            'aria-invalid':starts&&!!issue,'aria-describedby':issue?'dpa-query-limit':undefined,
            onChange:e=>{if(indexRequest)indexRequest.current=null;type(e.target.value)},
            placeholder:starts?t('Search starts','Поиск адресов'):t('Search functions','Поиск функций'),
            onKeyDown:e=>{
              if(e.key==='ArrowDown'&&scanned.length&&draft.trim()===query&&!e.isComposing&&!e.altKey&&
                !e.ctrlKey&&!e.shiftKey&&!e.metaKey){
                e.preventDefault()
                list.current?.querySelector(starts?'[data-deep=start][tabindex="0"]':'[data-deep=function][tabindex="0"]')?.focus()
              }
            }}))),
        !!issue&&h('small',tag('query-limit',{id:'dpa-query-limit',className:'dpa-warn',role:'status'}),
          issue==='length'?t('Starts accepts up to 128 characters. Shorten the query to search there.',
            'Для поиска по адресам сократите запрос до 128 символов.'):
            t('For Starts, enter a full RVA such as 0x120.','Для поиска по адресам введите полный RVA, например 0x120.')),
        h('div',{className:'dpa-head'},
          starts?h('small',null,t('Possible starts only','Предварительные данные')):
          h('select',tag('filter',{'aria-label':t('Body status','Статус тела'),value:filter,
            onChange:e=>change({status:e.target.value,query:draft.trim()})}),
            option('',t('All statuses','Все статусы')),...['pending','ok','partial','error','skipped'].map(k=>option(k,label(k)))),
          h('button',tag('submit-search',{type:'submit',disabled:starts&&!!issue}),t('Find','Найти'))),
        !!(module||group||filter||query)&&button(clear,
          ()=>{type('');reset(table)},{className:'dpa-link',title:clear})),
      searchable&&(stale||refreshFocused)&&h('div',{className:'dpa-head'},
        h('small',{role:'status'},stale?t('Index changed','Индекс изменился'):loading?t('Loading…','Загрузка…'):''),
        button(t('Refresh list','Обновить список'),refreshIndex,tag('refresh-index',{
          className:'dpa-link','aria-controls':'dpa-index-rows','aria-disabled':loading,
          onFocus:()=>keepRefresh(true),onBlur:()=>keepRefresh(false)}))),
      h('div',{className:'dpa-list',id:'dpa-index-rows',ref:list,tabIndex:scanned.length?-1:0,role:'region',
        'aria-label':starts?t('Catalog starts','Начала в каталоге'):label(table),'aria-busy':loading,
        'aria-description':scanned.length?t('Use arrow keys for rows and pages. Escape returns to search.',
          'Стрелки перемещают по строкам и страницам. Escape возвращает к поиску.'):undefined},
        loading&&busy(),h(Failure,{error,retry}),
        missing===url&&h('p',{className:'dpa-empty dpa-warn',role:'status'},t(
          'The previous row is no longer on this page. Check the current index.',
          'Прежняя запись больше не видна на этой странице. Сверьте текущий индекс.')),
        error&&cursor&&button(t('Start a new page sequence','Обновить с первой страницы'),()=>change({})),
        data&&!data.items.length&&h('p',{className:'dpa-empty'},starts&&data.next?
          t('No matches in this section. Continue on the next page.','Здесь совпадений нет. Поиск можно продолжить на следующей странице.'):
          functions&&!summary.indexed&&!summary.known?
          t('The function index is not ready yet.','Индекс функций ещё не готов.'):active(summary.status)?
          t('No matches in the available index yet.','В готовой части индекса совпадений пока нет.'):
          t('No matches in this index.','В этом индексе совпадений нет.')),
        searchable&&query&&!canonicalRva(query)&&data&&!data.items.length&&
          button(t('Search imported API calls','Искать вызовы импортированного API'),
            ()=>findCalls(query,module?{id:module,name:view.moduleName}:null),
            tag('find-api',{className:'dpa-link'})),
        functions&&module&&data&&!data.items.length&&canonicalRva(query)&&
          button(t('Check this RVA in the loader catalog','Проверить этот RVA в каталоге загрузчика'),
            ()=>catalog({id:module,name:view.moduleName||module.slice(0,10)},canonicalRva(query)),tag('find-candidate')),
        ...data?.items.map((item,i)=>h(Fragment,{key:item.id||item.path||item.module+'-'+item.rva},render(item,i)))||[]),
      data&&h(Pager,{page:data,start:view,trail:view.trail,allowJump:functions||starts&&!query,
        prefix:starts?'early-':'',filtered:starts&&!!query,
        go:turn}))
  }

  const {Code,FunctionView,Edge,Reference,FailedNotes,factLabel,useNoteChanges}=createInspector(React,{
    t,api,notify,useRead,button,tag,status,label,number,size,Failure,busy,unsaved,previewText
  })
  const Questions=createQuestions(React,{
    t,api,notify,useRead,button,tag,status,label,number,Failure,busy,unsaved,Reference,Edge,factLabel,ImportDetails,previewText
  })
  const Classes=createClasses(React,{t,button,tag,number,status,useRead,Failure})
  const ExportLayout=createExportLayout(React,{api,t,button,tag,number,useRead,busy})
  const Declarations=createDeclarations(React,{api,t,button,tag,number,size,status,useRead,Failure,busy})
  const References=createReferences(React,{api,t,button,tag,number,status})
  const {usePlace,SavedPlace,Remember}=createPlaces(React,{api,t,button,tag,unsaved})
  const FragmentReader=createFragment(React,{api,t,button,tag,number,Code})
  const FrameRoute=createFrameRoute(React,{api,t,button,tag,number,status,ImportDetails})
  const Calculations=createCalculations(React,{t,button,tag,number,status})
  const Switches=createSwitches(React,{t,button,tag,number})

  const RangeCalls=createRangeCalls(React,{useRead,t,tag,button,Failure,busy,label,status,number,exact})

  function CandidatePreview({module,moduleName,candidate,path,format,architecture,unwind=false,extend,locate,follow,visit,range,change,working,site,projectStatus,proposal,labelSource,place,route}){
    const declared=format==='ELF'&&candidate.origins?.includes('ELF .eh_frame_hdr')
    const extended=!!declared&&unwind
    return h('div',{className:'dpa-preview-region'},
      format==='ELF'&&h('div',{className:'dpa-actions'},
        declared&&button(t('Check ELF unwind range','Сверить диапазон по таблице ELF'),()=>extend(!extended),
          tag('preview-unwind',{'aria-pressed':extended})),
        button(t('Direct calls in ranges','Прямые вызовы в диапазонах'),()=>change(range?null:{}),
          tag('range-open',{'aria-expanded':!!range}))),
      range&&h(RangeCalls,{module,candidate,path,view:range,change,locate,working}),
      h(CandidateBody,{key:[path,module,candidate.rva,extended,site].join(':'),module,moduleName,candidate,path,format,architecture,
        unwind:extended,locate,follow,visit,site,projectStatus,proposal,labelSource,place,route}))
  }

  function ImportEvidence({info,visit,locate}){
    const {symbol,version,library,status:state,provider,indexed}=info
    const open=()=>indexed?visit(provider):locate(provider.rva,null,{id:provider.module,name:library})
    return h('section',tag('preview-import',{className:'dpa-import','data-status':state,
      'data-thunk':info.thunk,'data-slot':info.slot,'data-symbol':symbol,'data-library':library,'data-version':version}),
      h('div',{className:'dpa-head'},
        h('div',{className:'dpa-actions'},
          h('strong',null,label('import')),h('code',null,[symbol,version].filter(Boolean).join('@')),
          library&&h('span',null,library),status(state)),
        provider&&button((indexed?t('Open function','Открыть функцию'):t('Open export in catalog','Показать экспорт в каталоге'))+
          ' · RVA '+provider.rva,open,tag('preview-provider',{'data-module':provider.module,
            'data-rva':provider.rva,'data-indexed':indexed}))),
      h('p',{title:info.reason||null},info.reason?previewText(info.reason):
        t('Could not verify the supplier, version or destination.','Не удалось сверить поставщика, версию или адрес.')),
      h('details',tag('import-evidence'),
        h('summary',null,'PLT RVA ',info.thunk,' · ',t('Slot','Ячейка'),' RVA ',info.slot),
        h(ImportDetails,{info})))
  }

  function ImportDetails({info}){
    return h('div',{className:'dpa-import-details'},
        h('p',null,[info.origin,info.relocation&&t('Relocation','Релокация')+' RVA '+info.relocation,
          t('Slot','Ячейка')+' RVA '+info.slot,
          info.symbolIndex!=null&&t('Symbol','Символ')+' #'+number(info.symbolIndex)].filter(Boolean).join(' · ')),
        info.bytes&&h('code',null,info.bytes),
        !!info.candidates.length&&h('ul',null,...info.candidates.map((row,i)=>
          h('li',tag('import-candidate',{key:i,'data-module':row.module,'data-rva':row.rva}),
            [row.library,row.symbol,row.version,row.origin,'RVA '+row.rva,row.module.slice(0,12),
              row.indexed?t('Engine index','Индекс движка'):t('Declaration','Объявление')].filter(Boolean).join(' · ')))),
        info.truncated&&h('p',{className:'dpa-warn'},t('Only part of the declaration set was checked.','Проверена лишь часть объявлений.')),
        h('p',{className:'dpa-dim'},t('Import declarations describe a potential binding. They do not show which library was loaded at runtime.',
          'Объявления показывают возможную связь. Какая библиотека была загружена при запуске, неизвестно.')))
  }

  function PreviewTransfer({edge,module,jump,locate,visit}){
    const info=loaderImport(edge)
    const destination=edge.target||(info&&info.thunk)
    const origin=edge.target_origin==='candidate'?t('Loader candidate','Кандидат из каталога'):edge.target_origin
    return h('div',tag('preview-edge',{'data-site':edge.site,'data-target':edge.target}),
      button('RVA '+edge.site,()=>jump(edge.site),tag('preview-source',{className:'dpa-link'})),
      h('span',{'aria-hidden':true},'→'),
      edge.target&&['Ghidra','candidate'].includes(edge.target_origin)?
        button('RVA '+edge.target,()=>edge.target_origin==='candidate'?locate(edge.target):
          visit({module,rva:edge.target}),tag('preview-target',{
            className:'dpa-link','data-rva':edge.target,'data-origin':edge.target_origin})):
        h('code',null,destination?'RVA '+destination:t('unknown','неизвестно')),
      h('small',null,[info?'PLT':label(edge.kind),edge.name!==info?.symbol&&edge.name,origin,edge.origin].filter(Boolean).join(' · ')),
      info&&h(ImportEvidence,{info,visit,locate}),
      edge.import&&!info&&h('span',{className:'dpa-warn'},
        t('Import details do not match this destination.','Сведения об импорте не соответствуют этому адресу.')))
  }

  function CandidateListing({preview,path,format,architecture,locate,follow,visit,site,projectStatus,proposal,labelSource,place,route}){
    const {instructions:rows,edges,returns=[]}=preview
    const visibleEdges=edges.filter(edge=>edge.target).concat(edges.filter(edge=>!edge.target))
    const limit=96
    const initial=site?rows.findIndex(row=>row.rva===site):-1
    const selectable=!!place?.enabled&&canRemember(preview,format)
    const [start,page]=useState(initial>=0?initial-initial%limit:0),[selected,point]=useState(initial>=0?site:'')
    const end=Math.min(rows.length,start+limit)
    const pane=useRef(null),origin=useRef(null),requested=useRef(false)
    function reveal(focus){
      const current=pane.current?.querySelector('[data-current=true]')
      if(!current){if(pane.current)pane.current.scrollTop=0;return}
      current.scrollIntoView({block:'nearest'})
      if(focus)current.focus({preventScroll:true})
    }
    const jump=(address,focus=false)=>{
      const i=rows.findIndex(row=>row.rva===address)
      if(i===-1)return
      origin.current=focus?document.activeElement:null
      if(address===selected){reveal(focus);return}
      requested.current=focus
      page(i-i%limit)
      point(address)
    }
    useLayoutEffect(()=>{
      reveal(requested.current)
      requested.current=false
    },[start,selected])
    useLayoutEffect(()=>{
      if((labelSource?.kind==='place'||labelSource?.kind==='frame')&&initial>=0)jump(site,true)
    },[labelSource,site])
    function selectInstruction(rva){
      const previous=origin.current
      jump(rva,true)
      origin.current=previous
    }
    return h(Fragment,null,
      h(FrameRoute,{path,preview,format,architecture,route,jump,selected}),
      h(FragmentReader,{path,status:projectStatus,preview,format,architecture,site:selected}),
      site&&initial<0&&h('p',{className:'dpa-warn'},
        t('The selected site is outside this partial listing.','Выбранное место отсутствует в этом частичном листинге.'),' RVA ',site),
      rows.length>limit&&h('div',{className:'dpa-head',role:'group',
        'aria-label':t('Preview instruction pages','Страницы предварительного листинга')},
        button(t('Previous','Назад'),()=>{point('');page(start-limit)},{disabled:!start}),
        h('span',null,t('Preview instructions ','Инструкции предпросмотра '),
          number(start+1),'–',number(end),' / ',number(rows.length)),
        button(t('Next','Далее'),()=>{point('');page(end)},{disabled:end>=rows.length})),
      selectable&&h(Remember,{place,preview,site:selected}),
      h('div',tag('preview-code',{className:'dpa-preview-code',tabIndex:selectable?undefined:0,
        role:selectable?'listbox':'region',ref:pane,'aria-describedby':selectable?'dpa-place-hint':undefined,
        onKeyDown:event=>{
          if(event.key==='Escape'&&origin.current?.isConnected){
            event.preventDefault()
            origin.current.focus()
            origin.current=null
          }else if(selectable){
            const next=placeStep(event,rows,selected,start,limit)
            if(next){event.preventDefault();selectInstruction(next)}
          }
        },
        'aria-label':t('Preview instructions','Предварительные инструкции')}),
        ...rows.slice(start,end).map((row,i)=>h('div',{key:row.rva,'data-address':row.address,
          ...(selectable?{role:'option','aria-selected':row.rva===selected,'aria-posinset':start+i+1,
            'aria-setsize':rows.length,tabIndex:(selected?row.rva===selected:i===0)?0:-1,
            onClick:()=>selectInstruction(row.rva)}:{tabIndex:row.rva===selected?-1:undefined}),
          'aria-current':row.rva===selected?'location':undefined,
          'data-rva':row.rva,'data-current':row.rva===selected},
          h('code',null,row.address),h('code',null,row.bytes),h('code',null,row.text||row.mnemonic)))),
      preview.unwind&&h('div',{className:'dpa-actions'},
        h('h4',null,t('Return sites','Места возврата'),' · ',number(returns.length)),
        ...returns.map(rva=>button('RVA '+rva,()=>jump(rva),tag('preview-return',{
          className:'dpa-link',key:rva,'data-rva':rva})))),
      h(Switches,{preview,path,format,architecture,jump,proposal}),
      h(Calculations,{preview,path,format,architecture,jump}),
      h(References,{preview,path,format,architecture,jump,follow}),
      !!edges.length&&h('div',{className:'dpa-preview-edges'},
        h('h4',null,t('Possible transfers','Возможные переходы'),' · ',number(edges.length)),
        h('small',null,t('Known destinations first','Сначала показаны переходы с известным адресом')),
        ...visibleEdges.map((edge,i)=>h(PreviewTransfer,{key:i,edge,module:preview.module,jump,locate,visit}))))
  }

  function CandidateBody({module,moduleName,candidate,path,format,architecture,unwind,locate,follow,visit,site,projectStatus,proposal,labelSource,place,route}){
    const {data,error,loading,retry}=useRead(queryURL(path+'/preview',{module,rva:candidate.rva,unwind:unwind||''}))
    if(error)return h(Failure,{error,retry})
    if(loading)return h('p',{role:'status'},t('Reading the local candidate…','Читаем локальный фрагмент…'))
    let preview
    try{preview=previewDetails(module,candidate,data,unwind)}
    catch(problem){return h(Failure,{error:problem,retry})}
    const frame=labelSource?.kind==='frame'
    if(labelSource&&!(frame?frameMatches(path,labelSource,preview,site):labelMatches(labelSource,preview,site)))
      return h('p',{className:'dpa-warn',role:'alert'},
      t('This listing no longer matches the reference. Reopen the project and search again.',
        'Листинг больше не совпадает со ссылкой. Откройте проект заново и повторите поиск.'))
    const {extent}=preview
    return h('section',tag('preview-pane',{className:'dpa-preview','data-rva':candidate.rva,'data-module':module,
      'data-status':preview.status,'data-partial':preview.partial,'data-unwind':unwind}),
      h('div',{className:'dpa-head'},
        h('h3',null,t('Candidate preview','Просмотр кандидата'),' · RVA ',candidate.rva,
          moduleName&&h('small',tag('preview-module',{title:module}),' · ',moduleName)),
        h('span',{className:'dpa-warn',role:'status'},preview.status==='preview'?
          t('Partial listing','Фрагмент инструкций'):t('Preview unavailable','Просмотр недоступен'))),
      h('p',null,t('This decoder uses the preferred image base. The function boundaries and calls still need review. Preview rows do not count toward coverage.',
        'Декодер использует предпочтительную базу образа. Границы функции и вызовы ещё требуют проверки. Этот фрагмент не входит в охват анализа.')),
      h('p',{className:'dpa-dim'},[preview.origin,preview.imagebase&&t('Base ','База ')+preview.imagebase,
        preview.address&&t('Start ','Начало ')+preview.address].filter(Boolean).join(' · ')),
      preview.engine&&h('p',null,t('Engine index','Индекс движка'),' · ',preview.engine.known?
        t('Exact start found','Есть точное совпадение начала'):
        t('No exact match here','Нет точного совпадения'),' · ',label(preview.engine.stage),
        preview.engine.known&&button(t('Open indexed function','Открыть функцию в индексе'),
          ()=>visit({module,rva:candidate.rva}),tag('preview-engine',{className:'dpa-link'}))),
      unwind&&(extent?h('div',tag('preview-extent',{'data-complete':extent.complete,
        'data-size':extent.size,'data-decoded':extent.decoded_bytes}),
        h('strong',null,t('Declared ELF range','Диапазон по таблице ELF')),
        h('p',null,h('code',null,'RVA [',extent.rva,', ',extent.end,')'),' · ',exact(extent.size),' · ',extent.origin),
        extent.cie_rva&&extent.fde_rva&&h('code',null,'CIE RVA ',extent.cie_rva,' · FDE RVA ',extent.fde_rva),
        Number.isSafeInteger(extent.decoded_bytes)&&h('p',null,t('Decoded','Декодировано'),' · ',
          exact(extent.decoded_bytes),' / ',exact(extent.size)),
        h('p',null,extent.complete?
          t('All bytes in this declared range decoded. The function boundary remains unconfirmed.',
            'Все байты указанного диапазона декодированы. Граница функции остаётся неподтверждённой.'):
          t('Only part of this declared range decoded.','Декодирована только часть указанного диапазона.'))):
        h('p',{className:'dpa-warn'},t('No reliable unwind range here.','Надёжный диапазон по таблице не установлен.'))),
      preview.reason&&h('p',{className:'dpa-warn',title:preview.reason},previewText(preview.reason)),
      frame?h('p',tag('frame-origin',{'data-site':site}),
        site?t('Call site checked against the static path','Место вызова сверено со статическим путём'):
          t('Target of a static link','Цель статической связи'),' · RVA ',site||candidate.rva):
      labelSource?.kind==='place'?h('p',tag('place-origin',{'data-site':site}),
        t('Reopened after checking the saved instruction','Сохранённая инструкция проверена и открыта'),' · RVA ',site):
      labelSource&&h('p',tag('label-origin',{'data-site':site}),
        t('From label search','Из поиска меток'),' · RVA ',site,'. ',
        t('To verify again, re-enter the text under Address references.',
          'Для повторной проверки введите текст в разделе «Ссылки на адреса».')),
      !!preview.instructions.length&&h(CandidateListing,{preview,path,format,architecture,locate,follow,visit,site,projectStatus,proposal,labelSource,place,route}),
      !!preview.limits.length&&h('ul',{className:'dpa-dim'},
        ...preview.limits.map((limit,i)=>h('li',{key:i,title:limit},previewText(limit)))))
  }

  function Catalog({path,view,go,visit:open,scope,revision,working,findCalls,projectStatus,place,declarations}){
    const {catalog:module,catalogKind:kind,catalogPage:page}=view
    const url=catalogURL(path,module.id,kind,page)
    const missing=kind==='missing'
    const layout=kind==='exports'&&page.layout
    const prepared=useRef()
    const read=useRead(url,{revision,
      first:prepared.current?()=>{
        const pending=prepared.current
        prepared.current=null
        return pending?.url===url&&pending.page===page?pending.reply:null
      }:undefined,
      poll:data=>!missing&&working&&data.metadata?.status==='queued'?2400:null
    })
    const {loading,retry}=read
    const source=read.data?.metadata
    const mismatch=read.data&&(source?.module&&source.module!==module.id||
      source?.digest&&module.sha256&&source.digest!==module.sha256||
      page.rva&&read.data.items[0]?.rva!==page.rva||
      page.exportPoint&&!exportLocation(path,module,kind,page.exportPoint,read.data))
    const data=mismatch||read.error&&(layout||page.exportPoint)?null:read.data
    const error=mismatch?{deepProblem:'identity'}:read.error
    const [input,type]=useState(page.rva||'')
    const controls=useRef(),heading=useRef(),shown=useRef(),field=useRef()
    const [focus,aim]=useState(null)
    const selected=focus?.page===page?focus.selection:page.focus
    const navigation=catalogNavigation(data?.items||[],kind,data?.metadata?.format,selected)
    const {targets,current}=navigation
    function point(row,action,top=false){
      if(!row||!controls.current)return
      const index='[data-catalog-index="'+row.index+'"]'
      const node=controls.current.querySelector(index+'[data-action="'+action+'"]')||
        controls.current.querySelector(index)
      if(top)node?.closest('.dpa-catalog-row')?.scrollIntoView({block:'start'})
      node?.focus({preventScroll:top})
    }
    useEffect(()=>type(page.rva||''),[kind,page.rva])
    useLayoutEffect(()=>{
      if(layout||!data||shown.current===page||!(page.rva||page.focus||page.focusFirst))return
      shown.current=page
      if(view.catalogRange?.anchor)return
      const active=typeof document!=='undefined'&&document.activeElement
      if(active&&active.matches('input,select,textarea,[contenteditable=true]')&&
        (active!==field.current||!page.rva||canonicalRva(active.value)!==page.rva))return
      if(navigation.missing||!current)heading.current?.focus()
      else point(current,selected?.action,!!page.rva&&!page.focus)
    },[page,data,url])
    const [where,check]=useState(null)
    const wanted=where?.url===url?where.rva:''
    const match=useRead(wanted&&queryURL(path+'/functions',{module:module.id,q:wanted,limit:60}),{revision})
    const meta=data?.metadata
    const coverage=catalogCoverage(data,kind)
    const reset={catalogUnwind:false,catalogRange:null,catalogSite:null,catalogProposal:null,catalogSource:null}
    const capture=selection=>({catalogPage:{...page,focus:selection||selected}})
    const layoutPage=state=>({...page,layout:state,focus:selected})
    function switchLayout(next,previous,mode='push'){
      check(null)
      go({...reset,catalogPage:layoutPage(next),catalogPreview:null},mode,
        previous?{catalogPage:layoutPage(previous)}:capture())
    }
    function openExport(receipt){
      check(null)
      const {change,saved}=receipt
      prepared.current={url:receipt.url,reply:receipt.reply,page:change.catalogPage}
      go({...reset,...change},'push',{catalogPage:layoutPage(saved)})
      if(receipt.url===url)retry()
    }
    function openFrame({source,provider,catalog,rva,back},site){
      check(null)
      const previous=capture()
      previous.catalogPage.frameBack=back
      if(site&&site!==view.catalogSite){
        previous.catalogSite=site
        previous.catalogSource=null
      }
      if(provider)return open(provider,null,null,previous)
      if(catalog)return go({...reset,catalog,catalogKind:'starts',catalogPage:{rva},catalogPreview:rva},'push',previous)
      go({...reset,catalogKind:'starts',catalogPage:{rva:source.rva},catalogPreview:source.rva,
        catalogUnwind:true,catalogSite:source.site,catalogSource:source},'push',previous)
    }
    const visit=(row,site,absolute)=>open(row,site,absolute,capture())
    const change=(catalogPage,selection)=>{
      check(null)
      go({catalogPage,catalogPreview:catalogPage.rva||null,...reset},'push',capture(selection))
    }
    function navigate(event,i,selection){
      if(event.altKey||event.metaKey||event.ctrlKey||event.shiftKey)return
      const index=targets.findIndex(row=>row.index===i)
      if(index<0)return
      if(event.key==='ArrowLeft'||event.key==='ArrowRight'){
        const next=adjacentPage(data,{...page,focus:selection},page.trail,event.key==='ArrowRight',true)
        if(next){event.preventDefault();change({...next,focusFirst:!next.focus},selection)}
        return
      }
      if(event.key==='ArrowUp'&&!index&&field.current){event.preventDefault();field.current.focus();return}
      const to=focusIndex(event.key,index,targets.length)
      if(to!=null){event.preventDefault();point(targets[to],selection.action)}
    }
    const locate=(rva,site=null,provider=null,catalogRange=null)=>{
      if(!canonicalRva(rva))return
      check(null)
      if(provider)go({...reset,catalog:provider,catalogKind:'starts',catalogPage:{rva},catalogPreview:rva},'push',capture())
      else if(!site&&!catalogRange&&page.rva===rva&&kind==='starts'&&view.catalogPreview===rva)retry()
      else go({catalogKind:'starts',catalogPage:{rva},catalogPreview:rva,catalogUnwind:!!site,
        catalogSite:site,catalogRange,catalogProposal:null,catalogSource:null},'push',capture())
    }
    function follow(rva,from,proposal=null){
      if(!canonicalRva(rva)||!canonicalRva(from))return
      check(null)
      // Restore the actual source instruction on Back. Never store label
      // input or partial results in the project history.
      go({catalogKind:'starts',catalogPage:{rva},catalogPreview:rva,catalogUnwind:true,
        catalogSite:null,catalogRange:null,catalogProposal:proposal,catalogSource:null},'push',
        {...capture(),catalogSite:from,catalogSource:view.catalogSource?.site===from?view.catalogSource:null})
    }
    const found=match.data?.items?.find(row=>row.module===module.id&&row.rva===wanted)
    const kinds=['starts','missing','exports','imports','dependencies']
    function entry(item,i){
      const heading=item.name||item.symbol||(item.ordinal!=null?'#'+item.ordinal:item.library||item.rva)
      const address=item.address_kind==='import-slot'?t('Import slot','Ячейка импорта')+' · ':''
      const source=item.origins?.join(' · ')||item.origin
      const details=[item.library!==heading&&item.library,item.version,item.versions?.join(', '),
        item.ordinal!=null&&item.symbol&&'#'+item.ordinal,item.rva&&address+'RVA '+item.rva,
        item.address,item.size!=null&&size(item.size)].filter(Boolean)
      const candidate=(kind==='starts'||missing)&&item.status==='candidate'&&item.rva
      const expanded=!!candidate&&view.catalogPreview===item.rva
      const row=targets.find(target=>target.index===i)
      const selection=action=>({...row,action})
      const action=(command,caption)=>({
        'data-catalog-index':i,'data-action':command,'data-rva':item.rva,tabIndex:i===current?.index?0:-1,
        'aria-label':[caption,heading,heading!==item.rva&&item.rva].filter(Boolean).join(' · '),
        'aria-describedby':targets.length>1?'dpa-catalog-keys':undefined,
        onFocus:()=>aim({page,selection:selection(command)}),onKeyDown:event=>navigate(event,i,selection(command))
      })
      const preview=expanded?t('Hide preview','Скрыть фрагмент'):t('Preview','Просмотреть')
      const calls=t('Find call sites','Найти места вызова')
      const checkName=t('Check index','Сверить с индексом'),openName=t('Open function','Открыть функцию')
      const pending=wanted===item.rva&&match.loading
      return h('div',{className:'dpa-catalog-row',key:kind+'-'+i+'-'+item.rva,'data-rva':item.rva,
        'data-kind':kind,role:'listitem','aria-posinset':(data.start||1)+i,'aria-setsize':data.total},
        h('div',null,h('strong',null,heading),
          !!details.length&&h('p',null,details.join(' · ')),h('small',null,source),
          item.size_conflict&&h('p',{className:'dpa-warn'},t('Declared sizes disagree.','В источниках указаны разные размеры.'))),
        kind==='imports'&&meta?.format==='ELF'&&item.symbol&&
          button(calls,()=>findCalls(item.symbol,module,capture(selection('api'))),
            tag('catalog-api',{'data-symbol':item.symbol,...action('api',calls)})),
        item.rva&&(candidate||kind==='exports')&&h('div',{className:'dpa-actions'},
          candidate&&button(preview,
            ()=>go({catalogPreview:expanded?null:item.rva,...reset},expanded?'replace':'push',capture(selection('preview'))),
            tag('catalog-preview',{'aria-expanded':expanded,...action('preview',preview)})),
          wanted===item.rva&&found?
            button(openName,()=>open(found,null,null,capture(selection('check'))),
              tag('catalog-open',{className:'primary',...action('check',openName)})):
            button(checkName,()=>{if(!pending)wanted===item.rva?match.retry():check({url,rva:item.rva})},
              tag('catalog-check',{'aria-disabled':pending,'aria-busy':pending,
                ...action('check',checkName)})),
          wanted===item.rva&&!found&&h(Fragment,null,match.loading&&busy(),h(Failure,{error:match.error}),
            match.data&&h('p',{className:'dpa-warn'},t('No indexed function here yet.','Здесь пока нет функции в индексе.')))),
        expanded&&h(CandidatePreview,{path,module:module.id,moduleName:module.name,candidate:item,format:meta?.format,projectStatus,
          architecture:meta?.architecture||module.architecture,locate,follow,visit,
          working,place,route:{back:page.frameBack,open:openFrame},site:view.catalogSite,range:view.catalogRange,
          proposal:view.catalogProposal,labelSource:view.catalogSource,
          change:catalogRange=>go({catalogRange},'replace'),unwind:view.catalogUnwind,
          extend:catalogUnwind=>go(view.catalogSource?{catalogUnwind,catalogSource:null,catalogSite:null}:{catalogUnwind},'replace')}))
    }
    return h('section',{className:'dpa-catalog'},
      h('div',{className:'dpa-head'},h('h2',{ref:heading,tabIndex:-1},module.name),
        h('div',{className:'dpa-actions'},
          button(t('Declarations','Объявления'),()=>declarations(module,'',capture()),tag('catalog-declarations')),
          button(t('Browse functions','Открыть функции'),()=>scope(module.id,module.name),tag('catalog-functions')))),
      h('p',{className:'dpa-dim'},t('The loader declares names, possible starts and dependencies. A declaration alone cannot establish a call or a successfully analyzed function.',
        'Каталог загрузчика содержит имена, возможные начала функций и зависимости. Записи недостаточно, чтобы подтвердить вызов или успешный разбор функции.')),
      meta&&h('div',null,h('p',null,[meta.format,meta.architecture||module.architecture,meta.install_name,
        meta.install_version,meta.imagebase&&t('Preferred base ','База ')+meta.imagebase].filter(Boolean).join(' · ')),
        meta.partial&&h('p',{className:'dpa-warn'},t('Incomplete catalog. ','Каталог неполный. '),meta.reasons?.join(' · '))),
      h('div',{className:'dpa-tabs',role:'group','aria-label':t('Catalog sections','Разделы каталога')},
        ...kinds.map(key=>button(label(key)+(meta?.counts?.[key]!=null?' · '+number(meta.counts[key]):''),
          ()=>{check(null);go({catalogKind:key,catalogPage:{},catalogPreview:null,...reset},'push',capture())},
          tag('catalog-'+key,{key,'aria-pressed':key===kind})))),
      (kind==='starts'||missing)&&h('form',{className:'dpa-seek',role:'search',onSubmit:e=>{
        e.preventDefault()
        locate(canonicalRva(input))
      }},h('label',null,t('Exact start RVA in this module','Точный RVA начала в этом модуле'),
        h('input',tag('catalog-rva',{type:'search',spellCheck:false,placeholder:'0x…',value:input,ref:field,
          onKeyDown:event=>{
            if(event.key==='ArrowDown'&&!event.altKey&&!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&
              current&&input===(page.rva||'')){event.preventDefault();point(current,selected?.action)}
          },
          onChange:e=>type(e.target.value),maxLength:19,'aria-invalid':!!input&&!canonicalRva(input)}))),
        h('button',tag('catalog-locate',{type:'submit',disabled:!canonicalRva(input)}),t('Find start','Найти начало')),
        input&&!canonicalRva(input)&&h('small',null,t('Enter a hexadecimal RVA beginning with 0x.',
          'Укажите относительный адрес в шестнадцатеричном виде с префиксом 0x.'))),
      loading&&busy(),page.rva&&error?.status===404?h('div',{className:'dpa-head'},
        h('span',{role:'status'},t('No exact start in this module’s available catalog.',
          'Точного совпадения в доступной части каталога этого модуля нет.')),
        button(t('Check again','Проверить ещё раз'),retry)):h(Failure,{error,retry}),
      error&&page.cursor&&button(t('Refresh from this row','Обновить с этой строки'),
        ()=>change({start:page.start||1}),tag('catalog-refresh')),
      data&&h(Fragment,null,
        missing&&h('div',{className:'dpa-catalog-gap'},
          h('p',null,t('A loader address has no exact match in this module’s function index. A label, an overlapping range or an incomplete index can explain the gap.',
            'Для адреса из каталога нет функции с точно таким же началом в индексе этого модуля. Причиной может быть метка, пересечение диапазонов или неполный индекс.')),
          h('p',{className:'dpa-dim'},t('Engine index','Индекс движка'),' · ',number(meta?.engine_known),' · ',label(meta?.engine_stage))),
        h('div',{className:'dpa-head'},
          h('span',tag('catalog-counts',{'data-parsed':coverage.parsed,'data-indexed':coverage.indexed,
            'data-visible':coverage.visible,'data-status':meta?.status}),
            label(kind),' · ',!missing&&t('Indexed ','В индексе '),number(coverage.indexed),' / ',number(coverage.parsed),
            coverage.queued?' · '+label('queued'):''),
          (coverage.more||missing)&&button(missing?t('Refresh','Обновить'):t('Show newly indexed entries','Показать новые записи'),
            ()=>page.cursor?change({start:page.start||1}):retry(),tag('catalog-refresh',{className:'dpa-link'}))),
        kind==='exports'&&h(ExportLayout,{path,module,source:data,view:layout,change:switchLayout,
          open:openExport,reload:retry})),
      data&&!layout&&h(Fragment,null,
        h(Pager,{prefix:'catalog-',page:data,start:page,trail:page.trail,allowJump:true,go:change}),
        !data.items.length&&h('p',null,coverage.queued?
          t('No entries available here yet.','Здесь пока нет доступных записей.'):
          page.start>1?t('This row is outside the current catalog.','Этой строки в текущем каталоге нет.'):
          missing?t('No unmatched starts in this snapshot.','В этом снимке нет начал без точного совпадения.'):
          t('No declarations in this section.','В этом разделе нет записей.')),
        targets.length>1&&h('small',{id:'dpa-catalog-keys'},
          t('↑ ↓ choose a row · Tab moves between actions · ← → pages',
            '↑ ↓ выбрать строку · Tab перейти к действиям · ← → страницы')),
        navigation.missing&&h('p',{role:'status',className:'dpa-warn'},t(
          'The previous row is no longer on this page. Check the current index.',
          'Прежняя запись больше не видна на этой странице. Сверьте текущий индекс.')),
        h('div',{ref:controls,role:'list','aria-label':label(kind)},...data.items.map(entry))))
  }

  function RouteResult({data,selected,destination,visit,path,retry}){
    let nodes
    try{nodes=routeNodes(data,selected,destination)}
    catch(error){return h(Failure,{error,retry})}
    const linked=data.status==='linked'
    const reason=linked?previewText('Static path in the selected build. Execution was not observed.'):
      data.status==='partial'?t('The search or index is incomplete. A path may still exist.',
        'Поиск или индекс неполный. Связь ещё может обнаружиться.'):
      t('No verified static path. Missing modules or indirect links can leave a gap.',
        'Статический путь не установлен. Причиной могут быть косвенные связи или отсутствующие модули.')
    return h(Fragment,null,
      h('div',{className:'dpa-head'},
        h('div',{className:'dpa-actions'},
          status(data.status),h('span',null,t('Links','Связи'),' · ',number(data.steps.length)),
          h('span',{className:'dpa-dim'},t('Visited','Просмотрено'),' · ',number(data.visited))),
        button(t('Check again','Проверить снова'),retry,tag('refresh-trace',{className:'dpa-link'}))),
      h('ol',tag('overview-path',{className:'dpa-chain','aria-label':t('Static path','Статический путь')}),
        ...nodes.map(({row,kind,action},i)=>h('li',{key:i,'data-gap':kind==='gap'},
          !!i&&h('span',{'aria-label':kind==='gap'?t('Gap','Разрыв'):linkKind(kind)},
            kind==='gap'?t('Gap','Разрыв'):'→'),
          h(Reference,{row,visit,action})))),
      h('p',{className:linked?'dpa-dim':'dpa-warn',title:linked?reason:data.reason},reason,
        data.limited&&t(' Search limit reached.',' Достигнут предел поиска.')),
      h('ol',{className:'dpa-path','data-status':data.status},...data.steps.map((edge,i)=>
        h('li',{key:i},h(Edge,{edge,visit,compact:true,full:true,path})))),
      linked&&!data.steps.length&&destination&&h('p',{className:'dpa-dim'},
        t('The start and destination are the same function.','Начало и цель совпадают.')),
      !!data.alternatives?.length&&h('div',{className:'dpa-alternatives'},
        h('h3',null,t('Other candidates','Другие варианты'),' · ',number(data.alternatives.length)),
        ...data.alternatives.map((edge,i)=>h(Edge,{edge,visit,full:true,key:i}))))
  }

  function Trace({view,path,go,visit,revision}){
    const {selected,destination}=view
    const [query,ask]=useState(destination?.name||''),[term,search]=useState('')
    const [page,setPage]=useState({})
    const results=useRead(term&&queryURL(path+'/functions',{q:term,cursor:page.cursor,limit:60}))
    const {data,loading,error,retry}=useRead(selected&&queryURL(path+'/route',{
      ...selected,to_module:destination?.module,to_rva:destination?.rva
    }),{revision})
    const clear=()=>{go({destination:null});ask('');search('')}
    const choose=row=>{
      go({destination:{...targetOf(row),name:row.name,module_name:row.module_name,
        display_name:row.display_name,raw_name:row.raw_name}})
      ask(symbolNames(row).display)
      search('')
    }
    return h('section',{className:'dpa-trace'},
      h('h2',null,t('Trace links','Проследить связи')),
      !selected?h('p',null,t('Open a starting function in the index.','Откройте начальную функцию в индексе.')):
        h(Fragment,null,
          h('form',{className:'dpa-find',role:'search',onSubmit:e=>{
            e.preventDefault()
            if(term===query.trim()&&!page.cursor)results.retry()
            search(query.trim());setPage({})
          }},h('label',null,t('Destination name or address','Имя или адрес целевой функции'),
            h('input',tag('destination',{type:'search',value:query,onChange:e=>ask(e.target.value),maxLength:200}))),
          h('button',tag('find-destination',{type:'submit',disabled:!query.trim()}),t('Find destination','Найти цель')),
          destination&&button(t('Clear destination','Убрать цель'),clear,tag('clear-destination'))),
          term&&h('div',{className:'dpa-matches'},
            h('div',{className:'dpa-head'},h('h3',null,term),button(t('Close matches','Закрыть список'),()=>search(''))),
            results.loading&&busy(),h(Failure,{error:results.error,retry:results.retry}),
            results.data&&!results.data.items.length&&h('p',null,t('No match. Try another name or address.','Совпадений нет. Уточните имя или адрес.')),
            ...results.data?.items.map(row=>h(Reference,{key:row.module+row.rva,row,
              action:'destination-match',visit:choose}))||[],
            results.data&&(page.cursor||results.data.next)&&h(Pager,{prefix:'trace-',page:results.data,start:page,trail:page.trail,go:setPage})),
          loading&&busy(),h(Failure,{error,retry}),
          data&&h(RouteResult,{data,selected,destination,visit,path,retry})))
  }

  const differenceNames={
    types:['Recovered types','Восстановленные типы'],roles:['Input roles','Роли входных данных'],
    conversions:['Conversions','Преобразования'],branches:['Branches','Ветвления'],
    returns:['Return values','Возвращаемые значения'],fields:['Memory accesses','Обращения к полям'],
    stores:['Writes','Запись'],calls:['Call arguments','Аргументы вызовов'],
    effects:['Memory operations and calls','Операции с памятью и вызовы'],
    'branch-results':['Immediate branch outcomes','Локальные результаты ветвления']
  }
  const evidenceRU={
    'binding-role':comparisonMessages[bindingRole],
    symbol:'Сохранившийся символ совпадает.',
    'parameter-roles':'Один из аргументов используется сходным образом.',
    'field-pattern':'Совпадают смещение, ширина, шаг и направление доступа.',
    conversion:'Совпадают ширина и трактовка преобразования или вычисления.',
    'caller-context':'В окружении обеих функций есть независимо сопоставленный сосед.',
    'unsigned-scale':'Беззнаковое деление на степень двойки и логический сдвиг дают одинаковое локальное частное.',
    'observed-agreement':'Все результаты совпали на проверенных входах.',
    'observed-difference':'На одном из проверенных входов получены разные результаты.',
    'finite-scope':'Согласие относится только к записанным операциям и проверенным случаям.',
    'correlated-engine':'Дополнительная сборка разобрана тем же методом. Её выводы зависимы.',
    'unresolved-pair':'Свидетельств недостаточно для однозначного соответствия.',
    'ambiguous-pair':'Возможны другие соответствия, встраивание, разбиение или объединение функций.',
    'missing-body':'Нет одного из тел или его таблицы операндов.',
    partial:'Часть зависимостей обрезана или не определена.',
    indirect:'Вызов или обращение к памяти оставляет часть потока данных неизвестной.',
    'same-image':'Повторные измерения одной сборки не доказывают межверсионное изменение.',
    'support-identity':'Не подтверждено, что дополнительная сборка получена из другого образа.',
    'branch-unresolved':'Не удалось установить результат для обеих ветвей.',
    'replay-rejected':'Формат или идентификаторы парных наблюдений не совпали.',
    'expression-limit':'Удалось охватить только часть зависимостей выражения.',
    'limited-examples':'Показано несколько первых различий.'
  }
  const reasons=(text=[],keys=[])=>text.map((item,i)=>
    t(item,Object.hasOwn(evidenceRU,keys[i])?evidenceRU[keys[i]]:comparisonText(item))).join(' ')
  const difference=k=>Object.hasOwn(differenceNames,k)?t(...differenceNames[k]):label(k)

  function ComparisonError({retry}){
    return h('div',tag('comparison-error',{role:'alert',className:'dpa-actions'}),
      h('span',{className:'dpa-warn'},t('Could not verify the selected builds. The comparison is hidden.',
        'Не удалось сверить выбранные сборки. Результат сравнения скрыт.')),
      button(t('Retry','Повторить проверку'),retry))
  }

  function PairListings({path,other,before,after,revision}){
    const left=useRead(queryURL(path+'/function',{...targetOf(before),refine:false}),{revision})
    const right=useRead(queryURL(projectURL(other)+'/function',{...targetOf(after),refine:false}),{revision})
    const [mode,change]=useState('code')
    const valid=sameTarget(left.data?.function,before)&&sameTarget(right.data?.function,after)
    function pane(result,title){
      const body=result.data?.body
      const text=mode==='code'?body?.pseudocode:(body?.instructions||[]).slice(0,160)
        .map(i=>[i.address,i.bytes,i.text].filter(Boolean).join('  ')).join('\n')
      return h('section',null,h('h4',null,title),text?h('pre',{className:'dpa-pair-listing'},text.slice(0,24000)):
        h('p',null,t('Listing unavailable.','Листинг недоступен.')),
        (text?.length>24000||mode==='asm'&&body?.instructions?.length>160)&&
          h('small',null,t('Showing a limited excerpt.','Показана часть листинга.')))
    }
    return h('section',{className:'dpa-pair'},
      h('div',{className:'dpa-head'},h('h4',null,t('Side-by-side listings','Листинги рядом')),
        ...[['code',t('Pseudocode','Псевдокод')],['asm',t('Instructions','Инструкции')]].map(([key,title])=>
          button(title,()=>change(key),{key,'aria-pressed':mode===key}))),
      (left.loading||right.loading)&&busy(),h(Failure,{error:left.error,retry:left.retry}),
      h(Failure,{error:right.error,retry:right.retry}),
      !left.loading&&!right.loading&&!left.error&&!right.error&&!valid&&
        h('p',{className:'dpa-warn'},t('The selected pair could not be verified.','Не удалось сверить выбранную пару.')),
      valid&&h('div',{className:'dpa-pair-columns'},pane(left,t('Current build','Текущая сборка')),
        pane(right,t('Other build','Вторая сборка'))))
  }

  function MatchDetail({path,before,after,other,support,visit,openOther,revision,refresh,inNote=false}){
    const [listings,showListings]=useState(false)
    const {data,error,loading,retry}=useRead(queryURL(path+'/compare',{other,support,...targetOf(before)}),{revision})
    if(loading)return busy()
    if(error)return h(Failure,{error,retry})
    if(!comparisonProjects(data,{path,other,support}))return h(ComparisonError,{retry})
    if(inNote&&!matchingPair(data,before,after))return h('p',{className:'dpa-warn',role:'status'},
      t('The same function could not be verified in the source build.',
        'В исходной сборке не удалось подтвердить ту же функцию.'))
    if(!matchingPair(data,before,after))return h('div',{role:'alert',className:'dpa-actions'},
      h('span',{className:'dpa-warn'},t('The match changed. Refresh the list before inspecting this pair.',
        'Соответствие изменилось. Обновите список перед проверкой этой пары.')),
      button(t('Refresh','Обновить'),refresh))
    let links,roles
    try{
      links=bindingEvidence(data,{path,other,before,after})
      roles=roleEvidence(data,{path,other,before,after,support})
    }
    catch{
      return h('div',tag('dependency-error',{role:'alert',className:'dpa-actions'}),
        h('span',{className:'dpa-warn'},t('The reported call path does not match this pair. Its links are hidden.',
          'Не удалось сверить путь вызовов с этой парой. Ссылки скрыты.')),
        button(t('Retry','Повторить проверку'),retry))
    }
    const current=t('Current build','Текущая сборка')
    const peer=inNote?t('Note source','Источник заметки'):t('Other build','Вторая сборка')
    function matchedRoles(){
      const titles={thunk:t('Import thunk','Переходник импорта'),export:t('Export','Экспорт')}
      const modules=new Set(roles.bindings.flatMap(pair=>[pair.thunk.module,pair.export.module]))
      let count=12
      while(count<64&&new Set([...modules].map(mid=>mid.slice(0,count))).size<modules.size)count+=4
      function address(pair,role,side){
        const {project}=pair,point=pair[role],text='ID '+point.module.slice(0,count)+' · RVA '+point.rva
        const caption=titles[role]+(roles.role===role?' · '+t('Selected','Выбрано'):'')
        return button(h(Fragment,null,h('small',null,caption),h('span',null,text)),
          ()=>project===path.slice(6)?visit(point):openOther(project,point),
          tag('role-'+role,{className:'dpa-ref','data-project':project,'data-module':point.module,
            'data-rva':point.rva,title:point.module+' · RVA '+point.rva,
            'aria-label':[side,caption,text].join(' · ')}))
      }
      return h('details',tag('role-match',{'data-role':roles.role}),
        h('summary',null,t('Matched role','Сопоставленная роль'),' · ',titles[roles.role],' · ',before.name),
        h('p',null,t('Static import links distinguish the two functions. Runtime behavior remains unknown.',
          'Статические связи импорта позволяют различить две функции. Поведение при выполнении неизвестно.')),
        ...roles.bindings.map(pair=>{
          const side=pair.project===other?peer:pair.project===support?t('Additional build','Дополнительная сборка'):current
          return h('div',{key:pair.project,className:'dpa-edge','data-edge':pair.edge},
            h('small',null,side,' · ',t('Link','Связь'),' #',number(pair.edge)),
            h('ol',{className:'dpa-chain'},
              h('li',null,address(pair,'thunk',side)),
              h('li',null,h('span',{'aria-hidden':true},'→'),address(pair,'export',side))))
        }))
    }
    function destination(change,left){
      const target=targetOf(left?change.before:change.after)
      const side=left?current:peer
      const {module,rva}=target
      // Two modules can have the same name and the same RVA. Show enough
      // of both module IDs to distinguish them, even for a shared prefix.
      let count=12
      const a=change.before.module,b=change.after.module
      if(a!==b)while(count<64&&a.slice(0,count)===b.slice(0,count))count+=4
      const text='ID '+module.slice(0,count)+' · RVA '+rva
      return button(h(Fragment,null,h('small',null,side),h('span',null,text)),
        ()=>left?visit(target):openOther(other,target),
        tag(left?'dependency-before':'dependency-after',{className:'dpa-ref','data-module':module,'data-rva':rva,
          'data-project':left?path.slice(6):other,title:module+' · RVA '+rva,
          'aria-label':[side,t('Open destination','Открыть цель'),text].join(' · ')}))
    }
    function site(edge,i){
      const source=targetOf(edge.source)
      const kind=i===2?t('Import thunk','Переходник импорта'):linkKind(edge.kind)
      const image=source.module===before.module&&before.module_name?before.module_name:'ID '+source.module.slice(0,12)
      const text='RVA '+edge.site
      return h('li',{key:edge.id},i>0&&h('span',{'aria-hidden':true},'→'),
        button(h(Fragment,null,h('span',null,text),h('small',null,kind,' · ',image)),
          ()=>visit(source,edge.site),tag('dependency-site',{className:'dpa-ref',
            'data-module':source.module,'data-rva':source.rva,'data-site':edge.site,'data-project':path.slice(6),
            title:source.module+' · RVA '+source.rva,'aria-label':[current,kind,image,text].join(' · ')})))
    }
    function providers(){
      const limits={
        'dependency-time':['Time limit reached.','Истекло время проверки.'],
        'dependency-bound':['The function or call limit was reached.','Достигнут лимит функций или вызовов.'],
        'example-bound':['Only the first four differences are shown.','Показаны первые четыре различия.'],
        'uncertain-thunk':['An import thunk could not be verified.','Не удалось подтвердить переходник импорта.'],
        'shared-entry-unavailable':['No verified common entry.','Не удалось подтвердить общую точку входа.'],
        'multiple-targets':['A site has multiple targets.','У одного места вызова несколько целей.'],
        'unresolved-link':['Some calls have no verified destination.','У части вызовов цель не подтверждена.']
      }
      const {examined,nodes,different,changes,limit_keys:keys}=links
      return h(Fragment,null,
        h('header',tag('dependency-summary',{className:'dpa-fact','data-status':links.status,'data-local':links.local_status,
          'data-examined':examined,'data-different':different,'data-scope':links.scope}),
          h('div',{className:'dpa-head'},
            h('strong',null,t('Direct bindings','Прямые связи'),' · ',status(inNote?data.status:links.local_status)),
            h('small',null,t('Functions','Функции'),' ',number(nodes),' · ',t('Sites examined','Рассмотрено переходов'),
              ' ',number(examined),' · ',t('Different targets','Различий целей'),' ',number(different))),
          links.status==='same'&&h('p',null,examined?
            t('The checked calls lead to the same locations.','У проверенных вызовов совпадают адреса и модули.'):
            t('No calls recorded at this entry.','В этой функции вызовы не зафиксированы.')),
          !!keys.length&&h('p',{className:'dpa-warn'},
            links.status==='unknown'&&h('strong',null,t('Call paths','Пути вызовов'),' · ',status('unknown'),' '),
            keys.map(code=>
            Object.hasOwn(limits,code)?t(...limits[code]):code).join(' '))),
        ...changes.map((change,index)=>h('section',tag('dependency-change',{className:'dpa-edge',key:change.call.id}),
          h('h4',null,t('Call path in the current build','Путь вызовов в текущей сборке'),
            changes.length>1&&' · '+number(index+1)),
          h('ol',{className:'dpa-chain'},...[...change.path,change.call].map(site)),
          h('p',null,change.before.module===change.after.module?
            t('Different addresses in one module','Разные адреса в одном модуле'):
            t('Different provider modules','Разные модули поставщика')),
          h('div',null,destination(change,true),destination(change,false)))))
    }
    if(inNote)return h('section',tag('note-dependencies',{className:'dpa-match-detail',
        'data-origin':other,'data-current':path.slice(6),'data-status':links?.status||'unknown'}),
      h('div',{'aria-live':'polite'},links?.status==='review'?
        h('strong',{className:'dpa-warn'},t('The call destination changed. Check whether this note still applies.',
          'Цель вызова изменилась. Сверьте вывод в заметке с новой сборкой.')):
        h('strong',null,t('Call destinations since the original note','Цели вызовов со времени исходной заметки'))),
      links?providers():h('p',{className:'dpa-warn'},t('The static destinations could not be compared.',
        'Не удалось сравнить статические цели вызовов.')),
      h('small',null,t('This check follows up to two calls and an import stub. Actual behavior remains unverified.',
        'Проверка охватывает до двух вызовов и переходник импорта. Фактическое поведение требует отдельной проверки.')))
    function cell(side,item){
      const left=side==='before'
      const target=left?before:data.after
      const source=left?t('Current','Текущая'):t('Other','Вторая')
      return h('div',null,
        h('small',null,source,' · ',number(item[side+'_count'])),
        ...item[side].map((sample,i)=>h('div',{key:i},
          h('code',null,sample.value),sample.count>1&&h('small',null,' × ',number(sample.count)),
          sample.address&&target&&button(sample.address,()=>left?
            visit(target,null,sample.address):openOther(other,target,sample.address),
            tag('difference-'+side,{className:'dpa-link','data-module':target.module,'data-rva':target.rva,
              'data-address':sample.address,'aria-label':[source,difference(item.kind),target.name,sample.address].join(' · ')})))))
    }
    return h('div',{className:'dpa-match-detail','data-status':data.status,'data-support':data.support?.status,
      'data-replay':data.replay?.status},
      h('div',{className:'dpa-head'},
        h('strong',null,links?t('Static call paths','Статические пути вызовов'):
          t('Recorded differences','Наблюдаемые различия')),status(data.status)),
      data.replay?.status==='absent'&&h('small',null,t(
        'This comparison uses recorded operations. No outputs from paired runs were supplied.',
        'Сверяются записанные операции. Результаты парных запусков не предоставлены.')),
      !!data.evidence?.length&&h('p',null,reasons(data.evidence,data.evidence_keys)),
      !!data.conflicts?.length&&h('p',{className:'dpa-warn'},reasons(data.conflicts)),
      data.explanation&&h('details',null,
        h('summary',null,t('Explain changes','Объяснить изменения')),
        h('p',null,t('Instruction bytes','Байты инструкций'),' · ',label(data.explanation.bytes.status)),
        data.explanation.bytes.first&&h('p',null,t('First recorded difference at offset ','Первое записанное различие по смещению '),
          h('code',null,data.explanation.bytes.first.offset,' · ',
            data.explanation.bytes.first.before||'—',' → ',data.explanation.bytes.first.after||'—')),
        h('p',null,t('Structure','Структура'),' · ',
          data.explanation.structure.status==='different'?t('Differences recorded','Есть записанные различия'):
            data.explanation.structure.status==='unknown'?label('unknown'):t('No reported difference in the checked operations',
              'В проверенных операциях различий не отмечено')),
        h('p',null,t('Runtime behavior','Поведение при выполнении'),' · ',
          data.explanation.behavior.status==='paired'?t('Paired observations','Парные наблюдения'):
            t('No paired runs in this comparison','Парных запусков в этом сравнении нет')),
        h('p',{className:'dpa-dim'},t('Byte changes can result from relocation or compiler optimization. The cause and runtime equivalence remain unverified.',
          'Байты могут измениться из-за перемещения или оптимизации компилятора. Причина и эквивалентность поведения не подтверждены.'))),
      before&&after&&button(listings?t('Hide listings','Скрыть листинги'):t('Compare listings','Сравнить листинги'),
        ()=>showListings(!listings),{'aria-expanded':listings}),
      listings&&before&&after&&h(PairListings,{path,other,before,after,revision}),
      roles&&matchedRoles(),
      links&&providers(),
      data.differences?.length?data.differences.map(item=>h('section',{key:item.kind,'data-difference':item.kind},
        h('h4',null,difference(item.kind)),h('div',null,cell('before',item),cell('after',item)))):
        !links&&h('p',{className:'dpa-dim'},t('No examples of differences are available.','Примеров различий нет.')),
      data.support&&h('div',null,
        h('strong',null,t('Additional build','Дополнительная сборка'),' · ',status(data.support.status)),
        ...Object.entries(data.support.agrees_with||{}).map(([key,side])=>h('p',{key},
          difference(key),' · ',side==='before'?t('Agrees with current','Согласуется с текущей'):
            side==='after'?t('Agrees with other','Согласуется со второй'):label('unknown')))),
      !!data.limits?.length&&h('p',{className:'dpa-dim'},reasons(data.limits,data.limit_keys)),
      links&&!data.limits?.length&&h('p',{className:'dpa-dim'},t(
        'Only recorded calls and an explicit import thunk were checked. Runtime effects are unknown.',
        'Проверены только записанные вызовы и явно отмеченный переходник импорта. Последствия при выполнении неизвестны.')),
      support&&!data.support&&h('p',{className:'dpa-dim'},t('No additional build evidence for this pair.',
        'Для этой пары нет данных из дополнительной сборки.')),
      data.suggestion&&h('p',null,t('Next check','Следующая проверка'),' · ',
        t(data.suggestion,comparisonText(data.suggestion))))
  }

  function InventoryChanges({path,other,visit,openOther,revision}){
    const [side,select]=useState('before'),[trail,pages]=useState([])
    const cursor=trail.at(-1)
    const {data,loading,error,retry}=useRead(queryURL(path+'/compare-inventory',{other,side,cursor,limit:60}),{revision})
    const valid=data?.projects?.current===path.slice(6)&&data?.projects?.other===other&&data?.side===side
    return h('section',{className:'dpa-inventory'},
      h('div',{className:'dpa-head'},h('h3',null,t('Unmatched function names','Имена без соответствия')),
        ...[['before',t('Current only','Только в текущей')],['after',t('Other only','Только во второй')]].map(([key,title])=>
          button(title,()=>{select(key);pages([])},{key,'aria-pressed':side===key}))),
      h('p',{className:'dpa-dim'},t('Candidates use names, namespace, format and architecture. Renames, inlining and incomplete indexes can produce the same result.',
        'Кандидаты сопоставляются по имени, пространству имён, формату и архитектуре. Переименование, встраивание и неполный индекс могут дать тот же результат.')),
      loading&&busy(),h(Failure,{error,retry}),
      valid&&!data.catalogs_ready&&h('p',{className:'dpa-warn'},t('At least one catalog is incomplete. Results are provisional.',
        'Хотя бы один каталог неполон. Результаты предварительные.')),
      valid&&!data.items.length&&h('p',null,t('No unmatched names on this page.','На этой странице имён без соответствия нет.')),
      valid&&data.items.map(row=>h(Reference,{key:row.module+row.rva,row,
        action:'inventory-'+side,visit:side==='before'?visit:r=>openOther(other,r)})),
      valid&&h('div',{className:'dpa-head'},
        button(t('Previous','Назад'),()=>pages(trail.slice(0,-1)),{disabled:!trail.length}),
        button(t('Next','Далее'),()=>pages([...trail,data.next]),{disabled:!data.next})))
  }

  function Compare({view,path,go,visit,otherProjects,openOther,revision}){
    const {comparison:other,comparisonPage:page={},support='',match}=view
    const [outputs,showOutputs]=useState(false),[inventory,showInventory]=useState(false)
    const {data,loading,error,retry}=useRead(other&&queryURL(path+'/compare',{other,cursor:page.cursor,limit:30}),{revision})
    const valid=other&&data&&comparisonPage(data,{path,other})
    return h('section',{className:'dpa-compare'},
      h('h2',null,t('Compare two builds','Сравнение двух сборок')),
      WidthPanel&&button(outputs?t('Hide output comparison','Скрыть сравнение результатов'):
        t('Compare outputs · CSV, JSON or sample','Сравнить результаты · CSV, JSON или пример'),
        ()=>showOutputs(!outputs),{'data-width':'open','aria-expanded':outputs,style:{justifySelf:'start'}}),
      other&&button(inventory?t('Hide name comparison','Скрыть сравнение имён'):
        t('Compare function inventories','Сравнить списки функций'),()=>showInventory(!inventory),
        {'aria-expanded':inventory,style:{justifySelf:'start'}}),
      h('p',{className:'dpa-dim'},t('The current project is on the left. Open the matching evidence to check call paths before carrying a finding over to another build.',
        'Текущий проект слева. Откройте основания сопоставления, чтобы сверить пути вызовов перед переносом вывода на другую сборку.')),
      otherProjects.length?h('label',null,t('Other build','Вторая сборка'),
        h('select',tag('other',{value:other,onChange:e=>go({comparison:e.target.value,comparisonPage:{},support:'',match:null})}),
          option('',t('Choose another build','Выберите вторую сборку')),
          ...otherProjects.map(p=>option(p.id,nameOf(p))))):
        h('p',null,t('Use New build to add another version.','Добавьте ещё одну версию кнопкой «Новая сборка».')),
      other&&otherProjects.length>1&&h('label',null,
        t('Additional build for detailed checks','Дополнительная сборка для детальной сверки'),
        h('select',tag('support',{value:support,onChange:e=>go({support:e.target.value})}),
          option('',t('Compare only these two','Только эти две')),
          ...otherProjects.filter(p=>p.id!==other).map(p=>option(p.id,nameOf(p))))),
      loading&&busy(),h(Failure,{error,retry}),
      other&&data&&!valid&&h(ComparisonError,{retry}),
      WidthPanel&&outputs&&h(WidthPanel,{key:path+':'+other,api,
        projects:valid?[path,projectURL(other)]:null,visit:valid?[visit,row=>openOther(other,row)]:null}),
      other&&inventory&&h(InventoryChanges,{key:path+':'+other,path,other,visit,openOther,revision}),
      valid&&h(Fragment,null,
        h('div',{className:'dpa-head'},h('h3',null,t('Function matches','Соответствия функций')),
          button(t('Refresh','Обновить'),retry)),
        data.provider_check&&h('p',tag('provider-check',{className:'dpa-dim','data-checked':data.provider_check.checked,
          'data-flagged':data.provider_check.flagged,'data-limit':data.provider_check.limit||''}),
          t('Entries checked for a change of provider','Проверено функций на смену поставщика'),' ',
          number(data.provider_check.checked),'. ',t('Review','Перепроверить'),' ',number(data.provider_check.flagged),'. ',
          data.provider_check.limit&&t('The check stopped early. Open individual pairs to verify the remaining calls.',
            'Проверка ограничена. Откройте отдельные пары, чтобы сверить оставшиеся вызовы.')),
        !data.items.length&&h('p',null,t('No matches in the available indexes.','В доступных индексах совпадений нет.')),
        ...data.items.map((item,i)=>{
          const {before,after,status:state,evidence,evidence_keys,conflicts,alternatives,truncated,limits,limit_keys}=item
          try{roleEvidence(item,{path,other,before,after})}
          catch{
            return h('article',{key:i,className:'dpa-match dpa-warn',role:'alert'},
              t('Could not verify the import and export roles. Refresh the matches.',
                'Не удалось сверить роли импорта и экспорта. Обновите список соответствий.'))
          }
          return h('article',{key:before?before.module+before.rva:i,className:'dpa-match','data-match-status':state},
            !sameTarget(match,before)&&status(state),
            h('div',null,before&&h(Reference,{row:before,visit,action:'before'}),
              after?h(Reference,{row:after,visit:row=>openOther(other,row),action:'after'}):
                h('span',{className:'dpa-warn'},t('No unique match','Нет однозначного соответствия'))),
            !sameTarget(match,before)&&h(Fragment,null,
              item.provider_hint&&h('p',tag('provider-change',{className:'dpa-warn',
                'data-site':item.provider_hint.site,'data-thunk':item.provider_hint.rva}),
                h('strong',null,t('Call destination changed','Цель вызова изменилась')),' · RVA ',
                item.provider_hint.site,' → ',t('import thunk','переходник импорта'),' ',item.provider_hint.rva,
                '. ',t('Open the evidence to inspect both targets.','Откройте основания, чтобы сверить обе цели.')),
              !!evidence?.length&&h('p',null,reasons(evidence,evidence_keys)),
              !item.provider_hint&&!!conflicts?.length&&h('p',{className:'dpa-warn'},reasons(conflicts)),
              after&&sameTarget(before,after)&&['stable','review'].includes(state)?
                h('small',tag('dependency-scope'),limits?.length?reasons(limits,limit_keys):
                  t('Only this function and its direct import bindings were checked.',
                    'Проверены только эта функция и её прямые связи с импортом.')):
                !!limits?.length&&state!=='review'&&h('small',null,reasons(limits,limit_keys))),
            !!alternatives?.length&&h('details',null,h('summary',null,t('Alternatives','Варианты')),
              truncated&&h('p',{className:'dpa-warn'},t('Only the first alternatives are shown.','Показана часть вариантов.')),
              ...alternatives.map((row,j)=>h(Reference,{row,key:j,visit:item=>openOther(other,item)}))),
            before&&button(sameTarget(match,before)?t('Hide evidence','Скрыть основания'):
              t('Inspect evidence','Сверить основания'),()=>go({match:sameTarget(match,before)?null:targetOf(before)},'replace'),
              tag('match-detail',{className:'dpa-link','aria-expanded':sameTarget(match,before),
                'aria-label':[sameTarget(match,before)?t('Hide evidence','Скрыть основания'):
                  t('Inspect evidence','Сверить основания'),before.name,before.module_name,before.rva].join(' · ')})),
            before&&sameTarget(match,before)&&h(MatchDetail,{path,before,after,other,support,visit,openOther,revision,refresh:retry}))
        }),
        h(Pager,{prefix:'compare-',page:data,start:page,trail:page.trail,go:comparisonPage=>go({comparisonPage,match:null})})))
  }

  function Performance({path}){
    const {data,loading,error,retry}=useRead(path+'/performance',{poll:()=>2500})
    const current=data?.current
    const percent=n=>Number.isFinite(n)?number(n)+' %':'—'
    const bytes=n=>Number.isFinite(n)?size(n):'—'
    const fields=[
      ['cpu_percent',t('Python CPU','ЦП Python'),percent],
      ['peak_memory_bytes',t('Peak Python memory','Пик памяти Python'),bytes],
      ['disk_free_bytes',t('Free disk space','Свободное место'),bytes],
      ['index_bytes',t('Shared SQLite index','Общий индекс SQLite'),bytes],
      ['logical_module_bytes',t('Logical module size','Логический размер модулей'),bytes],
      ['reused_modules',t('Reused modules','Повторно использованные модули'),number],
      ['reuse_percent',t('Module reuse rate','Доля повторно использованных модулей'),percent],
      ['processed_bodies',t('Processed bodies','Обработанные тела'),number],
      ['recorded_jobs',t('Recorded jobs','Записанные задания'),number],
      ['recorded_job_ms',t('Recorded job time','Время записанных заданий'),n=>number(n)+t(' ms',' мс')]
    ]
    const history=data?.history||[]
    return h('section',{className:'dpa-performance'},
      h('h2',null,t('Performance dashboard','Производительность')),
      h('p',{className:'dpa-dim'},t(
        'Samples cover the Studio Python process. The engine and browser are excluded. CPU can exceed 100% on multiple cores. The index is shared across projects.',
        'Замеры относятся к процессу Python Studio. Движок и браузер не учтены. Загрузка ЦП может превышать 100 % на нескольких ядрах. Индекс общий для проектов.')),
      loading&&busy(),h(Failure,{error,retry}),
      current&&h('dl',{className:'dpa-counts'},...fields.map(([key,title,format])=>
        h('div',{key},h('dt',null,title),h('dd',null,format(current[key]))))),
      !!history.length&&h('details',null,h('summary',null,t('Recent samples','Последние замеры'),' · ',number(history.length)),
        h('p',{className:'dpa-dim'},t('Up to 120 samples are retained while the service runs.',
          'До 120 замеров сохраняются до остановки службы.')),
        h('div',{className:'dpa-performance-table'},h('table',null,
          h('thead',null,h('tr',null,h('th',{scope:'col'},t('Seconds elapsed','Прошло секунд')),
            ...fields.slice(0,2).map(([key,title])=>h('th',{key,scope:'col'},title)))),
          h('tbody',null,...history.map((row,i)=>h('tr',{key:i},
            h('th',{scope:'row'},number(Math.round(row.time-history[0].time))),
            h('td',null,percent(row.cpu_percent)),h('td',null,bytes(row.peak_memory_bytes)))))))))
  }

  function LocalRevision({summary,open,close}){
    const choices=revisionChoices(summary)
    const [memory,budget]=useState(()=>choices.includes(summary.memory)?summary.memory:choices[0])
    const [pending,check]=useState(false),[error,fail]=useState(null)
    const request=useRef(),heading=useRef()
    useEffect(()=>{
      heading.current?.focus()
      return ()=>request.current?.abort()
    },[])
    const submit=async event=>{
      event.preventDefault()
      if(request.current||!choices.includes(memory))return
      const controller=new AbortController()
      request.current=controller
      check(true);fail(null)
      try{
        const reply=await rebuildStored(api,summary,memory,controller.signal)
        if(!controller.signal.aborted)open(reply.id)
      }catch(err){
        if(!controller.signal.aborted)fail(err)
      }finally{
        if(request.current===controller){
          request.current=null
          if(!controller.signal.aborted)check(false)
        }
      }
    }
    const cancel=()=>{
      request.current?.abort()
      request.current=null
      check(false)
    }
    return h('section',tag('revision',{className:'dpa-overview dpa-revision'}),
      h('h2',{ref:heading,tabIndex:-1},t('Recheck stored modules','Повторная проверка модулей')),
      h('p',null,nameOf(summary),' · ',number(summary.modules),' ',t('modules','модулей')),
      h('p',null,t('Studio checks each saved native image against its SHA-256 and opens a separate revision. Other files stay in the inventory. No original folder is needed.',
        'Studio сверит SHA-256 каждой сохранённой программы и библиотеки и откроет отдельную ревизию. Остальные файлы останутся в описи. Исходная папка не нужна.')),
      h('p',null,t('The current results and notes stay here. A new revision starts paused. If you have already created it, Studio opens it where you left off.',
        'Текущие результаты и заметки останутся здесь. Новая ревизия откроется на паузе. Если вы уже создавали её, Studio вернёт вас к сохранённому состоянию.')),
      h('div',null,h('small',null,t('Current profile','Текущий профиль')),h('code',null,summary.profile)),
      !choices.length?h('p',{className:'dpa-warn',role:'status'},
        t('Complete the import and pause the project first.','Сначала завершите импорт и приостановите анализ.')):
        h('form',{onSubmit:submit,className:'dpa-form'},
          h('label',null,t('New profile and JVM heap limit','Новый профиль и лимит памяти JVM'),
            h('select',tag('revision-memory',{value:memory,disabled:pending,onChange:e=>budget(e.target.value)}),
              ...choices.map(k=>option(k,memoryLabel(k)+' · '+number(k==='compact'?900:1800)+t(' MiB',' МиБ'))))),
          h('code',null,summary.profiles[memory]),
          memory==='standard'&&h('p',{className:'dpa-warn'},t('The larger heap can increase memory pressure. Total memory use also includes Studio and native readers.',
            'Увеличение лимита может повысить нагрузку на память. Дополнительную память используют Studio и нативные компоненты.')),
          h('div',{className:'dpa-actions'},
            h('button',tag('rebuild',{type:'submit',className:'primary',disabled:pending}),
              t('Verify and open','Сверить и открыть')),
            pending&&button(t('Stop check','Остановить проверку'),cancel,tag('revision-cancel'))),
          pending&&h('p',{role:'status'},t('Reading saved images in blocks…','Проверяем сохранённые файлы по частям…')),
          h(Failure,{error})),
      h('div',null,button(t('Back to project','Вернуться к проекту'),close,tag('revision-back',{className:'dpa-link'}))))
  }

  function Toolbar({summary,projects,open,add,back,refresh,place,profile}){
    const [action,run]=useState(''),[error,fail]=useState()
    const path=projectURL(summary.id)
    async function command(name){
      if(action)return
      run(name);fail(null)
      try{
        if(name==='report'){
          const json=await api(path+'/report',{},true)
          if(!json)throw Object.assign(Error(),{deepProblem:'receipt'})
          await download('Deep-'+summary.id.slice(0,8)+'.json',json)
        }else{
          await post(api,path+'/'+name)
          refresh()
        }
      }catch(error){fail(error)}
      finally{run('')}
    }
    const control=(name,caption,attrs)=>button(caption,()=>command(name),tag(name,{disabled:!!action,...attrs}))
    return h('header',{className:'dpa-bar','data-status':summary.status,'data-phase':summary.phase,
      'data-project':summary.id},
      h('div',{className:'dpa-actions'},
        h('h1',null,t('Deep Analysis','Глубокий анализ')),
        back&&button(back.note?t('Back to note','К заметке'):t('Back to comparison','К сравнению'),
          back.open,tag('return-to-comparison')),
        h('select',tag('project',{'aria-label':t('Deep Analysis project','Проект глубокого анализа'),value:summary.id,
          onChange:e=>open(e.target.value)}),
          !projects.some(p=>p.id===summary.id)&&option(summary.id,nameOf(summary)),
          ...projects.map(p=>option(p.id,nameOf(p)))),
        h('div',{className:'dpa-run',role:'status'},status(summary.status),
          summary.phase&&summary.phase!==summary.status&&h('span',null,label(summary.phase))),
        active(summary.status)&&control('pause',t('Pause','Пауза')),
        !running(summary.status)&&summary.ready&&summary.resumable&&control('resume',t('Continue','Продолжить'),{className:'primary'}),
        running(summary.status)&&control('cancel',t('Stop','Остановить')),
        button(t('New build','Новая сборка'),add,tag('new')),
        control('report',t('Export report','Сохранить отчёт'),{
          title:t('Local JSON report without the binaries, code or private notes.',
            'Локальный отчёт JSON без бинарных файлов, кода и личных заметок.')})),
      h('div',{className:'dpa-summary','data-known':summary.known,'data-successful':summary.successful,
        'data-modules':summary.modules,'data-remaining':summary.remaining,'data-indexed':summary.indexed,
        'data-partial':summary.partial,'data-errors':summary.errors,'data-skipped':summary.skipped},
        !summary.indexed&&summary.early?.starts>0&&h('span',tag('early-summary'),
          t('Catalog','Каталог'),' · ',number(summary.early.catalogs),' / ',number(summary.modules),
          ' · ',number(summary.early.starts),t(' starts',' адресов')),
        h('span',null,t('Loaded in engine','В движке'),' ',number(summary.loaded),' / ',number(summary.modules)),
        h('span',null,bodyCount(summary)),
        !summary.known&&summary.early?.direct>0?
          h('span',null,t('Direct calls in catalog','Прямые вызовы в каталоге'),' ',number(summary.early.direct)):
          h('span',null,label('links'),' ',number(summary.links),' · ',label('unresolved'),' ',number(summary.unresolved)),
        h('span',null,label('partial'),' ',number(summary.partial),' · ',t('Errors','Ошибки'),' ',number(summary.errors)),
        h(SavedPlace,{place}),
        button(t('Refresh','Обновить'),refresh,tag('refresh',{className:'dpa-link'}))),
      summary.compatible===false&&h('div',tag('old-profile',{className:'dpa-actions dpa-warn',role:'status'}),
        t('Saved with another analysis profile. Previous results are available here.',
          'Проект сохранён с другим профилем анализа. Здесь доступны прежние результаты.'),
        revisionChoices(summary).length>0&&button(t('Recheck stored modules','Сверить сохранённые модули'),
          profile,tag('show-revision',{className:'dpa-link'}))),
      summary.reason&&h('p',{className:'dpa-warn',title:summary.reason},previewText(summary.reason)),
      !summary.ready&&summary.status==='cancelled'&&h('p',{className:'dpa-warn'},
        t('The input was incomplete. Choose the files again in a new build.',
          'Импорт прерван. Выберите файлы заново в новой сборке.')),
      h(Failure,{error}))
  }

  function savePosition(id,where){
    const promise=select(id,where)
    unsaved.add(promise)
    promise.then(()=>unsaved.delete(promise),error=>{
      unsaved.delete(promise)
      notify(t('Could not save the location. ','Не удалось сохранить позицию. ')+problem(error))
    })
    return promise
  }

  function Viewer({summary,projects,open,add,back,refresh,revision}){
    const {id}=summary,path=projectURL(id)
    const [history,show]=useState(()=>historyCache.get(id)||timeline(openingView(summary)))
    const [refine,toggle]=useState(true)
    const notes=useNoteChanges()
    const [narrow,focusing]=useState(history.current.panel!=='overview')
    const [collapsed,collapse]=useState(false)
    const list=useRef(),main=useRef(),opening=useRef(),snapshot=useRef(),focusAfter=useRef(false)
    const indexRequest=useRef()
    const view=history.current,{selected,panel}=view
    const changed=revision+':'+notes+':'+summary.phase+':'+(active(summary.status)?'working':summary.status)
    const detail=useRead(selected&&panel==='function'&&queryURL(path+'/function',{...selected,refine:refine?'':false}),{
      revision:changed,
      first(){
        if(!sameTarget(opening.current?.where,selected)||!refine)return null
        const {promise}=opening.current
        opening.current=null
        return promise
      },
      poll:data=>data.function?.status==='pending'&&active(summary.status)?1300:null
    })
    const otherProjects=useMemo(()=>projects.filter(p=>p.id!==id),[projects,id])
    function revealIndex(entry=null,first=false){
      focusAfter.current=false
      indexRequest.current={entry,first,owner:document.activeElement}
      collapse(false)
      focusing(false)
    }
    function focusIndexPane(){
      indexRequest.current=null
      focusAfter.current=false
      focusing(false)
    }
    function go(change,mode='push',capture){
      const {fromIndex,indexPage,...saved}=capture||{}
      const current=capture?{...history,current:{...history.current,...saved}}:history
      const position=list.current?.clientHeight?list.current.scrollTop:undefined
      const {history:next,restore}=workspaceMove(current,{mode,change,position,snapshot:snapshot.current?.cursor,
        indexStamp:snapshot.current?.stamp,origin:fromIndex})
      indexRequest.current=null
      const to=next.current
      if(!sameTarget(to.selected,selected)||(!to.selected&&to.module!==view.module)){
        const where=to.selected||(to.module?{module:to.module,rva:null}:null)
        if(where)opening.current={where,promise:savePosition(id,where)}
      }
      historyCache.set(id,next)
      show(next)
      if(mode==='back'||mode==='forward'||to.panel!==panel||!sameTarget(to.selected,selected)){
        focusing(to.panel!=='overview')
        if(main.current)main.current.scrollTop=0
      }
      if(restore||indexPage)revealIndex(restore||indexPage?.focus,!!indexPage&&!indexPage.focus)
    }
    function visit(row,site=null,absolute=null,capture){
      const target=targetOf(row)
      if(!target)return notify(t(...problems.identity))
      const owner=document.activeElement
      focusAfter.current=owner?.matches(':focus-visible')||matchMedia('(max-width:1040px)').matches?
        {target,owner}:null
      go({selected:target,panel:'function',inspector:'links',address:site,absolute,destination:null},'push',capture)
      focusing(true)
      if(matchMedia('(max-width:1040px)').matches)collapse(true)
    }
    function scope(module,name){
      go({table:'functions',module,moduleName:name,selected:null,panel:'overview',
        cursor:'',start:1,trail:[],group:'',position:0,status:'',query:''})
      focusing(false);collapse(false)
    }
    const findCalls=(query,scope=null,capture)=>{
      go({panel:'questions',question:{lookup:callLookup(query,scope)}},'push',capture)
      focusing(true)
    }
    const catalog=(item,rva=null,site=null,capture)=>{
      go({panel:'catalog',catalog:{id:item.id,name:item.name,architecture:item.architecture,sha256:item.sha256},
        catalogKind:'starts',catalogPage:rva?{rva}:{},catalogPreview:rva,catalogUnwind:!!site||!!item.frame,catalogRange:null,
        catalogSite:site,catalogProposal:null,catalogSource:item.labelSource||item.savedPlace||null},
        'push',capture)
      focusing(true)
    }
    const place=usePlace({summary,view,catalog,refresh})
    const classes=({id,name,sha256,architecture,format})=>{
      go({panel:'classes',classes:{id,name,sha256,architecture,format},classPosition:{}})
      focusing(true)
    }
    const declarations=(scope=null,q='',capture)=>{
      go({panel:'declarations',declarations:declarationView(scope,q)},'push',capture)
      focusing(true)
    }
    const tabs=[
      ['overview',t('Coverage','Охват')],['function',t('Function','Функция')],
      ['questions',t('Questions','Вопросы')],['route',t('Trace','Маршрут')],['compare',t('Compare','Сравнение')],
      ['performance',t('Performance','Производительность')]
    ]
    if(panel==='revision')tabs.push(['revision',t('Profile','Профиль')])
    const profile=()=>{if(panel!=='revision')go({panel:'revision'});focusing(true)}
    if(view.catalog)tabs.push(['catalog',t('Catalog','Каталог')])
    if(view.classes)tabs.push(['classes',t('C++ classes','Классы C++')])
    if(view.declarations)tabs.push(['declarations',t('Declarations','Объявления')])
    const ready=detail.data&&sameTarget(detail.data.function,selected)
    useLayoutEffect(()=>{
      if(focusAfter.current&&ready&&panel==='function'){
        const {target,owner}=focusAfter.current
        if(sameTarget(target,selected)&&(document.activeElement===owner||document.activeElement===document.body)){
          main.current?.querySelector('.dpa-function h2')?.focus({preventScroll:true})
        }
        focusAfter.current=false
      }
    },[ready,panel,selected])
    return h(Fragment,null,
      h(Toolbar,{summary,projects,add,back,refresh,open,place,profile}),
      h(FailedNotes,{path,editing:panel==='function'&&view.inspector==='notes'&&selected,
        open:(id,row)=>open(id,row,undefined,null,'notes'),visit:row=>{
        go({selected:targetOf(row),panel:'function',inspector:'notes',address:null,destination:null})
        focusing(true)
      }}),
      h('div',{className:'dpa-work','data-focus':narrow?'detail':'index','data-collapsed':collapsed},
        h(Explorer,{path,summary,view,go,visit,scope,list,catalog,classes,snapshot,findCalls,indexRequest,focusIndexPane,version:revision+':'+notes,
          untouched:!history.back.length&&!history.forward.length}),
        h('div',{className:'dpa-content'},
          h('div',{className:'dpa-viewbar'},
            button(collapsed?t('Show index','Показать индекс'):t('Hide index','Скрыть индекс'),
              ()=>{if(collapsed)revealIndex();else{collapse(true);focusing(true)}},
              tag('toggle-index',{className:'dpa-wide-switch','aria-controls':'dpa-index','aria-expanded':!collapsed})),
            button(narrow?t('Browse index','Открыть индекс'):t('Show detail','Открыть сведения'),
              ()=>narrow?revealIndex():focusing(true),
              tag('switch-pane',{className:'dpa-collapse','aria-controls':narrow?'dpa-index':'dpa-detail'})),
            button('←',()=>go({},'back'),tag('back',{disabled:!history.back.length,'aria-label':t('Back','Назад')})),
            button('→',()=>go({},'forward'),tag('forward',{disabled:!history.forward.length,'aria-label':t('Forward','Вперёд')})),
            ...tabs.map(([key,name])=>button(name,()=>{if(panel!==key)go({panel:key});focusing(true)},
              tag(key==='revision'?'tab-revision':'show-'+key,
                {key,'aria-pressed':key===panel,disabled:key==='function'&&!selected})))),
          h('div',{className:'dpa-reader',id:'dpa-detail',ref:main,tabIndex:0,'data-panel':panel,
            onFocusCapture:()=>{indexRequest.current=null;focusing(true)}},
            panel==='revision'&&h(LocalRevision,{summary,open,close:()=>go({},'back')}),
            panel==='overview'&&h(Overview,{data:summary,scope,findCalls,declarations,profile,explore:()=>{
              go({panel:'questions',question:null})
              focusing(true)
            }}),
            panel==='questions'&&h(Questions,{view,path,go,visit,catalog,modules:summary.modules,working:active(summary.status),
              callRevision:JSON.stringify(summary.early),progress:questionProgress(summary),
              revision:changed+':'+summary.revision}),
            panel==='catalog'&&h(Catalog,{key:view.catalog.id,path,view,go,visit,scope,findCalls,declarations,
              projectStatus:summary.compatible===false?'incompatible':summary.status,place,
              revision:changed,working:active(summary.status)}),
            panel==='classes'&&h(Classes,{key:view.classes.id,path,view,go,visit,catalog}),
            panel==='declarations'&&h(Declarations,{key:path,path,view:view.declarations,go,visit,
              revision:changed,working:active(summary.status)}),
            panel==='route'&&h(Trace,{view,path,go,visit,revision:changed}),
            panel==='performance'&&h(Performance,{path}),
            panel==='compare'&&h(Compare,{view,path,go,visit,otherProjects,
              openOther:(other,row,absolute)=>open(other,row,id,absolute),revision:changed}),
            panel==='function'&&h(Fragment,null,
              detail.loading&&busy(),h(Failure,{error:detail.error,retry:detail.retry}),
              detail.data&&!ready&&h(Failure,{error:{deepProblem:'identity'},retry:detail.retry}),
              ready&&h(FunctionView,{key:selected.module+selected.rva,path,detail:detail.data,graphRevision:summary.revision,
                reviewNote:other=>h(MatchDetail,{key:[path,other,detail.data.note.revision].join(':'),
                  path,before:detail.data.function,after:detail.data.function,other,visit,inNote:true,
                  openOther:(project,row,absolute)=>open(project,row,id,absolute,'links',true),
                  revision:changed,refresh:detail.retry}),
                refine,toggle,view,go,visit,declarations,refresh:detail.retry}))))))
  }

  function Project({id,projects,open,add,back}){
    const [revision,update]=useState(0)
    const {data,error,loading,retry}=useRead(projectURL(id),{
      revision,poll:row=>running(row.status)?1400:null
    })
    const refresh=()=>update(n=>n+1)
    if(loading)return busy()
    if(data?.id!==id)return h('div',{className:'dpa-pick'},
      h(Failure,{error:error||{deepProblem:'identity'},retry}),button(t('Open another build','Открыть другую сборку'),add))
    return h(Fragment,null,h(Failure,{error,retry}),
      h(Viewer,{summary:data,projects,open,add,back,refresh,revision}))
  }

  return function Deep(){
    const library=useRead('/deep')
    const [destination,set]=useState({})
    const [creating,create]=useState(false)
    const task=useSyncExternalStore(upload.subscribe,upload.get,upload.get)
    const projects=library.data?.projects||[]
    const id=destination.id||library.data?.active
    function open(id,row,from,absolute=null,inspector='links',fromNote=false){
      const where=targetOf(row)
      if(where){
        const trail=historyCache.get(id)||timeline(firstView())
        historyCache.set(id,workspaceMove(trail,{change:{selected:where,panel:'function',inspector,address:null,absolute,destination:null}}).history)
      }
      savePosition(id,where)
      if(!projects.some(p=>p.id===id))library.retry()
      upload.clear()
      create(false)
      set({id,from,fromNote})
    }
    const startNew=()=>create(true)
    const stopNew=()=>{upload.clear();create(false)}
    const imported=id=>open(id)
    const root=creating||!id||task.running||task.error||task.done
    return h('div',{className:'dpa',...tag('workspace')},
      h(Failure,{error:library.error,retry:library.retry}),
      library.loading&&!id?busy():root?
        h(Picker,{projects,task,open,onClose:id?stopNew:null,onDone:imported,base:id}):
        h(Project,{key:id,id,projects,open,add:startNew,
          back:destination.from?{open:()=>open(destination.from),note:destination.fromNote}:null}))
  }
}
