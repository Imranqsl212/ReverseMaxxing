const uiText=(en,ru)=>globalThis.document?.documentElement?.lang==='en'?en:ru
// SPDX-License-Identifier: MIT
// ReverseMaxxing local source editor. The host supplies the execution environments.
const sessions=new Map()
const runtimes={py:'CPython 3.11',lua:'Lua 5.4',js:'QuickJS',c:'Clang · C',cpp:'Clang · C++',java:'Java · int',rust:'Rust · i32'}
const examples={
  py:'import math\nnumbers = [int(x) for x in input().split()]\nprint(math.prod(numbers) + 35)\n',
  js:'const value = Number(readLine());\nconsole.log(value + 35);\n',
  lua:'local value = io.read("*n")\nprint(value + 35)\n',
  c:'#include <stdio.h>\nint main(void) {\n    int value;\n    if (scanf("%d", &value) == 1) printf("%d\\n", value + 35);\n    return 0;\n}\n',
  cpp:'#include <iostream>\nint main() {\n    int value;\n    if (std::cin >> value) std::cout << value + 35 << std::endl;\n    return 0;\n}\n',
  rust:'use std::io;\nfn main() {\n    let mut line = String::new();\n    io::stdin().read_line(&mut line).unwrap();\n    println!("{}", line.trim().parse::<i32>().unwrap() + 35);\n}\n',
  java:'import java.util.Scanner;\nclass Main {\n    public static void main(String[] args) {\n        System.out.println(new Scanner(System.in).nextInt() + 35);\n    }\n}\n'
}
// Use exactly the stock examples. Never run the user's open documents.
export async function checkExamples(run,signal,report) {
  const ids={py:'python',js:'javascript',lua:'lua',c:'c',cpp:'cpp',java:'java',rust:'rust'}
  for(const [lang,id] of Object.entries(ids)){
    if(signal.aborted)return
    report(id,'running')
    try{
      const value=await run(lang,examples[lang],'65\n',signal)
      if(signal.aborted)return
      report(id,value.exit_code===0 && value.stdout.trim()==='100'?'ok':'failed')
    }catch{
      if(signal.aborted)return
      report(id,'failed')
    }
  }
}
const fileLimit=4*1024*1024
const bundleLimit=16*1024*1024
const tabLimit=64
const ticketPrograms=["# Museum tickets · prices in cents\nadults = int(input())\nchildren = int(input())\n\nsubtotal = adults * 300 + children * 150\ndiscount = 0\nif adults + children >= 5:\n    discount = 200\n\ntotal = subtotal - discount\nprint(total)\n", "# Билеты в музей · цены в центах\nadults = int(input())\nchildren = int(input())\n\nsubtotal = adults * 300 + children * 150\ndiscount = 0\nif adults + children >= 5:\n    discount = 200\n\ntotal = subtotal - discount\nprint(total)\n"]
const languages=new Map()
function define(id,label,extensions,words,comment='//') {
  languages.set(id,{id,label,extensions:extensions.split(' '),keywords:new Set(words.split(' ')),comment})
}
const flow='if else while for do continue break return switch case default try catch finally throw '
const types='int short long float double bool boolean char byte void unsigned signed string String static const public private protected final class struct enum interface '
define('py','Python','py pyw pyi rpy cpy gyp gypi','if elif else while for continue break return def class global nonlocal in is and or not lambda yield pass with raise from try except finally import as assert async await del match case','#')
define('js','JavaScript','js mjs cjs jsx es6',flow+'var let const function class this new extends super static export import from of in typeof instanceof delete async await yield')
define('ts','TypeScript','ts tsx mts cts',flow+types+'var let function this new extends super export import from of in typeof instanceof delete async await yield type readonly keyof infer number any unknown')
define('c','C','c h',flow+types+'extern register auto inline sizeof typedef union volatile restrict goto')
define('cpp','C++','cpp cc cxx hpp hh hxx',flow+types+'auto namespace using this new delete operator typename template constexpr override virtual inline friend noexcept nullptr sizeof typedef union')
define('rust','Rust','rs rlib',flow+'fn let mut impl pub crate mod type use where extern as self trait struct enum match const unsafe ref async await move in dyn loop u8 u16 u32 u64 i8 i16 i32 i64 usize isize f32 f64 str bool')
define('lua','Lua','lua','and break do else elseif end false for function goto if in local nil not or repeat return then true until while','--')
define('go','Go','go',flow+'package import func var const struct type interface defer go range select chan map int int64 uint uint64 byte string bool error')
define('java','Java','java jav',flow+types+'abstract extends implements package import throws native super synchronized this new instanceof null')
define('swift','Swift','swift',flow+types+'let var func import in guard defer as extension protocol async await internal throws where self init mutating throws')
define('kt','Kotlin','kt kts',flow+types+'val var fun object in is when as import package this by companion')
define('cs','C#','cs',flow+types+'using namespace get set override new this base var foreach in async await')
define('sql','SQL','sql','select from where on group by order having as and or not count sum distinct limit with recursive union left right join inner outer desc asc case when then else end values insert into update delete create table primary key','--')
define('json','JSON','json jsonl','',null)
define('text',uiText("Text",'Текст'),'txt md log','',null)

const startsFor=text=>{
  if(text.length>fileLimit){
    // Avoid a growable array with millions of boxed offsets in large text.
    let count=1
    for(let at=text.indexOf('\n');at!==-1;at=text.indexOf('\n',at+1))count++
    const indexes=new Uint32Array(count)
    let i=1
    for(let at=text.indexOf('\n');at!==-1;at=text.indexOf('\n',at+1))indexes[i++]=at+1
    return indexes
  }
  const indexes=[0]
  for(let at=text.indexOf('\n');at!==-1;at=text.indexOf('\n',at+1))indexes.push(at+1)
  return indexes
}
function upperBound(indexes,value) {
  let left=0,right=indexes.length
  while(left<right){
    const mid=(left+right)>>>1
    if(indexes[mid]<=value)left=mid+1
    else right=mid
  }
  return left
}
const rowAt=(doc,offset)=>upperBound(doc.starts,offset)-1
const lineAt=(doc,row)=>doc.source.slice(doc.starts[row],row+1<doc.starts.length?doc.starts[row+1]-1:undefined)
const ext=name=>name.split('.').pop().toLowerCase()
export function languageOf(name,source=''){
  const suffix=ext(name)
  const known=[...languages.values()].find(spec=>spec.extensions.includes(suffix))
  if(known)return known.id
  if(name.toLowerCase()==='jakefile')return 'js'
  const firstLine=source.slice(0,256).split('\n',1)[0]
  if(/^#!.*\bpython[0-9.-]*(\s|$)/.test(firstLine))return 'py'
  if(/^#!.*\bnode(\s|$)/.test(firstLine))return 'js'
  return 'text'
}
const alias=id=>id==='python'?'py':id==='javascript'?'js':id
const defaultIndent=id=>id==='js'||id==='lua'?'2':'4'
const basename=name=>String(name||'').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069:]/g,'').trim()
const utf8Bytes=s=>new TextEncoder().encode(s).length
const size=n=>n>=1048576?(n/1048576).toFixed(1)+uiText(" MiB",' МиБ'):n>=1024?(n/1024).toFixed(1)+uiText(" KiB",' КиБ'):n+uiText(" B",' Б')
const normalize=s=>s.replace(/\r\n?/g,'\n')

// Only explicit choices need a separate save. A language inferred from a
// renamed extension and the default indentation can be reconstructed on open.
function settingsOf(file) {
  return JSON.stringify([
    languageOf(file.name)===file.language?null:file.language,
    file.indent===defaultIndent(file.language)?null:file.indent,file.wrap,file.firstLine
  ])
}
// Bind native save destinations to live tabs. Duplicated names, imports,
// projects and newly restored tabs must never inherit another tab's file.
const nativeIds=new WeakMap()
function nativeId(file){
  if(!nativeIds.has(file)){
    const bytes=crypto.getRandomValues(new Uint8Array(16))
    nativeIds.set(file,Array.from(bytes,n=>n.toString(16).padStart(2,'0')).join(''))
  }
  return nativeIds.get(file)
}
function makeFile(name,raw,input='',auto=false) {
  const clean=basename(name).replace(/^\.+$/,'')||'notes.txt'
  const bom=raw.startsWith('\ufeff')?'\ufeff':''
  const content=raw.slice(bom.length)
  const source=normalize(content)
  const file={name:clean,language:languageOf(clean,source),source,original:raw,saved:source,savedName:clean,
    bom,newline:content.match(/\r\n?|\n/)?.[0]||'\n',auto,input,savedInput:input,output:null,running:false,revision:0,
    templateInput:auto?input:'',inputOmitted:false,saving:false,renaming:false,
    start:0,end:0,top:0,left:0,firstLine:1,indent:null,wrap:false,undo:[],redo:[],historySize:0}
  file.savedSettings=settingsOf(file)
  return file
}
const textChanged=file=>file.source!==file.saved||file.name!==file.savedName||file.renaming
const inputChanged=file=>file.input!==file.savedInput||file.inputOmitted
const storedInput=file=>!!file.savedInput&&file.savedInput!==file.templateInput
const settingsChanged=file=>file.savedSettings!==settingsOf(file)
const changed=file=>textChanged(file)||inputChanged(file)||settingsChanged(file)
const untouchedSample=file=>file.sample==='tickets'&&file.name==='tickets.py'&&ticketPrograms.includes(file.source)&&
  file.input==='2\n3\n'&&file.language==='py'&&!file.wrap&&!file.indent&&!file.running&&!file.saving&&
  !file.output&&!file.undo.length&&!file.redo.length&&!changed(file)
