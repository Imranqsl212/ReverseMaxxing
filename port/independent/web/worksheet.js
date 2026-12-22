// SPDX-License-Identifier: MIT
// Only fixed lessons select source. Editable values enter the document as stdin.
import {buildExercise} from './playground.js'

export const worksheetLanguages=[
  ['py','Python','py'],['js','JavaScript','js'],['lua','Lua','lua'],['c','C','c'],
  ['cpp','C++','cpp'],['java','Java · учебный','java'],['rust','Rust · учебный','rs']
]
export const worksheetNames=locale=>worksheetLanguages.map(([id,title,extension])=>[
  id,locale==='en'&&['java','rust'].includes(id)?title.split(' · ')[0]+' · lesson':title,extension
])

const indented=(lines,prefix='    ')=>lines.map(line=>prefix+line)
const concept=task=>task.id==='types'?['join','sum','text'][task.exercise]:task.id
const vars=task=>task.id==='loop'?['first','second','third','fourth']:task.fields.map(f=>f.id)
const lines=(...rows)=>rows.flat().join('\n')+'\n'

function python(names,kind) {
  const fetch=kind==='join'||kind==='sum'?'input()':'int(input())'
  const actions={
    receipt:['subtotal = count * price','print(subtotal + fee)'],
    branch:['if count >= minimum:','    price -= 20','print(price)'],
    join:['value = a + b','print(value)'],
    sum:['value = int(a) + int(b)','print(value)'],
    text:['value = str(a + b)','print(value)'],
    calls:['print(cost(adults, price) + cost(kids, 40))'],
    loop:['groups = [first, second, third, fourth]','visitors = 0','for group in groups:','    visitors += group','print(visitors)'],
    format:['mark = f"{hall}-{seat:02d}"','time = f"{hour:02d}:{minute:02d}"','print(mark, time)']
  }
  return lines(kind==='calls'?['def cost(n, p):','    return n * p','']:[],
    names.map(n=>n+' = '+fetch),'',actions[kind])
}

function javascript(names,kind) {
  const fetch=kind==='join'||kind==='sum'?'readLine()':'Number(readLine())'
  const actions={
    receipt:['const subtotal = count * price;','console.log(subtotal + fee);'],
    branch:['let cost = price;','if (count >= minimum) {','    cost -= 20;','}','console.log(cost);'],
    join:['const value = a + b;','console.log(value);'],
    sum:['const value = Number(a) + Number(b);','console.log(value);'],
    text:['const value = String(a + b);','console.log(value);'],
    calls:['console.log(cost(adults, price) + cost(kids, 40));'],
    loop:['const groups = [first, second, third, fourth];','let visitors = 0;',
      'for (const group of groups) {','    visitors += group;','}','console.log(visitors);'],
    format:['const two = n => String(n).padStart(2, "0");',
      'const mark = hall + "-" + two(seat);','const time = two(hour) + ":" + two(minute);','console.log(mark + " " + time);']
  }
  return lines(kind==='calls'?['function cost(n, p) {','    return n * p;','}','']:[],
    names.map(n=>'const '+n+' = '+fetch+';'),'',actions[kind])
}

function lua(names,kind) {
  const fetch=kind==='join'||kind==='sum'?'io.read("*l")':'tonumber(io.read("*l"))'
  const actions={
    receipt:['local subtotal = count * price','print(subtotal + fee)'],
    branch:['if count >= minimum then','    price = price - 20','end','print(price)'],
    join:['local value = a .. b','print(value)'],
    sum:['local value = tonumber(a) + tonumber(b)','print(value)'],
    text:['local value = tostring(a + b)','print(value)'],
    calls:['print(cost(adults, price) + cost(kids, 40))'],
    loop:['local groups = {first, second, third, fourth}','local visitors = 0','for _, group in ipairs(groups) do',
      '    visitors = visitors + group','end','print(visitors)'],
    format:['print(string.format("%d-%02d %02d:%02d", hall, seat, hour, minute))']
  }
  return lines(kind==='calls'?['local function cost(n, p)','    return n * p','end','']:[],
    names.map(n=>'local '+n+' = '+fetch),'',actions[kind])
}

