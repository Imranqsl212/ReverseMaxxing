const uiText=(en,ru)=>globalThis.document?.documentElement?.lang==='en'?en:ru
// Closed teaching language. Nothing is passed to the CPU, an assembler or eval.
// A value consists of the exact integer coefficients of a*x + b.
const MIN = -2147483648n, MAX = 2147483647n
const names = {
  arm64: {input:'w0', output:'w0', register:/^w(?:[0-9]|1[0-9]|2[0-8])$/},
  x86_64: {input:'edi', output:'eax', register:/^(?:e(?:ax|bx|cx|dx|si|di)|r(?:[89]|1[0-5])d)$/},
}
const wideNames = {
  arm64: {input:'x0',output:'x0',register:/^x(?:[0-9]|1[0-9]|2[0-8])$/},
  x86_64: {input:'rdi',output:'rax',register:/^r(?:ax|bx|cx|dx|si|di|[89]|1[0-5])$/},
}

export const examples = {
  arm64: [
    'sub sp, sp, #0x10\nstr w0, [sp, #0xc]\nldr w8, [sp, #0xc]\nadd w0, w8, #0x23\nadd sp, sp, #0x10\nret',
    'mov w1, #3\nmul w2, w0, w1\nadd w0, w2, #7\nret',
    'mov w1, #90\nsub w0, w1, w0\nret',
  ],
  x86_64: [
    'PUSH RBP\nMOV RBP, RSP\nMOV dword ptr [RBP + -0x4], EDI\nMOV EAX, dword ptr [RBP + -0x4]\nADD EAX, 0x23\nPOP RBP\nRET',
    'mov eax, edi\nimul eax, 3\nadd eax, 7\nret',
    'mov eax, 90\nsub eax, edi\nret',
  ],
}

function architectureOf(value) {
  const key=String(value).toLowerCase()
  if (['arm64','aarch64'].includes(key)) return 'arm64'
  if (['x86-64','x86_64','x64','amd64','intel','att','at&t'].includes(key)) return 'x86_64'
  throw new Error(uiText("Select ARM64 or x86-64.",'Выберите ARM64 или x86-64.'))
}

class LessonError extends Error {
  constructor(line, message) {
    super(line ? uiText("Line ",'Строка ')+line+'. '+message : message)
    this.line=line
  }
}
function checked(n, line) {
  if (n<MIN || n>MAX) throw new LessonError(line,uiText("Value outside the int32 range. Rounding and overflow are disabled.",'Значение выходит за диапазон int32. Округление и переполнение отключены.'))
  return n
}
function integer(value, line=0) {
  const s=String(value).trim()
  if (!/^[+-]?(?:[0-9]{1,10}|0x[\da-f]{1,8})$/i.test(s)) {
    throw new LessonError(line,uiText("Enter an integer such as 65 or 0x41.",'Введите целое число, например 65 или 0x41.'))
  }
  return checked((s.startsWith('-')?-1n:1n)*BigInt(s.replace(/^[-+]/,'')),line)
}
function formula({a,b}) {
  if (a===0n) return String(b)
  const term=a===1n?'x':a===-1n?'−x':String(a)+' × x'
  return term+(b>0n?' + '+b:b<0n?' − '+(-b):'')
}
function combine(left, op, right, line) {
  if (!op) return {a:left.a,b:left.b}
  if (op==='*') {
    if (left.a && right.a) throw new LessonError(line,uiText("One factor must be constant.",'В произведении один множитель должен быть константой.'))
    return {a:left.a*right.b+right.a*left.b,b:left.b*right.b}
  }
  const sign=op==='+'?1n:-1n
  return {a:left.a+sign*right.a,b:left.b+sign*right.b}
}

// The two exact unoptimized add35 excerpts from our own demo.c can show a
// compiler's bookkeeping. Model the saved argument by name, never by address.
function demoFrame(rows, arm) {
  const patterns=arm ? [
    /^subsp,sp,#(?:16|0x10)$/, /^strw0,\[sp,#(?:12|0xc)\]$/, /^ldrw8,\[sp,#(?:12|0xc)\]$/,
    /^addw0,w8,#(?:35|0x23)$/, /^addsp,sp,#(?:16|0x10)$/, /^ret$/,
  ] : [
    /^pushrbp$/, /^movrbp,rsp$/, /^movdwordptr\[rbp\+?-(?:4|0x4)\],edi$/,
    /^moveax,dwordptr\[rbp\+?-(?:4|0x4)\]$/, /^addeax,(?:35|0x23)$/, /^poprbp$/, /^ret$/,
  ]
  if (rows.length!==patterns.length || !patterns.every((re,i)=>re.test(rows[i].body.replace(/\s/g,'')))) return null
  return arm ? ['start','save','copy',null,'end',null] : ['start','setup','save','copy',null,'end',null]
}

// A compiler may retain this balanced frame even for an optimized leaf
// function. Mark the pair as comments only. Every inner line still has to
// pass the register-only grammar independently.
function compilerFrame(rows) {
  const start=rows[0].body==='endbr64'?1:0
  if (rows[start]?.body!=='push rbp' || rows[start+1]?.body!=='mov rbp, rsp' ||
      rows.at(-2)?.body!=='pop rbp' || rows.at(-1)?.body!=='ret') return null
  const roles=[]
  roles[start]='start'
  roles[start+1]='setup'
  roles[rows.length-2]='end'
  return roles
}

// A single arithmetic function, in the spelling used by source listings.
// Directives describe the listing. None of them can load or emit anything.
const metadata=/^\.(?:text|globl|global|type|size|section|subsections_via_symbols|build_version|file|ident|align|balign|p2align|cfi_(?:startproc|endproc|def_cfa(?:_offset|_register)?|offset|restore|remember_state|restore_state))(?:\s|$)/i
const label=/^([A-Za-z_.$][\w.$-]{0,62}|\d{1,3})\s*:\s*/
const reserved=/^(?:auto|break|case|char|const|continue|default|do|double|else|enum|extern|float|for|goto|if|inline|int|long|register|restrict|return|short|signed|sizeof|static|struct|switch|typedef|union|unsigned|void|volatile|while|main|bool|true|false|asm|NULL|u?int\w*_t|INT\w+|UINT\w+)$/
function cName(symbol) {
  const cleaned=symbol?.replace(/^_+/,'').replace(/[^a-zA-Z0-9_]/g,'_')
  if (!cleaned) return 'lesson'
  return /^[a-zA-Z]/.test(cleaned) && !reserved.test(cleaned) ? cleaned : 'lesson_'+cleaned
}

function x86Row(body,line,style) {
  const [raw]=body.split(/\s+/)
  const suffixed=/^(mov|add|sub|imul|inc|dec|neg|sal|shl|lea|ret|pop|push|nop)([lq])$/.exec(raw)
  const op=suffixed?.[1] || raw
  const tail=body.slice(raw.length).trim()
  const att=style==='att' || (!style && (!!suffixed || /[%$]/.test(tail)))
  if (style==='intel' && (suffixed || /[%$]/.test(tail))) {
    throw new LessonError(line,uiText("Remove the suffix and the % and $ signs, or select .att_syntax.",'Уберите суффикс и знаки % и $ или выберите .att_syntax.'))
  }
  // AT&T operands are written in reverse order. Commas in a single LEA
  // arithmetic expression belong to its base, index and scale.
  const args=[]
  let start=0,parens=0
  for (let i=0;i<tail.length;i++) {
    if (tail[i]==='(') parens++
    if (tail[i]===')') parens--
    if (parens<0 || parens>1) throw new LessonError(line,uiText("Check the brackets.",'Проверьте скобки.'))
    if (!parens && tail[i]===',') {
      args.push(tail.slice(start,i).trim())
      start=i+1
    }
  }
  if (parens) throw new LessonError(line,uiText("Check the brackets.",'Проверьте скобки.'))
  if (tail) args.push(tail.slice(start).trim())
  if (att) {
    args.reverse()
    for (const [i,arg] of args.entries()) {
      if (op==='lea' && i===1) continue
      if (/^j(?:e|ne|ge|le|g|l)$/.test(op) && /^\.?[a-z_][\w.]*$/.test(arg)) continue
      if (/^%[a-z][a-z0-9]*$/.test(arg) || /^\$[+-]?(?:\d+|0x[\da-f]+|0b[01]+)$/.test(arg)) {
        args[i]=arg.slice(1)
      } else if (/^-(?:4|0x4)\(%rbp\)$/.test(arg) && raw==='movl') {
        // This exact spelling is accepted only by the complete demoFrame.
        args[i]='dword ptr [rbp - 4]'
      } else {
        throw new LessonError(line,uiText("AT&T uses % before registers and $ before numbers. Memory reads are unavailable.",'В AT&T укажите % перед регистром и $ перед числом. Чтение памяти недоступно.'))
      }
    }
  }
  if (suffixed && args[0] && !['pop','push'].includes(op)) {
    const wrongWidth=suffixed[2]==='l'?wideNames.x86_64:names.x86_64
    if (wrongWidth.register.test(args[0])) throw new LessonError(line,uiText("Instruction suffix does not match register width.",'Суффикс команды не совпадает с разрядностью регистра.'))
  }
  return {op,raw,args,att,body:op+(args.length?' '+args.join(', '):'')}
}

