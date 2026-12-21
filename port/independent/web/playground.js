// SPDX-License-Identifier: MIT
// Six fixed, local programming exercises. The Python snippets are illustrations.
// No interpreter, imported file, assistant or general expression parser is used.
const field=(id,title,min,max)=>({id,title,min,max})
const steps=(...rows)=>rows.map(([line,formula,why])=>({line,formula,why}))
const two=n=>String(n).padStart(2,'0')
const messages=locale=>(en,ru)=>locale==='en'?en:ru

function catalog(locale) {
  const msg=messages(locale)
  const qty=field('count',msg('Tickets','Билеты'),1,9)
  const price=field('price',msg('Price','Цена'),1,999)
  const groups=[0,1,2,3].map(i=>field('groups['+i+']',msg('Entrance ','Вход ')+(i+1),0,9))

  return [
    {
      id:'receipt', name:msg('Arithmetic','Арифметика'), title:msg('Ticket total','Стоимость заказа'),
      intro:msg('A museum charges a single fee for the whole order. Every ticket has the same price.','Касса музея берёт один сбор за весь заказ. Каждый билет стоит одинаково.'),
      question:msg('How much will the cashier charge?','Какую сумму напечатает касса?'),
      fields:[qty,price,field('fee',msg('Fee','Сбор'),0,99)],
      cases:[[3,120,20],[4,75,0],[2,145,15]],
      build([count,price,fee]) {
        const subtotal=count*price, total=subtotal+fee
        return {
          code:['subtotal = count * price','total = subtotal + fee','print(total)'],
          answer:String(total), label:msg('Total','К оплате'),
          hint:msg('The * sign means multiply. Multiply the ticket count by the price of one ticket, then add the fee.','Звёздочка * означает умножение. Умножьте число билетов на цену одного и прибавьте сбор.'),
          trace:steps(
            [1,count+' × '+price+' = '+subtotal,msg('The * sign means multiply. The subtotal holds the price before the fee.','Звёздочка * означает умножение. В subtotal хранится сумма до сбора.')],
            [2,subtotal+' + '+fee+' = '+total,msg('The cashier adds the fee just once, even for several tickets.','К сумме прибавляется один сбор, даже если билетов несколько.')],
            [3,'print(total) → '+total,msg('print shows the value stored in total.','print выводит значение total на экран.')]),
          mistake:n=>n===subtotal?msg('The tickets are covered. Did you add the fee?','Билеты посчитаны. Проверьте, добавлен ли сбор.'):
            n===count*(price+fee)?msg('Add one fee to the whole order.','Сбор добавляется один раз ко всему заказу.'):
            n===price+fee?msg('That amount covers just one ticket.','В этой сумме учтён только один билет.'):msg('Check the multiplication on line 1 and the addition on line 2.','Проверьте умножение в первой строке и сложение во второй.'),
          summary:count+' × '+price+' + '+fee+' = '+total+msg('. The total includes one fee.','. Сбор добавлен один раз.'),
        }
      },
    },
    {
      id:'branch', name:msg('Conditions','Условия'), title:msg('Group discount','Групповая скидка'),
      intro:msg('A group that reaches the minimum gets 20 off each ticket. Smaller groups pay full price.','Если группа достигла порога, каждый билет дешевле на 20. В остальных случаях действует полная цена.'),
      question:msg('How much will one ticket cost?','Сколько будет стоить один билет?'),
      fields:[qty,field('minimum',msg('Minimum','Порог'),2,9),field('price',msg('Price','Цена'),20,999)],
      cases:[[4,4,120],[3,4,90],[6,5,150]],
      build([count,minimum,price]) {
        const yes=count>=minimum, cost=yes?price-20:price
        const rule=yes?msg('This group earns the discount.','Группа получает скидку.'):msg('The group is too small for a discount.','Билетов меньше порога. Скидки нет.')
        return {
          code:['if count >= minimum:','    cost = price - 20','else:','    cost = price','print(cost)'],
          answer:String(cost), label:msg('Unit price','Цена билета'),
          hint:msg('The >= sign means greater than or equal to. A group right at the minimum already qualifies.','Знак >= означает «больше или равно». При точном совпадении с порогом скидка уже действует.'),
          trace:steps(
            [1,count+' ≥ '+minimum+' → '+(yes?'True':'False'),count===minimum?msg('These numbers are equal. The >= comparison includes equality.','Числа равны. Условие >= включает равенство.'):rule],
            [yes?2:4,yes?price+' − 20 = '+cost:'cost = '+price,yes?msg('The if branch reduces the ticket price.','Ветка if уменьшает цену билета.'):msg('The else branch keeps the full price.','Ветка else оставляет полную цену.')],
            [5,'print(cost) → '+cost,msg('Only one of the two branches runs.','Выполняется только одна из двух веток.')]),
          // The else label points to the condition. It adds no calculation.
          branchLabel:{line:3, active:!yes, why:msg('The condition is false. The else branch keeps the full price on line 4.',
            'Условие ложно. Ветка else сохраняет полную цену на строке 4.')},
          skipped:[yes?4:2],
          mistake:n=>n===cost*count?msg('Find the price of one ticket. You already have the cost of the whole group.','Нужна цена одного билета. Умножать её на размер группы не нужно.'):
            count===minimum?msg('Compare >= with >. A group right at the minimum gets the discount.','Сравните знак >= со строгим >. Группа на границе уже получает скидку.'):
            msg('Compare the ticket count with the minimum, then choose one branch.','Сравните количество билетов с порогом. Выберите одну ветку.'),
          summary:rule+msg(' One ticket costs ',' Цена одного билета равна ')+cost+'.',
        }
      },
    },
    {
      id:'types', name:msg('Data types','Типы данных'), title:msg('Numbers and text','Число или надпись'),
      intro:msg('The register receives two values. The + sign adds numbers and joins strings of text.','Касса получает два значения. Знак + складывает числа и соединяет две строки в одну.'),
      question:msg('What will value contain, and what type will it have?','Что окажется в value и какого типа будет результат?'),
      fields:[field('a',msg('First','Первое'),1,99),field('b',msg('Second','Второе'),0,99)],
      cases:[[2,5],[12,3],[4,8]],
      build([a,b],exercise) {
        const sum=a+b, joined=String(a)+b
        const code=[
          ['value = a + b'],
          ['first = int(a)','second = int(b)','value = first + second'],
          ['total = a + b','value = str(total)'],
        ][exercise]
        const options=[
          {id:'number-sum',value:String(sum),kind:msg('number','число')},
          {id:'text-join',value:'"'+joined+'"',kind:msg('string','строка')},
          {id:'number-join',value:joined,kind:msg('number','число')},
          {id:'text-sum',value:'"'+sum+'"',kind:msg('string','строка')},
        ]
        const target=options[[1,0,3][exercise]]
        const notes=[
          msg('Strings join from left to right. Quotes mark a text value.','Строки соединяются слева направо. Кавычки в ответах обозначают текст.'),
          msg('int turns a string of digits into a whole number. Now + adds the numbers.','Вызов int превращает запись из цифр в целое число. Теперь + складывает числа.'),
          msg('The program adds the numbers first. Then str turns the sum into text.','Сначала складываются числа, а str превращает сумму в текст.'),
        ]
        return {
          code, kind:'choice', options, answer:target.id, display:target.value+' · '+target.kind,
          values:exercise===2?[a,b]:['"'+a+'"','"'+b+'"'], label:'value',
          hint:[msg('The quotes around each input mark strings. Look at the types just before the + operation.','Кавычки у входов обозначают строки. До операции + тип никто не менял.'),
            msg('Track the types of first and second after calling int.','Следите за типами first и second после вызова int.'),
            msg('What does str do to the sum?','Проверьте, что делает str с уже вычисленной суммой.')][exercise],
          trace:[
            steps([1,'"'+a+'" + "'+b+'" → "'+joined+'"',notes[0]]),
            steps([1,'int("'+a+'") → '+a,msg('first becomes a whole number.','first становится целым числом.')],
              [2,'int("'+b+'") → '+b,msg('second becomes a whole number too.','second тоже становится целым числом.')],
              [3,a+' + '+b+' = '+sum,notes[1]]),
            steps([1,a+' + '+b+' = '+sum,msg('The program starts by adding the numbers.','Сначала программа выполняет сложение.')],
              [2,'str('+sum+') → "'+sum+'"',notes[2]]),
          ][exercise],
          mistake:id=>id.split('-')[1]===target.id.split('-')[1]?
            msg('The digits are right. Check the type. A string has quotes.','Цифры верные. Проверьте тип результата. Строка показана в кавычках.'):
            msg('Check both input types at the moment the program applies +.','Проверьте тип обоих операндов в момент, когда программа применяет +.'),
          summary:notes[exercise],
        }
      },
    },
    {
      id:'calls', name:msg('Functions','Функции'), title:msg('Two ticket groups','Две группы билетов'),
      intro:msg('The program calls one function twice. Adults pay full price and children always pay 40.','Одну функцию вызывают дважды. Взрослые платят полную цену, а детский билет всегда стоит 40.'),
      question:msg('How much do all the adult and child tickets cost?','Какова общая стоимость взрослых и детских билетов?'),
      fields:[field('adults',msg('Adults','Взрослые'),1,9),field('kids',msg('Children','Дети'),0,9),field('price',msg('Price','Цена'),50,999)],
      cases:[[2,1,120],[1,3,90],[4,0,75]],
      build([adults,kids,price]) {
        const first=adults*price, second=kids*40, total=first+second
        return {
          code:['def cost(n, p):','    return n * p','a = cost(adults, price)','b = cost(kids, 40)','print(a + b)'],
          answer:String(total), label:msg('Both groups','Обе группы'),
          hint:msg('On each call, n holds the number of tickets and p the price per ticket for that group.','При каждом вызове n получает количество билетов, а p — цену одного билета в этой группе.'),
          trace:steps(
            [1,'cost(n, p)',msg('def defines the rule. The call supplies the values of n and p.','def задаёт правило. Значения n и p появятся при вызове.')],
            [3,'cost('+adults+', '+price+')',msg('The first call passes the adult count and the full price.','Первый вызов передаёт число взрослых и полную цену.')],
            [2,adults+' × '+price+' → a = '+first,msg('return sends the product back to line 3.','return передаёт произведение обратно в строку 3.')],
            [4,'cost('+kids+', 40)',msg('The second call has its own n and p. The value of a stays the same.','Во втором вызове свои n и p. Значение a сохраняется.')],
            [2,kids+' × 40 → b = '+second,msg('The program stores the second result in b.','Результат второго вызова записывается в b.')],
            [5,first+' + '+second+' = '+total,msg('print shows the sum of both results.','print выводит сумму двух результатов.')]),
          mistake:n=>n===first?msg('You have the first result. Add the result of the second call.','Первый вызов посчитан. Добавьте результат второго вызова.'):
            n===(adults+kids)*price?msg('Children have their own price. Check the second argument of cost on line 4.','У детских билетов своя цена. Проверьте второй аргумент cost в строке 4.'):
            msg('Calculate a and b separately. Add those two numbers at the end.','Посчитайте отдельно a и b. В конце сложите эти два числа.'),
          summary:msg('Adult tickets cost ','Взрослые билеты стоят ')+first+msg(' and child tickets cost ',', детские — ')+second+msg('. Together they cost ','. Вместе ')+total+'.',
        }
      },
    },
    {
      id:'loop', name:msg('Loops','Циклы'), title:msg('Visitor counter','Счётчик посетителей'),
      intro:msg('The museum collects a count from each of four doors every minute. A loop adds each reading to a running total.','За минуту музей получил четыре показания с разных входов. Цикл прибавляет каждое число к общему счётчику.'),
      question:msg('How many people came through all four doors?','Сколько человек вошло через все входы?'),
      fields:groups, cases:[[2,1,3,0],[0,0,2,0],[4,0,1,4]],
      build(values) {
        let total=0
        const trace=steps([1,'visitors = 0',msg('The counter starts at zero before the loop.','До начала цикла счётчик равен нулю.')])
        values.forEach((value,i)=>{
          trace.push({line:2,formula:'group = '+value,why:msg('Read the count for door ','Берём показание входа ')+(i+1)+msg(' from the groups list.',' из списка groups.'),index:i})
          const before=total
          total+=value
          trace.push({line:3,formula:before+' + '+value+' = '+total,index:i,
            why:value?msg('Increase the running total by ','К уже накопленному числу прибавляется ещё ')+value+'.':msg('Adding zero leaves the count unchanged.','Прибавление нуля оставляет счётчик прежним.')})
        })
        trace.push({line:4,formula:'print(visitors) → '+total,why:msg('The loop has finished with all four readings counted.','Все четыре показания учтены. Цикл завершён.')})
        return {
          code:['visitors = 0','for group in groups:','    visitors += group','print(visitors)'],
          answer:String(total), label:msg('Visitors','Посетители'), trace,
          hint:msg('The line visitors += group means visitors = visitors + group. Write down the total after each door.','Запись visitors += group означает visitors = visitors + group. Запишите счётчик после каждого входа.'),
          mistake:n=>n===values.length?msg('That is the number of doors. Add the counts from those doors.','Это число входов. Нужна сумма их показаний.'):
            n===values[3]?msg('You counted the last door. Include the first three.','Последний вход учтён. Не забудьте предыдущие три.'):msg('Add each reading once, including any repeated values.','Сложите каждое показание ровно один раз, включая повторяющиеся.'),
          summary:values.join(' + ')+' = '+total+msg('. The loop runs four times.','. Число повторений цикла равно четырём.'),
        }
      },
    },
    {
      id:'format', name:msg('Formatting','Формат текста'), title:msg('Print a ticket','Надпись на билете'),
      intro:msg('The ticket shows the room, seat and start time. A single space separates the seat from the time.','На билете печатают зал, место и время сеанса. Между местом и временем нужен один пробел.'),
      question:msg('What will the program print? Enter the line without quotes.','Что напечатает программа? Введите строку без кавычек.'),
      fields:[field('hall',msg('Room','Зал'),1,99),field('seat',msg('Seat','Место'),1,99),field('hour',msg('Hour','Час'),0,23),field('minute',msg('Minute','Минуты'),0,59)],
      cases:[[2,7,9,5],[12,34,16,45],[7,1,0,0]],
      build([hall,seat,hour,minute]) {
        const mark=hall+'-'+two(seat), time=two(hour)+':'+two(minute)
        const answer=mark+' '+time
        return {
          code:['mark = f"{hall}-{seat:02d}"','time = f"{hour:02d}:{minute:02d}"','print(mark, time)'],
          kind:'text', answer, label:msg('Ticket text','Надпись'),
          hint:msg('In a formatted string, :02d pads a whole number to two digits with a leading zero. The room has no padding.','Внутри f-строки запись :02d дополняет целое число нулями слева до двух цифр. Для зала такого правила нет.'),
          trace:steps(
            [1,'mark → '+mark,msg('Use the room number as given. Use two digits for the seat.','Зал записывается как есть. Место занимает две цифры.')],
            [2,'time → '+time,msg('Both hours and minutes use two digits, separated by a colon.','Час и минуты занимают по две цифры, между ними стоит двоеточие.')],
            [3,'print → '+answer,msg('print separates its arguments with a single space.','print разделяет свои аргументы одним пробелом.')]),
          mistake:text=>text.trim()!==text || text.includes('  ')?msg('Use one space in the middle. Check for extra spaces at either end.','Нужен один пробел в середине строки. Проверьте пробелы по краям.'):
            !text.startsWith(mark+' ')?msg('Check the room and seat. A hyphen goes between them and the seat takes two digits.','Проверьте зал и место. Между ними стоит дефис, а место занимает две цифры.'):
            msg('Check the time. Use two digits each for the hour and minute.','Проверьте время. Нужны две цифры часа, двоеточие и две цифры минут.'),
          summary:msg('The ticket reads “','На билете получится «')+answer+msg('”. The seat and time keep their leading zeros.','». У места и времени сохраняются начальные нули.'),
        }
      },
    },
  ]

}

