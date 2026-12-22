// SPDX-License-Identifier: MIT
// Pixel Lab. Standalone, offline, shared by the browser demo, Reader and Studio.
// Only tools/lesson-proof.mjs --record updates the block below.
// BEGIN LESSON RECORD
const recorded = {"format":"rmx-pixel-v1","compiler":"Apple clang version 16.0.0 (clang-1600.0.26.6)","flags":["-O1","-gline-tables-only","-fno-discard-value-names","-S","-emit-llvm"],"examples":{"pixel":{"file":"pixel.c","source":"// SPDX-License-Identifier: MIT\n// A classroom filter for RGB channels in the range 0 to 255.\nunsigned grayscale(unsigned red, unsigned green, unsigned blue) {\n    unsigned red_part = red * 3;\n    unsigned green_part = green * 6;\n    unsigned weighted = red_part + green_part + blue;\n    return weighted / 10;\n}\n","sha256":"15d273099abfa5fcb393bb41c0236d8ae7f44bedeb78aaa49c26b2d653751292","target":"arm64-apple-macosx15.0.0","instructions":[{"text":"%mul = mul i32 %red, 3","line":4},{"text":"%mul1 = mul i32 %green, 6","line":5},{"text":"%add = add i32 %mul1, %mul","line":6},{"text":"%add2 = add i32 %add, %blue","line":6},{"text":"%div = udiv i32 %add2, 10","line":7},{"text":"ret i32 %div","line":7}],"observations":[{"inputs":[240,130,75],"output":157},{"inputs":[255,207,104],"output":211},{"inputs":[49,142,155],"output":115},{"inputs":[30,50,70],"output":46},{"inputs":[0,0,0],"output":0},{"inputs":[255,255,255],"output":255},{"inputs":[255,0,0],"output":76},{"inputs":[0,255,0],"output":153},{"inputs":[0,0,255],"output":25},{"inputs":[240,131,75],"output":158},{"inputs":[240,150,75],"output":169},{"inputs":[240,180,75],"output":187}]},"poster":{"file":"poster.c","source":"// SPDX-License-Identifier: MIT\n// Print one of two shades. Both input values are in the range 0 to 255.\nunsigned poster(unsigned gray, unsigned cutoff) {\n    if (gray >= cutoff) {\n        return 255;\n    }\n    return 0;\n}\n","sha256":"7ca107059154d2a382d2df9b14544dd17d4f2a3d225152118abae4b60ba8529a","target":"arm64-apple-macosx15.0.0","instructions":[{"text":"%cmp.not = icmp ult i32 %gray, %cutoff","line":4},{"text":"%. = select i1 %cmp.not, i32 0, i32 255","line":null},{"text":"ret i32 %.","line":8}],"observations":[{"inputs":[157,157],"output":255},{"inputs":[157,158],"output":0},{"inputs":[157,156],"output":255},{"inputs":[157,128],"output":255},{"inputs":[157,200],"output":0},{"inputs":[211,157],"output":255},{"inputs":[115,157],"output":0},{"inputs":[46,157],"output":0},{"inputs":[0,0],"output":255},{"inputs":[0,1],"output":0},{"inputs":[254,255],"output":0},{"inputs":[255,255],"output":255}]}}}
// END LESSON RECORD

// The original C uses unsigned integer division. No model, external runtime or
// user programs participate in these calculations.
/* BEGIN PIXEL PREVIEW */
const weightedSum = (r,g,b)=>r*3 + g*6 + b
const grayValue = (r,g,b)=>Math.floor(weightedSum(r,g,b)/10)
const twoTone = (gray,cutoff)=>gray>=cutoff?255:0
const channel = value=>Number.isInteger(value)&&value>=0&&value<=255
const textFor = language=>(en,ru)=>language==='ru'?ru:en
/* END PIXEL PREVIEW */
const matches = (a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i])
function example(id) {
  if(id!=='pixel' && id!=='poster') throw new RangeError('Choose pixel or poster.')
  return recorded.examples[id]
}
export function lessonSource(id) {
  return JSON.parse(JSON.stringify(example(id)))
}
// A citation must name this file, version, line and exact text. Compiler line 0
// means debug information was omitted, so it is deliberately left unmapped.
export function verifyLessonEvidence(id,ref,source=example(id).source) {
  const data = example(id)
  return !!ref && source===data.source && ref.file===data.file && ref.sha256===data.sha256 &&
    Number.isSafeInteger(ref.line) && ref.line>=3 && typeof ref.text==='string' && !!ref.text.trim() &&
    data.source.split('\n')[ref.line-1]===ref.text
}
function reference(data,line) {
  return line ? {file:data.file,sha256:data.sha256,line,text:data.source.split('\n')[line-1]} : null
}

export function lessonTrace(id,inputs,language='en') {
  const data = example(id)
  const pixel = id==='pixel', t = textFor(language)
  if(!Array.isArray(inputs)||inputs.length!==(pixel?3:2)||![...inputs].every(channel)) {
    throw new RangeError(t('Enter whole numbers from 0 to 255.','Введите целые числа от 0 до 255.'))
  }
  const [a,b,c] = inputs
  const steps = []
  const add = (title,line,ir,pseudo,equation,why)=>{
    const ref=reference(data,line)
    steps.push({title,ref,verified:verifyLessonEvidence(id,ref),pseudo,equation,why,ir:ir.map(index=>{
      const instruction=data.instructions[index]
      const source=reference(data,instruction.line)
      return {text:instruction.text,ref:source,verified:verifyLessonEvidence(id,source)}
    })})
  }
  let output
  if(pixel) {
    const red = 3*a, green = 6*b, total = red+green+c
    output = grayValue(a,b,c)
    add(t('Weight red','Умножаем красный'),4,[0],
      t('red part ← 3 × red','красная часть ← 3 × красный'),
      a+' × 3 = '+red,
      t('Give red three of the ten shares. This filter uses a simple classroom recipe.',
        'В этом учебном фильтре красному достаются три части из десяти.'))
    add(t('Weight green','Умножаем зелёный'),5,[1],
      t('green part ← 6 × green','зелёная часть ← 6 × зелёный'),
      b+' × 6 = '+green,
      t('Green gets six shares. The same change to green counts twice as much as a change to red.',
        'Зелёному достаются шесть частей. При равном изменении его вклад вырастет вдвое сильнее, чем вклад красного.'))
    add(t('Add blue','Добавляем синий'),6,[2,3],
      t('sum ← red part + green part + blue','сумма ← красная часть + зелёная часть + синий'),
      red+' + '+green+' + '+c+' = '+total,
      t('Blue gets the last share. The compiler uses two additions to combine the three values.',
        'Синему достаётся одна часть. Компилятор складывает три значения за два сложения.'))
    const remainder=total%10
    add(t('Divide by ten','Делим на десять'),7,[4,5],
      t('return whole part of (sum ÷ 10)','вернуть целую часть (сумма ÷ 10)'),
      total+' ÷ 10 → '+output,
      remainder ? t('Unsigned C integers drop the fraction. '+(total/10).toFixed(1)+' becomes '+output+'.',
        'При делении беззнаковых целых в C дробная часть отбрасывается. Из '+(total/10).toFixed(1).replace('.',',')+' получаем '+output+'.')
        : t('The sum divides evenly. The result is the brightness of the gray pixel.',
          'Сумма делится без остатка. Результат задаёт яркость серого пикселя.'))
  } else {
    const white = a>=b
    output = twoTone(a,b)
    add(t('Compare shades','Сравниваем яркость'),4,[0],
      t('if gray ≥ cutoff','если серый ≥ порога'),
      a+' ≥ '+b+' → '+(white?t('yes','да'):t('no','нет')),
      t('A gray value exactly on the cutoff counts as white. The compiler checks the opposite question, “is gray lower?”',
        'Равенство даёт белый. Компилятор задаёт обратный вопрос «серый меньше порога?».'))
    add(t('Choose ink','Выбираем цвет'),white?5:7,[1],
      t('choose 255 if yes, otherwise 0','выбрать 255, если да, иначе 0'),
      white?t('White → 255','Белый → 255'):t('Black → 0','Чёрный → 0'),
      t('The compiler selects a number without keeping a line number for this operation. The C source shows which return applies.',
        'Компилятор выбирает число без привязки этой операции к строке. В исходнике C видно, какой return подходит.'))
    add(t('Return the shade','Возвращаем цвет'),8,[2],
      t('return chosen shade','вернуть выбранный цвет'),
      'return '+output,
      t('Both paths share one return instruction. Its debug location is the closing brace of the C function.',
        'Обе ветки используют общую инструкцию возврата. В отладочных данных она привязана к закрывающей скобке функции.'))
  }
  const observed=data.observations.some(row=>matches(inputs,row.inputs)&&row.output===output)
  return {id,inputs:[...inputs],output,steps,observed,file:data.file,sha256:data.sha256,compiler:recorded.compiler,target:data.target}
}

