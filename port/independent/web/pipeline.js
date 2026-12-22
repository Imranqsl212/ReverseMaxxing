const uiText=(en,ru)=>globalThis.document?.documentElement?.lang==='en'?en:ru
// SPDX-License-Identifier: MIT
// Data stays in this module until an explicit save or export. A step describes
// one named conversion, never an expression or a function supplied by a file.
const SCHEMA = 'rmx.format/1'
const MAX_INPUT = 131072
const MAX_BYTES = 1024 * 1024
const MAX_TRACE = 8 * MAX_BYTES
const MAX_STEPS = 64
const PREVIEW_LIMIT = 65536
const utf8 = new TextEncoder()
const decoder = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true})
const digits = Array.from({length:256}, (_, i) => i.toString(16).padStart(2, '0').toUpperCase())
const formats = {utf8:'UTF-8', hex:'HEX', base64:'Base64', decimal:uiText("Numbers",'Числа')}
const languages = {python:'Python', c:'C', rust:'Rust'}
const extensions = {python:'py', c:'c', rust:'rs'}
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const own = (value, key) => Object.prototype.hasOwnProperty.call(value, key)
const number = (v, low, high) => Number.isSafeInteger(v) && v >= low && v <= high
const shortString = (v, count) => typeof v === 'string' && v.length <= count * 2 &&
  (v.length <= count || Array.from(v).length <= count)
function ensure(test, reason) { if (!test) throw new Error(reason) }

const operations = [
  ['toHex', uiText("To hex",'В HEX'), uiText("Formats",'Форматы'), uiText("Write bytes as space-separated pairs of digits",'Байты в пары цифр через пробел')],
  ['fromHex', uiText("From hex",'Из HEX'), uiText("Formats",'Форматы'), uiText("Read pairs of hex digits as bytes",'Пары цифр HEX в байты')],
  ['toBase64', uiText("To Base64",'В Base64'), uiText("Formats",'Форматы'), uiText("Write bytes as a Base64 string",'Байты в строку Base64')],
  ['fromBase64', uiText("From Base64",'Из Base64'), uiText("Formats",'Форматы'), uiText("Read a Base64 string as bytes",'Строка Base64 в байты')],
  ['toDecimal', uiText("To number list",'В список чисел'), uiText("Formats",'Форматы'), uiText("Convert bytes to decimal numbers from 0 to 255",'Байты в десятичные числа от 0 до 255')],
  ['fromDecimal', uiText("From number list",'Из списка чисел'), uiText("Formats",'Форматы'), uiText("Use spaces or commas as separators",'Разделители — пробелы и запятые')],
  ['trim', uiText("Trim whitespace",'Убрать пробелы'), uiText("Text",'Текст'), uiText("Remove leading and trailing spaces, tabs and line breaks",'Убрать пробелы, табуляцию и переносы по краям')],
  ['replace', uiText("Replace text",'Заменить текст'), uiText("Text",'Текст'), uiText("All exact, case-sensitive matches",'Все точные совпадения, с учётом регистра'), {find:uiText("text",'текст'), value:''}],
  ['lines', uiText("Line endings",'Переносы строк'), uiText("Text",'Текст'), uiText("Normalize CR, LF and CRLF",'Привести CR, LF и CRLF к одному виду'), {style:'LF'}],
  ['check', uiText("Validate UTF-8",'Проверить UTF-8'), uiText("Text",'Текст'), uiText("Stop on invalid UTF-8",'Остановиться при некорректном UTF-8')],
  ['slice', uiText("Slice",'Срез'), uiText("Bytes",'Байты'), uiText("Zero-based start and length in bytes",'Начало с нуля, длина в байтах'), {start:0, length:8}],
  ['reverse', uiText("Reverse",'Развернуть'), uiText("Bytes",'Байты'), uiText("Read bytes in reverse order",'Прочитать байты с конца')],
  ['order', uiText("Byte order",'Порядок байтов'), uiText("Bytes",'Байты'), uiText("Reverse the bytes within each group",'Развернуть байты в каждой группе'), {width:2}],
  ['repeat', uiText("Repeat",'Повторить'), uiText("Bytes",'Байты'), uiText("Repeat the entire block 1 to 256 times",'Повторить весь блок от 1 до 256 раз'), {count:2}]
]
const catalog = new Map(operations.map(([kind, title, group, hint, params]) => [kind, {title, group, hint, params}]))
const known = op => !own(op, 'op') && op.format === SCHEMA && catalog.has(op.kind)
const legacyKind = origin => origin?.kind === 'scalar' || origin?.kind === 'buffer'
const widths = [2, 4, 8]
const orderedIndex = (i, width) => i - i % width + width - 1 - i % width

// DTO validation only. These names are not the list of executable steps.
const storedNames15 = new Set(['xor','add','sub','not','rol','ror','reverse','permutation','lookup'])
function storedStep15(op) {
  return storedNames15.has(op.op) && Object.keys(op).every(k => ['op','value','table'].includes(k)) &&
    (op.value === undefined || number(op.value, 0, 255)) &&
    (op.table === undefined || (Array.isArray(op.table) && op.table.length <= 4096 && op.table.every(Number.isSafeInteger)))
}

// Read only the two ordinary byte layouts whose meaning is unambiguous.
// A stored index list is never evaluated as a general transformation.
function displayStep(op) {
  if (op.op !== 'reverse' && op.op !== 'permutation') return op
  const {enabled, ...raw} = op
  if (!storedStep15(raw) || raw.value || (enabled !== undefined && typeof enabled !== 'boolean')) return op
  if (op.op === 'reverse' && !op.table?.length) return step('reverse', {enabled})
  if (op.op === 'permutation' && op.table?.length) {
    const width = widths.find(w => op.table.length % w === 0 &&
      op.table.every((position, i) => position === orderedIndex(i, w)))
    if (width) return step('order', {width, enabled})
  }
  return op
}
function title(raw) {
  const op = displayStep(raw)
  return known(op) ? catalog.get(op.kind).title : uiText("Unknown step",'Неизвестный шаг')
}
function inputMode(doc) {
  if (doc.origin?.rmxInputV1 != null) return doc.origin.rmxInputV1
  if (doc.origin?.kind === 'bytes' || legacyKind(doc.origin) || doc.operations.some(op => own(op, 'op'))) return 'hex'
  if (doc.origin === null && !doc.operations.length && doc.data) {
    try { parseHex(doc.data); return 'hex' } catch { /* Plain unmarked text. */ }
  }
  return 'utf8'
}

function parseHex(data) {
  // Explicit byte prefixes are accepted for imported data only. A conversion
  // step stays strict so the same input works in every exported language.
  const text = data.trim()
  if (!/0x|\\x/i.test(text)) return readBytes(data, 'hex')
  const pairs = text.replace(/(?:0x|\\x)([0-9a-f]{2})/gi, '$1 ')
  ensure(!/[^0-9a-f, \r\n\t]/i.test(pairs) && !/^,|,\s*,|,\s*$/.test(pairs),
    uiText("Check the hex pairs in the input file",'Проверьте пары HEX во входном файле'))
  const tokens = pairs.trim().split(/[, \r\n\t]+/)
  ensure(tokens.every(t => t.length === 2), uiText("Enter pairs of hex digits",'Нужны пары цифр HEX'))
  return readBytes(tokens.join(''), 'hex')
}
function inputBytes(doc) {
  const mode = inputMode(doc)
  return mode === 'hex' && doc.origin?.rmxInputV1 == null ? parseHex(doc.data) : readBytes(doc.data, mode)
}

// Navigation is delegated to the current project. Never interpret an
// imported file name as a path, or a function address as a byte offset.
export function sourceLink(origin) {
  if (!object(origin) || !shortString(origin.binary_name, 255) ||
      typeof origin.binary_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(origin.binary_sha256)) return null
  if (origin.kind === 'bytes' && number(origin.offset, 0, Number.MAX_SAFE_INTEGER) &&
      number(origin.length, 1, Number.MAX_SAFE_INTEGER - origin.offset)) {
    const range = '0x' + origin.offset.toString(16) + (origin.length > 1 ?
      ' – 0x' + (origin.offset + origin.length - 1).toString(16) : '')
    return {name:origin.binary_name, detail:range + ' · ' + origin.length + uiText(" B",' Б'), label:uiText("Go to offset",'К смещению')}
  }
  if (legacyKind(origin) && shortString(origin.function_name, 512) &&
      typeof origin.function_address === 'string' && /^0x[0-9a-fA-F]{1,16}$/.test(origin.function_address) &&
      (origin.operation_id == null || shortString(origin.operation_id, 120))) {
    return {name:origin.binary_name, detail:origin.function_name + ' · ' + origin.function_address, label:uiText("Go to function",'К функции')}
  }
  return null
}

export function step(kind, params = {}) {
  ensure(catalog.has(kind), uiText("Select an available operation",'Выберите доступную операцию'))
  return {...catalog.get(kind).params, ...params, format:SCHEMA, kind}
}

export function normalizePipeline(source) {
  ensure(object(source) && Object.keys(source).every(key =>
    ['operations','data','language','origin','table_text'].includes(key)), uiText("Unknown document format",'Неизвестный формат документа'))
  const {operations, data = '', language = 'python', origin = null, table_text = []} = source
  ensure(Array.isArray(operations) && operations.length <= MAX_STEPS && operations.every(object),
    uiText("Choose a list of up to 64 steps",'Нужен список операций длиной до 64 шагов'))
  ensure(shortString(data, MAX_INPUT), uiText("The data field holds up to 131,072 characters",'Поле данных вмещает до 131 072 символов'))
  ensure(typeof language === 'string' && own(languages, language), uiText("Unknown export language",'Неизвестный язык экспорта'))
  ensure(origin === null || object(origin), uiText("Invalid source details",'Некорректные сведения об источнике'))
  ensure(Array.isArray(table_text) && table_text.length <= 64 && table_text.every(v => shortString(v, 32768)),
    uiText("Invalid project tables",'Некорректные таблицы проекта'))
  // Keep unrecognised dictionaries and all auxiliary fields for round trips.
  return {operations, data, language, origin, table_text}
}

export function makePipeline(data = '', mode = 'utf8') {
  return normalizePipeline({data, operations:[], origin:{rmxInputV1:mode}})
}

// Textareas expose only LF. Keep the original separators in untouched parts
// of a draft, including mixed CRLF/CR text, when the user edits a line.
export function editText(previous, value) {
  if (!previous.includes('\r')) return value
  const normalized = previous.replace(/\r\n?/g, '\n')
  let first = 0, last = 0
  while (first < normalized.length && normalized[first] === value[first]) first++
  while (last < Math.min(normalized.length, value.length) - first &&
      normalized[normalized.length - 1 - last] === value[value.length - 1 - last]) last++
  const offset = index => {
    let pos = 0
    for (let n = 0; n < index; n++) {
      if (previous[pos] === '\r' && previous[pos + 1] === '\n') pos++
      pos++
    }
    return pos
  }
  return previous.slice(0, offset(first)) + value.slice(first, value.length - last) +
    previous.slice(offset(normalized.length - last))
}