function compiled(names,kind,cpp) {
  const join=kind==='join'
  const printf=cpp?'std::printf':'printf'
  const read=cpp?[(join?'std::string ':'int ')+names.join(', ')+';',
    'if (!(std::cin >> '+names.join(' >> ')+')) return 1;']:
    [(join?'char a[3], b[3]':'int '+names.join(', '))+';',
      'if (scanf("'+names.map(()=>join?'%2s':'%4d').join(' ')+'", '+
      names.map(n=>join?n:'&'+n).join(', ')+') != '+names.length+') return 1;']
  const print=value=>cpp?'std::cout << '+value+' << "\\n";':'printf("%d\\n", '+value+');'
  const actions={
    receipt:['int subtotal = count * price;',print('subtotal + fee')],
    branch:['if (count >= minimum) {','    price -= 20;','}',print('price')],
    join:[cpp?print('a + b'):'printf("%s%s\\n", a, b);'],
    sum:['int value = a + b;',print('value')],
    text:cpp?['std::string value = std::to_string(a + b);',print('value')]:
      ['char value[16];','snprintf(value, sizeof value, "%d", a + b);','puts(value);'],
    calls:[print('cost(adults, price) + cost(kids, 40)')],
    loop:['int groups[] = {first, second, third, fourth};','int visitors = 0;',
      'for (int i = 0; i < 4; ++i) {','    visitors += groups[i];','}',print('visitors')],
    format:[printf+'("%d-%02d %02d:%02d\\n", hall, seat, hour, minute);']
  }
  const includes=cpp?['#include <iostream>']:['#include <stdio.h>']
  if(cpp&&(join||kind==='text'))includes.push('#include <string>')
  if(cpp&&kind==='format')includes.push('#include <cstdio>')
  return lines(includes,'',kind==='calls'?['int cost(int n, int p) {','    return n * p;','}','']:[],
    cpp?'int main() {':'int main(void) {',indented(read),'',indented(actions[kind]),'    return 0;','}')
}

function java(names,kind) {
  const helper={
    calls:['static int cost(int n, int p) {','    return n * p;','}'],
    format:['static String two(int n) {','    if (n < 10) { return "0" + n; }','    return "" + n;','}']
  }[kind]
  const read=n=>kind==='join'?'String '+n+' = input.nextLine();':'int '+n+' = input.nextInt();'
  const print=value=>'System.out.println('+value+');'
  const actions={
    receipt:['int subtotal = count * price;',print('subtotal + fee')],
    branch:['if (count >= minimum) {','    price -= 20;','}',print('price')],
    join:['String value = a + b;',print('value')],
    sum:['int value = a + b;',print('value')],
    text:['String value = "" + (a + b);',print('value')],
    calls:[print('cost(adults, price) + cost(kids, 40)')],
    loop:['int[] groups = {first, second, third, fourth};','int visitors = 0;',
      'for (int group : groups) {','    visitors += group;','}',print('visitors')],
    format:['String mark = hall + "-" + two(seat);','String time = two(hour) + ":" + two(minute);',print('mark + " " + time')]
  }
  return lines('import java.util.Scanner;','','class Main {',helper?[...indented(helper),'']:[],
    '    public static void main(String[] args) {','        Scanner input = new Scanner(System.in);',
    indented(names.map(read),'        '),'',indented(actions[kind],'        '),'    }','}')
}

