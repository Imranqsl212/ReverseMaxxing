import test from 'node:test'
import assert from 'node:assert/strict'
import {classicView, examples, listingArchitecture, normalizeAssembly, parseLesson, solveLesson, traceLesson, translateListing} from '../port/independent/web/arithmetic.js'

const dumpARM = [
  'sub sp,sp,#0x10', 'str w0,[sp, #0xc]', 'ldr w8,[sp, #0xc]',
  'add w0,w8,#0x23', 'add sp,sp,#0x10', 'ret',
]
const dumpIntel = [
  'PUSH RBP', 'MOV RBP,RSP', 'MOV dword ptr [RBP + -0x4],EDI',
  'MOV EAX,dword ptr [RBP + -0x4]', 'ADD EAX,0x23', 'POP RBP', 'RET',
]

test('the two unoptimized add35 listings from demo.c both return 100 for 65',()=>{
  for (const [arch,rows] of [['ARM64',dumpARM], ['x86_64',dumpIntel]]) {
    const program=parseLesson(rows.join('\n'),arch)
    assert.equal(program.formula,'x + 35')
    assert.equal(program.steps.length,rows.length)
    assert.equal(solveLesson(program,100),65)
    const result=traceLesson(program,'0x41')
    assert.equal(result.result,100)
    assert.equal(result.frames.length,rows.length+1)
    assert.equal(result.frames[0].registers[program.input].value,65)
    assert.equal(result.frames.at(-1).registers.saved.value,65)
    assert.equal(result.frames.at(-1).registers[program.output].value,100)
    assert.doesNotMatch(program.c,/\[|\b(?:sp|rsp|rbp)\b/i)
  }
})

test('64-bit register names preserve the same restricted integer domain without aliasing',()=>{
  for(const program of [parseLesson('add x0,x0,#35\nret'),parseLesson('mov rax,rdi\nadd rax,35\nret','x64')]) {
    assert.equal(traceLesson(program,65).result,100)
    assert.throws(()=>traceLesson(program,2147483647),/int32/)
    assert.equal(solveLesson(program,100),65)
  }
  assert.throws(()=>parseLesson('add x0,w0,#35\nret'))
  assert.throws(()=>parseLesson('mov rax,edi\nret','x64'))
})

test('all six teaching examples agree with independent arithmetic and solve exactly',()=>{
  const expected=[x=>x+35,x=>3*x+7,x=>90-x]
  for(const [arch,lessons] of Object.entries(examples)){
    for (const [i,source] of lessons.entries()) {
      const lesson=parseLesson(source,arch)
      for (const input of [-97,-1,0,1,2,42,65,89,254,1200]) {
        assert.equal(traceLesson(lesson,input).result,expected[i](input))
        assert.equal(solveLesson(lesson,expected[i](input)),input)
      }
    }
  }
})

test('source line numbers survive comments, optional addresses and whitespace',()=>{
  const program=parseLesson('_add35:\r\n// exercise\r\n0x4004: ADD W0, W0, #0x23 ; amount\r\n\r\nret','aarch64')
  const lines=program.code.filter(row=>row.line)
  assert.deepEqual(lines.map(row=>row.line),[3,5])
  assert.deepEqual(lines.map(row=>row.text.trim()),['w0 = w0 + 35;','return w0;'])
  assert.deepEqual(traceLesson(program,0).frames.slice(1).map(f=>f.line),[3,5])
  assert.match(program.c,/int32_t w0 = x;/)
  assert.doesNotMatch(program.c,/exercise|0x4004/)
})

test('register snapshots retain earlier values when a later step overwrites them',()=>{
  const program=parseLesson('mov eax,edi\ninc eax\ndec eax\nsub eax, 0x2\nret','x86-64')
  const trace=traceLesson(program,5)
  assert.deepEqual(trace.frames.map(f=>f.registers.eax?.value),[undefined,5,6,5,3,3])
  assert.deepEqual(trace.frames.map(f=>f.registers.edi.value),[5,5,5,5,5,5])
  assert.equal(program.formula,'x − 2')
  assert.equal(solveLesson(program,-2),0)
})

test('negative slopes, copied constants and multiplication by a scalar',()=>{
  const arm=parseLesson('mov w1,#-3\nmul w0,w1,w0\nsub w0,w0,#7\nret')
  const intel=parseLesson('imul eax,edi,-3\nsub eax,7\nret','amd64')
  for(const p of [arm,intel]) {
    assert.equal(traceLesson(p,-4).result,5)
    assert.equal(solveLesson(p,5),-4)
    assert.throws(()=>solveLesson(p,6),/целочисленного/)
  }
})

test('constant and nonlinear expressions cannot be presented as a unique answer',()=>{
  const constant=parseLesson('sub w0,w0,w0\nret')
  assert.equal(traceLesson(constant,15).result,0)
  assert.throws(()=>solveLesson(constant,0),/единственный/)
  assert.throws(()=>solveLesson(constant,5),/постоянный/)
  assert.throws(()=>parseLesson('mul w0,w0,w0\nret'),/константой/)
})

test('signed 32-bit boundaries and intermediate overflow are checked without wrapping',()=>{
  const identity=parseLesson('ret')
  for (const input of ['-0x80000000','2147483647']) {
    assert.equal(traceLesson(identity,input).result,input[0]==='-'?-2147483648:2147483647)
  }
  const steps=parseLesson('add w0,w0,#1\nsub w0,w0,#1\nret')
  assert.equal(steps.formula,'x')
  assert.throws(()=>traceLesson(steps,2147483647),err=>err.line===1 && /int32/.test(err.message))
  assert.throws(()=>solveLesson(steps,2147483647),/int32/)
  assert.throws(()=>solveLesson(parseLesson('add w0,w0,#1\nret'),-2147483648),/int32/)
  for (const value of ['1.1','1e3','',undefined,'0xffffffff','-2147483649','1 + 3']) {
    assert.throws(()=>traceLesson(identity,value))
  }
})

test('unsupported operations stop at the relevant source line',()=>{
  for (const bad of ['b somewhere','str w0,[sp, #0xc]','ldr w8,[sp, #0xc]','bl other',
                     'add w0,w0','ret x0','mov w15,w3','mov sp,w0','xor w0,w1','syscall']) {
    assert.throws(()=>parseLesson('mov w1,#3\n'+bad+'\nret'),err=>err.line===2)
  }
  assert.throws(()=>parseLesson('mov eax,dword ptr [rbp - 4]\nret','x86_64'),/памяти/)
  assert.throws(()=>parseLesson(dumpARM.join('\n').replace('0xc','0x8')))
  assert.throws(()=>parseLesson(dumpIntel.join('\n').replace('0x23','0x24'),'x86_64'))
  assert.throws(()=>parseLesson('ret\nmov w0,#12'))
  assert.throws(()=>parseLesson('mov eax,edi','x64'),/ret/)
  assert.throws(()=>parseLesson('ret','x64'),/EAX/)
  assert.throws(()=>parseLesson('ret','unknown'))
})

test('text, line and instruction limits are enforced before evaluating a lesson',()=>{
  assert.throws(()=>parseLesson(' '.repeat(8193)))
  assert.throws(()=>parseLesson('\n'.repeat(128)+'ret'))
  assert.throws(()=>parseLesson('mov w0,#0\n'.repeat(64)+'ret'))
  assert.throws(()=>parseLesson('a'.repeat(161)+'\nret'))
  assert.equal(parseLesson('mov w0,#0\n'.repeat(63)+'ret').steps.length,64)
})

test('compiler labels, line mapping and directives preserve the name in C',()=>{
  const source=[
    '.text','.globl _ticketPrice','.p2align 2','_ticketPrice: // one argument',
    '.cfi_startproc','  add w8, w0, w0, lsl #1','.Lfee: add w0, w8, #7',
    'ret x30','.cfi_endproc','.size _ticketPrice, .-_ticketPrice',
  ].join('\r\n')
  const program=parseLesson(source)
  assert.equal(program.name,'ticketPrice')
  assert.equal(program.syntax,'ARM64')
  assert.equal(program.formula,'3 × x + 7')
  assert.deepEqual(program.steps.map(step=>step.line),[6,7,8])
  assert.match(program.c,/int32_t ticketPrice\(int32_t x\)/)
  assert.match(program.c,/\/\* \.Lfee \*\//)
  assert.doesNotMatch(program.c,/\.cfi|\.p2align|\.globl/)
  assert.equal(traceLesson(program,11).result,40)
  assert.equal(parseLesson('return: ret').name,'lesson_return')
  assert.equal(parseLesson('0000000000000000 <My.Price>:\nret').name,'My_Price')
  assert.throws(()=>parseLesson('label:\nlabel:\nret'),error=>error.line===2)
})

test('Intel, AT&T and ARM64 arithmetic listings agree at each selected argument',()=>{
  const variants=[
    ['x64','code:\n.intel_syntax noprefix\nlea eax, [rdi+rdi*2+7]\nret','Intel'],
    ['x64','code:\nlea eax, [2*rdi+rdi+7]\nret','Intel'],
    ['x64','code:\n.att_syntax prefix\nleal 7(%rdi,%rdi,2), %eax\nretq','AT&T'],
    ['x64','code:\nimull $3,%edi,%eax   # times three\naddl $7, %eax\nretq','AT&T'],
    ['x64','code:\nmovq %rdi, %rax\nimulq $3, %rax\naddq $0x7, %rax\nretq','AT&T'],
    ['arm64','code:\nmov w1,#3\nmov w2,#7\nmadd w0,w0,w1,w2\nret','ARM64'],
    ['arm64','code:\nadd x1, x0, x0, lsl #1\nadd x0, x1, #7\nret','ARM64'],
  ]
  for (const [arch,source,syntax] of variants){
    const program=parseLesson(source,arch)
    assert.equal(program.syntax,syntax)
    assert.equal(program.name,'code')
    for (const x of [-6543,-5,0,1,7,42,700000000]) {
      assert.equal(traceLesson(program,x).result,3*x+7)
    }
    assert.throws(()=>traceLesson(program,800000000),/int32/)
  }
})

test('the AT&T add35 frame must match the whole teaching example',()=>{
  const src=[
    '_add35:','pushq %rbp','movq %rsp, %rbp','movl %edi, -4(%rbp)',
    'movl -4(%rbp), %eax','addl $35, %eax','popq %rbp','retq',
  ].join('\n')
  const program=parseLesson(src,'amd64')
  assert.equal(program.name,'add35')
  assert.equal(traceLesson(program,65).result,100)
  assert.doesNotMatch(program.c,/\[|\b(?:sp|rsp|rbp)\b/i)
  assert.throws(()=>parseLesson(src.replace('$35','$34'),'amd64'))
  assert.throws(()=>parseLesson('movl -4(%rbp), %eax\nretq','amd64'))
})

test('a compiler frame can surround a register-only calculation without modeling memory',()=>{
  const src=[
    '.text','_price:','.cfi_startproc','pushq %rbp','.cfi_def_cfa_offset 16',
    'movq %rsp,%rbp','.cfi_def_cfa_register %rbp','leaq 8(%rdi),%rax','popq %rbp','retq','.cfi_endproc',
  ].join('\n')
  const program=parseLesson(src,'AT&T')
  assert.equal(program.input,'rdi')
  assert.equal(traceLesson(program,12).result,20)
  assert.throws(()=>parseLesson(src.replace('popq %rbp',''),'att'))
  assert.throws(()=>parseLesson(src.replace('leaq 8(%rdi),%rax','movq 8(%rdi),%rax'),'att'))
  assert.equal(traceLesson(parseLesson('mov w17,w0\nadd w0,w17,#8\nret'),12).result,20)
})

test('one input in the Windows x64 register, constant scaling and negation',()=>{
  for (const source of ['mov eax, ecx\nsal eax, 2\nneg eax\nret','leal (,%rcx,4),%eax\nnegl %eax\nretq']) {
    const program=parseLesson(source,'x64')
    assert.equal(program.input,'ecx')
    assert.equal(traceLesson(program,-3).result,12)
  }
  const arm=parseLesson('lsl w1,w0,#2\nneg w0,w1\nret')
  assert.equal(traceLesson(arm,-3).result,12)
  const difference=parseLesson('mov x1,#4\nmsub x0,x0,x1,xzr\nret')
  assert.equal(traceLesson(difference,-3).result,12)
  const disp=parseLesson('leaq -7(%rdi),%rax\nretq','x64')
  assert.equal(traceLesson(disp,11).result,4)
  assert.equal(traceLesson(parseLesson('lea eax,[rdi - 5]\nret','x64'),3).result,-2)
  assert.equal(traceLesson(parseLesson('mov ecx, edi\nlea eax, [rcx+1]\nret','x64'),5).result,6)
})

test('arithmetic syntax never treats a memory read, a call or a symbol as a number',()=>{
  for (const source of [
    'mov eax,[rdi]', 'movl (%rdi), %eax', 'movl 3, %eax','movl %rdi, %rax',
    'lea eax, [rsp+4]', 'lea eax, [address]', 'lea eax, [rdi*3]', 'leal 7(%rdi,%rdi,7), %eax',
    'leal 7(%rdi,%rdi,2,1), %eax','callq any', 'jmp next', 'mov eax,edi\nshl eax,31',
  ]) assert.throws(()=>parseLesson(source+'\nret','x64'))
  for (const source of ['add w0,w0,w0,lsr #2','lsl w0,w0,#-1','madd w0,w0,w0,w0']) {
    assert.throws(()=>parseLesson(source+'\nret'))
  }
})

test('portable documents contain editor data only and stay editable while unfinished',()=>{
  const original={format:'rmx.assembly/1',name:'Билеты.s',architecture:'arm64',
    source:'price:\n  add w0,w0,',input:'',target:'100',mode:'translate',step:0,line:2}
  const doc=normalizeAssembly(JSON.parse(JSON.stringify(original)))
  assert.deepEqual(doc,original)
  assert.throws(()=>parseLesson(doc.source))
  for (const change of [
    {name:'../lesson.s'},{name:''},{name:'bad\\name'},{name:'.s'},{architecture:'other'},
    {source:'\0'},{source:'x'.repeat(16385)},{format:'rmx.assembly/2'},{mode:'other'},
    {step:-1},{step:1.5},{step:65},{line:0},{line:257},{input:1},{target:'1'.repeat(13)},
    {trace:[]},{c:'untrusted output'},
  ]) assert.throws(()=>normalizeAssembly({...original,...change}))
  assert.equal(normalizeAssembly({...original,source:';'.repeat(16384),line:256}).line,256)
  assert.equal(listingArchitecture('# RDI is just a comment\nmov x0,x1'),'arm64')
  assert.equal(listingArchitecture('price:\nleal 35(%rdi),%eax\nretq'),'x86_64')
  assert.equal(listingArchitecture('lea eax,[rdi+35]\nret'),'x86_64')
  assert.equal(listingArchitecture('ret','x86_64'),'x86_64')
})

// Identical structural expectations for these fixed 1.5 classroom listings.
// No earlier distribution, private modules or native toolchain is required.
test('1.5 listing fixtures keep the argument types, width, writes and optional return',()=>{
  const fixtures=[
    ['intel','mov eax, edi\nadd eax, esi\nret',32,['edi:32','esi:32'],['eax','eax']],
    ['att','movzbl %dil,%eax\naddl %esi,%eax\nretq',32,['dil:8','esi:32'],['eax','eax']],
    ['intel','movsx eax,di\nadd eax,23h',32,['di:16'],['eax','eax']],
    ['arm64','sxtw x0,w0\nadd x0,x0,x1\nret',64,['w0:32','x1:64'],['x0','x0']],
    ['intel','mov al,dl\ninc al\nret',8,['dl:8'],['al','al']],
    ['att','movw %di,%ax\naddw $7,%ax\nretq',16,['di:16'],['ax','ax']],
    ['arm64','mov w2,w0\nmul w3,w2,w1',32,['w0:32','w1:32'],['w2','w3']],
    ['att','movslq %edi,%rax\naddq $7,%rax\nretq',64,['edi:32'],['rax','rax']],
    ['intel','movzx eax,dil\nadd eax,esi',32,['dil:8','esi:32'],['eax','eax']],
    ['arm64','uxtw x2,w1\nadd x0,x2,x3\nret',64,['w1:32','x3:64'],['x2','x0']],
  ]
  for (const [architecture,source,bits,inputs,writes] of fixtures) {
    const program=translateListing(source,architecture)
    assert.equal(program.viewOnly,true)
    assert.equal(program.width,bits)
    assert.equal(program.returned,/retq?$/.test(source))
    assert.deepEqual(program.parameters.map(p=>p.name+':'+p.type.match(/\d+/)[0]),inputs)
    assert.deepEqual(program.steps.filter(s=>s.target).map(s=>s.target),writes)
    assert.equal(program.output,writes.at(-1))
    assert.equal(program.formula,undefined)
    assert.match(program.c,new RegExp('return '+writes.at(-1)+';'))
  }
})

test('prefixed listing addresses survive without decoding the byte column',()=>{
  const src='=> 0x4010 <price+2>: 89 f8 mov eax,edi\n4012: 01 f0 add eax,esi\n4014: c3 ret'
  const program=translateListing(src)
  assert.deepEqual(program.steps.map(s=>s.address),['0x4010','0x4012','0x4014'])
  assert.equal(program.name,'price')
  assert.match(program.c,/uint32_t price\(uint32_t edi, uint32_t esi\)/)
  assert.doesNotMatch(program.c,/0x4010|89 f8/)
  assert.throws(()=>translateListing('4010: 89 f8\n4012: 01 f0'))
})

test('a forward conditional becomes an ordinary C if with a link back to the branch',()=>{
  for (const src of [
    'price:\nmov eax,edi\ncmp eax,esi\njge .done\nmov eax,esi\n.done:\nret',
    'price:\nmovl %edi,%eax\ncmpl %esi,%eax\njge .done\nmovl %esi,%eax\n.done:\nretq',
    'price:\nmov w2,w0\ncmp w0,w1\nb.ge .done\nmov w0,w1\n.done:\nret',
  ]) {
    const program=translateListing(src)
    assert.match(program.code.find(row=>row.line===4).text,/if \(\(int32_t\)\w+ < \(int32_t\)\w+\) \{/)
    assert.match(program.c,/;\n    }\n    return /)
    assert.ok(program.viewOnly)
    assert.equal(program.steps.every(step=>!step.value),true)
  }
})

test('text-only mode rejects loops, nested blocks, memory operands and incorrect widths',()=>{
  for (const src of [
    'top: cmp w0,w1\nb.lt top\nret',
    'cmp w0,w1\nb.eq .missing\nmov w0,w1\nret',
    'cmp w0,w1\nb.eq .end\ncmp w0,w2\nb.ge .end\nmov w0,w1\n.end: ret',
    'mov eax,[rdi]\nret','movzbl %di,%eax\nretq','movzx eax,dil\nadd eax,edi\nret',
    'mov eax,edi\ncall helper\nret','mov eax,edi\njmp target\ntarget: ret',
    'cmp w0,w1\nb.ge .done\nmov w3,w1\n.done: ret','sxtw w0,w1\nret',
  ]) assert.throws(()=>translateListing(src))
})
test('textual translation allows the full 1.5 limits independently of the interactive lesson',()=>{
  const long='mov eax,edi\n'+'add eax,1\n'.repeat(127)+'ret'
  assert.equal(translateListing(long).steps.length,129)
  assert.throws(()=>parseLesson(long,'x64'))
  assert.throws(()=>translateListing('mov eax,edi\n'+long))
  assert.equal(translateListing('\n'.repeat(255)+'mov eax,edi\n').steps[0].line,256)
  assert.throws(()=>translateListing('\n'.repeat(256)+'mov eax,edi'))
  assert.equal(translateListing('mov eax,edi;'.padEnd(16384)).output,'eax')
  assert.throws(()=>translateListing('mov eax,edi;'.padEnd(16385)))
  assert.equal(translateListing('mov'+' '.repeat(504)+'eax,1').width,32)
  assert.throws(()=>translateListing('mov'+' '.repeat(505)+'eax,1'))
})

test('base notation and integer shift spellings remain confined to textual C',()=>{
  for (const [source,expected] of [
    ['mov eax,0b100011',/eax = 35;/],
    ['movl $0b100011,%eax',/eax = 35;/],
    ['mov w0,#0b100011',/w0 = 35;/],
    ['leal 1(%rdi,%rdi,0x2),%eax',/edi \+ edi \* 2 \+ 1/],
    ['mov w0, w30',/w0 = w30;/],
    ['rol al,1',/<< 1.*>> 7/],
    ['rorw $4,%ax',/<< 12.*>> 4/],
    ['ror w0,w1,#1',/<< 31.*>> 1/],
    ['ror w0,w1,#0',/w0 = w1;/],
  ]) {
    const doc=translateListing(source)
    assert.equal(doc.viewOnly,true)
    assert.match(doc.c,expected)
  }
  for(const source of ['rol al,8','rorw $16,%ax','ror w0,w1,#32','ror w0,w1,w2','lea eax,[rdi+esi]']) {
    assert.throws(()=>translateListing(source))
  }
})

test('direct 1.5 view uses server line numbers even when both modern grammars reject the source',()=>{
  const source='price:\nmov eax,000000000000000000000035\n\nret ; price\n.size price, .-price'
  assert.throws(()=>parseLesson(source,'intel'))
  assert.throws(()=>translateListing(source,'intel'))
  const code='#include <stdint.h>\n\nuint32_t compute(void) {\n    const uint32_t value = 0x23U;\n    return value;\n}\n'
  const doc={code,listing:[{line:2,register:'eax',name:'value',address:'0x10'}],returned:true}
  const view=classicView(doc,source)
  assert.equal(view.code,code)
  assert.deepEqual(view.rows.filter(r=>r.line).map(r=>r.line),[2,4])
  assert.match(view.steps[0].hint,/EAX/)
  assert.equal(view.steps[0].address,'0x10')
  assert.equal(view.steps[1].line,4)
  assert.equal(view.formula,undefined)
  assert.throws(()=>classicView({...doc,listing:[]},source))
  assert.throws(()=>classicView({...doc,listing:[{line:22}]},source))
  assert.throws(()=>classicView({...doc,code:'extra'},source))
})

test('C 1.5 without ret links the return to the last written register',()=>{
  const source='mov eax,edi\nadd eax,esi\n'
  const doc={returned:false,listing:[{line:1},{line:2}],code:
    'uint32_t compute(uint32_t edi, uint32_t esi) {\n    const uint32_t value = edi;\n    const uint32_t sum = value + esi;\n    return sum;\n}\n'}
  assert.deepEqual(classicView(doc,source).rows.filter(r=>r.line).map(r=>r.line),[1,2,2])
})
