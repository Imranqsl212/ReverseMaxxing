// SPDX-License-Identifier: MIT
// Only the fixed examples defined in this file are compiled or run.
import assert from 'node:assert/strict'
import {test} from 'node:test'
import {spawnSync} from 'node:child_process'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {
  exportDraft15, exportPipeline15, formatBytes, generateSource, importPipeline, makePipeline,
  editDocument, editText, importPipelineView, normalizePipeline, pipelineView, readBytes, sourceLink, step, trace
} from '../port/independent/web/pipeline.js'

function sample(data, ...operations) {
  return {...makePipeline(data), operations:operations.map(op => typeof op === 'string' ? step(op) : op)}
}
function text(doc) {
  const log = trace(doc)
  assert.equal(log.error, undefined)
  return formatBytes(log.result, 'utf8')
}

test('1.5 display names and table notes edit independently of opaque operations', () => {
  const old = {operations:[{op:'permutation',value:0,table:[0,2,1,3]}], data:'00 01\n02 03', language:'c',
    origin:{kind:'buffer',binary_sha256:'1'.repeat(64),binary_name:'museum',function_address:'0x12',
      function_name:'ticket',operation_id:'old'},table_text:['one\r\ntwo','untouched\r\n']}
  const doc = importPipeline({expected_revision:12,pipeline:old})
  const edited = editDocument(doc, {language:'rust',labels:{function_name:'сумма',binary_name:'музей'},
    tables:new Map([[0,'1 0 3 2'], [3,'extra']])})
  assert.equal(edited.operations, old.operations)
  assert.equal(trace(edited).result, undefined)
  assert.deepEqual(exportDraft15(edited), {expected_revision:12,pipeline:{...old,language:'rust',
    origin:{...old.origin,function_name:'сумма',binary_name:'музей'}, table_text:['1 0 3 2','untouched\r\n','','extra']}})
  assert.deepEqual(exportPipeline15(doc), old)
  assert.equal(editDocument(doc,{tables:new Map([[3,'']])}), doc)
  assert.throws(() => editDocument(doc,{labels:{function_address:'0x10'}}))
  assert.throws(() => editDocument(doc,{labels:{function_name:'x'.repeat(513)}}))
  assert.throws(() => editDocument(doc,{tables:new Map([[64,'too far']])}))
  assert.throws(() => editDocument(doc,{tables:new Map([[1,'x'.repeat(32769)]])}))
})

test('view preferences constrain all fields and cannot carry pipeline data', () => {
  const view = {mode:'hex',hex_group:2,code:false,library:true,wrap:true,split:35}
  assert.deepEqual(pipelineView(view), view)
  const portable = {format:'rmx-portable-project-v2',layout:{rmxPipelineViewV1:{revision:999,view}},pipeline:sample('unused')}
  assert.deepEqual(importPipelineView(portable), view)
  assert.throws(() => importPipelineView({...portable,layout:{}}))
  assert.deepEqual(importPipelineView({format:'rmx-pipeline-view-v1',view}), view)
  for (const invalid of [{mode:'raw'}, {hex_group:3}, {library:null}, {wrap:'false'}, {code:1}, {split:71},
    {split:35.5}, {data:'x'}, {operations:[]}]) assert.throws(() => pipelineView({...view,...invalid}))
})

test('editing textarea content preserves line endings on unchanged portions', () => {
  assert.equal(editText('A\r\nB\rC\n', 'A\nb\nC\n'), 'A\r\nb\rC\n')
  assert.equal(editText('A\r\nB', 'A\nB!'), 'A\r\nB!')
  assert.equal(editText('A\r\nB', 'A\nB'), 'A\r\nB')
  assert.equal(editText('A\r\nB', ''), '')
})

test('UTF-8 preserves Unicode, the byte order mark and embedded zeros', () => {
  for (const string of ['', 'á', '\ufeffкино 👋\0', 'e\u0301', 'Привет, Бишкек!']) {
    assert.equal(formatBytes(readBytes(string, 'utf8'), 'utf8'), string)
  }
  assert.throws(() => readBytes('\udc00', 'utf8'), /Unicode/)
  assert.throws(() => formatBytes(Uint8Array.of(255), 'utf8'), /UTF-8/)
  assert.equal(text(sample('\ufeff  A  ', 'trim')), '\ufeff  A')
})

