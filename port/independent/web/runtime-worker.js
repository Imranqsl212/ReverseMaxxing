// A new worker and a fresh in-memory WASI drive for every run.
import {WASI} from './languages/wasi.js'
import {runLesson} from './lessons.js'

const encoder=new TextEncoder()
const file=(path,content)=>({path,mode:typeof content==='string'?'string':'binary',content,
  timestamps:{access:new Date(0),modification:new Date(0),change:new Date(0)}})
function volume(data) {
  const size=new DataView(data.buffer,data.byteOffset).getUint32(0,true)
  let pos=4+size
  const files=Object.create(null)
  for(const [name,length] of JSON.parse(new TextDecoder().decode(data.subarray(4,pos)))){
    files[name]=file(name,data.slice(pos,pos+length))
    pos+=length
  }
  return files
}

// WASI command modules define a single linear memory. Set an explicit maximum
// of 4096 64-KiB pages before instantiating the module, including compiler output.
function bounded(data) {
  let pos=8
  function read(){
    let n=0
    for(let shift=0;shift<=28&&pos<data.length;shift+=7){
      const byte=data[pos++]
      n+=(byte&127)*2**shift
      if(byte<128)return n
    }
    throw Error('Неверный модуль WebAssembly.')
  }
  function leb(n){return n<128?[n]:[128+(n%128),...leb(Math.floor(n/128))]}
  while(pos<data.length){
    const start=pos,kind=data[pos++],size=read(),end=pos+size
    if(kind!==5){pos=end;continue}
    if(read()!==1)break
    const flags=read(),initial=read(),limit=flags===1?Math.min(4096,read()):4096
    if(flags>1||initial>limit||pos!==end)break
    const memory=[1,1,...leb(initial),...leb(limit)]
    const prefix=Uint8Array.from([5,...leb(memory.length),...memory])
    const result=new Uint8Array(start+prefix.length+data.length-end)
    result.set(data.subarray(0,start))
    result.set(prefix,start)
    result.set(data.subarray(end),start+prefix.length)
    return result
  }
  throw Error('Превышен доступный объём памяти WebAssembly.')
}

