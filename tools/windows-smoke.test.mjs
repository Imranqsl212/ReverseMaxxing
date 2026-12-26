// SPDX-License-Identifier: MIT
// Synthetic, local observations only. No installer or browser is launched.
import test from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {EventEmitter} from 'node:events'
import {mkdtempSync, readFileSync, rmdirSync, unlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import diagnostics from './studio/windows-diagnostics.cjs'
import runner from './studio/windows-smoke.cjs'
const {monitor, waitingFor} = diagnostics

const phases = ['request-received', 'job-started', 'worker-started', 'copy-verified', 'metadata-ready',
  'runtime-ready', 'program-loaded', 'analysis-complete', 'result-created', 'result-stored']
const projectId = 'project-marker'
const jobId = 'job-marker'
const sampleSha = 'test-digest'
const note = 'Проверка цены'
const path = '/api/binaries/' + projectId
const admission = {name:'admission', source:'Ghidra', address:'0x8000000000000011'}
const detail = {...admission, pseudocode:'int admission() { return 1; }', instructions:[{}]}
const opened = {binary:{id:projectId, project_id:'owner', sha256:sampleSha}, job:{id:jobId, binary_id:projectId}}
const event = status => ({type:'job', id:jobId, binary_id:projectId, status})

function fixture(project={}, restart=false) {
  const labels = []
  const probe = monitor({project, restart, sampleSha, note, record:name => labels.push(name)})
  return {probe, labels, project}
}
function first(probe, tracing=true) {
  probe.mark('example-received')
  probe.mark('open-submitted')
  if (tracing) for (const phase of phases) probe.service('RMX-SMOKE ' + phase)
  probe.job(event('running')) // Real service can start before the browser sees the POST reply.
  probe.response('/api/projects/open', 'POST', opened)
  probe.job(event('done'))
}
function result(probe, requirePhases=true) {
  probe.response(path,'GET',{...opened.binary, status:'ready'})
  probe.response(path+'/functions','GET',[admission])
  probe.mark('target-visible')
  probe.response(path+'/functions/0x123','GET',{name:'main'})
  probe.response(path+'/functions/'+admission.address,'GET',detail)
  probe.mark('source-visible')
  probe.confirmSelection(admission.address, requirePhases)
}

test('a preflight failure creates one sanitized, non-overwriting report without starting a browser', t => {
  const folder = mkdtempSync(join(tmpdir(), 'studio-preflight-'))
  const report = join(folder, 'run.jsonl')
  t.after(() => { unlinkSync(report); rmdirSync(folder) })
  const script = fileURLToPath(new URL('./studio/windows-smoke.cjs',import.meta.url))
  const invoke = () => spawnSync(process.execPath,[script, '--resources', 'private-path-marker'],{
    env:{...process.env, RMX_BROWSER:'', RMX_SMOKE_REPORT:report}, encoding:'utf8', timeout:5000
  })
  const run = invoke()
  assert.equal(run.status,1)
  const text = readFileSync(report,'utf8')
  const rows = text.trim().split('\n').map(line => JSON.parse(line))
  assert.deepEqual(rows.map(row => row.phase),['runner','run-failed'])
  assert.equal(rows[1].stage,'check-browser')
  assert.equal(text,run.stdout)
  assert.ok(!text.includes(folder) && !text.includes('private-path-marker'))
  assert.equal(invoke().status,1)
  assert.equal(readFileSync(report,'utf8'),text)
})

async function transport() {
  const origin = 'http://127.0.0.1:12345'
  const {probe, labels} = fixture()
  const page = new EventEmitter()
  page.route = async (_, handler) => { page.intercept = handler }
  const flush = await runner.observe(page, origin, probe, false)
  const request = (path, method) => ({url:() => origin+path, method:() => method, failure:() => null})
  const send = (path, body, method='GET') => {
    const req = request(path, method)
    page.emit('request', req)
    page.emit('response', {url:req.url, request:() => req, ok:() => true, status:() => 200, json:async () => body})
  }
  const socket = new EventEmitter()
  socket.url = () => 'ws://127.0.0.1:12345/api/events'
  page.emit('websocket', socket)
  const frame = body => socket.emit('framereceived', {payload:JSON.stringify(body)})
  return {probe, labels, page, send, frame, flush, request}
}

test('the local editor worker is a separate exact socket and its messages are never observed', async () => {
  const {probe, page, frame} = await transport()
  const socket = new EventEmitter()
  socket.url = () => 'ws://127.0.0.1:12345/api/editor/worker'
  page.emit('websocket', socket)
  probe.check()
  assert.equal(socket.listenerCount('framereceived'), 0)
  assert.equal(socket.listenerCount('framesent'), 0)
  frame(event('running'))
  assert.ok(probe.has('job-running'))
  for (const url of [
    'ws://127.0.0.1:12346/api/editor/worker', 'ws://localhost:12345/api/editor/worker',
    'ws://127.0.0.1:12345/api/editor/worker/', 'ws://127.0.0.1:12345/api/editor/worker?other',
    'ws://127.0.0.1:12345/api/events?unexpected', 'ws://127.0.0.1:12345/api/editor/other',
    'wss://127.0.0.1:12345/api/editor/worker'
  ]) {
    const other = await transport()
    const denied = new EventEmitter()
    denied.url = () => url
    other.page.emit('websocket', denied)
    assert.equal(other.probe.failed(), 'off-host')
    assert.equal(denied.listenerCount('framereceived'), 0)
  }
})

test('the runner matches the exact HTTP routes and WebSocket frames in either order', async () => {
  const {probe, labels, send, frame, flush} = await transport()
  send('/desktop/example/example', 'ignored contents')
  send('/api/projects/open?name=not-logged', opened, 'POST')
  frame(event('running'))
  frame({type:'heartbeat'})
  send(path, {...opened.binary,status:'analyzing'})
  send(path+'/functions', [])
  frame(event('done'))
  send(path+'?legacy=false', {...opened.binary,status:'ready'})
  send(path+'/functions',[admission])
  send(path+'/functions/'+admission.address, detail)
  await flush()
  probe.mark('target-visible')
  probe.mark('source-visible')
  probe.confirmSelection(admission.address, false)
  probe.check()
  assert.ok(labels.includes('selection-verified'))
  assert.doesNotMatch(JSON.stringify(labels), /not-logged|ignored contents|project-marker|job-marker|test-digest/)
})

test('terminal HTTP results and failed submissions stop the wait even if the socket went away', async () => {
  const {probe, send, flush} = await transport()
  send(path,{...opened.binary, status:'error', error:'The selected file has an unsupported or incomplete header.'})
  await assert.rejects(flush(), /Smoke assertion/)
  assert.equal(probe.failed(), 'invalid-header')
  const dropped = await transport()
  dropped.page.emit('requestfailed', dropped.request('/api/projects/open?name=private', 'POST'))
  assert.equal(dropped.probe.failed(), 'http-error')
  const offline = await transport()
  let blocked = false
  await offline.page.intercept({request:() => ({url:() => 'https://example.invalid/'}), abort:() => { blocked = true }})
  assert.ok(blocked)
  assert.equal(offline.probe.failed(), 'off-host')
})

test('ordered evidence, one real index, exact 64-bit note ownership and offline restore', () => {
  const {probe, project} = fixture()
  first(probe)
  result(probe)
  probe.response(path+'/annotations','PUT',{address:admission.address, comment:note})
  probe.check()
  assert.ok(probe.has('selection-verified') && probe.has('note-written'))
  const restart = fixture(project, true).probe
  restart.response(path+'/annotations','GET',[{address:admission.address, binary_id:projectId, comment:note}])
  result(restart)
  restart.check()
  assert.ok(restart.has('note-restored'))
  restart.mark('reopen-click')
  restart.job(event('running'))
  assert.equal(restart.failed(), 'unexpected-reanalysis')
})

test('a terminal service error ends the locator wait, even before the POST returns', async () => {
  const {probe} = fixture()
  const pending = probe.guard(new Promise(() => {}))
  probe.job({...event('error'), message:'The selected file has an unsupported or incomplete header.'})
  await assert.rejects(pending, /Smoke assertion/)
  assert.equal(probe.failed(), 'invalid-header')
  for (const [message, code] of [
    ['No ASCII path for the Java classpath. private', 'classpath'],
    ['Static analysis timed out. private', 'worker-timeout'],
    ['Static analysis stopped. private', 'worker-stopped'],
    ['Ghidra installation is unavailable. private', 'missing-runtime'],
    ['internal: private', 'analysis-error'],
  ]) {
    const next = fixture().probe
    next.job({...event('error'), message})
    assert.equal(next.failed(), code)
  }
})

test('phase evidence distinguishes processing, transport, UI rendering and locator failure', () => {
  const {probe} = fixture()
  for (const [phase, wanted] of [
    ['open-submitted','request-receipt'], ['request-received','job-start'], ['job-started','worker-start'],
    ['worker-started','private-copy'], ['copy-verified','metadata'], ['metadata-ready','runtime-start'],
    ['runtime-ready','program-load'], ['program-loaded','analysis'], ['analysis-complete','create-result'],
    ['result-created','store-result'], ['result-stored','browser-job-event'], ['job-done','index-delivery'],
    ['index-received','target-missing'], ['target-in-index','function-render']
  ]) {
    probe.mark(phase)
    assert.equal(probe.waiting(false), wanted)
  }
  assert.equal(probe.waiting(true), 'automation-selector')
  assert.equal(waitingFor(new Set(['job-running']),false), 'analysis-without-worker-trace')
})

test('an empty index, missing worker evidence and historical packages are distinct', () => {
  const {probe} = fixture()
  first(probe, false)
  probe.response(path+'/functions', 'GET', [])
  assert.ok(!probe.has('index-received'))
  result(probe, true)
  assert.equal(probe.failed(), 'missing-analysis-evidence')
  const old = fixture().probe
  first(old, false)
  result(old, false)
  old.check()
  assert.ok(!old.has('runtime-ready'))
})

test('a wrong binary, job, function, duplicate row, empty code or stale note cannot pass', () => {
  const attempts = [
    p => p.job({...event('done'), id:'different'}),
    p => p.response('/api/projects/open','POST',{...opened, binary:{id:projectId, sha256:'changed'}}),
    p => p.response(path,'GET',{...opened.binary, status:'ready', project_id:'different'}),
    p => p.response('/api/binaries/else/functions','GET',[admission]),
    p => p.response(path+'/functions','GET',[admission, admission]),
    p => p.response(path+'/functions','GET',[{...admission, source:'LIEF'}]),
    p => p.response(path+'/functions/'+admission.address,'GET',{...detail, pseudocode:''}),
    p => p.response(path+'/functions/'+admission.address,'GET',{...detail, address:'0x8000000000000012'}),
    p => p.response(path+'/annotations','PUT',{comment:note, address:'0x8000000000000012'}),
    p => p.response(path+'/annotations','PUT',{comment:'other', address:admission.address}),
  ]
  for (const attempt of attempts) {
    const {probe} = fixture()
    first(probe)
    result(probe)
    attempt(probe)
    assert.throws(() => probe.check())
  }
  const {probe, project} = fixture()
  first(probe)
  result(probe)
  const restart = fixture(project, true).probe
  restart.response(path+'/annotations','GET',[{address:admission.address, binary_id:projectId, comment:'other'}])
  assert.equal(restart.failed(), 'note-restore-mismatch')
  const moved = fixture(project, true).probe
  moved.response(path+'/annotations','GET',[{address:admission.address, binary_id:'other', comment:note}])
  assert.equal(moved.failed(), 'note-restore-mismatch')
})

test('repeated or unrecognized input cannot leak into reports or increase the event count', () => {
  const {probe, labels} = fixture()
  const privateData = 'private path and arbitrary error'
  for (let i=0;i<1000;i++) {
    probe.mark(privateData)
    probe.service('RMX-SMOKE '+privateData)
    probe.service('RMX-SMOKE worker-started '+privateData)
    probe.service('unrelated stderr '+privateData)
    probe.service('RMX-SMOKE worker-started')
    probe.transport(privateData)
    probe.job({...event('running'),message:privateData})
    probe.job({...event('error'),message:privateData})
  }
  assert.deepEqual(labels, ['worker-started', 'job-running', 'job-error'])
  assert.equal(probe.failed(), 'analysis-error')
})