const textLimit={characters:16384,lines:256,commands:128,columns:512}
const lessonLimit={characters:8192,lines:128,commands:64,columns:160}
function listing(source,arm,limits=lessonLimit) {
  if (typeof source!=='string' || source.length>limits.characters || source.includes('\0')) throw new LessonError(0,uiText("Enter up to ",'Нужен текст до ')+limits.characters+uiText(" characters.",' символов.'))
  const lines=source.split(/\r\n?|\n/), rows=[],labels=new Map()
  if (limits===textLimit && lines.at(-1)==='') lines.pop()
  if (lines.length>limits.lines) throw new LessonError(0,uiText("Keep up to ",'Оставьте до ')+limits.lines+uiText(" lines.",' строк.'))
  let symbol, style, pending=[],commands=0
  for (let i=0;i<lines.length;i++) {
    const line=i+1
    let body=lines[i].split(arm?/;|\/\//:/;|\/\/|#/,1)[0].trim()
    if (!body || body.startsWith('#')) continue
    if (limits===lessonLimit && body.length>limits.columns) throw new LessonError(line,uiText("Use up to 160 characters per instruction.",'Разрешено до 160 символов в команде.'))
    // Listing addresses and byte columns are presentation metadata. Do not
    // decode bytes. The mnemonic must be present as ordinary source text.
    const prefix=/^(?:=>\s*)?((?:0x[\da-f]{1,16}|\d[\da-f]{0,15}))(?:\s+<([A-Za-z_.$][\w.$-]{0,62})(?:\+[\da-fx]+)?>)?:\s*(?:[\da-f]{2}\s+)*/i.exec(body)
    let address
    if (prefix) {
      address='0x'+BigInt('0x'+prefix[1].replace(/^0x/i,'')).toString(16)
      if (prefix[2] && !rows.length && !symbol) symbol=prefix[2]
      body=body.slice(prefix[0].length).trim()
      if (!body) continue
    } else body=body.replace(/^(?:0x[\da-f]{1,16}|[\da-f]{6,16}:)\s+/i,'')
    const match=body.match(label)
    if (match) {
      const id=match[1]
      if (/^\D/.test(id) && labels.has(id)) throw new LessonError(line,uiText("A label with this name already exists in the function.",'Такая метка уже есть в функции.'))
      labels.set(id,line)
      if (!symbol && !rows.length && !/^(?:[.\d]|L(?:BB|tmp|func|FB|FE)\d)/.test(id)) symbol=id
      else pending.push(id)
      body=body.slice(match[0].length).trim()
      if (!body) continue
    }
    if (metadata.test(body)) continue
    const directive=!arm && /^\.(intel|att)_syntax(?:\s+(?:noprefix|prefix))?$/i.exec(body)
    if (directive) { style=directive[1].toLowerCase(); continue }
    if (body.length>limits.columns) throw new LessonError(line,uiText("Use up to ",'Разрешено до ')+limits.columns+uiText(" characters per instruction.",' символов в команде.'))
    body=body.toLowerCase()
    let row
    if (arm) {
      if (/^ret\s+x30$/.test(body)) body='ret'
      const [op]=body.split(/\s+/)
      const tail=body.slice(op.length).trim()
      row={op,body,args:tail?tail.split(',').map(s=>s.trim()):[]}
    } else row=x86Row(body,line,style)
    if (limits===lessonLimit || !['ret','endbr32','endbr64'].includes(row.op)) commands++
    if (commands>limits.commands) throw new LessonError(line,uiText("Use up to ",'Разрешено до ')+limits.commands+uiText(" instructions.",' команд.'))
    rows.push({...row,line,address,labels:pending})
    pending=[]
  }
  if (!rows.length) throw new LessonError(0,uiText("Enter classroom instructions or choose an example.",'Введите учебные инструкции или выберите пример.'))
  return {rows,name:cName(symbol),syntax:arm?'ARM64':rows.some(row=>row.att)?'AT&T':'Intel'}
}

function x86Spec(rows,wide) {
  const spec=wide?wideNames.x86_64:names.x86_64
  // Recognize a single Windows x64 argument only if the System V argument
  // register is absent and CX is read before it is assigned.
  const cx=wide?'rcx':'ecx'
  for (const {args} of rows) {
    if (args.some(arg=>/\b[er]di\b/.test(arg))) return spec
  }
  for (const {op,args} of rows) {
    if (args.slice(1).some(arg=>/\b[er]cx\b/.test(arg)) ||
        (args[0]===cx && !['mov','lea'].includes(op) && !(op==='imul' && args.length===3))) {
      return {...spec,input:cx}
    }
    if (args[0]===cx) break
  }
  return spec
}

// LEA calculates a sum of register values. No memory operand is read. Keep
// the grammar to base + index * scale + displacement, with no symbol lookup.
function leaTerms(text,att,line) {
  const number='(?:0x[\\da-f]+|\\d+)'
  const fail=()=>{ throw new LessonError(line,uiText("For LEA, specify registers, a scale of 1, 2, 4 or 8, and an integer offset.",'Для LEA укажите регистры, масштаб 1, 2, 4 или 8 и целое смещение.')) }
  const compact=text.replace(/\s/g,'').replace(/([*,])0x([1248])(?=[+\-\])]|$)/g,'$1$2')
  if (att) {
    const m=new RegExp('^([+-]?'+number+')?\\((?:%([a-z0-9]+))?(?:,%([a-z0-9]+)(?:,([1248]))?)?\\)$').exec(compact)
    if (!m || (!m[2] && !m[3])) fail()
    return {base:m[2],index:m[3],scale:m[4]||'1',offset:m[1]||'0'}
  }
  const m=/^(?:(?:dword|qword)ptr)?\[([a-z0-9*+-]+)\]$/.exec(compact)
  if (!m) fail()
  let base,index,scale='1',offset
  const parts=m[1].replace(/\+-/g,'-').replace(/-/g,'+-').replace(/^\+/,'').split('+')
  if (parts.length>3) fail()
  for (const part of parts) {
    if (/^-?(?:0x[\da-f]+|\d+)$/.test(part) && offset===undefined) offset=part
    else if (/^[a-z]\w*$/.test(part) && !base) base=part
    else {
      const product=/^([a-z]\w*)(?:\*([1248]))?$/.exec(part.replace(/^([1248])\*([a-z]\w*)$/,'$2*$1'))
      if (!product || index) fail()
      index=product[1]; scale=product[2]||'1'
    }
  }
  if (!base && !index) fail()
  return {base,index,scale,offset:offset||'0'}
}

// Text-only translation for register listings beyond the one-input lesson.
// This path emits C statements. It does not evaluate values, walk paths,
// derive formulas, or pass a document to the interactive arithmetic model.
const suffixBits={b:8,w:16,l:32,q:64}
function operandBits(token,arch) {
  if (names[arch].register.test(token)) return 32
  if (wideNames[arch].register.test(token)) return 64
  if (arch==='arm64') return /^w(?:29|30|zr)$/.test(token)?32:/^x(?:29|30|zr)$/.test(token)?64:0
  if (/^(?:[abcd][lh]|[sd]il|r(?:[89]|1[0-5])b)$/.test(token)) return 8
  if (/^(?:[abcd]x|[sd]i|r(?:[89]|1[0-5])w)$/.test(token)) return 16
  return 0
}
function registerFamily(token,arm) {
  if (arm) return token.slice(1)
  if (/^r\d/.test(token)) return token.replace(/[bwd]$/,'')
  if (/^[sd]il$/.test(token)) return token.slice(0,2)
  if (/^[abcd][lh]$/.test(token)) return token[0]+'x'
  return token.replace(/^[re]/,'')
}
function spelling(row) {
  const {raw,op,att,line,args}=row
  if (!att) return op
  const extension=/^mov([zs])([bwl])([wlq])$/.exec(raw)
  if (extension) {
    if (operandBits(args[1],'x86_64')!==suffixBits[extension[2]] || operandBits(args[0],'x86_64')!==suffixBits[extension[3]]) {
      throw new LessonError(line,uiText("Register widths do not match the AT&T extension suffixes.",'Регистры не совпадают с суффиксами расширения AT&T.'))
    }
    return extension[1]==='z'?'movzx':extension[2]==='l'?'movsxd':'movsx'
  }
  if (raw==='movabsq' || raw==='movabs') return 'mov'
  const match=/^(mov|imul|inc|dec|neg|add|sub|cmp|and|or|xor|not|shr|sar|sal|shl|rol|ror)([bwlq])$/.exec(raw)
  if (!match) return op
  if (operandBits(args[0],'x86_64')!==suffixBits[match[2]]) {
    throw new LessonError(line,uiText("Instruction suffix does not match destination width.",'Суффикс команды не совпадает с разрядностью приёмника.'))
  }
  return match[1]
}