// Compare only two explicit classroom inputs. Recalculate both sides so a
// recorded observation or source reference can never carry over to the other.
export function compareLesson(id,previous,inputs,language='en') {
  const t=textFor(language)
  const before=lessonTrace(id,previous,language)
  const after=lessonTrace(id,inputs,language)
  const first=after.steps.findIndex((item,i)=>item.equation!==before.steps[i].equation)
  const same=before.output===after.output
  let why
  if(first<0) {
    why=t('The inputs match. Every step gives the same result.','Входные данные совпадают. Все шаги дают один и тот же результат.')
  } else if(id==='pixel') {
    const a=weightedSum(...previous),b=weightedSum(...inputs)
    why=a===b?
      t('The channel changes cancel out. Both weighted sums are '+a+'.',
        'Изменения каналов компенсируют друг друга. Обе взвешенные суммы равны '+a+'.'):
      same?
      t('Dividing '+a+' and '+b+' by ten gives the same whole part, '+after.output+'. The fractions are discarded.',
        'После деления '+a+' и '+b+' на десять остаётся одинаковая целая часть, '+after.output+'. Дробные части отбрасываются.'):
      t('The sum changes from '+a+' to '+b+'. After division by ten the whole part changes from '+before.output+' to '+after.output+'.',
        'Сумма меняется с '+a+' на '+b+'. После деления на десять целая часть меняется с '+before.output+' на '+after.output+'.')
  } else if(same) {
    why=after.output===255?
      t('Both gray values meet or exceed their cutoffs, so both are white.',
        'В обоих случаях яркость не ниже порога. Оба пикселя белые.'):
      t('Both gray values fall below their cutoffs, so both are black.',
        'В обоих случаях яркость ниже порога. Оба пикселя чёрные.')
  } else {
    why=after.output===255?
      t('The new gray value reaches the cutoff or goes above it. Black becomes white.',
        'Теперь яркость не ниже порога. Чёрный пиксель становится белым.'):
      t('The new gray value is below the cutoff. White becomes black.',
        'Теперь яркость ниже порога. Белый пиксель становится чёрным.')
  }
  return {before,after,first,same,why}
}

export function lessonReport(id,inputs,prediction,language='en',previous=null) {
  const t = textFor(language)
  const {file,sha256,output,observed,steps,compiler,target}=lessonTrace(id,inputs,language)
  const data=example(id)
  const md = ['# ReverseMaxxing · Pixel Lab','',
    '## '+(id==='pixel'?t('Grayscale','Яркость'):t('Two-tone','Два цвета')),'',
    '- '+(id==='pixel'?'RGB':'gray, cutoff')+' = '+inputs.join(', '),
    '- '+t('Prediction','Прогноз')+' = '+(channel(prediction)?prediction:t('Skipped','Пропущен')),
    '- '+t('Calculated output','Результат расчёта')+' = '+output,
    '- '+(observed?t('A recorded C run has the same inputs and output.','В записи запуска C совпадают вход и результат.')
      :t('No matching recorded C run. This output was calculated locally.','Совпадающего запуска C нет. Результат рассчитан локально.')),
    '','## '+t('Generated outline','Сгенерированный план'),'','~~~text',...steps.map(s=>s.pseudo),'~~~','',
    '## '+t('How the result is calculated','Разбор вычисления'),'']
  for(const [index,step] of steps.entries()) {
    const cite=step.verified?' ('+file+':'+step.ref.line+')':''
    md.push((index+1)+'. **'+step.title+'**'+cite+' · '+step.equation,'   '+step.why,'')
  }
  if(previous!==null) {
    const {before,first,why}=compareLesson(id,previous,inputs,language)
    md.push('## '+t('Compare two inputs','Сравнение двух наборов данных'),'',
      '- '+t('First','Сначала')+' · '+before.inputs.join(', ')+' → '+before.output+' · '+
        (before.observed?t('Matches a recorded C run','Совпало с записью запуска C'):
          t('No matching recorded C run','Совпадающего запуска C нет')),
      '- '+t('Current','Сейчас')+' · '+inputs.join(', ')+' → '+output,
      '',why,'')
    if(first!==-1)md.push(t('First change at step ','Первое изменение на шаге ')+(first+1)+'.','')
    for(const [i,item] of before.steps.entries()) {
      md.push((i+1)+'. **'+item.title+'**',
        '   - '+t('First','Сначала')+' · '+item.equation+(item.verified?' ('+file+':'+item.ref.line+')':''),
        '   - '+t('Current','Сейчас')+' · '+steps[i].equation+(steps[i].verified?' ('+file+':'+steps[i].ref.line+')':''),'')
    }
  }
  md.push('## '+t('Original source','Исходный код')+' · '+file,'','SHA-256 '+sha256,'','~~~c',data.source.trimEnd(),'~~~','',
    '## '+t('Recorded compiler output · LLVM IR','Снимок вывода компилятора · LLVM IR'),'',
    compiler+' · '+target,'','~~~text','clang '+recorded.flags.join(' ')+' '+file+' -o -')
  for(const step of steps) {
    for(const row of step.ir) md.push((row.verified?file+':'+row.ref.line:t('unmapped','нет строки'))+'  '+row.text)
  }
  md.push('~~~','',t('The lesson computes a classroom formula. It runs no uploaded files and uses no AI service.',
    'Урок вычисляет учебную формулу. Загруженные файлы и службы ИИ не используются.'),'')
  return md.join('\n')
}