export async function runProgram({language,source,stdin},load,progress) {
  if(typeof source!=='string'||typeof stdin!=='string'||source.length>1048576||stdin.length>1048576)
    throw Error('Для запуска выберите код и ввод до 1 МиБ.')
  const report={stdout:'',stderr:'',exit_code:0}
  let remaining=524288
  function write(field,text){
    remaining-=text.length
    if(remaining<0)throw Error('Вывод программы превысил 512 тысяч символов.')
    report[field]+=text
    if(progress && text)progress({channel:field,text})
  }
  async function command(bytes,args,fs,env={},stdout=text=>write('stdout',text)){
    const input=encoder.encode(stdin)
    let at=0
    const wasi=new WASI({args,env,fs,isTTY:false,
      stdin:max=>{
        if(at>=input.length)return null
        const end=Math.min(input.length,at+max)
        const next=new TextDecoder().decode(input.subarray(at,end))
        at=end
        return next
      },stdout,stderr:text=>write('stderr',text)})
    const imports=wasi.getImportObject()
    const module=await WebAssembly.compile(bounded(bytes))
    for(const entry of WebAssembly.Module.imports(module)){
      if(!['wasi_unstable','wasi_snapshot_preview1'].includes(entry.module)||
         entry.kind!=='function'||!Object.hasOwn(imports[entry.module],entry.name))
        throw Error('Эта функция платформы недоступна в изолированной среде.')
    }
    const instance=await WebAssembly.instantiate(module,imports)
    const result=wasi.start({module,instance})
    report.exit_code=result.exitCode
    return result.fs
  }
  const program=(path,text=source)=>({[path]:file(path,text)})
  if(language==='java'||language==='rust'){
    try {
      runLesson(language,source,stdin,text=>write('stdout',text))
    } catch(e) {
      report.exit_code=1
      write('stderr',String(e.message||e)+'\n')
    }
  }else if(language==='py'){
    const [binary,fs]=await Promise.all([load('python-3.11.3.wasm'),load('python.fs')])
    await command(binary,['python','-B','-S','-X','utf8','/program.py'],
      {...volume(fs),...program('/program.py')},{PYTHONHOME:'/usr/local',PYTHONIOENCODING:'utf-8'})
  }else if(language==='lua'){
    await command(await load('lua.wasm'),['lua','/program.lua'],program('/program.lua'))
  }else if(language==='js'){
    // This pinned QuickJS prints uncaught exceptions (even "throw 7") to
    // stderr but returns status 0. Keep the script at top level and record
    // successful completion separately from all user-visible output.
    const tag='rmx'+crypto.randomUUID().replaceAll('-','')
    const setup='const '+tag+'=globalThis.print;globalThis.readLine = (() => { const lines = '+
      JSON.stringify(stdin.split(/\r?\n/))+';let i=0;return () => lines[i++] ?? null })();\n'
    const end='\n;'+tag+'("'+tag+'");\n'
    let completed=false,skipLF=false
    function stdout(text) {
      // The command's print writes its short string and LF in separate calls.
      if(skipLF&&text) {
        skipLF=false
        if(text.startsWith('\n'))text=text.slice(1)
      }
      if(text===tag||text===tag+'\n'){
        completed=true
        skipLF=text===tag
      }else if(text)write('stdout',text)
    }
    await command(await load('wasmedge_quickjs.wasm'),['quickjs','/program.js'],
      program('/program.js',setup+source+end),{},stdout)
    if(!completed&&report.stderr&&report.exit_code===0)report.exit_code=1
  }else if(language==='c'||language==='cpp'){
    const cpp=language==='cpp'
    const [compiler,linker,sys]=await Promise.all([load('clang.wasm'),load('wasm-ld.wasm'),load('clang.fs')])
    const path='/program.'+language
    const compiled=await command(compiler,['clang','-cc1','-triple','wasm32-unknown-wasi',
      '-isysroot','/sys',...(cpp?['-internal-isystem','/sys/include/c++/v1']:[]),
      '-internal-isystem','/sys/include','-internal-isystem','/sys/lib/clang/8.0.1/include',
      '-ferror-limit','8','-O1','-emit-obj','-o','/program.o','-x',cpp?'c++':'c',path],
      {...volume(sys),...program(path)})
    if(report.exit_code!==0||!compiled['/program.o'])return {...report,exit_code:report.exit_code||1}
    const linked=await command(linker,['wasm-ld','--no-threads','--export-dynamic',
      '-z','stack-size=1048576','-L/sys/lib/wasm32-wasi','/sys/lib/wasm32-wasi/crt1.o',
      '/program.o','-lc',...(cpp?['-lc++','-lc++abi']:[]),'-o','/program.wasm'],compiled)
    if(report.exit_code!==0||!linked['/program.wasm'])return {...report,exit_code:report.exit_code||1}
    if(progress)progress({phase:'run'})
    await command(linked['/program.wasm'].content,['program'],{})
  }else throw Error('Для этого языка доступно редактирование и экспорт.')
  return report
}

if(typeof WorkerGlobalScope!=='undefined'&&self instanceof WorkerGlobalScope){
  self.onmessage=async event=>{
    try{
      const load=async name=>{
        const response=await fetch(new URL('./languages/'+name,self.location.href),{credentials:'omit',redirect:'error'})
        if(!response.ok)throw Error('Модуль языка не найден в комплекте.')
        return new Uint8Array(await response.arrayBuffer())
      }
      // Send the first write immediately, then batch character-at-a-time output.
      let pending=null,last=-Infinity
      const flush=()=>{
        if(pending)self.postMessage({progress:pending})
        pending=null
        last=performance.now()
      }
      const notify=part=>{
        if(part.phase){flush();self.postMessage({progress:part});return}
        if(pending&&pending.channel!==part.channel)flush()
        if(pending)pending.text+=part.text
        else pending=part
        if(performance.now()-last>30||pending.text.length>=2048)flush()
      }
      const result=await runProgram(event.data,load,event.data.stream?notify:null)
      flush()
      self.postMessage(result)
    }catch(error){self.postMessage({exit_code:1,stdout:'',stderr:String(error.message||error)})}
  }
}
