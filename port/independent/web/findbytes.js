const uiText=(en,ru)=>globalThis.document?.documentElement?.lang==='en'?en:ru
// SPDX-License-Identifier: MIT
// The byte grid is replaced on each jump. Keep the current page of matches
// only for the lifetime of the containing viewer, never in browser storage.
const views = new WeakMap()

export function mountFindBytes(panel, api, base, jump, notify) {
  // A byte tab can move between panels. Key the state to the open document.
  const owner = panel.closest('.rms-studio') || panel.closest('.rms-panel') || panel
  let state = views.get(owner)
  state?.pending?.abort()
  if (state?.base !== base) {
    state = {base, mode:'utf8', text:'', pages:[0], result:null, selected:0}
    views.set(owner, state)
  }
  function element(tag, style, label) {
    const node = document.createElement(tag)
    node.className = 'rms-' + style
    if (label) node.setAttribute('aria-label', label)
    return node
  }
  function button(label, action) {
    const node = element('button', 'button')
    node.type = action ? 'button' : 'submit'
    node.textContent = label
    if (action) node.onclick = action
    return node
  }
  const form = element('form', 'code-tools', uiText("Search file",'Поиск в файле'))
  const mode = element('select', 'input', uiText("Search format",'Формат поиска'))
  mode.append(new Option('UTF-8', 'utf8'), new Option('HEX', 'hex'))
  mode.value = state.mode
  const query = element('input', 'input', uiText("Exact file search",'Точный поиск в файле'))
  query.type = 'search'
  query.style.flex = '1 1 160px'
  query.value = state.text
  query.required = true
  query.maxLength = 4096
  query.spellcheck = false
  query.autocomplete = 'off'
  query.title = uiText("Exact match up to 1024 bytes",'Точное совпадение, до 1024 байтов')
  const submit = button(uiText("Find",'Найти'))
  const status = element('span', 'muted')
  status.setAttribute('role', 'status')
  status.setAttribute('aria-atomic','true')
  const label = element('span','announce')
  label.id = (owner.querySelector('.rms-list')?.id || 'rms-find') + '-hint'
  label.textContent = uiText("Exact match up to 1024 bytes. Enter searches. Escape clears the query.",'Точное совпадение до 1024 байт. Enter запускает поиск. Escape очищает строку.')
  query.setAttribute('aria-describedby', label.id)
  const results = element('div', 'selection')
  results.setAttribute('role','group')
  results.setAttribute('aria-label',uiText("Matches in file",'Совпадения в файле'))
  const choices = element('select', 'input', uiText("Match offset",'Смещение совпадения'))
  choices.onchange = () => { state.selected = choices.selectedIndex }
  const go = button(uiText("Go to match",'К совпадению'), () => {
    const offset = state.result?.offsets[state.selected]
    if (Number.isSafeInteger(offset)) jump(offset,state.result.length)
  })
  choices.onkeydown = event => {
    if (event.key !== 'Enter' || event.isComposing) return
    event.preventDefault()
    go.click()
  }
  const previous = button(uiText("Back",'Назад'), () => search(state.pages.slice(0, -1), true))
  const next = button(uiText("Next",'Дальше'), () => search([...state.pages, state.result.next], true))
  previous.setAttribute('aria-label',uiText("Previous page of file matches",'Предыдущая страница совпадений в файле'))
  next.setAttribute('aria-label',uiText("Next page of file matches",'Следующая страница совпадений в файле'))
  results.append(choices, go, previous, next)
  form.append(mode, query, submit, status, label)
  panel.replaceChildren(form, results)

  function show() {
    query.placeholder = state.mode === 'hex' ? uiText("Try 41 42 43",'Например, 41 42 43') : uiText("Case-sensitive text",'Текст с учётом регистра')
    const result = state.result
    results.hidden = !result?.offsets.length
    status.textContent = ''
    choices.replaceChildren()
    if (!result) return
    if (results.hidden) {
      status.textContent = uiText("No matches",'Совпадений нет')
      return
    }
    status.textContent = uiText("Page ",'Страница ') + state.pages.length + uiText(" · matches ",' · совпадений ') + result.offsets.length + ' · ' + result.length + uiText(" B",' Б')
    for (const offset of result.offsets) choices.add(new Option('0x' + offset.toString(16), String(offset)))
    choices.selectedIndex = state.selected
    previous.disabled = state.pages.length === 1
    next.disabled = result.next == null
  }
  async function search(pages, focusResults = false) {
    state.pending?.abort()
    const controller = state.pending = new AbortController()
    submit.disabled = true
    results.hidden = true
    status.textContent = uiText("Searching…",'Поиск…')
    try {
      const data = await api(base + '/search', {
        method:'POST', signal:controller.signal,
        body:JSON.stringify({text:query.value, mode:mode.value, start:pages.at(-1)})
      })
      if (controller.signal.aborted || !panel.isConnected) return
      state.result = data
      state.pages = pages
      state.selected = 0
      show()
      if (focusResults && !results.hidden && (document.activeElement === document.body || panel.contains(document.activeElement)))
        choices.focus()
    } catch (error) {
      if (controller.signal.aborted || !panel.isConnected) return
      show()
      status.textContent = error.message || uiText("Search failed",'Не удалось выполнить поиск')
      notify(status.textContent)
    } finally {
      if (!controller.signal.aborted) {
        submit.disabled = false
        state.pending = null
      }
    }
  }
  form.onsubmit = event => {
    event.preventDefault()
    state.text = query.value
    state.mode = mode.value
    search([0], true)
  }
  query.oninput = mode.onchange = () => {
    state.pending?.abort()
    state.pending = null
    state.text = query.value
    state.mode = mode.value
    state.result = null
    state.pages = [0]
    submit.disabled = false
    show()
  }
  query.onkeydown = event => {
    if (event.key !== 'Escape' || event.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    query.value = ''
    query.oninput()
  }
  show()
}