/* BEGIN PIXEL PREVIEW */
// Original, indexed pixel painting. Sampling reads only this in-memory palette.
// A channel change recolors every pixel that shares the selected ink.
const width=192,height=96
const orange=[240,130,75],sunlight=[255,207,104],water=[49,142,155],evergreen=[30,50,70]
const presets=[{x:43,y:23},{x:123,y:32},{x:99,y:72},{x:22,y:53}]
function landscape() {
  const palette=[orange,sunlight,water,evergreen,
    [78,56,109],[111,65,117],[147,77,114],[178,86,105],[204,97,92],[227,112,81],
    [244,142,78],[252,155,75],[254,174,81],[254,190,89],[254,175,117],
    [254,205,127],[254,222,148],[255,237,161],[246,156,117],
    [174,92,107],[150,81,114],[113,71,107],[89,65,103],[67,61,94],
    [51,64,89],[40,65,84],[19,36,55],[13,24,40],[24,44,62],
    [88,182,176],[117,199,171],[194,199,152],[225,176,116],[252,168,84],
    [57,158,166],[42,123,145],[37,102,128],[32,84,109],[26,66,89],
    [253,184,112],[205,114,89],[59,91,104],[36,75,90]]
  const cells=new Uint8Array(width*height)
  function span(y,x,right,index) {
    if(y<0||y>=height||right<0||x>=width)return
    cells.fill(index,width*y+Math.max(0,x),width*y+Math.min(width,right+1))
  }
  function block(x,y,w,h,index) {
    for(let row=y;row<y+h;row++)span(row,x,x+w-1,index)
  }
  let seed=503
  const random=n=>{seed=(seed*16807)%2147483647;return seed%n}
  // Long cloud shadows and light bands above the ridge.
  const sky=[4,5,6,7,8,9,0,10,11,12,13]
  for(let i=0;i<sky.length;i++) {
    const y=[0,3,6,10,14,18,22,28,32,36,41][i]
    block(0,y,width,52-y,sky[i])
    for(let j=0;j<8;j++){
      const x=random(width)
      span(y-1,x,x+random(12),sky[i])
    }
  }
  function cloud(x,y,w,shadow,shine) {
    block(x,y,w,1,shine)
    block(x+6,y-1,w-8,1,shadow)
    block(x+12,y-2,w-19,1,shadow)
    block(x+18,y-3,Math.max(2,w-31),1,shadow)
    span(y+1,x-6,x+3,shine)
    span(y-1,x+w+4,x+w+9,shine)
  }
  cloud(6,10,58,6,0)
  cloud(146,15,55,7,18)
  cloud(38,20,37,8,14)
  cloud(79,11,31,6,9)
  cloud(-18,26,56,9,14)
  cloud(75,30,25,10,15)
  cloud(153,27,24,10,15)
  const cx=123,cy=32
  for(const [r,index] of [[18,11],[16,12],[14,13],[12,1],[11,16],[10,17]]) {
    for(let y=-r;y<=r;y++) {
      const dx=Math.round(Math.sqrt(r*r-y*y))
      span(cy+y,cx-dx,cx+dx,index)
    }
  }
  for(let y=cy-2;y<cy+11;y++){
    const dx=Math.round(Math.sqrt(121-(y-cy)**2))
    span(y,cx-dx,cx+dx,1)
  }
  span(35,90,121,12);span(36,96,128,12)
  span(38,124,147,13);span(39,116,153,13)
  function ridge(points,index,sunny=null) {
    for(let i=1;i<points.length;i++) {
      const [x0,y0]=points[i-1],[x1,y1]=points[i]
      for(let x=x0;x<x1;x++) {
        const y=Math.round(y0+(y1-y0)*(x-x0)/(x1-x0))+(random(5)===0?1:0)
        block(x,y,1,61-y,index)
        if(sunny!==null&&y1>y0) block(x,y,1,Math.min(61-y,random(3)+Math.floor((x-x0)/2)),sunny)
      }
    }
  }
  ridge([[0,37],[20,41],[45,29],[52,34],[64,30],[89,45],[97,41],[115,48],[129,45],[137,46],[150,39],[177,46],[192,36]],19,40)
  ridge([[0,30],[26,41],[38,36],[42,38],[51,32],[74,47],[87,43],[107,51],[132,48],[141,44],[147,45],[166,34],[175,39],[192,32]],20,19)
  ridge([[0,35],[12,28],[30,43],[34,40],[53,48],[63,45],[88,55],[118,53],[132,51],[144,47],[166,46],[192,37]],21,20)
  ridge([[0,38],[25,48],[42,45],[61,53],[74,56],[112,57],[141,54],[165,48],[174,47],[192,41]],22)
  // Water washes from the horizon down into the foreground.
  for(const [y,index] of [[60,31],[62,30],[64,29],[67,34],[69,2],[75,35],[80,36],[86,37],[93,38]]) {
    block(0,y,width,96-y,index)
  }
  for(let j=0;j<140;j++){
    const y=60+random(36), x=random(width)
    span(y,x,x+random(9),y<65?29:y<74?34:y<84?2:35)
  }
  for(let y=60;y<96;y++) {
    const w=9+random(15)+Math.round((y-60)/4), left=cx-12-random(w-8)
    span(y,left,left+w+12,y<66?13:y<70?33:y<77?32:31)
    const x=cx-8+random(11)
    span(y,x,x+random(10)+1,y<72?17:y<79?1:32)
    if(y%2)span(y,x-18,x-13,15)
    if(y%4===1)span(y,x+13,x+19,1)
  }
  // Pines and their interrupted reflections.
  function tree(x,y,h,index) {
    const tip=y-h, trunk=Math.max(1,Math.floor(h/15))
    block(x,tip,trunk,h,index)
    for(let i=2;i<h-2;i++) {
      const half=Math.floor(i/5)
      const spread=i%4===0?Math.ceil(half/2):half
      span(tip+i,x-spread-random(2),x+spread+trunk-1+random(2),index)
    }
  }
  for(let x=0;x<width;x+=2) {
    const h=4+Math.floor(Math.abs(x-114)/9)+random(4)
    tree(x,60,h,24)
  }
  for(let x=0;x<width;x+=3) {
    const h=2+Math.floor(Math.abs(x-114)/13)+random(5)
    tree(x,60,h,25)
    if(random(3)!==1)block(x,60,2,random(4),37)
  }
  for(let x=0;x<85;x++){
    const y=64-Math.floor(x/31)
    block(x,60,1,y-59,3)
    if(x%3===0)tree(x,y,Math.floor((85-x)/5)+random(7)+2,3)
    if(x%4!==1)block(x,y+1,1,Math.floor((85-x)/8)+random(4),38)
  }
  for(let x=146;x<width;x++) {
    const y=61+Math.floor((x-146)/8)
    block(x,60,1,y-59,3)
    if(x%3===0)tree(x,y,Math.floor((x-146)/4)+random(5)+2,3)
    if(x%4!==1)block(x,y+1,1,Math.floor((x-146)/6)+random(4),37)
  }
  tree(20,66,34,3)
  tree(30,65,25,3)
  tree(180,67,34,3)
  tree(171,67,21,3)
  for(let j=0;j<120;j++){
    const y=62+random(28),x=random(width)
    if(x<76||x>154)span(y,x,x+random(10),y<72?35:36)
  }
  // A lit cabin and a trail of lantern light.
  block(42,59,22,9,26);block(42,60,8,5,40)
  for(let i=0;i<7;i++) {
    span(53+i,46-i,59+i,28)
    span(54+i,46-i,46+i,26)
  }
  block(55,53,2,4,26)
  block(44,61,2,3,1);block(47,61,2,3,16)
  block(54,61,3,2,16);block(60,61,2,2,1)
  for(let i=0;i<7;i++)span(69+i*2,43+random(6),46+random(9),[13,1,33,40,40,35,38][i])
  // Frame the view with foreground trees.
  for(let x=0;x<width;x++) {
    const k=Math.min(x,width-x+8), y=72+Math.floor(k*.36)+random(4)
    if(y<height)block(x,y,1,height-y,26)
    if(y+5<height)block(x,y+5,1,height-y-5,27)
  }
  for(const [x,y,h] of [[2,82,68],[11,85,54],[26,85,33],[36,91,18],[177,87,21],[187,80,49],[193,79,56]])tree(x,y,h,27)
  for(const [x,y] of [[77,16],[69,19],[83,22]]) {
    block(x-2,y,2,1,3);block(x+1,y,2,1,3);block(x,y+1,1,1,3)
  }
  block(41,22,6,3,0);block(21,52,3,4,3);block(97,72,6,1,2)
  return {palette,cells}
}
const painting = landscape()
const inkAt = ({x,y})=>painting.cells[y*width+x]
export function lessonSwatches() {
  return presets.map(pos=>[...painting.palette[inkAt(pos)]])
}
function drawScene(canvas,id,point,inputs,split) {
  const pixel=id==='pixel'
  const ctx=canvas.getContext('2d')
  if(!ctx)return
  const image=ctx.createImageData(width,height)
  const index=inkAt(point)
  const colors=painting.palette.map((color,i)=>{
    const rgb=pixel&&i===index ? inputs:color
    const g=!pixel&&i===index ? inputs[0]:grayValue(...rgb)
    const out=pixel?g:twoTone(g,inputs[1])
    return [pixel?rgb:[g,g,g],[out,out,out]]
  })
  const border=Math.round(width*split/100)
  for(let i=0;i<painting.cells.length;i++) {
    const [r,g,b]=colors[painting.cells[i]][i%width>=border?1:0]
    const j=i*4
    image.data[j]=r
    image.data[j+1]=g
    image.data[j+2]=b
    image.data[j+3]=255
  }
  ctx.putImageData(image,0,0)
}