// The public helpers retain their original Russian default. Course identifiers,
// inputs and progress records are independent of the presentation language.
export const lessons=catalog('ru')
const english=catalog('en')
export const lessonCatalog=locale=>locale==='en'?english:lessons

const totalTasks=lessons.length*3
const integer=(v,min,max)=>Number.isSafeInteger(v) && v>=min && v<=max
const taskIndex=(lesson,exercise)=>lessons.findIndex(item=>item.id===lesson)*3+exercise
const taskAt=index=>({lesson:lessons[Math.floor(index/3)].id,exercise:index%3,inputs:[]})

export function buildExercise(id,exercise,inputs=[],locale='ru') {
  const msg=messages(locale)
  const lesson=lessonCatalog(locale).find(item=>item.id===id)
  if (!lesson || !integer(exercise,0,2) || !Array.isArray(inputs)) throw Error(msg('Unknown exercise.','Неизвестное задание.'))
  const values=inputs.length?inputs:lesson.cases[exercise]
  if (values.length!==lesson.fields.length || !lesson.fields.every((f,i)=>integer(values[i],f.min,f.max))) {
    throw Error(msg('Check the allowed range for each input.','Проверьте диапазон входных чисел.'))
  }
  const data=lesson.build(values,exercise)
  return {...lesson,locale,kind:'number',display:data.answer,values,...data,index:taskIndex(id,exercise),exercise}
}

