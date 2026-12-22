// The UI opens real bundled bytes. Fixtures below use a disposable API in memory.
const { strict: assert } = require('node:assert');
const { webcrypto, createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

const code = readFileSync(resolve(__dirname, '../../port/example.js'), 'utf8').replace(/^export /, '') +
    '\ninstallExamples(store,api,queries)';
const payload = Buffer.from([0, 1, 35, 127, 128, 250]);
const actual = createHash('sha256').update(payload).digest('hex');
const previous = '0cceefb33dc5776ef847adc6c3f1f4de39b071b9d39143689ad14b35a681e0aa';

async function open(binaries, native = true, selection = null) {
    const name = native ? 'Mac demo' : 'Museum tickets';
    const state = {
        set(update) { Object.assign(this, update); },
        selectBinary(id) { this.binaryId = id; },
        navigate(address) { this.functionAddress = address; }
    };
    const writes = [];
    const window = { crypto: webcrypto };
    async function api(path, opts = {}) {
        if (opts.method === 'POST') {
            writes.push([path, opts.body]);
            if (path.startsWith('/projects/open?')) return { binary: { id: 'new-file', project_id: 'new' } };
            if (path.endsWith('/analyze')) return {};
        }
        if (path === '/projects?compact=true') return binaries.map((_, id) => ({ name, id }));
        const match = path.match(/^\/projects\/(\d+)\?compact=true$/);
        if (match) return { binaries: [binaries[Number(match[1])]] };
        if (path === '/binaries/' + state.binaryId) {
            if (selection) state.functionAddress = selection.initial;
            return { status:'ready', metadata:{ imagebase:'0x100000000', functions:[{address:'0x3f04'}] } };
        }
        if (path === '/binaries/' + state.binaryId + '/functions') {
            if (selection) {
                if (selection.leave) state.view='home';
                return [{name:'_add35',address:'0x100003f04'}, {name:'entry',address:'0x100003f1c'}];
            }
            return [{ name: '_add35', address: 35 }, { name: 'main', address: 80 }];
        }
        throw new Error('Unexpected request ' + path);
    }
    vm.runInNewContext(code, {
        window, api, File, FormData, atob, Uint8Array, setTimeout: fn => fn(),
        store: { getState: () => state }, queries: { invalidateQueries() {} }
    });
    await window.rmExample(payload.toString('base64'), native);
    assert.equal(state.notice, undefined);
    if (!selection) assert.equal(state.functionAddress, native ? 35 : 80);
    return { state, writes };
}

test('reuse the original Mac demo without changing its project', async () => {
    const { state, writes } = await open([{ id: 'old', sha256: previous }]);
    assert.equal(state.binaryId, 'old');
    assert.deepEqual(writes, []);
});

test('prefer the exact packaged bytes over the older demo', async () => {
    const { state, writes } = await open([{ sha256: previous }, { id: 'exact', sha256: actual }]);
    assert.equal(state.binaryId, 'exact');
    assert.equal(state.projectId, 1);
    assert.deepEqual(writes, []);
});

test('leave unrelated projects with the same name intact', async () => {
    for (const native of [true, false]) {
        const { state, writes } = await open([{ sha256: native ? 'other' : previous }], native);
        assert.equal(state.binaryId, 'new-file');
        const name = native ? 'Mac demo' : 'Museum tickets';
        assert.deepEqual(writes.map(w => w[0]), ['/projects/open?name=' + encodeURIComponent(name)]);
        assert.equal(state.projectId, 'new');
        const file = writes[0][1].get('file');
        assert.equal(file.name, native ? 'add35-arm64' : 'tickets');
        assert.deepEqual(Buffer.from(await file.arrayBuffer()), payload);
    }
});

test('resume interrupted analysis in place', async () => {
    const { writes } = await open([{ id: 'sample', sha256: actual, status: 'interrupted' }], false);
    assert.deepEqual(writes.map(w => w[0]), ['/binaries/sample/analyze']);
});

test('resolve a provisional Mach-O offset after a slow import', async () => {
    const {state} = await open([], true, {initial:'0x3f04'});
    assert.equal(state.functionAddress, '0x100003f04');
});

test('preserve user navigation during analysis', async () => {
    for (const choice of [{initial:'0x100003f1c'}, {initial:'0x22'}, {initial:'0x3f04',leave:true}]) {
        const {state} = await open([],true,choice);
        assert.equal(state.functionAddress,choice.initial);
    }
});