// table_text is independent of operations[].table. Never parse it as an
// instruction, even when its contents look like a supported byte layout.
export function editDocument(doc, {language = doc.language, labels = {}, tables = new Map()} = {}) {
  let origin = doc.origin
  for (const [key, value] of Object.entries(labels)) {
    const max = key === 'binary_name' && sourceLink(origin) ? 255 :
      key === 'function_name' && legacyKind(origin) ? 512 : key === 'name' && origin?.kind === 'file' ? 255 : 0
    ensure(max && shortString(value, max), uiText("Check the source name",'Проверьте имя источника'))
    if (origin[key] !== value) origin = {...origin, [key]:value}
  }
  const table_text = doc.table_text.slice()
  let changed = false
  for (const [index, text] of tables) {
    ensure(number(index, 0, MAX_STEPS - 1) && shortString(text, 32768), uiText("A table field holds up to 32,768 characters",'В поле таблицы допускается до 32 768 символов'))
    if ((table_text[index] ?? '') === text) continue
    while (table_text.length < index) table_text.push('')
    table_text[index] = text
    changed = true
  }
  if (!changed && language === doc.language && origin === doc.origin) return doc
  const result = normalizePipeline({...doc, language, origin, table_text})
  if (fileRevisions.has(doc)) fileRevisions.set(result, fileRevisions.get(doc))
  return result
}

const defaultView = {mode:'utf8', hex_group:1, code:false, library:true, split:54, wrap:true}
export function pipelineView(value) {
  ensure(object(value) && Object.keys(value).every(key => own(defaultView, key)) &&
    typeof value.mode === 'string' && own(formats, value.mode) && [1,...widths].includes(value.hex_group) &&
    number(value.split, 35, 70) && ['code','library','wrap'].every(key => typeof value[key] === 'boolean'),
    uiText("Invalid pipeline layout",'Некорректная раскладка конвейера'))
  return {...defaultView, ...value}
}

export function importPipelineView(source) {
  if (object(source) && portable(source)) {
    const saved = source.layout?.rmxPipelineViewV1
    ensure(object(saved), uiText("Project file has no pipeline layout",'В файле проекта нет раскладки конвейера'))
    // A portable snapshot cannot supply the revision for the local project.
    return pipelineView(saved.view)
  }
  ensure(source?.format === 'rmx-pipeline-view-v1', uiText("Choose a pipeline layout or project file",'Выберите файл раскладки конвейера или проекта'))
  return pipelineView(source.view)
}

// File revisions travel with the document, never with the active project's
// write permission. A revision from another project must never enter PUT.
const fileRevisions = new WeakMap()
const portable = source => source.format === 'rmx-portable-project-v1' || source.format === 'rmx-portable-project-v2'
export function importPipeline(source) {
  if (object(source) && own(source, 'pipeline')) {
    const draft = Object.keys(source).every(k => ['revision','expected_revision','pipeline'].includes(k))
    ensure(draft || portable(source), uiText("Unknown document format",'Неизвестный формат документа'))
    ensure(source.pipeline != null, uiText("No pipeline in this project",'В проекте нет конвейера'))
    // Revisions and embedded project files always belong to the source
    // project. Only the pipeline is imported into the active editor.
    const doc = normalizePipeline(source.pipeline)
    const revision = source.expected_revision ?? source.revision
    if (draft && revision !== undefined) {
      ensure(number(revision, 0, Number.MAX_SAFE_INTEGER), uiText("Invalid draft revision",'Некорректная версия черновика'))
      fileRevisions.set(doc, revision)
    }
    return doc
  }
  return normalizePipeline(source)
}

export function exportPipeline15(source) {
  const doc = normalizePipeline(source)
  const {rmxInputV1, ...metadata} = doc.origin ?? {}
  const origin = Object.keys(metadata).length ? metadata : null
  ensure(origin === null || (legacyKind(origin) && sourceLink(origin) && Object.keys(origin).every(k =>
    ['kind','binary_name','binary_sha256','function_name','function_address','operation_id'].includes(k))),
    uiText("Version 1.5 cannot store this source. Save regular JSON or detach the source.",'Версия 1.5 не хранит этот источник. Скачайте обычный JSON или отвяжите источник.'))
  // A draft can include unfinished HEX or a step we cannot preview. A
  // round trip of a 1.5 document must not normalise either of those.
  if (rmxInputV1 === undefined && (doc.origin === null || legacyKind(doc.origin)) &&
      doc.operations.every(storedStep15)) return doc
  const bytes = inputBytes(doc)
  ensure(bytes.length <= MAX_INPUT / 2, uiText("Version 1.5 accepts up to 64 KiB of input",'Вход в формате 1.5 вмещает до 64 КиБ'))
  const operations = doc.operations.map(op => {
    if (storedStep15(op)) return op
    const fields = op.kind === 'order' ? ['format','kind','enabled','width'] : ['format','kind','enabled']
    ensure(known(op) && ['reverse','order'].includes(op.kind) && (op.enabled === undefined || op.enabled === true) &&
      Object.keys(op).every(k => fields.includes(k)),
      uiText("Some steps are unavailable in 1.5. Save regular JSON to keep the entire pipeline.",'Не все шаги доступны в 1.5. Скачайте обычный JSON, чтобы сохранить весь конвейер.'))
    if (op.kind === 'order') {
      ensure(widths.includes(op.width) && bytes.length && bytes.length <= 4096 && bytes.length % op.width === 0,
        uiText("Byte order in 1.5 requires full groups and 1 to 4096 bytes.",'В 1.5 для смены порядка нужны полные группы и от 1 до 4096 байтов.'))
      return {op:'permutation', value:0, table:Array.from({length:bytes.length}, (_, i) => orderedIndex(i, op.width))}
    }
    return {op:'reverse', value:0, table:[]}
  })
  return {...doc, data:formatBytes(bytes, 'hex').replaceAll(' ', ''), operations, origin}
}

export function exportDraft15(doc, revision = fileRevisions.get(doc) ?? 0) {
  ensure(number(revision, 0, Number.MAX_SAFE_INTEGER), uiText("Invalid draft revision",'Некорректная версия черновика'))
  return {expected_revision:revision, pipeline:exportPipeline15(doc)}
}

function example() {
  return {...makePipeline('  Билет 014\nБилет 015  '),
    operations:[step('trim'), step('replace', {find:'Билет', value:'Музей · билет'})]}
}

function strictText(bytes) {
  try { return decoder.decode(bytes) }
  catch { throw new Error(uiText("Invalid UTF-8. Check the bytes in hex.",'Неверный UTF-8. Посмотрите байты в HEX.')) }
}
function checkSize(length) {
  ensure(length <= MAX_BYTES, uiText("One step exceeds 1 MiB of output",'Результат одного шага превышает 1 МиБ'))
}
function trimASCII(text) {
  let start = 0, end = text.length
  while (start < end && ' \t\r\n'.includes(text[start])) start++
  while (end > start && ' \t\r\n'.includes(text[end - 1])) end--
  return text.slice(start, end)
}
function encode64(bytes) {
  let out = ''
  // A multiple of three keeps padding in the final chunk only.
  for (let i = 0; i < bytes.length; i += 12288) out += btoa(String.fromCharCode(...bytes.subarray(i, i + 12288)))
  return out
}
function printList(bytes, mode) {
  const parts = []
  for (let i = 0; i < bytes.length; i += 8192) {
    const chunk = bytes.subarray(i, i + 8192)
    parts.push(mode === 'hex' ? Array.from(chunk, byte => digits[byte]).join(' ') : chunk.join(' '))
  }
  return parts.join(' ')
}
export function formatBytes(bytes, mode, group = 1) {
  if (mode === 'utf8') return strictText(bytes)
  if (mode === 'hex' && group !== 1) {
    ensure(widths.includes(group), uiText("Choose groups of 1, 2, 4 or 8 bytes",'Выберите группы по 1, 2, 4 или 8 байтов'))
    const chunks = []
    for (let i = 0; i < bytes.length; i += 8192) {
      let s = ''
      for (let j = i; j < Math.min(bytes.length, i + 8192); j++) {
        if (j > i && !(j % group)) s += ' '
        s += digits[bytes[j]]
      }
      chunks.push(s)
    }
    return chunks.join(' ')
  }
  if (mode === 'hex' || mode === 'decimal') return printList(bytes, mode)
  if (mode === 'base64') return encode64(bytes)
  throw new Error(uiText("Choose a display format",'Выберите формат представления'))
}
export function readBytes(text, mode) {
  ensure(typeof text === 'string', uiText("Data must be a string",'Данные должны быть строкой'))
  if (mode === 'utf8') {
    ensure(!/[\uD800-\uDFFF]/u.test(text), uiText("The text contains an incomplete Unicode character",'В тексте есть неполный символ Unicode'))
    return utf8.encode(text)
  }
  if (mode === 'decimal') {
    const list = trimASCII(text)
    if (!list) return new Uint8Array()
    ensure(!/(?:^|,)[ \t\r\n]*(?:,|$)/.test(list), uiText("Enter a number between commas",'Между запятыми нужны числа'))
    const parts = list.split(/[, \t\r\n]+/)
    return Uint8Array.from(parts, value => {
      ensure(/^\d{1,3}$/.test(value) && Number(value) <= 255, uiText("Enter integers from 0 to 255",'Введите целые числа от 0 до 255'))
      return Number(value)
    })
  }
  const compact = text.replace(/[ \t\r\n]+/g, '')
  if (mode === 'hex') {
    ensure(!/[^a-fA-F0-9]/.test(compact), uiText("Use only digits 0–9 and letters A–F for hex",'В HEX допустимы только цифры 0–9 и буквы A–F'))
    ensure(compact.length % 2 === 0, uiText("Finish the last hex pair",'Допишите вторую цифру последнего байта HEX'))
    const bytes = new Uint8Array(compact.length / 2)
    for (let i = 0; i < bytes.length; i++) bytes[i] = parseInt(compact.slice(i * 2, i * 2 + 2), 16)
    return bytes
  }
  if (mode === 'base64') {
    const bad = uiText("Check the Base64 alphabet and trailing = characters",'Проверьте алфавит Base64 и завершающие знаки =')
    ensure(!/[^A-Za-z0-9+/=]/.test(compact) && compact.length % 4 === 0, bad)
    let binary
    try { binary = atob(compact) } catch { throw new Error(bad) }
    ensure(btoa(binary) === compact, bad)
    return Uint8Array.from(binary, c => c.charCodeAt(0))
  }
  throw new Error(uiText("Choose an input format",'Выберите формат входа'))
}