function rust(names,kind) {
  const helper={
    calls:['fn cost(n: i32, p: i32) -> i32 {','    n * p','}'],
    format:['fn two(n: i32) {','    if n < 10 { print!("0"); }','    print!("{}", n);','}']
  }[kind]
  const read=n=>'let '+(kind==='branch'&&n==='price'?'mut ':'')+n+' = read();'
  const actions={
    receipt:['let subtotal = count * price;','println!("{}", subtotal + fee);'],
    branch:['if count >= minimum {','    price -= 20;','}','println!("{}", price);'],
    join:['println!("{}{}", a, b);'],
    sum:['let value = a + b;','println!("{}", value);'],
    text:['let value = (a + b).to_string();','println!("{}", value);'],
    calls:['println!("{}", cost(adults, price) + cost(kids, 40));'],
    loop:['let groups = [first, second, third, fourth];','let mut visitors = 0;',
      'for group in groups {','    visitors += group;','}','println!("{}", visitors);'],
    format:['print!("{}-", hall);','two(seat);','print!(" ");','two(hour);','print!(":");','two(minute);','println!();']
  }
  return lines('use std::io;','','fn read() -> '+(kind==='join'?'String':'i32')+' {','    let mut line = String::new();',
    '    io::stdin().read_line(&mut line).unwrap();',kind==='join'?'    line.trim().to_string()':'    line.trim().parse::<i32>().unwrap()',
    '}','',helper?[...helper,'']:[],'fn main() {',indented(names.map(read)),'',indented(actions[kind]),'}')
}

export function createWorksheet({lesson,exercise,inputs=[]},language,locale='ru') {
  const task=buildExercise(lesson,exercise,inputs,locale)
  const choice=worksheetLanguages.find(item=>item[0]===language)
  if(!choice)throw Error(locale==='en'?'Choose a language for this example.':'Выберите язык учебного примера.')
  const program={py:python,js:javascript,lua,c:compiled,cpp:compiled,java,rust}[language]
  const source=program(vars(task),concept(task),language==='cpp')
  const values=inputs.length?inputs:task.cases[exercise]
  const title=task.title+' · '+(exercise+1)
  const hint=task.fields.map(f=>f.title+' '+f.min+'–'+f.max).join(' · ')
  const key=[lesson,exercise,language,...values].join('-')
  return {name:lesson+'-'+(exercise+1)+'.'+choice[2],language,source,input:values.join('\n')+'\n',
    worksheet:{lesson,exercise,inputs:[...inputs],title,hint,key,language}}
}

// Recompute from the current input. Matching output on one example is never
// used to mark an exercise solved, or as a proof of an algorithm or data type.
export function checkWorksheet(worksheet,input,output,locale='ru') {
  const msg=(en,ru)=>locale==='en'?en:ru
  const {lesson,exercise}=worksheet
  const task=buildExercise(lesson,exercise,[],locale)
  const invalid={state:'input',text:msg('Enter one whole number per line, within the stated range.','Введите по одному целому числу в строке в указанном диапазоне.')}
  if(typeof input!=='string'||input.length>32)return invalid
  const values=input.replace(/\r\n?/g,'\n').replace(/\n$/,'').split('\n')
  if(values.length!==task.fields.length||values.some(n=>!/^(0|[1-9]\d{0,3})$/.test(n)))return invalid
  let target
  try { target=buildExercise(lesson,exercise,values.map(Number),locale) } catch { return invalid }
  if(!output)return {state:'waiting',text:msg('Run the example to check its output for these inputs.','Запустите пример, чтобы сверить вывод для этих чисел.')}
  if(output.exit_code!==0||typeof output.stdout!=='string')return {state:'error',text:msg('Run the example successfully before checking its output.','Сверка доступна после успешного запуска.')}
  const expected=target.kind==='choice'?target.options.find(o=>o.id===target.answer).value.replaceAll('"',''):target.answer
  const match=output.stdout.replace(/\r\n/g,'\n').replace(/\n$/,'')===expected
  const text=match?msg('Output matches for these inputs.','Вывод совпал для этих чисел.'):
    msg('Expected “'+expected+'”. Check the value and spacing.','Ожидалось «'+expected+'». Проверьте результат и пробелы.')
  const caveat=msg(' Output alone cannot confirm the type.',' Тип значения по выводу не проверить.')
  return {state:match?'match':'different',expected,inputs:values.map(Number),text:text+(target.kind==='choice'?caveat:'')}
}