export function gradeExercise(task,raw) {
  const msg=messages(task.locale)
  const invalid=message=>({state:'invalid',message})
  if (typeof raw!=='string' || raw.length>32) return invalid(msg('Enter a short answer.','Введите короткий ответ.'))
  let value=raw
  if (task.kind==='choice') {
    if (!task.options.some(option=>option.id===value)) return invalid(msg('Select the value and its type.','Выберите значение и тип результата.'))
  } else if (task.kind==='text') {
    if (!value.trim()) return invalid(msg('Enter the text printed on the ticket.','Введите надпись на билете.'))
    if (!/^[0-9 :\-]+$/.test(value)) return invalid(msg('Use digits, a hyphen, a space and a colon.','Используйте цифры, дефис, пробел и двоеточие.'))
  } else {
    if (!/^[0-9]{1,6}$/.test(value.trim())) return invalid(msg('Enter one whole number from 0 to 999999.','Введите одно целое число от 0 до 999999.'))
    value=String(Number(value.trim()))
  }
  if (value===task.answer) return {state:'correct',message:task.summary}
  return {state:'wrong',message:task.mistake(task.kind==='number'?Number(value):value)}
}

const format='rmx.playground/1'
export function emptyProgress() {
  return {format,lesson:'receipt',exercise:0,completed:[],attempts:Array(totalTasks).fill(0),inputs:[]}
}

export function normalizeProgress(value,locale='ru') {
  const msg=messages(locale)
  if (!value || typeof value!=='object' || Array.isArray(value) || value.format!==format ||
      Object.keys(value).length!==6 || !Array.isArray(value.completed) || value.completed.length>totalTasks ||
      !Array.isArray(value.attempts) || value.attempts.length!==totalTasks || !Array.isArray(value.inputs) ||
      !Array.from(value.completed).every(v=>integer(v,0,totalTasks-1)) ||
      new Set(value.completed).size!==value.completed.length ||
      !Array.from(value.attempts).every(v=>integer(v,0,9999))) {
    throw Error(msg('This project uses an unknown progress format.','В проекте сохранён неизвестный формат прогресса.'))
  }
  buildExercise(value.lesson,value.exercise,value.inputs,locale)
  return {format,lesson:value.lesson,exercise:value.exercise,completed:[...value.completed].sort((a,b)=>a-b),
    attempts:[...value.attempts],inputs:[...value.inputs]}
}

export function recordAnswer(progress,answer,locale='ru') {
  const msg=messages(locale)
  const state=normalizeProgress(progress,locale)
  if (state.inputs.length) throw Error(msg('Custom numbers are for practice only.','В режиме «Свои числа» нет зачётных заданий.'))
  const task=buildExercise(state.lesson,state.exercise,[],locale)
  const feedback=gradeExercise(task,answer)
  if (feedback.state!=='invalid') state.attempts[task.index]=Math.min(9999,state.attempts[task.index]+1)
  if (feedback.state==='correct' && !state.completed.includes(task.index)) state.completed.push(task.index)
  return {progress:normalizeProgress(state),feedback}
}

export function nextTask(progress) {
  const start=taskIndex(progress.lesson,progress.exercise)
  for (let n=1;n<=totalTasks;n++) {
    const index=(start+n)%totalTasks
    if (!progress.completed.includes(index)) return taskAt(index)
  }
  return null
}

export function mergeProgress(project,local) {
  const earlier=normalizeProgress(project), merged=normalizeProgress(local)
  merged.completed=[...new Set([...earlier.completed,...merged.completed])].sort((a,b)=>a-b)
  merged.attempts=merged.attempts.map((n,i)=>Math.max(n,earlier.attempts[i]))
  return merged
}

// Export only course counters/selection as a valid portable project with
// no files, annotations, pipeline, editor drafts, assistant chat or layout.
export function lessonDocument(progress,locale='ru') {
  const msg=messages(locale)
  return JSON.stringify({format:'rmx-portable-project-v2',name:msg('Museum Playground','Музей. Playground'),binaries:[],pipeline:null,
    layout:{rmxPlaygroundV1:{revision:1,progress:normalizeProgress(progress,locale)}}},null,2)
}

export function readLessonDocument(text,locale='ru') {
  const msg=messages(locale)
  if(typeof text!=='string'||text.length>65536||new TextEncoder().encode(text).length>65536)
    throw Error(msg('Choose a lesson JSON file up to 64 KiB.','Для переноса уроков нужен небольшой JSON до 64 КиБ.'))
  let doc
  try {doc=JSON.parse(text.replace(/^\ufeff/,''))} catch {throw Error(msg('Could not read this lesson JSON file.','Не удалось прочитать JSON уроков.'))}
  if(doc?.format!=='rmx-portable-project-v2'||!Array.isArray(doc.binaries)||doc.binaries.length||doc.pipeline!=null)
    throw Error(msg('Choose a lesson file with no programs. Open full projects from Projects.','Выберите JSON уроков без программ. Полный проект можно открыть в «Проектах».'))
  const data=doc.layout?.rmxPlaygroundV1
  if(!data||!integer(data.revision,1,Number.MAX_SAFE_INTEGER))throw Error(msg('This file contains no saved exercises.','В документе нет сохранённых заданий.'))
  return normalizeProgress(data.progress,locale)
}

export function pendingPractice(api) {
  const library=stores.get(api)
  const result={projects:0,temporary:false}
  if(library)for(const [id,session] of library) {
    if(!session.pending())continue
    if(id)result.projects++
    else result.temporary=true
  }
  return result
}

