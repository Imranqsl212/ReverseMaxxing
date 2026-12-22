// SPDX-License-Identifier: MIT
// Cross-screen checks against the actual staged React client and SQLite API.
// Set RMX_PYTHON to Python 3.12 with tests/requirements.txt and RMX_BROWSER
// to a local Chromium executable. No network, existing app or user profile.
'use strict'
const assert = require('node:assert/strict')
const {spawn} = require('node:child_process')
const {createHash} = require('node:crypto')
const {join, resolve, sep} = require('node:path')
const {readFile} = require('node:fs/promises')
const {createInterface} = require('node:readline')
const {chromium} = require(require.resolve('playwright-core', {paths:[join(__dirname,'browser'),__dirname]}))

function timeout(promise, label, ms=10000) {
  let timer
  return Promise.race([promise, new Promise((_,fail)=>{
    timer=setTimeout(()=>fail(Error('Timeout: '+label)),ms)
  })]).finally(()=>clearTimeout(timer))
}

function service() {
  const child=spawn(process.env.RMX_PYTHON || 'python3',
    ['-B',join(__dirname,'../tests/test_acceptance.py'),'--offline-browser'],
    {stdio:['pipe','pipe','inherit']})
  const readers=new Map()
  let serial=0
  const watch=id=>new Promise((ok,fail)=>readers.set(id,{ok,fail}))
  const ready=watch(0)
  createInterface({input:child.stdout}).on('line',line=>{
    const reply=JSON.parse(line)
    const key=reply.id ?? 0
    readers.get(key)?.ok(reply)
    readers.delete(key)
  })
  const end=new Promise(done=>child.once('close',code=>{
    for (const reader of readers.values()) reader.fail(Error('Python terminated: '+code))
    done(code)
  }))
  child.on('error',error=>{for (const reader of readers.values()) reader.fail(error)})
  return {
    ready,
    send(data) {
      const id=++serial
      const result=watch(id)
      child.stdin.write(JSON.stringify({id,...data})+'\n')
      return timeout(result,data.path)
    },
    async close() {
      child.stdin.end()
      assert.equal(await timeout(end,'temporary service cleanup'),0)
    }
  }
}

