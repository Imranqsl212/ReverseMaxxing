(() => {
    'use strict';
    if (location.origin !== __ORIGIN__ || window !== top) return;
    const native = (op, args = {}) => window.webkit.messageHandlers.rmx.postMessage({op, ...args});
    const listeners = new Map(), callbacks = new Map();
    const settings = new Set(['rmx-display-v1', 'rmx-workspace-v1', 'rmx-reading-v1', 'rmx-width-v1', 'rmx-reports-v1']);
    for (const [k,v] of Object.entries(__SETTINGS__)) {
        if (settings.has(k)) localStorage.setItem(k,v);
    }
    // Closing the window can discard WebKit storage. The native file is the
    // durable copy, so keep each revision pending until its own reply arrives.
    const updates = new Map(), watchers = new Set();
    function stateOfSettings() {
        for (const update of updates.values()) if (update.failed) return 'failed';
        return updates.size ? 'writing' : 'saved';
    }
    const notify = () => { for (const f of watchers) f(); };
    async function persist(key, value) {
        const record = {value, failed:false};
        updates.set(key, record);
        notify();
        try {
            const saved = await native('setting', {key, value});
            if (updates.get(key) !== record) return;
            if (saved === true) updates.delete(key);
            else record.failed = true;
        } catch {
            if (updates.get(key) !== record) return;
            record.failed = true;
        }
        notify();
    }
    window.rmPreferences = Object.freeze({
        status: stateOfSettings,
        subscribe(listener) {
            watchers.add(listener);
            return () => watchers.delete(listener);
        },
        retry() {
            for (const [key,record] of updates) {
                if (record.failed) persist(key, record.value);
            }
        }
    });
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(k, v) {
        if (this !== localStorage || !settings.has(k)) return write.call(this, k, v);
        const value = String(v);
        try { write.call(this, k, value); } catch { /* Native storage remains available. */ }
        persist(k, value);
    };
    let nextId = 0;
    function emit(event, payload) {
        const active = [...listeners].filter(([_, name]) => name === event);
        for (const [id] of active) callbacks.get(id)?.({id, event, payload});
        return active.length;
    }
    let connection = {url:location.origin, token:__TOKEN__};
    window.isTauri = true;
    window.__TAURI_INTERNALS__ = Object.freeze({
        metadata: {currentWindow:{label:'main'}, currentWebview:{label:'main'}},
        transformCallback(callback) {
            callbacks.set(++nextId, callback);
            return nextId;
        },
        unregisterCallback(id) { callbacks.delete(id); listeners.delete(id); },
        async invoke(cmd, args={}) {
            if (cmd === 'connection_info' && connection) {
                const c = connection;
                connection = null;
                return c;
            }
            if (cmd === 'example') return native('example');
            if (cmd === 'byteMap' || cmd === 'callers') return native(cmd);
            if (cmd === 'macDemo') return native('macDemo');
            if (cmd === 'editor_menu' && typeof args.active === 'boolean') {
                return native('editorMenu', {active:args.active});
            }
            if (cmd === 'save_document') {
                const document = {name:args.name, content:args.content};
                if (typeof args.editorId === 'string' && /^[a-f0-9]{32}$/.test(args.editorId)) {
                    document.editorId = args.editorId;
                    document.saveAs = args.saveAs !== false;
                }
                return native('save', document);
            }
            if (cmd === 'release_document' && /^[a-f0-9]{32}$/.test(args.editorId)) {
                return native('releaseDocument', {editorId:args.editorId});
            }
            if (cmd === 'plugin:event|listen') {
                listeners.set(args.handler, args.event);
                return args.handler;
            }
            if (cmd === 'plugin:event|unlisten') {
                listeners.delete(args.eventId);
                callbacks.delete(args.eventId);
                return;
            }
            if (cmd === 'plugin:window|destroy') return native('quit');
            if (cmd === 'plugin:window|close') return native('requestQuit');
            if (cmd === 'plugin:event|emit' || cmd === 'plugin:event|emit_to') {
                emit(args.event, args.payload);
                return;
            }
            throw new Error('Unavailable in ReverseMaxxing for macOS');
        }
    });
    window.rmMenu = item => emit('rmx-menu', item);
    window.rmClose = () => window.rmBeforeClose?.() === true || emit('tauri://close-requested', null) > 0;
})();
