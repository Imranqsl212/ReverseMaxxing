export function installExamples(store,api,queries){
let openingMacExample = false;
window.rmExample = async function(payload, kind=false) {
    const nativeDemo = kind === true;
    const lesson = kind === 'byte-map' || kind === 'callers';
    if (openingMacExample) return;
    openingMacExample = true;
    const filename = lesson ? kind : nativeDemo ? 'add35-arm64' : 'tickets';
    const name = lesson ? (kind === 'callers' ? 'Callers' : 'Byte map') : nativeDemo ? 'Mac demo' : 'Museum tickets';
    const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
    const show = notice => store.getState().set({notice});
    try {
        // Signing a Mach-O changes its bytes after this script is compiled.
        // Use the actual bundled sample and also recognise the older Mac demo.
        const data = Uint8Array.from(atob(payload), ch => ch.charCodeAt(0));
        const bytes = await window.crypto.subtle.digest('SHA-256', data);
        const sha = Array.from(new Uint8Array(bytes), v => v.toString(16).padStart(2,'0')).join('');
        const previous = '0cceefb33dc5776ef847adc6c3f1f4de39b071b9d39143689ad14b35a681e0aa';
        let project, sample;
        for (const candidate of (await api('/projects?compact=true')).filter(p => p.name === name)) {
            const info = await api('/projects/' + candidate.id + '?compact=true');
            const current = info.binaries.find(b => b.sha256 === sha);
            const legacy = nativeDemo && info.binaries.find(b => b.sha256 === previous);
            if (current || (!sample && legacy)) {
                project = candidate;
                sample = current || legacy;
            }
            if (current) break;
        }
        if (!sample) {
            const form = new FormData();
            form.append('file', new File([data], filename, {type:'application/octet-stream'}));
            sample = (await api('/projects/open?name='+encodeURIComponent(name), {method:'POST',body:form})).binary;
            project = {id:sample.project_id};
        } else if (['interrupted','error','partial'].includes(sample.status)) {
            await api('/binaries/'+sample.id+'/analyze', {method:'POST'});
        }
        store.getState().set({projectId:project.id, view:'workspace', guideOpen:false,guideMode:'file'});
        store.getState().selectBinary(sample.id);
        for (const key of ['project','projects','jobs','binary']) queries.invalidateQueries({queryKey:[key]});
        for (let n=0; n<250; n++) {
            await delay(n===0?250:1000);
            const state = store.getState();
            if (state.binaryId !== sample.id || state.view !== 'workspace') return;
            const current = await api('/binaries/'+sample.id);
            if (current.status === 'ready') {
                const functions = await api('/binaries/'+sample.id+'/functions');
                const main = functions.find(f => nativeDemo ? f.name.replace(/^_+/, '') === 'add35' : f.name === 'main');
                queries.invalidateQueries({queryKey:['binary',sample.id]});
                queries.invalidateQueries({queryKey:['functions',sample.id]});
                const latest = store.getState();
                if (latest.binaryId !== sample.id || latest.view !== 'workspace') return;
                const focus = latest.functionAddress;
                // A provisional Mach-O symbol can be a file-relative offset.
                // Remap only that selection, preserving valid addresses and user navigation.
                if (focus != null) {
                    if (!nativeDemo || functions.some(f => f.address === focus)) return;
                    const base = current.metadata?.imagebase;
                    if (!/^0x[0-9a-f]+$/i.test(base) || !/^0x[0-9a-f]+$/i.test(focus)) return;
                    const relative = current.metadata?.functions?.some(f => f.address === focus);
                    if (relative && BigInt(focus) < BigInt(base)) {
                        const absolute = BigInt(base) + BigInt(focus);
                        const target = functions.find(f => BigInt(f.address) === absolute);
                        if (target) latest.navigate(target.address);
                    }
                    return;
                }
                if (main) latest.navigate(main.address);
                return;
            }
            if (['error','partial','interrupted'].includes(current.status)) throw new Error(current.error || current.status);
        }
    } catch (e) { show(String(e)); }
    finally { openingMacExample=false; }
};
}