function transform(bytes, op) {
  switch (op.kind) {
    case 'toHex':
      checkSize(bytes.length * 3 - 1)
      return utf8.encode(formatBytes(bytes, 'hex'))
    case 'toBase64':
      checkSize(Math.ceil(bytes.length / 3) * 4)
      return utf8.encode(encode64(bytes))
    case 'toDecimal': {
      let length = -1
      for (const byte of bytes) length += byte < 10 ? 2 : byte < 100 ? 3 : 4
      checkSize(length)
      return utf8.encode(formatBytes(bytes, 'decimal'))
    }
    case 'fromHex': return readBytes(strictText(bytes), 'hex')
    case 'fromBase64': return readBytes(strictText(bytes), 'base64')
    case 'fromDecimal': return readBytes(strictText(bytes), 'decimal')
    case 'check': strictText(bytes); return bytes
    case 'trim': return utf8.encode(trimASCII(strictText(bytes)))
    case 'lines':
      ensure(op.style === 'LF' || op.style === 'CRLF', uiText("Select LF or CRLF",'Выберите LF или CRLF'))
      return utf8.encode(strictText(bytes).replace(/\r\n?|\n/g, op.style === 'LF' ? '\n' : '\r\n'))
    case 'replace': {
      ensure(shortString(op.find, 1024) && op.find.length > 0 && shortString(op.value, 1024),
        uiText("Enter a search term. Use up to 1024 characters per field.",'Укажите строку поиска. В каждом поле может быть до 1024 символов.'))
      const delta = readBytes(op.value, 'utf8').length - readBytes(op.find, 'utf8').length
      const text = strictText(bytes)
      if (delta > 0) {
        let size = bytes.length
        for (let i = text.indexOf(op.find); i !== -1; i = text.indexOf(op.find, i + op.find.length)) {
          size += delta
          checkSize(size)
        }
      }
      return utf8.encode(text.replaceAll(op.find, () => op.value))
    }
    case 'slice':
      ensure(number(op.start, 0, MAX_BYTES) && number(op.length, 0, MAX_BYTES),
        uiText("Start and length must be integers from 0 to 1,048,576",'Начало и длина должны быть целыми числами от 0 до 1 048 576'))
      return bytes.subarray(op.start, op.start + op.length)
    case 'reverse': return bytes.slice().reverse()
    case 'order': {
      ensure(widths.includes(op.width), uiText("Select the group size",'Выберите размер группы'))
      ensure(bytes.length % op.width === 0, uiText("Length must be divisible by ",'Длина должна делиться на ') + op.width + uiText(" without a remainder",' без остатка'))
      const out = bytes.slice()
      for (let i = 0; i < out.length; i += op.width) out.subarray(i, i + op.width).reverse()
      return out
    }
    case 'repeat': {
      ensure(number(op.count, 1, 256), uiText("Repeat 1 to 256 times",'Число повторов от 1 до 256'))
      checkSize(bytes.length * op.count)
      const out = new Uint8Array(bytes.length * op.count)
      for (let i = 0; i < op.count; i++) out.set(bytes, i * bytes.length)
      return out
    }
  }
}

export function trace(doc) {
  const rows = []
  doc = normalizePipeline(doc)
  let input, result, error, inputError
  try {
    input = result = inputBytes(doc)
  } catch (e) { error = inputError = e.message }
  let total = input?.length || 0
  for (const raw of doc.operations) {
    if (error) { rows.push({blocked:true}); continue }
    try {
      const op = displayStep(raw)
      ensure(known(op), uiText("This step is stored as data. You can inspect earlier steps.",'Шаг сохранён как данные. Доступен просмотр предыдущих шагов.'))
      ensure(op.enabled === undefined || typeof op.enabled === 'boolean', uiText("Invalid step toggle",'Некорректный переключатель шага'))
      if (op.enabled !== false) {
        if (raw.op === 'permutation') ensure(raw.table.length === result.length,
          uiText("Byte count must equal the length of the 1.5 table (",'Число байтов должно совпадать с длиной таблицы 1.5 (') + raw.table.length + ').')
        result = transform(result, op)
        checkSize(result.length)
        total += result.length
        ensure(total <= MAX_TRACE, uiText("Combined step size exceeds 8 MiB",'Общий размер шагов превышает 8 МиБ'))
      }
      rows.push({bytes:result, skipped:op.enabled === false})
    } catch (e) {
      rows.push({error:e.message})
      error = uiText("Step ",'Шаг ') + rows.length + ' · ' + e.message
    }
  }
  return {input, inputError, rows, error, result:error ? undefined : result}
}

// Export only the concrete, already checked input. All text literals are
// rendered as bytes. No imported operation name or free-form value is code.
function literal(bytes, lang) {
  const lines = []
  for (let i = 0; i < bytes.length; i += 20) {
    const row = Array.from(bytes.subarray(i, i + 20), b => digits[b])
    lines.push(lang === 'python' ? '"' + row.join('') + '"' : row.map(v => '0x' + v).join(', '))
  }
  if (lang === 'python') return 'bytes.fromhex(' + (lines.join('\n    ') || '""') + ')'
  if (lang === 'rust') return 'vec![' + lines.join(',\n    ') + ']'
  return '{' + (lines.join(',\n    ') || '0') + '}'
}

function pythonStep(op) {
  const w = op.width
  switch (op.kind) {
    case 'toHex': return 'data = data.hex(" ").upper().encode()'
    case 'fromHex': return 'data = bytes.fromhex(b"".join(data.split()).decode())'
    case 'toDecimal': return 'data = " ".join(map(str, data)).encode()'
    case 'fromDecimal': return 'data = bytes(map(int, data.replace(b",", b" ").split()))'
    case 'toBase64': return 'data = base64.b64encode(data)'
    case 'fromBase64': return 'data = base64.b64decode(b"".join(data.split()), validate=True)'
    case 'check': return 'data.decode("utf-8")'
    case 'trim': return 'data = data.strip(b" \\t\\r\\n")'
    case 'lines': return 'data = data.replace(b"\\r\\n", b"\\n").replace(b"\\r", b"\\n")' +
        (op.style === 'CRLF' ? '.replace(b"\\n", b"\\r\\n")' : '')
    case 'replace': return 'data = data.replace(' + literal(utf8.encode(op.find), 'python') + ', ' +
      literal(utf8.encode(op.value), 'python') + ')'
    case 'slice': return 'data = data[' + op.start + ':' + (op.start + op.length) + ']'
    case 'reverse': return 'data = data[::-1]'
    case 'order': return 'chunks = []\nfor i in range(0, len(data), ' + w + '):\n    chunks.append(data[i:i+' + w + '][::-1])\ndata = b"".join(chunks)'
    case 'repeat': return 'data *= ' + op.count
  }
}

const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function rustStep(op) {
  const value = s => 'String::from_utf8(' + literal(utf8.encode(s), 'rust') + ').unwrap()'
  switch (op.kind) {
    case 'toHex': return 'data = data.iter().map(|b| format!("{:02X}", b)).collect::<Vec<_>>().join(" ").into_bytes();'
    case 'fromHex': return [
      'let compact: Vec<u8> = data.iter().copied().filter(|b| !b.is_ascii_whitespace()).collect();',
      'data = compact.chunks_exact(2).map(|v| u8::from_str_radix(std::str::from_utf8(v).unwrap(), 16).unwrap()).collect();'
    ].join('\n')
    case 'toDecimal': return 'data = data.iter().map(u8::to_string).collect::<Vec<_>>().join(" ").into_bytes();'
    case 'fromDecimal': return 'data = std::str::from_utf8(&data).unwrap().replace(",", " ").split_ascii_whitespace().map(|n| n.parse::<u8>().unwrap()).collect();'
    case 'toBase64': return [
      'let mut out = Vec::new();',
      'let (mut acc, mut bits) = (0u32, 0u32);',
      'for b in data {',
      '    acc = (acc << 8) | u32::from(b);',
      '    bits += 8;',
      '    while bits >= 6 {',
      '        bits -= 6;',
      '        out.push(ALPHABET[((acc >> bits) & 63) as usize]);',
      '    }',
      '}',
      'if bits > 0 { out.push(ALPHABET[((acc << (6 - bits)) & 63) as usize]); }',
      "while out.len() % 4 != 0 { out.push(b'='); }",
      'data = out;'
    ].join('\n')
    case 'fromBase64': return [
      'let mut out = Vec::new();',
      'let (mut acc, mut bits) = (0u32, 0u32);',
      'for b in data {',
      "    if b.is_ascii_whitespace() || b == b'=' { continue; }",
      '    let index = ALPHABET.iter().position(|c| *c == b).unwrap();',
      '    acc = (acc << 6) | index as u32;',
      '    bits += 6;',
      '    if bits >= 8 {',
      '        bits -= 8;',
      '        out.push((acc >> bits) as u8);',
      '    }',
      '}',
      'data = out;'
    ].join('\n')
    case 'check': return 'std::str::from_utf8(&data).unwrap();'
    case 'trim': return 'data = std::str::from_utf8(&data).unwrap().trim_matches(&[\' \', \'\\t\', \'\\r\', \'\\n\'][..]).as_bytes().to_vec();'
    case 'lines': return 'data = std::str::from_utf8(&data).unwrap().replace("\\r\\n", "\\n").replace("\\r", "\\n")' +
        (op.style === 'CRLF' ? '.replace("\\n", "\\r\\n")' : '') + '.into_bytes();'
    case 'replace': return 'data = std::str::from_utf8(&data).unwrap().replace(' + value(op.find) + '.as_str(), &' +
      value(op.value) + ').into_bytes();'
    case 'slice': return 'data = data.into_iter().skip(' + op.start + ').take(' + op.length + ').collect();'
    case 'reverse': return 'data.reverse();'
    case 'order': return 'for group in data.chunks_exact_mut(' + op.width + ') { group.reverse(); }'
    case 'repeat': return 'data = data.repeat(' + op.count + ');'
  }
}

// C11 routines are included only when used by this document.
const validateUTF8 = [
  'static int valid(const unsigned char *s, size_t n) {',
  '    for (size_t i = 0; i < n;) {',
  '        unsigned lead = s[i++];',
  '        if (lead < 128) continue;',
  '        if (lead < 194 || lead > 244) return 0;',
  '        unsigned count = lead < 224 ? 1 : lead < 240 ? 2 : 3;',
  '        if (n - i < count) return 0;',
  '        if ((lead == 224 && s[i] < 160) || (lead == 237 && s[i] >= 160) ||',
  '            (lead == 240 && s[i] < 144) || (lead == 244 && s[i] >= 144)) return 0;',
  '        while (count--) if ((s[i++] & 192) != 128) return 0;',
  '    }',
  '    return 1;',
  '}'
].join('\n')

function cStep(op) {
  const w = op.width
  switch (op.kind) {
    case 'toHex':
    case 'toDecimal': return [
      'for (size_t i = 0; i < n; ++i) {',
      '    char text[4];',
      '    snprintf(text, sizeof text, "' + (op.kind === 'toHex' ? '%02X' : '%u') + '", (unsigned)data[i]);',
      "    if (i) emit(' ');",
      '    for (size_t j = 0; text[j]; ++j) emit(text[j]);',
      '}'
    ]
    case 'fromHex': return [
      'int first = -1;',
      'for (size_t i = 0; i < n; ++i) {',
      '    int c = toupper(data[i]);',
      '    if (isspace(c)) continue;',
      "    int digit = c <= '9' ? c - '0' : c - 'A' + 10;",
      '    if (first < 0) first = digit;',
      '    else { emit(first * 16 + digit); first = -1; }',
      '}'
    ]
    case 'fromDecimal': return [
      'for (size_t i = 0; i < n;) {',
      '    if (!isdigit(data[i])) { ++i; continue; }',
      '    unsigned v = 0;',
      "    while (i < n && isdigit(data[i])) v = v * 10 + data[i++] - '0';",
      '    emit(v);',
      '}'
    ]
    case 'toBase64': return [
      'unsigned acc = 0, bits = 0;',
      'for (size_t i = 0; i < n; ++i) {',
      '    acc = (acc << 8) | data[i];',
      '    bits += 8;',
      '    while (bits >= 6) { bits -= 6; emit(alphabet[(acc >> bits) & 63]); }',
      '}',
      'if (bits) emit(alphabet[(acc << (6 - bits)) & 63]);',
      "while (used % 4) emit('=');"
    ]
    case 'fromBase64': return [
      'unsigned acc = 0, bits = 0;',
      'for (size_t i = 0; i < n; ++i) {',
      "    if (isspace(data[i]) || data[i] == '=') continue;",
      '    const char *p = strchr(alphabet, data[i]);',
      '    if (!p) return 1;',
      '    acc = (acc << 6) | (unsigned)(p - alphabet);',
      '    bits += 6;',
      '    if (bits >= 8) { bits -= 8; emit((acc >> bits) & 255); }',
      '}'
    ]
    case 'trim': return [
      'size_t begin = 0, end = n;',
      'while (begin < end && isspace(data[begin]) && data[begin] != 11 && data[begin] != 12) ++begin;',
      'while (end > begin && isspace(data[end-1]) && data[end-1] != 11 && data[end-1] != 12) --end;',
      'for (size_t i = begin; i < end; ++i) emit(data[i]);'
    ]
    case 'lines': return [
      'for (size_t i = 0; i < n; ++i) {',
      '    if (data[i] != 10 && data[i] != 13) { emit(data[i]); continue; }',
      '    if (data[i] == 13 && i + 1 < n && data[i+1] == 10) ++i;',
      ...(op.style === 'CRLF' ? ['    emit(13);'] : []),
      '    emit(10);',
      '}'
    ]
    case 'replace': return [
      'static const unsigned char find[] = ' + literal(utf8.encode(op.find), 'c') + ';',
      ...(op.value ? ['static const unsigned char replacement[] = ' + literal(utf8.encode(op.value), 'c') + ';'] : []),
      'for (size_t i = 0; i < n;) {',
      '    if (n - i >= sizeof find && !memcmp(data+i, find, sizeof find)) {',
      ...(op.value ? ['        for (size_t j = 0; j < sizeof replacement; ++j) emit(replacement[j]);'] : []),
      '        i += sizeof find;',
      '    } else emit(data[i++]);',
      '}'
    ]
    case 'slice': return ['for (size_t i = ' + op.start + '; i < n && i < ' + (op.start + op.length) + '; ++i) emit(data[i]);']
    case 'reverse': return ['for (size_t i = n; i > 0; --i) emit(data[i-1]);']
    case 'order': return ['if (n % ' + w + ') return 1;',
      'for (size_t i = 0; i < n; i += ' + w + ')',
      '    for (size_t j = ' + w + '; j > 0; --j) emit(data[i+j-1]);']
    case 'repeat': return ['for (size_t copy = 0; copy < ' + op.count + '; ++copy)',
      '    for (size_t i = 0; i < n; ++i) emit(data[i]);']
  }
}

