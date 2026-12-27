// SPDX-License-Identifier: MIT
// The browser adapts the existing Studio UI to a single loopback session.
// Native WebKit continues to use its injected bridge and the original boot.js.
;(async () => {
  'use strict'
  if (window !== top || location.hostname !== '127.0.0.1' || location.protocol !== 'http:' || !location.port) return
  const storageKey = 'rmx-studio-continuation'
  const supplied = location.hash.slice(1)
  history.replaceState(null, '', '/')
  let ticket = supplied
  if (!ticket) {
    try { ticket = sessionStorage.getItem(storageKey) } catch {}
  }
  if (!/^[a-f0-9]{64}$/.test(ticket)) throw Error('A launch link is required')
  const transport = {redirect:'error', credentials:'omit', cache:'no-store', mode:'same-origin'}
  const opened = await fetch('/desktop/open', {...transport, method:'POST', headers:{'X-Studio-Ticket':ticket}})
  if (!opened.ok) throw Error('Launch link unavailable')
  const {token, continuation, settings} = await opened.json()
  try { sessionStorage.setItem(storageKey, continuation) } catch {}
  const request = async (path, options = {}) => {
    const response = await fetch(path, {...transport, ...options, headers:{Authorization:'Bearer ' + token}})
    if (!response.ok) throw Error('Studio could not complete the request.')
    return response.json()
  }
  const tr = (en,ru) => document.documentElement.lang === 'ru' ? ru : en

  // Mirror only Studio preferences from this profile, regardless of the
  // temporary port. A failed write must remain visible until the user retries.
  const values = new Map(Object.entries(settings)), updates = new Map(), watchers = new Set()
  const notify = () => { for (const callback of watchers) callback() }
  let queue = Promise.resolve()
  const persist = (key, value) => {
    const revision = {value,failed:false}
    values.set(key,value)
    updates.set(key,revision)
    notify()
    queue = queue.then(async () => {
      if (updates.get(key) !== revision) return
      try {
        await request('/desktop/preferences/' + key, {method:'PUT',body:value,keepalive:value.length<12000})
        if (updates.get(key) === revision) updates.delete(key)
      } catch { revision.failed = true }
      notify()
    })
  }
  window.rmPreferences = Object.freeze({
    status: () => [...updates.values()].some(x => x.failed) ? 'failed' : updates.size ? 'writing' : 'saved',
    subscribe(listener) { watchers.add(listener); return () => watchers.delete(listener) },
    retry() { for (const [key,revision] of updates) if (revision.failed) persist(key,revision.value) }
  })
  const {getItem, setItem} = Storage.prototype
  Storage.prototype.getItem = function(key) {
    return this === localStorage && values.has(key) ? values.get(key) : getItem.call(this,key)
  }
  Storage.prototype.setItem = function(key, value) {
    if (this === localStorage && values.has(key)) persist(key, String(value))
    else setItem.call(this,key,value)
  }

  const save = async ({name,content}) => {
    const filename = String(name || 'Studio.txt').replace(/[\\/:*?"<>|\x00-\x1f]/g,'_')
    const data = typeof content === 'string' ? content : Uint8Array.from(content)
    const blob = new Blob([data], {type:'application/octet-stream'})
    // Each write goes through the browser's save dialog. Never retain file
    // handles or overwrite a file from an earlier editor session implicitly.
    if (window.showSaveFilePicker && navigator.userActivation?.isActive) {
      let handle
      try { handle = await window.showSaveFilePicker({suggestedName:filename}) }
      catch (error) {
        if (error.name === 'AbortError') return null
        if (error.name !== 'SecurityError' && error.name !== 'NotAllowedError') throw error
      }
      if (handle) {
        const stream = await handle.createWritable()
        try { await stream.write(blob); await stream.close() }
        catch (error) { await stream.abort().catch(()=>{}); throw error }
        return handle.name
      }
    }
    const link = document.createElement('a')
    link.download = filename
    link.href = URL.createObjectURL(blob)
    document.body.append(link)
    link.click()
    link.remove()
    setTimeout(() => URL.revokeObjectURL(link.href), 60000)
    // A download is not proof of a successful save. Only a positive answer
    // can clear an editor's dirty state in browsers without a file picker.
    return new Promise(resolve => {
      const panel = document.createElement('dialog')
      panel.className = 'sheet rm-guard'
      const title = document.createElement('h2')
      title.textContent = tr('Check your download', 'Проверьте загрузку')
      const description = document.createElement('p')
      description.textContent = tr('Confirm only after you see the saved file. ', 'Подтвердите, только если файл сохранён. ') + filename
      const cancel = document.createElement('button'), accept = document.createElement('button')
      cancel.textContent = tr('Keep editing', 'Продолжить редактирование')
      accept.textContent = tr('I saved the file', 'Файл сохранён')
      accept.className = 'primary'
      cancel.onclick = () => panel.close()
      accept.onclick = () => panel.close('confirmed')
      panel.onclose = () => { panel.remove(); resolve(panel.returnValue === 'confirmed' ? filename : null) }
      panel.append(title,description,cancel,accept)
      document.body.append(panel)
      panel.showModal()
    })
  }
  const examples = new Map([['example',false],['macDemo',true],['byteMap','byte-map'],['callers','callers']])
  const listeners = new Map(), callbacks = new Map()
  let sequence = 0, connected = false, closing = false
  const emit = (event, payload) => {
    for (const [id,name] of listeners) if (event === name) callbacks.get(id)?.({id,event,payload})
  }
  const shutdown = async () => {
    if (closing) return
    closing = true
    try {
      await request('/api/shutdown', {method:'POST'})
    } catch (error) {
      closing = false
      throw error
    }
    try { sessionStorage.removeItem(storageKey) } catch {}
    document.body.replaceChildren()
    const message = document.createElement('p')
    message.textContent = tr('Studio closed. You can close this tab.', 'Studio завершила работу. Вкладку можно закрыть.')
    document.body.append(message)
  }
  window.rmxDesktop = Object.freeze({
    async quit() { if (!window.rmBeforeClose?.()) await shutdown() },
    closing: () => closing
  })
  window.rmMenu = command => emit('rmx-menu',command)
  window.__TAURI_INTERNALS__ = Object.freeze({
    transformCallback(callback) { callbacks.set(++sequence,callback); return sequence },
    unregisterCallback(id) { callbacks.delete(id); listeners.delete(id) },
    async invoke(cmd, args={}) {
      if (cmd === 'connection_info' && !connected) {
        connected = true
        return {url:location.origin,token}
      }
      if (examples.has(cmd)) {
        const contents = await request('/desktop/example/' + cmd)
        return window.rmExample(contents,examples.get(cmd))
      }
      if (cmd === 'plugin:event|listen') { listeners.set(args.handler,args.event); return args.handler }
      if (cmd === 'plugin:event|unlisten') { listeners.delete(args.eventId); callbacks.delete(args.eventId); return }
      if (cmd === 'plugin:event|emit' || cmd === 'plugin:event|emit_to') return emit(args.event,args.payload)
      if (cmd === 'save_document') return save(args)
      if (cmd === 'release_document' || cmd === 'editor_menu') return true
      if (cmd === 'plugin:window|destroy') return shutdown()
      if (cmd === 'plugin:window|close') return window.rmxDesktop.quit()
      throw Error('Unavailable in this Studio session')
    }
  })
  await import('./boot.js')
})().catch(() => {
  const root = document.getElementById('root')
  root.setAttribute('role','alert')
  root.textContent = navigator.language.toLowerCase().startsWith('ru')
    ? 'Сеанс недоступен. Запустите Studio снова и откройте новую локальную ссылку.'
    : 'Session unavailable. Restart Studio and open the new local link.'
})
