// SPDX-License-Identifier: MIT
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {runLesson,lessonLimits} from '../port/independent/web/lessons.js'
import {checkExamples} from '../port/independent/web/editor.js'
import {corpus} from './lesson-corpus.mjs'

for(const item of corpus)test('Independent worksheet '+item.id,()=>{
  const events=[]
  assert.equal(runLesson(item.language,item.source,item.input,text=>events.push(text)),item.output)
  assert.equal(events.join(''),item.output)
})
const rust=statements=>runLesson('rust','fn main() {\n    '+statements+'\n}')
const java=statements=>runLesson('java','class T { public static void main(String[] args) {\n    '+statements+'\n} }')
test('Component check sends unmodified built-in examples',async()=>{
  const report=new Map()
  await checkExamples(async(language,source,input)=>{
    if(['rust','java'].includes(language)){
      const item=corpus.find(s=>s.id===language+'-tickets')
      assert.equal(source,item.source)
      return {exit_code:0,stdout:runLesson(language,source,input)}
    }
    return {exit_code:0,stdout:'100\n'}
  },new AbortController().signal,(key,status)=>report.set(key,status))
  assert.equal(report.size,7)
  assert.deepEqual([...new Set(report.values())],['ok'])
})
test('Input is read at runtime, including negative and empty input',()=>{
  for(const item of corpus.slice(0,2)){
    assert.equal(runLesson(item.language,item.source,'-37\n'),'-2\n')
    assert.throws(()=>runLesson(item.language,item.source,'not a number'),/целое число/)
    assert.throws(()=>runLesson(item.language,item.source,''),/целое число|не хватает/)
  }
})
test('Operators, short circuiting, shadowing, braces and comments',()=>{
  assert.equal(java('int i=1; boolean yes=i==1 || 1/0>1; if (yes) { System.out.print(5+2*3); }'),'11')
  assert.equal(rust('let x = false && 1/0>1; let x = !x; println!("{}", x);'),'true\n')
  assert.equal(rust('/* outer /* inner */ ok */ print!("{{}}");'),'{}')
  assert.equal(java('System.out.println("1" + (2 * (3 + 4))); // test'),'114\n')
  assert.equal(java('System.out.println(-2147483648/-1);'),'-2147483648\n')
  assert.equal(java('int i=100000; System.out.println(i*i);'),'1410065408\n')
  assert.equal(rust('let x=10; if true { let x=20; println!("{x}"); } println!("{x}");'),'20\n10\n')
  assert.equal(rust('println!("{}", "🎟".len());'),'4\n')
  assert.equal(java('System.out.println("🎟".length());'),'2\n')
})
test('Unsupported language features, malformed text and missing values are errors with locations',()=>{
  for(const source of [
    'println!("{}", 1 / 0);','let n=1; n+=1;', 'if 1 { print!("no"); }',
    'let a=[3,4]; print!("{}",a[2]);', 'println!("{}");', 'let a = vec![1,2];',
    'let s = "open;', 'let n=2147483648;', 'let n=2147483647; let p=n+1;',
    'let value=1.4;', 'fn hidden() {}', 'print!("{no}");', 'println!(12);',
    '/*missing', 'println!("{}", "x".trim(3));','return 10;', 'break;', 'unknown();'
  ])assert.throws(()=>rust(source),/Строка 2, столбец/,source)
  for(const source of ['int i="oops";','new Scanner(System.in).nextInt();',
      'int[] a={1}; System.out.println(a[3]);', 'int x=1; int x=2;', 'System.out.println(09);',
      'System.out.println(1.5);','final int n=1; n++;','System.out.println(new Object());'])
    assert.throws(()=>java(source),/Строка 2, столбец/,source)
  assert.throws(()=>runLesson('java','class Main {}'),/main/)
  assert.throws(()=>runLesson('rust','fn main() {} extra'),/ожидается/)
})
test('Bounded nesting, steps, output, source bytes and recursion',()=>{
  assert.throws(()=>rust('while true {}'),/шагов/)
  assert.throws(()=>java('for(int i=0;i<2000000;i++) {}'),/шагов/)
  assert.throws(()=>rust('let x='+'('.repeat(200)+'1'+')'.repeat(200)+';'),/вложенность/)
  assert.throws(()=>runLesson('rust','fn again(){ again(); } fn main(){again();}'),/глубина/)
  assert.throws(()=>rust('for i in 0..2000 { println!("'+'а'.repeat(500)+'"); }'),/Вывод/)
  assert.throws(()=>runLesson('rust','fn main(){}','я'.repeat(lessonLimits.bytes/2+1)),/128 КиБ/)
  assert.throws(()=>rust('let x='+'1+'.repeat(800)+'1;'),/длинное выражение/)
})
test('No global variables persist to the next invocation',()=>{
  assert.equal(rust('let value=3; println!("{value}");'),'3\n')
  assert.throws(()=>rust('println!("{value}");'),/Не объявлена/)
})