export function hasTemporaryDocuments(){
  return sessions.get(null)?.files.some(file=>!untouchedSample(file))??false
}
export function unsavedEditor() {
  const files=[]
  for(const [projectId,state] of sessions){
    for(const file of state.files){
      const source=textChanged(file),input=inputChanged(file),settings=settingsChanged(file)
      if(source||input||settings||file.running||file.saving)files.push({projectId,projectName:state.projectName,
        name:file.name,running:file.running,saving:file.saving,source,input,settings})
    }
  }
  return files
}
function exportSource(file) {
  const {source,saved,original,bom,newline}=file
  if(source===saved)return original
  if(!original.includes('\r')||!original.includes('\n')||
      (newline==='\r\n'&&!/\r(?!\n)|[^\r]\n/.test(original)))return bom+source.replace(/\n/g,newline)
  // The textarea exposes only LF. Keep the untouched prefix and suffix of a
  // mixed file verbatim, including CRLF boundaries shifted by inserted lines.
  let start=0,left=saved.length,right=source.length
  while(start<left&&start<right&&saved[start]===source[start])start++
  while(left>start&&right>start&&saved[left-1]===source[right-1]){left--;right--}
  // Treat a complete replacement (at most a shared final LF) like a new
  // document in the original file's first line-ending style.
  if(!start&&(left===saved.length||left+1===saved.length&&saved[left]==='\n'))
    return bom+source.replace(/\n/g,newline)
  let rawStart=bom.length+start,rawEnd=bom.length+left
  const pairs=/\r\n/g
  for(let pair;(pair=pairs.exec(original))&&pair.index<rawEnd;){
    if(pair.index<rawStart)rawStart++
    rawEnd++
  }
  const old=original.slice(rawStart,rawEnd).matchAll(/\r\n?|\n/g)
  // Removing text between a standalone CR and LF must not collapse two
  // separate line breaks into a single CRLF when the file is reopened.
  let lastCR=original[rawStart-1]==='\r'?-1:-2
  const middle=source.slice(start,right).replace(/\n/g,(_,at)=>{
    const ending=old.next().value?.[0]??newline
    if(ending==='\r')lastCR=at
    return ending==='\n'&&lastCR===at-1?'\r\n':ending
  })
  const extraCR=lastCR===right-start-1&&original[rawEnd]==='\n'?'\r':''
  return original.slice(0,rawStart)+middle+extraCR+original.slice(rawEnd)
}
const bundleFormat='rmx-editor-documents-v1'
const integer=(n,min,max)=>Number.isSafeInteger(n)&&n>=min&&n<=max
const lineBase=n=>integer(n,1,999999999)?n:1
function uniqueName(files,name,except){
  const taken=value=>files.some(file=>file!==except&&file.name===value)
  if(!taken(name))return name
  const dot=name.lastIndexOf('.')
  const extension=dot>0&&name.length-dot<240?name.slice(dot):''
  const stem=name.slice(0,name.length-extension.length)
  for(let index=2;;index++){
    const suffix=' ('+index+')'+extension
    const prefix=stem.slice(0,255-suffix.length).replace(/[\ud800-\udbff]$/,'')
    const candidate=prefix+suffix
    if(!taken(candidate))return candidate
  }
}
function addDocument(files,file){
  file.savedName=file.name=uniqueName(files,file.name)
  file.savedSettings=settingsOf(file)
  files.push(file)
  return file
}

// A transfer is a collection of text buffers. There are no file paths, run
// settings, console output or commands in the format. Input is opt-in.
export function exportDocuments(files,active,includeInput=false){
  if(!files.length||files.length>tabLimit||!files.includes(active))throw Error(uiText("Choose 1 to 64 tabs to transfer.",'Для переноса выберите от 1 до 64 вкладок.'))
  let total=0
  const documents=files.map(file=>{
    const source=exportSource(file)
    if(!file.name||file.name.length>255||basename(file.name)!==file.name||/^\.+$/.test(file.name))
      throw Error(uiText("Rename this tab before sharing. Use up to 255 characters.",'Переименуйте вкладку перед переносом. Имя должно содержать до 255 символов.'))
    const bytes=utf8Bytes(source)
    if(bytes>fileLimit||source.includes('\0'))
      throw Error(file.name+uiText(" · Sets require UTF-8 text up to 4 MiB without null characters. Save the text separately with Save As.",' · Для набора нужен текст UTF-8 до 4 МиБ без нулевых символов. Сохраните текст отдельно через «Сохранить как…».'))
    const input=includeInput?file.input:''
    if(utf8Bytes(input)>fileLimit)throw Error(uiText("Input is larger than 4 MiB.",'Ввод превышает 4 МиБ.'))
    total+=bytes+utf8Bytes(input)
    if(total>bundleLimit)throw Error(uiText("The tab set exceeds 16 MiB.",'Набор вкладок превышает 16 МиБ.'))
    return {name:file.name,language:file.language,source,start:file.start,end:file.end,
      firstLine:file.firstLine,indent:file.indent,wrap:file.wrap,...(includeInput?{input}:{})}
  })
  const raw=JSON.stringify({format:bundleFormat,active:files.indexOf(active),documents},null,2)+'\n'
  if(utf8Bytes(raw)>bundleLimit)throw Error(uiText("The tab set exceeds 16 MiB.",'Набор вкладок превышает 16 МиБ.'))
  return raw
}
export function importDocuments(text){
  if(typeof text!=='string'||utf8Bytes(text)>bundleLimit)throw Error(uiText("Choose a JSON file up to 16 MiB.",'Нужен JSON до 16 МиБ.'))
  const doc=JSON.parse(text.replace(/^\ufeff/,''))
  if(doc?.format!==bundleFormat||!Array.isArray(doc.documents)||!integer(doc.documents.length,1,tabLimit)||
     !integer(doc.active,0,doc.documents.length-1))throw Error(uiText("Unrecognized tab set format.",'Неизвестный формат набора вкладок.'))
  const files=doc.documents.map(item=>{
    if(!item||typeof item.name!=='string'||!item.name||item.name.length>255||basename(item.name)!==item.name||
       /^\.+$/.test(item.name)||typeof item.source!=='string'||item.source.includes('\0')||
       utf8Bytes(item.source)>fileLimit||typeof (item.input??'')!=='string'||utf8Bytes(item.input??'')>fileLimit||
       !languages.has(alias(item.language)))throw Error(uiText("Check the document name, language and text.",'Проверьте имя, язык и текст документа.'))
    const file=makeFile(item.name,item.source,item.input??'')
    file.language=alias(item.language)
    file.firstLine=lineBase(item.firstLine)
    file.indent=['2','4','tab'].includes(item.indent)?item.indent:null
    file.wrap=item.wrap===true
    file.savedSettings=settingsOf(file)
    if(integer(item.start,0,file.source.length)&&integer(item.end,item.start,file.source.length)){
      file.start=item.start
      file.end=item.end
    }
    return file
  })
  return {files,active:files[doc.active]}
}
function project(ctx) {
  const key=ctx.projectId??null
  if(!sessions.has(key))sessions.set(key,{files:[],active:null,side:true,font:null})
  const state=sessions.get(key)
  if(key===null)state.projectName=uiText("No project",'Без проекта')
  else if(ctx.projectName)state.projectName=ctx.projectName
  const initial=ctx.initial
  if(initial&&typeof initial.source==='string'){
    const existing=state.files.find(file=>file.importName===basename(initial.name)&&file.importSource===initial.source&&
      file.firstLine===lineBase(initial.startLine)&&file.worksheet?.key===initial.worksheet?.key)
    if(initial.worksheet)state.side=true
    if(existing)state.active=existing
    else{
      const file=makeFile(initial.name,initial.source,typeof initial.input==='string'?initial.input:'')
      file.importName=basename(initial.name)
      file.importSource=initial.source
      if(initial.worksheet&&ctx.checkWorksheet){
        file.worksheet=initial.worksheet
        file.importInput=file.templateInput=file.input
      }
      file.firstLine=lineBase(initial.startLine)
      file.wrap=initial.wrap===true
      if(languages.has(alias(initial.language)))file.language=alias(initial.language)
      state.active=addDocument(state.files,file)
    }
  }
  if(!state.active){
    state.active=makeFile('tickets.py',uiText(...ticketPrograms),'2\n3\n',true)
    state.active.sample='tickets'
    state.files.push(state.active)
  }
  return state
}

