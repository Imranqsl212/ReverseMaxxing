// SPDX-License-Identifier: MIT
// The smoke runner observes one local project in a disposable profile. Only
// fixed labels leave this module. Never print a URL, job ID, body or exception.
const servicePhases = new Set([
  'request-received', 'job-started', 'worker-started', 'copy-verified', 'metadata-ready',
  'runtime-ready', 'program-loaded', 'analysis-complete', 'result-created', 'result-stored',
  'job-failed', 'job-cancelled'
])
const phases = new Set([...servicePhases,
  'service-ready', 'home-ready', 'example-click', 'reopen-click', 'example-received',
  'open-submitted', 'open-accepted', 'job-running', 'job-done', 'job-error', 'job-interrupted',
  'binary-verified', 'binary-error',
  'index-received', 'target-in-index', 'target-visible', 'selection-submitted', 'detail-received',
  'source-visible', 'selection-verified', 'note-written', 'note-restored', 'note-verified',
  'quit-submitted', 'exit-clean', 'assertions-passed'
])

const address = value => typeof value === 'string' && /^0x[0-9a-f]{1,16}$/i.test(value)
  ? BigInt(value).toString(16) : null

function analysisError(message) {
  if (message === 'The selected file has an unsupported or incomplete header.') return 'invalid-header'
  if (typeof message === 'string') {
    if (message.startsWith('No ASCII path for the Java classpath.')) return 'classpath'
    if (message.startsWith('Static analysis timed out.')) return 'worker-timeout'
    if (message.startsWith('Static analysis stopped.')) return 'worker-stopped'
    if (message.startsWith('Ghidra installation is unavailable.')) return 'missing-runtime'
  }
  return 'analysis-error'
}

// A timeout says where observation stopped. It cannot by itself prove the
// underlying cause. A visible target is checked independently of the locator.
function waitingFor(seen, visibleTarget) {
  if (seen.has('quit-submitted')) return 'clean-exit'
  if (seen.has('selection-verified')) return 'note-or-preferences'
  if (seen.has('source-visible')) return 'selection-check'
  if (seen.has('detail-received')) return 'source-render'
  if (seen.has('selection-submitted')) return 'function-detail'
  if (visibleTarget || seen.has('target-visible')) return 'automation-selector'
  if (seen.has('target-in-index')) return 'function-render'
  if (seen.has('index-received')) return 'target-missing'
  if (seen.has('job-done') || seen.has('reopen-click')) return 'index-delivery'
  if (seen.has('result-stored')) return 'browser-job-event'
  if (seen.has('result-created')) return 'store-result'
  if (seen.has('analysis-complete')) return 'create-result'
  if (seen.has('program-loaded')) return 'analysis'
  if (seen.has('runtime-ready')) return 'program-load'
  if (seen.has('metadata-ready')) return 'runtime-start'
  if (seen.has('copy-verified')) return 'metadata'
  if (seen.has('worker-started')) return 'private-copy'
  if (seen.has('job-started')) return 'worker-start'
  if (seen.has('job-running')) return 'analysis-without-worker-trace'
  if (seen.has('request-received') || seen.has('open-accepted')) return 'job-start'
  if (seen.has('open-submitted')) return 'request-receipt'
  if (seen.has('example-click')) return 'open-submission'
  if (seen.has('service-ready')) return 'browser-home'
  return 'service-start'
}

