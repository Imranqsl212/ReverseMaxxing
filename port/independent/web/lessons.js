// SPDX-License-Identifier: MIT
// A small deterministic language lab for museum / receipt exercises.
// Input is parsed to this module's own syntax tree. Identifiers are Map keys.
// No dynamic JavaScript, host APIs, classes, packages or external programs.
const encoder = new TextEncoder()
const limits = Object.freeze({
  bytes:131072, tokens:24000, depth:80, frames:40, work:180000,
  arrays:32768, characters:4194304, output:524288
})
export const lessonLimits = limits

function failAt(msg, at, message) {
  const line = at?.line || 1, column = at?.column || 1
  throw new Error(msg('Line ','Строка ')+line+msg(', column ',', столбец ')+column+' · '+message)
}

function lex(text, java, msg) {
  const fail=(at,message)=>failAt(msg,at,message)
  const items = []
  let p=0, line=1, column=1
  const position=()=>({line,column})
  const next=()=>{
    const ch=text[p++]
    if(ch==='\n'){line++;column=1}else column++
    return ch
  }
  const escapes=new Map([['n','\n'],['t','\t'],['r','\r'],['\\','\\'],['"','"'],["'","'"]])
  const double=['..=','..','::','->','+=','-=','*=','/=','%=','++','--','==','!=','<=','>=','&&','||']
  const emit=(start,kind,value)=>{
    if(items.length>=limits.tokens)fail(start,msg('Too many expressions for this classroom example.','Слишком много выражений для учебного режима.'))
    items.push({...start,kind,value})
  }
  while(p<text.length){
    const at=position(), first=p, c=next()
    if(/\s/.test(c))continue
    if(c==='/'&&text[p]==='/'){
      while(p<text.length&&next()!=='\n'){}
      continue
    }
    if(c==='/'&&text[p]==='*'){
      next()
      let nested=1
      while(p<text.length && nested>0){
        const h=next()
        if(h==='*'&&text[p]==='/'){next();nested--}
        else if(!java&&h==='/'&&text[p]==='*'){next();nested++}
      }
      if(nested)fail(at,msg('Close the comment with */.','Закройте комментарий знаками */.'))
      continue
    }
    if(c==='"'){
      let out=''
      while(p<text.length&&text[p]!=='"'){
        const ch=next()
        if(ch==='\n')fail(at,msg('Close the string before the line break.','Закройте строку до переноса.'))
        if(ch==='\\'){
          const code=next()
          if(!escapes.has(code))fail(at,msg('This string uses an unsupported escape sequence.','В строке используется неподдерживаемая escape-последовательность.'))
          out+=escapes.get(code)
        }else out+=ch
      }
      if(p>=text.length)fail(at,msg('Add the closing quote.','Нет закрывающей кавычки.'))
      next()
      emit(at,'text',out)
    }else if(/[a-zA-Z_]/.test(c)){
      while(p<text.length&&/[a-zA-Z_0-9]/.test(text[p]))next()
      if(p-first>128)fail(at,msg('Shorten this name to at most 128 characters.','Сократите имя до 128 знаков.'))
      emit(at,'id',text.slice(first,p))
    }else if(/[0-9]/.test(c)){
      while(p<text.length&&/[0-9]/.test(text[p]))next()
      const number=text.slice(first,p)
      if(number.length>1&&c==='0'&&java)fail(at,msg('Use decimal numbers without leading zeros in these Java examples.','В примерах Java используйте десятичные числа без ведущих нулей.'))
      if(number.length>10 || Number(number)>2147483648)fail(at,msg('Enter a signed 32-bit whole number.','Требуется целое число со знаком в пределах 32 бит.'))
      emit(at,'number',Number(number))
    }else {
      const op=double.find(v=>text.startsWith(v,first))
      if(op){
        for(let i=1;i<op.length;i++)next()
        emit(at,'sign',op)
      }else if('{}()[]<>:;,.=+-*/%!&'.includes(c))emit(at,'sign',c)
      else fail(at,msg('This character is outside the teaching subset. Use whole numbers and simple expressions.','Этот знак не входит в учебный набор. Используйте целые числа и простые выражения.'))
    }
  }
  emit(position(),'end',null)
  return items
}

