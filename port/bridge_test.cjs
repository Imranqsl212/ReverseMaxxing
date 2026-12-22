// Offline contract test. Run with node port/bridge_test.cjs ReverseMaxxing.app
'use strict';
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join, resolve} = require('node:path');
const vm = require('node:vm');

const origin = 'http://127.0.0.1:49001';
const token = 'fa1e'.repeat(16);
const display = 'rmx-display-v1', workspace = 'rmx-workspace-v1';
const preferences = {
  [display]: '{"codeSize":15,"motion":false}',
  [workspace]: JSON.stringify({project: 'Учебный "проект"', address: '0x1000'}),
  other: 'ignore this setting',
};

function injected(path) {
  let text = readFileSync(path, 'utf8');
  for (const [key, value] of Object.entries({
    __ORIGIN__: origin, __TOKEN__: token, __SETTINGS__: preferences,
  })) {
    assert.equal(text.split(key).length, 2, `${path} requires exactly one ${key}`);
    text = text.replace(key, () => JSON.stringify(value));
  }
  return new vm.Script(text, {filename: path});
}

function page(script, pageOrigin = origin, main = true) {
  // Storage.prototype is patched by the bridge, so each simulated page owns a fresh realm.
  const context = vm.createContext({pageOrigin, main}, {codeGeneration: {strings: false, wasm: false}});
  vm.runInContext(`
    globalThis.window = globalThis;
    globalThis.top = main ? window : {};
    globalThis.location = {origin: pageOrigin};
    globalThis.Storage = class {
      values = new Map();
      setItem(k,v) { this.values.set(String(k), String(v)); }
      getItem(k) { return this.values.get(String(k)) ?? null; }
    };
    globalThis.localStorage = new Storage();
    globalThis.sessionStorage = new Storage();
    globalThis.messages = [];
    globalThis.webkit = {messageHandlers: {rmx: {
      async postMessage(body) {
        messages.push(body);
        return body.op === 'save' ? body.name : true;
      }
    }}};
  `, context);
  script.runInContext(context, {timeout: 1000});
  return context;
}

