// Run with playwright-core and RMX_BROWSER set to a Chromium-family executable.
// Local file only. Optional RMX_DEMO points to an extracted demo/index.html.
// This check never uses the user's browser profile or account.
const assert=require('node:assert/strict')
const {join}=require('node:path')
const {freshPage}=require('./browser/profile.cjs')
const {chromium}=require(require.resolve('playwright-core',{paths:[join(__dirname,'browser'),__dirname]}))
const {pathToFileURL}=require('node:url')
const {readFileSync}=require('node:fs')

// --timings records verified milestones in a second, all-keyboard path.
// The timer starts at navigation. Browser startup and context creation are
// excluded. Reusing a tab keeps its browser cache but resets the lesson.
async function receiptTiming(browser,src,failures){
  const rows=[]
  for(let i=0;i<3;i++){
    const page=await freshPage(browser,{offline:true,reducedMotion:'reduce',viewport:{width:1280,height:800}})
    try{
      page.setDefaultTimeout(8000)
      page.on('pageerror',e=>failures.push(e.message))
      page.on('request',r=>{if(!/^(file:|data:|blob:)/.test(r.url()))failures.push('Nonlocal request')})
      const key=k=>page.keyboard.press(k)
      const text=selector=>page.locator(selector).first().textContent()
      const reach=async id=>{
        for(let j=0;j<36;j++){
          const current=await page.evaluate(()=>document.getElementById('atlas').shadowRoot.activeElement?.dataset.action)
          if(current===id)return
          await key('Tab')
        }
        throw Error('Unreachable with Tab: '+id)
      }
      for(const reload of [false,true]){
        const start=performance.now()
        const elapsed=()=>Math.round(performance.now()-start)
        if(reload)await page.reload()
        else await page.goto(src+'#en')
        await page.locator('.edges g').first().waitFor()
        assert.equal(await text('.total b'),'857¢')
        const ready=elapsed()
        await reach('qty+')
        await key('ArrowUp')
        assert.equal(await text('.total b'),'1040¢')
        assert.equal(await text('[data-action=term-shipping] b'),'0¢')
        const total=elapsed()
        await key('ArrowRight')
        assert.equal(await text('.inspect h2'),'shipping')
        assert.match(await text('.explain'),/1000/)
        const explanation=elapsed()
        await reach('code')
        await key('Enter')
        assert.equal(await page.locator('[data-action=code]').getAttribute('aria-pressed'),'true')
        assert.match(await text('.snippet'),/return net >= 1000/)
        rows.push({trial:i+1,context:reload?'retained tab reload':'new context',ready,total,explanation,source:elapsed()})
      }
    }finally{await page.close()}
  }
  console.log('Keyboard-only receipt · 1280×800 · Chromium '+browser.version()+' · same browser process · cumulative ms from navigation · Playwright, no reading time')
  console.log(JSON.stringify(rows))
}