export function translateListing(source,architecture='auto') {
  if (typeof source!=='string' || source.length>textLimit.characters) throw new LessonError(0,uiText("Keep up to 16,384 characters.",'Оставьте до 16 384 символов.'))
  const arch=architecture==='auto'?listingArchitecture(source):architectureOf(architecture)
  const arm=arch==='arm64'
  const {rows,name,syntax}=listing(source,arm,textLimit)
  const frame=!arm && compilerFrame(rows)
  const ignored=i=>frame?.[i] || (!arm && ['endbr32','endbr64'].includes(rows[i].body)) || rows[i].body==='nop'
  const first=rows.find((row,i)=>!ignored(i))
  const width=operandBits(first?.args[0],arch)
  if (!width) throw new LessonError(first?.line || 1,uiText("Start with an operation on an integer register.",'Начните с команды над целочисленным регистром.'))
  const type='uint'+width+'_t'
  const params=new Map(), locals=new Set(),steps=[],statements=[]
  const assigned=reg=>locals.has(reg) || params.has(reg)
  const output=arm?(width===32?'w0':'x0'):({8:'al',16:'ax',32:'eax',64:'rax'})[width]
  const operators=arm?{add:'+',sub:'-',mul:'*',and:'&',orr:'|',eor:'^',lsl:'<<',lsr:'>>',asr:'>>'}:
    {add:'+',sub:'-',imul:'*',and:'&',or:'|',xor:'^',sal:'<<',shl:'<<',shr:'>>',sar:'>>'}
  // A taken forward branch skips a short arithmetic block. Emit the condition
  // under which the intervening statements do run, without a goto or flags.
  const conditions=arm?{'b.eq':'!=','b.ne':'==','b.ge':'<','b.lt':'>=','b.gt':'<=','b.le':'>'}:
    {je:'!=',jne:'==',jge:'<',jl:'>=',jg:'<=',jle:'>'}
  let last,returned=false,until=-1,comparison
  for (const [i,row] of rows.entries()) {
    const {args,line}=row
    const fail=reason=>{throw new LessonError(line,reason)}
    if (returned) fail(uiText("Instructions after ret are not allowed.",'После ret не должно быть команд.'))
    if (i===until) { statements.push({text:'    }'}); until=-1 }
    const emit=(c,hint,target)=>{
      const indent=until>i?'        ':'    '
      statements.push({line,text:indent+c})
      steps.push({...row,c,hint,target})
    }
    if (ignored(i)) {
      emit('/* Compiler marker */',uiText("Compiler directive.",'Служебная строка компилятора.'))
      continue
    }
    const op=spelling(row)
    const count=n=>{ if (args.length!==n || args.includes('')) fail(uiText("Check the operands of ",'Проверьте операнды ')+op.toUpperCase()+'.') }
    const read=(token,bits=width)=>{
      if (operandBits(token,arch)) {
        if (operandBits(token,arch)!==bits) fail(uiText("Mixed widths. Specify the extension.",'Смешаны разрядности. Используйте явное расширение.'))
        if (arm && /^[wx]zr$/.test(token)) return '0'
        if ((bits!==width || !assigned(token)) && [...params.keys(),...locals].some(reg=>
          operandBits(reg,arch)!==bits && registerFamily(reg,arm)===registerFamily(token,arm))) {
          fail(uiText("A single register cannot be two independent arguments of different widths.",'Нельзя читать один и тот же регистр как два независимых аргумента разной разрядности.'))
        }
        if (!assigned(token)) {
          if (params.size>=8) fail(uiText("Text translation accepts up to eight input registers.",'Для текстового перевода доступно до восьми входных регистров.'))
          params.set(token,'uint'+bits+'_t')
        }
        return token
      }
      const number=arm?token.replace(/^#/,''):token.replace(/^([0-9][\da-f]*)h$/i,'0x$1')
      if (!/^[+-]?(?:\d{1,20}|0x[\da-f]{1,16}|0b[01]{1,64})$/i.test(number)) fail(uiText("Expected a register or integer. Memory access is unavailable.",'Нужен регистр или целое число. Обращения к памяти недоступны.'))
      const value=(number.startsWith('-')?-1n:1n)*BigInt(number.replace(/^[+-]/,''))
      if (value<-(2n**BigInt(bits-1)) || value>=2n**BigInt(bits)) fail(uiText("This number does not fit in the register.",'Число не помещается в регистр.'))
      if (value>=2147483648n) return 'UINT'+bits+'_C('+value+')'
      if (value<=-2147483648n) return '(-UINT'+bits+'_C('+(-value)+'))'
      return String(value)
    }
    if (comparison) {
      count(1)
      if (!Object.hasOwn(conditions,op)) fail(uiText("Place a conditional forward branch immediately after CMP.",'Сразу после CMP укажите условный переход вперёд.'))
      const end=rows.findIndex(item=>item.labels.some(label=>label.toLowerCase()===args[0]))
      if (end<=i+1 || !/^[a-z_.$][\w.$-]*$/.test(args[0])) fail(uiText("Add the label after a nonempty arithmetic block.",'Укажите метку после непустого блока арифметики.'))
      const cast='(int'+width+'_t)'
      emit('if ('+cast+comparison[0]+' '+conditions[op]+' '+cast+comparison[1]+') {',
        uiText("Skips the block up to ",'Команда пропускает блок до ')+args[0]+uiText(". In C the condition shows when the block runs.",'. В C условие показывает, когда блок выполняется.'))
      until=end
      comparison=null
      continue
    }
    if (op==='cmp') {
      count(2)
      if (until>i || i+1===rows.length || ignored(i+1) || !operandBits(args[0],arch)) fail(uiText("Expected CMP before a single forward branch.",'Нужен CMP перед одиночным переходом вперёд.'))
      comparison=[read(args[0]),read(args[1])]
      emit('/* Compare '+comparison.join(' and ')+' */',uiText("Compares values for the next conditional instruction.",'Сравнивает значения для следующей условной команды.'))
      continue
    }
    if (op==='ret') {
      count(0)
      if (!assigned(output) || !last) fail(uiText("Before ret, write the result to ",'До ret запишите результат в ')+output.toUpperCase()+'.')
      returned=true
      last=output
      emit('return '+output+';',uiText("Returns the value in register ",'Возвращает значение регистра ')+output.toUpperCase()+'.')
      continue
    }
    const dest=args[0]
    if (operandBits(dest,arch)!==width || /^[wx]zr$/.test(dest)) fail(uiText("Expected a result register of ",'Ожидается регистр результата на ')+width+uiText(" bits.",' бит.'))
    let rhs
    if (op==='mov') {
      count(2)
      rhs=read(args[1])
    } else if ((arm?['uxtw','sxtw']:['movsx','movzx','movsxd']).includes(op)) {
      count(2)
      const bits=operandBits(args[1],arch)
      const allowed=arm || op==='movsxd'?[32]:[8,16]
      if (!allowed.includes(bits) || bits>=width) fail(uiText("Extension requires a narrower register.",'Для расширения нужен более узкий регистр.'))
      const signed=['sxtw','movsx','movsxd'].includes(op)
      rhs='('+type+')'+(signed?'(int'+bits+'_t)':'')+read(args[1],bits)
    } else if (!arm && op==='lea') {
      count(2)
      if (width<32) fail(uiText("LEA requires a 32-bit or 64-bit register.",'Для LEA нужен регистр 32 или 64 бита.'))
      const {base,index,scale,offset}=leaTerms(args[1],row.att,line)
      if (base && index && operandBits(base,arch)!==operandBits(index,arch)) fail(uiText("The base and index registers must have the same width.",'Регистр базы и индекс должны иметь одну разрядность.'))
      const term=reg=>{
        if (!operandBits(reg,arch)) fail(uiText("This LEA expression accepts only registers and an offset.",'В LEA можно использовать только регистры и смещение.'))
        if (width===32 && operandBits(reg,arch)===64) reg=/^r\d/.test(reg)?reg+'d':'e'+reg.slice(1)
        return read(reg)
      }
      rhs=[base && term(base),index && term(index)+' * '+scale,offset!=='0' && read(offset)].filter(Boolean).join(' + ')
    } else if (op==='neg' || op===(arm?'mvn':'not')) {
      count(arm?2:1)
      if (arm && !operandBits(args[1],arch)) fail(uiText("This instruction needs a source register.",'Для этой команды нужен исходный регистр.'))
      rhs=(op==='neg'?'-':'~')+read(arm?args[1]:dest)
    } else if (!arm && ['inc','dec'].includes(op)) {
      count(1)
      rhs=read(dest)+(op==='inc'?' + 1':' - 1')
    } else if (op==='ror' || (!arm && op==='rol')) {
      count(arm?3:2)
      const token=arm?args.at(-1).replace(/^#/,''):args.at(-1)
      if (!/^(?:\d{1,2}|0x[\da-f]{1,2}|0b[01]{1,6})$/.test(token) || Number(token)>=width) fail(uiText("Choose a shift from 0 to ",'Укажите сдвиг от 0 до ')+(width-1)+'.')
      const value=read(arm?args[1]:dest)
      const unsigned='(uint'+Math.max(32,width)+'_t)('+type+')'+value
      const n=op==='rol'?Number(token):width-Number(token)
      rhs=Number(token)?'('+unsigned+' << '+n+') | ('+unsigned+' >> '+(width-n)+')':value
    } else if (Object.hasOwn(operators,op)) {
      const triple=arm || (op==='imul' && args.length===3)
      count(triple?3:2)
      const a=triple?args[1]:dest,b=args.at(-1)
      const operator=operators[op]
      if (a===b && ['-','^'].includes(operator) && operandBits(a,arch)===width) rhs='0'
      else {
        if (['>>','<<'].includes(operator) && (!/^#?(?:\d{1,2}|0x[\da-f]{1,2}|0b[01]{1,6})$/.test(b) || Number(b.replace(/^#/,''))>=width)) fail(uiText("Enter a constant shift smaller than the width.",'Укажите постоянный сдвиг меньше разрядности.'))
        if (op==='imul' && triple && operandBits(b,arch)) fail(uiText("The third operand of IMUL must be a number.",'Третий операнд IMUL должен быть числом.'))
        const cast=['asr','sar'].includes(op)?'(int'+width+'_t)':width<32?'(uint32_t)':''
        rhs=cast+read(a)+' '+operator+' '+read(b)
      }
    } else fail(uiText("Instruction “",'Команда «')+op+uiText("” is outside the supported arithmetic language.",'» вне текстового арифметического набора.'))
    if (until>i && !assigned(dest)) fail(uiText("Set ",'Задайте ')+dest.toUpperCase()+uiText(" before the conditional block.",' до условного блока.'))
    if (!params.has(dest)) locals.add(dest)
    last=dest
    emit(dest+' = '+rhs+';',uiText("Writes the expression to ",'Записывает выражение в ')+dest.toUpperCase()+' · '+width+uiText(" bits.",' бит.'),dest)
  }
  if (!last || comparison || until!==-1) throw new LessonError(first.line,uiText("Finish the arithmetic block.",'Завершите арифметический блок.'))
  if (!returned) statements.push({text:'    return '+last+';'})
  const signature=[...params].map(([reg,t])=>t+' '+reg).join(', ') || 'void'
  const header=type+' '+name+'('+signature+') {'
  const code=[{text:'#include <stdint.h>'},{text:header},
    ...[...locals].map(reg=>({text:'    '+type+' '+reg+';'})),...statements,{text:'}'}]
  return {name,syntax,arch,width,viewOnly:true,steps,code,header,returned,output:last,
    parameters:[...params].map(([name,type])=>({name,type})),c:code.map(row=>row.text).join('\n')+'\n'}
}

export function parseLesson(source, architecture='arm64') {
  const arch=architectureOf(architecture), arm=arch==='arm64'
  const {name,rows,syntax}=listing(source,arm)
  const frame=demoFrame(rows,arm) || (!arm && compilerFrame(rows))
  const firstTarget=rows.find(({op},i)=>!frame?.[i] && !['nop','endbr64'].includes(op))?.args[0]
  const wide=wideNames[arch].register.test(firstTarget)
  const spec=arm?(wide?wideNames.arm64:names.arm64):x86Spec(rows,wide)
  const state=new Map([[spec.input,{a:1n,b:0n}]])
  const steps=[]
  function read(name, line) {
    if (arm && name===(wide?'xzr':'wzr')) return {text:'0',a:0n,b:0n}
    if (!state.has(name)) throw new LessonError(line,uiText("Value ",'Значение ')+name.toUpperCase()+uiText(" has not been set. The argument is in ",' ещё не задано. Аргумент находится в ')+spec.input.toUpperCase()+'.')
    return {text:name,...state.get(name)}
  }
  function register(token,line) {
    if (!spec.register.test(token)) throw new LessonError(line,uiText("Check register name and width. The input register for this example is ",'Проверьте имя и разрядность регистра. Входной регистр в этом фрагменте — ')+spec.input.toUpperCase()+'.')
    return token
  }
  function operand(token,line) {
    if (spec.register.test(token) || (arm && token===(wide?'xzr':'wzr'))) return read(token,line)
    if (arm) token=token.replace(/^#/,'')
    if (!/^[-+]?[0-9]/.test(token)) throw new LessonError(line,uiText("Expected a register or an integer constant. Memory access is unsupported.",'Допустимы регистр или целая константа. Обращения к памяти не поддерживаются.'))
    const b=integer(token,line)
    return {text:String(b),a:0n,b}
  }
  function written(row,target,expression,value,hint) {
    const c=(state.has(target)?'':'int32_t ')+target+' = '+expression+';'
    state.set(target,value)
    steps.push({...row,target,value,c,hint})
  }
  function scaleForShift(token,line) {
    if (arm) token=token.replace(/^#/,'')
    const shift=integer(token,line)
    if (shift<0n || shift>30n) throw new LessonError(line,uiText("To multiply by a power of two, set a shift between 0 and 30.",'Для умножения на степень двойки задайте сдвиг от 0 до 30.'))
    return operand(String(2n**shift),line)
  }
  function lea(row,target) {
    const {line}=row
    const {base,index,offset,scale}=leaTerms(row.args[1],row.att,line)
    const source=name=>{
      // Compilers often spell the sources as RDI/RCX with a 32-bit result.
      if (!wide && wideNames.x86_64.register.test(name)) {
        name=/^r\d/.test(name)?name+'d':'e'+name.slice(1)
      }
      return read(register(name,line),line)
    }
    const parts=[]
    let sum=operand('0',line)
    if (base) {
      sum=source(base)
      parts.push('(int64_t)'+sum.text)
    }
    if (index) {
      const item=source(index)
      sum=combine(sum,'+',combine(item,'*',operand(scale,line),line),line)
      parts.push((scale!=='1' || !base?'(int64_t)':'')+item.text+(scale==='1'?'':' * '+scale))
    }
    const displacement=operand(offset,line)
    sum=combine(sum,'+',displacement,line)
    const constant=Number(displacement.b)
    written(row,target,parts.join(' + ')+(constant<0?' - '+(-constant):constant?' + '+constant:''),sum,
      uiText("LEA calculates the sum ",'LEA вычисляет сумму ')+(index?uiText("with scale ",'с масштабом ')+scale+' ':'')+uiText("and offset ",'и смещением ')+constant+uiText(". It reads no memory.",'. Данные из памяти не читаются.'))
  }
  for (const [index,row] of rows.entries()) {
    const {line,body,op,args}=row, role=frame?.[index]
    if (role==='start' || role==='setup' || role==='end') {
      const comment={start:'Function prologue',setup:'Frame setup',end:'Function epilogue'}[role]
      steps.push({...row,c:'/* '+comment+' */',hint:uiText("Compiler setup. The arithmetic is unchanged and the stack is not modeled.",'Служебная команда компилятора. На арифметику не влияет, стек не моделируется.')})
      continue
    }
    if (body==='nop' || (!arm && body==='endbr64')) {
      steps.push({...row,c:'/* '+body.toUpperCase()+' */',hint:uiText("Setup instruction. The classroom register values stay the same.",'Служебная команда. Значения учебных регистров остаются прежними.')})
      continue
    }
    if (body==='ret') {
      if (index!==rows.length-1) throw new LessonError(line,uiText("Instructions after ret are not allowed.",'После ret не должно быть команд.'))
      const answer=read(spec.output,line)
      steps.push({...row,c:'return '+spec.output+';',value:answer,hint:uiText("Returns ",'Возвращает значение ')+spec.output.toUpperCase()+'.'})
      continue
    }
    let target,left,right,operator='',hint=''
    if (role==='save' || role==='copy') {
      target=role==='save'?'saved':arm?'w8':'eax'
      left=read(role==='save'?spec.input:'saved',line)
      hint=uiText("In add35, the compiler copies the argument. We call the temporary value saved.",'В примере add35 компилятор копирует аргумент. Временное значение обозначено saved.')
    } else {
      const arity=arm ? {mov:2,add:3,sub:3,mul:3,neg:2,lsl:3,madd:4,msub:4} :
        {mov:2,add:2,sub:2,imul:2,inc:1,dec:1,neg:1,lea:2,shl:2,sal:2}
      if (!Object.hasOwn(arity,op)) throw new LessonError(line,uiText("Instruction “",'Команда «')+op+uiText("” is outside the lesson. Open the syntax guide.",'» вне учебного набора. Откройте справку по синтаксису.'))
      const triple=op==='imul' && args.length===3
      const shifted=arm && (op==='add' || op==='sub') && args.length===4
      if (args.includes('') || (args.length!==arity[op] && !triple && !shifted)) {
        throw new LessonError(line,uiText("Check the operand count for ",'Проверьте число операндов ')+op.toUpperCase()+uiText(" and the commas.",' и запятые.'))
      }
      target=register(args[0],line)
      if (op==='lea') { lea(row,target); continue }
      if (op==='mov') {
        left=operand(args[1],line)
        hint=uiText("Writes the value to ",'Записывает значение в ')+target.toUpperCase()+'.'
      } else if (op==='neg') {
        left=operand('0',line)
        right=read(arm?args[1]:target,line)
        operator='-'
        hint=uiText("Negates the value and writes it to ",'Меняет знак значения и записывает его в ')+target.toUpperCase()+'.'
      } else {
        left=read(arm || triple?args[1]:target,line)
        if (op==='madd' || op==='msub') {
          const factor=read(args[2],line), base=read(args[3],line), sign=op==='madd'?'+':'-'
          const product=combine(left,'*',factor,line)
          written(row,target,base.text+' '+sign+' (int64_t)'+left.text+' * '+factor.text,
            combine(base,sign,product,line),op==='madd'?uiText("Adds the product to the last operand.",'Прибавляет произведение к последнему операнду.'):uiText("Subtracts the product from the last operand.",'Вычитает произведение из последнего операнда.'))
          continue
        }
        if (shifted) {
          const shift=/^lsl\s+(.+)$/.exec(args[3])
          if (!shift) throw new LessonError(line,uiText("After the register, specify LSL and an integer.",'После регистра укажите LSL и целое число.'))
          const factor=scaleForShift(shift[1],line), item=read(args[2],line), sign=op==='add'?'+':'-'
          written(row,target,left.text+' '+sign+' (int64_t)'+item.text+' * '+factor.text,
            combine(left,sign,combine(item,'*',factor,line),line),uiText("Multiplies the right operand by ",'Умножает правый операнд на ')+factor.text+uiText(" and ",' и ')+(op==='add'?uiText("adds it to the left operand.",'прибавляет его к левому.'):uiText("subtracts it from the left operand.",'вычитает его из левого.')))
          continue
        }
        if (op==='mul') register(args[2],line)
        if (['lsl','shl','sal'].includes(op)) {
          right=scaleForShift(args.at(-1),line)
          operator='*'
        } else {
          right=operand(op==='inc'||op==='dec'?'1':args.at(-1),line)
          if (triple && spec.register.test(args[2])) throw new LessonError(line,uiText("The third operand of IMUL must be a number.",'Третий операнд IMUL должен быть числом.'))
          operator=({add:'+',inc:'+',sub:'-',dec:'-',mul:'*',imul:'*'})[op]
        }
        hint=({'+':uiText("Adds the operands",'Складывает операнды'),'-':uiText("Subtracts the right operand from the left",'Вычитает правый операнд из левого'),'*':uiText("Multiplies by a constant",'Умножает на постоянный коэффициент')})[operator]+
          uiText(" and writes the result to ",' и записывает результат в ')+target.toUpperCase()+'.'
      }
    }
    const expression=left.text+(operator?' '+operator+' '+right.text:'')
    written(row,target,expression,combine(left,operator,right,line),hint)
  }
  if (steps.at(-1).body!=='ret') throw new LessonError(steps.at(-1).line,uiText("End the example with ret.",'Завершите фрагмент командой ret.'))
  const output=steps.at(-1).value
  const code=[
    {text:'#include <stdint.h>'},
    {text:'/* All intermediate results must fit int32_t. */'},
    {text:'int32_t '+name+'(int32_t x) {'},
    {text:'    int32_t '+spec.input+' = x;'},
    ...steps.flatMap(s=>[...s.labels.map(label=>({text:'    /* '+label+' */'})),{line:s.line,text:'    '+s.c}]),
    {text:'}'},
  ]
  return {arch,name,syntax,input:spec.input,output:spec.output,steps,code,formula:formula(output),
    c:code.map(line=>line.text).join('\n')+'\n'}
}

export function traceLesson(program, value) {
  const x=integer(value)
  const registers={[program.input]:{value:Number(x),formula:'x'}}
  const frames=[{registers:{...registers}}]
  for (const step of program.steps) {
    if (step.target) {
      const {a,b}=step.value
      const result=checked(a*x+b,step.line)
      registers[step.target]={value:Number(result),formula:formula(step.value)}
    }
    frames.push({line:step.line,changed:step.target,registers:{...registers}})
  }
  return {frames,result:registers[program.output].value}
}

// Solve an ordinary integer equality exactly, then verify every intermediate.
export function solveLesson(program, value) {
  const target=integer(value), {a,b}=program.steps.at(-1).value
  if (a===0n) {
    if (target===b) throw new LessonError(0,uiText("The result does not depend on x. There is no unique input.",'Результат не зависит от x. Уравнение не определяет единственный аргумент.'))
    throw new LessonError(0,uiText("The result is constant. This target cannot be reached.",'Результат постоянный. Получить заданное число нельзя.'))
  }
  if ((target-b)%a!==0n) throw new LessonError(0,uiText("No integer solution.",'Уравнение не имеет целочисленного решения.'))
  const candidate=checked((target-b)/a,0)
  const {result}=traceLesson(program,candidate)
  if (BigInt(result)!==target) throw new LessonError(0,uiText("Check the sample arithmetic.",'Проверьте арифметику примера.'))
  return Number(candidate)
}

const paths={
  files:'M3 18V5h7l2 3h9v3 M3 18l3-7h16l-3 8H3Z',
  save:'M4 4h13l3 3v13H4z M8 4v6h8V4 M8 20v-6h8v6',
  lesson:'M3 6h12m-4-4 4 4-4 4m10 8H9m4-4-4 4 4 4M4 13l3 3m0-3-3 3m14-8h4m-2-2v4',
  code:'m7 6-6 6 6 6m10-12 6 6-6 6M14 4l-4 16',
  trace:'M3 5h13M3 12h6m-6 7h9M15 9l7 5-7 5z',
  help:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4.5 2.6Q12 12.5 12 14m0 3h.01',
  edit:'M6 15 17 4l3 3L9 18l-4 1zM4 22h16',
  download:'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  back:'m15 6-6 6 6 6',next:'m9 6 6 6-6 6',reset:'M4 10a8 8 0 1 1 1 7M4 4v6h6',
  end:'M5 5v14l10-7zM19 5v14',arrow:'M3 12h18m-6-6 6 6-6 6',close:'M6 6l12 12M6 18 18 6',
}
function element(tag,cls,...children) {
  const item=document.createElement(tag)
  if (cls) item.className='ar-'+cls
  item.append(...children)
  return item
}
function icon(name) {
  const make=tag=>document.createElementNS('http://www.w3.org/2000/svg',tag)
  const svg=make('svg'), path=make('path')
  svg.setAttribute('viewBox','0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  path.setAttribute('d',paths[name])
  svg.append(path)
  return svg
}
function button(action,label,glyph,run,compact=false) {
  const button=element('button','button')
  button.type='button'
  button.dataset.action=action
  button.title=label
  button.setAttribute('aria-label',label)
  if (glyph) button.append(icon(glyph))
  if (!compact) button.append(label)
  button.onclick=run
  return button
}
function dropdown(label,choices) {
  const input=element('select','select')
  input.setAttribute('aria-label',label)
  for (const [key,text] of choices) input.add(new Option(text,key))
  return input
}
function numberField(label,value) {
  const field=element('input','number')
  field.type='text'
  field.spellcheck=false
  field.autocomplete='off'
  field.maxLength=12
  field.value=value
  field.setAttribute('aria-label',label)
  return field
}
function colorC(text) {
  const code=element('code')
  if (/^\s*\/\*/.test(text)) return element('code','comment',text)
  for (const part of text.split(/(\b(?:u?int(?:8|16|32|64)_t|return|if|void|[0-9]+)\b|[A-Za-z_]\w*(?=\()|#include|<stdint\.h>)/g)) {
    if (/^(u?int(?:8|16|32|64)_t|return|if|void|#include)$/.test(part)) code.append(element('span','keyword',part))
    else if (/^([A-Za-z_]\w*|<stdint\.h>)$/.test(part)) code.append(element('span','name',part))
    else if (/^[0-9]+$/.test(part)) code.append(element('span','literal',part))
    else code.append(part)
  }
  return code
}

// Only source text and editor choices travel with a lesson. Never deserialize
// generated C, traces or interpreter state from a project file.
const projectFormat='rmx.assembly/1'
const projectKeys=['format','name','architecture','source','input','target','mode','step','line']
const sessions=new Map()
const mounted=new Map()
export function unsavedArithmetic(){
  const keys=new Set([...sessions].filter(([,s])=>s.dirty).map(([key])=>key))
  for(const [key,changed] of mounted){
    if(changed())keys.add(key)
    else keys.delete(key)
  }
  return [...keys]
}
const compilerExamples={
  arm64: '.text\n.globl _ticketPrice\n_ticketPrice:\n    add w8, w0, w0, lsl #1\n    add w0, w8, #7\n    ret',
  x86_64: '.text\n.globl ticketPrice\nticketPrice:\n    leal 7(%rdi,%rdi,2), %eax\n    retq',
}
const selectionExamples={
  arm64:'higherPrice:\n    cmp w0, w1\n    b.ge .done\n    mov w0, w1\n.done:\n    ret',
  x86_64:'higherPrice:\n    mov eax, edi\n    cmp eax, esi\n    jge .done\n    mov eax, esi\n.done:\n    ret',
}
const totalExamples={
  arm64:'add w0, w0, w1\nret',
  x86_64:'mov eax, edi\nadd eax, esi\nret',
}
const directExamples={
  arm64:['add w0, w0, #35\nret',examples.arm64[1],examples.arm64[2]],
  intel:['mov eax, edi\nadd eax, 35\nret',examples.x86_64[1],examples.x86_64[2]],
  att:['movl %edi, %eax\naddl $35, %eax\nretq','imull $3, %edi, %eax\naddl $7, %eax\nretq','movl $90, %eax\nsubl %edi, %eax\nretq'],
}

// Classic source links come from the text endpoint itself. Modern lessons
// are not consulted, even when a listing happens to fit both grammars.
export function classicView(doc,source) {
  const invalid=()=>{ throw new Error(uiText("Could not match C lines to the listing.",'Не удалось сопоставить строки C и листинга.')) }
  if (typeof doc?.code!=='string' || !Array.isArray(doc.listing) || !doc.listing.length ||
      doc.listing.length>textLimit.commands || doc.code.length>131072) invalid()
  const lines=source.split(/\r\n?|\n/)
  const steps=doc.listing.map(item=>{
    if (!Number.isInteger(item?.line) || item.line<1 || item.line>lines.length) invalid()
    return {line:item.line,address:item.address,hint:item.register&&item.name?
      uiText("The assignment to ",'Запись в ')+item.register.toUpperCase()+uiText(" appears in C as ",' обозначена в C как ')+item.name+'.':uiText("Intermediate value in C.",'Промежуточное значение на C.')}
  })
  let index=0
  const rows=doc.code.trimEnd().split('\n').map(text=>{
    if (/^\s+const /.test(text)) {
      if (index>=doc.listing.length) invalid()
      return {text,line:steps[index++].line}
    }
    if (/^\s+return /.test(text)) {
      // A ret line can be followed by comments or compiler directives.
      let line=steps.at(-1).line
      if (doc.returned) {
        const match=lines.findIndex((raw,i)=>i>=line && /\bret[lq]?\s*$/i.test(raw.split(/;|\/\/|#/,1)[0]))
        if (match>=0) {
          line=match+1
          steps.push({line,hint:uiText("Returns the function result.",'Возвращает итоговое значение функции.')})
        }
      }
      return {text,line}
    }
    return {text}
  })
  if (index!==doc.listing.length) invalid()
  return {code:doc.code,rows,steps}
}

function validName(name) {
  return typeof name==='string' && name.length<=96 && name.trim()===name &&
    !/^[.]|[\\/:*?"<>|\x00-\x1f\x7f]/.test(name) && /\S/.test(name)
}
export function normalizeAssembly(doc) {
  if (!doc || typeof doc!=='object' || Array.isArray(doc) ||
      Object.keys(doc).length!==projectKeys.length || !projectKeys.every(key=>Object.hasOwn(doc,key)) ||
      doc.format!==projectFormat || !validName(doc.name) || !['arm64','x86_64'].includes(doc.architecture) ||
      typeof doc.source!=='string' || doc.source.length>textLimit.characters || doc.source.includes('\0') ||
      ![doc.input,doc.target].every(value=>typeof value==='string' && value.length<=12 && !/[\r\n\0]/.test(value)) ||
      !['translate','emulate'].includes(doc.mode) || !Number.isInteger(doc.step) || doc.step<0 || doc.step>64 ||
      !Number.isInteger(doc.line) || doc.line<1 || doc.line>textLimit.lines) {
    throw new Error(uiText("Invalid project format. Select an .rmx-asm.json file.",'Неверный формат проекта. Выберите файл .rmx-asm.json.'))
  }
  return Object.fromEntries(projectKeys.map(key=>[key,doc[key]]))
}
export function listingArchitecture(source,fallback='arm64') {
  for (const line of source.split(/\r\n?|\n/)) {
    const code=line.split(/;|\/\/|#/,1)[0]
    if (/\.(?:att|intel)_syntax\b|\b(?:[abcd][lhx]|[sd]il?|e(?:ax|bx|cx|dx|si|di)|r(?:ax|bx|cx|dx|si|di|bp|sp)|r(?:[89]|1[0-5])[bwd]?|retq)\b/i.test(code)) return 'x86_64'
    if (/\b(?:[wx](?:\d|[12]\d|30|zr)|sp)\b/i.test(code)) return 'arm64'
  }
  return architectureOf(fallback)
}

export function mountArithmetic(host,ctx={}) {
  const el=element
  let arch=architectureOf(ctx.initial?.architecture || 'arm64')
  let mode=ctx.mode==='emulate'?'emulate':'translate'
  const sessionKey=ctx.projectId ?? null
  const endpoint=sessionKey!==null && ctx.api ? '/projects/'+encodeURIComponent(sessionKey)+'/assembly' : null
  const session=sessions.get(sessionKey)
  const drafts=new Map(session?.drafts)
  const initial=typeof ctx.initial?.source==='string'
  if (initial) drafts.set(arch,{source:ctx.initial.source,name:'add35.s'})
  let filename='add35.s',original,prior=initial && session?{doc:session.doc,original:session.original}:session?.prior
  let revision=null,busy=false,conflict=false,saved=null,touched=initial || !!session
  let chosen=drafts.has(arch)?'draft':'0'
  let program,trace,problem,current=0,line=1,dead=false,legacy=null,request=null,direct=false
  const root=el('section','root')
  root.setAttribute('aria-label',uiText("Function arithmetic",'Арифметика функций'))
  const selectArch=dropdown(uiText("Architecture",'Архитектура'),[['arm64','ARM64'],['x86_64','x86-64']])
  selectArch.value=arch
  const syntax=dropdown(uiText("C 1.5 syntax",'Синтаксис C 1.5'),[['auto',uiText("Auto",'Авто')],['intel','Intel'],['att','AT&T'],['arm64','ARM64']])
  syntax.hidden=true
  const selectLesson=dropdown(uiText("Example",'Учебный пример'),[
    ['0','add35 · x + 35'],['1','3 × x + 7'],['2','90 − x'],['compiler','ticketPrice'],['compare',uiText("Compare prices",'Сравнить цены')],
    ['sum',uiText("Add two prices",'Сумма двух цен')],['draft',uiText("My example",'Мой фрагмент')],
  ])
  const draftOption=selectLesson.options[6]
  const help=el('dialog','help')
  help.setAttribute('aria-label',uiText("Syntax and limits",'Синтаксис и ограничения'))
  const showHelp=()=>help.showModal()
  help.append(el('header','bar',el('h2','',uiText("Classroom instructions",'Учебные команды')),button('close',uiText("Close",'Закрыть'),'close',()=>help.close(),true)),
    el('p','',uiText("For step-by-step practice, enter a function of one argument x and end with ret. The first label names the C function. The parser accepts .text, .globl and compiler directives.",'Для пошагового примера введите функцию одного аргумента x с командой ret в конце. Первая метка задаёт имя функции на C. Допускаются .text, .globl и служебные директивы компилятора.')),
    el('h3','',uiText("Text translation",'Текстовый перевод')),
    el('p','',uiText("Up to eight input registers, 128 instructions, 256 lines and 16,384 characters. Without ret, the last assignment supplies the result. MOVSX, MOVZX, MOVSXD, SXTW and UXTW extend values. Address and byte columns are for display only.",'До восьми входных регистров, 128 команд, 256 строк и 16 384 символов. Без ret результатом служит последнее присваивание. Расширение разрядности доступно через MOVSX, MOVZX, MOVSXD, SXTW и UXTW. Адреса и колонки байтов используются только для отображения.')),
    el('p','',uiText("Compare prices shows a single forward branch after CMP. Signed comparisons become an if statement. These listings support reading, exporting C and saving projects.",'Пример «Сравнить цены» показывает один переход вперёд после CMP. Сравнения со знаком переводятся в if. Для таких листингов доступны просмотр, экспорт C и проекты.')),
    el('p','',uiText("C 1.5 sends a straight-line listing to the local service for translation. Choose a syntax or keep Auto. Select Translate or press ⌘↵ or Ctrl+Enter. Export saves the displayed version.",'Вкладка «C 1.5» переводит прямой листинг через локальную службу. Выберите синтаксис или оставьте «Авто». Нажмите «Перевести» либо ⌘↵ или Ctrl+Enter. Экспорт сохраняет показанный вариант.')),
    el('p','',uiText("Enter integers in decimal, 0x or 0b notation for simple sums, differences and products. Example inputs start at 65. Overflow keeps the low bits of the unsigned result.",'Для простых сумм, разностей и произведений введите целые числа в десятичной записи, 0x или 0b. В учебных примерах начальное значение каждого входа равно 65. При переполнении сохраняются младшие биты беззнакового результата.')),
    el('h3','','ARM64 · W0 → W0'),el('code','','mov, add, sub, mul, neg, lsl, madd, msub, ret'),
    el('p','',uiText("Use W0…W28 or X0…X28. The initial value of x is in W0 or X0. Both operands of mul must be registers.",'Используйте W0…W28 или X0…X28. В начале x хранится в W0 или X0. У mul оба операнда должны быть регистрами.')),
    el('h3','',uiText("x86-64 · Intel and AT&T",'x86-64 · Intel и AT&T')),el('code','','mov, add, sub, imul, inc, dec, neg, shl, sal, lea, ret'),
    el('p','',uiText("Intel puts the destination on the left, AT&T on the right. The examples below calculate 3 × x + 7.",'В Intel получатель слева, в AT&T справа. Записи ниже вычисляют 3 × x + 7.')),
    el('pre','example','lea eax, [rdi + rdi*2 + 7]\nleal 7(%rdi,%rdi,2), %eax'),
    el('p','',uiText("The input is in EDI or RDI. If it is absent and the first input register is ECX or RCX, the example uses the Windows x64 convention. The result comes from EAX or RAX.",'Вход — EDI или RDI. Если этот регистр отсутствует и функция сначала читает ECX или RCX, используется соглашение Windows x64. Результат берётся из EAX или RAX.')),
    el('h3','',uiText("Files and projects",'Файлы и проекты')),
    el('p','',uiText("⌘O or Ctrl+O opens a listing or JSON. ⌘S or Ctrl+S saves the project. Add Shift to save only the listing. Import executes no instructions.",'⌘O или Ctrl+O открывает листинг или JSON. ⌘S или Ctrl+S сохраняет проект. С Shift сохраняется только листинг. Импорт не запускает инструкции.')),
    el('h3','',uiText("Step-by-step model",'Пошаговая модель')),
    el('p','',uiText("Up to 64 instructions. Use one register width. Values are limited to −2,147,483,648 through 2,147,483,647 even with 64-bit names. Keep one factor constant. Write numbers as 35 or 0x23.",'До 64 команд. Используйте регистры одной разрядности. Даже для 64-битных имён расчёт ограничен интервалом от −2 147 483 648 до 2 147 483 647. Один множитель всегда постоянный. Числа можно записать как 35 или 0x23.')),
    el('p','',uiText("The step model works without branches, machine code or memory access. Paired x86 setup instructions are marked with comments. In add35, saved is a copy of the argument.",'Пошаговая модель работает без переходов, машинного кода и доступа к памяти. Парная обвязка функции x86 отмечена комментариями. В примере add35 копия аргумента обозначена saved.')))
  const translate=button('translate',uiText("Translate to C",'Перевод в C'),'code',()=>switchMode('translate'))
  const emulate=button('emulate',uiText("Step by step",'По шагам'),'trace',()=>switchMode('emulate'))
  const classic=button('classic','C 1.5',null,()=>switchMode('classic'))
  classic.hidden=!ctx.api
  classic.title=uiText("Translate a straight-line listing in the local service",'Отдельный перевод прямого листинга через локальную службу')
  const runClassic=button('classic-run',uiText("Translate",'Перевести'),'code',toggleListing)
  runClassic.title=uiText("Translate to C · ⌘↵ or Ctrl+Enter",'Перевести на C · ⌘↵ или Ctrl+Enter')
  const openFiles=button('files',uiText("Files and projects",'Файлы и проекты'),'files',showFiles)
  const quickSave=button('quick-save',endpoint?uiText("Save to project",'Сохранить в проект'):uiText("Save project file",'Скачать проект'),'save',saveProject,true)
  const top=el('header','top',el('h1','title',icon('lesson'),uiText("Arithmetic",'Арифметика')),
    el('div','tabs',translate,emulate,classic),el('div','options',selectArch,syntax,openFiles,quickSave,button('help',uiText("Syntax",'Синтаксис'),'help',showHelp,true)))

  const gutter=el('div','gutter'), marker=el('div','marker')
  const source=el('textarea','source')
  source.spellcheck=false
  source.maxLength=textLimit.characters
  source.wrap='off'
  source.autocomplete='off'
  source.setAttribute('autocapitalize','off')
  source.setAttribute('autocorrect','off')
  source.setAttribute('aria-label',uiText("Assembly text",'Код на ассемблере'))
  const abi=el('span','abi'), hint=el('div','hint')
  hint.setAttribute('role','status')
  const fileLabel=el('h2','filename',filename), version=el('span','version')
  const left=el('section','panel',el('header','bar',el('div','doc',fileLabel,version),abi,selectLesson),
    el('div','sheet',gutter,el('div','type',marker,source)),hint)
  const right=el('section','panel'), rightBar=el('header','bar'), body=el('div','body'), tools=el('div','tools')
  right.append(rightBar,body,tools)
  const input=numberField(uiText("Input x",'Аргумент x'),'65'), target=numberField(uiText("Target result",'Целевой результат'),'100')
  const expression=el('code','formula'), result=el('output','result')
  result.setAttribute('aria-label',uiText("Result",'Итог'))
  const solve=button('solve',uiText("Find x",'Найти x'),null,solveTarget)
  const solved=el('span','solved')
  solved.setAttribute('role','status')
  const preview=el('section','preview',
    el('div','evaluation',el('label','','x',input),icon('arrow'),expression,icon('arrow'),result),
    el('div','inverse',el('label','',uiText("Target",'Цель'),target),solve,solved))
  const inputError=el('p','input-error')
  inputError.setAttribute('role','alert')
  const files=el('dialog','help')
  files.classList.add('ar-files')
  files.setAttribute('aria-label',uiText("Files and projects",'Файлы и проекты'))
  const picker=el('input')
  picker.type='file'
  picker.accept='.asm,.s,.inc,.txt,.json,text/plain,application/json'
  picker.setAttribute('aria-label',uiText("Open listing or project",'Открыть листинг или проект'))
  picker.hidden=true
  const rename=el('input','rename')
  rename.maxLength=96
  rename.setAttribute('aria-label',uiText("Listing name",'Имя листинга'))
  const restore=button('restore',uiText("Restore previous",'Вернуть предыдущий'),'back',()=>{ if (prior) replaceWith(prior.doc,prior.original) })
  const saveListing=button('save-source',uiText("Save listing",'Сохранить листинг'),'download',()=>saveAs(false))
  const saveJSON=button('save-json',uiText("Save project file",'Скачать проект'),'download',()=>saveAs(true))
  const load=button('project-load',uiText("From project",'Из проекта'),'files',()=>sync('load'))
  const save=button('project-save',uiText("Save to project",'Сохранить в проект'),'save',saveProject)
  const notice=el('p','notice')
  notice.setAttribute('role','status')
  files.append(el('header','bar',el('h2','',uiText("Files and projects",'Файлы и проекты')),button('files-close',uiText("Close",'Закрыть'),'close',()=>files.close(),true)),
    el('label','rename-label',uiText("Listing name",'Имя листинга'),rename),
    el('div','file-actions',button('open',uiText("Open file",'Открыть файл'),'files',()=>picker.click()),saveListing),
    el('p','',uiText("Open a UTF-8 listing or .rmx-asm.json project. Use one function up to 16,384 characters.",'Откройте листинг UTF-8 или проект .rmx-asm.json. Поддерживается одна функция до 16 384 символов.')),
    el('h3','',uiText("Portable project",'Переносимый проект')),
    el('p','',uiText("JSON includes text, architecture, input, target and selected step. The translation is recalculated when opened.",'В JSON входят текст, архитектура, аргумент, цель и выбранный шаг. При открытии перевод вычисляется заново.')),
    el('div','file-actions',saveJSON,restore))
  if (endpoint) files.append(el('h3','',uiText("Current library project",'Текущий проект в библиотеке')),el('div','file-actions',load,save))
  files.append(notice)
  const numbers=el('section','classic-numbers')
  numbers.hidden=true
  numbers.setAttribute('aria-label',uiText("C 1.5 calculation",'Прямой расчёт C 1.5'))
  root.append(top,el('div','work',left,right),preview,numbers,inputError,help,files,picker)
  host.replaceChildren(root)

  const previous=button('previous',uiText("Back",'Назад'),'back',()=>step(current-1),true)
  const next=button('step',uiText("Step",'Шаг'),'next',()=>step(current+1))
  const reset=button('reset',uiText("Reset",'Сначала'),'reset',()=>step(0),true)
  const finish=button('finish',uiText("Go to result",'К ответу'),'end',()=>step(program.steps.length))
  const slider=el('input','slider')
  slider.type='range'
  slider.min='0'
  slider.setAttribute('aria-label',uiText("Step number",'Номер шага'))
  slider.oninput=()=>step(Number(slider.value))
  const counter=el('span','counter')
  const exportC=async action=>{
    try { if ((program||legacy) && !dead) await action(legacy?'compute.c':program.name+'.c',legacy?.code || program.c) }
    catch (error) { if (!dead) ctx.notify?.(error.message) }
  }
  const edit=button('edit',uiText("Open in editor",'В редактор'),'edit',()=>exportC(ctx.edit))
  const download=button('download',uiText("Save C",'Сохранить C'),'download',()=>exportC(ctx.download),true)

  // The 1.5 view is opt-in. Never send drafts while the user is typing, and
  // discard an older answer if the source changed before the reply arrived.
  async function toggleListing() {
    if (legacy && !direct) { legacy=null; renderRight(); return }
    if (request || !ctx.api) return
    const token=request={}
    if (direct) problem=legacy=null
    const text=source.value
    const architecture=direct?syntax.value:arch==='arm64'?'arm64':'auto'
    renderRight()
    try {
      const payload={source:text,architecture}
      if (direct) payload.preview=chosen==='draft'?'constant':'example'
      const doc=await ctx.api('/assembly',{method:'POST',body:JSON.stringify(payload)})
      if (dead || token!==request || mode!=='translate') return
      legacy=classicView(doc,text)
      if (direct) classicNumbers(doc,payload)
      if (direct && ['intel','att','arm64'].includes(doc.architecture)) {
        arch=selectArch.value=architectureOf(doc.architecture)
        abi.textContent=({intel:'Intel',att:'AT&T',arm64:'ARM64'})[doc.architecture]+' · '+doc.width+uiText(" bits",' бит')
      }
    } catch (error) {
      if (request===token && !dead) {
        if (direct) {
          const detail=String(error?.message||uiText("Local service unavailable.",'Локальная служба недоступна.'))
          const match=/^Line (\d+)(?:: | )(.+)$/.exec(detail)
          problem=new LessonError(match?Number(match[1]):0,match?match[2]:detail)
        } else announce(error)
      }
    } finally {
      if (!dead && token===request) { request=null; renderRight() }
    }
  }

  function snapshot() {
    return {format:projectFormat,name:filename,architecture:arch,source:source.value,
      input:input.value,target:target.value,mode,step:current,line:Math.min(line,textLimit.lines)}
  }
  function status() {
    const doc=snapshot()
    const dirty=saved?['name','architecture','source','input','target'].some(key=>doc[key]!==saved[key]):touched
    const label=busy?uiText("Syncing…",'Синхронизация…'):conflict?uiText("Revision conflict",'Конфликт версий'):
      !endpoint && original?.text===doc.source?uiText("Local file",'Локальный файл'):
      dirty?(endpoint?uiText("Changes pending",'Есть изменения'):uiText("Draft",'Черновик')):saved?uiText("Revision ",'Версия ')+revision:initial?uiText("Listing",'Листинг'):uiText("Example",'Учебный пример')
    version.textContent=label
    version.classList.toggle('ar-invalid',conflict)
    version.classList.toggle('ar-modified',dirty && !conflict)
    fileLabel.textContent=filename
    fileLabel.title=filename+' · '+label
    restore.disabled=!prior
    load.disabled=busy
    save.disabled=busy || conflict || revision===null
    quickSave.disabled=endpoint?save.disabled:!ctx.download
    saveJSON.disabled=saveListing.disabled=!ctx.download
  }
  function announce(reason) {
    if (dead) return
    const message=reason?.message || String(reason)
    notice.textContent=message
    if (!files.open) {
      if (ctx.notify) ctx.notify(message)
      else showProblem(message)
    }
  }
  function showFiles() {
    rename.value=filename
    rename.removeAttribute('aria-invalid')
    notice.textContent=conflict?uiText("Save your draft as JSON before loading another revision.",'Сохраните свой черновик в JSON перед загрузкой другой версии.'):''
    status()
    files.showModal()
  }
  function changeName() {
    const value=rename.value.trim()
    if (!validName(value)) {
      rename.setAttribute('aria-invalid','true')
      announce(uiText("Enter a file name without paths or reserved characters.",'Введите имя файла без пути или служебных знаков.'))
      return false
    }
    rename.removeAttribute('aria-invalid')
    if (value!==filename) {
      filename=value
      rememberDraft()
      status()
    }
    return true
  }
  rename.onchange=changeName
  function rememberDraft() {
    touched=true
    drafts.set(arch,{name:filename,source:source.value,original})
    draftOption.disabled=false
    selectLesson.value=chosen='draft'
  }
  function applyDocument(doc,opened) {
    arch=selectArch.value=doc.architecture
    filename=doc.name
    original=opened
    source.value=doc.source
    input.value=doc.input
    target.value=doc.target
    source.scrollTop=source.scrollLeft=0
    source.setSelectionRange(0,0)
    line=Math.min(doc.line,source.value.split('\n').length)
    const requested=line
    mode=direct?'translate':doc.mode
    rememberDraft()
    compile()
    switchMode(direct?'classic':mode)
    if (mode==='emulate' && trace) step(doc.step)
    else if (!problem) indicate(requested,true)
    status()
  }
  function replaceWith(doc,opened) {
    prior={doc:snapshot(),original}
    applyDocument(doc,opened)
    if (files.open) files.close()
  }
  async function saveAs(project) {
    if (dead || !ctx.download || (files.open && !changeName())) return
    try {
      const doc=snapshot()
      const stem=doc.name.replace(/\.(?:asm|s|inc|txt)$/i,'')
      const name=project?stem+'.rmx-asm.json':/\.(?:asm|s|inc|txt)$/i.test(doc.name)?doc.name:doc.name+'.s'
      let content=doc.source
      if (project) content=JSON.stringify(normalizeAssembly(doc),null,2)+'\n'
      else if (original) {
        content=original.text===doc.source?original.raw:original.bom+doc.source.replace(/\n/g,original.newline)
      }
      const path=await ctx.download(name,content)
      if (path && !dead && files.open) notice.textContent=uiText("Saved · ",'Сохранено · ')+name
    } catch (error) { announce(error) }
  }
  function saveProject() {
    if (files.open && !changeName()) return
    if (endpoint) sync('save')
    else saveAs(true)
  }
  async function openFile(file) {
    const before=JSON.stringify(snapshot())
    try {
      if (file.size>131072) throw new Error(uiText("Choose a file up to 128 KiB.",'Выберите файл размером до 128 КиБ.'))
      const data=await file.arrayBuffer()
      if (dead) return
      let text
      try { text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data) }
      catch { throw new Error(uiText("Save the listing as UTF-8 text.",'Сохраните листинг как текст в UTF-8.')) }
      const raw=text, bom=raw.startsWith('\ufeff')?'\ufeff':''
      text=raw.slice(bom.length)
      let doc,opened
      if (/\.json$/i.test(file.name)) {
        try { doc=normalizeAssembly(JSON.parse(text)) }
        catch { throw new Error(uiText("Expected an .rmx-asm.json project with source text and preferences.",'Ожидается проект .rmx-asm.json с исходным текстом и настройками.')) }
      } else {
        const newline=text.match(/\r\n?|\n/)?.[0] || '\n'
        text=text.replace(/\r\n?/g,'\n')
        if (text.includes('\0') || text.length>textLimit.characters) throw new Error(uiText("Expected a text listing up to 16,384 characters.",'Ожидается текстовый листинг до 16 384 символов.'))
        opened={text,raw,bom,newline}
        doc={...snapshot(),name:validName(file.name)?file.name:'lesson.s',source:text,
          architecture:listingArchitecture(text,arch),step:0,line:1}
      }
      if (before!==JSON.stringify(snapshot())) {
        announce(uiText("The text changed while reading the file. Open it again.",'Во время чтения текст изменился. Откройте файл ещё раз.'))
        return
      }
      replaceWith(doc,opened)
    } catch (error) { announce(error) }
  }
  picker.onchange=()=>{
    const file=picker.files[0]
    picker.value=''
    if (file) openFile(file)
  }
  async function sync(intent) {
    if (!endpoint || busy || dead || (intent==='save' && (revision===null || conflict))) return
    const before=snapshot()
    busy=true
    status()
    try {
      const response=await ctx.api(endpoint,intent==='save'?
        {method:'PUT',body:JSON.stringify({revision,assembly:normalizeAssembly(before)})}:{method:'GET'})
      if (dead) return
      if (!Number.isSafeInteger(response.revision) || response.revision<0) throw new Error(uiText("Unknown project version.",'Неизвестная версия проекта.'))
      const remote=response.assembly===null?null:normalizeAssembly(response.assembly)
      if (intent==='save' && !remote) throw new Error(uiText("Could not confirm the save.",'Не удалось подтвердить сохранение.'))
      const newer=JSON.stringify(before)!==JSON.stringify(snapshot())
      const staleRevision=session && session.revision!==null && response.revision!==session.revision
      saved=remote
      revision=response.revision
      conflict=false
      if (intent==='save') {
        announce(newer?uiText("Earlier revision saved. New edits are still in the editor.",'Сохранена предыдущая версия. Новые правки остались в редакторе.'):uiText("Listing and settings saved in project.",'Листинг и настройки сохранены в проекте.'))
      } else if (newer) {
        conflict=!!remote
        announce(uiText("The editor changed while reading. Your text is still in this window.",'Во время чтения редактор изменился. Текущий текст сохранён в окне.'))
      } else if (intent==='start' && (initial || session || touched)) {
        conflict=!!(session?.conflict || (staleRevision && session.dirty))
        if (conflict) announce(uiText("Project revision changed. Your draft is still in the editor.",'Версия проекта изменилась. Ваш черновик остался в редакторе.'))
        else if (initial && remote) announce(uiText("This project has a listing. Open it in Files and projects.",'В проекте уже есть листинг. Открыть его можно через «Файлы и проекты».'))
        else if (staleRevision && !session.dirty && remote) applyDocument(remote)
      } else if (remote) {
        if (intent==='load') replaceWith(remote)
        else applyDocument(remote)
      } else if (intent==='load') announce(uiText("This project has no saved listing yet.",'В этом проекте пока нет сохранённого листинга.'))
    } catch (error) {
      if (intent==='save' && (error.status===409 || /409|conflict|revision|конфликт|верси[яи]/i.test(error.message))) {
        conflict=true
        announce(uiText("Project changed. Save the draft as JSON, then select From project to load the latest revision.",'Проект уже изменён. Скачайте свой черновик в JSON и откройте свежую версию через «Из проекта».'))
      } else announce(error)
    } finally {
      busy=false
      if (!dead) status()
    }
  }
  function keyboard(event) {
    if (dead || document.querySelector('dialog[open]') || event.isComposing || !(event.metaKey || event.ctrlKey) || event.altKey) return
    if (direct && event.key==='Enter') {
      event.preventDefault()
      event.stopPropagation()
      if (!runClassic.disabled) toggleListing()
      return
    }
    if (!['KeyO','KeyS'].includes(event.code)) return
    event.preventDefault()
    event.stopPropagation()
    if (event.code==='KeyO') picker.click()
    if (event.code==='KeyS') {
      if (event.shiftKey) saveAs(false)
      else if (quickSave.disabled) showFiles()
      else saveProject()
    }
  }
  function showProblem(message='') {
    inputError.textContent=message
    inputError.hidden=!message
  }
  function lineHeight() { return parseFloat(getComputedStyle(source).lineHeight) || 26 }
  function syncScroll() {
    gutter.scrollTop=source.scrollTop
    marker.style.transform='translateY('+((line-1)*lineHeight()-source.scrollTop)+'px)'
  }
  function indicate(n,reveal=false) {
    line=Math.max(1,n || 1)
    if (reveal) {
      const y=(line-1)*lineHeight()
      if (y<source.scrollTop || y+lineHeight()+20>source.scrollTop+source.clientHeight) {
        source.scrollTop=Math.max(0,y-source.clientHeight/2)
      }
    }
    syncScroll()
    marker.classList.toggle('ar-invalid',!!problem)
    for (const row of root.querySelectorAll('[data-line]')) {
      const active=Number(row.dataset.line)===line
      row.classList.toggle('ar-active',active)
      if (active && row.parentElement===body && mode==='translate') {
        const offset=row.offsetTop-body.scrollTop
        if (offset<0 || offset+row.offsetHeight>body.clientHeight) body.scrollTop=row.offsetTop-body.clientHeight/2
      }
    }
    hint.classList.toggle('ar-invalid',!!problem)
    const part=(legacy?.steps || program?.steps)?.find(step=>step.line===line)
    hint.replaceChildren()
    if (problem) hint.append(problem.message)
    else hint.append(el('span','line-label',uiText("Line ",'Строка ')+line+(part?.address?' · '+part.address:'')),
      part?.hint || (direct&&!legacy?uiText("Up to 128 instructions and eight input registers.",'До 128 команд и 8 входных регистров.'):uiText("Label, comment or blank line.",'Метка, комментарий или пустая строка.')))
    status()
  }
  function chooseLine(n,focus) {
    if (problem) n=problem.line || 1
    if (mode==='emulate' && trace) {
      const index=program.steps.findIndex(item=>item.line===n)
      if (index>=0) step(index+1)
    } else if (mode==='translate') {
      indicate(n,true)
      if (focus) {
        const start=source.value.split('\n').slice(0,n-1).reduce((sum,s)=>sum+s.length+1,0)
        source.focus({preventScroll:true})
        source.setSelectionRange(start,start)
      }
    }
  }
  function renderSource() {
    const count=Math.min(textLimit.lines,source.value.split('\n').length)
    if (gutter.children.length===count) return
    gutter.replaceChildren()
    for (let i=1;i<=count;i++) {
      const row=el('button','line-number',String(i))
      row.type='button'
      row.tabIndex=-1
      row.dataset.line=String(i)
      row.setAttribute('aria-label',uiText("Line ",'Строка ')+i)
      row.onclick=()=>chooseLine(i,true)
      gutter.append(row)
    }
  }
  function renderSteps() {
    const frame=trace.frames[current], entry=program.steps[current-1]
    counter.textContent=uiText("Step ",'Шаг ')+current+uiText(" of ",' из ')+program.steps.length
    slider.max=String(program.steps.length)
    slider.value=String(current)
    previous.disabled=reset.disabled=current===0
    next.disabled=finish.disabled=current===program.steps.length
    const statement=entry?.c || 'int32_t '+program.input+' = x;'
    const head=el('div','statement',el('span','location',entry?uiText("Line ",'Строка ')+entry.line:uiText("Input",'На входе')),colorC(statement))
    const table=el('table','registers')
    table.append(el('thead','',el('tr','',...[uiText("Register",'Регистр'),uiText("Value",'Значение'),uiText("In terms of x",'Через x')].map(text=>el('th','',text)))))
    const list=el('tbody')
    for (const [name,cell] of Object.entries(frame.registers)) {
      const tr=el('tr',name===frame.changed?'changed':'',
        el('th','',name==='saved'?'saved':name.toUpperCase()),el('td','',String(cell.value)),el('td','',cell.formula))
      list.append(tr)
    }
    table.append(list)
    body.replaceChildren(head,table)
    const changed=list.querySelector('.ar-changed')
    if (changed && changed.getBoundingClientRect().bottom>body.getBoundingClientRect().bottom) {
      body.scrollTop+=changed.getBoundingClientRect().bottom-body.getBoundingClientRect().bottom+8
    }
    indicate(entry?.line || program.steps[0].line,true)
    if (current===0) hint.textContent=uiText("The input x is in ",'Аргумент x находится в ')+program.input.toUpperCase()+uiText(". Select Step to see the first instruction.",'. Нажмите «Шаг», чтобы увидеть первую команду.')
  }
  function step(n) {
    if (!trace) return
    current=Math.max(0,Math.min(n,program.steps.length))
    renderSteps()
  }
  function classicNumbers(doc,payload) {
    numbers.replaceChildren()
    if (doc.preview_note) {
      numbers.append(el('span','tip',doc.preview_note))
      return
    }
    if (!doc.output?.id || !Array.isArray(doc.parameters) || doc.parameters.length>8) return
    const view=legacy, fields=[], out=el('output','classic-result')
    out.setAttribute('aria-live','polite')
    const calculate=button('classic-calculate',uiText("Calculate",'Вычислить'),null,submit)
    let version=0
    function show(calc,message=uiText("Enter numbers",'Введите числа')) {
      delete out.dataset.value
      const value=calc?.solutions?.[0]?.value
      if (calc?.status!=='evaluated' || !/^0x[0-9a-f]{1,16}$/i.test(value)) {
        out.textContent=message
        return
      }
      out.dataset.value=String(BigInt(value))
      out.replaceChildren(el('strong','',out.dataset.value),el('small','',value+' · uint'+doc.width+'_t'))
    }
    // A ret can return an earlier write. Later input registers are out of scope.
    const end=doc.operations?.findIndex(op=>op.output.id===doc.output.id)
    const used=end>=0?new Set(doc.operations.slice(0,end+1).flatMap(op=>op.inputs.map(item=>item.id))):null
    for (const param of doc.parameters) {
      const id='input:'+param.name
      if (used && !used.has(id)) continue
      const field=numberField(uiText("Input ",'Вход ')+param.name,payload.preview==='example'?'65':'')
      field.classList.add('ar-classic-number')
      field.dataset.input=id
      field.maxLength=68
      field.placeholder=uiText("integer",'целое')
      field.oninput=()=>{version++; calculate.disabled=false; show(null,uiText("Select Calculate",'Нажмите «Вычислить»'))}
      field.onkeydown=e=>{if (e.key==='Enter') {e.preventDefault(); e.stopPropagation(); calculate.click()}}
      fields.push(field)
      numbers.append(el('label','',param.name,field))
    }
    if (fields.length) numbers.append(calculate)
    else numbers.append(el('span','tip',uiText("Constant",'Константа')))
    numbers.append(out)
    show(doc.calculation)
    async function submit() {
      const token=++version
      const inputs=Object.fromEntries(fields.map(field=>[field.dataset.input,field.value.trim()]))
      const invalid=fields.find(field=>!/^[+-]?(?:0x[0-9a-f]+|0b[01]+|[0-9]+)$/i.test(field.value.trim()))
      if (invalid) {
        show(null,uiText("Enter an integer in ",'Введите целое число в поле ')+invalid.dataset.input.slice(6))
        invalid.focus()
        return
      }
      calculate.disabled=true
      show(null,uiText("Calculating…",'Считаем…'))
      const active=()=>!dead && legacy===view && version===token
      try {
        const body=JSON.stringify({source:payload.source,architecture:payload.architecture,
          calculation:{value_id:doc.output.id,inputs}})
        const reply=await ctx.api('/assembly',{method:'POST',body})
        if (active()) show(reply.calculation,uiText("Check your numbers.",'Проверьте числа.'))
      } catch (error) {
        if (active()) show(null,error.message || uiText("Check your numbers.",'Проверьте числа.'))
      } finally {
        if (active()) calculate.disabled=false
      }
    }
  }
  function renderRight() {
    if (!legacy || !direct) numbers.replaceChildren()
    numbers.hidden=!numbers.childElementCount
    preview.hidden=!!(program?.viewOnly || legacy || direct)
    emulate.disabled=preview.hidden && !direct
    emulate.title=legacy&&!direct?uiText("Return to the original translation to see the steps.",'Вернитесь к исходному переводу, чтобы посмотреть шаги.'):
      program?.viewOnly?uiText("This listing supports only C translation.",'Для этого листинга доступен только перевод в C.'):uiText("Step by step",'По шагам')
    rightBar.replaceChildren(el('h2','',direct?'C 1.5':mode==='translate'?uiText("C code",'Код на C'):uiText("Registers",'Регистры')))
    body.replaceChildren()
    tools.replaceChildren()
    body.className=mode==='translate'?'ar-body ar-code':'ar-body ar-trace'
    if (direct) {
      runClassic.disabled=!!request || !source.value.trim()
      tools.append(runClassic,el('span','tip',legacy?uiText("Select a C line to go to the instruction.",'Выберите строку C для перехода к команде.'):uiText("Local translation · ⌘↵ or Ctrl+Enter",'Локальный перевод · ⌘↵ или Ctrl+Enter')))
      if (!legacy) {
        body.append(el('div','empty',icon('code'),
          el('strong','',problem?uiText("Check the listing",'Проверьте листинг'):request?uiText("Translating…",'Переводим…'):uiText("Straight-line translation",'Прямой перевод листинга')),
          el('span','',problem?.message || (request?uiText("Waiting for the local service.",'Ждём локальную службу.'):
            uiText("Enter Intel, AT&T or ARM64 instructions and select Translate. Each assignment gets a name in C.",'Введите команды Intel, AT&T или ARM64 и нажмите «Перевести». Каждая запись получит своё имя в C.')))))
        indicate(problem?.line || line,!!problem)
        return
      }
      body.classList.add('ar-classic-code')
    } else if (!program || (mode==='emulate' && !trace)) {
      body.append(el('div','empty',icon('code'),
        el('strong','',!program?uiText("Check assembly",'Проверьте ассемблер'):uiText("Check input",'Проверьте аргумент')),
        el('span','',problem?.message || inputError.textContent)))
      tools.append(button('syntax',uiText("Syntax",'Синтаксис'),'help',showHelp))
      indicate(problem?.line || 1)
      return
    }
    if (mode==='translate') {
      const actions=el('div','options')
      if (ctx.edit) actions.append(edit)
      if (ctx.download) actions.append(download)
      rightBar.append(actions)
      for (const [index,row] of (legacy?.rows || program.code).entries()) {
        const node=el(row.line?'button':'div','row',el('span','counter',String(index+1)),colorC(row.text))
        if (row.line) {
          node.dataset.line=String(row.line)
          node.type='button'
          node.title=uiText("Show line ",'Показать строку ')+row.line+uiText(" in assembly",' в ассемблере')
          node.onclick=()=>chooseLine(row.line,true)
        }
        body.append(node)
      }
      if (direct) {
        indicate(line)
        return
      }
      if (ctx.api && !program.steps.some(s=>['cmp','cmpl','cmpq','madd','msub','str','push','nop'].includes(s.op))) {
        const toggle=button('c15',legacy?uiText("Registers",'К регистрам'):request?uiText("Translating…",'Перевод…'):uiText("Compare with 1.5",'Сравнить с 1.5'),null,toggleListing)
        toggle.disabled=!!request
        toggle.setAttribute('aria-pressed',String(!!legacy))
        toggle.title=legacy?uiText("Return to the translation with register names",'Вернуться к переводу с именами регистров'):uiText("Translate locally in 1.5 style",'Перевести локально в стиле версии 1.5')
        tools.append(toggle)
      }
      if (legacy) tools.append(el('span','tip',uiText("Each assignment maps to its own C constant.",'Каждой записи соответствует отдельная константа C.')))
      else if (program.viewOnly) {
        const params=program.parameters.map(item=>item.name.toUpperCase()).join(', ') || uiText("Constant",'Константа')
        tools.append(el('span','text-badge',uiText("C only",'Только C')),el('span','tip',params+' → '+program.output.toUpperCase()+
          (program.returned?uiText(" · Select a line for an explanation.",' · Выберите строку для пояснения.'):uiText(" · Without ret the last assignment is returned.",' · Без ret возвращается последнее присваивание.'))))
      } else tools.append(el('span','tip',uiText("Select a C line to find the corresponding instruction.",'Выберите строку C, чтобы найти исходную команду.')))
      indicate(problem?.line || line)
    } else {
      rightBar.append(counter,slider)
      tools.append(reset,previous,next,finish)
      renderSteps()
    }
  }
  function evaluate() {
    showProblem()
    trace=null
    current=0
    input.removeAttribute('aria-invalid')
    const textOnly=!!program?.viewOnly
    if (textOnly) {
      mode='translate'
      translate.setAttribute('aria-pressed','true')
      emulate.setAttribute('aria-pressed','false')
    }
    if (program && !textOnly) {
      try { trace=traceLesson(program,input.value) }
      catch (error) {
        input.setAttribute('aria-invalid','true')
        showProblem(error.message)
      }
    }
    expression.textContent=program?.formula || '—'
    expression.title=expression.textContent
    result.textContent=trace?String(trace.result):'—'
    solve.disabled=!program || textOnly
    solved.textContent=''
    renderRight()
  }
  function compile() {
    problem=program=legacy=request=null
    if (direct) {
      trace=null
      current=0
      solve.disabled=true
      result.textContent='—'
      abi.textContent=uiText("Text only",'Только текст')
      showProblem()
      renderSource()
      renderRight()
      return
    }
    try { program=parseLesson(source.value,arch) }
    catch (error) {
      try { program=translateListing(source.value,arch) }
      catch (listingError) { problem=listingError.line?listingError:error }
    }
    const spec=program || names[arch]
    abi.textContent=program?.viewOnly?program.syntax+' · '+program.width+uiText(" bits",' бит'):
      (arch==='x86_64' && program?program.syntax+' · ':'')+spec.input.toUpperCase()+' → '+spec.output.toUpperCase()
    renderSource()
    evaluate()
  }
  function solveTarget() {
    if (!program || program.viewOnly) return
    try {
      const answer=solveLesson(program,target.value)
      input.value=String(answer)
      touched=true
      evaluate()
      solved.textContent='x = '+answer
      if (mode==='emulate') step(program.steps.length)
    } catch (error) {
      solved.textContent=''
      showProblem(error.message)
    }
  }
  function switchMode(nextMode) {
    const previous=direct
    direct=nextMode==='classic'
    mode=direct || program?.viewOnly?'translate':nextMode
    syntax.hidden=!direct
    selectArch.hidden=direct
    translate.setAttribute('aria-pressed',String(mode==='translate' && !direct))
    emulate.setAttribute('aria-pressed',String(mode==='emulate'))
    classic.setAttribute('aria-pressed',String(direct))
    selectLesson.options[3].disabled=selectLesson.options[4].disabled=direct
    if (previous!==direct) {
      if (chosen==='0') loadExample()
      else compile()
    } else renderRight()
  }
  function loadExample() {
    if (chosen==='draft' && !drafts.has(arch)) chosen='0'
    draftOption.disabled=!drafts.has(arch)
    selectLesson.value=chosen
    original=chosen==='draft'?drafts.get(arch).original:null
    const style=syntax.value==='auto'?arch==='arm64'?'arm64':'intel':syntax.value
    const lesson=chosen==='draft'?drafts.get(arch):
      direct && chosen==='sum'?{name:'sum.s',source:style==='att'?'movl %edi, %eax\naddl %esi, %eax\nretq':totalExamples[arch]}:
      direct && directExamples[style][Number(chosen)]?{name:['add35.s','scale.s','remainder.s'][Number(chosen)],source:directExamples[style][Number(chosen)]}:
      chosen==='sum'?{name:'sum.s',source:totalExamples[arch]}:
      chosen==='compare'?{name:'higherPrice.s',source:selectionExamples[arch]}:
      chosen==='compiler'?{name:'ticketPrice.s',source:compilerExamples[arch]}:
      {name:['add35.s','scale.s','remainder.s'][Number(chosen)],source:examples[arch][Number(chosen)]}
    filename=lesson.name
    source.value=lesson.source
    source.setSelectionRange(0,0)
    source.scrollTop=source.scrollLeft=0
    line=1
    compile()
    if (program) indicate(program.steps.find(item=>item.body.startsWith('add ') || item.body.startsWith('sub w') || item.body.startsWith('sub e'))?.line || 1)
    if (mode==='emulate' && trace) step(0)
  }
  source.onscroll=syncScroll
  source.onpaste=event=>{
    const text=event.clipboardData?.getData('text/plain')?.replace(/\r\n?/g,'\n')
    if (!text) return
    if (text.length+source.value.length-(source.selectionEnd-source.selectionStart)>textLimit.characters) {
      event.preventDefault()
      announce(uiText("This listing is too long. Paste one function of up to 16,384 characters.",'Слишком длинный листинг. Вставьте одну функцию до 16 384 символов.'))
    }
  }
  source.oninput=event=>{
    if (event.inputType==='insertFromPaste') arch=selectArch.value=listingArchitecture(source.value,arch)
    rememberDraft()
    line=source.value.slice(0,source.selectionStart).split('\n').length
    compile()
  }
  source.onclick=source.onkeyup=()=>{
    if (!problem) chooseLine(source.value.slice(0,source.selectionStart).split('\n').length,false)
  }
  selectLesson.onchange=()=>{ touched=true; chosen=selectLesson.value; loadExample() }
  syntax.onchange=()=>{
    if (syntax.value!=='auto') arch=selectArch.value=architectureOf(syntax.value)
    if (chosen==='draft') {
      rememberDraft()
      compile()
    } else loadExample()
  }
  selectArch.onchange=()=>{
    touched=true
    arch=selectArch.value
    if (chosen==='draft') {
      // Selecting a different syntax must not replace text just pasted.
      rememberDraft()
      compile()
    } else loadExample()
  }
  input.oninput=()=>{ touched=true; evaluate() }
  target.oninput=()=>{ touched=true; solved.textContent=''; if (trace) showProblem(); status() }
  target.onkeydown=event=>{ if (event.key==='Enter') solveTarget() }
  if (session && !initial) applyDocument({...session.doc,mode},session.original)
  else { loadExample(); switchMode(mode) }
  document.addEventListener('keydown',keyboard)
  if (endpoint) sync('start')
  const observer=new ResizeObserver(syncScroll)
  observer.observe(source)
  mounted.set(sessionKey,()=>{
    const doc=snapshot()
    return !!(conflict || (saved?['name','architecture','source','input','target'].some(k=>doc[k]!==saved[k]):touched))
  })
  return {destroy(){
    mounted.delete(sessionKey)
    dead=true
    document.removeEventListener('keydown',keyboard)
    observer.disconnect()
    if (help.open) help.close()
    if (files.open) files.close()
    if (touched || saved || prior) {
      const doc=snapshot(),dirty=!!(conflict || !saved || ['name','architecture','source','input','target'].some(key=>doc[key]!==saved[key]))
      sessions.set(sessionKey,{doc,original,drafts:new Map(drafts),prior,dirty,conflict,revision:revision ?? session?.revision ?? null})
    }
    drafts.clear()
    root.remove()
  }}
}