// DOM helpers deliberately use text nodes for all samples and reports.
function el(name,cls,...parts) {
  const node=document.createElement(name)
  if(cls)node.className='pl-'+cls
  for(const part of parts)if(part!=null)node.append(part)
  return node
}
function tag(node,action) {node.dataset.lab=action;return node}
function label(node,text) {node.setAttribute('aria-label',text);return node}
function active(node,yes) {node.setAttribute('aria-pressed',String(yes));return node}
function group(title,cls,...parts) {
  const node=label(el('div',cls,...parts),title)
  node.setAttribute('role','group')
  return node
}
function button(action,caption,run,...parts) {
  const node=tag(label(el('button','',...(parts.length?parts:[caption])),caption),action)
  node.type='button'
  node.onclick=run
  return node
}
const glyphs = {
  mark:'M 0 63 L 28 9 H 48 L 20 63 Z M 31 63 L 59 9 H 76 L 88 45 H 68 L 65 36 L 51 63 Z M 80 49 H 94 L 94 63 H 80 Z',
  right:'M4 12h15m-6-6 6 6-6 6',left:'M20 12H5m6-6-6 6 6 6',
  reset:'M4 5v6h6M4 11a8 8 0 1 1 1.6 6',
  map:'M3 3h6v6H3Zm12 12h6v6h-6ZM9 6h9v6M6 9v9h6',
  save:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  eye:'M2 12q10-15 20 0-10 15-20 0M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  done:'m4 12 5 5L20 6',
  sample:'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5M8 12h8m-4-4v8',
  language:'M12 2a10 10 0 1 1 0 20 10 10 0 1 1 0-20m0 0q-8 10 0 20 8-10 0-20M2 12h20'
}
function icon(kind) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg')
  const path=document.createElementNS(svg.namespaceURI,'path')
  path.setAttribute('d',glyphs[kind])
  svg.classList.add('pl-'+kind)
  svg.setAttribute('viewBox',kind==='mark'?'0 0 94 72':'0 0 24 24')
  svg.setAttribute('aria-hidden','true')
  svg.append(path)
  return svg
}
/* END PIXEL PREVIEW */
function syntax(code,mode) {
  const tokenized=el('code')
  for(const token of code.split(/(\b(?:unsigned|return|if|i32|i1|ret|mul|add|udiv|select|icmp|ult)\b|[%][\w.]+|\b\d+\b|[{}()\u2190+*/;=<>]+)/g)) {
    if(!token)continue
    const cls=/^(?:unsigned|return|if|i32|i1|ret|mul|add|udiv|select|icmp|ult)$/.test(token)?'keyword':
      /^\d+$/.test(token)?'number':token[0]==='%'?'symbol':/^[{}()\u2190+*/;=<>]/.test(token)?'operator':''
    tokenized.append(cls && mode!=='pseudo'?el('span',cls,token):token)
  }
  return tokenized
}
/* BEGIN PIXEL PREVIEW */
function color(rgb) {return 'rgb('+rgb.join(',')+')'}
function dot(rgb) {
  const chip=el('span','dot')
  chip.style.backgroundColor=color(rgb)
  chip.setAttribute('aria-hidden','true')
  return chip
}
/* END PIXEL PREVIEW */
function parseInteger(text) {
  return /^[0-9]{1,3}$/.test(text)&&channel(Number(text))?Number(text):null
}
function downloadText(filename,text,type) {
  const link=document.createElement('a')
  const url=URL.createObjectURL(new Blob([text],{type}))
  link.href=url
  link.download=filename
  try {
    document.body.append(link)
    link.click()
  } finally {
    link.remove()
    setTimeout(()=>URL.revokeObjectURL(url),30000)
  }
}