// A portable export must not race the short debounce in the active course.
// Subscribe to the entire save queue, including edits made during a write.
export async function settlePractice(api,projectId,locale='ru') {
  const msg=messages(locale)
  const session=stores.get(api)?.get(projectId)
  if(!projectId||!session?.pending())return
  await new Promise((resolve,reject)=>{
    const fail=()=>{stop();reject(Error(msg('The lessons have unsaved progress. Check the save status in Playground.','Прогресс уроков ещё не записан. Откройте практику и проверьте сохранение.')))}
    const check=()=>{
      if(!session.pending()){stop();resolve()}
      else if(retryStates.includes(session.state.status))fail()
    }
    const off=session.subscribe(check)
    const timer=setTimeout(fail,10000)
    const stop=()=>{clearTimeout(timer);off()}
    void session.flush()
    check()
  })
}

// A project has one writer per app window. Destroying the view flushes pending
// changes; reopening during a write attaches to the same queue and revision.
const stores=new WeakMap()
const memory={}
const retryStates=['read-error','save-error','conflict']
function readSnapshot(data,locale='ru') {
  const msg=messages(locale)
  if (!integer(data?.revision,0,Number.MAX_SAFE_INTEGER)) throw Error(msg('Unknown revision.','Неизвестная версия.'))
  const progress=data.progress===null && data.revision===0?emptyProgress():normalizeProgress(data.progress)
  return {revision:data.revision,progress}
}

export function openSession({projectId,api,language='ru'}={}) {
  const msg=messages(language)
  const owner=typeof api==='function'?api:memory
  const path=owner!==memory && projectId?'/projects/'+encodeURIComponent(projectId)+'/playground':null
  const key=projectId || null
  if (!stores.has(owner)) stores.set(owner,new Map())
  const projects=stores.get(owner)
  if (projects.has(key)) return projects.get(key)
  const watchers=new Set()
  const state={progress:path?null:emptyProgress(),status:path?'loading':'local',revision:0}
  let dirty=false, sending=false, reading=false, timer
  function event(kind='status',origin=null) {
    for (const fn of watchers) fn(kind,origin)
  }
  function release() {
    if (path && !dirty && !reading && !sending && !watchers.size && projects.get(key)===session) projects.delete(key)
  }
  async function read(merge=false) {
    if (reading || sending || !path) return
    reading=true
    state.status=merge?'merging':'loading'
    event()
    try {
      const remote=readSnapshot(await api(path,{method:'GET',cache:'no-store'}))
      state.progress=merge?mergeProgress(remote.progress,state.progress):remote.progress
      state.revision=remote.revision
      state.status=merge?'pending':'saved'
      dirty=merge
      event('loaded')
    } catch {
      state.status=merge?'conflict':'read-error'
      event()
    } finally {
      reading=false
      if (state.status==='pending') void flush()
      release()
    }
  }
  async function flush() {
    clearTimeout(timer)
    if (!path || !dirty || reading || sending || retryStates.includes(state.status)) return
    sending=true
    state.status='saving'
    event()
    try {
      while (dirty) {
        dirty=false
        const sent=state.progress
        const body=JSON.stringify({revision:state.revision,progress:sent})
        const saved=readSnapshot(await api(path,{method:'PUT',body,keepalive:true}))
        if (saved.revision!==state.revision+1 || JSON.stringify(saved.progress)!==JSON.stringify(sent)) {
          throw Error(msg('The service could not confirm the progress revision.','Служба не подтвердила версию прогресса.'))
        }
        state.revision=saved.revision
      }
      state.status='saved'
    } catch (error) {
      dirty=true
      state.status=error?.status===409?'conflict':'save-error'
    } finally {
      sending=false
      event()
      release()
    }
  }
  function update(progress,origin=null) {
    if (!state.progress) return
    state.progress=normalizeProgress(progress)
    if (path) {
      dirty=true
      if (!sending && !reading && !retryStates.includes(state.status)) {
        clearTimeout(timer)
        state.status='pending'
        timer=setTimeout(flush,220)
      }
    }
    event('progress',origin)
  }
  function retry() {
    if (state.status==='read-error') return read()
    if (state.status==='conflict') return read(true)
    if (state.status==='save-error') state.status='pending'
    return flush()
  }
  function subscribe(callback) {
    watchers.add(callback)
    return ()=>{
      watchers.delete(callback)
      if (!watchers.size) {
        void flush()
        release()
      }
    }
  }
  let exported=''
  function markExported(progress) {
    if(!path)exported=JSON.stringify(normalizeProgress(progress))
  }
  function pending() {
    if(path)return dirty||sending
    const p=state.progress
    return !!(p.inputs.length||p.completed.length||p.attempts.some(Boolean))&&JSON.stringify(p)!==exported
  }
  const session={state,subscribe,update,flush,retry,pending,markExported}
  projects.set(key,session)
  if (path) void read()
  return session
}