// Scan only delimiters on offscreen lines to carry multiline strings/comments.
// No document text is interpreted as HTML, a regular expression, or a program.
function scan(line,spec,state,emit) {
  if(spec.id==='text')return ''
  const tokens=emit?/\/\*|\/\/|--|#|["'\x60]|[a-zA-Z_$][\w$]*|\b(?:0x[\da-f]+|0b[01]+|\d+(?:\.\d+)?(?:e[+-]?\d+)?)\b/gi:/\/\*|\/\/|--|#|["'\x60]/g
  let i=0
  while(i<line.length) {
    if(state){
      const end=line.indexOf(state,i)
      const next=end<0?line.length:end+state.length
      emit?.(i,next,state==='*/'?'comment':'string')
      if(end<0)return state
      state=''
      i=next
      continue
    }
    tokens.lastIndex=i
    const match=tokens.exec(line)
    if(!match)break
    const word=match[0],start=match.index
    i=tokens.lastIndex
    if(word===spec.comment){
      emit?.(start,line.length,'comment')
      break
    }
    if(word==='/*'&&spec.comment&&spec.id!=='py'){
      state='*/'
      emit?.(start,i,'comment')
      continue
    }
    if(word==='"'||word==="'"||word==='\x60'){
      const triple=spec.id==='py'&&line.startsWith(word.repeat(3),start)
      if(triple||word==='\x60'){
        state=triple?word.repeat(3):word
        i=start+state.length
      }else{
        while(i<line.length){
          const c=line[i++]
          if(c===word)break
          if(c==='\\'&&i<line.length)i++
        }
      }
      emit?.(start,i,'string')
      continue
    }
    if(!emit)continue
    let kind=''
    if(/^\d/.test(word))kind='number'
    else if(/^(true|false|null|nil|undefined|none)$/i.test(word))kind='constant'
    else if(spec.keywords.has(spec.id==='sql'?word.toLowerCase():word))kind='keyword'
    else if(/^\s*\(/.test(line.slice(i,i+50)))kind='function'
    if(kind)emit(start,i,kind)
  }
  return state
}
export function pairIndex(source,language){
  const pairs=new Map()
  const spec=languages.get(language)
  if(!spec||spec.id==='text'||source.length>256*1024||!/[()[\]{}]/.test(source))return pairs
  const stack=[]
  let state='',base=0
  for(const line of source.split('\n')){
    if(line.length>16000||pairs.size>24000)return new Map()
    let cursor=0
    function visit(end){
      while(cursor<end){
        const i=cursor++,token=line[i],pos=base+i
        if('([{'.includes(token)){
          const open={pos,token,depth:stack.length%3}
          stack.push(open)
          pairs.set(pos,open)
        }else if(')]}'.includes(token)&&stack.length){
          const open=stack.at(-1)
          if('([{'.indexOf(open.token)===')]}'.indexOf(token)){
            stack.pop()
            open.mate=pos
            pairs.set(pos,{pos,mate:open.pos,depth:open.depth})
          }
        }
      }
    }
    state=scan(line,spec,state,(from,to,kind)=>{
      if(kind==='comment'||kind==='string'){visit(from);cursor=to}
    })
    visit(line.length)
    base+=line.length+1
  }
  return pairs
}
export function wordChoices(source,offset){
  if(!integer(offset,0,source.length))return []
  const prefix=source.slice(Math.max(0,offset-96),offset).match(/[\p{L}\p{N}_$]+$/u)?.[0]
  if(!prefix||prefix.length>80||/^\d/.test(prefix))return []
  const words=new Set()
  const tokens=/[\p{L}_$][\p{L}\p{N}_$]*/gu
  for(const {0:word,index} of source.matchAll(tokens)){
    if(index!==offset-prefix.length&&word.startsWith(prefix)&&word.length>prefix.length&&word.length<=96)
      words.add(word)
    if(words.size===12)break
  }
  return [...words].map(word=>({word,start:offset-prefix.length,end:offset}))
}
export function toggleComment(source,start,end,language){
  const token=languages.get(language)?.comment
  if(!token)return null
  const from=source.slice(0,start).lastIndexOf('\n')+1
  const last=end>start&&source[end-1]==='\n'?end-1:end
  const boundary=source.indexOf('\n',last)
  const to=boundary<0?source.length:boundary
  const lines=source.slice(from,to).split('\n')
  const remove=lines.some(line=>line.trim())&&lines.every(line=>!line.trim()||line.trimStart().startsWith(token))
  const next=lines.map(line=>{
    if(!line.trim()&&lines.length>1)return line
    const body=line.trimStart(),indent=line.slice(0,line.length-body.length)
    return indent+(remove?body.slice(token.length).replace(/^ /,''):token+' '+body)
  }).join('\n')
  const caret=Math.max(from,start+next.length-(to-from))
  return [source.slice(0,from)+next+source.slice(to),start===end?caret:from,start===end?caret:from+next.length]
}
function index(file){
  file.starts=startsFor(file.source)
  file.states=['']
  file.pairs=pairIndex(file.source,file.language)
  file.multiline=/\/\*|"""|'''|\x60/.test(file.source)
}
function stateAt(file,row){
  if(!file.multiline)return ''
  const spec=languages.get(file.language)
  while(file.states.length<=row){
    const i=file.states.length-1
    file.states.push(scan(lineAt(file,i),spec,file.states[i]))
  }
  return file.states[row]
}
function matches(source,query,exact) {
  if(!query)return []
  const pattern=new RegExp(query.replace(/[.*+?^$()|[\]\\{}]/g,'\\$&'),exact?'gu':'giu')
  const positions=[]
  let result
  while((result=pattern.exec(source)))positions.push(result.index)
  return positions
}
const glyphs={
  documents:'M8 3h12v14H8zM4 7v14h12M11 8h6m-6 4h4',
  sample:'M3 5h7l2 2 2-2h7v14h-7l-2 2-2-2H3zM12 7v13',
  wrap:'M3 6h18M3 11h13a4 4 0 1 1 0 8h-5m3-3-3 3 3 3M3 16h4',
  open:'M3 17V5h6l2 3h9v3M3 19l3-8h16l-3 8Z',
  disk:'M4 3h12l5 5v13H3V3zM7 3v6h9V3M7 21v-8h10v8',
  save:'M12 3v12m-5-5 5 5 5-5M4 14v6h16v-6',
  search:'M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  panel:'M3 4h18v16H3zM15 4v16',
  run:'M6 4l13 8-13 8Z',
  plus:'M12 5v14M5 12h14',minus:'M5 12h14',
  close:'M6 6l12 12M18 6 6 18',
  edit:'M15 5l4 4M4 16 17 3a2 2 0 0 1 3 3L7 19l-4 1Z',
  terminal:'m4 5 7 7-7 7m9-1h7',
  up:'m6 15 6-6 6 6',down:'m6 9 6 6 6-6',
  file:'M5 3h10l4 4v14H5zM14 3v5h5M8 12h8m-8 4h6',
  keys:'M2 5h20v14H2zM6 9h.3M10 9h.3M14 9h.3M18 9h.3M6 12h.3M10 12h.3M14 12h.3M18 12h.3M8 15h8',
  code:'m7 6-5 6 5 6M17 6l5 6-5 6M14 4l-4 16',
  clear:'M4 7h16m-13 0v13h10V7M9 7V4h6v3'
}
function icon(name){
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  const path=document.createElementNS(svg.namespaceURI,'path')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  path.setAttribute('d',glyphs[name])
  svg.append(path)
  return svg
}
function el(tag,cls,...children) {
  const node=document.createElement(tag)
  node.className='rme-'+cls
  for(const child of children)if(child!=null&&child!==false)node.append(child)
  return node
}
const box=(cls,...children)=>el('div',cls,...children)
const label=(cls,text)=>el('span',cls,text)
function button(title,action,glyph,show=false,cls='tool'){
  const node=el('button',cls,glyph&&icon(glyph),(!glyph||show)&&label('caption',title))
  node.type='button'
  node.title=title
  node.setAttribute('aria-label',title)
  node.onclick=action
  return node
}
function field(title,tag='input'){
  const node=el(tag,'input')
  node.setAttribute('aria-label',title)
  node.placeholder=title
  node.autocomplete='off'
  node.spellcheck=false
  node.setAttribute('autocorrect','off')
  node.setAttribute('autocapitalize','off')
  return node
}
const pressed=(b,on)=>b.setAttribute('aria-pressed',String(on))

// Record splice deltas instead of keeping a full document for every keystroke.
function remember(file,next,start,end,typing) {
  const prior=file.source
  if(prior===next)return
  let left=0,tail=0
  const length=Math.min(prior.length,next.length)
  while(left<length&&prior[left]===next[left])left++
  while(length-tail>left&&prior[prior.length-tail-1]===next[next.length-tail-1])tail++
  const before=prior.slice(left,prior.length-tail)
  const after=next.slice(left,next.length-tail)
  const now=performance.now()
  const last=file.undo.at(-1)
  const group=typing&&last?.typing&&now-last.time<700&&!before&&!last.before&&
    last.offset+last.after.length===left&&after.length===1&&after!=='\n'
  if(group){
    last.after+=after
    last.to=[start,end]
    last.time=now
  }else{
    file.undo.push({offset:left,before,after,from:[file.start,file.end],to:[start,end],time:now,typing})
  }
  file.historySize+=before.length+after.length
  file.redo=[]
  while(file.undo.length>250||(file.undo.length>1&&file.historySize>fileLimit)){
    const old=file.undo.shift()
    file.historySize-=old.before.length+old.after.length
  }
}
function indentLines(source,start,end,unit,remove) {
  if(start===end&&!remove){
    const col=start-source.slice(0,start).lastIndexOf('\n')-1
    const insert=unit==='\t'?unit:unit.slice(col%unit.length)
    return [source.slice(0,start)+insert+source.slice(end),start+insert.length,start+insert.length]
  }
  const base=source.slice(0,start).lastIndexOf('\n')+1
  const lines=source.slice(base,end).split('\n')
  let change=0,first=0
  const replacement=lines.map((line,i)=>{
    if(i===lines.length-1&&start!==end&&!line)return ''
    const width=line[0]==='\t'?1:Math.min(line.match(/^ */)[0].length,unit.length)
    const delta=remove?-width:unit.length
    if(i===0)first=delta
    change+=delta
    return remove?line.slice(width):unit+line
  }).join('\n')
  return [source.slice(0,base)+replacement+source.slice(end),Math.max(base,start+first),Math.max(base,end+change)]
}

export function mountEditor(host,ctx) {
  const state=project(ctx)
  const root=box('editor')
  let doc=state.active,closed=false,exact=false,mode='',positions=[],found=-1
  let lineHeight=23,activeRow=0,renameTab=null,toClose=null
  const message=text=>{if(!closed)ctx.notify?.(text)}
  const source=field(uiText("Source code",'Исходный код'),'textarea')
  source.className='rme-source'
  source.wrap='off'
  source.setAttribute('aria-description',uiText("Tab indents. Press Escape, then Tab to leave the editor.",'Tab для отступа. Escape, затем Tab для перехода к другим элементам.'))
  const paint=box('paint'),gutter=box('gutter')
  const suggestions=box('suggestions')
  suggestions.hidden=true
  suggestions.setAttribute('role','listbox')
  suggestions.setAttribute('aria-label',uiText("Words from this document",'Слова текущего документа'))
  let words=[],choice=0,near=-1,wrapped=false,nativeWrap=false
  paint.setAttribute('aria-hidden','true')
  gutter.setAttribute('aria-hidden','true')
  const metric=label('metric','0000000000')
  metric.setAttribute('aria-hidden','true')
  const frame=box('frame',gutter,box('page',box('clip',paint),source,suggestions),metric)
  const picker=el('input','picker')
  picker.type='file'
  picker.multiple=true
  picker.hidden=true
  const tabs=box('tabs')
  const nameInput=field(uiText("File name",'Имя файла'))
  nameInput.maxLength=255
  const language=field(uiText("Language",'Язык'),'select')
  for(const [key,spec] of languages)language.append(new Option(spec.label,key))
  const add=button(uiText("New file",'Новый файл'),newFile,'plus')
  add.dataset.editorCommand='new'
  const rename=button(uiText("Rename",'Переименовать'),startRename,'edit')
  const strip=box('strip',tabs,add,nameInput,rename,language)
  nameInput.hidden=true
  const run=button(uiText("Run",'Запустить'),execute,'run',true,'run')
  const panelToggle=button(uiText("Input and output",'Ввод и вывод'),()=>togglePanel(!state.side),'panel')
  const findToggle=button(uiText("Find and replace",'Поиск и замена'),()=>setMode(mode==='find'?'':'find'),'search')
  const open=button(uiText("Open",'Открыть'),()=>picker.click(),'open',true)
  open.dataset.editorCommand='open'
  const save=button(uiText("Save",'Сохранить'),()=>download(false),'disk',true)
  const saveAs=button(uiText("Save as…",'Сохранить как…'),()=>download(true),'save')
  save.dataset.editorCommand='save'
  saveAs.dataset.editorCommand='save-as'
  function openExample(lang){
    if(!examples[lang])return
    const existing=state.files.find(file=>file.sample===lang)
    if(existing){activate(existing);return}
    const file=makeFile('sample.'+languages.get(lang).extensions[0],examples[lang],'65\n',true)
    file.sample=lang
    activate(addDocument(state.files,file))
  }
  const sample=button(uiText("Example",'Пример'),()=>openExample(doc.language),'sample',true)
  sample.title=uiText("Open an example in the selected language",'Открыть учебную вкладку для выбранного языка')
  const more=button(uiText("Documents and editing",'Документы и правка'),showOptions,'documents')
  const wrap=button(uiText("Wrap lines",'Перенос строк'),toggleWrap,'wrap')
  const tools=box('tools',el('h2','heading',icon('code'),uiText("Editor",'Редактор')),more,findToggle,wrap,panelToggle,sample,open,save,saveAs,run)
  open.title+=' · ⌘O'
  save.title+=' · ⌘S'
  saveAs.title+=' · ⇧⌘S'
  findToggle.title+=' · ⌘F'
  add.title+=' · ⌘N'
  const query=field(uiText("Find",'Найти')),sub=field(uiText("Replace with",'Заменить на')),jump=field(uiText("Line number",'Номер строки'))
  query.maxLength=512
  sub.maxLength=2048
  jump.title=uiText("Line or line and column, such as 12:4",'Строка или строка и столбец, например 12:4')
  const resultCount=label('hits','')
  const matchCase=button('Aa',()=>{exact=!exact;pressed(matchCase,exact);locate()})
  matchCase.title=uiText("Match case",'Учитывать регистр')
  pressed(matchCase,false)
  const previous=button(uiText("Previous match",'Предыдущее совпадение'),()=>seek(-1),'up')
  const next=button(uiText("Next match",'Следующее совпадение'),()=>seek(1),'down')
  const replace=button(uiText("Replace",'Заменить'),()=>substitute(false))
  const all=button(uiText("Replace all",'Заменить всё'),()=>substitute(true))
  const findBar=box('find',box('find-row',query,resultCount,matchCase,previous,next,button(uiText("Close search",'Закрыть поиск'),()=>setMode(''),'close')),
    box('find-row',sub,replace,all))
  const jumpBar=box('jump',jump,button(uiText("Go",'Перейти'),goToLine),button(uiText("Close jump box",'Закрыть переход'),()=>setMode(''),'close'))
  findBar.hidden=jumpBar.hidden=true
  const position=button(uiText("Go to line",'К строке'),()=>setMode('jump'))
  position.title=uiText("Go to line · ⌘G",'Перейти к строке · ⌘G')
  const encoding=label('format','UTF-8')
  const indent=field(uiText("Indent",'Отступ'),'select')
  for(const [title,value] of [[uiText("2 spaces",'2 пробела'),'2'],[uiText("4 spaces",'4 пробела'),'4'],[uiText("Tabs",'Табуляция'),'tab']])indent.append(new Option(title,value))
  indent.value=doc.indent||defaultIndent(doc.language)
  const scale=button(uiText("Reset zoom",'Сбросить масштаб'),()=>setSize(null))
  const help=el('dialog','dialog')
  help.setAttribute('aria-label',uiText("Editor shortcuts",'Клавиши редактора'))
  const modifier=/Mac/i.test(navigator.platform)?'⌘':'Ctrl + '
  const shortcuts=[
    [uiText("New tab",'Новая вкладка'),modifier+'N'],[uiText("Open file",'Открыть файл'),modifier+'O'],[uiText("Rename",'Переименовать'),'F2'],
    [uiText("Save",'Сохранить'),modifier+'S'],[uiText("Save as…",'Сохранить как…'),modifier+'Shift + S'],[uiText("Find and replace",'Найти и заменить'),modifier+'F'],[uiText("Go to line",'Перейти к строке'),modifier+'G'],
    [uiText("Next match",'Следующее совпадение'),'F3'],[uiText("Indent",'Увеличить отступ'),'Tab'],[uiText("Outdent",'Уменьшить отступ'),'Shift + Tab'],
    [uiText("Undo edit",'Отменить изменение'),modifier+'Z'],[uiText("Redo edit",'Вернуть изменение'),modifier+'Shift + Z'],
    [uiText("Word from document",'Слово из документа'),'Ctrl + Space'],[uiText("Comment",'Комментарий'),modifier+'/'],[uiText("Jump to matching bracket",'К парной скобке'),modifier+'Shift + \\'],
    [uiText("Wrap lines",'Перенос строк'),'Alt + Z'],[uiText("Switch tabs",'Сменить вкладку'),'Ctrl + PageUp / PageDown'],[uiText("Run",'Запустить'),modifier+'Enter']
  ]
  help.append(box('help-heading',el('h3','title',uiText("Editor shortcuts",'Клавиши редактора')),button(uiText("Close help",'Закрыть справку'),()=>help.close(),'close')),
    ...shortcuts.map(([action,keys])=>box('shortcut',label('caption',action),el('kbd','keys',keys))),
    el('p','hint',uiText("Drafts stay in this window, separate for each project. Save the files you need before closing the app.",'Черновики хранятся в памяти этого окна отдельно для каждого проекта. Сохраните нужные файлы перед закрытием приложения.')))
  const hints=button(uiText("Editor shortcuts",'Клавиши редактора'),()=>help.showModal(),'keys')
  const bottom=box('bottom',position,hints,encoding,indent,button(uiText("Decrease font size",'Уменьшить шрифт'),()=>setSize(fontSize()-1),'minus'),scale,
    button(uiText("Increase font size",'Увеличить шрифт'),()=>setSize(fontSize()+1),'plus'))
  const body=box('body',strip,findBar,jumpBar,frame,bottom)
  const stdin=field(uiText("Input data",'Входные данные'),'textarea')
  const inputSize=label('amount','')
  const status=label('status','')
  const output=box('output')
  output.setAttribute('role','log')
  output.setAttribute('aria-label',uiText("Result",'Результат'))
  output.tabIndex=0
  const exportOutput=button(uiText("Export result",'Экспорт результата'),downloadResult,'save')
  const clearOutput=button(uiText("Clear output",'Очистить вывод'),()=>{doc.output=null;renderRunner()},'clear')
  const limits=el('details','limits',el('summary','limits-title',uiText("Classroom Python · no network or files",'Учебный Python · без сети и файлов')),
    el('p','limits-copy',uiText("Supports input and output, strings, numbers, lists, loops and simple functions. Imports are limited.",'Поддерживаются ввод и вывод, строки, числа, списки, циклы и простые функции. Произвольные импорты недоступны.')))
  const io=el('aside','console',
    box('console-bar',el('h3','title',uiText("Input",'Ввод')),label('small','stdin'),inputSize,
      button(uiText("Clear input",'Очистить ввод'),()=>{stdin.value='';stdin.oninput();stdin.focus()},'clear')),
    stdin,box('console-bar',icon('terminal'),el('h3','title',uiText("Output",'Вывод')),status,exportOutput,clearOutput),output,limits)
  const content=box('layout',body,io)
  const prompt=el('dialog','dialog')
  const question=el('p','question')
  const cancel=button(uiText("Keep",'Оставить'),()=>prompt.close())
  const confirm=button(uiText("Close without saving",'Закрыть без сохранения'),()=>{const file=toClose;prompt.close();discard(file)})
  prompt.append(el('h3','title',uiText("Close tab?",'Закрыть вкладку?')),question,box('confirm',cancel,confirm))
  const options=el('dialog','dialog')
  options.setAttribute('aria-label',uiText("Documents and editing",'Документы и правка'))
  const bundlePicker=el('input','bundle')
  bundlePicker.type='file'
  bundlePicker.accept='.json,application/json'
  bundlePicker.hidden=true
  const withInput=el('input','include')
  withInput.type='checkbox'
  const includeLabel=el('label','include-label',withInput,uiText("Include input for each tab",'Включить поле ввода каждой вкладки'))
  const scope=field(uiText("Set contents",'Состав набора'),'select')
  const scopeLabel=el('label','scope',uiText("Tabs to save",'Вкладки для сохранения'),scope)
  const transferNote=el('p','transfer-note')
  transferNote.setAttribute('role','status')
  const transferError=el('p','transfer-error')
  transferError.setAttribute('role','alert')
  const packageOpen=button(uiText("Open set",'Открыть набор'),()=>{options.close();bundlePicker.click()},'open',true)
  const packageSave=button(uiText("Save set",'Сохранить набор'),downloadDocuments,'save',true)
  const snippet=button(uiText("Selection to new tab",'Выделение в новую вкладку'),copySelection)
  const comment=button(uiText("Comment lines",'Комментарий строк'),()=>{options.close();commentLines()})
  const completion=button(uiText("Document words",'Слова документа'),()=>{options.close();complete()})
  const partner=button(uiText("Jump to matching bracket",'К парной скобке'),()=>{options.close();jumpPair()})
  const lessons=box('lessons')
  for(const id of ['py','js','rust','java','lua','c','cpp']){
    const item=button(languages.get(id).label,()=>{options.close();openExample(id)})
    item.dataset.lesson=id
    lessons.append(item)
  }
  options.append(box('help-heading',el('h3','title',uiText("Documents and editing",'Документы и правка')),button(uiText("Close menu",'Закрыть меню'),()=>options.close(),'close')),
    el('h4','section',uiText("Example tabs",'Учебные вкладки')),lessons,
    el('h4','section',uiText("Edit",'Правка')),box('commands',snippet,comment,completion,partner),
    el('h4','section',uiText("Transfer tabs",'Перенос вкладок')),scopeLabel,includeLabel,transferNote,
    box('commands',packageOpen,packageSave),transferError,
    el('p','hint',uiText("JSON includes each tab's name, text and settings. Program output is excluded. Opening a set adds tabs to your existing documents.",'В JSON входят имена, текст и настройки вкладок. Вывод программы не сохраняется. Открытие набора добавит вкладки к вашим документам.')))
  root.append(tools,content,picker,prompt,help,options,bundlePicker)
  host.replaceChildren(root)

  function showOptions(){
    rememberSelection()
    withInput.checked=false
    const count=state.files.length
    scope.replaceChildren()
    scopeLabel.hidden=count<2
    if(count<=tabLimit)scope.append(new Option(uiText("All tabs · ",'Все вкладки · ')+count,'all'))
    else{
      for(let i=0;i<count;i+=tabLimit)
        scope.append(new Option(uiText("Tabs ",'Вкладки ')+(i+1)+'–'+Math.min(i+tabLimit,count)+uiText(" of ",' из ')+count,String(i)))
      scope.value=String(Math.floor(state.files.indexOf(doc)/tabLimit)*tabLimit)
    }
    scope.append(new Option(uiText("Current only · ",'Только текущая · ')+doc.name,'current'))
    updateTransfer()
    snippet.disabled=doc.start===doc.end
    comment.disabled=!languages.get(doc.language).comment
    partner.disabled=!pairNear()
    for(const item of lessons.children)pressed(item,item.dataset.lesson===doc.sample)
    options.showModal()
  }
  function transferFiles(){
    if(scope.value==='current')return [doc]
    if(scope.value==='all')return [...state.files]
    const start=Number(scope.value)
    return state.files.slice(start,start+tabLimit)
  }
  function updateTransfer(){
    const files=transferFiles()
    transferError.textContent=''
    const hints=[]
    if(state.files.length>tabLimit)hints.push(uiText("A set holds 64 tabs. Save the rest in another set.",'В наборе до 64 вкладок. Остальные сохраните отдельным набором.'))
    if(!withInput.checked&&files.some(file=>inputChanged(file)||storedInput(file)))
      hints.push(uiText("This JSON will exclude input. Replacing an earlier set will remove the input saved in that set. Tabs will stay marked until you save their input.",'Ввод не попадёт в JSON. При замене прежнего набора его ввод будет потерян. Вкладки останутся отмечены до сохранения ввода.'))
    transferNote.textContent=hints.join(' ')
    withInput.setAttribute('aria-description',transferNote.textContent)
    packageSave.disabled=files.some(file=>file.saving)
  }
  scope.onchange=withInput.onchange=updateTransfer
  function setSaving(files,value){
    for(const file of files)file.saving=value
    state.refreshTabs?.()
  }
  async function downloadDocuments(){
    const files=transferFiles()
    if(files.some(file=>file.saving))return
    let pending=false
    try{
      const keepInput=withInput.checked
      const text=exportDocuments(files,files.includes(doc)?doc:files[0],keepInput)
      const snapshots=files.map(file=>({file,original:exportSource(file),source:file.source,
        name:file.name,input:file.input,settings:settingsOf(file)}))
      const target=scope.value==='current'?'editor-tab-'+(state.files.indexOf(doc)+1)+'.json':
        scope.value==='all'?'editor-documents.json':'editor-documents-'+(Number(scope.value)/tabLimit+1)+'.json'
      options.close()
      withInput.checked=false
      pending=true
      setSaving(files,true)
      if(await ctx.download(target,text)){
        for(const {file,source,name,input,original,settings} of snapshots){
          file.original=original
          file.savedName=name
          file.saved=source
          file.savedSettings=settings
          // An export without stdin might replace the only previous copy.
          // Keep the close guard even when this input has not been edited again.
          file.inputOmitted=!keepInput&&storedInput(file)
          if(keepInput)file.savedInput=input
        }
        if(!keepInput&&files.some(inputChanged))
          message(uiText("Set saved without input. Select Include input to keep it.",'Набор сохранён без ввода. Для сохранения ввода включите его в набор.'))
      }
    }catch(e){
      const reason=e?.message||uiText("Could not save tab set.",'Не удалось сохранить набор вкладок.')
      if(options.open)transferError.textContent=reason
      else message(reason)
    }finally{
      if(pending)setSaving(files,false)
    }
  }
  bundlePicker.onchange=async()=>{
    const file=bundlePicker.files[0]
    bundlePicker.value=''
    if(!file)return
    try{
      if(file.size>bundleLimit)throw Error(uiText("The tab set exceeds 16 MiB.",'Набор вкладок превышает 16 МиБ.'))
      const text=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())
      const imported=importDocuments(text)
      if(closed)return
      // A full 64-tab transfer must fit in a fresh editor. Never remove a
      // modified example, worksheet, user document or pending save.
      if(state.files.length===1&&untouchedSample(state.files[0])&&imported.files.length===tabLimit)
        state.files.pop()
      for(const entry of imported.files)addDocument(state.files,entry)
      activate(imported.active)
      message(uiText("Tabs added · ",'Добавлено вкладок · ')+imported.files.length)
    }catch(e){message(uiText("Could not open set. ",'Не удалось открыть набор. ')+e.message)}
  }
  function copySelection(){
    const selection=getSelection()
    if(!selection)return
    options.close()
    const fragment=makeFile('selection.'+languages.get(doc.language).extensions[0],selection.source)
    fragment.language=doc.language
    fragment.firstLine=selection.startLine
    fragment.saved=fragment.original=''
    fragment.indent=doc.indent
    activate(addDocument(state.files,fragment))
  }
  function getSelection(){
    rememberSelection()
    if(doc.start===doc.end)return null
    return {source:doc.source.slice(doc.start,doc.end),startLine:doc.firstLine+rowAt(doc,doc.start)}
  }
  function commentLines(){
    rememberSelection()
    const result=toggleComment(doc.source,doc.start,doc.end,doc.language)
    if(result)edit(...result)
  }
  function pairNear(){
    const at=doc.pairs.get(doc.end)??doc.pairs.get(doc.end-1)
    return at?.mate===undefined?null:at
  }
  function jumpPair(){
    rememberSelection()
    const pair=pairNear()
    if(pair)selectRange(pair.mate)
    else message(uiText("Put the cursor next to a bracket.",'Поставьте курсор рядом со скобкой.'))
  }
  function closeSuggestions(){
    suggestions.hidden=true
    suggestions.replaceChildren()
    words=[]
    source.removeAttribute('aria-activedescendant')
  }
  function acceptWord(index){
    const word=words[index]
    if(!word)return
    closeSuggestions()
    const end=word.start+word.word.length
    edit(doc.source.slice(0,word.start)+word.word+doc.source.slice(word.end),end,end)
  }
  function showChoice(n){
    choice=(n+words.length)%words.length
    for(const [i,item] of [...suggestions.children].entries())item.setAttribute('aria-selected',String(i===choice))
    const option=suggestions.children[choice]
    source.setAttribute('aria-activedescendant',option.id)
    option.scrollIntoView({block:'nearest'})
  }
  function complete(){
    source.focus({preventScroll:true})
    rememberSelection()
    closeSuggestions()
    words=wordChoices(doc.source,doc.end)
    if(!words.length){message(uiText("No other word in this tab starts with those letters.",'Нет других слов с таким началом в этой вкладке.'));return}
    words.forEach(({word},i)=>{
      const item=button(word,()=>acceptWord(i))
      item.onmousedown=e=>e.preventDefault()
      item.setAttribute('role','option')
      item.id='rme-word-'+i
      suggestions.append(item)
    })
    suggestions.hidden=false
    const row=rowAt(doc,doc.end)
    const x=16+(doc.end-doc.starts[row])*metric.getBoundingClientRect().width/10-source.scrollLeft
    const y=14+(wrapped?(paint.children[row]?.offsetTop??0):row*lineHeight)-source.scrollTop
    suggestions.style.left=Math.max(4,Math.min(x,source.clientWidth-suggestions.offsetWidth-6))+'px'
    suggestions.style.top=Math.max(4,Math.min(y+lineHeight,source.clientHeight-suggestions.offsetHeight-4))+'px'
    showChoice(0)
  }

  function markTab(item,file){
    if(!item)return
    const dirty=changed(file)
    item.classList.toggle('rme-changed',dirty)
    item.setAttribute('aria-busy',String(file.saving))
    item.querySelector('.rme-tab').setAttribute('aria-description',file.saving?uiText("Saving",'Идёт сохранение'):
      dirty?uiText("Unsaved changes",'Есть несохранённые изменения'):'')
    item.querySelector('.rme-tool').disabled=file.saving
  }
  function renderTabs() {
    tabs.replaceChildren()
    for(const file of state.files){
      const b=button(file.name,()=>file!==doc?activate(file):source.focus(),'file',true,'tab')
      b.ondblclick=startRename
      pressed(b,file===doc)
      const item=box('tab-item',b,button(uiText("Close ",'Закрыть ')+file.name,()=>closeFile(file),'close'))
      if(file===doc)item.classList.add('rme-current')
      markTab(item,file)
      tabs.append(item)
    }
    tabs.querySelector('.rme-current')?.scrollIntoView({block:'nearest',inline:'nearest'})
    save.disabled=saveAs.disabled=doc.saving
    if(options.open)updateTransfer()
    language.value=doc.language
    encoding.textContent='UTF-8'+(doc.bom?' BOM':'')+' · '+(doc.newline==='\r\n'?'CRLF':doc.newline==='\r'?'CR':'LF')
    encoding.onmouseenter=()=>{encoding.title=encoding.textContent+' · '+size(utf8Bytes(exportSource(doc)))}
  }
  state.refreshTabs=renderTabs
  function newFile(){
    const spec=languages.get(doc.language)
    let i=1,name
    do name='draft'+(i++)+'.'+spec.extensions[0]
    while(state.files.some(file=>file.name===name))
    const file=makeFile(name,'','',true)
    state.files.push(file)
    activate(file)
  }
  function closeFile(file){
    if(file.saving){message(uiText("Wait for the save to finish.",'Дождитесь завершения сохранения.'));return}
    if(changed(file)||file.running){
      toClose=file
      const details=[textChanged(file)&&uiText("text or name",'текст или имя'),inputChanged(file)&&uiText("input",'ввод'),
        settingsChanged(file)&&uiText("settings",'настройки')].filter(Boolean)
      question.textContent=file.name+' · '+(file.running?uiText("Run output will be lost. ",'Результат запуска станет недоступен. '):'')+
        (details.length?uiText("Unsaved changes will be lost. Check ",'Несохранённые изменения будут потеряны. Проверьте ')+details.join(', ')+'.':'')
      prompt.showModal()
      cancel.focus()
    }else discard(file)
  }
  function discard(file) {
    const index=state.files.indexOf(file)
    if(index<0)return
    file.task?.abort()
    if(nativeIds.has(file))ctx.releaseDocument?.(nativeIds.get(file))
    state.files.splice(index,1)
    if(!state.files.length)newFile()
    else if(doc===file)activate(state.files[Math.min(index,state.files.length-1)])
    else renderTabs()
  }

  function startRename(){
    if(renameTab)return
    renameTab=doc
    nameInput.value=doc.name
    rename.hidden=true
    nameInput.hidden=false
    tabs.hidden=add.hidden=true
    nameInput.focus()
    nameInput.select()
  }
  function finishRename(apply){
    if(!renameTab)return
    const file=renameTab
    renameTab=null
    file.renaming=false
    const name=basename(nameInput.value)
    if(apply&&name&&!/^\.+$/.test(name)){
      if(name!==file.name){
        file.name=uniqueName(state.files,name,file)
        if(file.name!==name)message(uiText("Name already used. Tab renamed to «",'Это имя уже занято. Вкладка названа «')+file.name+'».')
        file.language=languageOf(name,file.source)
        file.sample=null
        file.revision++
        file.auto=false
        index(file)
        applyIndent()
      }
    }else if(apply)message(uiText("Enter a file name.",'Укажите имя файла.'))
    nameInput.hidden=true
    tabs.hidden=add.hidden=rename.hidden=false
    renderTabs()
    renderRunner()
    paintLines()
  }
  nameInput.oninput=()=>{
    if(renameTab)renameTab.renaming=nameInput.value!==renameTab.name
  }
  nameInput.onblur=()=>{
    if(!document.querySelector('[data-close-guard=open]'))finishRename(true)
  }
  nameInput.onkeydown=e=>{
    if(e.key==='Enter'||e.key==='Escape'){
      e.preventDefault()
      finishRename(e.key==='Enter')
      source.focus()
    }
  }
  language.onchange=()=>{
    if(doc.sample&&examples[language.value]){
      const lesson=language.value==='py'&&state.files.find(file=>file.sample==='tickets')
      if(lesson&&!state.files.some(file=>file.sample==='py'))activate(lesson)
      else openExample(language.value)
      return
    }
    doc.sample=null
    doc.language=language.value
    doc.revision++
    if(doc.auto)doc.name=uniqueName(state.files,
      doc.name.slice(0,doc.name.lastIndexOf('.')+1)+languages.get(doc.language).extensions[0],doc)
    index(doc)
    applyIndent()
    renderTabs()
    paintLines()
    renderRunner()
    source.focus()
  }
  async function openFiles(files){
    let last
    for(const file of files){
      if(closed)return
      try{
        // A single text file can use the whole transfer budget. The existing
        // 4 MiB per-document limit stays in the JSON interchange format.
        if(file.size>bundleLimit)throw Error(uiText("Text file exceeds 16 MiB.",'Размер текстового файла превышает 16 МиБ.'))
        const buffer=await file.arrayBuffer()
        if(closed)return
        const raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(buffer)
        if(raw.includes('\0'))throw Error(uiText("Choose a UTF-8 text file.",'Нужен текстовый файл UTF-8.'))
        last=makeFile(file.name,raw)
        addDocument(state.files,last)
        if(file.size>fileLimit)message(uiText("Large text opened. Save it separately with Save As.",'Большой текст открыт. Сохраняйте его отдельно через «Сохранить как…».'))
      }catch(e){
        message(file.name+' · '+(e instanceof TypeError?uiText("Choose a UTF-8 text file.",'Нужен текстовый файл UTF-8.'):e.message))
      }
    }
    if(last&&!closed)activate(last)
  }
  picker.onchange=()=>{const files=Array.from(picker.files);picker.value='';openFiles(files)}
  root.ondragover=e=>{
    if(!e.dataTransfer.types.includes('Files'))return
    e.stopPropagation();e.preventDefault()
    root.classList.add('rme-drop')
  }
  root.ondragleave=e=>{if(!root.contains(e.relatedTarget))root.classList.remove('rme-drop')}
  root.ondrop=e=>{
    root.classList.remove('rme-drop')
    if(!e.dataTransfer.files.length)return
    e.stopPropagation();e.preventDefault()
    openFiles(Array.from(e.dataTransfer.files))
  }
  async function download(saveAs){
    if(doc.saving)return
    finishRename(true)
    const file=doc,name=file.name,content=exportSource(file),snapshot=file.source
    const copyOnly=utf8Bytes(content)>bundleLimit||content.includes('\0')
    if(copyOnly&&!window.confirm(uiText("This editor opens UTF-8 text up to 16 MiB without null characters. You will need another editor to open this copy. Save it?",'Редактор открывает текст UTF-8 до 16 МиБ без нулевых символов. Эту копию можно будет открыть только в другом редакторе. Сохранить копию?')))return
    try{
      setSaving([file],true)
      const written=await ctx.download(name,content,{editorId:nativeId(file),saveAs:saveAs||copyOnly})
      // The native Save As sheet may be cancelled. Only a confirmed path/true
      // clears the indicator, and edits made while it was open stay dirty.
      if(written){
        if(copyOnly){
          message(uiText("Copy saved. Check it in another editor before closing the tab.",'Копия сохранена. Проверьте её в другом редакторе перед закрытием вкладки.'))
          return
        }
        file.original=content
        file.saved=snapshot
        file.savedName=name
        if(file.name===name&&!file.renaming&&typeof written==='string'&&written!==name&&
          written.length<=255&&basename(written)===written&&!/^\.+$/.test(written)){
          file.savedName=file.name=uniqueName(state.files,written,file)
          file.auto=false
        }
        if(settingsChanged(file)||inputChanged(file))
          message(uiText("Text saved. Use Documents and editing → Save set to keep input and settings.",'Текст сохранён. Для сохранения ввода и настроек используйте «Документы и правка» → «Сохранить набор».'))
      }
    }catch{message(uiText("Could not save file. Your text is still in this tab.",'Не удалось сохранить файл. Текст остаётся во вкладке.'))}
    finally{setSaving([file],false)}
  }
  async function downloadResult(){
    if(!doc.output)return
    const {stdout,stderr}=doc.output
    try{await ctx.download(doc.name+'.output.txt',stdout+(stdout&&stderr&&!stdout.endsWith('\n')?'\n':'')+stderr)}
    catch{message(uiText("Could not export the result.",'Не удалось экспортировать результат.'))}
  }
  function togglePanel(show){
    state.side=show
    io.hidden=!show
    content.classList.toggle('rme-wide',!show)
    pressed(panelToggle,show)
  }
  function renderWorksheet(out) {
    const {worksheet}=doc
    if(!worksheet||!ctx.checkWorksheet||!ctx.returnToCourse)return
    const fresh=out?.revision===doc.revision&&!doc.running
    const result=ctx.checkWorksheet(worksheet,doc.input,fresh?out:null)
    const back=button(uiText("Back to lesson",'К заданию'),()=>ctx.returnToCourse(worksheet))
    back.dataset.worksheet='back'
    const heading=box('example-head',el('strong','ready',worksheet.title),back)
    const detail=el('p','hint',worksheet.hint)
    const verdict=el('p','verdict',doc.running?uiText("Running…",'Выполнение…'):result.text)
    verdict.dataset.worksheet='verdict'
    verdict.dataset.state=doc.running?'running':result.state
    verdict.setAttribute('role','status')
    const example=box('worksheet',heading,detail,verdict)
    if(result.inputs&&result.inputs.join('\n')!==doc.importInput.trimEnd()){
      const inspect=button(uiText("Trace new values",'Разобрать новые числа'),()=>ctx.returnToCourse({...worksheet,inputs:result.inputs}))
      inspect.dataset.worksheet='inspect'
      example.append(inspect)
    }
    output.append(example)
  }
  function renderRunner(){
    const python=doc.language==='py'
    const runtime=ctx.runProgram&&runtimes[doc.language]
    const canRun=!!runtime||(python&&typeof ctx.run==='function')
    sample.hidden=!examples[doc.language]
    run.disabled=!doc.running&&(!canRun||!doc.source.trim())
    run.title=doc.running?uiText("Stop running",'Остановить выполнение'):canRun?uiText("Run · ⌘↵",'Запуск · ⌘↵'):uiText("This language supports editing and export",'Для этого языка доступны редактирование и экспорт')
    limits.hidden=!canRun
    if(runtime){
      const teaching=doc.language==='java'||doc.language==='rust'
      limits.querySelector('summary').textContent=runtime+(teaching?uiText(" · Classroom mode",' · Учебный режим'):' · WebAssembly')
      limits.querySelector('p').textContent=teaching?
        uiText("This teaching interpreter works without file or network access. It supports integers, strings, number arrays, if, for, while and functions. Use braces { } for blocks. ",'Учебный интерпретатор без доступа к файлам и сети. Доступны целые числа, строки, массивы чисел, if, for, while и функции. Укажите скобки { } у блоков. ')+
        (doc.language==='java'?uiText("Use Scanner for input and System.out.println for output. One class with a static main method. ",'Ввод через Scanner, вывод через System.out.println. Один класс со static main. '):
          uiText("Use io::stdin().read_line for input and println! for output. Supports i32 and a simple format string. ",'Ввод через io::stdin().read_line, вывод через println!. Поддерживаются i32 и простая строка формата. '))+
        uiText("Standard library support is limited to this example. No external dependencies. Code and input may each use 128 KiB. Up to 180,000 teaching steps.",'Стандартная библиотека за пределами примера и внешние зависимости недоступны. Код и ввод до 128 КиБ каждый. До 180 000 учебных шагов.'):
        uiText("Isolated from Mac files and the network. Virtual files are removed when the program exits. Up to 30 seconds and 256 MiB of WebAssembly memory. JavaScript reads input with readLine().",'Изолированный запуск без доступа к файлам Mac или сети. Виртуальные файлы удаляются по завершении. До 30 секунд, память WebAssembly до 256 МиБ. JavaScript использует readLine() для ввода.')
    }
    const runTitle=doc.running?uiText("Stop",'Остановить'):uiText("Run",'Запустить')
    run.querySelector('.rme-caption').textContent=runTitle
    run.setAttribute('aria-label',runTitle)
    inputSize.textContent=size(utf8Bytes(doc.input))
    exportOutput.disabled=clearOutput.disabled=!doc.output||doc.running
    output.replaceChildren()
    const out=doc.output
    renderWorksheet(out)
    if(doc.running||!out){
      status.textContent=doc.running?doc.stream?.status||uiText("Starting…",'Запуск…'):''
      status.dataset.state='idle'
      if(doc.running&&doc.stream&&(doc.stream.stdout||doc.stream.stderr)){
        if(doc.stream.stdout)output.append(el('pre','stdout',doc.stream.stdout))
        if(doc.stream.stderr)output.append(el('pre','stderr',doc.stream.stderr))
        return
      }
      const title=doc.running?uiText("Running…",'Программа работает…'):runtime|| (canRun?uiText("Classroom Python",'Учебный режим Python'):uiText("Editing and export",'Редактирование и экспорт'))
      const hint=doc.running?uiText("Results appear here.",'Результат появится здесь.'):canRun?
        (runtime?uiText("Enter input above and select Run.",'Введите данные выше и нажмите «Запустить».'):uiText("Imports are limited in classroom mode. Enter input above and select Run.",'В учебном режиме произвольные импорты недоступны. Введите данные выше и нажмите «Запустить».')): uiText("Python, JavaScript, Lua, C, C++ and Java and Rust teaching examples are available.",'Доступны Python, JavaScript, Lua, C, C++ и учебные примеры Java и Rust.')
      if(!doc.worksheet||!canRun)output.append(box('intro',el('strong','ready',title),el('p','hint',hint)))
      return
    }
    status.dataset.state=out.exit_code===0?'ok':'error'
    status.textContent=out.exit_code===null?uiText("Error",'Ошибка'):uiText("Exit code ",'Код ')+out.exit_code
    if(out.revision!==doc.revision)output.append(el('p','stale',uiText("Previous run.",'Результат предыдущего запуска.')))
    if(out.stdout)output.append(el('pre','stdout',out.stdout))
    if(out.stderr)output.append(el('pre','stderr',out.stderr))
    if(!out.stdout&&!out.stderr)output.append(el('p','hint',uiText("Program finished with no output.",'Программа завершилась без вывода.')))
  }
  stdin.oninput=()=>{
    doc.input=stdin.value
    doc.revision++
    markTab(tabs.querySelector('.rme-current'),doc)
    renderRunner()
  }
  async function execute(){
    if(doc.running){doc.task?.abort();return}
    if(closed||run.disabled||!doc.source.trim())return
    const task=new AbortController()
    doc.task=task
    const file=doc,revision=file.revision
    togglePanel(true)
    file.running=true
    const stream=file.stream={stdout:'',stderr:'',status:uiText("Starting…",'Запуск…')}
    renderRunner()
    let live=null,shown=false
    // WebKit may suspend animation frames when the window is covered.
    // Show the first chunk immediately and coalesce subsequent writes.
    function displayOutput(){
      live=null
      if(state.active!==file||closed||!file.running||task.signal.aborted)return
      shown=true
      output.replaceChildren()
      if(stream.stdout)output.append(el('pre','stdout',stream.stdout))
      if(stream.stderr)output.append(el('pre','stderr',stream.stderr))
    }
    function progress(event){
      if(closed||!file.running||task.signal.aborted)return
      if(event.phase){
        stream.status=event.phase==='compile'?uiText("Compiling…",'Компиляция…'):uiText("Running…",'Выполнение…')
        if(state.active===file)status.textContent=stream.status
        return
      }
      if(event.channel==='stdout'||event.channel==='stderr')stream[event.channel]+=event.text
      if(state.active!==file)return
      if(!shown)displayOutput()
      else if(!live)live=setTimeout(displayOutput,35)
    }
    try{
      const result=ctx.runProgram?await ctx.runProgram(file.language,file.source,file.input,task.signal,progress):
        await ctx.run(file.source,file.input)
      if(!Number.isInteger(result?.exit_code))throw Error(uiText("No exit code received.",'Не получен код завершения.'))
      file.output={stdout:String(result.stdout??''),stderr:String(result.stderr??''),exit_code:result.exit_code,revision}
    }catch(e){
      const {stdout,stderr}=stream
      file.output={stdout,stderr:(stderr?stderr+'\n':'')+(e?.message||uiText("Could not run the program.",'Не удалось запустить программу.')),exit_code:null,revision}
    }finally{
      if(live)clearTimeout(live)
      file.task=null
      file.stream=null
      file.running=false
      if(state.active===file)state.refresh?.()
    }
  }
  state.refresh=renderRunner

  // A real textarea provides IME, selection and cursor behavior. Mirror the
  // visible lines only. A resize or a font change refreshes both layers.
  function paintLine(line,row){
    const start=doc.starts[row]
    const node=box('line')
    if(row===activeRow)node.classList.add('rme-here')
    if(line.length>16000){node.textContent=line;return node}
    let cursor=0,i=upperBound(positions,start-1)
    function draw(from,to,kind){
      while(from<to) {
        const hit=positions[i]-start
        const inside=hit<=from
        const end=Number.isNaN(hit)?to:Math.min(to,inside?hit+query.value.length:hit)
        const text=line.slice(from,end)
        if(inside){
          const marked=label(i===found?'hit-current':'hit',text)
          if(kind)marked.classList.add('rme-'+kind)
          node.append(marked)
          if(end>=hit+query.value.length)i++
        }else node.append(kind?label(kind,text):text)
        from=end
      }
    }
    function append(from,to,kind){
      if(kind||!doc.pairs.size){draw(from,to,kind);return}
      let tail=from
      for(let index=from;index<to;index++){
        const pair=doc.pairs.get(start+index)
        if(!pair)continue
        draw(tail,index)
        const active=near>=0&&(near===pair.pos||near===pair.mate)
        draw(index,index+1,active?'paired':'depth-'+pair.depth)
        tail=index+1
      }
      draw(tail,to)
    }
    scan(line,languages.get(doc.language),stateAt(doc,row),(a,b,kind)=>{
      append(cursor,a)
      append(a,b,kind)
      cursor=b
    })
    append(cursor,line.length)
    return node
  }
  function paintLines(scrollOnly=false){
    if(closed)return
    const top=source.scrollTop,left=source.scrollLeft
    if(nativeWrap)return
    if(wrapped&&scrollOnly&&gutter.firstChild){
      paint.style.transform=gutter.firstChild.style.transform='translateY('+(14-top)+'px)'
      return
    }
    const first=wrapped?0:Math.max(0,Math.floor((top-14)/lineHeight)-2)
    const last=wrapped?doc.starts.length:Math.min(doc.starts.length,first+Math.ceil(source.clientHeight/lineHeight)+6)
    const nums=document.createDocumentFragment(),lines=document.createDocumentFragment()
    for(let row=first;row<last;row++){
      const n=box('num',String(row+doc.firstLine))
      if(row===activeRow)n.classList.add('rme-here')
      nums.append(n)
      lines.append(paintLine(lineAt(doc,row),row))
    }
    const y=14+first*lineHeight-top
    paint.style.transform='translate('+(-left)+'px,'+y+'px)'
    const numbers=box('numbers',nums)
    numbers.style.transform='translateY('+y+'px)'
    gutter.replaceChildren(numbers)
    paint.replaceChildren(lines)
    paint.parentElement.style.width=source.clientWidth+'px'
    paint.parentElement.style.height=source.clientHeight+'px'
    if(wrapped){
      const heights=[...paint.children].map(node=>node.getBoundingClientRect().height)
      heights.forEach((height,i)=>{numbers.children[i].style.height=height+'px'})
    }
  }
  function applyWrap(){
    // The native control remains editable even when a fully wrapped mirror
    // would require tens of thousands of DOM nodes.
    nativeWrap=doc.source.length>fileLimit||doc.wrap&&(doc.starts.length>3000||doc.source.length>160000)
    wrapped=doc.wrap&&!nativeWrap
    source.wrap=doc.wrap?'soft':'off'
    frame.classList.toggle('rme-wrap',doc.wrap)
    frame.classList.toggle('rme-native',nativeWrap)
    frame.style.setProperty('--rme-gutter',Math.max(6,String(doc.firstLine+doc.starts.length-1).length+2)+'ch')
    pressed(wrap,doc.wrap)
    wrap.title=nativeWrap?uiText("Wrapping a large document turns off highlighting",'Для большого документа перенос показан без подсветки'):uiText("Wrap lines · Alt + Z",'Перенос строк · Alt + Z')
  }
  function toggleWrap(){
    doc.wrap=!doc.wrap
    applyWrap()
    markTab(tabs.querySelector('.rme-current'),doc)
    paintLines()
    selectRange(doc.start,doc.end)
    if(nativeWrap)message(wrap.title)
  }
  function fontSize(){return parseFloat(getComputedStyle(source).fontSize)}
  function measure(){
    if(closed)return
    lineHeight=parseFloat(getComputedStyle(source).lineHeight)
    scale.querySelector('.rme-caption').textContent=fontSize()+' px'
    paintLines()
  }
  function setSize(value){
    const line=source.scrollTop/lineHeight
    if(value===null){
      state.font=null
      frame.style.removeProperty('--rme-font')
    }else{
      state.font=Math.max(10,Math.min(32,value))
      frame.style.setProperty('--rme-font',state.font+'px')
    }
    measure()
    source.scrollTop=line*lineHeight
    paintLines()
  }
  const watcher=new ResizeObserver(measure)
  watcher.observe(source)
  watcher.observe(metric)
  function rememberSelection(){
    doc.start=source.selectionStart
    doc.end=source.selectionEnd
    doc.top=source.scrollTop
    doc.left=source.scrollLeft
  }
  function updatePosition(){
    if(closed)return
    rememberSelection()
    const caret=source.selectionDirection==='backward'?doc.start:doc.end
    const row=rowAt(doc,caret)
    const col=caret-doc.starts[row]+1
    position.querySelector('.rme-caption').textContent=uiText("Ln ",'Стр. ')+(row+doc.firstLine)+uiText(" · Col ",' · Поз. ')+col
    const pair=pairNear()?.pos??-1
    if(row!==activeRow||near!==pair){activeRow=row;near=pair;paintLines()}
  }
  function selectRange(start,end=start,focus=true) {
    if(focus)source.focus({preventScroll:true})
    source.setSelectionRange(start,end)
    const row=rowAt(doc,start)
    const y=14+(wrapped?(paint.children[row]?.offsetTop??0):row*lineHeight)
    const x=16+(start-doc.starts[row])*metric.getBoundingClientRect().width/10
    if(y<source.scrollTop||y+lineHeight>source.scrollTop+source.clientHeight)
      source.scrollTop=Math.max(0,y-source.clientHeight*.35)
    if(!doc.wrap&&(x<source.scrollLeft+10||x>source.scrollLeft+source.clientWidth-22))
      source.scrollLeft=Math.max(0,x-source.clientWidth*.35)
    updatePosition()
  }
  function activate(file,focus=true) {
    if(closed)return
    closeSuggestions()
    if(doc.starts){
      rememberSelection()
      if(doc!==file){doc.starts=null;doc.states=null;doc.pairs=null}
    }
    doc=file
    state.active=file
    index(file)
    source.value=file.source
    stdin.value=file.input
    applyWrap()
    applyIndent()
    if(focus)source.focus({preventScroll:true})
    source.setSelectionRange(file.start,file.end)
    source.scrollTop=file.top
    source.scrollLeft=file.left
    renderTabs()
    renderRunner()
    updatePosition()
    refreshMatches()
    measure()
  }

  function refreshMatches(){
    positions=mode==='find'?matches(doc.source,query.value,exact):[]
    found=positions.length?upperBound(positions,doc.start-1)%positions.length:-1
    countMatches()
  }
  function countMatches(){
    resultCount.textContent=positions.length?(found+1)+' / '+positions.length:'0 / 0'
    previous.disabled=next.disabled=replace.disabled=all.disabled=!positions.length
    paintLines()
  }
  function setMode(nextMode) {
    mode=nextMode
    findBar.hidden=mode!=='find'
    jumpBar.hidden=mode!=='jump'
    pressed(findToggle,mode==='find')
    if(mode==='find') {
      const text=doc.source.slice(doc.start,doc.end)
      if(text&&!text.includes('\n')&&text.length<=512)query.value=text
      query.focus()
      query.select()
    }else if(mode==='jump') {
      jump.value=String(activeRow+doc.firstLine)
      jump.focus()
      jump.select()
    }else source.focus({preventScroll:true})
    locate()
  }
  function locate(){
    refreshMatches()
    if(found!==-1)seek(0)
  }
  function seek(step){
    if(!positions.length)return
    found=(found+step+positions.length)%positions.length
    const start=positions[found]
    selectRange(start,start+query.value.length,false)
    countMatches()
  }
  function substitute(every){
    if(found<0)return
    const a=positions[found],b=a+query.value.length
    const replacement=sub.value
    if(every&&doc.source.length+(replacement.length-query.value.length)*positions.length>fileLimit*2){
      message(uiText("The replacement result is too large.",'Результат замены слишком велик.'))
      return
    }
    let next=''
    if(every){
      let from=0
      for(const pos of positions) {
        next+=doc.source.slice(from,pos)+replacement
        from=pos+query.value.length
      }
      next+=doc.source.slice(from)
    }else next=doc.source.slice(0,a)+replacement+doc.source.slice(b)
    const end=every?Math.min(a,next.length):a+replacement.length
    edit(next,end,end,false)
    locate()
  }
  function reveal(line,column=1,endLine=line,endColumn=column){
    const position=(line,col)=>{
      const row=Math.max(0,Math.min(doc.starts.length-1,lineBase(line)-doc.firstLine))
      return doc.starts[row]+Math.min(lineBase(col)-1,lineAt(doc,row).length)
    }
    const start=position(line,column)
    selectRange(start,Math.max(start,position(endLine,endColumn)))
  }
  function goToLine(){
    const parts=jump.value.trim().match(/^(\d+)(?::(\d+))?$/)
    const n=Number(parts?.[1]),column=Number(parts?.[2]??1)
    const last=doc.firstLine+doc.starts.length-1
    if(!integer(n,doc.firstLine,last)||!integer(column,1,999999999)){
      message(uiText("Enter a line from ",'Введите строку от ')+doc.firstLine+uiText(" to ",' до ')+last+uiText(" or a position such as ",' или позицию, например ')+doc.firstLine+':3.')
      jump.select()
      return
    }
    setMode('')
    reveal(n,column)
  }
  query.oninput=locate
  query.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();seek(e.shiftKey?-1:1)}}
  sub.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();substitute(e.shiftKey)}}
  jump.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();goToLine()}}

  function updateSource(value){
    closeSuggestions()
    doc.source=value
    doc.revision++
    index(doc)
    applyWrap()
    markTab(tabs.querySelector('.rme-current'),doc)
    refreshMatches()
    if(doc.output||doc.running||run.disabled||!value.trim())renderRunner()
  }
  function edit(value,start,end,focus=true,record=true){
    if(record)remember(doc,value,start,end,false)
    const top=source.scrollTop,left=source.scrollLeft
    source.value=value
    source.scrollTop=top
    source.scrollLeft=left
    updateSource(value)
    selectRange(start,end,focus)
    refreshMatches()
  }
  function history(forward){
    const patch=(forward?doc.redo:doc.undo).pop()
    if(!patch)return
    const [insert,remove,target]=forward?[patch.after,patch.before,patch.to]:[patch.before,patch.after,patch.from]
    patch.typing=false
    doc.historySize+=(forward?1:-1)*(insert.length+remove.length)
    const destination=forward?doc.undo:doc.redo
    destination.push(patch)
    edit(doc.source.slice(0,patch.offset)+insert+doc.source.slice(patch.offset+remove.length),...target,true,false)
  }
  function insert(text) {
    const stop=doc.start+text.length
    edit(doc.source.slice(0,doc.start)+text+doc.source.slice(doc.end),stop,stop)
  }
  function applyIndent(){
    indent.value=doc.indent||defaultIndent(doc.language)
    frame.style.setProperty('--rme-tab',indent.value==='2'?'2':'4')
  }
  indent.onchange=()=>{
    doc.indent=indent.value
    applyIndent()
    markTab(tabs.querySelector('.rme-current'),doc)
    paintLines()
  }
  source.onbeforeinput=e=>{
    if(e.inputType==='historyUndo'||e.inputType==='historyRedo'){
      e.preventDefault()
      history(e.inputType==='historyRedo')
    }else rememberSelection()
  }
  source.oninput=e=>{
    remember(doc,source.value,source.selectionStart,source.selectionEnd,e.inputType==='insertText')
    rememberSelection()
    updateSource(source.value)
    updatePosition()
  }
  source.onscroll=()=>paintLines(true)
  source.onblur=closeSuggestions
  source.onselect=source.onkeyup=source.onclick=updatePosition
  gutter.onmousedown=e=>{
    e.preventDefault()
    const y=e.clientY-gutter.getBoundingClientRect().top-14+source.scrollTop
    const row=wrapped?[...paint.children].findIndex(node=>node.offsetTop+node.offsetHeight>y):Math.floor(y/lineHeight)
    if(row>=0&&row<doc.starts.length)selectRange(doc.starts[row],doc.starts[row+1]??doc.source.length)
  }
  let passTab=false
  root.onkeydown=e=>{
    if(closed||e.isComposing||prompt.open||help.open||options.open)return
    const key=e.key.toLowerCase(),mod=e.metaKey||e.ctrlKey
    const inCode=e.target===source
    const consume=()=>{e.preventDefault();e.stopPropagation()}
    if(inCode)rememberSelection()
    if(inCode&&words.length){
      if(key==='arrowdown'||key==='arrowup'){consume();showChoice(choice+(key==='arrowdown'?1:-1));return}
      if(key==='enter'||key==='tab'){consume();acceptWord(choice);return}
      closeSuggestions()
      if(key==='escape'){consume();return}
    }
    if(inCode&&e.altKey&&!mod&&(key==='z'||e.code==='KeyZ')){consume();toggleWrap();return}
    if(key==='f1'){consume();help.showModal();return}
    if(key==='f2'){consume();startRename();return}
    if(key==='escape'){
      if(mode){consume();setMode('')}
      else if(inCode)passTab=true
      return
    }
    if(passTab){
      passTab=false
      if(key==='tab')return
    }
    if(mod&&!e.altKey){
      if(inCode&&(key===' '||e.code==='Space')){consume();complete();return}
      if(inCode&&(key==='/'||e.code==='Slash')){consume();commentLines();return}
      if(inCode&&e.shiftKey&&e.code==='Backslash'){consume();jumpPair();return}
      if(key==='pageup'||key==='pagedown'){
        consume()
        const i=state.files.indexOf(doc)
        activate(state.files[(i+state.files.length+(key==='pageup'?-1:1))%state.files.length])
        return
      }
      if(key==='s'){consume();download(e.shiftKey);return}
      if(key==='o'){consume();picker.click();return}
      if(key==='n'){consume();newFile();return}
      if(key==='f'||key==='h'){
        consume()
        setMode('find')
        if(key==='h')sub.focus()
        return
      }
      if(key==='g'){consume();setMode('jump');return}
      if(key==='enter'&&(inCode||e.target===stdin)){
        consume()
        if(!e.repeat)execute()
        return
      }
      if(inCode&&(key==='z'||key==='y')){consume();history(key==='y'||e.shiftKey);return}
    }
    if(key==='f3'){
      consume()
      if(mode!=='find')setMode('find')
      else seek(e.shiftKey?-1:1)
      return
    }
    if(!inCode||mod||e.altKey)return
    const unit=indent.value==='tab'?'\t':' '.repeat(Number(indent.value))
    if(key==='tab'){
      consume()
      edit(...indentLines(doc.source,doc.start,doc.end,unit,e.shiftKey))
    }else if(key==='enter'){
      const prior=doc.source.slice(doc.starts[rowAt(doc,doc.start)],doc.start)
      const pad=prior.match(/^[ \t]*/)[0]
      const extra=(doc.language==='py'?/:\s*$/:/[{[(]\s*$/).test(prior)?unit:''
      if(pad||extra){consume();insert('\n'+pad+extra)}
    }
  }

  state.font&&frame.style.setProperty('--rme-font',state.font+'px')
  togglePanel(state.side)
  activate(doc,false)
  const range=ctx.initial?.initialRange
  if(range)reveal(range.startLineNumber??range.startLine??range.line,range.startColumn??range.column,
    range.endLineNumber??range.endLine,range.endColumn)
  return {selection:getSelection,reveal,read:()=>doc.source,find:()=>setMode('find'),destroy(){
    if(closed)return
    if(renameTab)finishRename(true)
    closed=true
    for(const file of state.files)file.task?.abort()
    rememberSelection()
    source.onselect=source.onkeyup=source.onclick=source.onscroll=null
    doc.starts=doc.states=doc.pairs=null
    watcher.disconnect()
    if(state.refresh===renderRunner)state.refresh=null
    if(state.refreshTabs===renderTabs)state.refreshTabs=null
    root.remove()
  }}
}