export function mountLearningLab(host,ctx={}) {
  let language=ctx.language==='ru'?'ru':'en'
  let t=textFor(language)
  let mode='pixel',point=presets[0],rgb=[...orange],gray=grayValue(...rgb),cutoff=157
  let checked=false,prediction=null,answer='',split=51,view='c',stepIndex=0
  let dead=false,saving=false,epoch=0,previous=null
  const root=tag(el('section','surface'),'root')
  host.replaceChildren(root)
  const target=action=>root.querySelector('[data-lab="'+action+'"]')
  const focus=(action,scroll=false)=>{
    const node=action==='step-active'?root.querySelector('[data-lab="step"][aria-pressed="true"]'):
      action.startsWith('line-')?root.querySelector('[data-line="'+action.slice(5)+'"]'):target(action)
    if(!node)return
    node.focus({preventScroll:true})
    if(scroll)node.scrollIntoView({block:'nearest',inline:'nearest'})
  }
  let canvas,pin,wipe,divider,sample,sceneNote,presetButtons,fields,inspector,feedback,status
  const inputs=()=>mode==='pixel'?rgb:[gray,cutoff]
  const trace=()=>lessonTrace(mode,inputs(),language)
  function resetResponse() {
    checked=false
    prediction=null
    answer=''
    stepIndex=0
    epoch++
  }
  function chooseMode(next) {
    if(next===mode)return
    previous=null
    mode=next
    if(mode==='poster')gray=grayValue(...rgb)
    resetResponse()
    draw()
    focus(mode,true)
  }
  function startComparison() {
    if(!checked||previous)return
    previous={inputs:[...inputs()],rgb:[...rgb],point,split,stepIndex,view,prediction,answer}
    const neighbor=n=>n===255?254:n+1
    if(mode==='pixel')rgb=[rgb[0],neighbor(rgb[1]),rgb[2]]
    else cutoff=neighbor(cutoff)
    resetResponse()
    syncInputs()
    updateScene()
    showTask()
    focus('answer',true)
  }
  function endComparison(restore) {
    if(!previous)return
    epoch++
    if(restore) {
      const saved=previous
      point=saved.point
      rgb=saved.rgb
      if(mode==='poster')[gray,cutoff]=saved.inputs
      split=saved.split
      stepIndex=saved.stepIndex
      view=saved.view
      prediction=saved.prediction
      answer=saved.answer
      checked=true
      syncInputs()
      updateScene()
    }
    previous=null
    showTask()
    focus('result',true)
  }
  function setLanguage(next) {
    if(dead||!['en','ru'].includes(next)||language===next)return
    const before=document.activeElement
    const selected=before?.type==='text'?[before.selectionStart,before.selectionEnd]:null
    const controls=()=>[...root.querySelectorAll('[data-lab]')]
    const index=controls().indexOf(before),scroll=root.scrollTop
    const invalidAnswer=target('answer')?.getAttribute('aria-invalid')==='true'
    const raw=fields.map(item=>item.number.value)
    const invalid=!feedback.hidden
    language=next
    t=textFor(language)
    draw()
    fields.forEach((field,i)=>{field.number.value=raw[i]})
    if(invalid)updateInputs(-1,false)
    if(invalidAnswer)answerError()
    root.scrollTop=scroll
    const current=index>=0?controls()[index]:null
    if(current&&current.dataset.lab===before.dataset.lab) {
      current.focus({preventScroll:true})
      if(selected&&current.type==='text')current.setSelectionRange(...selected)
    }
  }
  function topbar() {
    const title=el('div','brand',icon('mark'),el('strong','','ReverseMaxxing'),el('span','divider'),el('span','','Pixel Lab'))
    const actions=el('div','actions')
    if(ctx.openMap) {
      const text=t('Receipt map','Карта чека')
      actions.append(button('map',text,()=>ctx.openMap(language),icon('map'),text))
    }
    if(ctx.languageSwitch!==false) {
      const text=t('Русский','English')
      const languageButton=button('language',text,()=>{
        setLanguage(language==='ru'?'en':'ru')
        focus('language')
        ctx.onLanguage?.(language)
      },icon('language'),t('RU','EN'))
      languageButton.title=text
      actions.append(languageButton)
    }
    if(ctx.onClose) {
      const text=ctx.returnLabel||t('Back','Назад')
      actions.append(button('close',text,()=>ctx.onClose(),icon('left'),text))
    }
    return el('div','topbar',el('div','bar',title,actions))
  }

  function updateScene() {
    const pixel=mode==='pixel'
    const values=inputs()
    drawScene(canvas,mode,point,values,checked?split:100)
    const x=(point.x+.5)*100/width,y=(point.y+.5)*100/height
    pin.style.left=x+'%'
    pin.style.top=y+'%'
    wipe.hidden=divider.hidden=!checked
    canvas.dataset.compare=String(checked)
    canvas.title=checked?t('Drag or use the arrow keys to compare both versions.','Двигайте границу мышью или стрелками.'):
      t('Click to sample. Arrow keys move one pixel.','Нажмите на картинку. Стрелки перемещают выбор на пиксель.')
    canvas.setAttribute('aria-description',canvas.title)
    divider.style.left=split+'%'
    wipe.value=String(split)
    wipe.setAttribute('aria-valuetext',t(split+'% original, '+(100-split)+'% filtered',split+'% оригинала, '+(100-split)+'% после фильтра'))
    const original=pixel?rgb:[gray,gray,gray]
    const text=(pixel?'RGB ':t('Gray ','Серый '))+(pixel?rgb.join(', '):gray)
    sample.replaceChildren(dot(original),text)
    const comparison=checked?t(' · Filtered ',' · После фильтра ')+trace().output:''
    label(canvas,t('Sunset over a lake. Pixel ','Закат над озером. Пиксель ')+point.x+', '+point.y+' · '+text+comparison)
    sceneNote.replaceChildren(checked?t('Drag to compare','Двигайте границу'):t('Pick a pixel','Выберите пиксель'))
    for(const [i,btn] of presetButtons.entries())active(btn,inkAt(point)===i)
  }

  function choosePoint(next) {
    point=next
    rgb=[...painting.palette[inkAt(next)]]
    gray=grayValue(...rgb)
    resetResponse()
    syncInputs()
    updateScene()
    showTask()
  }
  function scene() {
    canvas=tag(el('canvas','art'),'canvas')
    canvas.width=width
    canvas.height=height
    // The image is optional. All four teaching swatches have text controls.
    canvas.append(t('A pixel landscape at sunset. Choose a color below.','Пиксельный закат. Выберите цвет ниже.'))
    canvas.onclick=e=>{
      if(checked)return
      const box=canvas.getBoundingClientRect()
      const x=Math.floor((e.clientX-box.left)*width/box.width)
      const y=Math.floor((e.clientY-box.top)*height/box.height)
      if(x>=0&&x<width&&y>=0&&y<height)choosePoint({x,y})
    }
    canvas.tabIndex=0
    canvas.setAttribute('role','img')
    function setSplit(value) {
      split=Math.max(0,Math.min(100,Math.round(value)))
      updateScene()
    }
    function drag(e) {
      if(!checked||!canvas.hasPointerCapture(e.pointerId))return
      const box=canvas.getBoundingClientRect()
      setSplit((e.clientX-box.left)*100/box.width)
    }
    canvas.onpointerdown=e=>{
      if(!checked||!e.isPrimary||e.button!==0)return
      canvas.setPointerCapture(e.pointerId)
      drag(e)
    }
    canvas.onpointermove=drag
    canvas.onkeydown=event=>{
      const change={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key]
      if(!change||event.altKey||event.ctrlKey||event.metaKey)return
      event.preventDefault()
      const [dx,dy]=change
      if(checked) {
        setSplit(split+(dx-dy)*(event.shiftKey?10:1))
        return
      }
      choosePoint({x:Math.max(0,Math.min(width-1,point.x+dx)),y:Math.max(0,Math.min(height-1,point.y+dy))})
    }
    pin=el('span','pin')
    divider=el('span','wipe-line')
    wipe=tag(label(el('input','wipe'),t('Compare before and after','Сравнить до и после')),'wipe')
    wipe.type='range'
    wipe.min=0
    wipe.max=100
    wipe.oninput=()=>{split=Number(wipe.value);updateScene()}
    const frame=el('div','frame',canvas,pin,divider)
    sceneNote=el('span')
    const before=el('span','before',t('Original','До'))
    const after=el('span','after',t('Filtered','После'))
    const comparison=el('div','comparison',before,wipe,after)
    const names=[t('Sky','Небо'),t('Sun','Солнце'),t('Lake','Озеро'),t('Pines','Сосны')]
    presetButtons=presets.map((position,i)=>{
      const name=names[i]
      const btn=button('swatch',name,()=>choosePoint(position),dot(painting.palette[i]),name)
      btn.dataset.ink=String(i)
      return btn
    })
    const palette=group(t('Sample colors','Цвета пейзажа'),'palette',...presetButtons)
    sample=tag(el('span','sample'),'sample')
    const caption=el('div','caption',el('span','note',icon('sample'),sceneNote),sample)
    return el('div','scene',frame,comparison,caption,palette)
  }
  function syncInputs(skip=-1) {
    const values=inputs()
    for(const [i,{type,number,slider}] of fields.entries()) {
      slider.value=String(values[i])
      if(i!==skip)number.value=slider.value
      number.removeAttribute('aria-invalid')
      const low=[...rgb], high=[...rgb]
      low[i]=0
      high[i]=255
      const tonal=type==='gray'||type==='cutoff'
      slider.style.setProperty('--start',tonal?'#0a0d0c':color(low))
      slider.style.setProperty('--end',tonal?'#f5f6ee':color(high))
      slider.style.setProperty('--thumb',tonal?color([values[i],values[i],values[i]]):color(rgb))
    }
    feedback.hidden=true
  }

  function updateInputs(from,keepNumber) {
    const values=fields.map(item=>parseInteger(item.number.value))
    const valid=values.every(v=>v!==null)
    resetResponse()
    if(!valid) {
      for(const [i,field] of fields.entries())field.number.setAttribute('aria-invalid',String(values[i]===null))
      feedback.textContent=t('Use whole numbers from 0 to 255. The picture still shows the last valid values.',
        'Введите целые числа от 0 до 255. На картинке пока показаны последние допустимые значения.')
      feedback.hidden=false
    } else {
      if(mode==='pixel')rgb=values
      else [gray,cutoff]=values
      syncInputs(keepNumber?from:-1)
    }
    updateScene()
    showTask()
  }
  function controls() {
    const definitions=mode==='pixel'?
      [['red',t('Red','Красный')],['green',t('Green','Зелёный')],['blue',t('Blue','Синий')]]:
      [['gray',t('Gray','Серый')],['cutoff',t('Cutoff','Порог')]]
    fields=definitions.map(([type,name],i)=>{
      const slider=tag(label(el('input','slider'),name),type)
      slider.type='range'
      slider.min=0
      slider.max=255
      const number=tag(label(el('input','value'),name+t(' value',' числом')),type+'-value')
      number.type='text'
      number.inputMode='numeric'
      number.autocomplete='off'
      number.spellcheck=false
      number.oninput=()=>updateInputs(i,true)
      slider.oninput=()=>{number.value=slider.value;updateInputs(i,false)}
      number.onkeydown=e=>{
        if(e.key==='Enter') {
          e.preventDefault()
          if(feedback.hidden)focus('answer',true)
          return
        }
        const change=e.key==='ArrowUp'?1:e.key==='ArrowDown'?-1:0
        if(change&&!e.ctrlKey&&!e.altKey&&!e.metaKey) {
          e.preventDefault()
          const previous=parseInteger(number.value)??inputs()[i]
          number.value=String(Math.max(0,Math.min(255,previous+change*(e.shiftKey?10:1))))
          updateInputs(i,true)
        }
      }
      return {type,slider,number,row:el('div','field',el('span','field-name',name),slider,number)}
    })
    feedback=tag(el('p','error'),'input-error')
    feedback.setAttribute('role','alert')
    const title=mode==='pixel'?t('Color channels','Каналы цвета'):t('Print settings','Настройки печати')
    const reset=button('reset',t('Reset sample','Сбросить пример'),()=>{
      cutoff=157
      previous=null
      choosePoint(presets[0])
    },icon('reset'),t('Reset','Сбросить'))
    return group(title,'fields',el('div','field-title',el('h2','',title),reset),...fields.map(item=>item.row),feedback)
  }

  function answerError() {
    const input=target('answer'),note=target('answer-error')
    input.setAttribute('aria-invalid','true')
    note.textContent=mode==='pixel'?t('Enter a whole number from 0 to 255.','Введите целое число от 0 до 255.'):
      t('Choose 0 for black or 255 for white.','Выберите 0 для чёрного или 255 для белого.')
    note.hidden=false
  }
  function checkAnswer(reveal) {
    if(!feedback.hidden) {
      fields.find(field=>field.number.getAttribute('aria-invalid')==='true')?.number.focus()
      return
    }
    const value=parseInteger(answer)
    if(!reveal&&(value===null||(mode==='poster'&&value!==0&&value!==255))) {
      answerError()
      target('answer').focus()
      return
    }
    prediction=reveal?null:value
    checked=true
    stepIndex=previous?Math.max(0,compareLesson(mode,previous.inputs,inputs(),language).first):0
    updateScene()
    showTask()
    focus('result',true)
  }

  function predictionCard() {
    const isPixel=mode==='pixel'
    const input=tag(label(el('input','guess'),t('Your prediction','Ваш прогноз')),'answer')
    input.value=answer
    input.type='text'
    input.spellcheck=false
    input.autocomplete='off'
    input.inputMode='numeric'
    input.placeholder=isPixel?'0 – 255':t('0 or 255','0 или 255')
    input.setAttribute('enterkeyhint','done')
    const clearError=()=>{input.removeAttribute('aria-invalid');note.hidden=true}
    input.oninput=()=>{answer=input.value;clearError()}
    input.onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing) {
        e.preventDefault()
        checkAnswer(false)
      }
    }
    const title=el('h2','question',t('Predict the output','Предскажите результат'))
    const text=isPixel?t('Mix three parts red, six parts green and one part blue. Keep only the whole part of the average.',
      'Смешайте три части красного, шесть зелёного и одну синего. Оставьте целую часть среднего.')
      :t('Start with a gray pixel. It turns white at or above the cutoff and black below it.',
        'Пиксель становится белым при яркости от порога и выше, чёрным при яркости ниже порога.')
    let equation
    if(isPixel)equation=el('code','formula','('+rgb[0]+' × 3 + '+rgb[1]+' × 6 + '+rgb[2]+') ÷ 10')
    else {
      const choices=[0,255].map(value=>{
        const name=value?t('White','Белый'):t('Black','Чёрный')
        const choice=button('choice',name+' · '+value,()=>{
          answer=input.value=String(value)
          clearError()
          focus('check')
        },dot([value,value,value]),name,' '+value)
        choice.dataset.value=String(value)
        return choice
      })
      equation=group(t('Pick an answer','Выберите ответ'),'choices',...choices)
    }
    const check=button('check',t('Check','Проверить'),()=>checkAnswer(false),t('Check','Проверить'),icon('right'))
    const reveal=button('reveal',t('Reveal answer','Показать ответ'),()=>checkAnswer(true),icon('eye'),t('Reveal','Ответ'))
    const note=tag(el('p','error'),'answer-error')
    note.setAttribute('role','alert')
    note.hidden=true
    if(!feedback.hidden)input.disabled=check.disabled=reveal.disabled=true
    return el('div','prediction',title,el('p','rule',text),equation,el('div','answer-row',input,check,reveal),note)
  }
  async function saveReport() {
    if(saving||!checked)return
    const originalEpoch=epoch
    const title='ReverseMaxxing-'+mode+'.md'
    const report=lessonReport(mode,inputs(),prediction,language,previous?.inputs)
    saving=true
    target('save').disabled=true
    status.textContent=t('Preparing report…','Готовим отчёт…')
    try {
      const sent=await (ctx.download||downloadText)(title,report,'text/markdown;charset=utf-8')
      if(!dead&&epoch===originalEpoch)status.textContent=sent===false?t('Save cancelled.','Сохранение отменено.'):
        t('Save requested · ','Запрос на сохранение · ')+title
    } catch {
      if(dead||epoch!==originalEpoch)return
      status.textContent=t('Could not save. Copy this Markdown instead.','Сохранить не удалось. Скопируйте текст Markdown.')
      const copy=tag(label(el('textarea','fallback'),t('Report text','Текст отчёта')),'report')
      copy.readOnly=true
      copy.value=report
      status.append(copy)
      copy.focus()
      copy.select()
    } finally {
      saving=false
      const action=target('save')
      if(action)action.disabled=false
    }
  }
  function resultCard(data) {
    const {output,observed}=data
    const correct=prediction===output
    const guess=prediction===null?t('Answer','Ответ'):correct?t('Correct','Верно'):t('You predicted ','Ваш прогноз ')+prediction
    const value=tag(el('strong','value-out',String(output)),'output')
    const score=el('div','score',correct?icon('done'):null,el('span','outcome',guess),
      el('span','arrow','→'),dot([output,output,output]),value)
    const retry=button('retry',t('Try again','Повторить'),()=>{
      resetResponse()
      updateScene()
      showTask()
      focus('answer',true)
    },icon('reset'),t('Try again','Повторить'))
    const save=button('save',t('Save report as Markdown','Сохранить отчёт Markdown'),saveReport,
      icon('save'),t('Save .md','Отчёт .md'))
    save.disabled=saving
    const compare=previous?null:button('compare',t('Compare two inputs','Сравнить два набора данных'),startComparison,
      t('Compare','Сравнить'))
    const fact=tag(el('p','fact',observed?
      t('Matches a recorded C run for these inputs.','Для этих значений результат совпал с записью запуска C.'):
      t('Calculated locally. No C run was recorded for these values.','Рассчитано локально. Записи запуска C для этих значений нет.')),'evidence')
    fact.dataset.observed=String(observed)
    const result=tag(el('div','result',el('div','result-row',score,el('div','result-actions',retry,compare,save)),fact),'result')
    result.tabIndex=-1
    result.setAttribute('role','status')
    return result
  }
  function selectStep(index,focusTarget) {
    stepIndex=index
    showEvidence()
    focus(focusTarget,true)
  }
  function comparePanel() {
    if(!previous)return null
    const pair=checked?compareLesson(mode,previous.inputs,inputs(),language):null
    const prior=pair?.before||lessonTrace(mode,previous.inputs,language)
    const sample=mode==='pixel'?'RGB':t('Gray, cutoff','Яркость, порог')
    const line=el('code','prior',sample+' '+prior.inputs.join(', ')+' → '+prior.output)
    const title=el('strong','',t('First','Сначала'))
    const row=el('div','prior-heading',title,dot([prior.output,prior.output,prior.output]),line)
    const source=el('span','prior-cite',prior.observed?t('Matches a recorded C run.','Совпало с записью запуска C.'):
      t('Calculated locally. No matching C run.','Рассчитано локально. Совпадающего запуска C нет.'))
    const restore=button('compare-back',t('Restore first result','Вернуть первый результат'),()=>endComparison(true),
      icon('reset'),t('Restore first','Вернуть первый'))
    const actions=el('div','prior-actions',restore)
    let note=pair?.why
    if(pair) {
      if(pair.first>=0) {
        const move=t('First change','Первое отличие')+' · '+(pair.first+1)
        actions.prepend(button('first-change',move,()=>selectStep(pair.first,'step-active'),move,icon('right')))
      }
      actions.append(button('keep-current',t('Keep current result','Оставить текущий результат'),()=>endComparison(false),
        t('Keep current','Оставить текущий')))
    } else {
      const fields=mode==='pixel'?[t('Red','Красный'),t('Green','Зелёный'),t('Blue','Синий')]:
        [t('Gray','Яркость'),t('Cutoff','Порог')]
      const changes=inputs().flatMap((v,i)=>v===prior.inputs[i]?[]:[fields[i]+' '+prior.inputs[i]+' → '+v])
      note=changes.length?changes.join(' · ')+t('. Predict again to compare.','. Дайте новый прогноз для сравнения.'):
        t('Change any value, then make a new prediction.','Измените любое значение и сделайте ещё один прогноз.')
      if(!feedback.hidden)note=t('Correct the highlighted inputs to compare.','Исправьте выделенные числа для сравнения.')
    }
    const reason=tag(el('p','prior-reason',note),'compare-note')
    const block=tag(el('div','compare-panel',row,source,reason,actions),'comparison')
    block.dataset.checked=String(checked)
    return block
  }
  function stepper(data) {
    const step=data.steps[stepIndex], end=stepIndex===data.steps.length-1
    const tabs=data.steps.map((item,i)=>{
      const btn=active(button('step',String(i+1)+'. '+item.title,()=>selectStep(i,'step-active'),String(i+1)),i===stepIndex)
      btn.dataset.step=String(i)
      btn.onkeydown=e=>{
        const direction=e.key==='ArrowRight'?1:e.key==='ArrowLeft'?-1:0
        if(direction) {
          e.preventDefault()
          selectStep((i+direction+data.steps.length)%data.steps.length,'step-active')
        }
      }
      return btn
    })
    const count=group(t('Calculation step','Шаг расчёта'),'steps',...tabs)
    const nextText=end?(mode==='pixel'?t('Try two-tone','Два цвета'):t('Try grayscale','Яркость')):t('Next step','Дальше')
    const next=button('next',nextText,()=>{
      if(end)chooseMode(mode==='pixel'?'poster':'pixel')
      else selectStep(stepIndex+1,'next')
    },nextText,icon('right'))
    const block=el('div','step-body',
      tag(el('h3','step-title',step.title),'step-title'),
      tag(el('code','equation',step.equation),'equation'),
      tag(el('p','why',step.why),'why'))
    if(previous) {
      const former=lessonTrace(mode,previous.inputs,language).steps[stepIndex]
      const first=tag(el('code','prior-equation',t('First','Сначала')+' · '+former.equation),'previous-step')
      const line=block.querySelector('[data-lab="equation"]')
      line.before(first)
      line.prepend(t('Now','Сейчас')+' · ')
    }
    block.setAttribute('aria-live','polite')
    block.setAttribute('aria-atomic','true')
    return el('div','stepper',el('div','step-head',count,next),block)
  }

  function sourcePanel(data) {
    const examples=example(mode)
    const modes=[['c',t('Original C','Исходник C')],['pseudo',t('Pseudocode','Псевдокод')],['ir',t('Compiler','Компилятор')]]
    const tabs=modes.map(([id,name])=>{
      const btn=button(id,name,()=>{
        view=id
        showEvidence()
        focus(id,true)
      })
      return active(btn,id===view)
    })
    const source=el('div','source')
    const current=data.steps[stepIndex]
    function row(line,text,step,ref=null) {
      const number=el('span','line-no',String(line))
      const code=syntax(text,view)
      const body=[number,code]
      if(view==='ir')body.push(el('span','debug-ref',ref?.verified?'L'+ref.ref.line:'—'))
      const linked=checked&&step>=0
      let element
      if(linked) {
        const from=view==='ir'?(ref?.verified?t('C line ','Строка C ')+ref.ref.line:
          t('No mapped C line','Привязки к строке C нет')):view==='c'?data.file:t('Outline','Псевдокод')
        const title=data.steps[step].title+' · '+from+' · '+String(line)+' · '+text.trim()
        element=button('line',title,()=>selectStep(step,'line-'+line),...body)
        element.className='pl-source-row'
        element.dataset.index=String(step)
        if(step===stepIndex)element.setAttribute('aria-current','step')
      } else element=el('div','source-row',...body)
      element.dataset.line=String(line)
      if(view==='ir')element.dataset.source=ref?.verified?String(ref.ref.line):'unmapped'
      source.append(element)
    }
    let meta='',detail=''
    if(view==='c') {
      for(const [i,text] of examples.source.trimEnd().split('\n').entries()) {
        if(i<2)continue
        const step=data.steps.findIndex(item=>item.verified&&item.ref.line===i+1)
        row(i+1,text,step)
      }
      meta=checked&&current.verified?data.file+':'+current.ref.line:data.file
      detail=checked?t('Select a line to revisit a step.','Нажмите строку для перехода к шагу.')
        :t('Read the original function before making a guess.','Прочитайте функцию и попробуйте дать ответ.')
    } else if(view==='pseudo') {
      data.steps.forEach((item,i)=>row(i+1,item.pseudo,i))
      meta=t('Generated outline','Сгенерированный план')
      detail=t('A simplified teaching model of the C source.','Упрощённая учебная модель кода на C.')
    } else {
      let index=0
      for(const [stepNo,item] of data.steps.entries())for(const ir of item.ir)row(++index,ir.text,stepNo,ir)
      meta=t('LLVM IR snapshot','Снимок LLVM IR')
      detail=t('L = C source line.','L — строка исходника C.')+
        (mode==='poster'?t(' A dash means the compiler gave no source line.',' Прочерк означает отсутствие привязки к строке.'):'')
    }
    const metaNode=tag(el('span','source-name',meta),'reference')
    const text=el('div','detail',metaNode,el('span','',detail))
    const notes=el('div','source-notes',text)
    if(view==='ir')notes.append(el('code','compiler',data.compiler+' · '+data.target))
    return el('div','reader',group(t('Code view','Представление кода'),'tabs',...tabs),source,notes)
  }

  function showEvidence() {
    const data=trace()
    const workspace=target('workspace')
    workspace.replaceChildren()
    if(checked)workspace.append(stepper(data))
    workspace.append(sourcePanel(data))
  }
  function showTask() {
    status=tag(el('div','status'),'status')
    status.setAttribute('role','status')
    const main=checked?resultCard(trace()):predictionCard()
    inspector.replaceChildren(main,status,tag(el('div','workspace'),'workspace'))
    if(previous) {
      const panel=comparePanel()
      if(checked)status.after(panel)
      else inspector.prepend(panel)
    }
    showEvidence()
  }

  function draw() {
    root.lang=language
    label(root,'Pixel Lab')
    root.dataset.lesson=mode
    const pixel=mode==='pixel'
    const title=el('h1','title',pixel?t('How bright is this pixel?','Насколько ярок пиксель?'):
      t('Will this pixel turn white?','Станет ли пиксель белым?'))
    const intro=el('p','intro',pixel?
      t('Change a color and follow it through a C function.','Измените цвет и проследите за работой функции на C.'):
      t('Set a cutoff to print the scene in black and white.','Выберите порог для чёрно-белой печати.'))
    const programs=group(t('Choose a filter','Выберите фильтр'),'programs',...[
      ['pixel',t('Grayscale','Яркость')],['poster',t('Two-tone','Два цвета')]
    ].map(([id,name],i)=>active(button(id,name,()=>chooseMode(id),el('span','index','0'+(i+1)),name),mode===id)))
    const header=el('div','head',el('div','',title,intro),programs)
    const controlsPanel=el('div','controls',scene(),controls())
    inspector=el('div','inspector')
    const desk=el('div','desk',controlsPanel,inspector)
    root.replaceChildren(topbar(),el('div','content',header,desk))
    syncInputs()
    updateScene()
    showTask()
  }
  draw()
  return {setLanguage,destroy(){dead=true;epoch++;root.remove()}}
}