test('round trip all byte values, chunk boundaries and empty input', () => {
  for (const length of [0, 1, 2, 3, 256, 8193, 12287, 12288, 12289, 24581]) {
    const bytes = Uint8Array.from({length}, (_, i) => i % 256)
    for (const mode of ['hex', 'base64', 'decimal']) {
      const repr = formatBytes(bytes, mode)
      assert.deepEqual(readBytes(repr, mode), bytes)
      if (mode === 'base64') assert.equal(repr, Buffer.from(bytes).toString('base64'))
    }
  }
  assert.deepEqual(readBytes('a B\t0c 4F\n','hex'), Uint8Array.of(171,12,79))
  assert.deepEqual(readBytes(' 1 , 02\t003,\n255 ', 'decimal'), Uint8Array.of(1,2,3,255))
  assert.equal(formatBytes(readBytes(' YQ==\r\n', 'base64'), 'utf8'), 'a')
})

test('invalid representation never produces a partial result', () => {
  for (const [mode, invalid] of Object.entries({
    hex:['0', '0x11', '1z', 'A\nBC', '12💚', 'A\u00a0B'],
    decimal:['256','3.1','1, ,2','01,',',2','1 -2','\t,','1e2','0000','1\u00a02'],
    base64:['*','QQ', 'A===', 'AB==', 'QQ=A', '--__', 'YQ==\f'],
    unknown:['x']
  })) for (const data of invalid) {
    const doc = {...makePipeline(data, mode), operations:[step('reverse')]}
    const log = trace(doc)
    assert.ok(log.inputError)
    assert.equal(log.result, undefined)
    assert.deepEqual(log.rows, [{blocked:true}])
    assert.throws(() => generateSource(doc))
  }
})

test('all conversion steps keep intermediate bytes available', () => {
  const doc = sample('A©', 'toHex','fromHex','toDecimal','fromDecimal','toBase64','fromBase64','check')
  const log = trace(doc)
  assert.deepEqual(log.rows.map(row => formatBytes(row.bytes, 'utf8')),
    ['41 C2 A9','A©','65 194 169','A©','QcKp','A©','A©'])
  assert.equal(text(sample('A\nB 0\tc', 'fromHex','toHex')), 'AB 0C')
  assert.equal(text(sample('1 2, 255', 'fromDecimal','toHex')), '01 02 FF')
  assert.equal(text(sample('  A \t B\r\n C  ', 'trim', step('lines',{style:'CRLF'}))), 'A \t B\r\n C')
  assert.equal(text(sample('1\r\n2\r3\n4','lines')), '1\n2\n3\n4')
  assert.equal(text(sample('ABC ABC', step('replace', {find:'ABC', value:'$& $$'}))), '$& $$ $& $$')
  assert.equal(text(sample('эээ', step('replace', {find:'ээ', value:'Я'}))), 'Яэ')
})

test('byte steps are ordered, nonmutating, skippable and stop at the first error', () => {
  const doc = sample('abcdef',step('slice',{start:1,length:4}), 'order','reverse','repeat')
  assert.deepEqual(trace(doc).rows.map(row => formatBytes(row.bytes,'utf8')), ['bcde','cbed','debc','debcdebc'])
  assert.equal(formatBytes(trace(doc).input,'utf8'), 'abcdef')
  assert.equal(text(sample('12345678',step('order',{width:4}))), '43218765')
  assert.equal(text(sample('a',step('slice',{start:2, length:1}))), '')
  assert.equal(text(sample('a',step('slice',{start:0, length:0}))), '')
  const broken = sample('abc', 'reverse', 'order', 'repeat')
  const log = trace(broken)
  assert.match(log.error, /Шаг 2/)
  assert.equal(log.result, undefined)
  assert.equal(formatBytes(log.rows[0].bytes,'utf8'), 'cba')
  assert.ok(log.rows[2].blocked)
  broken.operations[1].enabled = false
  assert.equal(text(broken), 'cbacba')
  assert.ok(trace(broken).rows[1].skipped)
  const utf = trace(sample('я', step('slice',{length:1}), 'check'))
  assert.match(utf.error, /UTF-8/)
  assert.equal(formatBytes(utf.rows[0].bytes,'hex'), 'D1')
})