async function check(){
  const browser=await chromium.launch({executablePath:process.env.RMX_BROWSER,headless:true,timeout:30000})
  const failures=[]
  try{
    const page=await freshPage(browser,{reducedMotion:'reduce',offline:true})
    page.setDefaultTimeout(4500)
    page.on('pageerror',e=>failures.push(e.message))
    page.on('request',r=>{if(!/^(file:|data:|blob:)/.test(r.url()))failures.push(r.url())})
    const src=pathToFileURL(process.env.RMX_DEMO||join(__dirname,'../docs/demo/index.html')).href
    const action=id=>page.locator('[data-action="'+id+'"]').first()
    const click=id=>action(id).click()
    const active=()=>page.evaluate(()=>document.getElementById('atlas').shadowRoot.activeElement?.dataset.action)
    const text=selector=>page.locator(selector).first().textContent()
    const inspect=async()=>{
      await page.evaluate(()=>document.fonts.ready.then(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))))
      const horizontal=await page.evaluate(()=>{
        const root=document.getElementById('atlas').shadowRoot
        return [...root.querySelectorAll('.map-shell,.top,.heading,.step,.board,.foot,.body,.controls,.equation,.stats,.inspect,.editor')].filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.className)
      })
      assert.deepEqual(horizontal,[])
    }
    for(const [width,height] of [[1440,900],[1024,768],[900,610],[768,1024],[390,844],[320,650]]){
      await page.setViewportSize({width,height})
      // Changing only the fragment now preserves a learner's current selection.
      await page.goto('about:blank')
      await page.goto(src+'#ru')
      await page.waitForSelector('.edges g')
      await inspect()
      assert.equal(await page.locator('.node').count(),6)
      assert.equal(await page.locator('.edges g').count(),5)
      assert.equal(await text('.total b'),'857¢')
      assert.equal(await text('.inspect h2'),'discount')
      await click('qty-')
      assert.equal(await text('.total b'),'729¢')
      assert.equal(await text('[data-action=term-discount] b'),'0¢')
      await click('qty+');await click('qty+')
      await click('term-shipping')
      assert.equal(await text('.total b'),'1040¢')
      assert.match(await text('.explain'),/1000/)
      await click('language')
      assert.match(await text('.explain'),/shipping/i)
      await page.evaluate(()=>window.RMXMap.setLanguage('ru'))
      assert.equal(await text('.inspect h2'),'shipping')
      assert.equal(await text('.total b'),'1040¢')
      await page.evaluate(()=>window.RMXMap.setLanguage('en'))
      await click('code')
      assert.ok((await text('.snippet')).includes('return net >= 1000'))
      await click('plain');await click('next')
      assert.equal(await text('.inspect h2'),'handling')
      await page.keyboard.press('ArrowLeft')
      assert.equal(await text('.inspect h2'),'shipping')
      await click('price-');await click('reset')
      assert.equal(await text('.total b'),'857¢')
      await inspect()
      console.log('Receipt, code, keyboard and layout OK at',width)
    }
    await action('reset').press('Enter')
    assert.equal(await active(),'reset')
    await action('qty-').press('Home')
    assert.equal(await active(),'qty+')
    assert.equal(await text('.spin output'),'1')
    assert.equal(await text('.total b'),'273¢')
    await page.keyboard.press('ArrowUp')
    assert.equal(await text('.spin output'),'2')
    await page.keyboard.press('End')
    assert.equal(await text('.spin output'),'12')
    assert.equal(await active(),'qty-')
    await action('price-').press('Home')
    assert.equal(await active(),'price+')
    assert.equal(await text('.total b'),'381¢')
    await page.keyboard.press('ArrowUp')
    assert.equal(await text('.total b'),'681¢')
    await page.keyboard.press('ArrowDown')
    assert.equal(await text('.total b'),'381¢')
    await action('reset').press('Enter')
    assert.match(await action('total').getAttribute('aria-label'),/857¢/)
    assert.match(await action('term-discount').getAttribute('aria-label'),/100¢/)
    assert.match(await action('qty+').getAttribute('aria-description'),/4.*857¢/)
    await action('next').press('Control+ArrowLeft')
    assert.equal(await text('.inspect h2'),'shipping')
    // At exactly 1,000¢ after discount, the >= in receipt.c makes delivery free.
    await action('qty+').press('End')
    await page.keyboard.press('ArrowDown')
    await action('price-').press('Home')
    for(let j=0;j<3;j++)await page.keyboard.press('ArrowUp')
    assert.equal(await text('[data-action=term-shipping] b'),'0¢')
    assert.equal(await text('.total b'),'1033¢')
    assert.match(await text('.formula'),/1000 ≥ 1000/)
    await action('reset').press('Enter')
    console.log('Receipt bounds, accessible amounts and keyboard focus after redraw OK')
    const imports=Array.from({length:200},(_,i)=>i%5?'function_'+i:'печать🎟')
    imports[0]='start\u202eend'
    const data={format:'rmx-map-v1',entrypoint:'0x1',name:'sample.json',nodes:[
      {address:'0x1',name:'entry',imports,calls:['0x2','0x3','0x4','0x5','0x6','0xFF']},
      {address:'0x2',name:'price',calls:['0x3'],code:'return amount + 35;'},
      {address:'0x3',name:'last',calls:[]},
      {address:'0x4',name:'four',calls:[]},{address:'0x5',name:'five',calls:[]},{address:'0x6',name:'six',calls:[]},
      {address:'0x7',name:'<img src=x onerror=alert(1)>',calls:[]}
    ]}
    const upload=async json=>page.locator('input[type=file]').setInputFiles({name:'test.json',mimeType:'application/json',buffer:Buffer.from(json)})
    await upload('{"format":"bad"}')
    await page.waitForSelector('.notice')
    assert.equal(await text('.total b'),'857¢')
    await upload(JSON.stringify(data))
    await page.waitForSelector('.trace')
    await inspect()
    await action('page-next').press('Enter')
    assert.equal(await active(),'page-prev')
    await click('node-0x6')
    assert.equal(await text('.inspect h2'),'six')
    await click('reset');await click('node-0x2')
    assert.match(await text('.explain'),/adds amount and 35/)
    await action('pin').press('Enter')
    assert.equal(await active(),'pin')
    await click('find');await page.locator('.lookup').fill('last');await page.keyboard.press('Enter')
    assert.equal(await text('.inspect h2'),'last')
    assert.equal(await page.locator('.route button').count(),2)
    await click('find');await click('match-0x7')
    assert.equal(await text('.route'),'No directed path found')
    assert.equal(await page.locator('img').count(),0)
    assert.equal(await text('.inspect h2'),data.nodes[6].name)
    await click('groups')
    assert.equal(await page.locator('.match').count(),2)
    await click('match-0x1')
    assert.equal(await text('.inspect h2'),'entry')
    await page.setViewportSize({width:1360,height:850})
    await inspect()
    page.once('dialog',d=>d.accept())
    const fileEvent=page.waitForEvent('download')
    await click('save')
    const file=await fileEvent
    const result=JSON.parse(readFileSync(await file.path(),'utf8'))
    assert.equal(result.nodes.length,7)
    assert.ok(result.nodes.every(n=>!('code' in n)))
    assert.equal(result.nodes[0].imports.length,imports.length)
    assert.deepEqual(result.nodes[0].imports,imports)
    assert.match(await text('.explain'),/Imports · 200/)
    assert.match(await text('.explain'),/start end/)
    assert.doesNotMatch(await text('.explain'),/\u202e/)
    await click('language')
    assert.match(await text('.explain'),/Импортов · 200/)
    await click('language')
    console.log('Map export preserved all 200 import names in order, with duplicate Unicode names and both preview counts.')
    await click('sample')
    assert.equal(await text('.total b'),'857¢')
    // Only a host opening its own current map may attach a local navigation
    // action. Neither a sample nor a file loaded in the map inherits it.
    assert.equal(await action('reader').count(),0)
    await page.evaluate(graph=>{
      window.jumps=[]
      window.RMXMap.open(graph,{focus:'0x0002',reader:address=>window.jumps.push(address)})
    },data)
    assert.equal(await text('.inspect h2'),'price')
    assert.equal(await action('reader').getAttribute('aria-label'),'Open address')
    await click('reader')
    assert.deepEqual(await page.evaluate(()=>window.jumps),['0x2'])
    await page.evaluate(()=>window.RMXMap.setLanguage('ru'))
    assert.equal(await action('reader').getAttribute('aria-label'),'Перейти к адресу')
    await click('next')
    await click('reader')
    assert.deepEqual(await page.evaluate(()=>window.jumps),['0x2','0x3'])
    await page.evaluate(()=>{window.previous=document.getElementById('atlas').shadowRoot.querySelector('[data-action="reader"]')})
    await upload(JSON.stringify({...data,reader:'open'}))
    await action('reader').waitFor({state:'detached'})
    await page.evaluate(()=>window.previous.click())
    assert.deepEqual(await page.evaluate(()=>window.jumps),['0x2','0x3'])
    await page.evaluate(graph=>window.RMXMap.open(graph,{reader:()=>{throw Error('closed project')}}),data)
    await click('reader')
    await page.waitForSelector('.notice')
    assert.match(await text('.notice'),/Reader/)
    await click('sample')
    assert.equal(await action('reader').count(),0)
    const course={format:'rmx-map-v1',name:'Lessons ☕',entrypoint:'0x1',
      nodes:Array.from({length:74},(_,index)=>({
        name:'total_'+index,address:'0x'+(index+1).toString(16),calls:[]
      }))}
    await upload(JSON.stringify(course))
    await click('find')
    assert.equal(await page.locator('.match').count(),65)
    await page.locator('.more').press('Enter')
    assert.equal(await page.locator('.match').count(),74)
    assert.equal(await active(),await page.locator('.match').nth(65).getAttribute('data-action'))
    await page.keyboard.press('Enter')
    assert.match(await text('.inspect h2'),/^total_\d+$/)
    await click('sample')
    assert.deepEqual(failures,[])
    console.log('Import, bad file recovery, pagination, path, escaping, groups, export and offline check OK')
    console.log('Reader callback, initial selection, locale switch, stale action and imported graph isolation OK')
    if(process.argv.includes('--timings')){
      await page.close()
      await receiptTiming(browser,src,failures)
      assert.deepEqual(failures,[])
    }
  }finally{await browser.close()}
}
check().catch(err=>{console.error(err.stack);process.exitCode=1})
