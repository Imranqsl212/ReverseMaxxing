// SPDX-License-Identifier: MIT
// Only Studio evaluates the thumbnail expressions. The separate scale example
// replays one archived binary32 calculation and never supplies thumbnail data.
(() => {
  'use strict'
  const $ = selector => document.querySelector(selector)
  const all = selector => [...document.querySelectorAll(selector)]
  const data = window.RMX_WIDTH
  const studio = window.RMX_WIDTH_COMPARE
  const comparisons = {}
  const min = Number($('#width').min), max = Number($('#width').max)
  const steps = ['width', 'why', 'studio', 'source', 'verify']
  const strings = all('[data-ru]').map(node => [node,node.textContent])
  const labels = all('[data-label-ru]').map(node => [node,node.getAttribute('aria-label')])
  const format = id => id === 'A_prime' ? 'A′' : id
  const make = (tag, text) => {
    const el = document.createElement(tag)
    if (text !== undefined) el.textContent = text
    return el
  }
  let state = readLocation()
  let previous = null
  let selected = null
  let copyTimer
  const tr = (en,ru) => state.lang === 'ru' ? ru : en
  const px = n => n + tr(' px',' пкс')

  function readLocation() {
    const p = new URLSearchParams(location.hash.slice(1))
    const width = Number(p.get('w'))
    const scale = p.get('step') === 'verify' && scalePair(p.get('scale'))
    return {
      w: Number.isInteger(width) && width >= min && width <= max ? width : 9,
      pair: p.get('pair') === 'A_prime' ? 'A_prime' : 'B',
      step: steps.includes(p.get('step')) ? p.get('step') : 'width',
      op: /^[012]$/.test(p.get('op')) ? Number(p.get('op')) : 1,
      lang: p.get('lang') === 'ru' ? 'ru' : 'en',
      ...(scale ? {scale:scale.first} : {})
    }
  }
  function hash() {
    const params = new URLSearchParams(state)
    if (state.step !== 'verify') params.delete('scale')
    return '#' + params
  }
  function update(change, push = true) {
    if (Object.entries(change).every(([key,value]) => state[key] === value)) return
    if (change.w !== undefined && change.w !== state.w) previous = state.w
    state = {...state,...change}
    if (push) {
      try { history.pushState(null, '', hash()) }
      catch { location.hash = hash() }
    }
    render()
  }
  function localize() {
    const ru = state.lang === 'ru'
    document.documentElement.lang = state.lang
    for (const [node,en] of strings) node.textContent = tr(en,node.dataset.ru)
    for (const [node,en] of labels) node.setAttribute('aria-label', tr(en,node.dataset.labelRu))
    $('#locale').textContent = tr('RU','EN')
    $('#locale').lang = ru ? 'en' : 'ru'
    $('#locale').setAttribute('aria-label',tr('Русский','English'))
    $('.brand').search = ru ? '?lang=ru' : ''
    document.title = $('h1').textContent + ' · ReverseMaxxing Studio'
  }

  // One original landscape, sampled at both widths. Both canvases share the
  // same cell size, row count and left edge even when one column is missing.
  const art = ['aaabbba','bbbsysb','cccsscc','ctccttc','tftttft','ffwwfff']
  const palette = {a:'#2b6283', b:'#58afbe', c:'#ffaf82', s:'#ffd571', y:'#fff5bd',
    t:'#23756a', f:'#124143', w:'#61d3c2'}
  function paint(canvas,width,other) {
    const box = canvas.getBoundingClientRect()
    if (!(box.width && box.height)) return
    const scale = Math.min(devicePixelRatio || 1, 2)
    const w = canvas.width = Math.round(box.width*scale)
    const h = canvas.height = Math.round(box.height*scale)
    const ctx = canvas.getContext('2d')
    const columns = Math.max(width,other)
    const rows = Math.round(columns * art.length / art[0].length)
    const pitch = Math.min(w*.87/columns,h*.86/rows)
    const x = i => Math.round((w - columns * pitch)/2 + i*pitch)
    const y = j => Math.round((h - rows * pitch)/2 + j*pitch)
    const gap = pitch >= 7*scale ? Math.round(scale) : 0
    const bg = '#212924'
    ctx.fillStyle = bg
    const dots = Math.max(1,Math.round(scale))
    const stride = Math.max(1,Math.round(18*scale/pitch))
    for (let i = -Math.ceil(w/pitch);i < columns+w/pitch;i+=stride) {
      for (let j = -Math.ceil(h/pitch);j < rows+h/pitch;j+=stride) ctx.fillRect(x(i),y(j),dots,dots)
    }
    for (let j = 0; j < rows; ++j) {
      const line = art[Math.floor((j+.5)*art.length/rows)]
      for (let i = 0; i < width; ++i) {
        ctx.fillStyle = palette[line[Math.floor((i+.5)*line.length/width)]]
        ctx.fillRect(x(i),y(j),x(i+1)-x(i)-gap,y(j+1)-y(j)-gap)
      }
    }
    if (width === other) return
    const added = width > other
    const start = x(Math.min(width,other)), end = x(columns)
    const top = y(0), bottom = y(rows)-gap
    const stroke = Math.max(1,Math.round(scale))
    ctx.strokeStyle = added ? '#d2ff7c' : '#b3bab5'
    ctx.lineWidth = stroke
    if (!added) ctx.setLineDash([4*scale,3*scale])
    ctx.strokeRect(start,top,Math.max(end-start-gap,1),bottom-top)
    if (added && end-start > scale*6) {
      ctx.beginPath()
      ctx.rect(start,top,end-start-gap,bottom-top)
      ctx.clip()
      ctx.strokeStyle = '#090b0aab'
      for (let j=top;j < bottom+end-start;j+=9*scale) {
        ctx.beginPath()
        ctx.moveTo(start,j)
        ctx.lineTo(end,j-(end-start))
        ctx.stroke()
      }
    }
  }
  function paintPair() {
    if (!selected) return
    const a = Number(selected.a), b = Number(selected.b)
    paint($('#left'),a,b)
    paint($('#right'),b,a)
  }

  function explain(body) {
    const {traceA:a,traceB:b} = selected
    const variants = [data.variants.A, data.variants[state.pair]]
    body.append(make('p',tr(
      'Studio extracted the arithmetic from Ghidra High P-code. This table replays it with unsigned 32-bit integers. The native runs recorded only the final widths.',
      'Studio извлекла вычисления из High P-code Ghidra. Здесь они повторяются для беззнаковых 32-битных чисел. При запуске записывали только итоговую ширину.'
    )))
    const table = make('table')
    const head = table.createTHead().insertRow()
    for (const text of [tr('Step','Шаг'),'A',format(state.pair)]) {
      const th = make('th',text)
      th.scope = 'col'
      head.append(th)
    }
    const tbody = table.createTBody()
    function row(name,values,changed) {
      const line = tbody.insertRow()
      const th = make('th',name)
      th.scope = 'row'
      line.append(th, ...values.map(v => make('td',v)))
      if (changed) line.className = 'changed'
      return line
    }
    row(tr('Input','На входе'),[px(state.w),px(state.w)])
    const operations = [tr('Scale','Масштаб'),tr('Add bias','Смещение'),tr('Divide and round down','Деление вниз')]
    const symbols = {mul:'×',add:'+',div:'÷'}
    for (const [i,name] of operations.entries()) {
      const expressions = [a,b].map((trace,k) => {
        const [op,constant] = variants[k].model.steps[i]
        return (i === 0 ? state.w : trace[i-1]) + ' ' + symbols[op] + ' ' + constant + ' = ' + trace[i]
      })
      const line = row(name,expressions,a[i] !== b[i])
      for (const [k,variant] of variants.entries()) {
        const {opcode,rva} = variant.evidence.anchors[i]
        const cell = line.cells[k+1]
        if (!rva) {
          cell.append(make('small',tr('Alignment only','Для сравнения')))
          continue
        }
        const link = make('button',opcode + ' · ' + rva)
        link.type = 'button'
        link.setAttribute('aria-label',tr('Show instruction in ','Показать инструкцию в ') + format(variant.id) + ' · ' + link.textContent)
        link.onclick = () => {
          state.op = i
          choose('studio')
          const line = $('#body').querySelectorAll('.columns > div')[k].querySelector('mark')
          line?.scrollIntoView({block:'center'})
        }
        cell.append(link)
      }
    }
    row(tr('Recorded','Измерено'),[px(selected.a),px(selected.b)],selected.kind === 'different')
    body.append(table)
    if (state.pair === 'A_prime') {
      body.append(make('p',tr(
        'The compiler optimized the same C expression differently. The libraries have different bytes. All 248 observed widths agree between 8 and 255 px. Other inputs remain untested.',
        'Компилятор по-разному оптимизировал одно и то же выражение на C. Байты библиотек различаются. На всех 248 входах от 8 до 255 пкс результаты совпали. Другие значения не проверялись.'
      )))
    } else {
      const different = selected.kind === 'different'
      const low = Number(selected.a)*4, high = low+4
      body.append(make('p',different ? tr(
        'Build B adds 2 before division. That moves ' + a[0] + ' to ' + b[1] + ', reaching the next multiple of 4 (' + high + '). The integer quotient rises by one pixel.',
        'Сборка B прибавляет 2 перед делением. Значение меняется с ' + a[0] + ' до ' + b[1] + ' и достигает следующего кратного четырём числа (' + high + '). Целая часть увеличивается на один пиксель.'
      ) : tr(
        'Build B adds 2 before division. Both ' + a[1] + ' and ' + b[1] + ' lie between ' + low + ' and ' + (high-1) + ' inclusive. Integer division discards the remainder, so both give ' + px(selected.a) + '.',
        'Сборка B прибавляет 2 перед делением. Оба числа, ' + a[1] + ' и ' + b[1] + ', лежат в диапазоне от ' + low + ' до ' + (high-1) + ' включительно. При делении остаток отбрасывается, поэтому оба результата равны ' + px(selected.a) + '.'
      )))
    }
    body.append(make('p',tr(
      'A logical shift right by 2 divides an unsigned number by 4. Studio inserts +0 to align the rows when the intermediate representation omits the addition. Select an address to see the instruction.',
      'Логический сдвиг вправо на 2 бита делит беззнаковое число на 4. Если в промежуточном представлении нет сложения, Studio добавляет +0 для сопоставления строк. Нажмите адрес, чтобы увидеть инструкцию.'
    )))
  }

  function evidence(body, source) {
    body.append(make('p',source ? tr(
      'These are the original C inputs for verification. The fixture passes BIAS to the compiler as a build flag, shown here as a definition.',
      'Здесь приведены исходники учебного примера для проверки. Скрипт передаёт BIAS во флаге компилятора. Здесь он показан в виде определения.'
    ) : tr(
      'Studio linked the call in thumbnail through the import stub to each libsize.dylib. The return value reaches printf. Relative addresses below are local to their module. The listings show the original addresses.',
      'Studio связала вызов в thumbnail через импорт с функцией в каждой libsize.dylib. Возвращаемое значение попадает в printf. Относительные адреса указаны для своих модулей. В листингах сохранены исходные адреса.'
    )))
    const cols = make('div')
    cols.className = 'columns'
    for (const id of ['A',state.pair]) {
      const {evidence:e,opt,files} = data.variants[id]
      const col = make('div')
      col.append(make('h3',format(id) + ' · ' + opt))
      if (source) {
        col.append(make('pre',e.source))
      } else {
        const {link,anchors} = e
        const path = [
          'thumbnail · ' + e.caller + ' +' + e.site,
          '→ libsize.dylib · ' + e.callee + ' +' + link.entryRva,
          '→ thumbnail · printf +' + link.useRva
        ].join('\n')
        const at = anchors[state.op]
        const listing = make('pre')
        const lines = e.listing.split('\n')
        lines.forEach((line,i) => {
          if (i) listing.append('\n')
          listing.append(at.rva && line.startsWith(at.rva+' ') ? make('mark',line) : line)
        })
        col.append(make('p',e.origin),make('code',path),make('p',at.rva ?
          at.opcode + ' · libsize.dylib +' + at.rva : tr('No addition in High P-code.','В High P-code нет сложения.')),
          listing,make('h3','SHA-256'))
        col.append(make('pre',Object.entries(files).map(([name,digest]) => name + '\n' + digest).join('\n\n')))
      }
      cols.append(col)
    }
    body.append(cols)
    if (!source) body.append(make('p',data.platform + ' · ' + data.compiler + ' · ' + data.method))
  }

  // The factor is the archived IEEE 754 word. Two binary32 numbers fit in
  // a binary64 product here, so the second rounding happens at Math.fround.
  function scalePair(text) {
    if (typeof text !== 'string' || !/^(0|[1-9][0-9]{0,9})$/.test(text)) return null
    const first = Number(text)
    if (first > 2147483646) return null
    const bits = new DataView(new ArrayBuffer(4))
    bits.setUint32(0,0x3f4ccccd)
    const factor = bits.getFloat32(0)
    const inputs = [first,first+1]
    const converted = inputs.map(Math.fround)
    const products = converted.map(x=>Math.fround(x*factor))
    const rows = [inputs,converted,products,products.map(Math.trunc)]
    return {first,rows,match:rows.findIndex(([a,b])=>a===b)}
  }

  function scaleExample(body) {
    const panel = make('details')
    panel.id = 'scale-example'
    panel.open = state.scale !== undefined
    panel.append(make('summary',tr(
      'SuperTuxKart · Why do 10 and 11 both give 8?',
      'SuperTuxKart · Почему и 10, и 11 дают 8?'
    )),make('p',tr(
      'A separate window scaling model from an archived analysis of SuperTuxKart 1.4 (Debian 1.4+dfsg-5+b1, amd64). This browser calculates two adjacent inputs with 32-bit floating point. No game was run. The thumbnail report above stays unchanged.',
      'Отдельная модель масштабирования окна из архивного разбора SuperTuxKart 1.4 (Debian 1.4+dfsg-5+b1, amd64). Браузер сравнивает два соседних входа в арифметике с плавающей точкой. Игру не запускали. Отчёт о миниатюрах выше остаётся прежним.'
    )))
    const controls = make('div')
    controls.className = 'actions'
    const label = make('label',tr('First input','Первый вход'))
    const input = make('input')
    input.type = 'text'
    input.inputMode = 'numeric'
    input.autocomplete = 'off'
    input.id = 'scale-input'
    label.htmlFor = input.id
    controls.append(label,input)
    const description = make('p')
    description.setAttribute('role','status')
    const table = make('table')
    const head = table.createTHead().insertRow()
    for (const title of [tr('Step','Шаг'),'n','n + 1']) {
      const th = make('th',title)
      th.scope = 'col'
      head.append(th)
    }
    const rows = table.createTBody()
    const labels = [tr('Integer','Целое'), 'float32', tr('Product','Произведение'), tr('Truncate','Усечение')]
    const reasons = ['',tr('The inputs already coincide after conversion to float32.',
      'Входы совпали уже при переводе в float32.'),
      tr('The products first coincide after rounding to float32.',
        'Значения впервые совпали при округлении произведения до float32.'),
      tr('The products differ until truncation removes their fractional parts.',
        'Произведения различаются, пока усечение не отбрасывает дробные части.')]
    const different = tr('The final integers differ.','Итоговые целые числа различаются.')
    function calculate() {
      const result = scalePair(input.value)
      rows.replaceChildren()
      table.hidden = !result
      input.setAttribute('aria-invalid',String(!result))
      if (!result) {
        description.textContent = tr('Enter an integer from 0 to 2147483646.',
          'Введите целое число от 0 до 2147483646.')
        return
      }
      description.textContent = reasons[result.match] || different
      for (const [i,pair] of result.rows.entries()) {
        const row = rows.insertRow()
        const label = make('th',labels[i])
        label.scope = 'row'
        row.append(label,...pair.map(v=>make('td',String(v))))
        if (i === result.match) row.className = 'changed'
      }
    }
    function remember() {
      if (!panel.isConnected) return
      const result = panel.open && scalePair(input.value)
      if (result) state.scale = result.first
      else delete state.scale
      try { history.replaceState(null,'',hash()) } catch {}
    }
    input.value = String(state.scale ?? 10)
    input.oninput = () => { calculate(); remember() }
    panel.ontoggle = remember
    for (const n of [10,10485763,16777216]) {
      const button = make('button',String(n))
      button.type = 'button'
      button.onclick = () => { input.value = String(n); calculate(); remember() }
      controls.append(button)
    }
    panel.append(controls,make('p',tr(
      'Multiply by 0.800000011920929 (float32 bits 0x3f4ccccd). Round the product to float32, then truncate toward zero.',
      'Умножаем на 0,800000011920929 (float32, биты 0x3f4ccccd). Округляем произведение до float32, затем отбрасываем дробную часть.'
    )),table,description,make('p',tr(
      'See the verification guide above for the original file hashes and a Python replay. Actual window sizes during play are unknown.',
      'Хеши исходных файлов и расчёт на Python приведены в инструкции выше. Фактические размеры окна во время игры неизвестны.'
    )))
    calculate()
    body.append(panel)
  }

  function verify(body) {
    body.append(make('p',tr(
      'Download the teaching script and run it in an empty directory with Python 3 and cc on macOS or Linux. It compiles and runs only its own C program and library.',
      'Скачайте учебный скрипт и запустите в пустой папке с Python 3 и cc в macOS или Linux. Скрипт компилирует и запускает только собственную программу на C и её библиотеку.'
    )),make('pre','python3 fixture.py'))
    body.append(make('p',tr(
      'Compare input ' + state.w + ' in thumbnail-demo/oracle/A.csv and ' + state.pair + '.csv. Different compilers can change file hashes without changing these widths.',
      'Сравните вход ' + state.w + ' в файлах thumbnail-demo/oracle/A.csv и ' + state.pair + '.csv. Разные компиляторы могут изменить хеши файлов при совпадении ширины.'
    )))
    for (const [name,label] of [['fixture.py',tr('Download fixture.py','Скачать fixture.py')],
      ['VERIFY.md',tr('Verification guide','Инструкция по проверке')], ['observations.js',tr('Raw observations','Все наблюдения')]]) {
      const link = make('a',label)
      link.href = name
      if (name === 'fixture.py') link.download = name
      body.append(link)
    }
    const record = studio.exportRecord(data.variants.A,data.variants[state.pair],comparisons[state.pair],state.w)
    const link = make('a',tr('Save selected result (JSON)','Сохранить результат (JSON)'))
    link.href = 'data:application/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(record,null,2))
    link.download = 'width-A-' + state.pair + '-' + state.w + '.json'
    body.append(link)
    body.append(make('p',tr(
      'Check the selected report against the measured widths with Python. No compiler needed.',
      'Сверьте выбранный отчёт с измерениями на Python. Компилятор не нужен.'
    )))
    for (const name of ['observations.csv','../../tools/width_verify.py']) {
      const file = name.split('/').at(-1)
      const item = make('a',file)
      item.href = name
      item.download = file
      body.append(item)
    }
    body.append(make('pre','python3 -IB width_verify.py ' + link.download +
      ' --observations observations.csv --a A --b ' + state.pair))
    scaleExample(body)
  }

  function details() {
    const section = $('#details')
    const {step} = state
    for (const button of all('[data-step]')) button.setAttribute('aria-expanded',String(step === button.dataset.step))
    section.hidden = step === 'width'
    if (section.hidden) return
    const text = {
      why: tr('Where the pixel comes from','Откуда берётся пиксель'),
      studio: tr('Studio evidence','Данные Studio'),
      source: tr('Teaching source','Учебный исходник'),
      verify: tr('Repeat this measurement','Повторить измерение')
    }
    $('#heading').textContent = text[step] + ' · ' + px(state.w)
    const body = $('#body')
    body.replaceChildren()
    if (step === 'why') explain(body)
    else if (step === 'verify') verify(body)
    else evidence(body,step === 'source')
    const next = steps[steps.indexOf(step)+1]
    $('#next').hidden = !next
    if (next) $('#next').textContent = $('[data-step=' + next + ']').textContent + ' →'
  }
  function choose(step) {
    update({step:step === state.step ? 'width' : step})
    if (state.step === 'width') {
      $('#width').focus({preventScroll:true})
      $('.frame').scrollIntoView({block:'nearest'})
    } else {
      $('#heading').focus({preventScroll:true})
      $('#details').scrollIntoView({block:'nearest'})
    }
  }

  function render() {
    localize()
    $('.share').hidden = true
    const {pair,w} = state
    const comparison = comparisons[pair]
    selected = comparison.rows[w-min]
    const {a,b,kind} = selected
    $('#width').value = String(w)
    $('#width').setAttribute('aria-valuetext',px(w))
    $('#current').textContent = px(w)
    $('#less').disabled = w === min
    $('#more').disabled = w === max
    for (const button of all('[data-pair]')) button.setAttribute('aria-pressed', String(pair === button.dataset.pair))
    $('#a').textContent = px(a)
    $('#b').textContent = px(b)
    $('#other').textContent = format(pair)
    const title = tr('Pixel landscape, width ','Пиксельный пейзаж, ширина ')
    $('#left').setAttribute('aria-label',title+px(a))
    $('#right').setAttribute('aria-label',title+px(b))
    paintPair()
    const delta = Number(b)-Number(a)
    const text = !delta ? tr('Both widths match','Ширина совпадает') :
      tr('The striped column is extra.','Штриховка выделяет лишний столбец.')
    $('#result').replaceChildren(make('strong',px((delta>0?'+':'')+delta)),make('span',text))
    const {different, matched} = comparison
    $('#count').textContent = different ? tr(
      different + ' of ' + comparison.rows.length + ' widths differ · 8–255 px',
      'Различаются ' + different + ' из ' + comparison.rows.length + ' значений · 8–255 пкс'
    ) : tr(
      'All ' + matched + ' widths match · 8–255 px',
      'Все ' + matched + ' значений совпадают · 8–255 пкс'
    )
    const alternate = kind === 'different' ? 'equal' : 'different'
    const jump = comparison.rows.find(r=>r.kind===alternate && Number(r.input)>w) ||
      comparison.rows.find(r=>r.kind===alternate)
    const contrast = $('#contrast')
    contrast.hidden = !jump
    if (jump) {
      // The 11 px control is a navigation shortcut in the teaching example.
      const target = w === 9 && pair === 'B' ? 11 : Number(jump.input)
      contrast.textContent = tr('Try ','Сравнить ') + px(target)
      contrast.onclick = () => update({w:target})
    }
    $('#back').hidden = previous === null
    $('#back span').textContent = previous === null ? '' : px(previous)
    $('#back').setAttribute('aria-label',tr('Back to ','Вернуться к ') + $('#back span').textContent)
    details()
  }

  async function copyLink() {
    // Do not put a local path, query string, or unrecognized fragment in a copied link.
    const local = location.protocol === 'file:'
    const url = (local ? '' : location.origin + location.pathname) + hash()
    const field = $('#manual')
    const status = $('#copyStatus')
    clearTimeout(copyTimer)
    field.hidden = true
    $('.share').hidden = false
    try {
      await navigator.clipboard.writeText(url)
      status.textContent = local ? tr('Copied the selection only. Append it to the demo URL.',
        'Скопирован только фрагмент выбора. Добавьте его к адресу демо.') : tr('Link copied.','Ссылка скопирована.')
      copyTimer = setTimeout(()=>{$('.share').hidden = true},4500)
    } catch {
      status.textContent = local ? tr('Copy the fragment to append to the demo URL.',
        'Скопируйте фрагмент для добавления к адресу демо.') : tr('Copy this link.','Скопируйте ссылку.')
      field.hidden = false
      field.value = url
      field.select()
    }
  }

  function start() {
    localize()
    if (data.version !== 1 || data.method !== studio.method) throw Error('Unexpected observation version')
    for (const id of ['B','A_prime']) {
      const result = studio.compare(data.variants.A,data.variants[id],min,max)
      if (result.issues.length || result.rows.some(row=>row.origin !== 'observed' ||
          [row.a,row.b].some(value=>!/^\d+$/.test(value) || Number(value)<1 || Number(value)>256))) {
        throw Error('Incomplete width observations')
      }
      comparisons[id] = result
    }
    $('.experiment').hidden = false
    render()
    if (state.scale !== undefined) $('#scale-example').scrollIntoView({block:'start'})
    else if (state.step !== 'width') $('#details').scrollIntoView({block:'nearest'})
    for (const button of all('[data-pair]')) button.onclick = () => update({pair:button.dataset.pair})
    for (const button of all('[data-step]')) button.onclick = () => choose(button.dataset.step)
    $('#close').onclick = () => choose('width')
    $('#next').onclick = () => choose(steps[steps.indexOf(state.step)+1])
    $('#locale').onclick = () => update({lang:state.lang === 'en' ? 'ru' : 'en'})
    $('#copy').onclick = copyLink
    $('#less').onclick = () => update({w:state.w-1})
    $('#more').onclick = () => update({w:state.w+1})
    $('#back').onclick = () => update({w:previous})
    // Repaint continuously while dragging. Only commit one history entry on release.
    let startWidth
    $('#width').oninput = event => {
      startWidth ??= state.w
      state.w = Number(event.target.value)
      previous = startWidth === state.w ? null : startWidth
      render()
    }
    $('#width').onchange = event => {
      const w = Number(event.target.value)
      state.w = startWidth ?? state.w
      startWidth = undefined
      update({w})
    }
    window.addEventListener('hashchange',()=>{
      if (location.hash === '#compare') return
      const restored = readLocation()
      if (restored.w !== state.w) previous = state.w
      state = restored
      render()
    })
    $('.skip').onclick = event => {
      event.preventDefault()
      $('#compare').focus()
    }
    window.addEventListener('resize',paintPair)
  }

  try { start() }
  catch {
    $('.experiment').hidden = true
    $('#error').hidden = false
    $('#error').textContent = tr('Cannot verify the recorded widths. Open the complete demo folder or rerun fixture.py.',
      'Не удалось проверить измерения. Откройте полную папку демо или повторно запустите fixture.py.')
  }
})()