const indent = (s, spaces) => s.split('\n').map(line => ' '.repeat(spaces) + line).join('\n')
export function generateSource(doc, language = doc.language ?? 'python') {
  const log = trace(doc)
  ensure(!log.error, log.error)
  ensure(typeof language === 'string' && own(languages, language), uiText("Unknown export language",'Неизвестный язык экспорта'))
  doc = {...doc, operations:doc.operations.map(displayStep)}
  const active = doc.operations.filter(op => op.enabled !== false)
  const has64 = active.some(op => op.kind.endsWith('Base64'))
  const c = language === 'c'
  const python = language === 'python'
  const comment = python ? '# ' : '// '
  const lines = [comment + 'ReverseMaxxing · fixed input bytes, raw output on stdout']
  const data = literal(log.input, language)
  if (python) {
    lines.push('import sys')
    if (has64) lines.push('import base64')
    lines.push('', 'data = ' + data)
  } else if (c) {
    lines.push('#include <stdio.h>', '#include <stdlib.h>', '#include <string.h>', '#include <ctype.h>', '')
    const updates = active.some(op => op.kind !== 'check')
    if (has64) lines.push('static const char alphabet[] = "' + alphabet + '";')
    if (active.some(op => op.kind === 'check')) lines.push(validateUTF8)
    if (updates) lines.push('enum { capacity = 1048576 };', 'static unsigned char output[capacity];',
      'static size_t used;', 'static void emit(unsigned char b) {',
      '    if (used >= capacity) exit(1);', '    output[used++] = b;', '}')
    lines.push('', 'int main(void) {', '    static unsigned char data[' + (updates ? 'capacity' : '') + '] = ' + data + ';',
      '    size_t n = ' + log.input.length + ';')
  } else {
    lines.push('use std::io::{self, Write};')
    if (has64) lines.push('const ALPHABET: &[u8] = b"' + alphabet + '";')
    lines.push('', 'fn main() {', '    let ' + (active.some(op => op.kind !== 'check') ? 'mut ' : '') +
      'data: Vec<u8> = ' + data + ';')
  }
  doc.operations.forEach((op, index) => {
    const pad = python ? '' : '    '
    lines.push('', pad + comment + (index + 1) + '. ' + title(op) + (op.enabled === false ? ' (off)' : ''))
    if (op.enabled === false) return
    if (python) lines.push(pythonStep(op))
    else if (!c) lines.push(indent(rustStep(op), 4))
    else if (op.kind === 'check') lines.push('    if (!valid(data, n)) return 1;')
    else lines.push('    {', '        used = 0;', indent(cStep(op).join('\n'), 8),
      '        n = used;', '        memcpy(data, output, n);', '    }')
  })
  lines.push('')
  if (python) lines.push('sys.stdout.buffer.write(data)')
  else if (c) lines.push('    return fwrite(data, 1, n, stdout) == n ? 0 : 1;', '}')
  else lines.push('    io::stdout().write_all(&data).unwrap();', '}')
  return lines.join('\n') + '\n'
}

const shapes = {
  pipeline:'M4 4h6v6H4z M14 14h6v6h-6z M7 10v7h7 M10 7h7v7',
  add:'M12 5v14 M5 12h14',
  up:'M5 14l7-7 7 7', down:'M5 10l7 7 7-7',
  remove:'M4 6h16 M9 6V3h6v3 M6 6l1 14h10l1-14 M10 10v6 M14 10v6',
  undo:'M4 4v6h6 M4 10l3-3a8 8 0 1 1 0 11',
  redo:'M20 4v6h-6 M20 10l-3-3a8 8 0 1 0 0 11',
  open:'M3 18V5h7l2 3h8v3 M3 19h16l3-8H6z',
  download:'M12 3v12 M7 10l5 5 5-5 M4 16v4h16v-4',
  copy:'M8 8h12v12H8z M4 15V4h11',
  code:'M7 6l-6 6 6 6 M17 6l6 6-6 6 M14 3l-4 18',
  bytes:'M4 6h16 M4 12h10 M4 18h13',
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  save:'M4 4h13l3 3v13H4z M8 4v6h8V4 M8 20v-6h8v6'
}
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  path.setAttribute('d', shapes[name])
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.append(path)
  return svg
}
function el(tag, className, ...children) {
  const node = document.createElement(tag)
  if (className) node.className = 'rfp-' + className
  node.append(...children)
  return node
}
function labeled(node, label) {
  node.setAttribute('aria-label', label)
  node.title = label
  return node
}
function mark(key, node) {
  node.dataset.pipeline = key
  return node
}
function action(name, label, fn, small = false) {
  const b = labeled(el('button', small ? 'icon' : ''), label)
  b.type = 'button'
  if (name) b.append(icon(name))
  if (!small) b.append(label)
  b.onclick = fn
  return b
}
function options(node, values, selected) {
  node.replaceChildren(...Object.entries(values).map(([value, label]) => new Option(label, value)))
  node.value = selected
}
function selector(label, values, selected, fn) {
  const node = labeled(el('select'), label)
  options(node, values, selected)
  node.onchange = () => fn(node.value)
  return node
}
const size = bytes => bytes.length.toLocaleString('ru-RU') + uiText(" B",' Б')
const serial = index => String(index + 1).padStart(2, '0')
function excerpt(bytes) {
  if (!bytes.length) return uiText("Empty",'Пусто')
  const sample = bytes.subarray(0, 100)
  let value
  try {
    value = new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(sample, {stream:sample.length < bytes.length})
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)) value = undefined
  } catch { /* Binary preview below. */ }
  return (value === undefined ? formatBytes(sample, 'hex') : value.replace(/\n/g, '↵ ').replace(/\r/g, '␍')) +
    (sample.length < bytes.length ? '…' : '')
}