const marks={
  play:'M3 6V4h5m8 0h5v5m0 6v5h-5M8 20H3v-5m0-5V6m6 2 7 4-7 4z',
  receipt:'M6 3h12v18l-3-2-3 2-3-2-3 2V3zm3 5h6m-6 4h4',
  branch:'M5 5v8c0 4 3 5 6 5h9m-4-4 4 4-4 4M5 12c0-4 3-6 6-6h9m-4-4 4 4-4 4',
  types:'M3 17l5-11 5 11M5 13h6m5-7h5m-2.5 0v11M16 17h5',
  calls:'M3 6h8v5H3zM13 14h8v5h-8zM7 11v6h3m7-3V8h-3',
  loop:'M21 11a9 9 0 0 0-16-4L3 9m0-5v5h5m-5 4a9 9 0 0 0 16 4l2-2m0 5v-5h-5',
  format:'M3 5h18v5a2 2 0 1 0 0 4v5H3v-5a2 2 0 1 0 0-4V5zm12 1v2m0 3v2m0 3v2',
  museum:'M2 8l10-6 10 6H2zm3 3v7m5-7v7m4-7v7m5-7v7M3 21h18',
  next:'m9 6 6 6-6 6',previous:'m15 6-6 6 6 6',arrow:'M4 12h16m-6-6 6 6-6 6',
  check:'m5 12 4 4L19 6', undo:'M3 9h10a7 7 0 0 1 7 7v2M8 4 3 9l5 5',
  code:'m7 7-5 5 5 5m10 0 5-5-5-5m-3-3-4 16',
  tune:'M3 7h4m4 0h10M3 17h11m4 0h3M7 5h4v4H7zM14 15h4v4h-4z',
  save:'M4 3h13l4 4v14H4zM8 3v6h8V3M8 21v-8h9v8',
  warning:'m12 3 10 17H2L12 3zm0 6v4m0 3v.5',
  hint:'M9 18h6m-5 3h4M9 15c0-3-3-3-3-7a6 6 0 0 1 12 0c0 4-3 4-3 7',
  enter:'M20 5v10H4m5-5-5 5 5 5',
}
function icon(id) {
  const make=tag=>document.createElementNS('http://www.w3.org/2000/svg',tag)
  const svg=make('svg'),path=make('path')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  path.setAttribute('d',marks[id])
  svg.append(path)
  return svg
}
function el(tag,cls,...items) {
  const element=document.createElement(tag)
  if (cls) element.className='pg-'+cls
  element.append(...items)
  return element
}
function tag(element,action) {
  element.dataset.pg=action
  return element
}
function label(element,name) {
  element.setAttribute('aria-label',name)
  return element
}
function button(action,title,onClick,...children) {
  const b=tag(el('button','button',...(children.length?children:[title])),action)
  b.type='button'
  b.onclick=onClick
  b.title=title
  return label(b,title)
}
function group(name,...children) {
  const node=label(el('div','group',...children),name)
  node.setAttribute('role','group')
  return node
}
function moveBetween(items,select,horizontal=false) {
  items.forEach((item,i)=>{
    item.onkeydown=e=>{
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      const n=items.length
      const previous=horizontal?'ArrowLeft':'ArrowUp', next=horizontal?'ArrowRight':'ArrowDown'
      const index=({[previous]:(i+n-1)%n,[next]:(i+1)%n,Home:0,End:n-1})[e.key]
      if (!Number.isInteger(index)) return
      e.preventDefault()
      select(index)
    }
  })
}
function codeTokens(text) {
  const line=el('code')
  for (const token of text.split(/(f"[^"]*"|\b(?:for|in|if|def|else|return|int|str|print|cost|[0-9]+)\b)/g)) {
    const cls=token.startsWith('f"') || /^\d+$/.test(token)?'literal':
      /^(?:int|str|print|cost)$/.test(token)?'function':/^(?:for|in|if|def|else|return)$/.test(token)?'keyword':null
    line.append(cls?el('span',cls,token):token)
  }
  return line
}

export function mountPlayground(host,ctx={}) {
  let locale=ctx.language==='en'?'en':'ru'
  const msg=(en,ru)=>locale==='en'?en:ru
  let lessons=lessonCatalog(locale),captureDraft
  const getLesson=id=>lessons.find(lesson=>lesson.id===id)
  const session=openSession(ctx), state=session.state
  const root=label(tag(el('section','root'),'playground'),'Playground')
  const outlet=el('div','layout')
  root.lang=locale
  root.append(outlet)
  host.replaceChildren(root)
  let dead=false, expanded=false, save, note, rail
  // Studio can return to an earlier exercise from a still-open editor tab.
  // Standalone readers supply no bridge and keep their own navigation.
  let returning=ctx.initial?.worksheet
  let exampleLanguage=returning?.language||ctx.worksheetLanguages?.[0]?.[0]||'py'
  let pixelPanel,pixelLab,opening=false
  function closeLab() {
    if(dead)return
    if(pixelPanel)pixelPanel.hidden=true
    root.hidden=false
    root.querySelector('[data-pg="open-lab"]')?.focus({preventScroll:true})
  }
  async function openLab() {
    if(opening||dead)return
    const opener=root.querySelector('[data-pg="open-lab"]')
    if(!opener)return
    const alert=root.querySelector('[data-pg="lab-error"]')
    alert.hidden=true
    try {
      opening=true
      opener.setAttribute('aria-busy','true')
      if(!pixelLab) {
        // Keep lesson data usable in worksheet workers and small course-only hosts.
        const {mountLearningLab}=await import('./playground-lab.js')
        if(dead)return
        pixelPanel=el('div','pixel-host')
        pixelPanel.onkeydown=e=>{
          if(e.key==='Escape'&&!e.defaultPrevented) {
            e.preventDefault()
            e.stopPropagation()
            closeLab()
          }
        }
        pixelLab=mountLearningLab(pixelPanel,{
          language:locale,onClose:closeLab,returnLabel:'Playground',
          download:ctx.download?(name,text)=>ctx.download(name,text):undefined
        })
        host.append(pixelPanel)
      }
      root.hidden=true
      pixelPanel.hidden=false
      pixelPanel.querySelector('[data-lab="red-value"], [data-lab="gray-value"]')?.focus({preventScroll:true})
    } catch {
      if(dead)return
      alert.textContent=msg('Pixel Lab could not load. Your lesson is still open. Try again.',
        'Не удалось открыть Pixel Lab. Урок остался на месте. Попробуйте ещё раз.')
      alert.hidden=false
    } finally {
      opening=false
      opener.removeAttribute('aria-busy')
    }
  }
  function refreshStatus() {
    if (!save) return
    const statusNames={
      saved:msg('Saved','Сохранено'),local:msg('In memory only','Только в памяти'),saving:msg('Saving…','Сохраняем…'),pending:msg('Saving…','Сохраняем…'),
      merging:msg('Merging…','Объединяем…'),'save-error':msg('Retry save','Повторить запись'),conflict:msg('Merge and save','Объединить и сохранить'),
    }
    const explanations={
      saved:msg('The project keeps your current exercise, results, attempt counts and custom numbers. Answer text stays out of the project.','В проекте хранятся номер задания, результаты, число попыток и настройки «Свои числа». Текст ответов не сохраняется.'),
      local:msg('Progress without a project lasts until you close this window. Start in a project to save exercises, attempts and custom numbers.','Без проекта прогресс доступен до закрытия окна. Для сохранения уроков, попыток и своих чисел начните занятия в проекте.'),
      'save-error':msg('The save failed. Your changes are still in this window. Try saving again.','Записать прогресс не удалось. Изменения пока доступны в этом окне. Повторите запись.'),
      conflict:msg('Another window changed your progress. Merge completed exercises and keep the higher attempt count for each. Your current exercise and custom numbers will stay.','В другом окне изменился прогресс. Можно объединить зачёты и оставить большее число попыток. Текущий урок и свои числа возьмём из этого окна.'),
    }
    const status=state.status
    if(ctx.savedLabel)statusNames.saved=ctx.savedLabel(locale)
    if(ctx.savedDescription)explanations.saved=ctx.savedDescription(locale)
    save.dataset.state=status
    save.disabled=status==='saving' || status==='merging'
    const detail=explanations[status]
    const show=detail && (expanded || status!=='saved')
    note.hidden=!show
    note.textContent=show?detail:''
    save.replaceChildren(icon(retryStates.includes(status)?'warning':status==='saved'?'check':'save'),statusNames[status])
    save.setAttribute('aria-label',status==='saved'&&!ctx.savedLabel?msg('Saved. What stays in the project?','Сохранено. Что хранится в проекте?'):statusNames[status])
    save.title=detail || statusNames[status]
    if (status==='saved') save.setAttribute('aria-expanded',String(!!show))
    else save.removeAttribute('aria-expanded')
  }
  function setProgress(progress) {
    session.update(progress,root)
  }
  function navigate(selection,focusTo) {
    setProgress({...state.progress,...selection})
    draw(focusTo)
  }
  function menu(p) {
    const score=el('span','score',String(p.completed.length),' / ',String(totalTasks))
    score.dataset.pg='score'
    const meter=el('div','meter')
    meter.setAttribute('aria-hidden','true')
    const pick=(lesson,focus)=>{
      if (lesson.id===p.lesson) {
        if (focus==='lesson') rail.querySelector('[aria-current=step]').focus()
        return
      }
      const index=[0,1,2].find(i=>!p.completed.includes(taskIndex(lesson.id,i)))??0
      navigate({lesson:lesson.id,exercise:index,inputs:[]},focus)
    }
    const links=lessons.map((item,k)=>{
      const count=p.completed.filter(index=>Math.floor(index/3)===k).length
      const stripe=el('span')
      for (let i=0;i<3;i++) {
        const tick=el('i')
        tick.dataset.done=String(p.completed.includes(k*3+i))
        stripe.append(tick)
      }
      meter.append(stripe)
      const countLabel=count===3?icon('check'):el('span','tally',count+'/3')
      const link=button('lesson',item.name+msg(', completed ',', выполнено ')+count+msg(' of 3',' из 3'),()=>pick(item,'answer'),
        icon(item.id),el('span','name',item.name),countLabel)
      link.dataset.lesson=item.id
      if (count===3) link.dataset.done='true'
      if (item.id===p.lesson) link.setAttribute('aria-current','step')
      return link
    })
    moveBetween(links,i=>pick(lessons[i],'lesson'))
    const list=label(el('nav','lessons',...links),msg('Lessons','Уроки'))
    const select=label(tag(el('select','select'),'lesson-select'),msg('Lesson','Урок'))
    lessons.forEach((lesson,i)=>select.add(new Option(lesson.name+'   '+p.completed.filter(x=>Math.floor(x/3)===i).length+'/3',lesson.id)))
    select.value=p.lesson
    select.onchange=()=>pick(getLesson(select.value),'lesson')
    const title=el('h1','brand',icon('play'),'Playground')
    const metrics=el('div','metrics',el('div','row',el('span','',msg('Completed','Выполнено')),score),meter)
    note=tag(el('p','note'),'notice')
    note.setAttribute('role','status')
    save=button('save',msg('Save','Сохранить'),()=>{
      if (state.status==='saved') {expanded=!expanded;refreshStatus()}
      else if (state.status!=='local') void session.retry()
    })
    const storage=el('footer','storage',note,save)
    if (state.status==='local') save.disabled=true
    const entry=button('open-lab',msg('Open Pixel Lab','Открыть Pixel Lab'),openLab,
      icon('tune'),el('span','','Pixel Lab'),icon('arrow'))
    const issue=tag(el('p','lab-error'),'lab-error')
    issue.setAttribute('role','alert')
    issue.hidden=true
    rail=el('aside','rail',title,entry,issue,metrics,list,select,storage)
    return rail
  }
  function draw(focusTo='',retry=false,draft=null) {
    if (dead) return
    captureDraft=null
    if (returning && state.progress) {
      const {lesson,exercise,inputs}=returning
      returning=null
      const current=state.progress
      if (lesson!==current.lesson || exercise!==current.exercise || inputs.join()!==current.inputs.join()) {
        setProgress({...current,lesson,exercise,inputs})
      }
      focusTo='answer'
    }
    const p=state.progress
    if (!p) {
      const failed=state.status==='read-error'
      const loading=el('div','loading',icon('play'),el('h1','','Playground'),
        el('p','',failed?msg('Could not load the project’s progress. The saved data is unchanged.','Не удалось прочитать прогресс проекта. Сохранённые данные остались без изменений.'):msg('Opening lessons…','Открываем уроки…')))
      loading.setAttribute('role','status')
      if (failed) loading.append(button('retry',msg('Retry','Повторить загрузку'),()=>session.retry()))
      outlet.replaceChildren(loading)
      return
    }
    const practice=p.inputs.length>0
    let task=buildExercise(p.lesson,p.exercise,p.inputs,locale)
    const done=!practice && !retry && p.completed.includes(task.index)
    const allDone=p.completed.length===totalTasks
    root.dataset.lesson=p.lesson
    root.dataset.exercise=String(p.exercise)
    root.dataset.mode=practice?'practice':'quiz'
    const page=el('article','page')
    const choose=(i,focusTo)=>{
      if (p.exercise===i) {
        if (focusTo==='exercise') tabs[i].focus()
        return
      }
      navigate({exercise:i,inputs:practice?[...task.cases[i]]:[]},focusTo)
    }
    const tabs=[0,1,2].map(i=>{
      const finished=p.completed.includes(taskIndex(p.lesson,i))
      const item=button('exercise',msg('Exercise ','Задание ')+(i+1)+(finished?msg(', completed',', выполнено'):''),()=>choose(i,'answer'),String(i+1))
      item.dataset.exercise=String(i)
      item.dataset.done=String(finished)
      item.setAttribute('aria-pressed',String(i===p.exercise))
      if (finished) item.append(icon('check'))
      return item
    })
    moveBetween(tabs,i=>choose(i,'exercise'),true)
    const toggle=button('practice',practice?msg('Back to quiz','К заданию'):msg('Custom inputs','Свои числа'),
      ()=>navigate({inputs:practice?[]:[...task.cases[p.exercise]]},'answer'),
      icon(practice?'undo':'tune'),practice?msg('Back to quiz','К заданию'):msg('Custom inputs','Свои числа'))
    toggle.setAttribute('aria-pressed',String(practice))
    const tabsBar=el('div','tabs',el('span','caption',practice?msg('Example','Пример'):msg('Exercise','Задание')),group(msg('Exercise number','Номер задания'),...tabs),toggle)
    const title=el('h2','title',task.title)
    const header=el('header','header',el('div','row',title,tabsBar),el('p','intro',task.intro))
    const desk=el('div','desk')
    page.append(header,desk)
    outlet.replaceChildren(menu(p),page)
    refreshStatus()

    let step=done || practice?task.trace.length-1:-1, invalid=false
    const ticket=el('section','ticket')
    const ticketName=el('h3','ticket-name',icon('museum'),msg('Museum tickets','Касса музея'))
    const ticketID=el('span','ticket-id','№ '+two(task.index+1))
    ticket.append(el('div','row',ticketName,ticketID))
    const values=el('div','values')
    const result=tag(el('output','amount'),'result')
    const amountLabel=el('span','amount-label',task.label)
    const strip=el('div','strip',amountLabel,result)
    ticket.append(values,strip)
    const inputs=task.fields.map((spec,i)=>{
      const value=practice?tag(el('input','number'),'input'):tag(el('strong','value',String(task.values[i])),'value')
      value.dataset.field=spec.id
      if (practice) {
        value.type='text'
        value.autocomplete='off'
        value.inputMode='numeric'
        value.spellcheck=false
        value.value=String(p.inputs[i])
        value.maxLength=4
        value.setAttribute('role','spinbutton')
        value.setAttribute('aria-valuemin',String(spec.min))
        value.setAttribute('aria-valuemax',String(spec.max))
        value.setAttribute('aria-valuenow',value.value)
        value.title=spec.title+' · '+spec.min+'–'+spec.max
        label(value,spec.title+', '+spec.id+msg(', from ',', от ')+spec.min+msg(' to ',' до ')+spec.max)
        value.oninput=updateInputs
        value.onkeydown=e=>{
          if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
          if (e.key==='Enter') {
            e.preventDefault()
            if (invalid) inputs.find(field=>field.getAttribute('aria-invalid')==='true')?.focus()
            else {
              const next=inputs[(i+1)%inputs.length]
              next.focus()
              next.select()
            }
          }
          if (!['ArrowUp','ArrowDown'].includes(e.key)) return
          e.preventDefault()
          const start=/^\d+$/.test(value.value)?Number(value.value):state.progress.inputs[i]
          value.value=String(Math.min(spec.max,Math.max(spec.min,start+(e.key==='ArrowUp'?1:-1))))
          updateInputs()
        }
      }
      const caption=el('span','caption',spec.title)
      if (practice && p.lesson==='types' && p.exercise<2) caption.append(el('small','type-label',msg('string','строка')))
      const row=el(practice?'label':'div','value-row',caption,el('code','variable',spec.id),value)
      if (practice) row.append(el('small','bounds',spec.min+'–'+spec.max))
      values.append(row)
      return value
    })
    const receipt=el('div','inputs',ticket)

    const code=el('section','code')
    const codeHeader=el('div','row',el('h3','code-title',icon('code'),'Python'))
    const progress=tag(el('span','step-index'),'step-count')
    const back=button('back',msg('Previous step','Предыдущий шаг'),()=>inspect(step-1),icon('previous'))
    const advance=button('step',msg('Next step','Следующий шаг'),()=>inspect(step+1),icon('next'))
    const restart=button('restart',msg('Start over','В начало разбора'),()=>inspect(-1),icon('undo'))
    const controls=group(msg('Program steps','Шаги программы'),back,progress,advance,restart)
    controls.onkeydown=e=>{
      if (!['ArrowLeft','ArrowRight'].includes(e.key) || e.altKey || e.metaKey || e.ctrlKey) return
      e.preventDefault()
      inspect(step+(e.key==='ArrowLeft'?-1:1))
    }
    codeHeader.append(controls)
    const source=el('div','source')
    const codeRows=task.code.map((text,i)=>{
      const line=i+1
      const btn=button('line',msg('Line ','Строка ')+line+'. '+text,()=>{
        const target=task.trace.findIndex((item,j)=>item.line===line && j>step)
        const index=target<0?task.trace.findIndex(item=>item.line===line):target
        if (index<0) inspect(0,line)
        else inspect(index)
      },el('span','line-number',String(line)),codeTokens(text))
      btn.dataset.line=String(line)
      return btn
    })
    moveBetween(codeRows,i=>{codeRows[i].focus();codeRows[i].click()})
    source.append(...codeRows)
    const annotation=tag(el('div','annotation'),'trace')
    annotation.setAttribute('aria-live','polite')
    code.append(codeHeader,source,annotation)
    desk.append(receipt,code)
    let selectedLabel=0
    function inspect(next,sourceLine=0) {
      if (invalid) return
      step=Math.min(task.trace.length-1,Math.max(-1,next))
      const current=task.trace[step]
      selectedLabel=sourceLine===task.branchLabel?.line?sourceLine:0
      const isSkipped=n=>n===task.branchLabel?.line?!task.branchLabel.active:!!task.skipped?.includes(n)
      const skipped=sourceLine && isSkipped(sourceLine)
      const focused=document.activeElement
      back.disabled=restart.disabled=step<0
      advance.disabled=step===task.trace.length-1
      progress.textContent=(step+1)+' / '+task.trace.length
      for (const item of codeRows) {
        const n=Number(item.dataset.line)
        item.disabled=false
        item.setAttribute('aria-pressed',String(n===(sourceLine || current?.line)))
        item.dataset.skipped=String(step>=0 && isSkipped(n))
      }
      if (focused===advance && advance.disabled) back.focus({preventScroll:true})
      if ((focused===back || focused===restart) && back.disabled) advance.focus({preventScroll:true})
      // Highlight the input names used on this line of the fixed lesson.
      // Loop entries are identified by position, including repeated values.
      const names=current?task.code[current.line-1].split(/\W+/):[]
      inputs.forEach((item,i)=>{
        const used=i===current?.index || names.includes(task.fields[i].id)
        item.parentElement.dataset.active=String(used)
      })
      if (current) {
        const formula=skipped?msg('Line ','Строка ')+sourceLine+msg(' skipped',' пропущена'):current.formula
        const explanation=skipped?msg('The other branch runs with these numbers. Check the condition on line 1.','Для этих чисел выполняется другая ветка. Проверьте условие в первой строке.'):
          selectedLabel?task.branchLabel.why:current.why
        annotation.replaceChildren(el('code','formula',formula),el('p','reason',explanation))
        annotation.dataset.line=String(sourceLine || current.line)
      } else {
        delete annotation.dataset.line
        annotation.replaceChildren(button('explain',msg('Step through the code','Разобрать по шагам'),()=>{inspect(0);(advance.disabled?back:advance).focus()},
          msg('Step through the code','Разобрать по шагам'),icon('arrow')),el('p','reason',msg('Select any line to inspect a step.','Можно выбрать любую строку кода.')))
      }
      const visible=done || practice || step===task.trace.length-1
      result.dataset.revealed=String(visible)
      result.textContent=visible?task.display:'?'
      result.setAttribute('aria-label',visible?task.label+' '+task.display:msg('Output hidden for now','Результат пока скрыт'))
    }
    inspect(draft?.step??step,draft?.sourceLine||0)

    const bottom=el('section','bottom')
    const feedback=tag(el('p','feedback'),'feedback')
    feedback.setAttribute('role','status')
    feedback.setAttribute('aria-live','polite')
    let first, primary, open
    // Language changes are a presentation change. A learner may be halfway
    // through typing a number, retrying a completed quiz or checking a hint.
    // These ephemeral fields never enter the progress document or save queue.
    captureDraft=()=>({
      retry,step,sourceLine:selectedLabel||Number(source.querySelector('[data-skipped=true][aria-pressed=true]')?.dataset.line),
      values:practice&&invalid?inputs.map(item=>item.value):null,
      raw:bottom.querySelector('input[data-pg=answer],input[data-pg=choice]:checked')?.value||'',
      hint:!!bottom.querySelector('[data-pg=hint][aria-expanded=true]'),
      failed:['wrong','invalid'].includes(feedback.dataset.state)
    })
    function respond(kind,text) {
      feedback.dataset.state=kind
      feedback.replaceChildren()
      if (kind==='correct') feedback.append(icon('check'))
      if (kind==='wrong' || kind==='invalid') feedback.append(icon('warning'))
      feedback.append(el('span','',text))
    }
    function updateInputs() {
      const numbers=[]
      let error=''
      inputs.forEach((input,i)=>{
        const spec=task.fields[i], n=Number(input.value)
        const ok=/^\d{1,4}$/.test(input.value) && integer(n,spec.min,spec.max)
        input.setAttribute('aria-invalid',String(!ok))
        if (ok) {
          input.setAttribute('aria-valuenow',String(n))
          if (input.value!==String(n)) input.value=String(n)
        }
        else input.removeAttribute('aria-valuenow')
        if (!ok && !error) error=spec.title+msg(' from ',' от ')+spec.min+msg(' to ',' до ')+spec.max+msg('. Enter a whole number.','. Введите целое число.')
        numbers.push(n)
      })
      invalid=!!error
      if (open) open.disabled=invalid
      if (invalid) {
        result.textContent='…'
        result.dataset.revealed='false'
        result.setAttribute('aria-label',msg('Check the inputs.','Проверьте введённые числа.'))
        annotation.replaceChildren(el('p','reason',msg('Correct the inputs to continue.','Разбор продолжится после исправления чисел.')))
        delete annotation.dataset.line
        for (const b of [...codeRows,advance,back,restart]) {
          b.disabled=true
          b.setAttribute('aria-pressed','false')
          delete b.dataset.skipped
        }
        for (const input of inputs) delete input.parentElement.dataset.active
        respond('invalid',error+msg(' The last valid values stay saved.',' Сохраняются последние допустимые значения.'))
        return
      }
      task=buildExercise(p.lesson,p.exercise,numbers,locale)
      setProgress({...state.progress,inputs:numbers})
      inspect(step,selectedLabel)
      describePractice()
    }
    function describePractice() {
      const before=buildExercise(p.lesson,p.exercise,[],locale)
      let text=''
      if (before.answer!==task.answer) {
        text=msg('Was ','Было ')+before.display+msg(', now ',', стало ')+task.display+'. '
        if (task.kind==='number') {
          const delta=Number(task.answer)-Number(before.answer)
          text=msg('Change of ','Изменение ')+(delta>0?'+':'')+delta+msg(' from the exercise. ',' по сравнению с заданием. ')
        }
      }
      respond('practice',text+task.summary)
    }
    if (practice) {
      first=inputs[0]
      const reset=button('reset-inputs',msg('Reset inputs','Исходные числа'),()=>{
        inputs.forEach((input,i)=>{input.value=String(task.cases[p.exercise][i])})
        updateInputs()
        inputs[0].focus()
      },icon('undo'),msg('Reset inputs','Исходные числа'))
      bottom.append(el('div','row',el('h3','question',msg('Change the inputs and follow the result','Меняйте числа и следите за результатом')),reset),
        el('p','reason',msg('Use the up and down arrows to adjust a number. Enter moves to the next field. Practice leaves your score alone.','Стрелки вверх и вниз меняют число. Enter переводит к следующему полю. Тренировка не влияет на зачёт.')),feedback)
      describePractice()
    } else if (done) {
      const next=nextTask(p)
      const again=button('repeat',msg('Try again','Повторить'),()=>draw('answer',true),icon('undo'),msg('Try again','Повторить'))
      primary=next?button('next',msg('Next exercise','Следующее задание'),()=>navigate(next,'answer'),
        next.lesson===p.lesson?msg('Next exercise','Следующее задание'):msg('Next · ','Далее · ')+getLesson(next.lesson).name,icon('arrow')):again
      const heading=allDone?msg('Course complete. You finished all 18 exercises.','Курс пройден. Выполнены все 18 заданий.'):msg('Correct. ','Верно. ')+task.display
      const row=el('div','row',el('h3','question',heading),el('div','actions',again))
      if (next) row.lastElementChild.append(primary)
      primary.classList.add('pg-primary')
      respond('correct',task.summary)
      bottom.append(row,feedback)
    } else {
      const form=el('form','form')
      form.noValidate=true
      const prompt=el('h3','question',task.question)
      const attempts=tag(el('span','attempts'),'attempts')
      const reportCount=()=>{
        const n=state.progress.attempts[task.index]
        attempts.textContent=n?msg('Attempts · ','Попыток · ')+n:''
      }
      reportCount()
      let answer
      function clear() {
        feedback.hidden=true
        delete feedback.dataset.state
        answer.removeAttribute('aria-invalid')
      }
      if (task.kind==='choice') {
        answer=label(tag(el('div','choices'),'answer'),task.question)
        answer.setAttribute('role','radiogroup')
        for (const option of task.options) {
          const radio=tag(el('input','radio'),'choice')
          radio.type='radio'
          radio.name='playground-type'
          radio.value=option.id
          radio.onchange=clear
          radio.onkeydown=e=>{if (e.key==='Enter') {e.preventDefault();primary.click()}}
          first??=radio
          answer.append(el('label','choice',radio,el('code','',option.value),el('span','',option.kind)))
        }
      } else {
        first=answer=label(tag(el('input','answer'),'answer'),task.question)
        answer.type='text'
        answer.maxLength=32
        answer.autocomplete='off'
        answer.spellcheck=false
        answer.placeholder=task.kind==='text'?msg('room-seat hh:mm','зал-место чч:мм'):msg('Your answer','Ваш ответ')
        if (task.kind==='number') answer.inputMode='numeric'
        answer.oninput=clear
      }
      primary=button('check',msg('Check','Проверить'),null,msg('Check','Проверить'),icon('enter'))
      primary.classList.add('pg-primary')
      primary.type='submit'
      const hint=button('hint',msg('Hint','Подсказка'),()=>{
        const visible=!tip.hidden
        hint.setAttribute('aria-expanded',String(!visible))
        tip.hidden=visible
      },icon('hint'),msg('Hint','Подсказка'))
      hint.setAttribute('aria-expanded','false')
      const tip=tag(el('p','tip',task.hint),'tip')
      tip.hidden=feedback.hidden=true
      if(draft) {
        if(task.kind==='choice') {
          const picked=[...answer.querySelectorAll('input')].find(item=>item.value===draft.raw)
          if(picked)picked.checked=true
        } else answer.value=draft.raw
        if(draft.hint)hint.click()
        if(draft.failed) {
          const graded=gradeExercise(task,draft.raw)
          feedback.hidden=false
          answer.setAttribute('aria-invalid','true')
          respond(graded.state,graded.message)
        }
      }
      form.onsubmit=e=>{
        e.preventDefault()
        if (dead || !root.contains(form)) return
        const raw=task.kind==='choice'?form.elements.namedItem('playground-type').value:answer.value
        const result=recordAnswer(state.progress,raw,locale)
        if (result.feedback.state!=='invalid') {
          setProgress(result.progress)
          reportCount()
        }
        if (result.feedback.state==='correct') {
          draw('next')
        } else {
          feedback.hidden=false
          respond(result.feedback.state,result.feedback.message)
          answer.setAttribute('aria-invalid','true')
          if (task.kind==='choice') (form.querySelector(':checked')||first).focus()
          else {answer.focus();answer.select()}
        }
      }
      form.append(el('div','row',prompt,attempts),el('div','response',answer,el('div','actions',primary,hint)),feedback,tip)
      bottom.append(form)
    }
    if ((done || practice) && ctx.openWorksheet && ctx.worksheetLanguages?.length) {
      const language=label(tag(el('select','language'),'language'),msg('Example language','Язык примера'))
      for (const [id,title] of ctx.worksheetLanguages) {
        const name=title.replace(/ · (?:учебный|lesson)$/,msg(' · lesson',' · учебный'))
        language.add(new Option(name,id))
      }
      if (!ctx.worksheetLanguages.some(([id])=>id===exampleLanguage))exampleLanguage=ctx.worksheetLanguages[0][0]
      language.value=exampleLanguage
      language.onchange=()=>{exampleLanguage=language.value}
      open=button('editor',msg('Open the example in the editor','Открыть пример в редакторе'),()=>{
        if (!invalid && !dead && root.contains(open)) ctx.openWorksheet(state.progress,language.value)
      },msg('Open editor','В редактор'),icon('arrow'))
      const example=el('div','worksheet',icon('code'),
        el('span','', msg('Run the example and check its output','Запустите пример и сверьте вывод')),language,open)
      bottom.append(example)
    }
    page.append(bottom)
    if(practice&&draft?.values) {
      inputs.forEach((item,i)=>{item.value=draft.values[i]})
      updateInputs()
    }
    if (focusTo==='exercise') tabs[p.exercise].focus({preventScroll:true})
    if (focusTo==='lesson') {
      const active=rail.querySelector('[aria-current=step]')
      ;(active.offsetWidth?active:rail.querySelector('select')).focus({preventScroll:true})
    }
    if (focusTo==='next' || focusTo==='answer') {
      const target=first || primary
      target?.focus({preventScroll:true})
      if (target?.tagName==='INPUT' && target.type==='text') target.select()
      if (target && root.scrollHeight>root.clientHeight+1) {
        const parentBox=root.getBoundingClientRect(), box=target.getBoundingClientRect()
        if (box.top<parentBox.top || box.bottom>parentBox.bottom) target.scrollIntoView({block:'nearest'})
      }
    }
  }
  const detach=session.subscribe((kind,origin)=>{
    if (dead) return
    if (kind==='loaded' || (kind==='progress' && origin!==root) || !state.progress) draw()
    else refreshStatus()
  })
  function background() {
    if (document.visibilityState==='hidden') void session.flush()
  }
  function setLanguage(next) {
    if(dead||!['en','ru'].includes(next)||next===locale)return
    const draft=captureDraft?.(),focused=document.activeElement,scroll=root.scrollTop
    const controls=()=>[...root.querySelectorAll('[data-pg]')]
    const index=controls().indexOf(focused)
    const selection=focused?.type==='text'?[focused.selectionStart,focused.selectionEnd]:null
    const labScroll=pixelPanel?.firstElementChild?.scrollTop
    locale=next
    root.lang=locale
    lessons=lessonCatalog(locale)
    draw('',!!draft?.retry,draft)
    root.scrollTop=scroll
    if(pixelLab) {
      pixelLab.setLanguage(locale)
      if(labScroll!=null)pixelPanel.firstElementChild.scrollTop=labScroll
    }
    const restored=index>=0?controls()[index]:null
    if(restored&&restored.dataset.pg===focused.dataset.pg) {
      restored.focus({preventScroll:true})
      if(selection&&restored.type==='text')restored.setSelectionRange(...selection)
    }
  }
  document.addEventListener('visibilitychange',background)
  window.addEventListener('pagehide',session.flush)
  draw()
  return {setLanguage,destroy(){
    if (dead) return
    dead=true
    document.removeEventListener('visibilitychange',background)
    window.removeEventListener('pagehide',session.flush)
    detach()
    pixelLab?.destroy()
    pixelPanel?.remove()
    root.remove()
  }}
}