const precedence=new Map([
  ['||',1],['&&',2],['==',3],['!=',3],['<',4],['>',4],['<=',4],['>=',4],
  ['+',5],['-',5],['*',6],['/',6],['%',6]
])
const assignments=new Set(['=','+=','-=','*=','/=','%='])
const words = new Set('break continue if else true false while return for in let mut fn class void public static final int boolean new import use'.split(' '))
const typesJava = new Map([['void','unit'],['int','int'],['boolean','bool'],['String','string'],['Scanner','scanner']])
const typesRust = new Map([['i32','int'],['bool','bool'],['String','string'],['usize','index']])
const ast = (token,kind,data={})=>({line:token.line,column:token.column,kind,...data})

function parse(text, java, msg) {
  const fail=(at,message)=>failAt(msg,at,message)
  const items=lex(text.replace(/\r\n?/g,'\n'),java,msg), methods=new Map()
  let cursor=0, depth=0, scanner=false, io=false
  const token=()=>items[cursor]
  const peek=(skip=0)=>items[cursor+skip]?.kind==='text'?null:items[cursor+skip]?.value
  const sees=(...seq)=>seq.every((value,i)=>peek(i)===value)
  const take=()=>items[cursor++]
  function consume(...seq){
    if(!sees(...seq))return false
    cursor+=seq.length
    return true
  }
  function requireWord(...seq){
    if(!consume(...seq))fail(token(),msg('Expected «','Здесь ожидается «')+seq.join('')+'».')
  }
  function identifier(){
    const t=token()
    if(t.kind!=='id'||words.has(t.value))fail(t,msg('Provide a variable or function name.','Укажите имя переменной или функции.'))
    return take().value
  }
  function nested(fn){
    if(++depth>limits.depth)fail(token(),msg('Reduce the nesting depth.','Слишком глубокая вложенность.'))
    const item=fn()
    depth--
    return item
  }
  function type(unit=false){
    const t=token()
    if(!java&&consume('&','str'))return 'string'
    const item=(java?typesJava:typesRust).get(peek())
    if(!item||(!unit&&item==='unit'))fail(t,java?msg('Use int, boolean, String or int[].','Используйте int, boolean, String или int[].'):msg('Use i32, bool or String.','Используйте i32, bool или String.'))
    take()
    if(java&&item==='int'&&consume('[',']'))return 'array'
    return item
  }
  function list(close,reader=expression,allowTrailing=!java){
    const args=[]
    if(!consume(close)){
      do {
        if(args.length>=2048)fail(token(),msg('Shorten this list.','Слишком длинный список.'))
        args.push(reader())
        if(consume(close))break
        requireWord(',')
        if(allowTrailing&&consume(close))break
      }while(true)
    }
    return args
  }
  function atom() {
    const t=token()
    if(consume('(')){
      const inner=expression()
      requireWord(')')
      return inner
    }
    if(consume('!')||consume('-')){
      if(t.value==='-'&&peek()===2147483648){
        take()
        return ast(t,'value',{value:-2147483648})
      }
      return ast(t,'unary',{op:t.value,right:expression(7)})
    }
    if(t.kind==='number'||t.kind==='text'||sees('true')||sees('false')){
      take()
      if(t.value===2147483648)fail(t,msg('The largest positive value is 2147483647.','Максимальное положительное число равно 2147483647.'))
      return ast(t,'value',{value:t.kind==='id'?t.value==='true':t.value})
    }
    if(java&&consume('new','int','[',']','{'))return ast(t,'array',{args:list('}',expression,true)})
    if(!java&&consume('['))return ast(t,'array',{args:list(']')})
    if(java&&consume('new','Scanner','(','System','.','in',')')){
      if(!scanner)fail(t,msg('Add import java.util.Scanner at the start of the example.','В начале примера добавьте import java.util.Scanner.'))
      return ast(t,'scanner')
    }
    if(!java&&consume('String','::','new','(',')'))return ast(t,'value',{value:''})
    if(!java&&consume('io','::','stdin','(',')','.','read_line','(','&','mut')){
      if(!io)fail(t,msg('Add use std::io at the start of the example.','В начале примера добавьте use std::io.'))
      const name=identifier()
      requireWord(')','.','unwrap','(',')')
      return ast(t,'read',{name})
    }
    const name=identifier()
    return consume('(')?ast(t,'call',{name,args:list(')')}):ast(t,'var',{name})
  }
  function expression(level=0) {
    return nested(()=>{
      let left=atom()
      while(true){
        const t=token()
        if(consume('[')){
          const index=expression()
          requireWord(']')
          left=ast(t,'at',{left,index})
        }else if(consume('.')){
          if(java&&consume('length')&&!sees('(')){
            left=ast(t,'method',{left,op:'arrayLength',args:[]})
          }else if(java&&items[cursor-1]?.value==='length'){
            requireWord('(',')')
            left=ast(t,'method',{left,op:'length',args:[]})
          }else if(!java&&consume('parse','::','<','i32','>','(',')','.','unwrap','(',')')){
            left=ast(t,'method',{left,op:'parse',args:[]})
          }else{
            const op=identifier()
            const allowed=java?['nextInt','nextLine','next','equals','trim']:['len','trim','to_string']
            if(!allowed.includes(op))fail(t,msg('This method is outside the teaching subset.','В учебном режиме нет такого метода.'))
            requireWord('(')
            const args=list(')')
            if(args.length!==(op==='equals'?1:0))fail(t,msg('Check the number of method arguments.','Проверьте число аргументов метода.'))
            left=ast(t,'method',{left,op,args})
          }
        }else{
          const rank=precedence.get(peek())
          if(!rank||rank<=level)break
          take()
          left=ast(t,'op',{left,op:t.value,right:expression(rank)})
        }
      }
      return left
    })
  }

  function declaration(end=true) {
    const t=token()
    let mutable=true, declared=null
    if(java){
      mutable=!consume('final')
      declared=type()
    }else{
      requireWord('let')
      mutable=consume('mut')
    }
    const name=identifier()
    if(!java&&consume(':'))declared=type()
    requireWord('=')
    const value=java&&declared==='array'&&consume('{')?ast(t,'array',{args:list('}',expression,true)}):expression()
    if(end)requireWord(';')
    return ast(t,'declare',{declared,name,value,mutable})
  }
  function update(end=true) {
    const t=token()
    let name, op, value
    if(java&&(consume('++')||consume('--'))){
      name=identifier()
      op=t.value==='++'?'+=':'-='
      value=ast(t,'value',{value:1})
    }else{
      name=identifier()
      if(java&&(sees('++')||sees('--'))){
        op=take().value==='++'?'+=':'-='
        value=ast(t,'value',{value:1})
      }else{
        if(!assignments.has(peek()))fail(token(),msg('Add an assignment here.','Здесь нужно присваивание.'))
        op=take().value
        value=expression()
      }
    }
    if(end)requireWord(';')
    return ast(t,'assign',{name,op,value})
  }
  function condition(){
    if(java)requireWord('(')
    const item=expression()
    if(java)requireWord(')')
    return item
  }
  function loop(t, ctx) {
    const scope={...ctx,loop:true}
    if(java){
      requireWord('(')
      if(sees('int')&&peek(2)===':'){
        take()
        const name=identifier()
        requireWord(':')
        const values=expression()
        requireWord(')')
        return ast(t,'forEach',{name,values,body:block(scope)})
      }
      const start=declaration()
      const test=expression()
      requireWord(';')
      const step=update(false)
      requireWord(')')
      return ast(t,'while',{test,start,step,body:block(scope)})
    }
    const name=identifier()
    requireWord('in')
    const values=expression()
    if(sees('..')||sees('..=')){
      const inclusive=take().value==='..='
      const end=expression()
      return ast(t,'range',{name,values,inclusive,end,body:block(scope)})
    }
    return ast(t,'forEach',{name,values,body:block(scope)})
  }
  function statement(ctx) {
    const t=token()
    if(consume('return')){
      const value=sees(';')?null:expression()
      if(ctx.unit!==!value)fail(t,ctx.unit?msg('This function returns no value.','Эта функция не возвращает значение.'):msg('Specify a return value.','Укажите возвращаемое значение.'))
      requireWord(';')
      return ast(t,'return',{value})
    }
    if(consume('break')||consume('continue')){
      if(!ctx.loop)fail(t,msg('Use this statement inside a loop.','Эта команда доступна только в цикле.'))
      requireWord(';')
      return ast(t,t.value)
    }
    if(consume('if')){
      const test=condition()
      const yes=block(ctx)
      const no=consume('else')?(sees('if')?[nested(()=>statement(ctx))]:block(ctx)):[]
      return ast(t,'if',{test,yes,no})
    }
    if(consume('while'))return ast(t,'while',{test:condition(),body:block({...ctx,loop:true})})
    if(consume('for'))return loop(t,ctx)
    if(java&&consume('System','.','out','.')){
      const ln=consume('println')
      if(!ln)requireWord('print')
      requireWord('(')
      const args=list(')')
      if(args.length>1||(!ln&&!args.length))fail(t,msg('Supply one output argument.','Используйте один аргумент вывода.'))
      requireWord(';')
      return ast(t,'output',{args,ln})
    }
    if(!java&&(sees('println','!')||sees('print','!'))){
      const ln=take().value==='println'
      requireWord('!','(')
      const args=list(')')
      if(args.length&&(args[0].kind!=='value'||typeof args[0].value!=='string'))
        fail(t,msg('The first output argument must be a format string.','Первый аргумент вывода должен быть строкой формата.'))
      requireWord(';')
      return ast(t,'output',{args,ln})
    }
    if(java?(sees('final')||typesJava.has(peek())):sees('let'))return declaration()
    if(assignments.has(peek(1))||(java&&(sees('++')||sees('--')||peek(1)==='++'||peek(1)==='--')))
      return update()
    const value=expression()
    if(!java&&ctx.outer&&!ctx.unit&&sees('}'))return ast(t,'return',{value})
    if(!['call','read','method'].includes(value.kind))fail(t,msg('The teaching subset expects a declaration, call or assignment.','Учебный режим ожидает объявление, вызов или присваивание.'))
    requireWord(';')
    return ast(t,'discard',{value})
  }
  function block(ctx, outer=false) {
    return nested(()=>{
      requireWord('{')
      const body=[]
      while(!consume('}')){
        if(token().kind==='end')fail(token(),msg('Add the closing brace }.','Не найдена закрывающая скобка }.'))
        body.push(statement({...ctx,outer}))
      }
      return body
    })
  }
  function parseFunction(){
    const t=token()
    let result='unit'
    if(java){
      if(!consume('public'))consume('private')
      requireWord('static')
      result=type(true)
    }else{
      consume('pub')
      requireWord('fn')
    }
    const name=identifier()
    if(methods.has(name))fail(t,msg('A function with this name already exists.','Функция с таким именем уже есть.'))
    requireWord('(')
    let parameters=[]
    if(java&&name==='main'){
      requireWord('String','[',']')
      const argument=identifier()
      requireWord(')')
      parameters=[{name:argument,type:'arguments'}]
    }else{
      parameters=list(')',()=>{
        if(java)return {type:type(),name:identifier()}
        const mutable=consume('mut'), key=identifier()
        requireWord(':')
        return {name:key,type:type(),mutable}
      })
      if(!java&&consume('->'))result=type()
    }
    if(new Set(parameters.map(p=>p.name)).size!==parameters.length)fail(t,msg('Give each argument a distinct name.','Имена аргументов должны отличаться.'))
    if(name==='main'&&(result!=='unit'||(!java&&parameters.length)))fail(t,msg('Check the declaration of main.','Проверьте объявление main.'))
    methods.set(name,ast(t,'function',{name,result,parameters,body:block({unit:result==='unit',loop:false},true)}))
  }
  if(java){
    if(consume('import','java','.','util','.')){
      if(!consume('Scanner'))requireWord('*')
      requireWord(';')
      scanner=true
    }
    consume('public')
    requireWord('class')
    identifier()
    requireWord('{')
    while(!consume('}'))parseFunction()
    if(token().kind!=='end')fail(token(),msg('Each example may contain one class.','В примере может быть только один класс.'))
  }else{
    if(consume('use','std','::','io',';'))io=true
    while(token().kind!=='end')parseFunction()
  }
  if(!methods.has('main'))fail(items[0],msg('Add a main entry point.','Добавьте точку входа main.'))
  return methods
}