test('opaque older steps preserve fields, never run, including disabled or misleading names', () => {
  const old = JSON.parse('{"operations":[{"kind":"reverse","enabled":false,"__proto__":{"x":1}},{"format":"rmx.format/1","kind":"future","extra":[{},null]}],"data":"a","language":"rust","origin":{"kind":"data","source":123},"table_text":["old"]}')
  const doc = normalizePipeline(old)
  const result = trace(doc)
  assert.match(result.error, /как данные/)
  assert.equal(result.result, undefined)
  assert.ok(result.rows[1].blocked)
  assert.deepEqual(JSON.parse(JSON.stringify(doc)), old)
  assert.equal(Object.prototype.x, undefined)
  for (const lang of ['python', 'rust', 'c']) assert.throws(() => generateSource(doc, lang))
  assert.throws(() => step('toString'))
  assert.throws(() => normalizePipeline({...old, unknown:true}))
  assert.throws(() => normalizePipeline({...old, table_text:[false]}))
  assert.throws(() => normalizePipeline({...old, origin:[]}))
  assert.throws(() => normalizePipeline({...old, language:'constructor'}))
  assert.throws(() => normalizePipeline({...old, operations:new Array(65).fill({})}))
  assert.throws(() => normalizePipeline({...old, operations:[null]}))
  assert.throws(() => makePipeline('💚'.repeat(131073)))
  assert.equal(trace(makePipeline('💚'.repeat(131072))).input.length, 4 * 131072)
})

const oldOrigin = {kind:'buffer', binary_sha256:'ab'.repeat(32), binary_name:'museum',
  function_name:'print_ticket', function_address:'0x401a', operation_id:'note-1'}
const oldPipeline = {
  operations:[{op:'reverse',value:0,table:[]}], data:'41 42\n43', language:'rust',
  origin:oldOrigin, table_text:['']
}
test('1.5 draft, API response and portable project keep the original dictionary and byte order', () => {
  for (const source of [oldPipeline, {expected_revision:12,pipeline:oldPipeline},
    {format:'rmx-portable-project-v1',name:'Tickets',binaries:[],pipeline:oldPipeline},
    {revision:6,pipeline:oldPipeline}, {format:'rmx-portable-project-v2',name:'Tickets',
      binaries:[{name:'ignored'}],pipeline:oldPipeline}]) {
    const doc = importPipeline(source)
    assert.equal(text(doc), 'CBA')
    assert.match(generateSource(doc), /data\.reverse\(\)/)
    assert.deepEqual(JSON.parse(JSON.stringify(doc)), oldPipeline)
  }
  for (const data of ['414243', '41 42 43', '0x41, 0x42, 0x43', '\\x41\\x42\\x43']) {
    assert.equal(text(importPipeline({operations:[{op:'reverse'}], data})), 'CBA')
    assert.equal(text(importPipeline({operations:[], data})), 'ABC')
  }
  assert.equal(text(makePipeline('414243')), '414243')
  assert.ok(trace({...oldPipeline,data:'0x41, 0xZZ'}).inputError)
  assert.throws(() => importPipeline({format:'unknown',pipeline:oldPipeline}))
  assert.throws(() => importPipeline({revision:12,pipeline:null}))
})

test('unsupported 1.5 steps block output and keep table text, origin and unknown fields', () => {
  for (const raw of [{op:'future',table:[1],value:2},{op:'reverse',extra:true},{...step('repeat'),op:'future'},
    {op:'reverse',value:1}, {op:'reverse',table:[1]}, {op:'reverse',enabled:'no'}]) {
    const old = {...oldPipeline,operations:[...oldPipeline.operations, raw],table_text:['','plain text']}
    const doc = importPipeline(old)
    const log = trace(doc)
    assert.equal(log.result, undefined)
    assert.equal(formatBytes(log.rows[0].bytes,'utf8'), 'CBA')
    assert.match(log.rows[1].error, /как данные/)
    assert.throws(() => generateSource(doc))
    // A recognised old dictionary with unused fields may be transferred
    // losslessly even if the editor declines to preview the step.
    if (raw.op === 'reverse' && (raw.value === 1 || raw.table?.[0] === 1)) {
      assert.deepEqual(exportPipeline15(doc), old)
    } else assert.throws(() => exportPipeline15(doc))
    assert.deepEqual(JSON.parse(JSON.stringify(doc)), old)
  }
})

