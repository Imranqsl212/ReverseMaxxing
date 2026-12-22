// Run with the project's offline browser test harness and RMX_BROWSER set.
const {chromium}=require('playwright-core')
const assert=require('node:assert/strict')
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const read=name=>readFileSync(join(__dirname,'../port/independent/web',name),'utf8')

async function run() {
  const browser=await chromium.launch({headless:true,executablePath:process.env.RMX_BROWSER,timeout:20000})
  let startup
  try {
    const page=await Promise.race([
      browser.newPage({offline:true,viewport:{width:1180,height:654}}),
      new Promise((_,reject)=>{startup=setTimeout(()=>reject(Error('Browser page startup timed out')),20000)})
    ])
    clearTimeout(startup)
    page.setDefaultTimeout(4000)
    const errors=[]
    page.on('request',r=>{ if (!r.url().startsWith('data:')) errors.push('Unexpected request') })
    page.on('pageerror',e=>errors.push(e.message))
    await page.setContent('<html lang="ru"><body style="margin:0;font-family:system-ui"><main style="height:100vh"></main></body></html>')
    await page.addStyleTag({content:read('app.css').replace(/^@font-face.*$/gm,'')+read('arithmetic.css')})
    const url='data:text/javascript;base64,'+Buffer.from(read('arithmetic.js')).toString('base64')
    await page.evaluate(async url=>{
      const {mountArithmetic}=await import(url)
      window.saved=[]
      window.mount=(mode,initial,extra={})=>{
        window.view?.destroy()
        window.view=mountArithmetic(document.querySelector('main'),{
          mode,initial,edit:(name,source)=>saved.push(['edit',name,source]),
          download:(name,source)=>saved.push(['download',name,source]),
          ...extra,
        })
      }
      mount('translate')
    },url)
    const action=name=>page.locator('[data-action="'+name+'"]')
    const source=page.getByLabel('Код на ассемблере')
    const x=page.getByLabel('Аргумент x')
    const target=page.getByLabel('Целевой результат')
    const result=page.locator('.ar-result')
    const screenshot=async name=>{
      if (process.env.RMX_ARITHMETIC_CAPTURE) {
        await page.screenshot({path:join(process.env.RMX_ARITHMETIC_CAPTURE,name+'.png')})
      }
    }
    async function checkWidth(width,height){
      await page.setViewportSize({width,height})
      const size=await page.locator('.ar-root').evaluate(el=>({
        width:el.scrollWidth, height:el.scrollHeight, clientWidth:el.clientWidth, clientHeight:el.clientHeight,
      }))
      assert.ok(size.width<=size.clientWidth+1,JSON.stringify(size))
      if (width>=840) assert.ok(size.height<=size.clientHeight+1,JSON.stringify(size))
    }
    await checkWidth(1180,654)
    assert.equal(await result.textContent(),'100')
    await screenshot('translate')
    await page.locator('.ar-code [data-line="4"]').click()
    assert.equal(await page.locator('.ar-line-number.ar-active').textContent(),'4')
    await action('edit').click()
    await action('download').click()
    const saved=await page.evaluate(()=>window.saved)
    assert.deepEqual(saved.map(item=>item.slice(0,2)),[['edit','lesson.c'],['download','lesson.c']])
    assert.equal(saved[0][2],saved[1][2])
    assert.match(saved[0][2],/w0 = w8 \+ 35;/)

    await action('emulate').click()
    for(let i=0;i<4;i++) await action('step').click()
    assert.equal(await page.locator('.ar-changed td').first().textContent(),'100')
    assert.match(await page.locator('.ar-statement').textContent(),/w0 = w8 \+ 35;/)
    await screenshot('steps')
    await checkWidth(900,508)
    await action('previous').click()
    assert.equal(await page.locator('.ar-changed th').textContent(),'W8')
    await action('finish').click()
    assert.equal(await action('step').isDisabled(),true)
    const ordinaryColor=await page.locator('.ar-registers tbody td').first().evaluate(el=>getComputedStyle(el).color)
    assert.notEqual(ordinaryColor,'rgb(0, 0, 0)')
    await action('reset').click()
    assert.equal(await page.locator('.ar-registers tbody tr').count(),1)
    await x.fill('0')
    assert.equal(await result.textContent(),'35')
    await action('solve').click()
    assert.equal(await x.inputValue(),'65')
    assert.equal(await page.locator('.ar-solved').textContent(),'x = 65')
    await screenshot('compact')

    await page.getByLabel('Архитектура').selectOption('x86_64')
    await source.fill('imul eax,edi,3\nadd eax,7\nret')
    await target.fill('21')
    await target.press('Enter')
    assert.match(await page.locator('.ar-input-error').textContent(),/целочисленного/)
    await target.fill('22')
    await action('solve').click()
    assert.equal(await x.inputValue(),'5')
    assert.equal(await result.textContent(),'22')
    await source.fill('mov eax,edi\nunknown eax\nret')
    assert.match(await page.locator('.ar-hint').textContent(),/Строка 2/)
    assert.equal(await result.textContent(),'—')
    assert.equal(await action('solve').isDisabled(),true)
    await action('translate').click()
    assert.equal(await action('download').count(),0)
    await action('help').click()
    assert.equal(await page.getByRole('dialog').isVisible(),true)
    await page.keyboard.press('Escape')
    await checkWidth(376,720)
    await page.evaluate(()=>window.mount('emulate',{architecture:'ARM64',source:'add w0,w0,#0x23\nret'}))
    assert.equal(await result.textContent(),'100')
    await action('step').click()
    await checkWidth(375,655)
    await checkWidth(1120,654)
    await page.evaluate(()=>window.mount('translate',null,{projectId:'portable'}))
    const open=async (name,text)=>{
      const picker=page.locator('.ar-root input[type=file]')
      await picker.setInputFiles({name,mimeType:'text/plain',buffer:Buffer.from(text)})
    }
    const listing='.text\n.globl ticketPrice\nticketPrice:\n    leal 7(%rdi,%rdi,2), %eax\n    retq'
    await action('files').click()
    await open('ticket.s',listing)
    await page.locator('.ar-files').waitFor({state:'hidden'})
    assert.equal(await source.inputValue(),listing)
    assert.equal(await page.getByLabel('Архитектура').inputValue(),'x86_64')
    assert.equal(await result.textContent(),'202')
    await action('download').click()
    assert.equal(await page.evaluate(()=>window.saved.at(-1)[1]),'ticketPrice.c')
    await action('emulate').click()
    await x.fill('5')
    await action('step').click()
    await action('files').click()
    await page.getByLabel('Имя листинга').fill('school.s')
    await action('save-source').click()
    await action('save-json').click()
    const [plain,portable]=await page.evaluate(()=>window.saved.slice(-2))
    assert.deepEqual(plain,['download','school.s',listing])
    assert.equal(portable[1],'school.rmx-asm.json')
    const doc=JSON.parse(portable[2])
    assert.equal(doc.mode,'emulate')
    assert.equal(doc.step,1)
    assert.equal(doc.input,'5')
    assert.equal(doc.name,'school.s')
    await screenshot('files')
    await action('files-close').click()
    await source.fill('mov eax,edi\nret')
    await action('files').click()
    await open('invalid.json','{}')
    await page.locator('.ar-notice').filter({hasText:'Ожидается проект'}).waitFor()
    assert.equal(await source.inputValue(),'mov eax,edi\nret')
    await open('lesson.rmx-asm.json',portable[2])
    await page.locator('.ar-files').waitFor({state:'hidden'})
    assert.equal(await source.inputValue(),listing)
    assert.equal(await result.textContent(),'22')
    assert.equal(await page.getByLabel('Номер шага').inputValue(),'1')
    await action('files').click()
    await action('restore').click()
    assert.equal(await source.inputValue(),'mov eax,edi\nret')
    await page.keyboard.press('Control+Shift+s')
    assert.equal(await page.evaluate(()=>window.saved.at(-1)[2]),'mov eax,edi\nret')
    const windowsListing='\ufeffprice:\r\n  mov eax,ecx\r\n  add eax,35\r\n  ret\r\n'
    await action('files').click()
    await open('price.asm',windowsListing)
    await page.locator('.ar-files').waitFor({state:'hidden'})
    assert.equal(await source.inputValue(),windowsListing.slice(1).replaceAll('\r\n','\n'))
    await page.keyboard.press('Control+Shift+s')
    assert.equal(await page.evaluate(()=>window.saved.at(-1)[2]),windowsListing)
    await source.fill((await source.inputValue()).replace('35','37'))
    await page.keyboard.press('Control+Shift+s')
    assert.equal(await page.evaluate(()=>window.saved.at(-1)[2]),windowsListing.replace('35','37'))
    await source.fill('add w0,w0,#17\nret')
    await page.getByLabel('Архитектура').selectOption('arm64')
    assert.equal(await source.inputValue(),'add w0,w0,#17\nret')
    assert.equal(await result.textContent(),'22')

    // Fake only the project document endpoint. No external requests or files.
    await page.evaluate(lesson=>{
      window.remote={revision:3,assembly:lesson}
      window.historyLog=[]
      window.fakeProject=async(path,options)=>{
        historyLog.push([path,options.method])
        if (options.method==='GET') return structuredClone(remote)
        const update=JSON.parse(options.body)
        if (update.revision!==remote.revision) throw Object.assign(new Error('Version'),{status:409})
        const reply=window.remote={...update,revision:update.revision+1}
        if (window.delaySave) return new Promise(resolve=>{window.finishSave=()=>resolve(reply)})
        return reply
      }
      window.mount('translate',null,{projectId:'lesson A',api:fakeProject})
    },doc)
    assert.equal(await source.inputValue(),listing)
    assert.equal(await x.inputValue(),'5')
    assert.equal(await page.getByLabel('Номер шага').inputValue(),'1')
    await source.fill('mov eax,edi\nadd eax,2\nret')
    await action('quick-save').click()
    assert.deepEqual(await page.evaluate(()=>window.historyLog.slice(-2)),[
      ['/projects/lesson%20A/assembly','GET'],['/projects/lesson%20A/assembly','PUT']])
    assert.equal(await page.evaluate(()=>window.remote.revision),4)
    await page.evaluate(()=>{window.delaySave=true})
    await x.fill('6')
    await action('quick-save').click()
    await x.fill('7')
    await page.evaluate(()=>{window.finishSave();window.delaySave=false})
    assert.equal(await x.inputValue(),'7')
    assert.equal(await page.evaluate(()=>window.remote.assembly.input),'6')
    assert.equal(await page.locator('.ar-version').textContent(),'Есть изменения')
    await page.evaluate(()=>{ window.remote.revision++ })
    await action('quick-save').click()
    assert.equal(await page.locator('.ar-version').textContent(),'Конфликт версий')
    assert.equal(await action('quick-save').isDisabled(),true)
    assert.equal(await x.inputValue(),'7')
    await page.evaluate(()=>window.mount('emulate',null,{projectId:'lesson A',api:fakeProject}))
    assert.equal(await x.inputValue(),'7')
    assert.equal(await action('quick-save').isDisabled(),true)
    await action('files').click()
    await action('project-load').click()
    assert.equal(await x.inputValue(),'6')
    await action('files').click()
    await action('restore').click()
    assert.equal(await x.inputValue(),'7')
    assert.equal(await action('quick-save').isDisabled(),false)

    await page.evaluate(()=>window.mount('translate',null,{projectId:'slow',api:()=>new Promise(resolve=>{
      window.finishRead=()=>resolve(remote)
    })}))
    await source.fill('add w0,w0,#11\nret')
    await page.evaluate(()=>window.finishRead())
    assert.equal(await source.inputValue(),'add w0,w0,#11\nret')
    assert.equal(await action('quick-save').isDisabled(),true)
    await checkWidth(840,508)
    await checkWidth(395,650)
    await page.evaluate(()=>window.mount('emulate',null,{projectId:'comparison'}))
    await checkWidth(1100,650)
    const example=page.getByLabel('Учебный пример')
    await example.selectOption('compare')
    assert.equal(await action('emulate').isDisabled(),true)
    assert.equal(await page.locator('.ar-preview').isVisible(),false)
    assert.equal(await page.locator('.ar-text-badge').textContent(),'Только C')
    assert.match(await page.locator('.ar-code').textContent(),/if \(\(int32_t\)w0 < \(int32_t\)w1\)/)
    await page.locator('.ar-code [data-line="3"]').click()
    assert.equal(await page.locator('.ar-line-number.ar-active').textContent(),'3')
    await action('download').click()
    assert.equal(await page.evaluate(()=>window.saved.at(-1)[1]),'higherPrice.c')
    await page.getByLabel('Архитектура').selectOption('x86_64')
    assert.match(await page.locator('.ar-code').textContent(),/if \(\(int32_t\)eax < \(int32_t\)esi\)/)
    await source.fill('=> 0x4010 <price+2>: 89 f8 mov eax,edi\n4012: 01 f0 add eax,esi\n4014: c3 ret')
    await page.locator('.ar-code [data-line="2"]').click()
    assert.match(await page.locator('.ar-hint').textContent(),/0x4012/)
    await source.fill('movzbl %dil,%eax\naddl %esi,%eax')
    assert.match(await page.locator('.ar-tip').textContent(),/DIL, ESI.*EAX.*Без ret/)
    await checkWidth(375,655)
    await example.selectOption('0')
    assert.equal(await action('emulate').isDisabled(),false)
    assert.equal(await result.textContent(),'100')
    await page.evaluate(()=>window.mount('translate',null,{projectId:'classic',api:async (path,options)=>{
      if (options.method==='GET') return {revision:0,assembly:null}
      window.assemblyPost=[path,options.method,JSON.parse(options.body)]
      const result={
        code:'#include <stdint.h>\n\nuint32_t compute(uint32_t w0, uint32_t w1) {\n    const uint32_t sum = w0 + w1;\n    return sum;\n}\n',
        listing:[{line:1}],returned:true,
      }
      if (window.delayClassic) return new Promise(resolve=>{window.finishClassic=()=>resolve(result)})
      return result
    }}))
    await example.selectOption('sum')
    assert.equal(await page.evaluate(()=>window.assemblyPost),undefined)
    await action('c15').click()
    assert.deepEqual(await page.evaluate(()=>window.assemblyPost),[
      '/assembly','POST',{source:'add w0, w0, w1\nret',architecture:'arm64'}])
    assert.match(await page.locator('.ar-code [data-line="1"]').textContent(),/const uint32_t sum/)
    await page.locator('.ar-code [data-line="2"]').click()
    assert.equal(await page.locator('.ar-line-number.ar-active').textContent(),'2')
    await action('download').click()
    assert.equal(await page.evaluate(()=>window.saved.at(-1)[1]),'compute.c')
    await action('c15').click()
    assert.doesNotMatch(await page.locator('.ar-code').textContent(),/compute\(/)
    await page.evaluate(()=>{window.delayClassic=true})
    await action('c15').click()
    await source.fill('add w0,w0,#10\nret')
    await page.evaluate(()=>window.finishClassic())
    assert.equal(await result.textContent(),'75')
    assert.doesNotMatch(await page.locator('.ar-code').textContent(),/compute\(/)
    await source.fill('\n'.repeat(249)+'add w0,w0,w1\nret;'+'.'.repeat(9000))
    assert.equal(await page.locator('.ar-line-number').count(),251)
    assert.match(await page.locator('.ar-code [data-line="250"]').textContent(),/w0 = w0 \+ w1/)
    await checkWidth(375,655)
    await checkWidth(925,554)
    await page.evaluate(()=>window.mount('translate',null,{projectId:'standalone',api:async(path,options)=>{
      if(options.method==='GET')return {revision:0,assembly:null}
      window.directPosts??=[]
      const payload=JSON.parse(options.body)
      window.directPosts.push([path,options.method,payload])
      if(payload.source.includes('unknown'))throw new Error('Line 2: Unsupported instruction')
      if(payload.architecture==='att')return {
        code:'#include <stdint.h>\n\nuint32_t compute(uint32_t edi, uint32_t esi) {\n    const uint32_t value = edi;\n    const uint32_t sum = value + esi;\n    return sum;\n}\n',
        listing:[{line:1,name:'value',register:'eax'},{line:2,name:'sum',register:'eax'}],
        architecture:'att',width:32,returned:true,parameters:[{name:'edi'},{name:'esi'}],output:{id:'line:2'},
        calculation:payload.calculation?{status:'evaluated',solutions:[{value:'0x2a'}]}:
          payload.preview==='example'?{status:'evaluated',solutions:[{value:'0x82'}]}:undefined,
      }
      return {
        code:'#include <stdint.h>\n\nuint32_t compute(void) {\n    const uint32_t value = 0x23U;\n    return value;\n}\n',
        listing:[{line:2,name:'value',register:'eax'}],returned:true,architecture:'intel',width:32,
        parameters:[],output:{id:'line:2'},calculation:{status:'evaluated',solutions:[{value:'0x23'}]},
      }
    }}))
    const direct='price:\nmov eax,000000000000000000000035\n\nret ; price\n.size price, .-price'
    await source.fill(direct)
    assert.equal(await action('download').count(),0)
    await action('classic').click()
    assert.equal(await source.inputValue(),direct)
    assert.equal(await page.locator('.ar-preview').isVisible(),false)
    assert.equal(await page.evaluate(()=>window.directPosts),undefined)
    await action('classic-run').click()
    assert.deepEqual(await page.evaluate(()=>window.directPosts),[
      ['/assembly','POST',{source:direct,architecture:'auto',preview:'constant'}]])
    const numeric=page.locator('.ar-classic-result')
    assert.equal(await numeric.getAttribute('data-value'),'35')
    assert.match(await page.locator('.ar-classic-code').textContent(),/compute\(void\)/)
    await page.locator('.ar-classic-code [data-line="4"]').click()
    assert.equal(await page.locator('.ar-line-number.ar-active').textContent(),'4')
    await action('download').click()
    assert.equal(await page.evaluate(()=>window.saved.at(-1)[1]),'compute.c')
    await source.fill('mov eax,1\nunknown\nret')
    assert.equal(await page.locator('.ar-classic-code').count(),0)
    assert.equal(await action('download').count(),0)
    await action('classic-run').click()
    assert.match(await page.locator('.ar-hint').textContent(),/Строка 2/)
    const att='movl %edi,%eax\naddl %esi,%eax\nretq'
    await source.fill(att)
    await page.getByLabel('Синтаксис C 1.5').selectOption('att')
    assert.equal(await source.inputValue(),att)
    await source.press('Control+Enter')
    assert.match(await page.locator('.ar-classic-code').textContent(),/sum = value \+ esi/)
    assert.deepEqual(await page.evaluate(()=>window.directPosts.at(-1)[2]),{source:att,architecture:'att',preview:'constant'})
    assert.equal(await numeric.getAttribute('data-value'),null)
    const firstInput=page.locator('[data-input="input:edi"]')
    const secondInput=page.locator('[data-input="input:esi"]')
    assert.equal(await firstInput.inputValue(),'')
    await firstInput.fill('30')
    await secondInput.fill('12')
    await action('classic-calculate').click()
    assert.deepEqual(await page.evaluate(()=>window.directPosts.at(-1)[2]),{source:att,architecture:'att',
      calculation:{value_id:'line:2',inputs:{'input:edi':'30','input:esi':'12'}}})
    assert.equal(await numeric.getAttribute('data-value'),'42')
    for (const width of [375,765,840,925,1100]) await checkWidth(width,654)
    await firstInput.fill('2+2')
    await action('classic-calculate').click()
    assert.equal(await numeric.getAttribute('data-value'),null)
    assert.match(await numeric.textContent(),/целое число/)
    await example.selectOption('sum')
    await action('classic-run').click()
    assert.equal(await firstInput.inputValue(),'65')
    assert.equal(await numeric.getAttribute('data-value'),'130')
    await source.fill(att)
    assert.equal(await numeric.count(),0)
    await action('translate').click()
    assert.equal(await source.inputValue(),att)
    await example.selectOption('0')
    assert.equal(await result.textContent(),'100')
    await action('classic').click()
    assert.match(await source.inputValue(),/movl %edi/)
    await action('translate').click()
    assert.equal(await result.textContent(),'100')
    await page.evaluate(()=>window.mount('translate',null,{projectId:'numeric',api:async(path,options)=>{
      if (options.method==='GET') return {revision:0,assembly:null}
      const payload=JSON.parse(options.body)
      window.numberPost=payload
      if (payload.calculation?.inputs['input:w0']==='41') {
        await new Promise(resolve=>{window.releaseNumber=resolve})
      }
      return {
        architecture:'arm64',width:32,returned:true,
        code:'uint32_t compute(uint32_t w0, uint32_t w1) {\n    const uint32_t sum = w0 + w1;\n    return sum;\n}\n',
        output:{id:'line:1'},parameters:[{name:'w0'},{name:'w1'}],
        listing:[{line:1,name:'sum',register:'w0'}],
        operations:[{output:{id:'line:1'},inputs:[{id:'input:w0'},{id:'input:w1'}]}],
        calculation:{status:'evaluated',solutions:[{value:payload.calculation?'0x2a':'0x82'}]},
      }
    }}))
    await action('classic').click()
    await example.selectOption('sum')
    await action('classic-run').click()
    assert.equal(await numeric.getAttribute('data-value'),'130')
    const left=page.locator('.ar-classic-number[data-input="input:w0"]')
    await left.fill('30')
    await page.locator('.ar-classic-number[data-input="input:w1"]').fill('12')
    await action('classic-calculate').click()
    assert.deepEqual(await page.evaluate(()=>window.numberPost),{
      source:'add w0, w0, w1\nret',architecture:'auto',
      calculation:{value_id:'line:1',inputs:{'input:w0':'30','input:w1':'12'}},
    })
    assert.equal(await numeric.getAttribute('data-value'),'42')
    await checkWidth(900,508)
    await left.fill('41')
    await left.press('Enter')
    await left.fill('42')
    await page.evaluate(()=>window.releaseNumber())
    assert.equal(await numeric.getAttribute('data-value'),null)
    assert.equal(await action('classic-calculate').isEnabled(),true)
    await page.evaluate(()=>window.view.destroy())
    assert.equal(await page.locator('main>*').count(),0)
    assert.deepEqual(errors,[])
    console.log('Arithmetic UI OK. 1.5 C, direct numbers, stale responses, line links, long listings, steps, file and project restore, conflicts and resizing.')
  } finally {
    clearTimeout(startup)
    await browser.close()
  }
}
run().catch(e=>{ console.error(e.message); process.exitCode=1 })