function monitor({project, restart, sampleSha, note, record}) {
  const seen = new Set()
  const interrupted = Promise.withResolvers()
  let failure

  function mark(name) {
    if (phases.has(name) && !seen.has(name)) {
      seen.add(name)
      record(name)
    }
  }
  function fail(code) {
    if (!failure) {
      failure = code
      interrupted.resolve()
    }
  }
  function transport(code) {
    if (['page-error', 'off-host', 'unexpected-reanalysis', 'http-error', 'response-unreadable',
         'service-exit', 'analysis-error', 'analysis-interrupted'].includes(code)) fail(code)
  }
  function service(line) {
    if (!line.startsWith('RMX-SMOKE ')) return
    const name = line.slice(10)
    if (!servicePhases.has(name)) return
    if (restart && ['request-received', 'job-started'].includes(name)) fail('unexpected-reanalysis')
    mark(name)
  }
  function bind(field, value) {
    if (typeof value !== 'string' || !value || (project[field] && project[field] !== value)) {
      fail('identity-mismatch')
      return
    }
    project[field] = value
  }
  function job(item) {
    if (item?.type !== 'job') return
    if (restart) return fail('unexpected-reanalysis')
    // The running frame can precede the POST response. Bind in either order.
    bind('job', item.id)
    bind('binary', item.binary_id)
    if (item.status === 'running') mark('job-running')
    if (item.status === 'done') mark('job-done')
    if (item.status === 'interrupted') {
      mark('job-interrupted')
      fail('analysis-interrupted')
    }
    if (item.status === 'error') {
      mark('job-error')
      fail(analysisError(item.message))
    }
  }
  function response(path, method, body) {
    if (path === '/api/projects/open') {
      if (restart) return fail('unexpected-reanalysis')
      bind('binary', body?.binary?.id)
      bind('project', body?.binary?.project_id)
      bind('job', body?.job?.id)
      bind('binary', body?.job?.binary_id)
      if (body?.binary?.sha256 !== sampleSha) return fail('sample-mismatch')
      mark('open-accepted')
      return
    }
    const binary = /^\/api\/binaries\/([^/]+)$/.exec(path)
    if (binary) {
      bind('binary', binary[1])
      bind('binary', body?.id)
      bind('project', body?.project_id)
      if (body?.sha256 !== sampleSha) return fail('sample-mismatch')
      if (body.status === 'ready') mark('binary-verified')
      // The browser can recover a terminal state by HTTP after a dropped
      // event stream. Do not leave the runner waiting for a missing frame.
      if (body.status === 'error' || body.status === 'interrupted') {
        mark('binary-error')
        fail(body.status === 'error' ? analysisError(body.error) : 'analysis-interrupted')
      }
      return
    }
    const match = /^\/api\/binaries\/([^/]+)\/(functions|annotations)(?:\/(0x[0-9a-f]+))?$/i.exec(path)
    if (!match) return
    bind('binary', match[1])
    if (match[2] === 'annotations') {
      if (method === 'PUT') {
        if (restart || !project.address || address(body?.address) !== project.address || body?.comment !== note) {
          return fail('note-write-mismatch')
        }
        mark('note-written')
      } else if (restart) {
        const rows = Array.isArray(body) ? body.filter(row => address(row.address) === project.address) : []
        if (rows.length !== 1 || rows[0].binary_id !== project.binary || rows[0].comment !== note) {
          return fail('note-restore-mismatch')
        }
        mark('note-restored')
      }
      return
    }
    if (match[3]) {
      if (body?.name !== 'admission') return // Initial automatic selection can be another function.
      bind('address', address(match[3]))
      bind('address', address(body.address))
      if (body.source !== 'Ghidra' || body.missing || !body.pseudocode?.trim() || !body.instructions?.length) {
        return fail('incomplete-detail')
      }
      mark('detail-received')
      return
    }
    // Empty refreshes can precede completion. Never treat one as a result.
    if (!Array.isArray(body) || !body.length) return
    mark('index-received')
    const matches = body.filter(row => row.name === 'admission' && !row.external)
    if (!matches.length) return
    if (matches.length !== 1 || matches[0].source !== 'Ghidra') return fail('ambiguous-or-unanalysed-target')
    bind('address', address(matches[0].address))
    mark('target-in-index')
  }
  function confirmSelection(renderedAddress, requirePhases) {
    bind('address', address(renderedAddress))
    const required = ['binary-verified', 'target-in-index', 'detail-received', 'target-visible', 'source-visible']
    if (!restart) {
      required.push('open-submitted', 'example-received', 'open-accepted', 'job-running', 'job-done')
      if (requirePhases) required.push(...[...servicePhases].filter(name => !['job-failed', 'job-cancelled'].includes(name)))
    }
    if (required.some(name => !seen.has(name))) fail('missing-analysis-evidence')
    if (!failure) mark('selection-verified')
  }
  function check() {
    if (failure) throw Error('Smoke assertion failed')
  }
  async function guard(task) {
    const value = await Promise.race([task, interrupted.promise])
    check()
    return value
  }
  return {mark, service, job, response, confirmSelection, transport, guard, check,
    has:name => seen.has(name), failed:() => failure, waiting:visible => waitingFor(seen, visible)}
}

module.exports = {monitor, waitingFor, analysisError}