test('1.5 export represents compatible byte steps only and never silently strips source information', () => {
  const local = exportPipeline15(sample('ABC', 'reverse'))
  assert.deepEqual(local, {...oldPipeline,data:'414243',origin:null,language:'python',table_text:[]})
  assert.equal(text(importPipeline(local)), 'CBA')
  assert.deepEqual(exportPipeline15(oldPipeline), oldPipeline)
  assert.equal(exportPipeline15(makePipeline('Билет')).data, Buffer.from('Билет').toString('hex').toUpperCase())
  assert.throws(() => exportPipeline15(sample('ABC','repeat')))
  assert.throws(() => exportPipeline15(sample('ABC',step('reverse',{enabled:false}))))
  assert.throws(() => exportPipeline15(makePipeline('é'.repeat(32769))))
  assert.throws(() => exportPipeline15({...local,origin:{...oldOrigin,extra:42}}))
  assert.throws(() => exportPipeline15({...local,origin:{kind:'bytes',offset:0,length:1}}))
})

test('HEX grouping changes only display and can be read back across chunk boundaries', () => {
  assert.equal(formatBytes(Uint8Array.of(10,11,12,13,14),'hex',2), '0A0B 0C0D 0E')
  const bytes = Uint8Array.from({length:16385}, (_,i) => i % 256)
  for (const width of [1,2,4,8]) {
    const text = formatBytes(bytes, 'hex', width)
    assert.equal(text.split(' ').length, Math.ceil(bytes.length / width))
    assert.deepEqual(readBytes(text,'hex'), bytes)
  }
  assert.throws(() => formatBytes(bytes,'hex',3))
})

const grouped15 = {...oldPipeline, data:'41 42 43 44 45 46 47 48',
  operations:[{op:'permutation', value:0, table:[3,2,1,0,7,6,5,4]}], table_text:['3 2 1 0 7 6 5 4']}
test('only standard 1.5 byte groups can be previewed and edited', () => {
  assert.equal(text(grouped15), 'DCBAHGFE')
  for (const width of [2,4,8]) {
    const doc = sample('abcdefgh', step('order', {width}))
    const legacy = exportPipeline15(doc)
    assert.deepEqual(trace(legacy).result, trace(doc).result)
    assert.deepEqual(exportPipeline15(importPipeline(legacy)), legacy)
  }
  const incomplete = {...grouped15, data:'41424344'}
  assert.match(trace(incomplete).error, /длиной таблицы/)
  assert.throws(() => generateSource(incomplete))
  assert.deepEqual(exportPipeline15(incomplete), incomplete)
  assert.throws(() => exportPipeline15(sample('ABC', 'order')))
  assert.throws(() => exportPipeline15(sample('xy'.repeat(2049), 'order')))
})

test('1.5 drafts preserve source revision, incomplete input, opaque entries and table text', () => {
  const opaque = {...grouped15, operations:[{op:'permutation',value:0,table:[1,2,0]}],
    table_text:['one\ntwo'], data:'41 42 43'}
  assert.equal(trace(opaque).result, undefined)
  assert.throws(() => generateSource(opaque))
  for (const pipeline of [oldPipeline, grouped15, opaque, {...opaque, data:'0x41 0x'}]) {
    const draft = {expected_revision:52, pipeline}
    const reopened = importPipeline(JSON.parse(JSON.stringify(draft)))
    assert.deepEqual(exportDraft15(reopened), draft)
    assert.deepEqual(exportDraft15(reopened, 7), {...draft,expected_revision:7})
  }
  assert.throws(() => importPipeline({expected_revision:-1,pipeline:oldPipeline}))
  assert.throws(() => exportDraft15(oldPipeline,1.5))
})