async function exercise(path) {
  const script = injected(path);
  for (const [pageOrigin, main] of [['http://127.0.0.1:49002', true], [origin, false]]) {
    const blocked = page(script, pageOrigin, main);
    for (const key of ['isTauri', '__TAURI_INTERNALS__', 'rmMenu', 'rmClose']) {
      assert.equal(blocked[key], undefined, `Bridge exposed to disallowed page: ${key}`);
    }
    assert.equal(blocked.localStorage.values.size, 0);
    blocked.localStorage.setItem(display, 'ignored');
    assert.equal(blocked.messages.length, 0);
  }

  const p = page(script);
  const api = p.__TAURI_INTERNALS__;
  assert.equal(p.isTauri, true);
  assert.ok(Object.isFrozen(api));
  assert.deepEqual(structuredClone(api.metadata), {
    currentWindow: {label: 'main'}, currentWebview: {label: 'main'},
  });
  assert.deepEqual(structuredClone(await api.invoke('connection_info')), {url: origin, token});
  const unavailable = /^Unavailable in ReverseMaxxing for macOS$/;
  await assert.rejects(api.invoke('connection_info'), {message: unavailable});
  await assert.rejects(api.invoke('unknown'), {message: unavailable});
  assert.equal(p.messages.length, 0);

  assert.equal(p.localStorage.getItem(display), preferences[display]);
  assert.equal(p.localStorage.getItem(workspace), preferences[workspace]);
  assert.equal(p.localStorage.getItem('other'), null);
  p.sessionStorage.setItem(display, 'temporary');
  p.localStorage.setItem('other', 'local only');
  p.localStorage.setItem(display, 17);
  p.localStorage.setItem(workspace, 'Пример');
  p.localStorage.setItem('rmx-reading-v1','{"version":1,"recent":[]}');
  assert.equal(p.localStorage.getItem('other'), 'local only');
  assert.equal(p.sessionStorage.getItem(display), 'temporary');
  assert.deepEqual(structuredClone(p.messages), [
    {op: 'setting', key: display, value: '17'},
    {op: 'setting', key: workspace, value: 'Пример'},
    {op: 'setting', key: 'rmx-reading-v1', value: '{"version":1,"recent":[]}'},
  ]);

  // A late failure for an older revision cannot resurrect an obsolete draft.
  const test = page(script);
  const calls = [];
  test.webkit.messageHandlers.rmx.postMessage = body => new Promise((resolve,reject)=>{
    calls.push({value:body.value,resolve,reject});
  });
  const pref=test.rmPreferences, observed=[];
  const unsubscribe=pref.subscribe(()=>observed.push(pref.status()));
  test.localStorage.setItem(display,'old');
  test.localStorage.setItem(display,'current');
  assert.equal(pref.status(),'writing');
  calls[1].resolve(true);
  await new Promise(setImmediate);
  calls[0].reject(Error('old reply'));
  await new Promise(setImmediate);
  assert.equal(pref.status(),'saved');
  test.localStorage.setItem(display,'latest');
  calls[2].reject(Error('write denied'));
  await new Promise(setImmediate);
  assert.equal(pref.status(),'failed');
  pref.retry();
  pref.retry();
  assert.equal(pref.status(),'writing');
  assert.deepEqual(calls.map(row=>row.value),['old','current','latest','latest']);
  calls.at(-1).resolve(true);
  await new Promise(setImmediate);
  assert.equal(pref.status(),'saved');
  assert.deepEqual(observed,['writing','writing','saved','writing','failed','writing','saved']);
  unsubscribe();
  const events = [];
  async function listen(event) {
    const handler = api.transformCallback(entry => events.push(structuredClone(entry)));
    assert.equal(await api.invoke('plugin:event|listen', {event, handler}), handler);
    return handler;
  }
  assert.equal(p.rmClose(), false);
  p.rmBeforeClose = () => true;
  assert.equal(p.rmClose(), true);
  p.rmBeforeClose = () => false;
  assert.equal(p.rmClose(), false);
  const id = await listen('rmx-menu');
  const close = await listen('tauri://close-requested');
  assert.notEqual(id, close);
  assert.equal(p.rmMenu('home'), 1);
  await api.invoke('plugin:event|emit', {event: 'rmx-menu', payload: 'search'});
  await api.invoke('plugin:event|emit_to', {event: 'rmx-menu', payload: 'import'});
  assert.equal(p.rmClose(), true);
  await api.invoke('plugin:event|unlisten', {eventId: id});
  api.unregisterCallback(close);
  assert.equal(p.rmMenu('home'), 0);
  assert.equal(p.rmClose(), false);
  assert.deepEqual(events, [
    ...['home', 'search', 'import'].map(payload => ({id, event: 'rmx-menu', payload})),
    {id: close, event: 'tauri://close-requested', payload: null},
  ]);

  for (const active of [true,false]) {
    assert.equal(await api.invoke('editor_menu', {active, op:'ignored'}), true)
  }
  await assert.rejects(api.invoke('editor_menu', {active:'no'}))
  const documents = [{name: 'пример.json', content: '{}'}, {name: 'test.bin', content: [0, 1, 255]},
    {name:'Касса.py',content:'ab',editorId:'2e'.repeat(16),saveAs:false},
    {name:'Касса.py',content:'abc',editorId:'2e'.repeat(16),saveAs:true}];
  for (const doc of documents) {
    assert.equal(await api.invoke('save_document', {...doc, op: 'ignored'}), doc.name);
  }
  await api.invoke('release_document',{editorId:'2e'.repeat(16)});
  await assert.rejects(api.invoke('release_document',{editorId:'invalid'}));
  for (const cmd of ['example', 'macDemo', 'byteMap', 'callers', 'plugin:window|close', 'plugin:window|destroy']) {
    assert.equal(await api.invoke(cmd), true);
  }
  const messages = structuredClone(p.messages);
  assert.deepEqual(messages.slice(3), [
    {op: 'editorMenu', active:true}, {op: 'editorMenu', active:false},
    ...documents.map(doc => ({op: 'save', ...doc})),
    {op:'releaseDocument',editorId:'2e'.repeat(16)},
    {op: 'example'}, {op: 'macDemo'}, {op: 'byteMap'}, {op: 'callers'}, {op: 'requestQuit'}, {op: 'quit'},
  ]);
  assert.ok(!JSON.stringify(messages).includes(token));
  return {events, messages, local: Object.fromEntries(p.localStorage.values)};
}

async function main() {
  assert.equal(process.argv.length, 3, 'Usage: node port/bridge_test.cjs <appPath>');
  const source = await exercise(join(__dirname, 'bridge.js'));
  const packaged = await exercise(resolve(process.argv[2], 'Contents/Resources/bridge.js'));
  assert.deepEqual(packaged, source);
  console.log('WebKit bridge parity OK: injection, origin/frame guards, one-time connection, preferences, events, native messages');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