function execute(methods, java, stdin, write, msg) {
  const fail=(at,message)=>failAt(msg,at,message)
  let frames=0, units=limits.work, room=limits.characters, entries=limits.arrays, output=limits.output
  let nesting=0, pos=0, scopes=[]
  const scanner=Symbol('scanner'), argv=Symbol('arguments')
  function budget(t) {
    if(--units<0)fail(t,msg('The lesson reached the step limit. Check the loop condition.','Лимит учебных шагов исчерпан. Проверьте условие цикла.'))
  }
  function allocate(t,string) {
    room-=string.length
    if(room<0)fail(t,msg('The lesson reached its text limit.','Превышен лимит строк в упражнении.'))
    return string
  }
  function emit(t,text){
    output-=encoder.encode(text).length
    if(output<0)fail(t,msg('Output exceeds 512 KiB.','Вывод превысил 512 КиБ.'))
    if(text)write(text)
  }
  function kind(v){
    if(v===undefined)return 'unit'
    if(v===scanner)return 'scanner'
    if(v===argv)return 'arguments'
    if(Array.isArray(v))return 'array'
    return typeof v==='number'?'int':typeof v==='boolean'?'bool':'string'
  }
  function typed(t,v,type) {
    if(type==='index'&&Number.isInteger(v)&&v>=0)return v
    if(kind(v)!==type)fail(t,msg('Expected ','Ожидается тип ')+type+msg(', got ',', получен ')+kind(v)+'.')
    return v
  }
  function printable(t,v){
    if(!['string','int','bool'].includes(kind(v)))fail(t,msg('Print a single number, string or boolean.','Выведите отдельное число, строку или логическое значение.'))
    return String(v)
  }
  const integer=(t,v)=>typed(t,v,'int')
  const bool=(t,v)=>typed(t,v,'bool')
  function bounded(t,n) {
    if(java)return n|0
    if(!Number.isInteger(n)||n>2147483647||n< -2147483648)
      fail(t,msg('This result exceeds the i32 range in the Rust lesson.','Результат выходит за границы i32 в учебном режиме Rust.'))
    return n===0?0:n
  }
  function arithmetic(t,op,a,b){
    if(java&&op==='+'&&(typeof a==='string'||typeof b==='string'))
      return allocate(t,printable(t,a)+printable(t,b))
    if(op==='=='||op==='!='){
      if(kind(a)!==kind(b)||!['int','bool','string'].includes(kind(a)))
        fail(t,msg('Compare values of the same basic type.','Сравнивайте значения одного простого типа.'))
      if(java&&typeof a==='string')fail(t,msg('Use .equals() to compare text in Java.','Для сравнения текста в Java используйте .equals().'))
      return op==='=='?a===b:a!==b
    }
    integer(t,a)
    integer(t,b)
    if(op==='<')return a<b
    if(op==='>')return a>b
    if(op==='<=')return a<=b
    if(op==='>=')return a>=b
    if(op==='+')return bounded(t,a+b)
    if(op==='-')return bounded(t,a-b)
    if(op==='*')return java?Math.imul(a,b):bounded(t,a*b)
    if(!b)fail(t,msg('Cannot divide by zero.','Делить на ноль нельзя.'))
    if(!java&&a===-2147483648&&b===-1)fail(t,msg('Integer division exceeded the i32 range.','Переполнение i32 при делении.'))
    return bounded(t,op==='/'?Math.trunc(a/b):a%b)
  }
  function number(t,value){
    if(!/^[+-]?[0-9]+$/.test(value)||Number(value)< -2147483648||Number(value)>2147483647)
      fail(t,msg('Enter a decimal whole number from −2147483648 to 2147483647.','Введите десятичное целое число от −2147483648 до 2147483647.'))
    return Number(value)||0
  }
  function read(t,mode) {
    const from=pos
    if(mode==='next'||mode==='nextInt'){
      while(pos<stdin.length&&/\s/u.test(stdin[pos]))pos++
      if(pos===stdin.length)fail(t,msg('Provide more input values.','Во входных данных не хватает значений.'))
      const begin=pos
      while(pos<stdin.length&&!/\s/u.test(stdin[pos]))pos++
      const word=stdin.slice(begin,pos)
      return mode==='nextInt'?number(t,word):word
    }
    if(mode==='nextLine'&&pos===stdin.length)fail(t,msg('Provide more input lines.','Во входных данных не хватает строк.'))
    while(pos<stdin.length&&stdin[pos]!=='\n'&&(!java||stdin[pos]!=='\r'))pos++
    const end=pos
    if(java&&stdin[pos]==='\r')pos++
    if(stdin[pos]==='\n')pos++
    return stdin.slice(from,mode==='nextLine'?end:pos)
  }
  function lookup(t,name){
    for(let i=scopes.length-1;i>=0;i--){
      const entry=scopes[i].get(name)
      if(entry)return entry
    }
    fail(t,msg('Undeclared variable ','Не объявлена переменная ')+name+'.')
  }
  function bind(t,key,value,mutable,declared=kind(value)){
    if(declared==='unit')fail(t,msg('This expression needs a function that returns a value.','Нужна функция, возвращающая значение.'))
    if(java&&scopes.some(scope=>scope.has(key)))fail(t,msg('The name ','Имя ')+key+msg(' is already in use.',' уже используется.'))
    scopes.at(-1).set(key,{value:typed(t,value,declared),mutable,type:declared})
  }
  function change(t,key,value){
    const entry=lookup(t,key)
    if(!entry.mutable)fail(t,msg('The variable ','Переменную ')+key+msg(' is read-only.',' нельзя изменять.')+(java?'':msg(' Add mut to its declaration.',' Добавьте mut в объявление.')))
    entry.value=typed(t,value,entry.type)
  }
  function call(t,name,args){
    const method=methods.get(name)
    if(!method)fail(t,msg('Unknown lesson function ','Неизвестная учебная функция ')+name+'.')
    if(method.parameters.length!==args.length)fail(t,msg('Check the number of arguments for ','Проверьте число аргументов функции ')+name+'.')
    if(++frames>limits.frames)fail(t,msg('Too many nested calls. Check the stopping condition.','Превышена глубина вызовов. Проверьте условие выхода.'))
    const parent=scopes
    scopes=[new Map()]
    try {
      method.parameters.forEach((p,i)=>bind(t,p.name,args[i],java||p.mutable,p.type))
      const answer=block(method.body)
      if(method.result!=='unit'&&answer?.command!=='return')fail(method,msg('Some paths return no value.','Не все пути возвращают значение.'))
      return typed(method,answer?.value,method.result)
    } finally {scopes=parent;frames--}
  }
  function evaluate(t){
    budget(t)
    if(++nesting>256)fail(t,msg('Split this expression into smaller parts.','Слишком длинное выражение. Разделите его на части.'))
    try{
      switch(t.kind){
        case 'value':return t.value
        case 'scanner':return scanner
        case 'var':return lookup(t,t.name).value
        case 'array':
          entries-=t.args.length
          if(entries<0)fail(t,msg('Too many numbers in the arrays.','Слишком много чисел в массивах.'))
          return t.args.map(x=>integer(x,evaluate(x)))
        case 'at':{
          const array=typed(t,evaluate(t.left),'array'), i=integer(t,evaluate(t.index))
          if(i<0||i>=array.length)fail(t,msg('Index outside the array of length ','Индекс вне массива длины ')+array.length+'.')
          return array[i]
        }
        case 'call':return call(t,t.name,t.args.map(evaluate))
        case 'read':{
          const line=read(t,'read_line')
          change(t,t.name,allocate(t,typed(t,lookup(t,t.name).value,'string')+line))
          return encoder.encode(line).length
        }
        case 'unary':{
          const x=evaluate(t.right)
          return t.op==='!'?!bool(t,x):bounded(t,-integer(t,x))
        }
        case 'op':{
          const a=evaluate(t.left)
          if(t.op==='&&')return bool(t,a)&&bool(t,evaluate(t.right))
          if(t.op==='||')return bool(t,a)||bool(t,evaluate(t.right))
          return arithmetic(t,t.op,a,evaluate(t.right))
        }
        case 'method':{
          const v=evaluate(t.left)
          if(['next','nextInt','nextLine'].includes(t.op)){
            typed(t,v,'scanner')
            return read(t,t.op)
          }
          if(t.op==='arrayLength')return v===argv?0:typed(t,v,'array').length
          if(t.op==='to_string')return allocate(t,printable(t,v))
          if(t.op==='len'&&Array.isArray(v))return v.length
          typed(t,v,'string')
          if(t.op==='length')return v.length
          if(t.op==='len')return encoder.encode(allocate(t,v)).length
          if(t.op==='trim'){
            if(!java)return allocate(t,v.trim())
            let a=0,b=v.length
            while(a<b&&v.charCodeAt(a)<=32)a++
            while(b>a&&v.charCodeAt(b-1)<=32)b--
            return allocate(t,v.slice(a,b))
          }
          if(t.op==='equals')return v===typed(t,evaluate(t.args[0]),'string')
          if(t.op==='parse')return number(t,allocate(t,v))
          break
        }
      }
      fail(t,msg('This expression is outside the teaching subset.','Выражение не входит в учебный набор.'))
    } finally {nesting--}
  }

  function print(t){
    const args=t.args.map(evaluate)
    if(java){
      if(args.length)emit(t,printable(t,args[0]))
    }else if(args.length){
      const [format,...values]=args
      let i=0, cursor=0
      const parts=[]
      let length=0
      function append(text){
        length+=text.length
        if(length>output)fail(t,msg('Output exceeds 512 KiB.','Вывод превысил 512 КиБ.'))
        parts.push(text)
      }
      while(i<format.length){
        const ch=format[i++]
        if(ch==='{'||ch==='}'){
          budget(t)
          if(format[i]===ch){append(ch);i++;continue}
          if(ch==='}')fail(t,msg('Double a brace to print it.','Для вывода фигурной скобки удвойте её.'))
          const end=format.indexOf('}',i)
          if(end<0)fail(t,msg('Close this field in the format string.','Закройте поле в строке формата.'))
          const key=format.slice(i,end)
          if(key===''){
            if(cursor>=values.length)fail(t,msg('Provide another argument for {}.','Для {} не хватает аргумента.'))
            append(printable(t,values[cursor++]))
          }else{
            if(!/^[a-zA-Z_][a-zA-Z0-9_]{0,127}$/.test(key))
              fail(t,msg('Use {} or {name} with a Latin-letter identifier.','Используйте {} или {имя} с именем из латинских букв.'))
            append(printable(t,lookup(t,key).value))
          }
          i=end+1
        }else{
          const begin=i-1
          while(i<format.length&&format[i]!=='{'&&format[i]!=='}')i++
          append(format.slice(begin,i))
        }
      }
      if(cursor!==values.length)fail(t,msg('Remove unused arguments from the format string.','Лишние аргументы в строке формата.'))
      emit(t,parts.join(''))
    }
    if(t.ln)emit(t,'\n')
  }
  function block(statements, bindEntry) {
    scopes.push(new Map())
    try{
      if(bindEntry)bindEntry()
      for(const t of statements){
        const result=perform(t)
        if(result)return result
      }
    } finally {scopes.pop()}
  }
  function perform(t){
    budget(t)
    switch(t.kind){
      case 'declare':
        bind(t,t.name,evaluate(t.value),t.mutable,t.declared||undefined)
        break
      case 'assign':{
        const a=lookup(t,t.name).value
        const b=evaluate(t.value)
        change(t,t.name,t.op==='='?b:arithmetic(t,t.op[0],a,b))
        break
      }
      case 'output':print(t); break
      case 'discard':evaluate(t.value);break
      case 'return':return {command:'return',value:t.value?evaluate(t.value):undefined}
      case 'break':case 'continue':return {command:t.kind}
      case 'if':return block(bool(t,evaluate(t.test))?t.yes:t.no)
      case 'while':{
        scopes.push(new Map())
        try{
          if(t.start)perform(t.start)
          while(bool(t,evaluate(t.test))){
            budget(t)
            const flow=block(t.body)
            if(flow?.command==='return')return flow
            if(flow?.command==='break')break
            if(t.step)perform(t.step)
          }
        }finally{scopes.pop()}
        break
      }
      case 'range':case 'forEach':{
        const values=evaluate(t.values)
        const start=t.kind==='range'?integer(t,values):0
        const end=t.kind==='range'?integer(t,evaluate(t.end))+(t.inclusive?1:0):typed(t,values,'array').length
        for(let i=start;i<end;i++){
          budget(t)
          const flow=block(t.body,()=>bind(t,t.name,t.kind==='range'?i:values[i],java))
          if(flow?.command==='return')return flow
          if(flow?.command==='break')break
        }
        break
      }
      default:fail(t,msg('This statement is outside the teaching subset.','Команда не входит в учебный набор.'))
    }
  }
  call(methods.get('main'),'main',java?[argv]:[])
}

export function runLesson(language,source,stdin='',onWrite=null,locale='ru'){
  const msg=(en,ru)=>locale==='en'?en:ru
  if(language!=='java'&&language!=='rust')throw Error(msg('This language has no lesson interpreter.','Для этого языка нет учебного интерпретатора.'))
  if([source,stdin].some(text=>typeof text!=='string'||text.length>limits.bytes||encoder.encode(text).length>limits.bytes))
    throw Error(msg('Each lesson accepts up to 128 KiB of code and 128 KiB of input.','В учебном режиме можно использовать до 128 КиБ кода и 128 КиБ входных данных.'))
  let stdout=''
  const java=language==='java'
  const methods=parse(source,java,msg)
  execute(methods,java,stdin,text=>{stdout+=text;onWrite?.(text)},msg)
  return stdout
}