test('origin links separate file offsets from older function addresses', () => {
  const bytes = {kind:'bytes',binary_sha256:'12'.repeat(32),binary_name:'tickets',offset:30,length:3}
  assert.deepEqual(sourceLink(bytes), {name:'tickets',detail:'0x1e – 0x20 · 3 Б',label:'К смещению'})
  assert.equal(sourceLink({...bytes,offset:0,length:1}).detail,'0x0 · 1 Б')
  for (const kind of ['scalar','buffer']) {
    const link = sourceLink({...oldOrigin,kind})
    assert.equal(link.label, 'К функции')
    assert.match(link.detail,/print_ticket · 0x401a/)
  }
  for (const origin of [null, {kind:'file'}, {...bytes,offset:-1}, {...bytes,offset:0.5},
    {...bytes,length:0}, {...bytes,binary_sha256:'xxx'}, {...oldOrigin,function_address:'123'},
    {...bytes,offset:Number.MAX_SAFE_INTEGER}, {...oldOrigin,kind:'other'}]) {
    assert.equal(sourceLink(origin), null)
  }
})

test('invalid parameters, oversized step, oversized history and explosive string growth stop early', () => {
  for (const op of [
    step('order',{width:3}), step('repeat',{count:0}), step('repeat',{count:257}), step('repeat',{count:2.5}),
    step('repeat',{count:'12'}), step('slice',{start:-1}), step('lines',{style:'other'}),
    step('replace',{find:''}), step('replace',{value:[]}), step('check',{enabled:'no'})
  ]) assert.ok(trace(sample('a',op)).error)
  assert.match(trace(sample('a'.repeat(4097), step('repeat',{count:256}))).error, /1 МиБ/)
  assert.match(trace(sample('a'.repeat(131072), step('replace',{find:'a',value:'b'.repeat(1024)}))).error, /1 МиБ/)
  assert.match(trace(sample('a'.repeat(4096), step('repeat',{count:256}), ...Array(8).fill('check'))).error, /8 МиБ/)
})

const fixture = sample(' hello, мир! \t', 'trim', step('replace', {find:'мир', value:'Бишкек'}),
  step('lines',{style:'CRLF'}), 'check', 'toHex', 'fromHex', 'toBase64', 'fromBase64',
  'toDecimal', 'fromDecimal', 'repeat', 'order', 'reverse', step('slice',{start:1, length:6}),
  step('repeat',{enabled:false}))
test('exports describe each actual operation with literals, no source text interpolation', () => {
  const strings = sample('sample "<em>data</em>" 🌙', step('replace',{find:'sample', value:'test <demo> $&'}))
  for (const language of ['python','rust','c']) {
    const program = generateSource(fixture, language)
    assert.match(program, /15\. Повторить \(off\)/)
    assert.match(program, /stdout/)
    assert.match(program, /[aA][lL][pP][hH][aA][bB][eE][tT]|base64/)
    assert.ok(!program.includes('Бишкек'))
    assert.doesNotMatch(generateSource(strings, language), /sample|<demo>|<em>/)
  }
  assert.throws(() => generateSource(fixture,'unknown'))
})

for (const [language, tool, args] of [
  ['python', 'python3', ['-B','-c','import ast, sys; ast.parse(sys.stdin.read())']],
  ['c', 'clang', ['-std=c11','-fsyntax-only','-Wall','-Wextra','-Werror','-xc','-']],
  ['rust', 'rustfmt', ['--edition','2021','--emit','stdout']]
]) test(language + ' export syntax when a parser is available', t => {
  for (const doc of [fixture, makePipeline(), sample('hello', 'check'),
    sample('abc'.repeat(40),step('replace',{find:'abc'.repeat(10),value:''}),step('slice',{length:0}))]) {
    const result = spawnSync(tool, args, {input:generateSource(doc, language), encoding:'utf8'})
    if (result.error?.code === 'ENOENT') return t.skip(tool + ' unavailable')
    assert.equal(result.status, 0, result.stderr)
  }
})