/* BEGIN PIXEL PREVIEW */
// A small interactive view of the same lesson for the offline homepage.
// It shares the rendered pixels, palettes and arithmetic.
export function mountPixelPreview(host,locale='en') {
  let lang=locale==='ru'?'ru':'en'
  let selected=2
  let split=75
  let resize
  const root=el('section','peek')
  host.classList.add('pl-peek-root')
  host.replaceChildren(root)
  function render() {
    const t=textFor(lang)
    root.lang=lang
    label(root,t('Grayscale filter preview','Пример фильтра яркости'))
    const canvas=tag(el('canvas','art'),'preview-canvas')
    canvas.width=width
    canvas.height=height
    canvas.setAttribute('role','img')
    const divider=el('span','wipe-line')
    const point=el('span','pin')
    const frame=el('div','peek-art',canvas,divider,point)
    const sample=tag(el('output','peek-value'),'preview-output')
    const code=el('div','peek-file',icon('sample'),el('code','','pixel.c'),
      el('span','peek-mode',t('Grayscale','Яркость')))
    const names=[t('Sky','Небо'),t('Sun','Солнце'),t('Lake','Озеро'),t('Pines','Сосны')]
    const palette=group(t('Pick a color','Выберите цвет'),'palette',...presets.map((pos,i)=>{
      const rgb=painting.palette[inkAt(pos)]
      const button=el('button','',dot(rgb),names[i])
      button.type='button'
      button.dataset.preview=String(i)
      button.onclick=()=>{selected=i;update()}
      button.onkeydown=e=>{
        if(!['ArrowLeft','ArrowRight'].includes(e.key))return
        e.preventDefault()
        selected=(i+(e.key==='ArrowRight'?1:3))%4
        update()
        palette.children[selected].focus({preventScroll:true})
      }
      return button
    }))
    const slider=label(el('input','peek-split'),t('Compare the original and grayscale','Сравните оригинал и оттенки серого'))
    slider.type='range'
    slider.min=0
    slider.max=100
    slider.oninput=()=>{split=Number(slider.value);draw()}
    frame.append(slider)
    function draw() {
      // The scene covers this resizable frame. Convert the handle's position
      // in the visible area back to the uncropped picture around the sample.
      const pos=presets[selected]
      const visible=frame.clientHeight?Math.min(1,frame.clientWidth*height/(frame.clientHeight*width)):1
      const origin=(pos.x+.5)*100/width
      const boundary=split===0||split===100?split:origin*(1-visible)+split*visible
      drawScene(canvas,'pixel',pos,painting.palette[inkAt(pos)],boundary)
      divider.style.left=split+'%'
      slider.value=String(split)
      slider.setAttribute('aria-valuetext',t(split+'% color',split+'% в цвете'))
    }
    function update() {
      const values=painting.palette[inkAt(presets[selected])]
      const n=grayValue(...values)
      const pos=presets[selected]
      point.style.left=(pos.x+.5)*100/width+'%'
      point.style.top=(pos.y+.5)*100/height+'%'
      canvas.style.objectPosition=point.style.left+' '+point.style.top
      label(canvas,t('Sunset over a lake, shown in color and grayscale.',
        'Закат над озером в цвете и оттенках серого.'))
      for(let i=0;i<4;i++)active(palette.children[i],i===selected)
      sample.replaceChildren(
        el('span','peek-rgb',dot(values),'RGB '+values.join(' · ')),icon('right'),
        el('span','peek-bright',dot([n,n,n]),t('Gray ','Серый '),el('strong','',String(n))))
      draw()
    }
    root.replaceChildren(code,frame,el('div','peek-inspector',palette,sample))
    resize?.disconnect()
    resize=new ResizeObserver(draw)
    resize.observe(frame)
    update()
  }
  render()
  return {setLanguage(next){if(lang!==next&&['en','ru'].includes(next)){lang=next;render()}},
    destroy(){resize.disconnect();root.remove();host.classList.remove('pl-peek-root')}}
}
/* END PIXEL PREVIEW */