const origin='http://offline.invalid'
const alpha='Касса ☕', beta='Журнал'
const headers={'authorization':'Bearer local-test-fixture', 'x-rmx-client':'studio'}
async function test(page,api,{root,preferences}) {
  const errors=[], requests=[]
  let block
  // Hold a response after SQLite commits but before the browser receives it.
  function hold(method,path) {
    let release, signal
    const sent=new Promise(resolve=>signal=resolve)
    const wait=new Promise(resolve=>release=resolve)
    block={method,path,signal,wait}
    return {sent:()=>timeout(sent,path),release}
  }
  const get=async path=>{
    const response=await api.send({path:'/api/projects'+path,method:'GET',headers})
    assert.equal(response.status,200)
    return JSON.parse(response.body)
  }
  const initial=await get('/alpha/portable')
  const unchanged=await get('/beta/portable')
  page.setDefaultTimeout(6000)
  page.on('pageerror',error=>errors.push(error.message))
  // Use the packaged bridge, including its startup preferences and menu callback.
  function nativeHost() {
    window.copies=[]
    window.writes=[]
    // Exercise the Copy command without ever touching the system clipboard.
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.copied=text}}})
    window.webkit={messageHandlers:{rmx:{
      async postMessage(data) {
        if (data.op==='setting') {
          if(window.failSetting)throw Error('Test write failure')
          window.writes.push(data)
          return true
        }
        if (data.op==='save') {
          window.copies.push({name:data.name,body:JSON.parse(data.content)})
          return data.name
        }
        throw Error('Unexpected native request: '+data.op)
      }
    }}}
  }
  const bridge=(await readFile(join(__dirname,'../port/bridge.js'),'utf8'))
    .replace('__ORIGIN__',JSON.stringify(origin))
    .replace('__TOKEN__',JSON.stringify('local-test-fixture'))
    .replace('__SETTINGS__',JSON.stringify(preferences))
  await page.context().addInitScript({content:'('+nativeHost+')();\n'+bridge})
  await page.context().route('**/*',async route=>{
    try {
      const req=route.request(), url=new URL(req.url())
      assert.equal(url.origin,origin)
      const path=url.pathname+url.search
      if (url.pathname.startsWith('/api/')) {
        const method=req.method()
        const fields=req.headers()
        const query={method,path,headers:{
          authorization:fields.authorization,
          'x-rmx-client':fields['x-rmx-client'],
          'content-type':fields['content-type']
        },body:req.postDataBuffer()?.toString('base64')}
        assert.equal(query.headers['x-rmx-client'],'studio')
        const response=await api.send(query)
        requests.push({method,path,status:response.status})
        if (block && block.path===path && block.method===method) {
          const task=block
          block=null
          task.signal()
          await timeout(task.wait,'release '+path)
        }
        await route.fulfill({status:response.status,contentType:'application/json',body:response.body})
      } else {
        const name=resolve(root,url.pathname==='/'?'index.html':url.pathname.slice(1))
        assert.ok(name.startsWith(root+sep))
        const types={html:'text/html',css:'text/css',js:'text/javascript',svg:'image/svg+xml',woff2:'font/woff2'}
        const type=types[name.split('.').pop()]
        if (url.pathname==='/favicon.ico') return await route.fulfill({status:204})
        assert.ok(type,name)
        await route.fulfill({contentType:type,body:await readFile(name)})
      }
    } catch (error) {
      errors.push(error.message)
      await route.abort().catch(()=>{})
    }
  })
  const click=name=>page.getByRole('button',{name,exact:true}).click()
  const nav=name=>page.locator('.rm-nav').getByRole('button',{name,exact:true}).click()
  const library=()=>nav('Library')
  const folder=name=>page.locator('.rm-folder').filter({hasText:name}).click()
  const selected=async (project,file)=>{
    await page.waitForFunction(([name,filename])=>
      document.querySelector('.project-switch')?.textContent===name &&
      document.querySelector('.rm-folder[aria-pressed=true] strong')?.textContent===name &&
      document.querySelector('.rm-records .rm-record strong')?.textContent===filename,[project,file])
  }
  const pipeline=async input=>{
    await page.locator('.rm-tools summary').click()
    await nav('Data pipeline')
    await page.waitForFunction(value=>
      document.querySelector('.rfp-input')?.value===value &&
      !document.querySelector('.rfp-top .rfp-primary')?.disabled,input)
  }
  const collect=async action=>{
    const old=await page.evaluate(()=>copies.length)
    await action()
    await page.waitForFunction(n=>copies.length===n+1,old)
    return page.evaluate(()=>copies.at(-1))
  }
  const upload=doc=>page.getByLabel('Open portable project file')
    .setInputFiles({name:'перенос.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(doc))})
  const stay=async expected=>{
    const guard=page.locator('[data-close-guard=open]')
    const before=await page.evaluateHandle(()=>({field:document.activeElement,blocked:window.rmClose()}))
    assert.equal(await before.evaluate(value=>value.blocked),true)
    assert.match(await guard.locator('ul').innerText(),expected)
    // A second native close request must not replace or dismiss this dialog.
    assert.equal(await page.evaluate(()=>window.rmClose()),true)
    assert.equal(await guard.count(),1)
    const stay=guard.locator('[data-close-action=stay]')
    assert.ok(await stay.evaluate(element=>element===document.activeElement))
    await stay.click()
    await guard.waitFor({state:'detached'})
    assert.deepEqual(await before.evaluate(({field})=>document.activeElement===field?[]:
      [field.className,document.activeElement.className]),[])
    await before.dispose()
  }

  try {
    await page.goto(origin+'/')
    await page.locator('.rm-recent .rm-row').first().waitFor()
    assert.equal(await page.evaluate(()=>window.rmClose()),false,'a fresh session has no unsaved edits')
    assert.equal(await page.locator('.app-shell').evaluate(el=>el.style.getPropertyValue('--code-size')),'17px')
    assert.equal(await page.evaluate(()=>localStorage.getItem('rmx-workspace-v1')),preferences['rmx-workspace-v1'])
    await page.evaluate(()=>{
      window.failSetting=true
      localStorage.setItem('rmx-display-v1',localStorage.getItem('rmx-display-v1'))
    })
    const retry=page.locator('footer [data-preferences=retry]')
    await retry.waitFor()
    await stay(/Внешний вид · не удалось сохранить/)
    await page.evaluate(()=>{window.failSetting=false})
    await retry.click()
    await retry.waitFor({state:'detached'})
    assert.equal(await page.evaluate(()=>window.rmClose()),false)
    await page.keyboard.press('Control+k')
    const commands=page.locator('input[role=combobox]')
    await commands.waitFor()
    assert.ok(await commands.evaluate(input=>input===document.activeElement))
    await commands.press('ArrowDown')
    assert.equal(await commands.getAttribute('aria-activedescendant'),'command-1')
    await commands.press('ArrowUp')
    assert.equal(await commands.getAttribute('aria-activedescendant'),'command-0')
    await commands.fill('NO MATCH HERE')
    assert.equal(await commands.getAttribute('aria-activedescendant'),null)
    await commands.fill(beta.toUpperCase())
    await commands.press('Enter')
    await page.locator('.rm-folder[aria-pressed=true]').filter({hasText:beta}).waitFor()
    const projectSearch=page.locator('[data-search=projects]')
    await projectSearch.fill('NO MATCH HERE')
    assert.equal(await page.locator('.rm-folder').count(),0)
    await projectSearch.press('Escape')
    assert.ok(await page.locator('.rm-folder').count()>=2)
    await projectSearch.fill('☕')
    assert.equal(await page.locator('.rm-folder').count(),1)
    await projectSearch.press('Enter')
    await selected(alpha,'Апрель.exe')
    // The palette transfers text locally. The padded address on a historical
    // note must open the right function, even after switching projects.
    const notes=key=>page.locator('[data-notes="'+key+'"]')
    await page.keyboard.press('Control+k')
    await commands.fill('CAFÉ')
    await notes('transfer').click()
    await notes('open').waitFor()
    assert.equal(await notes('field').inputValue(),'CAFÉ')
    assert.equal(await notes('open').count(),1)
    assert.match(await page.locator('.rm-note-matches').innerText(),/sum_alpha/)
    await notes('field').fill('Отдельная заметка')
    await page.waitForFunction(()=>!document.querySelector('.rm-note-matches')&&
      /No matches|Нет совпадений/.test(document.querySelector('[data-notes=status]').textContent))
    await notes('field').fill('0x1000')
    await notes('open').waitFor()
    assert.equal(await page.locator('.rm-note-matches [role=alert]').count(),0)
    await notes('open').click()
    await page.locator('dialog.rm-notes-browser').waitFor({state:'detached'})
    await page.locator('.rms-note textarea').waitFor()
    assert.equal(await page.locator('.rms-note input').inputValue(),'sum_alpha')
    assert.equal(await page.locator('.rms-note textarea').inputValue(),'Чек № 123\ncafe\u0301 — ☕')
    assert.ok(requests.some(r=>r.path==='/api/projects/alpha/notes/locate'&&r.status===200))
    assert.ok(!requests.some(r=>r.path.includes('CAF')||r.path.includes('notes/search?')))
    assert.ok(!(await page.evaluate(()=>JSON.stringify(localStorage))).includes('CAFÉ'))
    await library()
    await selected(alpha,'Апрель.exe')
    console.log('Notes search, palette handoff, project boundary and padded address OK')
    await page.keyboard.press('Control+k')
    await commands.fill('Pixel Lab')
    await commands.press('Enter')
    await page.locator('[data-lab=close]').click()
    await page.locator('[data-action=restore]').waitFor()
    assert.ok(await page.locator('[data-action=pixel]').evaluate(el=>el===document.activeElement))
    await library()
    await selected(alpha,'Апрель.exe')
    const filter=page.getByLabel('Filter binaries')
    await filter.fill('нет такого файла')
    await page.locator('.rm-none').waitFor()
    // Superseded selection must not restore its metadata, filter or file rows.
    const delayed=hold('GET','/api/projects/beta?compact=true')
    await folder(beta)
    await delayed.sent()
    await folder(alpha)
    delayed.release()
    await selected(alpha,'Апрель.exe')
    assert.equal(await filter.inputValue(),'')

    // Edit a legacy text field. Navigate away without a save, then reopen and
    // explicitly save it. The second project's document must never be replaced.
    await pipeline('414243')
    await page.waitForFunction(()=>document.querySelector('[aria-label="Группы HEX"]')?.value==='4')
    await click('Документ')
    await page.locator('[data-pipeline=function_name]').fill('total_v2')
    await page.locator('[data-pipeline=tables]').click()
    assert.equal(await page.locator('[data-pipeline=table-text]').inputValue(),'строка\nвторая строка')
    await page.locator('[data-pipeline=apply]').click()
    await page.locator('.rfp-input').fill('414245')
    await library()
    await folder(beta)
    await selected(beta,'Май.exe')
    await pipeline('515253')
    assert.deepEqual(await get('/alpha/portable'),initial)
    await library()
    await folder(alpha)
    await selected(alpha,'Апрель.exe')
    await pipeline('414245')
    await page.locator('.rfp-top .rfp-primary').click()
    await page.locator('.rfp-status').filter({hasText:'Версия 10'}).waitFor()
    const saved=await get('/alpha/portable')
    assert.deepEqual(saved,{...initial,pipeline:{...initial.pipeline,data:'414245',
      origin:{...initial.pipeline.origin,function_name:'total_v2'}}})
    assert.deepEqual(await get('/beta/portable'),unchanged)
    const history=await get('/alpha/pipeline-history/9')
    assert.deepEqual(history.pipeline,initial.pipeline)

    // The practice editor flushes its pending form when closed. Delay the
    // acknowledgement until a different project's practice session is visible.
    assert.equal(await page.evaluate(()=>window.rmMenu('playground')),1)
    const number=page.locator('[data-pg=input]').nth(1)
    assert.equal(await number.inputValue(),'375')
    const flush=hold('PUT','/api/projects/alpha/playground')
    await number.fill('812')
    await library()
    await flush.sent()
    await folder(beta)
    await selected(beta,'Май.exe')
    await page.keyboard.press('Control+2')
    await page.locator('[data-pg=playground][data-mode=quiz]').waitFor()
    flush.release()
    await library()
    await folder(alpha)
    await selected(alpha,'Апрель.exe')
    await page.keyboard.press('Control+2')
    assert.equal(await number.inputValue(),'812')
    await page.locator('[data-pg=save][data-state=saved]').waitFor()
    await library()
    await selected(alpha,'Апрель.exe')
    const expected=structuredClone(saved)
    expected.layout.rmxPlaygroundV1.revision++
    expected.layout.rmxPlaygroundV1.progress.inputs[1]=812
    assert.deepEqual(await get('/alpha/portable'),expected)
    assert.deepEqual(await get('/beta/portable'),unchanged)

    // Three save actions have intentionally different data boundaries.
    const compact=await collect(async()=>{
      await click('Manifest')
      await page.locator('[data-manifest=compact]').click()
    })
    assert.equal(compact.body.name,alpha)
    assert.equal(compact.body.binaries[0].annotations[0].comment,expected.binaries[0].annotations[0].comment)
    assert.ok(!('layout' in compact.body) && !('data' in compact.body.binaries[0]))
    const full=await collect(async()=>{
      await click('Manifest')
      await page.locator('[data-manifest=classic]').click()
    })
    assert.deepEqual(full.body.project.layout,expected.layout)
    assert.ok(!('data' in full.body.project.binaries[0]))
    const portable=await collect(()=>click('Export'))
    assert.deepEqual(portable.body,expected)
    // Reader's actual JSON adapter takes both manifest variants and embedded
    // files. Only the digest and size are needed from its native file viewer.
    const reader=await import('../portable/web/project.js')
    const readProject=body=>reader.decodeProject(body,bytes=>({
      sha256:createHash('sha256').update(new Uint8Array(bytes)).digest('hex'),
      size:bytes.byteLength
    }))
    const imported=await readProject(portable.body)
    const inventory=await readProject(compact.body)
    const classic=await readProject(full.body)
    assert.deepEqual(JSON.parse(reader.encodeLegacyManifest(classic)),full.body)
    const unicodeName='а'.repeat(118)+'☕🎭'
    assert.equal((await readProject({...portable.body,name:unicodeName})).name,unicodeName)
    assert.equal(reader.missingFiles(inventory),1)
    const attached=reader.attachFiles(inventory,imported.binaries)
    assert.deepEqual(JSON.parse(reader.encodeManifest(attached)),compact.body)
    // Round-trip selected Reader changes back to the original file record.
    // The exported project must stay byte-for-byte equivalent after Undo.
    const edits=structuredClone(attached)
    edits.binaries[0].annotations[0].comment='Updated in Reader · 東京\r\n☕'
    edits.binaries[0].annotations.push({address:'0x10F2',comment:'Another note',name:null,bookmark:false})
    const review=key=>page.locator('[data-review="'+key+'"]')
    await review('start').click()
    const inputFile={name:'Музей 🎟.json',mimeType:'application/json',
      buffer:Buffer.from(reader.encodeManifest(edits))}
    await review('file').setInputFiles(inputFile)
    await review('counts').waitFor()
    assert.equal(await review('pick').count(),2)
    assert.ok(await review('review').isDisabled())
    await review('pick').first().check()
    await review('review').click()
    await review('back').click()
    assert.deepEqual(await get('/alpha/portable'),expected)
    await review('review').click()
    await review('apply').click()
    await review('undo').waitFor()
    const selectedEdit=structuredClone(expected)
    selectedEdit.binaries[0].annotations[0].comment=edits.binaries[0].annotations[0].comment
    assert.deepEqual(await get('/alpha/portable'),selectedEdit)
    await review('undo').click()
    await review('counts').waitFor()
    assert.deepEqual(await get('/alpha/portable'),expected)
    assert.deepEqual(await get('/beta/portable'),unchanged)
    // Move 1.5 notes to their original inline form, edit them with the real
    // Reader adapter and review that JSON through the Studio file control.
    const inline=structuredClone(full.body)
    const entry=inline.project.binaries[0]
    entry.annotations=inline.project.annotations[entry.id]
    delete inline.project.annotations
    const legacy=await readProject(inline)
    legacy.binaries[0].annotations[0].comment=edits.binaries[0].annotations[0].comment
    const legacyFile={...inputFile,buffer:Buffer.from(reader.encodeLegacyManifest(legacy))}
    await review('file').setInputFiles(legacyFile)
    await review('counts').waitFor()
    assert.equal(await review('pick').count(),1,await review('counts').innerText())
    await review('pick').check()
    await review('review').click()
    await review('apply').click()
    await review('undo').waitFor()
    assert.deepEqual(await get('/alpha/portable'),selectedEdit)
    await review('undo').click()
    await review('counts').waitFor()
    const conflict=JSON.parse(legacyFile.buffer)
    conflict.project.annotations=full.body.project.annotations
    await review('file').setInputFiles({...inputFile,buffer:Buffer.from(JSON.stringify(conflict))})
    const error=page.locator('[data-review=status][role=alert]')
    await error.waitFor()
    assert.match(await error.textContent(),/(lists disagree|списки заметок различаются).*\(1\)/i)
    assert.equal(await review('pick').count(),0)
    assert.deepEqual(await get('/alpha/portable'),expected)
    assert.deepEqual(await get('/beta/portable'),unchanged)
    console.log('Reader 1.5 inline notes → Studio, apply, undo and conflicting lists warning OK')
    await page.keyboard.press('Escape')
    await page.locator('dialog.rm-review').waitFor({state:'detached'})
    console.log('Reader → Studio review, selection, cancel, apply and undo OK')
    const position={tab:'notes',row:0,address:'0x1000'}
    const views=new Map([[imported.binaries[0],position]])
    const fromReader=JSON.parse(reader.encodeProject(reader.withPosition(imported,0,views)))
    const copy={...fromReader,name:'Копия'}
    // Failed import followed by successful retry from the same input.
    const invalid=structuredClone(portable.body)
    invalid.binaries[0].data='QQ=='
    await upload(invalid)
    await page.locator('.notification').filter({hasText:'SHA-256'}).waitFor()
    assert.equal((await get('')).length,2)
    await selected(alpha,'Апрель.exe')
    await upload(copy)
    await selected('Копия','Апрель.exe')
    const restored=await collect(()=>click('Export'))
    assert.deepEqual(restored.body,copy)
    const again=await readProject(restored.body)
    assert.deepEqual(reader.restorePosition(again).views.get(again.binaries[0]),position)
    await page.reload()
    await page.locator('.rm-recent .rm-row').first().waitFor()
    await library()
    await selected('Копия','Апрель.exe')
    await pipeline('414245')
    await page.waitForFunction(()=>document.querySelector('[aria-label="Группы HEX"]')?.value==='4')
    await page.keyboard.press('Control+2')
    assert.equal(await number.inputValue(),'812')
    assert.deepEqual(await get('/alpha/portable'),expected)
    assert.deepEqual(await get('/beta/portable'),unchanged)

    // Start importing, then explicitly select a different project before
    // the import finishes. Its selection and filter belong to the user.
    await library()
    const background=hold('POST','/api/projects/import')
    await upload({...portable.body,name:'Фоновая копия'})
    await background.sent()
    await folder(beta)
    await selected(beta,'Май.exe')
    await filter.fill('Май')
    background.release()
    await page.locator('.rm-folder').filter({hasText:'Фоновая копия'}).waitFor()
    const afterImport=await page.locator('.rm-folder[aria-pressed=true] strong').textContent()
    const afterFilter=await filter.inputValue()

    // An unsupported import from Start must not leave an empty project.
    await nav('Start')
    const beforeImport=await get('')
    await page.locator('#import-file').setInputFiles({
      name:'receipt.txt',mimeType:'text/plain',buffer:Buffer.from('Receipt total: 120')})
    await page.locator('.notification').filter({hasText:/PE|формат|поддержив/i}).waitFor()
    const afterFailure=await get('')
    assert.deepEqual({selected:afterImport,filter:afterFilter,count:afterFailure.length},
      {selected:beta,filter:'Май',count:beforeImport.length})
    assert.deepEqual(afterFailure,beforeImport)
    assert.equal(new Set([compact.name,full.name,portable.name]).size,3)

    // Text editor sessions follow project IDs. Switching and exporting a set
    // must preserve the text but leave its separate input field out by default.
    const editor=async()=>{
      await page.locator('.rm-tools summary').click()
      await nav('Script editor')
      await page.locator('.rme-source').waitFor()
    }
    await library()
    await folder(alpha)
    await selected(alpha,'Апрель.exe')
    await editor()
    const text=page.getByRole('textbox',{name:'Исходный код'})
    const side=page.getByRole('textbox',{name:'Входные данные'})
    const unsaved='# Только в редакторе кассы 🎭'
    await text.fill(unsaved)
    await side.fill('Текст без экспорта')
    await library()
    await folder(beta)
    await selected(beta,'Май.exe')
    await editor()
    assert.notEqual(await text.inputValue(),unsaved)
    await library()
    await folder(alpha)
    await selected(alpha,'Апрель.exe')
    await editor()
    assert.equal(await text.inputValue(),unsaved)
    assert.equal(await side.inputValue(),'Текст без экспорта')
    await text.focus()
    await stay(/Редактор .*код, ввод/)
    assert.equal(await text.inputValue(),unsaved)
    const documents=await collect(async()=>{
      await click('Документы и правка')
      await click('Сохранить набор')
    })
    assert.equal(documents.body.documents[documents.body.active].source,unsaved)
    assert.ok(!documents.body.documents.some(item=>'input' in item))
    assert.deepEqual(await get('/alpha/portable'),expected)

    // Opening, cancelling and returning to a single note, using only the
    // synthetic classroom label already in the fixture's document cache.
    const openNote=async()=>{
      await page.locator('.rm-records .rm-record').filter({hasText:'Апрель.exe'}).click()
      await page.locator('.rms-layout[data-view-state=ready]').waitFor()
      await click('Заметка')
    }
    await library()
    await selected(alpha,'Апрель.exe')
    await openNote()
    await page.locator('.rms-note input').fill('sum_renamed')
    await page.locator('.rms-note button[type=submit]').click()
    await page.locator('.notification').filter({hasText:'Заметка сохранена'}).waitFor()
    const renamed=await get('/alpha/portable')
    await click('Заметка')
    const note=page.locator('.rms-note textarea')
    const savedEdits=key=>page.locator('[data-note="'+key+'"]:not(:disabled)')
    await savedEdits('undo').click()
    await savedEdits('redo').waitFor()
    assert.deepEqual(await get('/alpha/portable'),expected)
    await savedEdits('redo').click()
    await savedEdits('undo').waitFor()
    assert.deepEqual(await get('/alpha/portable'),renamed)
    const draft='Заметка до ручного сохранения\nСумма ☕'
    await note.fill(draft)
    assert.ok(await page.locator('[data-note=undo]').isDisabled())
    await note.press('Escape')
    await library()
    await folder(beta)
    await selected(beta,'Май.exe')
    await stay(/Заметки · 1/)
    assert.equal(await page.evaluate(value=>[JSON.stringify(window.writes),JSON.stringify(localStorage),
      JSON.stringify(sessionStorage)].some(item=>item.includes(value)),draft),false)
    await folder(alpha)
    await selected(alpha,'Апрель.exe')
    await openNote()
    assert.deepEqual(renamed.layout,expected.layout)
    assert.deepEqual(await get('/beta/portable'),unchanged)
    assert.deepEqual({draft:await note.inputValue(),comment:renamed.binaries[0].annotations[0].comment},
      {draft,comment:expected.binaries[0].annotations[0].comment})

    // Another open client saved a newer comment and cleared its bookmark.
    // Review both texts. Keep editing without implicitly replacing the server copy.
    const current={...renamed.binaries[0].annotations[0],bookmark:false,comment:'Другое окно\r\nСумма'}
    assert.equal(current.address,'0x00001000')
    const path='/api/binaries/alpha-file/annotations'
    const remote=await api.send({path,method:'POST',headers:{...headers,'content-type':'application/json'},
      body:Buffer.from(JSON.stringify({...current,address:'0x1000'})).toString('base64')})
    assert.equal(remote.status,200)
    await page.locator('.rms-note button[type=submit]').click()
    await page.locator('.rms-note[data-conflict=true]').waitFor()
    await click('Сравнить')
    const dialog=page.locator('dialog[data-note=compare]')
    assert.equal(await dialog.getByLabel('В библиотеке').inputValue(),current.comment.replace('\r\n','\n'))
    assert.equal(await dialog.getByLabel('Ваш черновик').inputValue(),draft)
    await click('Использовать черновик')
    await page.locator('.rms-note[data-conflict=false]').waitFor()
    assert.deepEqual((await get('/alpha/portable')).binaries[0].annotations,[current])
    // Both pages see the same SQLite record. Stop the first page right after
    // its preflight GET and commit a label+bookmark change from the second one.
    const other=await page.context().newPage()
    other.setDefaultTimeout(6000)
    other.on('pageerror',error=>errors.push(error.message))
    await other.goto(origin+'/')
    await other.locator('.rm-recent .rm-row').first().waitFor()
    await other.locator('.rm-nav').getByRole('button',{name:'Library',exact:true}).click()
    await other.locator('.rm-folder').filter({hasText:alpha}).click()
    await other.locator('.rm-records .rm-record').filter({hasText:'Апрель.exe'}).click()
    await other.locator('.rms-layout[data-view-state=ready]').waitFor()
    await other.locator('.rms-heading [aria-label="Заметка"]').click()
    const latest={...current,name:'other_label',bookmark:true}
    await other.locator('.rms-note input').fill(latest.name)
    const pendingRead=hold('GET',path)
    try {
      await page.locator('.rms-note button[type=submit]').click()
      await pendingRead.sent()
      await other.locator('.rms-note button[type=submit]').click()
      await other.locator('.rms-note').waitFor({state:'detached'})
      await other.locator('.rms-heading [aria-label="Закладка"]').click()
      await other.locator('.rms-heading [aria-label="Закладка"][aria-pressed=true]').waitFor()
      assert.deepEqual((await get('/alpha/portable')).binaries[0].annotations,[latest])
    } finally {
      pendingRead.release()
      await other.close()
    }
    await page.locator('.rms-note[data-conflict=true]').waitFor()
    await page.locator('.notification').filter({hasText:'Черновик остался здесь'}).waitFor()
    assert.equal(requests.filter(r=>r.path===path&&r.method==='PUT'&&r.status===409).length,1)
    await stay(/Заметки · 1/)
    assert.equal(await note.inputValue(),draft)
    await click('Сравнить')
    assert.match(await dialog.innerText(),/Адрес 0x00001000 · есть закладка/)
    assert.match(await dialog.innerText(),/other_label · CRLF/)
    await click('Скопировать текст черновика')
    assert.equal(await page.evaluate(()=>window.copied),draft)
    assert.deepEqual((await get('/alpha/portable')).binaries[0].annotations,[latest])
    await click('Использовать черновик')
    await page.locator('.rms-note[data-conflict=false]').waitFor()
    const delayedNote=hold('PUT',path)
    await page.locator('.rms-note button[type=submit]').click()
    await delayedNote.sent()
    await library()
    await selected(alpha,'Апрель.exe')
    try {await stay(/Заметки · 1/)} finally {delayedNote.release()}
    await openNote()
    assert.equal(await note.inputValue(),draft)
    const noteButton=page.locator('.rms-heading [aria-label="Заметка"]')
    assert.equal(await noteButton.evaluate(button=>button.classList.contains('rms-draft')),false)
    assert.deepEqual((await get('/alpha/portable')).binaries[0].annotations,
      [{...current,bookmark:latest.bookmark,comment:draft}])
    // Transfer just lesson progress, including reader round trip.
    await page.keyboard.press('Control+2')
    await page.locator('[data-pg=save][data-state=saved]').waitFor()
    const progress=name=>page.locator('[data-progress='+name+']')
    const file=await collect(async()=>{
      await progress('open').click()
      await progress('save').click()
    })
    assert.equal(file.name,'rmx-lessons.json')
    const only=file.body
    assert.deepEqual(only.binaries,[])
    assert.equal(only.pipeline,null)
    assert.deepEqual(Object.keys(only.layout),['rmxPlaygroundV1'])
    assert.deepEqual(only.layout.rmxPlaygroundV1.progress,expected.layout.rmxPlaygroundV1.progress)
    assert.ok(!JSON.stringify(only).includes(alpha))
    assert.deepEqual((await readProject(only)).layout.rmxPlaygroundV1,only.layout.rmxPlaygroundV1)
    await library()
    await upload(only)
    await page.locator('[data-pg=playground][data-mode=practice]').waitFor()
    assert.equal(await number.inputValue(),'812')
    const input=doc=>progress('file').setInputFiles({
      name:file.name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(doc))})
    await progress('open').click()
    await input(portable.body)
    await page.locator('dialog [role=alert]').waitFor()
    assert.equal(await progress('merge').count(),0)
    const candidate=structuredClone(only)
    const next=candidate.layout.rmxPlaygroundV1.progress
    const count=next.completed.length
    const extra=next.attempts.findIndex((_,i)=>!next.completed.includes(i))
    assert.ok(extra>=0)
    next.completed=[extra]
    next.attempts[extra]=3
    next.inputs[1]=519
    await input(candidate)
    await progress('merge').waitFor()
    assert.equal(await number.inputValue(),'812','No merge before confirmation')
    await progress('merge').click()
    await page.locator('[data-pg=save][data-state=saved]').waitFor()
    assert.equal(await number.inputValue(),'519')
    assert.equal(await page.locator('[data-pg=score]').textContent(),(count+1)+' / 18')
    const merged=(await collect(()=>click('Export'))).body
    assert.equal(merged.layout.rmxPlaygroundV1.progress.attempts[extra],3)
    assert.deepEqual(merged.binaries,[])
    assert.equal((await get('/alpha/portable')).layout.rmxPlaygroundV1.progress.inputs[1],812)
    assert.deepEqual(await get('/beta/portable'),unchanged)
    const picker=page.locator('[data-session=project]')
    const activeCopy=await picker.inputValue()
    await picker.selectOption('')
    await page.locator('[data-pg=save][data-state=local]').waitFor()
    const guestAnswer=page.locator('[data-pg=answer]')
    assert.equal(await page.locator('[data-pg=editor]').count(),0)
    await guestAnswer.fill('380')
    await page.locator('[data-pg=check]').click()
    await stay(/Уроки в памяти окна/)
    await picker.selectOption(activeCopy)
    await page.locator('[data-pg=save][data-state=saved]').waitFor()
    await progress('open').click()
    await progress('temporary').click()
    await progress('merge').click()
    await page.locator('[data-pg=save][data-state=saved]').waitFor()
    assert.equal(await page.locator('[data-pg=score]').textContent(),(count+1)+' / 18')
    await picker.selectOption('')
    assert.equal(await page.locator('[data-pg=score]').textContent(),'1 / 18')
    await picker.selectOption(activeCopy)
    await page.locator('[data-pg=save][data-state=saved]').waitFor()
    await progress('open').click()
    await progress('save').waitFor()
    assert.equal(await progress('temporary').count(),0)
    await page.keyboard.press('Escape')
    assert.deepEqual(errors,[])
    console.log('Acceptance: offline React ↔ ASGI, project switches, two-window note conflicts, drafts, close guard, practice, manifests and restore OK')
  } catch(error) {
    console.error({errors, recent:requests.slice(-7), screen:(await page.locator('body').innerText()).slice(0,650)})
    throw error
  }
}

async function run() {
  const api=service()
  let browser
  try {
    const fixture=await timeout(api.ready,'staging',30000)
    browser=await chromium.launch({executablePath:process.env.RMX_BROWSER,headless:true,timeout:20000})
    const context=await timeout(browser.newContext({offline:true,viewport:{width:1170,height:725},
      reducedMotion:'reduce',serviceWorkers:'block'}),'context',20000)
    const page=await timeout(context.newPage(),'page',20000)
    await test(page,api,fixture)
  } finally {
    try { await browser?.close() }
    finally { await api.close() }
  }
}

run().catch(error=>{console.error(error);process.exitCode=1})