// Compare stdout as raw bytes. An expected literal catches mistakes shared by
// the JS preview and a generated implementation, including newline changes.
const examples = [
  ['reopened 1.5 HEX input', oldPipeline, 'CBA'],
  ['reopened 1.5 grouped bytes', grouped15, 'DCBAHGFE'],
  ['UTF-8, CRLF, replacement and repeat',
    sample(' \tБилет 1\r\nБилет 2\nБилет 3\r🎟  ', 'trim', 'check',
      step('replace',{find:'Билет', value:'Музей'}), step('lines',{style:'CRLF'}),
      step('repeat',{count:3}), 'check'),
    'Музей 1\r\nМузей 2\r\nМузей 3\r\n🎟'.repeat(3)],
  ['HEX output',
    sample('A•Я', 'toHex'), '41 E2 80 A2 D0 AF'],
  ['HEX input and decimal output',
    sample('0 0\t0a 6F\n80 fF', 'fromHex', 'toDecimal'), '0 10 111 128 255'],
  ['decimal input and byte slice',
    sample('065, 0, 128 255, 90', 'fromDecimal', step('slice',{start:1,length:3})), [0,128,255]],
  ['Base64 output with one padding byte',
    sample('Hello', 'toBase64'), 'SGVsbG8='],
  ['Base64 input and output with two padding bytes',
    sample('Q UJD\r\nRA==', 'fromBase64', 'toBase64'), 'QUJDRA=='],
  ['Base64 input with a longer text and a disabled step',
    sample('SGVsbG8sIHdvcmxkIQ==', 'fromBase64', 'check', step('repeat',{enabled:false})), 'Hello, world!'],
  ['groups, reverse and selection',
    sample('abcdefgh', step('order',{width:4}), 'reverse', step('slice',{start:1,length:5})), 'fghab'],
  ['empty result and LF',
    sample('x\r\nx', 'lines', step('replace',{find:'x',value:''}), 'trim'), '']
]

for (const [language, candidates] of [
  ['python',['python3']], ['c',['clang','gcc','cc']], ['rust',['rustc']]
]) test(language + ' export stdout matches the JS pipeline on fixed examples', t => {
  const tool = candidates.find(name => spawnSync(name, ['--version'], {timeout:5000}).status === 0)
  if (!tool) return t.skip(candidates.join(' / ') + ' unavailable')
  const dir = mkdtempSync(join(tmpdir(), 'rmx-pipeline-'))
  t.after(() => rmSync(dir, {recursive:true, force:true}))
  const run = (command, args, input) => {
    const process = spawnSync(command, args, {cwd:dir, input, timeout:15000, maxBuffer:256 * 1024})
    assert.ifError(process.error)
    assert.equal(process.status, 0, process.stderr.toString() || process.signal || command)
    return process.stdout
  }
  for (const [i, [name, doc, expected]] of examples.entries()) {
    const result = trace(doc)
    assert.equal(result.error, undefined, name)
    const bytes = Buffer.from(result.result)
    assert.deepEqual(bytes, Buffer.from(expected), name)
    const source = generateSource(doc, language)
    if (language === 'python') {
      assert.deepEqual(run(tool, ['-I','-S','-B','-'], source), bytes, name)
    } else {
      const binary = join(dir, 'example-' + i + (process.platform === 'win32' ? '.exe' : ''))
      const flags = language === 'c' ? ['-std=c11','-Wall','-Wextra','-Werror','-x','c'] :
        ['--edition=2021','--crate-name','pipeline_example']
      run(tool, [...flags, '-', '-o', binary], source)
      assert.deepEqual(run(binary, []), bytes, name)
    }
  }
})

// Exercise the editor hand-off as well as the independently runnable sources.
// The editor console displays a UTF-8 rendering of the output bytes.
test('Python export opens as a bounded editor lesson', t => {
  const python = ['python3','python'].find(name => spawnSync(name, ['-IBS','-c',
    'import sys;sys.exit(sys.version_info < (3,10))'], {timeout:5000}).status === 0)
  if (!python) return t.skip('Python 3.10+ unavailable')
  const payload = examples.map(([,doc]) => generateSource(doc, 'python'))
  const program = [
    'import sys,json',
    'sys.path.insert(0,"port/independent")',
    'from service.scripts import run',
    'print(json.dumps([run(code,"") for code in json.load(sys.stdin)]))'
  ].join('\n')
  const check = spawnSync(python,['-IBS','-X','utf8','-c',program],{
    cwd:new URL('../',import.meta.url),input:JSON.stringify(payload),timeout:10000,encoding:'utf8'
  })
  assert.equal(check.status,0,check.stderr)
  const outputs = JSON.parse(check.stdout)
  examples.forEach(([name,,expected],index)=>{
    assert.deepEqual(outputs[index],{exit_code:0,stderr:'',stdout:Buffer.from(expected).toString('utf8')},name)
  })
})
