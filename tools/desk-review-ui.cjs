// SPDX-License-Identifier: MIT
// Used only by "node tools/review-ui.cjs <Resources> <Desk A/B directory> <new output> --desk".
// The application sees the two explicitly chosen files. The evaluator reads
// the visible rows before checking the literals. Neither file is executed.
const assert=require('node:assert/strict')
const {createHash}=require('node:crypto')
const {lstatSync,mkdirSync,readFileSync,writeFileSync}=require('node:fs')
const {basename,join}=require('node:path')

const now=()=>performance.now()
const symbols=['ticket_cost','pages']
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex')
const save=(folder,name,data)=>writeFileSync(join(folder,name),
  typeof data==='string'?data:JSON.stringify(data,null,2)+'\n',{flag:'wx'})

function checkInputs(files){
  assert.deepEqual(files.map(p=>basename(p)),['A','B'])
  for(const path of files){
    const stat=lstatSync(path)
    assert.ok(stat.isFile()&&stat.size>0&&stat.size<1024*1024,'Expected a regular Desk fixture')
  }
  assert.notEqual(hash(files[0]),hash(files[1]),'Expected two different Desk builds')
}

// The selection rule is independent of the expected numeric values and
// rejects multiple matches rather than taking the first branch or division.
function observedLine(symbol,rows){
  assert.ok(symbols.includes(symbol))
  const candidates=rows.filter(({text})=>symbol==='ticket_cost'?
    /\bif\s*\(.*[<>]/.test(text):/\/\s*(?:0x[\da-f]+|\d+)/i.test(text))
  assert.equal(candidates.length,1,symbol+' must have one unambiguous visible expression')
  const {line,text}=candidates[0]
  assert.ok(Number.isSafeInteger(line)&&line>0)
  const literal=symbol==='ticket_cost'?
    text.match(/\b(0x[\da-f]+|\d+)\s*</i)?.[1]??text.match(/>\s*(0x[\da-f]+|\d+)\b/i)?.[1]:
    text.match(/\/\s*(0x[\da-f]+|\d+)\b/i)?.[1]
  assert.ok(literal,'Expected a visible numeric operand')
  return {line,text,literal,value:Number(literal)}
}

async function readerPass(page,files,items){
  const {russian,download}=require('./reader-review-ui.cjs')
  await russian(page)
  const el=name=>page.locator('#evidence-'+name)
  for(const {doc,folder,lines,metrics} of items){
    const started=now()
    await page.setInputFiles('#file',join(folder,'review.json'))
    await page.waitForSelector('#evidence-dialog[open]')
    assert.ok((await el('dialog').innerText()).includes(doc.item))
    assert.equal(await el('decision').inputValue(),'unresolved')
    metrics.readerOpenMs=now()-started
    for(const [i,side] of ['a','b'].entries()){
      const {line,text}=lines[i]
      const excerpt=el('excerpt-'+side)
      assert.ok(await excerpt.locator('pre').isVisible())
      if(lines[i].context){
        assert.equal(await excerpt.locator('pre').textContent(),doc.refs[i].excerpt.split('\n').slice(1).join('\n'))
        assert.equal(await excerpt.locator('pre mark').textContent(),'L'+line+' '+text)
        assert.ok((await excerpt.innerText()).includes(lines[i].context.range))
        lines[i].context.readerMatched=true
      }else assert.equal(await excerpt.locator('pre').textContent(),text)
      assert.ok((await excerpt.locator('summary').textContent()).endsWith('Source · L'+line))
      if(i===0){
        await el('file-a').setInputFiles(files[1])
        await el('status-a').filter({hasText:'соответствует B'}).waitFor()
        await el('checks').filter({hasText:'0 / 2'}).waitFor()
      }
      await el('file-'+side).setInputFiles(files[i])
      await el('status-'+side).filter({hasText:'SHA-256 совпал'}).waitFor()
      await el('checks').filter({hasText:(i+1)+' / 2'}).waitFor()
      lines[i].readerMatched=true
    }
    metrics.readerWithChecksMs=now()-started
    await page.locator('.evidence-pair').evaluate(node=>node.scrollIntoView({block:'center'}))
    await page.screenshot({path:join(folder,'reader.png')})
    const positions=doc.refs.map((r,i)=>'AB'[i]+' · RVA '+r.rva+' · Source · L'+lines[i].line).join('\n')
    const messages=[
      'Автотест Reader. Воспроизведите пример на соседних значениях.',
      'Автотест Reader. Фрагментов недостаточно для вывода о поведении.'
    ]
    const ids=new Set()
    for(const [i,decision] of ['unresolved','disputed'].entries()){
      await el('decision').selectOption(decision)
      await el('text').fill(messages[i])
      await el('cite-a').click()
      await el('cite-b').click()
      const raw=await download(page,'#evidence-download')
      assert.equal(raw,await el('preview').textContent())
      assert.equal(await download(page),raw)
      const feedback=JSON.parse(raw)
      assert.deepEqual(feedback,{format:'rmx-feedback-v1',id:feedback.id,reviewId:doc.id,revision:doc.revision,
        decision,text:messages[i]+'\n'+positions,hashes:doc.refs.map(r=>r.sha256)})
      assert.match(feedback.id,/^[a-f0-9]{32}$/)
      assert.ok(!ids.has(feedback.id))
      ids.add(feedback.id)
      save(folder,'reply-'+i+'.json',raw)
      await el('saved').click()
    }
    await el('close').click()
    metrics.readerWithRepliesMs=now()-started
  }
}

async function handoff({current,browser,files,out,ev,shot,saved,indexed,paint,compare,quit,launch}){
  const started=now()
  const hashes=files.map(hash)
  const items=[]
  const results={kind:'automated UI / self-authored Desk / no program execution',hashes,items:[]}
  const saveBook=async()=>{await ev('save').click();await saved()}
  const title=symbol=>ev('editor').locator('h2').filter({hasText:symbol}).waitFor()
  const side=i=>ev('side-'+i)
  async function active(symbol){
    await ev('tab').filter({hasText:symbol}).click()
    await title(symbol)
    await indexed()
    await saved()
  }
  const payload=async()=>{
    await ev('payload').waitFor()
    return ev('payload').textContent()
  }
  // Cross-check the portable example through the actual UI and the public
  // SDK on its saved comparison. The extension is a data-only manifest.
  async function exported(button,filename){
    const pending=current().waitForEvent('download')
    await button.click()
    const path=join(out,filename)
    await (await pending).saveAs(path)
    await current().locator('dialog.rm-guard button.primary').click()
    return JSON.parse(readFileSync(path,'utf8'))
  }
  const comparison=await exported(current().locator('[data-review=export]'),'comparison.json')
  assert.deepEqual([comparison.before.sha256,comparison.after.sha256],hashes)
  const checkBody=process.env.RMX_DESK_EXPECT_BODY==='1'
  const checkContext=process.env.RMX_DESK_EXPECT_CONTEXT==='1'
  assert.doesNotMatch(JSON.stringify(comparison),/body_sha256/)
  if(checkBody){
    for(const symbol of symbols){
      const row=comparison.groups.functions.rows.find(r=>r.name===symbol)
      assert.equal(row?.status,'changed')
      assert.deepEqual(row.fields,symbol==='ticket_cost'?['body']:['size','body'])
    }
  }
  const example=join(__dirname,'../examples/build-health.json')
  const {parseReport,runReport}=await import('../port/independent/web/release-diff.js')
  const definition=parseReport(readFileSync(example,'utf8'))
  const reports=current().locator('[data-review=extensions]')
  await reports.click()
  await current().locator('[data-review=manifest]').setInputFiles(example)
  const report=current().locator('[data-report=build-health]')
  assert.ok(!await report.locator('input').isChecked())
  await report.locator('input').check()
  const output=await exported(report.getByRole('button',{name:'Сохранить результаты'}),'report.json')
  assert.deepEqual(output,{format:'rmx-report-results-v1',before:hashes[0],after:hashes[1],
    definition,results:runReport(definition,comparison)})
  await reports.click()
  results.sdkMatched=true
  for(const [order,symbol] of symbols.entries()){
    const folder=join(out,symbol)
    mkdirSync(folder)
    const metrics={}
    const opened=now()
    await current().locator('[data-group=functions]').click()
    await current().locator('.rx-filters input').fill(symbol)
    const summary=current().locator('.rx-list summary').filter({hasText:new RegExp('\\b'+symbol+'\\b')})
    await summary.waitFor()
    assert.equal(await summary.count(),1)
    await summary.focus()
    await current().keyboard.press(order?'Shift+r':'r')
    await title(symbol)
    await indexed()
    await paint()
    metrics.openPairMs=now()-opened
    const lines=[]
    for(let i=0;i<2;i++){
      const rows=await side(i).locator('.rx-code>div:has(.rx-cite)').evaluateAll(nodes=>nodes.map(node=>({
        line:Number(node.querySelector('.rx-cite').dataset.line),text:node.querySelector('code').textContent
      })))
      lines.push(observedLine(symbol,rows))
    }
    // Evaluation happens after both rendered views have been read. This is
    // a literal check, not an interpretation or a behavioral equivalence test.
    const expected=symbol==='ticket_cost'?[11,12]:[11,11]
    save(folder,'observed.json',{symbol,hashes,lines,expected})
    assert.deepEqual(lines.map(x=>x.value),expected)
    for(const [i,row] of lines.entries()){
      const button=side(i).locator('.rx-cite[data-line="'+row.line+'"]')
      await button.click()
      assert.equal(await button.getAttribute('aria-pressed'),'true')
    }
    if(checkBody){
      await ev('body-change').waitFor()
      await ev('show-pair').click()
      await paint()
      const positions=await ev('editor').evaluate(el=>[...el.querySelectorAll('.rx-lines')].map(box=>{
        const line=box.querySelector('[data-cited=true]')
        const pane=box.getBoundingClientRect(),row=line.getBoundingClientRect()
        return {visible:row.top>=pane.top-1&&row.bottom<=pane.bottom+1,top:row.top,
          marks:[...line.querySelectorAll('mark')].map(m=>m.textContent)}
      }))
      assert.equal(positions.length,2)
      assert.ok(positions.every(p=>p.visible),'Cited lines must both be visible')
      assert.ok(Math.abs(positions[0].top-positions[1].top)<=2,'Cited lines must align across Desk panes')
      if(symbol==='ticket_cost')
        assert.deepEqual(positions.map(p=>p.marks),lines.map(x=>[x.literal]))
      metrics.citedTopDifferencePx=Math.abs(positions[0].top-positions[1].top)
    }
    const observed=symbol==='ticket_cost'?'В двух условиях видны разные числовые литералы.':
      'В двух записях деления виден один и тот же делитель.'
    await ev('observation').fill('Автотест Studio. '+observed)
    await ev('interpretation').fill('Вопрос остаётся открытым. Нужны результаты на проверочных входах.')
    assert.equal(await ev('decision').inputValue(),'unresolved')
    await ev('pin').click()
    await saveBook()
    metrics.savedWithReferencesMs=now()-opened
    await ev('editor').evaluate(node=>node.scrollIntoView({block:'start'}))
    await shot(symbol+'/studio')
    await ev('preview').click()
    const privatePreview=JSON.parse(await payload())
    assert.ok(privatePreview.refs.every(ref=>!Object.hasOwn(ref,'excerpt')))
    await ev('excerpt-0').check()
    const selected=JSON.parse(await payload())
    assert.ok(selected.refs[0].excerpt&&!Object.hasOwn(selected.refs[1],'excerpt'))
    await ev('excerpt-1').check()
    let raw=await payload()
    let doc=JSON.parse(raw)
    assert.equal(doc.format,'rmx-evidence-v1')
    assert.equal(doc.item,symbol)
    assert.equal(doc.decision,'unresolved')
    assert.deepEqual(doc.refs.map(r=>r.sha256),hashes)
    for(const [i,ref] of doc.refs.entries()){
      assert.equal(ref.state,'indexed')
      assert.ok(ref.engine&&ref.rva)
      assert.equal(ref.excerpt,'Source · L'+lines[i].line+'\n'+lines[i].text)
    }
    if(checkContext&&symbol==='pages'){
      // Only B gets explicit permission. Read the rendered function again
      // to check every exported row including blank lines and indentation.
      const {line}=lines[1]
      const source=await side(1).locator('.rx-code>div>code').allTextContents()
      assert.equal(source[line-1],lines[1].text)
      let first=Math.max(1,line-4),last=Math.min(source.length,line+4)
      while(first<line&&!source[first-1].trim())first++
      while(last>line&&!source[last-1].trim())last--
      const range='L'+first+'–L'+last
      const rows=source.slice(first-1,last).map((text,i)=>'L'+(i+first)+' '+text)
      const excerpt='Source · L'+line+' · '+range+'\n'+rows.join('\n')
      assert.ok(rows.some(row=>/\bif\s*\(.*==\s*0\s*\)/.test(row)),'Expected the visible zero case')
      assert.ok(rows.some(row=>/\breturn\b/.test(row)),'Expected the return expression')
      assert.ok(!await ev('context-0').isChecked()&&!await ev('context-1').isChecked())
      await ev('context-1').check()
      raw=await payload()
      const shared=JSON.parse(raw)
      assert.deepEqual(shared,{...doc,refs:[doc.refs[0],{...doc.refs[1],excerpt}]})
      assert.equal(await ev('context-text-1').textContent(),excerpt)
      assert.equal(await ev('context-text-0').count(),0)
      await ev('context-text-1').evaluate(el=>el.closest('.rx-preview').scrollIntoView({block:'start'}))
      await shot(symbol+'/context')
      lines[1].context={range,bytes:Buffer.byteLength(excerpt),rows:rows.length,zeroCaseVisible:true,returnVisible:true}
      doc=shared
    }
    const pending=current().waitForEvent('download')
    await ev('download').click()
    const downloaded=await pending
    await downloaded.saveAs(join(folder,'review.json'))
    assert.equal(readFileSync(join(folder,'review.json'),'utf8'),raw)
    await current().locator('dialog.rm-guard button.primary').click()
    await saved()
    metrics.exportedMs=now()-opened
    items.push({doc,folder,lines,metrics})
    results.items.push({symbol,lines,metrics})
  }
  assert.equal(await ev('tab').count(),2)
  assert.notEqual(items[0].doc.id,items[1].doc.id)
  await quit()
  const profile=join(out,'Проверка Reader')
  mkdirSync(profile)
  const {withReader}=require('./reader-review-ui.cjs')
  await withReader({sharedBrowser:browser,profile,exercise:page=>readerPass(page,files,items)})
  results.relaunchMs=await launch()
  await compare()
  await indexed()
  assert.equal(await ev('tab').count(),2)
  for(const [order,{doc,folder,lines,metrics}] of items.entries()){
    const begin=now()
    await active(doc.item)
    assert.equal(await ev('observation').inputValue(),doc.observation)
    assert.equal(await ev('interpretation').inputValue(),doc.interpretation)
    const receive=async(path,expected,count)=>{
      await ev('feedback-file').setInputFiles(path)
      await ev('message').filter({hasText:expected}).waitFor()
      await saved()
      assert.equal(await ev('feedback').count(),count)
      assert.equal(await ev('decision').inputValue(),'unresolved')
    }
    await receive(join(items[1-order].folder,'reply-0.json'),'Импорт отклонён',0)
    await receive(join(folder,'reply-0.json'),'Отзыв добавлен',1)
    await receive(join(folder,'reply-0.json'),'Уже импортировано',1)
    await receive(join(folder,'reply-1.json'),'Обе версии сохранены',2)
    for(const i of [0,1]){
      const feedback=JSON.parse(readFileSync(join(folder,'reply-'+i+'.json'),'utf8'))
      assert.equal(await ev('feedback').nth(i).locator('pre').textContent(),feedback.text)
    }
    metrics.importMs=now()-begin
    await ev('feedback').first().evaluate(node=>node.scrollIntoView({block:'center'}))
    await shot(doc.item+'/replies')
    for(const [i,line] of lines.entries()){
      const open=now()
      await ev('citation-'+i).click()
      const selected=side(i).locator('[data-current=true][data-cited=true] code')
      await selected.waitFor()
      assert.equal(await selected.textContent(),line.text)
      await saveBook()
      await side(i).locator('button.rx-open').first().click()
      const highlighted=current().locator('.rms-line.rms-highlight[data-source-line="'+line.line+'"] code')
      await highlighted.waitFor()
      assert.equal(await highlighted.textContent(),line.text)
      await paint()
      line.studioMatched=true
      line.openMs=now()-open
      await shot(doc.item+'/source-'+'AB'[i])
      await compare()
      await title(doc.item)
      await indexed()
      await saved()
      assert.equal(await ev('feedback').count(),2)
    }
  }
  await quit()
  await launch()
  await compare()
  for(const {doc} of items){
    await active(doc.item)
    assert.equal(await ev('feedback').count(),2)
    assert.equal(await ev('decision').inputValue(),'unresolved')
    for(const i of [0,1])assert.equal(await ev('citation-'+i).isEnabled(),true)
  }
  results.elapsedMs=now()-started
  save(out,'handoff.json',results)
  console.log('Desk review passed. Two pairs, four cited lines, local SHA checks, offline Reader replies, duplicate handling, conflict retention and exact Studio highlights after restart.')
  return results
}

module.exports={checkInputs,observedLine,handoff}