const drafts = new Map()
const currentDrafts = new Map()
export function unsavedPipelines(){
  const keys=new Set(drafts.keys())
  for(const [key,unsaved] of currentDrafts){
    if(unsaved())keys.add(key)
    else keys.delete(key)
  }
  return [...keys]
}
export function mountPipeline(host, ctx = {}) {
  const root = el('section', 'root')
  const endpoint = ctx.projectId == null ? null : '/projects/' + encodeURIComponent(ctx.projectId) + '/pipeline'
  const initial = typeof ctx.initial?.hex === 'string'
  const draftKey = ctx.projectId ?? null
  const draft = drafts.get(draftKey)
  const past = draft?.past.slice() ?? [], future = initial ? [] : draft?.future.slice() ?? []
  let doc = draft?.doc ?? example()
  let mode = draft?.mode ?? 'utf8', stage = draft?.stage ?? 'end', code = draft?.code ?? false
  let hexGroup = draft?.hexGroup ?? 1
  let backup = draft?.backup ?? null, restored = !!draft && !initial
  let disposed = false, busy = false, conflict = false
  let revision = null, saved = null, group = null, log, selectedBytes, content, cards
  const announce = reason => { if (!disposed) ctx.notify?.(reason?.message || String(reason)) }
  function run(fn) {
    try { Promise.resolve(fn()).catch(announce) } catch (e) { announce(e) }
  }
  if (initial) {
    try {
      const incoming = makePipeline(ctx.initial.hex.replace(/[ \t\r\n]+/g, ''), 'hex')
      const origin = ctx.initial.origin
      if (object(origin)) incoming.origin = origin.kind === 'bytes' || legacyKind(origin) ?
        {...origin} : {...origin, rmxInputV1:'hex'}
      if (draft) {
        backup = doc
        past.push(doc)
        if (past.length > 40) past.shift()
        announce(uiText("Opened a new selection. Undo restores the previous draft.",'Открыт новый фрагмент. «Отменить» вернёт предыдущий черновик.'))
      }
      doc = incoming
      mode = 'hex'
      hexGroup = 1
      stage = 'end'
      code = false
    } catch (e) { announce(e) }
  }
  function saveAs(name, data) {
    run(() => ctx.download(name, data))
  }
  const picker = (label, accept, handle) => {
    const input = labeled(el('input'), label)
    input.type = 'file'
    input.hidden = true
    input.accept = accept
    input.onchange = () => {
      const file = input.files[0]
      input.value = ''
      if (file) run(() => handle(file))
    }
    root.append(input)
    return input
  }
  const openFile = picker(uiText("Pipeline file",'Файл конвейера'), '.json,application/json', async file => {
    ensure(file.size <= 100 * MAX_BYTES, uiText("Project must be 100 MiB or smaller",'Размер проекта не должен превышать 100 МиБ'))
    const source = JSON.parse(strictText(new Uint8Array(await file.arrayBuffer())).replace(/^\uFEFF/, ''))
    ensure(file.size <= 16 * MAX_BYTES || (object(source) && portable(source)), uiText("Pipeline JSON must be 16 MiB or smaller",'Размер JSON конвейера ограничен 16 МиБ'))
    const value = importPipeline(source)
    if (disposed) return
    replaceDocument(value)
    if (portable(source)) announce(uiText("Opened only the pipeline from this project.",'Из проекта открыт только конвейер.'))
  })
  function useFile(file, bytes) {
    if (disposed) return
    ensure(bytes.length <= MAX_INPUT / 2, uiText("A single stream accepts up to 64 KiB of data",'В один поток можно загрузить до 64 КиБ данных'))
    const origin = {kind:'file', name:file.name, size:bytes.length, rmxInputV1:'hex'}
    mode = 'hex'
    stage = 'end'
    code = false
    change({...doc, data:formatBytes(bytes, 'hex').replaceAll(' ', ''), origin})
  }
  const openBytes = picker(uiText("Data file",'Файл данных'), '', async file => {
    ensure(file.size <= MAX_INPUT / 2, uiText("A single stream accepts files up to 64 KiB",'В один поток можно загрузить файл до 64 КиБ'))
    useFile(file, new Uint8Array(await file.arrayBuffer()))
  })
  const openHex = picker(uiText("Hex file",'Файл HEX'), '.hex,.txt,text/plain', async file => {
    ensure(file.size <= MAX_BYTES, uiText("Hex text files must be 1 MiB or smaller",'Текстовый файл HEX должен быть не больше 1 МиБ'))
    const data = strictText(new Uint8Array(await file.arrayBuffer())).replace(/^\uFEFF/, '')
    useFile(file, parseHex(data))
  })
  const undo = action('undo', uiText("Undo",'Отменить'), () => history(past, future), true)
  const redo = action('redo', uiText("Redo",'Повторить изменение'), () => history(future, past), true)
  const load = action('open', uiText("From project",'Из проекта'), () => sync('load'))
  const save = action('save', uiText("Save",'Сохранить'), () => sync('save'))
  save.className = 'rfp-primary'
  const exportJSON = () => saveAs('pipeline.json', JSON.stringify(doc, null, 2) + '\n')
  const status = el('span', 'status')
  status.setAttribute('role', 'status')
  const header = el('header', 'top', el('h2', 'title', icon('pipeline'), uiText("Pipeline",'Конвейер')), status,
    el('div', 'cluster', undo, redo),
    el('div', 'cluster', mark('document', action(null, uiText("Document",'Документ'), () => openDocument())),
      mark('view', action(null, uiText("View",'Вид'), () => openView()))),
    el('div', 'cluster', action('open', uiText("Open JSON",'Открыть JSON'), () => openFile.click()),
      action('download', uiText("Save JSON",'Скачать JSON'), exportJSON)))
  const versions = mark('versions',action(null,uiText("Versions",'Версии'),openHistory))
  if (endpoint) header.append(el('div', 'cluster', versions, load, save))
  const search = labeled(el('input'), uiText("Find action",'Найти действие'))
  search.type = 'search'
  search.placeholder = uiText("Find action",'Найти действие')
  const actions = el('div', 'actions')
  const library = el('aside', 'library', el('div', 'search', icon('search'), search), actions)
  const source = labeled(el('textarea', 'input'), uiText("Input data",'Входные данные'))
  source.spellcheck = false
  source.autocapitalize = 'off'
  source.placeholder = uiText("Enter data or open a file",'Введите данные или откройте файл')
  source.maxLength = MAX_INPUT * 2
  source.oninput = () => {
    const value = editText(doc.data, source.value)
    if (!shortString(value, MAX_INPUT)) {
      source.value = doc.data
      announce(uiText("Input accepts up to 131,072 characters",'Не больше 131 072 символов во входных данных'))
      return
    }
    const next = {...doc, data:value}
    if (inputMode(next) !== inputMode(doc)) next.origin = {...doc.origin, rmxInputV1:inputMode(doc)}
    change(next, source)
  }
  const sourceFormat = selector(uiText("Input format",'Формат входа'), formats, inputMode(doc), value => {
    mode = value === 'utf8' ? 'utf8' : 'hex'
    change({...doc, origin:{...doc.origin, rmxInputV1:value}})
  })
  const sourceSize = el('span', 'size')
  const sourceError = el('p', 'error')
  const originBar = el('div', 'origin')
  function renderOrigin() {
    const origin = doc.origin
    const link = sourceLink(origin)
    const file = origin?.kind === 'file' && shortString(origin.name, 255) && number(origin.size, 0, MAX_INPUT / 2)
    originBar.hidden = !link && !file
    originBar.replaceChildren()
    if (originBar.hidden) return
    const name = (link ? link.name : origin.name) || uiText("File",'Файл')
    const detail = link?.detail || origin.size + uiText(" B",' Б')
    const label = el('div', null, el('strong', null, String(name)), el('span', null, detail))
    label.title = String(name) + ' · ' + detail
    originBar.append(label)
    if (link && typeof ctx.reveal === 'function') {
      originBar.append(action(null, link.label, () => run(() => ctx.reveal(origin))))
    }
    const clear = action('remove', uiText("Detach source",'Отвязать источник'), () => {
      change({...doc, origin:{rmxInputV1:inputMode(doc)}})
    }, true)
    clear.title = uiText("Remove the link and file name, keeping the data",'Убрать ссылку и имя файла из конвейера, сохранив данные')
    originBar.append(clear)
  }
  const downloadHex = action('download', uiText("Save hex",'Скачать HEX'), () => {
    saveAs('result.hex', formatBytes(selectedBytes, 'hex', hexGroup) + '\n')
  })
  downloadHex.title = uiText("Selected step's bytes as hex text",'Байты выбранного шага как текст HEX')
  const legacyJSON = action('download', 'JSON 1.5', () => run(() => {
    saveAs('pipeline-1.5.json', JSON.stringify(exportPipeline15(doc), null, 2) + '\n')
  }))
  legacyJSON.title = uiText("Export input bytes and compatible steps for 1.5",'Экспорт входных байтов и совместимых шагов для версии 1.5')
  const legacyDraft = action('download', uiText("1.5 draft",'Черновик 1.5'), () => run(() => {
    const sourceRevision = fileRevisions.get(doc) ?? revision ?? draft?.revision ?? 0
    saveAs('pipeline-draft-1.5.json', JSON.stringify(exportDraft15(doc, sourceRevision), null, 2) + '\n')
  }))
  legacyDraft.title = uiText("Save the pipeline and revision number. Reopen with Open JSON.",'Скачать конвейер с номером версии. Открыть его можно через «Открыть JSON».')
  const exchange = el('details', 'exchange',
    el('summary', null, uiText("Hex and 1.5 files",'Файлы HEX и версия 1.5')),
    el('div', 'buttons', action('open', uiText("Open hex",'Открыть HEX'), () => openHex.click()), downloadHex, legacyJSON, legacyDraft),
    el('p', 'note', uiText("Hex preserves the selected step's bytes. A 1.5 draft includes the revision number. Reopen it using Open JSON.",'HEX сохраняет байты выбранного шага. Черновик 1.5 включает номер версии. Откройте его через «Открыть JSON».')))
  const write15=mark('store-15',action('save',uiText("Save to project as 1.5",'Сохранить в проекте как 1.5'),()=>sync('save',true)))
  const check15=mark('read-15',action('open',uiText("Check saved revision",'Проверить сохранённую версию'),async()=>{
    if(!endpoint||busy)return
    const expected=revision
    try{
      const [raw,current]=await Promise.all([ctx.api(endpoint+'?legacy=true'),ctx.api(endpoint+'-draft')])
      if(disposed)return
      ensure(raw&&current?.pipeline,uiText("No pipeline in this project yet.",'В проекте пока нет конвейера.'))
      ensure(expected===revision&&current.revision===revision&&JSON.stringify(raw)===JSON.stringify(current.pipeline),
        uiText("Revision changed. Reopen the pipeline from the project.",'Версия изменилась. Откройте конвейер из проекта ещё раз.'))
      exportPipeline15(raw)
      checkResult.textContent=uiText("Revision ",'Версия ')+current.revision+uiText(" · available in 1.5",' · доступна для 1.5')
    }catch(error){if(!disposed)checkResult.textContent=error.message}
  }))
  const checkResult=mark('check-15',el('p','note'))
  checkResult.setAttribute('role','status')
  if(endpoint)exchange.append(el('div','buttons',write15,check15),checkResult,
    el('p','note',uiText("Saving replaces the project draft. Text is converted to hex. Use a regular save for unsupported steps.",'Сохранение заменит черновик в проекте. Текст преобразуется в HEX. Для неподдерживаемых шагов доступно обычное сохранение.')))
  const recoveryText = el('span')
  const recover = action(null, uiText("Restore draft",'Вернуть черновик'), () => {
    const old = backup
    backup = doc === saved ? null : doc
    restored = true
    replaceDocument(old)
  })
  const compare = action(null, uiText("Show saved",'Показать сохранённое'), () => {
    backup = doc
    restored = false
    replaceDocument(saved)
  })
  const recovery = el('div', 'recovery', recoveryText, recover, compare)
  recovery.setAttribute('role', 'status')
  const count = el('span', 'badge')
  const stack = el('div', 'stack')
  const clean = mark('clear-steps',action(null, uiText("Remove steps",'Убрать шаги'), () => setSteps([])))
  const work = el('section', 'work', recovery,
    el('div', 'row', el('h3', null, uiText("Input data",'Входные данные')), sourceSize, sourceFormat),
    originBar, source, sourceError,
    el('div', 'row', action('open', uiText("File",'Файл'), () => openBytes.click()),
      action(null, uiText("Example",'Пример'), () => replaceDocument(example())),
      action(null, uiText("Clear",'Очистить'), () => replaceDocument(makePipeline()))), exchange,
    el('div', 'row', el('h3', null, uiText("Steps",'Шаги'), count), clean), stack)
  const stageChoice = selector(uiText("After step",'После какого шага'), {}, stage, value => {
    stage = value
    refreshView()
  })
  const resultTab = action('bytes', uiText("Data",'Данные'), () => { code = false; refreshView() })
  const codeTab = action('code', uiText("Code",'Код'), () => { code = true; refreshView() })
  const outputFormat = selector(uiText("Show as",'Показать как'), formats, mode, value => { mode = value; refreshView() })
  const groupSelector = selector(uiText("Hex groups",'Группы HEX'), {1:uiText("1 byte",'1 байт'),2:uiText("2 bytes",'2 байта'),4:uiText("4 bytes",'4 байта'),8:uiText("8 bytes",'8 байт')}, String(hexGroup), value => {
    hexGroup = Number(value)
    refreshView()
  })
  const swap = action(null, uiText("Swap order",'Сменить порядок'), () => {
    setSteps([...doc.operations, step('order', {width:hexGroup})], doc.operations.length)
  })
  swap.title = uiText("Reverse bytes within each complete group",'Добавить шаг разворота внутри каждой полной группы')
  const grouping = el('div', 'grouping', el('label', null, uiText("Hex groups",'Группы HEX'), groupSelector), swap)
  const language = selector(uiText("Code language",'Язык кода'), languages, doc.language, value => change({...doc, language:value}))
  const inspectSize = el('span', 'size')
  const info = el('p', 'note')
  const output = el('pre', 'output')
  output.tabIndex = 0
  const copy = action('copy', uiText("Copy",'Скопировать'), () => run(async () => {
    if (navigator.clipboard?.writeText) {
      try { await navigator.clipboard.writeText(content); announce(uiText("Copied",'Скопировано')); return }
      catch { /* Some WebViews expose a clipboard without permission. */ }
    }
    const text = el('textarea', 'copy')
    text.value = content
    root.append(text)
    text.select()
    const ok = document.execCommand('copy')
    text.remove()
    announce(ok ? uiText("Copied",'Скопировано') : uiText("Select the result and use the keyboard to copy it",'Выделите результат и скопируйте его с клавиатуры'))
  }))
  const name = () => 'pipeline.' + extensions[doc.language]
  const edit = action(null, uiText("Open in editor",'В редактор'), () => run(() => ctx.edit(name(), content)))
  const download = action('download', uiText("Save",'Скачать'), () => {
    if (code) saveAs(name(), content)
    // WKWebView's native document handler accepts plain lists of UInt8.
    else saveAs('result.bin', Array.from(selectedBytes))
  })
  const asText = mark('result-text', action(null, uiText("Save text",'Скачать текст'), () => saveAs('result.txt', content)))
  const beforeError = mark('previous-result', action(null, uiText("Show output before stop",'Показать данные до остановки'), () => {
    const blocked = log.rows.findIndex(row => row.error)
    if (blocked < 0) return
    stage = blocked ? String(blocked - 1) : 'input'
    code = false
    refreshView()
  }))
  const inspector = el('section', 'inspector',
    el('div', 'row', el('h3', null, uiText("Output",'Результат')), inspectSize),
    stageChoice,
    el('div', 'row', el('div', 'tabs', resultTab, codeTab), outputFormat, language),
    grouping, output, beforeError, info, el('div', 'buttons', copy, edit, asText, download))
  const layout = el('div', 'layout', library, work, inspector)
  root.append(header, layout)
  host.replaceChildren(root)

  function dialog(kind, title) {
    const box = labeled(el('dialog', kind, el('h2', null, title)), title)
    root.append(box)
    box.onclose = () => box.remove()
    return box
  }
  function openHistory() {
    if (!endpoint || busy) return
    const box = dialog('history',uiText("Pipeline versions",'Версии конвейера'))
    const status = mark('versions-status',el('p','note',uiText("Checking versions…",'Проверяю версии…')))
    status.setAttribute('role','status')
    const error = el('p','error')
    error.setAttribute('role','alert')
    const choose = mark('versions-list',labeled(el('select'),uiText("Earlier revision",'Предыдущая версия')))
    const summary = mark('version-details',el('pre','raw'))
    let serial = 0, selected = null, base = null
    const close = action(null,uiText("Close",'Закрыть'),()=>box.close())
    const download = mark('version-json',action('download',uiText("Save JSON",'Скачать JSON'),()=>{
      if (selected) saveAs('pipeline-v'+selected.revision+'.json',JSON.stringify(selected.pipeline,null,2)+'\n')
    }))
    const restore = mark('version-restore',action(null,uiText("Make current",'Сделать текущей'),async()=>{
      if (!selected || busy || conflict || base !== revision) return
      const before = doc, source = selected.revision
      busy = true
      choose.disabled = close.disabled = restore.disabled = download.disabled = true
      error.textContent = ''
      status.textContent = uiText("Saving new revision…",'Сохраняю новую версию…')
      refreshStatus()
      try {
        const result = await ctx.api(endpoint+'-history/'+source+'/restore',{
          method:'POST', body:JSON.stringify({expected_revision:base})})
        if (disposed) return
        const next = normalizePipeline(result.pipeline)
        ensure(result.revision === base+1,uiText("Check the current project revision.",'Проверьте текущую версию в проекте.'))
        if (before !== saved) backup = before
        saved = next
        revision = result.revision
        conflict = false
        replaceDocument(next)
        box.close()
        announce(uiText("Revision ",'Версия ')+source+uiText(" restored as revision ",' восстановлена как версия ')+revision+'.')
      } catch (e) {
        if (disposed) return
        if (e.status === 409) conflict = true
        status.textContent = uiText("Restore could not be confirmed.",'Восстановление не подтверждено.')
        error.textContent = e.message
        choose.disabled = close.disabled = download.disabled = false
        restore.disabled = conflict
      } finally {
        busy = false
        if (!disposed) refreshStatus()
      }
    }))
    restore.classList.add('rfp-primary')
    box.oncancel = e=>{ if(busy)e.preventDefault() }
    download.disabled = restore.disabled = choose.disabled = true
    box.append(status,choose,summary,el('p','note',
      uiText("Restoring creates a revision. You can recover unsaved edits in the editor. Project exports contain only the current document.",'При восстановлении появится новая версия. Несохранённые правки можно будет вернуть в редакторе. В экспорт проекта входит только текущий документ.')),
      error,el('div','buttons',close,download,restore))
    box.showModal()
    async function preview() {
      const ticket = ++serial
      selected = null
      download.disabled = restore.disabled = true
      summary.textContent = uiText("Opening…",'Открываю…')
      error.textContent = ''
      try {
        const result = await ctx.api(endpoint+'-history/'+Number(choose.value))
        if (disposed || !box.open || ticket !== serial) return
        ensure(result.revision===Number(choose.value),uiText("Unexpected revision number.",'Неожиданный номер версии.'))
        const value = normalizePipeline(result.pipeline)
        const excerpt = value.data.slice(0,180)+(value.data.length>180?'…':'')
        summary.textContent = [
          uiText("Language · ",'Язык · ')+value.language+uiText("    Steps · ",'    Шагов · ')+value.operations.length,
          uiText("Text tables · ",'Текстовых таблиц · ')+value.table_text.length,
          value.origin?.binary_name && uiText("Source · ",'Источник · ')+value.origin.binary_name,
          excerpt && uiText("Data\n",'Данные\n')+excerpt
        ].filter(Boolean).join('\n')
        selected = result
        download.disabled = false
        restore.disabled = conflict || base!==revision
      } catch(e) {
        if (disposed || !box.open || ticket !== serial) return
        summary.textContent = ''
        error.textContent = e.message
      }
    }
    choose.onchange = preview
    ctx.api(endpoint+'-history').then(result=>{
      if (disposed || !box.open) return
      base = result.revision
      if (!result.versions.length) {
        status.textContent = uiText("No earlier revisions. Edit and save the document in this project.",'Предыдущих версий пока нет. Измените и сохраните документ в проекте.')
        choose.hidden = summary.hidden = true
        return
      }
      status.textContent = conflict || base !== revision ?
        uiText("Project changed. Open its current revision before restoring.",'Проект изменился. Откройте его текущую версию перед восстановлением.') :
        uiText("Current revision · ",'Текущая версия ')+base+uiText(" · this computer keeps up to ",' · на этом компьютере хранится до ')+result.limit+uiText(" earlier revisions.",' предыдущих версий.')
      const format = new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short'})
      for (const row of result.versions) {
        const label = [uiText("Revision ",'Версия ')+row.revision, format.format(new Date(row.replaced*1000)),
          row.bytes.toLocaleString('ru-RU')+uiText(" B",' Б')].join(' · ')
        choose.add(new Option(label,String(row.revision)))
      }
      choose.disabled = false
      choose.focus()
      return preview()
    }).catch(e=>{ if (!disposed && box.open) {status.textContent=uiText("History unavailable.",'История недоступна.');error.textContent=e.message} })
  }

  function openDocument(index) {
    const before = doc
    const box = dialog('document', uiText("Document properties",'Свойства документа'))
    box.addEventListener('input',()=>{box.dataset.edited='true'})
    const fields = el('section', 'properties')
    const tables = el('section', 'properties')
    const labels = {}, edits = new Map()
    const raw = el('pre', 'raw')
    const format = selector(uiText("Export language",'Язык экспорта'), languages, before.language, () => {})
    const link = sourceLink(before.origin)
    const opaque = before.operations.filter(op => !known(displayStep(op))).length
    fields.append(el('p', 'note', uiText("Steps · ",'Шагов ') + before.operations.length + uiText(" · read-only ",' · только просмотр ') + opaque +
      uiText(" · table fields ",' · полей таблиц ') + before.table_text.length),
      el('label', null, uiText("Export language",'Язык экспорта'), format))
    const field = (key, label, limit) => {
      const input = mark(key, labeled(el('input'), label))
      input.value = before.origin[key]
      input.maxLength = limit * 2
      input.oninput = () => { labels[key] = input.value }
      fields.append(el('label', null, label, input))
    }
    if (link) {
      field('binary_name', uiText("File name",'Имя файла'), 255)
      if (legacyKind(before.origin)) field('function_name', uiText("Function name",'Имя функции'), 512)
      fields.append(el('p', 'note', link.detail + ' · ' + before.origin.binary_sha256),
        el('p', 'note', uiText("Changes affect only labels. The source link is preserved.",'Меняются только подписи. Ссылка на исходные данные сохраняется.')))
    } else if (before.origin?.kind === 'file' && shortString(before.origin.name, 255)) {
      field('name', uiText("File name",'Имя файла'), 255)
    }
    const preview = el('pre', 'raw')
    const text = mark('table-text', labeled(el('textarea'), uiText("Table text",'Текст таблицы')))
    text.spellcheck = false
    text.rows = 5
    text.maxLength = 65536
    const rows = Array.from({length:Math.max(1, before.operations.length, before.table_text.length)}, (_, i) =>
      serial(i) + ' · ' + (before.operations[i] ? title(before.operations[i]) : uiText("No step",'Без шага')))
    const row = mark('table-index', selector(uiText("Table field",'Поле таблицы'), rows, String(index ?? 0), showTable))
    function showTable() {
      const i = Number(row.value)
      text.value = edits.get(i) ?? before.table_text[i] ?? ''
      preview.textContent = before.operations[i] ? JSON.stringify(before.operations[i], null, 2) : ''
      preview.hidden = !before.operations[i]
    }
    text.oninput = () => {
      const i = Number(row.value)
      edits.set(i, editText(edits.get(i) ?? before.table_text[i] ?? '', text.value))
    }
    tables.append(row, preview, el('label', null, uiText("Table text",'Текст таблицы'), text),
      el('p', 'note', uiText("Text is stored separately. Editing it keeps step settings and runs no operations.",'Текст хранится отдельно от шага. Его правки не меняют параметры и не запускают операции.')))
    const tabs = el('div', 'tabs')
    function select(active) {
      const sections = [fields, tables, raw]
      sections.forEach((section, i) => {
        section.hidden = active !== i
        tabs.children[i].setAttribute('aria-pressed', String(i === active))
      })
      if (active === 1) showTable()
      if (active === 2) raw.textContent = JSON.stringify(before, null, 2)
    }
    tabs.append(action(null, uiText("Properties",'Свойства'), () => select(0)),
      mark('tables', action(null, uiText("Tables",'Таблицы'), () => select(1))), action(null, uiText("Original JSON",'Исходный JSON'), () => select(2)))
    const error = el('p', 'error')
    error.setAttribute('role', 'alert')
    const apply = mark('apply', action(null, uiText("Apply",'Применить'), () => {
      try {
        ensure(doc === before, uiText("The document changed. Open its properties again.",'Документ изменился. Откройте его свойства заново.'))
        const next = editDocument(before, {labels, tables:edits, language:format.value})
        if (next !== doc) change(next)
        box.close()
      } catch (e) { error.textContent = e.message }
    }))
    apply.className = 'rfp-primary'
    box.append(tabs, fields, tables, raw, error, el('div', 'buttons', action(null, uiText("Cancel",'Отмена'), () => box.close()), apply))
    select(index === undefined ? 0 : 1)
    box.showModal()
  }

  // The view is independent of the document. A layout GET or PUT can never
  // change the pipeline revision, its undo history or a selected byte range.
  let viewRevision = null, viewBusy = false, viewError = '', updateViewDialog = null
  let split = draft?.split ?? 54, showLibrary = draft?.showLibrary ?? true, wrap = draft?.wrap ?? true
  const currentView = () => ({mode, hex_group:hexGroup, code, library:showLibrary, split, wrap})
  function setView(view) {
    mode = view.mode
    code = view.code
    hexGroup = view.hex_group
    split = view.split
    showLibrary = view.library
    wrap = view.wrap
    layout.style.setProperty('--rf-editor', split + 'fr')
    layout.style.setProperty('--rf-result', (100 - split) + 'fr')
    library.hidden = !showLibrary
    layout.classList.toggle('rfp-no-library', !showLibrary)
    layout.classList.toggle('rfp-nowrap', !wrap)
    refreshView()
    updateViewDialog?.()
  }
  async function syncView(intent) {
    const save = intent === 'save'
    if (!endpoint || disposed || viewBusy || (save && viewRevision === null)) return
    const before = currentView()
    const beforeDoc = doc
    viewBusy = true
    viewError = ''
    updateViewDialog?.()
    try {
      const response = await ctx.api(endpoint + '-view', save ?
        {method:'PUT', body:JSON.stringify({revision:viewRevision, view:before})} : {method:'GET'})
      if (disposed) return
      ensure(number(response.revision, 0, Number.MAX_SAFE_INTEGER), uiText("Unknown layout version",'Неизвестная версия раскладки'))
      const view = response.view === null ? null : pipelineView(response.view)
      viewRevision = response.revision
      if (!save && view && beforeDoc === doc && JSON.stringify(currentView()) === JSON.stringify(before)) {
        if (intent === 'load' || (!draft && !initial && !past.length)) setView(view)
        else if (initial) setView({...view, mode:'hex', code:false, hex_group:1})
      }
      if (intent === 'load' && !view) viewError = uiText("No layout saved in this project",'В проекте нет сохранённой раскладки')
    } catch (e) {
      viewRevision = null
      viewError = e.status === 409 || /409|conflict|конфликт|измен/i.test(e.message) ?
        uiText("Revision conflict. Save your layout or load the one in the project.",'Конфликт версий. Скачайте свои настройки или загрузите раскладку проекта.') :
        uiText("Layout unavailable. Try loading again.",'Раскладка недоступна. Повторите загрузку.')
    } finally {
      viewBusy = false
      if (!disposed) updateViewDialog?.()
    }
  }
  function openView() {
    const box = dialog('view', uiText("Pipeline layout",'Раскладка конвейера'))
    const fields = el('section', 'properties')
    const set = (key, value) => setView({...currentView(), [key]:value})
    const format = mark('mode', selector(uiText("Output format",'Формат вывода'), formats, mode, value => set('mode', value)))
    const group = selector(uiText("Hex group size",'Размер группы HEX'), {1:uiText("1 byte",'1 байт'),2:uiText("2 bytes",'2 байта'),4:uiText("4 bytes",'4 байта'),8:uiText("8 bytes",'8 байт')},
      String(hexGroup), value => set('hex_group', Number(value)))
    const slider = mark('split', labeled(el('input'), uiText("Editor width",'Ширина редактора')))
    slider.type = 'range'
    slider.min = '35'
    slider.max = '70'
    slider.oninput = () => set('split', Number(slider.value))
    const ratio = el('span')
    fields.append(el('label', null, uiText("Output format",'Формат вывода'), format),
      el('label', null, uiText("Hex grouping",'Группировка HEX'), group), el('label', null, ratio, slider))
    function toggle(key, label) {
      const input = mark(key, labeled(el('input'), label))
      input.type = 'checkbox'
      input.onchange = () => set(key, input.checked)
      fields.append(el('label', null, label, input))
      return input
    }
    const lines = toggle('wrap', uiText("Wrap lines",'Переносить строки'))
    const catalog = toggle('library', uiText("Action panel",'Панель действий'))
    const sourceCode = toggle('code', uiText("Show code",'Показывать код'))
    const status = mark('view-status', el('p', 'note'))
    status.setAttribute('role', 'status')
    const save = mark('save-view', action(null, uiText("Save layout",'Сохранить раскладку'), () => syncView('save')))
    save.className = 'rfp-primary'
    const load = mark('load-view', action(null, uiText("Load from project",'Загрузить из проекта'), () => syncView('load')))
    save.hidden = load.hidden = !endpoint
    const open = picker(uiText("Layout file",'Файл раскладки'), '.json,application/json', async file => {
      try {
        ensure(file.size <= 100 * MAX_BYTES, uiText("Project must be 100 MiB or smaller",'Размер проекта не должен превышать 100 МиБ'))
        const input = JSON.parse(strictText(new Uint8Array(await file.arrayBuffer())).replace(/^\uFEFF/, ''))
        if (box.open) setView(importPipelineView(input))
      } catch (e) { status.textContent = e.message }
    })
    const controls = el('div', 'buttons', action(null, uiText("Reset",'Сбросить'), () => setView(defaultView)),
      action(null, uiText("Open layout",'Открыть вид'), () => open.click()),
      action(null, uiText("Save layout file",'Скачать вид'), () => saveAs('pipeline-view.json',
        JSON.stringify({format:'rmx-pipeline-view-v1', view:currentView()}, null, 2) + '\n')), load)
    const close = mark('close-view', action(null, uiText("Close",'Закрыть'), () => box.close()))
    box.append(fields, controls, open,
      el('p', 'note', uiText("Open layout reads only display settings from a JSON or project file.",'«Открыть вид» загружает только раскладку из отдельного JSON или файла проекта.')),
      status, el('div', 'buttons', close, save))
    updateViewDialog = () => {
      format.value = mode
      group.value = String(hexGroup)
      lines.checked = wrap
      catalog.checked = showLibrary
      sourceCode.checked = code
      slider.value = String(split)
      ratio.textContent = uiText("Editor width · ",'Ширина редактора · ') + split + '%'
      save.disabled = viewBusy || viewRevision === null
      load.disabled = viewBusy
      status.textContent = !endpoint ? uiText("Local preferences. Save the layout file to transfer it.",'Локальные настройки. Скачайте вид для переноса.') :
        viewBusy ? uiText("Loading…",'Загрузка…') : viewError || (viewRevision ? uiText("Revision ",'Версия ') + viewRevision : uiText("Layout has not been saved",'Раскладка ещё не сохранена'))
    }
    const update = updateViewDialog
    box.addEventListener('close', () => { if (updateViewDialog === update) updateViewDialog = null })
    update()
    box.showModal()
  }

  function refreshStatus() {
    undo.disabled = !past.length
    redo.disabled = !future.length
    save.disabled = busy || revision === null || conflict
    versions.disabled = busy
    load.disabled = busy
    write15.disabled = save.disabled
    check15.disabled = busy || !revision
    if(busy)checkResult.textContent=''
    clean.disabled = !doc.operations.length
    status.textContent = busy ? uiText("Syncing…",'Синхронизация…') : conflict ? uiText("Revision conflict",'Конфликт версий') :
      !endpoint ? (past.length || draft || initial ? uiText("Draft",'Черновик') : uiText("No project",'Без проекта')) : revision === null ? uiText("Offline",'Нет связи') :
      (doc === saved ? uiText("Revision ",'Версия ') + revision : revision === 0 ? uiText("Unsaved",'Не сохранён') : uiText("Changes pending",'Есть изменения'))
    status.classList.toggle('rfp-error', conflict)
    status.title = conflict ? uiText("Load the current project revision. You can save your draft as JSON.",'Загрузите текущую версию из проекта. Черновик можно скачать в JSON.') :
      uiText("This draft lasts until the app closes. Save manually. The JSON contains input data and source details.",'Черновик хранится до закрытия приложения. Сохранение вручную. JSON содержит входные данные и сведения об источнике.')
    const canRestore = backup && backup !== doc
    const imported = fileRevisions.get(doc)
    recovery.hidden = !conflict && !canRestore && !(restored && doc !== saved) && imported === undefined
    recoveryText.textContent = conflict ? uiText("The project has another revision. From project loads it and keeps a copy of your draft.",'В проекте другая версия. «Из проекта» загрузит её и оставит копию черновика.') :
      canRestore ? uiText("Earlier draft available",'Доступен предыдущий черновик') : imported !== undefined ? uiText("Draft from file · revision ",'Черновик из файла · версия ') + imported :
      uiText("Restored local draft",'Восстановлен локальный черновик')
    recover.hidden = !canRestore
    compare.hidden = !saved || doc === saved || conflict || !!canRestore
  }

  async function sync(intent, legacy=false) {
    if (!endpoint || busy || (intent === 'save' && (conflict || revision === null))) return
    const before = doc
    const previousRevision = revision ?? draft?.revision
    group = null
    busy = true
    refreshStatus()
    try {
      const response = legacy ?
        await ctx.api(endpoint+'-draft?legacy=true',{method:'PUT', body:JSON.stringify(exportDraft15(before,revision))}) :
        await ctx.api(endpoint, intent === 'save' ?
          {method:'PUT', body:JSON.stringify({revision, pipeline:before})} : {method:'GET'})
      if (disposed) return
      ensure(number(response.revision, 0, Number.MAX_SAFE_INTEGER), uiText("Unknown project version",'Неизвестная версия проекта'))
      const fromProject = response.pipeline === null ? null : normalizePipeline(response.pipeline)
      revision = response.revision
      conflict = false
      if (intent === 'start' && draft && !initial) {
        const unchanged = fromProject && JSON.stringify(fromProject) === JSON.stringify(before)
        saved = unchanged ? before : fromProject
        conflict = !unchanged && (draft.conflict || (draft.revision !== null && draft.revision !== revision))
        if (conflict && previousRevision != null && !fileRevisions.has(before)) fileRevisions.set(before, previousRevision)
        if (conflict) announce(uiText("Project changed. Your draft is still in the editor.",'Проект изменился. Ваш черновик остался в редакторе.'))
        return
      }
      if (intent === 'save') {
        saved = before
        fileRevisions.delete(before)
        restored = false
        if (doc === before) backup = null
        if (legacy && fromProject && JSON.stringify(before)!==JSON.stringify(fromProject)) {
          if (doc === before) {
            backup = before
            replaceDocument(fromProject)
          }
          saved = fromProject
          announce(uiText("Saved 1.5 draft in project.",'В проекте сохранён черновик 1.5.'))
          return
        }
        announce(doc === before ? uiText("Pipeline saved",'Конвейер сохранён') : uiText("Saved earlier revision. New changes are pending.",'Сохранена предыдущая версия. Есть новые изменения.'))
      } else if (before !== doc || (intent === 'start' && initial)) {
        if (fromProject) {
          // A pending read must never replace newer local edits or an explicit selection.
          saved = fromProject
          announce(uiText("This project contains a pipeline. Select From project to open it.",'В проекте есть конвейер. Нажмите «Из проекта», чтобы его открыть.'))
        }
      } else if (fromProject) {
        if (intent === 'load' && doc !== saved) {
          backup = doc
          if (previousRevision != null && !fileRevisions.has(backup)) fileRevisions.set(backup, previousRevision)
        }
        saved = fromProject
        replaceDocument(fromProject, intent === 'start')
      } else if (intent === 'load') announce(uiText("No pipeline saved in this project",'В проекте пока нет сохранённого конвейера'))
    } catch (e) {
      if (intent === 'save' && (e.status === 409 || /409|conflict|revision|измен|конфликт|верси[яи]/i.test(e.message))) {
        conflict = true
        announce(uiText("Project changed. Save the draft as JSON, then select From project to load the latest revision.",'Проект изменился. Скачайте черновик в JSON и откройте свежую версию через «Из проекта».'))
      } else announce(e)
    } finally {
      busy = false
      if (!disposed) refreshStatus()
    }
  }

  function listActions() {
    actions.replaceChildren()
    let section
    const query = search.value.trim().toLowerCase()
    for (const [kind, {title, group, hint}] of catalog) {
      if (!(title + ' ' + hint).toLowerCase().includes(query)) continue
      if (section !== group) {
        section = group
        actions.append(el('h4', null, group))
      }
      const button = action(null, title, () => {
        if (doc.operations.length >= MAX_STEPS) return announce(uiText("Up to 64 steps per pipeline",'До 64 шагов в одном конвейере'))
        const op = step(kind)
        if (kind === 'slice') op.length = Math.min(8, log.result?.length ?? 8)
        if (kind === 'toHex' || kind === 'toBase64' || kind === 'toDecimal') mode = 'utf8'
        setSteps([...doc.operations, op], doc.operations.length)
      })
      button.dataset.kind = kind
      button.title = hint
      button.append(icon('add'))
      actions.append(button)
    }
    if (!section) actions.append(el('p', 'note', uiText("No results",'Ничего не найдено')))
  }
  search.oninput = listActions
  listActions()

  function replaceDocument(next, first = false) {
    stage = 'end'
    code = false
    mode = inputMode(next) === 'utf8' ? 'utf8' : 'hex'
    if (first) { doc = next; render() }
    else change(next, undefined, true)
  }
  function change(next, input, opened = false) {
    if (!opened && fileRevisions.has(doc)) fileRevisions.set(next, fileRevisions.get(doc))
    if (!input || input !== group) {
      past.push(doc)
      if (past.length > 40) past.shift()
    }
    group = input
    future.length = 0
    doc = next
    if (input) refresh()
    else render()
  }
  function history(from, to) {
    if (!from.length) return
    group = null
    to.push(doc)
    const oldMode = inputMode(doc)
    doc = from.pop()
    if (oldMode !== inputMode(doc)) mode = inputMode(doc) === 'utf8' ? 'utf8' : 'hex'
    stage = 'end'
    render()
  }
  root.addEventListener('focusout', () => { group = null })
  root.addEventListener('keydown', event => {
    if (event.target.closest('dialog')) return
    if (event.isComposing || event.altKey || !(event.ctrlKey || event.metaKey)) return
    if (event.code === 'KeyZ' && event.target !== search) {
      event.preventDefault()
      if (event.shiftKey) history(future, past)
      else history(past, future)
    }
    if (event.code === 'KeyS') {
      event.preventDefault()
      if (!endpoint || event.shiftKey) exportJSON()
      else if (!save.disabled) sync('save')
      else announce(uiText("This project cannot be written. Save your draft as JSON.",'Проект недоступен для записи. Черновик можно скачать в JSON.'))
    }
  })

  function setSteps(operations, reveal) {
    stage = 'end'
    const next = {...doc, operations}
    // When a 1.5 table belongs to a step it must move with that step. A
    // differently sized table_text list is opaque and carried verbatim.
    if (doc.table_text.length && doc.table_text.length === doc.operations.length) {
      next.table_text = operations.map(op => doc.table_text[doc.operations.indexOf(op)] ?? '')
    }
    if (inputMode(next) !== inputMode(doc)) next.origin = {...doc.origin, rmxInputV1:inputMode(doc)}
    change(next)
    if (reveal !== undefined) cards[reveal].box.scrollIntoView({block:'nearest'})
  }
  function move(from, to) {
    if (to < 0 || to >= doc.operations.length || from === to) return
    const next = doc.operations.slice()
    next.splice(to, 0, ...next.splice(from, 1))
    setSteps(next, to)
  }
  function patch(index, key, value, input) {
    const operations = doc.operations.slice()
    operations[index] = key === 'width' && operations[index].op === 'permutation' ?
      step('order', {width:value, enabled:operations[index].enabled}) : {...operations[index], [key]:value}
    if (key === 'enabled' && value && displayStep(operations[index]) !== operations[index]) {
      delete operations[index].enabled
    }
    change({...doc, operations}, input)
  }
  function fields(index, op) {
    const wrap = el('div', 'fields')
    const field = (key, label, max, choices) => {
      let control
      if (choices) {
        const selected = ['number', 'string'].includes(typeof op[key]) ? String(op[key]) : ''
        control = selector(label, choices, selected, v => patch(index, key, max ? Number(v) : v))
      } else {
        control = labeled(el('input'), label)
        if (max) {
          control.type = 'number'
          control.min = key === 'count' ? 1 : 0
          control.max = max
        } else {
          control.spellcheck = false
          control.maxLength = 1024
        }
        control.value = ['string','number'].includes(typeof op[key]) ? op[key] : ''
        control.oninput = () => patch(index, key, max && control.value !== '' ? Number(control.value) : control.value, control)
      }
      wrap.append(el('label', null, label, control))
    }
    switch (op.kind) {
      case 'slice': field('start', uiText("Start",'Начало'), MAX_BYTES); field('length', uiText("Length",'Длина'), MAX_BYTES); break
      case 'repeat': field('count', uiText("Repeats",'Повторы'), 256); break
      case 'order': field('width', uiText("Group",'Группа'), 8, {2:uiText("2 bytes",'2 байта'), 4:uiText("4 bytes",'4 байта'), 8:uiText("8 bytes",'8 байт')}); break
      case 'lines': field('style', uiText("Line breaks",'Переносы'), null, {LF:'LF', CRLF:'CRLF'}); break
      case 'replace': field('find', uiText("Find",'Найти')); field('value', uiText("Replace with",'Заменить на')); break
    }
    return wrap
  }
  function card(raw, index) {
    const op = displayStep(raw)
    const box = el('article', 'step')
    const active = known(op)
    const show = () => { stage = String(index); code = false; refreshView() }
    const heading = action(null, title(op), show)
    heading.className = 'rfp-heading'
    heading.title = active ? catalog.get(op.kind).hint : uiText("Saved settings are in the step details",'Сохранённые параметры можно посмотреть в сведениях о шаге')
    const up = action('up', uiText("Move step up",'Шаг выше'), () => move(index, index - 1), true)
    const down = action('down', uiText("Move step down",'Шаг ниже'), () => move(index, index + 1), true)
    const remove = action('remove', uiText("Remove step",'Удалить шаг'), () => setSteps(doc.operations.filter((_, i) => i !== index)), true)
    up.disabled = index === 0
    down.disabled = index === doc.operations.length - 1
    const controls = el('div', 'row', el('span', 'num', serial(index)), heading)
    if (active) {
      const toggle = labeled(el('input'), uiText("Enable step",'Включить шаг'))
      toggle.type = 'checkbox'
      toggle.checked = op.enabled !== false
      toggle.onchange = () => patch(index, 'enabled', toggle.checked)
      controls.append(toggle)
    }
    controls.append(up, down, remove)
    box.append(controls)
    if (active) {
      const params = fields(index, op)
      if (params.childElementCount) box.append(params)
    } else {
      box.append(el('code', 'inert', JSON.stringify(op).slice(0, 180)),
        mark('details', action(null, uiText("Step details",'Сведения о шаге'), () => openDocument(index))))
    }
    const preview = action(null, uiText("Show result of step ",'Показать результат шага ') + (index + 1), show)
    preview.className = 'rfp-preview'
    box.append(preview)
    stack.append(box)
    return {box, preview}
  }
  function render() {
    renderOrigin()
    source.value = doc.data
    sourceFormat.value = typeof inputMode(doc) === 'string' ? inputMode(doc) : ''
    language.value = doc.language
    stack.replaceChildren()
    cards = doc.operations.map(card)
    if (!cards.length) stack.append(el('p', 'empty', uiText("Choose an action to add your first step.",'Выберите действие, чтобы добавить первый шаг.')))
    stageChoice.replaceChildren(new Option(uiText("Result",'Итог'), 'end'), new Option(uiText("Input data",'Входные данные'), 'input'),
      ...doc.operations.map((op, i) => new Option(serial(i) + ' · ' + title(op), String(i))))
    count.textContent = String(cards.length)
    refresh()
  }
  function refresh() {
    refreshStatus()
    log = trace(doc)
    sourceSize.textContent = log.input ? size(log.input) : ''
    sourceError.hidden = !log.inputError
    sourceError.textContent = log.inputError || ''
    cards.forEach(({box, preview}, i) => {
      const row = log.rows[i]
      box.classList.toggle('rfp-failed', !!row.error)
      box.classList.toggle('rfp-off', !!(row.blocked || row.skipped))
      if (row.bytes) {
        preview.replaceChildren(el('span', null, (row.skipped ? uiText("Skipped · ",'Пропущен · ') : '') + excerpt(row.bytes)),
          el('span', 'size', size(row.bytes)))
      } else preview.textContent = row.error || uiText("Waiting for previous step",'Ожидание предыдущего шага')
    })
    refreshView()
  }

  function refreshView() {
    stageChoice.value = stage
    cards.forEach(({box}, i) => box.classList.toggle('rfp-current', stage === String(i)))
    const row = stage === 'end' ? log.result : stage === 'input' ? log.input : log.rows[Number(stage)]?.bytes
    selectedBytes = row
    content = undefined
    let reason = row ? '' : log.error
    try {
      if (row) {
        const until = stage === 'end' ? doc.operations.length : stage === 'input' ? 0 : Number(stage) + 1
        content = code ? generateSource({...doc, operations:doc.operations.slice(0, until)}) : formatBytes(row, mode, hexGroup)
      }
    } catch (e) { reason = e.message }
    resultTab.setAttribute('aria-pressed', String(!code))
    codeTab.setAttribute('aria-pressed', String(code))
    outputFormat.hidden = code
    outputFormat.value = mode
    grouping.hidden = code || mode !== 'hex'
    groupSelector.value = String(hexGroup)
    swap.disabled = stage !== 'end' || doc.operations.length >= MAX_STEPS || hexGroup === 1 ||
      !row?.length || row.length % hexGroup !== 0
    language.hidden = !code
    inspectSize.textContent = row ? size(row) : ''
    const clipped = content?.length > PREVIEW_LIMIT
    const limit = clipped && /[\uD800-\uDBFF]/.test(content[PREVIEW_LIMIT - 1]) ? PREVIEW_LIMIT - 1 : PREVIEW_LIMIT
    output.textContent = clipped ? content.slice(0, limit) + '…' : content ?? reason
    output.classList.toggle('rfp-error', !!reason)
    beforeError.hidden = !!row || !log.input
    asText.hidden = code
    asText.disabled = content === undefined
    copy.disabled = content === undefined
    edit.hidden = !code || typeof ctx.edit !== 'function'
    edit.disabled = content === undefined
    download.disabled = !row || (code && content === undefined)
    downloadHex.disabled = !row
    download.title = code ? name() : uiText("Save raw bytes",'Скачать байты без форматирования')
    download.replaceChildren(icon('download'), code ? '.' + extensions[doc.language] : '.bin')
    info.textContent = (clipped ? uiText("Preview truncated. Copy includes all text. ",'Показано начало. Копируется весь текст. ') : '') +
      (code ? uiText("Code includes input bytes and all steps up to the selected result.",'Код включает входные байты и шаги до выбранного результата.') :
        uiText("Copy uses the selected representation. A .bin file contains the selected step's bytes.",'«Скопировать» берёт выбранное представление. Файл .bin содержит байты выбранного шага.'))
  }

  render()
  setView(currentView())
  if (endpoint) sync('start').then(() => syncView('start'))
  const pending=()=>!!(backup || (doc !== saved && (past.length || draft || initial || conflict)))
  currentDrafts.set(draftKey,()=>pending()||!!root.querySelector('.rfp-document[open][data-edited]'))
  return {destroy() {
    if (disposed) return
    currentDrafts.delete(draftKey)
    if (pending()) {
      drafts.set(draftKey, {doc, mode, code, stage, hexGroup, split, showLibrary, wrap, backup, past:past.slice(), future:future.slice(),
        conflict:conflict || (revision === null && !!draft?.conflict), revision:revision ?? draft?.revision ?? null})
    }
    else drafts.delete(draftKey)
    disposed = true
    root.remove()
    past.length = future.length = 0
  }}
}
